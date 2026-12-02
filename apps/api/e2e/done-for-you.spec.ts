/**
 * Done-for-you E2E (D72): Pulse comes with the website Rebirth Web Design builds, so in production self-serve is
 * off (API var SELF_SERVE). The local API runs with it on for the older self-serve specs; here the browser is
 * given the API's real answers with `selfServe` set to false, as the production API sends them (the API side of
 * the switch is covered in billing.test.ts). Also covers the operator adding a business and inviting its login.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { connect } from "@rebirth-wd/db";
import { provisionSite } from "@rebirth-wd/db/admin";
import { importPKCS8, SignJWT } from "jose";
import pg from "pg";
import { API, CLERK_ORG, DASHBOARD, E2E_CLERK_HOST, E2E_OPERATOR, e2eDbUrl, HOST, SITE_KEY } from "./env";

const NEW_ORG = "org_e2e_dfy_bakery";
const BASIC_ORG = "org_e2e_dfy_basic";
const BASIC_KEY = "pk_e2e_dfy_basic_01";

async function db<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: e2eDbUrl("owner") });
  await c.connect();
  try {
    return (await c.query(sql, values)).rows as T[];
  } finally {
    await c.end();
  }
}

async function pageAs(browser: Browser, sub: string, org: string, slug?: string): Promise<Page> {
  const key = await importPKCS8(process.env.PULSE_E2E_SIGNING_KEY!, "RS256");
  const t = await new SignJWT({ azp: DASHBOARD, sid: "sess_e2e", v: 2, o: { id: org, rol: "admin", slg: slug ?? org } })
    .setProtectedHeader({ alg: "RS256" })
    .setSubject(sub)
    .setIssuer(`https://${E2E_CLERK_HOST}`)
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(key);
  const ctx = await browser.newContext();
  await ctx.addInitScript((v) => localStorage.setItem("pulse:test-token", v), t);
  const page = await ctx.newPage();
  // What the production API answers since D72: the real response, with self-serve off.
  for (const path of ["/v1/dashboard/me", "/v1/onboarding/plans"])
    await page.route(`${API}${path}`, async (route) => {
      const res = await route.fetch();
      if (!res.ok()) return route.fulfill({ response: res });
      await route.fulfill({ response: res, json: { ...(await res.json()), selfServe: false } });
    });
  return page;
}

async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

async function cleanUp() {
  await db("DELETE FROM operator_audit");
  await db("DELETE FROM link_requests");
  await db("DELETE FROM tenants WHERE id NOT IN (SELECT tenant_id FROM site_keys WHERE key IN ($1, 'pk_e2e_other_0001'))", [SITE_KEY]);
}

test.beforeEach(cleanUp);
test.afterAll(cleanUp);

test("a client's dashboard has no Plan page, prices or payment notices", async ({ browser }) => {
  const page = await pageAs(browser, "user_e2e_dfy", CLERK_ORG);
  await page.goto(DASHBOARD);
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Leads" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Plan" })).toHaveCount(0);
  await axe(page);
  await page.goto(`${DASHBOARD}/billing`);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByText(/a month|Stripe|Manage billing/)).toHaveCount(0);
  await page.context().close();
});

test("a feature the business doesn't have says to ask Rebirth Web Design, not to buy a plan", async ({ browser }) => {
  const owner = await connect(e2eDbUrl("owner"));
  try {
    const ids = await provisionSite(owner, {
      tenant: { name: "Basic Plumbing", notifyEmail: "owner@basic.example", clerkOrgId: BASIC_ORG },
      site: { key: BASIC_KEY, name: "Basic Plumbing", allowedOrigins: [HOST], privacyUrl: `${HOST}/privacy/`, consentText: "I agree.", formConfig: { projects: [{ value: "kitchen", label: "Kitchen" }], budgets: [], timings: [] } },
    });
    // A business the operator gave website analytics only, and whose old card payment failed: no banner either.
    await owner.query("UPDATE subscriptions SET plan = 'free', source = 'stripe', status = 'past_due', stripe_customer_id = 'cus_dfy', stripe_subscription_id = 'sub_dfy' WHERE tenant_id = $1", [ids.tenantId]);
  } finally {
    await owner.end();
  }
  const page = await pageAs(browser, "user_e2e_dfy", BASIC_ORG);
  await page.goto(DASHBOARD);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Leads" }).click();
  await expect(page.getByRole("heading", { name: "Leads isn't switched on" })).toBeVisible();
  await expect(page.locator("[data-not-switched-on]")).toContainText("Rebirth Web Design");
  await expect(page.getByRole("link", { name: "See plans" })).toHaveCount(0);
  await expect(page.locator(".pulse-payment-banner")).toHaveCount(0);
  await axe(page);
  await page.context().close();
});

test("the operator adds a business and invites its login; the client links and the operator approves", async ({ browser }) => {
  const op = await pageAs(browser, E2E_OPERATOR, CLERK_ORG);
  await op.goto(`${DASHBOARD}/operator`);
  const form = op.locator("section", { has: op.getByRole("heading", { name: "Add a business" }) });
  await form.getByLabel("Business name").fill("Dawn Bakery");
  await form.getByLabel("Email for new-lead alerts").fill("owner@dawnbakery.example");
  await form.getByLabel("Website").fill("dawnbakery.example");
  await form.getByRole("button", { name: "Add business" }).click();
  await expect(form.getByText(/Dawn Bakery.*is set up/)).toBeVisible();

  // The invitation: plain steps, the dashboard's own sign-up address, and an email addressed to the client.
  const invite = form.locator("[data-invite-login]");
  await expect(invite.locator("pre")).toContainText(`Open ${DASHBOARD}/sign-up and create your login`);
  await expect(invite.locator("pre")).toContainText("type: Dawn Bakery");
  const href = (await invite.getByRole("link", { name: "Email the invitation" }).getAttribute("href"))!;
  expect(href.startsWith("mailto:owner%40dawnbakery.example?subject=")).toBe(true);
  expect(decodeURIComponent(href)).toContain(`${DASHBOARD}/sign-up`);
  await axe(op);

  // The same invitation is on the business's row until a login is linked. A new business gets every tool.
  const row = op.locator(".ds-lead", { hasText: "Dawn Bakery" }).filter({ hasText: "Not linked" });
  await expect(row.locator("[data-plan]")).toHaveAttribute("data-plan", "managed");
  await row.getByRole("button", { name: /Invite login/ }).click();
  await expect(row.locator("[data-invite-login]")).toContainText("Link this business");

  // The client follows it: signs up (Clerk, not exercised here), names the business and asks to be linked.
  const biz = await pageAs(browser, "user_e2e_dawn", NEW_ORG, "Dawn Bakery");
  await biz.goto(`${DASHBOARD}/sign-up?plan=leads`);
  await expect(biz.getByRole("heading", { name: "Connect Dawn Bakery to Pulse" })).toBeVisible();
  // Nobody starts their own account: no plan step, no prices, no Start free.
  await expect(biz.getByRole("button", { name: "Link this business" })).toBeEnabled();
  await expect(biz.getByRole("heading", { name: /Choose your plan/ })).toHaveCount(0);
  await expect(biz.getByRole("button", { name: "Start free" })).toHaveCount(0);
  await expect(biz.getByText(/a month/)).toHaveCount(0);
  await axe(biz);
  await biz.getByRole("button", { name: "Link this business" }).click();
  await expect(biz.getByRole("status").filter({ hasText: "Request sent" })).toBeVisible();

  // The operator's request row already points at the business with the same name.
  await op.reload();
  const request = op.locator(`[data-org-id="${NEW_ORG}"]`);
  await expect(request.getByRole("combobox").locator("option:checked")).toHaveText("Dawn Bakery");
  await request.getByRole("button", { name: /^Link/ }).click();
  await expect(op.getByText("Linked Dawn Bakery")).toBeVisible();
  await expect(op.getByRole("button", { name: /Invite login/ })).toHaveCount(0);

  await biz.getByRole("button", { name: "Check again" }).click();
  await expect(biz.locator(".ds-app-bar__tenant")).toHaveText("Dawn Bakery");
  await expect(biz.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Plan" })).toHaveCount(0);
  await biz.context().close();
  await op.context().close();
});
