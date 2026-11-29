/**
 * Stripe over plain fetch (D34): form-encoded REST calls and webhook signature checks with WebCrypto.
 * No stripe-node: four endpoints, about 1 ms CPU, nothing to bundle.
 */
import type { BillingMode } from "@rebirth-wd/shared";
import type { Bindings } from "../../types";

const API = "https://api.stripe.com/v1";

export class StripeError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(`Stripe ${status}: ${code}`);
  }
}

/**
 * The mode billing really runs in. "off" unless BILLING_MODE is test or live AND the key is for that same mode,
 * so a live key can never be used while the Worker is in test mode (or the other way round).
 */
export function billingMode(env: Bindings): BillingMode {
  const mode = env.BILLING_MODE;
  if (mode !== "test" && mode !== "live") return "off";
  const key = env.STRIPE_SECRET_KEY ?? "";
  if (!new RegExp(`^(sk|rk)_${mode}_`).test(key)) {
    if (key) console.error(`BILLING_MODE=${mode} but STRIPE_SECRET_KEY is not a ${mode}-mode key; billing stays off`);
    return "off";
  }
  return mode;
}

export type StripeParams = Record<string, string | number | boolean | undefined>;

/** One Stripe API call. Keys use Stripe's bracket form, e.g. "line_items[0][price]". */
export async function stripe<T>(env: Bindings, method: "GET" | "POST", path: string, params: StripeParams = {}, idempotencyKey?: string): Promise<T> {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) body.set(k, String(v));
  const headers: Record<string, string> = { authorization: `Bearer ${env.STRIPE_SECRET_KEY}` };
  if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
  let url = API + path;
  let init: RequestInit = { method, headers };
  if (method === "GET") {
    const qs = body.toString();
    if (qs) url += `?${qs}`;
  } else {
    headers["content-type"] = "application/x-www-form-urlencoded";
    init = { ...init, body: body.toString() };
  }
  const res = await fetch(url, init);
  const json = (await res.json().catch(() => ({}))) as { error?: { code?: string; type?: string } };
  if (!res.ok) throw new StripeError(res.status, json.error?.code ?? json.error?.type ?? "http_error");
  return json as T;
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Constant-time string compare (lengths may differ: still walks the longer one). */
function safeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export async function signStripePayload(payload: string, secret: string, timestamp: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${payload}`)));
}

/**
 * Checks a `Stripe-Signature` header ("t=<unix>,v1=<hex>[,v1=<hex>]") against the raw request body.
 * Rejects timestamps more than `toleranceSec` from now (replay protection).
 */
export async function verifyStripeSignature(payload: string, header: string | undefined, secret: string, nowMs = Date.now(), toleranceSec = 300): Promise<boolean> {
  if (!header || !secret) return false;
  let timestamp: number | undefined;
  const candidates: string[] = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === "t" && /^\d{1,12}$/.test(v)) timestamp = Number(v);
    else if (k === "v1") candidates.push(v);
  }
  if (timestamp === undefined || candidates.length === 0) return false;
  if (Math.abs(nowMs / 1000 - timestamp) > toleranceSec) return false;
  const expected = await signStripePayload(payload, secret, timestamp);
  let ok = false;
  for (const c of candidates) if (safeEqual(c, expected)) ok = true;
  return ok;
}
