/**
 * Website analytics (D37) through the Hono app against real Postgres as pulse_app. Cloudflare and Google are
 * local fakes behind `fetch`: no network, no accounts. The Google key is a throwaway made for this run.
 */
import { generateKeyPairSync } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeJwt } from "jose";
import { AnalyticsOverview, AnalyticsReport, AnalyticsSource } from "@rebirth-wd/shared";
import { createApp, createScheduled } from "../../app";
import { modules } from "../../registry";
import { DASHBOARD_ORIGIN, TEST_CLERK_PK, testIssuer, type TokenOpts } from "../../test/clerk";
import { demoSite, harness, provisionSite, serverUrl, type Harness } from "../../test/harness";
import { addDays, eachDay, startOfDay, todayIn } from "./dates";
import { CLOUDFLARE_GRAPHQL } from "./providers/cloudflare";
import { clearGa4TokenCache, GA4_API, GOOGLE_TOKEN_URL, parseServiceAccount } from "./providers/ga4";
import { daysToSync } from "./service";

const SITE_TAG = "0123456789abcdef0123456789abcdef";
const PROPERTY = "123456789";
const SA_EMAIL = "pulse-reader@throwaway.iam.gserviceaccount.com";

describe("dates", () => {
  it("finds today and the start of a day in a time zone, across daylight saving", () => {
    expect(todayIn("Australia/Brisbane", Date.parse("2026-11-29T13:59:59Z"))).toBe("2026-11-29");
    expect(todayIn("Australia/Brisbane", Date.parse("2026-11-29T14:00:00Z"))).toBe("2026-11-30");
    expect(startOfDay("2026-11-30", "Australia/Brisbane").toISOString()).toBe("2026-11-29T14:00:00.000Z");
    expect(startOfDay("2026-11-30", "UTC").toISOString()).toBe("2026-11-30T00:00:00.000Z");
    // Sydney: +10 in winter, +11 in summer; clocks went forward on 4 October 2026.
    expect(startOfDay("2026-07-01", "Australia/Sydney").toISOString()).toBe("2026-06-30T14:00:00.000Z");
    expect(startOfDay("2026-10-04", "Australia/Sydney").toISOString()).toBe("2026-10-03T14:00:00.000Z");
    expect(startOfDay("2026-10-05", "Australia/Sydney").toISOString()).toBe("2026-10-04T13:00:00.000Z");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(eachDay("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });
});

describe("daysToSync", () => {
  const today = "2026-11-30";
  it("starts with yesterday, then walks back", () => {
    expect(daysToSync({ lastSyncedDate: null, oldestSyncedDate: null }, today, 3)).toEqual(["2026-11-29", "2026-11-28", "2026-11-27"]);
  });
  it("catches up forwards from the newest stored day (pulled again) so the range never has a hole", () => {
    expect(daysToSync({ lastSyncedDate: "2026-11-26", oldestSyncedDate: "2026-11-20" }, today, 3)).toEqual(["2026-11-26", "2026-11-27", "2026-11-28"]);
    expect(daysToSync({ lastSyncedDate: "2026-11-28", oldestSyncedDate: "2026-11-20" }, today, 3)).toEqual(["2026-11-28", "2026-11-29", "2026-11-19"]);
  });
  it("fills history to 90 days before today and then has nothing to do", () => {
    expect(daysToSync({ lastSyncedDate: "2026-11-29", oldestSyncedDate: "2026-09-02" }, today, 3)).toEqual(["2026-09-01"]);
    expect(daysToSync({ lastSyncedDate: "2026-11-29", oldestSyncedDate: "2026-09-01" }, today, 3)).toEqual([]);
  });
});

describe("parseServiceAccount", () => {
  it("accepts only a service-account key", () => {
    expect(parseServiceAccount(undefined)).toBeUndefined();
    expect(parseServiceAccount("not json")).toBeUndefined();
    expect(parseServiceAccount(JSON.stringify({ client_email: "a@b.c" }))).toBeUndefined();
    expect(parseServiceAccount(JSON.stringify({ client_email: "a@b.c", private_key: "-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n" }))?.client_email).toBe("a@b.c");
  });
});

type Call = { url: string; auth: string | null; body: string };

/** Stand-ins for Cloudflare's GraphQL API and Google's token + GA4 Data APIs. Any other host fails the test. */
function fakeProviders(opts: { cloudflare?: (vars: { filter: { AND: Record<string, string>[] } }) => Response; ga4Status?: number; tokenStatus?: number } = {}) {
  const calls: Call[] = [];
  const impl = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const body = String(init?.body ?? "");
    calls.push({ url, auth: new Headers(init?.headers).get("authorization"), body });
    if (url === CLOUDFLARE_GRAPHQL) {
      const { variables } = JSON.parse(body) as { variables: { filter: { AND: Record<string, string>[] } } };
      if (opts.cloudflare) return opts.cloudflare(variables);
      return Response.json({
        data: {
          viewer: {
            accounts: [
              {
                totals: [{ count: 40, sum: { visits: 25 } }],
                page: [
                  { count: 30, dimensions: { value: "/" } },
                  { count: 10, dimensions: { value: "/get-a-price/" } },
                ],
                referrer: [
                  { count: 22, dimensions: { value: "" } },
                  { count: 18, dimensions: { value: "google.com" } },
                ],
                device: [{ count: 40, dimensions: { value: "mobile" } }],
                country: [{ count: 40, dimensions: { value: "Australia" } }],
              },
            ],
          },
        },
        errors: null,
      });
    }
    if (url === GOOGLE_TOKEN_URL) return (opts.tokenStatus ?? 200) === 200 ? Response.json({ access_token: "ya29.fake", expires_in: 3600 }) : new Response("{}", { status: opts.tokenStatus });
    if (url === `${GA4_API}/properties/${PROPERTY}:batchRunReports`) {
      if (opts.ga4Status) return new Response("{}", { status: opts.ga4Status });
      const row = (d: string, m: number) => ({ dimensionValues: [{ value: d }], metricValues: [{ value: String(m) }] });
      return Response.json({
        reports: [{ rows: [{ metricValues: [{ value: "12" }, { value: "34" }] }] }, { rows: [row("/", 20), row("/about/", 14)] }, { rows: [row("google", 9), row("(not set)", 3)] }, { rows: [row("desktop", 7)] }, {}],
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return { calls, impl: impl as typeof fetch };
}

describe.skipIf(!serverUrl)("website analytics (real Postgres, fake providers)", () => {
  let h: Harness;
  let app: ReturnType<typeof createApp>;
  let issuer: Awaited<ReturnType<typeof testIssuer>>;
  let A: { tenantId: string };
  let B: { tenantId: string };
  let fake: ReturnType<typeof fakeProviders>;
  const serviceAccount = JSON.stringify({ client_email: SA_EMAIL, private_key: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }) });

  const call = async (path: string, opts: { method?: string; body?: unknown; tok?: TokenOpts } = {}) => {
    const headers: Record<string, string> = { origin: DASHBOARD_ORIGIN, authorization: `Bearer ${await issuer.token(opts.tok)}` };
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    return app.request(`/v1/dashboard/analytics${path}`, { method: opts.method ?? "GET", headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }, h.env);
  };
  const orgB: TokenOpts = { org: "org_test_b" };
  const use = (opts?: Parameters<typeof fakeProviders>[0]) => {
    fake = fakeProviders(opts);
    vi.stubGlobal("fetch", fake.impl);
  };
  const cron = () => createScheduled(modules, h.deps)({} as ScheduledController, h.env, {} as ExecutionContext);
  const cf = { provider: "cloudflare", externalId: SITE_TAG, label: "calder.example" };
  const add = async (body: Record<string, unknown> = cf, tok?: TokenOpts) => AnalyticsSource.parse(await (await call("/sources", { method: "POST", body, tok })).json());
  const row = async (id: string) => (await h.owner.query("SELECT * FROM analytics_sources WHERE id = $1", [id])).rows[0];
  const stored = async (id: string) => Number((await h.owner.query("SELECT count(DISTINCT date) AS n FROM analytics_daily WHERE source_id = $1", [id])).rows[0].n);
  const yesterday = () => addDays(todayIn("Australia/Brisbane"), -1);

  beforeAll(async () => {
    h = await harness("pulse_test_api_analytics");
    issuer = await testIssuer();
    Object.assign(h.env, { CLERK_PUBLISHABLE_KEY: TEST_CLERK_PK, CLERK_JWT_KEY: issuer.pem, DASHBOARD_ORIGINS: DASHBOARD_ORIGIN });
    app = createApp(modules, h.deps);
  });
  afterAll(() => h?.close());
  beforeEach(async () => {
    await h.reset();
    clearGa4TokenCache();
    Object.assign(h.env, { CF_ANALYTICS_API_TOKEN: "cf_token_never_real", CF_ANALYTICS_ACCOUNT_ID: "acc_never_real", GA4_SERVICE_ACCOUNT_JSON: serviceAccount });
    A = await provisionSite(h.owner, { ...demoSite("pk_an_tenant_a"), tenant: { name: "Alpha Kitchens", notifyEmail: "a@a.example", clerkOrgId: "org_test_a" } });
    B = await provisionSite(h.owner, { ...demoSite("pk_an_tenant_b"), tenant: { name: "Bravo Baths", notifyEmail: "b@b.example", clerkOrgId: "org_test_b" } });
    await h.owner.query("UPDATE subscriptions SET plan = 'free', source = 'free'");
    use();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("overview", () => {
    it("says which providers are switched on and never returns a key", async () => {
      const res = await call("");
      const text = await res.text();
      const o = AnalyticsOverview.parse(JSON.parse(text));
      expect(o).toEqual({ sources: [], maxSources: 1, providers: { ga4: { enabled: true, serviceAccountEmail: SA_EMAIL }, cloudflare: { enabled: true } } });
      expect(text).not.toContain("PRIVATE KEY");
      expect(text).not.toContain("cf_token_never_real");
    });
    it("reports both providers off when nothing is configured, and refuses to connect one", async () => {
      Object.assign(h.env, { CF_ANALYTICS_API_TOKEN: undefined, GA4_SERVICE_ACCOUNT_JSON: undefined });
      const o = AnalyticsOverview.parse(await (await call("")).json());
      expect(o.providers).toEqual({ ga4: { enabled: false, serviceAccountEmail: null }, cloudflare: { enabled: false } });
      const res = await call("/sources", { method: "POST", body: cf });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "provider_off" });
      expect(fake.calls).toHaveLength(0);
    });
    it("is locked when an operator has switched analytics off for the business", async () => {
      await h.owner.query("INSERT INTO entitlement_overrides (tenant_id, module, granted) VALUES ($1, 'analytics', false)", [A.tenantId]);
      for (const [path, method] of [["", "GET"], ["/sources", "POST"], [`/sources/${crypto.randomUUID()}/report`, "GET"]] as const) {
        const res = await call(path, { method, body: method === "POST" ? cf : undefined });
        expect(res.status).toBe(402);
        expect(await res.json()).toEqual({ error: "module_locked", module: "analytics" });
      }
    });
  });

  describe("connecting a website", () => {
    it("an admin connects a Cloudflare site and yesterday is pulled straight away", async () => {
      const res = await call("/sources", { method: "POST", body: cf });
      expect(res.status).toBe(201);
      const s = AnalyticsSource.parse(await res.json());
      expect(s).toMatchObject({ provider: "cloudflare", externalId: SITE_TAG, label: "calder.example", timezone: "Australia/Brisbane" });
      expect(fake.calls).toHaveLength(1);
      expect(fake.calls[0]!.auth).toBe("Bearer cf_token_never_real");
      const sent = JSON.parse(fake.calls[0]!.body) as { variables: { accountTag: string; filter: { AND: Record<string, unknown>[] } } };
      expect(sent.variables.accountTag).toBe("acc_never_real");
      expect(sent.variables.filter.AND).toEqual([
        { datetime_geq: startOfDay(yesterday(), "Australia/Brisbane").toISOString(), datetime_lt: startOfDay(addDays(yesterday(), 1), "Australia/Brisbane").toISOString() },
        { siteTag: SITE_TAG },
        { bot: 0 },
      ]);
      const o = AnalyticsOverview.parse(await (await call("")).json());
      expect(o.sources).toEqual([{ ...s, lastSyncedDate: yesterday(), error: null }]);
    });
    it("members cannot connect or remove; bad ids are explained per field", async () => {
      expect((await call("/sources", { method: "POST", body: cf, tok: { role: "member" } })).status).toBe(403);
      const bad = await call("/sources", { method: "POST", body: { provider: "ga4", externalId: "G-ABC123", label: "x" } });
      expect(bad.status).toBe(422);
      expect(await bad.json()).toEqual({ error: "validation", fields: { externalId: "Enter the property ID: numbers only, for example 123456789." } });
      expect((await call("/sources", { method: "POST", body: { ...cf, externalId: "nope" } })).status).toBe(422);
      expect((await call("/sources", { method: "POST", body: { ...cf, timezone: "Mars/Olympus" } })).status).toBe(422);
      expect(fake.calls).toHaveLength(0);
    });
    it("keeps to the plan's website limit and refuses the same website twice", async () => {
      await add();
      const second = await call("/sources", { method: "POST", body: { provider: "ga4", externalId: PROPERTY, label: "second" } });
      expect(second.status).toBe(409);
      expect(await second.json()).toEqual({ error: "limit_reached" });
      await h.owner.query("UPDATE subscriptions SET plan = 'pro', source = 'stripe' WHERE tenant_id = $1", [A.tenantId]);
      const dup = await call("/sources", { method: "POST", body: cf });
      expect(dup.status).toBe(409);
      expect(await dup.json()).toEqual({ error: "duplicate" });
      expect((await call("/sources", { method: "POST", body: { provider: "ga4", externalId: PROPERTY, label: "second" } })).status).toBe(201);
    });
    it("connects a GA4 property: signs in as the service account and stores the day", async () => {
      const s = await add({ provider: "ga4", externalId: PROPERTY, label: "GA site", timezone: "Australia/Sydney" });
      expect(fake.calls.map((c) => c.url)).toEqual([GOOGLE_TOKEN_URL, `${GA4_API}/properties/${PROPERTY}:batchRunReports`]);
      const assertion = new URLSearchParams(fake.calls[0]!.body).get("assertion")!;
      expect(decodeJwt(assertion)).toMatchObject({ iss: SA_EMAIL, aud: GOOGLE_TOKEN_URL, scope: "https://www.googleapis.com/auth/analytics.readonly" });
      expect(fake.calls[1]!.auth).toBe("Bearer ya29.fake");
      const requests = (JSON.parse(fake.calls[1]!.body) as { requests: unknown[] }).requests;
      expect(requests).toHaveLength(5);
      const r = AnalyticsReport.parse(await (await call(`/sources/${s.id}/report?days=7`)).json());
      expect(r.totals).toEqual({ visitors: 12, pageviews: 34 });
      expect(r.top.pages).toEqual([
        { label: "/", value: 20 },
        { label: "/about/", value: 14 },
      ]);
      expect(r.top.referrers).toEqual([{ label: "google", value: 9 }]); // "(not set)" is dropped
      expect(r.top.countries).toEqual([]);
    });
  });

  describe("report", () => {
    it("returns every day of the range, marks days not pulled yet, and totals the top lists", async () => {
      const s = await add();
      const r = AnalyticsReport.parse(await (await call(`/sources/${s.id}/report?days=7`)).json());
      expect(r.days).toBe(7);
      expect(r.to).toBe(yesterday());
      expect(r.from).toBe(addDays(yesterday(), -6));
      expect(r.series).toHaveLength(7);
      expect(r.series.filter((d) => d.synced)).toEqual([{ date: yesterday(), visitors: 25, pageviews: 40, synced: true }]);
      expect(r.totals).toEqual({ visitors: 25, pageviews: 40 });
      expect(r.previous).toBeNull();
      expect(r.top.referrers).toEqual([
        { label: "(direct)", value: 22 },
        { label: "google.com", value: 18 },
      ]);
      expect(r.top.devices).toEqual([{ label: "mobile", value: 40 }]);
    });
    it("compares with the period before only when all of it is stored", async () => {
      const s = await add();
      for (let i = 0; i < 5; i++) await cron(); // 5 runs x 3 days: 16 days stored
      expect(await stored(s.id)).toBe(16);
      const r = AnalyticsReport.parse(await (await call(`/sources/${s.id}/report?days=7`)).json());
      expect(r.series.every((d) => d.synced)).toBe(true);
      expect(r.totals).toEqual({ visitors: 175, pageviews: 280 });
      expect(r.previous).toEqual({ visitors: 175, pageviews: 280 });
      expect(AnalyticsReport.parse(await (await call(`/sources/${s.id}/report?days=30`)).json()).previous).toBeNull();
    });
    it("rejects other ranges and never shows another business's website", async () => {
      const s = await add();
      expect((await call(`/sources/${s.id}/report?days=8`)).status).toBe(422);
      expect((await call(`/sources/${s.id}/report?days=30`, { tok: orgB })).status).toBe(404);
      expect((await call(`/sources/${s.id}`, { method: "DELETE", tok: orgB })).status).toBe(404);
      expect((await call(`/sources/${s.id}/sync`, { method: "POST", tok: orgB })).status).toBe(404);
      expect(AnalyticsOverview.parse(await (await call("", { tok: orgB })).json()).sources).toEqual([]);
      expect((await call("/sources/not-a-uuid/report")).status).toBe(404);
    });
    it("removing a website removes its stored days", async () => {
      const s = await add();
      expect(await stored(s.id)).toBe(1);
      expect((await call(`/sources/${s.id}`, { method: "DELETE", tok: { role: "member" } })).status).toBe(403);
      expect((await call(`/sources/${s.id}`, { method: "DELETE" })).status).toBe(204);
      expect(await stored(s.id)).toBe(0);
      expect((await call(`/sources/${s.id}/report`)).status).toBe(404);
    });
  });

  describe("sync", () => {
    it("the cron fills history three days a run, for each business under its own tenant", async () => {
      const a = await add();
      const b = await add({ ...cf, externalId: "f".repeat(32), label: "bravo" }, orgB);
      fake.calls.length = 0;
      await cron();
      expect(fake.calls).toHaveLength(6);
      expect(await stored(a.id)).toBe(4);
      expect(await stored(b.id)).toBe(4);
      const { rows } = await h.owner.query("SELECT DISTINCT tenant_id FROM analytics_daily WHERE source_id = $1", [b.id]);
      expect(rows).toEqual([{ tenant_id: B.tenantId }]);
      expect((await h.owner.query("SELECT oldest_synced_date::text AS d FROM analytics_sources WHERE id = $1", [a.id])).rows[0].d).toBe(addDays(yesterday(), -3));
    });
    it("does nothing, and opens no database connection, while no provider is configured", async () => {
      await add();
      fake.calls.length = 0;
      Object.assign(h.env, { CF_ANALYTICS_API_TOKEN: undefined, GA4_SERVICE_ACCOUNT_JSON: undefined });
      const connect = vi.fn(h.deps.connect);
      await createScheduled([modules.find((m) => m.name === "analytics")!], { connect })({} as ScheduledController, h.env, {} as ExecutionContext);
      expect(connect).not.toHaveBeenCalled();
      expect(fake.calls).toHaveLength(0);
    });
    it("records why a sync failed, backs off, and recovers with 'check again'", async () => {
      use({ cloudflare: () => Response.json({ data: null, errors: [{ message: "not authorized for that account" }] }) });
      const s = await add();
      expect((await row(s.id)).last_error).toBe("forbidden");
      expect(AnalyticsOverview.parse(await (await call("")).json()).sources[0]).toMatchObject({ error: "forbidden", lastSyncedDate: null });
      fake.calls.length = 0;
      await cron(); // failed less than 6 hours ago: left alone
      expect(fake.calls).toHaveLength(0);
      expect((await call(`/sources/${s.id}/sync`, { method: "POST" })).status).toBe(429); // tried a moment ago
      await h.owner.query("UPDATE analytics_sources SET last_attempt_at = now() - interval '2 minutes' WHERE id = $1", [s.id]);
      use();
      const again = await call(`/sources/${s.id}/sync`, { method: "POST" });
      expect(AnalyticsSource.parse(await again.json())).toMatchObject({ error: null, lastSyncedDate: yesterday() });
      await h.owner.query("UPDATE analytics_sources SET last_attempt_at = now() - interval '7 hours', last_error = 'rate_limited' WHERE id = $1", [s.id]);
      await cron(); // the back-off has passed
      expect(await stored(s.id)).toBe(4);
    });
    it("maps provider answers to codes without storing vendor text", async () => {
      await h.owner.query("UPDATE subscriptions SET plan = 'managed', source = 'operator' WHERE tenant_id = $1", [A.tenantId]);
      const cases: Array<[Parameters<typeof fakeProviders>[0], Record<string, unknown>, string]> = [
        [{ cloudflare: () => new Response("slow down", { status: 429 }) }, cf, "rate_limited"],
        [{ cloudflare: () => Response.json({ data: { viewer: { accounts: [] } }, errors: null }) }, { ...cf, externalId: "a".repeat(32) }, "not_found"],
        [{ cloudflare: () => Response.json({ data: null, errors: [{ message: "secret vendor detail" }] }) }, { ...cf, externalId: "b".repeat(32) }, "provider_error"],
        [{ ga4Status: 403 }, { provider: "ga4", externalId: PROPERTY, label: "ga" }, "forbidden"],
        [{ tokenStatus: 400 }, { provider: "ga4", externalId: "987654321", label: "ga2" }, "not_configured"],
      ];
      for (const [opts, body, code] of cases) {
        clearGa4TokenCache();
        use(opts);
        const s = await add(body);
        expect((await row(s.id)).last_error).toBe(code);
      }
      const all = JSON.stringify((await h.owner.query("SELECT * FROM analytics_sources")).rows);
      expect(all).not.toContain("secret vendor detail");
    });
    it("skips a business that has analytics switched off", async () => {
      const s = await add();
      await h.owner.query("INSERT INTO entitlement_overrides (tenant_id, module, granted) VALUES ($1, 'analytics', false)", [A.tenantId]);
      fake.calls.length = 0;
      await cron();
      expect(fake.calls).toHaveLength(0);
      expect(await stored(s.id)).toBe(1);
    });
  });
});
