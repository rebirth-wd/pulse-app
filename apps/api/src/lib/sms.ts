/**
 * SMS providers behind one interface (Phase 1 prototype). Nothing here is switched on: with no SMS_PROVIDER
 * var the feature reads "Not configured" in the operator console and cannot be enabled. Connecting a provider
 * later is configuration only: set SMS_PROVIDER, SMS_FROM and the provider's credentials.
 *
 * The adapters follow each provider's public HTTP API but have never been run against a live account
 * (budget: $0, no paid calls). Tests use the `mock` provider and a local fake behind fetch.
 */
import type { Bindings } from "../types";

export interface SmsRequest {
  /** E.164, e.g. +61400111222. */
  to: string;
  from: string;
  body: string;
}

export interface SmsProvider {
  id: string;
  /** Vars that must be set, beyond SMS_PROVIDER and SMS_FROM. */
  needs: Array<"SMS_ACCOUNT" | "SMS_API_KEY" | "SMS_BASE_URL">;
  /** Sends one message. Resolves with the provider's message id; throws SmsSendError with a short reason. */
  send(env: Bindings, msg: SmsRequest): Promise<{ id: string | null }>;
}

export class SmsSendError extends Error {}

const base = (env: Bindings, fallback: string) => (env.SMS_BASE_URL ?? fallback).replace(/\/+$/, "");
const basic = (user: string, pass: string) => `Basic ${btoa(`${user}:${pass}`)}`;

async function call(url: string, init: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    throw new SmsSendError(`provider unreachable (${(e as Error).name})`);
  }
  if (!res.ok) throw new SmsSendError(`provider returned ${res.status}`);
  return res.json().catch(() => null);
}

const PROVIDERS: SmsProvider[] = [
  {
    // Local runs and tests: accepts everything, sends nothing.
    id: "mock",
    needs: [],
    async send() {
      return { id: `mock_${crypto.randomUUID()}` };
    },
  },
  {
    // Any gateway that takes a JSON POST: { to, from, body } with a bearer key, answering { id }.
    id: "http",
    needs: ["SMS_API_KEY", "SMS_BASE_URL"],
    async send(env, msg) {
      const out = (await call(`${base(env, "")}/messages`, {
        method: "POST",
        headers: { authorization: `Bearer ${env.SMS_API_KEY}`, "content-type": "application/json" },
        body: JSON.stringify(msg),
      })) as { id?: unknown } | null;
      return { id: typeof out?.id === "string" ? out.id : null };
    },
  },
  {
    id: "twilio",
    needs: ["SMS_ACCOUNT", "SMS_API_KEY"],
    async send(env, msg) {
      const out = (await call(`${base(env, "https://api.twilio.com")}/2010-04-01/Accounts/${encodeURIComponent(env.SMS_ACCOUNT!)}/Messages.json`, {
        method: "POST",
        headers: { authorization: basic(env.SMS_ACCOUNT!, env.SMS_API_KEY!), "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ To: msg.to, From: msg.from, Body: msg.body }).toString(),
      })) as { sid?: unknown } | null;
      return { id: typeof out?.sid === "string" ? out.sid : null };
    },
  },
  {
    id: "clicksend",
    needs: ["SMS_ACCOUNT", "SMS_API_KEY"],
    async send(env, msg) {
      const out = (await call(`${base(env, "https://rest.clicksend.com")}/v3/sms/send`, {
        method: "POST",
        headers: { authorization: basic(env.SMS_ACCOUNT!, env.SMS_API_KEY!), "content-type": "application/json" },
        body: JSON.stringify({ messages: [{ source: "pulse", to: msg.to, from: msg.from, body: msg.body }] }),
      })) as { data?: { messages?: Array<{ message_id?: unknown; status?: unknown }> } } | null;
      const m = out?.data?.messages?.[0];
      if (m && typeof m.status === "string" && m.status !== "SUCCESS") throw new SmsSendError(`provider refused (${m.status.slice(0, 40)})`);
      return { id: typeof m?.message_id === "string" ? m.message_id : null };
    },
  },
];

export const SMS_PROVIDER_IDS = PROVIDERS.map((p) => p.id);

export type SmsSetup = { ready: true; provider: SmsProvider; from: string } | { ready: false; reason: string };

/** The configured provider, or why SMS is not usable yet. Never throws. */
export function smsSetup(env: Bindings): SmsSetup {
  const id = env.SMS_PROVIDER?.trim().toLowerCase();
  if (!id) return { ready: false, reason: "Not configured" };
  const provider = PROVIDERS.find((p) => p.id === id);
  if (!provider) return { ready: false, reason: `Not configured (unknown provider "${id.slice(0, 20)}")` };
  const from = env.SMS_FROM?.trim();
  if (!from) return { ready: false, reason: "Not configured (SMS_FROM is missing)" };
  const missing = provider.needs.filter((k) => !env[k]);
  if (missing.length) return { ready: false, reason: `Not configured (${missing.join(", ")} missing)` };
  return { ready: true, provider, from };
}

/** Australian numbers to E.164: 0412 345 678 and 61412345678 become +61412345678. Other countries need the + form. */
export function normalisePhone(input: string): string | null {
  const s = input.replace(/[\s().-]/g, "");
  let out: string;
  if (/^\+[1-9]\d{6,14}$/.test(s)) out = s;
  else if (/^0[2-478]\d{8}$/.test(s)) out = `+61${s.slice(1)}`;
  else if (/^61[2-478]\d{8}$/.test(s)) out = `+${s}`;
  else return null;
  return out;
}

/** What an inbound reply means. Spam Act: STOP-style words always opt the sender out. */
export function inboundIntent(text: string): "stop" | "start" | null {
  const w = text.trim().toLowerCase().replace(/[^a-z ]/g, "");
  if (/^(stop|stopall|unsubscribe|unsub|cancel|end|quit|opt ?out)\b/.test(w)) return "stop";
  if (/^(start|unstop|subscribe|opt ?in)\b/.test(w)) return "start";
  return null;
}
