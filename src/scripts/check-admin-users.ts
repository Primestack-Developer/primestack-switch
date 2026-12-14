import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const p = new PrismaClient({ log: [] });

async function main() {
  const users = await p.user.findMany({
    select: {
      id: true,
      email: true,
      username: true,
      role: true,
      isActive: true,
      mustChangePassword: true,
      passwordHash: true,
    },
  });

  console.log("\n=== ADMIN USERS ===");
  for (const u of users) {
    console.log(`\n  Email:    ${u.email}`);
    console.log(`  Username: ${u.username}`);
    console.log(`  Role:     ${u.role}`);
    console.log(`  Active:   ${u.isActive}`);
    console.log(`  MustChangePwd: ${u.mustChangePassword}`);

    // Test known passwords
    const candidates = ["Admin@2026", "Admin191@prime", "admin", "Admin@123", "primestack"];
    for (const pwd of candidates) {
      const match = await bcrypt.compare(pwd, u.passwordHash);
      if (match) console.log(`  Password: ✓ "${pwd}" WORKS`);
    }
  }

  await p.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
