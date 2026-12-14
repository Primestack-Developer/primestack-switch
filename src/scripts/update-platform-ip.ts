import { PrismaClient } from "@prisma/client";
import { randomUUID } from "crypto";

const p = new PrismaClient({ log: [] });

const OLD_IP = "217.165.17.194";
const NEW_IP = "217.165.17.194";

async function main() {
  console.log(`\nUpdating platform IP: ${OLD_IP} → ${NEW_IP}\n`);

  // Remove both old and new entries to avoid duplicates
  await p.$executeRaw`DELETE FROM "T2tIpWhitelist" WHERE ip = ${OLD_IP} AND merchant_id IS NULL`;
  await p.$executeRaw`DELETE FROM "T2tIpWhitelist" WHERE ip = ${NEW_IP} AND merchant_id IS NULL`;

  // Insert new IP
  await p.$executeRaw`
    INSERT INTO "T2tIpWhitelist" (id, ip, note, callback_url, merchant_id)
    VALUES (${randomUUID()}, ${NEW_IP}, ${'PrimeStack Platform Server IP — updated Dec 2026 (new office)'}, NULL, NULL)
  `;

  // Confirm
  const rows = await p.$queryRaw<{ ip: string; note: string | null }[]>`
    SELECT ip, note FROM "T2tIpWhitelist" ORDER BY added_at DESC LIMIT 10
  `;

  console.log("Current T2T Whitelist:");
  for (const r of rows) console.log(`  ${r.ip} — ${r.note ?? "-"}`);

  console.log(`\n✅ Platform IP updated to ${NEW_IP}\n`);
  await p.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
