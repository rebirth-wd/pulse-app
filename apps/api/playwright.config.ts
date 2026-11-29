import { defineConfig, devices } from "@playwright/test";
import { e2eDbUrl } from "./e2e/env";

/**
 * Full-stack E2E (D15): the real Worker under `wrangler dev` (Hyperdrive -> local Postgres as pulse_app,
 * local queue, widget CDN from static assets) and a host site on a second origin. Email stays off.
 */
export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: { baseURL: "http://127.0.0.1:4400", trace: "off" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: [
    {
      command: "node scripts/copy-widget.mjs && wrangler dev --port 8787 --ip 127.0.0.1 --var EMAIL_MODE:off",
      url: "http://127.0.0.1:8787/v1/health",
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: e2eDbUrl("app"), WRANGLER_SEND_METRICS: "false" },
    },
    { command: "node e2e/serve.mjs", url: "http://127.0.0.1:4400/index.html", reuseExistingServer: !process.env.CI },
  ],
});
