import { type FastifyInstance, type FastifyRequest, type FastifyReply } from "fastify";
import { z } from "zod";
import { TransakService } from "./transak.service.js";
import { sendSuccess, sendCreated, sendPaginated, parsePagination } from "../../shared/utils/response.js";
import { ForbiddenError, ValidationError } from "../../core/errors.js";
import { logger } from "../../core/logger.js";

const ADMIN_ROLES = new Set(["SUPER_ADMIN", "ADMIN", "OPERATOR", "REVIEWER", "READONLY"]);

function requireAdmin(request: FastifyRequest): void {
  const role = (request.user as { role?: string } | undefined)?.role;
  if (!role || !ADMIN_ROLES.has(role)) {
    throw new ForbiddenError("Admin access required");
  }
}

export function registerTransakRoutes(
  app: FastifyInstance,
  service: TransakService,
): void {

  // ── Webhook (PUBLIC — Transak signs with JWT, no HMAC) ───────────────────
  /**
   * POST /transak/webhook
   *
   * Transak POSTs { "data": "<JWT>" } to this endpoint.
   * The JWT is verified with the TRANSAK_PARTNER_ACCESS_TOKEN (HS256).
   * Register this URL in your Transak partner dashboard:
   *   https://primestack-switch.onrender.com/transak/webhook
   */
  app.post(
    "/transak/webhook",
    { config: { rateLimit: { max: 300, timeWindow: "1 minute" } } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const rawBody = JSON.stringify(request.body ?? {});

      let payload;
      try {
        payload = service.verifyWebhookJwt(rawBody);
      } catch (err) {
        logger.warn({ err, ip: request.ip }, "Transak webhook JWT verification failed");
        return reply.status(401).send({ success: false, error: "Invalid webhook signature" });
      }

      const result = await service.processWebhook(payload, request.ip);

      logger.info(
        { orderId: result.orderId, eventId: result.eventId, ledgerCredited: result.ledgerCredited },
        "Transak webhook processed",
      );

      return reply.status(200).send({
        success:        true,
        orderId:        result.orderId,
        eventId:        result.eventId,
        ledgerCredited: result.ledgerCredited,
        journalEntryRef: result.journalEntryRef,
      });
    },
  );

  // ── Widget URL (admin or merchant) ───────────────────────────────────────
  /**
   * POST /transak/widget-url
   * Generate a Transak widget session URL.
   * Caller must be authenticated (admin JWT or merchant HMAC).
   */
  app.post(
    "/transak/widget-url",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      requireAdmin(request);

      const schema = z.object({
        cryptoCurrencyCode:       z.string().optional(),
        defaultCryptoCurrency:    z.string().optional(),
        fiatCurrency:             z.string().length(3).optional(),
        defaultFiatAmount:        z.number().positive().optional(),
        walletAddress:            z.string().optional(),
        partnerOrderId:           z.string().max(255).optional(),
        partnerUserId:            z.string().max(255).optional(),
        disableWalletAddressForm: z.boolean().optional(),
        isFeeCalculationHidden:   z.boolean().optional(),
      }).passthrough();

      const parsed = schema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError("Invalid widget URL parameters", { errors: parsed.error.errors });
      }

      const result = await service.createWidgetUrl(parsed.data);
      return sendCreated(reply, result);
    },
  );

  // ── Admin: list orders ───────────────────────────────────────────────────
  app.get(
    "/admin/transak/orders",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      requireAdmin(request);
      const { page, pageSize } = parsePagination(request.query as Record<string, unknown>);
      const q = request.query as Record<string, unknown>;
      const result = await service.listOrders({
        status:         q.status as string | undefined,
        orderType:      q.orderType as string | undefined,
        cryptoCurrency: q.cryptoCurrency as string | undefined,
        fiatCurrency:   q.fiatCurrency as string | undefined,
        ledgerCredited: q.ledgerCredited !== undefined
          ? q.ledgerCredited === "true"
          : undefined,
        page,
        pageSize,
      });
      return sendPaginated(reply, result.data, result.meta);
    },
  );

  // ── Admin: get single order ──────────────────────────────────────────────
  app.get(
    "/admin/transak/orders/:transakOrderId",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      requireAdmin(request);
      const { transakOrderId } = request.params as { transakOrderId: string };
      const order = await service.getOrder(transakOrderId);
      return sendSuccess(reply, order);
    },
  );

  // ── Admin: stats ─────────────────────────────────────────────────────────
  app.get(
    "/admin/transak/stats",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      requireAdmin(request);
      const stats = await service.getStats();
      return sendSuccess(reply, stats);
    },
  );

  // ── Admin: fetch live order from Transak API ─────────────────────────────
  app.get(
    "/admin/transak/live/:transakOrderId",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      requireAdmin(request);
      const { transakOrderId } = request.params as { transakOrderId: string };
      const order = await service.getTransakOrder(transakOrderId);
      return sendSuccess(reply, order);
    },
  );

  // ── VASPs (Travel Rule — public, no auth) ────────────────────────────────
  app.get(
    "/transak/vasps",
    async (request: FastifyRequest, reply: FastifyReply) => {
      const q = request.query as { search?: string };
      const result = await service.listVasps(q.search, request.ip);
      return sendSuccess(reply, result);
    },
  );

  // ── Health / config check ────────────────────────────────────────────────
  app.get(
    "/admin/transak/config",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      requireAdmin(request);
      const { config: cfg } = await import("../../config/index.js");
      return sendSuccess(reply, {
        configured:          Boolean(cfg.transak.apiKey && cfg.transak.partnerAccessToken),
        environment:         cfg.transak.environment,
        apiKeyConfigured:    Boolean(cfg.transak.apiKey),
        tokenConfigured:     Boolean(cfg.transak.partnerAccessToken),
        creditMerchantCode:  cfg.transak.creditMerchantCode,
        webhookUrl:          cfg.transak.webhookUrl,
        apiBaseUrl:          cfg.transak.apiBaseUrl,
        widgetBaseUrl:       cfg.transak.widgetBaseUrl,
      });
    },
  );
}
