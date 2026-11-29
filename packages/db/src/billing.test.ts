/**
 * Plans, entitlements and Stripe billing state (D32-D34) against real Postgres, as pulse_app (no BYPASSRLS).
 * Proves: tenant A cannot read or write tenant B's subscription or overrides; the app role cannot write billing
 * state except through the SECURITY DEFINER functions; effective modules follow plan, status and overrides;
 * Stripe events are idempotent, ordered and tied to the customer stored at checkout.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { provisionSite } from "./admin";
import { applyStripeEvent, selfProvision, setStripeCustomer, tenantEntitlements, type StripeEventInput } from "./billing";
import { orgAccess, requestLink } from "./operator";
import { connect, type PgClient } from "./client";
import { findSiteKey, tenantsWithOverdue } from "./repositories";
import { resetTestDatabase, testDatabaseUrl } from "./testing";
import { withTenant } from "./with-tenant";

const serverUrl = testDatabaseUrl();
const ALL = ["analytics", "enquiries", "content", "ai"];

const site = (key: string, name: string) => ({
  tenant: { name, notifyEmail: `${key}@business.example` },
  site: {
    key,
    name,
    allowedOrigins: ["https://site.example"],
    privacyUrl: "https://site.example/privacy/",
    consentText: "I agree.",
    formConfig: { projects: [{ value: "kitchen", label: "Kitchen" }], budgets: [], timings: [] },
  },
});

describe.skipIf(!serverUrl)("billing and entitlements (real Postgres)", () => {
  let owner: PgClient;
  let app: PgClient;
  let A: { tenantId: string; siteId: string };
  let B: { tenantId: string; siteId: string };
  let n = 0;

  /** Puts a tenant on a self-serve plan, as signup or the webhook would. */
  const setPlan = (tenantId: string, plan: string, status = "active", source = plan === "free" ? "free" : "stripe") =>
    owner.query("UPDATE subscriptions SET plan = $2, status = $3, source = $4 WHERE tenant_id = $1", [tenantId, plan, status, source]);
  const row = async (tenantId: string) => (await owner.query("SELECT * FROM subscriptions WHERE tenant_id = $1", [tenantId])).rows[0];
  const event = (over: Partial<StripeEventInput>): StripeEventInput => ({
    eventId: `evt_${++n}`,
    eventType: "customer.subscription.updated",
    eventAt: new Date("2026-11-29T10:00:00Z"),
    customerId: "cus_A",
    subscriptionId: "sub_A1",
    plan: "leads",
    status: "active",
    currentPeriodEnd: new Date("2026-12-29T10:00:00Z"),
    cancelAtPeriodEnd: false,
    ...over,
  });

  beforeAll(async () => {
    const urls = await resetTestDatabase(serverUrl!, "pulse_test_db_billing");
    owner = await connect(urls.ownerUrl);
    app = await connect(urls.appUrl);
  });
  afterAll(async () => {
    await app?.end();
    await owner?.end();
  });
  beforeEach(async () => {
    await owner.query("TRUNCATE tenants, billing_events, operator_audit, link_requests CASCADE");
    A = await provisionSite(owner, site("pk_bill_a_1234", "A"));
    B = await provisionSite(owner, site("pk_bill_b_1234", "B"));
  });

  describe("subscription row", () => {
    it("every new tenant gets one: managed, from the operator, active", async () => {
      expect(await row(A.tenantId)).toMatchObject({ plan: "managed", source: "operator", status: "active", stripe_customer_id: null });
      expect((await owner.query("SELECT count(*)::int AS n FROM subscriptions")).rows[0].n).toBe(2);
    });

    it("tenant A reads only its own subscription and overrides (RLS), and nothing outside withTenant", async () => {
      await owner.query("INSERT INTO entitlement_overrides (tenant_id, module, granted) VALUES ($1,'ai',false), ($2,'ai',false)", [A.tenantId, B.tenantId]);
      await withTenant(app, A.tenantId, async (c) => {
        expect((await c.query("SELECT tenant_id FROM subscriptions")).rows).toEqual([{ tenant_id: A.tenantId }]);
        expect((await c.query("SELECT tenant_id FROM entitlement_overrides")).rows).toEqual([{ tenant_id: A.tenantId }]);
        expect((await c.query("SELECT 1 FROM subscriptions WHERE tenant_id = $1", [B.tenantId])).rowCount).toBe(0);
      });
      expect((await app.query("SELECT 1 FROM subscriptions")).rowCount).toBe(0);
    });

    it("the app role cannot write billing state directly, for its own tenant or another", async () => {
      for (const t of [A.tenantId, B.tenantId]) {
        await expect(withTenant(app, A.tenantId, (c) => c.query("UPDATE subscriptions SET plan = 'pro' WHERE tenant_id = $1", [t]))).rejects.toThrow(/permission denied/);
        await expect(
          withTenant(app, A.tenantId, (c) => c.query("INSERT INTO entitlement_overrides (tenant_id, module, granted) VALUES ($1,'ai',true)", [t])),
        ).rejects.toThrow(/permission denied/);
      }
      await expect(app.query("SELECT 1 FROM billing_events")).rejects.toThrow(/permission denied/);
      await expect(app.query("INSERT INTO billing_events (id, type) VALUES ('evt_x','x')")).rejects.toThrow(/permission denied/);
      await expect(app.query("DELETE FROM subscriptions")).rejects.toThrow(/permission denied/);
    });
  });

  describe("effective modules", () => {
    it("follow the plan", async () => {
      expect((await tenantEntitlements(app, A.tenantId))?.modules).toEqual(ALL);
      for (const [plan, modules] of [
        ["free", ["analytics"]],
        ["leads", ["analytics", "enquiries"]],
        ["site", ["analytics", "enquiries", "content"]],
        ["pro", ALL],
      ] as const) {
        await setPlan(A.tenantId, plan);
        expect(await tenantEntitlements(app, A.tenantId)).toMatchObject({ plan, modules, status: "active", hasCustomer: false });
      }
      // B is untouched.
      expect(await tenantEntitlements(app, B.tenantId)).toMatchObject({ plan: "managed", modules: ALL });
    });

    it("keep the plan while Stripe retries a card, and fall back to Free when it is unpaid or incomplete", async () => {
      for (const status of ["active", "trialing", "past_due"]) {
        await setPlan(A.tenantId, "site", status);
        expect((await tenantEntitlements(app, A.tenantId))?.modules).toEqual(["analytics", "enquiries", "content"]);
      }
      for (const status of ["unpaid", "canceled", "incomplete", "incomplete_expired", "paused"]) {
        await setPlan(A.tenantId, "site", status);
        expect(await tenantEntitlements(app, A.tenantId)).toMatchObject({ plan: "site", status, modules: ["analytics"] });
      }
    });

    it("apply operator overrides for that tenant only: a grant adds, a removal wins over the plan", async () => {
      await setPlan(A.tenantId, "free");
      await setPlan(B.tenantId, "free");
      await owner.query("INSERT INTO entitlement_overrides (tenant_id, module, granted, reason) VALUES ($1,'enquiries',true,'comp')", [A.tenantId]);
      expect((await tenantEntitlements(app, A.tenantId))?.modules).toEqual(["analytics", "enquiries"]);
      expect((await tenantEntitlements(app, B.tenantId))?.modules).toEqual(["analytics"]);
      await setPlan(A.tenantId, "pro");
      await owner.query("INSERT INTO entitlement_overrides (tenant_id, module, granted) VALUES ($1,'ai',false)", [A.tenantId]);
      expect((await tenantEntitlements(app, A.tenantId))?.modules).toEqual(["analytics", "enquiries", "content"]);
    });

    it("are empty when a tenant has no subscription row (fail closed)", async () => {
      await owner.query("DELETE FROM subscriptions WHERE tenant_id = $1", [A.tenantId]);
      await owner.query("INSERT INTO entitlement_overrides (tenant_id, module, granted) VALUES ($1,'enquiries',true)", [A.tenantId]);
      expect(await tenantEntitlements(app, A.tenantId)).toBeUndefined();
      expect((await app.query("SELECT pulse_effective_modules($1) AS m", [A.tenantId])).rows[0].m).toEqual([]);
    });

    it("come back with the public site-key lookup", async () => {
      await setPlan(A.tenantId, "free");
      expect(await findSiteKey(app, "pk_bill_a_1234")).toEqual({ ...A, modules: ["analytics"] });
      expect(await findSiteKey(app, "pk_bill_b_1234")).toEqual({ ...B, modules: ALL });
      expect(await findSiteKey(app, "pk_missing_0000")).toBeUndefined();
    });

    it("the follow-up cron skips tenants without the enquiry tracker", async () => {
      const old = new Date(Date.now() - 25 * 3600_000);
      await owner.query(
        "INSERT INTO enquiries (tenant_id, site_id, project, project_label, name, email, consent_text, consented_at, created_at) VALUES ($1,$2,'k','K','old A','a@x.example','c',now(),$3), ($4,$5,'k','K','old B','b@x.example','c',now(),$3)",
        [A.tenantId, A.siteId, old, B.tenantId, B.siteId],
      );
      const cutoff = new Date(Date.now() - 24 * 3600_000);
      expect((await tenantsWithOverdue(app, cutoff)).sort()).toEqual([A.tenantId, B.tenantId].sort());
      await setPlan(A.tenantId, "free");
      expect(await tenantsWithOverdue(app, cutoff)).toEqual([B.tenantId]);
    });
  });

  describe("Stripe customer", () => {
    it("is stored once per tenant and never for a managed tenant", async () => {
      expect(await setStripeCustomer(app, A.tenantId, "cus_A")).toBeNull(); // managed
      await setPlan(A.tenantId, "free");
      expect(await setStripeCustomer(app, A.tenantId, "cus_A")).toBe("cus_A");
      expect(await setStripeCustomer(app, A.tenantId, "cus_other")).toBe("cus_A");
      expect((await row(B.tenantId)).stripe_customer_id).toBeNull();
      await expect(setStripeCustomer(app, A.tenantId, "not a customer id")).rejects.toThrow(/invalid_customer/);
    });

    it("one Stripe customer cannot be attached to two tenants", async () => {
      await setPlan(A.tenantId, "free");
      await setPlan(B.tenantId, "free");
      await setStripeCustomer(app, A.tenantId, "cus_A");
      await expect(setStripeCustomer(app, B.tenantId, "cus_A")).rejects.toThrow(/unique/);
    });
  });

  describe("applying Stripe events", () => {
    beforeEach(async () => {
      await setPlan(A.tenantId, "free");
      await setPlan(B.tenantId, "free");
      await setStripeCustomer(app, A.tenantId, "cus_A");
      await setStripeCustomer(app, B.tenantId, "cus_B");
    });

    it("a paid subscription unlocks the plan for that tenant only", async () => {
      expect(await applyStripeEvent(app, event({ tenantId: A.tenantId }))).toBe("applied");
      expect(await row(A.tenantId)).toMatchObject({ plan: "leads", source: "stripe", status: "active", stripe_subscription_id: "sub_A1", cancel_at_period_end: false });
      expect((await row(A.tenantId)).current_period_end.toISOString()).toBe("2026-12-29T10:00:00.000Z");
      expect((await tenantEntitlements(app, A.tenantId))?.modules).toEqual(["analytics", "enquiries"]);
      expect(await row(B.tenantId)).toMatchObject({ plan: "free", source: "free", stripe_subscription_id: null });
    });

    it("the same event twice changes nothing the second time", async () => {
      const e = event({});
      expect(await applyStripeEvent(app, e)).toBe("applied");
      await setPlan(A.tenantId, "free"); // would be undone if the duplicate were applied again
      expect(await applyStripeEvent(app, e)).toBe("duplicate");
      expect((await row(A.tenantId)).plan).toBe("free");
    });

    it("an older event arriving late does not overwrite a newer one", async () => {
      expect(await applyStripeEvent(app, event({ plan: "pro", eventAt: new Date("2026-11-29T12:00:00Z") }))).toBe("applied");
      expect(await applyStripeEvent(app, event({ plan: "leads", eventAt: new Date("2026-11-29T11:00:00Z") }))).toBe("stale");
      expect((await row(A.tenantId)).plan).toBe("pro");
    });

    it("an event for tenant B's customer cannot change tenant A, even if its metadata names A", async () => {
      expect(await applyStripeEvent(app, event({ customerId: "cus_B", subscriptionId: "sub_B1", tenantId: A.tenantId, plan: "pro" }))).toBe("tenant_mismatch");
      expect((await row(A.tenantId)).plan).toBe("free");
      expect((await row(B.tenantId)).plan).toBe("free");
      expect(await applyStripeEvent(app, event({ customerId: "cus_nobody" }))).toBe("unknown_customer");
    });

    it("plan changes, payment trouble and cancellation follow the subscription status", async () => {
      await applyStripeEvent(app, event({ plan: "leads" }));
      const at = (h: number) => new Date(Date.UTC(2026, 10, 29, 10 + h));
      expect(await applyStripeEvent(app, event({ plan: "site", eventAt: at(1) }))).toBe("applied");
      expect((await tenantEntitlements(app, A.tenantId))?.modules).toEqual(["analytics", "enquiries", "content"]);
      expect(await applyStripeEvent(app, event({ plan: "site", status: "past_due", eventAt: at(2) }))).toBe("applied");
      expect((await tenantEntitlements(app, A.tenantId))?.modules).toEqual(["analytics", "enquiries", "content"]);
      expect(await applyStripeEvent(app, event({ plan: "site", status: "unpaid", eventAt: at(3) }))).toBe("applied");
      expect(await tenantEntitlements(app, A.tenantId)).toMatchObject({ plan: "site", status: "unpaid", modules: ["analytics"] });
      expect(await applyStripeEvent(app, event({ plan: "site", status: "active", cancelAtPeriodEnd: true, eventAt: at(4) }))).toBe("applied");
      expect(await tenantEntitlements(app, A.tenantId)).toMatchObject({ plan: "site", cancelAtPeriodEnd: true, modules: ["analytics", "enquiries", "content"] });
      expect(await applyStripeEvent(app, event({ eventType: "customer.subscription.deleted", status: "canceled", eventAt: at(5) }))).toBe("applied");
      expect(await row(A.tenantId)).toMatchObject({ plan: "free", source: "free", status: "active", stripe_subscription_id: null, stripe_customer_id: "cus_A", current_period_end: null });
      expect((await tenantEntitlements(app, A.tenantId))?.modules).toEqual(["analytics"]);
    });

    it("the end of an old subscription does not cancel the one that is paying now", async () => {
      await applyStripeEvent(app, event({ subscriptionId: "sub_A2", plan: "pro" }));
      const late = new Date("2026-11-29T13:00:00Z");
      expect(await applyStripeEvent(app, event({ subscriptionId: "sub_A1", status: "canceled", eventAt: late }))).toBe("ignored");
      expect(await applyStripeEvent(app, event({ subscriptionId: "sub_A1", status: "incomplete_expired", eventAt: late }))).toBe("ignored");
      expect(await row(A.tenantId)).toMatchObject({ plan: "pro", stripe_subscription_id: "sub_A2" });
    });

    it("ignores events without a status or a known plan, and never touches a managed tenant", async () => {
      expect(await applyStripeEvent(app, event({ eventType: "checkout.session.completed", status: null, plan: null }))).toBe("ignored");
      expect(await applyStripeEvent(app, event({ plan: "enterprise" }))).toBe("unknown_plan");
      expect(await applyStripeEvent(app, event({ plan: "managed" }))).toBe("unknown_plan");
      expect((await row(A.tenantId)).plan).toBe("free");
      await owner.query("UPDATE subscriptions SET plan = 'managed', source = 'operator' WHERE tenant_id = $1", [A.tenantId]);
      expect(await applyStripeEvent(app, event({ status: "canceled" }))).toBe("managed");
      expect((await row(A.tenantId)).plan).toBe("managed");
    });
  });
  describe("self-serve signup", () => {
    it("gives an unlinked org its own Free tenant with no site, and clears its link request", async () => {
      await requestLink(app, "org_self_one", "user_1", "Corner Cafe");
      const id = await selfProvision(app, "org_self_one", "user_1", "  Corner Cafe  ");
      expect(await orgAccess(app, "org_self_one")).toEqual({ state: "linked", tenantId: id, suspended: false });
      expect((await owner.query("SELECT name, notify_email FROM tenants WHERE id = $1", [id])).rows[0]).toEqual({ name: "Corner Cafe", notify_email: "" });
      expect(await tenantEntitlements(app, id)).toMatchObject({ plan: "free", source: "free", status: "active", modules: ["analytics"], hasCustomer: false });
      expect((await owner.query("SELECT 1 FROM sites WHERE tenant_id = $1", [id])).rowCount).toBe(0);
      expect((await owner.query("SELECT 1 FROM site_keys WHERE tenant_id = $1", [id])).rowCount).toBe(0);
      expect((await owner.query("SELECT 1 FROM link_requests")).rowCount).toBe(0);
      expect((await owner.query("SELECT actor, action, tenant_id, detail FROM operator_audit")).rows).toEqual([
        { actor: "user_1", action: "self_signup", tenant_id: id, detail: { orgId: "org_self_one", name: "Corner Cafe" } },
      ]);
    });

    it("is idempotent per org and never takes over an org that is already linked", async () => {
      const id = await selfProvision(app, "org_self_one", "user_1", "Corner Cafe");
      expect(await selfProvision(app, "org_self_one", "user_2", "Other name")).toBe(id);
      expect((await owner.query("SELECT count(*)::int AS n FROM tenants")).rows[0].n).toBe(3);
      // A's org keeps tenant A and its managed plan.
      await owner.query("UPDATE tenants SET clerk_org_id = 'org_of_a' WHERE id = $1", [A.tenantId]);
      expect(await selfProvision(app, "org_of_a", "user_3", "Hijack")).toBe(A.tenantId);
      expect(await row(A.tenantId)).toMatchObject({ plan: "managed", source: "operator" });
      expect((await owner.query("SELECT name FROM tenants WHERE id = $1", [A.tenantId])).rows[0].name).toBe("A");
    });

    it("limits signups per user and rejects ids that are not Clerk org ids", async () => {
      for (const n of [1, 2, 3]) await selfProvision(app, `org_many_${n}`, "user_greedy", `Biz ${n}`);
      await expect(selfProvision(app, "org_many_4", "user_greedy", "Biz 4")).rejects.toMatchObject({ code: "too_many_requests" });
      expect(await selfProvision(app, "org_many_4", "user_other", "Biz 4")).toMatch(/^[0-9a-f-]{36}$/);
      await expect(selfProvision(app, "not-an-org", "user_x", "X")).rejects.toMatchObject({ code: "invalid_org_id" });
      expect(await selfProvision(app, "org_blank_name", "user_y", "   ")).toMatch(/^[0-9a-f-]{36}$/);
      expect((await owner.query("SELECT name FROM tenants WHERE clerk_org_id = 'org_blank_name'")).rows[0].name).toBe("My business");
    });
  });
});
