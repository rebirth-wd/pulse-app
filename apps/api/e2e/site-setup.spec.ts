/**
 * "Add your website" E2E (D42): the real SPA against the real Worker and Postgres as pulse_app. A business that
 * signed up on its own and is on the Leads plan has no website yet; an admin adds one, gets the embed code, and
 * the widget on that website gets its form from the API straight away. Nothing leaves localhost.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { importPKCS8, SignJWT } from "jose";
import pg from "pg";
import { API, DASHBOARD, E2E_CLERK_HOST, e2eDbUrl } from "./env";

const ORG = "org_e2e_setupcafe";
const ADMIN = "user_e2e_setup_admin";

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
    .setSubject(role === "admin" ? ADMIN : "user_e2e_setup_member")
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
  await db("DELETE FROM tenants WHERE clerk_org_id = $1", [ORG]);
  await db("DELETE FROM operator_audit WHERE actor = $1", [ADMIN]);
}

/** A self-serve signup (the same database function as the Start free button) that then moved to the Leads plan. */
async function selfServeOnLeads() {
  const [row] = await db<{ id: string }>("SELECT pulse_self_provision($1, $2, 'Setup Cafe') AS id", [ORG, ADMIN]);
  await db("UPDATE subscriptions SET plan = 'leads', source = 'stripe', status = 'active' WHERE tenant_id = $1", [row!.id]);
  return row!.id;
}

test.beforeEach(cleanUp);
test.afterAll(cleanUp);

test("a self-serve business on Leads adds its website, gets the embed code, and the widget is live", async ({ page, request }) => {
  const tenantId = await selfServeOnLeads();
  await signIn(page);
  await page.goto(DASHBOARD);
  await expect(page.getByRole("heading", { name: "Add your website" })).toBeVisible();
  await axe(page);
  await noSideScroll(page);

  // Empty and wrong input is explained next to the field; nothing is created.
  await page.getByRole("button", { name: "Add website" }).click();
  await expect(page.getByText("Enter your website address, e.g. example.com.au")).toBeVisible();
  await expect(page.getByText("Enter the email that should get new enquiries.")).toBeVisible();
  await expect(page.getByLabel("Website address")).toBeFocused();
  await page.getByLabel("Website address").fill("http://setupcafe.example");
  await page.getByLabel("Email for new enquiries").fill("owner@setupcafe.example");
  await page.getByRole("button", { name: "Add website" }).click();
  await expect(page.getByText("Use the https:// address of your website.")).toBeVisible();
  await axe(page);
  expect(await db("SELECT 1 FROM sites WHERE tenant_id = $1", [tenantId])).toHaveLength(0);

  // People type the bare domain: that is enough.
  await page.getByLabel("Website address").fill("setupcafe.example");
  await page.getByRole("button", { name: "Add website" }).click();
  const done = page.getByRole("heading", { name: "Setup Cafe is connected" });
  await expect(done).toBeVisible();
  await expect(done).toBeFocused();
  const [site] = await db<{ key: string; allowed_origins: string[]; notify_email: string }>(
    "SELECT k.key, s.allowed_origins, t.notify_email FROM sites s JOIN site_keys k ON k.site_id = s.id JOIN tenants t ON t.id = s.tenant_id WHERE s.tenant_id = $1",
    [tenantId],
  );
  expect(site!.key).toMatch(/^pk_setup_cafe_[a-z0-9]{6}$/);
  expect(site!.allowed_origins).toEqual(["https://setupcafe.example", "https://www.setupcafe.example"]);
  expect(site!.notify_email).toBe("owner@setupcafe.example");
  await expect(page.locator(".pulse-copy code")).toContainText(`<pulse-enquiry site-key="${site!.key}">`);
  await expect(page.getByRole("button", { name: "Copy embed code" })).toBeVisible();
  await axe(page);
  await noSideScroll(page);

  // The widget on that website gets its form; another website does not.
  const cfg = await request.get(`${API}/v1/widget/config?key=${site!.key}`, { headers: { origin: "https://www.setupcafe.example" } });
  expect(cfg.status()).toBe(200);
  expect(((await cfg.json()) as { consentText: string }).consentText).toContain("Setup Cafe");
  expect((await request.get(`${API}/v1/widget/config?key=${site!.key}`, { headers: { origin: "https://elsewhere.example" } })).status()).toBe(403);

  // On to the inbox, and the same code is under Settings.
  await page.getByRole("button", { name: "Go to your leads" }).click();
  await expect(page.getByRole("searchbox")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Add your website" })).toHaveCount(0);
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Setup Cafe", level: 2 })).toBeVisible();
  await expect(page.locator(".pulse-copy code").first()).toHaveText(site!.key);
});

test("a member of a business with no website is told to ask an admin", async ({ page }) => {
  await selfServeOnLeads();
  await signIn(page, "member");
  await page.goto(`${DASHBOARD}/settings`);
  await expect(page.getByRole("heading", { name: "No website connected yet" })).toBeVisible();
  await expect(page.getByText("Ask an admin of Setup Cafe to add your website.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add website" })).toHaveCount(0);
  await axe(page);
  await noSideScroll(page);
});

test("the Plan page stays reachable before a website is added", async ({ page }) => {
  await selfServeOnLeads();
  await signIn(page);
  await page.goto(`${DASHBOARD}/billing`);
  await expect(page.getByRole("region", { name: "Leads" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Add your website" })).toHaveCount(0);
});
