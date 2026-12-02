import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import pg from "pg";
import { API, e2eDbUrl, HOST } from "./env";

async function db<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: e2eDbUrl("owner") });
  await c.connect();
  try {
    return (await c.query(sql, values)).rows as T[];
  } finally {
    await c.end();
  }
}

const widget = (page: Page) => page.locator("pulse-enquiry");
const heading = (page: Page) => widget(page).getByRole("heading", { level: 2 });

async function axe(page: Page) {
  // Let the step's entrance animation finish: axe measures contrast mid-fade otherwise.
  await widget(page).evaluate((host) => Promise.all(host.shadowRoot!.getAnimations().map((a) => a.finished)));
  const r = await new AxeBuilder({ page }).include("pulse-enquiry").withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

async function targetsAtLeast24px(scope: Locator) {
  const small = await scope.evaluate((host) => {
    const out: string[] = [];
    for (const el of host.shadowRoot!.querySelectorAll<HTMLElement>("button, input, textarea, a")) {
      if (el.closest(".hp")) continue; // honeypot is visually hidden on purpose
      const r = el.getBoundingClientRect();
      if (r.width && r.height && (r.width < 24 || r.height < 24) && el.tagName !== "A") out.push(`${el.tagName}#${el.id || el.textContent?.trim()} ${r.width}x${r.height}`);
    }
    return out;
  });
  expect(small).toEqual([]);
}

/**
 * Playwright fills the form in about a second. The API treats anything sent under 3 seconds after the form
 * appeared as a script and stores nothing (D63), so a test that expects a stored enquiry waits as a person would.
 */
const takeAPersonsTime = (page: Page) => page.waitForTimeout(3200);

test.beforeEach(async ({ page }) => {
  await db("DELETE FROM enquiries");
  await page.goto("/blank.html"); // same origin, no widget script: start each test with empty storage
  await page.evaluate(() => localStorage.clear());
});

test("upgrades the fallback form, then a keyboard-only visitor answers one question at a time and sends an enquiry", async ({ page }) => {
  await page.goto("/about.html");
  await page.goto("/index.html?utm_source=e2e");
  await expect(widget(page)).toHaveAttribute("data-state", "widget");
  await expect(page.locator("#fallback")).toBeHidden();
  await expect(heading(page)).toHaveText("What's the project?");
  await expect(widget(page).getByText("1 of 5")).toBeVisible();
  await axe(page);
  await targetsAtLeast24px(widget(page));

  // Keyboard only: Tab to an option, Enter to choose. Focus follows the new question.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter"); // Bathroom
  await expect(heading(page)).toHaveText(/budget/);
  await expect(heading(page)).toBeFocused();
  await widget(page).getByRole("button", { name: "$30k to $50k" }).press("Enter");
  await expect(heading(page)).toHaveText(/start/);
  await widget(page).getByRole("button", { name: "Skip this question" }).press("Enter");
  await expect(heading(page)).toHaveText(/suburb/);
  await expect(widget(page).getByText("Most bathrooms take 3 to 4 weeks.")).toBeVisible();
  await widget(page).getByLabel("Suburb").fill("Paddington");
  await page.keyboard.press("Enter");

  await expect(heading(page)).toHaveText("Where should we send your quote?");
  await expect(widget(page).locator(".estimate")).toContainText("$28,000 to $65,000");
  await expect(widget(page).getByRole("list", { name: "Your answers" }).getByRole("button")).toHaveText(["Bathroom", "$30k to $50k", "Skipped", "Paddington"]);
  await axe(page);
  await targetsAtLeast24px(widget(page));

  // Submitting empty shows inline errors and moves focus to the first one.
  await widget(page).getByRole("button", { name: "Send my enquiry" }).click();
  await expect(widget(page).getByText("Enter your name.")).toBeVisible();
  await expect(widget(page).getByLabel(/Your name/)).toBeFocused();
  await axe(page);

  await widget(page).getByLabel(/Your name/).fill("Sam Lead");
  await widget(page).getByLabel(/Email/).fill("sam@lead.example");
  await widget(page).getByLabel(/Phone/).fill("0400 000 000");
  await widget(page).getByRole("checkbox").check();
  await expect(widget(page).getByRole("link", { name: "Read our privacy policy" })).toHaveAttribute("href", `${HOST}/privacy/`);
  await takeAPersonsTime(page);
  await widget(page).getByRole("button", { name: "Send my enquiry" }).click();

  await expect(heading(page)).toHaveText("Thanks, we have your enquiry");
  await expect(widget(page).locator(".estimate")).toContainText("$28,000 to $65,000");
  await axe(page);

  const rows = await db<{ project: string; budget: string; timing: string | null; suburb: string; name: string; consent_text: string; journey: { pages: { path: string }[]; utm?: Record<string, string> } }>(
    "SELECT project, budget, timing, suburb, name, consent_text, journey FROM enquiries",
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ project: "bathroom", budget: "$30k to $50k", timing: null, suburb: "Paddington", name: "Sam Lead" });
  expect(rows[0]!.consent_text).toMatch(/^I agree to Calder \+ Vale/);
  expect(rows[0]!.journey.pages.map((p) => p.path)).toEqual(["/about.html", "/index.html"]);
});

test("someone selling to the business takes the sales door: it is filed as a sales pitch, not a lead (D63)", async ({ page }) => {
  await page.goto("/about.html");
  await page.goto("/index.html");
  await expect(heading(page)).toHaveText("What's the project?");
  const door = widget(page).getByRole("button", { name: "Not a customer? I'm offering a product or service" });
  // Keyboard: the door is the last stop of the first question.
  await door.focus();
  await page.keyboard.press("Enter");
  await expect(heading(page)).toHaveText("What are you offering?");
  await expect(heading(page)).toBeFocused();
  await expect(widget(page).getByText("2 of 2")).toBeVisible();
  await expect(widget(page).getByLabel(/Phone/)).toHaveCount(0);
  await expect(widget(page).locator(".estimate")).toHaveCount(0);
  await expect(widget(page).getByText(/Sales messages go to a separate list/)).toBeVisible();
  await axe(page);
  await targetsAtLeast24px(widget(page));

  await widget(page).getByLabel(/Your name/).fill("Wes Webdesign");
  await widget(page).getByLabel(/Email/).fill("wes@agency.example");
  await widget(page).getByRole("checkbox").check();
  await widget(page).getByRole("button", { name: "Send my message" }).click();
  await expect(widget(page).getByText("Tell us what you are offering.")).toBeVisible();
  await expect(widget(page).getByLabel(/Your message/)).toBeFocused();
  await axe(page);
  await widget(page).getByLabel(/Your message/).fill("We can redesign your website for half the price.");
  await takeAPersonsTime(page);
  await widget(page).getByRole("button", { name: "Send my message" }).click();
  await expect(heading(page)).toHaveText("Thanks, your message is filed");
  await expect(widget(page).getByText(/sales list, apart from customer enquiries/)).toBeVisible();
  await axe(page);

  const rows = await db("SELECT status, project, project_label, budget, name, message, journey, business_notified_at, lead_confirmed_at FROM enquiries");
  expect(rows).toEqual([
    {
      status: "sales",
      project: "sales-pitch",
      project_label: "Sales pitch",
      budget: null,
      name: "Wes Webdesign",
      message: "We can redesign your website for half the price.",
      journey: { page: "/index.html", pages: [] },
      business_notified_at: null,
      lead_confirmed_at: null,
    },
  ]);
});

test("a form filled in faster than a person can is thanked and thrown away (D63)", async ({ page }) => {
  await page.goto("/index.html");
  await expect(heading(page)).toHaveText("What's the project?");
  // The widget itself, driven at machine speed: it says thanks, and nothing is stored.
  await widget(page).getByRole("button", { name: "Kitchen" }).click();
  await widget(page).getByRole("button", { name: "Skip this question" }).click();
  await widget(page).getByRole("button", { name: "Skip this question" }).click();
  await widget(page).getByRole("button", { name: "Next" }).click();
  await widget(page).getByLabel(/Your name/).fill("Quick Script");
  await widget(page).getByLabel(/Email/).fill("quick@spam.example");
  await widget(page).getByRole("checkbox").check();
  await widget(page).getByRole("button", { name: "Send my enquiry" }).click();
  await expect(heading(page)).toHaveText("Thanks, we have your enquiry");
  expect(await db("SELECT 1 FROM enquiries")).toHaveLength(0);
  // What a script does: post the widget's own request the instant the form appears.
  const sent = await page.evaluate(async (api) => {
    const res = await fetch(`${api}/v1/enquiries`, {
      method: "POST",
      headers: { "content-type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({ siteKey: document.querySelector("pulse-enquiry")!.getAttribute("site-key"), project: "kitchen", name: "Bot", email: "bot@spam.example", consent: true, elapsedMs: 400 }),
    });
    return res.status;
  }, API);
  expect(sent).toBe(201);
  expect(await db("SELECT 1 FROM enquiries")).toHaveLength(0);
});

test("answers survive a reload and the ?project= link preselects a project", async ({ page }) => {
  await page.goto("/index.html?project=kitchen");
  await expect(heading(page)).toHaveText(/budget/);
  await widget(page).getByRole("button", { name: "Under $30k" }).click();
  await expect(heading(page)).toHaveText(/start/);
  await page.goto("/index.html");
  await expect(heading(page)).toHaveText(/start/);
  await expect(widget(page).getByRole("list", { name: "Your answers" }).getByRole("button")).toHaveText(["Kitchen", "Under $30k"]);
});

test("keeps the site's own fallback form when the Pulse API is down", async ({ page }) => {
  await page.route(`${API}/v1/**`, (r) => r.abort("connectionrefused"));
  await page.goto("/index.html");
  await expect(widget(page)).toHaveAttribute("data-state", "fallback");
  await expect(page.locator("#fallback")).toBeVisible();
  await page.locator("#f-name").fill("Sam");
  await page.locator("#fallback button").click();
  await expect(page.getByRole("heading", { name: "fallback received" })).toBeVisible();
});

test("keeps the fallback form when the script itself never loads (no JS path)", async ({ page }) => {
  await page.route(`${API}/widget/**`, (r) => r.abort());
  await page.goto("/index.html");
  await expect(page.locator("#fallback")).toBeVisible();
});

test("an origin the site does not list cannot use its key", async ({ page }) => {
  await page.goto("http://localhost:4400/index.html"); // same server, different origin
  await expect(widget(page)).toHaveAttribute("data-state", "fallback");
  await expect(page.locator("#fallback")).toBeVisible();
});

test("a failed send offers the simple form instead of losing the lead", async ({ page }) => {
  await page.goto("/index.html");
  await widget(page).getByRole("button", { name: "Kitchen" }).click();
  await widget(page).getByRole("button", { name: "Skip this question" }).click();
  await widget(page).getByRole("button", { name: "Skip this question" }).click();
  await widget(page).getByRole("button", { name: "Next" }).click();
  await page.route(`${API}/v1/enquiries`, (r) => r.fulfill({ status: 500, body: "{}" }));
  await widget(page).getByLabel(/Your name/).fill("Sam");
  await widget(page).getByLabel(/Email/).fill("sam@lead.example");
  await widget(page).getByRole("checkbox").check();
  await widget(page).getByRole("button", { name: "Send my enquiry" }).click();
  await expect(widget(page).getByRole("alert")).toContainText("did not send");
  await widget(page).getByRole("button", { name: "use the simple form" }).click();
  await expect(page.locator("#fallback")).toBeVisible();
  expect(await db("SELECT 1 FROM enquiries")).toHaveLength(0);
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("no animations or transitions run when the visitor asks for reduced motion", async ({ page }) => {
    await page.goto("/index.html");
    await widget(page).getByRole("button", { name: "Kitchen" }).click();
    const motion = await widget(page).evaluate((host) => {
      const els = [...host.shadowRoot!.querySelectorAll<HTMLElement>("*")];
      return {
        running: host.shadowRoot!.getAnimations().length,
        styled: els.filter((e) => {
          const s = getComputedStyle(e);
          return s.animationName !== "none" || (s.transitionDuration.split(",").some((d) => parseFloat(d) > 0) && s.transitionProperty !== "all");
        }).length,
      };
    });
    expect(motion).toEqual({ running: 0, styled: 0 });
  });
});

test("floating window: opened from a link, it takes a supply-only order by keyboard and files it with the listed price (D66)", async ({ page }) => {
  let configCalls = 0;
  page.on("request", (r) => {
    if (r.url().includes("/v1/widget/config")) configCalls++;
  });
  await page.goto("/floating.html");
  const dialog = widget(page).getByRole("dialog", { name: "Get a quote" });
  await expect(widget(page).getByRole("button", { name: "Get a quote" })).toBeVisible();
  await expect(dialog).toBeHidden();
  // Nothing is asked of Pulse until the visitor opens the form.
  expect(configCalls).toBe(0);

  await page.locator("#open-supply").focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/floating\.html$/);
  await expect(heading(page)).toHaveText("Which suburb is it going to?");
  await expect(heading(page)).toBeFocused();
  await expect(widget(page).getByRole("list", { name: "Your answers" }).getByRole("button")).toHaveText(["Order supply only", "3 m flat-pack kitchen, $6,900"]);
  expect(configCalls).toBe(1);
  await axe(page);
  await targetsAtLeast24px(widget(page));
  // The page behind does not scroll while the window is open.
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).toBe("hidden");

  await widget(page).getByLabel("Suburb").fill("Ascot");
  await page.keyboard.press("Enter");
  await expect(heading(page)).toHaveText("Who is the order for?");
  await expect(widget(page).locator(".estimate")).toContainText("Nothing is charged now");
  await widget(page).getByLabel(/Your name/).fill("Sam Lead");
  await widget(page).getByLabel(/Email/).fill("sam@lead.example");
  await widget(page).getByRole("checkbox").check();
  await axe(page);
  await takeAPersonsTime(page);
  await widget(page).getByRole("button", { name: "Send my order request" }).click();
  await expect(heading(page)).toHaveText("Thanks, we have your order request");
  await axe(page);

  const rows = await db("SELECT status, project, project_label, budget, timing, suburb, estimate_min, estimate_max FROM enquiries");
  expect(rows).toEqual([{ status: "new", project: "supply-only", project_label: "Supply only: 3 m flat-pack kitchen", budget: null, timing: null, suburb: "Ascot", estimate_min: 6900, estimate_max: 6900 }]);

  // Esc closes it, focus goes back to the link that opened it and the page scrolls again.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator("#open-supply")).toBeFocused();
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).not.toBe("hidden");
});

test("floating window: the corner button asks quote or supply only, a link can answer for the visitor, and focus stays inside (D66)", async ({ page }) => {
  await page.goto("/floating.html");
  const dialog = widget(page).getByRole("dialog", { name: "Get a quote" });
  await widget(page).getByRole("button", { name: "Get a quote" }).click();
  await expect(heading(page)).toHaveText("How can we help?");
  await expect(widget(page).getByRole("button", { name: /Get a quote.*price it for you/ })).toBeVisible();
  await expect(widget(page).getByRole("button", { name: /Order supply only/ })).toBeVisible();
  await axe(page);
  await targetsAtLeast24px(widget(page));
  // Tab never leaves the window for the page behind it.
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("A");
  }
  await widget(page).getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();

  // A link that names the path and the project skips both questions.
  await page.locator("#open-quote").click();
  await expect(heading(page)).toHaveText(/budget/);
  await expect(widget(page).getByRole("list", { name: "Your answers" }).getByRole("button")).toHaveText(["Get a quote", "Bathroom"]);
  await widget(page).getByRole("button", { name: "Close" }).click();

  // A phone gets the whole screen.
  await page.setViewportSize({ width: 390, height: 780 });
  await page.locator("#open-any").click();
  await expect(dialog).toBeVisible();
  await axe(page); // also waits for the window's entrance animation, which starts it 6px low
  const box = await dialog.boundingBox();
  expect(box).toMatchObject({ x: 0, y: 0, width: 390, height: 780 });
});

test("floating window: when Pulse cannot be reached the link goes where it always went", async ({ page }) => {
  await page.route("**/v1/widget/config*", (r) => r.abort());
  await page.goto("/floating.html");
  await page.locator("#open-quote").click();
  await expect(page).toHaveURL(/index\.html$/);
});

test("the business's own questions are asked after the project, by keyboard, and the answers are kept with the lead (D69)", async ({ page }) => {
  await page.goto("/index.html");
  await expect(widget(page)).toHaveAttribute("data-state", "widget");
  await widget(page).getByRole("button", { name: "Something else" }).click();

  // Buttons, and compulsory: there is no way to skip it.
  await expect(heading(page)).toHaveText("Which part of the home is it?");
  await expect(heading(page)).toBeFocused();
  await expect(widget(page).getByText("2 of 7")).toBeVisible();
  await expect(widget(page).getByRole("button", { name: "Skip this question" })).toHaveCount(0);
  await axe(page);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter"); // Outside

  // A drop-down, optional: it has a label, and Next without choosing moves on.
  await expect(heading(page)).toHaveText("What kind of home is it?");
  const select = widget(page).getByLabel("Choose one");
  await expect(select.locator("option")).toHaveText(["Please choose", "House", "Townhouse", "Unit or apartment"]);
  await axe(page);
  await targetsAtLeast24px(widget(page));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await select.selectOption("Townhouse");
  await widget(page).getByRole("button", { name: "Next" }).press("Enter");

  await expect(heading(page)).toHaveText(/budget/);
  await widget(page).getByRole("button", { name: "Skip this question" }).click();
  await widget(page).getByRole("button", { name: "Skip this question" }).click();
  await widget(page).getByLabel("Suburb").press("Enter");
  await expect(widget(page).getByRole("list", { name: "Your answers" }).getByRole("button")).toHaveText(["Something else", "Outside", "Townhouse", "Skipped", "Skipped", "Skipped"]);
  await widget(page).getByLabel(/Your name/).fill("Sam Lead");
  await widget(page).getByLabel(/Email/).fill("sam@lead.example");
  await widget(page).getByRole("checkbox").check();
  await takeAPersonsTime(page);
  await widget(page).getByRole("button", { name: "Send my enquiry" }).click();
  await expect(heading(page)).toHaveText("Thanks, we have your enquiry");

  const rows = await db("SELECT project, details FROM enquiries");
  expect(rows).toEqual([
    {
      project: "other",
      details: [
        { question: "Which part of the home is it?", answer: "Outside" },
        { question: "What kind of home is it?", answer: "Townhouse" },
      ],
    },
  ]);

  // Straight to the API without the compulsory answer, or with one that is not on the list: refused, nothing stored.
  const refused = await page.evaluate(async (api) => {
    const send = (answers?: Record<string, string>) =>
      fetch(`${api}/v1/enquiries`, {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: JSON.stringify({ siteKey: document.querySelector("pulse-enquiry")!.getAttribute("site-key"), project: "other", name: "Sam", email: "sam2@lead.example", consent: true, elapsedMs: 9000, answers }),
      }).then(async (r) => ({ status: r.status, body: (await r.json()) as unknown }));
    return [await send(), await send({ room: "On the moon" })];
  }, API);
  expect(refused.map((r) => r.status)).toEqual([422, 422]);
  expect(refused[0]!.body).toMatchObject({ fields: { "q:room": "Choose an answer: Which part of the home is it?" } });
  expect((await db("SELECT count(*)::int AS n FROM enquiries"))[0]).toEqual({ n: 1 });
});

