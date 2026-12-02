/**
 * Operator dashboard E2E (D28-D31): the real SPA against the real Worker and Postgres as pulse_app.
 * Tokens are signed with the throwaway RSA key the local API trusts (no Clerk). Covers the whole
 * "Link this business" loop, suspend / resume, the bell, the operator gate and accessibility.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { importPKCS8, SignJWT } from "jose";
import pg from "pg";
import { CLERK_ORG, DASHBOARD, E2E_CLERK_HOST, E2E_OPERATOR, e2eDbUrl, SITE_KEY } from "./env";

const NEW_ORG = "org_e2e_newbiz";

async function db<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: e2eDbUrl("owner") });
  await c.connect();
  try {
    return (await c.query(sql, values)).rows as T[];
  } finally {
    await c.end();
  }
}

async function token(sub: string, org: string | null, slug?: string): Promise<string> {
  const key = await importPKCS8(process.env.PULSE_E2E_SIGNING_KEY!, "RS256");
  const claims: Record<string, unknown> = { azp: DASHBOARD, sid: "sess_e2e", v: 2 };
  if (org) claims.o = { id: org, rol: "admin", slg: slug ?? org };
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256" })
    .setSubject(sub)
    .setIssuer(`https://${E2E_CLERK_HOST}`)
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(key);
}

async function pageAs(browser: Browser, sub: string, org: string | null, slug?: string, opts: Parameters<Browser["newContext"]>[0] = {}): Promise<Page> {
  const ctx = await browser.newContext(opts);
  const t = await token(sub, org, slug);
  await ctx.addInitScript((v) => localStorage.setItem("pulse:test-token", v), t);
  return ctx.newPage();
}

async function axe(page: Page, include?: string) {
  let b = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]);
  if (include) b = b.include(include);
  const r = await b.analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

async function cleanUp() {
  // The activity list shows operator_audit rows, so rows left by the desktop run would repeat in the mobile run.
  await db("DELETE FROM operator_audit");
  await db("DELETE FROM link_requests");
  await db("DELETE FROM tenants WHERE id NOT IN (SELECT tenant_id FROM site_keys WHERE key IN ($1, 'pk_e2e_other_0001'))", [SITE_KEY]);
  await db("UPDATE tenants SET suspended_at = NULL");
  await db("DELETE FROM entitlement_overrides");
  await db("UPDATE subscriptions SET plan = 'managed', source = 'operator', status = 'active', stripe_customer_id = NULL, stripe_subscription_id = NULL, current_period_end = NULL, cancel_at_period_end = false");
  await db("UPDATE tenants SET clerk_org_id = $1 WHERE id = (SELECT tenant_id FROM site_keys WHERE key = $2)", [CLERK_ORG, SITE_KEY]);
}

test.beforeEach(cleanUp);
test.afterAll(cleanUp);
test.afterAll(cleanUp);

test("a business presses Link this business, the operator adds it, and its leads open", async ({ browser }, info) => {
  const mobile = info.project.name === "mobile";
  const ctxOpts = mobile ? { ...(await import("@playwright/test")).devices["Pixel 7"] } : {};
  const biz = await pageAs(browser, "user_e2e_newowner", NEW_ORG, "Newbiz Renovations", ctxOpts);
  await biz.goto(DASHBOARD);
  await expect(biz.getByRole("heading", { name: "Connect Newbiz Renovations to Pulse" })).toBeVisible();
  await expect(biz.getByText(NEW_ORG)).toHaveCount(0); // no code to copy any more
  await axe(biz);
  await biz.getByRole("button", { name: "Link this business" }).click();
  await expect(biz.getByRole("status").filter({ hasText: "Request sent" })).toBeVisible();

  const op = await pageAs(browser, E2E_OPERATOR, CLERK_ORG, undefined, ctxOpts);
  // The bell counts leads newer than this browser's "seen" marker plus pending requests, and the database
  // still holds leads seeded by dashboard.spec. Mark those as seen so the count is the one request.
  await op.context().addInitScript(() => localStorage.setItem("pulse:operator-seen", String(Date.now())));
  await op.goto(`${DASHBOARD}/operator`);
  await expect(op.getByRole("heading", { name: "Waiting to be linked" })).toBeVisible();
  await expect(op.getByTestId("bell-count")).toHaveText("1 new");
  const row = op.locator(`[data-org-id="${NEW_ORG}"]`);
  await expect(row).toContainText("Newbiz Renovations");
  await axe(op);
  if (mobile) expect(await op.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  // Not an existing account: create one, prefilled from the request.
  await row.getByRole("button", { name: /New business/ }).click();
  const form = op.locator("section", { has: op.getByRole("heading", { name: "Add a business" }) });
  await expect(form.getByLabel("Business name")).toHaveValue("Newbiz Renovations");
  await expect(form.getByLabel("Link to org (optional)")).toHaveValue(NEW_ORG);
  await form.getByRole("button", { name: "Add business" }).click();
  await expect(form.getByText("Enter the email that gets new-lead alerts.")).toBeVisible();
  await form.getByLabel("Email for new-lead alerts").fill("owner@newbiz.example");
  await form.getByLabel("Website").fill("newbiz.example");
  await form.getByRole("button", { name: "Add business" }).click();
  await expect(form.getByText(/Newbiz Renovations.*is set up/)).toBeVisible();
  await expect(form.locator(".pulse-copy code")).toHaveText(/^pk_newbiz_renovations_[a-z0-9]{6}$/);
  await expect(op.locator(`[data-org-id="${NEW_ORG}"]`)).toHaveCount(0);
  await expect(op.getByText("Added Newbiz Renovations and linked it")).toBeVisible();

  await biz.getByRole("button", { name: "Check again" }).click();
  await expect(biz.locator(".ds-app-bar__tenant")).toHaveText("Newbiz Renovations");
  await biz.context().close();
  await op.context().close();
});

test("operator links a request to an existing account, then suspends and resumes it", async ({ browser }) => {
  await db("UPDATE tenants SET clerk_org_id = NULL WHERE clerk_org_id = $1", [CLERK_ORG]);
  const biz = await pageAs(browser, "user_e2e_amy", CLERK_ORG, "Calder Vale");
  await biz.goto(DASHBOARD);
  await biz.getByRole("button", { name: "Link this business" }).click();
  await expect(biz.getByText("Request sent")).toBeVisible();

  const op = await pageAs(browser, E2E_OPERATOR, "org_e2e_other");
  await op.goto(`${DASHBOARD}/operator`);
  const row = op.locator(`[data-org-id="${CLERK_ORG}"]`);
  await row.getByLabel(/Pulse account for/).selectOption({ label: "Calder + Vale" });
  await row.getByRole("button", { name: /^Link/ }).click();
  await expect(op.getByRole("status").filter({ hasText: "linked to Calder + Vale" })).toBeVisible();

  await biz.getByRole("button", { name: "Check again" }).click();
  await expect(biz.locator(".ds-app-bar__tenant")).toHaveText("Calder + Vale");

  const tenant = op.locator("li", { has: op.locator(".ds-lead__name", { hasText: "Calder + Vale" }) });
  await tenant.getByRole("button", { name: /^Suspend/ }).click();
  await expect(tenant.getByText("Suspended", { exact: true })).toBeVisible();
  await biz.reload();
  await expect(biz.getByRole("heading", { name: "Your Pulse account isn't active" })).toBeVisible();
  await axe(biz);

  await tenant.getByRole("button", { name: /^Resume/ }).click();
  await expect(tenant.getByText("Active", { exact: true })).toBeVisible();
  await biz.reload();
  await expect(biz.locator(".ds-app-bar__tenant")).toHaveText("Calder + Vale");
  await expect(op.getByText("Resumed Calder + Vale")).toBeVisible();
  await biz.context().close();
  await op.context().close();
});

test("the bell lists new leads across businesses without contact details", async ({ browser }) => {
  const [t] = await db<{ tenant_id: string; site_id: string }>("SELECT tenant_id, site_id FROM site_keys WHERE key = 'pk_e2e_other_0001'");
  await db(
    `INSERT INTO enquiries (tenant_id, site_id, project, project_label, name, email, phone, suburb, consent_text, consented_at)
     VALUES ($1,$2,'kitchen','Kitchen','Bell Secret Person','bellsecret@lead.example','0400999888','Wynnum','I agree.',now())`,
    [t!.tenant_id, t!.site_id],
  );
  const op = await pageAs(browser, E2E_OPERATOR, CLERK_ORG);
  await op.goto(`${DASHBOARD}/operator`);
  await op.getByRole("button", { name: /Notifications/ }).click();
  const dialog = op.getByRole("dialog", { name: "Notifications" });
  await expect(dialog.getByText("Other Reno Co: Kitchen in Wynnum")).toBeVisible();
  await expect(dialog).not.toContainText("Bell Secret Person");
  await expect(dialog).not.toContainText("bellsecret@lead.example");
  await expect(dialog).not.toContainText("0400999888");
  await axe(op, "dialog");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(op.getByTestId("bell-count")).toHaveCount(0);
  await db("DELETE FROM enquiries WHERE name = 'Bell Secret Person'");
  await op.context().close();
});

test("only operators get in: /operator tells a client which account it refused and offers another sign-in", async ({ browser }) => {
  // pageAs() puts the token back on every page load, which would undo a sign-out. Here it is stored once per tab.
  const ctx = await browser.newContext();
  await ctx.addInitScript(
    (v) => {
      if (sessionStorage.getItem("e2e:seeded")) return;
      sessionStorage.setItem("e2e:seeded", "1");
      localStorage.setItem("pulse:test-token", v);
    },
    await token("user_e2e_amy", CLERK_ORG),
  );
  const client = await ctx.newPage();
  await client.goto(DASHBOARD);
  await expect(client.locator(".ds-app-bar__tenant")).toHaveText("Calder + Vale");
  await expect(client.getByRole("link", { name: "Operator" })).toHaveCount(0);
  await client.goto(`${DASHBOARD}/operator`);
  await expect(client.getByRole("heading", { name: "Operators only" })).toBeVisible();
  await expect(client.locator("[data-signed-in-as]")).toHaveText("user_e2e_amy");
  await axe(client);
  // "Sign in with a different account" ends the session and opens the operator sign-in, not the client one.
  await client.getByRole("button", { name: "Sign in with a different account" }).click();
  await expect(client.getByRole("heading", { name: "Operator sign-in" })).toBeVisible();
  expect(new URL(client.url()).pathname).toBe("/operator");
  await client.context().close();
});

test("two front doors (D65): the client dashboard has no way into the operator console, even for an operator", async ({ browser }) => {
  // Signed out, /operator is the operator sign-in and the root is the client one.
  const out = await (await browser.newContext()).newPage();
  await out.goto(`${DASHBOARD}/operator`);
  await expect(out.getByRole("heading", { name: "Operator sign-in" })).toBeVisible();
  await expect(out.getByText("For Rebirth Web Design staff.")).toBeVisible();
  await axe(out);
  await out.getByRole("link", { name: "Sign in to your dashboard" }).click();
  await expect(out.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
  await expect(out.locator("[data-operator-sign-in]")).toHaveCount(0);
  await expect(out.locator('a[href^="/operator"]')).toHaveCount(0);
  await out.context().close();

  // An operator in the client dashboard gets the same dashboard as any client: no Operator button.
  const op = await pageAs(browser, E2E_OPERATOR, CLERK_ORG);
  await op.goto(DASHBOARD);
  await expect(op.locator(".ds-app-bar__tenant")).toHaveText("Calder + Vale");
  await expect(op.locator('a[href^="/operator"]')).toHaveCount(0);
  // The operator console is reached by its own address.
  await op.goto(`${DASHBOARD}/operator`);
  await expect(op.getByRole("heading", { name: "Businesses" })).toBeVisible();
  await op.context().close();
});

test("operator sets a business's plan and switches one feature on; the business sees it straight away", async ({ browser }) => {
  const biz = await pageAs(browser, "user_e2e_amy", CLERK_ORG, "Calder Vale");
  await biz.goto(DASHBOARD);
  await expect(biz.getByRole("searchbox")).toBeVisible(); // Managed: the lead inbox is open

  const op = await pageAs(browser, E2E_OPERATOR, "org_e2e_other");
  await op.goto(`${DASHBOARD}/operator`);
  const tenant = op.locator("li", { has: op.locator(".ds-lead__name", { hasText: "Calder + Vale" }) });
  await expect(tenant.getByText("Plan: Managed · on your retainer")).toBeVisible();
  await tenant.getByRole("button", { name: "Plan for Calder + Vale" }).click();
  await expect(tenant.getByLabel("Plan for Calder + Vale")).toHaveValue("managed");
  await expect(tenant.getByRole("button", { name: "Save plan" })).toBeDisabled(); // nothing changed yet
  await axe(op);
  expect(await op.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  await tenant.getByLabel("Plan for Calder + Vale").selectOption({ label: "Free" });
  await tenant.getByRole("button", { name: "Save plan" }).click();
  await expect(op.getByRole("status").filter({ hasText: "Calder + Vale is now on Free" })).toBeVisible();
  await expect(tenant.getByText("Plan: Free", { exact: true })).toBeVisible();
  await expect(op.getByText("Moved Calder + Vale from Managed to Free")).toBeVisible();
  await biz.reload();
  // On Free the dashboard opens on Analytics; Leads explains itself when pressed.
  await biz.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Leads" }).click();
  await expect(biz.getByRole("heading", { name: "Leads isn't part of your plan" })).toBeVisible();

  // One feature on top of the plan: the enquiry tracker, always on.
  await tenant.getByLabel(/^Enquiry tracker/).selectOption({ label: "Always on" });
  await expect(op.getByRole("status").filter({ hasText: "Enquiry tracker updated for Calder + Vale" })).toBeVisible();
  await expect(tenant.getByText("Plan: Free · extra: Enquiry tracker")).toBeVisible();
  await expect(tenant.getByLabel(/^Enquiry tracker/)).toHaveValue("grant");
  await expect(op.getByText("Switched Enquiry tracker on for Calder + Vale")).toBeVisible();
  await biz.reload();
  await expect(biz.getByRole("heading", { name: /isn't part of your plan/ })).toHaveCount(0);
  await expect(biz.getByRole("searchbox")).toBeVisible();
  expect(await db("SELECT plan, source FROM subscriptions s JOIN tenants t ON t.id = s.tenant_id WHERE t.clerk_org_id = $1", [CLERK_ORG])).toEqual([{ plan: "free", source: "free" }]);
  await biz.context().close();
  await op.context().close();
});

test("a business that pays by card cannot have its plan set by hand", async ({ browser }) => {
  await db(
    "UPDATE subscriptions SET plan = 'leads', source = 'stripe', status = 'active', stripe_customer_id = 'cus_e2e_op', stripe_subscription_id = 'sub_e2e_op', current_period_end = '2027-03-05T00:00:00Z' WHERE tenant_id = (SELECT id FROM tenants WHERE clerk_org_id = $1)",
    [CLERK_ORG],
  );
  const op = await pageAs(browser, E2E_OPERATOR, "org_e2e_other");
  await op.goto(`${DASHBOARD}/operator`);
  const tenant = op.locator("li", { has: op.locator(".ds-lead__name", { hasText: "Calder + Vale" }) });
  await expect(tenant.getByText("Plan: Leads · pays by card · renews 5 Mar 2027")).toBeVisible();
  await tenant.getByRole("button", { name: "Plan for Calder + Vale" }).click();
  await expect(tenant.getByLabel("Plan for Calder + Vale")).toBeDisabled();
  await expect(tenant.getByText("This business pays by card through Stripe.", { exact: false })).toBeVisible();
  await expect(op.getByText("cus_e2e_op")).toHaveCount(0);
  await axe(op);
  await op.context().close();
});
