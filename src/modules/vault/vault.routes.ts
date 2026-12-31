/**
 * Vault Bank Integration Routes
 *
 * REST endpoints for:
 *   - Connector management (CRUD for bank connections)
 *   - Bank API operations (pull/push funds, balance)
 *   - Beneficiary management
 *   - Fund store tracking
 *
 * Base path: /vault
 */
import { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { z } from "zod";
import { VaultBankService } from "./vault.service.js";
import { sendSuccess, sendCreated, sendPaginated, parsePagination } from "../../shared/utils/response.js";
import { ForbiddenError, ValidationError } from "../../core/errors.js";
import { vaultBankDashboardHtml } from "./vault-dashboard.js";
import {
  VaultConnectorCreateSchema,
  VaultConnectorUpdateSchema,
  VaultPayoutBeneficiaryCreateSchema,
  PullFundsRequestSchema,
  PushFundsRequestSchema,
  BalanceInquiryRequestSchema,
  BankApiTestRequestSchema,
} from "./vault.types.js";

const VAULT_MANAGEMENT_ROLES = new Set(["SUPER_ADMIN", "ADMIN"]);

function assertCanManageVault(request: FastifyRequest): { id: string } {
  const user = request.user as { id?: string; role?: string } | undefined;
  if (!user?.id || !user.role || !VAULT_MANAGEMENT_ROLES.has(user.role)) {
    throw new ForbiddenError("Only administrators can manage vault connectors");
  }
  return { id: user.id };
}

function assertCanUseVault(request: FastifyRequest): { id: string } {
  const user = request.user as { id?: string; role?: string } | undefined;
  if (!user?.id) {
    throw new ForbiddenError("Authentication required");
  }
  return { id: user.id };
}

export function registerVaultBankRoutes(
  app: FastifyInstance,
  vaultBankService: VaultBankService,
): void {
  // ── Dashboard ───────────────────────────────────────────────────────────────

  /**
   * Vault management dashboard
   * GET /vault/dashboard
   */
  app.get(
    "/vault/dashboard",
    { preHandler: app.authenticate },
    async (_request: FastifyRequest, reply: FastifyReply) => {
      return reply
        .type("text/html; charset=utf-8")
        .header("Cache-Control", "no-store")
        .send(vaultBankDashboardHtml);
    },
  );

  // ── Connector Management ────────────────────────────────────────────────────

  /**
   * List all vault connectors
   * GET /vault/connectors
   */
  app.get(
    "/vault/connectors",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      assertCanUseVault(request);
      reply.header("Cache-Control", "no-store");

      const query = request.query as Record<string, unknown>;
      const connectors = await vaultBankService.listConnectors({
        status: query.status as string | undefined,
        currency: query.currency as string | undefined,
      });

      return sendSuccess(reply, connectors);
    },
  );

  /**
   * Get a single connector with details
   * GET /vault/connectors/:id
   */
  app.get(
    "/vault/connectors/:id",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      assertCanUseVault(request);
      reply.header("Cache-Control", "no-store");

      const { id } = request.params as { id: string };
      const connector = await vaultBankService.getConnector(id);

      return sendSuccess(reply, connector);
    },
  );

  /**
   * Create a new vault connector
   * POST /vault/connectors
   */
  app.post(
    "/vault/connectors",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      assertCanManageVault(request);
      reply.header("Cache-Control", "no-store");

      const parsed = VaultConnectorCreateSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ValidationError("Invalid connector data", { errors: parsed.error.errors });
      }

      const connector = await vaultBankService.createConnector(parsed.data);
      return sendCreated(reply, connector);
    },
  );

  /**
   * Update a vault connector
   * PATCH /vault/connectors/:id
   */
  app.patch(
    "/vault/connectors/:id",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      assertCanManageVault(request);
      reply.header("Cache-Control", "no-store");

      const { id } = request.params as { id: string };
      const parsed = VaultConnectorUpdateSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ValidationError("Invalid update data", { errors: parsed.error.errors });
      }

      const connector = await vaultBankService.updateConnector(id, parsed.data);
      return sendSuccess(reply, connector);
    },
  );

  /**
   * Delete a vault connector
   * DELETE /vault/connectors/:id
   */
  app.delete(
    "/vault/connectors/:id",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      assertCanManageVault(request);
      reply.header("Cache-Control", "no-store");

      const { id } = request.params as { id: string };
      const result = await vaultBankService.deleteConnector(id);

      return sendSuccess(reply, result);
    },
  );

  // ── Bank API Operations ──────────────────────────────────────────────────────

  /**
   * Test bank API connection
   * POST /vault/connectors/:id/test
   */
  app.post(
    "/vault/connectors/:id/test",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      assertCanManageVault(request);
      reply.header("Cache-Control", "no-store");

      const { id } = request.params as { id: string };
      const result = await vaultBankService.testConnection(id);

      return sendSuccess(reply, result);
    },
  );

  /**
   * Get bank account balance
   * GET /vault/connectors/:id/balance
   */
  app.get(
    "/vault/connectors/:id/balance",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      assertCanUseVault(request);
      reply.header("Cache-Control", "no-store");

      const { id } = request.params as { id: string };
      const balance = await vaultBankService.getBalance(id);

      return sendSuccess(reply, balance);
    },
  );

  /**
   * Pull funds from bank account
   * POST /vault/connectors/:id/pull
   */
  app.post(
    "/vault/connectors/:id/pull",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      assertCanManageVault(request);
      reply.header("Cache-Control", "no-store");

      const { id } = request.params as { id: string };
      const body = request.body as Record<string, unknown>;

      const pullRequest = {
        connectorId: id,
        amount: body.amount as string,
        currency: (body.currency as string) ?? "USD",
        reference: body.reference as string | undefined,
        metadata: body.metadata as Record<string, unknown> | undefined,
      };

      const parsed = PullFundsRequestSchema.safeParse(pullRequest);
      if (!parsed.success) {
        throw new ValidationError("Invalid pull request", { errors: parsed.error.errors });
      }

      const result = await vaultBankService.pullFunds(parsed.data);
      return sendSuccess(reply, result);
    },
  );

  /**
   * Push funds to bank account
   * POST /vault/connectors/:id/push
   */
  app.post(
    "/vault/connectors/:id/push",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      assertCanManageVault(request);
      reply.header("Cache-Control", "no-store");

      const { id } = request.params as { id: string };
      const body = request.body as Record<string, unknown>;

      const pushRequest = {
        connectorId: id,
        beneficiaryId: body.beneficiaryId as string | undefined,
        amount: body.amount as string,
        currency: (body.currency as string) ?? "USD",
        destinationAccount: body.destinationAccount as string | undefined,
        destinationSwift: body.destinationSwift as string | undefined,
        beneficiaryName: body.beneficiaryName as string | undefined,
        reference: body.reference as string | undefined,
        metadata: body.metadata as Record<string, unknown> | undefined,
      };

      const parsed = PushFundsRequestSchema.safeParse(pushRequest);
      if (!parsed.success) {
        throw new ValidationError("Invalid push request", { errors: parsed.error.errors });
      }

      const result = await vaultBankService.pushFunds(parsed.data);
      return sendSuccess(reply, result);
    },
  );

  // ── Beneficiary Management ──────────────────────────────────────────────────

  /**
   * List beneficiaries for a connector
   * GET /vault/connectors/:id/beneficiaries
   */
  app.get(
    "/vault/connectors/:id/beneficiaries",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      assertCanUseVault(request);
      reply.header("Cache-Control", "no-store");

      const { id } = request.params as { id: string };
      const beneficiaries = await vaultBankService.listBeneficiaries(id);

      return sendSuccess(reply, beneficiaries);
    },
  );

  /**
   * Create a beneficiary
   * POST /vault/beneficiaries
   */
  app.post(
    "/vault/beneficiaries",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      assertCanManageVault(request);
      reply.header("Cache-Control", "no-store");

      const parsed = VaultPayoutBeneficiaryCreateSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ValidationError("Invalid beneficiary data", { errors: parsed.error.errors });
      }

      const beneficiary = await vaultBankService.createBeneficiary(parsed.data);
      return sendCreated(reply, beneficiary);
    },
  );

  /**
   * Delete a beneficiary
   * DELETE /vault/beneficiaries/:id
   */
  app.delete(
    "/vault/beneficiaries/:id",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      assertCanManageVault(request);
      reply.header("Cache-Control", "no-store");

      const { id } = request.params as { id: string };
      const result = await vaultBankService.deleteBeneficiary(id);

      return sendSuccess(reply, result);
    },
  );

  // ── Fund Store ───────────────────────────────────────────────────────────────

  /**
   * List fund stores
   * GET /vault/fund-stores
   */
  app.get(
    "/vault/fund-stores",
    { preHandler: app.authenticate },
    async (request: FastifyRequest, reply: FastifyReply) => {
      assertCanUseVault(request);
      reply.header("Cache-Control", "no-store");

      const query = request.query as Record<string, unknown>;
      const fundStores = await vaultBankService.listFundStores(query.connectorId as string | undefined);

      return sendSuccess(reply, fundStores);
    },
  );
}
