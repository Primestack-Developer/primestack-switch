/**
 * Production DB setup script.
 * Run with the RENDER_DATABASE_URL env var set.
 * Sets up schema and seeds admin user.
 */
import { execSync } from "child_process";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const PROD_URL = process.env.RENDER_DATABASE_URL!;
if (!PROD_URL) throw new Error("RENDER_DATABASE_URL is required");

console.log("\n=== PRODUCTION DB SETUP ===");
console.log("Target:", PROD_URL.replace(/:[^:@]+@/, ":****@"));
console.log("\n1. Pushing Prisma schema...");

execSync(`npx prisma db push --accept-data-loss`, {
  env: { ...process.env, DATABASE_URL: PROD_URL },
  stdio: "inherit",
});

console.log("\n2. Seeding admin user...");
const p = new PrismaClient({
  datasources: { db: { url: PROD_URL } },
  log: [],
});

const hash = await bcrypt.hash("admin123", 12);
const admin = await p.user.upsert({
  where: { email: "admin@primestack.com" },
  create: {
    email:        "admin@primestack.com",
    username:     "admin",
    passwordHash: hash,
    fullName:     "System Administrator",
    role:         "SUPER_ADMIN",
    isActive:     true,
    mustChangePassword: false,
    preferredLang: "en",
  },
  update: {
    passwordHash: hash,
    isActive:     true,
    portalPinHash: null,
    mfaEnabled:   false,
    mustChangePassword: false,
  },
});
console.log("   Admin user:", admin.email, "(SUPER_ADMIN)");

console.log("\n3. Creating system ledger accounts...");
const accounts = [
  { code: "SYSTEM-FUNDING-USD", name: "System Funding (USD)", type: "ASSET"   as const, subtype: "FUNDING",    currency: "USD" },
  { code: "SYSTEM-FUNDING-EUR", name: "System Funding (EUR)", type: "ASSET"   as const, subtype: "FUNDING",    currency: "EUR" },
  { code: "SYSTEM-FUNDING-GBP", name: "System Funding (GBP)", type: "ASSET"  as const, subtype: "FUNDING",    currency: "GBP" },
  { code: "TRANSAK-FUNDING-USD", name: "Transak Funding (USD)", type: "ASSET" as const, subtype: "TRANSAK_FUNDING", currency: "USD" },
  { code: "SETTLEMENT-USD",     name: "Settlement Clearing",   type: "ASSET"  as const, subtype: "SETTLEMENT", currency: "USD" },
];
for (const a of accounts) {
  await p.account.upsert({ where: { code: a.code }, create: a, update: {} });
  console.log("  ", a.code);
}

console.log("\n4. Creating merchant PSM-4AA182A2...");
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
console.log("   Merchant:", merchant.code);

console.log("\n5. Creating terminal EP022162...");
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
      gateway:      "primestack-switch.onrender.com",
      payoutBeneficiary: {
        accountHolder: "LOUIS CALTEN INTERNATIONAL LLP",
        bankName:      "Community Federal Savings Bank",
        routingNumber: "026073008",
        accountNumber: "8335373337",
        currency:      "USD",
      },
      journalEntryRef: "JE-DIRECT-LEDGER-PAYOUT-PAYOUT-MX3HBI1QE27E9770A594",
    },
  },
  update: { status: "ACTIVE" },
});
console.log("   Terminal:", terminal.tid);

console.log("\n6. Creating terminal ledger accounts...");
const currencies = ["USD","EUR","GBP","AED","INR"];
for (const cur of currencies) {
  const code = `TERMINAL-EP022162-${cur}`;
  await p.account.upsert({
    where: { code },
    create: { code, name: `Terminal Account: EP022162 (${cur})`, type: "LIABILITY", subtype: "TERMINAL", currency: cur },
    update: {},
  });
  console.log("  ", code);
}

console.log("\n7. Creating HMAC key...");
await p.hmacKey.upsert({
  where: { keyId: "psk_ep022162_001" },
  create: {
    keyId:      "psk_ep022162_001",
    secret:     "b9b0e96a875a897d1034296bacce0d93ad6306a851000f0c97e8e9ba45bcfeb1",
    merchantId: merchant.id,
    algorithm:  "sha256",
    status:     "ACTIVE",
  },
  update: { status: "ACTIVE" },
});
console.log("   Key ID: psk_ep022162_001");

console.log("\n8. Whitelisting IPs...");
const ips = [
  { ip: "217.165.17.194", note: "PrimeStack Platform Server IP" },
  { ip: "81.137.11.198",  note: "MCPRO KOOPERATION SRL - Primary Server" },
  { ip: "202.78.201.100", note: "MCPRO KOOPERATION SRL - Global IP" },
  { ip: "212.159.69.89",  note: "Authorized T2T sender" },
];
for (const entry of ips) {
  await p.$executeRaw`DELETE FROM "T2tIpWhitelist" WHERE ip = ${entry.ip} AND merchant_id IS NULL`;
  await p.$executeRaw`INSERT INTO "T2tIpWhitelist" (id, ip, note, callback_url, merchant_id) VALUES (gen_random_uuid()::text, ${entry.ip}, ${entry.note}, NULL, NULL)`;
  console.log("   Whitelisted:", entry.ip);
}

await p.$disconnect();

console.log("\n✅ PRODUCTION DATABASE READY");
console.log("   Admin:    admin@primestack.com / admin123");
console.log("   Terminal: EP022162 (PSM-4AA182A2)");
console.log("   Key ID:   psk_ep022162_001\n");
