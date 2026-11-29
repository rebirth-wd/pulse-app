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

export type SendResult = { sent: true; id: string } | { sent: false; reason: "off" | "sandbox" };

/** Whether mail for this audience would actually go out in the current mode. */
export function willSend(env: Bindings, audience: Email["audience"]): boolean {
  const mode = env.EMAIL_MODE ?? "off";
  if (mode === "off" || !env.RESEND_API_KEY) return false;
  return mode === "live" || audience === "business";
}

/** Sends through Resend's HTTP API. Throws on a non-2xx so the queue retries. Never called from tests (fetch is mocked). */
export async function sendEmail(env: Bindings, email: Email): Promise<SendResult> {
  const mode = env.EMAIL_MODE ?? "off";
  if (mode === "off" || !env.RESEND_API_KEY) {
    console.log("email (off)", email.audience, email.subject);
    return { sent: false, reason: "off" };
  }
  if (mode === "sandbox" && email.audience === "lead") {
    console.log("email skipped in sandbox mode", email.subject);
    return { sent: false, reason: "sandbox" };
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: env.EMAIL_FROM ?? "Rebirth Pulse <onboarding@resend.dev>",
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
