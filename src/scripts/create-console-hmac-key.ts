/**
 * Creates the console HMAC key used by the dashboard to call the API.
 * Run against the production database.
 */
import { PrismaClient } from "@prisma/client";

const PROD_URL = "postgresql://primestack_db_opg2_user:edDvkmT6NJmqBaSmqxqVL79yzLarhI0K@dpg-dci0obi9lscs73avpq60-a.oregon-postgres.render.com/primestack_db_opg2";

const p = new PrismaClient({
  datasources: { db: { url: PROD_URL } },
  log: [],
});

async function main() {
  // Find the admin user to link the key to
  const admin = await p.user.findFirst({
    where: { role: "SUPER_ADMIN" },
    select: { id: true, email: true, merchantId: true },
  });

  if (!admin) throw new Error("No SUPER_ADMIN user found");

  // Find the demo merchant to link console key to
  const merchant = await p.merchant.findUnique({
    where: { code: "PSM-4AA182A2" },
    select: { id: true },
  });

  if (!merchant) throw new Error("Merchant PSM-4AA182A2 not found");

  // Create the console HMAC key
  await p.hmacKey.upsert({
    where: { keyId: "psk_console_001" },
    create: {
      keyId:      "psk_console_001",
      secret:     "devconsolesecret123456789",
      merchantId: merchant.id,
      algorithm:  "sha256",
      status:     "ACTIVE",
    },
    update: {
      secret: "devconsolesecret123456789",
      status: "ACTIVE",
    },
  });

  console.log("✓ Console HMAC key created: psk_console_001");
  console.log("  Secret: devconsolesecret123456789");
  console.log("  Merchant:", merchant.id);

  await p.$disconnect();
  console.log("\n✅ Done — dashboard can now call the API");
}

main().catch((e) => { console.error(e); process.exit(1); });
