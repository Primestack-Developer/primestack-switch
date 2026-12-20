import { PrismaClient } from "@prisma/client";

const PROD_URL = "postgresql://primestack_db_opg2_user:edDvkmT6NJmqBaSmqxqVL79yzLarhI0K@dpg-dci0obi9lscs73avpq60-a.oregon-postgres.render.com/primestack_db_opg2";

const p = new PrismaClient({ datasources: { db: { url: PROD_URL } }, log: [] });

async function main() {
  const merchant = await p.merchant.findUnique({ where: { code: "PSM-4AA182A2" }, select: { id: true } });
  if (!merchant) throw new Error("Merchant not found");

  // Fix console key — secret must match CONSOLE_HMAC_SECRET in dashboard env
  await p.hmacKey.upsert({
    where:  { keyId: "psk_console_001" },
    create: { keyId: "psk_console_001", secret: "devconsolesecret123456789", merchantId: merchant.id, algorithm: "sha256", status: "ACTIVE" },
    update: { secret: "devconsolesecret123456789", status: "ACTIVE" },
  });
  console.log("✓ psk_console_001 secret synced to: devconsolesecret123456789");

  // Also check the EP022162 key is correct
  await p.hmacKey.upsert({
    where:  { keyId: "psk_ep022162_001" },
    create: { keyId: "psk_ep022162_001", secret: "b9b0e96a875a897d1034296bacce0d93ad6306a851000f0c97e8e9ba45bcfeb1", merchantId: merchant.id, algorithm: "sha256", status: "ACTIVE" },
    update: { secret: "b9b0e96a875a897d1034296bacce0d93ad6306a851000f0c97e8e9ba45bcfeb1", status: "ACTIVE" },
  });
  console.log("✓ psk_ep022162_001 secret synced");

  // List all keys
  const keys = await p.hmacKey.findMany({ select: { keyId: true, status: true, merchantId: true } });
  console.log("\nAll HMAC keys in production:");
  keys.forEach(k => console.log(" ", k.keyId, "|", k.status));

  await p.$disconnect();
  console.log("\n✅ Done — restart the dashboard on Render to pick up changes");
}

main().catch((e) => { console.error(e); process.exit(1); });
