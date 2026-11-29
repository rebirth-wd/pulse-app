import { defineConfig } from "drizzle-kit";

/** `pnpm --filter @rebirth-wd/db generate` writes SQL to migrations/. Applying runs src/migrate.ts as the owner role. */
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./migrations",
});
