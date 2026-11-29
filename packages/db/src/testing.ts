/**
 * Test helpers (Node only). Points at a throwaway local Postgres or a per-PR Neon branch, never main.
 * TEST_DATABASE_URL must be an owner/superuser URL to a database the tests may wipe.
 */
import { connect } from "./client";
import { runMigrations } from "./migrate";

export const TEST_APP_PASSWORD = "pulse_app_test_only";

export function testDatabaseUrl(): string | undefined {
  const url = process.env.TEST_DATABASE_URL;
  if (!url && process.env.CI) throw new Error("TEST_DATABASE_URL must be set in CI: DB tests may not be skipped there");
  return url;
}

/**
 * Creates (or wipes) database `dbName` on the TEST_DATABASE_URL server, applies all migrations and enables
 * login for pulse_app. Each package uses its own `dbName` so Turborepo can run them in parallel.
 * Returns `{ ownerUrl, appUrl }` for that database.
 */
export async function resetTestDatabase(serverUrl: string, dbName: string): Promise<{ ownerUrl: string; appUrl: string }> {
  if (!/^[a-z_][a-z0-9_]*$/.test(dbName)) throw new Error("bad dbName");
  // Roles are cluster-wide, so packages testing in parallel race on CREATE/ALTER ROLE pulse_app
  // ("tuple concurrently updated"). Serialize setup with an advisory lock held on the shared server database
  // (advisory locks are per database, so it must be the same one for every package). Test-only: never via Hyperdrive.
  const server = await connect(serverUrl);
  try {
    await server.query("SELECT pg_advisory_lock(hashtext('pulse_test_setup'))");
    const exists = await server.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (exists.rowCount === 0) await server.query(`CREATE DATABASE ${dbName}`);
    return await setUp(serverUrl, dbName);
  } finally {
    await server.end(); // ending the session releases the lock
  }
}

async function setUp(serverUrl: string, dbName: string): Promise<{ ownerUrl: string; appUrl: string }> {
  const o = new URL(serverUrl);
  o.pathname = `/${dbName}`;
  const ownerUrl = o.toString();
  const owner = await connect(ownerUrl);
  try {
    await owner.query("DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  } finally {
    await owner.end();
  }
  await runMigrations(ownerUrl);
  const again = await connect(ownerUrl);
  try {
    await again.query(`ALTER ROLE pulse_app LOGIN PASSWORD '${TEST_APP_PASSWORD}'`);
  } finally {
    await again.end();
  }
  const u = new URL(ownerUrl);
  u.username = "pulse_app";
  u.password = TEST_APP_PASSWORD;
  return { ownerUrl, appUrl: u.toString() };
}
