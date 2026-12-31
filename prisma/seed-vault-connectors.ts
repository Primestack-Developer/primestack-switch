/**
 * Seed Vault Bank Connectors
 *
 * Creates vault connectors for multiple banks with API credentials.
 * This is a GENERIC bank integration - works with ANY bank that has an API.
 *
 * Banks configured here:
 *   - Wells Fargo (USA)
 *   - First Citizens Bank (USA)
 *   - Add more banks as needed
 *
 * Each connector stores:
 *   - Bank account details
 *   - API credentials (encrypted)
 *   - API endpoint URL
 *   - Routing numbers (ACH, Wire, SWIFT)
 *
 * Run with: npx tsx prisma/seed-vault-connectors.ts
 */
import { PrismaClient } from "@prisma/client";
import { createCipheriv, randomBytes } from "node:crypto";

const prisma = new PrismaClient();

// ── Encryption (matches vault.service.ts) ─────────────────────────────────────

function getEncryptionKey(): Buffer {
  const hex = (process.env.VAULT_ENCRYPTION_KEY ?? process.env.S2S_SECRET_KEY ?? "").trim();
  if (!hex || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error(
      "VAULT_ENCRYPTION_KEY (or S2S_SECRET_KEY) must be a 64-character hex string"
    );
  }
  return Buffer.from(hex, "hex");
}

function encryptValue(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${enc.toString("hex")}`;
}

// ── Bank Connector Definitions ────────────────────────────────────────────────

interface BankConnectorConfig {
  label: string;
  bankName: string;
  accountNumber: string;
  accountHolder: string;
  swiftCode?: string;
  country: string;
  currency: string;
  routingAch?: string;
  routingWire?: string;
  bankAddress?: string;
  bankApiEndpoint?: string;
  apiKey?: string;
  secretKey?: string;
}

// Bank configurations - read from environment variables
const BANK_CONFIGS: BankConnectorConfig[] = [
  // ═══════════════════════════════════════════════════════════════════════
  // WELLS FARGO BANK
  // ═══════════════════════════════════════════════════════════════════════
  {
    label: "Wells Fargo - Donna Checking (USD)",
    bankName: "Wells Fargo Bank, N.A.",
    accountNumber: "1762450102",
    accountHolder: "DONNA",
    swiftCode: "WFBIUS6S",
    country: "US",
    currency: "USD",
    routingAch: "121042882",
    routingWire: "121000248",
    bankAddress: "420 Montgomery Street, San Francisco, CA 94104, USA",
    bankApiEndpoint: process.env.WELLS_FARGO_API_ENDPOINT,
    apiKey: process.env.WELLS_FARGO_API_KEY,
    secretKey: process.env.WELLS_FARGO_SECRET_KEY,
  },

  // ═══════════════════════════════════════════════════════════════════════
  // FIRST CITIZENS BANK
  // ═══════════════════════════════════════════════════════════════════════
  {
    label: "First Citizens Bank - Operating (USD)",
    bankName: "First-Citizens Bank & Trust Company",
    accountNumber: process.env.FIRST_CITIZENS_ACCOUNT_NUMBER || "0000000000",
    accountHolder: process.env.FIRST_CITIZENS_ACCOUNT_HOLDER || "ACCOUNT_HOLDER",
    swiftCode: "FCBKUS33",
    country: "US",
    currency: "USD",
    routingAch: process.env.FIRST_CITIZENS_ROUTING_ACH || "053100300",
    routingWire: process.env.FIRST_CITIZENS_ROUTING_WIRE || "053100300",
    bankAddress: "4300 Six Forks Road, Raleigh, NC 27609, USA",
    bankApiEndpoint: process.env.FIRST_CITIZENS_API_ENDPOINT,
    apiKey: process.env.FIRST_CITIZENS_API_KEY,
    secretKey: process.env.FIRST_CITIZENS_SECRET_KEY,
  },

  // ═══════════════════════════════════════════════════════════════════════
  // ADD MORE BANKS HERE
  // Copy the template below and fill in your bank details
  // ═══════════════════════════════════════════════════════════════════════
  // {
  //   label: "Your Bank Name - Account Type",
  //   bankName: "Your Bank Full Name",
  //   accountNumber: process.env.YOUR_BANK_ACCOUNT_NUMBER || "0000000000",
  //   accountHolder: process.env.YOUR_BANK_ACCOUNT_HOLDER || "ACCOUNT_HOLDER",
  //   swiftCode: "SWIFTBIC",
  //   country: "US",
  //   currency: "USD",
  //   routingAch: process.env.YOUR_BANK_ROUTING_ACH || "000000000",
  //   routingWire: process.env.YOUR_BANK_ROUTING_WIRE || "000000000",
  //   bankAddress: "Bank Address",
  //   bankApiEndpoint: process.env.YOUR_BANK_API_ENDPOINT,
  //   apiKey: process.env.YOUR_BANK_API_KEY,
  //   secretKey: process.env.YOUR_BANK_SECRET_KEY,
  // },
];

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  console.log("═══════════════════════════════════════════════════════════════");
  console.log("           PRIMESTACK VAULT - BANK CONNECTOR SEED");
  console.log("═══════════════════════════════════════════════════════════════\n");

  let created = 0;
  let skipped = 0;

  for (const config of BANK_CONFIGS) {
    console.log(`\n📝 Processing: ${config.bankName}`);
    console.log("─".repeat(60));

    // Check for existing connector with same account
    const existing = await prisma.vaultConnector.findFirst({
      where: {
        bankName: { contains: config.bankName.split(" ")[0], mode: "insensitive" },
        accountNumber: config.accountNumber,
      },
    });

    if (existing) {
      console.log(`   ⚠️  Already exists: ${existing.label}`);
      console.log(`      ID: ${existing.id}`);
      skipped++;
      continue;
    }

    // Create vault ledger account
    const bankSlug = config.bankName.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-");
    const vaultAccountCode = `VAULT:${bankSlug}:${config.currency}`;

    let vaultAccount = await prisma.account.findUnique({
      where: { code: vaultAccountCode },
    });

    if (!vaultAccount) {
      vaultAccount = await prisma.account.create({
        data: {
          code: vaultAccountCode,
          name: `Vault: ${config.bankName} (${config.currency})`,
          type: "ASSET",
          subtype: "VAULT",
          currency: config.currency,
          balance: 0,
        },
      });
      console.log(`   ✓ Created ledger account: ${vaultAccountCode}`);
    } else {
      console.log(`   ✓ Using existing ledger account: ${vaultAccountCode}`);
    }

    // Encrypt credentials if provided
    const encryptedApiKey = config.apiKey ? encryptValue(config.apiKey) : null;
    const encryptedSecretKey = config.secretKey ? encryptValue(config.secretKey) : null;

    // Create the connector
    const connector = await prisma.vaultConnector.create({
      data: {
        label: config.label,
        vaultAccountCode,
        currency: config.currency,
        bankName: config.bankName,
        accountNumber: config.accountNumber,
        swiftCode: config.swiftCode,
        accountHolder: config.accountHolder,
        country: config.country,
        bankApiEndpoint: config.bankApiEndpoint ?? null,
        bankApiMethod: "POST",
        apiKey: encryptedApiKey,
        apiKeyId: config.apiKey ? `${bankSlug}_${Date.now()}` : null,
        secretKey: encryptedSecretKey,
        pollingIntervalSeconds: 300,
        autoCreditEnabled: false,
        autoFundEnabled: false,
        status: "ACTIVE",
        metadata: {
          routingNumbers: {
            ach: config.routingAch,
            wire: config.routingWire,
            swift: config.swiftCode,
          },
          bankAddress: config.bankAddress,
        },
      },
    });

    console.log(`   ✅ Created connector: ${connector.id}`);
    console.log(`      Account: ••••${connector.accountNumber.slice(-4)}`);
    console.log(`      SWIFT: ${connector.swiftCode}`);
    console.log(`      Routing (ACH): ${config.routingAch}`);
    console.log(`      Routing (Wire): ${config.routingWire}`);
    
    if (config.bankApiEndpoint) {
      console.log(`      API: ${config.bankApiEndpoint}`);
      console.log(`      API Key: ${encryptedApiKey ? "✓ Configured" : "✗ Not set"}`);
      console.log(`      Secret: ${encryptedSecretKey ? "✓ Configured" : "✗ Not set"}`);
    } else {
      console.log(`      API: Not configured (manual mode)`);
    }

    created++;
  }

  // Summary
  console.log("\n═══════════════════════════════════════════════════════════════");
  console.log("                        SUMMARY");
  console.log("═══════════════════════════════════════════════════════════════");
  console.log(`   Created: ${created} connector(s)`);
  console.log(`   Skipped: ${skipped} connector(s) (already exist)`);
  console.log("═══════════════════════════════════════════════════════════════");

  // Show how to add API credentials
  console.log("\n📌 TO ENABLE BANK API OPERATIONS:");
  console.log("─────────────────────────────────────────────────────────────");
  console.log("Set environment variables before running this script:");
  console.log("");
  console.log("  For Wells Fargo:");
  console.log("    WELLS_FARGO_API_KEY=xxx");
  console.log("    WELLS_FARGO_SECRET_KEY=xxx");
  console.log("    WELLS_FARGO_API_ENDPOINT=https://api.wellsfargo.com/v1");
  console.log("");
  console.log("  For First Citizens Bank:");
  console.log("    FIRST_CITIZENS_API_KEY=xxx");
  console.log("    FIRST_CITIZENS_SECRET_KEY=xxx");
  console.log("    FIRST_CITIZENS_API_ENDPOINT=https://api.firstcitizens.com/v1");
  console.log("");
  console.log("  Or update via API:");
  console.log("    PATCH /vault/connectors/:id");
  console.log("    { \"apiKey\": \"xxx\", \"secretKey\": \"xxx\" }");
  console.log("─────────────────────────────────────────────────────────────");

  // Show available endpoints
  console.log("\n🔌 AVAILABLE API ENDPOINTS:");
  console.log("─────────────────────────────────────────────────────────────");
  console("  GET    /vault/connectors           List all connectors");
  console.log("  POST   /vault/connectors           Create new connector");
  console.log("  GET    /vault/connectors/:id       Get connector details");
  console.log("  PATCH  /vault/connectors/:id       Update connector");
  console.log("  DELETE /vault/connectors/:id       Delete connector");
  console.log("  POST   /vault/connectors/:id/test  Test API connection");
  console.log("  GET    /vault/connectors/:id/balance  Get account balance");
  console.log("  POST   /vault/connectors/:id/pull  Pull funds from bank");
  console.log("  POST   /vault/connectors/:id/push  Push funds to bank");
  console.log("─────────────────────────────────────────────────────────────");
}

main()
  .catch((error) => {
    console.error("\n❌ Seed failed:", error.message);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
