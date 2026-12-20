import { PrismaClient } from "@prisma/client";
import { randomUUID } from "crypto";

const PROD_URL = "postgresql://primestack_db_opg2_user:edDvkmT6NJmqBaSmqxqVL79yzLarhI0K@dpg-dci0obi9lscs73avpq60-a.oregon-postgres.render.com/primestack_db_opg2";
const p = new PrismaClient({ datasources: { db: { url: PROD_URL } }, log: [] });

async function main() {
  const NEW_IP = "217.165.19.121";
  const NOTE   = "Authorized T2T sender — added Dec 2026";

  await p.$executeRaw`DELETE FROM "T2tIpWhitelist" WHERE ip = ${NEW_IP} AND merchant_id IS NULL`;
  await p.$executeRaw`
    INSERT INTO "T2tIpWhitelist" (id, ip, note, callback_url, merchant_id)
    VALUES (${randomUUID()}, ${NEW_IP}, ${NOTE}, NULL, NULL)
  `;

  const rows = await p.$queryRaw<{ ip: string; note: string | null }[]>`
    SELECT ip, note FROM "T2tIpWhitelist" ORDER BY added_at DESC LIMIT 10
  `;

  console.log("\n✅ Whitelisted:", NEW_IP);
  console.log("\nCurrent whitelist:");
  rows.forEach(r => console.log(" ", r.ip, "—", r.note ?? "-"));
  await p.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
