import { ENTRIES_MAX_PER_COLLECTION, findSiteKey, inTenant, type SiteEntryRow, type TenantRepos } from "@rebirth-wd/db";
import {
  CONTENT_IMAGE_MAX_BYTES,
  checkValues,
  shapeValues,
  SiteEntryCreate,
  SiteEntryMove,
  SiteEntryUpdate,
  SiteKey,
  SiteSlotValues,
  type FieldValues,
  type ContentImage,
  type ModuleLocked,
  type PublicSiteData,
  type SiteCollection,
  type SiteConfig,
  type SiteEntry,
  type SiteEntryList,
  type SitePublishStarted,
} from "@rebirth-wd/shared";
import type { Context } from "hono";
import { MEDIA_FILE, mediaKey, mediaType, storeImage } from "../../lib/images";
import { publishState, startPublish } from "../../lib/publish";
import { withinLimit } from "../../lib/rate-limit";
import { siteConfigState } from "../../lib/site-config";
import type { AppEnv, PulseModule } from "../../types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** How long a website's read may be cached. Edits show up within this time. */
const PUBLIC_TTL = 300;
/** Any website may read published data: it is public by definition. */
const PUBLIC_CORS = { "access-control-allow-origin": "*" };

const invalid = (c: Context<AppEnv>, fields: Record<string, string>) => c.json({ error: "validation", fields }, 422);
const notFound = (c: Context<AppEnv>) => c.json({ error: "not_found" }, 404);
const body = (c: Context<AppEnv>) => c.req.json().catch(() => null);
const publicBase = (c: Context<AppEnv>) => (c.env.PUBLIC_API_URL ?? new URL(c.req.url).origin).replace(/\/+$/, "");
type Problems = { problems: Record<string, string> };

const toEntry = (collection: SiteCollection, r: SiteEntryRow): SiteEntry => ({
  id: r.id,
  collection: r.collection,
  values: shapeValues(collection.fields, r.values as Record<string, unknown>),
  status: r.status,
  publishedAt: r.publishedAt?.toISOString() ?? null,
  updatedAt: r.updatedAt.toISOString(),
});

/** The site's config, read inside the tenant's scope. Null when the site is not this tenant's or has no config. */
async function configOf(r: TenantRepos, siteId: string): Promise<SiteConfig | null> {
  if (!UUID.test(siteId)) return null;
  return siteConfigState(await r.siteData.config(siteId)).config;
}

/**
 * Config-driven site data (D67): the dashboard edits entries of the collections and the single values a website
 * declared, and the website reads what is published. Every write is checked against the site's own config, so a
 * field the site never declared cannot be stored. Part of the `content` plan module.
 */
export const siteData: PulseModule = {
  name: "site-data",
  requires: "content",
  routes(app) {
    app.get("/dashboard/sites/:siteId/collections/:key/entries", async (c) => {
      const { siteId, key } = c.req.param();
      const out = await inTenant(await c.var.db(), c.var.auth.tenantId, async (r) => {
        const collection = (await configOf(r, siteId))?.collections.find((x) => x.key === key);
        if (!collection) return undefined;
        const rows = await r.siteData.entries(siteId, key, collection.order);
        return { items: rows.map((row) => toEntry(collection, row)), max: Math.min(collection.max ?? ENTRIES_MAX_PER_COLLECTION, ENTRIES_MAX_PER_COLLECTION) };
      });
      return out ? c.json<SiteEntryList>(out) : notFound(c);
    });

    app.post("/dashboard/sites/:siteId/collections/:key/entries", async (c) => {
      const { siteId, key } = c.req.param();
      const parsed = SiteEntryCreate.safeParse(await body(c));
      if (!parsed.success) return invalid(c, { _: "Send the entry's values." });
      const out = await inTenant(await c.var.db(), c.var.auth.tenantId, async (r): Promise<Problems | { entry: SiteEntry } | "limit_reached" | undefined> => {
        const collection = (await configOf(r, siteId))?.collections.find((x) => x.key === key);
        if (!collection) return undefined;
        const checked = checkValues(collection.fields, parsed.data.values);
        if (Object.keys(checked.problems).length) return { problems: checked.problems };
        const row = await r.siteData.createEntry(siteId, key, checked.values, parsed.data.status, collection.max);
        return row === "limit_reached" || !row ? row : { entry: toEntry(collection, row) };
      });
      if (!out) return notFound(c);
      if (out === "limit_reached") return c.json({ error: "limit_reached" }, 409);
      return "problems" in out ? invalid(c, out.problems) : c.json<SiteEntry>(out.entry, 201);
    });

    app.patch("/dashboard/sites/:siteId/entries/:id", async (c) => {
      const { siteId, id } = c.req.param();
      const parsed = SiteEntryUpdate.safeParse(await body(c));
      if (!parsed.success) return invalid(c, { _: "Nothing to change." });
      if (!UUID.test(id)) return notFound(c);
      const out = await inTenant(await c.var.db(), c.var.auth.tenantId, async (r): Promise<Problems | { entry: SiteEntry } | undefined> => {
        const config = await configOf(r, siteId);
        const current = config ? await r.siteData.entry(siteId, id) : undefined;
        const collection = config?.collections.find((x) => x.key === current?.collection);
        if (!current || !collection) return undefined;
        let values: Record<string, unknown> | undefined;
        if (parsed.data.values) {
          const checked = checkValues(collection.fields, parsed.data.values, { partial: true });
          if (Object.keys(checked.problems).length) return { problems: checked.problems };
          // Values of fields the site has since dropped stay stored, in case the field comes back.
          values = { ...(current.values as Record<string, unknown>), ...checked.values };
        }
        // Publishing checks the whole entry: a required field added to the config later must be filled in first.
        if (parsed.data.status === "published") {
          const whole = checkValues(collection.fields, values ?? (current.values as Record<string, unknown>));
          if (Object.keys(whole.problems).length) return { problems: whole.problems };
        }
        const row = await r.siteData.updateEntry(siteId, id, { ...(values ? { values } : {}), ...(parsed.data.status ? { status: parsed.data.status } : {}) });
        return row ? { entry: toEntry(collection, row) } : undefined;
      });
      if (!out) return notFound(c);
      return "problems" in out ? invalid(c, out.problems) : c.json<SiteEntry>(out.entry);
    });

    app.post("/dashboard/sites/:siteId/entries/:id/move", async (c) => {
      const { siteId, id } = c.req.param();
      const parsed = SiteEntryMove.safeParse(await body(c));
      if (!parsed.success) return invalid(c, { direction: "Choose up or down." });
      if (!UUID.test(siteId) || !UUID.test(id)) return notFound(c);
      const moved = await inTenant(await c.var.db(), c.var.auth.tenantId, async (r) => ((await r.siteData.entry(siteId, id)) ? r.siteData.moveEntry(siteId, id, parsed.data.direction === "up" ? -1 : 1) : undefined));
      // Already first or last is not an error: the list is as asked.
      return moved === undefined ? notFound(c) : c.body(null, 204);
    });

    app.delete("/dashboard/sites/:siteId/entries/:id", async (c) => {
      const { siteId, id } = c.req.param();
      const removed = UUID.test(siteId) && UUID.test(id) && (await inTenant(await c.var.db(), c.var.auth.tenantId, (r) => r.siteData.removeEntry(siteId, id)));
      return removed ? c.body(null, 204) : notFound(c);
    });

    app.get("/dashboard/sites/:siteId/slots", async (c) => {
      const siteId = c.req.param("siteId");
      const out = await inTenant(await c.var.db(), c.var.auth.tenantId, async (r) => {
        const config = await configOf(r, siteId);
        return config ? { values: shapeValues(config.slots, await r.siteData.slots(siteId)) } : undefined;
      });
      return out ? c.json(out) : notFound(c);
    });

    app.put("/dashboard/sites/:siteId/slots", async (c) => {
      const siteId = c.req.param("siteId");
      const parsed = SiteSlotValues.safeParse(await body(c));
      if (!parsed.success) return invalid(c, { _: "Send the values to save." });
      const out = await inTenant(await c.var.db(), c.var.auth.tenantId, async (r): Promise<Problems | { values: FieldValues } | undefined> => {
        const config = await configOf(r, siteId);
        if (!config) return undefined;
        const checked = checkValues(config.slots, parsed.data.values, { partial: true });
        if (Object.keys(checked.problems).length) return { problems: checked.problems };
        await r.siteData.saveSlots(siteId, checked.values);
        return { values: shapeValues(config.slots, await r.siteData.slots(siteId)) };
      });
      if (!out) return notFound(c);
      return "problems" in out ? invalid(c, out.problems) : c.json(out);
    });

    // Image uploads for a site's entries and slots (D73). Off until the bucket exists; images then go in by address.
    app.post("/dashboard/sites/:siteId/images", async (c) => {
      const siteId = c.req.param("siteId");
      const bucket = c.env.CONTENT_BUCKET;
      if (!bucket) return c.json({ error: "uploads_off" }, 409);
      if (Number(c.req.header("content-length") ?? 0) > CONTENT_IMAGE_MAX_BYTES) return c.json({ error: "too_large" }, 413);
      // Only for a website of this business that has described itself.
      const known = await inTenant(await c.var.db(), c.var.auth.tenantId, async (r) => !!(await configOf(r, siteId)));
      if (!known) return notFound(c);
      const stored = await storeImage(bucket, c.var.auth.tenantId, await c.req.arrayBuffer());
      if ("error" in stored) return c.json({ error: stored.error }, stored.error === "too_large" ? 413 : 415);
      return c.json<ContentImage>({ url: `${publicBase(c)}/v1/site-media/${stored.file}` }, 201);
    });

    // Public: uploaded images. Names are random and never reused, so they cache for a year. No database.
    app.get("/site-media/:file", async (c) => {
      const file = c.req.param("file");
      const object = c.env.CONTENT_BUCKET && MEDIA_FILE.test(file) ? await c.env.CONTENT_BUCKET.get(mediaKey(file)) : null;
      if (!object) return c.json({ error: "not_found" }, 404, PUBLIC_CORS);
      return new Response(object.body, {
        headers: { "content-type": mediaType(file), "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff", ...PUBLIC_CORS },
      });
    });

    // "Publish now" (D70): starts the website's own rebuild so published changes show in a couple of minutes. Any
    // member may: it publishes nothing new, it only brings forward what the site's scheduled check would do.
    app.post("/dashboard/sites/:siteId/publish", async (c) => {
      const siteId = c.req.param("siteId");
      if (!UUID.test(siteId)) return notFound(c);
      // Before the database is opened (D46). A rebuild takes minutes; a few a minute is already generous.
      if (!(await withinLimit(c.env, c.env.PUBLISH_LIMITER, `publish:${siteId}`))) return c.json({ error: "rate_limited" }, 429, { "retry-after": "60" });
      const site = await inTenant(await c.var.db(), c.var.auth.tenantId, async (r) => (await r.sites.list()).find((s) => s.id === siteId));
      if (!site) return notFound(c);
      const state = publishState(c.env, site.keys);
      if (!state.on || !state.target) return c.json({ error: "publish_off" }, 409);
      if (!(await startPublish(c.env, state.target))) return c.json({ error: "publish_failed" }, 502);
      return c.json<SitePublishStarted>({ status: "started" }, 202);
    });

    // Public: what a website shows. Slots and published entries, for build-time loaders and cached reads (D9).
    app.get("/site-data", async (c) => {
      const key = SiteKey.safeParse(c.req.query("key"));
      if (!key.success) return c.json({ error: "invalid_site_key" }, 400, PUBLIC_CORS);
      const cache = typeof caches !== "undefined" ? (caches as unknown as { default: Cache }).default : undefined;
      const cacheKey = new Request(`https://pulse-cache.internal/site-data/v1/${key.data}`);
      // `fresh=1` skips the cached copy, for a deploy that must build with what was published a moment ago (D70).
      // It is limited per website before the database is opened; over the limit the cached copy is served as usual.
      const fresh = c.req.query("fresh") === "1" && (await withinLimit(c.env, c.env.PUBLISH_LIMITER, `fresh:${key.data}`));
      const hit = fresh ? undefined : await cache?.match(cacheKey);
      if (hit) return hit;
      const db = await c.var.db();
      const ids = await findSiteKey(db, key.data);
      const short = { ...PUBLIC_CORS, "cache-control": "public, max-age=60" };
      if (!ids) return c.json({ error: "unknown_site" }, 404, short);
      if (!ids.modules.includes("content")) return c.json<ModuleLocked>({ error: "module_locked", module: "content" }, 402, short);
      const data = await inTenant(db, ids.tenantId, async (r): Promise<PublicSiteData | undefined> => {
        const config = await configOf(r, ids.siteId);
        if (!config) return undefined;
        const rows = await r.siteData.published(
          ids.siteId,
          config.collections.map((x) => x.key),
        );
        const collections: PublicSiteData["collections"] = {};
        for (const col of config.collections) {
          const items = rows.filter((row) => row.collection === col.key).map((row) => ({ values: shapeValues(col.fields, row.values as Record<string, unknown>), publishedAt: row.publishedAt?.toISOString() ?? null }));
          if (col.order === "newest") items.sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
          collections[col.key] = items;
        }
        return { slots: shapeValues(config.slots, await r.siteData.slots(ids.siteId)), collections };
      });
      if (!data) return c.json({ error: "no_site_config" }, 404, short);
      const res = c.json<PublicSiteData>(data, 200, { ...PUBLIC_CORS, "cache-control": `public, max-age=${PUBLIC_TTL}` });
      if (cache) {
        const put = cache.put(cacheKey, res.clone());
        try {
          c.executionCtx.waitUntil(put);
        } catch {
          await put;
        }
      }
      return res;
    });
  },
};
