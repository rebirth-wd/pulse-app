/**
 * "Add your website" (D42) against real Postgres as pulse_app: the function is the only way the app role can
 * add a site, it only ever touches the tenant it is given, it respects the site limit, and it is audited.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { provisionSite } from "./admin";
import { selfProvision } from "./billing";
import { connect, type PgClient } from "./client";
import { operatorRepo } from "./operator";
import { findSiteKey, inTenant } from "./repositories";
import { addSite, AddSiteError, type AddSiteInput } from "./sites";
import { resetTestDatabase, testDatabaseUrl } from "./testing";

const serverUrl = testDatabaseUrl();
const FORM = { projects: [{ value: "kitchen", label: "Kitchen" }], budgets: [], timings: [] };

describe.skipIf(!serverUrl)("addSite (real Postgres, app role)", () => {
  let owner: PgClient;
  let app: PgClient;
  let appUrl: string;
  let fresh: string; // a self-serve tenant: no site, no alert email
  let other: { tenantId: string; siteId: string };

  const input = (over: Partial<AddSiteInput> = {}): AddSiteInput => ({
    tenantId: fresh,
    userId: "user_admin_1",
    siteKey: "pk_corner_cafe_abc123",
    name: "Corner Cafe",
    allowedOrigins: ["https://cornercafe.example"],
    privacyUrl: "https://cornercafe.example/privacy/",
    consentText: "I agree.",
    formConfig: FORM,
    notifyEmail: "owner@cornercafe.example",
    maxSites: 1,
    ...over,
  });

  beforeAll(async () => {
    const urls = await resetTestDatabase(serverUrl!, "pulse_test_sites");
    owner = await connect(urls.ownerUrl);
    appUrl = urls.appUrl;
    app = await connect(appUrl);
  });
  afterAll(async () => {
    await app?.end();
    await owner?.end();
  });
  beforeEach(async () => {
    await owner.query("TRUNCATE tenants, operator_audit, link_requests CASCADE");
    fresh = await selfProvision(app, "org_cornercafe000000001", "user_admin_1", "Corner Cafe");
    other = await provisionSite(owner, {
      tenant: { name: "Other Co", notifyEmail: "other@other.example" },
      site: { key: "pk_other_co_000001", name: "Other Co", allowedOrigins: ["https://other.example"], privacyUrl: "https://other.example/privacy/", consentText: "I agree.", formConfig: FORM },
    });
    await owner.query("DELETE FROM operator_audit");
  });

  it("the app role cannot add a site or a key by itself", async () => {
    await expect(app.query("INSERT INTO sites (tenant_id, name, privacy_url, consent_text, form_config) VALUES ($1, 'x', 'x', 'x', '{}')", [fresh])).rejects.toThrow(/permission denied/);
    await expect(app.query("INSERT INTO site_keys (key, tenant_id, site_id) VALUES ('pk_sneaky_00001', $1, $2)", [other.tenantId, other.siteId])).rejects.toThrow(/permission denied/);
    await expect(app.query("UPDATE tenants SET notify_email = 'x@x.example'")).rejects.toThrow(/permission denied/);
  });

  it("adds the site and its key for that tenant only, stores the alert email, and is audited", async () => {
    const siteId = await addSite(app, input());
    expect(await findSiteKey(app, "pk_corner_cafe_abc123")).toMatchObject({ tenantId: fresh, siteId });
    await inTenant(app, fresh, async (r) => {
      const sites = await r.sites.list();
      expect(sites).toHaveLength(1);
      expect(sites[0]).toMatchObject({ id: siteId, name: "Corner Cafe", allowedOrigins: ["https://cornercafe.example"], keys: ["pk_corner_cafe_abc123"], formConfig: FORM });
      expect((await r.tenant.get())?.notifyEmail).toBe("owner@cornercafe.example");
    });
    // The other tenant is untouched and cannot see the new site.
    await inTenant(app, other.tenantId, async (r) => {
      expect((await r.sites.list()).map((s) => s.id)).toEqual([other.siteId]);
      expect(await r.sites.get(siteId)).toBeUndefined();
      expect((await r.tenant.get())?.notifyEmail).toBe("other@other.example");
    });
    const [audit] = await operatorRepo(app, "op").audit();
    expect(audit).toMatchObject({ action: "add_site", actor: "user_admin_1", tenantId: fresh, detail: { name: "Corner Cafe", siteKey: "pk_corner_cafe_abc123", origins: ["https://cornercafe.example"] } });
  });

  it("keeps an alert email the tenant already has", async () => {
    await addSite(app, input({ tenantId: other.tenantId, siteKey: "pk_other_second_0001", notifyEmail: "new@other.example", maxSites: 2 }));
    await inTenant(app, other.tenantId, async (r) => expect((await r.tenant.get())?.notifyEmail).toBe("other@other.example"));
  });

  it("refuses past the site limit, a taken key, a missing alert email and an unknown tenant, writing nothing", async () => {
    await expect(addSite(app, input({ notifyEmail: null }))).rejects.toEqual(new AddSiteError("notify_email_required"));
    await expect(addSite(app, input({ notifyEmail: "  " }))).rejects.toEqual(new AddSiteError("notify_email_required"));
    await expect(addSite(app, input({ siteKey: "pk_other_co_000001" }))).rejects.toEqual(new AddSiteError("site_key_in_use"));
    await expect(addSite(app, input({ maxSites: 0 }))).rejects.toEqual(new AddSiteError("site_limit"));
    await expect(addSite(app, input({ tenantId: "00000000-0000-4000-8000-000000000000" }))).rejects.toEqual(new AddSiteError("tenant_not_found"));
    await expect(addSite(app, input({ tenantId: other.tenantId, siteKey: "pk_other_second_0001" }))).rejects.toEqual(new AddSiteError("site_limit"));
    await inTenant(app, fresh, async (r) => {
      expect(await r.sites.list()).toEqual([]);
      expect((await r.tenant.get())?.notifyEmail).toBe(""); // the failed attempts did not store the email
    });
    expect(await operatorRepo(app, "op").audit()).toEqual([]);

    await addSite(app, input());
    await expect(addSite(app, input({ siteKey: "pk_corner_cafe_second1" }))).rejects.toEqual(new AddSiteError("site_limit"));
  });

  it("two requests at once cannot pass the limit", async () => {
    // Two separate connections, as two Worker requests would be.
    const app2 = await connect(appUrl);
    try {
      const results = await Promise.allSettled([addSite(app, input()), addSite(app2, input({ siteKey: "pk_corner_cafe_second1" }))]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: new AddSiteError("site_limit") });
    } finally {
      await app2.end();
    }
    await inTenant(app, fresh, async (r) => expect(await r.sites.list()).toHaveLength(1));
  });
});
