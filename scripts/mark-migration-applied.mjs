/**
 * Marks the 20261229000000_wise_webhook_event_funds_confirmation migration as
 * already applied in _prisma_migrations, because those schema changes were
 * applied to the production database via `prisma db push` before the migration
 * file was written.  Running this before `prisma migrate deploy` prevents a
 * "migration file exists but was not applied" error on deploys.
 *
 * Safe to run multiple times — skips if the row already exists.
 */
import pg from 'pg';
const { Client } = pg;

const MIGRATION = '20261229000000_wise_webhook_event_funds_confirmation';
// SHA-256 of the migration file content (computed locally, matches Prisma's checksum)
const CHECKSUM  = '02a9f124935097d57b6720d794ccfaaa63d370b883c41605b38ca41d020ea4dc';

const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL not set'); process.exit(1); }

const client = new Client({
  connectionString: url,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

try {
  await client.connect();

  // Check if _prisma_migrations table exists (it may not on a brand-new DB)
  const tbl = await client.query(
    "SELECT 1 FROM information_schema.tables WHERE table_name='_prisma_migrations' LIMIT 1"
  );
  if (!tbl.rows.length) {
    console.log('_prisma_migrations table does not exist yet — skipping mark step');
    await client.end();
    process.exit(0);
  }

  const existing = await client.query(
    'SELECT id FROM _prisma_migrations WHERE migration_name = $1',
    [MIGRATION]
  );

  if (existing.rows.length > 0) {
    console.log(`Migration already recorded: ${MIGRATION}`);
  } else {
    await client.query(
      `INSERT INTO _prisma_migrations
         (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
       VALUES
         (gen_random_uuid(), $1, NOW(), $2, '', NULL, NOW(), 1)`,
      [CHECKSUM, MIGRATION]
    );
    console.log(`Marked as applied: ${MIGRATION}`);
  }
} catch (err) {
  console.error('mark-migration-applied error:', err.message);
  // Non-fatal — allow prisma migrate deploy to handle it
} finally {
  await client.end().catch(() => {});
}
