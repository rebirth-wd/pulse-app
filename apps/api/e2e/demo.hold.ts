/**
 * Not a test: the hands-on demo (playwright.demo.config.ts). Opens the operator console, the business
 * dashboard, the demo site and the demo outbox, each signed in, and keeps them open
 * until the browser is closed. Everything is local: emails land in the outbox tab, the AI is a stand-in.
 */
import { test } from "@playwright/test";
import { importPKCS8, SignJWT } from "jose";
import { CLERK_ORG, DASHBOARD, E2E_CLERK_HOST, E2E_OPERATOR, HOST, MOCK } from "./env";

async function token(sub: string): Promise<string> {
  const key = await importPKCS8(process.env.PULSE_E2E_SIGNING_KEY!, "RS256");
  return new SignJWT({ azp: DASHBOARD, sid: "sess_demo", v: 2, o: { id: CLERK_ORG, rol: "admin", slg: CLERK_ORG } })
    .setProtectedHeader({ alg: "RS256" })
    .setSubject(sub)
    .setIssuer(`https://${E2E_CLERK_HOST}`)
    .setIssuedAt()
    .setExpirationTime("12h")
    .sign(key);
}

test("Phase 1 demo: close the browser windows to stop", async ({ browser }) => {
  const open = async (sub: string | null, url: string) => {
    const ctx = await browser.newContext();
    if (sub) {
      const t = await token(sub);
      await ctx.addInitScript((v) => localStorage.setItem("pulse:test-token", v), t);
    }
    const page = await ctx.newPage();
    await page.goto(url);
    return page;
  };
  const pages = [await open(E2E_OPERATOR, `${DASHBOARD}/operator`), await open("user_demo_owner", DASHBOARD), await open(null, `${HOST}/about.html`), await open(null, `${MOCK}/`)];
  console.log(`\nDemo is up.\n  Operator console:   ${DASHBOARD}/operator\n  Business dashboard: ${DASHBOARD}\n  Demo site:          ${HOST}/about.html (the banner and enquiry form are on ${HOST}/consent.html)\n  Demo outbox:        ${MOCK}/\nClose the browser windows (or press Ctrl+C) to stop.\n`);
  if (process.env.PULSE_DEMO_SMOKE) return; // CI-style check that the demo starts; a person never sets this
  await Promise.all(pages.map((p) => p.waitForEvent("close", { timeout: 0 })));
});
