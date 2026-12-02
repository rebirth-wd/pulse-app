/**
 * Config-driven dashboards E2E (D67): the real SPA against the real Worker and Postgres as pulse_app. The website
 * is the E2E host site, which serves e2e/site/pulse.config.json; Pulse reads it from there, as it would in
 * production. The public data is read the way a website's build would read it.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { connect } from "@rebirth-wd/db";
import { provisionSite } from "@rebirth-wd/db/admin";
import { importPKCS8, SignJWT } from "jose";
import pg from "pg";
import { API, DASHBOARD, E2E_CLERK_HOST, E2E_OPERATOR, e2eDbUrl, HOST, MOCK, PUBLISH_SITE_KEY } from "./env";

const ORG = "org_e2e_siteconfig";
/** One site key per test: the API caches a site's public data for five minutes, by key. */
let KEY = "";
let n = 0;
const IMG = `${HOST.replace("http:", "https:")}/photo.jpg`; // never loaded by the tests' assertions; only its address matters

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
    .setSubject("user_e2e_siteconfig")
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
/** What the website's build would fetch. Cached for five minutes, so each test reads it once. */
async function siteData() {
  const res = await fetch(`${API}/v1/site-data?key=${KEY}`);
  return { status: res.status, body: (await res.json()) as { slots: Record<string, unknown>; collections: Record<string, { values: Record<string, unknown> }[]> } };
}
/** The website's deploy says "read my config again". */
const refresh = () => fetch(`${API}/v1/site-config/refresh?key=${KEY}`, { method: "POST" });
async function tenant() {
  const owner = await connect(e2eDbUrl("owner"));
  try {
    const ids = await provisionSite(owner, {
      tenant: { name: "Corner Cafe", notifyEmail: "owner@cornercafe.example", clerkOrgId: ORG },
      site: { key: KEY, name: "Corner Cafe", allowedOrigins: [HOST], privacyUrl: `${HOST}/privacy/`, consentText: "I agree.", formConfig: { projects: [{ value: "catering", label: "Catering" }], budgets: [], timings: [] } },
    });
    // Site plan: analytics, the enquiry tracker and site content.
    await owner.query("UPDATE subscriptions SET plan = 'site', source = 'stripe', status = 'active' WHERE tenant_id = $1", [ids.tenantId]);
    return ids;
  } finally {
    await owner.end();
  }
}

test.beforeEach(async () => {
  KEY = `pk_e2e_siteconfig_${Date.now().toString(36)}_${++n}`;
  await db("DELETE FROM tenants WHERE clerk_org_id = $1", [ORG]);
});
test.afterAll(async () => {
  await db("DELETE FROM tenants WHERE clerk_org_id = $1", [ORG]);
});

test("before the website describes itself the dashboard is as it was; after, it shows the screens the site asks for", async ({ page }) => {
  await tenant();
  await signIn(page);
  await page.goto(`${DASHBOARD}/content`);
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link")).toHaveText(["Leads", "Analytics", "Content", "Settings", "Plan"]);
  // No config yet: the fixed gallery, products and blog editor.
  await expect(page.getByRole("button", { name: "Gallery" })).toBeVisible();

  const res = await refresh();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ status: "synced", version: 1, collections: 4, slots: 5, features: ["analytics", "bookings"] });

  await page.reload();
  // The site uses analytics and content, not the enquiry tracker: Leads and Settings go, though the plan has them.
  await expect(nav.getByRole("link")).toHaveText(["Analytics", "Content", "Plan"]);
  await expect(page.getByRole("group", { name: "What to edit" }).getByRole("button")).toHaveText(["Menu", "News", "Blog", "Gallery", "Site details"]);
  await expect(page.getByText("Nothing here yet. Add your first menu item")).toBeVisible();
  await axe(page);
  await noSideScroll(page);

  await page.getByText("How this page is set up").click();
  const uses = page.getByRole("list", { name: "What this website uses" });
  await expect(uses.getByRole("listitem")).toHaveText(["Website analytics", "Site content", "Bookings: planned, not available yet"]);

  // A page the site does not use explains itself; the front door opens on the first page it does use.
  await page.goto(`${DASHBOARD}/settings`);
  await expect(page.getByRole("heading", { name: "Settings isn't part of your website" })).toBeVisible();
  await page.goto(`${DASHBOARD}/`);
  await expect(page).toHaveURL(`${DASHBOARD}/analytics`);
});

test("a menu item goes from the form the site declared to the website's data, then is reordered, edited and deleted", async ({ page }) => {
  await tenant();
  expect((await refresh()).status).toBe(200);
  await signIn(page);
  await page.goto(`${DASHBOARD}/content`);

  await page.getByRole("button", { name: "Add a menu item" }).click();
  await expect(page.getByRole("heading", { name: "New menu item" })).toBeVisible();
  // The form is the site's own fields, by type.
  await expect(page.getByLabel("Name")).toBeVisible();
  await expect(page.getByLabel("Section")).toBeVisible();
  await expect(page.getByLabel("Price (optional)")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Vegan" })).toBeVisible();
  await axe(page);

  await page.getByLabel("Price (optional)").fill("cheap");
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Enter a price like 45 or 45.50, or leave it empty.")).toBeVisible();
  await page.getByLabel("Price (optional)").fill("5.5");
  await page.getByLabel("Image web address").fill(IMG);
  await page.getByRole("button", { name: "Publish" }).click();
  // The API's rules come back on the right fields.
  await expect(page.getByText("Add name.")).toBeVisible();
  await expect(page.getByText("Add section.")).toBeVisible();
  await expect(page.getByText("Describe the image in a few words, for people who can't see it.")).toBeVisible();
  await expect(page.getByLabel("Name")).toHaveAttribute("aria-invalid", "true");
  await axe(page);
  await noSideScroll(page);

  await page.getByLabel("Name").fill("Flat white");
  await page.getByLabel("Section").selectOption("coffee");
  await page.getByLabel("Describe the image").fill("A flat white on the counter");
  await page.getByRole("checkbox", { name: "Vegan" }).check();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Flat white is published" })).toBeVisible();
  const row = page.getByRole("listitem").filter({ hasText: "Flat white" });
  await expect(row.getByText("Published", { exact: true })).toBeVisible();
  await expect(row.getByText("$5.50")).toBeVisible();
  await expect(row.getByText("Coffee", { exact: true })).toBeVisible();
  expect(await db("SELECT collection, status, values FROM site_entries")).toEqual([
    { collection: "menu", status: "published", values: { name: "Flat white", section: "coffee", price: 550, photo: { url: IMG, alt: "A flat white on the counter" }, vegan: true } },
  ]);

  // A second item, kept as a draft, then moved above the first.
  await page.getByRole("button", { name: "Add a menu item" }).click();
  await page.getByLabel("Name").fill("Banana bread");
  await page.getByLabel("Section").selectOption("food");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.locator(".pulse-content__title")).toHaveText(["Flat white", "Banana bread"]);
  await page.getByRole("button", { name: "Move Banana bread up" }).click();
  await expect(page.locator(".pulse-content__title")).toHaveText(["Banana bread", "Flat white"]);
  await noSideScroll(page);

  // The website gets published items only, with no ids.
  const data = await siteData();
  expect(data.status).toBe(200);
  expect(data.body.collections.menu!.map((e) => e.values)).toEqual([{ name: "Flat white", section: "coffee", price: 550, photo: { url: IMG, alt: "A flat white on the counter" }, vegan: true }]);
  expect(data.body.collections.news).toEqual([]);
  expect(JSON.stringify(data.body)).not.toContain("Banana bread");

  await page.getByRole("button", { name: "Edit Flat white" }).click();
  await expect(page.getByLabel("Name")).toHaveValue("Flat white");
  await expect(page.getByLabel("Price (optional)")).toHaveValue("5.50");
  await expect(page.getByRole("checkbox", { name: "Vegan" })).toBeChecked();
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.locator(".pulse-content__title")).toHaveText(["Banana bread"]);
});

test("site details are the single values the site declared; a news post is listed newest first", async ({ page }) => {
  const ids = await tenant();
  expect((await refresh()).status).toBe(200);
  await db(
    `INSERT INTO site_entries (tenant_id, site_id, collection, values, status, position, published_at)
     VALUES ($1, $2, 'news', '{"title":"Winter hours"}', 'published', 1, now() - interval '2 days'),
            ($1, $2, 'news', '{"title":"New oven"}', 'published', 2, now() - interval '1 day')`,
    [ids.tenantId, ids.siteId],
  );
  await signIn(page, "member");
  await page.goto(`${DASHBOARD}/content?tab=news`);
  await expect(page.locator(".pulse-content__title")).toHaveText(["New oven", "Winter hours"]);
  // Newest-first collections have no move buttons.
  await expect(page.getByRole("button", { name: /^Move / })).toHaveCount(0);

  await page.getByRole("button", { name: "Site details" }).click();
  await expect(page.getByRole("heading", { name: "Site details" })).toBeVisible();
  await expect(page.getByText("One line per day.")).toBeVisible();
  await axe(page);
  await page.getByLabel("Opening hours (optional)").fill("Mon to Fri 6am to 2pm\nSat 7am to 12pm");
  await page.getByLabel("Banner message (optional)").fill("Closed Boxing Day");
  await page.getByRole("button", { name: "Save site details" }).click();
  await expect(page.getByText("Add phone.")).toBeVisible();
  await page.getByLabel("Phone", { exact: true }).fill("07 5550 1234");
  await page.getByRole("button", { name: "Save site details" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Site details saved" })).toBeVisible();
  await noSideScroll(page);

  const data = await siteData();
  expect(data.body.slots).toEqual({ hours: "Mon to Fri 6am to 2pm\nSat 7am to 12pm", phone: "07 5550 1234", banner: "Closed Boxing Day", opening: null, home_title: null });
  expect(data.body.collections.news!.map((e) => e.values.title)).toEqual(["New oven", "Winter hours"]);

  // A member edits content but cannot ask Pulse to read the website again.
  await page.getByText("How this page is set up").click();
  await expect(page.getByRole("button", { name: "Check the website again" })).toHaveCount(0);
});

test("opening times are set day by day, with a public holiday, under the site's own headings (D73)", async ({ page }) => {
  await tenant();
  expect((await refresh()).status).toBe(200);
  await signIn(page);
  await page.goto(`${DASHBOARD}/content?tab=details`);
  // The site's groups are headings, in its order, after the slots that have none.
  await expect(page.getByRole("heading", { level: 3 })).toHaveText(["Trading hours", "Search engines"]);
  await expect(page.getByText("What Google shows for each page.")).toBeVisible();
  await page.getByLabel("Phone", { exact: true }).fill("07 5550 1234");

  // Every day starts closed. Open Monday with the usual times, then Saturday for the morning.
  const hours = page.getByRole("group", { name: "Opening times (optional)" });
  await expect(hours.getByText("Closed", { exact: true })).toHaveCount(7);
  await hours.getByLabel("Monday", { exact: true }).check();
  await hours.getByLabel("Monday opens").fill("06:00");
  await hours.getByLabel("Monday closes").fill("14:00");
  await hours.getByLabel("Saturday", { exact: true }).check();
  await hours.getByLabel("Saturday opens").fill("07:00");
  // A closing time before the opening time is refused in plain words, and nothing is saved.
  await hours.getByLabel("Saturday closes").fill("06:30");
  await page.getByRole("button", { name: "Save site details" }).click();
  await expect(page.getByText("On Saturday the closing time must be after the opening time.")).toBeVisible();
  await hours.getByLabel("Saturday closes").fill("12:00");

  // Two special dates: one closed all day, one short day. They are stored in date order.
  await hours.getByRole("button", { name: "Add a date" }).click();
  await hours.getByLabel("Date 1", { exact: true }).fill("2026-12-25");
  await hours.getByLabel("What it is (optional)").fill("Christmas Day");
  await hours.getByRole("button", { name: "Add a date" }).click();
  await hours.getByLabel("Date 2", { exact: true }).fill("2026-12-24");
  await hours.getByLabel("Closed all day").nth(1).uncheck();
  await hours.getByLabel("Date 2 closes").fill("12:00");
  await page.getByLabel("Home page title (optional)").fill("Corner Cafe, open early");
  await axe(page);
  await noSideScroll(page);
  await page.getByRole("button", { name: "Save site details" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Site details saved" })).toBeVisible();
  // After saving, the form shows what was stored: the earlier date first.
  await expect(hours.getByLabel("Date 1", { exact: true })).toHaveValue("2026-12-24");

  const data = await siteData();
  expect(data.body.slots.opening).toEqual({
    week: { mon: { open: "06:00", close: "14:00" }, tue: null, wed: null, thu: null, fri: null, sat: { open: "07:00", close: "12:00" }, sun: null },
    exceptions: [
      { date: "2026-12-24", open: "09:00", close: "12:00" },
      { date: "2026-12-25", label: "Christmas Day" },
    ],
  });
  expect(data.body.slots.home_title).toBe("Corner Cafe, open early");

  // Removing a date and closing every day empties the field.
  await hours.getByRole("button", { name: "Remove date 1" }).click();
  await hours.getByRole("button", { name: "Remove date 1" }).click();
  await hours.getByLabel("Monday", { exact: true }).uncheck();
  await hours.getByLabel("Saturday", { exact: true }).uncheck();
  // The first save's message may still be showing, so wait for this save's own answer.
  const saved = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().endsWith("/slots"));
  await page.getByRole("button", { name: "Save site details" }).click();
  expect((await saved).status()).toBe(200);
  const rows = await db<{ values: Record<string, unknown> }>("SELECT jsonb_object_agg(key, value) AS values FROM site_slots WHERE key = 'opening'");
  expect(rows[0]?.values?.opening ?? null).toBeNull();
});

test("a blog post is written in the text editor and reaches the website as a clean document (D73)", async ({ page }) => {
  await tenant();
  expect((await refresh()).status).toBe(200);
  await signIn(page);
  await page.goto(`${DASHBOARD}/content?tab=blog`);
  await page.getByRole("button", { name: "Add a blog post" }).click();
  const editor = page.getByRole("textbox", { name: "Post" });
  await expect(editor).toBeVisible();
  await expect(page.getByRole("toolbar", { name: "Text formatting" })).toBeVisible();
  // No storage in E2E: no upload button, pictures go in by address.
  await expect(page.getByRole("button", { name: /Upload/ })).toHaveCount(0);
  await axe(page);

  // A post needs words: the API's rule comes back on the editor.
  await page.getByLabel("Title").fill("Our New Showroom!");
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Add post.")).toBeVisible();
  await expect(editor).toHaveAttribute("aria-invalid", "true");

  await editor.click();
  await page.getByRole("button", { name: "Heading", exact: true }).click();
  await page.keyboard.type("Come and see");
  await page.keyboard.press("Enter");
  await page.keyboard.type("We open in ");
  await page.getByRole("button", { name: "Bold" }).click();
  await expect(page.getByRole("button", { name: "Bold" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.type("March");
  await page.getByRole("button", { name: "Bold" }).click();
  await page.keyboard.type(". <script>alert(1)</script> ");

  // A link: an unsafe address is refused in the panel, a bare one gets https://.
  await page.getByRole("button", { name: "Link", exact: true }).click();
  await page.getByLabel("Where the link goes").fill("javascript:alert(1)");
  await page.getByRole("button", { name: "Add link" }).click();
  await expect(page.getByText("Enter a web address starting with https://")).toBeVisible();
  await axe(page);
  await page.getByLabel("Where the link goes").fill("example.com/visit");
  await page.getByRole("button", { name: "Add link" }).click();
  await expect(editor.getByRole("link", { name: "https://example.com/visit" })).toBeVisible();

  // A picture needs a description.
  await page.getByRole("button", { name: "Picture", exact: true }).click();
  await page.getByLabel("Picture web address").fill(IMG);
  await page.getByRole("button", { name: "Add picture" }).click();
  await expect(page.getByText("Describe the picture in a few words")).toBeVisible();
  await page.getByLabel("Describe the picture").fill("The new showroom");
  await page.getByRole("button", { name: "Add picture" }).click();
  await expect(editor.locator("img")).toHaveAttribute("alt", "The new showroom");
  await noSideScroll(page);

  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Our New Showroom! is published" })).toBeVisible();

  const data = await siteData();
  const post = data.body.collections.blog![0]!.values;
  // The address was made from the title; the text is a tree of plain parts, with the typed tag kept as text.
  expect(post).toMatchObject({ title: "Our New Showroom!", slug: "our-new-showroom", cover: null });
  expect(post.body).toEqual({
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Come and see" }] },
      {
        type: "paragraph",
        content: [
          { type: "text", text: "We open in " },
          { type: "text", text: "March", marks: [{ type: "bold" }] },
          { type: "text", text: ". <script>alert(1)</script> " },
          { type: "text", text: "https://example.com/visit", marks: [{ type: "link", attrs: { href: "https://example.com/visit" } }] },
        ],
      },
      { type: "image", attrs: { src: IMG, alt: "The new showroom" } },
    ],
  });

  // Editing opens the same document; the address stays when the title changes.
  await page.getByRole("button", { name: "Edit Our New Showroom!" }).click();
  await expect(page.getByRole("textbox", { name: "Post" }).getByRole("heading", { name: "Come and see" })).toBeVisible();
  await expect(page.getByLabel("Page address (optional)")).toHaveValue("our-new-showroom");
  await page.getByLabel("Title").fill("Showroom now open");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Showroom now open is published" })).toBeVisible();
  expect(await db("SELECT values->>'slug' AS slug, values->>'title' AS title FROM site_entries")).toEqual([{ slug: "our-new-showroom", title: "Showroom now open" }]);
});

test("the text editor fits a phone and a gallery photo can carry a before photo (D73)", async ({ page }) => {
  await tenant();
  expect((await refresh()).status).toBe(200);
  await signIn(page);
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto(`${DASHBOARD}/content?tab=blog&edit=new`);
  await expect(page.getByRole("textbox", { name: "Post" })).toBeVisible();
  await page.getByRole("button", { name: "Picture", exact: true }).click();
  await noSideScroll(page);
  await axe(page);

  await page.goto(`${DASHBOARD}/content?tab=gallery&edit=new`);
  await page.getByLabel("Caption").fill("Hamptons kitchen");
  const after = page.getByRole("group", { name: "Photo", exact: true });
  const before = page.getByRole("group", { name: "Before photo (optional)" });
  await expect(before.getByText("Add one to show a before and after.")).toBeVisible();
  await after.getByLabel("Image web address").fill(IMG);
  await after.getByLabel("Describe the image").fill("The finished kitchen");
  await before.getByLabel("Image web address").fill(IMG.replace("photo", "before"));
  await before.getByLabel("Describe the image").fill("The kitchen before work began");
  await noSideScroll(page);
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Hamptons kitchen is published" })).toBeVisible();
  const data = await siteData();
  expect(data.body.collections.gallery!.map((e) => e.values)).toEqual([
    { caption: "Hamptons kitchen", after: { url: IMG, alt: "The finished kitchen" }, before: { url: IMG.replace("photo", "before"), alt: "The kitchen before work began" } },
  ]);
});

test("an admin can ask Pulse to read the website again", async ({ page }) => {
  const ids = await tenant();
  // An older, smaller config is stored: the page shows one collection until the website is read again.
  await db("INSERT INTO site_configs (tenant_id, site_id, config, synced_at) VALUES ($1, $2, $3, now())", [
    ids.tenantId,
    ids.siteId,
    JSON.stringify({ version: 1, features: ["analytics"], collections: [{ key: "news", label: { one: "News post", many: "News" }, order: "newest", fields: [{ key: "title", label: "Title", type: "text", required: true }] }], slots: [] }),
  ]);
  await signIn(page);
  await page.goto(`${DASHBOARD}/content`);
  await expect(page.getByRole("group", { name: "What to edit" })).toHaveCount(0); // one tab needs no tab bar
  await expect(page.getByText("Nothing here yet. Add your first news post")).toBeVisible();
  await page.getByText("How this page is set up").click();
  await page.getByRole("button", { name: "Check the website again" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Pulse has read the website's setup again" })).toBeVisible();
  await expect(page.getByRole("group", { name: "What to edit" }).getByRole("button")).toHaveText(["Menu", "News", "Blog", "Gallery", "Site details"]);
});

test("Publish now shows only where it is set up, and starts that website's own rebuild", async ({ page }) => {
  // This site has no publish target: no button, and the page says changes take a few hours.
  await tenant();
  await refresh();
  await signIn(page, "member");
  await page.goto(`${DASHBOARD}/content`);
  await expect(page.getByText("Changes reach the website within a few hours of being published.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish now" })).toHaveCount(0);

  // The same business on the site key that has a target.
  await db("DELETE FROM tenants WHERE clerk_org_id = $1", [ORG]);
  KEY = PUBLISH_SITE_KEY;
  await tenant();
  await refresh();
  await fetch(`${MOCK}/sent`, { method: "DELETE" });
  await page.reload();
  await page.getByRole("button", { name: "Publish now" }).click();
  await expect(page.getByRole("status").filter({ hasText: "The website is being updated" })).toBeVisible();
  const started = ((await (await fetch(`${MOCK}/sent`)).json()) as Array<{ kind: string; repo?: string; workflow?: string; auth?: string; body?: unknown }>).filter((s) => s.kind === "publish");
  expect(started).toEqual([{ kind: "publish", auth: "Bearer e2e-publish-token", repo: "e2e/corner-cafe-site", workflow: "deploy.yml", body: { ref: "main" } }]);
  await axe(page);
  await noSideScroll(page);
});

test("the operator sees what a business's website declared and can have Pulse read it again", async ({ browser }) => {
  const ids = await tenant();
  const ctx = await browser.newContext();
  const key = await importPKCS8(process.env.PULSE_E2E_SIGNING_KEY!, "RS256");
  const t = await new SignJWT({ azp: DASHBOARD, sid: "sess_e2e", v: 2, o: { id: "org_e2e_other", rol: "admin", slg: "org_e2e_other" } }).setProtectedHeader({ alg: "RS256" }).setSubject(E2E_OPERATOR).setIssuer(`https://${E2E_CLERK_HOST}`).setIssuedAt().setExpirationTime("10m").sign(key);
  await ctx.addInitScript((v) => localStorage.setItem("pulse:test-token", v), t);
  const page = await ctx.newPage();
  await page.goto(`${DASHBOARD}/operator`);
  const row = page.locator(`[data-tenant-id="${ids.tenantId}"]`);
  await row.getByRole("button", { name: "Website setup of Corner Cafe" }).click();
  const panel = row.getByTestId("website-panel");
  await expect(panel.getByText("This website has not described itself yet")).toBeVisible();
  await expect(panel.getByText("Publish now is off.")).toBeVisible();

  await panel.getByRole("button", { name: "Check the website again for Corner Cafe" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Pulse has read Corner Cafe again" })).toBeVisible();
  await expect(panel.getByText("Lists the owner edits")).toBeVisible();
  await expect(panel.locator("dd").first()).toContainText("Menu (");
  await expect(panel.locator("dd").nth(1)).toContainText("Opening hours");
  await expect(panel.locator("dd").nth(2)).toHaveText("Website analytics, Site content, Bookings (planned add-on)");
  await axe(page);
  await noSideScroll(page);
  await ctx.close();
});
