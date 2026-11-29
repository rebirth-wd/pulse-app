import { inTenant } from "@rebirth-wd/db";
import { withClient } from "../../lib/db";
import { sendEmail, willSend } from "../../lib/email";
import { signUnsubscribe } from "../../lib/unsubscribe-token";
import type { PulseModule } from "../../types";
import { businessAlert, leadConfirmation, overdueDigest } from "./templates";

/**
 * Queue consumer for email jobs (D10, D11). One Pulse sender; reply-to is the business (alerts: the lead).
 * Idempotent: a job marks the enquiry before sending, so a retry after a successful send does not resend.
 * If the send then fails the mark is rolled back with the transaction and the job retries.
 */
export const notifications: PulseModule = {
  name: "notifications",
  queues: {
    async "email.business_alert"(job, env, deps) {
      if (job.type !== "email.business_alert") return;
      await withClient(deps, env, (c) =>
        inTenant(c, job.tenantId, async (r) => {
          const [e, t] = await Promise.all([r.enquiries.get(job.enquiryId), r.tenant.get()]);
          if (!e || !t) return;
          if (!(await r.enquiries.markSent(e.id, "businessNotifiedAt"))) return;
          await sendEmail(env, { audience: "business", to: t.notifyEmail, replyTo: e.email, ...businessAlert(e) });
        }),
      );
    },

    async "email.lead_confirmation"(job, env, deps) {
      if (job.type !== "email.lead_confirmation") return;
      if (!willSend(env, "lead")) return void console.log("lead confirmation skipped (EMAIL_MODE)", env.EMAIL_MODE ?? "off");
      await withClient(deps, env, (c) =>
        inTenant(c, job.tenantId, async (r) => {
          const [e, t] = await Promise.all([r.enquiries.get(job.enquiryId), r.tenant.get()]);
          if (!e || !t) return;
          if (await r.suppressions.has(e.email)) return;
          if (!env.UNSUBSCRIBE_SECRET || !env.PUBLIC_API_URL) throw new Error("UNSUBSCRIBE_SECRET and PUBLIC_API_URL are required for lead email");
          if (!(await r.enquiries.markSent(e.id, "leadConfirmedAt"))) return;
          const token = await signUnsubscribe(env.UNSUBSCRIBE_SECRET, t.id, e.email);
          const url = `${env.PUBLIC_API_URL.replace(/\/$/, "")}/v1/unsubscribe?t=${encodeURIComponent(token)}`;
          await sendEmail(env, {
            audience: "lead",
            to: e.email,
            replyTo: t.replyToEmail ?? t.notifyEmail,
            headers: { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
            ...leadConfirmation(e, t, url),
          });
        }),
      );
    },

    async "email.overdue_digest"(job, env, deps) {
      if (job.type !== "email.overdue_digest") return;
      await withClient(deps, env, (c) =>
        inTenant(c, job.tenantId, async (r) => {
          const t = await r.tenant.get();
          if (!t) return;
          const list = (await Promise.all(job.enquiryIds.map((id) => r.enquiries.get(id)))).filter((e) => e && e.status === "new");
          if (!list.length) return;
          await sendEmail(env, { audience: "business", to: t.notifyEmail, ...overdueDigest(list as NonNullable<(typeof list)[number]>[]) });
        }),
      );
    },
  },
};
