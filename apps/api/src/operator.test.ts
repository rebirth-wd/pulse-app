/**
 * Operator dashboard API and "Link this business" (D28-D31) through the Hono app, against real Postgres as
 * pulse_app. Clerk is the local RSA stand-in (src/test/clerk.ts): no network, no real users or orgs.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BillingOverview, DashboardMe, LinkState, OperatorNotifications, OperatorOverview, PlanFeatures, PLANS, PublicPlans, TenantCreated } from "@rebirth-wd/shared";
import { createApp } from "./app";
import { makeSiteKey } from "./lib/starter";
import { modules } from "./registry";
import { DASHBOARD_ORIGIN, TEST_CLERK_PK, testIssuer, type TokenOpts } from "./test/clerk";
import { demoSite, harness, ORIGIN, provisionSite, serverUrl, type Harness } from "./test/harness";

const OPERATOR = "user_operator_alex";

describe("makeSiteKey", () => {
  it("builds a valid site key from a business name", () => {
    expect(makeSiteKey("Calder + Vale Renovations", () => "a1b2c3")).toBe("pk_calder_vale_renovations_a1b2c3");
    expect(makeSiteKey("Über Bäder!!", () => "000000")).toMatch(/^pk_[a-z0-9_]{8,64}$/);
    expect(makeSiteKey("!!!", () => "abcdef")).toBe("pk_site_abcdef");
    expect(makeSiteKey("x".repeat(100))).toMatch(/^pk_[a-z0-9_]{8,64}$/);
  });
});

describe.skipIf(!serverUrl)("operator API (real Postgres, local Clerk stand-in)", () => {
  let h: Harness;
  let app: ReturnType<typeof createApp>;
  let issuer: Awaited<ReturnType<typeof testIssuer>>;
  let A: { tenantId: string; siteId: string };
  let B: { tenantId: string; siteId: string };

  const req = async (path: string, opts: { method?: string; body?: unknown; tok?: TokenOpts; token?: string | null } = {}) => {
    const token = opts.token === undefined ? await issuer.token(opts.tok) : opts.token;
    const headers: Record<string, string> = { origin: DASHBOARD_ORIGIN };
    if (token) headers.authorization = `Bearer ${token}`;
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    return app.request(`/v1${path}`, { method: opts.method ?? "GET", headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }, h.env);
  };
  const op = (path: string, opts: { method?: string; body?: unknown; tok?: TokenOpts } = {}) =>
    req(`/operator${path}`, { ...opts, tok: { sub: OPERATOR, org: null, ...opts.tok } });

  beforeAll(async () => {
    h = await harness("pulse_test_operator_api");
    issuer = await testIssuer();
    Object.assign(h.env, {
      CLERK_PUBLISHABLE_KEY: TEST_CLERK_PK,
      CLERK_JWT_KEY: issuer.pem,
      DASHBOARD_ORIGINS: DASHBOARD_ORIGIN,
      OPERATOR_USER_IDS: ` ${OPERATOR} , user_other_operator`,
    });
    app = createApp(modules, h.deps);
  });
  afterAll(() => h?.close());
  beforeEach(async () => {
    await h.reset();
    await h.owner.query("TRUNCATE operator_audit, link_requests");
    A = await provisionSite(h.owner, { ...demoSite("pk_op_api_tenant_a"), tenant: { name: "Alpha Kitchens", notifyEmail: "a@a.example", clerkOrgId: "org_test_a" } });
    B = await provisionSite(h.owner, { ...demoSite("pk_op_api_tenant_b"), tenant: { name: "Bravo Baths", notifyEmail: "b@b.example" } });
    await h.owner.query(
      `INSERT INTO enquiries (tenant_id, site_id, project, project_label, name, email, phone, message, suburb, consent_text, consented_at, created_at)
       VALUES ($1,$2,'kitchen','Kitchen','Private Person','private@lead.example','0400111222','private message','Paddington','I agree.',now(), now() - interval '30 hours')`,
      [A.tenantId, A.siteId],
    );
  });

  describe("operator auth", () => {
    it("needs a valid token from a user on OPERATOR_USER_IDS; the org does not matter", async () => {
      expect((await req("/operator/me", { token: null })).status).toBe(401);
      const stranger = await req("/operator/me", { tok: { sub: "user_someone_else" } });
      expect(stranger.status).toBe(403);
      expect(await stranger.json()).toEqual({ error: "not_operator" });
      // A tenant admin of a linked org is still not an operator.
      expect((await req("/operator/overview", { tok: { sub: "user_test_1", org: "org_test_a", role: "admin" } })).status).toBe(403);
      expect(await (await op("/me")).json()).toEqual({ userId: OPERATOR });
      expect((await op("/me", { tok: { org: "org_test_a", role: "member" } })).status).toBe(200);
      expect((await req("/operator/me", { tok: { sub: "user_other_operator", org: null } })).status).toBe(200);
    });

    it("rejects operator tokens minted for another origin, and no operators means nobody gets in", async () => {
      expect((await op("/me", { tok: { azp: "https://evil.example" } })).status).toBe(401);
      const env = { ...h.env, OPERATOR_USER_IDS: "" };
      const res = await app.request("/v1/operator/me", { headers: { origin: DASHBOARD_ORIGIN, authorization: `Bearer ${await issuer.token({ sub: OPERATOR })}` } }, env);
      expect(res.status).toBe(403);
    });

    it("answers CORS preflight for the dashboard origin only, and responses are not cached", async () => {
      const ok = await app.request("/v1/operator/tenants/x/org", { method: "OPTIONS", headers: { origin: DASHBOARD_ORIGIN } }, h.env);
      expect(ok.status).toBe(204);
      expect(ok.headers.get("access-control-allow-methods")).toContain("PUT");
      const bad = await app.request("/v1/operator/me", { method: "OPTIONS", headers: { origin: "https://evil.example" } }, h.env);
      expect(bad.headers.get("access-control-allow-origin")).toBeNull();
      const me = await op("/me");
      expect(me.headers.get("cache-control")).toBe("private, no-store");
      expect(me.headers.get("access-control-allow-origin")).toBe(DASHBOARD_ORIGIN);
    });
  });

  it("overview lists every tenant with counts", async () => {
    const o = OperatorOverview.parse(await (await op("/overview")).json());
    expect(o.tenants.map((t) => [t.name, t.clerkOrgId, t.leadCount, t.newCount, t.overdueCount])).toEqual([
      ["Alpha Kitchens", "org_test_a", 1, 1, 1],
      ["Bravo Baths", null, 0, 0, 0],
    ]);
    expect(o.requests).toEqual([]);
  });

  it("the bell has new leads, overdue tenants and link requests, and no lead contact details", async () => {
    expect((await req("/onboarding/link-request", { method: "POST", body: { orgName: "Bravo Baths Pty Ltd" }, tok: { org: "org_bravo_new", role: "admin" } })).status).toBe(200);
    const res = await op("/notifications");
    const text = await res.text();
    for (const secret of ["Private Person", "private@lead.example", "0400111222", "private message"]) expect(text).not.toContain(secret);
    const n = OperatorNotifications.parse(JSON.parse(text));
    expect(n.leads.map((l) => [l.tenantName, l.projectLabel, l.suburb])).toEqual([["Alpha Kitchens", "Kitchen", "Paddington"]]);
    expect(n.overdue).toEqual([{ tenantId: A.tenantId, tenantName: "Alpha Kitchens", count: 1 }]);
    expect(n.pendingRequests.map((r) => [r.orgId, r.orgName])).toEqual([["org_bravo_new", "Bravo Baths Pty Ltd"]]);
  });

  it("Link this business -> operator approves -> the business opens its dashboard", async () => {
    const biz: TokenOpts = { sub: "user_bravo_owner", org: "org_bravo_new", role: "admin" };
    const before = await req("/dashboard/me", { tok: biz });
    expect(before.status).toBe(403);
    expect(await before.json()).toEqual({ error: "org_not_linked", orgId: "org_bravo_new" });
    expect(LinkState.parse(await (await req("/onboarding/link-request", { tok: biz })).json())).toEqual({ state: "none" });
    // The org id comes from the token; a body org id is ignored.
    const sent = await req("/onboarding/link-request", { method: "POST", body: { orgName: "Bravo", orgId: "org_test_a" }, tok: biz });
    expect(await sent.json()).toEqual({ state: "pending" });
    expect((await req("/onboarding/link-request", { method: "POST", body: { orgName: "" }, tok: biz })).status).toBe(422);
    // Onboarding routes still need an org.
    expect((await req("/onboarding/link-request", { tok: { org: null } })).status).toBe(403);

    expect((await op(`/tenants/${B.tenantId}/org`, { method: "PUT", body: { orgId: "org_bravo_new" } })).status).toBe(200);
    expect(await (await req("/onboarding/link-request", { tok: biz })).json()).toEqual({ state: "linked" });
    const me = DashboardMe.parse(await (await req("/dashboard/me", { tok: biz })).json());
    expect(me.tenant.name).toBe("Bravo Baths");
    expect(OperatorOverview.parse(await (await op("/overview")).json()).requests).toEqual([]);
  });

  it("linking refuses bad codes, unknown tenants and orgs already in use", async () => {
    expect((await op(`/tenants/${B.tenantId}/org`, { method: "PUT", body: { orgId: "hello" } })).status).toBe(422);
    expect((await op(`/tenants/${B.tenantId}/org`, { method: "PUT", body: { orgId: "org_test_a" } })).status).toBe(409);
    expect((await op(`/tenants/00000000-0000-4000-8000-000000000000/org`, { method: "PUT", body: { orgId: "org_free_one" } })).status).toBe(404);
    expect((await op(`/tenants/not-a-uuid/org`, { method: "PUT", body: { orgId: "org_free_one" } })).status).toBe(404);
  });

  it("suspend shows the business a not-active error; resume restores it; unlink disconnects; all audited", async () => {
    const biz: TokenOpts = { org: "org_test_a", role: "member" };
    expect((await req("/dashboard/me", { tok: biz })).status).toBe(200);
    expect((await op(`/tenants/${A.tenantId}/suspend`, { method: "POST", body: { suspended: true } })).status).toBe(200);
    const off = await req("/dashboard/me", { tok: biz });
    expect(off.status).toBe(403);
    expect(await off.json()).toEqual({ error: "tenant_suspended" });
    expect(await (await req("/onboarding/link-request", { tok: biz })).json()).toEqual({ state: "suspended" });
    expect((await req("/dashboard/enquiries", { tok: biz })).status).toBe(403);
    expect((await op(`/tenants/${A.tenantId}/suspend`, { method: "POST", body: { suspended: false } })).status).toBe(200);
    expect((await req("/dashboard/me", { tok: biz })).status).toBe(200);
    expect((await op(`/tenants/${A.tenantId}/unlink`, { method: "POST" })).status).toBe(200);
    expect(await (await req("/dashboard/me", { tok: biz })).json()).toEqual({ error: "org_not_linked", orgId: "org_test_a" });
    const audit = (await (await op("/audit")).json()) as { items: Array<{ action: string; actor: string }> };
    expect(audit.items.map((a) => `${a.action}:${a.actor}`)).toEqual([`unlink:${OPERATOR}`, `resume:${OPERATOR}`, `suspend:${OPERATOR}`]);
  });

  it("decline marks the request declined for the business", async () => {
    const biz: TokenOpts = { org: "org_stranger_1" };
    await req("/onboarding/link-request", { method: "POST", body: { orgName: "Stranger" }, tok: biz });
    expect((await op("/link-requests/org_stranger_1/decline", { method: "POST" })).status).toBe(200);
    expect(await (await req("/onboarding/link-request", { tok: biz })).json()).toEqual({ state: "declined" });
    expect((await op("/link-requests/org_nobody_000/decline", { method: "POST" })).status).toBe(404);
  });

  it("onboards a new business with a site key and starter form, optionally linked", async () => {
    const bad = await op("/tenants", { method: "POST", body: { name: "G", notifyEmail: "nope", website: "ftp://x" } });
    expect(bad.status).toBe(422);
    expect(Object.keys(((await bad.json()) as { fields: object }).fields).sort()).toEqual(["name", "notifyEmail", "website"]);

    await req("/onboarding/link-request", { method: "POST", body: { orgName: "Gamma" }, tok: { org: "org_gamma_new" } });
    const res = await op("/tenants", {
      method: "POST",
      body: { name: "Gamma Kitchens", notifyEmail: "hi@gamma.example", website: "https://gamma.example/home", orgId: "org_gamma_new" },
    });
    expect(res.status).toBe(201);
    const created = TenantCreated.parse(await res.json());
    expect(created.siteKey).toMatch(/^pk_gamma_kitchens_[a-z0-9]{6}$/);
    // The new site serves widget config straight away, with the starter form and the website as allowed origin.
    const cfg = await app.request(`/v1/widget/config?key=${created.siteKey}`, { headers: { origin: "https://gamma.example" } }, h.env);
    expect(cfg.status).toBe(200);
    const body = (await cfg.json()) as { privacyUrl: string; consentText: string; form: { projects: unknown[] } };
    expect(body.privacyUrl).toBe("https://gamma.example/privacy/");
    expect(body.consentText).toContain("Gamma Kitchens");
    expect(body.form.projects.length).toBeGreaterThan(0);
    // Linked and the request cleared.
    expect((await req("/dashboard/me", { tok: { org: "org_gamma_new" } })).status).toBe(200);
    expect(OperatorOverview.parse(await (await op("/overview")).json()).requests).toEqual([]);
    expect((await op("/tenants", { method: "POST", body: { name: "Delta", notifyEmail: "d@d.example", website: "https://d.example", orgId: "org_gamma_new" } })).status).toBe(409);
  });
  describe("plans (D41)", () => {
    const planOf = async (tenantId: string) => OperatorOverview.parse(await (await op("/overview")).json()).tenants.find((t) => t.id === tenantId)!.billing;
    const asA: TokenOpts = { org: "org_test_a", role: "admin" };

    it("overview shows each business's plan, with no Stripe ids", async () => {
      await h.owner.query("UPDATE subscriptions SET plan = 'leads', source = 'stripe', stripe_customer_id = 'cus_private', stripe_subscription_id = 'sub_private', current_period_end = '2027-02-01T00:00:00Z' WHERE tenant_id = $1", [B.tenantId]);
      const res = await op("/overview");
      const text = await res.text();
      expect(text).not.toMatch(/cus_private|sub_private/);
      const o = OperatorOverview.parse(JSON.parse(text));
      expect(o.tenants.find((t) => t.id === A.tenantId)!.billing).toEqual({
        plan: "managed", source: "operator", status: "active", currentPeriodEnd: null, cancelAtPeriodEnd: false, stripeManaged: false,
        modules: ["analytics", "enquiries", "content", "ai"], granted: [], revoked: [],
      });
      expect(o.tenants.find((t) => t.id === B.tenantId)!.billing).toMatchObject({ plan: "leads", source: "stripe", stripeManaged: true, currentPeriodEnd: "2027-02-01T00:00:00.000Z", modules: ["analytics", "enquiries"] });
    });

    it("setting a plan locks and unlocks the business's dashboard routes straight away, audited", async () => {
      expect((await req("/dashboard/enquiries", { tok: asA })).status).toBe(200);
      expect((await op(`/tenants/${A.tenantId}/plan`, { method: "PUT", body: { plan: "free" } })).status).toBe(200);
      const locked = await req("/dashboard/enquiries", { tok: asA });
      expect([locked.status, await locked.json()]).toEqual([402, { error: "module_locked", module: "enquiries" }]);
      expect(DashboardMe.parse(await (await req("/dashboard/me", { tok: asA })).json()).entitlements).toMatchObject({ plan: "free", source: "free", modules: ["analytics"] });
      // The website form of a business without the enquiry tracker falls back to the site's own form (D6).
      expect((await app.request("/v1/widget/config?key=pk_op_api_tenant_a", { headers: { origin: ORIGIN } }, h.env)).status).toBe(402);

      expect((await op(`/tenants/${A.tenantId}/plan`, { method: "PUT", body: { plan: "leads" } })).status).toBe(200);
      expect((await req("/dashboard/enquiries", { tok: asA })).status).toBe(200);
      expect(await planOf(A.tenantId)).toMatchObject({ plan: "leads", source: "operator", stripeManaged: false });
      expect(await planOf(B.tenantId)).toMatchObject({ plan: "managed" });
      const audit = (await (await op("/audit")).json()) as { items: Array<{ action: string; actor: string; tenantId: string; detail: unknown }> };
      expect(audit.items.slice(0, 2).map((a) => [a.action, a.actor, a.tenantId, a.detail])).toEqual([
        ["set_plan", OPERATOR, A.tenantId, { from: "free", to: "leads" }],
        ["set_plan", OPERATOR, A.tenantId, { from: "managed", to: "free" }],
      ]);
    });

    it("a plan cannot be set by hand while Stripe is billing the business", async () => {
      await h.owner.query("UPDATE subscriptions SET plan = 'leads', source = 'stripe', stripe_customer_id = 'cus_b', stripe_subscription_id = 'sub_b' WHERE tenant_id = $1", [B.tenantId]);
      const res = await op(`/tenants/${B.tenantId}/plan`, { method: "PUT", body: { plan: "managed" } });
      expect([res.status, await res.json()]).toEqual([409, { error: "stripe_subscription_active" }]);
      expect(await planOf(B.tenantId)).toMatchObject({ plan: "leads", source: "stripe" });
    });

    it("one module can be added or removed on top of the plan", async () => {
      await op(`/tenants/${A.tenantId}/plan`, { method: "PUT", body: { plan: "free" } });
      expect((await op(`/tenants/${A.tenantId}/modules/enquiries`, { method: "PUT", body: { mode: "grant" } })).status).toBe(200);
      expect((await req("/dashboard/enquiries", { tok: asA })).status).toBe(200);
      expect(await planOf(A.tenantId)).toMatchObject({ plan: "free", modules: ["analytics", "enquiries"], granted: ["enquiries"], revoked: [] });
      await op(`/tenants/${A.tenantId}/modules/enquiries`, { method: "PUT", body: { mode: "revoke" } });
      expect((await req("/dashboard/enquiries", { tok: asA })).status).toBe(402);
      await op(`/tenants/${A.tenantId}/modules/enquiries`, { method: "PUT", body: { mode: "clear" } });
      expect(await planOf(A.tenantId)).toMatchObject({ modules: ["analytics"], granted: [], revoked: [] });
    });

    it("refuses bad input, unknown tenants and anyone who is not an operator", async () => {
      const missing = "00000000-0000-4000-8000-000000000000";
      expect((await op(`/tenants/${A.tenantId}/plan`, { method: "PUT", body: { plan: "platinum" } })).status).toBe(422);
      expect((await op(`/tenants/${A.tenantId}/plan`, { method: "PUT", body: {} })).status).toBe(422);
      expect((await op(`/tenants/${missing}/plan`, { method: "PUT", body: { plan: "free" } })).status).toBe(404);
      expect((await op(`/tenants/not-a-uuid/plan`, { method: "PUT", body: { plan: "free" } })).status).toBe(404);
      expect((await op(`/tenants/${A.tenantId}/modules/billing`, { method: "PUT", body: { mode: "grant" } })).status).toBe(422);
      expect((await op(`/tenants/${A.tenantId}/modules/ai`, { method: "PUT", body: { mode: "toggle" } })).status).toBe(422);
      expect((await op(`/tenants/${missing}/modules/ai`, { method: "PUT", body: { mode: "grant" } })).status).toBe(404);
      // A business admin cannot change their own plan through the operator routes.
      expect((await req(`/operator/tenants/${A.tenantId}/plan`, { method: "PUT", body: { plan: "pro" }, tok: asA })).status).toBe(403);
      expect((await req(`/operator/tenants/${A.tenantId}/modules/ai`, { method: "PUT", body: { mode: "grant" }, tok: asA })).status).toBe(403);
      expect((await req(`/operator/tenants/${A.tenantId}/plan`, { method: "PUT", body: { plan: "pro" }, token: null })).status).toBe(401);
      expect(await planOf(A.tenantId)).toMatchObject({ plan: "managed", granted: [], revoked: [] });
      expect(((await (await op("/audit")).json()) as { items: unknown[] }).items).toEqual([]);
    });
  });

  describe("plan features (D62)", () => {
    const asA: TokenOpts = { org: "org_test_a", role: "admin" };
    const grid = async () => PlanFeatures.parse(await (await op("/plan-features")).json());
    const publicPlans = async () => PublicPlans.parse(await (await app.request("/v1/plans", {}, h.env)).json());
    const restore = () => h.owner.query("UPDATE plan_features SET modules = pulse_plan_default_modules(plan_id), updated_by = NULL");
    beforeEach(async () => {
      await restore();
      Object.assign(h.env, { BILLING_PRICES_AUD: "leads:29,site:59,pro:99" });
    });
    afterAll(async () => {
      if (h) await restore();
    });

    it("starts as the map that was in code: every plan, its modules, defaults and how many businesses are on it", async () => {
      const g = await grid();
      expect(g.plans.map((p) => [p.plan, p.modules, p.businesses])).toEqual([
        ["free", [...PLANS.free.modules], 0],
        ["leads", [...PLANS.leads.modules], 0],
        ["site", [...PLANS.site.modules], 0],
        ["pro", [...PLANS.pro.modules], 0],
        ["managed", [...PLANS.managed.modules], 2],
      ]);
      for (const p of g.plans) expect(p.defaults, p.plan).toEqual(p.modules);
    });

    it("a save changes gating for every business on the plan, the plan page, the sign-up plan step and the public list", async () => {
      await op(`/tenants/${A.tenantId}/plan`, { method: "PUT", body: { plan: "free" } });
      expect((await req("/dashboard/enquiries", { tok: asA })).status).toBe(402);

      const res = await op("/plan-features", { method: "PUT", body: { plans: [{ plan: "free", modules: ["enquiries", "analytics"] }, { plan: "leads", modules: ["analytics"] }] } });
      expect(res.status).toBe(200);
      const saved = PlanFeatures.parse(await res.json());
      expect(saved.plans.find((p) => p.plan === "free")).toEqual({ plan: "free", modules: ["analytics", "enquiries"], defaults: ["analytics"], businesses: 1 });
      expect(saved.plans.find((p) => p.plan === "site")!.modules).toEqual([...PLANS.site.modules]); // left out: unchanged

      // Gating follows at once: the Free business now has the enquiry tracker.
      expect((await req("/dashboard/enquiries", { tok: asA })).status).toBe(200);
      const me = DashboardMe.parse(await (await req("/dashboard/me", { tok: asA })).json());
      expect(me.entitlements.modules).toEqual(["analytics", "enquiries"]);

      // The plan page lists what each plan includes now, with a line that matches.
      const billing = BillingOverview.parse(await (await req("/dashboard/billing", { tok: asA })).json());
      expect(billing.plans.map((p) => [p.id, p.modules])).toEqual([
        ["free", ["analytics", "enquiries"]],
        ["leads", ["analytics"]],
        ["site", [...PLANS.site.modules]],
        ["pro", [...PLANS.pro.modules]],
      ]);
      expect(billing.plans[0]!.summary).toBe("Website analytics and enquiry tracker.");
      expect(billing.plans[1]!.summary).toBe("Website analytics.");
      expect(billing.plans[2]!.summary).toBe(PLANS.site.summary); // untouched plans keep their own line
      // Prices are not part of this.
      expect(billing.plans.map((p) => p.priceAud)).toEqual([0, 29, 59, 99]);

      const onboarding = (await (await req("/onboarding/plans", { tok: { sub: "user_new", org: "org_brand_new", role: "admin" } })).json()) as BillingOverview;
      expect(onboarding.plans[0]!.modules).toEqual(["analytics", "enquiries"]);

      const pub = await publicPlans();
      expect(pub.plans.map((p) => [p.id, p.modules])).toEqual(billing.plans.map((p) => [p.id, p.modules]));
      expect(pub.liveModules).toEqual(["analytics", "enquiries", "content"]);

      const audit = ((await (await op("/audit")).json()) as { items: Array<{ action: string; actor: string; tenantId: string | null; detail: unknown }> }).items;
      expect(audit[0]).toMatchObject({
        action: "set_plan_features",
        actor: OPERATOR,
        tenantId: null,
        detail: { changes: [{ plan: "free", from: ["analytics"], to: ["analytics", "enquiries"] }, { plan: "leads", from: ["analytics", "enquiries"], to: ["analytics"] }] },
      });
    });

    it("a business's own override still wins over the plan", async () => {
      // Both businesses are Managed. Take content out of Managed, but keep it for B by hand.
      await op(`/tenants/${B.tenantId}/modules/content`, { method: "PUT", body: { mode: "grant" } });
      await op(`/tenants/${A.tenantId}/modules/analytics`, { method: "PUT", body: { mode: "revoke" } });
      await op("/plan-features", { method: "PUT", body: { plans: [{ plan: "managed", modules: ["analytics", "enquiries"] }] } });
      const o = OperatorOverview.parse(await (await op("/overview")).json());
      expect(o.tenants.find((t) => t.id === A.tenantId)!.billing.modules).toEqual(["enquiries"]);
      expect(o.tenants.find((t) => t.id === B.tenantId)!.billing.modules).toEqual(["analytics", "enquiries", "content"]);
    });

    it("reset goes back to the defaults and is audited", async () => {
      await op("/plan-features", { method: "PUT", body: { plans: [{ plan: "managed", modules: [] }] } });
      expect((await req("/dashboard/enquiries", { tok: asA })).status).toBe(402);
      const res = await op("/plan-features/reset", { method: "POST", body: {} });
      expect(res.status).toBe(200);
      const g = PlanFeatures.parse(await res.json());
      for (const p of g.plans) expect(p.modules, p.plan).toEqual(p.defaults);
      expect((await req("/dashboard/enquiries", { tok: asA })).status).toBe(200);
      const audit = ((await (await op("/audit")).json()) as { items: Array<{ action: string }> }).items;
      expect(audit.map((a) => a.action)).toEqual(["reset_plan_features", "set_plan_features"]);
    });

    it("the public list needs no sign-in, carries no tenant data and may be cached", async () => {
      const res = await app.request("/v1/plans", {}, h.env);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("public, max-age=300");
      const body = (await res.json()) as Record<string, unknown>;
      expect(Object.keys(body).sort()).toEqual(["gst", "liveModules", "plans"]);
      expect(PublicPlans.parse(body).plans.map((p) => p.id)).toEqual(["free", "leads", "site", "pro"]);
    });

    it("refuses bad input and anyone who is not an operator, and writes nothing", async () => {
      const put = (body: unknown) => op("/plan-features", { method: "PUT", body });
      expect((await put({})).status).toBe(422);
      expect((await put({ plans: [] })).status).toBe(422);
      expect((await put({ plans: [{ plan: "platinum", modules: [] }] })).status).toBe(422);
      expect((await put({ plans: [{ plan: "free", modules: ["billing"] }] })).status).toBe(422);
      expect((await put({ plans: [{ plan: "free", modules: [] }, { plan: "free", modules: ["ai"] }] })).status).toBe(422);
      expect((await req("/operator/plan-features", { tok: asA })).status).toBe(403);
      expect((await req("/operator/plan-features", { method: "PUT", body: { plans: [{ plan: "free", modules: ["ai"] }] }, tok: asA })).status).toBe(403);
      expect((await req("/operator/plan-features/reset", { method: "POST", body: {}, tok: asA })).status).toBe(403);
      expect((await req("/operator/plan-features", { method: "PUT", body: { plans: [{ plan: "free", modules: ["ai"] }] }, token: null })).status).toBe(401);
      const g = await grid();
      for (const p of g.plans) expect(p.modules, p.plan).toEqual(p.defaults);
      expect(((await (await op("/audit")).json()) as { items: unknown[] }).items).toEqual([]);
    });
  });
});
