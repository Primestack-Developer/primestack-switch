/**
 * Vault-Wise Bridge
 *
 * Connects Wise inbound payments to the Vault Server.
 * When a merchant receives funds via Wise (SEPA, SWIFT, ACH), this bridge:
 *   1. Receives the Wise webhook
 *   2. Identifies the merchant by virtual account / IBAN
 *   3. Credits the merchant's vault account
 *   4. Creates a VaultFundStore record for tracking
 *
 * Flow for US Bank → Wise → Vault:
 *   1. Merchant shares their Wise receiving details (IBAN/account number) with sender
 *   2. Sender initiates transfer from their US bank to Wise
 *   3. Wise credits the merchant's Wise balance
 *   4. Wise sends webhook to /wise/webhook
 *   5. This bridge credits the vault and creates fund store record
 *   6. Merchant can now use funds for payouts
 */

import type { PrismaClient } from "@prisma/client";
import { Decimal } from "../../core/decimal.js";
import { logger } from "../../core/logger.js";
import { VaultServerService } from "./vault-server.service.js";
import {
  isWiseProvisioningEnabled,
  getWiseBalance,
  type WiseIncomingTransfer,
} from "../wallet/wise-virtual-account.js";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface VaultWiseConfig {
  /** Default vault account prefix for merchant funds */
  defaultVaultPrefix: string;
  /** Supported currencies for vault-wise bridge */
  supportedCurrencies: string[];
}

// ── Vault Account Management ──────────────────────────────────────────────────

/**
 * Ensures a vault account exists for a merchant + currency combination.
 * Format: VAULT:MERCHANT:{merchantCode}:{currency}
 */
export async function ensureMerchantVaultAccount(
  prisma: PrismaClient,
  merchantCode: string,
  currency: string,
): Promise<string> {
  const code = `VAULT:MERCHANT:${merchantCode}:${currency}`;
  
  const existing = await prisma.account.findUnique({
    where: { code },
    select: { code: true },
  });
  
  if (existing) return code;
  
  await prisma.account.create({
    data: {
      code,
      name: `Merchant Vault: ${merchantCode} (${currency})`,
      type: "ASSET",
      subtype: "VAULT",
      currency,
      balance: 0,
    },
  });
  
  logger.info({ merchantCode, currency, code }, "Created merchant vault account");
  return code;
}

/**
 * Gets or creates a vault connector for a merchant's Wise receiving account.
 */
export async function getOrCreateMerchantWiseConnector(
  prisma: PrismaClient,
  service: VaultServerService,
  merchantCode: string,
  currency: string,
): Promise<{ connectorId: string; vaultAccountCode: string }> {
  const vaultAccountCode = await ensureMerchantVaultAccount(prisma, merchantCode, currency);
  
  // Check if connector already exists
  const existing = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "VaultConnector"
    WHERE "vaultAccountCode" = ${vaultAccountCode}
    AND currency = ${currency}
    AND status = 'ACTIVE'
    LIMIT 1
  `;
  
  if (existing.length > 0) {
    return { connectorId: existing[0]!.id, vaultAccountCode };
  }
  
  // Create new connector
  const connector = await service.createConnector({
    label: `Wise Receiving: ${merchantCode} (${currency})`,
    vaultAccountCode,
    currency,
    bankName: "Wise",
    accountNumber: `WISE-${merchantCode}-${currency}`,
    accountHolder: merchantCode,
    country: "US",
    bankApiMethod: "GET",
    autoCreditEnabled: true,
    autoFundEnabled: false,
    metadata: {
      merchantCode,
      provider: "WISE",
      receivingType: "VIRTUAL_ACCOUNT",
    },
  });
  
  logger.info(
    { connectorId: connector.id, merchantCode, currency, vaultAccountCode },
    "Created Wise vault connector for merchant",
  );
  
  return { connectorId: connector.id, vaultAccountCode };
}

// ── Wise Receiving Account Provisioning ───────────────────────────────────────

/**
 * Provisions a Wise receiving account for a merchant.
 * Returns IBAN/account details that the merchant can share with senders.
 */
export async function provisionMerchantWiseReceivingAccount(
  prisma: PrismaClient,
  service: VaultServerService,
  merchantCode: string,
  currency: string,
): Promise<{
  vaultAccountCode: string;
  connectorId: string;
  wiseDetails: {
    iban?: string;
    accountNumber?: string;
    routingNumber?: string;
    swiftCode?: string;
    bankName?: string;
    accountHolder?: string;
    country?: string;
  } | null;
}> {
  if (!isWiseProvisioningEnabled()) {
    logger.warn({ merchantCode, currency }, "Wise provisioning not enabled — returning vault account only");
    const { connectorId, vaultAccountCode } = await getOrCreateMerchantWiseConnector(
      prisma, service, merchantCode, currency,
    );
    return { connectorId, vaultAccountCode, wiseDetails: null };
  }
  
  // Get or create vault account and connector
  const { connectorId, vaultAccountCode } = await getOrCreateMerchantWiseConnector(
    prisma, service, merchantCode, currency,
  );
  
  // Check if we already have Wise details for this merchant
  const existingVa = await prisma.virtualAccount.findFirst({
    where: {
      wallet: {
        merchantId: (await prisma.merchant.findFirst({
          where: { code: merchantCode },
          select: { id: true },
        }))?.id,
      },
      currency,
      provider: "WISE",
      active: true,
    },
    include: { wallet: true },
  });
  
  if (existingVa?.details) {
    const details = existingVa.details as Record<string, unknown>;
    return {
      vaultAccountCode,
      connectorId,
      wiseDetails: {
        iban: details.iban as string | undefined,
        accountNumber: details.accountNumber as string | undefined,
        routingNumber: details.routingNumber as string | undefined,
        swiftCode: details.swiftCode as string | undefined,
        bankName: details.bankName as string | undefined,
        accountHolder: details.accountHolder as string | undefined,
        country: details.country as string | undefined,
      },
    };
  }
  
  // Provision new Wise receiving account
  const { provisionWiseAccountDetails } = await import("../wallet/wise-virtual-account.js");
  const wiseAccount = await provisionWiseAccountDetails(currency);
  
  if (!wiseAccount) {
    logger.warn({ merchantCode, currency }, "Wise account provisioning returned null");
    return { connectorId, vaultAccountCode, wiseDetails: null };
  }
  
  // Store Wise details in virtual account
  const merchant = await prisma.merchant.findFirst({
    where: { code: merchantCode },
    select: { id: true },
  });
  
  if (merchant) {
    // Get or create wallet for merchant
    let wallet = await prisma.wallet.findFirst({
      where: { merchantId: merchant.id, currency },
    });
    
    if (!wallet) {
      // Create wallet account first
      const walletAccountCode = `WALLET:${merchantCode}:${currency}`;
      const account = await prisma.account.create({
        data: {
          code: walletAccountCode,
          name: `Merchant Wallet: ${merchantCode} (${currency})`,
          type: "ASSET",
          subtype: "WALLET",
          currency,
          balance: 0,
        },
      });
      
      // Create wallet with required fields
      wallet = await prisma.wallet.create({
        data: {
          walletAddress: `${merchantCode}-${currency}-${Date.now()}`,
          merchantId: merchant.id,
          accountId: account.id,
          currency,
          label: `${currency} Wallet`,
          type: "MERCHANT",
        },
      });
    }
    
    // Create virtual account with Wise details
    await prisma.virtualAccount.create({
      data: {
        walletId: wallet.id,
        accountNumber: wiseAccount.details.iban ?? wiseAccount.details.accountNumber ?? `WISE-${merchantCode}-${currency}`,
        currency,
        provider: "WISE",
        externalId: wiseAccount.externalId,
        details: JSON.parse(JSON.stringify(wiseAccount.details)),
        active: true,
      },
    });
  }
  
  logger.info(
    { merchantCode, currency, vaultAccountCode, wiseExternalId: wiseAccount.externalId },
    "Provisioned Wise receiving account for merchant",
  );
  
  return {
    vaultAccountCode,
    connectorId,
    wiseDetails: wiseAccount.details,
  };
}

// ── Webhook Processing ─────────────────────────────────────────────────────────

/**
 * Processes a Wise webhook and credits the appropriate vault account.
 * This is called from the Wise webhook handler after signature verification.
 */
export async function creditVaultFromWiseWebhook(
  prisma: PrismaClient,
  vaultService: VaultServerService,
  transfer: WiseIncomingTransfer,
): Promise<{
  credited: boolean;
  vaultAccountCode?: string;
  fundStoreId?: string;
  journalEntryRef?: string;
  amount: string;
  currency: string;
  message: string;
}> {
  const currency = (transfer.currency ?? "USD").toUpperCase();
  const amount = new Decimal(transfer.amount ?? "0");
  
  if (!amount.isFinite() || amount.lte(0)) {
    return {
      credited: false,
      amount: "0",
      currency,
      message: "Invalid or zero amount",
    };
  }
  
  const normalizedAmount = amount.toFixed(4);
  
  // Try to find merchant by debtor account or reference
  let merchantCode: string | undefined;
  let vaultAccountCode: string | undefined;
  
  // 1. Try to match by virtual account (balance ID)
  if (transfer.balanceId) {
    const virtualAccount = await prisma.virtualAccount.findFirst({
      where: { externalId: transfer.balanceId, currency, active: true },
      include: {
        wallet: {
          include: { merchant: true },
        },
      },
    });
    
    if (virtualAccount?.wallet?.merchant) {
      merchantCode = virtualAccount.wallet.merchant.code;
      vaultAccountCode = `VAULT:MERCHANT:${merchantCode}:${currency}`;
    }
  }
  
  // 2. Try to match by reference (merchant code in reference)
  if (!merchantCode && transfer.reference) {
    const refMatch = transfer.reference.match(/MERCH[:-]([A-Z0-9-]+)/i);
    if (refMatch) {
      merchantCode = refMatch[1];
    }
  }
  
  // 3. Try to match by reconciliation reference
  if (!merchantCode && transfer.reconciliationReference) {
    const merchant = await prisma.merchant.findFirst({
      where: {
        OR: [
          { id: transfer.reconciliationReference },
          { code: transfer.reconciliationReference },
        ],
      },
      select: { code: true },
    });
    if (merchant) {
      merchantCode = merchant.code;
    }
  }
  
  // 4. Fall back to platform vault
  if (!merchantCode) {
    vaultAccountCode = `VAULT:PLATFORM:${currency}`;
    logger.info(
      { transferId: transfer.id, currency, amount: normalizedAmount },
      "No merchant identified — crediting platform vault",
    );
  }
  
  // Ensure vault account exists
  if (merchantCode && !vaultAccountCode) {
    vaultAccountCode = await ensureMerchantVaultAccount(prisma, merchantCode, currency);
  }
  
  // Ensure vault account exists in database
  const vaultExists = await prisma.account.findUnique({
    where: { code: vaultAccountCode! },
  });
  
  if (!vaultExists) {
    await prisma.account.create({
      data: {
        code: vaultAccountCode!,
        name: merchantCode ? `Merchant Vault: ${merchantCode} (${currency})` : `Platform Vault (${currency})`,
        type: "ASSET",
        subtype: "VAULT",
        currency,
        balance: 0,
      },
    });
  }
  
  // Find or create connector (not stored, but ensures connector exists)
  const connectors = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "VaultConnector"
    WHERE "vaultAccountCode" = ${vaultAccountCode}
    AND currency = ${currency}
    AND status = 'ACTIVE'
    LIMIT 1
  `;
  
  if (connectors.length === 0) {
    await vaultService.createConnector({
      label: merchantCode ? `Wise: ${merchantCode} (${currency})` : `Wise: Platform (${currency})`,
      vaultAccountCode: vaultAccountCode!,
      currency,
      bankName: "Wise",
      accountNumber: `WISE-${merchantCode ?? "PLATFORM"}-${currency}`,
      accountHolder: merchantCode ?? "PLATFORM",
      country: "US",
      bankApiMethod: "GET",
      autoCreditEnabled: true,
      autoFundEnabled: false,
      metadata: {
        merchantCode,
        provider: "WISE",
        scheme: transfer.scheme ?? undefined,
      },
    });
  }
  
  // Create deterministic event ID for idempotency
  const eventId = `WISE-${transfer.id}`;
  
  // Post to vault receive (this handles ledger + fund store)
  const result = await vaultService.receiveInbound({
    eventId,
    amount: normalizedAmount,
    currency,
    vaultAccountCode: vaultAccountCode!,
    senderName: transfer.debtorName ?? undefined,
    senderBank: transfer.debtorBic ?? undefined,
    senderAccount: transfer.debtorAccount ?? undefined,
    bankReference: transfer.reconciliationReference ?? transfer.id ?? undefined,
    valueDate: transfer.creditedTime ?? undefined,
    transferMethod: transfer.scheme ?? "WISE",
    metadata: {
      wiseTransferId: transfer.id ?? undefined,
      scheme: transfer.scheme ?? undefined,
      uetr: transfer.uetr ?? undefined,
      endToEndId: transfer.endToEndId ?? undefined,
      merchantCode: merchantCode ?? undefined,
    },
  });
  
  logger.info(
    {
      eventId,
      transferId: transfer.id,
      merchantCode,
      vaultAccountCode,
      amount: normalizedAmount,
      currency,
      duplicate: result.duplicate,
    },
    "Credited vault from Wise webhook",
  );
  
  return {
    credited: !result.duplicate,
    vaultAccountCode,
    fundStoreId: result.fundStoreId ?? undefined,
    journalEntryRef: result.journalEntryRef,
    amount: normalizedAmount,
    currency,
    message: result.duplicate
      ? `Duplicate: ${normalizedAmount} ${currency} already credited to ${vaultAccountCode}`
      : `${normalizedAmount} ${currency} credited to ${vaultAccountCode} from ${transfer.debtorName ?? "unknown sender"}`,
  };
}

// ── Balance Check ─────────────────────────────────────────────────────────────

/**
 * Gets the Wise balance and vault balance for a merchant.
 */
export async function getMerchantWiseAndVaultBalance(
  prisma: PrismaClient,
  merchantCode: string,
  currency: string,
): Promise<{
  wiseBalance: string | null;
  vaultBalance: string;
  walletBalance: string;
}> {
  // Get Wise balance
  const wiseBalance = await getWiseBalance(currency);
  
  // Get vault balance
  const vaultAccountCode = `VAULT:MERCHANT:${merchantCode}:${currency}`;
  const vaultAccount = await prisma.account.findUnique({
    where: { code: vaultAccountCode },
    select: { balance: true },
  });
  
  // Get wallet balance
  const walletAccountCode = `WALLET:${merchantCode}:${currency}`;
  const walletAccount = await prisma.account.findUnique({
    where: { code: walletAccountCode },
    select: { balance: true },
  });
  
  return {
    wiseBalance: wiseBalance?.amount ?? null,
    vaultBalance: vaultAccount?.balance?.toString() ?? "0",
    walletBalance: walletAccount?.balance?.toString() ?? "0",
  };
}

// ── Transfer from Wise to Vault ───────────────────────────────────────────────

/**
 * Initiates a transfer from Wise balance to vault.
 * This is useful when funds are in Wise but not yet in the vault.
 */
export async function pullFromWiseToVault(
  prisma: PrismaClient,
  vaultService: VaultServerService,
  merchantCode: string,
  currency: string,
): Promise<{
  success: boolean;
  amount?: string;
  message: string;
}> {
  const wiseBalance = await getWiseBalance(currency);
  
  if (!wiseBalance || new Decimal(wiseBalance.amount).lte(0)) {
    return {
      success: false,
      message: `No ${currency} balance available in Wise`,
    };
  }
  
  const amount = wiseBalance.amount;
  const vaultAccountCode = await ensureMerchantVaultAccount(prisma, merchantCode, currency);
  
  // Create fund store record (this credits the vault)
  const connectorId = await getOrCreateMerchantWiseConnector(prisma, vaultService, merchantCode, currency)
    .then(r => r.connectorId);
  
  const fundStore = await vaultService.storeFunds({
    connectorId,
    amount,
    currency,
    bankReference: `WISE-PULL-${Date.now()}`,
    senderName: "Wise Balance Pull",
    senderBank: "Wise",
    description: `Pulled ${amount} ${currency} from Wise balance to vault`,
    metadata: {
      merchantCode,
      wiseBalanceId: wiseBalance.balanceId,
      pullType: "MANUAL",
    },
  });
  
  logger.info(
    { merchantCode, currency, amount, fundStoreId: fundStore.id, vaultAccountCode },
    "Pulled funds from Wise to vault",
  );
  
  return {
    success: true,
    amount,
    message: `${amount} ${currency} pulled from Wise to ${vaultAccountCode}`,
  };
}
