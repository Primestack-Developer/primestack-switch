# ADR 0001 — Authoritative money runtime and repository hygiene

- Status: Accepted
- Date: 2026-12-28
- Phase reference: Phase 17 (single-owner runtime decision)

## Decision

1. **The root Fastify application (`src/app.ts` / `src/server.ts`) is the single
   authoritative runtime for all money movement.** Ledger posting, transfers,
   switch-core settlement/reconciliation, terminal accounting, risk decisions,
   HMAC/IP authentication, and audit logging are owned by the root app and the
   root PostgreSQL database defined by `prisma/schema.prisma`.
2. **The containers under `services/` are extraction targets, not authoritative
   runtimes.** Until a service is formally promoted by a follow-up ADR that
   names its database, its authentication boundary, and its migration path, no
   `services/*` process may write to the production database or post ledger
   entries. Health checks in those containers are liveness signals only.
3. **There is exactly one inbound Wise settlement webhook path**:
   `POST /wise/webhook`, handled by `src/modules/wallet/wise-webhook.handler.ts`
   and `src/modules/wallet/wise-bulk-settlement.ts`. That path requires the
   `X-Signature-SHA256` header, verifies RSA-SHA256 over the raw body, enforces
   schema-version and replay windows, deduplicates deliveries on a unique
   `WiseWebhookEvent.dedupeKey`, reconciles with Decimal arithmetic, and never
   confirms funds availability. The older permissive
   `POST /wise/bulk-settlement` route in the webhooks module (warn-and-continue,
   verification stubbed out) is **removed**. The webhooks module remains the
   outbound subscription/dispatch orchestration only.
4. **Operator money and credential actions live behind the authenticated admin
   API with audit rows — not as loose repository scripts.** The root-level
   payout/PIN/login scripts (`send-*-payout*.ts|.cjs`, `direct-payout*.ts`,
   `execute-direct-payout.ts`, `finalize-payout.ts`, `fund-wise-and-payout.ts`,
   `login-and-payout.ts`, `reset-pin.ts`) and the `src/scripts/execute-*-payout.ts`
   helpers are removed from the product tree. History retains them; nobody
   should run untracked-shaped money tools against production.
5. **Compiled JavaScript is not source.** The checked-in `.js` siblings of
   TypeScript modules (ledger, wallet/Wise, core, shared utils, config) are
   removed from version control; `npm run build` (`tsc`) is the only build path.
6. **Repository surfaces after this ADR:** the root Fastify app (33 modules),
   15 `services/` containers (including `crypto-payout-service`), and three
   standalone processes — `start-dashboard.js` (session-authenticated console,
   default port 9005), `start-public-site.js` (public marketing site), and
   `iso20022-engine.js` (library/preview). The standalone dashboard is not part
   of the Fastify auth boundary and must not be exposed to the public internet
   without its own review.
7. **New payment rails (Stripe, Transak, NOWPayments, BHB) stay off the
   production money path** until: the ledger-owner tests below pass from a
   clean checkout, webhook verification is proven for each rail, and idempotent
   posting is demonstrated end to end.

## Money-path acceptance baseline (required before any rail promotion)

- `npm run build` exits 0 from a fresh clone.
- `npm test` passes, including tests covering: wallet posting,
  Wise bulk settlement reconciliation (signature reject, duplicate skip,
  Decimal mismatch), transfer idempotency (nonce + idempotency-key replay),
  and settlement confirm-funds gating.
- One traced payment recorded end to end: HMAC auth → risk check → ledger
  lines → settlement record → audit row.

## Consequences

- Fixes must land in the root app first; `services/` copies are updated only
  when a promotion ADR exists for that service.
- Documentation must reference this ADR whenever it describes which process
  owns a financial capability.
