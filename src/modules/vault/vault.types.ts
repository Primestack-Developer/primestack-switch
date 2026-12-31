/**
 * Vault Bank Integration Types
 *
 * Zod schemas and TypeScript types for vault connector management
 * and bank API integration (pull/push funds, balance inquiries).
 */
import { z } from "zod";

// ── Bank API Configuration ──────────────────────────────────────────────────

export const BankApiConfigSchema = z.object({
  endpoint: z.string().url("Endpoint must be a valid URL"),
  method: z.enum(["GET", "POST", "PUT", "PATCH"]).default("POST"),
  headers: z.record(z.string()).optional(),
  timeout: z.number().int().min(1000).max(120000).default(30000),
  retries: z.number().int().min(0).max(5).default(3),
});

export const VaultConnectorCreateSchema = z.object({
  label: z.string().min(1).max(200),
  vaultAccountCode: z.string().min(1).max(100),
  currency: z.string().length(3).default("USD"),
  bankName: z.string().min(1).max(200),
  accountNumber: z.string().min(4).max(34),
  swiftCode: z.string().min(8).max(11).optional(),
  accountHolder: z.string().min(1).max(200),
  country: z.string().length(2).default("US"),
  // Bank API credentials
  bankApiEndpoint: z.string().url().optional(),
  bankApiMethod: z.enum(["GET", "POST", "PUT", "PATCH"]).default("POST"),
  bankApiBody: z.string().optional(),
  apiKey: z.string().min(8).max(512).optional(),
  apiKeyId: z.string().min(1).max(100).optional(),
  secretKey: z.string().min(16).max(512).optional(), // Separate secret for HMAC/signing
  // Automation settings
  pollingIntervalSeconds: z.number().int().min(30).max(86400).optional(),
  autoCreditEnabled: z.boolean().default(false),
  autoFundEnabled: z.boolean().default(false),
  metadata: z.record(z.unknown()).optional(),
});

export const VaultConnectorUpdateSchema = VaultConnectorCreateSchema.partial();

export const VaultPayoutBeneficiaryCreateSchema = z.object({
  connectorId: z.string().uuid(),
  label: z.string().min(1).max(200),
  destinationType: z.enum(["BANK_ACCOUNT", "VAULT_ACCOUNT", "S2S_SERVER", "TERMINAL", "WALLET"]),
  destinationCode: z.string().min(1).max(100),
  currency: z.string().length(3).default("USD"),
  beneficiaryName: z.string().min(1).max(200).optional(),
  swiftCode: z.string().min(8).max(11).optional(),
  defaultAmount: z.string().optional(),
  splitPercent: z.number().min(0).max(100).optional(),
  isActive: z.boolean().default(true),
  metadata: z.record(z.unknown()).optional(),
});

// ── Bank API Operations ──────────────────────────────────────────────────────

export const PullFundsRequestSchema = z.object({
  connectorId: z.string().uuid(),
  amount: z.string().regex(/^\d+(\.\d{1,4})?$/, "Invalid amount format"),
  currency: z.string().length(3).default("USD"),
  reference: z.string().min(1).max(100).optional(),
  metadata: z.record(z.unknown()).optional(),
});

export const PushFundsRequestSchema = z.object({
  connectorId: z.string().uuid(),
  beneficiaryId: z.string().uuid().optional(),
  amount: z.string().regex(/^\d+(\.\d{1,4})?$/, "Invalid amount format"),
  currency: z.string().length(3).default("USD"),
  destinationAccount: z.string().optional(),
  destinationSwift: z.string().optional(),
  beneficiaryName: z.string().optional(),
  reference: z.string().min(1).max(100).optional(),
  metadata: z.record(z.unknown()).optional(),
});

export const BalanceInquiryRequestSchema = z.object({
  connectorId: z.string().uuid(),
});

export const BankApiTestRequestSchema = z.object({
  connectorId: z.string().uuid().optional(),
  endpoint: z.string().url().optional(),
  apiKey: z.string().optional(),
  secretKey: z.string().optional(),
});

// ── Response Types ───────────────────────────────────────────────────────────

export const BalanceResponseSchema = z.object({
  connectorId: z.string().uuid(),
  currency: z.string(),
  availableBalance: z.string(),
  currentBalance: z.string().optional(),
  heldBalance: z.string().optional(),
  lastUpdated: z.string().datetime(),
  source: z.enum(["API", "CACHE", "ESTIMATED"]),
});

export const BankApiResponseSchema = z.object({
  success: z.boolean(),
  statusCode: z.number().int(),
  latencyMs: z.number().int(),
  data: z.unknown().optional(),
  error: z.string().optional(),
});

// ── TypeScript Types ─────────────────────────────────────────────────────────

export type BankApiConfig = z.infer<typeof BankApiConfigSchema>;
export type VaultConnectorCreateInput = z.infer<typeof VaultConnectorCreateSchema>;
export type VaultConnectorUpdateInput = z.infer<typeof VaultConnectorUpdateSchema>;
export type VaultPayoutBeneficiaryCreateInput = z.infer<typeof VaultPayoutBeneficiaryCreateSchema>;
export type PullFundsRequest = z.infer<typeof PullFundsRequestSchema>;
export type PushFundsRequest = z.infer<typeof PushFundsRequestSchema>;
export type BalanceInquiryRequest = z.infer<typeof BalanceInquiryRequestSchema>;
export type BankApiTestRequest = z.infer<typeof BankApiTestRequestSchema>;
export type BalanceResponse = z.infer<typeof BalanceResponseSchema>;
export type BankApiResponse = z.infer<typeof BankApiResponseSchema>;
