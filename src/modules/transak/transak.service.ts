import { type PrismaClient } from "@prisma/client";
import jwt from "jsonwebtoken";
import { config } from "../../config/index.js";
import { Decimal } from "../../core/decimal.js";
import { AppError, NotFoundError, ValidationError } from "../../core/errors.js";
import { logger } from "../../core/logger.js";
import { LedgerService } from "../ledger/ledger.service.js";

// ── Types ────────────────────────────────────────────────────────────────────

export type TransakOrderType = "BUY" | "SELL";

export interface TransakWebhookData {
  id: string;
  status: string;
  fiatCurrency: string;
  fiatAmount: number;
  totalFeeInFiat?: number;
  cryptoCurrency: string;
  cryptoAmount?: number;
  network?: string;
  walletAddress?: string;
  partnerOrderId?: string;
  partnerUserId?: string;
  isBuyOrSell?: string;             // "BUY" | "SELL"
  createdAt?: string;
  updatedAt?: string;
  [key: string]: unknown;
}

export interface TransakWebhookPayload {
  webhookData: TransakWebhookData;
  eventID: string;                  // ORDER_CREATED | ORDER_PROCESSING | ORDER_COMPLETED | ORDER_FAILED | ORDER_REFUNDED | KYC_SUBMITTED | KYC_APPROVED | KYC_REJECTED
}

// ── Constants ────────────────────────────────────────────────────────────────

// Funding account debited when crediting the merchant wallet on on-ramp completion.
// Same pattern as the inbound webhook funding account.
const TRANSAK_FUNDING_ACCOUNT = "TRANSAK-FUNDING";

/**
 * TransakService
 *
 * Handles all Transak integration concerns:
 *   - Webhook JWT verification
 *   - Order persistence (upsert on each webhook event)
 *   - Ledger credit on ORDER_COMPLETED (on-ramp)
 *   - Widget URL generation
 *   - Order and VASP lookups via Transak API
 */
export class TransakService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly ledgerService: LedgerService,
  ) {}

  // ── Webhook handling ──────────────────────────────────────────────────────

  /**
   * Verify the JWT in the webhook body `{ "data": "<JWT>" }` using the
   * Partner Access Token (HS256). Returns the decoded payload on success.
   * Throws AppError on any verification failure.
   */
  verifyWebhookJwt(rawBody: string): TransakWebhookPayload {
    const secret = config.transak.partnerAccessToken;
    if (!secret) {
      throw new AppError(
        "TRANSAK_PARTNER_ACCESS_TOKEN is not configured",
        503,
        "TRANSAK_NOT_CONFIGURED",
      );
    }

    let parsed: { data?: string };
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      throw new ValidationError("Transak webhook body is not valid JSON");
    }

    if (typeof parsed?.data !== "string") {
      throw new ValidationError("Transak webhook missing 'data' JWT field");
    }

    let decoded: unknown;
    try {
      decoded = jwt.verify(parsed.data, secret, { algorithms: ["HS256"] });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "JWT verification failed";
      logger.warn({ err: msg }, "Transak webhook JWT verification failed");
      throw new AppError(`Transak webhook JWT invalid: ${msg}`, 401, "TRANSAK_WEBHOOK_INVALID");
    }

    // The decoded payload IS the webhook payload
    return decoded as TransakWebhookPayload;
  }

  /**
   * Process a verified webhook payload:
   *   1. Upsert the order record
   *   2. If ORDER_COMPLETED + BUY → post ledger credit
   */
  async processWebhook(payload: TransakWebhookPayload, callerIp: string): Promise<{
    orderId: string;
    eventId: string;
    ledgerCredited: boolean;
    journalEntryRef: string | null;
  }> {
    const { webhookData, eventID } = payload;

    if (!webhookData?.id) {
      throw new ValidationError("Transak webhook missing webhookData.id");
    }

    const orderType: TransakOrderType =
      webhookData.isBuyOrSell?.toUpperCase() === "SELL" ? "SELL" : "BUY";

    // Upsert the order record so we have a full audit trail
    const order = await this.prisma.transakOrder.upsert({
      where: { transakOrderId: webhookData.id },
      create: {
        transakOrderId:   webhookData.id,
        eventId:          eventID,
        status:           webhookData.status,
        orderType,
        fiatCurrency:     webhookData.fiatCurrency,
        fiatAmount:       new Decimal(webhookData.fiatAmount).toFixed(4),
        totalFeeInFiat:   webhookData.totalFeeInFiat != null
          ? new Decimal(webhookData.totalFeeInFiat).toFixed(4)
          : undefined,
        cryptoCurrency:   webhookData.cryptoCurrency,
        cryptoAmount:     webhookData.cryptoAmount != null
          ? new Decimal(webhookData.cryptoAmount).toFixed(10)
          : undefined,
        network:          webhookData.network ?? null,
        walletAddress:    webhookData.walletAddress ?? null,
        partnerOrderId:   webhookData.partnerOrderId ?? null,
        partnerUserId:    webhookData.partnerUserId ?? null,
        transakCreatedAt: webhookData.createdAt ? new Date(webhookData.createdAt) : null,
        transakUpdatedAt: webhookData.updatedAt ? new Date(webhookData.updatedAt) : null,
        rawPayload:       payload as object,
        ledgerCredited:   false,
      },
      update: {
        eventId:          eventID,
        status:           webhookData.status,
        totalFeeInFiat:   webhookData.totalFeeInFiat != null
          ? new Decimal(webhookData.totalFeeInFiat).toFixed(4)
          : undefined,
        cryptoAmount:     webhookData.cryptoAmount != null
          ? new Decimal(webhookData.cryptoAmount).toFixed(10)
          : undefined,
        network:          webhookData.network ?? undefined,
        walletAddress:    webhookData.walletAddress ?? undefined,
        transakUpdatedAt: webhookData.updatedAt ? new Date(webhookData.updatedAt) : undefined,
        rawPayload:       payload as object,
      },
    });

    logger.info(
      { transakOrderId: webhookData.id, eventID, status: webhookData.status, callerIp },
      "Transak webhook received",
    );

    // ── On-ramp completion → credit the merchant wallet ───────────────────
    let ledgerCredited = order.ledgerCredited;
    let journalEntryRef = order.journalEntryRef;

    if (
      eventID === "ORDER_COMPLETED" &&
      orderType === "BUY" &&
      !order.ledgerCredited
    ) {
      const result = await this.creditOnRampOrder(order.id, webhookData);
      ledgerCredited = result.credited;
      journalEntryRef = result.journalEntryRef;
    }

    return {
      orderId:        webhookData.id,
      eventId:        eventID,
      ledgerCredited,
      journalEntryRef,
    };
  }

  /**
   * Post the double-entry ledger credit when an on-ramp order completes.
   * Debits TRANSAK-FUNDING-{CURRENCY} (asset) and credits the merchant wallet.
   */
  private async creditOnRampOrder(
    localOrderId: string,
    webhookData: TransakWebhookData,
  ): Promise<{ credited: boolean; journalEntryRef: string | null }> {
    const currency     = webhookData.fiatCurrency.toUpperCase();
    const fiatAmount   = new Decimal(webhookData.fiatAmount);
    const feeAmount    = webhookData.totalFeeInFiat != null
      ? new Decimal(webhookData.totalFeeInFiat)
      : new Decimal("0");
    const netAmount    = fiatAmount.minus(feeAmount);

    if (!netAmount.isFinite() || netAmount.lte(0)) {
      logger.warn({ localOrderId }, "Transak on-ramp net amount is non-positive — skipping credit");
      return { credited: false, journalEntryRef: null };
    }

    // Find the merchant wallet account
    const merchantCode = config.transak.creditMerchantCode;
    const walletAccountCode = `MERCHANT-${merchantCode}-${currency}`;

    // Ensure the merchant wallet account exists
    const walletAccount = await this.prisma.account.findUnique({
      where: { code: walletAccountCode },
      select: { code: true },
    });
    if (!walletAccount) {
      logger.error(
        { walletAccountCode, localOrderId },
        "Transak credit target account not found — cannot credit on-ramp order",
      );
      return { credited: false, journalEntryRef: null };
    }

    // Ensure the Transak funding account exists (auto-create if missing)
    const fundingCode = `${TRANSAK_FUNDING_ACCOUNT}-${currency}`;
    const fundingAccount = await this.prisma.account.findUnique({
      where: { code: fundingCode },
      select: { code: true },
    });
    if (!fundingAccount) {
      try {
        await this.prisma.account.create({
          data: {
            code:     fundingCode,
            name:     `Transak Funding (${currency})`,
            type:     "ASSET",
            subtype:  "TRANSAK_FUNDING",
            currency,
          },
        });
      } catch {
        // Race condition — another request created it
      }
    }

    const jeRef = `TRK-${webhookData.id.replace(/-/g, "").slice(0, 20).toUpperCase()}`;

    // Idempotency — skip if journal entry already posted
    const existing = await this.prisma.journalEntry.findUnique({
      where: { reference: jeRef },
      select: { reference: true },
    });
    if (existing) {
      logger.info({ jeRef, localOrderId }, "Transak credit already posted — idempotent skip");
      await this.prisma.transakOrder.update({
        where: { id: localOrderId },
        data:  { ledgerCredited: true, journalEntryRef: jeRef },
      });
      return { credited: true, journalEntryRef: jeRef };
    }

    try {
      await this.ledgerService.postEntry({
        reference:   jeRef,
        entryType:   "TRANSFER",
        description: `Transak on-ramp: ${netAmount.toFixed(4)} ${currency} — order ${webhookData.id}`,
        source:      "TRANSAK",
        postedBy:    "transak-webhook",
        metadata: {
          transakOrderId:   webhookData.id,
          cryptoCurrency:   webhookData.cryptoCurrency,
          cryptoAmount:     webhookData.cryptoAmount ?? null,
          network:          webhookData.network ?? null,
          walletAddress:    webhookData.walletAddress ?? null,
          partnerOrderId:   webhookData.partnerOrderId ?? null,
          partnerUserId:    webhookData.partnerUserId ?? null,
          fiatAmount:       fiatAmount.toString(),
          feeAmount:        feeAmount.toString(),
          netAmount:        netAmount.toString(),
        },
        lines: [
          { accountCode: fundingCode,        debit: netAmount.toFixed(4), credit: "0" },
          { accountCode: walletAccountCode,  debit: "0", credit: netAmount.toFixed(4) },
        ],
      });

      await this.prisma.transakOrder.update({
        where: { id: localOrderId },
        data:  { ledgerCredited: true, journalEntryRef: jeRef },
      });

      logger.info(
        { jeRef, walletAccountCode, netAmount: netAmount.toString(), currency },
        "Transak on-ramp credited to merchant wallet",
      );

      return { credited: true, journalEntryRef: jeRef };
    } catch (err) {
      logger.error({ err, localOrderId, jeRef }, "Transak ledger credit failed");
      return { credited: false, journalEntryRef: null };
    }
  }

  // ── Transak API calls ─────────────────────────────────────────────────────

  /**
   * Generate a widget session URL.
   * POST /api/v2/auth/session
   */
  async createWidgetUrl(params: {
    apiKey?: string;
    cryptoCurrencyCode?: string;
    defaultCryptoCurrency?: string;
    fiatCurrency?: string;
    defaultFiatAmount?: number;
    walletAddress?: string;
    partnerOrderId?: string;
    partnerUserId?: string;
    disableWalletAddressForm?: boolean;
    isFeeCalculationHidden?: boolean;
    [key: string]: unknown;
  }): Promise<{ widgetUrl: string; sessionId: string }> {
    const cfg = config.transak;
    if (!cfg.apiKey) {
      throw new AppError("TRANSAK_API_KEY is not configured", 503, "TRANSAK_NOT_CONFIGURED");
    }

    const widgetParams = {
      apiKey: cfg.apiKey,
      ...params,
    };

    const response = await fetch(`${cfg.apiBaseUrl}/api/v2/auth/session`, {
      method:  "POST",
      headers: {
        "Content-Type":  "application/json",
        "access-token":  cfg.partnerAccessToken,
      },
      body: JSON.stringify({ widgetParams }),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new AppError(
        `Transak session API error ${response.status}: ${body}`,
        502,
        "TRANSAK_API_ERROR",
      );
    }

    const data = (await response.json()) as { data?: { widgetUrl?: string; sessionId?: string } };
    const widgetUrl = data?.data?.widgetUrl ?? "";
    const sessionId = data?.data?.sessionId ?? "";

    if (!widgetUrl) {
      throw new AppError("Transak session API returned no widgetUrl", 502, "TRANSAK_API_ERROR");
    }

    return { widgetUrl, sessionId };
  }

  /**
   * Get a Transak order by its ID.
   * GET /api/v2/partners/order/:orderId
   */
  async getTransakOrder(transakOrderId: string): Promise<Record<string, unknown>> {
    const cfg = config.transak;
    if (!cfg.apiKey) {
      throw new AppError("TRANSAK_API_KEY is not configured", 503, "TRANSAK_NOT_CONFIGURED");
    }

    const response = await fetch(
      `${cfg.apiBaseUrl}/api/v2/partners/order/${encodeURIComponent(transakOrderId)}`,
      {
        headers: {
          "access-token": cfg.partnerAccessToken,
          "api-secret":   cfg.apiKey,
        },
      },
    );

    if (!response.ok) {
      const body = await response.text();
      throw new AppError(
        `Transak order API error ${response.status}: ${body}`,
        502,
        "TRANSAK_API_ERROR",
      );
    }

    const data = (await response.json()) as { data?: Record<string, unknown> };
    return data?.data ?? {};
  }

  /**
   * List VASPs (Travel Rule — custodial wallet support).
   * GET /api/v2/risk-engine/vasps
   */
  async listVasps(search?: string, userIp?: string): Promise<{
    vasps: Array<{ did: string; name: string; website?: string; logo?: string }>;
    count: number;
  }> {
    const cfg = config.transak;
    if (!cfg.apiKey) {
      throw new AppError("TRANSAK_API_KEY is not configured", 503, "TRANSAK_NOT_CONFIGURED");
    }

    const url = new URL(`${cfg.apiBaseUrl}/api/v2/risk-engine/vasps`);
    if (search) url.searchParams.set("search", search);

    const response = await fetch(url.toString(), {
      headers: {
        "x-api-key":  cfg.apiKey,
        "x-user-ip":  userIp ?? "0.0.0.0",
      },
    });

    if (!response.ok) {
      const body = await response.text();
      throw new AppError(
        `Transak VASP API error ${response.status}: ${body}`,
        502,
        "TRANSAK_API_ERROR",
      );
    }

    const data = (await response.json()) as { data?: { vasps?: unknown[]; count?: number } };
    return {
      vasps: (data?.data?.vasps ?? []) as Array<{ did: string; name: string }>,
      count: data?.data?.count ?? 0,
    };
  }

  // ── Local order queries ───────────────────────────────────────────────────

  async listOrders(filters: {
    status?: string;
    orderType?: string;
    cryptoCurrency?: string;
    fiatCurrency?: string;
    ledgerCredited?: boolean;
    page?: number;
    pageSize?: number;
  }) {
    const page     = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 20));
    const where: Record<string, unknown> = {};
    if (filters.status)         where.status        = filters.status;
    if (filters.orderType)      where.orderType     = filters.orderType;
    if (filters.cryptoCurrency) where.cryptoCurrency = filters.cryptoCurrency;
    if (filters.fiatCurrency)   where.fiatCurrency  = filters.fiatCurrency;
    if (filters.ledgerCredited !== undefined) where.ledgerCredited = filters.ledgerCredited;

    const [data, total] = await Promise.all([
      this.prisma.transakOrder.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip:    (page - 1) * pageSize,
        take:    pageSize,
      }),
      this.prisma.transakOrder.count({ where }),
    ]);

    return {
      data,
      meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  async getOrder(transakOrderId: string) {
    const order = await this.prisma.transakOrder.findUnique({
      where: { transakOrderId },
    });
    if (!order) throw new NotFoundError("Transak order", transakOrderId);
    return order;
  }

  async getStats() {
    const [total, completed, failed, pendingCredit] = await Promise.all([
      this.prisma.transakOrder.count(),
      this.prisma.transakOrder.count({ where: { status: "COMPLETED" } }),
      this.prisma.transakOrder.count({ where: { status: { in: ["FAILED", "CANCELLED", "EXPIRED"] } } }),
      this.prisma.transakOrder.count({ where: { status: "COMPLETED", orderType: "BUY", ledgerCredited: false } }),
    ]);

    const volumeRows = await this.prisma.transakOrder.groupBy({
      by:    ["fiatCurrency"],
      where: { status: "COMPLETED", orderType: "BUY" },
      _sum:  { fiatAmount: true },
    });

    return {
      total,
      completed,
      failed,
      pendingCredit,
      volumeByCurrency: volumeRows.map((r) => ({
        currency: r.fiatCurrency,
        total:    r._sum.fiatAmount?.toString() ?? "0",
      })),
    };
  }
}
