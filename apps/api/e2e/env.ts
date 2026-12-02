export const E2E_DB = "pulse_e2e";
export const SITE_KEY = "pk_e2e_site_0001";
/** The one E2E site with a "Publish now" target (D70); every other site has none. */
export const PUBLISH_SITE_KEY = "pk_e2e_publish_site_01";
export const HOST = "http://127.0.0.1:4400";
export const API = "http://127.0.0.1:8787";
/** Stand-in for Resend and OpenRouter (e2e/mock-services.mjs). */
export const MOCK = "http://127.0.0.1:4401";
/** Dashboard SPA, built with VITE_AUTH_MODE=test and served by vite preview. */
export const DASHBOARD = "http://127.0.0.1:5173";
export const CLERK_ORG = "org_e2e_calder";
export const OTHER_ORG = "org_e2e_other";
/** Clerk user id on the API's OPERATOR_USER_IDS in E2E (D28). */
export const E2E_OPERATOR = "user_e2e_operator";
/** Fake Clerk instance for E2E: the API derives this issuer from the publishable key. */
export const E2E_CLERK_HOST = "pulse-e2e.clerk.accounts.dev";
export const E2E_CLERK_PK = `pk_test_${Buffer.from(`${E2E_CLERK_HOST}$`).toString("base64")}`;

/** Owner/superuser URL of the Postgres server (TEST_DATABASE_URL). E2E always needs a database. */
export function e2eServer(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is required for E2E");
  return url;
}

export function e2eDbUrl(user: "owner" | "app"): string {
  const u = new URL(e2eServer());
  u.pathname = `/${E2E_DB}`;
  if (user === "app") {
    u.username = "pulse_app";
    u.password = "pulse_app_test_only";
  }
  return u.toString();
}
