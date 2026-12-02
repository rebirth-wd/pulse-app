/**
 * Phase 1 prototype tables and functions against real Postgres, as pulse_app (RLS on, no BYPASSRLS).
 * Every new table gets the same two checks as repositories.test.ts: tenant A cannot reach tenant B's rows
 * through the repositories, and raw SQL as the app role cannot either.
 */
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { provisionSite } from "./admin";
import { connect, toDb, type PgClient } from "./client";
import { FeatureError, operatorFeatureRepo, purgeConsentLog, tenantFeatures, tenantsDueReport } from "./features";
import { MIGRATIONS_DIR, runMigrations } from "./migrate";
import { OperatorError } from "./operator";
import { findSiteAccess, findSiteKey, inTenant, type NewEnquiry } from "./repositories";
import { resetTestDatabase, testDatabaseUrl } from "./testing";
import { withTenant } from "./with-tenant";

const serverUrl = testDatabaseUrl();
const OP = "user_operator_1";
const CIPHER = "v1.aXZpdml2aXZpdml2.Y2lwaGVydGV4dA";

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

const lead = (siteId: string, over: Partial<NewEnquiry> = {}): NewEnquiry => ({
  siteId,
  project: "kitchen",
  projectLabel: "Kitchen",
  name: "Sam Lead",
  email: "sam@lead.example",
  consentText: "I agree.",
  consentedAt: new Date(),
  ...over,
});

const TABLES = ["tenant_settings", "reply_drafts", "enquiry_attribution", "monthly_reports", "consent_log", "sms_messages", "sms_opt_outs"];

describe.skipIf(!serverUrl)("phase 1 features (tenant isolation, real Postgres)", () => {
  let owner: PgClient;
  let app: PgClient;
  let A: { tenantId: string; siteId: string };
  let B: { tenantId: string; siteId: string };
  let leadA: string;
  let leadB: string;

  beforeAll(async () => {
    const urls = await resetTestDatabase(serverUrl!, "pulse_test_features");
    owner = await connect(urls.ownerUrl);
    app = await connect(urls.appUrl);
  });
  afterAll(async () => {
    await app?.end();
    await owner?.end();
  });
  beforeEach(async () => {
    await owner.query("TRUNCATE tenants CASCADE");
    await owner.query("TRUNCATE operator_audit");
    A = await provisionSite(owner, site("pk_feat_a_123", "A"));
    B = await provisionSite(owner, site("pk_feat_b_123", "B"));
    leadA = (await inTenant(app, A.tenantId, (r) => r.enquiries.create(lead(A.siteId)))).id;
    leadB = (await inTenant(app, B.tenantId, (r) => r.enquiries.create(lead(B.siteId)))).id;
  });

  /** Fills every new table for tenant B, as the owner. */
  async function seedB() {
    await owner.query("INSERT INTO tenant_settings (tenant_id, resend_key_enc, from_email) VALUES ($1, $2, 'b@b.example')", [B.tenantId, CIPHER]);
    await owner.query("INSERT INTO reply_drafts (tenant_id, enquiry_id, subject, body, source) VALUES ($1, $2, 's', 'b', 'template')", [B.tenantId, leadB]);
    await owner.query("INSERT INTO enquiry_attribution (tenant_id, enquiry_id, source, medium) VALUES ($1, $2, 'google', 'organic')", [B.tenantId, leadB]);
    await owner.query("INSERT INTO monthly_reports (tenant_id, period, kind, stats) VALUES ($1, '2026-10', 'scheduled', '{}')", [B.tenantId]);
    await owner.query("INSERT INTO consent_log (tenant_id, site_id, cookies, tracking, action, banner_version) VALUES ($1, $2, true, true, 'all', 1)", [B.tenantId, B.siteId]);
    await owner.query("INSERT INTO sms_messages (tenant_id, to_number, body) VALUES ($1, '+61400000001', 'hi')", [B.tenantId]);
    await owner.query("INSERT INTO sms_opt_outs (tenant_id, phone) VALUES ($1, '+61400000001')", [B.tenantId]);
  }

  describe("row-level security on every new table", () => {
    it("is enabled and forced, with a tenant policy", async () => {
      const { rows } = await owner.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean; policies: number }>(
        `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity, (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
           FROM pg_class c WHERE c.relname = ANY($1) ORDER BY c.relname`,
        [TABLES],
      );
      expect(rows).toHaveLength(TABLES.length);
      for (const r of rows) expect(r, r.relname).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true, policies: 1 });
    });

    it("raw SQL as the app role sees nothing without a tenant, and only tenant A's rows inside A's scope", async () => {
      await seedB();
      for (const t of TABLES) {
        const outside = await app.query(`SELECT 1 FROM ${t}`);
        expect(outside.rowCount, `${t} outside withTenant`).toBe(0);
        const asA = await withTenant(app, A.tenantId, (c) => c.query(`SELECT 1 FROM ${t}`));
        expect(asA.rowCount, `${t} as tenant A`).toBe(0);
        const asB = await withTenant(app, B.tenantId, (c) => c.query(`SELECT 1 FROM ${t}`));
        expect(asB.rowCount, `${t} as tenant B`).toBe(1);
      }
    });

    it("tenant A cannot insert rows for tenant B, or point its rows at B's enquiries", async () => {
      const tryInsert = (sqlText: string, values: unknown[]) => withTenant(app, A.tenantId, (c) => c.query(sqlText, values));
      await expect(tryInsert("INSERT INTO reply_drafts (tenant_id, enquiry_id, subject, body, source) VALUES ($1, $2, 's', 'b', 'ai')", [B.tenantId, leadB])).rejects.toThrow(/row-level security/);
      await expect(tryInsert("INSERT INTO enquiry_attribution (tenant_id, enquiry_id, source, medium) VALUES ($1, $2, 'x', 'y')", [B.tenantId, leadB])).rejects.toThrow(/row-level security/);
      await expect(tryInsert("INSERT INTO monthly_reports (tenant_id, period, kind, stats) VALUES ($1, '2026-10', 'manual', '{}')", [B.tenantId])).rejects.toThrow(/row-level security/);
      await expect(tryInsert("INSERT INTO consent_log (tenant_id, site_id, cookies, tracking, action, banner_version) VALUES ($1, $2, false, false, 'necessary', 1)", [B.tenantId, B.siteId])).rejects.toThrow(/row-level security/);
      await expect(tryInsert("INSERT INTO sms_messages (tenant_id, to_number, body) VALUES ($1, '+61400000002', 'x')", [B.tenantId])).rejects.toThrow(/row-level security/);
      await expect(tryInsert("INSERT INTO sms_opt_outs (tenant_id, phone) VALUES ($1, '+61400000002')", [B.tenantId])).rejects.toThrow(/row-level security/);
      // Own tenant id, but another tenant's enquiry or site: the composite foreign keys refuse it.
      await expect(tryInsert("INSERT INTO reply_drafts (tenant_id, enquiry_id, subject, body, source) VALUES ($1, $2, 's', 'b', 'ai')", [A.tenantId, leadB])).rejects.toThrow(/foreign key/);
      await expect(tryInsert("INSERT INTO enquiry_attribution (tenant_id, enquiry_id, source, medium) VALUES ($1, $2, 'x', 'y')", [A.tenantId, leadB])).rejects.toThrow(/foreign key/);
      await expect(tryInsert("INSERT INTO consent_log (tenant_id, site_id, cookies, tracking, action, banner_version) VALUES ($1, $2, false, false, 'necessary', 1)", [A.tenantId, B.siteId])).rejects.toThrow(/foreign key/);
    });

    it("the app role cannot write settings (and so never the stored Resend key), for its own tenant or another", async () => {
      await seedB();
      await expect(withTenant(app, B.tenantId, (c) => c.query("UPDATE tenant_settings SET resend_key_enc = 'x'"))).rejects.toThrow(/permission denied/);
      await expect(withTenant(app, A.tenantId, (c) => c.query("INSERT INTO tenant_settings (tenant_id) VALUES ($1)", [A.tenantId]))).rejects.toThrow(/permission denied/);
      await expect(withTenant(app, B.tenantId, (c) => c.query("DELETE FROM consent_log"))).rejects.toThrow(/permission denied/);
    });
  });

  describe("repositories stay inside their tenant", () => {
    it("settings, drafts, attribution, reports, consent and SMS of tenant B are invisible to tenant A", async () => {
      await seedB();
      await inTenant(app, A.tenantId, async (r) => {
        expect(await r.settings.get()).toBeUndefined();
        expect(await r.drafts.forEnquiry(leadB)).toBeUndefined();
        expect(await r.attribution.get(leadB)).toBeUndefined();
        expect(await r.reports.list()).toEqual([]);
        expect(await r.consent.recent()).toEqual([]);
        expect(await r.consent.countSince(new Date(0))).toBe(0);
        expect(await r.sms.list()).toEqual([]);
        expect(await r.sms.isOptedOut("+61400000001")).toBe(false);
      });
      await inTenant(app, B.tenantId, async (r) => {
        expect((await r.settings.get())?.fromEmail).toBe("b@b.example");
        expect((await r.drafts.forEnquiry(leadB))?.status).toBe("pending");
        expect((await r.attribution.get(leadB))?.source).toBe("google");
        expect(await r.reports.list()).toHaveLength(1);
        expect(await r.consent.recent()).toHaveLength(1);
        expect(await r.consent.countSince(new Date(0))).toBe(1);
        expect(await r.consent.countSince(new Date(Date.now() + 60_000))).toBe(0);
        expect(await r.sms.list()).toHaveLength(1);
        expect(await r.sms.isOptedOut("+61400000001")).toBe(true);
      });
    });

    it("tenant A cannot resolve tenant B's draft or stamp a reply on B's enquiry", async () => {
      await seedB();
      const { rows } = await owner.query<{ id: string }>("SELECT id FROM reply_drafts WHERE tenant_id = $1", [B.tenantId]);
      await inTenant(app, A.tenantId, async (r) => {
        expect(await r.drafts.resolve(rows[0]!.id, "sent", "user_a")).toBeUndefined();
        await r.firstReply.stamp(leadB);
      });
      const after = await owner.query<{ status: string; contacted_at: Date | null }>("SELECT status, contacted_at FROM enquiries WHERE id = $1", [leadB]);
      expect(after.rows[0]).toEqual({ status: "new", contacted_at: null });
      const draft = await owner.query<{ status: string }>("SELECT status FROM reply_drafts WHERE id = $1", [rows[0]!.id]);
      expect(draft.rows[0]!.status).toBe("pending");
    });

    it("one draft per enquiry; approving stamps the first reply once and moves a new lead to contacted", async () => {
      await inTenant(app, A.tenantId, async (r) => {
        const d = await r.drafts.create({ enquiryId: leadA, subject: "Re: kitchen", body: "Hello", source: "ai", model: "m" });
        expect(d?.status).toBe("pending");
        expect(await r.drafts.create({ enquiryId: leadA, subject: "again", body: "x", source: "template", model: null })).toBeUndefined();
        expect(await r.drafts.countAiSince(new Date(Date.now() - 3600_000))).toBe(1);
        const sent = await r.drafts.resolve(d!.id, "sent", "user_a", { subject: "Re: kitchen", body: "Hello, edited" });
        expect(sent).toMatchObject({ status: "sent", sentBy: "user_a", body: "Hello, edited" });
        expect(await r.drafts.resolve(d!.id, "discarded", "user_a")).toBeUndefined(); // already resolved
        await r.firstReply.stamp(leadA);
        const first = (await r.enquiries.get(leadA))!;
        expect(first.status).toBe("contacted");
        await r.firstReply.stamp(leadA);
        expect((await r.enquiries.get(leadA))!.contactedAt).toEqual(first.contactedAt);
      });
    });

    it("the response clock and source report count only this tenant's enquiries", async () => {
      await owner.query("UPDATE enquiries SET created_at = now() - interval '2 hours', contacted_at = now() - interval '1 hour', status = 'won', value = 5000 WHERE id = $1", [leadA]);
      await owner.query("UPDATE enquiries SET created_at = now() - interval '9 hours', contacted_at = now() - interval '1 hour', status = 'contacted' WHERE id = $1", [leadB]);
      await inTenant(app, A.tenantId, (r) => r.enquiries.create(lead(A.siteId, { name: "Waiting" })));
      // A sales pitch is not an enquiry: it is in none of the counts below (D63).
      await inTenant(app, A.tenantId, (r) => r.enquiries.create({ ...lead(A.siteId, { name: "Pitch" }), status: "sales" }));
      const from = new Date(Date.now() - 86400_000);
      const to = new Date(Date.now() + 60_000);
      await inTenant(app, A.tenantId, async (r) => {
        expect(await r.attribution.record({ enquiryId: leadA, source: "google", medium: "organic", trackingConsent: false })).toBe(true);
        expect(await r.attribution.record({ enquiryId: leadA, source: "other", medium: "x", trackingConsent: false })).toBe(false);
        const stats = await r.reports.stats(from, to);
        expect(stats).toMatchObject({ enquiries: 2, won: 1, wonValue: 5000 });
        expect(stats.clock).toMatchObject({ repliedCount: 1, waitingCount: 1, averageSeconds: 3600, medianSeconds: 3600 });
        expect(stats.clock.oldestWaitingAt).toBeInstanceOf(Date);
        expect(stats.sources).toEqual([
          { source: "google", medium: "organic", enquiries: 1, won: 1, wonValue: 5000 },
          { source: "unknown", medium: "none", enquiries: 1, won: 0, wonValue: 0 },
        ]);
        expect(await r.reports.log("2026-10", "scheduled", stats)).toBeDefined();
        expect(await r.reports.log("2026-10", "scheduled", stats)).toBeUndefined(); // once per month
        expect(await r.reports.log("2026-10", "manual", stats)).toBeDefined(); // "send now" can repeat
      });
    });

    it("SMS log and opt-outs: queued moves forward once; opting out and back in is per tenant", async () => {
      await inTenant(app, A.tenantId, async (r) => {
        const m = await r.sms.log({ toNumber: "+61400111222", body: "hello", status: "queued", provider: "mock" });
        expect((await r.sms.finish(m.id, { status: "sent", providerMessageId: "p1" }))?.status).toBe("sent");
        expect(await r.sms.finish(m.id, { status: "failed", error: "late" })).toBeUndefined();
        await r.sms.optOut("+61400111222");
        await r.sms.optOut("+61400111222");
        expect(await r.sms.isOptedOut("+61400111222")).toBe(true);
      });
      await inTenant(app, B.tenantId, async (r) => expect(await r.sms.isOptedOut("+61400111222")).toBe(false));
      await inTenant(app, A.tenantId, async (r) => {
        await r.sms.optIn("+61400111222");
        expect(await r.sms.isOptedOut("+61400111222")).toBe(false);
      });
      await expect(inTenant(app, A.tenantId, (r) => r.sms.optOut("0400 111 222"))).rejects.toMatchObject({ cause: { constraint: "sms_opt_outs_e164" } });
    });
  });

  describe("feature toggles (operator, audited)", () => {
    it("every feature is off for existing and new tenants until the operator switches it on", async () => {
      expect(await tenantFeatures(app, A.tenantId)).toEqual([]);
      expect((await findSiteAccess(app, "pk_feat_a_123"))?.features).toEqual([]);
      const { rows } = await owner.query<{ id: string }>("INSERT INTO tenants (name, notify_email) VALUES ('New', 'n@n.example') RETURNING id");
      expect(await tenantFeatures(app, rows[0]!.id)).toEqual([]);
    });

    it("switching a feature on affects that tenant only, is audited, and switching it off removes it", async () => {
      const op = operatorFeatureRepo(app, OP);
      await op.setFeature(A.tenantId, "attribution", true);
      await op.setFeature(A.tenantId, "instant-response", true);
      await op.setFeature(A.tenantId, "attribution", true); // idempotent
      expect(await tenantFeatures(app, A.tenantId)).toEqual(["instant-response", "attribution"]);
      expect(await tenantFeatures(app, B.tenantId)).toEqual([]);
      expect(await findSiteAccess(app, "pk_feat_a_123")).toMatchObject({ tenantId: A.tenantId, features: ["instant-response", "attribution"] });
      expect((await op.settings(A.tenantId))?.features).toEqual(["instant-response", "attribution"]);
      await op.setFeature(A.tenantId, "attribution", false);
      expect(await tenantFeatures(app, A.tenantId)).toEqual(["instant-response"]);
      const audit = await owner.query<{ action: string; actor: string; detail: { feature: string } }>("SELECT action, actor, detail FROM operator_audit ORDER BY created_at");
      expect(audit.rows.map((a) => `${a.action}:${a.detail.feature}:${a.actor}`)).toEqual([
        `feature_on:attribution:${OP}`,
        `feature_on:instant-response:${OP}`,
        `feature_on:attribution:${OP}`,
        `feature_off:attribution:${OP}`,
      ]);
    });

    it("feature toggles never change the plan's modules, and plan modules never show up as features", async () => {
      const before = (await findSiteKey(app, "pk_feat_a_123"))!.modules;
      await operatorFeatureRepo(app, OP).setFeature(A.tenantId, "sms", true);
      await owner.query("INSERT INTO entitlement_overrides (tenant_id, module, granted) VALUES ($1, 'content', false)", [A.tenantId]);
      const access = (await findSiteAccess(app, "pk_feat_a_123"))!;
      expect(access.features).toEqual(["sms"]);
      expect(access.modules).toEqual(before.filter((m) => m !== "content"));
      expect((await findSiteKey(app, "pk_feat_a_123"))!.modules).toEqual(access.modules);
    });

    it("rejects unknown features and tenants", async () => {
      const op = operatorFeatureRepo(app, OP);
      await expect(op.setFeature(A.tenantId, "enquiries", true)).rejects.toThrow(FeatureError);
      await expect(op.setFeature("00000000-0000-4000-8000-000000000000", "sms", true)).rejects.toThrow(OperatorError);
      expect(await op.settings("00000000-0000-4000-8000-000000000000")).toBeUndefined();
    });

    it("the app role cannot flip a feature by writing entitlement_overrides itself", async () => {
      await expect(
        withTenant(app, A.tenantId, (c) => c.query("INSERT INTO entitlement_overrides (tenant_id, module, granted) VALUES ($1, 'attribution', true)", [A.tenantId])),
      ).rejects.toThrow(/permission denied/);
    });
  });

  describe("per-client settings (operator, audited)", () => {
    it("saves the sender and model, stores only ciphertext, and reports whether a key is saved without returning it", async () => {
      const op = operatorFeatureRepo(app, OP);
      expect(await op.settings(A.tenantId)).toEqual({ fromEmail: null, aiModel: null, resendKeySet: false, resendKeyUpdatedAt: null, features: [] });
      await op.saveSettings(A.tenantId, { fromEmail: "hello@mail.a.example", aiModel: "vendor/model", resendKey: { action: "set", ciphertext: CIPHER } });
      const s = (await op.settings(A.tenantId))!;
      expect(s).toMatchObject({ fromEmail: "hello@mail.a.example", aiModel: "vendor/model", resendKeySet: true });
      expect(s.resendKeyUpdatedAt).toBeInstanceOf(Date);
      expect(JSON.stringify(s)).not.toContain(CIPHER);
      expect((await op.settings(B.tenantId))?.resendKeySet).toBe(false);
      // Saving other fields keeps the key; clearing removes it.
      await op.saveSettings(A.tenantId, { fromEmail: "new@mail.a.example", aiModel: null, resendKey: { action: "keep" } });
      expect(await inTenant(app, A.tenantId, (r) => r.settings.get())).toMatchObject({ fromEmail: "new@mail.a.example", aiModel: null, resendKeyEnc: CIPHER });
      await op.saveSettings(A.tenantId, { fromEmail: "new@mail.a.example", aiModel: null, resendKey: { action: "clear" } });
      expect((await inTenant(app, A.tenantId, (r) => r.settings.get()))?.resendKeyEnc).toBeNull();
    });

    it("the audit trail records that the key changed, never the key or its ciphertext", async () => {
      await operatorFeatureRepo(app, OP).saveSettings(A.tenantId, { fromEmail: null, aiModel: null, resendKey: { action: "set", ciphertext: CIPHER } });
      const { rows } = await owner.query<{ detail: Record<string, unknown> }>("SELECT detail FROM operator_audit WHERE action = 'settings'");
      expect(rows[0]!.detail).toEqual({ fromEmail: null, aiModel: null, resendKey: "set" });
      expect(JSON.stringify(rows)).not.toContain(CIPHER);
    });

    it("refuses anything that is not Worker-made ciphertext, so a plain key can never be stored", async () => {
      const op = operatorFeatureRepo(app, OP);
      await expect(op.saveSettings(A.tenantId, { fromEmail: null, aiModel: null, resendKey: { action: "set", ciphertext: "re_live_plaintext_key" } })).rejects.toThrow(FeatureError);
      expect(await inTenant(app, A.tenantId, (r) => r.settings.get())).toBeUndefined();
    });
  });

  describe("cross-tenant entry points", () => {
    it("monthly report: only tenants with attribution on and no scheduled report for the month", async () => {
      expect(await tenantsDueReport(app, "2026-10")).toEqual([]);
      const op = operatorFeatureRepo(app, OP);
      await op.setFeature(A.tenantId, "attribution", true);
      await op.setFeature(B.tenantId, "instant-response", true);
      expect(await tenantsDueReport(app, "2026-10")).toEqual([A.tenantId]);
      await owner.query("INSERT INTO monthly_reports (tenant_id, period, kind, stats) VALUES ($1, '2026-10', 'manual', '{}')", [A.tenantId]);
      expect(await tenantsDueReport(app, "2026-10")).toEqual([A.tenantId]); // a manual send does not count
      await owner.query("INSERT INTO monthly_reports (tenant_id, period, kind, stats) VALUES ($1, '2026-10', 'scheduled', '{}')", [A.tenantId]);
      expect(await tenantsDueReport(app, "2026-10")).toEqual([]);
      expect(await tenantsDueReport(app, "2026-11")).toEqual([A.tenantId]);
    });

    it("consent log retention removes only rows older than the cutoff", async () => {
      await seedB();
      await owner.query("INSERT INTO consent_log (tenant_id, site_id, cookies, tracking, action, banner_version, created_at) VALUES ($1, $2, false, false, 'necessary', 1, now() - interval '800 days')", [A.tenantId, A.siteId]);
      expect(await purgeConsentLog(app, new Date(Date.now() - 730 * 86400_000))).toBe(1);
      expect((await owner.query("SELECT 1 FROM consent_log")).rowCount).toBe(1);
    });
  });
});

/**
 * The brief: "Test the migration against a copy of the current schema." Builds a database with only the
 * migrations that are live today (0000-0015), fills it like production (a tenant, a site, enquiries, a plan
 * override), then applies the Phase 1 migrations on top and checks nothing existing changed.
 */
describe.skipIf(!serverUrl)("phase 1 migration on top of the current schema", () => {
  const DB = "pulse_test_features_upgrade";
  let ownerUrl: string;
  let owner: PgClient;

  beforeAll(async () => {
    const server = await connect(serverUrl!);
    try {
      await server.query("SELECT pg_advisory_lock(hashtext('pulse_test_setup'))");
      await server.query(`DROP DATABASE IF EXISTS ${DB}`);
      await server.query(`CREATE DATABASE ${DB}`);
      // Roles are cluster-wide; make sure pulse_app exists before 0001 runs alongside other packages' setup.
      const u = new URL(serverUrl!);
      u.pathname = `/${DB}`;
      ownerUrl = u.toString();
      const old = mkdtempSync(join(tmpdir(), "pulse-migrations-"));
      cpSync(MIGRATIONS_DIR, old, { recursive: true });
      const journalPath = join(old, "meta/_journal.json");
      const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: Array<{ tag: string }> };
      // The schema as it was just before Phase 1: everything up to its first migration. Later migrations (0018 on) run with it.
      journal.entries = journal.entries.slice(0, journal.entries.findIndex((e) => e.tag.includes("phase1")));
      expect(journal.entries.at(-1)!.tag).toBe("0015_ai_rls");
      writeFileSync(journalPath, JSON.stringify(journal));
      const c = await connect(ownerUrl);
      try {
        await migrate(toDb(c), { migrationsFolder: old });
      } finally {
        await c.end();
      }
    } finally {
      await server.end();
    }
    owner = await connect(ownerUrl);
  });
  afterAll(() => owner?.end());

  it("keeps existing tenants, enquiries, plans and overrides, and leaves every feature off", async () => {
    expect((await owner.query("SELECT to_regclass('reply_drafts') AS t")).rows[0].t).toBeNull();
    const ids = await provisionSite(owner, site("pk_live_like_001", "Calder + Vale"));
    await owner.query(
      `INSERT INTO enquiries (tenant_id, site_id, project, project_label, name, email, consent_text, consented_at, status, value, journey, contacted_at)
       VALUES ($1, $2, 'kitchen', 'Kitchen', 'Existing Lead', 'lead@x.example', 'I agree.', now(), 'quoted', 42000, '{"landing":"/","pages":[]}', now())`,
      [ids.tenantId, ids.siteId],
    );
    await owner.query("INSERT INTO entitlement_overrides (tenant_id, module, granted, reason) VALUES ($1, 'content', false, 'existing override')", [ids.tenantId]);
    const snapshot = async () => ({
      tenants: (await owner.query("SELECT * FROM tenants ORDER BY id")).rows,
      sites: (await owner.query("SELECT * FROM sites ORDER BY id")).rows,
      keys: (await owner.query("SELECT * FROM site_keys ORDER BY key")).rows,
      enquiries: (await owner.query("SELECT * FROM enquiries ORDER BY id")).rows,
      subscriptions: (await owner.query("SELECT * FROM subscriptions ORDER BY tenant_id")).rows,
      overrides: (await owner.query("SELECT * FROM entitlement_overrides ORDER BY tenant_id, module")).rows,
      modules: (await owner.query("SELECT pulse_effective_modules($1) AS m", [ids.tenantId])).rows[0].m,
      siteForKey: (await owner.query("SELECT * FROM pulse_site_for_key('pk_live_like_001')")).rows,
      operatorPlans: (await owner.query("SELECT * FROM pulse_op_plans() ORDER BY tenant_id")).rows,
    });
    const before = await snapshot();
    expect(before.modules).toEqual(["analytics", "enquiries", "ai"]);

    await runMigrations(ownerUrl); // the Phase 1 migrations only: the rest is already applied
    await runMigrations(ownerUrl); // and running again is a no-op

    // Everything that was there is unchanged. A later migration may add a column (additive, D43), so the rows
    // are compared on the columns they had before: `enquiries.details` (D69) is new and empty for an old lead.
    const after = await snapshot();
    expect(after.enquiries.map(({ details, ...row }) => (expect(details).toBeNull(), row))).toEqual(before.enquiries);
    expect({ ...after, enquiries: before.enquiries }).toEqual(before);
    expect((await owner.query("SELECT pulse_tenant_features($1) AS f", [ids.tenantId])).rows[0].f).toEqual([]);
    expect((await owner.query("SELECT * FROM pulse_site_access('pk_live_like_001')")).rows[0]).toMatchObject({ tenant_id: ids.tenantId, modules: before.modules, features: [] });
    for (const t of TABLES) expect((await owner.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, t).toBe(0);
    // The widened check still refuses anything that is neither a plan module nor a feature.
    await expect(owner.query("INSERT INTO entitlement_overrides (tenant_id, module, granted) VALUES ($1, 'nonsense', true)", [ids.tenantId])).rejects.toThrow(/entitlement_overrides_module_check/);
  });
});
