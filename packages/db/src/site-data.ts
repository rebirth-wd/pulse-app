/**
 * Config-driven site data (D67): entries of the collections and the single values ("slots") a website declared in
 * its site config. Reached through `inTenant()` like every tenant-owned table; every query also filters tenant_id
 * (D2). The values are the site's own fields: the API checks them against the config before calling in here.
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db, PgClient } from "./client";
import type { ENTRY_STATUSES } from "./schema";
import { siteConfigs, siteEntries, sites, siteSlots } from "./schema";

export type SiteEntryRow = typeof siteEntries.$inferSelect;
export type SiteConfigRow = typeof siteConfigs.$inferSelect;
export type EntryStatusValue = (typeof ENTRY_STATUSES)[number];
export type EntryOrder = "manual" | "newest";

/** A bound on rows per site and collection, so one account cannot fill the free database. */
export const ENTRIES_MAX_PER_COLLECTION = 200;

export interface OperatorSiteConfigRow {
  siteId: string;
  name: string;
  keys: string[];
  allowedOrigins: string[];
  config: unknown;
  syncedAt: Date | null;
  error: string | null;
}

/** Operator console (D70): what each of one business's websites declared. Read-only, through pulse_op_site_configs. */
export async function operatorSiteConfigs(client: PgClient, tenantId: string): Promise<OperatorSiteConfigRow[]> {
  const { rows } = await client.query<Record<string, unknown>>("SELECT * FROM pulse_op_site_configs($1)", [tenantId]);
  return rows.map((r) => ({
    siteId: r.site_id as string,
    name: r.name as string,
    keys: r.site_keys as string[],
    allowedOrigins: r.allowed_origins as string[],
    config: r.config ?? null,
    syncedAt: (r.synced_at as Date | null) ?? null,
    error: (r.error as string | null) ?? null,
  }));
}

export function siteDataRepos(db: Db, tenantId: string) {
  const own = eq(siteEntries.tenantId, tenantId);
  const inCollection = (siteId: string, collection: string) => and(own, eq(siteEntries.siteId, siteId), eq(siteEntries.collection, collection));
  const ordering = (order: EntryOrder) => (order === "newest" ? [desc(sql`coalesce(${siteEntries.publishedAt}, ${siteEntries.createdAt})`), asc(siteEntries.id)] : [asc(siteEntries.position), asc(siteEntries.createdAt)]);
  const ownsSite = async (siteId: string) => {
    const [site] = await db
      .select({ id: sites.id })
      .from(sites)
      .where(and(eq(sites.tenantId, tenantId), eq(sites.id, siteId)));
    return !!site;
  };
  return {
    /** Stores what was read from the website's config file. Validate it (SiteConfig) before calling. Undefined when the site is not this tenant's. */
    async setConfig(siteId: string, config: unknown): Promise<Date | undefined> {
      if (!(await ownsSite(siteId))) return undefined;
      const [row] = await db
        .insert(siteConfigs)
        .values({ tenantId, siteId, config, syncedAt: sql`now()`, error: null })
        .onConflictDoUpdate({ target: siteConfigs.siteId, set: { config: sql`excluded.config`, syncedAt: sql`now()`, error: null }, setWhere: eq(siteConfigs.tenantId, tenantId) })
        .returning({ at: siteConfigs.syncedAt });
      return row?.at ?? undefined;
    },
    /** Records why a read failed. The last good config stays in use. */
    async setConfigError(siteId: string, error: string): Promise<void> {
      if (!(await ownsSite(siteId))) return;
      await db
        .insert(siteConfigs)
        .values({ tenantId, siteId, error: error.slice(0, 500) })
        .onConflictDoUpdate({ target: siteConfigs.siteId, set: { error: sql`excluded.error` }, setWhere: eq(siteConfigs.tenantId, tenantId) });
    },
    /** One site's stored config row. */
    async config(siteId: string): Promise<SiteConfigRow | undefined> {
      const [row] = await db
        .select()
        .from(siteConfigs)
        .where(and(eq(siteConfigs.tenantId, tenantId), eq(siteConfigs.siteId, siteId)));
      return row;
    },
    /** Every stored config row of this tenant. */
    configs(): Promise<SiteConfigRow[]> {
      return db.select().from(siteConfigs).where(eq(siteConfigs.tenantId, tenantId));
    },
    /** Every entry of one collection, drafts included (dashboard). */
    entries(siteId: string, collection: string, order: EntryOrder): Promise<SiteEntryRow[]> {
      return db
        .select()
        .from(siteEntries)
        .where(inCollection(siteId, collection))
        .orderBy(...ordering(order));
    },
    /** Published entries of the named collections (the public endpoint), in manual order; the caller re-sorts `newest` ones. */
    published(siteId: string, collections: string[]): Promise<SiteEntryRow[]> {
      if (collections.length === 0) return Promise.resolve([]);
      return db
        .select()
        .from(siteEntries)
        .where(and(own, eq(siteEntries.siteId, siteId), inArray(siteEntries.collection, collections), eq(siteEntries.status, "published")))
        .orderBy(asc(siteEntries.collection), asc(siteEntries.position), asc(siteEntries.createdAt));
    },
    async entry(siteId: string, id: string): Promise<SiteEntryRow | undefined> {
      const [row] = await db
        .select()
        .from(siteEntries)
        .where(and(own, eq(siteEntries.siteId, siteId), eq(siteEntries.id, id)));
      return row;
    },
    /** Adds at the end of its collection. "limit_reached" at `max` entries; undefined when the site is not this tenant's. */
    async createEntry(siteId: string, collection: string, values: unknown, status: EntryStatusValue, max = ENTRIES_MAX_PER_COLLECTION): Promise<SiteEntryRow | "limit_reached" | undefined> {
      if (!(await ownsSite(siteId))) return undefined;
      const [stats] = await db
        .select({ n: sql<number>`count(*)::int`, last: sql<number>`coalesce(max(${siteEntries.position}), 0)::int` })
        .from(siteEntries)
        .where(inCollection(siteId, collection));
      if ((stats?.n ?? 0) >= Math.min(max, ENTRIES_MAX_PER_COLLECTION)) return "limit_reached";
      const [row] = await db
        .insert(siteEntries)
        .values({ tenantId, siteId, collection, values, status, position: (stats?.last ?? 0) + 1, publishedAt: status === "published" ? sql`now()` : null })
        .returning();
      return row!;
    },
    /** Undefined when the entry is not this tenant's. `publishedAt` is set the first time it is published and kept. */
    async updateEntry(siteId: string, id: string, patch: { values?: unknown; status?: EntryStatusValue }): Promise<SiteEntryRow | undefined> {
      const current = await this.entry(siteId, id);
      if (!current) return undefined;
      const [row] = await db
        .update(siteEntries)
        .set({
          ...(patch.values !== undefined ? { values: patch.values } : {}),
          ...(patch.status ? { status: patch.status } : {}),
          updatedAt: sql`now()`,
          ...(patch.status === "published" && !current.publishedAt ? { publishedAt: sql`now()` } : {}),
        })
        .where(and(own, eq(siteEntries.id, id)))
        .returning();
      return row;
    },
    async removeEntry(siteId: string, id: string): Promise<boolean> {
      const rows = await db
        .delete(siteEntries)
        .where(and(own, eq(siteEntries.siteId, siteId), eq(siteEntries.id, id)))
        .returning({ id: siteEntries.id });
      return rows.length === 1;
    },
    /** Swaps an entry with its neighbour (-1 = earlier, 1 = later). False when it is not this tenant's or already at the end. */
    async moveEntry(siteId: string, id: string, direction: -1 | 1): Promise<boolean> {
      const current = await this.entry(siteId, id);
      if (!current) return false;
      const siblings = await db
        .select({ id: siteEntries.id, position: siteEntries.position })
        .from(siteEntries)
        .where(inCollection(siteId, current.collection))
        .orderBy(asc(siteEntries.position), asc(siteEntries.createdAt));
      const at = siblings.findIndex((s) => s.id === id);
      const other = siblings[at + direction];
      if (!other) return false;
      // Renumber the whole collection: positions stay unique even if two rows once shared one.
      const ids = siblings.map((s) => s.id);
      [ids[at], ids[at + direction]] = [ids[at + direction]!, ids[at]!];
      for (const [i, rowId] of ids.entries())
        if (siblings[i]!.id !== rowId || siblings[i]!.position !== i + 1)
          await db
            .update(siteEntries)
            .set({ position: i + 1 })
            .where(and(own, eq(siteEntries.id, rowId)));
      return true;
    },
    /** Every stored slot of a site, by key. */
    async slots(siteId: string): Promise<Record<string, unknown>> {
      const rows = await db
        .select({ key: siteSlots.key, value: siteSlots.value })
        .from(siteSlots)
        .where(and(eq(siteSlots.tenantId, tenantId), eq(siteSlots.siteId, siteId)));
      return Object.fromEntries(rows.map((r) => [r.key, r.value]));
    },
    /** Saves the slots given and leaves the others. False when the site is not this tenant's. */
    async saveSlots(siteId: string, values: Record<string, unknown>): Promise<boolean> {
      if (!(await ownsSite(siteId))) return false;
      for (const [key, value] of Object.entries(values))
        await db
          .insert(siteSlots)
          // JSON null, not SQL NULL: an emptied slot is still a stored answer.
          .values({ tenantId, siteId, key, value: sql`${JSON.stringify(value ?? null)}::jsonb` })
          .onConflictDoUpdate({ target: [siteSlots.siteId, siteSlots.key], set: { value: sql`excluded.value`, updatedAt: sql`now()` }, setWhere: eq(siteSlots.tenantId, tenantId) });
      return true;
    },
  };
}
