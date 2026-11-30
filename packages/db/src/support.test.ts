/**
 * "Report a problem" (D57) against real Postgres as pulse_app: the functions are the only way in, a report always
 * belongs to the tenant it was sent for, a business cannot read reports (its own or anyone's), the daily cap
 * holds per business, and closing one is audited.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { provisionSite } from "./admin";
import { connect, type PgClient } from "./client";
import { withTenant } from "./with-tenant";
import { openProblemReportCount, problemReports, reportProblem, resolveProblemReport, SupportError } from "./support";
import { resetTestDatabase, testDatabaseUrl } from "./testing";

const serverUrl = testDatabaseUrl();
const FORM = { projects: [{ value: "kitchen", label: "Kitchen" }], budgets: [], timings: [] };

describe.skipIf(!serverUrl)("problem reports (real Postgres, app role)", () => {
  let owner: PgClient;
  let app: PgClient;
  let a: { tenantId: string };
  let b: { tenantId: string };

  const tenant = (name: string, key: string) =>
    provisionSite(owner, {
      tenant: { name, notifyEmail: `owner@${key}.example` },
      site: { key: `pk_${key}_000001`, name, allowedOrigins: [`https://${key}.example`], privacyUrl: `https://${key}.example/privacy/`, consentText: "I agree.", formConfig: FORM },
    });

  beforeAll(async () => {
    const urls = await resetTestDatabase(serverUrl!, "pulse_test_support");
    owner = await connect(urls.ownerUrl);
    app = await connect(urls.appUrl);
  });
  afterAll(async () => {
    await app?.end();
    await owner?.end();
  });
  beforeEach(async () => {
    await owner.query("TRUNCATE tenants, operator_audit CASCADE");
    a = await tenant("Alpha Co", "alpha");
    b = await tenant("Beta Co", "beta");
    await owner.query("DELETE FROM operator_audit");
  });

  it("saves a report for the tenant it was sent for and lists it for the operator with the business name", async () => {
    const id = await reportProblem(app, { tenantId: a.tenantId, userId: "user_a1", page: "/settings", message: "The save button does nothing." });
    const list = await problemReports(app);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id, tenantId: a.tenantId, tenantName: "Alpha Co", userId: "user_a1", page: "/settings", message: "The save button does nothing.", status: "open", resolvedAt: null });
    expect(await openProblemReportCount(app)).toBe(1);
  });

  it("the app role cannot read or write the table directly, as any tenant", async () => {
    await reportProblem(app, { tenantId: a.tenantId, userId: "user_a1", page: "/", message: "Alpha's report" });
    await expect(app.query("SELECT * FROM problem_reports")).rejects.toThrow(/permission denied/);
    await expect(withTenant(app, b.tenantId, (tx) => tx.query("SELECT * FROM problem_reports"))).rejects.toThrow(/permission denied/);
    await expect(withTenant(app, a.tenantId, (tx) => tx.query("SELECT * FROM problem_reports"))).rejects.toThrow(/permission denied/);
    await expect(
      withTenant(app, b.tenantId, (tx) => tx.query("INSERT INTO problem_reports (tenant_id, user_id, page, message) VALUES ($1, 'u', '/', 'x')", [a.tenantId])),
    ).rejects.toThrow(/permission denied/);
    await expect(withTenant(app, b.tenantId, (tx) => tx.query("DELETE FROM problem_reports"))).rejects.toThrow(/permission denied/);
  });

  it("row level security is on and forced for the table", async () => {
    const { rows } = await owner.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>("SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'problem_reports'");
    expect(rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
  });

  it("rejects an unknown tenant, an empty message and one that is too long", async () => {
    await expect(reportProblem(app, { tenantId: "00000000-0000-4000-8000-000000000000", userId: "u", page: "/", message: "x" })).rejects.toMatchObject({ code: "tenant_not_found" });
    await expect(reportProblem(app, { tenantId: a.tenantId, userId: "u", page: "/", message: "" })).rejects.toThrow(/problem_reports_message_len/);
    await expect(reportProblem(app, { tenantId: a.tenantId, userId: "u", page: "/", message: "x".repeat(2001) })).rejects.toThrow(/problem_reports_message_len/);
  });

  it("caps a business at 10 reports in 24 hours without touching another business", async () => {
    for (let i = 0; i < 10; i++) await reportProblem(app, { tenantId: a.tenantId, userId: "user_a1", page: "/", message: `Report ${i}` });
    const over = reportProblem(app, { tenantId: a.tenantId, userId: "user_a1", page: "/", message: "One too many" });
    await expect(over).rejects.toBeInstanceOf(SupportError);
    await expect(over).rejects.toMatchObject({ code: "too_many_reports" });
    await reportProblem(app, { tenantId: b.tenantId, userId: "user_b1", page: "/", message: "Beta is fine" });
    // Yesterday's reports no longer count.
    await owner.query("UPDATE problem_reports SET created_at = now() - interval '25 hours' WHERE tenant_id = $1", [a.tenantId]);
    await reportProblem(app, { tenantId: a.tenantId, userId: "user_a1", page: "/", message: "A new day" });
  });

  it("resolving is audited, lists open reports first, and can be undone", async () => {
    const first = await reportProblem(app, { tenantId: a.tenantId, userId: "user_a1", page: "/", message: "First" });
    const second = await reportProblem(app, { tenantId: b.tenantId, userId: "user_b1", page: "/billing", message: "Second" });
    await resolveProblemReport(app, "user_operator", second, true);
    const list = await problemReports(app);
    expect(list.map((r) => [r.id, r.status])).toEqual([[first, "open"], [second, "resolved"]]);
    expect(list[1]!.resolvedAt).toBeInstanceOf(Date);
    expect(await openProblemReportCount(app)).toBe(1);
    const { rows } = await owner.query("SELECT actor, action, tenant_id, detail FROM operator_audit");
    expect(rows).toEqual([{ actor: "user_operator", action: "problem_resolved", tenant_id: b.tenantId, detail: { reportId: second } }]);
    await resolveProblemReport(app, "user_operator", second, false);
    expect((await problemReports(app)).find((r) => r.id === second)).toMatchObject({ status: "open", resolvedAt: null });
    await expect(resolveProblemReport(app, "user_operator", "00000000-0000-4000-8000-000000000000", true)).rejects.toMatchObject({ code: "report_not_found" });
  });

  it("deleting a business deletes its reports", async () => {
    await reportProblem(app, { tenantId: a.tenantId, userId: "user_a1", page: "/", message: "Going away" });
    await owner.query("DELETE FROM tenants WHERE id = $1", [a.tenantId]);
    expect(await problemReports(app)).toEqual([]);
  });
});
