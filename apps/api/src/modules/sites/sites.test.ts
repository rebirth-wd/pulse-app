/**
 * "Add your website" (D42) through the Hono app against real Postgres as pulse_app. Clerk is the local RSA
 * stand-in. Proves: only an admin of a tenant with the enquiry tracker can add a site, the tenant comes from the
 * token alone, the plan's site limit holds, and the new key works for the widget straight away.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DashboardMe, DashboardSite, WidgetConfig } from "@rebirth-wd/shared";
import { createApp } from "../../app";
import { modules } from "../../registry";
import { DASHBOARD_ORIGIN, TEST_CLERK_PK, testIssuer, type TokenOpts } from "../../test/clerk";
import { demoSite, harness, provisionSite, serverUrl, type Harness } from "../../test/harness";
import { originsFor } from "./routes";

describe("originsFor", () => {
  it("allows the address as typed and its www twin", () => {
    expect(originsFor("https://cornercafe.example/menu?x=1")).toEqual(["https://cornercafe.example", "https://www.cornercafe.example"]);
    expect(originsFor("https://www.cornercafe.example")).toEqual(["https://www.cornercafe.example", "https://cornercafe.example"]);
    expect(originsFor("https://shop.cornercafe.example:8443/")).toEqual(["https://shop.cornercafe.example:8443", "https://www.shop.cornercafe.example:8443"]);
    expect(originsFor("https://203.0.113.9")).toEqual(["https://203.0.113.9"]);
    expect(originsFor("https://localhost")).toEqual(["https://localhost"]);
  });
});

describe.skipIf(!serverUrl)("add your website API (real Postgres, local Clerk stand-in)", () => {
  let h: Harness;
  let app: ReturnType<typeof createApp>;
  let issuer: Awaited<ReturnType<typeof testIssuer>>;
  let self: string;
  let B: { tenantId: string; siteId: string };

  const SELF: TokenOpts = { org: "org_self", sub: "user_self_admin" };
  const req = async (path: string, opts: { method?: string; body?: unknown; tok?: TokenOpts } = {}) => {
    const headers: Record<string, string> = { origin: DASHBOARD_ORIGIN, authorization: `Bearer ${await issuer.token(opts.tok ?? SELF)}` };
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    return app.request(`/v1${path}`, { method: opts.method ?? "GET", headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }, h.env);
  };
  const add = (body: unknown, tok?: TokenOpts) => req("/dashboard/sites", { method: "POST", body, tok });
  const setPlan = (tenantId: string, plan: string) =>
    h.owner.query("UPDATE subscriptions SET plan = $2, status = 'active', source = $3 WHERE tenant_id = $1", [tenantId, plan, plan === "free" ? "free" : "stripe"]);
  const count = async (table: "sites" | "site_keys", tenantId: string) =>
    Number((await h.owner.query(`SELECT count(*) AS n FROM ${table} WHERE tenant_id = $1`, [tenantId])).rows[0].n);
  const widget = (key: string, origin: string) => app.request(`/v1/widget/config?key=${key}`, { headers: { origin } }, h.env);

  beforeAll(async () => {
    h = await harness("pulse_test_sites");
    issuer = await testIssuer();
    // SELF_SERVE on: these tests start from a business that signed itself up (off by default since D72).
    Object.assign(h.env, { CLERK_PUBLISHABLE_KEY: TEST_CLERK_PK, CLERK_JWT_KEY: issuer.pem, DASHBOARD_ORIGINS: DASHBOARD_ORIGIN, SELF_SERVE: "on" });
    app = createApp(modules, h.deps);
  });
  afterAll(() => h?.close());
  beforeEach(async () => {
    await h.reset();
    await h.owner.query("TRUNCATE operator_audit"); // the signup rate limit counts audit rows
    // A business that signed up on its own (Start free): a tenant with no site, no key and no alert email.
    expect((await req("/onboarding/start-free", { method: "POST", body: { orgName: "Corner Cafe" } })).status).toBe(201);
    self = (await h.owner.query<{ id: string }>("SELECT id FROM tenants WHERE clerk_org_id = 'org_self'")).rows[0]!.id;
    await setPlan(self, "leads");
    B = await provisionSite(h.owner, { ...demoSite("pk_sites_tenant_b"), tenant: { name: "Bravo Baths", notifyEmail: "b@b.example", clerkOrgId: "org_test_b" } });
  });

  it("/me says a self-serve business has no site and no alert email yet", async () => {
    const me = DashboardMe.parse(await (await req("/dashboard/me")).json());
    expect(me.sites).toEqual([]);
    expect(me.tenant.hasNotifyEmail).toBe(false);
    expect(DashboardMe.parse(await (await req("/dashboard/me", { tok: { org: "org_test_b" } })).json()).tenant.hasNotifyEmail).toBe(true);
  });

  it("an admin adds a website: site, key, starter form, alert email and an audit row", async () => {
    const res = await add({ website: "https://cornercafe.example/contact", notifyEmail: " owner@cornercafe.example " });
    expect(res.status).toBe(201);
    const site = DashboardSite.parse(await res.json());
    expect(site.name).toBe("Corner Cafe");
    expect(site.allowedOrigins).toEqual(["https://cornercafe.example", "https://www.cornercafe.example"]);
    expect(site.privacyUrl).toBe("https://cornercafe.example/privacy/");
    expect(site.keys).toHaveLength(1);
    expect(site.keys[0]).toMatch(/^pk_corner_cafe_[a-z0-9]{6}$/);
    expect(site.formConfig.projects.length).toBeGreaterThan(0);

    const me = DashboardMe.parse(await (await req("/dashboard/me")).json());
    expect(me.sites.map((s) => s.id)).toEqual([site.id]);
    expect(me.tenant.hasNotifyEmail).toBe(true);
    const t = (await h.owner.query("SELECT notify_email FROM tenants WHERE id = $1", [self])).rows[0];
    expect(t.notify_email).toBe("owner@cornercafe.example");
    const audit = (await h.owner.query("SELECT actor, action, detail FROM operator_audit WHERE tenant_id = $1 AND action = 'add_site'", [self])).rows;
    expect(audit).toHaveLength(1);
    expect(audit[0].actor).toBe("user_self_admin");
    expect(audit[0].detail.siteKey).toBe(site.keys[0]);

    // The widget on that website gets its form straight away, from either host; another origin does not.
    for (const origin of site.allowedOrigins) {
      const cfg = await widget(site.keys[0]!, origin);
      expect(cfg.status).toBe(200);
      expect(WidgetConfig.parse(await cfg.json()).consentText).toContain("Corner Cafe");
    }
    expect((await widget(site.keys[0]!, "https://elsewhere.example")).status).toBe(403);
    // The other tenant is untouched.
    expect(await count("sites", B.tenantId)).toBe(1);
  });

  it("takes an optional name and privacy policy address", async () => {
    const res = await add({ website: "https://www.cornercafe.example", name: "Cafe website", privacyUrl: "https://www.cornercafe.example/legal/privacy", notifyEmail: "a@cornercafe.example" });
    expect(res.status).toBe(201);
    const site = DashboardSite.parse(await res.json());
    expect(site.name).toBe("Cafe website");
    expect(site.privacyUrl).toBe("https://www.cornercafe.example/legal/privacy");
    expect(site.keys[0]).toMatch(/^pk_cafe_website_/);
  });

  it("needs the alert email only while the business has none", async () => {
    const missing = await add({ website: "https://cornercafe.example" });
    expect(missing.status).toBe(422);
    expect(await missing.json()).toMatchObject({ error: "validation", fields: { notifyEmail: expect.any(String) } });
    expect(await count("sites", self)).toBe(0);
    // A tenant that has one keeps it, even if the request sends another.
    await h.owner.query("DELETE FROM sites WHERE tenant_id = $1", [B.tenantId]);
    expect((await add({ website: "https://bravo.example", notifyEmail: "new@bravo.example" }, { org: "org_test_b" })).status).toBe(201);
    expect((await h.owner.query("SELECT notify_email FROM tenants WHERE id = $1", [B.tenantId])).rows[0].notify_email).toBe("b@b.example");
  });

  it("rejects bad input with field errors and writes nothing", async () => {
    for (const body of [{}, { website: "cornercafe" }, { website: "http://cornercafe.example" }, { website: "https://cornercafe.example", notifyEmail: "nope" }, { website: "https://cornercafe.example", name: "x" }]) {
      const res = await add(body);
      expect(res.status).toBe(422);
      expect(((await res.json()) as { error: string }).error).toBe("validation");
    }
    const big = await req("/dashboard/sites", { method: "POST", body: { website: "https://cornercafe.example", name: "x".repeat(5000) } });
    expect(big.status).toBe(422);
    expect(await count("sites", self)).toBe(0);
    expect(await count("site_keys", self)).toBe(0);
  });

  it("is for org admins only", async () => {
    const res = await add({ website: "https://cornercafe.example", notifyEmail: "o@cornercafe.example" }, { ...SELF, role: "member" });
    expect(res.status).toBe(403);
    expect(await count("sites", self)).toBe(0);
  });

  it("answers 402 module_locked on a plan without the enquiry tracker", async () => {
    await setPlan(self, "free");
    const res = await add({ website: "https://cornercafe.example", notifyEmail: "o@cornercafe.example" });
    expect(res.status).toBe(402);
    expect(await res.json()).toEqual({ error: "module_locked", module: "enquiries" });
    expect(await count("sites", self)).toBe(0);
  });

  it("holds the plan's website limit", async () => {
    expect((await add({ website: "https://cornercafe.example", notifyEmail: "o@cornercafe.example" })).status).toBe(201);
    const second = await add({ website: "https://second.example" });
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: "site_limit", limit: 1 });
    expect(await count("sites", self)).toBe(1);
    // Two at once (a double click) on a fresh tenant: exactly one wins.
    await h.owner.query("DELETE FROM sites WHERE tenant_id = $1", [self]);
    const both = await Promise.all([add({ website: "https://one.example" }), add({ website: "https://two.example" })]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await count("sites", self)).toBe(1);
  });

  it("never takes the tenant from the request", async () => {
    const res = await add({ website: "https://cornercafe.example", notifyEmail: "o@cornercafe.example", tenantId: B.tenantId, tenant: B.tenantId });
    expect(res.status).toBe(201);
    expect(await count("sites", self)).toBe(1);
    expect(await count("sites", B.tenantId)).toBe(1);
  });
});
