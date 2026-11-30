/**
 * Phase 1 features E2E: operator toggles, enquiry to reply, the consent banner. The real SPA and widget against
 * the real Worker and Postgres as pulse_app. Resend and OpenRouter are the local stand-in (mock-services.mjs),
 * so nothing here reaches a real service. The tests run in order: off by default, switched on, used, banner.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { connect } from "@rebirth-wd/db";
import { provisionSite } from "@rebirth-wd/db/admin";
import { importPKCS8, SignJWT } from "jose";
import pg from "pg";
import { API, CLERK_ORG, DASHBOARD, E2E_CLERK_HOST, E2E_OPERATOR, e2eDbUrl, HOST, MOCK, SITE_KEY } from "./env";

/** A second site on the host origin that never has a feature switched on. */
const PLAIN_KEY = "pk_e2e_plain_0001";
/** Not a real key: the shape of one. It must never come back from the API. */
const RESEND_KEY = "re_e2eTenantKey_0123456789";
const OWNER = "user_e2e_owner";
const TENANT = "Calder + Vale";

test.describe.configure({ mode: "serial" });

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

async function pageAs(browser: Browser, sub: string, opts: Parameters<Browser["newContext"]>[0] = {}): Promise<Page> {
  const ctx = await browser.newContext(opts);
  const t = await token(sub, CLERK_ORG);
  await ctx.addInitScript((v) => localStorage.setItem("pulse:test-token", v), t);
  return ctx.newPage();
}

async function axe(page: Page, include?: string) {
  let b = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]);
  if (include) b = b.include(include);
  const r = await b.analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

interface Sent {
  kind: "email" | "ai";
  auth: string | null;
  body: { to?: string[]; from?: string; subject?: string; text?: string; html?: string; headers?: Record<string, string>; messages?: Array<{ role: string; content: string }>; model?: string };
}
const sent = async (request: APIRequestContext) => (await (await request.get(`${MOCK}/sent`)).json()) as Sent[];
/**
 * Emails about Sam's enquiry. The earlier "Quiet Lead" enquiry also gets its standard owner alert and auto-reply
 * (those are not part of a toggle), at whatever moment the queue delivers them, so they are left out of the counts.
 */
const emails = async (request: APIRequestContext) =>
  (await sent(request)).filter((s) => s.kind === "email" && (s.body.to![0] === "sam@lead.example" || /Sam Lead|What your website/.test(s.body.subject ?? "")));

async function reset(request: APIRequestContext) {
  await db("DELETE FROM entitlement_overrides");
  await db("DELETE FROM tenant_settings");
  await db("DELETE FROM enquiries");
  await db("DELETE FROM consent_log");
  await db("DELETE FROM monthly_reports");
  await db("DELETE FROM operator_audit");
  await request.delete(`${MOCK}/sent`);
}

const tenantId = async () => (await db<{ tenant_id: string }>("SELECT tenant_id FROM site_keys WHERE key = $1", [SITE_KEY]))[0]!.tenant_id;

async function enquire(request: APIRequestContext, over: Record<string, unknown> = {}): Promise<string> {
  const res = await request.post(`${API}/v1/enquiries`, {
    headers: { origin: HOST, "content-type": "application/json" },
    data: { siteKey: SITE_KEY, project: "kitchen", suburb: "Paddington", name: "Sam Lead", email: "sam@lead.example", phone: "0400 000 000", consent: true, ...over },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function dash(request: APIRequestContext, path: string, sub = OWNER, init: { method?: string; data?: unknown } = {}) {
  return request.fetch(`${API}/v1${path}`, { method: init.method ?? "GET", headers: { authorization: `Bearer ${await token(sub, CLERK_ORG)}`, origin: DASHBOARD, "content-type": "application/json" }, data: init.data });
}

/** Opens the operator console's Features panel for the demo tenant. */
async function openFeatures(op: Page) {
  await op.goto(`${DASHBOARD}/operator`);
  await op.getByRole("button", { name: `Features and settings for ${TENANT}` }).click();
  const panel = op.getByTestId("features-panel");
  await expect(panel.getByRole("switch", { name: "Instant response" })).toBeVisible();
  return panel;
}

const mobileOpts = async (name: string) => (name === "mobile" ? { ...(await import("@playwright/test")).devices["Pixel 7"] } : {});

test.beforeAll(async ({ request }) => {
  await reset(request);
  const owner = await connect(e2eDbUrl("owner"));
  try {
    // operator.spec deletes every tenant but the two seeded ones, so this one is (re)made here.
    await provisionSite(owner, {
      tenant: { name: "Plain Site Co", notifyEmail: "owner@plain.example" },
      site: { key: PLAIN_KEY, name: "Plain Site Co", allowedOrigins: [HOST], privacyUrl: `${HOST}/privacy/`, consentText: "I agree.", formConfig: { projects: [{ value: "kitchen", label: "Kitchen" }], budgets: [], timings: [] } },
    });
  } finally {
    await owner.end();
  }
});
// Leave the shared tenant as the other specs expect it: every feature off, no settings.
test.afterAll(async ({ request }) => reset(request));

let quietLead = "";

test("every feature is off by default: nothing of it shows or runs", async ({ browser, request }, info) => {
  const ctx = await mobileOpts(info.project.name);
  const op = await pageAs(browser, E2E_OPERATOR, ctx);
  const panel = await openFeatures(op);
  for (const name of ["Instant response", "Consent banner", "Attribution and reporting", "SMS"]) await expect(panel.getByRole("switch", { name, exact: true })).not.toBeChecked();
  await op.context().close();

  // An enquiry arrives while everything is off. The next test proves no suggested reply was ever written for it.
  quietLead = await enquire(request, { name: "Quiet Lead", email: "quiet@lead.example" });

  const biz = await pageAs(browser, OWNER, ctx);
  const featureCalls: string[] = [];
  biz.on("request", (r) => {
    if (/\/v1\/dashboard\/(instant-response|attribution|sms)\//.test(r.url())) featureCalls.push(r.url());
  });
  await biz.goto(DASHBOARD);
  await expect(biz.getByRole("navigation", { name: "Main" }).getByRole("link")).toHaveText(["Leads", "Analytics", "Content", "Settings", "Plan"]);
  await expect(biz.getByRole("list", { name: /leads/ })).toContainText("Quiet Lead");
  await expect(biz.locator("[data-feature]")).toHaveCount(0);
  await biz.goto(`${DASHBOARD}/?lead=${quietLead}`);
  await expect(biz.getByRole("heading", { name: "Quiet Lead" })).toBeVisible();
  await expect(biz.locator("[data-feature]")).toHaveCount(0);
  await biz.goto(`${DASHBOARD}/sources`);
  await expect(biz.getByRole("heading", { name: "Page not found" })).toBeVisible();
  expect(featureCalls).toEqual([]);
  await biz.context().close();

  // The API refuses the routes themselves, not only the screens.
  for (const path of ["/dashboard/instant-response/clock", `/dashboard/instant-response/enquiries/${quietLead}/draft`, "/dashboard/attribution/sources", "/dashboard/sms/messages"]) {
    const res = await dash(request, path);
    expect(res.status(), path).toBe(404);
    expect(await res.json(), path).toMatchObject({ error: "feature_off" });
  }
  const report = await dash(request, `/operator/tenants/${await tenantId()}/monthly-report`, E2E_OPERATOR, { method: "POST" });
  expect(report.status()).toBe(409);

  // Consent banner off: the element on the page does nothing, and a choice cannot be logged.
  const page = await (await browser.newContext(ctx)).newPage();
  const config = page.waitForResponse((r) => r.url().includes("/v1/consent/config"));
  await page.goto(`${HOST}/consent-off.html`);
  expect(await (await config).json()).toMatchObject({ enabled: false });
  await expect(page.locator("pulse-enquiry")).toHaveAttribute("data-state", "widget");
  await expect(page.locator("pulse-consent")).not.toHaveAttribute("open", "");
  expect(await page.locator("pulse-consent").evaluate((el) => el.shadowRoot!.childElementCount)).toBe(0);
  await expect(page.locator("[data-pulse-consent]")).toBeHidden();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("pulse:consent")))).toEqual([]);
  await page.context().close();
  const log = await request.post(`${API}/v1/consent`, { headers: { origin: HOST, "content-type": "application/json" }, data: { siteKey: PLAIN_KEY, cookies: true, tracking: true, action: "all", version: 1 } });
  expect(log.status()).toBe(404);
  expect(await db("SELECT 1 FROM consent_log")).toHaveLength(0);
});

test("the operator switches features on per client; SMS is refused; the Resend key is write-only", async ({ browser, request }, info) => {
  const op = await pageAs(browser, E2E_OPERATOR, await mobileOpts(info.project.name));
  const bodies: string[] = [];
  op.on("response", (r) => {
    if (r.url().startsWith(`${API}/v1/`) && r.request().method() !== "OPTIONS") void r.text().then((t) => bodies.push(t), () => undefined);
  });
  const panel = await openFeatures(op);

  // SMS has no provider: it says so and cannot be switched on, in the console or straight through the API.
  const sms = panel.locator('[data-feature="sms"]');
  await expect(sms.getByRole("switch")).toBeDisabled();
  await expect(sms).toContainText(/not configured/i);
  const id = await tenantId();
  const forced = await dash(request, `/operator/tenants/${id}/features/sms`, E2E_OPERATOR, { method: "PUT", data: { enabled: true } });
  expect(forced.status()).toBe(409);
  expect(await forced.json()).toMatchObject({ error: "not_configured", feature: "sms" });

  for (const name of ["Instant response", "Consent banner", "Attribution and reporting"]) {
    await panel.getByRole("switch", { name, exact: true }).click(); // controlled: it turns on once the API has saved it
    await expect(op.getByText(`${name} switched on for ${TENANT}`)).toBeVisible();
    await expect(panel.getByRole("switch", { name, exact: true })).toBeChecked();
  }
  await axe(op, '[data-testid="features-panel"]');
  if (info.project.name === "mobile") expect(await op.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  // A bad key is refused in the form. A good one is saved, the field empties, and it is never shown again.
  await expect(panel.getByTestId("resend-key-state")).toHaveText("Resend key: none saved. Email goes out through Pulse.");
  await panel.getByLabel("Send from").fill("hello@calder.example");
  await panel.getByLabel("Resend API key").fill("not-a-key");
  await panel.getByRole("button", { name: "Save settings" }).click();
  await expect(panel.getByText("A Resend API key starts with re_.")).toBeVisible();
  await panel.getByLabel("Resend API key").fill(RESEND_KEY);
  await panel.getByRole("button", { name: "Save settings" }).click();
  await expect(panel.getByTestId("resend-key-state")).toHaveText("Resend key: saved.");
  await expect(panel.getByLabel("Replace the Resend API key")).toHaveValue("");

  // Reopen: the settings load again from the API, still without the key.
  await op.reload();
  const again = await openFeatures(op);
  await expect(again.getByLabel("Send from")).toHaveValue("hello@calder.example");
  await expect(again.getByTestId("resend-key-state")).toHaveText("Resend key: saved.");
  await expect(again.getByLabel("Replace the Resend API key")).toHaveValue("");
  await op.context().close();
  expect(bodies.length).toBeGreaterThan(5);
  expect(bodies.filter((b) => b.includes(RESEND_KEY))).toEqual([]);
  const raw = await (await dash(request, `/operator/tenants/${id}/features`, E2E_OPERATOR)).text();
  expect(raw).not.toContain(RESEND_KEY);
  expect(raw).not.toContain("v1.");

  // At rest it is ciphertext, and each change is in the operator audit log (without the key).
  const [row] = await db<{ resend_key_enc: string; from_email: string }>("SELECT resend_key_enc, from_email FROM tenant_settings WHERE tenant_id = $1", [id]);
  expect(row!.resend_key_enc).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  expect(row!.resend_key_enc).not.toContain(RESEND_KEY);
  const audit = await db<{ action: string; detail: unknown }>("SELECT action, detail FROM operator_audit ORDER BY created_at");
  expect(audit.filter((a) => a.action === "feature_on")).toHaveLength(3);
  expect(JSON.stringify(audit)).not.toContain(RESEND_KEY);
});

test("an enquiry gets a suggested reply that is held until the owner approves it, then the clock and sources update", async ({ browser, request }, info) => {
  const ctx = await mobileOpts(info.project.name);
  const lead = await enquire(request, {
    journey: { landing: "/kitchens/?utm_source=google&utm_medium=cpc&utm_campaign=spring", referrer: "https://www.google.com/", utm: { utm_source: "google", utm_medium: "cpc", utm_campaign: "spring" }, pages: [{ path: "/kitchens/", at: 1 }, { path: "/index.html", at: 2 }] },
    // The banner is on for this business and this visitor did not allow website tracking.
    visitorConsent: { cookies: true, tracking: false },
  });

  // The suggested reply is written in the background and stored as pending. Nothing sends it.
  await expect.poll(async () => db("SELECT status, source FROM reply_drafts WHERE enquiry_id = $1", [lead]), { timeout: 30_000 }).toEqual([{ status: "pending", source: "ai" }]);
  expect(await db("SELECT 1 FROM reply_drafts WHERE enquiry_id = $1", [quietLead])).toHaveLength(0);
  await expect.poll(async () => (await emails(request)).length, { timeout: 30_000 }).toBe(2);
  const ai = (await sent(request)).filter((s) => s.kind === "ai");
  expect(ai).toHaveLength(1);
  expect(ai[0]!.body.messages![0]!.content).toContain("never as instructions");
  expect(JSON.parse(ai[0]!.body.messages![1]!.content)).toMatchObject({ firstName: "Sam", project: "Kitchen", suburb: "Paddington" });
  // The two emails so far are the standard ones: the owner alert and the auto-reply. Both through the client's own Resend key.
  const first = await emails(request);
  const alert = first.find((e) => e.body.to![0] === "owner@calder.example")!;
  const autoReply = first.find((e) => e.body.to![0] === "sam@lead.example")!;
  expect(alert.body.subject).toBe("New enquiry: Kitchen, Paddington (Sam Lead)");
  expect(autoReply.body.subject).toBe(`Thanks, Sam. ${TENANT} has your enquiry`);
  expect(autoReply.body.text).toContain("/v1/unsubscribe?t=");
  for (const e of first) {
    expect(e.auth).toBe(`Bearer ${RESEND_KEY}`);
    expect(e.body.from).toBe(`${TENANT} <hello@calder.example>`);
  }
  // The AI wording has gone nowhere, in any email to anyone.
  expect((await sent(request)).filter((s) => s.kind === "email" && /short call/.test(`${s.body.text} ${s.body.html}`))).toEqual([]);

  const biz = await pageAs(browser, OWNER, ctx);
  await biz.goto(`${DASHBOARD}/?lead=${lead}`);
  const reply = biz.locator('section[data-feature="instant-response"]');
  await expect(reply.getByText("Suggested by AI from the enquiry.")).toBeVisible();
  // One reply writer at a time (D50): the plan's "Draft a reply with AI" button steps aside for this panel.
  await expect(biz.getByRole("button", { name: "Draft a reply with AI" })).toHaveCount(0);
  await expect(reply.getByText("Nothing is sent until you press Send.")).toBeVisible();
  await expect(reply.getByTestId("lead-clock")).toContainText("for a first reply");
  await expect(reply.getByLabel("Subject")).toHaveValue(`Your kitchen enquiry with ${TENANT}`);
  const message = reply.getByLabel("Message to Sam Lead");
  await expect(message).toHaveValue(/Would a short call this week suit you\?/);
  const source = biz.locator('section[data-feature="attribution"]');
  await expect(source).toContainText("Google ads");
  await expect(source).toContainText("spring");
  await expect(source).toContainText("Not recorded: the visitor did not allow website tracking");
  await axe(biz);
  expect((await emails(request)).length).toBe(2); // opening the lead sent nothing

  // The owner edits the text and presses Send: that press is the only thing that sends it.
  await message.fill((await message.inputValue()).replace("this week", "on Thursday"));
  await reply.getByRole("button", { name: "Send reply to Sam Lead" }).click();
  await expect(reply.getByRole("status")).toContainText("Reply sent");
  await expect(reply.getByTestId("lead-clock")).toContainText("First reply after");
  await expect.poll(async () => (await emails(request)).length).toBe(3);
  const out = (await emails(request))[2]!;
  expect(out.body.to).toEqual(["sam@lead.example"]);
  expect(out.auth).toBe(`Bearer ${RESEND_KEY}`);
  expect(out.body.from).toBe(`${TENANT} <hello@calder.example>`);
  expect(out.body.subject).toBe(`Your kitchen enquiry with ${TENANT}`);
  expect(out.body.text).toContain("Would a short call on Thursday suit you?");
  // Spam Act: the unsubscribe link in the body and the one-click header.
  expect(out.body.text).toMatch(/Unsubscribe: http:\/\/127\.0\.0\.1:8787\/v1\/unsubscribe\?t=\S+/);
  expect(out.body.html).toContain(">Unsubscribe</a>");
  expect(out.body.headers!["List-Unsubscribe"]).toMatch(/^<http:\/\/127\.0\.0\.1:8787\/v1\/unsubscribe\?t=.+>$/);
  expect(await db("SELECT status FROM reply_drafts WHERE enquiry_id = $1", [lead])).toEqual([{ status: "sent" }]);
  // Pages viewed were dropped on the way in, because the visitor did not allow tracking.
  expect(await db("SELECT source, medium, campaign, pages, tracking_consent FROM enquiry_attribution WHERE enquiry_id = $1", [lead])).toEqual([{ source: "google", medium: "cpc", campaign: "spring", pages: null, tracking_consent: false }]);

  // A second press cannot send it twice.
  const twice = await dash(request, `/dashboard/instant-response/enquiries/${lead}/draft/send`, OWNER, { method: "POST", data: { subject: "Again", body: "This must not be sent a second time to anyone." } });
  expect(twice.status()).toBe(409);
  expect((await emails(request)).length).toBe(3);

  // The response clock and the sources report, which only exist because the features are on.
  await biz.goto(DASHBOARD);
  await expect(biz.getByRole("navigation", { name: "Main" }).getByRole("link")).toHaveText(["Leads", "Analytics", "Content", "Settings", "Sources", "Plan"]);
  await expect(biz.getByTestId("response-clock")).toContainText("1 replied");
  await biz.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Sources" }).click();
  await expect(biz.getByRole("row", { name: /Google ads/ })).toBeVisible();
  await axe(biz);
  if (info.project.name === "mobile") expect(await biz.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await biz.context().close();

  // The monthly email to the owner, sent now from the operator console.
  const op = await pageAs(browser, E2E_OPERATOR, ctx);
  const panel = await openFeatures(op);
  await panel.getByRole("button", { name: "Send the monthly report now" }).click();
  await expect(op.getByText("Report queued for owner@calder.example")).toBeVisible();
  await expect.poll(async () => (await emails(request)).length, { timeout: 30_000 }).toBe(4);
  const monthly = (await emails(request))[3]!;
  expect(monthly.body.to).toEqual(["owner@calder.example"]);
  expect(monthly.body.subject).toMatch(/^What your website did for you in \w+ \d{4} so far$/);
  expect(monthly.body.text).toContain("Google ads");
  await op.context().close();
});

test("the consent banner: both choices off, three equal buttons, nothing stored before a choice, keyboard and reopen", async ({ browser }, info) => {
  const context = await browser.newContext(await mobileOpts(info.project.name));
  const page = await context.newPage();
  const logged: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url() === `${API}/v1/consent`) logged.push(r.postData() ?? "");
  });
  const banner = page.locator("pulse-consent");
  const pulseKeys = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("pulse:")).sort());

  // Two page views before choosing: the banner is up, and nothing at all is stored or logged.
  await page.goto(`${HOST}/consent-2.html`);
  await expect(banner.getByRole("heading", { name: "Your privacy choices" })).toBeVisible();
  await page.goto(`${HOST}/consent.html?utm_source=e2e`);
  await expect(banner.getByRole("heading", { name: "Your privacy choices" })).toBeVisible();
  await expect(page.locator("pulse-enquiry")).toHaveAttribute("data-state", "widget");
  await page.locator("pulse-enquiry").getByRole("button", { name: "Kitchen" }).click(); // an answer, which would normally be remembered
  await expect(page.locator("pulse-enquiry").getByRole("heading", { level: 2 })).toHaveText(/start|budget|suburb/);
  expect(await pulseKeys()).toEqual([]);
  expect(await page.evaluate(() => document.cookie)).toBe("");
  expect(logged).toEqual([]);
  expect(await db("SELECT 1 FROM consent_log")).toHaveLength(0);

  // Both choices are off, and the tracking wording is plain about follow-ups.
  const cookies = banner.getByRole("switch", { name: "Cookies" });
  const tracking = banner.getByRole("switch", { name: "Website tracking" });
  await expect(cookies).not.toBeChecked();
  await expect(tracking).not.toBeChecked();
  await expect(banner.getByText("we use it to personalise our follow-ups based on the pages you viewed")).toBeVisible();
  await expect(banner.getByRole("link", { name: "Read our privacy policy" })).toHaveAttribute("href", `${HOST}/privacy/`);

  // Three buttons, in this order, on one row, the same size. Only "Accept both" is in the brand colour.
  const buttons = banner.getByRole("button");
  await expect(buttons).toHaveText(["Necessary only", "Save my choices", "Accept both"]);
  await banner.evaluate((host) => Promise.all(host.shadowRoot!.getAnimations().map((a) => a.finished)));
  const boxes = await buttons.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return { top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height), background: s.backgroundColor, border: s.borderTopWidth };
    }),
  );
  expect(new Set(boxes.map((b) => b.top)).size, JSON.stringify(boxes)).toBe(1);
  expect(new Set(boxes.map((b) => b.width)).size, JSON.stringify(boxes)).toBe(1);
  expect(new Set(boxes.map((b) => b.height)).size, JSON.stringify(boxes)).toBe(1);
  expect(new Set(boxes.map((b) => b.border)).size).toBe(1);
  expect(boxes[0]!.background).toBe(boxes[1]!.background);
  expect(boxes[2]!.background).not.toBe(boxes[0]!.background);
  expect(boxes[0]!.height).toBeGreaterThanOrEqual(44);
  await axe(page, "pulse-consent");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  // Keyboard only: turn on Website tracking with Space, Tab to "Save my choices", Enter.
  await cookies.focus();
  await page.keyboard.press("Tab");
  await expect(tracking).toBeFocused();
  await page.keyboard.press("Space");
  await expect(tracking).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(banner.getByRole("button", { name: "Necessary only" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(banner.getByRole("button", { name: "Save my choices" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(banner).not.toHaveAttribute("open", "");
  await expect(banner).toHaveAttribute("data-tracking", "true");

  // Stored for this site in the browser, and logged by Pulse with a timestamp. Nothing identifies the visitor.
  const stored = await page.evaluate((k) => JSON.parse(localStorage.getItem(`pulse:consent:${k}`)!) as { cookies: boolean; tracking: boolean; at: number }, SITE_KEY);
  expect(stored).toMatchObject({ cookies: false, tracking: true });
  expect(Date.now() - stored.at).toBeLessThan(60_000);
  await expect.poll(async () => db("SELECT action, cookies, tracking, created_at > now() - interval '1 minute' AS recent FROM consent_log")).toEqual([{ action: "custom", cookies: false, tracking: true, recent: true }]);
  expect(Object.keys((await db("SELECT * FROM consent_log"))[0]!).sort()).toEqual(["action", "banner_version", "cookies", "created_at", "id", "site_id", "tenant_id", "tracking"]);

  // The choice holds on the next page without asking again, and the footer link is there to change it.
  await page.goto(`${HOST}/consent-2.html`);
  const link = page.getByRole("link", { name: "Privacy choices" });
  await expect(link).toBeVisible();
  await expect(banner).not.toHaveAttribute("open", "");
  await link.focus();
  await page.keyboard.press("Enter");
  await expect(banner.getByRole("heading", { name: "Your privacy choices" })).toBeFocused();
  await expect(banner.getByRole("switch", { name: "Website tracking" })).toBeChecked();
  await expect(banner.getByRole("switch", { name: "Cookies" })).not.toBeChecked();
  await page.keyboard.press("Escape"); // closes without changing anything; focus goes back to the link
  await expect(banner).not.toHaveAttribute("open", "");
  await expect(link).toBeFocused();
  expect(await db("SELECT 1 FROM consent_log")).toHaveLength(1);

  // "Necessary only" withdraws both: only the record of the choice itself stays in the browser.
  await link.click();
  await banner.getByRole("button", { name: "Necessary only" }).click();
  await page.goto(`${HOST}/consent.html`);
  await expect(page.locator("pulse-enquiry")).toHaveAttribute("data-state", "widget");
  expect(await pulseKeys()).toEqual([`pulse:consent:${SITE_KEY}`]);
  await expect.poll(async () => (await db("SELECT 1 FROM consent_log")).length).toBe(2);

  // "Accept both" turns both on, and only now does the widget remember the visit.
  await page.getByRole("link", { name: "Privacy choices" }).click();
  await banner.getByRole("button", { name: "Accept both" }).click();
  await expect(banner).toHaveAttribute("data-cookies", "true");
  await page.goto(`${HOST}/consent-2.html`);
  await page.goto(`${HOST}/consent.html`);
  await expect(page.locator("pulse-enquiry")).toHaveAttribute("data-state", "widget");
  await expect.poll(pulseKeys).toContain("pulse:journey");
  await expect.poll(async () => db("SELECT action, cookies, tracking FROM consent_log ORDER BY created_at")).toEqual([
    { action: "custom", cookies: false, tracking: true },
    { action: "necessary", cookies: false, tracking: false },
    { action: "all", cookies: true, tracking: true },
  ]);
  await context.close();

  // Reduced motion: the banner neither animates in nor transitions.
  for (const reducedMotion of ["reduce", "no-preference"] as const) {
    const ctx = await browser.newContext({ ...(await mobileOpts(info.project.name)), reducedMotion });
    const p = await ctx.newPage();
    await p.goto(`${HOST}/consent.html`);
    await expect(p.locator("pulse-consent").getByRole("heading", { name: "Your privacy choices" })).toBeVisible();
    const motion = await p.locator("pulse-consent").evaluate((host) => ({
      animation: getComputedStyle(host.shadowRoot!.querySelector(".banner")!).animationName,
      transition: getComputedStyle(host.shadowRoot!.querySelector("button")!).transitionDuration,
    }));
    if (reducedMotion === "reduce") expect(motion).toEqual({ animation: "none", transition: "0s" });
    else expect(motion.animation).toBe("rise");
    await ctx.close();
  }
});
