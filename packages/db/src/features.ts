/**
 * Phase 1 prototype repositories: per-client feature toggles and settings, reply drafts, attribution, monthly
 * reports, the consent log and SMS. Tenant-owned data is only reached through `inTenant()` (these are spread
 * into `tenantRepos`); every query also filters `tenant_id` explicitly (D2).
 */
import { and, desc, eq, gte, lt, ne, sql } from "drizzle-orm";
import type { Db, PgClient } from "./client";
import { OperatorError } from "./operator";
import type { FEATURE_KEYS, REPLY_DRAFT_STATUSES, SMS_STATUSES } from "./schema";
import { consentLog, enquiries, enquiryAttribution, monthlyReports, replyDrafts, smsMessages, smsOptOuts, tenantSettings } from "./schema";

export type FeatureKeyValue = (typeof FEATURE_KEYS)[number];
export type TenantSettingsRow = typeof tenantSettings.$inferSelect;
export type ReplyDraftRow = typeof replyDrafts.$inferSelect;
export type ReplyDraftStatus = (typeof REPLY_DRAFT_STATUSES)[number];
export type AttributionRow = typeof enquiryAttribution.$inferSelect;
export type NewAttribution = Omit<typeof enquiryAttribution.$inferInsert, "tenantId" | "createdAt">;
export type MonthlyReportRow = typeof monthlyReports.$inferSelect;
export type ConsentLogRow = typeof consentLog.$inferSelect;
export type SmsMessageRow = typeof smsMessages.$inferSelect;
export type SmsStatus = (typeof SMS_STATUSES)[number];

export interface ResponseClock {
  /** Enquiries in the window that have had a first reply. */
  repliedCount: number;
  /** Still `new` (no reply yet). */
  waitingCount: number;
  /** Seconds from enquiry to first reply, averaged over the replied ones. Null when none. */
  averageSeconds: number | null;
  medianSeconds: number | null;
  /** Created time of the oldest enquiry still waiting. */
  oldestWaitingAt: Date | null;
}

export interface SourceStat {
  source: string;
  medium: string;
  enquiries: number;
  won: number;
  /** Whole dollars over won jobs with a value. */
  wonValue: number;
}

export interface PeriodStats {
  enquiries: number;
  won: number;
  wonValue: number;
  lost: number;
  clock: ResponseClock;
  sources: SourceStat[];
}

const num = (v: unknown) => (v == null ? null : Number(v));

export function featureRepos(db: Db, tenantId: string) {
  /** Reply times over enquiries created in [from, to). */
  async function clock(from: Date, to: Date): Promise<ResponseClock> {
    const [row] = await db
      .select({
        replied: sql<number>`count(*) filter (where ${enquiries.contactedAt} is not null)::int`,
        waiting: sql<number>`count(*) filter (where ${enquiries.status} = 'new')::int`,
        avg: sql<string | null>`avg(extract(epoch from (${enquiries.contactedAt} - ${enquiries.createdAt}))) filter (where ${enquiries.contactedAt} is not null)`,
        median: sql<string | null>`percentile_cont(0.5) within group (order by extract(epoch from (${enquiries.contactedAt} - ${enquiries.createdAt}))) filter (where ${enquiries.contactedAt} is not null)`,
        oldest: sql<Date | null>`min(${enquiries.createdAt}) filter (where ${enquiries.status} = 'new')`,
      })
      .from(enquiries)
      .where(and(eq(enquiries.tenantId, tenantId), ne(enquiries.status, "sales"), gte(enquiries.createdAt, from), lt(enquiries.createdAt, to)));
    const avg = num(row?.avg);
    const median = num(row?.median);
    return {
      repliedCount: row?.replied ?? 0,
      waitingCount: row?.waiting ?? 0,
      averageSeconds: avg == null ? null : Math.round(avg),
      medianSeconds: median == null ? null : Math.round(median),
      oldestWaitingAt: row?.oldest ? new Date(row.oldest) : null,
    };
  }

  /** Enquiries created in [from, to) by source. Enquiries without an attribution row count as "unknown". */
  async function sources(from: Date, to: Date): Promise<SourceStat[]> {
    const src = sql<string>`coalesce(${enquiryAttribution.source}, 'unknown')`;
    const med = sql<string>`coalesce(${enquiryAttribution.medium}, 'none')`;
    const rows = await db
      .select({
        source: src,
        medium: med,
        enquiries: sql<number>`count(*)::int`,
        won: sql<number>`count(*) filter (where ${enquiries.status} = 'won')::int`,
        wonValue: sql<string>`coalesce(sum(${enquiries.value}) filter (where ${enquiries.status} = 'won'), 0)`,
      })
      .from(enquiries)
      .leftJoin(enquiryAttribution, and(eq(enquiryAttribution.tenantId, enquiries.tenantId), eq(enquiryAttribution.enquiryId, enquiries.id)))
      .where(and(eq(enquiries.tenantId, tenantId), ne(enquiries.status, "sales"), gte(enquiries.createdAt, from), lt(enquiries.createdAt, to)))
      .groupBy(src, med)
      .orderBy(sql`count(*) desc`, src);
    return rows.map((r) => ({ source: r.source, medium: r.medium, enquiries: r.enquiries, won: r.won, wonValue: Number(r.wonValue) }));
  }

  return {
    settings: {
      /** The tenant's settings row, with the Resend key still encrypted. Undefined when the operator never saved any. */
      async get(): Promise<TenantSettingsRow | undefined> {
        const [row] = await db.select().from(tenantSettings).where(eq(tenantSettings.tenantId, tenantId));
        return row;
      },
    },

    drafts: {
      async forEnquiry(enquiryId: string): Promise<ReplyDraftRow | undefined> {
        const [row] = await db
          .select()
          .from(replyDrafts)
          .where(and(eq(replyDrafts.tenantId, tenantId), eq(replyDrafts.enquiryId, enquiryId)));
        return row;
      },
      /** One draft per enquiry: a second create for the same enquiry is a no-op and returns undefined. */
      async create(input: { enquiryId: string; subject: string; body: string; source: "ai" | "template"; model: string | null }): Promise<ReplyDraftRow | undefined> {
        const [row] = await db
          .insert(replyDrafts)
          .values({ ...input, tenantId })
          .onConflictDoNothing()
          .returning();
        return row;
      },
      /** AI-written drafts made since `since` (the daily cap). */
      async countAiSince(since: Date): Promise<number> {
        const [row] = await db
          .select({ n: sql<number>`count(*)::int` })
          .from(replyDrafts)
          .where(and(eq(replyDrafts.tenantId, tenantId), eq(replyDrafts.source, "ai"), gte(replyDrafts.createdAt, since)));
        return row?.n ?? 0;
      },
      /** Moves a pending draft to `sent` (with the text that went out) or `discarded`. Returns undefined if it was not pending. */
      async resolve(id: string, to: "sent" | "discarded", by: string, text?: { subject: string; body: string }): Promise<ReplyDraftRow | undefined> {
        const [row] = await db
          .update(replyDrafts)
          .set({ status: to, ...(to === "sent" ? { sentAt: sql`now()`, sentBy: by } : {}), ...(text ?? {}) })
          .where(and(eq(replyDrafts.tenantId, tenantId), eq(replyDrafts.id, id), eq(replyDrafts.status, "pending")))
          .returning();
        return row;
      },
    },

    /** Stamps the first reply (the response clock) and moves a `new` lead to `contacted`. Idempotent. */
    firstReply: {
      async stamp(enquiryId: string): Promise<void> {
        await db
          .update(enquiries)
          .set({ contactedAt: sql`coalesce(${enquiries.contactedAt}, now())`, status: sql`case when ${enquiries.status} = 'new' then 'contacted' else ${enquiries.status} end` })
          .where(and(eq(enquiries.tenantId, tenantId), eq(enquiries.id, enquiryId)));
      },
    },

    clock: { summary: clock },

    attribution: {
      async get(enquiryId: string): Promise<AttributionRow | undefined> {
        const [row] = await db
          .select()
          .from(enquiryAttribution)
          .where(and(eq(enquiryAttribution.tenantId, tenantId), eq(enquiryAttribution.enquiryId, enquiryId)));
        return row;
      },
      /** Once per enquiry. Returns false when it was already recorded. */
      async record(input: NewAttribution): Promise<boolean> {
        const rows = await db
          .insert(enquiryAttribution)
          .values({ ...input, tenantId })
          .onConflictDoNothing()
          .returning({ id: enquiryAttribution.enquiryId });
        return rows.length === 1;
      },
      sources,
    },

    reports: {
      async stats(from: Date, to: Date): Promise<PeriodStats> {
        const [row] = await db
          .select({
            total: sql<number>`count(*)::int`,
            won: sql<number>`count(*) filter (where ${enquiries.status} = 'won')::int`,
            lost: sql<number>`count(*) filter (where ${enquiries.status} = 'lost')::int`,
            wonValue: sql<string>`coalesce(sum(${enquiries.value}) filter (where ${enquiries.status} = 'won'), 0)`,
          })
          .from(enquiries)
          .where(and(eq(enquiries.tenantId, tenantId), ne(enquiries.status, "sales"), gte(enquiries.createdAt, from), lt(enquiries.createdAt, to)));
        return {
          enquiries: row?.total ?? 0,
          won: row?.won ?? 0,
          lost: row?.lost ?? 0,
          wonValue: Number(row?.wonValue ?? 0),
          clock: await clock(from, to),
          sources: await sources(from, to),
        };
      },
      /** Logs a report. A second scheduled report for the same month returns undefined (already sent). */
      async log(period: string, kind: "scheduled" | "manual", stats: PeriodStats): Promise<MonthlyReportRow | undefined> {
        const [row] = await db.insert(monthlyReports).values({ tenantId, period, kind, stats }).onConflictDoNothing().returning();
        return row;
      },
      async list(limit = 12): Promise<MonthlyReportRow[]> {
        return db.select().from(monthlyReports).where(eq(monthlyReports.tenantId, tenantId)).orderBy(desc(monthlyReports.createdAt)).limit(limit);
      },
    },

    consent: {
      async log(input: { siteId: string; cookies: boolean; tracking: boolean; action: "necessary" | "custom" | "all"; bannerVersion: number }): Promise<ConsentLogRow> {
        const [row] = await db
          .insert(consentLog)
          .values({ ...input, tenantId })
          .returning();
        return row!;
      },
      /** Choices logged for this tenant since `since`. Used to cap how fast the public endpoint can fill the log. */
      async countSince(since: Date): Promise<number> {
        const [row] = await db
          .select({ n: sql<number>`count(*)::int` })
          .from(consentLog)
          .where(and(eq(consentLog.tenantId, tenantId), gte(consentLog.createdAt, since)));
        return row?.n ?? 0;
      },
      async recent(limit = 50): Promise<ConsentLogRow[]> {
        return db.select().from(consentLog).where(eq(consentLog.tenantId, tenantId)).orderBy(desc(consentLog.createdAt)).limit(limit);
      },
    },

    sms: {
      async log(input: { toNumber: string; body: string; enquiryId?: string | null; status: SmsStatus; provider?: string | null; error?: string | null }): Promise<SmsMessageRow> {
        const [row] = await db
          .insert(smsMessages)
          .values({ tenantId, toNumber: input.toNumber, body: input.body, enquiryId: input.enquiryId ?? null, status: input.status, provider: input.provider ?? null, error: input.error ?? null })
          .returning();
        return row!;
      },
      async get(id: string): Promise<SmsMessageRow | undefined> {
        const [row] = await db
          .select()
          .from(smsMessages)
          .where(and(eq(smsMessages.tenantId, tenantId), eq(smsMessages.id, id)));
        return row;
      },
      /** Claims a queued message for sending or records the outcome. Only moves forward from `queued`. */
      async finish(id: string, outcome: { status: "sent"; providerMessageId: string | null } | { status: "failed" | "blocked"; error: string }): Promise<SmsMessageRow | undefined> {
        const [row] = await db
          .update(smsMessages)
          .set(outcome.status === "sent" ? { status: "sent", providerMessageId: outcome.providerMessageId, sentAt: sql`now()` } : { status: outcome.status, error: outcome.error })
          .where(and(eq(smsMessages.tenantId, tenantId), eq(smsMessages.id, id), eq(smsMessages.status, "queued")))
          .returning();
        return row;
      },
      async list(limit = 50): Promise<SmsMessageRow[]> {
        return db.select().from(smsMessages).where(eq(smsMessages.tenantId, tenantId)).orderBy(desc(smsMessages.createdAt)).limit(limit);
      },
      async optOut(phone: string): Promise<void> {
        await db.insert(smsOptOuts).values({ tenantId, phone }).onConflictDoNothing();
      },
      async optIn(phone: string): Promise<void> {
        await db.delete(smsOptOuts).where(and(eq(smsOptOuts.tenantId, tenantId), eq(smsOptOuts.phone, phone)));
      },
      async isOptedOut(phone: string): Promise<boolean> {
        const rows = await db
          .select({ p: smsOptOuts.phone })
          .from(smsOptOuts)
          .where(and(eq(smsOptOuts.tenantId, tenantId), eq(smsOptOuts.phone, phone)));
        return rows.length > 0;
      },
    },
  };
}

// ---------- Entry points outside a tenant scope (SECURITY DEFINER functions, migration 0017) ----------

/** Features the operator switched on for a tenant. */
export async function tenantFeatures(client: PgClient, tenantId: string): Promise<FeatureKeyValue[]> {
  const { rows } = await client.query<{ f: FeatureKeyValue[] }>("SELECT pulse_tenant_features($1) AS f", [tenantId]);
  return rows[0]?.f ?? [];
}

/** Monthly report cron: tenants with attribution on that have no scheduled report for `period` (YYYY-MM) yet. */
export async function tenantsDueReport(client: PgClient, period: string, max = 10): Promise<string[]> {
  const { rows } = await client.query<{ id: string }>("SELECT pulse_tenants_due_report($1, $2) AS id", [period, max]);
  return rows.map((r) => r.id);
}

/** Retention: deletes consent-log rows older than `cutoff` across tenants. */
export async function purgeConsentLog(client: PgClient, cutoff: Date): Promise<number> {
  const { rows } = await client.query<{ n: number }>("SELECT pulse_purge_consent_log($1) AS n", [cutoff.toISOString()]);
  return rows[0]?.n ?? 0;
}

/** An inbound STOP (optOut) or START reply: applies to every business that has texted the number. Returns how many. */
export async function smsInbound(client: PgClient, phone: string, optOut: boolean): Promise<number> {
  const { rows } = await client.query<{ n: number }>("SELECT pulse_sms_inbound($1, $2) AS n", [phone, optOut]);
  return rows[0]?.n ?? 0;
}

export const FEATURE_ERRORS = ["unknown_feature", "tenant_not_found", "invalid_key_action", "invalid_key_ciphertext"] as const;
export type FeatureErrorCode = (typeof FEATURE_ERRORS)[number];
export class FeatureError extends Error {
  constructor(public code: FeatureErrorCode) {
    super(code);
    this.name = "FeatureError";
  }
}

async function run<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    const msg = (e as { message?: string }).message ?? "";
    if (msg === "tenant_not_found") throw new OperatorError("tenant_not_found");
    if ((FEATURE_ERRORS as readonly string[]).includes(msg)) throw new FeatureError(msg as FeatureErrorCode);
    throw e;
  }
}

export interface OperatorTenantSettings {
  fromEmail: string | null;
  aiModel: string | null;
  resendKeySet: boolean;
  resendKeyUpdatedAt: Date | null;
  features: FeatureKeyValue[];
}

export type ResendKeyChange = { action: "keep" } | { action: "clear" } | { action: "set"; ciphertext: string };

/** Operator view of one client's toggles and settings. `actor` is the verified operator's Clerk user id. */
export function operatorFeatureRepo(client: PgClient, actor: string) {
  return {
    /** Undefined when the tenant does not exist. The Resend key is never read here: only whether one is saved. */
    async settings(tenantId: string): Promise<OperatorTenantSettings | undefined> {
      const { rows } = await client.query<Record<string, unknown>>("SELECT * FROM pulse_op_tenant_settings($1)", [tenantId]);
      const r = rows[0];
      if (!r) return undefined;
      return {
        fromEmail: (r.from_email as string | null) ?? null,
        aiModel: (r.ai_model as string | null) ?? null,
        resendKeySet: r.resend_key_set === true,
        resendKeyUpdatedAt: (r.resend_key_updated_at as Date | null) ?? null,
        features: r.features as FeatureKeyValue[],
      };
    },
    /** Audits an operator's "send the monthly report now". */
    async logReport(tenantId: string, period: string): Promise<void> {
      await run(client.query("SELECT pulse_op_log_report($1, $2, $3)", [actor, tenantId, period]));
    },
    async setFeature(tenantId: string, feature: string, enabled: boolean): Promise<void> {
      await run(client.query("SELECT pulse_op_set_feature($1, $2, $3, $4)", [actor, tenantId, feature, enabled]));
    },
    async saveSettings(tenantId: string, s: { fromEmail: string | null; aiModel: string | null; resendKey: ResendKeyChange }): Promise<void> {
      await run(
        client.query("SELECT pulse_op_set_tenant_settings($1, $2, $3, $4, $5, $6)", [
          actor,
          tenantId,
          s.fromEmail,
          s.aiModel,
          s.resendKey.action,
          s.resendKey.action === "set" ? s.resendKey.ciphertext : null,
        ]),
      );
    },
  };
}
