/**
 * Operator path (D28-D31) against real Postgres, as pulse_app (no BYPASSRLS). Proves the operator functions
 * are the only cross-tenant door, that they never return lead contact details, that every change is audited,
 * and that the operator tables stay closed to the app role.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { provisionSite } from "./admin";
import { connect, type PgClient } from "./client";
import { planModules, tenantEntitlements } from "./billing";
import { OperatorError, operatorRepo, orgAccess, requestLink } from "./operator";
import { inTenant } from "./repositories";
import { resetTestDatabase, testDatabaseUrl } from "./testing";

const serverUrl = testDatabaseUrl();
const OP = "user_operator_1";
const ORG_A = "org_aaaaaaaaaaaaaaaaaaaa";
const ORG_NEW = "org_newbusiness0000001";

const site = (key: string, name: string, clerkOrgId?: string) => ({
  tenant: { name, notifyEmail: `${key}@business.example`, ...(clerkOrgId ? { clerkOrgId } : {}) },
  site: {
    key,
    name,
    allowedOrigins: ["https://site.example"],
    privacyUrl: "https://site.example/privacy/",
    consentText: "I agree.",
    formConfig: { projects: [{ value: "kitchen", label: "Kitchen" }], budgets: [], timings: [] },
  },
});

describe.skipIf(!serverUrl)("operator functions (real Postgres, app role)", () => {
  let owner: PgClient;
  let app: PgClient;
  let A: { tenantId: string; siteId: string };
  let B: { tenantId: string; siteId: string };

  beforeAll(async () => {
    const urls = await resetTestDatabase(serverUrl!, "pulse_test_operator");
    owner = await connect(urls.ownerUrl);
    app = await connect(urls.appUrl);
  });
  afterAll(async () => {
    await app?.end();
    await owner?.end();
  });
  beforeEach(async () => {
    await owner.query("TRUNCATE tenants, operator_audit, link_requests CASCADE");
    A = await provisionSite(owner, site("pk_op_tenant_a1", "Alpha Reno", ORG_A));
    B = await provisionSite(owner, site("pk_op_tenant_b1", "Beta Baths"));
    await inTenant(app, B.tenantId, (r) =>
      r.enquiries.create({
        siteId: B.siteId,
        project: "kitchen",
        projectLabel: "Kitchen",
        suburb: "Bulimba",
        name: "Secret Name",
        email: "secret@lead.example",
        phone: "0400000000",
        message: "secret message",
        consentText: "I agree.",
        consentedAt: new Date(),
      }),
    );
  });

  it("operator tables are closed to the app role (RLS forced, no grants)", async () => {
    await expect(app.query("SELECT * FROM operator_audit")).rejects.toThrow(/permission denied/);
    await expect(app.query("SELECT * FROM link_requests")).rejects.toThrow(/permission denied/);
    await expect(app.query("INSERT INTO operator_audit (actor, action) VALUES ('x','x')")).rejects.toThrow(/permission denied/);
    const forced = await owner.query<{ relname: string }>(
      "SELECT relname FROM pg_class WHERE relname IN ('operator_audit','link_requests') AND relrowsecurity AND relforcerowsecurity",
    );
    expect(forced.rows.map((r) => r.relname).sort()).toEqual(["link_requests", "operator_audit"]);
  });

  it("tenants() gives every tenant with counts; the app role alone still sees no tenant rows", async () => {
    const rows = await operatorRepo(app, OP).tenants();
    expect(rows.map((t) => [t.name, t.clerkOrgId, t.leadCount, t.newCount, t.siteKeys])).toEqual([
      ["Alpha Reno", ORG_A, 0, 0, ["pk_op_tenant_a1"]],
      ["Beta Baths", null, 1, 1, ["pk_op_tenant_b1"]],
    ]);
    expect((await app.query("SELECT * FROM tenants")).rows).toEqual([]);
  });

  it("recentLeads() never returns lead contact details", async () => {
    const [l] = await operatorRepo(app, OP).recentLeads();
    expect(l).toMatchObject({ tenantName: "Beta Baths", projectLabel: "Kitchen", suburb: "Bulimba", status: "new" });
    const json = JSON.stringify(l);
    for (const secret of ["Secret Name", "secret@lead.example", "0400000000", "secret message"]) expect(json).not.toContain(secret);
    const cols = await owner.query<{ c: string }>(
      "SELECT unnest(proargnames) AS c FROM pg_proc WHERE proname = 'pulse_op_recent_leads'",
    );
    expect(cols.rows.map((r) => r.c)).not.toEqual(expect.arrayContaining(["name", "email", "phone", "message"]));
  });

  it("link request -> approve: org gets the tenant, the request clears, the change is audited", async () => {
    expect(await orgAccess(app, ORG_NEW)).toEqual({ state: "unlinked", request: null });
    expect(await requestLink(app, ORG_NEW, "user_biz", "Beta Baths Pty Ltd")).toBe("pending");
    expect(await orgAccess(app, ORG_NEW)).toEqual({ state: "unlinked", request: "pending" });
    const op = operatorRepo(app, OP);
    expect((await op.linkRequests()).map((r) => [r.orgId, r.orgName, r.status])).toEqual([[ORG_NEW, "Beta Baths Pty Ltd", "pending"]]);

    await op.link(B.tenantId, ORG_NEW);
    expect(await orgAccess(app, ORG_NEW)).toEqual({ state: "linked", tenantId: B.tenantId, suspended: false });
    expect(await op.linkRequests()).toEqual([]);
    expect(await requestLink(app, ORG_NEW, "user_biz", "again")).toBe("linked");
    const [a] = await op.audit();
    expect(a).toMatchObject({ actor: OP, action: "link", tenantId: B.tenantId, detail: { orgId: ORG_NEW, previousOrgId: null } });
  });

  it("an org can be linked to only one tenant", async () => {
    await expect(operatorRepo(app, OP).link(B.tenantId, ORG_A)).rejects.toEqual(new OperatorError("org_in_use"));
    await expect(operatorRepo(app, OP).link(B.tenantId, "not-an-org")).rejects.toEqual(new OperatorError("invalid_org_id"));
    await expect(operatorRepo(app, OP).link("00000000-0000-0000-0000-000000000000", ORG_NEW)).rejects.toEqual(new OperatorError("tenant_not_found"));
    expect(await operatorRepo(app, OP).audit()).toEqual([]);
  });

  it("suspend / resume and unlink are audited and change what the org may do", async () => {
    const op = operatorRepo(app, OP);
    await op.setSuspended(A.tenantId, true);
    expect(await orgAccess(app, ORG_A)).toEqual({ state: "linked", tenantId: A.tenantId, suspended: true });
    await op.setSuspended(A.tenantId, false);
    expect(await orgAccess(app, ORG_A)).toEqual({ state: "linked", tenantId: A.tenantId, suspended: false });
    await op.unlink(A.tenantId);
    expect(await orgAccess(app, ORG_A)).toEqual({ state: "unlinked", request: null });
    expect((await op.audit()).map((a) => a.action)).toEqual(["unlink", "resume", "suspend"]);
    expect((await op.audit())[0]!.detail).toEqual({ previousOrgId: ORG_A });
  });

  it("declined requests show as declined and can be asked again", async () => {
    const op = operatorRepo(app, OP);
    await requestLink(app, ORG_NEW, "user_biz", "Stranger Co");
    await op.declineRequest(ORG_NEW);
    expect(await orgAccess(app, ORG_NEW)).toEqual({ state: "unlinked", request: "declined" });
    await requestLink(app, ORG_NEW, "user_biz", "Stranger Co");
    expect(await orgAccess(app, ORG_NEW)).toEqual({ state: "unlinked", request: "pending" });
    await expect(op.declineRequest("org_missing000000")).rejects.toEqual(new OperatorError("request_not_found"));
  });

  it("link requests are capped at 200 rows", async () => {
    await owner.query(
      "INSERT INTO link_requests (org_id, user_id, org_name) SELECT 'org_fill' || lpad(g::text, 8, '0'), 'u', 'n' FROM generate_series(1, 200) g",
    );
    await expect(requestLink(app, ORG_NEW, "u", "n")).rejects.toEqual(new OperatorError("too_many_requests"));
    expect(await requestLink(app, "org_fill00000001", "u", "n")).toBe("pending"); // existing rows may still re-ask
  });

  it("createTenant onboards a tenant + site + key, linked, audited; duplicates are refused", async () => {
    await requestLink(app, ORG_NEW, "user_biz", "Gamma");
    const op = operatorRepo(app, OP);
    const input = {
      name: "Gamma Kitchens",
      notifyEmail: "hi@gamma.example",
      siteKey: "pk_gamma_kitchens_x1",
      siteName: "Gamma Kitchens",
      allowedOrigins: ["https://gamma.example"],
      privacyUrl: "https://gamma.example/privacy/",
      consentText: "I agree.",
      formConfig: { projects: [{ value: "general", label: "General enquiry" }], budgets: [], timings: [] },
      orgId: ORG_NEW,
    };
    const g = await op.createTenant(input);
    expect(await orgAccess(app, ORG_NEW)).toEqual({ state: "linked", tenantId: g.tenantId, suspended: false });
    expect(await op.linkRequests()).toEqual([]);
    await inTenant(app, g.tenantId, async (r) => expect((await r.sites.get(g.siteId))?.allowedOrigins).toEqual(["https://gamma.example"]));
    expect((await op.audit())[0]).toMatchObject({ action: "create_tenant", tenantId: g.tenantId });
    await expect(op.createTenant({ ...input, orgId: null })).rejects.toEqual(new OperatorError("site_key_in_use"));
    await expect(op.createTenant({ ...input, siteKey: "pk_gamma_other_x2" })).rejects.toEqual(new OperatorError("org_in_use"));
  });
  describe("plans (D41)", () => {
    const planOf = async (tenantId: string) => (await operatorRepo(app, OP).plans()).find((p) => p.tenantId === tenantId)!;

    it("plans() lists every tenant's plan and modules, with no Stripe ids", async () => {
      await owner.query("UPDATE subscriptions SET stripe_customer_id = 'cus_secret', stripe_subscription_id = 'sub_secret', plan = 'leads', source = 'stripe' WHERE tenant_id = $1", [B.tenantId]);
      const plans = await operatorRepo(app, OP).plans();
      expect(plans).toHaveLength(2);
      expect(await planOf(A.tenantId)).toMatchObject({ plan: "managed", source: "operator", status: "active", hasStripeSubscription: false, modules: ["analytics", "enquiries", "content", "ai"], granted: [], revoked: [] });
      expect(await planOf(B.tenantId)).toMatchObject({ plan: "leads", source: "stripe", hasStripeSubscription: true, modules: ["analytics", "enquiries"] });
      expect(JSON.stringify(plans)).not.toMatch(/cus_secret|sub_secret/);
    });

    it("setPlan changes what the tenant may use, is audited, and touches no other tenant", async () => {
      const op = operatorRepo(app, OP);
      await op.setPlan(A.tenantId, "free");
      expect(await planOf(A.tenantId)).toMatchObject({ plan: "free", source: "free", status: "active", modules: ["analytics"] });
      expect(await planOf(B.tenantId)).toMatchObject({ plan: "managed" });
      await op.setPlan(A.tenantId, "leads");
      expect(await planOf(A.tenantId)).toMatchObject({ plan: "leads", source: "operator", modules: ["analytics", "enquiries"] });
      const audit = await op.audit();
      expect(audit.slice(0, 2).map((a) => [a.action, a.tenantId, a.actor, a.detail])).toEqual([
        ["set_plan", A.tenantId, OP, { from: "free", to: "leads" }],
        ["set_plan", A.tenantId, OP, { from: "managed", to: "free" }],
      ]);
    });

    it("setPlan is refused while a Stripe subscription is running, and allowed once it has ended", async () => {
      const op = operatorRepo(app, OP);
      await owner.query("UPDATE subscriptions SET plan = 'leads', source = 'stripe', status = 'past_due', stripe_customer_id = 'cus_b', stripe_subscription_id = 'sub_b', current_period_end = now() WHERE tenant_id = $1", [B.tenantId]);
      await expect(op.setPlan(B.tenantId, "managed")).rejects.toEqual(new OperatorError("stripe_subscription_active"));
      expect(await planOf(B.tenantId)).toMatchObject({ plan: "leads", source: "stripe" });
      expect(await op.audit()).toEqual([]);
      await owner.query("UPDATE subscriptions SET status = 'canceled' WHERE tenant_id = $1", [B.tenantId]);
      await op.setPlan(B.tenantId, "managed");
      expect(await planOf(B.tenantId)).toMatchObject({ plan: "managed", source: "operator", status: "active", hasStripeSubscription: false, currentPeriodEnd: null });
      // The Stripe customer is kept so the business can still open its invoices and subscribe again.
      const { rows } = await owner.query("SELECT stripe_customer_id, stripe_subscription_id FROM subscriptions WHERE tenant_id = $1", [B.tenantId]);
      expect(rows[0]).toEqual({ stripe_customer_id: "cus_b", stripe_subscription_id: null });
    });

    it("setModule grants, revokes and clears one module on top of the plan, audited", async () => {
      const op = operatorRepo(app, OP);
      await op.setPlan(A.tenantId, "free");
      await op.setModule(A.tenantId, "enquiries", "grant");
      expect(await planOf(A.tenantId)).toMatchObject({ modules: ["analytics", "enquiries"], granted: ["enquiries"], revoked: [] });
      await op.setModule(A.tenantId, "enquiries", "revoke");
      await op.setModule(A.tenantId, "analytics", "revoke");
      expect(await planOf(A.tenantId)).toMatchObject({ modules: [], granted: [], revoked: ["analytics", "enquiries"] });
      await op.setModule(A.tenantId, "enquiries", "clear");
      await op.setModule(A.tenantId, "analytics", "clear");
      expect(await planOf(A.tenantId)).toMatchObject({ modules: ["analytics"], granted: [], revoked: [] });
      expect(await planOf(B.tenantId)).toMatchObject({ granted: [], revoked: [] });
      expect((await op.audit())[0]).toMatchObject({ action: "set_module", tenantId: A.tenantId, detail: { module: "analytics", mode: "clear" } });
      const { rows } = await owner.query("SELECT by_user_id FROM entitlement_overrides");
      expect(rows).toEqual([]);
    });

    it("bad input is refused and nothing is written", async () => {
      const op = operatorRepo(app, OP);
      const missing = "00000000-0000-4000-8000-000000000000";
      await expect(op.setPlan(A.tenantId, "platinum")).rejects.toEqual(new OperatorError("unknown_plan"));
      await expect(op.setPlan(missing, "free")).rejects.toEqual(new OperatorError("tenant_not_found"));
      await expect(op.setModule(A.tenantId, "billing", "grant")).rejects.toEqual(new OperatorError("unknown_module"));
      await expect(op.setModule(A.tenantId, "ai", "toggle" as never)).rejects.toEqual(new OperatorError("unknown_mode"));
      await expect(op.setModule(missing, "ai", "grant")).rejects.toEqual(new OperatorError("tenant_not_found"));
      expect(await op.audit()).toEqual([]);
    });

    it("the app role still cannot write plans or overrides directly", async () => {
      await expect(app.query("UPDATE subscriptions SET plan = 'pro'")).rejects.toThrow(/permission denied/);
      await expect(app.query("INSERT INTO entitlement_overrides (tenant_id, module, granted) VALUES ($1, 'ai', true)", [A.tenantId])).rejects.toThrow(/permission denied/);
    });
  });

  describe("plan features (D62)", () => {
    const DEFAULTS = {
      free: ["analytics"],
      leads: ["analytics", "enquiries"],
      site: ["analytics", "enquiries", "content"],
      pro: ["analytics", "enquiries", "content", "ai"],
      managed: ["analytics", "enquiries", "content", "ai"],
    };
    const mapNow = async () => Object.fromEntries((await operatorRepo(app, OP).planFeatures()).map((r) => [r.plan, r.modules]));
    const modulesOf = async (tenantId: string) => (await tenantEntitlements(app, tenantId))!.modules;

    beforeEach(async () => {
      await owner.query("UPDATE plan_features SET modules = pulse_plan_default_modules(plan_id), updated_by = NULL");
      await owner.query("DELETE FROM entitlement_overrides");
    });
    afterAll(async () => {
      await owner?.query("UPDATE plan_features SET modules = pulse_plan_default_modules(plan_id), updated_by = NULL");
    });

    it("is seeded with the map that was in code, so nothing changes until the operator edits it", async () => {
      const op = operatorRepo(app, OP);
      const rows = await op.planFeatures();
      expect(rows.map((r) => r.plan)).toEqual(["free", "leads", "site", "pro", "managed"]);
      expect(Object.fromEntries(rows.map((r) => [r.plan, r.modules]))).toEqual(DEFAULTS);
      expect(Object.fromEntries(rows.map((r) => [r.plan, r.defaults]))).toEqual(DEFAULTS);
      expect(await planModules(app)).toEqual(DEFAULTS);
      // Both tenants are provisioned as managed.
      expect(rows.find((r) => r.plan === "managed")!.businesses).toBe(2);
      expect(rows.find((r) => r.plan === "free")!.businesses).toBe(0);
      expect((await owner.query("SELECT count(*)::int AS n FROM plan_features")).rows[0].n).toBe(5);
    });

    it("a saved map changes what every business on that plan may use, straight away, and is audited once", async () => {
      const op = operatorRepo(app, OP);
      await op.setPlan(A.tenantId, "free");
      await owner.query("DELETE FROM operator_audit");
      expect(await modulesOf(A.tenantId)).toEqual(["analytics"]);

      // Sent out of order and with a repeat: stored once each, in the one order.
      expect(await op.setPlanFeatures({ free: ["enquiries", "analytics", "enquiries"], managed: ["analytics", "enquiries", "content"] })).toBe(2);
      expect(await modulesOf(A.tenantId)).toEqual(["analytics", "enquiries"]);
      expect(await modulesOf(B.tenantId)).toEqual(["analytics", "enquiries", "content"]);
      expect(await mapNow()).toEqual({ ...DEFAULTS, free: ["analytics", "enquiries"], managed: ["analytics", "enquiries", "content"] });
      expect((await planModules(app)).free).toEqual(["analytics", "enquiries"]);
      // The public site-key look-up and the follow-up cron read the same map.
      expect((await app.query("SELECT modules FROM pulse_site_for_key('pk_op_tenant_a1')")).rows[0].modules).toEqual(["analytics", "enquiries"]);

      const audit = await op.audit();
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        actor: OP,
        action: "set_plan_features",
        tenantId: null,
        detail: {
          changes: [
            { plan: "free", from: ["analytics"], to: ["analytics", "enquiries"] },
            { plan: "managed", from: DEFAULTS.managed, to: ["analytics", "enquiries", "content"] },
          ],
        },
      });
      const { rows } = await owner.query("SELECT updated_by FROM plan_features WHERE plan_id = 'free'");
      expect(rows[0].updated_by).toBe(OP);
    });

    it("saving what is already there changes nothing and writes no audit row", async () => {
      const op = operatorRepo(app, OP);
      expect(await op.setPlanFeatures(DEFAULTS)).toBe(0);
      expect(await op.setPlanFeatures({})).toBe(0);
      expect(await op.audit()).toEqual([]);
    });

    it("a plan can be emptied, and a per-business override still wins either way", async () => {
      const op = operatorRepo(app, OP);
      await op.setPlanFeatures({ managed: [] });
      expect(await modulesOf(A.tenantId)).toEqual([]);
      await op.setModule(A.tenantId, "ai", "grant");
      expect(await modulesOf(A.tenantId)).toEqual(["ai"]);
      expect(await modulesOf(B.tenantId)).toEqual([]);
      await op.setPlanFeatures({ managed: ["analytics", "enquiries", "content", "ai"] });
      await op.setModule(A.tenantId, "content", "revoke");
      expect(await modulesOf(A.tenantId)).toEqual(["analytics", "enquiries", "ai"]);
      expect(await modulesOf(B.tenantId)).toEqual(DEFAULTS.managed);
    });

    it("reset puts every plan back to its default, audited with what changed", async () => {
      const op = operatorRepo(app, OP);
      await op.setPlanFeatures({ free: [], leads: ["analytics", "enquiries", "ai"] });
      await owner.query("DELETE FROM operator_audit");
      expect(await op.resetPlanFeatures()).toBe(2);
      expect(await mapNow()).toEqual(DEFAULTS);
      expect(await op.audit()).toMatchObject([
        { action: "reset_plan_features", tenantId: null, detail: { changes: [{ plan: "free", from: [], to: ["analytics"] }, { plan: "leads", from: ["analytics", "enquiries", "ai"], to: DEFAULTS.leads }] } },
      ]);
      expect(await op.resetPlanFeatures()).toBe(0);
      expect(await op.audit()).toHaveLength(1);
    });

    it("a plan without a row falls back to its default", async () => {
      await owner.query("DELETE FROM plan_features WHERE plan_id = 'leads'");
      expect((await mapNow()).leads).toEqual(DEFAULTS.leads);
      await owner.query("INSERT INTO plan_features (plan_id, modules) VALUES ('leads', pulse_plan_default_modules('leads'))");
    });

    it("bad input is refused and nothing is written", async () => {
      const op = operatorRepo(app, OP);
      await expect(op.setPlanFeatures({ platinum: ["analytics"] })).rejects.toEqual(new OperatorError("unknown_plan"));
      await expect(op.setPlanFeatures({ free: ["analytics"], leads: ["billing"] })).rejects.toEqual(new OperatorError("unknown_module"));
      await expect(app.query("SELECT pulse_op_set_plan_features($1, $2::jsonb)", [OP, JSON.stringify({ free: "analytics" })])).rejects.toThrow(/unknown_module/);
      await expect(app.query("SELECT pulse_op_set_plan_features($1, $2::jsonb)", [OP, JSON.stringify(["free"])])).rejects.toThrow(/unknown_plan/);
      expect(await mapNow()).toEqual(DEFAULTS);
      expect(await op.audit()).toEqual([]);
    });

    it("the app role cannot read or write the table, or call the internal function", async () => {
      await expect(app.query("SELECT * FROM plan_features")).rejects.toThrow(/permission denied/);
      await expect(app.query("UPDATE plan_features SET modules = '{ai}'")).rejects.toThrow(/permission denied/);
      await expect(app.query("SELECT pulse_plan_features_apply('x', '{}'::jsonb, 'set_plan_features')")).rejects.toThrow(/permission denied/);
      const forced = await owner.query("SELECT 1 FROM pg_class WHERE relname = 'plan_features' AND relrowsecurity AND relforcerowsecurity");
      expect(forced.rowCount).toBe(1);
    });
  });
});
