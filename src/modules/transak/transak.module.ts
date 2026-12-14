import { type FastifyInstance } from "fastify";
import { prisma } from "../../core/database.js";
import { ledgerService } from "../ledger/ledger.module.js";
import { TransakService } from "./transak.service.js";
import { registerTransakRoutes } from "./transak.routes.js";
import { logger } from "../../core/logger.js";

/**
 * Transak Integration Module
 *
 * Registers:
 *   POST  /transak/webhook                   — Transak event webhook (public)
 *   POST  /transak/widget-url                — Generate widget session URL
 *   GET   /transak/vasps                     — VASP list (Travel Rule)
 *   GET   /admin/transak/orders              — List all orders (admin)
 *   GET   /admin/transak/orders/:id          — Get single order (admin)
 *   GET   /admin/transak/stats               — Aggregated stats (admin)
 *   GET   /admin/transak/live/:id            — Fetch live from Transak API (admin)
 *   GET   /admin/transak/config              — Config status check (admin)
 *
 * On ORDER_COMPLETED (BUY / on-ramp):
 *   Debits TRANSAK-FUNDING-{CURRENCY} and credits
 *   MERCHANT-{TRANSAK_CREDIT_MERCHANT_CODE}-{CURRENCY}
 */
export const transakService = new TransakService(prisma, ledgerService);

export function registerTransakModule(app: FastifyInstance): void {
  registerTransakRoutes(app, transakService);
  logger.info("Transak module registered");
}

export { TransakService };
