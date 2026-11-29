import { inTenant } from "@rebirth-wd/db";
import { esc } from "../../lib/html";
import { verifyUnsubscribe } from "../../lib/unsubscribe-token";
import type { AppEnv, PulseModule } from "../../types";
import type { Context } from "hono";

/**
 * Spam Act: free, no-login, one-click unsubscribe. GET (the link in the email) unsubscribes straight away;
 * POST handles RFC 8058 one-click from mail clients (List-Unsubscribe-Post).
 */
const page = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta name="robots" content="noindex"></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;line-height:1.5;color:#1d2a24;background:#fff"><h1>${esc(title)}</h1><p>${body}</p></body></html>`;

async function handle(c: Context<AppEnv>, token: string | undefined) {
  const secret = c.env.UNSUBSCRIBE_SECRET;
  const parsed = secret && token ? await verifyUnsubscribe(secret, token) : null;
  if (!parsed) return c.html(page("Link not recognised", "This unsubscribe link is invalid. Reply to the email and ask to be removed, and we will do it by hand."), 400);
  const name = await inTenant(await c.var.db(), parsed.tenantId, async (r) => {
    await r.suppressions.add(parsed.email);
    return (await r.tenant.get())?.name ?? "this business";
  });
  return c.html(page("You are unsubscribed", `${esc(parsed.email)} will get no more emails from ${esc(name)}. You do not need to do anything else.`));
}

export const unsubscribe: PulseModule = {
  name: "unsubscribe",
  routes(app) {
    app.get("/unsubscribe", (c) => handle(c, c.req.query("t")));
    app.post("/unsubscribe", (c) => handle(c, c.req.query("t")));
  },
};
