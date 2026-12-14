import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const p = new PrismaClient({ log: [] });

async function main() {
  const EMAIL    = "admin@primestack.com";
  const PASSWORD = "admin123";

  const hash = await bcrypt.hash(PASSWORD, 12);

  await p.user.updateMany({
    where: { role: "SUPER_ADMIN" },
    data: {
      passwordHash:       hash,
      portalPinHash:      null,
      mfaEnabled:         false,
      isActive:           true,
      mustChangePassword: false,
    },
  });

  const user = await p.user.findFirst({
    where: { role: "SUPER_ADMIN" },
    select: { email: true, username: true, role: true, isActive: true },
  });

  console.log("\n✅ Admin credentials updated");
  console.log("   Email:    ", user?.email);
  console.log("   Password: ", PASSWORD);
  console.log("   Role:     ", user?.role);
  console.log("   Active:   ", user?.isActive);
  console.log("\n   Login URL: http://localhost:9005/login");
  console.log("   API login: POST http://localhost:9009/admin/login\n");

  await p.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
