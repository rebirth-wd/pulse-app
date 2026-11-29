/**
 * Repositories. Tenant-owned data is reached only through `inTenant()`, which opens a withTenant()
 * transaction and hands back repositories bound to that one tenant. Every query also filters
 * `tenant_id` explicitly (D2): RLS is the backstop, not the only guard.
 */
import { and, desc, eq, isNull, lt, sql } from "drizzle-orm";
import { toDb, type Db, type PgClient } from "./client";
import { emailSuppressions, enquiries, siteKeys, sites, tenants } from "./schema";
import { withTenant } from "./with-tenant";

export type TenantRow = typeof tenants.$inferSelect;
export type SiteRow = typeof sites.$inferSelect;
export type EnquiryRow = typeof enquiries.$inferSelect;
export type NewEnquiry = Omit<typeof enquiries.$inferInsert, "id" | "tenantId" | "status" | "createdAt">;

export function tenantRepos(db: Db, tenantId: string) {
  const own = eq(enquiries.tenantId, tenantId);
  return {
    tenantId,
    tenant: {
      async get(): Promise<TenantRow | undefined> {
        const [row] = await db.select().from(tenants).where(eq(tenants.id, tenantId));
        return row;
      },
    },
    sites: {
      async get(siteId: string): Promise<SiteRow | undefined> {
        const [row] = await db
          .select()
          .from(sites)
          .where(and(eq(sites.tenantId, tenantId), eq(sites.id, siteId)));
        return row;
      },
    },
    enquiries: {
      async create(input: NewEnquiry): Promise<EnquiryRow> {
        const [row] = await db
          .insert(enquiries)
          .values({ ...input, tenantId })
          .returning();
        return row!;
      },
      async get(id: string): Promise<EnquiryRow | undefined> {
        const [row] = await db
          .select()
          .from(enquiries)
          .where(and(own, eq(enquiries.id, id)));
        return row;
      },
      async list(opts: { limit?: number } = {}): Promise<EnquiryRow[]> {
        return db
          .select()
          .from(enquiries)
          .where(own)
          .orderBy(desc(enquiries.createdAt))
          .limit(Math.min(opts.limit ?? 50, 200));
      },
      /** Records that an email job finished, so a retried queue message does not send twice. Returns false if already set. */
      async markSent(id: string, field: "businessNotifiedAt" | "leadConfirmedAt"): Promise<boolean> {
        const col = enquiries[field];
        const rows = await db
          .update(enquiries)
          .set({ [field]: sql`now()` })
          .where(and(own, eq(enquiries.id, id), isNull(col)))
          .returning({ id: enquiries.id });
        return rows.length === 1;
      },
      /** Flags `new` leads older than `cutoff` and returns them. Each lead is flagged once. */
      async flagOverdue(cutoff: Date): Promise<EnquiryRow[]> {
        return db
          .update(enquiries)
          .set({ overdueAt: sql`now()` })
          .where(and(own, eq(enquiries.status, "new"), isNull(enquiries.overdueAt), lt(enquiries.createdAt, cutoff)))
          .returning();
      },
    },
    suppressions: {
      async add(email: string): Promise<void> {
        await db
          .insert(emailSuppressions)
          .values({ tenantId, email: email.toLowerCase() })
          .onConflictDoNothing();
      },
      async has(email: string): Promise<boolean> {
        const rows = await db
          .select({ e: emailSuppressions.email })
          .from(emailSuppressions)
          .where(and(eq(emailSuppressions.tenantId, tenantId), eq(emailSuppressions.email, email.toLowerCase())));
        return rows.length > 0;
      },
    },
  };
}

export type TenantRepos = ReturnType<typeof tenantRepos>;

/** Runs `fn` in one transaction scoped to `tenantId`, with repositories bound to that tenant. */
export function inTenant<T>(client: PgClient, tenantId: string, fn: (repos: TenantRepos) => Promise<T>): Promise<T> {
  return withTenant(client, tenantId, (c) => fn(tenantRepos(toDb(c), tenantId)));
}

/** Unauthenticated entry point: resolves a public site key to its tenant and site. */
export async function findSiteKey(client: PgClient, key: string): Promise<{ tenantId: string; siteId: string } | undefined> {
  const [row] = await toDb(client)
    .select({ tenantId: siteKeys.tenantId, siteId: siteKeys.siteId })
    .from(siteKeys)
    .where(eq(siteKeys.key, key));
  return row;
}

/** Cron entry point: tenants with `new` leads older than `cutoff` (ids only, via a SECURITY DEFINER function). */
export async function tenantsWithOverdue(client: PgClient, cutoff: Date): Promise<string[]> {
  const res = await client.query<{ id: string }>("SELECT pulse_tenants_with_overdue($1) AS id", [cutoff.toISOString()]);
  return res.rows.map((r) => r.id);
}
