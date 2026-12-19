/**
 * One-time seed script for the Render production database.
 * Run: npx tsx src/scripts/seed-render-db.ts
 */
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { randomUUID } from "crypto";

const PROD_URL = "postgresql://primestack_db_opg2_user:edDvkmT6NJmqBaSmqxqVL79yzLarhI0K@dpg-dci0obi9lscs73avpq60-a.oregon-postgres.render.com/primestack_db_opg2";

const p = new PrismaClient({
  datasources: { db: { url: PROD_URL } },
  log: [],
});

async function main() {
  console.log("\n=== SEEDING RENDER PRODUCTION DATABASE ===\n");

  // 1. Admin user
  const hash = await bcrypt.hash("admin123", 12);
  const admin = await p.user.upsert({
    where: { email: "admin@primestack.com" },
    create: {
      email:              "admin@primestack.com",
      username:           "admin",
      passwordHash:       hash,
      fullName:           "System Administrator",
      role:               "SUPER_ADMIN",
      isActive:           true,
      mustChangePassword: false,
      preferredLang:      "en",
    },
    update: {
      passwordHash:       hash,
      isActive:           true,
      portalPinHash:      null,
      mfaEnabled:         false,
      mustChangePassword: false,
    },
  });
  console.log("✓ Admin:", admin.email);

  // 2. System accounts
  const accounts = [
    { code: "SYSTEM-FUNDING-USD",   name: "System Funding (USD)",   type: "ASSET" as const, subtype: "FUNDING",           currency: "USD" },
    { code: "SYSTEM-FUNDING-EUR",   name: "System Funding (EUR)",   type: "ASSET" as const, subtype: "FUNDING",           currency: "EUR" },
    { code: "SYSTEM-FUNDING-GBP",   name: "System Funding (GBP)",   type: "ASSET" as const, subtype: "FUNDING",           currency: "GBP" },
    { code: "TRANSAK-FUNDING-USD",  name: "Transak Funding (USD)",  type: "ASSET" as const, subtype: "TRANSAK_FUNDING",   currency: "USD" },
    { code: "NOWPAYMENTS-FUNDING-USD", name: "NowPayments Funding (USD)", type: "ASSET" as const, subtype: "NOWPAYMENTS_FUNDING", currency: "USD" },
    { code: "SETTLEMENT-USD",       name: "Settlement Clearing",    type: "ASSET" as const, subtype: "SETTLEMENT",        currency: "USD" },
  ];
  for (const a of accounts) {
    await p.account.upsert({ where: { code: a.code }, create: a, update: {} });
    console.log("✓ Account:", a.code);
  }

  // 3. Merchant
  const merchant = await p.merchant.upsert({
    where: { code: "PSM-4AA182A2" },
    create: {
      code:        "PSM-4AA182A2",
      legalName:   "M/S.UNITED SOLAR AND WIND POWER TECHNOLOGIES",
      email:       "merchant@unitedsolar.in",
      phone:       "+918000000000",
      country:     "IN",
      status:      "ACTIVE",
      mcc:         "5999",
      metadata:    { mid: "100000000036000", msn: "PSM-4AA182A2" },
    },
    update: { status: "ACTIVE" },
  });
  console.log("✓ Merchant:", merchant.code);

  // 4. Merchant wallet account (for NowPayments/Transak credits)
  await p.account.upsert({
    where:  { code: "MERCHANT-PSM-4AA182A2-USD" },
    create: { code: "MERCHANT-PSM-4AA182A2-USD", name: "Merchant Wallet: PSM-4AA182A2 (USD)", type: "LIABILITY", subtype: "MERCHANT", currency: "USD" },
    update: {},
  });
  console.log("✓ Merchant wallet: MERCHANT-PSM-4AA182A2-USD");

  // 5. Terminal
  const terminal = await p.terminal.upsert({
    where: { tid: "EP022162" },
    create: {
      tid:             "EP022162",
      serialNumber:    "PSN-EP022162-001",
      mid:             "100000000036000",
      merchantId:      merchant.id,
      model:           "PrimeStack Platform Terminal v1",
      firmwareVersion: "FW-EP022162-1.0.0",
      location:        "PrimeStack Global Server Network",
      city:            "Bengaluru",
      country:         "IN",
      timezone:        "Asia/Kolkata",
      status:          "ACTIVE",
      config: {
        terminalType: "PLATFORM_RAIL",
        msn:          "PSM-4AA182A2",
        mid:          "100000000036000",
        currencies:   ["USD","EUR","GBP","AED","INR"],
        hostIp:       "217.165.17.194",
        hostPort:     443,
        altHostIp:    "217.165.17.194",
        altHostPort:  443,
        protocol:     "HTTPS",
        tlsVersion:   "TLS 1.2+",
        gateway:      "primestack-switch-kui0.onrender.com",
        payoutBeneficiary: {
          accountHolder: "LOUIS CALTEN INTERNATIONAL LLP",
          bankName:      "Community Federal Savings Bank",
          routingNumber: "026073008",
          accountNumber: "8335373337",
          currency:      "USD",
        },
      },
    },
    update: { status: "ACTIVE" },
  });
  console.log("✓ Terminal:", terminal.tid);

  // 6. Terminal accounts
  for (const cur of ["USD","EUR","GBP","AED","INR"]) {
    const code = `TERMINAL-EP022162-${cur}`;
    await p.account.upsert({
      where:  { code },
      create: { code, name: `Terminal Account: EP022162 (${cur})`, type: "LIABILITY", subtype: "TERMINAL", currency: cur },
      update: {},
    });
    console.log("✓ Terminal account:", code);
  }

  // 7. HMAC key
  await p.hmacKey.upsert({
    where:  { keyId: "psk_ep022162_001" },
    create: {
      keyId:      "psk_ep022162_001",
      secret:     "b9b0e96a875a897d1034296bacce0d93ad6306a851000f0c97e8e9ba45bcfeb1",
      merchantId: merchant.id,
      algorithm:  "sha256",
      status:     "ACTIVE",
    },
    update: { status: "ACTIVE" },
  });
  console.log("✓ HMAC Key: psk_ep022162_001");

  // 8. T2T IP whitelist
  const ips = [
    { ip: "217.165.17.194", note: "PrimeStack Platform Server IP" },
    { ip: "81.137.11.198",  note: "MCPRO KOOPERATION SRL - Primary Server" },
    { ip: "202.78.201.100", note: "MCPRO KOOPERATION SRL - Global IP" },
    { ip: "212.159.69.89",  note: "Authorized T2T sender" },
  ];
  for (const entry of ips) {
    await p.$executeRaw`DELETE FROM "T2tIpWhitelist" WHERE ip = ${entry.ip} AND merchant_id IS NULL`;
    await p.$executeRaw`
      INSERT INTO "T2tIpWhitelist" (id, ip, note, callback_url, merchant_id)
      VALUES (${randomUUID()}, ${entry.ip}, ${entry.note}, NULL, NULL)
    `;
    console.log("✓ Whitelisted:", entry.ip);
  }

  await p.$disconnect();

  console.log("\n✅ PRODUCTION DATABASE SEEDED SUCCESSFULLY");
  console.log("   URL:      https://primestack-switch-kui0.onrender.com");
  console.log("   Login:    admin@primestack.com / admin123");
  console.log("   Terminal: EP022162");
  console.log("   Key ID:   psk_ep022162_001\n");
}

main().catch((e) => { console.error(e); process.exit(1); });
