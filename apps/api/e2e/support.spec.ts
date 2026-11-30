/**
 * "Report a problem" E2E (D57): the real SPA against the real Worker and Postgres as pulse_app. A person in a
 * business sends a report from the dashboard; the operator sees it in /operator with the business and the page,
 * and resolves it. Tokens are signed with the throwaway RSA key the local API trusts (no Clerk).
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { importPKCS8, SignJWT } from "jose";
import pg from "pg";
import { CLERK_ORG, DASHBOARD, E2E_CLERK_HOST, E2E_OPERATOR, e2eDbUrl } from "./env";

async function db<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: e2eDbUrl("owner") });
  await c.connect();
  try {
    return (await c.query(sql, values)).rows as T[];
  } finally {
    await c.end();
  }
}

async function pageAs(browser: Browser, sub: string, org: string | null): Promise<Page> {
  const key = await importPKCS8(process.env.PULSE_E2E_SIGNING_KEY!, "RS256");
  const claims: Record<string, unknown> = { azp: DASHBOARD, sid: "sess_e2e", v: 2 };
  if (org) claims.o = { id: org, rol: "member", slg: org };
  const t = await new SignJWT(claims).setProtectedHeader({ alg: "RS256" }).setSubject(sub).setIssuer(`https://${E2E_CLERK_HOST}`).setIssuedAt().setExpirationTime("10m").sign(key);
  const ctx = await browser.newContext();
  await ctx.addInitScript((v) => localStorage.setItem("pulse:test-token", v), t);
  return ctx.newPage();
}

async function axe(page: Page, include: string) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).include(include).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

test.describe.configure({ mode: "serial" });
test.beforeEach(async () => {
  await db("DELETE FROM problem_reports");
  await db("DELETE FROM operator_audit WHERE action IN ('problem_resolved', 'problem_reopened')");
});
test.afterAll(async () => {
  await db("DELETE FROM problem_reports");
  await db("DELETE FROM operator_audit WHERE action IN ('problem_resolved', 'problem_reopened')");
});

test("a business reports a problem and the operator sees and resolves it", async ({ browser }) => {
  const MESSAGE = "The save button on the form settings does nothing when I press it.";
  const biz = await pageAs(browser, "user_e2e_staff", CLERK_ORG);
  await biz.goto(`${DASHBOARD}/settings`);
  await biz.getByRole("button", { name: "Report a problem" }).click();
  const dialog = biz.getByRole("dialog", { name: "Report a problem" });
  await expect(dialog).toBeVisible();
  await axe(biz, "dialog[open]");

  // An empty report is not sent.
  await dialog.getByRole("button", { name: "Send report" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Tell us what went wrong.");
  expect(await db("SELECT 1 FROM problem_reports")).toHaveLength(0);

  await dialog.getByLabel("What went wrong?").fill(MESSAGE);
  await dialog.getByRole("button", { name: "Send report" }).click();
  await expect(dialog).toBeHidden();
  await expect(biz.getByRole("status").filter({ hasText: "Your report was sent" })).toBeVisible();
  await expect(biz.getByRole("button", { name: "Report a problem" })).toBeFocused();

  const rows = await db<{ user_id: string; page: string; message: string; status: string }>("SELECT user_id, page, message, status FROM problem_reports");
  expect(rows).toEqual([{ user_id: "user_e2e_staff", page: "/settings", message: MESSAGE, status: "open" }]);
  await biz.context().close();

  const op = await pageAs(browser, E2E_OPERATOR, CLERK_ORG);
  await op.goto(`${DASHBOARD}/operator`);
  const section = op.getByRole("region", { name: /Problem reports/ });
  await expect(section.getByRole("heading", { name: "Problem reports (1)" })).toBeVisible();
  const row = section.locator('[data-problem-report="open"]');
  await expect(row).toContainText(MESSAGE);
  await expect(row).toContainText("/settings");
  await axe(op, 'section[aria-labelledby="problems-h"]');

  await row.getByRole("button", { name: /^Resolve the report from/ }).click();
  await expect(section.getByText("No open reports.")).toBeVisible();
  await section.getByText("Resolved (1)").click();
  await expect(section.locator('[data-problem-report="resolved"]')).toContainText(MESSAGE);
  await expect(op.getByText(/^Resolved a problem report from/)).toBeVisible();
  expect(await db("SELECT status FROM problem_reports")).toEqual([{ status: "resolved" }]);
  await op.context().close();
});

test("the daily limit is explained instead of failing silently", async ({ browser }) => {
  await db(
    "INSERT INTO problem_reports (tenant_id, user_id, page, message) SELECT t.id, 'user_e2e_staff', '/', 'Earlier report ' || n FROM tenants t, generate_series(1, 10) n WHERE t.clerk_org_id = $1",
    [CLERK_ORG],
  );
  const biz = await pageAs(browser, "user_e2e_staff", CLERK_ORG);
  await biz.goto(DASHBOARD);
  await biz.getByRole("button", { name: "Report a problem" }).click();
  const dialog = biz.getByRole("dialog", { name: "Report a problem" });
  await dialog.getByLabel("What went wrong?").fill("One more");
  await dialog.getByRole("button", { name: "Send report" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("You've sent a lot of reports today. Please try again tomorrow.");
  await expect(dialog.getByLabel("What went wrong?")).toHaveValue("One more");
  expect(await db("SELECT 1 FROM problem_reports")).toHaveLength(10);
  await biz.context().close();
});
