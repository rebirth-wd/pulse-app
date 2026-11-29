/**
 * Website analytics (D37): which providers this deployment can read, and the sync that copies daily totals
 * from a provider into Postgres. Pulse never tracks visitors itself (D9); it reads what the business already has.
 */
import { ANALYTICS_HISTORY_DAYS, inTenant, type AnalyticsSourceRow, type AnalyticsValue, type PgClient } from "@rebirth-wd/db";
import { AnalyticsErrorCode, type AnalyticsOverview, type AnalyticsProvider, type AnalyticsSource } from "@rebirth-wd/shared";
import type { Bindings } from "../../types";
import { addDays, todayIn } from "./dates";
import { cloudflareProvider } from "./providers/cloudflare";
import { ga4Provider, parseServiceAccount } from "./providers/ga4";
import { ProviderError, type AnalyticsProviderClient } from "./providers/types";

/** The provider client for this deployment, or undefined while its credentials are not set. */
export function providerFor(env: Bindings, provider: AnalyticsProvider): AnalyticsProviderClient | undefined {
  if (provider === "cloudflare") return env.CF_ANALYTICS_API_TOKEN && env.CF_ANALYTICS_ACCOUNT_ID ? cloudflareProvider({ token: env.CF_ANALYTICS_API_TOKEN, accountId: env.CF_ANALYTICS_ACCOUNT_ID }) : undefined;
  const sa = parseServiceAccount(env.GA4_SERVICE_ACCOUNT_JSON);
  return sa ? ga4Provider(sa) : undefined;
}

export function providerStatus(env: Bindings): AnalyticsOverview["providers"] {
  const sa = parseServiceAccount(env.GA4_SERVICE_ACCOUNT_JSON);
  return { ga4: { enabled: !!sa, serviceAccountEmail: sa?.client_email ?? null }, cloudflare: { enabled: !!(env.CF_ANALYTICS_API_TOKEN && env.CF_ANALYTICS_ACCOUNT_ID) } };
}

export const anyProvider = (env: Bindings): boolean => {
  const p = providerStatus(env);
  return p.ga4.enabled || p.cloudflare.enabled;
};

export function toSource(s: AnalyticsSourceRow): AnalyticsSource {
  const code = AnalyticsErrorCode.safeParse(s.lastError);
  return {
    id: s.id,
    provider: s.provider,
    externalId: s.externalId,
    label: s.label,
    timezone: s.timezone,
    lastSyncedDate: s.lastSyncedDate,
    error: s.lastError ? (code.success ? code.data : "provider_error") : null,
  };
}

/**
 * The days to pull next, in order. The stored range stays one unbroken block (oldest..newest), so a failure
 * part-way never leaves a hole:
 * 1. nothing stored: yesterday;
 * 2. newer days missing: the newest stored day again (providers keep adjusting a day for a while), then forward
 *    to yesterday;
 * 3. then history, one day further back at a time, to ANALYTICS_HISTORY_DAYS before today.
 */
export function daysToSync(source: Pick<AnalyticsSourceRow, "lastSyncedDate" | "oldestSyncedDate">, today: string, max: number): string[] {
  const yesterday = addDays(today, -1);
  const out: string[] = [];
  let oldest = source.oldestSyncedDate;
  if (!source.lastSyncedDate || !oldest) {
    out.push(yesterday);
    oldest = yesterday;
  } else if (source.lastSyncedDate < yesterday) {
    for (let d = source.lastSyncedDate; d <= yesterday && out.length < max; d = addDays(d, 1)) out.push(d);
  }
  const floor = addDays(today, -ANALYTICS_HISTORY_DAYS);
  for (let d = addDays(oldest, -1); d >= floor && out.length < max; d = addDays(d, -1)) out.push(d);
  return out.slice(0, max);
}

export type SyncResult = { synced: number; error?: AnalyticsErrorCode };

/**
 * Pulls up to `maxDays` missing days for one source. Provider calls happen outside any transaction; each day is
 * stored in its own short one. A failure is recorded on the source (the cron then leaves it alone for 6 hours).
 */
export async function syncSource(client: PgClient, env: Bindings, tenantId: string, sourceId: string, maxDays: number, now = Date.now()): Promise<SyncResult> {
  const source = await inTenant(client, tenantId, (r) => r.analytics.sources.get(sourceId));
  if (!source) return { synced: 0 };
  const fail = async (code: AnalyticsErrorCode, synced: number): Promise<SyncResult> => {
    await inTenant(client, tenantId, (r) => r.analytics.sources.recordFailure(sourceId, code));
    return { synced, error: code };
  };
  const provider = providerFor(env, source.provider);
  if (!provider) return fail("not_configured", 0);
  let synced = 0;
  for (const date of daysToSync(source, todayIn(source.timezone, now), maxDays)) {
    let values: AnalyticsValue[];
    try {
      values = await provider.fetchDay(source, date);
    } catch (e) {
      if (!(e instanceof ProviderError)) console.error("analytics sync failed", e instanceof Error ? e.name : "error");
      return fail(e instanceof ProviderError ? e.code : "provider_error", synced);
    }
    await inTenant(client, tenantId, (r) => r.analytics.daily.record(sourceId, date, values));
    synced++;
  }
  return { synced };
}
