/**
 * Operator toggles and per-client settings. Proves: every feature is off by default, toggles are audited and
 * per tenant, SMS cannot be enabled while not configured, and a client's Resend key is encrypted at rest and
 * never comes back out of any API.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardMe, TenantFeatures } from "@rebirth-wd/shared";
import { decryptSecret, encryptSecret, canStoreSecrets, SecretsError } from "../../lib/secrets";
import { serverUrl } from "../../test/harness";
import { kit, OPERATOR, TEST_ENCRYPTION_KEY, type Kit, type Tenant } from "../../test/features";

const RESEND_KEY = "re_TenantAlpha_1234567890abcdef";

describe("secrets (AES-256-GCM, bound to the tenant)", () => {
  const T1 = "11111111-1111-4111-8111-111111111111";
  const T2 = "22222222-2222-4222-8222-222222222222";
  it("round-trips, and never stores the plaintext", async () => {
    const stored = await encryptSecret(TEST_ENCRYPTION_KEY, T1, RESEND_KEY);
    expect(stored).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(stored).not.toContain(RESEND_KEY);
    expect(atob(stored.split(".")[2]!.replace(/-/g, "+").replace(/_/g, "/"))).not.toContain(RESEND_KEY);
    expect(await decryptSecret(TEST_ENCRYPTION_KEY, T1, stored)).toBe(RESEND_KEY);
    expect(await encryptSecret(TEST_ENCRYPTION_KEY, T1, RESEND_KEY)).not.toBe(stored); // fresh IV each time
  });
  it("does not decrypt for another tenant, with another key, or after tampering", async () => {
    const stored = await encryptSecret(TEST_ENCRYPTION_KEY, T1, RESEND_KEY);
    await expect(decryptSecret(TEST_ENCRYPTION_KEY, T2, stored)).rejects.toBeInstanceOf(SecretsError);
    const otherKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
    await expect(decryptSecret(otherKey, T1, stored)).rejects.toBeInstanceOf(SecretsError);
    const [v, iv, ct] = stored.split(".");
    const flipped = ct!.slice(0, -2) + (ct!.endsWith("AA") ? "BB" : "AA");
    await expect(decryptSecret(TEST_ENCRYPTION_KEY, T1, `${v}.${iv}.${flipped}`)).rejects.toBeInstanceOf(SecretsError);
    await expect(decryptSecret(TEST_ENCRYPTION_KEY, T1, "v2.a.b")).rejects.toBeInstanceOf(SecretsError);
  });
  it("needs a 32-byte key", async () => {
    expect(await canStoreSecrets(undefined)).toBe(false);
    expect(await canStoreSecrets(btoa("short"))).toBe(false);
    expect(await canStoreSecrets(TEST_ENCRYPTION_KEY)).toBe(true);
    await expect(encryptSecret(undefined, T1, "x")).rejects.toBeInstanceOf(SecretsError);
  });
});

describe.skipIf(!serverUrl)("operator: feature toggles and per-client settings (real Postgres)", () => {
  let k: Kit;
  let A: Tenant;
  let B: Tenant;
  const view = async (t: Tenant) => TenantFeatures.parse(await (await k.op(`/tenants/${t.tenantId}/features`)).json());
  const put = (t: Tenant, path: string, body: unknown) => k.op(`/tenants/${t.tenantId}${path}`, { method: "PUT", body });

  beforeAll(async () => {
    k = await kit("pulse_test_tenant_features");
  });
  afterAll(() => k?.close());
  beforeEach(async () => {
    k.resetEnv();
    ({ A, B } = await k.twoTenants());
  });
  afterEach(() => vi.unstubAllGlobals());

  it("every feature is off by default, for an existing tenant and in /me", async () => {
    const v = await view(A);
    expect(v.features.map((f) => [f.key, f.enabled])).toEqual([
      ["instant-response", false],
      ["consent-banner", false],
      ["attribution", false],
      ["sms", false],
    ]);
    expect(v.settings).toMatchObject({ fromEmail: null, aiModel: null, resendKeySet: false, resendKeyUpdatedAt: null, canStoreKeys: false });
    const me = DashboardMe.parse(await (await k.dash("/me")).json());
    expect(me.features).toEqual([]);
    // Feature keys never leak into plan modules.
    expect(me.entitlements.modules).toEqual(["analytics", "enquiries", "content", "ai"]);
  });

  it("switches one feature on for one business, audited, and off again", async () => {
    const res = await put(A, "/features/attribution", { enabled: true });
    expect(res.status).toBe(200);
    expect(TenantFeatures.parse(await res.json()).features.find((f) => f.key === "attribution")?.enabled).toBe(true);
    expect(DashboardMe.parse(await (await k.dash("/me")).json()).features).toEqual(["attribution"]);
    expect(DashboardMe.parse(await (await k.dash("/me", { org: "org_test_b" })).json()).features).toEqual([]);
    expect((await view(B)).features.every((f) => !f.enabled)).toBe(true);
    // Plan modules are untouched by a feature grant.
    expect(DashboardMe.parse(await (await k.dash("/me")).json()).entitlements.modules).toEqual(["analytics", "enquiries", "content", "ai"]);

    await put(A, "/features/attribution", { enabled: false });
    expect(DashboardMe.parse(await (await k.dash("/me")).json()).features).toEqual([]);
    const { rows } = await k.h.owner.query("SELECT actor, action, tenant_id, detail FROM operator_audit ORDER BY created_at, action DESC");
    expect(rows).toEqual([
      { actor: OPERATOR, action: "feature_on", tenant_id: A.tenantId, detail: { feature: "attribution" } },
      { actor: OPERATOR, action: "feature_off", tenant_id: A.tenantId, detail: { feature: "attribution" } },
    ]);
  });

  it("shows SMS as not configured and refuses to enable it", async () => {
    const sms = (await view(A)).features.find((f) => f.key === "sms")!;
    expect(sms).toMatchObject({ enabled: false, available: false, note: "Not configured" });
    const res = await put(A, "/features/sms", { enabled: true });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "not_configured", feature: "sms" });
    expect((await k.h.owner.query("SELECT 1 FROM entitlement_overrides")).rowCount).toBe(0);
    expect((await k.h.owner.query("SELECT 1 FROM operator_audit")).rowCount).toBe(0);
    // Half-configured is still not configured.
    Object.assign(k.h.env, { SMS_PROVIDER: "twilio", SMS_FROM: "+61400000000" });
    expect((await view(A)).features.find((f) => f.key === "sms")).toMatchObject({ available: false, note: "Not configured (SMS_ACCOUNT, SMS_API_KEY missing)" });
    expect((await put(A, "/features/sms", { enabled: true })).status).toBe(409);
    // Configuration only: once a provider is set the same toggle works.
    Object.assign(k.h.env, { SMS_PROVIDER: "mock" });
    expect((await view(A)).features.find((f) => f.key === "sms")).toMatchObject({ available: true, note: null });
    expect((await put(A, "/features/sms", { enabled: true })).status).toBe(200);
  });

  it("stores a client's Resend key encrypted and never returns it", async () => {
    k.h.env.SETTINGS_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
    const logs: string[] = [];
    for (const m of ["log", "error", "warn", "info"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(" ")));
    const res = await put(A, "/settings", { fromEmail: "hello@mail.alpha.example", aiModel: "vendor/some-model", resendApiKey: RESEND_KEY });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(RESEND_KEY);
    expect(text).not.toContain("resend_key_enc");
    expect(TenantFeatures.parse(JSON.parse(text)).settings).toMatchObject({ fromEmail: "hello@mail.alpha.example", aiModel: "vendor/some-model", resendKeySet: true, canStoreKeys: true });

    const { rows } = await k.h.owner.query<{ tenant_id: string; resend_key_enc: string }>("SELECT tenant_id, resend_key_enc FROM tenant_settings");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.resend_key_enc).toMatch(/^v1\./);
    expect(rows[0]!.resend_key_enc).not.toContain(RESEND_KEY);
    expect(await decryptSecret(TEST_ENCRYPTION_KEY, A.tenantId, rows[0]!.resend_key_enc)).toBe(RESEND_KEY);
    await expect(decryptSecret(TEST_ENCRYPTION_KEY, B.tenantId, rows[0]!.resend_key_enc)).rejects.toBeInstanceOf(SecretsError);

    // Not in the audit trail, not in any log line, not in any later read.
    const audit = JSON.stringify((await k.h.owner.query("SELECT * FROM operator_audit")).rows);
    expect(audit).not.toContain(RESEND_KEY);
    expect(audit).toContain('"resendKey":"set"');
    expect(logs.join("\n")).not.toContain(RESEND_KEY);
    expect(await (await k.op(`/tenants/${A.tenantId}/features`)).text()).not.toContain(RESEND_KEY);
    expect(await (await k.op("/overview")).text()).not.toContain(RESEND_KEY);
    expect(await (await k.op("/audit")).text()).not.toContain(RESEND_KEY);
    expect(await (await k.dash("/me")).text()).not.toContain(RESEND_KEY);
    expect((await view(B)).settings.resendKeySet).toBe(false);
  });

  it("keeps the key when it is left out, replaces it, and clears it", async () => {
    k.h.env.SETTINGS_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
    const stored = async () => (await k.h.owner.query<{ resend_key_enc: string | null }>("SELECT resend_key_enc FROM tenant_settings WHERE tenant_id = $1", [A.tenantId])).rows[0]?.resend_key_enc;
    await put(A, "/settings", { fromEmail: "a@mail.alpha.example", aiModel: null, resendApiKey: RESEND_KEY });
    const first = await stored();
    await put(A, "/settings", { fromEmail: "b@mail.alpha.example", aiModel: "" });
    expect(await stored()).toBe(first);
    expect((await view(A)).settings).toMatchObject({ fromEmail: "b@mail.alpha.example", aiModel: null, resendKeySet: true });
    await put(A, "/settings", { fromEmail: "b@mail.alpha.example", aiModel: null, resendApiKey: "re_Replacement_abcdefgh12345678" });
    expect(await stored()).not.toBe(first);
    expect(await decryptSecret(TEST_ENCRYPTION_KEY, A.tenantId, (await stored())!)).toBe("re_Replacement_abcdefgh12345678");
    await put(A, "/settings", { fromEmail: "b@mail.alpha.example", aiModel: null, resendApiKey: null });
    expect(await stored()).toBeNull();
    expect((await view(A)).settings.resendKeySet).toBe(false);
  });

  it("refuses to store a key when the API has no encryption key, and validates input", async () => {
    const res = await put(A, "/settings", { fromEmail: null, aiModel: null, resendApiKey: RESEND_KEY });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "encryption_not_configured" });
    expect((await k.h.owner.query("SELECT 1 FROM tenant_settings")).rowCount).toBe(0);
    k.h.env.SETTINGS_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
    const bad = await put(A, "/settings", { fromEmail: "not an email", aiModel: "bad model id!", resendApiKey: "sk_live_wrong" });
    expect(bad.status).toBe(422);
    const fields = ((await bad.json()) as { fields: Record<string, string> }).fields;
    expect(Object.keys(fields).sort()).toEqual(["aiModel", "fromEmail", "resendApiKey"]);
    expect(JSON.stringify(fields)).not.toContain("sk_live_wrong");
  });

  it("is operator-only and 404s unknown tenants and features", async () => {
    expect((await k.op(`/tenants/${A.tenantId}/features`, { token: null })).status).toBe(401);
    expect((await k.op(`/tenants/${A.tenantId}/features`, { tok: { sub: "user_business_admin", org: "org_test_a" } })).status).toBe(403);
    expect((await k.op(`/tenants/${A.tenantId}/features/attribution`, { method: "PUT", body: { enabled: true }, tok: { sub: "user_business_admin", org: "org_test_a" } })).status).toBe(403);
    expect((await k.op(`/tenants/${A.tenantId}/settings`, { method: "PUT", body: { fromEmail: null, aiModel: null }, tok: { sub: "user_business_admin", org: "org_test_a" } })).status).toBe(403);
    const missing = "99999999-9999-4999-8999-999999999999";
    expect((await k.op(`/tenants/${missing}/features`)).status).toBe(404);
    expect((await k.op(`/tenants/${missing}/features/attribution`, { method: "PUT", body: { enabled: true } })).status).toBe(404);
    expect((await k.op(`/tenants/${missing}/settings`, { method: "PUT", body: { fromEmail: null, aiModel: null } })).status).toBe(404);
    expect((await put(A, "/features/analytics", { enabled: true })).status).toBe(404);
    expect((await put(A, "/features/attribution", { enabled: "yes" })).status).toBe(422);
    expect((await k.h.owner.query("SELECT 1 FROM entitlement_overrides")).rowCount).toBe(0);
  });
});
