import { inTenant } from "@rebirth-wd/db";
import { AiDraftRequest, PLANS, type AiDraft, type AiStatus } from "@rebirth-wd/shared";
import type { Context } from "hono";
import type { AppEnv, PulseModule } from "../../types";
import { altPrompt, postPrompt, replyPrompt, tidy } from "./prompts";
import { providerFor, type AiRequest } from "../../lib/ai";

/** Counters run on UTC days, like the providers' own allowances. */
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Drafts a tenant may ask for per day: the plan's allowance (D32), or Pro's when the operator switched AI on for
 * a smaller plan. `AI_MAX_PER_DAY` lowers it for everyone, as a spend brake.
 */
async function allowance(c: Context<AppEnv>): Promise<number> {
  const plan = (await c.var.entitlements()).plan;
  const perDay = PLANS[plan].aiPerDay || PLANS.pro.aiPerDay;
  const cap = Number(c.env.AI_MAX_PER_DAY);
  return Number.isInteger(cap) && cap >= 0 ? Math.min(perDay, cap) : perDay;
}

/** Longest draft each kind returns, matching the field it goes into. */
const MAX = { post: 8000, alt: 200, reply: 2000 } as const;

/** AI drafts (D39): a first draft of a blog post, a photo description or an enquiry reply. Off until a provider is configured. */
export const ai: PulseModule = {
  name: "ai",
  requires: "ai",
  routes(app) {
    app.get("/dashboard/ai", async (c) => {
      const provider = providerFor(c.env);
      const [usedToday, perDay] = await Promise.all([inTenant(await c.var.db(), c.var.auth.tenantId, (r) => r.ai.used(today())), allowance(c)]);
      return c.json<AiStatus>({ enabled: !!provider, vision: !!provider?.vision, usedToday, perDay });
    });

    app.post("/dashboard/ai/draft", async (c) => {
      const parsed = AiDraftRequest.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        const fields: Record<string, string> = {};
        for (const i of parsed.error.issues) fields[i.path.join(".") || "_"] ??= i.message;
        return c.json({ error: "validation", fields }, 422);
      }
      const input = parsed.data;
      const provider = providerFor(c.env);
      if (!provider) return c.json({ error: "ai_off" }, 409);
      if (input.kind === "alt" && !provider.vision) return c.json({ error: "vision_off" }, 409);

      const tenantId = c.var.auth.tenantId;
      const db = await c.var.db();
      let request: AiRequest;
      if (input.kind === "post") request = postPrompt(input);
      else if (input.kind === "alt") request = altPrompt(input);
      else {
        const found = await inTenant(db, tenantId, async (r) => ({ lead: await r.enquiries.get(input.enquiryId), tenant: await r.tenant.get() }));
        if (!found.lead || !found.tenant) return c.json({ error: "not_found" }, 404);
        const { lead, tenant } = found;
        request = replyPrompt({
          business: tenant.name,
          firstName: lead.name.trim().split(/\s+/)[0] ?? "",
          project: lead.projectLabel,
          suburb: lead.suburb,
          budget: lead.budget,
          timing: lead.timing,
          message: lead.message,
        });
      }

      const day = today();
      const perDay = await allowance(c);
      // Count first, so requests arriving together cannot go past the allowance; give it back if no draft comes.
      const usedToday = await inTenant(db, tenantId, (r) => r.ai.take(day, perDay));
      if (usedToday === undefined) return c.json({ error: "limit_reached", perDay }, 429);
      let text: string;
      try {
        text = tidy(await provider.complete(request), MAX[input.kind]);
        if (!text) throw new Error("empty");
      } catch {
        await inTenant(db, tenantId, (r) => r.ai.giveBack(day));
        return c.json({ error: "ai_failed" }, 502);
      }
      return c.json<AiDraft>({ text, usedToday, perDay });
    });
  },
};
