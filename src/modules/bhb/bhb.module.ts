import type { FastifyInstance } from "fastify";
import { BhbService } from "./bhb.service.js";
import { registerBhbRoutes } from "./bhb.routes.js";
import { logger } from "../../core/logger.js";

/**
 * BHB Transfer File Module
 *
 * Implements all 14 BH Private Group transfer file formats:
 *
 *   Sample 0    CSV          MT103STP outgoing transfer instruction
 *   KTT Set     Telex TXT    KTT 199 (pre-advise), 103 (cash), 202 (settlement), 940 (statement)
 *   Sample A    JSON         MT103STP CREDIT transfer
 *   Sample B    JSON-RPC 2.0 MT103STP CREDIT transfer
 *   Sample C    JSON         MT103STP + beneficiary info (56A/57)
 *   Sample D    JSON-RPC 2.0 MT103STP + beneficiary info
 *   Sample E    JSON         Basic pacs.008 customer credit transfer
 *   Sample F    JSON         pacs.008.001.09 + CBPR BAH header
 *   Sample 1    XML          pacs.008.001.08 (NexorONE native)
 *   Sample 2    XML          pacs.008.001.08 non-SWIFT FI ID
 *   Sample 3    XML          pacs.008.001.08 + AppHdr + UETR
 *   Sample 4    XML          pacs.008.001.10 V10
 *
 * Routes (all JWT-protected, ADMIN/OPERATOR/SUPER_ADMIN):
 *   GET  /bhb/formats          List all 14 format codes + descriptions
 *   POST /bhb/generate         Generate a single format file
 *   POST /bhb/generate-all     Generate all 14 formats at once
 */
export const bhbService = new BhbService();

export function registerBhbModule(app: FastifyInstance): void {
  registerBhbRoutes(app, bhbService);
  logger.info("BHB Transfer File module registered — 14 formats available");
}

export { BhbService };
