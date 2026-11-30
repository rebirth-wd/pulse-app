/**
 * AI drafts E2E (D39): the real SPA against the real Worker and Postgres. The AI service is the stand-in in
 * e2e/serve.mjs (Chat Completions format); no real model is called and nothing is spent.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { connect } from "@rebirth-wd/db";
import { provisionSite } from "@rebirth-wd/db/admin";
import { importPKCS8, SignJWT } from "jose";
import pg from "pg";
import { API, DASHBOARD, E2E_CLERK_HOST, e2eDbUrl, HOST } from "./env";

const ORG = "org_e2e_ai";
const KEY = "pk_e2e_ai_0001";

async function db<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: e2eDbUrl("owner") });
  await c.connect();
  try {
    return (await c.query(sql, values)).rows as T[];
  } finally {
    await c.end();
  }
}
async function token() {
  const key = await importPKCS8(process.env.PULSE_E2E_SIGNING_KEY!, "RS256");
  return new SignJWT({ azp: DASHBOARD, sid: "sess_e2e", v: 2, o: { id: ORG, rol: "admin", slg: ORG } })
    .setProtectedHeader({ alg: "RS256" })
    .setSubject("user_e2e_ai")
    .setIssuer(`https://${E2E_CLERK_HOST}`)
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(key);
}
async function signIn(page: Page) {
  await page.addInitScript((v) => localStorage.setItem("pulse:test-token", v), await token());
}
async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}
/** What the Worker last sent to the AI service. */
const lastSent = async () => JSON.stringify(await (await fetch(`${HOST}/ai/last`)).json());
const used = async () => (await db<{ drafts: number }>("SELECT drafts FROM ai_usage u JOIN tenants t ON t.id = u.tenant_id WHERE t.clerk_org_id = $1", [ORG]))[0]?.drafts ?? 0;

/** Provisioned businesses are Managed (every module, 50 drafts a day). `site` is the biggest plan without AI. */
async function tenant(plan: "managed" | "site") {
  const owner = await connect(e2eDbUrl("owner"));
  try {
    const ids = await provisionSite(owner, {
      tenant: { name: "Corner Cafe", notifyEmail: "owner@cornercafe.example", clerkOrgId: ORG },
      site: { key: KEY, name: "Corner Cafe", allowedOrigins: [HOST], privacyUrl: `${HOST}/privacy/`, consentText: "I agree.", formConfig: { projects: [{ value: "catering", label: "Catering" }], budgets: [], timings: [] } },
    });
    if (plan !== "managed") await owner.query("UPDATE subscriptions SET plan = $2, source = 'stripe', status = 'active' WHERE tenant_id = $1", [ids.tenantId, plan]);
    return ids;
  } finally {
    await owner.end();
  }
}

test.beforeEach(async () => {
  await db("DELETE FROM tenants WHERE clerk_org_id = $1", [ORG]);
});
test.afterAll(async () => {
  await db("DELETE FROM tenants WHERE clerk_org_id = $1", [ORG]);
});

test("notes become a blog post draft that the person checks, then uses", async ({ page }) => {
  await tenant("managed");
  await signIn(page);
  await page.goto(`${DASHBOARD}/content?kind=post`);
  await page.getByRole("button", { name: "Write a post" }).click();
  await page.getByLabel("Title").fill("Summer hours");
  const ask = page.getByRole("button", { name: "Turn my notes into a post with AI" });
  await expect(ask).toBeVisible();
  await expect(page.getByText("50 of 50 AI drafts left today.")).toBeVisible();

  // Nothing to work from yet: it says so and asks for nothing.
  await ask.click();
  await expect(page.getByRole("alert").filter({ hasText: "Write a few dot points in the Post box first." })).toBeVisible();
  expect(await used()).toBe(0);

  await page.getByLabel("Post", { exact: true }).fill("- open 7am from December\n- closed public holidays");
  await ask.click();
  const draft = page.getByLabel("AI draft");
  await expect(draft).toHaveValue(/From December we open at 7 am\./);
  await expect(draft).toBeFocused();
  await expect(page.getByText("Written by AI from what you gave it.")).toBeVisible();
  await axe(page);
  expect(await lastSent()).toContain("- open 7am from December");
  expect(await used()).toBe(1);

  // The draft is editable before it is used; the person's notes are untouched until then.
  await expect(page.getByLabel("Post", { exact: true })).toHaveValue(/closed public holidays/);
  await draft.fill("From December we open at 7 am. Closed on public holidays.");
  await page.getByRole("button", { name: "Replace my notes with this draft" }).click();
  await expect(page.getByLabel("Post", { exact: true })).toHaveValue("From December we open at 7 am. Closed on public holidays.");
  await expect(page.getByText("49 of 50 AI drafts left today.")).toBeVisible();

  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Draft saved" })).toBeVisible();
  expect(await db("SELECT status, body FROM content_items")).toEqual([{ status: "draft", body: "From December we open at 7 am. Closed on public holidays." }]);
});

test("a draft that fails says so and is not counted", async ({ page }) => {
  await tenant("managed");
  await signIn(page);
  await page.goto(`${DASHBOARD}/content?kind=post`);
  await page.getByRole("button", { name: "Write a post" }).click();
  await page.getByLabel("Post", { exact: true }).fill("FAIL_AI please, these are my notes");
  await page.getByRole("button", { name: "Turn my notes into a post with AI" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "The draft didn't come through. Try again." })).toBeVisible();
  await expect(page.getByLabel("AI draft")).toHaveCount(0);
  await expect(page.getByLabel("Post", { exact: true })).toHaveValue("FAIL_AI please, these are my notes");
  expect(await used()).toBe(0);
});

test("a reply draft uses the enquiry but never sends the customer's contact details to the AI service", async ({ page, context }) => {
  const ids = await tenant("managed");
  await db(
    "INSERT INTO enquiries (tenant_id, site_id, project, project_label, name, email, phone, message, consent_text, consented_at) VALUES ($1,$2,'catering','Catering','Alice Nguyen','alice@lead.example','0400 111 222','Can you cater for 40 people in March?','ok',now())",
    [ids.tenantId, ids.siteId],
  );
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(page);
  await page.goto(DASHBOARD);
  await page.getByRole("button", { name: "Alice Nguyen", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Alice Nguyen" });
  await dialog.getByRole("button", { name: "Draft a reply with AI" }).click();
  const draft = dialog.getByLabel("AI draft");
  await expect(draft).toHaveValue(/^Hi Alice,/);
  await axe(page);

  const sent = await lastSent();
  expect(sent).toContain("Can you cater for 40 people in March?");
  expect(sent).toContain("Corner Cafe");
  for (const secret of ["alice@lead.example", "0400", "Nguyen"]) expect(sent).not.toContain(secret);

  // The reply is sent by the person, from their own email: Pulse only hands the text over.
  await expect(dialog.getByRole("link", { name: "Open in email" })).toHaveAttribute("href", /^mailto:alice@lead\.example\?body=Hi%20Alice/);
  await dialog.getByRole("button", { name: "Copy draft" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Draft copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^Hi Alice,/);
  expect(await used()).toBe(1);
});

test("without AI drafts in the plan there is no AI button and the API refuses", async ({ page }) => {
  await tenant("site");
  await signIn(page);
  await page.goto(`${DASHBOARD}/content?kind=post`);
  await page.getByRole("button", { name: "Write a post" }).click();
  await expect(page.getByLabel("Post", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /with AI/ })).toHaveCount(0);
  const res = await fetch(`${API}/v1/dashboard/ai/draft`, {
    method: "POST",
    headers: { authorization: `Bearer ${await token()}`, origin: DASHBOARD, "content-type": "application/json" },
    body: JSON.stringify({ kind: "post", points: "- open 7am from December" }),
  });
  expect(res.status).toBe(402);
  expect(await res.json()).toEqual({ error: "module_locked", module: "ai" });
  expect(await used()).toBe(0);
});
