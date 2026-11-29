/**
 * Consent banner, server side. Off = the element is told to render nothing and no choice is logged.
 * A logged choice is the choice and a timestamp: nothing that identifies the visitor.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CONSENT_BANNER_VERSION, ConsentConfig, ConsentRecorded } from "@rebirth-wd/shared";
import { serverUrl } from "../../test/harness";
import { kit, ORIGIN, type Kit, type Tenant } from "../../test/features";
import { CONSENT_LOG_PER_MINUTE } from "./routes";

describe.skipIf(!serverUrl)("consent banner API (real Postgres)", () => {
  let k: Kit;
  let A: Tenant;
  let B: Tenant;
  const KEY = "pk_feat_tenant_a";
  const config = (key = KEY, origin: string | null = ORIGIN) => k.app.request(`/v1/consent/config?key=${key}`, { headers: origin ? { origin } : {} }, k.h.env);
  const record = (body: unknown, origin = ORIGIN) =>
    k.app.request("/v1/consent", { method: "POST", headers: { "content-type": "text/plain;charset=UTF-8", origin }, body: typeof body === "string" ? body : JSON.stringify(body) }, k.h.env);
  const choice = (over: Record<string, unknown> = {}) => ({ siteKey: KEY, cookies: true, tracking: false, action: "custom", version: CONSENT_BANNER_VERSION, ...over });
  const rows = async () => (await k.h.owner.query("SELECT tenant_id, site_id, cookies, tracking, action, banner_version, created_at FROM consent_log ORDER BY created_at")).rows;

  beforeAll(async () => {
    k = await kit("pulse_test_consent");
  });
  afterAll(() => k?.close());
  beforeEach(async () => {
    k.resetEnv();
    ({ A, B } = await k.twoTenants());
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("off by default: the banner is told not to show and choices are not logged", async () => {
    const res = await config();
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(ConsentConfig.parse(await res.json())).toEqual({ enabled: false, siteName: "Calder + Vale", privacyUrl: `${ORIGIN}/privacy/`, version: CONSENT_BANNER_VERSION });
    const post = await record(choice());
    expect(post.status).toBe(404);
    expect(await post.json()).toEqual({ error: "feature_off", feature: "consent-banner" });
    expect(await rows()).toEqual([]);
  });

  it("on for one business only", async () => {
    await k.feature(A, "consent-banner");
    expect(ConsentConfig.parse(await (await config()).json()).enabled).toBe(true);
    expect(ConsentConfig.parse(await (await config("pk_feat_tenant_b")).json()).enabled).toBe(false);
    expect((await record(choice({ siteKey: "pk_feat_tenant_b" }))).status).toBe(404);
  });

  it("checks the site key and the origin", async () => {
    await k.feature(A, "consent-banner");
    expect((await config("nope")).status).toBe(400);
    expect((await config("pk_unknown_site_0001")).status).toBe(404);
    const other = await config(KEY, "https://evil.example");
    expect(other.status).toBe(403);
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
    expect((await config(KEY, null)).status).toBe(403);
    expect((await record(choice(), "https://evil.example")).status).toBe(403);
    expect((await record(choice({ siteKey: "pk_unknown_site_0001" }))).status).toBe(404);
    expect((await record("{not json")).status).toBe(400);
    expect((await record(choice({ action: "maybe" }))).status).toBe(422);
    expect((await record(choice({ tracking: "yes" }))).status).toBe(422);
    expect((await record(JSON.stringify(choice()) + " ".repeat(3000))).status).toBe(413);
    expect(await rows()).toEqual([]);
  });

  it("logs each choice with a timestamp, under the right business, and nothing about the visitor", async () => {
    await k.feature(A, "consent-banner");
    const t0 = Date.now();
    const res = await k.app.request(
      "/v1/consent",
      { method: "POST", headers: { "content-type": "text/plain", origin: ORIGIN, "cf-connecting-ip": "203.0.113.9", "user-agent": "TestBrowser/1.0", cookie: "visitor=abc" }, body: JSON.stringify(choice()) },
      k.h.env,
    );
    expect(res.status).toBe(201);
    const out = ConsentRecorded.parse(await res.json());
    expect(Math.abs(new Date(out.at).getTime() - t0)).toBeLessThan(10_000);
    const [row] = await rows();
    expect(row).toMatchObject({ tenant_id: A.tenantId, site_id: A.siteId, cookies: true, tracking: false, action: "custom", banner_version: CONSENT_BANNER_VERSION });
    expect(row.created_at).toBeInstanceOf(Date);
    const cols = (await k.h.owner.query<{ column_name: string }>("SELECT column_name FROM information_schema.columns WHERE table_name = 'consent_log' ORDER BY 1")).rows.map((r) => r.column_name);
    expect(cols).toEqual(["action", "banner_version", "cookies", "created_at", "id", "site_id", "tenant_id", "tracking"]);
    expect(JSON.stringify((await k.h.owner.query("SELECT * FROM consent_log")).rows)).not.toMatch(/203\.0\.113\.9|TestBrowser|visitor=abc/);
    expect((await k.h.owner.query("SELECT 1 FROM consent_log WHERE tenant_id = $1", [B.tenantId])).rowCount).toBe(0);
  });

  it("the button decides: 'Necessary only' is never stored as a yes, 'Accept both' is both", async () => {
    await k.feature(A, "consent-banner");
    await record(choice({ action: "necessary", cookies: true, tracking: true }));
    await record(choice({ action: "all", cookies: false, tracking: false }));
    await record(choice({ action: "custom", cookies: false, tracking: true }));
    expect((await rows()).map((r) => [r.action, r.cookies, r.tracking])).toEqual([
      ["necessary", false, false],
      ["all", true, true],
      ["custom", false, true],
    ]);
  });

  it("caps how fast one business's log can be filled; another business and the next minute are unaffected", async () => {
    await k.feature(A, "consent-banner");
    await k.feature(B, "consent-banner");
    await k.h.owner.query(
      "INSERT INTO consent_log (tenant_id, site_id, cookies, tracking, action, banner_version) SELECT $1, $2, false, false, 'necessary', 1 FROM generate_series(1, $3::int)",
      [A.tenantId, A.siteId, CONSENT_LOG_PER_MINUTE - 1],
    );
    expect((await record(choice())).status).toBe(201); // the last one inside the cap
    const over = await record(choice());
    expect(over.status).toBe(429);
    expect(await over.json()).toEqual({ error: "rate_limited" });
    expect(over.headers.get("retry-after")).toBe("60");
    expect(over.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(await rows()).toHaveLength(CONSENT_LOG_PER_MINUTE);
    // Tenant B's site, same moment: not affected by A's flood.
    const b = await k.app.request("/v1/consent", { method: "POST", headers: { "content-type": "text/plain", origin: ORIGIN }, body: JSON.stringify(choice({ siteKey: "pk_feat_tenant_b" })) }, k.h.env);
    expect(b.status).toBe(201);
    // Once the minute has passed, A's choices are logged again.
    await k.h.owner.query("UPDATE consent_log SET created_at = created_at - interval '2 minutes' WHERE tenant_id = $1", [A.tenantId]);
    expect((await record(choice())).status).toBe(201);
  });

  it("deletes choices older than 24 months on the daily tick, and only then", async () => {
    await k.feature(A, "consent-banner");
    await k.h.owner.query(
      `INSERT INTO consent_log (tenant_id, site_id, cookies, tracking, action, banner_version, created_at)
       VALUES ($1,$2,true,true,'all',1, now() - interval '25 months'), ($1,$2,false,false,'necessary',1, now() - interval '23 months')`,
      [A.tenantId, A.siteId],
    );
    const today = new Date().toISOString().slice(0, 10);
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${today}T12:00:00Z`) }); // 10 pm Brisbane
    await k.cron();
    expect(await rows()).toHaveLength(2);
    vi.setSystemTime(new Date(`${today}T17:05:00Z`)); // 3:05 am Brisbane
    vi.spyOn(console, "log").mockImplementation(() => {});
    await k.cron();
    expect((await rows()).map((r) => r.action)).toEqual(["necessary"]);
  });
});
