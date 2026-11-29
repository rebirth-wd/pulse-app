/**
 * SMS send path (toggle `sms`, off and "not configured" until a provider is connected). Every message is
 * logged, including the ones that are blocked, with the reason. Nothing here calls a provider directly:
 * `queueSms` logs and enqueues, the queue handler in routes.ts sends.
 */
import type { SmsMessageRow, TenantRepos } from "@rebirth-wd/db";
import type { Job } from "../../lib/jobs";
import { normalisePhone, smsSetup } from "../../lib/sms";
import type { Bindings } from "../../types";

/** Roughly ten SMS segments. Longer text is refused, not cut. */
export const SMS_MAX_CHARS = 1530;

export type QueueResult = { ok: true; message: SmsMessageRow } | { ok: false; error: "invalid_number" | "invalid_body" };

/**
 * Logs one outgoing message and queues it. A number that opted out, or a deployment with no provider, still
 * gets a log row (`blocked`) so the owner can see why nothing went. `tenantId` is only used for the job.
 */
export async function queueSms(env: Bindings, r: TenantRepos, tenantId: string, input: { to: string; body: string; enquiryId?: string | null }): Promise<QueueResult> {
  const to = normalisePhone(input.to);
  if (!to) return { ok: false, error: "invalid_number" };
  const body = input.body.trim();
  if (!body || body.length > SMS_MAX_CHARS) return { ok: false, error: "invalid_body" };
  const base = { toNumber: to, body, enquiryId: input.enquiryId ?? null };
  if (await r.sms.isOptedOut(to)) return { ok: true, message: await r.sms.log({ ...base, status: "blocked", error: "opted_out" }) };
  const setup = smsSetup(env);
  if (!setup.ready) return { ok: true, message: await r.sms.log({ ...base, status: "blocked", error: "not_configured" }) };
  const message = await r.sms.log({ ...base, status: "queued", provider: setup.provider.id });
  const job: Job = { type: "sms.send", tenantId, messageId: message.id };
  await env.EMAIL_QUEUE.send(job);
  return { ok: true, message };
}
