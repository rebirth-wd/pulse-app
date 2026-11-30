import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

/**
 * Hands-on demo of the Phase 1 features: `pnpm --filter @rebirth-wd/api demo`. Starts the same local stack as
 * the E2E run (API, Postgres, host site, dashboard, stand-ins for Resend and OpenRouter), opens the screens
 * signed in, and holds them open. See docs/PROTOTYPE-TEST-GUIDE.md.
 */
export default defineConfig({
  ...base,
  testMatch: "demo.hold.ts",
  timeout: 0,
  retries: 0,
  reporter: "list",
  projects: [{ name: "demo", use: { ...devices["Desktop Chrome"], headless: !!process.env.PULSE_DEMO_SMOKE } }],
});
