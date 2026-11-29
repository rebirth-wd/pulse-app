/**
 * Site content E2E (D38): the real SPA against the real Worker and Postgres as pulse_app. No R2 bucket is bound
 * in E2E, so images are added by address here; uploads are covered by the API tests with an in-memory bucket.
 * The public feed is read the way a website would read it.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { connect } from "@rebirth-wd/db";
import { provisionSite } from "@rebirth-wd/db/admin";
import { importPKCS8, SignJWT } from "jose";
import pg from "pg";
import { API, DASHBOARD, E2E_CLERK_HOST, e2eDbUrl, HOST } from "./env";

const ORG = "org_e2e_content";
const KEY = "pk_e2e_content_0001";
const LOCKED_KEY = "pk_e2e_content_0002";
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
async function signIn(page: Page) {
  const key = await importPKCS8(process.env.PULSE_E2E_SIGNING_KEY!, "RS256");
  const t = await new SignJWT({ azp: DASHBOARD, sid: "sess_e2e", v: 2, o: { id: ORG, rol: "admin", slg: ORG } })
    .setProtectedHeader({ alg: "RS256" })
    .setSubject("user_e2e_content")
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
/** The public feed, as a website's build would fetch it. A fresh `kind` per call avoids the 5-minute cache. */
async function feed(kind: string) {
  const res = await fetch(`${API}/v1/content?key=${KEY}&kind=${kind}`);
  return { status: res.status, body: (await res.json()) as { items?: { title: string; slug: string; priceCents: number | null; imageAlt: string }[]; error?: string } };
}
async function tenant(plan: "site" | "leads", key = KEY) {
  const owner = await connect(e2eDbUrl("owner"));
  try {
    const ids = await provisionSite(owner, {
      tenant: { name: "Corner Cafe", notifyEmail: "owner@cornercafe.example", clerkOrgId: ORG },
      site: { key, name: "Corner Cafe", allowedOrigins: [HOST], privacyUrl: `${HOST}/privacy/`, consentText: "I agree.", formConfig: { projects: [{ value: "catering", label: "Catering" }], budgets: [], timings: [] } },
    });
    await owner.query("UPDATE subscriptions SET plan = $2, source = 'stripe', status = 'active' WHERE tenant_id = $1", [ids.tenantId, plan]);
    return ids.tenantId;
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

test("a product goes from draft to published to the website's feed, then is edited and deleted", async ({ page }) => {
  await tenant("site");
  await signIn(page);
  await page.goto(`${DASHBOARD}/content?kind=product`);
  await expect(page.getByRole("heading", { level: 1, name: "Content" })).toBeVisible();
  await expect(page.getByText("No products yet.")).toBeVisible();
  await axe(page);

  await page.getByRole("button", { name: "Add a product" }).click();
  await expect(page.getByRole("heading", { name: "New product" })).toBeVisible();
  // No bucket in E2E: no upload button, images go in by address.
  await expect(page.getByRole("button", { name: /Upload/ })).toHaveCount(0);
  await page.getByLabel("Title").fill("House Blend 250g");
  await page.getByLabel("Image web address").fill(IMG);
  await page.getByLabel("Price in dollars (optional)").fill("18.5");
  await page.getByRole("button", { name: "Save draft" }).click();
  // The API's rule comes back on the right field: an image needs a description.
  await expect(page.getByText("Describe the image in a few words, for people who can't see it.")).toBeVisible();
  await expect(page.getByLabel("Describe the image")).toHaveAttribute("aria-invalid", "true");
  await axe(page);
  await noSideScroll(page);
  await page.getByLabel("Describe the image").fill("A bag of coffee beans");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Draft saved" })).toBeVisible();

  const row = page.getByRole("listitem").filter({ hasText: "House Blend 250g" });
  await expect(row.getByText("Draft", { exact: true })).toBeVisible();
  await expect(row.getByText("$18.50")).toBeVisible();
  expect((await feed("product")).body.items).toEqual([]); // a draft is not on the website

  await row.getByRole("button", { name: "Publish House Blend 250g" }).click();
  await expect(row.getByText("Published", { exact: true })).toBeVisible();
  const [live] = await db<{ status: string; slug: string; price_cents: number }>("SELECT status, slug, price_cents FROM content_items");
  expect(live).toEqual({ status: "published", slug: "house-blend-250g", price_cents: 1850 });

  await row.getByRole("button", { name: "Edit House Blend 250g" }).click();
  await expect(page).toHaveURL(/edit=/);
  await page.getByLabel("Title").fill("House Blend 500g");
  await page.getByLabel("Price in dollars (optional)").fill("abc");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Enter a price like 45 or 45.50, or leave it empty.")).toBeVisible();
  await page.getByLabel("Price in dollars (optional)").fill("32");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "House Blend 500g" }).getByText("$32")).toBeVisible();
  await noSideScroll(page);

  await page.getByRole("button", { name: "Edit House Blend 500g" }).click();
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("No products yet.")).toBeVisible();
  expect(await db("SELECT 1 FROM content_items")).toEqual([]);
});

test("gallery photos keep the order set here, and the website's feed shows published ones in that order", async ({ page }) => {
  const tenantId = await tenant("site");
  await db(
    `INSERT INTO content_items (tenant_id, kind, slug, title, image_url, image_alt, status, position, published_at)
     VALUES ($1,'gallery','one','Front counter',$2,'The front counter','published',1,now()),
            ($1,'gallery','two','Courtyard',$2,'The courtyard','published',2,now()),
            ($1,'gallery','three','New oven',$2,'The new oven','draft',3,null)`,
    [tenantId, IMG],
  );
  await signIn(page);
  await page.goto(`${DASHBOARD}/content`);
  const titles = page.locator(".pulse-content__title");
  await expect(titles).toHaveText(["Front counter", "Courtyard", "New oven"]);
  await expect(page.getByRole("button", { name: "Move Front counter up" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Move New oven down" })).toBeDisabled();
  await page.getByRole("button", { name: "Move Courtyard up" }).click();
  await expect(titles).toHaveText(["Courtyard", "Front counter", "New oven"]);
  await axe(page);
  await noSideScroll(page);

  const { status, body } = await feed("gallery");
  expect(status).toBe(200);
  expect(body.items?.map((i) => i.title)).toEqual(["Courtyard", "Front counter"]); // the draft is not served
  expect(body.items?.[0]).toMatchObject({ slug: "two", imageAlt: "The courtyard", priceCents: null });

  // The feed address is shown for whoever builds the website.
  await page.getByText("For your web developer: how the website reads this").click();
  await expect(page.getByText(`${API}/v1/content?key=${KEY}&kind=gallery`)).toBeVisible();
});

test("a blog post is written and published in one go", async ({ page }) => {
  await tenant("site");
  await signIn(page);
  await page.goto(`${DASHBOARD}/content?kind=post`);
  await page.getByRole("button", { name: "Write a post" }).click();
  await page.getByLabel("Title").fill("Summer opening hours");
  await page.getByLabel("Post", { exact: true }).fill("We open at **7am** from December.\n\nSee you soon.");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Summer opening hours is on your website" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Summer opening hours" }).getByText("Published", { exact: true })).toBeVisible();
  // Posts have no order buttons: newest first.
  await expect(page.getByRole("button", { name: /^Move / })).toHaveCount(0);
  const { body } = await feed("post");
  expect(body.items?.map((i) => i.slug)).toEqual(["summer-opening-hours"]);
});

test("on a plan without site content the page offers the Site plan and the feed is closed", async ({ page }) => {
  // Its own site key: the feed is cached for 5 minutes per key and kind, and earlier tests filled KEY's.
  await tenant("leads", LOCKED_KEY);
  await signIn(page);
  await page.goto(`${DASHBOARD}/content`);
  await expect(page.getByRole("heading", { name: "Content isn't part of your plan" })).toBeVisible();
  await expect(page.getByText("Site content comes with the Site plan and above.")).toBeVisible();
  expect((await fetch(`${API}/v1/content?key=${LOCKED_KEY}&kind=gallery`)).status).toBe(402);
});
