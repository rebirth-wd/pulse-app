/**
 * Plans, gating and Stripe billing (D32-D34) through the Hono app against real Postgres as pulse_app.
 * Stripe is a local fake behind `fetch`: no network, no Stripe account, nothing is ever charged. Webhook bodies
 * are signed with a throwaway secret using the same HMAC code the Worker verifies with.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BillingOverview, DashboardMe, MODULE_KEYS, OnboardingPlans, PLAN_IDS, PLANS, type PlanId } from "@rebirth-wd/shared";
import { createApp, createScheduled } from "../../app";
import { modules } from "../../registry";
import { DASHBOARD_ORIGIN, TEST_CLERK_PK, testIssuer, type TokenOpts } from "../../test/clerk";
import { demoSite, harness, ORIGIN, provisionSite, serverUrl, type Harness } from "../../test/harness";
import { clearPriceCache, parsePrices } from "./service";
import { billingMode, signStripePayload, verifyStripeSignature } from "./stripe";

const WEBHOOK_SECRET = "whsec_test_only_never_real";
const TEST_KEY = "sk_test_never_real_000";

describe("billingMode", () => {
  it("is off unless the mode is test or live and the key belongs to that mode", () => {
    const env = (BILLING_MODE: string | undefined, STRIPE_SECRET_KEY?: string) => ({ BILLING_MODE, STRIPE_SECRET_KEY }) as never;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(billingMode(env(undefined, TEST_KEY))).toBe("off");
    expect(billingMode(env("off", TEST_KEY))).toBe("off");
    expect(billingMode(env("test"))).toBe("off");
    expect(billingMode(env("test", TEST_KEY))).toBe("test");
    expect(billingMode(env("test", "rk_test_abc"))).toBe("test");
    expect(billingMode(env("test", "sk_live_abc"))).toBe("off"); // a live key never runs in test mode
    expect(billingMode(env("live", TEST_KEY))).toBe("off"); // and a test key never runs as live
    expect(billingMode(env("live", "rk_live_abc"))).toBe("live");
    vi.restoreAllMocks();
  });
});

describe("parsePrices", () => {
  it("reads whole-dollar prices per paid plan and drops anything else", () => {
    expect(parsePrices("leads:29, site:59 ,pro:99")).toEqual({ leads: 29, site: 59, pro: 99 });
    expect(parsePrices("leads:0,site:abc,managed:5,free:1,pro:9.5,")).toEqual({});
    expect(parsePrices(undefined)).toEqual({});
  });
});

describe("verifyStripeSignature", () => {
  const body = '{"id":"evt_1"}';
  const now = 1_800_000_000_000;
  const t = now / 1000;
  it("accepts a correct signature, including when a rotated secret adds a second v1", async () => {
    const sig = await signStripePayload(body, WEBHOOK_SECRET, t);
    expect(await verifyStripeSignature(body, `t=${t},v1=${sig}`, WEBHOOK_SECRET, now)).toBe(true);
    expect(await verifyStripeSignature(body, `t=${t},v1=${"0".repeat(64)},v1=${sig}`, WEBHOOK_SECRET, now)).toBe(true);
  });
  it("rejects a changed body, a wrong secret, an old timestamp and malformed headers", async () => {
    const sig = await signStripePayload(body, WEBHOOK_SECRET, t);
    expect(await verifyStripeSignature(body + " ", `t=${t},v1=${sig}`, WEBHOOK_SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body, `t=${t},v1=${sig}`, "whsec_other", now)).toBe(false);
    expect(await verifyStripeSignature(body, `t=${t},v1=${sig}`, WEBHOOK_SECRET, now + 301_000)).toBe(false);
    expect(await verifyStripeSignature(body, `t=${t + 1},v1=${sig}`, WEBHOOK_SECRET, now)).toBe(false); // timestamp is signed
    expect(await verifyStripeSignature(body, `v1=${sig}`, WEBHOOK_SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body, `t=${t}`, WEBHOOK_SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body, undefined, WEBHOOK_SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body, `t=${t},v1=${sig}`, "", now)).toBe(false);
  });
});

/** A stand-in for api.stripe.com. Records every call; any other host fails the test. */
function fakeStripe(opts: { prices?: Record<string, string>; fail?: string } = {}) {
  const calls: Array<{ method: string; path: string; params: Record<string, string>; auth: string | null; idempotencyKey: string | null }> = [];
  const prices = opts.prices ?? { pulse_leads_monthly: "price_leads", pulse_site_monthly: "price_site", pulse_pro_monthly: "price_pro" };
  let customers = 0;
  const impl = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.origin !== "https://api.stripe.com") throw new Error(`unexpected fetch ${url}`);
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const params = Object.fromEntries(method === "GET" ? url.searchParams : new URLSearchParams(String(init?.body ?? "")));
    const path = url.pathname.replace("/v1", "");
    calls.push({ method, path, params, auth: headers.get("authorization"), idempotencyKey: headers.get("idempotency-key") });
    if (opts.fail === path) return Response.json({ error: { type: "api_error", code: "boom" } }, { status: 500 });
    if (method === "POST" && path === "/customers") return Response.json({ id: `cus_fake${++customers}` });
    if (method === "GET" && path === "/prices") {
      const id = prices[params["lookup_keys[0]"] ?? ""];
      return Response.json({ data: id ? [{ id }] : [] });
    }
    if (method === "POST" && path === "/checkout/sessions") return Response.json({ url: "https://checkout.stripe.com/c/pay/cs_test_fake" });
    if (method === "POST" && path === "/billing_portal/sessions") return Response.json({ url: "https://billing.stripe.com/p/session/test_fake" });
    return Response.json({ error: { type: "invalid_request_error" } }, { status: 404 });
  };
  return { calls, impl: impl as typeof fetch };
}

describe.skipIf(!serverUrl)("plans, gating and billing (real Postgres, fake Stripe)", () => {
  let h: Harness;
  let app: ReturnType<typeof createApp>;
  let issuer: Awaited<ReturnType<typeof testIssuer>>;
  let A: { tenantId: string; siteId: string };
  let B: { tenantId: string; siteId: string };
  let stripe: ReturnType<typeof fakeStripe>;
  let n = 0;

  const call = async (path: string, opts: { method?: string; body?: unknown; tok?: TokenOpts; origin?: string } = {}) => {
    const headers: Record<string, string> = { origin: opts.origin ?? DASHBOARD_ORIGIN, authorization: `Bearer ${await issuer.token(opts.tok)}` };
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    return app.request(`/v1/dashboard${path}`, { method: opts.method ?? "GET", headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }, h.env);
  };
  const orgB: TokenOpts = { org: "org_test_b" };
  const setPlan = (tenantId: string, plan: PlanId, status = "active") =>
    h.owner.query("UPDATE subscriptions SET plan = $2, status = $3, source = $4 WHERE tenant_id = $1", [tenantId, plan, status, plan === "free" ? "free" : plan === "managed" ? "operator" : "stripe"]);
  const sub = async (tenantId: string) => (await h.owner.query("SELECT * FROM subscriptions WHERE tenant_id = $1", [tenantId])).rows[0];
  const useStripe = (opts?: Parameters<typeof fakeStripe>[0]) => {
    stripe = fakeStripe(opts);
    vi.stubGlobal("fetch", stripe.impl);
  };

  /** Posts a webhook the way Stripe does: raw JSON body plus a Stripe-Signature header. */
  const webhook = async (event: Record<string, unknown>, opts: { secret?: string; signature?: string; at?: number } = {}) => {
    const raw = JSON.stringify(event);
    const t = opts.at ?? Math.floor(Date.now() / 1000);
    const signature = opts.signature ?? `t=${t},v1=${await signStripePayload(raw, opts.secret ?? WEBHOOK_SECRET, t)}`;
    return app.request("/v1/billing/stripe/webhook", { method: "POST", body: raw, headers: { "stripe-signature": signature, "content-type": "application/json" } }, h.env);
  };
  const subEvent = (over: { type?: string; created?: number; livemode?: boolean; customer?: string; id?: string; status?: string; lookupKey?: string | null; tenant?: string; legacyPeriod?: boolean; cancelAt?: number } = {}) => {
    const periodEnd = 1_800_000_000;
    return {
      id: `evt_test_${++n}`,
      type: over.type ?? "customer.subscription.updated",
      created: over.created ?? 1_795_000_000 + n,
      livemode: over.livemode ?? false,
      data: {
        object: {
          id: over.id ?? "sub_test_1",
          object: "subscription",
          customer: over.customer ?? "cus_fake1",
          status: over.status ?? "active",
          cancel_at_period_end: false,
          cancel_at: over.cancelAt ?? null,
          metadata: over.tenant ? { tenant_id: over.tenant } : {},
          ...(over.legacyPeriod ? { current_period_end: periodEnd } : {}),
          items: { data: [{ ...(over.legacyPeriod ? {} : { current_period_end: periodEnd }), price: { lookup_key: over.lookupKey === undefined ? "pulse_leads_monthly" : over.lookupKey } }] },
        },
      },
    };
  };

  beforeAll(async () => {
    h = await harness("pulse_test_billing");
    issuer = await testIssuer();
    Object.assign(h.env, {
      CLERK_PUBLISHABLE_KEY: TEST_CLERK_PK,
      CLERK_JWT_KEY: issuer.pem,
      DASHBOARD_ORIGINS: `${DASHBOARD_ORIGIN}, https://dash.pulse.example`,
      BILLING_MODE: "test",
      BILLING_PRICES_AUD: "leads:29,site:59,pro:99",
      STRIPE_SECRET_KEY: TEST_KEY,
      STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    });
    app = createApp(modules, h.deps);
  });
  afterAll(() => h?.close());
  beforeEach(async () => {
    await h.reset();
    await h.owner.query("TRUNCATE billing_events");
    clearPriceCache();
    Object.assign(h.env, { BILLING_MODE: "test", BILLING_GST_TAX_RATE_ID: undefined });
    A = await provisionSite(h.owner, { ...demoSite("pk_bill_tenant_a"), tenant: { name: "Alpha Kitchens", notifyEmail: "a@a.example", clerkOrgId: "org_test_a" } });
    B = await provisionSite(h.owner, { ...demoSite("pk_bill_tenant_b"), tenant: { name: "Bravo Baths", notifyEmail: "b@b.example", clerkOrgId: "org_test_b" } });
    useStripe();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("plan catalogue", () => {
    // Since D62 the map is data the operator edits. What must still match the code is the default each plan
    // starts from (and resets to), and the seeded table before anyone has edited it.
    it("the database's default plan -> modules map matches @rebirth-wd/shared for every plan, and so does the seeded table", async () => {
      for (const id of PLAN_IDS) {
        const { rows } = await h.owner.query<{ d: string[]; m: string[] }>("SELECT pulse_plan_default_modules($1) AS d, pulse_plan_modules($1) AS m", [id]);
        expect(rows[0]!.d, id).toEqual([...PLANS[id].modules]);
        expect(rows[0]!.m, id).toEqual([...PLANS[id].modules]);
      }
      expect((await h.owner.query("SELECT pulse_plan_modules('nope') AS m")).rows[0].m).toEqual([]);
      // Every paid plan has a distinct Stripe lookup key; plans never billed through Stripe have none.
      expect(new Set(["leads", "site", "pro"].map((p) => PLANS[p as PlanId].lookupKey)).size).toBe(3);
      expect([PLANS.free.lookupKey, PLANS.managed.lookupKey]).toEqual([null, null]);
    });
  });

  describe("feature gating", () => {
    it("/me reports the plan and modules; a provisioned tenant is managed with every module", async () => {
      const me = DashboardMe.parse(await (await call("/me")).json());
      expect(me.entitlements).toEqual({ plan: "managed", source: "operator", status: "active", modules: [...MODULE_KEYS], currentPeriodEnd: null, cancelAtPeriodEnd: false });
      expect(JSON.stringify(me)).not.toContain("hasCustomer");
    });

    it("a Free tenant gets 402 on every enquiry-tracker route, and nothing is read or changed", async () => {
      await setPlan(A.tenantId, "free");
      const { rows } = await h.owner.query<{ id: string }>(
        "INSERT INTO enquiries (tenant_id, site_id, project, project_label, name, email, consent_text, consented_at) VALUES ($1,$2,'kitchen','Kitchen','Alice','a@lead.example','ok',now()) RETURNING id",
        [A.tenantId, A.siteId],
      );
      const lead = rows[0]!.id;
      const locked = { error: "module_locked", module: "enquiries" };
      const cfg = { projects: [{ value: "bath", label: "Bathroom" }], budgets: [], timings: [] };
      const attempts: Array<[string, { method?: string; body?: unknown }]> = [
        ["/summary", {}],
        ["/enquiries", {}],
        [`/enquiries/${lead}`, {}],
        [`/enquiries/${lead}`, { method: "PATCH", body: { status: "won" } }],
        [`/enquiries/${lead}/notes`, { method: "POST", body: { body: "hi" } }],
        [`/sites/${A.siteId}/form-config`, { method: "PUT", body: cfg }],
      ];
      for (const [path, opts] of attempts) {
        const res = await call(path, opts);
        expect(res.status, `${opts.method ?? "GET"} ${path}`).toBe(402);
        expect(await res.json()).toEqual(locked);
        expect(res.headers.get("access-control-allow-origin")).toBe(DASHBOARD_ORIGIN);
      }
      expect((await h.owner.query("SELECT status FROM enquiries WHERE id = $1", [lead])).rows[0].status).toBe("new");
      expect((await h.owner.query("SELECT 1 FROM enquiry_notes")).rowCount).toBe(0);
      // Still allowed on Free: who am I, and the plan page.
      const me = DashboardMe.parse(await (await call("/me")).json());
      expect(me.entitlements).toMatchObject({ plan: "free", modules: ["analytics"] });
      expect((await call("/billing")).status).toBe(200);
    });

    it("locking tenant A does not lock tenant B, and an upgrade unlocks at once", async () => {
      await setPlan(A.tenantId, "free");
      expect((await call("/enquiries")).status).toBe(402);
      expect((await call("/enquiries", { tok: orgB })).status).toBe(200);
      await setPlan(A.tenantId, "leads");
      expect((await call("/enquiries")).status).toBe(200);
      expect((await call("/summary")).status).toBe(200);
    });

    it("the widget config and enquiry endpoints answer 402 for a tenant without the enquiry tracker, storing nothing", async () => {
      await setPlan(A.tenantId, "free");
      const cfg = await app.request("/v1/widget/config?key=pk_bill_tenant_a", { headers: { origin: ORIGIN } }, h.env);
      expect(cfg.status).toBe(402);
      expect(await cfg.json()).toEqual({ error: "module_locked", module: "enquiries" });
      expect(cfg.headers.get("access-control-allow-origin")).toBe(ORIGIN); // so the widget can read it and fall back
      const body = { siteKey: "pk_bill_tenant_a", project: "kitchen", name: "Sam", email: "sam@lead.example", consent: true };
      const post = (b: unknown) => app.request("/v1/enquiries", { method: "POST", body: JSON.stringify(b), headers: { "content-type": "text/plain", origin: ORIGIN } }, h.env);
      const res = await post(body);
      expect(res.status).toBe(402);
      expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
      expect((await h.owner.query("SELECT 1 FROM enquiries")).rowCount).toBe(0);
      expect(h.queue).toEqual([]);
      // Tenant B (managed) is unaffected.
      expect((await app.request("/v1/widget/config?key=pk_bill_tenant_b", { headers: { origin: ORIGIN } }, h.env)).status).toBe(200);
      expect((await post({ ...body, siteKey: "pk_bill_tenant_b" })).status).toBe(201);
    });

    it("the follow-up cron sends no digest for a tenant without the enquiry tracker", async () => {
      const old = new Date(Date.now() - 25 * 3600_000);
      for (const t of [A, B])
        await h.owner.query(
          "INSERT INTO enquiries (tenant_id, site_id, project, project_label, name, email, consent_text, consented_at, created_at) VALUES ($1,$2,'k','K','Old','o@lead.example','ok',now(),$3)",
          [t.tenantId, t.siteId, old],
        );
      await setPlan(A.tenantId, "free");
      await createScheduled(modules, h.deps)({ scheduledTime: Math.floor(Date.now() / 3600_000) * 3600_000 } as ScheduledController, h.env, {} as ExecutionContext);
      expect(h.queue.map((j) => [j.type, j.tenantId])).toEqual([["email.overdue_digest", B.tenantId]]);
    });
  });

  describe("GET /dashboard/billing", () => {
    it("lists Free and the paid plans with prices from config, for members too", async () => {
      await setPlan(A.tenantId, "free");
      const o = BillingOverview.parse(await (await call("/billing", { tok: { role: "member" } })).json());
      expect(o.mode).toBe("test");
      expect(o.gst).toBe(false);
      expect(o.canManage).toBe(false);
      expect(o.entitlements.plan).toBe("free");
      expect(o.plans.map((p) => [p.id, p.priceAud, p.available])).toEqual([["free", 0, true], ["leads", 29, true], ["site", 59, true], ["pro", 99, false]]);
      expect(o.plans[1]!.modules).toEqual(["analytics", "enquiries"]);
    });

    it("reports mode off when billing is not switched on, and GST when a tax rate is set", async () => {
      Object.assign(h.env, { BILLING_MODE: "off", BILLING_GST_TAX_RATE_ID: "txr_test_gst" });
      const o = BillingOverview.parse(await (await call("/billing")).json());
      expect(o).toMatchObject({ mode: "off", gst: true, canManage: false });
    });
  });

  describe("POST /dashboard/billing/checkout", () => {
    beforeEach(() => setPlan(A.tenantId, "free"));

    it("creates a Stripe customer once and a subscription Checkout Session tied to the token's tenant", async () => {
      const res = await call("/billing/checkout", { method: "POST", body: { plan: "leads", tenantId: B.tenantId }, origin: "https://dash.pulse.example" });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_test_fake" });
      expect(stripe.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /customers", "GET /prices", "POST /checkout/sessions"]);
      expect(stripe.calls.every((c) => c.auth === `Bearer ${TEST_KEY}`)).toBe(true);
      expect(stripe.calls[0]).toMatchObject({ params: { name: "Alpha Kitchens", "metadata[tenant_id]": A.tenantId }, idempotencyKey: `pulse-customer-${A.tenantId}` });
      expect(stripe.calls[1]!.params).toMatchObject({ "lookup_keys[0]": "pulse_leads_monthly", active: "true" });
      expect(stripe.calls[2]!.params).toEqual({
        mode: "subscription",
        customer: "cus_fake1",
        client_reference_id: A.tenantId,
        "subscription_data[metadata][tenant_id]": A.tenantId,
        "line_items[0][price]": "price_leads",
        "line_items[0][quantity]": "1",
        billing_address_collection: "required",
        success_url: "https://dash.pulse.example/billing?checkout=success",
        cancel_url: "https://dash.pulse.example/billing?checkout=cancelled",
      });
      expect((await sub(A.tenantId)).stripe_customer_id).toBe("cus_fake1");
      expect((await sub(B.tenantId)).stripe_customer_id).toBeNull();
      // Checkout alone unlocks nothing: only the signed webhook does.
      expect((await sub(A.tenantId)).plan).toBe("free");
    });

    it("keeps the first customer when checkout is started again", async () => {
      await call("/billing/checkout", { method: "POST", body: { plan: "leads" } });
      await call("/billing/checkout", { method: "POST", body: { plan: "leads" } });
      expect((await sub(A.tenantId)).stripe_customer_id).toBe("cus_fake1");
      expect(stripe.calls.at(-1)!.params).toMatchObject({ customer: "cus_fake1", "line_items[0][price]": "price_leads" });
      // The price id is looked up once per isolate.
      expect(stripe.calls.filter((c) => c.path === "/prices")).toHaveLength(1);
    });

    it("does not sell a plan whose module is not built yet", async () => {
      expect(PLANS.leads.available).toBe(true);
      expect(PLANS.site.available).toBe(true); // site content shipped (D38)
      for (const plan of ["pro"] as const) {
        expect(PLANS[plan].available, plan).toBe(false);
        const res = await call("/billing/checkout", { method: "POST", body: { plan } });
        expect([res.status, await res.json()]).toEqual([409, { error: "plan_coming_soon" }]);
      }
      expect(stripe.calls).toEqual([]);
    });

    it("adds the GST tax rate and ABN collection only when a tax rate is configured", async () => {
      Object.assign(h.env, { BILLING_GST_TAX_RATE_ID: "txr_test_gst" });
      await call("/billing/checkout", { method: "POST", body: { plan: "leads" } });
      expect(stripe.calls.at(-1)!.params).toMatchObject({
        "subscription_data[default_tax_rates][0]": "txr_test_gst",
        "tax_id_collection[enabled]": "true",
        "customer_update[name]": "auto",
        "customer_update[address]": "auto",
      });
    });

    it("is for org admins only, validates the plan, and never falls back to an unknown origin", async () => {
      expect((await call("/billing/checkout", { method: "POST", body: { plan: "leads" }, tok: { role: "member" } })).status).toBe(403);
      for (const plan of ["free", "managed", "enterprise", undefined]) expect((await call("/billing/checkout", { method: "POST", body: { plan } })).status).toBe(422);
      expect(stripe.calls).toEqual([]);
      await call("/billing/checkout", { method: "POST", body: { plan: "leads" }, origin: "https://evil.example" });
      expect(stripe.calls.at(-1)!.params.success_url).toBe(`${DASHBOARD_ORIGIN}/billing?checkout=success`);
    });

    it("refuses managed tenants and tenants that already have a subscription, without calling Stripe", async () => {
      await setPlan(A.tenantId, "managed");
      const managed = await call("/billing/checkout", { method: "POST", body: { plan: "leads" } });
      expect([managed.status, await managed.json()]).toEqual([409, { error: "managed_plan" }]);
      for (const status of ["active", "past_due", "unpaid"]) {
        await setPlan(A.tenantId, "leads", status);
        const res = await call("/billing/checkout", { method: "POST", body: { plan: "leads" } });
        expect([res.status, await res.json()], status).toEqual([409, { error: "already_subscribed" }]);
      }
      expect(stripe.calls).toEqual([]);
    });

    it("lets a business whose subscription has ended subscribe again through Checkout", async () => {
      for (const status of ["canceled", "incomplete_expired", "incomplete"]) {
        await setPlan(A.tenantId, "leads", status);
        const res = await call("/billing/checkout", { method: "POST", body: { plan: "leads" } });
        expect([res.status, await res.json()], status).toEqual([200, { url: "https://checkout.stripe.com/c/pay/cs_test_fake" }]);
      }
    });

    it("answers 503 while billing is off, when the key is for the wrong mode, or the plan has no Stripe price", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      Object.assign(h.env, { BILLING_MODE: "off" });
      const off = await call("/billing/checkout", { method: "POST", body: { plan: "leads" } });
      expect([off.status, await off.json()]).toEqual([503, { error: "billing_unavailable" }]);
      Object.assign(h.env, { BILLING_MODE: "live" }); // test key, live mode
      expect((await call("/billing/checkout", { method: "POST", body: { plan: "leads" } })).status).toBe(503);
      expect(stripe.calls).toEqual([]);
      Object.assign(h.env, { BILLING_MODE: "test" });
      useStripe({ prices: {} });
      const none = await call("/billing/checkout", { method: "POST", body: { plan: "leads" } });
      expect([none.status, await none.json()]).toEqual([503, { error: "plan_unavailable" }]);
    });

    it("answers 502 when Stripe fails, without leaking Stripe's error", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      useStripe({ fail: "/checkout/sessions" });
      const res = await call("/billing/checkout", { method: "POST", body: { plan: "leads" } });
      expect([res.status, await res.json()]).toEqual([502, { error: "stripe_error" }]);
    });
  });

  describe("POST /dashboard/billing/portal", () => {
    it("opens the portal for the tenant's own customer only", async () => {
      await setPlan(A.tenantId, "free");
      await setPlan(B.tenantId, "free");
      const none = await call("/billing/portal", { method: "POST" });
      expect([none.status, await none.json()]).toEqual([409, { error: "no_customer" }]);
      await h.owner.query("UPDATE subscriptions SET stripe_customer_id = 'cus_of_a' WHERE tenant_id = $1", [A.tenantId]);
      await h.owner.query("UPDATE subscriptions SET stripe_customer_id = 'cus_of_b' WHERE tenant_id = $1", [B.tenantId]);
      const res = await call("/billing/portal", { method: "POST" });
      expect(await res.json()).toEqual({ url: "https://billing.stripe.com/p/session/test_fake" });
      expect(stripe.calls.at(-1)).toMatchObject({ path: "/billing_portal/sessions", params: { customer: "cus_of_a", return_url: `${DASHBOARD_ORIGIN}/billing` } });
      expect((await call("/billing/portal", { method: "POST", tok: { role: "member" } })).status).toBe(403);
      const o = BillingOverview.parse(await (await call("/billing")).json());
      expect(o.canManage).toBe(true);
      // No configuration set: Stripe's default is used. With one (made by stripe:sync), the session names it.
      expect(stripe.calls.at(-1)!.params).not.toHaveProperty("configuration");
      h.env.BILLING_PORTAL_CONFIGURATION = "bpc_test_fake";
      try {
        await call("/billing/portal", { method: "POST" });
        expect(stripe.calls.at(-1)).toMatchObject({ path: "/billing_portal/sessions", params: { customer: "cus_of_a", configuration: "bpc_test_fake" } });
      } finally {
        delete h.env.BILLING_PORTAL_CONFIGURATION;
      }
    });
  });

  describe("POST /billing/stripe/webhook", () => {
    beforeEach(async () => {
      await setPlan(A.tenantId, "free");
      await setPlan(B.tenantId, "free");
      await call("/billing/checkout", { method: "POST", body: { plan: "leads" } }); // A -> cus_fake1
      await call("/billing/checkout", { method: "POST", body: { plan: "leads" }, tok: orgB }); // B -> cus_fake2
    });

    it("a signed subscription event unlocks the plan, for the paying tenant only", async () => {
      expect((await call("/enquiries")).status).toBe(402);
      const res = await webhook(subEvent({ type: "customer.subscription.created", tenant: A.tenantId }));
      expect([res.status, await res.json()]).toEqual([200, { received: true, result: "applied" }]);
      expect(await sub(A.tenantId)).toMatchObject({ plan: "leads", source: "stripe", status: "active", stripe_subscription_id: "sub_test_1" });
      expect((await sub(A.tenantId)).current_period_end.toISOString()).toBe(new Date(1_800_000_000_000).toISOString());
      expect((await call("/enquiries")).status).toBe(200);
      expect((await call("/enquiries", { tok: orgB })).status).toBe(402);
      const me = DashboardMe.parse(await (await call("/me")).json());
      expect(me.entitlements).toMatchObject({ plan: "leads", source: "stripe", modules: ["analytics", "enquiries"] });
    });

    it("rejects unsigned, wrongly signed and replayed-late bodies with 400 and changes nothing", async () => {
      const e = subEvent({ tenant: A.tenantId, lookupKey: "pulse_pro_monthly" });
      expect((await webhook(e, { signature: "" })).status).toBe(400);
      expect((await webhook(e, { secret: "whsec_attacker" })).status).toBe(400);
      expect((await webhook(e, { at: Math.floor(Date.now() / 1000) - 3600 })).status).toBe(400);
      expect((await sub(A.tenantId)).plan).toBe("free");
      expect((await h.owner.query("SELECT 1 FROM billing_events")).rowCount).toBe(0);
    });

    it("is idempotent, ignores stale events, and reads the period end from either API shape", async () => {
      const first = subEvent({ lookupKey: "pulse_pro_monthly", created: 1_795_000_500, legacyPeriod: true });
      expect(((await (await webhook(first)).json()) as { result: string }).result).toBe("applied");
      expect((await sub(A.tenantId)).current_period_end.toISOString()).toBe(new Date(1_800_000_000_000).toISOString());
      expect(((await (await webhook(first)).json()) as { result: string }).result).toBe("duplicate");
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const late = subEvent({ lookupKey: "pulse_leads_monthly", created: 1_795_000_400 });
      expect(((await (await webhook(late)).json()) as { result: string }).result).toBe("stale");
      expect((await sub(A.tenantId)).plan).toBe("pro");
    });

    it("an event for B's customer that names tenant A in its metadata changes neither", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const res = await webhook(subEvent({ customer: "cus_fake2", tenant: A.tenantId, lookupKey: "pulse_pro_monthly" }));
      expect(await res.json()).toEqual({ received: true, result: "tenant_mismatch" });
      expect([(await sub(A.tenantId)).plan, (await sub(B.tenantId)).plan]).toEqual(["free", "free"]);
    });

    it("downgrades on a scheduled cancellation's end, keeping the leads but locking the inbox", async () => {
      await webhook(subEvent({ tenant: A.tenantId }));
      await h.owner.query(
        "INSERT INTO enquiries (tenant_id, site_id, project, project_label, name, email, consent_text, consented_at) VALUES ($1,$2,'kitchen','Kitchen','Kept','k@lead.example','ok',now())",
        [A.tenantId, A.siteId],
      );
      await webhook(subEvent({ tenant: A.tenantId, cancelAt: 1_800_000_000 }));
      expect(await sub(A.tenantId)).toMatchObject({ plan: "leads", cancel_at_period_end: true });
      expect((await call("/enquiries")).status).toBe(200);
      const res = await webhook(subEvent({ type: "customer.subscription.deleted", tenant: A.tenantId, status: "canceled" }));
      expect(((await res.json()) as { result: string }).result).toBe("applied");
      expect(await sub(A.tenantId)).toMatchObject({ plan: "free", source: "free", stripe_subscription_id: null, stripe_customer_id: "cus_fake1" });
      expect((await call("/enquiries")).status).toBe(402);
      expect((await h.owner.query("SELECT name FROM enquiries WHERE tenant_id = $1", [A.tenantId])).rows).toEqual([{ name: "Kept" }]);
    });

    it("ignores live-mode events in test mode, other event types and malformed payloads, with a 2xx so Stripe stops retrying", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const results = [];
      for (const e of [
        subEvent({ livemode: true, lookupKey: "pulse_pro_monthly" }),
        { id: "evt_inv", type: "invoice.paid", created: 1_795_000_000, livemode: false, data: { object: { id: "in_1", customer: "cus_fake1" } } },
        { type: "customer.subscription.updated", livemode: false },
        subEvent({ lookupKey: "some_other_price" }),
      ]) {
        const res = await webhook(e);
        expect(res.status).toBe(200);
        results.push(((await res.json()) as { result: string }).result);
      }
      expect(results).toEqual(["wrong_mode", "unhandled", "malformed", "unknown_plan"]);
      expect((await sub(A.tenantId)).plan).toBe("free");
    });

    it("answers 503 while billing is off or the webhook secret is missing", async () => {
      Object.assign(h.env, { BILLING_MODE: "off" });
      expect((await webhook(subEvent({}))).status).toBe(503);
      Object.assign(h.env, { BILLING_MODE: "test", STRIPE_WEBHOOK_SECRET: undefined });
      expect((await webhook(subEvent({}))).status).toBe(503);
      Object.assign(h.env, { STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET });
    });
  });
  describe("POST /onboarding/start-free (self-serve signup)", () => {
    const start = async (tok: TokenOpts, body: unknown = { orgName: "Corner Cafe" }) =>
      app.request(
        "/v1/onboarding/start-free",
        { method: "POST", headers: { origin: DASHBOARD_ORIGIN, authorization: `Bearer ${await issuer.token(tok)}`, "content-type": "application/json" }, body: JSON.stringify(body) },
        h.env,
      );
    const fresh: TokenOpts = { org: "org_fresh_cafe", sub: "user_cafe_owner" };

    beforeEach(async () => {
      Object.assign(h.env, { SELF_SERVE: "on" });
      await h.owner.query("TRUNCATE operator_audit, link_requests");
    });
    afterAll(() => {
      delete (h.env as { SELF_SERVE?: string }).SELF_SERVE;
    });

    it("is refused unless self-serve is switched on (D72): no tenant is made, and the dashboard is told", async () => {
      for (const v of [undefined, "off"]) {
        Object.assign(h.env, { SELF_SERVE: v });
        const res = await start(fresh);
        expect([res.status, await res.json()]).toEqual([403, { error: "self_serve_off" }]);
      }
      expect((await h.owner.query("SELECT count(*)::int AS n FROM tenants")).rows[0].n).toBe(2);
      const plans = await app.request("/v1/onboarding/plans", { headers: { origin: DASHBOARD_ORIGIN, authorization: `Bearer ${await issuer.token(fresh)}` } }, h.env);
      expect(OnboardingPlans.parse(await plans.json()).selfServe).toBe(false);
      expect(DashboardMe.parse(await (await call("/me")).json()).selfServe).toBe(false);
      Object.assign(h.env, { SELF_SERVE: "on" });
      expect(DashboardMe.parse(await (await call("/me")).json()).selfServe).toBe(true);
    });

    it("an unlinked org's admin gets a Free tenant: analytics only, enquiry tracker locked, no site key", async () => {
      expect((await call("/me", { tok: fresh })).status).toBe(403); // org_not_linked
      const res = await start(fresh, { orgName: "Corner Cafe", tenantId: A.tenantId, plan: "pro" });
      expect([res.status, await res.json()]).toEqual([201, { state: "linked" }]);
      const me = DashboardMe.parse(await (await call("/me", { tok: fresh })).json());
      expect(me.tenant.name).toBe("Corner Cafe");
      expect(me.tenant.id).not.toBe(A.tenantId);
      expect(me.sites).toEqual([]);
      expect(me.entitlements).toMatchObject({ plan: "free", source: "free", modules: ["analytics"] });
      expect((await call("/enquiries", { tok: fresh })).status).toBe(402);
      expect((await call("/billing", { tok: fresh })).status).toBe(200);
      expect((await h.owner.query("SELECT 1 FROM site_keys WHERE tenant_id = $1", [me.tenant.id])).rowCount).toBe(0);
      // Pressing it again changes nothing, and existing tenants are untouched.
      expect((await start(fresh)).status).toBe(201);
      expect((await h.owner.query("SELECT count(*)::int AS n FROM tenants")).rows[0].n).toBe(3);
      expect((await sub(A.tenantId)).plan).toBe("managed");
    });

    it("a self-serve tenant can then buy a plan through Checkout and the webhook", async () => {
      await start(fresh);
      const res = await call("/billing/checkout", { method: "POST", body: { plan: "leads" }, tok: fresh });
      expect(res.status).toBe(200);
      const tenantId = stripe.calls[0]!.params["metadata[tenant_id]"]!;
      await webhook(subEvent({ type: "customer.subscription.created", tenant: tenantId }));
      expect((await call("/enquiries", { tok: fresh })).status).toBe(200);
      expect((await call("/enquiries")).status).toBe(200); // tenant A (managed) as before
    });

    it("needs a signed-in org admin and a name, and an already linked org keeps its tenant and plan", async () => {
      expect((await start({ ...fresh, role: "member" })).status).toBe(403);
      expect((await start({ org: null })).status).toBe(403);
      expect((await start(fresh, { orgName: "  " })).status).toBe(422);
      expect((await h.owner.query("SELECT count(*)::int AS n FROM tenants")).rows[0].n).toBe(2);
      expect((await start({ org: "org_test_a" }, { orgName: "Renamed" })).status).toBe(201);
      const me = DashboardMe.parse(await (await call("/me")).json());
      expect([me.tenant.name, me.entitlements.plan]).toEqual(["Alpha Kitchens", "managed"]);
    });

    it("GET /onboarding/plans gives an unlinked org the catalogue, prices and billing mode; a session is required", async () => {
      const plans = async (tok?: TokenOpts) =>
        app.request("/v1/onboarding/plans", { headers: { origin: DASHBOARD_ORIGIN, ...(tok ? { authorization: `Bearer ${await issuer.token(tok)}` } : {}) } }, h.env);
      expect((await plans()).status).toBe(401);
      const res = await plans(fresh);
      expect(res.status).toBe(200);
      const body = OnboardingPlans.parse(await res.json());
      expect(body.plans.map((p) => [p.id, p.priceAud, p.available])).toEqual([
        ["free", 0, true],
        ["leads", 29, true],
        ["site", 59, PLANS.site.available],
        ["pro", 99, PLANS.pro.available],
      ]);
      expect(body.mode).toBe("test");
      expect(body.selfServe).toBe(true);
      Object.assign(h.env, { BILLING_MODE: "off" });
      expect(OnboardingPlans.parse(await (await plans(fresh)).json()).mode).toBe("off");
      Object.assign(h.env, { BILLING_MODE: "test" });
      // Asking for plans creates nothing.
      expect((await h.owner.query("SELECT count(*)::int AS n FROM tenants")).rows[0].n).toBe(2);
    });

    it("answers 429 after three signups by one user in a day", async () => {
      for (const n of [1, 2, 3]) expect((await start({ org: `org_spam_${n}`, sub: "user_spammer" })).status).toBe(201);
      const res = await start({ org: "org_spam_4", sub: "user_spammer" });
      expect([res.status, await res.json()]).toEqual([429, { error: "too_many_requests" }]);
    });
  });
});
