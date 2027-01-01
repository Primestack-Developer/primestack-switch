/**
 * Vault-Wise Routes
 *
 * API endpoints for merchants to:
 *   1. Get their Wise receiving account details (IBAN/account number)
 *   2. Check their vault balance
 *   3. View received funds history
 *   4. Initiate payouts from vault
 *
 * These routes are HMAC-authenticated (merchant API access).
 */

import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { sendSuccess, sendCreated, parsePagination } from "../../shared/utils/response.js";
import { ForbiddenError, ValidationError, NotFoundError } from "../../core/errors.js";
import { VaultServerService } from "./vault-server.service.js";
import {
  provisionMerchantWiseReceivingAccount,
  getMerchantWiseAndVaultBalance,
  pullFromWiseToVault,
} from "./vault-wise-bridge.js";
import { prisma } from "../../core/database.js";
import { logger } from "../../core/logger.js";

// ── Merchant Context Extraction ──────────────────────────────────────────────

/**
 * Extracts merchant code from the authenticated request.
 * Works with both HMAC auth (API key) and JWT auth (admin).
 */
function getMerchantCode(request: FastifyRequest): string {
  const user = request.user as { merchantCode?: string; role?: string; id?: string } | undefined;
  
  // For HMAC auth, merchantCode is attached to the HMAC key
  if (user?.merchantCode) {
    return user.merchantCode;
  }
  
  // For admin JWT auth, check for merchantId in query/body
  const query = request.query as Record<string, unknown>;
  const body = request.body as Record<string, unknown> | undefined;
  
  const merchantCode = query.merchantCode as string | undefined ?? body?.merchantCode as string | undefined;
  
  if (!merchantCode) {
    throw new ValidationError("merchantCode is required");
  }
  
  return merchantCode;
}

/**
 * Checks if the request is from an admin user.
 */
function isAdmin(request: FastifyRequest): boolean {
  const user = request.user as { role?: string } | undefined;
  return user?.role ? ["SUPER_ADMIN", "ADMIN", "OPERATOR"].includes(user.role) : false;
}

// ── Route Registration ────────────────────────────────────────────────────────

export function registerVaultWiseRoutes(
  app: FastifyInstance,
  vaultService: VaultServerService,
): void {
  
  // ── Merchant Routes (HMAC authenticated) ───────────────────────────────────
  
  /**
   * GET /merchant/vault/receiving-account
   * 
   * Returns the Wise receiving account details for the merchant.
   * Merchants share these details with senders to receive funds.
   */
  app.get("/merchant/vault/receiving-account", {
    preHandler: app.authenticate,
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const merchantCode = getMerchantCode(request);
    const query = request.query as Record<string, unknown>;
    const currency = (query.currency as string | undefined)?.toUpperCase() ?? "USD";
    
    const result = await provisionMerchantWiseReceivingAccount(
      prisma,
      vaultService,
      merchantCode,
      currency,
    );
    
    return sendSuccess(reply, {
      merchantCode,
      currency,
      vaultAccountCode: result.vaultAccountCode,
      connectorId: result.connectorId,
      receivingDetails: result.wiseDetails ? {
        iban: result.wiseDetails.iban,
        accountNumber: result.wiseDetails.accountNumber,
        routingNumber: result.wiseDetails.routingNumber,
        swiftCode: result.wiseDetails.swiftCode,
        bankName: result.wiseDetails.bankName ?? "Wise",
        accountHolder: result.wiseDetails.accountHolder,
        country: result.wiseDetails.country,
        instructions: result.wiseDetails.iban
          ? `Send ${currency} via SEPA/SWIFT to IBAN: ${result.wiseDetails.iban}`
          : result.wiseDetails.accountNumber
          ? `Send ${currency} via ACH to Account: ${result.wiseDetails.accountNumber}, Routing: ${result.wiseDetails.routingNumber}`
          : "Contact support for receiving instructions",
      } : null,
      message: result.wiseDetails
        ? `Share these details with the sender to receive ${currency} funds`
        : "Wise receiving account not yet provisioned. Contact support.",
    });
  });
  
  /**
   * GET /merchant/vault/balance
   * 
   * Returns the merchant's vault and Wise balances.
   */
  app.get("/merchant/vault/balance", {
    preHandler: app.authenticate,
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const merchantCode = getMerchantCode(request);
    const query = request.query as Record<string, unknown>;
    const currency = (query.currency as string | undefined)?.toUpperCase() ?? "USD";
    
    const balances = await getMerchantWiseAndVaultBalance(prisma, merchantCode, currency);
    
    return sendSuccess(reply, {
      merchantCode,
      currency,
      wiseBalance: balances.wiseBalance,
      vaultBalance: balances.vaultBalance,
      walletBalance: balances.walletBalance,
      totalAvailable: new (await import("../../core/decimal.js")).Decimal(balances.vaultBalance)
        .plus(balances.walletBalance)
        .toFixed(4),
    });
  });
  
  /**
   * POST /merchant/vault/pull-from-wise
   * 
   * Pulls funds from Wise balance to vault.
   */
  app.post("/merchant/vault/pull-from-wise", {
    preHandler: app.authenticate,
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const merchantCode = getMerchantCode(request);
    const body = request.body as Record<string, unknown> | undefined ?? {};
    const currency = (body.currency as string | undefined)?.toUpperCase() ?? "USD";
    
    const result = await pullFromWiseToVault(prisma, vaultService, merchantCode, currency);
    
    if (result.success) {
      return sendCreated(reply, {
        merchantCode,
        currency,
        amount: result.amount,
        message: result.message,
      });
    } else {
      throw new ValidationError(result.message);
    }
  });
  
  /**
   * GET /merchant/vault/funds
   * 
   * Lists received funds in the merchant's vault.
   */
  app.get("/merchant/vault/funds", {
    preHandler: app.authenticate,
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const merchantCode = getMerchantCode(request);
    const query = request.query as Record<string, unknown>;
    const { page, pageSize } = parsePagination(query);
    const currency = (query.currency as string | undefined)?.toUpperCase();
    
    // Get merchant's vault account codes
    const merchant = await prisma.merchant.findFirst({
      where: { code: merchantCode },
      select: { id: true },
    });
    
    if (!merchant) {
      throw new NotFoundError("Merchant", merchantCode);
    }
    
    const vaultAccounts = await prisma.account.findMany({
      where: {
        code: { startsWith: `VAULT:MERCHANT:${merchantCode}:` },
        ...(currency ? { currency } : {}),
      },
      select: { code: true },
    });
    
    const vaultCodes = vaultAccounts.map(a => a.code);
    
    // Get fund stores for these vault accounts
    const fundStores = await vaultService.listFundStores({
      connectorId: undefined,
      status: "ACTIVE",
      currency,
      page,
      pageSize,
    });
    
    // Filter to only this merchant's funds
    const merchantFunds = fundStores.data.filter(fs => 
      vaultCodes.includes(fs.vaultAccountCode),
    );
    
    return sendSuccess(reply, {
      merchantCode,
      funds: merchantFunds,
      meta: fundStores.meta,
    });
  });
  
  // ── Admin Routes (JWT authenticated) ───────────────────────────────────────
  
  /**
   * POST /admin/vault/wise/provision-merchant
   * 
   * Admin endpoint to provision Wise receiving account for a merchant.
   */
  app.post("/admin/vault/wise/provision-merchant", {
    preHandler: app.authenticate,
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isAdmin(request)) {
      throw new ForbiddenError("Only admins can provision merchant Wise accounts");
    }
    
    const body = request.body as Record<string, unknown>;
    const merchantCode = body.merchantCode as string;
    const currency = (body.currency as string | undefined)?.toUpperCase() ?? "USD";
    
    if (!merchantCode) {
      throw new ValidationError("merchantCode is required");
    }
    
    const result = await provisionMerchantWiseReceivingAccount(
      prisma,
      vaultService,
      merchantCode,
      currency,
    );
    
    logger.info(
      { merchantCode, currency, adminUser: (request.user as { id?: string })?.id },
      "Admin provisioned Wise receiving account for merchant",
    );
    
    return sendCreated(reply, {
      merchantCode,
      currency,
      vaultAccountCode: result.vaultAccountCode,
      connectorId: result.connectorId,
      wiseDetails: result.wiseDetails,
    });
  });
  
  /**
   * GET /admin/vault/wise/merchants/:merchantCode/balance
   * 
   * Admin endpoint to check a merchant's balances.
   */
  app.get("/admin/vault/wise/merchants/:merchantCode/balance", {
    preHandler: app.authenticate,
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isAdmin(request)) {
      throw new ForbiddenError("Only admins can view merchant balances");
    }
    
    const params = request.params as { merchantCode: string };
    const query = request.query as Record<string, unknown>;
    const currency = (query.currency as string | undefined)?.toUpperCase() ?? "USD";
    
    const balances = await getMerchantWiseAndVaultBalance(
      prisma,
      params.merchantCode,
      currency,
    );
    
    return sendSuccess(reply, {
      merchantCode: params.merchantCode,
      currency,
      ...balances,
    });
  });
  
  /**
   * POST /admin/vault/wise/merchants/:merchantCode/pull
   * 
   * Admin endpoint to pull funds from Wise to vault for a merchant.
   */
  app.post("/admin/vault/wise/merchants/:merchantCode/pull", {
    preHandler: app.authenticate,
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isAdmin(request)) {
      throw new ForbiddenError("Only admins can pull funds for merchants");
    }
    
    const params = request.params as { merchantCode: string };
    const body = request.body as Record<string, unknown> | undefined ?? {};
    const currency = (body.currency as string | undefined)?.toUpperCase() ?? "USD";
    
    const result = await pullFromWiseToVault(
      prisma,
      vaultService,
      params.merchantCode,
      currency,
    );
    
    if (result.success) {
      return sendSuccess(reply, {
        merchantCode: params.merchantCode,
        currency,
        amount: result.amount,
        message: result.message,
      });
    } else {
      throw new ValidationError(result.message);
    }
  });
}
