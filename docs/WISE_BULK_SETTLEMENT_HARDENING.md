# Wise Bulk Settlement Webhook — Hardening Addendum (v2)

This addendum supersedes the permissive statements in `WISE_BULK_SETTLEMENT_WEBHOOK.md`.
Implementation: `src/modules/wallet/wise-bulk-settlement.ts`, routed from
`src/modules/wallet/wise-webhook.handler.ts` for `bulk-settlement#payment-received`.

## Control mapping (audit finding → enforced control)

| Finding | Control now enforced in code |
|---|---|
| PS-001 signature optional | Route rejects any delivery without `X-Signature-SHA256`; RSA-SHA256 verification runs over the exact raw body against the configured Wise public key (`WISE_WEBHOOK_PUBLIC_KEY`, else Wise's published key for the environment). Invalid or missing signatures are rejected before any parse or write. Unsigned acceptance exists nowhere; there is no optional mode. |
| PS-002 idempotency | Every authenticated delivery claims a `WiseWebhookEvent` row keyed by a SHA-256 `dedupeKey` (subscription_id + event_type + settlement_reference + sent_at) under a database unique constraint. Pre-check plus constraint catch concurrent retries; duplicates return `DUPLICATE` and never touch financial records. |
| PS-003 amounts/currency | Amounts are read from the raw JSON as verbatim numeric literals and handled exclusively as `Decimal` (never JS float math). Reconciliation compares the batch `netAmount` (expected) with the confirmed target amount per settlement currency, computes difference, and applies an explicit tolerance (`WISE_RECON_TOLERANCE`, default `0.01`). Wise's `amount_matched` is stored as advisory metadata and is never used as the reconciliation verdict. |
| PS-004 reference matching | Batches are matched by exact `batchNumber` or `journalEntryRef` equality scoped to the settlement currency — no substring/`contains` matching. Zero matches → reconciliation exception recorded, no batch mutated. Multiple matches → `AMBIGUOUS` outcome, exception record, no batch mutated. |
| PS-005 atomicity | Event claim, reconciliation record, batch outcome update, and audit entry are written in a single `prisma.$transaction`; any failure rolls back the whole delivery. |
| PS-006 schema version | `schema_version` must equal the configured delivery version (`WISE_WEBHOOK_DELIVERY_VERSION`, default `4.0.0`). Unsupported versions are recorded as `UNSUPPORTED_SCHEMA` events and modify no financial records. |
| PS-007 replay | `sent_at` must fall inside `WISE_WEBHOOK_MAX_AGE_HOURS` (default 24h); stale deliveries are recorded as `STALE` with no financial mutation, and the dedupe key blocks replays of already-processed events regardless of signature validity. |
| PS-008 funds confirmation | Settlement batches carry `reconciliationStatus` (MATCHED/EXCEPTION) and `fundsStatus` (UNCONFIRMED/CONFIRMED/AVAILABLE) separately from processing `status`. A webhook only sets reconciliation state; funds become CONFIRMED solely via `POST /settlement/batches/{batchNumber}/confirm-funds`, which requires a prior MATCHED reconciliation and writes its own audit entry (`SETTLEMENT_FUNDS_CONFIRMED`). |
| PS-009 retries | Provider retries are safe: duplicate deliveries return `DUPLICATE` without reprocessing; gateway-only outcomes (`UNSUPPORTED_SCHEMA`, `STALE`) are persisted for re-driving after operator review. |
| PS-010 audit trail | Each delivery records signature result, event identity, timestamps, processing outcome, payload snapshot, and error; each reconciliation records previous/updated status, difference, tolerance, and both Wise and internal identifiers (`WiseWebhookEvent`, `ReconciliationRecord`, `AuditLog`). |

## Status model

Processing `status` (OPEN/PROCESSING/COMPLETED/FAILED) is never altered by the webhook.
Reconciliation: `reconciliationStatus` = MATCHED | EXCEPTION | UNMATCHED.
Funds: `fundsStatus` = UNCONFIRMED → CONFIRMED (operator confirm-funds only) → AVAILABLE.

## Production checklist deltas

- RSA verification: mandatory (fail-closed when no key resolves)
- Duplicate/replay protection: DB-enforced via unique dedupe key + age window
- Decimal/currency reconciliation: enforced with explicit tolerance
- Atomic database transactions: enforced per delivery
- Independent funds confirmation: dedicated operator endpoint with audit trail
