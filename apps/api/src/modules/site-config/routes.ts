import { findSiteKey, inTenant, type PgClient } from "@rebirth-wd/db";
import { SiteKey, type SiteConfigRefreshFailed, type SiteConfigRefreshed } from "@rebirth-wd/shared";
import { requireAdmin } from "../../lib/auth";
import { withinLimit } from "../../lib/rate-limit";
import type { PulseModule } from "../../types";
import { readSiteConfig } from "./read";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS: Record<SiteConfigRefreshFailed["error"], 404 | 413 | 422 | 502> = { config_not_found: 404, config_too_large: 413, config_invalid: 422, site_unreachable: 502 };

/**
 * Reads the website's config and stores it, or stores why it could not. Undefined when the site is not this
 * tenant's. The website is fetched between two short transactions, never inside one.
 */
async function refresh(db: PgClient, tenantId: string, siteId: string): Promise<{ ok: SiteConfigRefreshed } | { fail: SiteConfigRefreshFailed } | undefined> {
  const site = await inTenant(db, tenantId, (r) => r.sites.get(siteId));
  if (!site) return undefined;
  const read = await readSiteConfig(site.allowedOrigins);
  if ("fail" in read) {
    await inTenant(db, tenantId, (r) => r.siteData.setConfigError(siteId, read.fail.message));
    return read;
  }
  await inTenant(db, tenantId, (r) => r.siteData.setConfig(siteId, read.config));
  const { config } = read;
  return { ok: { status: "synced", version: config.version, collections: config.collections.length, slots: config.slots.length, features: config.features } };
}

/**
 * Site config (D67): a website describes itself (collections, slots, features) in a file it serves at
 * /pulse.config.json, and Pulse reads it from there. Not a plan module: every site may describe itself; what the
 * dashboard then shows is the config and the plan together.
 */
export const siteConfig: PulseModule = {
  name: "site-config",
  routes(app) {
    // Public: the website's deploy calls this to say "my config may have changed". It carries no config: Pulse
    // fetches the file from the site's own address, so calling it with someone else's key changes nothing.
    app.post("/site-config/refresh", async (c) => {
      const key = SiteKey.safeParse(c.req.query("key"));
      if (!key.success) return c.json({ error: "invalid_site_key" }, 400);
      // Before the database is opened (D46): a few a minute per site is plenty for deploys.
      if (!(await withinLimit(c.env, c.env.SITE_CONFIG_LIMITER, key.data))) return c.json({ error: "rate_limited" }, 429, { "retry-after": "60" });
      const db = await c.var.db();
      const ids = await findSiteKey(db, key.data);
      if (!ids) return c.json({ error: "unknown_site" }, 404);
      const result = await refresh(db, ids.tenantId, ids.siteId);
      if (!result) return c.json({ error: "unknown_site" }, 404);
      return "ok" in result ? c.json<SiteConfigRefreshed>(result.ok) : c.json<SiteConfigRefreshFailed>(result.fail, STATUS[result.fail.error]);
    });

    // The same, from the dashboard's "Check the website again" button.
    app.post("/dashboard/sites/:id/config/refresh", requireAdmin, async (c) => {
      const id = c.req.param("id");
      const result = UUID.test(id) ? await refresh(await c.var.db(), c.var.auth.tenantId, id) : undefined;
      if (!result) return c.json({ error: "not_found" }, 404);
      return "ok" in result ? c.json<SiteConfigRefreshed>(result.ok) : c.json<SiteConfigRefreshFailed>(result.fail, STATUS[result.fail.error]);
    });
  },
};
