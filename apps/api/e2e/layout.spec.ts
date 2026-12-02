/**
 * List-card layout: the cards in the leads list, the sales pitches view and the operator's lists must give
 * their text the room, with the buttons beside it or underneath. Before this the card was capped at 40
 * characters wide and the buttons took the row, so the text wrapped at one word per line (Safari and Chrome).
 * Runs in Chromium and WebKit (playwright.config.ts) at a wide screen, two in-between widths and a phone.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { importPKCS8, SignJWT } from "jose";
import pg from "pg";
import { CLERK_ORG, DASHBOARD, E2E_CLERK_HOST, E2E_OPERATOR, e2eDbUrl, SITE_KEY } from "./env";

const WIDTHS = [1440, 1024, 800, 390];
const PENDING_ORG = "org_e2e_layout";

async function db<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: e2eDbUrl("owner") });
  await c.connect();
  try {
    return (await c.query(sql, values)).rows as T[];
  } finally {
    await c.end();
  }
}

async function operatorPage(browser: Browser, width: number): Promise<Page> {
  const key = await importPKCS8(process.env.PULSE_E2E_SIGNING_KEY!, "RS256");
  const t = await new SignJWT({ azp: DASHBOARD, sid: "sess_e2e", v: 2, o: { id: CLERK_ORG, rol: "admin", slg: CLERK_ORG } })
    .setProtectedHeader({ alg: "RS256" })
    .setSubject(E2E_OPERATOR)
    .setIssuer(`https://${E2E_CLERK_HOST}`)
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(key);
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  await ctx.addInitScript((v) => localStorage.setItem("pulse:test-token", v), t);
  return ctx.newPage();
}

async function cleanUp() {
  await db("DELETE FROM link_requests WHERE org_id = $1", [PENDING_ORG]);
  await db("DELETE FROM problem_reports");
}

test.beforeAll(async () => {
  await cleanUp();
  await db("DELETE FROM enquiries");
  // A lead with every fact filled in and no phone: the card with the most text and the most buttons.
  await db(
    `INSERT INTO enquiries (tenant_id, site_id, project, project_label, name, email, suburb, budget, timing, status, estimate_min, estimate_max, consent_text, consented_at, created_at)
     SELECT tenant_id, site_id, 'kitchen', 'Kitchen', n.name, 'layout@lead.example', 'Bulimba', '$80k to $120k', 'In 1 to 3 months', n.status, 45000, 120000, 'I agree.', now(), now() - interval '30 hours'
     FROM site_keys, (VALUES ('Layout Test Lead', 'new'), ('Layout Sales Pitch', 'sales')) AS n(name, status) WHERE key = $1`,
    [SITE_KEY],
  );
  await db("INSERT INTO link_requests (org_id, user_id, org_name) VALUES ($1, 'user_e2e_layout', 'Layout Waiting Business')", [PENDING_ORG]);
  await db("INSERT INTO problem_reports (tenant_id, user_id, page, message) SELECT tenant_id, 'user_e2e_staff', '/settings', 'The save button does nothing.' FROM site_keys WHERE key = $1", [SITE_KEY]);
});
test.afterAll(async () => {
  await cleanUp();
  await db("DELETE FROM enquiries");
});

interface Measured {
  title: string;
  /** Lines the title takes. */
  titleLines: number;
  /** Width of the text beside the avatar. */
  textWidth: number;
  cardWidth: number;
  listWidth: number;
}

/** Measure every card in the lists on the page. `titles` is the selector of a card's title inside `cards`. */
function measure(page: Page, cards: string, titles: string): Promise<Measured[]> {
  return page.evaluate(
    ([cardSel, titleSel]) =>
      [...document.querySelectorAll<HTMLElement>(cardSel!)].map((card) => {
        const title = card.querySelector<HTMLElement>(titleSel!)!;
        const range = document.createRange();
        range.selectNodeContents(title);
        const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
        return {
          title: title.textContent ?? "",
          titleLines: tops.size,
          textWidth: (title.closest(`${cardSel} > *`) ?? title).getBoundingClientRect().width,
          // offsetWidth, not the bounding box: the selected lead card is scaled up a touch.
          cardWidth: card.offsetWidth,
          listWidth: card.parentElement!.clientWidth,
        };
      }),
    [cards, titles],
  );
}

function check(cards: Measured[], width: number, expected: string[]) {
  expect(cards.map((c) => c.title)).toEqual(expect.arrayContaining(expected));
  for (const c of cards) {
    const where = `"${c.title}" at ${width}px`;
    expect(c.titleLines, `${where}: the title is on one line`).toBe(1);
    expect(c.cardWidth, `${where}: the card is as wide as its list`).toBeGreaterThanOrEqual(c.listWidth - 1);
    expect(c.textWidth, `${where}: the text has room`).toBeGreaterThanOrEqual(width >= 1440 ? 400 : 200);
  }
}

for (const width of WIDTHS) {
  test(`list cards give the text room at ${width}px`, async ({ browser }) => {
    const page = await operatorPage(browser, width);

    await page.goto(DASHBOARD);
    await expect(page.getByRole("button", { name: "Layout Test Lead", exact: true })).toBeVisible();
    await document_fonts(page);
    check(await measure(page, ".ds-lead", ".ds-lead__name"), width, ["Layout Test Lead"]);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/leads-${width}.png` });

    await page.goto(`${DASHBOARD}/?view=sales`);
    await expect(page.getByRole("button", { name: "Layout Sales Pitch", exact: true })).toBeVisible();
    check(await measure(page, ".ds-lead", ".ds-lead__name"), width, ["Layout Sales Pitch"]);

    await page.goto(`${DASHBOARD}/operator`);
    await expect(page.locator("[data-tenant-id]").first()).toBeVisible();
    await expect(page.locator("[data-problem-report]")).toBeVisible();
    await document_fonts(page);
    // Businesses and "Waiting to be linked".
    check(await measure(page, ".ds-lead", ".ds-lead__name"), width, ["Layout Waiting Business"]);
    // Problem reports.
    check(await measure(page, "[data-problem-report]", "strong"), width, []);


    // The Plan and Features panels open inside a business's card and need the same room.
    const tenantId = (await db<{ tenant_id: string }>("SELECT tenant_id FROM site_keys WHERE key = $1", [SITE_KEY]))[0]!.tenant_id;
    const business = page.locator(`[data-tenant-id="${tenantId}"]`);
    for (const [button, panel, heading] of [
      [/^Plan/, ".pulse-plan-editor", "label, legend"],
      [/^Features/, ".pulse-features", "legend"],
    ] as const) {
      await business.getByRole("button", { name: button }).click();
      await expect(business.locator(`${panel} ${heading}`).first()).toBeVisible();
      if (process.env.SHOTS) await business.screenshot({ path: `${process.env.SHOTS}/${panel.slice(1)}-${width}.png` });
      const [box] = await measure(page, `[data-tenant-id="${tenantId}"] ${panel}`, heading);
      // Inside a card on a phone a heading with the business's name in it may run to a second line.
      expect(box!.titleLines, `${panel} heading at ${width}px is not wrapped word by word`).toBeLessThanOrEqual(width < 600 ? 2 : 1);
      expect(box!.cardWidth, `${panel} at ${width}px has room`).toBeGreaterThanOrEqual(width >= 1440 ? 400 : 200);
    }

    // Nothing may widen the page either.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.context().close();
  });
}

/** Wait for the web fonts, so the widths measured are the ones a person sees. */
function document_fonts(page: Page) {
  return page.evaluate(() => document.fonts.ready.then(() => undefined));
}
