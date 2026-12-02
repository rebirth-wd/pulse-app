/**
 * Dashboard E2E (Phase 6): the real SPA (vite preview, E2E auth adapter) against the real Worker
 * (wrangler dev) and Postgres as pulse_app. Clerk is replaced by a throwaway RSA key the local API trusts,
 * so tokens here exercise the same verification path (signature, issuer, azp, org) as production.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { importPKCS8, SignJWT } from "jose";
import pg from "pg";
import { API, CLERK_ORG, DASHBOARD, E2E_CLERK_HOST, e2eDbUrl, OTHER_ORG, SITE_KEY } from "./env";

async function db<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: e2eDbUrl("owner") });
  await c.connect();
  try {
    return (await c.query(sql, values)).rows as T[];
  } finally {
    await c.end();
  }
}

async function token(org: string | null, role: "admin" | "member" = "admin"): Promise<string> {
  const key = await importPKCS8(process.env.PULSE_E2E_SIGNING_KEY!, "RS256");
  const claims: Record<string, unknown> = { azp: DASHBOARD, sid: "sess_e2e", v: 2 };
  if (org) claims.o = { id: org, rol: role, slg: org };
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256" })
    .setSubject("user_e2e_amy")
    .setIssuer(`https://${E2E_CLERK_HOST}`)
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(key);
}

async function signIn(page: Page, org: string | null = CLERK_ORG, role: "admin" | "member" = "admin") {
  const t = await token(org, role);
  await page.addInitScript((v) => localStorage.setItem("pulse:test-token", v), t);
}

/** Phones: nothing may widen the page (WCAG 1.4.10 reflow). */
async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

async function axe(page: Page, include?: string) {
  let b = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]);
  if (include) b = b.include(include);
  const r = await b.analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

const ids = async () => {
  const [site] = await db<{ tenant_id: string; site_id: string }>("SELECT tenant_id, site_id FROM site_keys WHERE key = $1", [SITE_KEY]);
  const [other] = await db<{ tenant_id: string; site_id: string }>("SELECT tenant_id, site_id FROM site_keys WHERE key = 'pk_e2e_other_0001'");
  return { site: site!, other: other! };
};

async function seed() {
  await db("DELETE FROM enquiries");
  const { site, other } = await ids();
  const ins = (t: { tenant_id: string; site_id: string }, name: string, extra: { suburb: string; phone?: string; status?: string; hoursAgo?: number; min?: number; max?: number }) =>
    db<{ id: string }>(
      `INSERT INTO enquiries (tenant_id, site_id, project, project_label, name, email, phone, suburb, status, estimate_min, estimate_max, consent_text, consented_at, created_at, journey, message)
       VALUES ($1,$2,'kitchen','Kitchen',$3,$4,$5,$6,$7,$8,$9,'I agree to Calder + Vale using my details.',now(),now() - make_interval(hours => $10),
               '{"landing":"/","referrer":"https://www.google.com/","device":"mobile","pages":[{"path":"/","at":1},{"path":"/get-a-price/","at":2}]}', 'Galley kitchen, keen on stone benchtops.')
       RETURNING id`,
      [t.tenant_id, t.site_id, name, `${name.split(" ")[0]!.toLowerCase()}@lead.example`, extra.phone ?? null, extra.suburb, extra.status ?? "new", extra.min ?? 35000, extra.max ?? 90000, extra.hoursAgo ?? 1],
    ).then((r) => r[0]!.id);
  return {
    olive: await ins(site, "Olive Overdue", { suburb: "Ascot", hoursAgo: 30, phone: "07 5550 1234" }),
    priya: await ins(site, "Priya Patel", { suburb: "Bulimba", hoursAgo: 2 }),
    quinn: await ins(site, "Quinn Quoted", { suburb: "New Farm", status: "quoted", hoursAgo: 5 }),
    other: await ins(other, "Secret Other-Tenant Lead", { suburb: "Bulimba", hoursAgo: 1 }),
  };
}

let leads: Awaited<ReturnType<typeof seed>>;
test.beforeEach(async () => {
  leads = await seed();
});

const card = (page: Page, name: string) => page.locator(".ds-lead", { has: page.getByRole("button", { name, exact: true }) });

test("signed out: shows sign-in and no data", async ({ page }) => {
  await page.goto(DASHBOARD);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByText("Olive Overdue")).toHaveCount(0);
  await expectCentred(page);
});

test("signed in without a business: the choose step is centred too", async ({ page }) => {
  await signIn(page, null);
  await page.goto(DASHBOARD);
  await expectCentred(page);
});

/** The auth screen's content (logo to last control) sits in the middle of the viewport, phones and desktops. */
async function expectCentred(page: Page, opts: { mayOverflow?: boolean } = {}) {
  const vp = page.viewportSize()!;
  const { top, bottom, left, right, mainHeight } = await page.locator("main").evaluate((main) => {
    const kids = [...main.children].map((k) => k.getBoundingClientRect());
    return {
      top: Math.min(...kids.map((r) => r.top)),
      bottom: Math.max(...kids.map((r) => r.bottom)),
      left: Math.min(...kids.map((r) => r.left)),
      right: Math.max(...kids.map((r) => r.right)),
      mainHeight: main.getBoundingClientRect().height,
    };
  });
  expect(mainHeight).toBeGreaterThanOrEqual(vp.height - 1);
  if (opts.mayOverflow && bottom > vp.height) {
    // Taller than the screen: it must start at the top and scroll, with nothing cut off above or below.
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top).toBeLessThan(120);
    expect(mainHeight).toBeGreaterThanOrEqual(bottom);
  } else {
    expect(Math.abs(top - (vp.height - bottom))).toBeLessThan(4);
  }
  expect(Math.abs(left - (vp.width - right))).toBeLessThan(4);
}

// D30 replaced the copy-the-code screen with one "Link this business" button; operator.spec covers pressing it.
test("an org that is not linked to Pulse sees how to connect it", async ({ page }) => {
  await signIn(page, "org_e2e_unlinked");
  await page.goto(DASHBOARD);
  await expect(page.getByRole("heading", { name: "Connect org_e2e_unlinked to Pulse" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Link this business" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Copy code" })).toHaveCount(0);
  await expect(page.locator(".ds-app-bar__tenant")).toHaveCount(0);
  // This screen gained the "Start free" card (D35) and no longer fits one screen, so the vertical check here
  // is "starts at the top, scrolls, nothing clipped". It is still centred side to side.
  await expectCentred(page, { mayOverflow: true });
  await axe(page);
});

test("inbox: own leads only, Today tiles, overdue flag, accessible", async ({ page }) => {
  await signIn(page);
  await page.goto(DASHBOARD);
  await expect(page.locator(".ds-app-bar__tenant")).toHaveText("Calder + Vale");
  await expect(page.locator(".ds-lead")).toHaveCount(3);
  await expect(page.getByText("Secret Other-Tenant Lead")).toHaveCount(0);
  const kpis = page.locator(".ds-kpi");
  await expect(kpis.nth(0)).toContainText("2New leads");
  await expect(kpis.nth(1)).toContainText("1Waiting over 24 h");
  await expect(kpis.nth(1)).toHaveClass(/ds-kpi--alert/);
  await expect(kpis.nth(2)).toContainText("$187,500");
  await expect(card(page, "Olive Overdue").getByText("Waiting over 24 h")).toBeVisible();
  await expect(card(page, "Olive Overdue").getByRole("link", { name: "Call Olive Overdue" })).toHaveAttribute("href", "tel:0755501234");
  await axe(page);
  await noSideScroll(page);

  // The other tenant's lead is not reachable by URL either.
  await page.goto(`${DASHBOARD}/?lead=${leads.other}`);
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Lead not found" })).toBeVisible();
});

test("keyboard triage: J/K move, C marks contacted, / searches into the URL", async ({ page, isMobile }) => {
  test.skip(isMobile, "keyboard shortcuts are a desktop feature");
  await signIn(page);
  await page.goto(DASHBOARD);
  await expect(page.locator(".ds-lead")).toHaveCount(3);
  // Newest first: Priya (2 h), Quinn (5 h), Olive (30 h).
  await page.keyboard.press("j");
  await expect(card(page, "Quinn Quoted")).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("j");
  await expect(card(page, "Olive Overdue")).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("c");
  await expect(page.getByRole("status").filter({ hasText: "Olive Overdue marked as contacted" })).toBeVisible();
  await expect(card(page, "Olive Overdue").locator(".ds-badge--contacted")).toBeVisible();
  expect((await db<{ status: string }>("SELECT status FROM enquiries WHERE id = $1", [leads.olive]))[0]!.status).toBe("contacted");
  await expect(page.locator(".ds-kpi").nth(1)).toContainText("0Waiting over 24 h");

  await page.keyboard.press("k");
  await expect(card(page, "Quinn Quoted")).toHaveAttribute("aria-current", "true");

  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox", { name: "Search leads" })).toBeFocused();
  await page.keyboard.type("bulimba");
  await expect(page).toHaveURL(/[?&]q=bulimba/);
  await expect(page.locator(".ds-lead")).toHaveCount(1);
  await expect(card(page, "Priya Patel")).toBeVisible();
  // Typing in the search box never triggers shortcuts.
  expect((await db<{ status: string }>("SELECT status FROM enquiries WHERE id = $1", [leads.priya]))[0]!.status).toBe("new");
});

test("views filter by status and the URL is shareable", async ({ page }) => {
  await signIn(page);
  await page.goto(`${DASHBOARD}/?view=quoted`);
  await expect(page.getByRole("button", { name: "Quoted", pressed: true })).toBeVisible();
  await expect(page.locator(".ds-lead")).toHaveCount(1);
  await expect(card(page, "Quinn Quoted")).toBeVisible();
  await page.getByRole("button", { name: "Won", exact: true }).click();
  await expect(page).toHaveURL(/view=won/);
  await expect(page.getByText("No wins yet. They're coming.")).toBeVisible();
});

test("sales pitches have their own view, stay out of the leads and tiles, and can be moved either way (D63)", async ({ page }) => {
  const { site } = await ids();
  await db(
    `INSERT INTO enquiries (tenant_id, site_id, status, project, project_label, name, email, message, consent_text, consented_at, created_at)
     VALUES ($1,$2,'sales','sales-pitch','Sales pitch','Wes Webdesign','wes@agency.example','We can redesign your website.','I agree.',now(),now() - interval '40 hours')`,
    [site.tenant_id, site.site_id],
  );
  await signIn(page);
  await page.goto(DASHBOARD);
  // Not a lead: not in To do, not "new", not "waiting over 24 h" although it is 40 hours old.
  await expect(page.locator(".ds-lead")).toHaveCount(3);
  await expect(page.getByText("Wes Webdesign")).toHaveCount(0);
  await expect(page.locator(".ds-kpi").nth(0)).toContainText("2New leads");
  await expect(page.locator(".ds-kpi").nth(1)).toContainText("1Waiting over 24 h");
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(page.locator(".ds-lead")).toHaveCount(3);

  await page.getByRole("button", { name: "Sales pitches", exact: true }).click();
  await expect(page).toHaveURL(/view=sales/);
  await expect(page.locator(".ds-lead")).toHaveCount(1);
  await expect(page.getByRole("list", { name: "Sales pitches" })).toBeVisible();
  await expect(card(page, "Wes Webdesign").locator(".ds-badge")).toHaveText("Sales pitch");
  await expect(card(page, "Wes Webdesign").locator(".ds-lead__meta").first()).toHaveText("Sales pitch");
  await expect(card(page, "Wes Webdesign").getByText("Waiting over 24 h")).toHaveCount(0);
  await axe(page);
  await noSideScroll(page);

  // He was a customer after all: back to the leads as New.
  await card(page, "Wes Webdesign").getByRole("button", { name: "It's a customer Wes Webdesign" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Wes Webdesign marked as new" })).toBeVisible();
  await expect(page.getByText("No sales pitches. People selling to you land here, not in your leads.")).toBeVisible();

  // And a lead that turns out to be a pitch goes the other way, without counting as a reply.
  await page.getByRole("button", { name: "To do", exact: true }).click();
  await expect(page.locator(".ds-lead")).toHaveCount(4);
  await card(page, "Priya Patel").getByRole("button", { name: "Sales pitch Priya Patel" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Priya Patel moved to sales pitches" })).toBeVisible();
  await expect(page.locator(".ds-lead")).toHaveCount(3);
  expect(await db("SELECT status, contacted_at FROM enquiries WHERE id = $1", [leads.priya])).toEqual([{ status: "sales", contacted_at: null }]);
});

test("settings: an admin makes questions compulsory and can shut the sales door (D63)", async ({ page }) => {
  await signIn(page);
  await page.goto(`${DASHBOARD}/settings`);
  const group = page.getByRole("group", { name: "Questions a customer must answer" });
  await expect(group.getByRole("checkbox")).toHaveCount(4);
  await expect(group.getByRole("checkbox", { name: "Budget" })).not.toBeChecked();
  const door = page.getByRole("checkbox", { name: "Give people who are selling to you their own door" });
  await expect(door).toBeChecked(); // on unless the business shuts it
  await group.getByRole("checkbox", { name: "Budget" }).check();
  await group.getByRole("checkbox", { name: "Phone number" }).check();
  await door.uncheck();
  await axe(page);
  await noSideScroll(page);
  await page.getByRole("button", { name: "Save form" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Form saved" })).toBeVisible();
  const saved = async () =>
    (await db<{ form_config: { required?: string[]; salesGate?: boolean } }>("SELECT form_config FROM sites WHERE id = (SELECT site_id FROM site_keys WHERE key = $1)", [SITE_KEY]))[0]!.form_config;
  expect(await saved()).toMatchObject({ required: ["budget", "phone"], salesGate: false });
  // Put it back for the widget suite.
  await page.reload();
  await group.getByRole("checkbox", { name: "Budget" }).uncheck();
  await group.getByRole("checkbox", { name: "Phone number" }).uncheck();
  await door.check();
  await page.getByRole("button", { name: "Save form" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Form saved" })).toBeVisible();
  expect(await saved()).toMatchObject({ required: [], salesGate: true });
});

test("settings: an admin adds a question of their own, and a lead shows what the customer answered (D69)", async ({ page }) => {
  const saved = async () =>
    (await db<{ form_config: { questions?: unknown[] } }>("SELECT form_config FROM sites WHERE id = (SELECT site_id FROM site_keys WHERE key = $1)", [SITE_KEY]))[0]!.form_config.questions ?? [];
  const before = await saved();
  await signIn(page);
  await page.goto(`${DASHBOARD}/settings`);
  const group = page.getByRole("group", { name: "Your own questions" });
  const n = before.length + 1;
  await group.getByRole("button", { name: "Add a question" }).click();
  // Saved empty: told what is missing, on the boxes themselves.
  await page.getByRole("button", { name: "Save form" }).click();
  await expect(group.getByText("Write the question.")).toBeVisible();
  await expect(group.getByText("Give at least two answers to choose from.")).toBeVisible();
  await expect(group.getByLabel(`Question ${n}`)).toHaveAttribute("aria-invalid", "true");
  await group.getByLabel(`Question ${n}`).fill("Is the layout changing?");
  await group.getByLabel("Answers to choose from").last().fill("Same layout\nNew layout\nNot sure yet");
  await group.getByLabel("Shown as").last().selectOption("dropdown");
  await group.getByRole("checkbox", { name: "Must be answered" }).last().check();
  await group.getByRole("group", { name: "Ask it for" }).last().getByRole("checkbox", { name: "Kitchen" }).check();
  await axe(page);
  await noSideScroll(page);
  await page.getByRole("button", { name: "Save form" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Form saved" })).toBeVisible();
  expect((await saved()).at(-1)).toEqual({ id: "is-the-layout-changing", label: "Is the layout changing?", type: "dropdown", options: ["Same layout", "New layout", "Not sure yet"], required: true, projects: ["kitchen"] });

  // It is still there after a reload, and removing it puts the form back as it was for the other suites.
  await page.reload();
  await expect(group.getByLabel(`Question ${n}`)).toHaveValue("Is the layout changing?");
  await group.getByRole("button", { name: "Remove Is the layout changing?" }).click();
  await page.getByRole("button", { name: "Save form" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Form saved" })).toBeVisible();
  expect(await saved()).toEqual(before);

  // A lead that came in with answers shows them, worded as they were asked.
  await db("UPDATE enquiries SET details = $2 WHERE id = $1", [leads.priya, JSON.stringify([{ question: "Is the layout changing?", answer: "New layout" }])]);
  await page.goto(DASHBOARD);
  await page.getByRole("button", { name: "Priya Patel", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Priya Patel" });
  await expect(dialog.getByRole("term").filter({ hasText: "Is the layout changing?" })).toBeVisible();
  await expect(dialog.getByRole("definition").filter({ hasText: "New layout" })).toBeVisible();
  await axe(page, ".ds-drawer");
});

test("lead detail: journey and consent, set a value, add a note, close back to the list", async ({ page }) => {
  await signIn(page);
  await page.goto(DASHBOARD);
  await page.getByRole("button", { name: "Priya Patel", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Priya Patel" });
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`lead=${leads.priya}`));
  await expect(dialog.getByText("https://www.google.com/")).toBeVisible();
  await expect(dialog.getByText("/ → /get-a-price/")).toBeVisible();
  await expect(dialog.getByText("I agree to Calder + Vale using my details.", { exact: false })).toBeVisible();
  await expect(dialog.getByText("Galley kitchen, keen on stone benchtops.")).toBeVisible();
  await axe(page, ".ds-drawer");
  expect(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(0);

  const value = dialog.getByLabel("Job value (whole dollars)");
  await value.fill("lots");
  await dialog.getByRole("button", { name: "Save value" }).click();
  await expect(dialog.getByText("Enter whole dollars, like 48000 or 48k.")).toBeVisible();
  await value.fill("48k");
  await dialog.getByRole("button", { name: "Save value" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Value set to $48,000" })).toBeVisible();
  expect((await db<{ value: number }>("SELECT value FROM enquiries WHERE id = $1", [leads.priya]))[0]!.value).toBe(48000);

  await dialog.getByLabel("Status").selectOption("quoted");
  await expect(page.getByRole("status").filter({ hasText: "Marked as quoted" })).toBeVisible();

  await dialog.getByLabel("Add a note").fill("Site visit Tuesday 9am");
  await dialog.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Note added" })).toBeVisible();
  await expect(dialog.getByRole("listitem").filter({ hasText: "Site visit Tuesday 9am" })).toBeVisible();
  await expect(dialog.getByLabel("Add a note")).toHaveValue("");
  const notes = await db<{ body: string; author_id: string }>("SELECT body, author_id FROM enquiry_notes WHERE enquiry_id = $1", [leads.priya]);
  expect(notes).toEqual([{ body: "Site visit Tuesday 9am", author_id: "user_e2e_amy" }]);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page).not.toHaveURL(/lead=/);
  await expect(card(page, "Priya Patel").locator(".ds-badge--quoted")).toBeVisible();
});

test("settings: an admin edits the price bands and the widget serves them; members cannot", async ({ page, browser }) => {
  await signIn(page);
  await page.goto(`${DASHBOARD}/settings`);
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await expect(page.getByText(SITE_KEY).first()).toBeVisible();
  await axe(page);
  await noSideScroll(page);
  const from = page.getByLabel("From ($)").first();
  const to = page.getByLabel("To ($)").first();
  await from.fill("40000");
  await to.fill("30000");
  await page.getByRole("button", { name: "Save form" }).click();
  await expect(page.getByText("The top of the range must be at least the bottom.")).toBeVisible();
  await expect(to).toHaveAttribute("aria-invalid", "true");
  await to.fill("95000");
  await page.getByRole("button", { name: "Save form" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Form saved" })).toBeVisible();
  const [row] = await db<{ form_config: { projects: Array<{ priceMin: number; priceMax: number }> } }>(
    "SELECT form_config FROM sites WHERE id = (SELECT site_id FROM site_keys WHERE key = $1)",
    [SITE_KEY],
  );
  expect(row!.form_config.projects[0]).toMatchObject({ priceMin: 40000, priceMax: 95000 });

  // Put it back for the widget suite.
  await from.fill("35000");
  await to.fill("90000");
  await page.getByRole("button", { name: "Save form" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Form saved" })).toBeVisible();

  const member = await browser.newPage();
  await signIn(member, CLERK_ORG, "member");
  await member.goto(`${DASHBOARD}/settings`);
  await expect(member.getByText("Only admins of your business can change the form.")).toBeVisible();
  await expect(member.getByRole("button", { name: "Save form" })).toHaveCount(0);
  await member.close();
});

test("the API refuses the other tenant's org on this tenant's data, end to end", async ({ request }) => {
  const t = await token(OTHER_ORG);
  const res = await request.get(`${API}/v1/dashboard/enquiries?view=all`, { headers: { authorization: `Bearer ${t}`, origin: DASHBOARD } });
  expect(res.status()).toBe(200);
  const names = ((await res.json()) as { items: Array<{ name: string }> }).items.map((i) => i.name);
  expect(names).toEqual(["Secret Other-Tenant Lead"]);
  const steal = await request.patch(`${API}/v1/dashboard/enquiries/${leads.olive}`, {
    headers: { authorization: `Bearer ${t}`, origin: DASHBOARD, "content-type": "application/json" },
    data: { status: "lost" },
  });
  expect(steal.status()).toBe(404);
});
