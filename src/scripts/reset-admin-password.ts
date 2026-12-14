import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const p = new PrismaClient({ log: [] });

async function main() {
  const NEW_PASSWORD = "PrimeStack@2026";
  const hash = await bcrypt.hash(NEW_PASSWORD, 12);

  // Update ALL admin users to the new password
  const users = await p.user.findMany({
    select: { id: true, email: true, username: true, role: true },
  });

  console.log("\n=== RESETTING ALL USER PASSWORDS ===\n");

  for (const u of users) {
    await p.user.update({
      where: { id: u.id },
      data: {
        passwordHash: hash,
        mustChangePassword: false,
        isActive: true,
      },
    });
    console.log(`  ✓ Reset: ${u.email} (${u.role})`);
  }

  console.log("\n=== NEW CREDENTIALS ===");
  console.log("  Admin email:    admin@primestack.com");
  console.log("  Password:       PrimeStack@2026");
  console.log("  Login URL:      http://localhost:9005/login");
  console.log("  API Login:      POST http://localhost:9009/admin/login");
  console.log("  Body:           { \"email\": \"admin@primestack.com\", \"password\": \"PrimeStack@2026\" }");

  await p.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
