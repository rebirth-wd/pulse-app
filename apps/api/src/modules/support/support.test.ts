/**
 * "Report a problem" (D57) through the Hono app against real Postgres as pulse_app. Clerk is the local RSA
 * stand-in. Proves: any signed-in member of a linked business can report, the tenant and user come from the token
 * alone, a business cannot read reports, only an operator can list and close them, and the daily cap answers 429.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ProblemReportList } from "@rebirth-wd/shared";
import { createApp } from "../../app";
import { modules } from "../../registry";
import { DASHBOARD_ORIGIN, TEST_CLERK_PK, testIssuer, type TokenOpts } from "../../test/clerk";
import { demoSite, fakeFetch, harness, provisionSite, serverUrl, type Harness } from "../../test/harness";
import { support } from "./routes";

const OPERATOR = "user_operator_alex";

describe.skipIf(!serverUrl)("report a problem API (real Postgres, local Clerk stand-in)", () => {
  let h: Harness;
  let app: ReturnType<typeof createApp>;
  let issuer: Awaited<ReturnType<typeof testIssuer>>;
  let A: { tenantId: string };
  let B: { tenantId: string };

  const MEMBER_A: TokenOpts = { org: "org_test_a", sub: "user_a_member", role: "member" };
  const ADMIN_B: TokenOpts = { org: "org_test_b", sub: "user_b_admin", role: "admin" };
  const OP: TokenOpts = { sub: OPERATOR, org: null };
  const req = async (path: string, opts: { method?: string; body?: unknown; tok?: TokenOpts | null } = {}) => {
    const headers: Record<string, string> = { origin: DASHBOARD_ORIGIN };
    if (opts.tok !== null) headers.authorization = `Bearer ${await issuer.token(opts.tok ?? MEMBER_A)}`;
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    return app.request(`/v1${path}`, { method: opts.method ?? "GET", headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }, h.env);
  };
  const send = (body: unknown, tok?: TokenOpts | null) => req("/dashboard/support/reports", { method: "POST", body, tok });
  const list = async () => ProblemReportList.parse(await (await req("/operator/problem-reports", { tok: OP })).json());

  beforeAll(async () => {
    h = await harness("pulse_test_support_api");
    issuer = await testIssuer();
    Object.assign(h.env, { CLERK_PUBLISHABLE_KEY: TEST_CLERK_PK, CLERK_JWT_KEY: issuer.pem, DASHBOARD_ORIGINS: DASHBOARD_ORIGIN, OPERATOR_USER_IDS: OPERATOR });
    app = createApp(modules, h.deps);
  });
  afterAll(() => h?.close());
  beforeEach(async () => {
    await h.reset();
    await h.owner.query("TRUNCATE operator_audit");
    A = await provisionSite(h.owner, { ...demoSite("pk_support_tenant_a"), tenant: { name: "Alpha Kitchens", notifyEmail: "a@a.example", clerkOrgId: "org_test_a" } });
    B = await provisionSite(h.owner, { ...demoSite("pk_support_tenant_b"), tenant: { name: "Bravo Baths", notifyEmail: "b@b.example", clerkOrgId: "org_test_b" } });
  });

  it("a member (not only an admin) sends a report, stored for the token's tenant and user", async () => {
    const res = await send({ message: "  The save button does nothing.  ", page: "/settings" });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true });
    const { items, open } = await list();
    expect(open).toBe(1);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ tenantId: A.tenantId, tenantName: "Alpha Kitchens", userId: "user_a_member", page: "/settings", message: "The save button does nothing.", status: "open", resolvedAt: null });
  });

  it("ignores a tenant or user smuggled into the body", async () => {
    expect((await send({ message: "Mine", page: "/", tenantId: B.tenantId, userId: "user_b_admin" })).status).toBe(201);
    expect((await list()).items[0]).toMatchObject({ tenantId: A.tenantId, userId: "user_a_member" });
  });

  it("needs a signed-in member of a linked business, and a real message", async () => {
    expect((await send({ message: "x", page: "/" }, null)).status).toBe(401);
    expect((await send({ message: "x", page: "/" }, { org: "org_not_linked", sub: "user_x" })).status).toBe(403);
    for (const body of [{}, { message: "   ", page: "/" }, { message: "x".repeat(2001), page: "/" }, { message: "x" }, { message: "x", page: "p".repeat(201) }]) {
      expect((await send(body)).status, JSON.stringify(body).slice(0, 40)).toBe(422);
    }
    expect((await list()).items).toEqual([]);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("queues no email while no support address is set", async () => {
    expect((await send({ message: "Quiet", page: "/" })).status).toBe(201);
    expect(h.queue).toEqual([]);
  });

  it("with a support address, queues one email job and the job sends the report there, escaped", async () => {
    const env = { ...h.env, SUPPORT_EMAIL: "support@pulse.example" };
    const res = await app.request(
      "/v1/dashboard/support/reports",
      { method: "POST", headers: { origin: DASHBOARD_ORIGIN, authorization: `Bearer ${await issuer.token(MEMBER_A)}`, "content-type": "application/json" }, body: JSON.stringify({ message: "Save <b>fails</b>", page: "/settings", tenantId: B.tenantId }) },
      env,
    );
    expect(res.status).toBe(201);
    expect(h.queue).toEqual([{ type: "email.problem_report", tenantId: A.tenantId, page: "/settings", message: "Save <b>fails</b>" }]);
    const f = fakeFetch();
    vi.stubGlobal("fetch", f.impl);
    const handler = support.queues!["email.problem_report"]!;
    await handler(h.queue[0]!, env, h.deps);
    expect(f.calls).toHaveLength(1);
    const mail = f.calls[0]!.body as { to: string[]; subject: string; html: string; text: string };
    expect(mail).toMatchObject({ to: ["support@pulse.example"], subject: "Problem report: Alpha Kitchens" });
    expect(mail.html).toContain("Save &lt;b&gt;fails&lt;/b&gt;");
    expect(mail.html).not.toContain("<b>fails");
    expect(mail.text).toContain("Alpha Kitchens on page /settings");
    // Without the address the job does nothing (the var was removed after the job was queued).
    await handler(h.queue[0]!, h.env, h.deps);
    expect(f.calls).toHaveLength(1);
  });

  it("a business cannot list or close reports; only an operator can", async () => {
    await send({ message: "Alpha's report", page: "/" });
    const id = (await list()).items[0]!.id;
    for (const tok of [MEMBER_A, ADMIN_B]) {
      expect((await req("/operator/problem-reports", { tok })).status).toBe(403);
      expect((await req(`/operator/problem-reports/${id}/resolve`, { method: "POST", body: { resolved: true }, tok })).status).toBe(403);
    }
    expect((await req("/operator/problem-reports", { tok: null })).status).toBe(401);
    expect((await list()).items[0]!.status).toBe("open");
  });

  it("the operator closes and reopens a report, with an audit row each time", async () => {
    await send({ message: "Alpha's report", page: "/" });
    await send({ message: "Bravo's report", page: "/billing" }, ADMIN_B);
    const bravo = (await list()).items.find((r) => r.tenantId === B.tenantId)!;
    const resolve = (id: string, resolved: unknown) => req(`/operator/problem-reports/${id}/resolve`, { method: "POST", body: { resolved }, tok: OP });
    expect((await resolve(bravo.id, true)).status).toBe(200);
    let l = await list();
    expect(l.open).toBe(1);
    expect(l.items.map((r) => [r.tenantName, r.status])).toEqual([["Alpha Kitchens", "open"], ["Bravo Baths", "resolved"]]);
    expect(l.items[1]!.resolvedAt).not.toBeNull();
    expect((await resolve(bravo.id, false)).status).toBe(200);
    l = await list();
    expect(l.open).toBe(2);
    const audit = await h.owner.query("SELECT actor, action, tenant_id FROM operator_audit ORDER BY created_at");
    expect(audit.rows).toEqual([
      { actor: OPERATOR, action: "problem_resolved", tenant_id: B.tenantId },
      { actor: OPERATOR, action: "problem_reopened", tenant_id: B.tenantId },
    ]);
    expect((await resolve("00000000-0000-4000-8000-000000000000", true)).status).toBe(404);
    expect((await resolve("not-a-uuid", true)).status).toBe(422);
    expect((await resolve(bravo.id, "yes")).status).toBe(422);
  });

  it("answers 429 after 10 reports from one business in a day, and other businesses are unaffected", async () => {
    for (let i = 0; i < 10; i++) expect((await send({ message: `Report ${i}`, page: "/" })).status).toBe(201);
    const over = await send({ message: "One too many", page: "/" });
    expect(over.status).toBe(429);
    expect(await over.json()).toEqual({ error: "too_many_reports" });
    expect((await send({ message: "Bravo is fine", page: "/" }, ADMIN_B)).status).toBe(201);
  });
});
