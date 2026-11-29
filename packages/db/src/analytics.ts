/**
 * Website analytics repositories (D37): where a tenant's statistics come from and the daily totals pulled from
 * there. Reached through `inTenant()` like every tenant-owned table; every query also filters tenant_id (D2).
 */
import { and, asc, between, desc, eq, sql } from "drizzle-orm";
import type { Db, PgClient } from "./client";
import type { ANALYTICS_METRICS, ANALYTICS_PROVIDERS } from "./schema";
import { analyticsDaily, analyticsSources } from "./schema";

export type AnalyticsSourceRow = typeof analyticsSources.$inferSelect;
export type AnalyticsProviderValue = (typeof ANALYTICS_PROVIDERS)[number];
export type AnalyticsMetricValue = (typeof ANALYTICS_METRICS)[number];
export interface NewAnalyticsSource {
  provider: AnalyticsProviderValue;
  externalId: string;
  label: string;
  timezone: string;
}
/** One stored value: `dimension` is "" for the day's totals. */
export interface AnalyticsValue {
  metric: AnalyticsMetricValue;
  dimension: string;
  value: number;
}
export interface AnalyticsReport {
  /** One entry per day that has data, oldest first. */
  series: { date: string; visitors: number; pageviews: number }[];
  /** Top values over the whole range, most views first. */
  top: Record<"page" | "referrer" | "device" | "country", { label: string; value: number }[]>;
}

const DIMENSION_MAX = 300;

export function analyticsRepos(db: Db, tenantId: string) {
  const own = eq(analyticsSources.tenantId, tenantId);
  return {
    sources: {
      list(): Promise<AnalyticsSourceRow[]> {
        return db.select().from(analyticsSources).where(own).orderBy(asc(analyticsSources.createdAt));
      },
      async get(id: string): Promise<AnalyticsSourceRow | undefined> {
        const [row] = await db
          .select()
          .from(analyticsSources)
          .where(and(own, eq(analyticsSources.id, id)));
        return row;
      },
      /** Returns undefined when this tenant already has that provider + id. */
      async create(input: NewAnalyticsSource): Promise<AnalyticsSourceRow | undefined> {
        const [row] = await db
          .insert(analyticsSources)
          .values({ ...input, tenantId })
          .onConflictDoNothing()
          .returning();
        return row;
      },
      /** Removes the source and its stored days. False when it is not this tenant's. */
      async remove(id: string): Promise<boolean> {
        const rows = await db
          .delete(analyticsSources)
          .where(and(own, eq(analyticsSources.id, id)))
          .returning({ id: analyticsSources.id });
        return rows.length === 1;
      },
      /** A failed sync: remember a short code and when, so the cron backs off. */
      async recordFailure(id: string, code: string): Promise<void> {
        await db
          .update(analyticsSources)
          .set({ lastError: code.slice(0, 60), lastAttemptAt: sql`now()` })
          .where(and(own, eq(analyticsSources.id, id)));
      },
    },
    daily: {
      /**
       * Stores one day for one source, replacing what was there (a re-run never doubles a day), and widens the
       * source's synced range (`lastSyncedDate`, `oldestSyncedDate`). False when the source is not this tenant's.
       */
      async record(sourceId: string, date: string, values: AnalyticsValue[]): Promise<boolean> {
        const [source] = await db
          .select({ id: analyticsSources.id })
          .from(analyticsSources)
          .where(and(own, eq(analyticsSources.id, sourceId)));
        if (!source) return false;
        await db.delete(analyticsDaily).where(and(eq(analyticsDaily.tenantId, tenantId), eq(analyticsDaily.sourceId, sourceId), eq(analyticsDaily.date, date)));
        // Same metric + dimension twice (after trimming) would break the key: keep the larger value.
        const merged = new Map<string, AnalyticsValue>();
        for (const v of values) {
          const dimension = v.dimension.slice(0, DIMENSION_MAX);
          const key = `${v.metric}\n${dimension}`;
          const value = Math.max(0, Math.round(v.value));
          const seen = merged.get(key);
          if (!seen || seen.value < value) merged.set(key, { metric: v.metric, dimension, value });
        }
        if (merged.size) await db.insert(analyticsDaily).values([...merged.values()].map((v) => ({ ...v, tenantId, sourceId, date })));
        await db
          .update(analyticsSources)
          .set({
            lastSyncedDate: sql`greatest(coalesce(${analyticsSources.lastSyncedDate}, ${date}::date), ${date}::date)`,
            oldestSyncedDate: sql`least(coalesce(${analyticsSources.oldestSyncedDate}, ${date}::date), ${date}::date)`,
            lastAttemptAt: sql`now()`,
            lastError: null,
          })
          .where(and(own, eq(analyticsSources.id, sourceId)));
        return true;
      },
      /** Totals per day and the top values for `from`..`to` (inclusive, YYYY-MM-DD). */
      async report(sourceId: string, from: string, to: string, topN = 8): Promise<AnalyticsReport> {
        const range = and(eq(analyticsDaily.tenantId, tenantId), eq(analyticsDaily.sourceId, sourceId), between(analyticsDaily.date, from, to));
        const totals = await db
          .select({
            date: analyticsDaily.date,
            visitors: sql<number>`coalesce(sum(${analyticsDaily.value}) filter (where ${analyticsDaily.metric} = 'visitors'), 0)::int`,
            pageviews: sql<number>`coalesce(sum(${analyticsDaily.value}) filter (where ${analyticsDaily.metric} = 'pageviews'), 0)::int`,
          })
          .from(analyticsDaily)
          .where(and(range, sql`${analyticsDaily.metric} in ('visitors','pageviews')`))
          .groupBy(analyticsDaily.date)
          .orderBy(asc(analyticsDaily.date));
        const top: AnalyticsReport["top"] = { page: [], referrer: [], device: [], country: [] };
        for (const metric of ["page", "referrer", "device", "country"] as const) {
          const total = sql<number>`sum(${analyticsDaily.value})::int`;
          const rows = await db
            .select({ label: analyticsDaily.dimension, value: total })
            .from(analyticsDaily)
            .where(and(range, eq(analyticsDaily.metric, metric)))
            .groupBy(analyticsDaily.dimension)
            .orderBy(desc(total), asc(analyticsDaily.dimension))
            .limit(Math.max(1, Math.min(topN, 50)));
          top[metric] = rows;
        }
        return { series: totals, top };
      },
    },
  };
}

/** Cron entry point: sources that still miss a day, as ids only (via a SECURITY DEFINER function, D19). */
/** How far back history is filled, in days before today. */
export const ANALYTICS_HISTORY_DAYS = 90;

export async function analyticsSourcesDue(client: PgClient, max: number): Promise<{ tenantId: string; sourceId: string }[]> {
  const res = await client.query<{ tenant_id: string; source_id: string }>("SELECT tenant_id, source_id FROM pulse_analytics_due($1)", [max]);
  return res.rows.map((r) => ({ tenantId: r.tenant_id, sourceId: r.source_id }));
}
