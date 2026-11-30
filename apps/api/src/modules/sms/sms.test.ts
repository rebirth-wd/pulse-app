/**
 * SMS backend against a mock provider. No real provider is called. Proves the send path, the message log,
 * opt-outs (STOP/START) and that nothing sends while the feature is off or not configured.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SmsMessage, SmsMessageList } from "@rebirth-wd/shared";
import { inboundIntent, normalisePhone, smsSetup } from "../../lib/sms";
import { serverUrl } from "../../test/harness";
import { featureFetch, kit, SMS_TEST_BASE, type Kit, type Tenant } from "../../test/features";
import type { Bindings } from "../../types";

describe("sms helpers", () => {
  it("normalises Australian numbers to E.164", () => {
    expect(normalisePhone("0412 345 678")).toBe("+61412345678");
    expect(normalisePhone("(07) 3123 4567")).toBe("+61731234567");
    expect(normalisePhone("61412345678")).toBe("+61412345678");
    expect(normalisePhone("+64 21 123 4567")).toBe("+64211234567");
    expect(normalisePhone("12345")).toBeNull();
    expect(normalisePhone("call me")).toBeNull();
  });
  it("reads STOP and START replies", () => {
    for (const w of ["STOP", " stop ", "Stop.", "UNSUBSCRIBE", "opt out", "STOPALL", "stop please"]) expect(inboundIntent(w)).toBe("stop");
    for (const w of ["START", "unstop", "Opt in"]) expect(inboundIntent(w)).toBe("start");
    for (const w of ["Thanks!", "Can you call me", "", "nonstop"]) expect(inboundIntent(w)).toBeNull();
  });
  it("is not configured until a known provider, a sender and its credentials are set", () => {
    const env = (o: Partial<Bindings>) => o as Bindings;
    expect(smsSetup(env({}))).toEqual({ ready: false, reason: "Not configured" });
    expect(smsSetup(env({ SMS_PROVIDER: "carrier-pigeon", SMS_FROM: "Pulse" }))).toMatchObject({ ready: false });
    expect(smsSetup(env({ SMS_PROVIDER: "mock" }))).toEqual({ ready: false, reason: "Not configured (SMS_FROM is missing)" });
    expect(smsSetup(env({ SMS_PROVIDER: "http", SMS_FROM: "Pulse" }))).toEqual({ ready: false, reason: "Not configured (SMS_API_KEY, SMS_BASE_URL missing)" });
    expect(smsSetup(env({ SMS_PROVIDER: "clicksend", SMS_FROM: "Pulse", SMS_ACCOUNT: "u" }))).toMatchObject({ ready: false });
    expect(smsSetup(env({ SMS_PROVIDER: "Twilio", SMS_FROM: "+61400000000", SMS_ACCOUNT: "AC1", SMS_API_KEY: "t" }))).toMatchObject({ ready: true, from: "+61400000000" });
  });
});

describe.skipIf(!serverUrl)("sms (real Postgres, mock provider)", () => {
  let k: Kit;
  let A: Tenant;
  let B: Tenant;
  const post = (body: unknown, org?: string) => k.dash("/sms/messages", { method: "POST", body, org });
  const list = async (org?: string) => SmsMessageList.parse(await (await k.dash("/sms/messages", { org })).json()).items;
  const inbound = (body: unknown, token: string | null = "hook-secret", form = false) =>
    k.app.request(
      `/v1/sms/inbound${token ? `?token=${token}` : ""}`,
      { method: "POST", headers: { "content-type": form ? "application/x-www-form-urlencoded" : "application/json" }, body: form ? new URLSearchParams(body as Record<string, string>).toString() : JSON.stringify(body) },
      k.h.env,
    );
  const useHttpProvider = () => Object.assign(k.h.env, { SMS_PROVIDER: "http", SMS_FROM: "AlphaKitch", SMS_API_KEY: "sms-key", SMS_BASE_URL: SMS_TEST_BASE, SMS_WEBHOOK_SECRET: "hook-secret" });

  beforeAll(async () => {
    k = await kit("pulse_test_sms");
  });
  afterAll(() => k?.close());
  beforeEach(async () => {
    k.resetEnv();
    ({ A, B } = await k.twoTenants());
  });
  afterEach(() => vi.unstubAllGlobals());

  it("off: the routes do not exist for the business and nothing is queued", async () => {
    useHttpProvider();
    const f = featureFetch();
    for (const res of [await post({ to: "0412 345 678", body: "Hi" }), await k.dash("/sms/messages")]) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "feature_off", feature: "sms" });
    }
    expect(k.h.queue).toEqual([]);
    expect(f.calls).toEqual([]);
    expect((await k.h.owner.query("SELECT 1 FROM sms_messages")).rowCount).toBe(0);
  });

  it("sends through the configured provider and logs the message", async () => {
    useHttpProvider();
    await k.feature(A, "sms");
    const f = featureFetch();
    const res = await post({ to: "0412 345 678", body: "  Hi Sam, are you free for a call tomorrow?  " });
    expect(res.status).toBe(202);
    const queued = SmsMessage.parse(await res.json());
    expect(queued).toMatchObject({ to: "+61412345678", body: "Hi Sam, are you free for a call tomorrow?", status: "queued", error: null });
    expect(k.h.queue).toEqual([{ type: "sms.send", tenantId: A.tenantId, messageId: queued.id }]);
    expect(f.calls).toEqual([]); // nothing is sent inside the request
    const job = k.h.queue[0]!;
    expect((await k.drain()).retried).toEqual([]);
    expect(f.calls).toEqual([{ url: `${SMS_TEST_BASE}/messages`, auth: "Bearer sms-key", body: { to: "+61412345678", from: "AlphaKitch", body: "Hi Sam, are you free for a call tomorrow?" } }]);
    expect((await list())[0]).toMatchObject({ id: queued.id, status: "sent" });
    expect((await k.h.owner.query<{ provider: string; provider_message_id: string }>("SELECT provider, provider_message_id FROM sms_messages")).rows).toEqual([{ provider: "http", provider_message_id: "sms_123" }]);
    // The job again: not sent twice.
    k.h.queue.push(job);
    await k.drain();
    expect(f.calls).toHaveLength(1);
  });

  it("works end to end with the built-in mock provider (no network at all)", async () => {
    Object.assign(k.h.env, { SMS_PROVIDER: "mock", SMS_FROM: "Pulse" });
    await k.feature(A, "sms");
    const f = featureFetch();
    await post({ to: "+61412345678", body: "Hello" });
    await k.drain();
    expect(f.calls).toEqual([]);
    expect((await list())[0]).toMatchObject({ status: "sent" });
  });

  it("validates the number and the text", async () => {
    Object.assign(k.h.env, { SMS_PROVIDER: "mock", SMS_FROM: "Pulse" });
    await k.feature(A, "sms");
    expect((await post({ to: "not a number", body: "Hi" })).status).toBe(422);
    expect((await post({ to: "0412 345 678", body: "   " })).status).toBe(422);
    expect((await post({ to: "0412 345 678", body: "x".repeat(1531) })).status).toBe(422);
    expect((await post({ to: "0412 345 678", body: "Hi", enquiryId: "99999999-9999-4999-8999-999999999999" })).status).toBe(404);
    expect(k.h.queue).toEqual([]);
  });

  it("a provider failure is logged as failed and not retried", async () => {
    useHttpProvider();
    await k.feature(A, "sms");
    featureFetch({ sms: 500 });
    await post({ to: "0412 345 678", body: "Hi" });
    expect(await k.drain()).toEqual({ acked: ["sms.send"], retried: [] });
    expect((await list())[0]).toMatchObject({ status: "failed", error: "provider returned 500", sentAt: null });
  });

  it("STOP opts a number out, later messages are blocked, START opts back in", async () => {
    useHttpProvider();
    await k.feature(A, "sms");
    await k.feature(B, "sms");
    const f = featureFetch();
    await post({ to: "0412 345 678", body: "First" });
    await k.drain();
    expect(f.calls).toHaveLength(1);

    expect((await inbound({ from: "+61412345678", body: "STOP" }, null)).status).toBe(401);
    expect((await inbound({ from: "+61412345678", body: "STOP" }, "wrong-secret")).status).toBe(401);
    expect((await inbound({ from: "+61412345678", body: "Thanks, talk soon" })).status).toBe(200);
    expect((await k.h.owner.query("SELECT 1 FROM sms_opt_outs")).rowCount).toBe(0);
    const stop = await inbound({ From: "+61412345678", Body: "Stop" }, "hook-secret", true); // Twilio-style form post
    expect(await stop.json()).toEqual({ ok: true, action: "stop", affected: 1 });
    expect((await k.h.owner.query("SELECT tenant_id, phone FROM sms_opt_outs")).rows).toEqual([{ tenant_id: A.tenantId, phone: "+61412345678" }]);

    const blocked = SmsMessage.parse(await (await post({ to: "0412345678", body: "Second" })).json());
    expect(blocked).toMatchObject({ status: "blocked", error: "opted_out" });
    expect(k.h.queue).toEqual([]);
    expect(f.calls).toHaveLength(1);
    // B never texted this person, so B is not opted out by A's STOP.
    expect(SmsMessage.parse(await (await post({ to: "0412345678", body: "From Bravo" }, "org_test_b")).json()).status).toBe("queued");
    await k.drain();
    expect(f.calls).toHaveLength(2);

    expect(await (await inbound({ from: "0412 345 678", body: "START" })).json()).toMatchObject({ action: "start", affected: 1 });
    expect(SmsMessage.parse(await (await post({ to: "0412345678", body: "Third" })).json()).status).toBe("queued");
    expect((await inbound({ from: "nope", body: "STOP" })).status).toBe(422);
    delete k.h.env.SMS_WEBHOOK_SECRET;
    expect((await inbound({ from: "+61412345678", body: "STOP" })).status).toBe(503);
  });

  it("a STOP that arrives while a message is queued still blocks it; so does switching the feature off", async () => {
    useHttpProvider();
    await k.feature(A, "sms");
    const f = featureFetch();
    await post({ to: "0412 345 678", body: "First" });
    await k.drain();
    await post({ to: "0412 345 678", body: "Queued then stopped" });
    await inbound({ from: "+61412345678", body: "STOP" });
    await k.drain();
    await post({ to: "0499 000 111", body: "Queued then switched off" });
    await k.feature(A, "sms", false);
    await k.drain();
    expect(f.calls).toHaveLength(1);
    const rows = (await k.h.owner.query<{ body: string; status: string; error: string | null }>("SELECT body, status, error FROM sms_messages ORDER BY created_at")).rows;
    expect(rows).toEqual([
      { body: "First", status: "sent", error: null },
      { body: "Queued then stopped", status: "blocked", error: "opted_out" },
      { body: "Queued then switched off", status: "blocked", error: "feature_off" },
    ]);
  });

  it("blocks and logs when no provider is configured, even if the toggle was forced on", async () => {
    await k.feature(A, "sms"); // straight in SQL: the API itself refuses this (see tenant-features tests)
    const f = featureFetch();
    const res = SmsMessage.parse(await (await post({ to: "0412 345 678", body: "Hi" })).json());
    expect(res).toMatchObject({ status: "blocked", error: "not_configured" });
    expect(k.h.queue).toEqual([]);
    expect(f.calls).toEqual([]);
  });

  it("a business sees only its own messages", async () => {
    Object.assign(k.h.env, { SMS_PROVIDER: "mock", SMS_FROM: "Pulse" });
    await k.feature(A, "sms");
    await k.feature(B, "sms");
    await post({ to: "0412 345 678", body: "Alpha only" });
    await post({ to: "0412 345 678", body: "Bravo only" }, "org_test_b");
    expect((await list()).map((m) => m.body)).toEqual(["Alpha only"]);
    expect((await list("org_test_b")).map((m) => m.body)).toEqual(["Bravo only"]);
  });
});
