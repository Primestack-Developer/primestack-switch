import { createHmac, timingSafeEqual } from "crypto";
import { type PrismaClient } from "@prisma/client";
import { config } from "../../config/index.js";
import { Decimal } from "../../core/decimal.js";
import { AppError, NotFoundError, ValidationError } from "../../core/errors.js";
import { logger } from "../../core/logger.js";
import { LedgerService } from "../ledger/ledger.service.js";

// ── Types ────────────────────────────────────────────────────────────────────

export interface NowPaymentsIpnPayload {
  payment_id:        number | string;
  parent_payment_id?: number | string | null;
  invoice_id?:       number | string | null;
  payment_status:    string;
  pay_address?:      string;
  pay_currency:      string;
  pay_amount?:       number | string;
  actually_paid?:    number | string;
  price_currency:    string;
  price_amount:      number | string;
  order_id?:         string | null;
  order_description?: string | null;
  purchase_id?:      string | null;
  outcome_currency?: string | null;
  outcome_amount?:   number | string | null;
  [key: string]: unknown;
}

const NOWPAYMENTS_FUNDING = "NOWPAYMENTS-FUNDING";
const TERMINAL_EVENTS     = new Set(["finished", "failed", "refunded", "expired"]);

export class NowPaymentsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly ledgerService: LedgerService,
  ) {}

  // ── Webhook signature verification ───────────────────────────────────────

  verifyIpnSignature(rawBody: string, receivedSig: string): boolean {
    const secret = config.nowpayments.ipnSecret;
    if (!secret) {
      logger.warn("NOWPAYMENTS_IPN_SECRET not configured — skipping signature check");
      return true; // allow in dev; production will reject
    }
    try {
      const parsed = JSON.parse(rawBody) as Record<string, unknown>;
      // Sort keys recursively and stringify
      const sorted = JSON.stringify(parsed, Object.keys(parsed).sort());
      const expected = createHmac("sha512", secret).update(sorted).digest("hex");
      const expBuf = Buffer.from(expected, "hex");
      const recBuf = Buffer.from(receivedSig, "hex");
      if (expBuf.length !== recBuf.length) return false;
      return timingSafeEqual(expBuf, recBuf);
    } catch {
      return false;
    }
  }

  // ── Process IPN webhook ───────────────────────────────────────────────────

  async processIpn(payload: NowPaymentsIpnPayload, callerIp: string): Promise<{
    paymentId: string;
    status: string;
    ledgerCredited: boolean;
    journalEntryRef: string | null;
  }> {
    const paymentId = String(payload.payment_id);
    const status    = payload.payment_status;

    // Upsert order record
    const order = await this.prisma.nowPaymentsOrder.upsert({
      where:  { nowPaymentsId: paymentId },
      create: {
        nowPaymentsId:    paymentId,
        invoiceId:        payload.invoice_id ? String(payload.invoice_id) : null,
        paymentStatus:    status,
        payAddress:       payload.pay_address ?? null,
        payCurrency:      payload.pay_currency,
        payAmount:        payload.pay_amount != null ? new Decimal(String(payload.pay_amount)).toFixed(10) : undefined,
        actuallyPaid:     payload.actually_paid != null ? new Decimal(String(payload.actually_paid)).toFixed(10) : undefined,
        priceCurrency:    payload.price_currency,
        priceAmount:      new Decimal(String(payload.price_amount)).toFixed(4),
        orderId:          payload.order_id ?? null,
        orderDescription: payload.order_description ?? null,
        purchaseId:       payload.purchase_id ?? null,
        outcomeCurrency:  payload.outcome_currency ?? null,
        outcomeAmount:    payload.outcome_amount != null ? new Decimal(String(payload.outcome_amount)).toFixed(10) : undefined,
        parentPaymentId:  payload.parent_payment_id ? String(payload.parent_payment_id) : null,
        rawPayload:       payload as object,
        ledgerCredited:   false,
      },
      update: {
        paymentStatus:    status,
        actuallyPaid:     payload.actually_paid != null ? new Decimal(String(payload.actually_paid)).toFixed(10) : undefined,
        outcomeAmount:    payload.outcome_amount != null ? new Decimal(String(payload.outcome_amount)).toFixed(10) : undefined,
        outcomeCurrency:  payload.outcome_currency ?? undefined,
        rawPayload:       payload as object,
      },
    });

    logger.info({ paymentId, status, callerIp }, "NowPayments IPN received");

    // Credit ledger on finished payment
    let ledgerCredited = order.ledgerCredited;
    let journalEntryRef = order.journalEntryRef;

    if (status === "finished" && !order.ledgerCredited) {
      const result = await this.creditPayment(order.id, payload);
      ledgerCredited  = result.credited;
      journalEntryRef = result.journalEntryRef;
    }

    return { paymentId, status, ledgerCredited, journalEntryRef };
  }

  // ── Credit ledger on finished payment ────────────────────────────────────

  private async creditPayment(localId: string, payload: NowPaymentsIpnPayload): Promise<{
    credited: boolean;
    journalEntryRef: string | null;
  }> {
    const currency   = payload.price_currency.toUpperCase();
    const fiatAmount = new Decimal(String(payload.price_amount));

    if (!fiatAmount.isFinite() || fiatAmount.lte(0)) {
      logger.warn({ localId }, "NowPayments fiat amount non-positive — skipping credit");
      return { credited: false, journalEntryRef: null };
    }

    const merchantCode  = config.nowpayments.creditMerchantCode;
    const walletAccCode = `MERCHANT-${merchantCode}-${currency}`;

    // Ensure wallet account exists
    const walletAcc = await this.prisma.account.findUnique({
      where: { code: walletAccCode },
      select: { code: true },
    });
    if (!walletAcc) {
      logger.error({ walletAccCode, localId }, "NowPayments credit target account not found");
      return { credited: false, journalEntryRef: null };
    }

    // Ensure funding account
    const fundCode = `${NOWPAYMENTS_FUNDING}-${currency}`;
    await this.prisma.account.upsert({
      where: { code: fundCode },
      create: { code: fundCode, name: `NowPayments Funding (${currency})`, type: "ASSET", subtype: "NOWPAYMENTS_FUNDING", currency },
      update: {},
    });

    const jeRef = `NWP-${String(payload.payment_id).replace(/\D/g, "").slice(0, 20)}`;

    // Idempotency check
    const existing = await this.prisma.journalEntry.findUnique({
      where: { reference: jeRef },
      select: { reference: true },
    });
    if (existing) {
      logger.info({ jeRef, localId }, "NowPayments credit already posted — idempotent skip");
      await this.prisma.nowPaymentsOrder.update({
        where: { id: localId },
        data:  { ledgerCredited: true, journalEntryRef: jeRef },
      });
      return { credited: true, journalEntryRef: jeRef };
    }

    try {
      await this.ledgerService.postEntry({
        reference:   jeRef,
        entryType:   "TRANSFER",
        description: `NowPayments crypto payment: ${fiatAmount.toFixed(4)} ${currency} — pay_id ${payload.payment_id}`,
        source:      "NOWPAYMENTS",
        postedBy:    "nowpayments-ipn",
        metadata: {
          nowPaymentsId:  String(payload.payment_id),
          payCurrency:    payload.pay_currency,
          payAmount:      payload.pay_amount ?? null,
          actuallyPaid:   payload.actually_paid ?? null,
          orderId:        payload.order_id ?? null,
          purchaseId:     payload.purchase_id ?? null,
        },
        lines: [
          { accountCode: fundCode,      debit: fiatAmount.toFixed(4), credit: "0" },
          { accountCode: walletAccCode, debit: "0", credit: fiatAmount.toFixed(4) },
        ],
      });

      await this.prisma.nowPaymentsOrder.update({
        where: { id: localId },
        data:  { ledgerCredited: true, journalEntryRef: jeRef },
      });

      logger.info({ jeRef, walletAccCode, amount: fiatAmount.toString(), currency }, "NowPayments payment credited to merchant wallet");
      return { credited: true, journalEntryRef: jeRef };
    } catch (err) {
      logger.error({ err, localId, jeRef }, "NowPayments ledger credit failed");
      return { credited: false, journalEntryRef: null };
    }
  }

  // ── NowPayments API calls ─────────────────────────────────────────────────

  private async apiGet<T>(path: string): Promise<T> {
    const cfg = config.nowpayments;
    if (!cfg.apiKey) throw new AppError("NOWPAYMENTS_API_KEY not configured", 503, "NOWPAYMENTS_NOT_CONFIGURED");
    const res = await fetch(`${cfg.apiBaseUrl}${path}`, {
      headers: { "x-api-key": cfg.apiKey, "Accept": "application/json" },
    });
    if (!res.ok) {
      const body = await res.text();
      throw new AppError(`NowPayments API error ${res.status}: ${body}`, 502, "NOWPAYMENTS_API_ERROR");
    }
    return res.json() as Promise<T>;
  }

  private async apiPost<T>(path: string, body: object, useJwt = false): Promise<T> {
    const cfg = config.nowpayments;
    if (!cfg.apiKey) throw new AppError("NOWPAYMENTS_API_KEY not configured", 503, "NOWPAYMENTS_NOT_CONFIGURED");
    const headers: Record<string, string> = {
      "x-api-key":    cfg.apiKey,
      "Content-Type": "application/json",
      "Accept":       "application/json",
    };
    if (useJwt && cfg.jwtToken) headers["Authorization"] = `Bearer ${cfg.jwtToken}`;
    const res = await fetch(`${cfg.apiBaseUrl}${path}`, {
      method:  "POST",
      headers,
      body:    JSON.stringify(body),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new AppError(`NowPayments API error ${res.status}: ${txt}`, 502, "NOWPAYMENTS_API_ERROR");
    }
    return res.json() as Promise<T>;
  }

  /** GET /status — check API availability */
  async getApiStatus() {
    return this.apiGet<{ message: string }>("/status");
  }

  /** GET /currencies — list available payment currencies */
  async getCurrencies(fixedRate = false) {
    const path = fixedRate ? "/currencies?fixedRate=true" : "/currencies";
    return this.apiGet<{ currencies: string[] }>(path);
  }

  /** GET /min-amount — get minimum payment amount */
  async getMinAmount(currencyFrom: string, currencyTo: string) {
    return this.apiGet<{ min_amount: number; currency_from: string; currency_to: string }>(
      `/min-amount?currency_from=${currencyFrom}&currency_to=${currencyTo}`,
    );
  }

  /** GET /estimate — get estimated price */
  async getEstimate(amount: number, currencyFrom: string, currencyTo: string) {
    return this.apiGet<{ currency_from: string; amount_from: number; currency_to: string; estimated_amount: number }>(
      `/estimate?amount=${amount}&currency_from=${currencyFrom}&currency_to=${currencyTo}`,
    );
  }

  /**
   * POST /payment — create a crypto payment
   * This is the main endpoint for receiving customer payments
   */
  async createPayment(input: {
    priceAmount: number;
    priceCurrency: string;
    payCurrency?: string;
    orderId?: string;
    orderDescription?: string;
    successUrl?: string;
    cancelUrl?: string;
  }) {
    const cfg = config.nowpayments;
    return this.apiPost<{
      payment_id: string;
      payment_status: string;
      pay_address: string;
      pay_currency: string;
      pay_amount: number;
      price_amount: number;
      price_currency: string;
      order_id: string;
      purchase_id: string;
    }>("/payment", {
      price_amount:       input.priceAmount,
      price_currency:     input.priceCurrency,
      pay_currency:       input.payCurrency ?? cfg.defaultPayCurrency,
      order_id:           input.orderId,
      order_description:  input.orderDescription,
      ipn_callback_url:   cfg.ipnCallbackUrl,
      success_url:        input.successUrl,
      cancel_url:         input.cancelUrl,
    });
  }

  /**
   * POST /invoice — create an invoice (alternative flow)
   * Customer is redirected to NowPayments hosted page
   */
  async createInvoice(input: {
    priceAmount: number;
    priceCurrency: string;
    payCurrency?: string;
    orderId?: string;
    orderDescription?: string;
    successUrl?: string;
    cancelUrl?: string;
  }) {
    const cfg = config.nowpayments;
    return this.apiPost<{
      id: string;
      token_id: string;
      order_id: string;
      order_description: string;
      price_amount: number;
      price_currency: string;
      pay_currency: string;
      ipn_callback_url: string;
      invoice_url: string;
      success_url: string;
      cancel_url: string;
      created_at: string;
    }>("/invoice", {
      price_amount:       input.priceAmount,
      price_currency:     input.priceCurrency,
      pay_currency:       input.payCurrency ?? cfg.defaultPayCurrency,
      order_id:           input.orderId,
      order_description:  input.orderDescription,
      ipn_callback_url:   cfg.ipnCallbackUrl,
      success_url:        input.successUrl,
      cancel_url:         input.cancelUrl,
    });
  }

  /** GET /payment/:id — get payment status */
  async getPaymentStatus(paymentId: string) {
    return this.apiGet<{ payment_id: string; payment_status: string; pay_address: string; actually_paid: number }>(`/payment/${paymentId}`);
  }

  /** GET /payment — list payments */
  async listPayments(params?: { limit?: number; page?: number; sortBy?: string; orderBy?: string }) {
    const q = new URLSearchParams();
    if (params?.limit)   q.set("limit", String(params.limit));
    if (params?.page)    q.set("page", String(params.page));
    if (params?.sortBy)  q.set("sortBy", params.sortBy);
    if (params?.orderBy) q.set("orderBy", params.orderBy);
    const qs = q.toString() ? `?${q.toString()}` : "";
    return this.apiGet<{ data: unknown[] }>(`/payment${qs}`);
  }

  /** GET /balance — get NowPayments account balance */
  async getBalance() {
    return this.apiGet<{ currencies: Array<{ currency: string; amount: number }>}>("/balance");
  }

  /** POST /payout — create crypto payout */
  async createPayout(input: {
    address: string;
    currency: string;
    amount: number;
    ipnCallbackUrl?: string;
    extraId?: string;
  }) {
    return this.apiPost<{
      id: string;
      status: string;
      currency: string;
      amount: string;
      address: string;
    }>("/payout", {
      address:          input.address,
      currency:         input.currency,
      amount:           input.amount,
      ipn_callback_url: input.ipnCallbackUrl ?? config.nowpayments.ipnCallbackUrl,
      extra_id:         input.extraId,
    }, true);
  }

  /** POST /fiat-payouts — fiat payout via TransFi */
  async createFiatPayout(input: {
    fiatCurrency: string;
    cryptoCurrency: string;
    amount: number;
    provider?: string;
  }) {
    return this.apiPost<{ result: unknown }>("/fiat-payouts", {
      fiatCurrency:   input.fiatCurrency,
      cryptoCurrency: input.cryptoCurrency,
      amount:         input.amount,
      provider:       input.provider ?? "transfi",
    }, true);
  }

  // ── Local order queries ───────────────────────────────────────────────────

  async listOrders(filters: {
    status?: string;
    payCurrency?: string;
    ledgerCredited?: boolean;
    page?: number;
    pageSize?: number;
  }) {
    const page     = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 20));
    const where: Record<string, unknown> = {};
    if (filters.status)         where.paymentStatus  = filters.status;
    if (filters.payCurrency)    where.payCurrency     = filters.payCurrency;
    if (filters.ledgerCredited !== undefined) where.ledgerCredited = filters.ledgerCredited;

    const [data, total] = await Promise.all([
      this.prisma.nowPaymentsOrder.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip:    (page - 1) * pageSize,
        take:    pageSize,
      }),
      this.prisma.nowPaymentsOrder.count({ where }),
    ]);

    return { data, meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
  }

  async getOrder(nowPaymentsId: string) {
    const order = await this.prisma.nowPaymentsOrder.findUnique({ where: { nowPaymentsId } });
    if (!order) throw new NotFoundError("NowPayments order", nowPaymentsId);
    return order;
  }

  async getStats() {
    const [total, finished, failed, pendingCredit] = await Promise.all([
      this.prisma.nowPaymentsOrder.count(),
      this.prisma.nowPaymentsOrder.count({ where: { paymentStatus: "finished" } }),
      this.prisma.nowPaymentsOrder.count({ where: { paymentStatus: { in: ["failed", "expired", "refunded"] } } }),
      this.prisma.nowPaymentsOrder.count({ where: { paymentStatus: "finished", ledgerCredited: false } }),
    ]);

    const volumeRows = await this.prisma.nowPaymentsOrder.groupBy({
      by:    ["priceCurrency"],
      where: { paymentStatus: "finished" },
      _sum:  { priceAmount: true },
    });

    return {
      total, finished, failed, pendingCredit,
      volumeByCurrency: volumeRows.map((r) => ({
        currency: r.priceCurrency,
        total:    r._sum.priceAmount?.toString() ?? "0",
      })),
    };
  }
}
