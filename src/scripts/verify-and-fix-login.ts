import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const p = new PrismaClient({ log: [] });

async function main() {
  const NEW_PASSWORD = "PrimeStack@2026";

  // 1. Check what's in the DB right now
  const user = await p.user.findFirst({
    where: { email: "admin@primestack.com" },
    select: { id: true, email: true, passwordHash: true, isActive: true, portalPinHash: true, mfaEnabled: true },
  });

  if (!user) {
    console.log("USER NOT FOUND — creating fresh admin user...");
    const hash = await bcrypt.hash(NEW_PASSWORD, 12);
    await p.user.create({
      data: {
        email:        "admin@primestack.com",
        username:     "admin",
        passwordHash: hash,
        fullName:     "System Administrator",
        role:         "SUPER_ADMIN",
        isActive:     true,
        mustChangePassword: false,
      },
    });
    console.log("✓ Admin user created");
    console.log("  Email:    admin@primestack.com");
    console.log("  Password: PrimeStack@2026");
    await p.$disconnect();
    return;
  }

  // 2. Test current hash
  const currentWorks = await bcrypt.compare(NEW_PASSWORD, user.passwordHash);
  console.log("\nDB state:");
  console.log("  Email:        ", user.email);
  console.log("  isActive:     ", user.isActive);
  console.log("  portalPinHash:", user.portalPinHash ? "SET" : "null");
  console.log("  mfaEnabled:   ", user.mfaEnabled);
  console.log("  PrimeStack@2026 matches hash:", currentWorks);

  // 3. Force re-hash and save no matter what
  const freshHash = await bcrypt.hash(NEW_PASSWORD, 12);
  await p.user.update({
    where: { id: user.id },
    data: {
      passwordHash:    freshHash,
      portalPinHash:   null,   // remove any PIN requirement
      mfaEnabled:      false,  // disable MFA
      isActive:        true,
      mustChangePassword: false,
    },
  });

  // 4. Verify what we just wrote
  const updated = await p.user.findUnique({
    where: { id: user.id },
    select: { passwordHash: true, portalPinHash: true, mfaEnabled: true, isActive: true },
  });
  const finalCheck = await bcrypt.compare(NEW_PASSWORD, updated!.passwordHash);

  console.log("\nAfter fix:");
  console.log("  passwordHash updated: true");
  console.log("  portalPinHash:       ", updated!.portalPinHash ?? "null (cleared)");
  console.log("  mfaEnabled:          ", updated!.mfaEnabled);
  console.log("  PrimeStack@2026 now works:", finalCheck);

  console.log("\n════════════════════════════════");
  console.log("LOGIN CREDENTIALS:");
  console.log("  Email:    admin@primestack.com");
  console.log("  Password: PrimeStack@2026");
  console.log("  URL:      http://localhost:9005/login");
  console.log("════════════════════════════════\n");

  await p.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
