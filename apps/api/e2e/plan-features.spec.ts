/**
 * Plans and features page E2E (D62): the real SPA at /operator/plans against the real Worker and Postgres as
 * pulse_app. The operator changes what a plan includes, a business on that plan gains or loses the feature at
 * once, the change shows under Activity, and "Reset to defaults" puts it back. Tokens are signed with the
 * throwaway RSA key the local API trusts (no Clerk).
 */
import AxeBuilder from "@axe-core/playwright";
import { devices, expect, test, type Browser, type Page } from "@playwright/test";
import { importPKCS8, SignJWT } from "jose";
import pg from "pg";
import { API, CLERK_ORG, DASHBOARD, E2E_CLERK_HOST, E2E_OPERATOR, e2eDbUrl, SITE_KEY } from "./env";

async function db<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: e2eDbUrl("owner") });
  await c.connect();
  try {
    return (await c.query(sql, values)).rows as T[];
  } finally {
    await c.end();
  }
}

async function token(sub: string, org: string | null): Promise<string> {
  const key = await importPKCS8(process.env.PULSE_E2E_SIGNING_KEY!, "RS256");
  const claims: Record<string, unknown> = { azp: DASHBOARD, sid: "sess_e2e", v: 2 };
  if (org) claims.o = { id: org, rol: "admin", slg: org };
  return new SignJWT(claims).setProtectedHeader({ alg: "RS256" }).setSubject(sub).setIssuer(`https://${E2E_CLERK_HOST}`).setIssuedAt().setExpirationTime("10m").sign(key);
}

async function pageAs(browser: Browser, sub: string, org: string | null, opts: Parameters<Browser["newContext"]>[0] = {}): Promise<Page> {
  const ctx = await browser.newContext(opts);
  const t = await token(sub, org);
  await ctx.addInitScript((v) => localStorage.setItem("pulse:test-token", v), t);
  return ctx.newPage();
}

async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

const DEFAULTS: Record<string, string[]> = {
  free: ["analytics"],
  leads: ["analytics", "enquiries"],
  site: ["analytics", "enquiries", "content"],
  pro: ["analytics", "enquiries", "content", "ai"],
  managed: ["analytics", "enquiries", "content", "ai"],
};
const stored = async () => Object.fromEntries((await db<{ plan_id: string; modules: string[] }>("SELECT plan_id, modules FROM plan_features")).map((r) => [r.plan_id, r.modules]));

async function cleanUp() {
  await db("UPDATE plan_features SET modules = pulse_plan_default_modules(plan_id), updated_by = NULL");
  await db("DELETE FROM operator_audit");
  await db("DELETE FROM entitlement_overrides");
  await db("UPDATE subscriptions SET plan = 'managed', source = 'operator', status = 'active', stripe_customer_id = NULL, stripe_subscription_id = NULL, current_period_end = NULL, cancel_at_period_end = false");
  await db("UPDATE tenants SET suspended_at = NULL");
  await db("UPDATE tenants SET clerk_org_id = $1 WHERE id = (SELECT tenant_id FROM site_keys WHERE key = $2)", [CLERK_ORG, SITE_KEY]);
}

test.beforeEach(cleanUp);
test.afterAll(cleanUp);

test("the operator changes what a plan includes, the business follows at once, and reset puts it back", async ({ browser }, info) => {
  const mobile = info.project.name === "mobile";
  const ctxOpts = mobile ? { ...devices["Pixel 7"] } : {};
  expect(await stored()).toEqual(DEFAULTS);

  // The demo business is on Managed, which includes the enquiry tracker: its lead inbox opens.
  const biz = await pageAs(browser, "user_e2e_amy", CLERK_ORG, ctxOpts);
  await biz.goto(DASHBOARD);
  await expect(biz.getByRole("heading", { level: 1, name: "Leads" })).toBeVisible();

  const op = await pageAs(browser, E2E_OPERATOR, CLERK_ORG, ctxOpts);
  await op.goto(`${DASHBOARD}/operator`);
  await op.getByRole("navigation", { name: "Operator" }).getByRole("link", { name: "Plans" }).click();
  await expect(op).toHaveURL(`${DASHBOARD}/operator/plans`);
  await expect(op.getByRole("heading", { level: 1, name: "Plans and features" })).toBeVisible();
  await expect(op.getByRole("navigation", { name: "Operator" }).getByRole("link", { name: "Plans" })).toHaveAttribute("aria-current", "page");

  // The grid starts as the map that was in code.
  const grid = op.getByRole("table", { name: "Features in each plan" });
  await expect(grid.getByRole("columnheader")).toHaveText([/^Feature$/, /^Free/, /^Leads/, /^Site/, /^Pro/, /^Managed/]);
  await expect(grid.getByRole("columnheader", { name: /Managed/ })).toContainText(/\d+ business/);
  const box = (feature: string, plan: string) => op.getByRole("switch", { name: `${feature} in ${plan}`, exact: true });
  await expect(box("Website analytics", "Free")).toBeChecked();
  await expect(box("Enquiry tracker", "Free")).not.toBeChecked();
  await expect(box("Enquiry tracker", "Leads")).toBeChecked();
  await expect(box("Site content", "Leads")).not.toBeChecked();
  await expect(box("AI drafts", "Site")).not.toBeChecked();
  await expect(box("AI drafts", "Pro")).toBeChecked();
  await expect(box("Enquiry tracker", "Managed")).toBeChecked();
  await expect(op.getByText("No unsaved changes. Every plan is on its default.")).toBeVisible();
  await expect(op.getByRole("button", { name: "Save changes" })).toBeDisabled();
  await expect(op.getByRole("button", { name: "Reset to defaults" })).toBeDisabled();
  await axe(op);
  await noSideScroll(op);

  // Ticks are a draft: nothing reaches the database until Save.
  await box("Enquiry tracker", "Managed").uncheck();
  await box("AI drafts", "Leads").check();
  await expect(op.locator('[data-pending="managed"]')).toContainText("Managed removes Enquiry tracker");
  await expect(op.locator('[data-pending="leads"]')).toContainText("Leads adds AI drafts (0 businesses on it)");
  await expect(op.getByText(/Saving changes what \d+ businesses? can use straight away\./)).toBeVisible();
  expect(await stored()).toEqual(DEFAULTS);
  await axe(op);
  await noSideScroll(op);

  // Undo throws the draft away.
  await op.getByRole("button", { name: "Undo changes" }).click();
  await expect(box("Enquiry tracker", "Managed")).toBeChecked();
  await expect(box("AI drafts", "Leads")).not.toBeChecked();
  await expect(op.getByText("No unsaved changes. Every plan is on its default.")).toBeVisible();

  // Save for real.
  await box("Enquiry tracker", "Managed").uncheck();
  await box("AI drafts", "Leads").check();
  await op.getByRole("button", { name: "Save changes" }).click();
  await expect(op.getByRole("status").filter({ hasText: "Plan features saved" })).toBeVisible();
  await expect(op.getByText("No unsaved changes. Some plans differ from the defaults.")).toBeVisible();
  await expect(box("Enquiry tracker", "Managed")).not.toBeChecked();
  expect(await stored()).toEqual({ ...DEFAULTS, leads: ["analytics", "enquiries", "ai"], managed: ["analytics", "content", "ai"] });

  // The business loses its lead inbox straight away, with a line that says where the feature lives now.
  // (Opening "/" now lands on the first page the plan still includes; Leads stays in the menu and explains itself.)
  await biz.goto(`${DASHBOARD}/`);
  await expect(biz).toHaveURL(`${DASHBOARD}/analytics`);
  await biz.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Leads" }).click();
  await expect(biz.getByRole("heading", { name: "Leads isn't part of your plan" })).toBeVisible();
  await expect(biz.getByText("Enquiry tracker comes with the Leads plan and above.")).toBeVisible();

  // The public list the marketing site builds from says the same. (Unauthenticated; no tenant data.)
  const pub = (await (await op.request.get(`${API}/v1/plans`)).json()) as { plans: Array<{ id: string; modules: string[]; summary: string }> };
  const leads = pub.plans.find((p) => p.id === "leads")!;
  expect(leads.modules).toEqual(["analytics", "enquiries", "ai"]);
  expect(leads.summary).toBe("Website analytics, enquiry tracker and AI drafts.");

  // It survives a reload and is on the record.
  await op.reload();
  await expect(box("Enquiry tracker", "Managed")).not.toBeChecked();
  await expect(box("AI drafts", "Leads")).toBeChecked();
  await op.getByRole("navigation", { name: "Operator" }).getByRole("link", { name: "Businesses" }).click();
  await expect(op.getByText("Changed what plans include: Leads adds AI drafts. Managed removes Enquiry tracker")).toBeVisible();

  // Reset asks first, then puts every plan back.
  await op.goto(`${DASHBOARD}/operator/plans`);
  await op.getByRole("button", { name: "Reset to defaults" }).click();
  await expect(op.getByText(/This puts every plan back to: Free: Website analytics\./)).toBeVisible();
  await axe(op);
  await op.getByRole("button", { name: "Confirm reset" }).click();
  await expect(op.getByRole("status").filter({ hasText: "Plans are back to the defaults" })).toBeVisible();
  await expect(box("Enquiry tracker", "Managed")).toBeChecked();
  await expect(box("AI drafts", "Leads")).not.toBeChecked();
  expect(await stored()).toEqual(DEFAULTS);
  await biz.reload();
  await expect(biz.getByRole("heading", { name: "Leads isn't part of your plan" })).toHaveCount(0);
  await expect(biz.getByRole("heading", { level: 1, name: "Leads" })).toBeVisible();

  const audit = await db<{ action: string; actor: string }>("SELECT action, actor FROM operator_audit ORDER BY created_at");
  expect(audit).toEqual([
    { action: "set_plan_features", actor: E2E_OPERATOR },
    { action: "reset_plan_features", actor: E2E_OPERATOR },
  ]);
  await biz.context().close();
  await op.context().close();
});

test("a feature set by hand for one business still wins over its plan", async ({ browser }) => {
  const [t] = await db<{ id: string }>("SELECT tenant_id AS id FROM site_keys WHERE key = $1", [SITE_KEY]);
  // "Always on" for this one business, the same row the Plan button on the Businesses page writes.
  await db("INSERT INTO entitlement_overrides (tenant_id, module, granted, by_user_id) VALUES ($1, 'enquiries', true, $2)", [t!.id, E2E_OPERATOR]);

  const op = await pageAs(browser, E2E_OPERATOR, CLERK_ORG);
  await op.goto(`${DASHBOARD}/operator/plans`);
  await op.getByRole("switch", { name: "Enquiry tracker in Managed", exact: true }).uncheck();
  await op.getByRole("button", { name: "Save changes" }).click();
  await expect(op.getByRole("status").filter({ hasText: "Plan features saved" })).toBeVisible();

  const biz = await pageAs(browser, "user_e2e_amy", CLERK_ORG);
  await biz.goto(DASHBOARD);
  await expect(biz.getByRole("heading", { level: 1, name: "Leads" })).toBeVisible();
  await biz.context().close();
  await op.context().close();
});

test("each feature is an on/off switch: it shows its state in words and works from the keyboard", async ({ browser }) => {
  const op = await pageAs(browser, E2E_OPERATOR, CLERK_ORG);
  await op.goto(`${DASHBOARD}/operator/plans`);
  const grid = op.getByRole("table", { name: "Features in each plan" });
  await expect(grid.getByRole("switch")).toHaveCount(20); // four features in five plans
  await expect(grid.getByRole("checkbox")).toHaveCount(0);

  const cell = grid.getByRole("row", { name: /^AI drafts/ }).getByRole("cell").nth(1); // Leads
  const sw = cell.getByRole("switch", { name: "AI drafts in Leads", exact: true });
  await expect(sw).not.toBeChecked();
  await expect(cell).toContainText("Off");
  // A switch is at least 24 by 24 CSS pixels (WCAG 2.5.8) and is drawn as a switch, not a tick box.
  const size = await sw.evaluate((el) => ({ w: el.getBoundingClientRect().width, h: el.getBoundingClientRect().height, appearance: getComputedStyle(el).appearance }));
  expect(size.w).toBeGreaterThanOrEqual(44);
  expect(size.h).toBeGreaterThanOrEqual(24);
  expect(size.appearance).toBe("none");

  await sw.focus();
  await op.keyboard.press("Space");
  await expect(sw).toBeChecked();
  await expect(cell).toContainText("adding");
  await op.keyboard.press("Space");
  await expect(sw).not.toBeChecked();
  await expect(cell).toContainText("Off");
  await axe(op);
  if (process.env.SHOTS) await op.screenshot({ path: `${process.env.SHOTS}/plans-switches.png` });
  await op.context().close();
});

test("the page is for operators only", async ({ browser }) => {
  const page = await pageAs(browser, "user_e2e_amy", CLERK_ORG);
  await page.goto(`${DASHBOARD}/operator/plans`);
  await expect(page.getByRole("heading", { name: "Operators only" })).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  await page.context().close();
});
