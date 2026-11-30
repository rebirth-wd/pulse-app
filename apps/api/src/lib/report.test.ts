import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, createQueue, createScheduled } from "../app";
import type { Job } from "./jobs";
import type { Bindings, PulseModule } from "../types";
import { parseDsn, reportError } from "./report";

const DSN = "https://abc123publickey@o42.ingest.us.sentry.io/4500001";
const env = (over: Partial<Bindings> = {}) => ({ SENTRY_DSN: DSN, ...over }) as Bindings;

function captureFetch(status = 200) {
  const calls: { url: string; headers: Record<string, string>; lines: unknown[] }[] = [];
  const impl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), headers: init?.headers as Record<string, string>, lines: String(init?.body).split("\n").map((l) => JSON.parse(l) as unknown) });
    return new Response("{}", { status });
  });
  vi.stubGlobal("fetch", impl);
  return { calls, impl };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("error reports (D49)", () => {
  it("reads a DSN and refuses anything that is not one", () => {
    expect(parseDsn(DSN)).toEqual({ key: "abc123publickey", url: "https://o42.ingest.us.sentry.io/api/4500001/envelope/" });
    for (const bad of ["", "not a url", "http://key@host/1", "https://host/1", "https://key@host/", "https://key@host/abc"]) expect(parseDsn(bad)).toBeNull();
  });

  it("does nothing without SENTRY_DSN", async () => {
    const f = captureFetch();
    await reportError(env({ SENTRY_DSN: undefined }), new Error("x"), { where: "test" });
    await reportError(env({ SENTRY_DSN: "nonsense" }), new Error("x"), { where: "test" });
    expect(f.impl).not.toHaveBeenCalled();
  });

  it("posts one envelope with the error, where it happened and no request data", async () => {
    const f = captureFetch();
    await reportError(env(), new TypeError("boom"), { where: "http", tags: { route: "POST /v1/enquiries" } });
    expect(f.calls).toHaveLength(1);
    const call = f.calls[0]!;
    expect(call.url).toBe("https://o42.ingest.us.sentry.io/api/4500001/envelope/");
    expect(call.headers["x-sentry-auth"]).toContain("sentry_key=abc123publickey");
    const [header, item, event] = call.lines as [Record<string, string>, Record<string, string>, Record<string, unknown>];
    expect(header.event_id).toMatch(/^[0-9a-f]{32}$/);
    expect(item).toEqual({ type: "event" });
    expect(event).toMatchObject({
      event_id: header.event_id,
      level: "error",
      platform: "javascript",
      tags: { where: "http", route: "POST /v1/enquiries" },
      exception: { values: [{ type: "TypeError", value: "boom" }] },
    });
    expect(event).not.toHaveProperty("request");
    expect(event).not.toHaveProperty("user");
  });

  it("cuts long messages and reports things that are not Errors", async () => {
    const f = captureFetch();
    await reportError(env(), new Error("x".repeat(5000)), { where: "queue" });
    await reportError(env(), "plain string", { where: "queue" });
    const value = (i: number) => ((f.calls[i]!.lines[2] as { exception: { values: { type: string; value: string }[] } }).exception.values[0]!);
    expect(value(0).value.length).toBeLessThanOrEqual(500);
    expect(value(1)).toEqual({ type: "Error", value: "plain string" });
  });

  it("never throws, whatever Sentry answers", async () => {
    captureFetch(500);
    await expect(reportError(env(), new Error("x"), { where: "test" })).resolves.toBeUndefined();
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("network down"))));
    await expect(reportError(env(), new Error("x"), { where: "test" })).resolves.toBeUndefined();
  });
});

describe("what gets reported", () => {
  const boom: PulseModule = {
    name: "boom",
    routes: (app) => app.get("/boom/:id", () => Promise.reject(new Error("route failed"))),
    jobs: [{ name: "boom.job", run: () => Promise.reject(new Error("job failed")) }],
    queues: { "email.business_alert": () => Promise.reject(new Error("send failed")) },
  };
  const tagsOf = (f: ReturnType<typeof captureFetch>) => f.calls.map((c) => (c.lines[2] as { tags: Record<string, string> }).tags);
  const waits: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void waits.push(p), passThroughOnException() {} } as unknown as ExecutionContext;

  it("an unhandled route error: 500 for the visitor, a report with the route pattern (never the address)", async () => {
    const f = captureFetch();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await createApp([boom]).request("/v1/boom/secret-id-123?email=sam@lead.example", {}, env(), ctx);
    expect(res.status).toBe(500);
    await Promise.all(waits);
    expect(tagsOf(f)).toEqual([{ where: "http", route: "GET /v1/boom/:id" }]);
    expect(JSON.stringify(f.calls)).not.toContain("secret-id-123");
    expect(JSON.stringify(f.calls)).not.toContain("sam@lead.example");
  });

  it("a failed cron job", async () => {
    const f = captureFetch();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await createScheduled([boom])({} as ScheduledController, env(), ctx);
    await Promise.all(waits);
    expect(tagsOf(f)).toEqual([{ where: "cron", job: "boom.job" }]);
  });

  it("a queue job only once it has failed three times, so a blip that a retry fixes stays quiet", async () => {
    const f = captureFetch();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const run = (attempts: number) =>
      createQueue([boom])(
        { queue: "pulse-email", messages: [{ id: "1", attempts, timestamp: new Date(), body: { type: "email.business_alert", tenantId: "t", enquiryId: "e" }, ack() {}, retry() {} }] } as unknown as MessageBatch<Job>,
        env(),
        ctx,
      );
    await run(1);
    await run(2);
    expect(f.calls).toHaveLength(0);
    await run(3);
    await Promise.all(waits);
    expect(tagsOf(f)).toEqual([{ where: "queue", job: "email.business_alert", attempt: "3" }]);
  });
});
