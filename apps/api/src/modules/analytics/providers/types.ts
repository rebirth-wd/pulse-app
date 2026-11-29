import type { AnalyticsValue } from "@rebirth-wd/db";
import type { AnalyticsErrorCode } from "@rebirth-wd/shared";

/** A provider failure as a code the dashboard can explain. Vendor messages never leave the Worker. */
export class ProviderError extends Error {
  constructor(readonly code: AnalyticsErrorCode) {
    super(`analytics provider: ${code}`);
  }
}

export function errorForStatus(status: number): ProviderError {
  if (status === 401 || status === 403) return new ProviderError("forbidden");
  if (status === 404 || status === 400) return new ProviderError("not_found");
  if (status === 429) return new ProviderError("rate_limited");
  return new ProviderError("provider_error");
}

/** Reads one website's numbers from one analytics service. One subrequest per day (Workers free: 50 per run). */
export interface AnalyticsProviderClient {
  /** One calendar day's totals and top lists. Throws ProviderError. */
  fetchDay(source: { externalId: string; timezone: string }, date: string): Promise<AnalyticsValue[]>;
}

/** How many pages, referrers, devices and countries are kept per day. */
export const TOP_PER_DAY = 20;

export const count = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};
