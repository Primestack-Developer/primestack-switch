import { execSync } from "child_process";

const PROD_URL = "postgresql://primestack_db_opg2_user:edDvkmT6NJmqBaSmqxqVL79yzLarhI0K@dpg-dci0obi9lscs73avpq60-a.oregon-postgres.render.com/primestack_db_opg2";

console.log("Pushing schema to Render PostgreSQL...");
console.log("Target:", PROD_URL.replace(/:[^:@]+@/, ":****@"));

execSync("npx prisma db push --accept-data-loss", {
  env: { ...process.env, DATABASE_URL: PROD_URL },
  stdio: "inherit",
  timeout: 120000,
});

console.log("\n✅ Schema pushed successfully.");
