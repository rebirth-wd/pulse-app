import { inTenant, smsInbound, tenantFeatures, type SmsMessageRow } from "@rebirth-wd/db";
import { SmsCreate, type SmsMessage, type SmsMessageList } from "@rebirth-wd/shared";
import { withClient } from "../../lib/db";
import { requireFeature } from "../../lib/features";
import { readBody } from "../../lib/http";
import { inboundIntent, normalisePhone, SmsSendError, smsSetup } from "../../lib/sms";
import type { PulseModule } from "../../types";
import { queueSms } from "./service";

const FEATURE = "sms" as const;
const on = requireFeature(FEATURE);

const toMessage = (m: SmsMessageRow): SmsMessage => ({
  id: m.id,
  to: m.toNumber,
  body: m.body,
  status: m.status,
  error: m.error,
  enquiryId: m.enquiryId,
  createdAt: m.createdAt.toISOString(),
  sentAt: m.sentAt ? m.sentAt.toISOString() : null,
});

/** Compares two strings without stopping at the first difference. */
function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * SMS backend (toggle `sms`). Built and tested against a mock provider; no provider is connected, so the
 * operator console shows the toggle as "Not configured" and refuses to enable it. With the feature off the
 * dashboard routes answer 404 and the queue handler blocks any message instead of sending it.
 */
export const sms: PulseModule = {
  name: "sms",
  queues: {
    async "sms.send"(job, env, deps) {
      if (job.type !== "sms.send") return;
      await withClient(deps, env, async (c) => {
        const featureOn = (await tenantFeatures(c, job.tenantId)).includes(FEATURE);
        await inTenant(c, job.tenantId, async (r) => {
          const m = await r.sms.get(job.messageId);
          if (!m || m.status !== "queued") return; // already handled: a retried job sends nothing twice
          if (!featureOn) return void (await r.sms.finish(m.id, { status: "blocked", error: "feature_off" }));
          // Checked again at send time: a STOP may have arrived while the message sat in the queue.
          if (await r.sms.isOptedOut(m.toNumber)) return void (await r.sms.finish(m.id, { status: "blocked", error: "opted_out" }));
          const setup = smsSetup(env);
          if (!setup.ready) return void (await r.sms.finish(m.id, { status: "blocked", error: "not_configured" }));
          try {
            const sent = await setup.provider.send(env, { to: m.toNumber, from: setup.from, body: m.body });
            await r.sms.finish(m.id, { status: "sent", providerMessageId: sent.id });
          } catch (e) {
            if (!(e instanceof SmsSendError)) throw e;
            // Not retried: a text that may have gone out must not go out twice. The owner sees it failed.
            await r.sms.finish(m.id, { status: "failed", error: e.message.slice(0, 200) });
          }
        });
      });
    },
  },
  routes(app) {
    app.get("/dashboard/sms/messages", on, async (c) => {
      const rows = await inTenant(await c.var.db(), c.var.auth.tenantId, (r) => r.sms.list(50));
      return c.json<SmsMessageList>({ items: rows.map(toMessage) });
    });

    app.post("/dashboard/sms/messages", on, async (c) => {
      const b = await readBody(c, SmsCreate);
      if (!b.ok) return b.res;
      const { tenantId } = c.var.auth;
      const out = await inTenant(await c.var.db(), tenantId, async (r) => {
        if (b.data.enquiryId && !(await r.enquiries.get(b.data.enquiryId))) return "no_enquiry" as const;
        return queueSms(c.env, r, tenantId, b.data);
      });
      if (out === "no_enquiry") return c.json({ error: "not_found" }, 404);
      if (!out.ok) return c.json({ error: "validation", fields: out.error === "invalid_number" ? { to: "Enter a mobile number like 0412 345 678." } : { body: "Write the message first." } }, 422);
      return c.json(toMessage(out.message), 202);
    });

    // Inbound replies from the provider (STOP / START). Authenticated by a shared secret in the URL or a header,
    // because providers cannot sign in. Accepts JSON { from, body } or a form post with From / Body (Twilio style).
    app.post("/sms/inbound", async (c) => {
      const secret = c.env.SMS_WEBHOOK_SECRET;
      if (!secret) return c.json({ error: "not_configured" }, 503);
      const given = c.req.header("x-pulse-webhook-secret") ?? c.req.query("token") ?? "";
      if (!sameSecret(given, secret)) return c.json({ error: "unauthorized" }, 401);
      const raw = await c.req.text();
      if (raw.length > 8192) return c.json({ error: "too_large" }, 413);
      let from: string | undefined;
      let text: string | undefined;
      if ((c.req.header("content-type") ?? "").includes("json")) {
        try {
          const j = JSON.parse(raw) as { from?: unknown; body?: unknown };
          if (typeof j.from === "string") from = j.from;
          if (typeof j.body === "string") text = j.body;
        } catch {
          /* handled below */
        }
      } else {
        const p = new URLSearchParams(raw);
        from = p.get("From") ?? p.get("from") ?? undefined;
        text = p.get("Body") ?? p.get("body") ?? undefined;
      }
      const phone = from ? normalisePhone(from) : null;
      if (!phone || text === undefined) return c.json({ error: "validation" }, 422);
      const intent = inboundIntent(text);
      // Anything that is not STOP or START is acknowledged and dropped: inbound conversations are not stored.
      const affected = intent ? await smsInbound(await c.var.db(), phone, intent === "stop") : 0;
      return c.json({ ok: true, action: intent ?? "ignored", affected });
    });
  },
};
