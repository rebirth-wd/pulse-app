import { inTenant, purgeConsentLog } from "@rebirth-wd/db";
import { CONSENT_BANNER_VERSION, ConsentRecord, SiteKey, fieldErrors, type ConsentConfig, type ConsentRecorded } from "@rebirth-wd/shared";
import { withClient } from "../../lib/db";
import { background } from "../../lib/http";
import { corsHeaders, originAllowed } from "../../lib/origin";
import { loadSite } from "../../lib/site";
import { brisbane } from "../../lib/time";
import type { CronJob, PulseModule } from "../../types";

const FEATURE = "consent-banner" as const;
/** Edge-cache TTL for the banner config, so page views almost never reach the database (D9). */
const TTL = 300;
/** Consent choices are kept this long as evidence of what was agreed, then deleted. */
export const CONSENT_RETENTION_MONTHS = 24;
/**
 * At most this many choices are logged per business per minute. The endpoint is public and unauthenticated, so
 * this bounds how fast anyone can fill the log. Beyond it the answer is 429; the visitor's choice still applies in
 * their browser, only the server-side record is dropped.
 */
export const CONSENT_LOG_PER_MINUTE = 60;

interface CachedSite {
  enabled: boolean;
  siteName: string;
  privacyUrl: string;
  allowedOrigins: string[];
}
const cacheKey = (key: string) => new Request(`https://pulse-cache.internal/consent-config/v1/${key}`);

/** Deletes consent-log rows past retention. Once a day (the 3 am Brisbane tick); one statement. */
export const purgeOldConsent: CronJob = {
  name: "consent.purge",
  async run(env, _ctx, deps) {
    const now = new Date();
    const t = brisbane(now);
    if (t.hour !== 3 || t.minute >= 15) return;
    const cutoff = new Date(now);
    cutoff.setUTCMonth(cutoff.getUTCMonth() - CONSENT_RETENTION_MONTHS);
    const n = await withClient(deps, env, (c) => purgeConsentLog(c, cutoff));
    if (n) console.log("consent log purged", n);
  },
};

/**
 * Consent banner (toggle `consent-banner`), server side. `<pulse-consent>` in the widget package asks here
 * whether the business has the banner on, and reports each choice so it is logged with a timestamp.
 * The log holds the choice only: no IP address, user agent or visitor id.
 */
export const consent: PulseModule = {
  name: "consent",
  jobs: [purgeOldConsent],
  routes(app) {
    app.get("/consent/config", async (c) => {
      const key = SiteKey.safeParse(c.req.query("key"));
      if (!key.success) return c.json({ error: "invalid_site_key" }, 400);
      const cache = typeof caches !== "undefined" ? (caches as unknown as { default: Cache }).default : undefined;
      const hit = await cache?.match(cacheKey(key.data));
      let site: CachedSite | null;
      if (hit) site = (await hit.json()) as CachedSite | null;
      else {
        const s = await loadSite(await c.var.db(), key.data);
        site = s ? { enabled: s.features.includes(FEATURE), siteName: s.config.siteName, privacyUrl: s.config.privacyUrl, allowedOrigins: s.allowedOrigins } : null;
        if (cache) background(c, cache.put(cacheKey(key.data), new Response(JSON.stringify(site), { headers: { "cache-control": `max-age=${site ? TTL : 60}` } })));
      }
      if (!site) return c.json({ error: "unknown_site" }, 404);
      const origin = c.req.header("origin");
      if (!originAllowed(origin, site.allowedOrigins)) return c.json({ error: "origin_not_allowed" }, 403);
      // Off: the element renders nothing and the site behaves exactly as it did before the feature existed.
      return c.json<ConsentConfig>({ enabled: site.enabled, siteName: site.siteName, privacyUrl: site.privacyUrl, version: CONSENT_BANNER_VERSION }, 200, {
        ...corsHeaders(origin),
        "cache-control": `public, max-age=${TTL}`,
      });
    });

    app.options("/consent", (c) => {
      const origin = c.req.header("origin");
      if (!origin) return c.body(null, 204);
      return c.body(null, 204, { ...corsHeaders(origin), "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type", "access-control-max-age": "86400" });
    });

    app.post("/consent", async (c) => {
      const origin = c.req.header("origin");
      const raw = await c.req.text();
      if (raw.length > 2048) return c.json({ error: "too_large" }, 413);
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        return c.json({ error: "invalid_json" }, 400);
      }
      const parsed = ConsentRecord.safeParse(json);
      if (!parsed.success) return c.json({ error: "validation", fields: fieldErrors(parsed.error) }, 422, origin ? corsHeaders(origin) : {});
      const client = await c.var.db();
      const site = await loadSite(client, parsed.data.siteKey);
      if (!site) return c.json({ error: "unknown_site" }, 404);
      if (!originAllowed(origin, site.allowedOrigins)) return c.json({ error: "origin_not_allowed" }, 403);
      const cors = corsHeaders(origin);
      if (!site.features.includes(FEATURE)) return c.json({ error: "feature_off", feature: FEATURE }, 404, cors);
      const { cookies, tracking, action, version } = parsed.data;
      // The button decides what can be true: "Necessary only" is never stored as a yes.
      const row = await inTenant(client, site.tenantId, async (r) => {
        if ((await r.consent.countSince(new Date(Date.now() - 60_000))) >= CONSENT_LOG_PER_MINUTE) return null;
        return r.consent.log({ siteId: site.siteId, cookies: action === "necessary" ? false : action === "all" ? true : cookies, tracking: action === "necessary" ? false : action === "all" ? true : tracking, action, bannerVersion: version });
      });
      if (!row) return c.json({ error: "rate_limited" }, 429, { ...cors, "retry-after": "60" });
      return c.json<ConsentRecorded>({ id: row.id, at: row.createdAt.toISOString() }, 201, cors);
    });
  },
};
