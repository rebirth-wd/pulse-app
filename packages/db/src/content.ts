/**
 * Site content repositories (D38): gallery images, products and blog posts a business edits in the dashboard.
 * Reached through `inTenant()` like every tenant-owned table; every query also filters tenant_id (D2).
 */
import { and, asc, desc, eq, ne, sql } from "drizzle-orm";
import type { Db } from "./client";
import type { CONTENT_KINDS, CONTENT_STATUSES } from "./schema";
import { contentItems } from "./schema";

export type ContentItemRow = typeof contentItems.$inferSelect;
export type ContentKindValue = (typeof CONTENT_KINDS)[number];
export type ContentStatusValue = (typeof CONTENT_STATUSES)[number];
export interface NewContentItem {
  kind: ContentKindValue;
  slug: string;
  title: string;
  summary?: string;
  body?: string;
  imageUrl?: string | null;
  imageAlt?: string;
  priceCents?: number | null;
  status?: ContentStatusValue;
}
export type ContentPatch = Partial<Omit<NewContentItem, "kind">>;

/** A bound on rows per tenant and kind, so one account cannot fill the free database. */
export const CONTENT_MAX_PER_KIND = 200;

export function contentRepos(db: Db, tenantId: string) {
  const own = eq(contentItems.tenantId, tenantId);
  const slugTaken = async (kind: ContentKindValue, slug: string, exceptId?: string) => {
    const rows = await db
      .select({ id: contentItems.id })
      .from(contentItems)
      .where(and(own, eq(contentItems.kind, kind), eq(contentItems.slug, slug), exceptId ? ne(contentItems.id, exceptId) : undefined))
      .limit(1);
    return rows.length > 0;
  };
  /** Posts read newest first; galleries and products follow the order the business set. */
  const order = (kind: ContentKindValue) => (kind === "post" ? [desc(sql`coalesce(${contentItems.publishedAt}, ${contentItems.createdAt})`), asc(contentItems.id)] : [asc(contentItems.position), asc(contentItems.createdAt)]);
  return {
    /** Everything of one kind, drafts included (dashboard). */
    list(kind: ContentKindValue): Promise<ContentItemRow[]> {
      return db
        .select()
        .from(contentItems)
        .where(and(own, eq(contentItems.kind, kind)))
        .orderBy(...order(kind));
    },
    /** Published rows only (the public endpoint). */
    published(kind: ContentKindValue): Promise<ContentItemRow[]> {
      return db
        .select()
        .from(contentItems)
        .where(and(own, eq(contentItems.kind, kind), eq(contentItems.status, "published")))
        .orderBy(...order(kind));
    },
    async get(id: string): Promise<ContentItemRow | undefined> {
      const [row] = await db
        .select()
        .from(contentItems)
        .where(and(own, eq(contentItems.id, id)));
      return row;
    },
    /** Adds at the end of its kind. "slug_taken" or "limit_reached" instead of a row when it cannot. */
    async create(input: NewContentItem): Promise<ContentItemRow | "slug_taken" | "limit_reached"> {
      const [stats] = await db
        .select({ n: sql<number>`count(*)::int`, last: sql<number>`coalesce(max(${contentItems.position}), 0)::int` })
        .from(contentItems)
        .where(and(own, eq(contentItems.kind, input.kind)));
      if ((stats?.n ?? 0) >= CONTENT_MAX_PER_KIND) return "limit_reached";
      if (await slugTaken(input.kind, input.slug)) return "slug_taken";
      const status = input.status ?? "draft";
      const [row] = await db
        .insert(contentItems)
        .values({ ...input, status, tenantId, position: (stats?.last ?? 0) + 1, publishedAt: status === "published" ? sql`now()` : null })
        .returning();
      return row!;
    },
    /** Undefined when the item is not this tenant's. `publishedAt` is set the first time it is published and kept. */
    async update(id: string, patch: ContentPatch): Promise<ContentItemRow | "slug_taken" | undefined> {
      const [current] = await db
        .select()
        .from(contentItems)
        .where(and(own, eq(contentItems.id, id)));
      if (!current) return undefined;
      if (patch.slug !== undefined && patch.slug !== current.slug && (await slugTaken(current.kind, patch.slug, id))) return "slug_taken";
      const [row] = await db
        .update(contentItems)
        .set({ ...patch, updatedAt: sql`now()`, ...(patch.status === "published" && !current.publishedAt ? { publishedAt: sql`now()` } : {}) })
        .where(and(own, eq(contentItems.id, id)))
        .returning();
      return row;
    },
    async remove(id: string): Promise<boolean> {
      const rows = await db
        .delete(contentItems)
        .where(and(own, eq(contentItems.id, id)))
        .returning({ id: contentItems.id });
      return rows.length === 1;
    },
    /** Swaps an item with its neighbour (-1 = earlier, 1 = later). False when it is not this tenant's or already at the end. */
    async move(id: string, direction: -1 | 1): Promise<boolean> {
      const [current] = await db
        .select()
        .from(contentItems)
        .where(and(own, eq(contentItems.id, id)));
      if (!current) return false;
      const siblings = await db
        .select({ id: contentItems.id, position: contentItems.position })
        .from(contentItems)
        .where(and(own, eq(contentItems.kind, current.kind)))
        .orderBy(asc(contentItems.position), asc(contentItems.createdAt));
      const at = siblings.findIndex((s) => s.id === id);
      const other = siblings[at + direction];
      if (!other) return false;
      // Renumber the whole kind: positions stay unique even if two rows once shared one.
      const ids = siblings.map((s) => s.id);
      [ids[at], ids[at + direction]] = [ids[at + direction]!, ids[at]!];
      for (const [i, rowId] of ids.entries())
        if (siblings[i]!.id !== rowId || siblings[i]!.position !== i + 1)
          await db
            .update(contentItems)
            .set({ position: i + 1 })
            .where(and(own, eq(contentItems.id, rowId)));
      return true;
    },
  };
}
