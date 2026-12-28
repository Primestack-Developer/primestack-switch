-- ADR-0001: Add WiseWebhookEvent for hardened bulk-settlement idempotency,
-- add FundsConfirmationStatus enum, add reconciliation/funds columns to
-- SettlementBatch, and add currency to ReconciliationRecord.

DO $$ BEGIN
  CREATE TYPE "FundsConfirmationStatus" AS ENUM ('UNCONFIRMED', 'CONFIRMED', 'AVAILABLE');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "ReconciliationRecord"
  ADD COLUMN IF NOT EXISTS "currency" TEXT;

ALTER TABLE "SettlementBatch"
  ADD COLUMN IF NOT EXISTS "reconciliationStatus" TEXT,
  ADD COLUMN IF NOT EXISTS "fundsStatus"          "FundsConfirmationStatus" NOT NULL DEFAULT 'UNCONFIRMED',
  ADD COLUMN IF NOT EXISTS "fundsConfirmedAt"     TIMESTAMP,
  ADD COLUMN IF NOT EXISTS "fundsConfirmedBy"     TEXT;

CREATE TABLE IF NOT EXISTS "WiseWebhookEvent" (
  "id"                  TEXT         NOT NULL,
  "provider"            TEXT         NOT NULL DEFAULT 'WISE',
  "eventType"           TEXT         NOT NULL,
  "subscriptionId"      TEXT,
  "settlementReference" TEXT,
  "dedupeKey"           TEXT         NOT NULL,
  "signatureVerified"   BOOLEAN      NOT NULL DEFAULT FALSE,
  "processingStatus"    TEXT         NOT NULL,
  "error"               TEXT,
  "payload"             JSONB,
  "receivedAt"          TIMESTAMP    NOT NULL DEFAULT NOW(),
  "processedAt"         TIMESTAMP,
  CONSTRAINT "WiseWebhookEvent_pkey"      PRIMARY KEY ("id"),
  CONSTRAINT "WiseWebhookEvent_dedupeKey_key" UNIQUE ("dedupeKey")
);

CREATE INDEX IF NOT EXISTS "WiseWebhookEvent_provider_eventType_idx"
  ON "WiseWebhookEvent" ("provider", "eventType");
CREATE INDEX IF NOT EXISTS "WiseWebhookEvent_processingStatus_idx"
  ON "WiseWebhookEvent" ("processingStatus");
CREATE INDEX IF NOT EXISTS "WiseWebhookEvent_receivedAt_idx"
  ON "WiseWebhookEvent" ("receivedAt");
