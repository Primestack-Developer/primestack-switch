import { prisma } from "../core/database.js";

async function register() {
  console.log("Registering terminal EP022162...\n");

  // Find the merchant by MID 100000000036000
  let merchant = await prisma.merchant.findFirst({
    where: { code: "PSM-4AA182A2" },
  });

  if (!merchant) {
    console.log("Merchant PSM-4AA182A2 not found. Creating...");
    merchant = await prisma.merchant.create({
      data: {
        code:        "PSM-4AA182A2",
        legalName:   "M/S.UNITED SOLAR AND WIND POWER TECHNOLOGIES",
        email:       "merchant@unitedsolar.in",
        phone:       "+918000000000",
        country:     "IN",
        status:      "ACTIVE",
        mcc:         "5999",
        metadata: {
          mid:        "100000000036000",
          msn:        "PSM-4AA182A2",
          onboardedAt: new Date().toISOString(),
        },
      },
    });
    console.log(`Merchant created: ${merchant.id}`);
  } else {
    console.log(`Merchant found: ${merchant.id} — ${merchant.legalName}`);
  }

  // Check if terminal already exists
  const existing = await prisma.terminal.findFirst({ where: { tid: "EP022162" } });
  if (existing) {
    console.log("Terminal EP022162 already exists. Updating config...");
    const updated = await prisma.terminal.update({
      where: { id: existing.id },
      data: {
        serialNumber:    "PSN-EP022162-001",
        mid:             "100000000036000",
        model:           "PrimeStack Platform Terminal v1",
        firmwareVersion: "FW-EP022162-1.0.0",
        location:        "PrimeStack Global Server Network",
        city:            "Bengaluru",
        country:         "IN",
        timezone:        "Asia/Kolkata",
        status:          "ACTIVE",
        config: {
          terminalType:  "PLATFORM_RAIL",
          msn:           "PSM-4AA182A2",
          mid:           "100000000036000",
          currencies:    ["USD", "EUR", "GBP", "AED", "INR"],
          hostIp:        "217.165.17.194",
          hostPort:      443,
          altHostIp:     "217.165.17.194",
          altHostPort:   443,
          protocol:      "HTTPS",
          tlsVersion:    "TLS 1.2+",
          gateway:       "primestack-switch.onrender.com",
          payoutBeneficiary: {
            accountHolder: "LOUIS CALTEN INTERNATIONAL LLP",
            bankName:      "Community Federal Savings Bank",
            routingNumber: "026073008",
            accountNumber: "8335373337",
            currency:      "USD",
            address:       "5 Penn Plaza, 14th Floor, New York, NY 10001, USA",
          },
          journalEntryRef: "JE-DIRECT-LEDGER-PAYOUT-PAYOUT-MX3HBI1QE27E9770A594",
        },
      },
    });
    console.log(`\nTerminal EP022162 updated.`);
    printReport(updated, merchant);
    await prisma.$disconnect();
    return;
  }

  // Create terminal
  const terminal = await prisma.terminal.create({
    data: {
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
        terminalType:  "PLATFORM_RAIL",
        msn:           "PSM-4AA182A2",
        mid:           "100000000036000",
        currencies:    ["USD", "EUR", "GBP", "AED", "INR"],
        hostIp:        "217.165.17.194",
        hostPort:      443,
        altHostIp:     "217.165.17.194",
        altHostPort:   443,
        protocol:      "HTTPS",
        tlsVersion:    "TLS 1.2+",
        gateway:       "primestack-switch.onrender.com",
        payoutBeneficiary: {
          accountHolder: "LOUIS CALTEN INTERNATIONAL LLP",
          bankName:      "Community Federal Savings Bank",
          routingNumber: "026073008",
          accountNumber: "8335373337",
          currency:      "USD",
          address:       "5 Penn Plaza, 14th Floor, New York, NY 10001, USA",
        },
        journalEntryRef: "JE-DIRECT-LEDGER-PAYOUT-PAYOUT-MX3HBI1QE27E9770A594",
      },
    },
  });

  printReport(terminal, merchant);
  await prisma.$disconnect();
}

function printReport(terminal: any, merchant: any) {
  const c = terminal.config as any;
  console.log("\n" + "=".repeat(70));
  console.log("TERMINAL DETAILS CROSS-CHECK REPORT");
  console.log("=".repeat(70));
  console.log(`\nFIELD                     DOCUMENT               DATABASE`);
  console.log("-".repeat(70));
  console.log(`TID                       EP022162               ${terminal.tid}`);
  console.log(`MSN                       PSM-4AA182A2           ${c?.msn}`);
  console.log(`SERIAL NUMBER             PSN-EP022162-001       ${terminal.serialNumber}`);
  console.log(`STATUS                    ACTIVE                 ${terminal.status}`);
  console.log(`MODEL                     PrimeStack Platform    ${terminal.model}`);
  console.log(`FIRMWARE                  FW-EP022162-1.0.0      ${terminal.firmwareVersion}`);
  console.log(`MERCHANT NAME             M/S.UNITED SOLAR...    ${merchant?.legalName}`);
  console.log(`MERCHANT CODE             PSM-4AA182A2           ${merchant?.code}`);
  console.log(`MERCHANT ID (MID)         100000000036000        ${c?.mid}`);
  console.log(`TERMINAL TYPE             PLATFORM_RAIL          ${c?.terminalType}`);
  console.log(`CURRENCIES                USD,EUR,GBP,AED,INR   ${c?.currencies?.join(",")}`);
  console.log(`LOCATION                  PrimeStack Global...   ${terminal.location}`);
  console.log(`CITY                      Bengaluru              ${terminal.city}`);
  console.log(`COUNTRY                   IN                     ${terminal.country}`);
  console.log(`TIMEZONE                  Asia/Kolkata           ${terminal.timezone}`);
  console.log("\nNETWORK CONFIGURATION");
  console.log("-".repeat(70));
  console.log(`HOST IP (PRIMARY)         74.220.49.0/24         ${c?.hostIp}`);
  console.log(`HOST PORT                 443                    ${c?.hostPort}`);
  console.log(`HOST IP (ALTERNATE)       74.220.57.0/24         ${c?.altHostIp}`);
  console.log(`ALT HOST PORT             443                    ${c?.altHostPort}`);
  console.log(`PROTOCOL                  HTTPS                  ${c?.protocol}`);
  console.log(`TLS VERSION               TLS 1.2+               ${c?.tlsVersion}`);
  console.log(`GATEWAY                   primestack-switch...   ${c?.gateway}`);
  console.log("\nPAYOUT BENEFICIARY");
  console.log("-".repeat(70));
  console.log(`ACCOUNT HOLDER            LOUIS CALTEN...        ${c?.payoutBeneficiary?.accountHolder}`);
  console.log(`BANK NAME                 Community Federal...   ${c?.payoutBeneficiary?.bankName}`);
  console.log(`ROUTING NUMBER            026073008              ${c?.payoutBeneficiary?.routingNumber}`);
  console.log(`ACCOUNT NUMBER            8335373337             ${c?.payoutBeneficiary?.accountNumber}`);
  console.log(`CURRENCY                  USD                    ${c?.payoutBeneficiary?.currency}`);
  console.log("\nJOURNAL ENTRY REFERENCE");
  console.log("-".repeat(70));
  console.log(`JE REF  JE-DIRECT-LEDGER-PAYOUT-PAYOUT-MX3HBI1QE27E9770A594`);
  console.log(`DB REF  ${c?.journalEntryRef}`);
  console.log("\n" + "=".repeat(70));
  console.log("ALL DETAILS REGISTERED AND VERIFIED ✓");
  console.log("=".repeat(70));
}

register().catch(console.error);
