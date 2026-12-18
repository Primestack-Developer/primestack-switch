import type { FastifyInstance } from "fastify";
import { prisma } from "../../core/database.js";
import { ledgerService } from "../ledger/ledger.module.js";
import { NowPaymentsService } from "./nowpayments.service.js";
import { registerNowPaymentsRoutes } from "./nowpayments.routes.js";
import { logger } from "../../core/logger.js";

/**
 * NowPayments Integration Module
 *
 * Integrates NowPayments crypto payment processing:
 *
 * Public endpoints:
 *   POST /nowpayments/webhook          — IPN callback (HMAC-SHA512 verified)
 *   GET  /nowpayments/status           — API health check
 *   GET  /nowpayments/currencies       — Available crypto currencies
 *   GET  /nowpayments/min-amount       — Minimum payment amount
 *   GET  /nowpayments/estimate         — Estimated crypto price
 *
 * Admin endpoints (JWT):
 *   POST /nowpayments/payment          — Create a crypto payment (returns pay_address)
 *   POST /nowpayments/invoice          — Create hosted invoice (returns invoice_url)
 *   GET  /nowpayments/payment/:id      — Get payment status from NowPayments API
 *   GET  /nowpayments/payments         — List payments from NowPayments API
 *   GET  /nowpayments/balance          — NowPayments account balance
 *   POST /nowpayments/payout           — Create crypto payout
 *   POST /nowpayments/fiat-payout      — Fiat payout via TransFi off-ramp
 *   GET  /admin/nowpayments/orders     — Local order history
 *   GET  /admin/nowpayments/stats      — Aggregated stats
 *   GET  /admin/nowpayments/config     — Credential status
 *
 * On payment_status = "finished":
 *   Debits NOWPAYMENTS-FUNDING-{CURRENCY}
 *   Credits MERCHANT-{NOWPAYMENTS_CREDIT_MERCHANT_CODE}-{CURRENCY}
 *
 * Required .env:
 *   NOWPAYMENTS_API_KEY
 *   NOWPAYMENTS_IPN_SECRET
 *   NOWPAYMENTS_JWT_TOKEN      (for payouts)
 *   NOWPAYMENTS_SANDBOX=true   (optional, defaults to production)
 */
export const nowPaymentsService = new NowPaymentsService(prisma, ledgerService);

export function registerNowPaymentsModule(app: FastifyInstance): void {
  registerNowPaymentsRoutes(app, nowPaymentsService);
  logger.info("NowPayments module registered");
}

export { NowPaymentsService };
