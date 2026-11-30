import { inTenant, type ReplyDraftRow, type TenantRepos } from "@rebirth-wd/db";
import { ReplyDraftSend, type ReplyDraft, type ReplyDraftState, type ResponseClock } from "@rebirth-wd/shared";
import { defaultAiModel, replyProvider } from "../../lib/ai";
import { withClient } from "../../lib/db";
import { sendEmail, willSend } from "../../lib/email";
import { requireFeature } from "../../lib/features";
import { readBody, UUID } from "../../lib/http";
import { tenantSender, unsubscribeLink } from "../../lib/tenant-email";
import type { Bindings, PulseModule } from "../../types";
import { aiDailyCap, replyEmail, writeDraft } from "./service";

const FEATURE = "instant-response" as const;
const on = requireFeature(FEATURE);

const toDraft = (d: ReplyDraftRow): ReplyDraft => ({
  id: d.id,
  enquiryId: d.enquiryId,
  subject: d.subject,
  body: d.body,
  status: d.status,
  source: d.source,
  createdAt: d.createdAt.toISOString(),
  sentAt: d.sentAt ? d.sentAt.toISOString() : null,
});

/** Whether Pulse can email this enquirer right now, and if not, why. */
async function sendability(env: Bindings, r: TenantRepos, tenant: { id: string; name: string }, email: string) {
  const sender = await tenantSender(env, r, tenant);
  if (await r.suppressions.has(email)) return { canSend: false, blocked: "unsubscribed" as const, sender };
  if (!willSend(env, "lead", sender)) return { canSend: false, blocked: "email_not_configured" as const, sender };
  return { canSend: true, blocked: null, sender };
}

/**
 * Instant response (toggle `instant-response`). On a new enquiry a suggested reply is written (AI when a key
 * is set, the built-in template otherwise) and held as a draft. AI text is never sent automatically: the only
 * code path that emails a draft is the `/send` route below, called when a signed-in person approves it.
 * Also the response clock: time from enquiry to first reply.
 */
export const instantResponse: PulseModule = {
  name: "instant-response",
  on: {
    async "enquiry.created"(job, env, deps) {
      if (!job.features.includes(FEATURE)) return;
      // Read, then call the model with no transaction open, then store: a slow model never holds a DB connection.
      const ctx = await withClient(deps, env, (c) =>
        inTenant(c, job.tenantId, async (r) => {
          const [e, t] = await Promise.all([r.enquiries.get(job.enquiryId), r.tenant.get()]);
          if (!e || !t || (await r.drafts.forEnquiry(e.id))) return null;
          const settings = await r.settings.get();
          const useAi = !!replyProvider(env) && (await r.drafts.countAiSince(new Date(Date.now() - 24 * 3600_000))) < aiDailyCap(env);
          return { e, t, useAi, model: settings?.aiModel || defaultAiModel(env) };
        }),
      );
      if (!ctx) return;
      const draft = await writeDraft(env, ctx.e, ctx.t, { useAi: ctx.useAi, model: ctx.model });
      // One draft per enquiry (unique key): a retried job is a no-op here.
      await withClient(deps, env, (c) => inTenant(c, job.tenantId, (r) => r.drafts.create({ enquiryId: ctx.e.id, ...draft })));
    },
  },
  routes(app) {
    app.get("/dashboard/instant-response/enquiries/:id/draft", on, async (c) => {
      const id = c.req.param("id");
      if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
      const out = await inTenant(await c.var.db(), c.var.auth.tenantId, async (r) => {
        const [e, t] = await Promise.all([r.enquiries.get(id), r.tenant.get()]);
        if (!e || !t) return null;
        const d = await r.drafts.forEnquiry(id);
        const s = await sendability(c.env, r, t, e.email);
        return { draft: d ? toDraft(d) : null, canSend: s.canSend, blocked: s.blocked } satisfies ReplyDraftState;
      });
      return out ? c.json<ReplyDraftState>(out) : c.json({ error: "not_found" }, 404);
    });

    // The approval. A signed-in member of the business presses Send; the text may have been edited first.
    app.post("/dashboard/instant-response/enquiries/:id/draft/send", on, async (c) => {
      const id = c.req.param("id");
      if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
      const b = await readBody(c, ReplyDraftSend);
      if (!b.ok) return b.res;
      const { tenantId, userId } = c.var.auth;
      type Out = { status: 200; body: ReplyDraftState } | { status: 404 | 409 | 502; body: { error: string } };
      const client = await c.var.db();
      let out: Out;
      try {
        out = await inTenant(client, tenantId, async (r): Promise<Out> => {
          const [e, t] = await Promise.all([r.enquiries.get(id), r.tenant.get()]);
          if (!e || !t) return { status: 404, body: { error: "not_found" } };
          const d = await r.drafts.forEnquiry(id);
          if (!d) return { status: 404, body: { error: "not_found" } };
          if (d.status !== "pending") return { status: 409, body: { error: "not_pending" } };
          const s = await sendability(c.env, r, t, e.email);
          if (!s.canSend) return { status: 409, body: { error: s.blocked! } };
          const unsub = await unsubscribeLink(c.env, t.id, e.email);
          // Mark first, then send, in one transaction: a failed send rolls the mark back; two clicks send once.
          const sent = await r.drafts.resolve(d.id, "sent", userId, b.data);
          if (!sent) return { status: 409, body: { error: "not_pending" } };
          await sendEmail(c.env, { audience: "lead", to: e.email, replyTo: t.replyToEmail ?? t.notifyEmail, subject: b.data.subject, headers: unsub.headers, ...replyEmail(b.data.body, t, unsub.url) }, s.sender);
          await r.firstReply.stamp(e.id);
          return { status: 200, body: { draft: toDraft(sent), canSend: true, blocked: null } };
        });
      } catch (err) {
        console.error("reply send failed", id, (err as Error).message);
        return c.json({ error: "send_failed" }, 502);
      }
      return c.json(out.body, out.status);
    });

    app.post("/dashboard/instant-response/enquiries/:id/draft/discard", on, async (c) => {
      const id = c.req.param("id");
      if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
      const { tenantId, userId } = c.var.auth;
      const out = await inTenant(await c.var.db(), tenantId, async (r) => {
        const d = await r.drafts.forEnquiry(id);
        if (!d) return null;
        return (await r.drafts.resolve(d.id, "discarded", userId)) ?? "not_pending";
      });
      if (!out) return c.json({ error: "not_found" }, 404);
      if (out === "not_pending") return c.json({ error: "not_pending" }, 409);
      return c.json<ReplyDraftState>({ draft: toDraft(out), canSend: false, blocked: null });
    });

    app.get("/dashboard/instant-response/clock", on, async (c) => {
      const days = Math.min(Math.max(Number(c.req.query("days")) || 30, 1), 365);
      const to = new Date();
      const k = await inTenant(await c.var.db(), c.var.auth.tenantId, (r) => r.clock.summary(new Date(to.getTime() - days * 86400_000), to));
      return c.json<ResponseClock>({ ...k, days, oldestWaitingAt: k.oldestWaitingAt ? k.oldestWaitingAt.toISOString() : null });
    });
  },
};
