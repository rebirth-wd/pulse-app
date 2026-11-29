/**
 * Shared kit for the Phase 1 feature-module tests: the app against real Postgres as pulse_app, the local Clerk
 * stand-in, an in-memory queue, and one fake behind `fetch` for Resend, OpenRouter and the SMS gateway.
 * No test reaches a real service.
 */
import { vi } from "vitest";
import { createApp, createQueue, createScheduled } from "../app";
import type { Job } from "../lib/jobs";
import { modules } from "../registry";
import { DASHBOARD_ORIGIN, TEST_CLERK_PK, testIssuer, type TokenOpts } from "./clerk";
import { demoSite, harness, ORIGIN, provisionSite, type Harness } from "./harness";

export const OPERATOR = "user_operator_alex";
/** 32 zero bytes, base64. A throwaway key for tests only. */
export const TEST_ENCRYPTION_KEY = btoa(String.fromCharCode(...new Uint8Array(32)));
export const SMS_TEST_BASE = "https://sms-gateway.test";

export interface Tenant {
  tenantId: string;
  siteId: string;
}

export interface FetchCall {
  url: string;
  auth: string | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- recorded request bodies of several shapes, read only by assertions
  body: any;
}

/** `ai`: the model's reply text, or an HTTP status to fail with. `sms`/`resend`: status to answer with. */
export function featureFetch(opts: { ai?: string | number; resend?: number; sms?: number } = {}) {
  const calls: FetchCall[] = [];
  const impl = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const auth = new Headers(init?.headers).get("authorization");
    const raw = typeof init?.body === "string" ? init.body : "";
    let body: unknown = raw;
    try {
      body = JSON.parse(raw);
    } catch {
      /* form bodies stay text */
    }
    calls.push({ url, auth, body });
    if (url === "https://api.resend.com/emails") return (opts.resend ?? 200) === 200 ? Response.json({ id: `email_${calls.length}` }) : new Response("nope", { status: opts.resend });
    if (url === "https://openrouter.ai/api/v1/chat/completions") {
      if (typeof opts.ai === "number") return new Response("nope", { status: opts.ai });
      return Response.json({ choices: [{ message: { content: opts.ai ?? "" } }] });
    }
    if (url === `${SMS_TEST_BASE}/messages`) return (opts.sms ?? 200) === 200 ? Response.json({ id: "sms_123" }) : new Response("nope", { status: opts.sms });
    throw new Error(`unexpected fetch ${url}`);
  };
  vi.stubGlobal("fetch", impl as typeof fetch);
  return {
    calls,
    to: (host: string) => calls.filter((c) => c.url.includes(host)),
    emails: () => calls.filter((c) => c.url.includes("resend")).map((c) => c.body as { to: string[]; from: string; subject: string; text: string; html: string; headers?: Record<string, string>; reply_to?: string }),
  };
}

export async function kit(dbName: string) {
  const h: Harness = await harness(dbName);
  const issuer = await testIssuer();
  Object.assign(h.env, { CLERK_PUBLISHABLE_KEY: TEST_CLERK_PK, CLERK_JWT_KEY: issuer.pem, DASHBOARD_ORIGINS: DASHBOARD_ORIGIN, OPERATOR_USER_IDS: OPERATOR });
  const baseEnv = { ...h.env };
  const app = createApp(modules, h.deps);

  const req = async (path: string, opts: { method?: string; body?: unknown; tok?: TokenOpts; token?: string | null } = {}) => {
    const token = opts.token === undefined ? await issuer.token(opts.tok) : opts.token;
    const headers: Record<string, string> = { origin: DASHBOARD_ORIGIN };
    if (token) headers.authorization = `Bearer ${token}`;
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    return app.request(`/v1${path}`, { method: opts.method ?? "GET", headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }, h.env);
  };

  return {
    h,
    app,
    /** Restores the env vars a test changed. */
    resetEnv() {
      for (const k of Object.keys(h.env)) if (!(k in baseEnv)) delete (h.env as unknown as Record<string, unknown>)[k];
      Object.assign(h.env, baseEnv);
    },
    /** Two businesses: A is linked to org_test_a, B to org_test_b. */
    async twoTenants(): Promise<{ A: Tenant; B: Tenant }> {
      await h.reset();
      await h.owner.query("TRUNCATE operator_audit");
      const A = await provisionSite(h.owner, { ...demoSite("pk_feat_tenant_a"), tenant: { name: "Alpha Kitchens", notifyEmail: "owner@alpha.example", replyToEmail: "hello@alpha.example", clerkOrgId: "org_test_a" } });
      const B = await provisionSite(h.owner, { ...demoSite("pk_feat_tenant_b"), tenant: { name: "Bravo Baths", notifyEmail: "owner@bravo.example", clerkOrgId: "org_test_b" } });
      return { A, B };
    },
    /** As a signed-in member of org A (default) or `org`. */
    dash: (path: string, opts: { method?: string; body?: unknown; org?: string } = {}) => req(`/dashboard${path}`, { ...opts, tok: { org: opts.org ?? "org_test_a" } }),
    op: (path: string, opts: { method?: string; body?: unknown; tok?: TokenOpts; token?: string | null } = {}) => req(`/operator${path}`, { ...opts, tok: { sub: OPERATOR, org: null, ...opts.tok } }),
    /** Switches a feature on or off the way the operator console does (audited SQL function). */
    async feature(t: Tenant, key: string, enabled = true) {
      await h.owner.query("SELECT pulse_op_set_feature($1, $2, $3, $4)", [OPERATOR, t.tenantId, key, enabled]);
    },
    /** A website enquiry through the public route, as the widget posts it. */
    enquire: (siteKey: string, over: Record<string, unknown> = {}) =>
      app.request(
        "/v1/enquiries",
        {
          method: "POST",
          headers: { "content-type": "text/plain;charset=UTF-8", origin: ORIGIN },
          body: JSON.stringify({
            siteKey,
            project: "kitchen",
            timing: "Just planning",
            suburb: "Paddington",
            name: "Sam Lead",
            email: "sam@lead.example",
            phone: "0400 000 000",
            message: "We want a new kitchen.",
            consent: true,
            page: "/get-a-price/",
            journey: { landing: "/kitchens/?utm_source=newsletter&utm_medium=email&utm_campaign=spring", referrer: "https://www.google.com/", utm: { utm_source: "newsletter", utm_medium: "email", utm_campaign: "spring" }, device: "mobile", pages: [{ path: "/", at: 1 }, { path: "/kitchens/", at: 2 }] },
            ...over,
          }),
        },
        h.env,
      ),
    /** Runs every queued job through the real consumer, including jobs those jobs enqueue. */
    async drain() {
      const acked: string[] = [];
      const retried: string[] = [];
      for (let round = 0; round < 5 && h.queue.length; round++) {
        const jobs = h.queue.splice(0);
        const messages = jobs.map((body, i) => ({ id: String(i), body, attempts: 1, timestamp: new Date(), ack: () => acked.push(body.type), retry: () => retried.push(body.type) }));
        await createQueue(modules, h.deps)({ messages, queue: "pulse-email" } as unknown as MessageBatch<Job>, h.env, {} as ExecutionContext);
      }
      return { acked, retried };
    },
    cron: () => createScheduled(modules, h.deps)({} as ScheduledController, h.env, { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext),
    close: () => h.close(),
  };
}
export type Kit = Awaited<ReturnType<typeof kit>>;
export { ORIGIN };
