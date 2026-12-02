import { generateKeyPairSync } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";
import { API, DASHBOARD, E2E_CLERK_PK, E2E_OPERATOR, e2eDbUrl, HOST, MOCK, PUBLISH_SITE_KEY } from "./e2e/env";

// Throwaway RSA pair standing in for Clerk's signing key (no Clerk calls, no real orgs). Generated once in the
// runner; workers inherit it through the environment so specs can sign tokens the local API accepts.
if (!process.env.PULSE_E2E_SIGNING_KEY) {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.PULSE_E2E_SIGNING_KEY = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  process.env.PULSE_E2E_PUBLIC_KEY = publicKey.export({ type: "spki", format: "der" }).toString("base64");
}
const LAYOUT = /layout\.spec\.ts$/;
/** WebKit runs in CI, and locally wherever Playwright's WebKit is installed (PULSE_E2E_WEBKIT=1). */
const WEBKIT = Boolean(process.env.CI) || process.env.PULSE_E2E_WEBKIT === "1";
const dashboardVars = [
  `CLERK_PUBLISHABLE_KEY:${E2E_CLERK_PK}`,
  `CLERK_JWT_KEY:${process.env.PULSE_E2E_PUBLIC_KEY}`,
  `DASHBOARD_ORIGINS:${DASHBOARD}`,
  `OPERATOR_USER_IDS:${E2E_OPERATOR}`,
  // AI drafts (D39) are on in E2E against the stand-in service in e2e/serve.mjs. No real model is ever called.
  "AI_PROVIDER:openai-compatible",
  "AI_MODEL:e2e/model",
  `AI_BASE_URL:${HOST}/ai/v1`,
  "AI_API_KEY:e2e-ai-key",
  // Phase 1 features. Resend and OpenRouter are the local stand-in (e2e/mock-services.mjs): nothing real is called.
  // There is no platform RESEND_API_KEY, so mail goes out only for a business whose own key the operator saved.
  "EMAIL_MODE:sandbox",
  `RESEND_BASE_URL:${MOCK}/resend`,
  "OPENROUTER_API_KEY:sk-or-e2e-mock",
  `OPENROUTER_BASE_URL:${MOCK}/openrouter`,
  `SETTINGS_ENCRYPTION_KEY:${Buffer.alloc(32, 7).toString("base64")}`,
  "UNSUBSCRIBE_SECRET:e2e-unsubscribe-secret-not-a-real-one",
  `PUBLIC_API_URL:${API}`,
  // "Publish now" (D70) is set up for one E2E site only, against the stand-in GitHub: nothing real is started.
  `PUBLISH_TARGETS:${PUBLISH_SITE_KEY}=e2e/corner-cafe-site:deploy.yml`,
  "PUBLISH_GITHUB_TOKEN:e2e-publish-token",
  `PUBLISH_GITHUB_URL:${MOCK}/github`,
  // The specs send many enquiries from one address within a minute; the limiters (D46) are covered in flow.test.ts.
  "RATE_LIMIT:off",
  // Self-serve signup and the Plan page are kept behind this switch (D72: off in production). The specs for them
  // run with it on; done-for-you.spec.ts covers the dashboard with it off.
  "SELF_SERVE:on",
]
  .map((v) => `--var ${v}`)
  .join(" ");

/**
 * Full-stack E2E (D15): the real Worker under `wrangler dev` (Hyperdrive -> local Postgres as pulse_app,
 * local queue, widget CDN from static assets) and a host site on a second origin. Email and AI calls go to a
 * local stand-in.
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
    // layout.spec sets its own screen widths (a phone included), so it runs once per browser engine.
    { name: "mobile", use: { ...devices["Pixel 7"] }, testIgnore: LAYOUT },
    // Safari's engine, for the list-card layout only. CI installs it; cloud threads have Chromium alone (D15).
    ...(WEBKIT ? [{ name: "webkit", use: { ...devices["Desktop Safari"] }, testMatch: LAYOUT }] : []),
  ],
  webServer: [
    {
      command: `node scripts/copy-widget.mjs && wrangler dev --port 8787 --ip 127.0.0.1 ${dashboardVars}`,
      url: "http://127.0.0.1:8787/v1/health",
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: e2eDbUrl("app"), WRANGLER_SEND_METRICS: "false" },
    },
    { command: "node e2e/mock-services.mjs", url: `${MOCK}/health`, reuseExistingServer: !process.env.CI },
    { command: "node e2e/serve.mjs", url: "http://127.0.0.1:4400/index.html", reuseExistingServer: !process.env.CI },
    {
      // The dashboard in E2E auth mode (auth/test.tsx): it only forwards tokens; the API verifies them.
      command: "pnpm --filter @rebirth-wd/dashboard exec vite build --outDir dist-e2e && pnpm --filter @rebirth-wd/dashboard exec vite preview --outDir dist-e2e --port 5173 --strictPort --host 127.0.0.1",
      url: `${DASHBOARD}/`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { VITE_AUTH_MODE: "test", VITE_API_BASE_URL: "http://127.0.0.1:8787", VITE_PRIVACY_URL: "https://pulse.example/privacy/", VITE_TERMS_URL: "https://pulse.example/terms/" },
    },
  ],
});
