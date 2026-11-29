/**
 * Website analytics E2E (D37): the real SPA against the real Worker and Postgres as pulse_app. No analytics
 * provider is configured in E2E and none is ever called: stored days are seeded straight into Postgres, the way
 * the cron would leave them. One test mocks the overview in the browser to show the connect form; what the form
 * posts still goes to the real API. Provider calls and the sync are covered by the API tests.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { importPKCS8, SignJWT } from "jose";
import pg from "pg";
import { API, DASHBOARD, E2E_CLERK_HOST, e2eDbUrl } from "./env";

const ORG = "org_e2e_analytics";
const TZ = "Australia/Brisbane";

async function db<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: e2eDbUrl("owner") });
  await c.connect();
  try {
    return (await c.query(sql, values)).rows as T[];
  } finally {
    await c.end();
  }
}

async function signIn(page: Page, role: "admin" | "member" = "admin") {
  const key = await importPKCS8(process.env.PULSE_E2E_SIGNING_KEY!, "RS256");
  const t = await new SignJWT({ azp: DASHBOARD, sid: "sess_e2e", v: 2, o: { id: ORG, rol: role, slg: ORG } })
    .setProtectedHeader({ alg: "RS256" })
    .setSubject("user_e2e_analytics")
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
async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

/** A self-serve business on the Free plan: analytics only, no website key. */
async function freeTenant(): Promise<string> {
  const [t] = await db<{ id: string }>("INSERT INTO tenants (name, notify_email, clerk_org_id) VALUES ('Corner Cafe', 'owner@cornercafe.example', $1) RETURNING id", [ORG]);
  await db("UPDATE subscriptions SET plan = 'free', source = 'free' WHERE tenant_id = $1", [t!.id]);
  return t!.id;
}

/** Day `n` days before today in the source's time zone, as Postgres sees it. */
const dayAgo = async (n: number) => (await db<{ d: string }>("SELECT ((now() AT TIME ZONE $1)::date - $2::int)::text AS d", [TZ, n]))[0]!.d;

/** A connected website with `days` stored days ending yesterday: day i has 10+i visitors and twice the views. */
async function seedSource(tenantId: string, days: number) {
  const [s] = await db<{ id: string }>(
    `INSERT INTO analytics_sources (tenant_id, provider, external_id, label, timezone, last_synced_date, oldest_synced_date, last_attempt_at)
     VALUES ($1, 'ga4', '123456789', 'cornercafe.example', $2, (now() AT TIME ZONE $2)::date - 1, (now() AT TIME ZONE $2)::date - $3::int, now()) RETURNING id`,
    [tenantId, TZ, days],
  );
  await db(
    `INSERT INTO analytics_daily (tenant_id, source_id, date, metric, dimension, value)
     SELECT $1, $2, (now() AT TIME ZONE $3)::date - i, m.metric, m.dimension, m.base + i * m.step
       FROM generate_series(1, $4::int) i,
            (VALUES ('visitors', '', 10, 1), ('pageviews', '', 20, 2), ('page', '/', 12, 1), ('page', '/menu/', 8, 1),
                    ('referrer', 'google', 6, 0), ('referrer', '(direct)', 4, 0), ('device', 'mobile', 7, 0), ('country', 'Australia', 9, 0)) AS m(metric, dimension, base, step)`,
    [tenantId, s!.id, TZ, days],
  );
  return s!.id;
}

test.beforeEach(async () => {
  await db("DELETE FROM tenants WHERE clerk_org_id = $1", [ORG]);
});
test.afterAll(async () => {
  await db("DELETE FROM tenants WHERE clerk_org_id = $1", [ORG]);
});

test("a Free business opens on Analytics and is told plainly when no connection is switched on", async ({ page }) => {
  await freeTenant();
  await signIn(page);
  await page.goto(`${DASHBOARD}/`);
  await expect(page).toHaveURL(`${DASHBOARD}/analytics`);
  await expect(page.getByRole("heading", { level: 1, name: "Analytics" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Analytics isn't switched on yet" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Connect website" })).toHaveCount(0);
  // Leads is still in the menu and explains itself.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Leads" }).click();
  await expect(page.getByRole("heading", { name: "Leads isn't part of your plan" })).toBeVisible();
  await page.goto(`${DASHBOARD}/analytics`);
  await axe(page);
  await noSideScroll(page);
});

test("shows stored days: totals, the comparison, a readable chart, a table and top lists", async ({ page }) => {
  const tenantId = await freeTenant();
  await seedSource(tenantId, 20);
  await signIn(page);
  await page.goto(`${DASHBOARD}/analytics?days=7`);
  await expect(page.getByText("cornercafe.example", { exact: true })).toBeVisible();
  // 7 days: visitors 11..17 = 98, views 22..34 = 196; the 7 days before: 18..24 = 147, so down 33%.
  const kpis = page.locator(".ds-kpi");
  await expect(kpis.nth(0)).toContainText("98");
  await expect(kpis.nth(0)).toContainText("Down 33% on the 7 days before");
  await expect(kpis.nth(1)).toContainText("196");
  await expect(kpis.nth(2)).toContainText("2.0");

  const plot = page.getByRole("group", { name: /Visitors per day/ });
  await expect(plot.locator(".pulse-chart__bar")).toHaveCount(7);
  await plot.focus();
  await page.keyboard.press("End");
  await expect(page.locator(".pulse-chart__readout")).toContainText("11 visitors"); // yesterday
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator(".pulse-chart__readout")).toContainText("12 visitors");
  await page.getByRole("group", { name: "Show" }).getByRole("button", { name: "Page views" }).click();
  await expect(page).toHaveURL(/show=pageviews/);
  await expect(page.getByRole("heading", { name: "Page views per day" })).toBeVisible();

  await page.getByText("Show these numbers as a table").click();
  const yesterday = page.getByRole("row").filter({ hasText: new Date(`${await dayAgo(1)}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "long", timeZone: "UTC" }) });
  await expect(yesterday.getByRole("cell").nth(0)).toHaveText("11");
  await expect(yesterday.getByRole("cell").nth(1)).toHaveText("22");

  const pages = page.locator(".pulse-top").filter({ hasText: "Most viewed pages" }).getByRole("listitem");
  await expect(pages).toHaveCount(2);
  await expect(pages.nth(0)).toContainText("/");
  await expect(pages.nth(0)).toContainText("112"); // 13+..+19
  await expect(page.locator(".pulse-top").filter({ hasText: "Where visitors came from" }).getByRole("listitem").nth(0)).toContainText("google");
  await axe(page);
  await noSideScroll(page);

  // 90 days: only 20 are stored, the rest are shown as gaps (never as zero) and there is no comparison.
  await page.getByRole("group", { name: "Time range" }).getByRole("button", { name: "90 days" }).click();
  await expect(page.locator(".pulse-chart__plot .pulse-chart__bar")).toHaveCount(20);
  await expect(page.locator(".pulse-chart__plot .pulse-chart__gap")).toHaveCount(70);
  await expect(page.getByText("Outlined days haven't been collected yet.")).toBeVisible();
  await expect(page.locator(".ds-kpi").nth(0)).not.toContainText("on the 90 days before");
  await noSideScroll(page);
});

test("a failed sync is explained, and a member can read but not change anything", async ({ page }) => {
  const tenantId = await freeTenant();
  const id = await seedSource(tenantId, 3);
  await db("UPDATE analytics_sources SET last_error = 'forbidden' WHERE id = $1", [id]);
  await signIn(page, "member");
  await page.goto(`${DASHBOARD}/analytics`);
  await expect(page.getByRole("alert")).toContainText("Pulse isn't allowed to read this website's statistics yet.");
  await expect(page.getByRole("button", { name: "Check again" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Disconnect/ })).toHaveCount(0);
  await expect(page.locator(".ds-kpi").nth(0)).toContainText("36"); // 11+12+13
});

test("an admin disconnects a website and its stored days are deleted", async ({ page }) => {
  const tenantId = await freeTenant();
  await seedSource(tenantId, 3);
  await signIn(page);
  await page.goto(`${DASHBOARD}/analytics`);
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Disconnect cornercafe.example" }).click();
  await expect(page.getByRole("status").filter({ hasText: "cornercafe.example disconnected" })).toBeVisible();
  await expect(page.locator(".ds-kpi")).toHaveCount(0);
  expect(await db("SELECT 1 FROM analytics_daily WHERE tenant_id = $1", [tenantId])).toEqual([]);
});

test("the connect form explains Google Analytics access and shows the API's own answers", async ({ page }) => {
  await freeTenant();
  await signIn(page);
  // Only the overview is mocked (as if the Google key were configured). The POST goes to the real API.
  await page.route(`${API}/v1/dashboard/analytics`, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { sources: [], maxSources: 1, providers: { ga4: { enabled: true, serviceAccountEmail: "pulse-reader@example.iam.gserviceaccount.com" }, cloudflare: { enabled: false } } } })
      : route.fallback(),
  );
  await page.goto(`${DASHBOARD}/analytics`);
  await expect(page.getByRole("heading", { name: "Connect your website" })).toBeVisible();
  await expect(page.getByText("pulse-reader@example.iam.gserviceaccount.com")).toBeVisible();
  await page.getByLabel("Property ID").fill("G-ABC123");
  await page.getByLabel("Website name").fill("cornercafe.example");
  await page.getByRole("button", { name: "Connect website" }).click();
  await expect(page.getByText("Enter the property ID: numbers only, for example 123456789.")).toBeVisible();
  await expect(page.getByLabel("Property ID")).toHaveAttribute("aria-invalid", "true");
  await axe(page);
  await noSideScroll(page);
  // A valid ID: the real API refuses because no provider is configured in E2E, and the page says so.
  await page.getByLabel("Property ID").fill("123456789");
  await page.getByRole("button", { name: "Connect website" }).click();
  await expect(page.getByRole("alert")).toContainText("This kind of connection isn't switched on yet.");
  expect(await db("SELECT 1 FROM analytics_sources")).toEqual([]);
});
