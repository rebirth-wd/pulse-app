/**
 * Website analytics storage (D37) against real Postgres, as pulse_app (no BYPASSRLS). Proves: tenant A cannot
 * read, write or delete tenant B's sources or daily totals, through the repositories or raw SQL; a day is
 * replaced, not doubled; and the cron's entry point returns only sources that are due and entitled.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { provisionSite } from "./admin";
import { analyticsSourcesDue, type AnalyticsValue } from "./analytics";
import { connect, type PgClient } from "./client";
import { inTenant } from "./repositories";
import { resetTestDatabase, testDatabaseUrl } from "./testing";
import { withTenant } from "./with-tenant";

const serverUrl = testDatabaseUrl();

const site = (key: string, name: string) => ({
  tenant: { name, notifyEmail: `${key}@business.example` },
  site: { key, name, allowedOrigins: ["https://site.example"], privacyUrl: "https://site.example/privacy/", consentText: "I agree.", formConfig: { projects: [], budgets: [], timings: [] } },
});
const ga4 = (externalId = "123456789") => ({ provider: "ga4" as const, externalId, label: "example.com.au", timezone: "Australia/Brisbane" });
const day = (visitors: number, pageviews: number): AnalyticsValue[] => [
  { metric: "visitors", dimension: "", value: visitors },
  { metric: "pageviews", dimension: "", value: pageviews },
  { metric: "page", dimension: "/", value: pageviews - 1 },
  { metric: "page", dimension: "/contact/", value: 1 },
  { metric: "referrer", dimension: "google.com", value: 3 },
  { metric: "device", dimension: "mobile", value: 4 },
  { metric: "country", dimension: "Australia", value: 5 },
];

describe.skipIf(!serverUrl)("analytics repositories (tenant isolation, real Postgres)", () => {
  let owner: PgClient;
  let app: PgClient;
  let A: { tenantId: string; siteId: string };
  let B: { tenantId: string; siteId: string };

  beforeAll(async () => {
    const urls = await resetTestDatabase(serverUrl!, "pulse_test_analytics");
    owner = await connect(urls.ownerUrl);
    app = await connect(urls.appUrl);
  });
  afterAll(async () => {
    await app?.end();
    await owner?.end();
  });
  beforeEach(async () => {
    await owner.query("TRUNCATE tenants CASCADE");
    A = await provisionSite(owner, site("pk_tenant_a_123", "A"));
    B = await provisionSite(owner, site("pk_tenant_b_123", "B"));
  });

  it("both tables have RLS enabled and forced, and show nothing outside withTenant", async () => {
    const forced = await app.query<{ relname: string }>(
      "SELECT relname FROM pg_class WHERE relname IN ('analytics_sources','analytics_daily') AND relrowsecurity AND relforcerowsecurity ORDER BY 1",
    );
    expect(forced.rows.map((r) => r.relname)).toEqual(["analytics_daily", "analytics_sources"]);
    const src = await inTenant(app, A.tenantId, (r) => r.analytics.sources.create(ga4()));
    await inTenant(app, A.tenantId, (r) => r.analytics.daily.record(src!.id, "2026-11-28", day(10, 20)));
    for (const t of ["analytics_sources", "analytics_daily"]) expect((await app.query(`SELECT * FROM ${t}`)).rows, t).toEqual([]);
  });

  it("sources: create, list, get and remove touch own rows only; a duplicate is refused", async () => {
    const a = (await inTenant(app, A.tenantId, (r) => r.analytics.sources.create(ga4())))!;
    expect(a).toMatchObject({ tenantId: A.tenantId, provider: "ga4", externalId: "123456789", lastSyncedDate: null, lastError: null });
    expect(await inTenant(app, A.tenantId, (r) => r.analytics.sources.create(ga4()))).toBeUndefined();
    // The same property id under another tenant is a separate row.
    const b = (await inTenant(app, B.tenantId, (r) => r.analytics.sources.create(ga4())))!;
    expect(b.id).not.toBe(a.id);

    await inTenant(app, B.tenantId, async (r) => {
      expect((await r.analytics.sources.list()).map((s) => s.id)).toEqual([b.id]);
      expect(await r.analytics.sources.get(a.id)).toBeUndefined();
      expect(await r.analytics.sources.remove(a.id)).toBe(false);
      await r.analytics.sources.recordFailure(a.id, "forbidden");
    });
    const still = await inTenant(app, A.tenantId, (r) => r.analytics.sources.get(a.id));
    expect(still).toMatchObject({ id: a.id, lastError: null, lastAttemptAt: null });
    expect(await inTenant(app, A.tenantId, (r) => r.analytics.sources.remove(a.id))).toBe(true);
    expect(await inTenant(app, A.tenantId, (r) => r.analytics.sources.list())).toEqual([]);
  });

  it("raw SQL scoped to A cannot insert, read, change or delete B's analytics rows", async () => {
    const b = (await inTenant(app, B.tenantId, (r) => r.analytics.sources.create(ga4())))!;
    await inTenant(app, B.tenantId, (r) => r.analytics.daily.record(b.id, "2026-11-28", day(10, 20)));
    await expect(
      withTenant(app, A.tenantId, (c) => c.query("INSERT INTO analytics_sources (tenant_id, provider, external_id, label) VALUES ($1,'ga4','999','x')", [B.tenantId])),
    ).rejects.toThrow(/row-level security/);
    await expect(
      withTenant(app, A.tenantId, (c) => c.query("INSERT INTO analytics_daily (tenant_id, source_id, date, metric, value) VALUES ($1,$2,'2026-11-27','visitors',1)", [B.tenantId, b.id])),
    ).rejects.toThrow(/row-level security/);
    // Claiming to be A while pointing at B's source fails the composite foreign key.
    await expect(
      withTenant(app, A.tenantId, (c) => c.query("INSERT INTO analytics_daily (tenant_id, source_id, date, metric, value) VALUES ($1,$2,'2026-11-27','visitors',1)", [A.tenantId, b.id])),
    ).rejects.toThrow(/foreign key/);
    await withTenant(app, A.tenantId, async (c) => {
      expect((await c.query("SELECT * FROM analytics_sources")).rows).toEqual([]);
      expect((await c.query("SELECT * FROM analytics_daily")).rows).toEqual([]);
      expect((await c.query("UPDATE analytics_daily SET value = 0")).rowCount).toBe(0);
      expect((await c.query("DELETE FROM analytics_daily")).rowCount).toBe(0);
      expect((await c.query("DELETE FROM analytics_sources")).rowCount).toBe(0);
    });
    expect((await owner.query("SELECT sum(value)::int AS n FROM analytics_daily WHERE metric = 'pageviews'")).rows[0].n).toBe(20);
  });

  it("daily.record replaces a day, moves lastSyncedDate forward only, and refuses another tenant's source", async () => {
    const a = (await inTenant(app, A.tenantId, (r) => r.analytics.sources.create(ga4())))!;
    const b = (await inTenant(app, B.tenantId, (r) => r.analytics.sources.create(ga4("555"))))!;
    await inTenant(app, A.tenantId, (r) => r.analytics.sources.recordFailure(a.id, "rate_limited"));
    expect(await inTenant(app, A.tenantId, (r) => r.analytics.daily.record(a.id, "2026-11-28", day(10, 20)))).toBe(true);
    expect(await inTenant(app, A.tenantId, (r) => r.analytics.daily.record(a.id, "2026-11-28", day(11, 22)))).toBe(true); // re-run
    expect(await inTenant(app, A.tenantId, (r) => r.analytics.daily.record(a.id, "2026-11-27", day(1, 2)))).toBe(true); // older day
    expect(await inTenant(app, A.tenantId, (r) => r.analytics.daily.record(b.id, "2026-11-28", day(99, 99)))).toBe(false);
    const src = await inTenant(app, A.tenantId, (r) => r.analytics.sources.get(a.id));
    expect(src).toMatchObject({ lastSyncedDate: "2026-11-28", oldestSyncedDate: "2026-11-27", lastError: null });
    expect(src!.lastAttemptAt).toBeInstanceOf(Date);
    expect((await owner.query("SELECT count(*)::int AS n FROM analytics_daily WHERE source_id = $1", [b.id])).rows[0].n).toBe(0);

    const report = await inTenant(app, A.tenantId, (r) => r.analytics.daily.report(a.id, "2026-11-01", "2026-11-30"));
    expect(report.series).toEqual([
      { date: "2026-11-27", visitors: 1, pageviews: 2 },
      { date: "2026-11-28", visitors: 11, pageviews: 22 },
    ]);
    expect(report.top.page).toEqual([
      { label: "/", value: 22 },
      { label: "/contact/", value: 2 },
    ]);
    expect(report.top.country).toEqual([{ label: "Australia", value: 10 }]);
    // The range is inclusive and B sees nothing of A's source.
    expect((await inTenant(app, A.tenantId, (r) => r.analytics.daily.report(a.id, "2026-11-28", "2026-11-28"))).series).toHaveLength(1);
    expect(await inTenant(app, B.tenantId, (r) => r.analytics.daily.report(a.id, "2026-11-01", "2026-11-30"))).toEqual({
      series: [],
      top: { page: [], referrer: [], device: [], country: [] },
    });
  });

  it("daily.record merges repeated dimensions, trims long ones and never stores a negative", async () => {
    const a = (await inTenant(app, A.tenantId, (r) => r.analytics.sources.create(ga4())))!;
    const long = "/" + "x".repeat(400);
    await inTenant(app, A.tenantId, (r) =>
      r.analytics.daily.record(a.id, "2026-11-28", [
        { metric: "page", dimension: long, value: 3 },
        { metric: "page", dimension: long + "y", value: 7 },
        { metric: "visitors", dimension: "", value: -4 },
      ]),
    );
    const rows = (await owner.query("SELECT metric, char_length(dimension) AS len, value FROM analytics_daily ORDER BY metric")).rows;
    expect(rows).toEqual([
      { metric: "page", len: 300, value: 7 },
      { metric: "visitors", len: 0, value: 0 },
    ]);
  });

  it("the cron entry point lists due sources of entitled tenants only, as ids", async () => {
    const a = (await inTenant(app, A.tenantId, (r) => r.analytics.sources.create(ga4())))!;
    const b = (await inTenant(app, B.tenantId, (r) => r.analytics.sources.create(ga4())))!;
    const ids = async (max = 10) => (await analyticsSourcesDue(app, max)).map((d) => d.sourceId).sort();
    expect(await ids()).toEqual([a.id, b.id].sort());
    expect(Object.keys((await analyticsSourcesDue(app, 1))[0]!).sort()).toEqual(["sourceId", "tenantId"]);
    expect(await analyticsSourcesDue(app, 1)).toHaveLength(1);

    // Yesterday is stored but history is not filled yet: still due.
    await owner.query("UPDATE analytics_sources SET last_synced_date = (now() AT TIME ZONE timezone)::date - 1, oldest_synced_date = (now() AT TIME ZONE timezone)::date - 5 WHERE id = $1", [a.id]);
    expect(await ids()).toEqual([a.id, b.id].sort());
    // Yesterday and 90 days of history are stored: not due.
    await owner.query("UPDATE analytics_sources SET oldest_synced_date = (now() AT TIME ZONE timezone)::date - 90 WHERE id = $1", [a.id]);
    expect(await ids()).toEqual([b.id]);
    // A fresh failure backs off for 6 hours, then the source is tried again.
    await inTenant(app, B.tenantId, (r) => r.analytics.sources.recordFailure(b.id, "forbidden"));
    expect(await ids()).toEqual([]);
    await owner.query("UPDATE analytics_sources SET last_attempt_at = now() - interval '7 hours' WHERE id = $1", [b.id]);
    expect(await ids()).toEqual([b.id]);
    // A tenant whose plan has no analytics (operator removed it) is skipped; an unknown time zone never errors.
    await owner.query("INSERT INTO entitlement_overrides (tenant_id, module, granted) VALUES ($1, 'analytics', false)", [B.tenantId]);
    expect(await ids()).toEqual([]);
    await owner.query("UPDATE analytics_sources SET last_synced_date = NULL, timezone = 'Mars/Olympus' WHERE id = $1", [a.id]);
    expect(await ids()).toEqual([]);
  });
});
