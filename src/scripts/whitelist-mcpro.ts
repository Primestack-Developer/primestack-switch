import { PrismaClient } from "@prisma/client";
import { randomUUID } from "crypto";

const p = new PrismaClient({ log: [] });

async function main() {
  // MCPRO KOOPERATION SRL — Server IPs to whitelist
  const ips = [
    { ip: "81.137.11.198", note: "MCPRO KOOPERATION SRL — Primary Server IP — SERVER ID: YP58001/204" },
    { ip: "202.78.201.100", note: "MCPRO KOOPERATION SRL — Global IP — GLOBAL ID: YP58001" },
  ];

  console.log("\n=== WHITELISTING MCPRO KOOPERATION SRL IPs ===\n");

  for (const entry of ips) {
    // Remove existing entry first (idempotent)
    await p.$executeRaw`
      DELETE FROM "T2tIpWhitelist"
      WHERE ip = ${entry.ip} AND merchant_id IS NULL
    `;
    // Insert fresh
    await p.$executeRaw`
      INSERT INTO "T2tIpWhitelist" (id, ip, note, callback_url, merchant_id)
      VALUES (${randomUUID()}, ${entry.ip}, ${entry.note}, NULL, NULL)
    `;
    console.log(`  ✓ Whitelisted: ${entry.ip}`);
    console.log(`    Note: ${entry.note}`);
  }

  // Confirm
  const rows = await p.$queryRaw<{ ip: string; note: string; added_at: Date }[]>`
    SELECT ip, note, added_at FROM "T2tIpWhitelist" ORDER BY added_at DESC LIMIT 10
  `;

  console.log("\n=== CURRENT T2T WHITELIST ===");
  for (const r of rows) {
    console.log(`  ${r.ip} — ${r.note ?? "-"}`);
  }

  await p.$disconnect();
  console.log("\n✅ MCPRO IPs whitelisted. They can now call POST /t2t/ping to verify connectivity.\n");
}

main().catch((e) => { console.error(e); process.exit(1); });
