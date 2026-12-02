/**
 * Repositories. Tenant-owned data is reached only through `inTenant()`, which opens a withTenant()
 * transaction and hands back repositories bound to that one tenant. Every query also filters
 * `tenant_id` explicitly (D2): RLS is the backstop, not the only guard.
 */
import { and, asc, desc, eq, ilike, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { analyticsRepos } from "./analytics";
import { aiRepos } from "./ai";
import { contentRepos } from "./content";
import { siteDataRepos } from "./site-data";
import type { ModuleKeyValue } from "./billing";
import { toDb, type Db, type PgClient } from "./client";
import { featureRepos, type FeatureKeyValue } from "./features";
import type { ENQUIRY_STATUSES} from "./schema";
import { emailSuppressions, enquiries, enquiryNotes, siteKeys, sites, subscriptions, tenants } from "./schema";
import { withTenant } from "./with-tenant";

export type TenantRow = typeof tenants.$inferSelect;
export type SiteRow = typeof sites.$inferSelect;
export type EnquiryRow = typeof enquiries.$inferSelect;
export type NewEnquiry = Omit<typeof enquiries.$inferInsert, "id" | "tenantId" | "createdAt">;
export type EnquiryNoteRow = typeof enquiryNotes.$inferSelect;
export type EnquiryStatusValue = (typeof ENQUIRY_STATUSES)[number];
export type SiteWithKeys = SiteRow & { keys: string[] };

/** Statuses that still need work. Their value counts toward the open pipeline. */
export const OPEN_STATUSES: EnquiryStatusValue[] = ["new", "contacted", "quoted"];

/** Same rule as the follow-up cron: a `new` lead older than this is overdue. */
export const OVERDUE_AFTER_MS = 24 * 3600_000;

export interface EnquiryListOptions {
  statuses?: EnquiryStatusValue[];
  /** Free text over name, email, phone, suburb and project. */
  q?: string;
  /** Keyset cursor: rows strictly older than this (createdAt, id) pair. */
  before?: { createdAt: Date; id: string };
  limit?: number;
}

export interface EnquiryPatch {
  status?: EnquiryStatusValue;
  /** Whole dollars, or null to clear. */
  value?: number | null;
}

export interface EnquirySummary {
  newCount: number;
  overdueCount: number;
  openCount: number;
  /** Sum over open leads of the business's value, or the ballpark midpoint when no value is set. */
  pipelineValue: number;
}

const likeEscape = (v: string) => v.replace(/[\\%_]/g, (m) => `\\${m}`);

export function tenantRepos(db: Db, tenantId: string) {
  const own = eq(enquiries.tenantId, tenantId);
  return {
    ...featureRepos(db, tenantId),
    tenantId,
    analytics: analyticsRepos(db, tenantId),
    content: contentRepos(db, tenantId),
    siteData: siteDataRepos(db, tenantId),
    ai: aiRepos(db, tenantId),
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
      /** Every site of this tenant with its public site keys (site_keys has no RLS, so it is filtered here). */
      async list(): Promise<SiteWithKeys[]> {
        const rows = await db.select().from(sites).where(eq(sites.tenantId, tenantId)).orderBy(asc(sites.createdAt));
        const keys = await db
          .select({ key: siteKeys.key, siteId: siteKeys.siteId })
          .from(siteKeys)
          .where(eq(siteKeys.tenantId, tenantId))
          .orderBy(asc(siteKeys.createdAt));
        return rows.map((s) => ({ ...s, keys: keys.filter((k) => k.siteId === s.id).map((k) => k.key) }));
      },
      /** Replaces the site's enquiry form config. Validate it (SiteFormConfig) before calling. */
      async updateFormConfig(siteId: string, formConfig: unknown): Promise<SiteRow | undefined> {
        const [row] = await db
          .update(sites)
          .set({ formConfig })
          .where(and(eq(sites.tenantId, tenantId), eq(sites.id, siteId)))
          .returning();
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
      /** Newest first, keyset-paginated on (created_at, id). */
      async list(opts: EnquiryListOptions = {}): Promise<EnquiryRow[]> {
        const where: SQL[] = [own];
        if (opts.statuses?.length) where.push(inArray(enquiries.status, opts.statuses));
        const q = opts.q?.trim();
        if (q) {
          const p = `%${likeEscape(q)}%`;
          where.push(
            or(
              ilike(enquiries.name, p),
              ilike(enquiries.email, p),
              ilike(enquiries.phone, p),
              ilike(enquiries.suburb, p),
              ilike(enquiries.projectLabel, p),
            )!,
          );
        }
        if (opts.before) {
          const { createdAt, id } = opts.before;
          where.push(sql`(${enquiries.createdAt}, ${enquiries.id}) < (${createdAt.toISOString()}::timestamptz, ${id}::uuid)`);
        }
        return db
          .select()
          .from(enquiries)
          .where(and(...where))
          .orderBy(desc(enquiries.createdAt), desc(enquiries.id))
          .limit(Math.max(1, Math.min(opts.limit ?? 50, 200)));
      },
      /** Dashboard update. Leaving `new` stamps contacted_at once. Returns undefined if the lead is not this tenant's. */
      async update(id: string, patch: EnquiryPatch): Promise<EnquiryRow | undefined> {
        const set: Record<string, unknown> = {};
        if (patch.status) {
          set.status = patch.status;
          // A sales pitch was not answered: marking one must not count as a reply.
          if (patch.status !== "new" && patch.status !== "sales") set.contactedAt = sql`coalesce(${enquiries.contactedAt}, now())`;
        }
        if (patch.value !== undefined) set.value = patch.value;
        if (Object.keys(set).length === 0) return this.get(id);
        const [row] = await db
          .update(enquiries)
          .set(set)
          .where(and(own, eq(enquiries.id, id)))
          .returning();
        return row;
      },
      async summary(now: Date = new Date()): Promise<EnquirySummary> {
        const cutoff = new Date(now.getTime() - OVERDUE_AFTER_MS).toISOString();
        const open = sql.join(
          OPEN_STATUSES.map((s) => sql`${s}`),
          sql`, `,
        );
        const [row] = await db
          .select({
            newCount: sql<number>`count(*) filter (where ${enquiries.status} = 'new')::int`,
            overdueCount: sql<number>`count(*) filter (where ${enquiries.status} = 'new' and ${enquiries.createdAt} < ${cutoff}::timestamptz)::int`,
            openCount: sql<number>`count(*) filter (where ${enquiries.status} in (${open}))::int`,
            pipelineValue: sql<number>`coalesce(sum(coalesce(${enquiries.value}, (${enquiries.estimateMin} + ${enquiries.estimateMax}) / 2)) filter (where ${enquiries.status} in (${open})), 0)::bigint`,
          })
          .from(enquiries)
          .where(own);
        return { newCount: row!.newCount, overdueCount: row!.overdueCount, openCount: row!.openCount, pipelineValue: Number(row!.pipelineValue) };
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
    notes: {
      async list(enquiryId: string): Promise<EnquiryNoteRow[]> {
        return db
          .select()
          .from(enquiryNotes)
          .where(and(eq(enquiryNotes.tenantId, tenantId), eq(enquiryNotes.enquiryId, enquiryId)))
          .orderBy(asc(enquiryNotes.createdAt));
      },
      /** Returns undefined when the lead is not this tenant's. */
      async add(enquiryId: string, authorId: string, body: string): Promise<EnquiryNoteRow | undefined> {
        const [lead] = await db
          .select({ id: enquiries.id })
          .from(enquiries)
          .where(and(own, eq(enquiries.id, enquiryId)));
        if (!lead) return undefined;
        const [row] = await db.insert(enquiryNotes).values({ tenantId, enquiryId, authorId, body }).returning();
        return row;
      },
    },
    billing: {
      /** The tenant's Stripe customer id, if it has ever started a checkout. */
      async customerId(): Promise<string | null> {
        const [row] = await db.select({ id: subscriptions.stripeCustomerId }).from(subscriptions).where(eq(subscriptions.tenantId, tenantId));
        return row?.id ?? null;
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

/**
 * Unauthenticated entry point: resolves a public site key to its tenant and site, with the modules the tenant's
 * plan allows (one query, via a SECURITY DEFINER function, D19 and D33).
 */
export async function findSiteKey(client: PgClient, key: string): Promise<{ tenantId: string; siteId: string; modules: ModuleKeyValue[] } | undefined> {
  const { rows } = await client.query<{ tenant_id: string; site_id: string; modules: ModuleKeyValue[] }>("SELECT * FROM pulse_site_for_key($1)", [key]);
  const r = rows[0];
  return r ? { tenantId: r.tenant_id, siteId: r.site_id, modules: r.modules } : undefined;
}

/**
 * Like findSiteKey, plus the features the operator switched on for the tenant (Phase 1 prototype). One query.
 */
export async function findSiteAccess(
  client: PgClient,
  key: string,
): Promise<{ tenantId: string; siteId: string; modules: ModuleKeyValue[]; features: FeatureKeyValue[] } | undefined> {
  const { rows } = await client.query<{ tenant_id: string; site_id: string; modules: ModuleKeyValue[]; features: FeatureKeyValue[] }>(
    "SELECT * FROM pulse_site_access($1)",
    [key],
  );
  const r = rows[0];
  return r ? { tenantId: r.tenant_id, siteId: r.site_id, modules: r.modules, features: r.features } : undefined;
}

/** Dashboard entry point: the tenant linked to a verified Clerk org id (via a SECURITY DEFINER function, ids only). */
export async function findTenantByClerkOrg(client: PgClient, orgId: string): Promise<string | undefined> {
  const res = await client.query<{ id: string | null }>("SELECT pulse_tenant_for_clerk_org($1) AS id", [orgId]);
  return res.rows[0]?.id ?? undefined;
}

/** Cron entry point: tenants with `new` leads older than `cutoff` (ids only, via a SECURITY DEFINER function). */
export async function tenantsWithOverdue(client: PgClient, cutoff: Date): Promise<string[]> {
  const res = await client.query<{ id: string }>("SELECT pulse_tenants_with_overdue($1) AS id", [cutoff.toISOString()]);
  return res.rows.map((r) => r.id);
}
