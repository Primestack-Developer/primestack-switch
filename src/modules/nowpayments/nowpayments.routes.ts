import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { z } from "zod";
import { NowPaymentsService, type NowPaymentsIpnPayload } from "./nowpayments.service.js";
import { sendSuccess, sendCreated, sendPaginated, parsePagination } from "../../shared/utils/response.js";
import { ForbiddenError, ValidationError } from "../../core/errors.js";
import { logger } from "../../core/logger.js";

const ADMIN_ROLES = new Set(["SUPER_ADMIN", "ADMIN", "OPERATOR"]);

function requireAdmin(request: FastifyRequest): void {
  const role = (request.user as { role?: string } | undefined)?.role;
  if (!role || !ADMIN_ROLES.has(role)) throw new ForbiddenError("Admin access required");
}

export function registerNowPaymentsRoutes(app: FastifyInstance, service: NowPaymentsService): void {

  // ── IPN Webhook (PUBLIC — NowPayments signs with HMAC-SHA512) ────────────
  /**
   * POST /nowpayments/webhook
   * NowPayments POSTs payment status updates here.
   * Signature in header: x-nowpayments-sig (HMAC-SHA512)
   * Register this URL in NowPayments dashboard → Settings → IPN
   */
  app.post(
    "/nowpayments/webhook",
    { config: { rateLimit: { max: 300, timeWindow: "1 minute" } } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const sig  = request.headers["x-nowpayments-sig"] as string | undefined;
      const rawBody = JSON.stringify(request.body ?? {});

      if (!service.verifyIpnSignature(rawBody, sig ?? "")) {
        logger.warn({ ip: request.ip }, "NowPayments IPN signature mismatch");
        return reply.status(401).send({ success: false, error: "Invalid IPN signature" });
      }

      const payload = request.body as NowPaymentsIpnPayload;
      if (!payload?.payment_id) {
        return reply.status(400).send({ success: false, error: "Missing payment_id" });
      }

      const result = await service.processIpn(payload, request.ip);

      logger.info({ paymentId: result.paymentId, status: result.status, ledgerCredited: result.ledgerCredited }, "NowPayments IPN processed");

      return reply.status(200).send({
        success:        true,
        paymentId:      result.paymentId,
        status:         result.status,
        ledgerCredited: result.ledgerCredited,
        journalEntryRef: result.journalEntryRef,
      });
    },
  );

  // ── API Status ───────────────────────────────────────────────────────────
  app.get("/nowpayments/status", async (_request, reply) => {
    const status = await service.getApiStatus();
    return sendSuccess(reply, status);
  });

  // ── Currencies ───────────────────────────────────────────────────────────
  app.get("/nowpayments/currencies", async (request, reply) => {
    const q = request.query as { fixedRate?: string };
    const data = await service.getCurrencies(q.fixedRate === "true");
    return sendSuccess(reply, data);
  });

  // ── Minimum amount ───────────────────────────────────────────────────────
  app.get("/nowpayments/min-amount", async (request, reply) => {
    const q = request.query as { currency_from?: string; currency_to?: string };
    if (!q.currency_from || !q.currency_to) throw new ValidationError("currency_from and currency_to are required");
    const data = await service.getMinAmount(q.currency_from, q.currency_to);
    return sendSuccess(reply, data);
  });

  // ── Estimate ─────────────────────────────────────────────────────────────
  app.get("/nowpayments/estimate", async (request, reply) => {
    const q = request.query as { amount?: string; currency_from?: string; currency_to?: string };
    if (!q.amount || !q.currency_from || !q.currency_to) throw new ValidationError("amount, currency_from, currency_to required");
    const data = await service.getEstimate(Number(q.amount), q.currency_from, q.currency_to);
    return sendSuccess(reply, data);
  });

  // ── Create Payment ───────────────────────────────────────────────────────
  /**
   * POST /nowpayments/payment
   * Create a crypto payment — returns a pay_address for the customer.
   * Customer sends crypto to that address. NowPayments notifies via IPN.
   */
  app.post(
    "/nowpayments/payment",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      requireAdmin(request);
      const schema = z.object({
        priceAmount:      z.number().positive(),
        priceCurrency:    z.string().length(3).default("usd"),
        payCurrency:      z.string().optional(),
        orderId:          z.string().max(100).optional(),
        orderDescription: z.string().max(500).optional(),
        successUrl:       z.string().url().optional(),
        cancelUrl:        z.string().url().optional(),
      });
      const parsed = schema.safeParse(request.body);
      if (!parsed.success) throw new ValidationError("Invalid payment data", { errors: parsed.error.errors });
      const payment = await service.createPayment(parsed.data);
      return sendCreated(reply, payment);
    },
  );

  // ── Create Invoice ───────────────────────────────────────────────────────
  /**
   * POST /nowpayments/invoice
   * Create a hosted invoice — returns invoice_url to redirect customer.
   * Best for the $2M use case — customer can pay from NowPayments hosted page.
   */
  app.post(
    "/nowpayments/invoice",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      requireAdmin(request);
      const schema = z.object({
        priceAmount:      z.number().positive(),
        priceCurrency:    z.string().default("usd"),
        payCurrency:      z.string().optional(),
        orderId:          z.string().max(100).optional(),
        orderDescription: z.string().max(500).optional(),
        successUrl:       z.string().url().optional(),
        cancelUrl:        z.string().url().optional(),
      });
      const parsed = schema.safeParse(request.body);
      if (!parsed.success) throw new ValidationError("Invalid invoice data", { errors: parsed.error.errors });
      const invoice = await service.createInvoice(parsed.data);
      return sendCreated(reply, invoice);
    },
  );

  // ── Payment Status ───────────────────────────────────────────────────────
  app.get(
    "/nowpayments/payment/:paymentId",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      requireAdmin(request);
      const { paymentId } = request.params as { paymentId: string };
      const data = await service.getPaymentStatus(paymentId);
      return sendSuccess(reply, data);
    },
  );

  // ── List Payments ────────────────────────────────────────────────────────
  app.get(
    "/nowpayments/payments",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      requireAdmin(request);
      const { page, pageSize } = parsePagination(request.query as Record<string, unknown>);
      const data = await service.listPayments({ limit: pageSize, page });
      return sendSuccess(reply, data);
    },
  );

  // ── Balance ──────────────────────────────────────────────────────────────
  app.get(
    "/nowpayments/balance",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      requireAdmin(request);
      const data = await service.getBalance();
      return sendSuccess(reply, data);
    },
  );

  // ── Create Payout ────────────────────────────────────────────────────────
  app.post(
    "/nowpayments/payout",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      requireAdmin(request);
      const schema = z.object({
        address:  z.string().min(10),
        currency: z.string().min(3),
        amount:   z.number().positive(),
        extraId:  z.string().optional(),
      });
      const parsed = schema.safeParse(request.body);
      if (!parsed.success) throw new ValidationError("Invalid payout data", { errors: parsed.error.errors });
      const payout = await service.createPayout(parsed.data);
      return sendCreated(reply, payout);
    },
  );

  // ── Fiat Payout (TransFi off-ramp) ───────────────────────────────────────
  app.post(
    "/nowpayments/fiat-payout",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      requireAdmin(request);
      const schema = z.object({
        fiatCurrency:   z.string().min(3),
        cryptoCurrency: z.string().min(3),
        amount:         z.number().positive(),
        provider:       z.string().optional(),
      });
      const parsed = schema.safeParse(request.body);
      if (!parsed.success) throw new ValidationError("Invalid fiat payout data", { errors: parsed.error.errors });
      const result = await service.createFiatPayout(parsed.data);
      return sendCreated(reply, result);
    },
  );

  // ── Admin: local order list ───────────────────────────────────────────────
  app.get(
    "/admin/nowpayments/orders",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      requireAdmin(request);
      const { page, pageSize } = parsePagination(request.query as Record<string, unknown>);
      const q = request.query as Record<string, unknown>;
      const result = await service.listOrders({
        status:         q.status as string | undefined,
        payCurrency:    q.payCurrency as string | undefined,
        ledgerCredited: q.ledgerCredited !== undefined ? q.ledgerCredited === "true" : undefined,
        page,
        pageSize,
      });
      return sendPaginated(reply, result.data, result.meta);
    },
  );

  // ── Admin: stats ──────────────────────────────────────────────────────────
  app.get(
    "/admin/nowpayments/stats",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      requireAdmin(request);
      const stats = await service.getStats();
      return sendSuccess(reply, stats);
    },
  );

  // ── Admin: config check ───────────────────────────────────────────────────
  app.get(
    "/admin/nowpayments/config",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      requireAdmin(request);
      const { config: cfg } = await import("../../config/index.js");
      return sendSuccess(reply, {
        configured:          Boolean(cfg.nowpayments.apiKey && cfg.nowpayments.ipnSecret),
        apiKeyConfigured:    Boolean(cfg.nowpayments.apiKey),
        ipnSecretConfigured: Boolean(cfg.nowpayments.ipnSecret),
        jwtTokenConfigured:  Boolean(cfg.nowpayments.jwtToken),
        apiBaseUrl:          cfg.nowpayments.apiBaseUrl,
        ipnCallbackUrl:      cfg.nowpayments.ipnCallbackUrl,
        creditMerchantCode:  cfg.nowpayments.creditMerchantCode,
        defaultPayCurrency:  cfg.nowpayments.defaultPayCurrency,
      });
    },
  );
}
