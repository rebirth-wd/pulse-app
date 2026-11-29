/**
 * Plans and billing E2E (D32-D35): the real SPA against the real Worker and Postgres as pulse_app, with
 * BILLING_MODE off (no Stripe account is needed or touched). Covers self-serve signup onto the Free plan, the
 * upgrade card on locked pages, the plan page, a managed client, and the widget falling back to the site's own
 * form for a tenant without the enquiry tracker. One test mocks the API's billing responses in the browser to
 * check the Checkout button's redirect; the real Checkout and webhook code is covered by the API tests.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { connect } from "@rebirth-wd/db";
import { provisionSite } from "@rebirth-wd/db/admin";
import { importPKCS8, SignJWT } from "jose";
import pg from "pg";
import { API, CLERK_ORG, DASHBOARD, E2E_CLERK_HOST, e2eDbUrl, HOST } from "./env";

const NEW_ORG = "org_e2e_cornercafe";
const FREE_ORG = "org_e2e_freesite";
const FREE_KEY = "pk_e2e_free_0001";

async function db<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: e2eDbUrl("owner") });
  await c.connect();
  try {
    return (await c.query(sql, values)).rows as T[];
  } finally {
    await c.end();
  }
}

async function signIn(page: Page, org: string, opts: { role?: "admin" | "member"; name?: string; sub?: string } = {}) {
  const key = await importPKCS8(process.env.PULSE_E2E_SIGNING_KEY!, "RS256");
  const t = await new SignJWT({ azp: DASHBOARD, sid: "sess_e2e", v: 2, o: { id: org, rol: opts.role ?? "admin", slg: opts.name ?? org } })
    .setProtectedHeader({ alg: "RS256" })
    .setSubject(opts.sub ?? "user_e2e_billing")
    .setIssuer(`https://${E2E_CLERK_HOST}`)
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(key);
  await page.addInitScript((v) => localStorage.setItem("pulse:test-token", v), t);
}

async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

/** Phones: nothing may widen the page (WCAG 1.4.10 reflow). */
async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

async function cleanUp() {
  await db("DELETE FROM tenants WHERE clerk_org_id IN ($1, $2)", [NEW_ORG, FREE_ORG]);
  await db("DELETE FROM operator_audit WHERE action = 'self_signup'");
  await db("DELETE FROM link_requests WHERE org_id = $1", [NEW_ORG]);
}

/** A business with a website and the widget installed, on the Free plan (for example after cancelling Leads). */
async function freeTenantWithSite() {
  const owner = await connect(e2eDbUrl("owner"));
  try {
    const ids = await provisionSite(owner, {
      tenant: { name: "Freesite Plumbing", notifyEmail: "owner@freesite.example", clerkOrgId: FREE_ORG },
      site: {
        key: FREE_KEY,
        name: "Freesite Plumbing",
        allowedOrigins: [HOST],
        privacyUrl: `${HOST}/privacy/`,
        consentText: "I agree.",
        formConfig: { projects: [{ value: "kitchen", label: "Kitchen" }], budgets: [], timings: [] },
      },
    });
    await owner.query("UPDATE subscriptions SET plan = 'free', source = 'free' WHERE tenant_id = $1", [ids.tenantId]);
    return ids;
  } finally {
    await owner.end();
  }
}

test.beforeEach(cleanUp);
test.afterAll(cleanUp);

test("a new business starts free, finds the enquiry tracker locked, and sees the plans", async ({ page }) => {
  await signIn(page, NEW_ORG, { name: "Corner Cafe" });
  await page.goto(DASHBOARD);
  await expect(page.getByRole("heading", { name: "Connect Corner Cafe to Pulse" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "New to Pulse? Choose your plan" })).toBeVisible();
  // Free is preselected; plans whose module is not built cannot be picked.
  await expect(page.getByRole("radio", { name: /^Free/ })).toBeChecked();
  await expect(page.getByRole("radio", { name: /^Leads \$29 a month/ })).toBeEnabled();
  await expect(page.getByRole("radio", { name: /^Site/ })).toBeDisabled();
  await expect(page.getByRole("radio", { name: /^Pro/ })).toBeDisabled();
  await expect(page.getByText("No card needed.")).toBeVisible();
  await noSideScroll(page);
  await expect(page.getByText("By starting, you agree to Rebirth Web Design storing your business name")).toBeVisible();
  await axe(page);
  await page.getByRole("button", { name: "Start free" }).click();

  // The dashboard opens for the new tenant on the page Free includes: website analytics.
  await expect(page.locator(".ds-app-bar__tenant")).toHaveText("Corner Cafe");
  await expect(page).toHaveURL(`${DASHBOARD}/analytics`);
  await expect(page.getByRole("heading", { level: 1, name: "Analytics" })).toBeVisible();
  // Leads belongs to the enquiry tracker, which Free does not include.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Leads" }).click();
  await expect(page.getByRole("heading", { name: "Leads isn't part of your plan" })).toBeVisible();
  await expect(page.getByText("Corner Cafe is on the Free plan. Enquiry tracker comes with the Leads plan and above.")).toBeVisible();
  await axe(page);
  await noSideScroll(page);
  const [row] = await db<{ plan: string; source: string; sites: string }>(
    "SELECT s.plan, s.source, (SELECT count(*) FROM sites x WHERE x.tenant_id = t.id)::text AS sites FROM tenants t JOIN subscriptions s ON s.tenant_id = t.id WHERE t.clerk_org_id = $1",
    [NEW_ORG],
  );
  expect(row).toEqual({ plan: "free", source: "free", sites: "0" });

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings isn't part of your plan" })).toBeVisible();
  await page.getByRole("link", { name: "See plans" }).click();
  await expect(page).toHaveURL(`${DASHBOARD}/billing`);

  await expect(page.getByRole("heading", { name: "Plan", exact: true })).toBeVisible();
  const current = page.getByRole("region", { name: "Free" });
  await expect(current.getByText("Your plan", { exact: true })).toBeVisible();
  await expect(current.getByRole("listitem")).toHaveText(["Website analytics"]);
  const plans = page.getByRole("region", { name: "All plans" });
  await expect(plans.getByRole("heading", { level: 3 })).toHaveText(["Free", "Leads", "Site", "Pro"]);
  await expect(plans.locator(".pulse-billing__price")).toHaveText(["$0", "$29 a month", "$59 a month", "$99 a month"]);
  await expect(plans.getByText("including GST")).toHaveCount(0); // not GST-registered by default (D40)
  await expect(plans.getByText("Coming soon", { exact: true })).toHaveCount(2); // Site and Pro are not built yet
  // Billing is off in E2E, as it is until a Stripe account exists: no way to pay is offered.
  await expect(plans.getByRole("note")).toHaveText("Online payments aren't switched on yet. To change your plan, contact Rebirth Web Design.");
  await expect(page.getByRole("button", { name: /Choose|Manage billing/ })).toHaveCount(0);
  await axe(page);
  await noSideScroll(page);
});

test("the Start free button is for the org's admin", async ({ page }) => {
  await signIn(page, NEW_ORG, { name: "Corner Cafe", role: "member" });
  await page.goto(DASHBOARD);
  await page.getByRole("button", { name: "Start free" }).click();
  await expect(page.getByRole("alert")).toHaveText("Only an admin of this business can start a Pulse account.");
  expect(await db("SELECT 1 FROM tenants WHERE clerk_org_id = $1", [NEW_ORG])).toEqual([]);
});

test("a Rebirth client is on the Managed plan: everything open, nothing to pay", async ({ page }) => {
  await signIn(page, CLERK_ORG);
  await page.goto(`${DASHBOARD}/billing`);
  const current = page.getByRole("region", { name: "Managed" });
  await expect(current.getByText("There's nothing to pay here.")).toBeVisible();
  await expect(current.getByRole("listitem")).toHaveText(["Website analytics", "Enquiry tracker", "Site content (coming soon)", "AI drafts (coming soon)"]);
  await expect(page.getByRole("region", { name: "All plans" })).toHaveCount(0);
  await axe(page);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Leads" }).click();
  await expect(page.getByRole("heading", { name: /isn't part of your plan/ })).toHaveCount(0);
  await expect(page.getByRole("searchbox")).toBeVisible();
});

test("when a Free tenant's plan becomes Leads (as the Stripe webhook does), the inbox opens", async ({ page }) => {
  const { tenantId } = await freeTenantWithSite();
  await signIn(page, FREE_ORG);
  await page.goto(DASHBOARD);
  await expect(page).toHaveURL(`${DASHBOARD}/analytics`); // Free opens on the page it includes
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Leads" }).click();
  await expect(page.getByRole("heading", { name: "Leads isn't part of your plan" })).toBeVisible();
  await db(
    "UPDATE subscriptions SET plan = 'leads', source = 'stripe', status = 'active', stripe_customer_id = 'cus_e2e', stripe_subscription_id = 'sub_e2e', current_period_end = '2027-01-15T00:00:00Z' WHERE tenant_id = $1",
    [tenantId],
  );
  await page.reload();
  await expect(page.getByRole("heading", { name: /isn't part of your plan/ })).toHaveCount(0);
  await expect(page.getByRole("searchbox")).toBeVisible();
  await page.goto(`${DASHBOARD}/billing`);
  const current = page.getByRole("region", { name: "Leads" });
  await expect(current.getByText("Renews on 15 January 2027.")).toBeVisible();
  await expect(current.getByRole("listitem")).toHaveText(["Website analytics", "Enquiry tracker"]);
});

test("the widget keeps the site's own form for a tenant without the enquiry tracker, and no lead is lost", async ({ page }) => {
  await freeTenantWithSite();
  const config = page.waitForResponse((r) => r.url().includes("/v1/widget/config"));
  await page.goto(`${HOST}/locked.html`);
  const res = await config;
  expect(res.status()).toBe(402);
  expect(await res.json()).toEqual({ error: "module_locked", module: "enquiries" });
  await expect(page.locator("pulse-enquiry")).toHaveAttribute("data-state", "fallback");
  await expect(page.locator("#fallback")).toBeVisible();
  await page.locator("#f-name").fill("Sam");
  await page.locator("#fallback button").click();
  await expect(page.getByRole("heading", { name: "fallback received" })).toBeVisible();
  expect(await db("SELECT 1 FROM enquiries e JOIN site_keys k ON k.tenant_id = e.tenant_id WHERE k.key = $1", [FREE_KEY])).toEqual([]);
});

test("Choose Leads sends the browser to Checkout and back (API billing responses mocked in the browser)", async ({ page }) => {
  await freeTenantWithSite();
  await signIn(page, FREE_ORG);
  // The local API runs with billing off. Here the browser is told billing is in test mode, and Checkout is a
  // stand-in URL, to exercise the button, the redirect and the return notice without any Stripe account.
  await page.route(`${API}/v1/dashboard/billing`, async (route) => {
    const real = await route.fetch();
    await route.fulfill({ response: real, json: { ...(await real.json()), mode: "test" } });
  });
  let asked: unknown;
  await page.route(`${API}/v1/dashboard/billing/checkout`, async (route) => {
    asked = route.request().postDataJSON();
    await route.fulfill({ json: { url: `${DASHBOARD}/billing?checkout=success` }, headers: { "access-control-allow-origin": DASHBOARD } });
  });
  await page.goto(`${DASHBOARD}/billing`);
  const plans = page.getByRole("region", { name: "All plans" });
  await expect(plans.getByRole("button")).toHaveText(["Choose Leads"]); // Site and Pro are not sold yet
  await expect(plans.getByText("Your card details go to Stripe and are never stored in Pulse", { exact: false })).toBeVisible();
  await axe(page);
  await plans.getByRole("button", { name: "Choose Leads" }).click();
  await expect(page).toHaveURL(`${DASHBOARD}/billing?checkout=success`);
  expect(asked).toEqual({ plan: "leads" });
  await expect(page.getByRole("status").filter({ hasText: "your payment is going through" })).toBeVisible();
  await axe(page);
});

<<<<<<< HEAD
test("a failed card payment shows a banner on every page, with the way to fix it", async ({ page }) => {
  const { tenantId } = await freeTenantWithSite();
  await db(
    "UPDATE subscriptions SET plan = 'leads', source = 'stripe', status = 'past_due', stripe_customer_id = 'cus_e2e_due', stripe_subscription_id = 'sub_e2e_due', current_period_end = '2027-01-15T00:00:00Z' WHERE tenant_id = $1",
    [tenantId],
  );
  await signIn(page, FREE_ORG);
  await page.goto(DASHBOARD);
  // past_due keeps the plan while Stripe retries the card: the inbox still opens.
  await expect(page.getByRole("searchbox")).toBeVisible();
  const banner = page.getByRole("alert").filter({ hasText: "Your last payment didn't go through. Update your card to keep your plan." });
  await expect(banner).toBeVisible();
  await axe(page);
  await noSideScroll(page);
  await banner.getByRole("link", { name: "Go to your plan" }).click();
  await expect(page).toHaveURL(`${DASHBOARD}/billing`);
  // The Plan page has its own notice, so the banner is not repeated there.
  await expect(page.getByRole("alert").filter({ hasText: "Update your card in Manage billing to keep your plan." })).toBeVisible();
  await expect(banner).toHaveCount(0);

  // Stripe gave up: the business is back on Free, told why, and nothing is lost.
  await db("UPDATE subscriptions SET status = 'unpaid' WHERE tenant_id = $1", [tenantId]);
  await page.goto(DASHBOARD);
  await expect(page.getByRole("alert").filter({ hasText: "Your plan is on hold because a payment didn't go through." })).toBeVisible();
  await expect(page).toHaveURL(`${DASHBOARD}/analytics`); // back on Free, which opens on Analytics
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Leads" }).click();
  await expect(page.getByRole("heading", { name: "Leads isn't part of your plan" })).toBeVisible();
  await axe(page);
});

=======
>>>>>>> 9a0ec941c0a482c229a51ffa38d24adeed593fdd
test("a plan picked on the website is preselected; with payments off the account starts on Free and says so", async ({ page }) => {
  await signIn(page, NEW_ORG, { name: "Corner Cafe" });
  // The marketing site's "Choose Leads" button lands here.
  await page.goto(`${DASHBOARD}/sign-up?plan=leads`);
  await expect(page.getByRole("radio", { name: /^Leads/ })).toBeChecked();
  await expect(page.getByRole("note")).toHaveText("Online payments aren't switched on yet. Your account will start on Free and nothing is charged.");
  await axe(page);
  await page.getByRole("button", { name: "Start free" }).click();
  await expect(page).toHaveURL(`${DASHBOARD}/billing?wanted=leads`);
  await expect(page.locator(".ds-app-bar__tenant")).toHaveText("Corner Cafe");
  await expect(page.getByRole("status").filter({ hasText: "You chose Leads" })).toHaveText(
    "You chose Leads. Online payments aren't switched on yet, so your account has started on Free. Nothing has been charged.",
  );
  await expect(page.getByRole("region", { name: "Free" }).getByText("Your plan", { exact: true })).toBeVisible();
  const [row] = await db<{ plan: string; source: string }>("SELECT s.plan, s.source FROM tenants t JOIN subscriptions s ON s.tenant_id = t.id WHERE t.clerk_org_id = $1", [NEW_ORG]);
  expect(row).toEqual({ plan: "free", source: "free" });
  await axe(page);
  await noSideScroll(page);
<<<<<<< HEAD
  // The choice is used once: a later visit opens the dashboard as usual (Free opens on Analytics).
  await page.goto(DASHBOARD);
  await expect(page).toHaveURL(`${DASHBOARD}/analytics`);
  await expect(page.getByRole("heading", { level: 1, name: "Analytics" })).toBeVisible();
=======
  // The choice is used once: a later visit opens the dashboard as usual.
  await page.goto(DASHBOARD);
  await expect(page.getByRole("heading", { name: "Leads isn't part of your plan" })).toBeVisible();
>>>>>>> 9a0ec941c0a482c229a51ffa38d24adeed593fdd
});

test("a plan that isn't on sale, or isn't a real plan, falls back to Free", async ({ page }) => {
  await signIn(page, NEW_ORG, { name: "Corner Cafe" });
  await page.goto(`${DASHBOARD}/sign-up?plan=pro`);
  await expect(page.getByRole("radio", { name: /^Free/ })).toBeChecked();
  await page.goto(`${DASHBOARD}/sign-up?plan=managed`);
  await expect(page.getByRole("radio", { name: /^Free/ })).toBeChecked();
  await page.getByRole("button", { name: "Start free" }).click();
<<<<<<< HEAD
  await expect(page).toHaveURL(`${DASHBOARD}/analytics`);
  await expect(page.getByRole("heading", { level: 1, name: "Analytics" })).toBeVisible();
=======
  await expect(page).toHaveURL(`${DASHBOARD}/`);
  await expect(page.getByRole("heading", { name: "Leads isn't part of your plan" })).toBeVisible();
>>>>>>> 9a0ec941c0a482c229a51ffa38d24adeed593fdd
});

test("with payments on, choosing Leads creates the account and goes to Checkout (billing mode and Checkout mocked in the browser)", async ({ page }) => {
  await signIn(page, NEW_ORG, { name: "Corner Cafe" });
  // The local API runs with billing off. The browser is told it is in test mode and Checkout is a stand-in URL.
  await page.route(`${API}/v1/onboarding/plans`, async (route) => {
    const real = await route.fetch();
    await route.fulfill({ response: real, json: { ...(await real.json()), mode: "test" } });
  });
  let asked: unknown;
  await page.route(`${API}/v1/dashboard/billing/checkout`, async (route) => {
    asked = route.request().postDataJSON();
    await route.fulfill({ json: { url: `${DASHBOARD}/billing?checkout=success` }, headers: { "access-control-allow-origin": DASHBOARD } });
  });
  await page.goto(`${DASHBOARD}/sign-up?plan=leads`);
  await expect(page.getByRole("note")).toHaveText("Next you'll pay on Stripe's secure page. Leads renews every month until you cancel, and you can cancel any time.");
  await page.getByRole("button", { name: "Continue with Leads" }).click();
  await expect(page).toHaveURL(`${DASHBOARD}/billing?checkout=success`);
  expect(asked).toEqual({ plan: "leads" });
  // The account exists (on Free until Stripe's webhook confirms the payment).
  const [row] = await db<{ plan: string }>("SELECT s.plan FROM tenants t JOIN subscriptions s ON s.tenant_id = t.id WHERE t.clerk_org_id = $1", [NEW_ORG]);
  expect(row).toEqual({ plan: "free" });
});
