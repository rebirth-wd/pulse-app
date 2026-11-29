/**
 * Applies migrations/ as the OWNER role (D2). CI/deploy only: `DATABASE_URL_MIGRATIONS=... pnpm --filter @rebirth-wd/db migrate`.
 */
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { connect, toDb } from "./client";

export const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

export async function runMigrations(ownerUrl: string): Promise<void> {
  const client = await connect(ownerUrl);
  try {
    await migrate(toDb(client), { migrationsFolder: MIGRATIONS_DIR });
  } finally {
    await client.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.DATABASE_URL_MIGRATIONS;
  if (!url) throw new Error("DATABASE_URL_MIGRATIONS is not set");
  await runMigrations(url);
  console.log("migrations applied");
}
