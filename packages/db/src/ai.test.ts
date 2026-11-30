/**
 * AI draft counters (D39) against real Postgres, as pulse_app (no BYPASSRLS). Proves the daily cap holds under
 * concurrent requests and that tenant A cannot read or change tenant B's counter.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { provisionSite } from "./admin";
import { connect, type PgClient } from "./client";
import { inTenant } from "./repositories";
import { resetTestDatabase, testDatabaseUrl } from "./testing";
import { withTenant } from "./with-tenant";

const serverUrl = testDatabaseUrl();
const site = (key: string, name: string) => ({
  tenant: { name, notifyEmail: `${key}@business.example` },
  site: { key, name, allowedOrigins: ["https://site.example"], privacyUrl: "https://site.example/privacy/", consentText: "I agree.", formConfig: { projects: [], budgets: [], timings: [] } },
});
const DAY = "2026-11-30";

describe.skipIf(!serverUrl)("AI usage counters (tenant isolation, real Postgres)", () => {
  let owner: PgClient;
  let app: PgClient;
  let A: { tenantId: string };
  let B: { tenantId: string };
  let appUrl: string;

  beforeAll(async () => {
    const urls = await resetTestDatabase(serverUrl!, "pulse_test_ai");
    appUrl = urls.appUrl;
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

  it("counts up to the limit, then refuses; a new day starts at zero", async () => {
    expect(await inTenant(app, A.tenantId, (r) => r.ai.used(DAY))).toBe(0);
    expect(await inTenant(app, A.tenantId, (r) => r.ai.take(DAY, 2))).toBe(1);
    expect(await inTenant(app, A.tenantId, (r) => r.ai.take(DAY, 2))).toBe(2);
    expect(await inTenant(app, A.tenantId, (r) => r.ai.take(DAY, 2))).toBeUndefined();
    expect(await inTenant(app, A.tenantId, (r) => r.ai.used(DAY))).toBe(2);
    expect(await inTenant(app, A.tenantId, (r) => r.ai.take("2026-12-01", 2))).toBe(1);
    expect(await inTenant(app, A.tenantId, (r) => r.ai.take(DAY, 0))).toBeUndefined();
  });

  it("gives one back after a failed draft, never below zero", async () => {
    await inTenant(app, A.tenantId, (r) => r.ai.take(DAY, 5));
    await inTenant(app, A.tenantId, (r) => r.ai.giveBack(DAY));
    await inTenant(app, A.tenantId, (r) => r.ai.giveBack(DAY));
    expect(await inTenant(app, A.tenantId, (r) => r.ai.used(DAY))).toBe(0);
    await inTenant(app, A.tenantId, (r) => r.ai.giveBack("2026-12-01")); // no row: nothing happens
  });

  it("holds the limit when requests arrive together", async () => {
    const clients = await Promise.all(Array.from({ length: 6 }, () => connect(appUrl)));
    try {
      const results = await Promise.all(clients.map((c) => inTenant(c, A.tenantId, (r) => r.ai.take(DAY, 3))));
      expect(results.filter((n) => n !== undefined).sort()).toEqual([1, 2, 3]);
      expect(await inTenant(app, A.tenantId, (r) => r.ai.used(DAY))).toBe(3);
    } finally {
      await Promise.all(clients.map((c) => c.end()));
    }
  });

  it("keeps tenants apart: counters, repositories and raw SQL", async () => {
    await inTenant(app, A.tenantId, (r) => r.ai.take(DAY, 5));
    expect(await inTenant(app, B.tenantId, (r) => r.ai.used(DAY))).toBe(0);
    expect(await inTenant(app, B.tenantId, (r) => r.ai.take(DAY, 1))).toBe(1);
    await inTenant(app, B.tenantId, (r) => r.ai.giveBack(DAY));
    expect(await inTenant(app, A.tenantId, (r) => r.ai.used(DAY))).toBe(1);
    // Raw SQL as tenant B: A's row is invisible and cannot be written.
    await withTenant(app, B.tenantId, async (c) => {
      expect((await c.query("SELECT 1 FROM ai_usage WHERE tenant_id = $1", [A.tenantId])).rowCount).toBe(0);
      expect((await c.query("UPDATE ai_usage SET drafts = 99 WHERE tenant_id = $1", [A.tenantId])).rowCount).toBe(0);
    });
    await expect(withTenant(app, B.tenantId, (c) => c.query("INSERT INTO ai_usage (tenant_id, day, drafts) VALUES ($1, '2026-12-02', 1)", [A.tenantId]))).rejects.toThrow(/row-level security/);
    // No tenant set: nothing is visible.
    expect((await app.query("SELECT 1 FROM ai_usage")).rowCount).toBe(0);
  });
});
