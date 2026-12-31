/**
 * Vault Bank Integration Service
 *
 * Manages bank API connections for:
 *   - Pulling funds from external bank accounts
 *   - Pushing funds to external bank accounts
 *   - Balance inquiries
 *   - Transaction history queries
 *
 * All credentials are AES-256-GCM encrypted at rest.
 * All financial operations go through the ledger (double-entry).
 */
import { type PrismaClient, Prisma } from "@prisma/client";
import { createCipheriv, createDecipheriv, randomBytes, createHmac } from "node:crypto";
import { Decimal } from "../../core/decimal.js";
import { AppError, NotFoundError, ValidationError } from "../../core/errors.js";
import { logger } from "../../core/logger.js";
import { LedgerService } from "../ledger/ledger.service.js";
import type {
  VaultConnectorCreateInput,
  VaultConnectorUpdateInput,
  VaultPayoutBeneficiaryCreateInput,
  PullFundsRequest,
  PushFundsRequest,
  BalanceResponse,
  BankApiResponse,
} from "./vault.types.js";

// ── Encryption (AES-256-GCM) ────────────────────────────────────────────────

function getEncryptionKey(): Buffer {
  const hex = (process.env.VAULT_ENCRYPTION_KEY ?? process.env.S2S_SECRET_KEY ?? "").trim();
  if (!hex || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new AppError(
      "VAULT_ENCRYPTION_KEY (or S2S_SECRET_KEY) must be a 64-character hex string",
      500,
      "VAULT_ENCRYPTION_KEY_INVALID",
    );
  }
  return Buffer.from(hex, "hex");
}

function encryptValue(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${enc.toString("hex")}`;
}

function decryptValue(ciphertext: string): string {
  const parts = ciphertext.split(":");
  if (parts.length !== 3) {
    throw new AppError("Malformed vault ciphertext", 500, "VAULT_DECRYPT_ERROR");
  }
  const [ivHex, tagHex, encHex] = parts;
  const decipher = createDecipheriv("aes-256-gcm", getEncryptionKey(), Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  return decipher.update(Buffer.from(encHex, "hex")).toString("utf8") + decipher.final("utf8");
}

function maskSecret(value: string): string {
  if (value.length <= 4) return "****";
  return "*".repeat(value.length - 4) + value.slice(-4);
}

// ── Bank API Client ──────────────────────────────────────────────────────────

interface BankApiCallOptions {
  method: "GET" | "POST" | "PUT" | "PATCH";
  endpoint: string;
  apiKey?: string;
  secretKey?: string;
  body?: Record<string, unknown>;
  headers?: Record<string, string>;
  timeout?: number;
}

async function callBankApi(options: BankApiCallOptions): Promise<BankApiResponse> {
  const start = Date.now();
  const controller = new AbortController();
  const timeout = options.timeout ?? 30000;
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Accept": "application/json",
      ...options.headers,
    };

    if (options.apiKey) {
      headers["Authorization"] = `Bearer ${options.apiKey}`;
    }

    // If secret key is provided, add HMAC signature
    if (options.secretKey && options.body) {
      const payload = JSON.stringify(options.body);
      const signature = createHmac("sha256", options.secretKey).update(payload).digest("hex");
      headers["X-Signature"] = signature;
    }

    const fetchOptions: RequestInit = {
      method: options.method,
      headers,
      signal: controller.signal,
      redirect: "follow",
    };

    if (options.body && options.method !== "GET") {
      fetchOptions.body = JSON.stringify(options.body);
    }

    const response = await fetch(options.endpoint, fetchOptions);
    const latencyMs = Date.now() - start;

    let data: unknown;
    const contentType = response.headers.get("content-type");
    if (contentType?.includes("application/json")) {
      data = await response.json();
    } else {
      data = await response.text();
    }

    return {
      success: response.ok,
      statusCode: response.status,
      latencyMs,
      data,
      error: response.ok ? undefined : `HTTP_${response.status}`,
    };
  } catch (error) {
    const isTimeout = error instanceof Error && error.name === "AbortError";
    return {
      success: false,
      statusCode: 0,
      latencyMs: Date.now() - start,
      error: isTimeout ? "ETIMEDOUT" : "REQUEST_FAILED",
    };
  } finally {
    clearTimeout(timer);
  }
}

// ── Vault Service ────────────────────────────────────────────────────────────

export class VaultBankService {
  constructor(
    private prisma: PrismaClient,
    private ledgerService: LedgerService,
  ) {}

  // ── Connector Management ────────────────────────────────────────────────────

  async createConnector(input: VaultConnectorCreateInput) {
    // Verify ledger account exists
    const account = await this.prisma.account.findUnique({
      where: { code: input.vaultAccountCode },
    });
    if (!account) {
      throw new ValidationError(`Ledger account ${input.vaultAccountCode} does not exist`);
    }

    // Encrypt API credentials
    const encryptedApiKey = input.apiKey ? encryptValue(input.apiKey) : null;
    const encryptedSecretKey = input.secretKey ? encryptValue(input.secretKey) : null;

    const connector = await this.prisma.vaultConnector.create({
      data: {
        label: input.label,
        vaultAccountCode: input.vaultAccountCode,
        currency: input.currency,
        bankName: input.bankName,
        accountNumber: input.accountNumber,
        swiftCode: input.swiftCode,
        accountHolder: input.accountHolder,
        country: input.country,
        bankApiEndpoint: input.bankApiEndpoint,
        bankApiMethod: input.bankApiMethod ?? "POST",
        bankApiBody: input.bankApiBody,
        apiKey: encryptedApiKey,
        apiKeyId: input.apiKeyId,
        secretKey: encryptedSecretKey,
        pollingIntervalSeconds: input.pollingIntervalSeconds,
        autoCreditEnabled: input.autoCreditEnabled ?? false,
        autoFundEnabled: input.autoFundEnabled ?? false,
        metadata: input.metadata as Prisma.InputJsonValue | undefined,
      },
    });

    logger.info({ connectorId: connector.id, label: input.label }, "Vault connector created");
    return this.sanitizeConnector(connector);
  }

  async getConnector(id: string) {
    const connector = await this.prisma.vaultConnector.findUnique({
      where: { id },
      include: {
        fundStores: { where: { status: "ACTIVE" }, take: 10, orderBy: { createdAt: "desc" } },
        beneficiaries: { where: { isActive: true } },
      },
    });
    if (!connector) {
      throw new NotFoundError("Vault connector", id);
    }
    return this.sanitizeConnector(connector);
  }

  async listConnectors(filters?: { status?: string; currency?: string }) {
    const where: Prisma.VaultConnectorWhereInput = {};
    if (filters?.status) where.status = filters.status;
    if (filters?.currency) where.currency = filters.currency;

    const connectors = await this.prisma.vaultConnector.findMany({
      where,
      orderBy: { createdAt: "desc" },
    });

    return connectors.map((c) => this.sanitizeConnector(c));
  }

  async updateConnector(id: string, input: VaultConnectorUpdateInput) {
    const existing = await this.prisma.vaultConnector.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundError("Vault connector", id);
    }

    const updateData: Prisma.VaultConnectorUpdateInput = {};

    if (input.label) updateData.label = input.label;
    if (input.vaultAccountCode) updateData.vaultAccountCode = input.vaultAccountCode;
    if (input.currency) updateData.currency = input.currency;
    if (input.bankName) updateData.bankName = input.bankName;
    if (input.accountNumber) updateData.accountNumber = input.accountNumber;
    if (input.swiftCode !== undefined) updateData.swiftCode = input.swiftCode;
    if (input.accountHolder) updateData.accountHolder = input.accountHolder;
    if (input.country) updateData.country = input.country;
    if (input.bankApiEndpoint !== undefined) updateData.bankApiEndpoint = input.bankApiEndpoint;
    if (input.bankApiMethod) updateData.bankApiMethod = input.bankApiMethod;
    if (input.bankApiBody !== undefined) updateData.bankApiBody = input.bankApiBody;
    if (input.apiKeyId !== undefined) updateData.apiKeyId = input.apiKeyId;
    if (input.pollingIntervalSeconds !== undefined) updateData.pollingIntervalSeconds = input.pollingIntervalSeconds;
    if (input.autoCreditEnabled !== undefined) updateData.autoCreditEnabled = input.autoCreditEnabled;
    if (input.autoFundEnabled !== undefined) updateData.autoFundEnabled = input.autoFundEnabled;
    if (input.metadata !== undefined) updateData.metadata = input.metadata as Prisma.InputJsonValue;

    // Encrypt new API key if provided
    if (input.apiKey) {
      updateData.apiKey = encryptValue(input.apiKey);
    }

    // Encrypt new secret key if provided
    if (input.secretKey) {
      updateData.secretKey = encryptValue(input.secretKey);
    }

    const connector = await this.prisma.vaultConnector.update({
      where: { id },
      data: updateData,
    });

    logger.info({ connectorId: id }, "Vault connector updated");
    return this.sanitizeConnector(connector);
  }

  async deleteConnector(id: string) {
    const connector = await this.prisma.vaultConnector.findUnique({ where: { id } });
    if (!connector) {
      throw new NotFoundError("Vault connector", id);
    }

    await this.prisma.vaultConnector.update({
      where: { id },
      data: { status: "DELETED" },
    });

    logger.info({ connectorId: id }, "Vault connector deleted");
    return { id, deleted: true };
  }

  // ── Bank API Operations ─────────────────────────────────────────────────────

  async testConnection(id: string): Promise<BankApiResponse> {
    const connector = await this.getConnectorDecrypted(id);

    if (!connector.bankApiEndpoint) {
      throw new ValidationError("Connector does not have a bank API endpoint configured");
    }

    // Try a health check or balance endpoint
    const healthEndpoint = connector.bankApiEndpoint.replace(/\/$/, "") + "/health";

    const result = await callBankApi({
      method: "GET",
      endpoint: healthEndpoint,
      apiKey: connector.apiKey ?? undefined,
      secretKey: connector.secretKey ?? undefined,
      timeout: 15000,
    });

    logger.info({ connectorId: id, success: result.success, latencyMs: result.latencyMs }, "Bank API test");
    return result;
  }

  async getBalance(id: string): Promise<BalanceResponse> {
    const connector = await this.getConnectorDecrypted(id);

    if (!connector.bankApiEndpoint) {
      throw new ValidationError("Connector does not have a bank API endpoint configured");
    }

    const balanceEndpoint = connector.bankApiEndpoint.replace(/\/$/, "") + "/balance";

    const result = await callBankApi({
      method: "GET",
      endpoint: balanceEndpoint,
      apiKey: connector.apiKey ?? undefined,
      secretKey: connector.secretKey ?? undefined,
    });

    if (!result.success) {
      throw new AppError(
        `Balance inquiry failed: ${result.error}`,
        502,
        "BANK_API_BALANCE_FAILED",
      );
    }

    // Parse bank response (format varies by bank)
    const data = result.data as Record<string, unknown>;

    return {
      connectorId: id,
      currency: connector.currency,
      availableBalance: String(data.availableBalance ?? data.balance ?? 0),
      currentBalance: data.currentBalance ? String(data.currentBalance) : undefined,
      heldBalance: data.heldBalance ? String(data.heldBalance) : undefined,
      lastUpdated: new Date().toISOString(),
      source: "API",
    };
  }

  async pullFunds(input: PullFundsRequest) {
    const connector = await this.getConnectorDecrypted(input.connectorId);

    if (!connector.bankApiEndpoint) {
      throw new ValidationError("Connector does not have a bank API endpoint configured");
    }

    if (!connector.autoFundEnabled) {
      throw new ValidationError("Auto-fund is not enabled for this connector");
    }

    const amount = new Decimal(input.amount);
    if (amount.lte(0)) {
      throw new ValidationError("Amount must be positive");
    }

    // Call bank API to initiate transfer
    const transferEndpoint = connector.bankApiEndpoint.replace(/\/$/, "") + "/transfer";

    const requestBody = connector.bankApiBody
      ? JSON.parse(connector.bankApiBody)
      : {};

    const result = await callBankApi({
      method: connector.bankApiMethod as "GET" | "POST" | "PUT" | "PATCH",
      endpoint: transferEndpoint,
      apiKey: connector.apiKey ?? undefined,
      secretKey: connector.secretKey ?? undefined,
      body: {
        ...requestBody,
        amount: amount.toString(),
        currency: input.currency,
        reference: input.reference,
        direction: "OUTBOUND",
        destinationAccount: connector.accountNumber,
      },
    });

    if (!result.success) {
      throw new AppError(
        `Fund pull failed: ${result.error}`,
        502,
        "BANK_API_PULL_FAILED",
      );
    }

    // Post to ledger
    const journalRef = `VAULT-PULL-${Date.now()}`;
    await this.ledgerService.postEntry({
      reference: journalRef,
      entryType: "TRANSFER",
      description: `Funds pulled from ${connector.bankName}`,
      source: "VAULT",
      lines: [
        {
          accountCode: connector.vaultAccountCode,
          debit: amount,
          credit: new Decimal(0),
          currency: input.currency,
        },
        {
          accountCode: "SYSTEM-FUNDING-USD",
          debit: new Decimal(0),
          credit: amount,
          currency: input.currency,
        },
      ],
    });

    // Create fund store record
    const fundStore = await this.prisma.vaultFundStore.create({
      data: {
        connectorId: connector.id,
        vaultAccountCode: connector.vaultAccountCode,
        currency: input.currency,
        originalAmount: amount.toNumber(),
        remainingBalance: amount.toNumber(),
        bankReference: (result.data as Record<string, unknown>)?.reference as string | undefined,
        journalEntryRef: journalRef,
        status: "ACTIVE",
        metadata: input.metadata as Prisma.InputJsonValue | undefined,
      },
    });

    logger.info(
      { connectorId: input.connectorId, amount: amount.toString(), fundStoreId: fundStore.id },
      "Funds pulled from bank",
    );

    return {
      success: true,
      fundStoreId: fundStore.id,
      journalRef,
      amount: amount.toString(),
      currency: input.currency,
    };
  }

  async pushFunds(input: PushFundsRequest) {
    const connector = await this.getConnectorDecrypted(input.connectorId);

    if (!connector.bankApiEndpoint) {
      throw new ValidationError("Connector does not have a bank API endpoint configured");
    }

    const amount = new Decimal(input.amount);
    if (amount.lte(0)) {
      throw new ValidationError("Amount must be positive");
    }

    // Get destination details
    let destination: { account: string; swift?: string; name?: string };

    if (input.beneficiaryId) {
      const beneficiary = await this.prisma.vaultPayoutBeneficiary.findUnique({
        where: { id: input.beneficiaryId },
      });
      if (!beneficiary) {
        throw new NotFoundError("Beneficiary", input.beneficiaryId);
      }
      destination = {
        account: beneficiary.destinationCode,
        swift: beneficiary.swiftCode ?? undefined,
        name: beneficiary.beneficiaryName ?? undefined,
      };
    } else if (input.destinationAccount) {
      destination = {
        account: input.destinationAccount,
        swift: input.destinationSwift,
        name: input.beneficiaryName,
      };
    } else {
      throw new ValidationError("Either beneficiaryId or destinationAccount is required");
    }

    // Call bank API to initiate transfer
    const transferEndpoint = connector.bankApiEndpoint.replace(/\/$/, "") + "/transfer";

    const requestBody = connector.bankApiBody
      ? JSON.parse(connector.bankApiBody)
      : {};

    const result = await callBankApi({
      method: connector.bankApiMethod as "GET" | "POST" | "PUT" | "PATCH",
      endpoint: transferEndpoint,
      apiKey: connector.apiKey ?? undefined,
      secretKey: connector.secretKey ?? undefined,
      body: {
        ...requestBody,
        amount: amount.toString(),
        currency: input.currency,
        reference: input.reference,
        direction: "OUTBOUND",
        destinationAccount: destination.account,
        destinationSwift: destination.swift,
        beneficiaryName: destination.name,
      },
    });

    if (!result.success) {
      throw new AppError(
        `Fund push failed: ${result.error}`,
        502,
        "BANK_API_PUSH_FAILED",
      );
    }

    // Post to ledger
    const journalRef = `VAULT-PUSH-${Date.now()}`;
    await this.ledgerService.postEntry({
      reference: journalRef,
      entryType: "PAYOUT",
      description: `Funds pushed to ${destination.account}`,
      source: "VAULT",
      lines: [
        {
          accountCode: connector.vaultAccountCode,
          debit: new Decimal(0),
          credit: amount,
          currency: input.currency,
        },
        {
          accountCode: "SYSTEM-FUNDING-USD",
          debit: amount,
          credit: new Decimal(0),
          currency: input.currency,
        },
      ],
    });

    logger.info(
      { connectorId: input.connectorId, amount: amount.toString(), destination: destination.account },
      "Funds pushed to bank",
    );

    return {
      success: true,
      journalRef,
      amount: amount.toString(),
      currency: input.currency,
      bankResponse: result.data,
    };
  }

  // ── Beneficiary Management ──────────────────────────────────────────────────

  async createBeneficiary(input: VaultPayoutBeneficiaryCreateInput) {
    const connector = await this.prisma.vaultConnector.findUnique({
      where: { id: input.connectorId },
    });
    if (!connector) {
      throw new NotFoundError("Vault connector", input.connectorId);
    }

    const beneficiary = await this.prisma.vaultPayoutBeneficiary.create({
      data: {
        connectorId: input.connectorId,
        label: input.label,
        destinationType: input.destinationType,
        destinationCode: input.destinationCode,
        currency: input.currency,
        beneficiaryName: input.beneficiaryName,
        swiftCode: input.swiftCode,
        defaultAmount: input.defaultAmount ? new Decimal(input.defaultAmount).toNumber() : undefined,
        splitPercent: input.splitPercent ? new Decimal(input.splitPercent).toNumber() : undefined,
        isActive: input.isActive ?? true,
        metadata: input.metadata as Prisma.InputJsonValue | undefined,
      },
    });

    logger.info({ beneficiaryId: beneficiary.id, connectorId: input.connectorId }, "Beneficiary created");
    return beneficiary;
  }

  async listBeneficiaries(connectorId: string) {
    return this.prisma.vaultPayoutBeneficiary.findMany({
      where: { connectorId, isActive: true },
      orderBy: { createdAt: "desc" },
    });
  }

  async deleteBeneficiary(id: string) {
    await this.prisma.vaultPayoutBeneficiary.update({
      where: { id },
      data: { isActive: false },
    });
    return { id, deleted: true };
  }

  // ── Fund Store Management ───────────────────────────────────────────────────

  async listFundStores(connectorId?: string) {
    const where: Prisma.VaultFundStoreWhereInput = { status: "ACTIVE" };
    if (connectorId) where.connectorId = connectorId;

    return this.prisma.vaultFundStore.findMany({
      where,
      include: { connector: { select: { label: true, bankName: true } } },
      orderBy: { createdAt: "desc" },
    });
  }

  // ── Private Helpers ─────────────────────────────────────────────────────────

  private async getConnectorDecrypted(id: string) {
    const connector = await this.prisma.vaultConnector.findUnique({ where: { id } });
    if (!connector) {
      throw new NotFoundError("Vault connector", id);
    }

    return {
      ...connector,
      apiKey: connector.apiKey ? decryptValue(connector.apiKey) : null,
      secretKey: connector.secretKey ? decryptValue(connector.secretKey) : null,
    };
  }

  private sanitizeConnector(connector: {
    id: string;
    label: string;
    vaultAccountCode: string;
    currency: string;
    bankName: string;
    accountNumber: string;
    swiftCode: string | null;
    accountHolder: string;
    country: string;
    bankApiEndpoint: string | null;
    bankApiMethod: string;
    bankApiBody: string | null;
    apiKey: string | null;
    apiKeyId: string | null;
    pollingIntervalSeconds: number | null;
    autoCreditEnabled: boolean;
    autoFundEnabled: boolean;
    status: string;
    metadata: Prisma.JsonValue | null;
    createdAt: Date;
    updatedAt: Date;
    fundStores?: unknown[];
    beneficiaries?: unknown[];
  }) {
    return {
      id: connector.id,
      label: connector.label,
      vaultAccountCode: connector.vaultAccountCode,
      currency: connector.currency,
      bankName: connector.bankName,
      accountNumber: `••••${connector.accountNumber.slice(-4)}`,
      swiftCode: connector.swiftCode,
      accountHolder: connector.accountHolder,
      country: connector.country,
      bankApiEndpoint: connector.bankApiEndpoint,
      bankApiMethod: connector.bankApiMethod,
      bankApiBody: connector.bankApiBody,
      apiKeyId: connector.apiKeyId,
      hasApiKey: !!connector.apiKey,
      pollingIntervalSeconds: connector.pollingIntervalSeconds,
      autoCreditEnabled: connector.autoCreditEnabled,
      autoFundEnabled: connector.autoFundEnabled,
      status: connector.status,
      createdAt: connector.createdAt,
      updatedAt: connector.updatedAt,
      fundStores: connector.fundStores,
      beneficiaries: connector.beneficiaries,
    };
  }
}
