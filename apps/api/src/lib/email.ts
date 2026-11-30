import type { Bindings } from "../types";

export interface Email {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  headers?: Record<string, string>;
  /** Lead-facing mail is skipped in sandbox mode: Resend's sandbox only delivers to the account owner (D17). */
  audience: "business" | "lead";
}

/**
 * A client's own Resend account (Alex's decision, Phase 1 prototype): its API key and a sender on its verified
 * domain. When a business has one, all of its mail goes through it, lead-facing mail included. The key comes from
 * `tenantSender()` (decrypted per job) and is only ever put in the Authorization header below.
 */
export interface Sender {
  apiKey: string;
  from: string;
}

export type SendResult = { sent: true; id: string } | { sent: false; reason: "off" | "sandbox" };

/** Whether mail for this audience would actually go out in the current mode. */
export function willSend(env: Bindings, audience: Email["audience"], sender?: Sender): boolean {
  const mode = env.EMAIL_MODE ?? "off";
  if (mode === "off") return false;
  if (sender) return true;
  if (!env.RESEND_API_KEY) return false;
  return mode === "live" || audience === "business";
}

/** Sends through Resend's HTTP API. Throws on a non-2xx so the queue retries. Never called from tests (fetch is mocked). */
export async function sendEmail(env: Bindings, email: Email, sender?: Sender): Promise<SendResult> {
  const mode = env.EMAIL_MODE ?? "off";
  const apiKey = sender?.apiKey ?? env.RESEND_API_KEY;
  if (mode === "off" || !apiKey) {
    console.log("email (off)", email.audience, email.subject);
    return { sent: false, reason: "off" };
  }
  if (!sender && mode === "sandbox" && email.audience === "lead") {
    console.log("email skipped in sandbox mode", email.subject);
    return { sent: false, reason: "sandbox" };
  }
  // RESEND_BASE_URL exists only so local runs and E2E can point at a mock; it is unset in production.
  const base = (env.RESEND_BASE_URL ?? "https://api.resend.com").replace(/\/+$/, "");
  const res = await fetch(`${base}/emails`, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: sender?.from ?? env.EMAIL_FROM ?? "Rebirth Pulse <onboarding@resend.dev>",
      to: [email.to],
      subject: email.subject,
      html: email.html,
      text: email.text,
      reply_to: email.replyTo,
      headers: email.headers,
    }),
  });
  if (!res.ok) throw new Error(`resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as { id: string };
  return { sent: true, id: body.id };
}
