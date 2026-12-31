/**
 * Vault Bank API Connector Module
 *
 * This module handles OUTBOUND bank API connectivity:
 *   - Connecting to external bank APIs (Wells Fargo, First Citizens, etc.)
 *   - Pulling funds from bank accounts
 *   - Pushing funds to bank accounts
 *   - Balance inquiries via bank API
 *   - Managing payout beneficiaries
 *
 * For INBOUND fund receiving, see vault-server module.
 */
import { FastifyInstance } from "fastify";
import { prisma } from "../../core/database.js";
import { VaultBankService } from "./vault.service.js";
import { registerVaultBankRoutes } from "./vault.routes.js";
import { ledgerService } from "../ledger/ledger.module.js";
import { logger } from "../../core/logger.js";

export const vaultBankService = new VaultBankService(prisma, ledgerService);

export function registerVaultBankModule(app: FastifyInstance): void {
  registerVaultBankRoutes(app, vaultBankService);
  logger.info("Vault Bank API module registered");
}

export { VaultBankService };
