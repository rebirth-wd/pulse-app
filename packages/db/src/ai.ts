/**
 * AI draft counters (D39). One row per tenant and UTC day. Reached through `inTenant()`; every query also filters
 * tenant_id (D2).
 */
import { and, eq, gt, lt, sql } from "drizzle-orm";
import type { Db } from "./client";
import { aiUsage } from "./schema";

export function aiRepos(db: Db, tenantId: string) {
  const on = (day: string) => and(eq(aiUsage.tenantId, tenantId), eq(aiUsage.day, day));
  return {
    /** Drafts counted on `day` (YYYY-MM-DD, UTC). */
    async used(day: string): Promise<number> {
      const [row] = await db.select({ drafts: aiUsage.drafts }).from(aiUsage).where(on(day));
      return row?.drafts ?? 0;
    },
    /**
     * Counts one draft if the day's total is still under `limit`. One statement, so two requests at once cannot
     * both take the last one. Returns the new total, or undefined when the limit is reached.
     */
    async take(day: string, limit: number): Promise<number | undefined> {
      if (limit <= 0) return undefined;
      const [row] = await db
        .insert(aiUsage)
        .values({ tenantId, day, drafts: 1 })
        .onConflictDoUpdate({ target: [aiUsage.tenantId, aiUsage.day], set: { drafts: sql`${aiUsage.drafts} + 1` }, setWhere: lt(aiUsage.drafts, limit) })
        .returning({ drafts: aiUsage.drafts });
      return row?.drafts;
    },
    /** Gives one back, for a draft the provider failed to write. */
    async giveBack(day: string): Promise<void> {
      await db
        .update(aiUsage)
        .set({ drafts: sql`${aiUsage.drafts} - 1` })
        .where(and(on(day), gt(aiUsage.drafts, 0)));
    },
  };
}
