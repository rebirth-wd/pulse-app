/**
 * Config-driven site data (D67) against real Postgres, as pulse_app (no BYPASSRLS). Proves tenant A cannot read,
 * change, reorder or delete tenant B's entries and slots through the repositories or raw SQL, and that the app
 * role can store a site's config but not touch its origins.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { provisionSite } from "./admin";
import { connect, type PgClient } from "./client";
import { inTenant } from "./repositories";
import { operatorSiteConfigs } from "./site-data";
import { resetTestDatabase, testDatabaseUrl } from "./testing";
import { withTenant } from "./with-tenant";

const serverUrl = testDatabaseUrl();
const site = (key: string, name: string) => ({
  tenant: { name, notifyEmail: `${key}@business.example` },
  site: { key, name, allowedOrigins: ["https://site.example"], privacyUrl: "https://site.example/privacy/", consentText: "I agree.", formConfig: { projects: [], budgets: [], timings: [] } },
});

describe.skipIf(!serverUrl)("site data repositories (tenant isolation, real Postgres)", () => {
  let owner: PgClient;
  let app: PgClient;
  let A: { tenantId: string; siteId: string };
  let B: { tenantId: string; siteId: string };

  beforeAll(async () => {
    const urls = await resetTestDatabase(serverUrl!, "pulse_test_site_data");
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
  const row = async <T>(v: Promise<T | string | undefined>) => {
    const r = await v;
    if (!r || typeof r === "string") throw new Error(`expected a row, got ${String(r)}`);
    return r;
  };
  const add = (t: { tenantId: string; siteId: string }, title: string, status: "draft" | "published" = "published") => row(inTenant(app, t.tenantId, (r) => r.siteData.createEntry(t.siteId, "blog", { title }, status)));

  it("site_configs, site_entries and site_slots have RLS enabled and forced", async () => {
    const { rows } = await owner.query("SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname IN ('site_configs','site_entries','site_slots') ORDER BY relname");
    expect(rows).toEqual([
      { relname: "site_configs", relrowsecurity: true, relforcerowsecurity: true },
      { relname: "site_entries", relrowsecurity: true, relforcerowsecurity: true },
      { relname: "site_slots", relrowsecurity: true, relforcerowsecurity: true },
    ]);
  });

  it("tenant A cannot read, change, reorder or delete tenant B's entries", async () => {
    const b = await add(B, "One");
    await add(B, "Two");
    // With B's own site id and with A's: neither reaches B's rows.
    for (const siteId of [B.siteId, A.siteId]) {
      expect(await inTenant(app, A.tenantId, (r) => r.siteData.entries(siteId, "blog", "manual"))).toEqual([]);
      expect(await inTenant(app, A.tenantId, (r) => r.siteData.published(siteId, ["blog"]))).toEqual([]);
      expect(await inTenant(app, A.tenantId, (r) => r.siteData.entry(siteId, b.id))).toBeUndefined();
      expect(await inTenant(app, A.tenantId, (r) => r.siteData.updateEntry(siteId, b.id, { values: { title: "Mine now" } }))).toBeUndefined();
      expect(await inTenant(app, A.tenantId, (r) => r.siteData.moveEntry(siteId, b.id, 1))).toBe(false);
      expect(await inTenant(app, A.tenantId, (r) => r.siteData.removeEntry(siteId, b.id))).toBe(false);
    }
    // A cannot add to B's site either.
    expect(await inTenant(app, A.tenantId, (r) => r.siteData.createEntry(B.siteId, "blog", { title: "x" }, "published"))).toBeUndefined();
    expect((await inTenant(app, B.tenantId, (r) => r.siteData.entries(B.siteId, "blog", "manual"))).map((e) => (e.values as { title: string }).title)).toEqual(["One", "Two"]);
  });

  it("raw SQL as the app role sees and writes only the current tenant's rows", async () => {
    await add(B, "One");
    await inTenant(app, B.tenantId, (r) => r.siteData.saveSlots(B.siteId, { phone: "07 5550 1234" }));
    await withTenant(app, A.tenantId, async (tx) => {
      expect((await tx.query("SELECT count(*)::int AS n FROM site_entries")).rows[0].n).toBe(0);
      expect((await tx.query("SELECT count(*)::int AS n FROM site_slots")).rows[0].n).toBe(0);
      expect((await tx.query("UPDATE site_entries SET status = 'draft'")).rowCount).toBe(0);
      expect((await tx.query("DELETE FROM site_slots")).rowCount).toBe(0);
    });
    await expect(withTenant(app, A.tenantId, (tx) => tx.query("INSERT INTO site_entries (tenant_id, site_id, collection, values) VALUES ($1, $2, 'blog', '{}')", [B.tenantId, B.siteId]))).rejects.toThrow(/row-level security/);
    await expect(withTenant(app, A.tenantId, (tx) => tx.query("INSERT INTO site_slots (tenant_id, site_id, key, value) VALUES ($1, $2, 'phone', '\"x\"')", [B.tenantId, B.siteId]))).rejects.toThrow(/row-level security/);
    // A row can never point at another tenant's site.
    await expect(withTenant(app, A.tenantId, (tx) => tx.query("INSERT INTO site_entries (tenant_id, site_id, collection, values) VALUES ($1, $2, 'blog', '{}')", [A.tenantId, B.siteId]))).rejects.toThrow(/foreign key/);
  });

  it("orders, publishes and bounds entries", async () => {
    const one = await add(A, "One", "draft");
    const two = await add(A, "Two");
    const three = await add(A, "Three");
    expect(one.publishedAt).toBeNull();
    expect(two.publishedAt).toBeInstanceOf(Date);
    const titles = async (order: "manual" | "newest" = "manual") => (await inTenant(app, A.tenantId, (r) => r.siteData.entries(A.siteId, "blog", order))).map((e) => (e.values as { title: string }).title);
    expect(await titles()).toEqual(["One", "Two", "Three"]);
    expect(await inTenant(app, A.tenantId, (r) => r.siteData.moveEntry(A.siteId, three.id, -1))).toBe(true);
    expect(await titles()).toEqual(["One", "Three", "Two"]);
    expect(await inTenant(app, A.tenantId, (r) => r.siteData.moveEntry(A.siteId, one.id, -1))).toBe(false);
    // Published only, and only the collections asked for.
    await row(inTenant(app, A.tenantId, (r) => r.siteData.createEntry(A.siteId, "team", { title: "Sam" }, "published")));
    expect((await inTenant(app, A.tenantId, (r) => r.siteData.published(A.siteId, ["blog"]))).map((e) => (e.values as { title: string }).title)).toEqual(["Three", "Two"]);
    // First publish stamps the date; unpublishing and publishing again keeps it.
    const published = await row(inTenant(app, A.tenantId, (r) => r.siteData.updateEntry(A.siteId, one.id, { status: "published" })));
    await inTenant(app, A.tenantId, (r) => r.siteData.updateEntry(A.siteId, one.id, { status: "draft" }));
    const again = await row(inTenant(app, A.tenantId, (r) => r.siteData.updateEntry(A.siteId, one.id, { status: "published", values: { title: "One!" } })));
    expect(again.publishedAt).toEqual(published.publishedAt);
    expect(again.values).toEqual({ title: "One!" });
    expect(await inTenant(app, A.tenantId, (r) => r.siteData.createEntry(A.siteId, "blog", { title: "Four" }, "draft", 3))).toBe("limit_reached");
    expect(await inTenant(app, A.tenantId, (r) => r.siteData.removeEntry(A.siteId, one.id))).toBe(true);
  });

  it("saves the slots given and leaves the others; tenant A cannot write tenant B's", async () => {
    expect(await inTenant(app, A.tenantId, (r) => r.siteData.saveSlots(A.siteId, { phone: "07 5550 1234", banner: "Closed Monday", open: true }))).toBe(true);
    expect(await inTenant(app, A.tenantId, (r) => r.siteData.saveSlots(A.siteId, { banner: null }))).toBe(true);
    expect(await inTenant(app, A.tenantId, (r) => r.siteData.slots(A.siteId))).toEqual({ phone: "07 5550 1234", banner: null, open: true });
    expect(await inTenant(app, A.tenantId, (r) => r.siteData.saveSlots(B.siteId, { phone: "x" }))).toBe(false);
    expect(await inTenant(app, B.tenantId, (r) => r.siteData.slots(B.siteId))).toEqual({});
    expect(await inTenant(app, B.tenantId, (r) => r.siteData.slots(A.siteId))).toEqual({});
  });

  it("stores a site's config and keeps it when a later read fails; tenant A cannot write or read tenant B's", async () => {
    const at = await inTenant(app, A.tenantId, (r) => r.siteData.setConfig(A.siteId, { version: 1 }));
    expect(at).toBeInstanceOf(Date);
    expect(await inTenant(app, A.tenantId, (r) => r.siteData.setConfig(B.siteId, { version: 1 }))).toBeUndefined();
    await inTenant(app, A.tenantId, (r) => r.siteData.setConfigError(B.siteId, "nope"));
    await inTenant(app, A.tenantId, (r) => r.siteData.setConfigError(A.siteId, "x".repeat(900)));
    expect(await inTenant(app, A.tenantId, (r) => r.siteData.config(A.siteId))).toMatchObject({ config: { version: 1 }, syncedAt: at, error: "x".repeat(500) });
    expect(await inTenant(app, A.tenantId, (r) => r.siteData.setConfig(A.siteId, { version: 1, slots: [] }))).toBeInstanceOf(Date);
    expect(await inTenant(app, A.tenantId, (r) => r.siteData.config(A.siteId))).toMatchObject({ config: { version: 1, slots: [] }, error: null });
    expect(await inTenant(app, B.tenantId, (r) => r.siteData.config(B.siteId))).toBeUndefined();
    expect(await inTenant(app, B.tenantId, (r) => r.siteData.config(A.siteId))).toBeUndefined();
    expect(await inTenant(app, B.tenantId, (r) => r.siteData.configs())).toEqual([]);
    // A failed first read stores the reason with no config.
    await inTenant(app, B.tenantId, (r) => r.siteData.setConfigError(B.siteId, "The website has no /pulse.config.json yet."));
    expect(await inTenant(app, B.tenantId, (r) => r.siteData.configs())).toMatchObject([{ siteId: B.siteId, config: null, syncedAt: null, error: "The website has no /pulse.config.json yet." }]);
    await expect(withTenant(app, A.tenantId, (tx) => tx.query("INSERT INTO site_configs (tenant_id, site_id, config) VALUES ($1, $2, '{}')", [B.tenantId, B.siteId]))).rejects.toThrow(/row-level security|duplicate key/);
    await expect(withTenant(app, A.tenantId, (tx) => tx.query("UPDATE sites SET allowed_origins = '{https://evil.example}'"))).rejects.toThrow(/permission denied/);
  });

  it("the operator read lists one business's sites with what each declared, and nothing of another business", async () => {
    await inTenant(app, A.tenantId, (r) => r.siteData.setConfig(A.siteId, { version: 1, slots: [] }));
    await inTenant(app, B.tenantId, (r) => r.siteData.setConfigError(B.siteId, "The website has no /pulse.config.json yet."));
    const a = await operatorSiteConfigs(app, A.tenantId);
    expect(a).toEqual([{ siteId: A.siteId, name: "A", keys: ["pk_tenant_a_123"], allowedOrigins: ["https://site.example"], config: { version: 1, slots: [] }, syncedAt: expect.any(Date), error: null }]);
    expect(await operatorSiteConfigs(app, B.tenantId)).toMatchObject([{ siteId: B.siteId, keys: ["pk_tenant_b_123"], config: null, syncedAt: null, error: "The website has no /pulse.config.json yet." }]);
    expect(await operatorSiteConfigs(app, "00000000-0000-4000-8000-000000000000")).toEqual([]);
  });

  it("deleting a site removes its entries and slots", async () => {
    await add(A, "One");
    await inTenant(app, A.tenantId, (r) => r.siteData.saveSlots(A.siteId, { phone: "x" }));
    await inTenant(app, A.tenantId, (r) => r.siteData.setConfig(A.siteId, { version: 1 }));
    await owner.query("DELETE FROM tenants WHERE id = $1", [A.tenantId]);
    expect((await owner.query("SELECT (SELECT count(*) FROM site_entries)::int + (SELECT count(*) FROM site_slots)::int + (SELECT count(*) FROM site_configs)::int AS n")).rows[0].n).toBe(0);
  });
});
