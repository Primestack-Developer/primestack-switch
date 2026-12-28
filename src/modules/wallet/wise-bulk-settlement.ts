import type { PrismaClient, Prisma } from "@prisma/client";
import { createHash } from "crypto";
import { Decimal } from "../../core/decimal.js";
import { ValidationError } from "../../core/errors.js";
import { logger } from "../../core/logger.js";
import { config } from "../../config/index.js";
import { verifyWiseWebhookSignature } from "./wise-virtual-account.js";

/**
 * Wise bulk-settlement webhook — hardened gateway + reconciliation.
 *
 * Layer 1 (gateway): mandatory RSA-SHA256 signature over the raw body,
 * strict schema_version allow-list, sent_at replay window, and an
 * immutable WiseWebhookEvent row whose unique dedupeKey makes every
 * delivery idempotent.
 *
 * Layer 2 (reconciliation): exact-reference batch matching scoped by
 * currency, Decimal-only amount math against the batch net amount with
 * an explicit tolerance, and Wise's `amount_matched` flag treated as
 * advisory metadata only.
 *
 * Layer 3 (financial state): the webhook NEVER marks funds available. It
 * records a reconciliation outcome and leaves SettlementBatch.fundsStatus
 * UNCONFIRMED; funds confirmation happens exclusively through the
 * operator-driven confirm-funds flow. All writes for one delivery happen
 * inside a single database transaction.
 */

export type BulkSettlementStatus =
  | "PROCESSED"
  | "DUPLICATE"
  | "UNMATCHED"
  | "AMBIGUOUS"
  | "MISMATCH"
  | "UNSUPPORTED_SCHEMA"
  | "STALE";

export interface BulkSettlementResult {
  received: boolean;
  processed: boolean;
  status: BulkSettlementStatus;
  settlementReference?: string;
  batchNumber?: string;
  currency?: string;
  difference?: string;
  reconciliationId?: string;
  message: string;
}

interface BulkEvent {
  schema_version?: string;
  subscription_id?: string;
  event_type?: string;
  sent_at?: string;
  data?: {
    resource?: {
      settlement_reference?: string;
      source_currency?: string;
      source_amount?: number | string;
      target_amount?: number | string;
      amount_matched?: boolean;
    };
    occurred_at?: string;
  };
}

/** Extract a numeric JSON literal verbatim so Decimal sees exact digits. */
function literalAmount(raw: Buffer, field: string): string | null {
  const text = raw.toString("utf8");
  const match = text.match(new RegExp(`"${field}"\\s*:\\s*(-?\\d+(?:\\.\\d+)?)`));
  return match ? match[1] : null;
}

function toDecimal(value: number | string | undefined, raw: Buffer, field: string): Decimal | null {
  const literal = literalAmount(raw, field);
  if (literal) return new Decimal(literal);
  if (value === undefined || value === null) return null;
  return new Decimal(typeof value === "number" ? String(value) : value);
}

function dedupeKeyOf(event: BulkEvent, settlementReference: string): string {
  return createHash("sha256")
    .update(
      `${event.subscription_id ?? ""}|${event.event_type ?? ""}|${settlementReference}|${event.sent_at ?? ""}`,
    )
    .digest("hex");
}

function eventPayloadSnapshot(event: BulkEvent): Prisma.InputJsonValue {
  const r = event.data?.resource ?? {};
  return {
    schema_version: event.schema_version ?? null,
    subscription_id: event.subscription_id ?? null,
    event_type: event.event_type ?? null,
    sent_at: event.sent_at ?? null,
    settlement_reference: r.settlement_reference ?? null,
    source_currency: r.source_currency ?? null,
    source_amount: r.source_amount ?? null,
    target_amount: r.target_amount ?? null,
    amount_matched: typeof r.amount_matched === "boolean" ? r.amount_matched : null,
    occurred_at: event.data?.occurred_at ?? null,
  } as Prisma.InputJsonValue;
}

export async function processWiseBulkSettlement(
  prisma: PrismaClient,
  rawBody: Buffer,
  signature: string | undefined,
  ip: string | undefined,
): Promise<BulkSettlementResult> {
  // ── Gateway: signature is mandatory and verified over the raw body ──
  if (!signature) {
    logger.warn({ ip }, "Wise bulk-settlement webhook: missing X-Signature-SHA256 — rejected");
    throw new ValidationError("Missing X-Signature-SHA256 header");
  }
  if (!verifyWiseWebhookSignature(rawBody, signature)) {
    logger.warn({ ip }, "Wise bulk-settlement webhook: RSA-SHA256 signature invalid — rejected");
    throw new ValidationError("Wise webhook signature is invalid");
  }

  let event: BulkEvent;
  try {
    event = JSON.parse(rawBody.toString("utf8")) as BulkEvent;
  } catch {
    throw new ValidationError("Wise webhook body is not valid JSON");
  }

  const resource = event.data?.resource ?? {};
  const settlementReference = String(resource.settlement_reference ?? "").trim();
  const rawCurrency = String(resource.source_currency ?? "").trim().toUpperCase();
  if (!settlementReference || !/^[A-Z]{3}$/.test(rawCurrency)) {
    throw new ValidationError("settlement_reference and a three-letter source_currency are required");
  }

  const dedupeKey = dedupeKeyOf(event, settlementReference);

  // Non-mutating gateway records for events we must NOT financially process.
  const recordGatewayOutcome = async (status: BulkSettlementStatus, message: string) =>
    prisma.wiseWebhookEvent.create({
      data: {
        eventType: event.event_type ?? "bulk-settlement#payment-received",
        subscriptionId: event.subscription_id ?? null,
        settlementReference,
        dedupeKey,
        signatureVerified: true,
        processingStatus: status,
        error: message,
        payload: eventPayloadSnapshot(event),
        processedAt: new Date(),
      },
    });

  // ── Strict schema_version allow-list (PS-006) ──
  if (event.schema_version !== config.wise.webhookDeliveryVersion) {
    const message = `Unsupported schema_version ${event.schema_version}; expected ${config.wise.webhookDeliveryVersion} — no financial records modified`;
    logger.warn({ schemaVersion: event.schema_version, settlementReference }, message);
    await recordGatewayOutcome("UNSUPPORTED_SCHEMA", message);
    return { received: true, processed: false, status: "UNSUPPORTED_SCHEMA", settlementReference, message };
  }

  // ── Replay window on sent_at (PS-007) ──
  const sentAtMs = Date.parse(String(event.sent_at ?? ""));
  const maxAgeMs = config.wise.webhookMaxAgeHours * 3_600_000;
  if (!Number.isFinite(sentAtMs) || Math.abs(Date.now() - sentAtMs) > maxAgeMs) {
    const message = `sent_at ${event.sent_at} outside the ${config.wise.webhookMaxAgeHours}h replay window — no financial records modified`;
    logger.warn({ settlementReference, sentAt: event.sent_at }, message);
    await recordGatewayOutcome("STALE", message);
    return { received: true, processed: false, status: "STALE", settlementReference, message };
  }

  // ── Idempotency: unique event row guards all downstream writes (PS-002) ──
  const existing = await prisma.wiseWebhookEvent.findUnique({
    where: { dedupeKey },
    select: { id: true, processingStatus: true },
  });
  if (existing) {
    logger.info({ dedupeKey, prior: existing.processingStatus }, "Wise bulk-settlement webhook: duplicate delivery — skipped");
    return {
      received: true,
      processed: false,
      status: "DUPLICATE",
      settlementReference,
      message: `Duplicate delivery — already recorded as ${existing.processingStatus}`,
    };
  }

  const sourceAmount = toDecimal(resource.source_amount, rawBody, "source_amount");
  const targetAmount = toDecimal(resource.target_amount, rawBody, "target_amount");
  if (!targetAmount || !targetAmount.isFinite() || targetAmount.lte(0) || !sourceAmount) {
    throw new ValidationError("target_amount must be a positive decimal and source_amount is required");
  }
  const tolerance = new Decimal(config.wise.reconTolerance);

  try {
    return await prisma.$transaction(async (tx) => {
      // Claim the event first — the unique key makes retries safe.
      const eventRow = await tx.wiseWebhookEvent.create({
        data: {
          eventType: event.event_type ?? "bulk-settlement#payment-received",
          subscriptionId: event.subscription_id ?? null,
          settlementReference,
          dedupeKey,
          signatureVerified: true,
          processingStatus: "PROCESSED",
          payload: eventPayloadSnapshot(event),
          processedAt: new Date(),
        },
      });

      // Exact-reference, currency-scoped batch match (PS-004). No fuzzy contains.
      const batches = await tx.settlementBatch.findMany({
        where: {
          currency: rawCurrency,
          OR: [
            { batchNumber: settlementReference },
            { journalEntryRef: settlementReference },
          ],
        },
        orderBy: { createdAt: "asc" },
      });

      if (batches.length === 0) {
        const record = await tx.reconciliationRecord.create({
          data: {
            source: "WISE_BULK_SETTLEMENT",
            reference: settlementReference,
            currency: rawCurrency,
            expectedAmount: new Decimal(0).toString(),
            actualAmount: targetAmount.abs().toString(),
            difference: targetAmount.abs().negated().toString(),
            status: "MISMATCHED",
            notes: "Settlement reference has no matching batch — held for investigation; no financial state changed",
          },
        });
        await tx.wiseWebhookEvent.update({
          where: { id: eventRow.id },
          data: { processingStatus: "UNMATCHED", error: "No matching settlement batch" },
        });
        logger.warn({ settlementReference, currency: rawCurrency }, "Wise bulk-settlement webhook: unmatched reference");
        return {
          received: true,
          processed: false,
          status: "UNMATCHED" as BulkSettlementStatus,
          settlementReference,
          currency: rawCurrency,
          reconciliationId: record.id,
          message: "No matching settlement batch — reconciliation exception recorded",
        };
      }

      if (batches.length > 1) {
        const ids = batches.map((b) => b.batchNumber).join(", ");
        const record = await tx.reconciliationRecord.create({
          data: {
            source: "WISE_BULK_SETTLEMENT",
            reference: settlementReference,
            currency: rawCurrency,
            expectedAmount: new Decimal(0).toString(),
            actualAmount: targetAmount.abs().toString(),
            difference: targetAmount.abs().toString(),
            status: "MISMATCHED",
            notes: `Ambiguous reference matched ${batches.length} batches (${ids}) — no batch updated`,
          },
        });
        await tx.wiseWebhookEvent.update({
          where: { id: eventRow.id },
          data: { processingStatus: "AMBIGUOUS", error: `Matched ${batches.length} batches` },
        });
        logger.error({ settlementReference, ids }, "Wise bulk-settlement webhook: ambiguous reference match");
        return {
          received: true,
          processed: false,
          status: "AMBIGUOUS" as BulkSettlementStatus,
          settlementReference,
          currency: rawCurrency,
          reconciliationId: record.id,
          message: `Ambiguous reference matched ${batches.length} batches — held for operator review`,
        };
      }

      const batch = batches[0];
      const expected = new Decimal(batch.netAmount.toString());
      const actual = targetAmount.abs();
      const difference = expected.minus(actual);
      const currencyMatches = batch.currency === rawCurrency;
      const matched = currencyMatches && difference.abs().lte(tolerance);

      // One atomic unit: reconciliation record + batch outcome + event row (PS-005).
      const record = await tx.reconciliationRecord.create({
        data: {
          settlementBatchId: batch.id,
          source: "WISE_BULK_SETTLEMENT",
          reference: settlementReference,
          currency: rawCurrency,
          expectedAmount: expected.toString(),
          actualAmount: actual.toString(),
          difference: difference.toString(),
          status: matched ? "MATCHED" : "MISMATCHED",
          notes:
            `Independent Decimal reconciliation: expected(net) ${expected.toFixed(4)} ${batch.currency}, ` +
            `confirmed ${actual.toFixed(4)} ${rawCurrency}, difference ${difference.toFixed(4)}, tolerance ${tolerance.toFixed(4)}. ` +
            `Wise amount_matched flag (${String(resource.amount_matched)}) treated as advisory only.`,
        },
      });

      await tx.settlementBatch.update({
        where: { id: batch.id },
        data: {
          // Processing status stays untouched; fundsStatus stays UNCONFIRMED.
          reconciliationStatus: matched ? "MATCHED" : "EXCEPTION",
        },
      });

      if (!matched) {
        await tx.wiseWebhookEvent.update({
          where: { id: eventRow.id },
          data: { processingStatus: "MISMATCH", error: `Difference ${difference.toFixed(4)} exceeds tolerance` },
        });
      }

      await tx.auditLog.create({
        data: {
          merchantId: batch.merchantId,
          action: matched ? "WISE_BULK_SETTLEMENT_RECONCILED" : "WISE_BULK_SETTLEMENT_MISMATCH",
          entity: "SettlementBatch",
          entityId: batch.id,
          ipAddress: ip,
          after: {
            settlementReference,
            currency: rawCurrency,
            expected: expected.toFixed(4),
            actual: actual.toFixed(4),
            difference: difference.toFixed(4),
            reconciliationStatus: matched ? "MATCHED" : "EXCEPTION",
            fundsStatus: batch.fundsStatus ?? "UNCONFIRMED",
            wiseEventId: eventRow.id,
            reconciliationId: record.id,
          } as unknown as Prisma.AuditLogCreateInput["after"],
        },
      });

      logger.info(
        {
          settlementReference,
          batchNumber: batch.batchNumber,
          currency: rawCurrency,
          expected: expected.toFixed(4),
          actual: actual.toFixed(4),
          difference: difference.toFixed(4),
          matched,
        },
        matched
          ? "Wise bulk-settlement reconciled (funds confirmation still required)"
          : "Wise bulk-settlement mismatch recorded as exception",
      );

      return {
        received: true,
        processed: true,
        status: matched ? "PROCESSED" : "MISMATCH",
        settlementReference,
        batchNumber: batch.batchNumber,
        currency: rawCurrency,
        difference: difference.toFixed(4),
        reconciliationId: record.id,
        message: matched
          ? `Batch ${batch.batchNumber} reconciliation MATCHED — funds confirmation still required`
          : `Batch ${batch.batchNumber} mismatch (difference ${difference.toFixed(4)}) — marked EXCEPTION`,
      };
    });
  } catch (error) {
    // Unique race on dedupeKey from a concurrent retry delivery.
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("WiseWebhookEvent_dedupeKey_key") || message.includes("Unique constraint failed")) {
      return {
        received: true,
        processed: false,
        status: "DUPLICATE",
        settlementReference,
        message: "Duplicate delivery — already recorded",
      };
    }
    throw error;
  }
}
