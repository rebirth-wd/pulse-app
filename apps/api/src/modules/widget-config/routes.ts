import { SiteKey, type ModuleLocked } from "@rebirth-wd/shared";
import { corsHeaders, originAllowed } from "../../lib/origin";
import type { PulseModule } from "../../types";
import { loadSite, type LoadedSite } from "../../lib/site";

/** Edge-cache TTL. Config changes show up within this time; page views mostly never reach the DB (D9). */
const TTL = 300;
const cacheKey = (key: string) => new Request(`https://pulse-cache.internal/widget-config/v2/${key}`);

async function cachedSite(key: string, load: () => Promise<LoadedSite | null>, waitUntil: (p: Promise<unknown>) => void) {
  const cache = typeof caches !== "undefined" ? (caches as unknown as { default: Cache }).default : undefined;
  const hit = await cache?.match(cacheKey(key));
  if (hit) return (await hit.json()) as LoadedSite | null;
  const site = await load();
  if (cache) {
    const res = new Response(JSON.stringify(site), { headers: { "cache-control": `max-age=${site ? TTL : 60}` } });
    waitUntil(cache.put(cacheKey(key), res));
  }
  return site;
}

export const widgetConfig: PulseModule = {
  name: "widget-config",
  routes(app) {
    app.get("/widget/config", async (c) => {
      const key = SiteKey.safeParse(c.req.query("key"));
      if (!key.success) return c.json({ error: "invalid_site_key" }, 400);
      const waitUntil = (p: Promise<unknown>) => {
        try {
          c.executionCtx.waitUntil(p);
        } catch {
          void p;
        }
      };
      const site = await cachedSite(key.data, async () => loadSite(await c.var.db(), key.data), waitUntil);
      if (!site) return c.json({ error: "unknown_site" }, 404);
      const origin = c.req.header("origin");
      if (!originAllowed(origin, site.allowedOrigins)) return c.json({ error: "origin_not_allowed" }, 403);
      // Plan without the enquiry tracker (D33): the widget keeps the site's own fallback form (D6), so no lead is lost.
      if (!site.modules.includes("enquiries"))
        return c.json<ModuleLocked>({ error: "module_locked", module: "enquiries" }, 402, { ...corsHeaders(origin), "cache-control": "public, max-age=60" });
      return c.json(site.config, 200, { ...corsHeaders(origin), "cache-control": `public, max-age=${TTL}` });
    });
  },
};
