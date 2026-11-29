/**
 * D2 isolation tests against real Postgres (local or a per-PR Neon branch). Every repository function is
 * checked twice: tenant A cannot read or write tenant B's rows through the repo, and raw SQL as pulse_app
 * cannot either (RLS backstop). Runs as pulse_app, the non-owner role without BYPASSRLS.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { provisionSite } from "./admin";
import { connect, type PgClient } from "./client";
import { findSiteKey, inTenant, tenantsWithOverdue, type NewEnquiry } from "./repositories";
import { resetTestDatabase, testDatabaseUrl } from "./testing";
import { withTenant } from "./with-tenant";

const serverUrl = testDatabaseUrl();

const site = (key: string, name: string) => ({
  tenant: { name, notifyEmail: `${key}@business.example` },
  site: {
    key,
    name,
    allowedOrigins: ["https://site.example"],
    privacyUrl: "https://site.example/privacy/",
    consentText: "I agree.",
    formConfig: { projects: [{ value: "kitchen", label: "Kitchen", priceMin: 1, priceMax: 2 }], budgets: [], timings: [] },
  },
});

const lead = (over: Partial<NewEnquiry> = {}): NewEnquiry => ({
  siteId: "",
  project: "kitchen",
  projectLabel: "Kitchen",
  name: "Sam Lead",
  email: "Sam@Lead.example",
  consentText: "I agree.",
  consentedAt: new Date(),
  ...over,
});

describe.skipIf(!serverUrl)("repositories (tenant isolation, real Postgres)", () => {
  let owner: PgClient;
  let app: PgClient;
  let A: { tenantId: string; siteId: string };
  let B: { tenantId: string; siteId: string };

  beforeAll(async () => {
    const urls = await resetTestDatabase(serverUrl!, "pulse_test_db");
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

  it("the app role is not the owner and cannot bypass RLS", async () => {
    const { rows } = await app.query<{ rolbypassrls: boolean; rolsuper: boolean }>(
      "SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user",
    );
    expect(rows[0]).toEqual({ rolbypassrls: false, rolsuper: false });
    const forced = await app.query<{ relname: string }>(
      "SELECT relname FROM pg_class WHERE relname IN ('tenants','sites','enquiries','email_suppressions') AND relrowsecurity AND relforcerowsecurity",
    );
    expect(forced.rows.map((r) => r.relname).sort()).toEqual(["email_suppressions", "enquiries", "sites", "tenants"]);
  });

  it("outside withTenant the app role sees no tenant rows at all", async () => {
    await inTenant(app, A.tenantId, (r) => r.enquiries.create(lead({ siteId: A.siteId })));
    for (const t of ["tenants", "sites", "enquiries", "email_suppressions"]) {
      const { rows } = await app.query(`SELECT * FROM ${t}`);
      expect(rows, t).toEqual([]);
    }
  });

  it("app role cannot create tenants, sites or site keys", async () => {
    await expect(app.query("INSERT INTO tenants (name, notify_email) VALUES ('x','x@x.example')")).rejects.toThrow(/permission denied/);
    await expect(
      app.query("INSERT INTO site_keys (key, tenant_id, site_id) VALUES ('pk_evil_key_1', $1, $2)", [A.tenantId, B.siteId]),
    ).rejects.toThrow(/permission denied/);
    await expect(withTenant(app, A.tenantId, (c) => c.query("UPDATE sites SET name = 'x'"))).rejects.toThrow(/permission denied/);
  });

  it("findSiteKey resolves public keys only", async () => {
    expect(await findSiteKey(app, "pk_tenant_a_123")).toEqual(A);
    expect(await findSiteKey(app, "pk_missing_000")).toBeUndefined();
  });

  it("tenant.get and sites.get return own rows only", async () => {
    await inTenant(app, A.tenantId, async (r) => {
      expect((await r.tenant.get())?.name).toBe("A");
      expect((await r.sites.get(A.siteId))?.name).toBe("A");
      expect(await r.sites.get(B.siteId)).toBeUndefined();
    });
  });

  it("enquiries.create cannot write into another tenant's site (composite FK + RLS)", async () => {
    await expect(inTenant(app, A.tenantId, (r) => r.enquiries.create(lead({ siteId: B.siteId })))).rejects.toThrow();
    // Raw SQL claiming tenant B while scoped to A is refused by the policy's WITH CHECK.
    await expect(
      withTenant(app, A.tenantId, (c) =>
        c.query(
          "INSERT INTO enquiries (tenant_id, site_id, project, project_label, name, email, consent_text, consented_at) VALUES ($1,$2,'k','K','n','e@x.example','c',now())",
          [B.tenantId, B.siteId],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("enquiries.get / list never return another tenant's leads", async () => {
    const b = await inTenant(app, B.tenantId, (r) => r.enquiries.create(lead({ siteId: B.siteId, name: "B lead" })));
    const a = await inTenant(app, A.tenantId, (r) => r.enquiries.create(lead({ siteId: A.siteId, name: "A lead" })));
    await inTenant(app, A.tenantId, async (r) => {
      expect(await r.enquiries.get(b.id)).toBeUndefined();
      expect((await r.enquiries.get(a.id))?.name).toBe("A lead");
      expect((await r.enquiries.list()).map((e) => e.name)).toEqual(["A lead"]);
    });
    // Raw SQL backstop: even without a tenant_id filter, A sees only A.
    const raw = await withTenant(app, A.tenantId, (c) => c.query<{ name: string }>("SELECT name FROM enquiries"));
    expect(raw.rows.map((r) => r.name)).toEqual(["A lead"]);
  });

  it("enquiries.markSent is idempotent and cannot touch another tenant's lead", async () => {
    const b = await inTenant(app, B.tenantId, (r) => r.enquiries.create(lead({ siteId: B.siteId })));
    expect(await inTenant(app, A.tenantId, (r) => r.enquiries.markSent(b.id, "businessNotifiedAt"))).toBe(false);
    expect(await inTenant(app, B.tenantId, (r) => r.enquiries.markSent(b.id, "businessNotifiedAt"))).toBe(true);
    expect(await inTenant(app, B.tenantId, (r) => r.enquiries.markSent(b.id, "businessNotifiedAt"))).toBe(false);
    const raw = await withTenant(app, A.tenantId, (c) => c.query("UPDATE enquiries SET status = 'won' WHERE id = $1", [b.id]));
    expect((raw as { rowCount: number }).rowCount).toBe(0);
  });

  it("flagOverdue and tenantsWithOverdue respect tenants and flag each lead once", async () => {
    const old = new Date(Date.now() - 25 * 3600_000);
    await owner.query(
      "INSERT INTO enquiries (tenant_id, site_id, project, project_label, name, email, consent_text, consented_at, created_at) VALUES ($1,$2,'k','K','old A','a@x.example','c',now(),$3), ($4,$5,'k','K','old B','b@x.example','c',now(),$3)",
      [A.tenantId, A.siteId, old, B.tenantId, B.siteId],
    );
    await inTenant(app, A.tenantId, (r) => r.enquiries.create(lead({ siteId: A.siteId, name: "fresh A" })));
    const cutoff = new Date(Date.now() - 24 * 3600_000);
    expect((await tenantsWithOverdue(app, cutoff)).sort()).toEqual([A.tenantId, B.tenantId].sort());
    const flagged = await inTenant(app, A.tenantId, (r) => r.enquiries.flagOverdue(cutoff));
    expect(flagged.map((e) => e.name)).toEqual(["old A"]);
    expect(await inTenant(app, A.tenantId, (r) => r.enquiries.flagOverdue(cutoff))).toEqual([]);
    expect(await tenantsWithOverdue(app, cutoff)).toEqual([B.tenantId]);
  });

  it("suppressions are per tenant and case-insensitive", async () => {
    await inTenant(app, A.tenantId, (r) => r.suppressions.add("Sam@Lead.example"));
    expect(await inTenant(app, A.tenantId, (r) => r.suppressions.has("sam@lead.example"))).toBe(true);
    expect(await inTenant(app, B.tenantId, (r) => r.suppressions.has("sam@lead.example"))).toBe(false);
    await expect(
      withTenant(app, A.tenantId, (c) => c.query("INSERT INTO email_suppressions (tenant_id, email) VALUES ($1, 'x@x.example')", [B.tenantId])),
    ).rejects.toThrow(/row-level security/);
  });

  it("the tenant setting does not leak past the transaction (Hyperdrive transaction pooling)", async () => {
    await inTenant(app, A.tenantId, (r) => r.tenant.get());
    const { rows } = await app.query<{ t: string | null }>("SELECT pulse_current_tenant() AS t");
    expect(rows[0]!.t).toBeNull();
  });
});
