/**
 * Pre-deploy script run by Render before `prisma migrate deploy`.
 *
 * 1. Marks any schema migrations that were already applied via `db push`
 *    into _prisma_migrations so that `migrate deploy` does not error.
 * 2. Runs `prisma migrate deploy` to apply any pending migrations.
 *
 * Uses only Node built-ins + the packages that are already installed as
 * Prisma transitive dependencies (no extra pg package needed).
 */
import { execSync } from 'child_process';

const MARK_APPLIED = [
  {
    name: '20261229000000_wise_webhook_event_funds_confirmation',
    checksum: '02a9f124935097d57b6720d794ccfaaa63d370b883c41605b38ca41d020ea4dc',
  },
];

async function markMigrations() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.log('[pre-deploy] DATABASE_URL not set — skipping mark step');
    return;
  }

  for (const { name, checksum } of MARK_APPLIED) {
    const sql = `
      INSERT INTO _prisma_migrations
        (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
      SELECT
        gen_random_uuid(),
        '${checksum}',
        NOW(),
        '${name}',
        '',
        NULL,
        NOW(),
        1
      WHERE NOT EXISTS (
        SELECT 1 FROM _prisma_migrations
        WHERE migration_name = '${name}'
      )
    `.trim();

    try {
      execSync(`npx prisma db execute --stdin --schema prisma/schema.prisma`, {
        input: sql,
        stdio: ['pipe', 'inherit', 'inherit'],
        env: process.env,
      });
      console.log(`[pre-deploy] Marked migration as applied: ${name}`);
    } catch (err) {
      // Non-fatal — if the table doesn't exist yet or the row already exists
      // prisma migrate deploy will handle it correctly.
      console.log(`[pre-deploy] Mark step skipped (non-fatal): ${err.message.split('\n')[0]}`);
    }
  }
}

async function runMigrations() {
  console.log('[pre-deploy] Running prisma migrate deploy...');
  execSync('npx prisma migrate deploy', {
    stdio: 'inherit',
    env: process.env,
  });
  console.log('[pre-deploy] prisma migrate deploy completed');
}

await markMigrations();
await runMigrations();
