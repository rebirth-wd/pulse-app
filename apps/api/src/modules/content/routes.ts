import { CONTENT_MAX_PER_KIND, findSiteKey, inTenant, type ContentItemRow, type ContentPatch } from "@rebirth-wd/db";
import {
  CONTENT_IMAGE_MAX_BYTES,
  ContentCreate,
  ContentKind,
  ContentMove,
  contentProblems,
  ContentUpdate,
  SiteKey,
  slugify,
  type ContentImage,
  type ContentItem,
  type ContentList,
  type ModuleLocked,
  type PublicContent,
} from "@rebirth-wd/shared";
import type { Context } from "hono";
import type { AppEnv, PulseModule } from "../../types";
import { MEDIA_FILE, mediaKey, mediaType, storeImage } from "../../lib/images";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** How long a website's read of published content may be cached. Edits show up within this time. */
const PUBLIC_TTL = 300;
/** Any website may read published content: it is public by definition and carries no personal information. */
const PUBLIC_CORS = { "access-control-allow-origin": "*" };

const toItem = (r: ContentItemRow): ContentItem => ({
  id: r.id,
  kind: r.kind,
  slug: r.slug,
  title: r.title,
  summary: r.summary,
  body: r.body,
  imageUrl: r.imageUrl,
  imageAlt: r.imageAlt,
  priceCents: r.priceCents,
  status: r.status,
  publishedAt: r.publishedAt?.toISOString() ?? null,
  updatedAt: r.updatedAt.toISOString(),
});

const invalid = (c: Context<AppEnv>, fields: Record<string, string>) => c.json({ error: "validation", fields }, 422);
const zodFields = (e: { issues: { path: PropertyKey[]; message: string }[] }) => {
  const fields: Record<string, string> = {};
  for (const i of e.issues) fields[i.path.join(".") || "_"] ??= i.message;
  return fields;
};
const publicBase = (c: Context<AppEnv>) => (c.env.PUBLIC_API_URL ?? new URL(c.req.url).origin).replace(/\/+$/, "");

/** Site content (D38): the business edits a gallery, products and blog posts; its website reads what is published. */
export const content: PulseModule = {
  name: "content",
  requires: "content",
  routes(app) {
    app.get("/dashboard/content", async (c) => {
      const kind = ContentKind.safeParse(c.req.query("kind"));
      if (!kind.success) return invalid(c, { kind: "Choose gallery, product or post." });
      const rows = await inTenant(await c.var.db(), c.var.auth.tenantId, (r) => r.content.list(kind.data));
      return c.json<ContentList>({ items: rows.map(toItem), max: CONTENT_MAX_PER_KIND, uploads: { enabled: !!c.env.CONTENT_BUCKET, maxBytes: CONTENT_IMAGE_MAX_BYTES } });
    });

    app.post("/dashboard/content", async (c) => {
      const parsed = ContentCreate.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return invalid(c, zodFields(parsed.error));
      const problems = contentProblems(parsed.data);
      if (Object.keys(problems).length) return invalid(c, problems);
      const base = parsed.data.slug ?? slugify(parsed.data.title);
      if (!base) return invalid(c, { title: "Use some letters or numbers in the title." });
      const created = await inTenant(await c.var.db(), c.var.auth.tenantId, async (r) => {
        // A typed slug must be free. One made from the title gets -2, -3... until it is.
        for (let n = 1; n <= 20; n++) {
          const slug = n === 1 ? base : `${base.slice(0, 76)}-${n}`;
          const row = await r.content.create({ ...parsed.data, slug });
          if (row !== "slug_taken" || parsed.data.slug) return row;
        }
        return "slug_taken" as const;
      });
      if (created === "slug_taken") return invalid(c, { slug: "Another item already uses that address. Choose a different one." });
      if (created === "limit_reached") return c.json({ error: "limit_reached" }, 409);
      return c.json<ContentItem>(toItem(created), 201);
    });

    app.patch("/dashboard/content/:id", async (c) => {
      const id = c.req.param("id");
      if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
      const parsed = ContentUpdate.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return invalid(c, zodFields(parsed.error));
      const patch: ContentPatch = parsed.data;
      if (Object.keys(patch).length === 0) return invalid(c, { _: "Nothing to change." });
      const result = await inTenant(await c.var.db(), c.var.auth.tenantId, async (r) => {
        const current = await r.content.get(id);
        if (!current) return undefined;
        const problems = contentProblems({ ...current, ...patch });
        if (Object.keys(problems).length) return { problems };
        return r.content.update(id, patch);
      });
      if (!result) return c.json({ error: "not_found" }, 404);
      if (result === "slug_taken") return invalid(c, { slug: "Another item already uses that address. Choose a different one." });
      if ("problems" in result) return invalid(c, result.problems);
      return c.json<ContentItem>(toItem(result));
    });

    app.post("/dashboard/content/:id/move", async (c) => {
      const id = c.req.param("id");
      const parsed = ContentMove.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return invalid(c, { direction: "Choose up or down." });
      if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
      const moved = await inTenant(await c.var.db(), c.var.auth.tenantId, async (r) => ((await r.content.get(id)) ? r.content.move(id, parsed.data.direction === "up" ? -1 : 1) : undefined));
      // Already first or last is not an error: the list is as asked.
      return moved === undefined ? c.json({ error: "not_found" }, 404) : c.body(null, 204);
    });

    app.delete("/dashboard/content/:id", async (c) => {
      const id = c.req.param("id");
      const removed = UUID.test(id) && (await inTenant(await c.var.db(), c.var.auth.tenantId, (r) => r.content.remove(id)));
      return removed ? c.body(null, 204) : c.json({ error: "not_found" }, 404);
    });

    app.post("/dashboard/content/images", async (c) => {
      const bucket = c.env.CONTENT_BUCKET;
      if (!bucket) return c.json({ error: "uploads_off" }, 409);
      if (Number(c.req.header("content-length") ?? 0) > CONTENT_IMAGE_MAX_BYTES) return c.json({ error: "too_large" }, 413);
      const stored = await storeImage(bucket, c.var.auth.tenantId, await c.req.arrayBuffer());
      if ("error" in stored) return c.json({ error: stored.error }, stored.error === "too_large" ? 413 : 415);
      return c.json<ContentImage>({ url: `${publicBase(c)}/v1/content/media/${stored.file}` }, 201);
    });

    // Public: uploaded images. Names are random and never reused, so they cache for a year.
    app.get("/content/media/:file", async (c) => {
      const file = c.req.param("file");
      const object = c.env.CONTENT_BUCKET && MEDIA_FILE.test(file) ? await c.env.CONTENT_BUCKET.get(mediaKey(file)) : null;
      if (!object) return c.json({ error: "not_found" }, 404);
      return new Response(object.body, {
        headers: { "content-type": mediaType(file), "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff", ...PUBLIC_CORS },
      });
    });

    // Public: what a website shows. Published items only, for build-time loaders and cached reads (D9).
    app.get("/content", async (c) => {
      const key = SiteKey.safeParse(c.req.query("key"));
      const kind = ContentKind.safeParse(c.req.query("kind"));
      if (!key.success) return c.json({ error: "invalid_site_key" }, 400, PUBLIC_CORS);
      if (!kind.success) return c.json({ error: "invalid_kind" }, 400, PUBLIC_CORS);
      const cache = typeof caches !== "undefined" ? (caches as unknown as { default: Cache }).default : undefined;
      const cacheKey = new Request(`https://pulse-cache.internal/content/v1/${key.data}/${kind.data}`);
      const hit = await cache?.match(cacheKey);
      if (hit) return hit;
      const db = await c.var.db();
      const ids = await findSiteKey(db, key.data);
      if (!ids) return c.json({ error: "unknown_site" }, 404, { ...PUBLIC_CORS, "cache-control": "public, max-age=60" });
      if (!ids.modules.includes("content")) return c.json<ModuleLocked>({ error: "module_locked", module: "content" }, 402, { ...PUBLIC_CORS, "cache-control": "public, max-age=60" });
      const rows = await inTenant(db, ids.tenantId, (r) => r.content.published(kind.data));
      const items = rows.map(toItem).map(({ id: _id, status: _status, kind: _kind, ...item }) => item);
      const res = c.json<PublicContent>({ kind: kind.data, items }, 200, { ...PUBLIC_CORS, "cache-control": `public, max-age=${PUBLIC_TTL}` });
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
