-- Registers the 20261229000000_wise_webhook_event_funds_confirmation migration
-- as already applied. The schema changes were deployed to production via
-- prisma db push; this row prevents prisma migrate deploy from failing with
-- "migration file exists but was not applied".
INSERT INTO _prisma_migrations
  (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
SELECT
  gen_random_uuid(),
  '02a9f124935097d57b6720d794ccfaaa63d370b883c41605b38ca41d020ea4dc',
  NOW(),
  '20261229000000_wise_webhook_event_funds_confirmation',
  '',
  NULL,
  NOW(),
  1
WHERE NOT EXISTS (
  SELECT 1 FROM _prisma_migrations
  WHERE migration_name = '20261229000000_wise_webhook_event_funds_confirmation'
);
