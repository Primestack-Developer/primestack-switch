import type { FastifyInstance } from "fastify";
import { prisma } from "../../core/database.js";
import { logger } from "../../core/logger.js";
import { PaymentIngestionService } from "./payment-ingestion.service.js";
import { registerPaymentsRoutes } from "./payments.routes.js";

/**
 * Payments module — inbound receiving.
 *
 * The ingestion service drives a parsed bank message (SWIFT MT or ISO 20022)
 * through sanctions → fraud → ledger post. Parsing is pure; only a verified
 * bank message credits the ledger.
 */
export const paymentIngestionService = new PaymentIngestionService(prisma);

export function registerPaymentsModule(app: FastifyInstance): void {
  registerPaymentsRoutes(app, paymentIngestionService);
  logger.info("Payments module registered");
}

export { PaymentIngestionService };
