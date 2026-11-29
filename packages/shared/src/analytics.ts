/**
 * Website analytics contract (D37). Routes under /v1/dashboard/analytics, gated on the `analytics` module.
 * Pulse stores daily totals pulled from the business's analytics provider; it never tracks visitors itself.
 */
import { z } from "zod";

export const ANALYTICS_PROVIDERS = ["ga4", "cloudflare"] as const;
export const AnalyticsProvider = z.enum(ANALYTICS_PROVIDERS);
export type AnalyticsProvider = z.infer<typeof AnalyticsProvider>;

export const ANALYTICS_PROVIDER_LABELS: Record<AnalyticsProvider, string> = { ga4: "Google Analytics", cloudflare: "Cloudflare Web Analytics" };

/** Time zones a website's "day" can follow. */
export const ANALYTICS_TIMEZONES = [
  "Australia/Brisbane",
  "Australia/Sydney",
  "Australia/Melbourne",
  "Australia/Hobart",
  "Australia/Adelaide",
  "Australia/Darwin",
  "Australia/Perth",
  "Pacific/Auckland",
  "UTC",
] as const;

export const ANALYTICS_RANGES = [7, 30, 90] as const;

/** Why the last sync failed, as a code the dashboard turns into plain words. */
export const ANALYTICS_ERRORS = ["not_configured", "forbidden", "not_found", "rate_limited", "provider_error"] as const;
export const AnalyticsErrorCode = z.enum(ANALYTICS_ERRORS);
export type AnalyticsErrorCode = z.infer<typeof AnalyticsErrorCode>;

export const AnalyticsSource = z.object({
  id: z.string().uuid(),
  provider: AnalyticsProvider,
  /** GA4 property id or Cloudflare site tag. */
  externalId: z.string(),
  label: z.string(),
  timezone: z.string(),
  /** Newest day stored (YYYY-MM-DD). Null until the first sync. */
  lastSyncedDate: z.string().nullable(),
  error: AnalyticsErrorCode.nullable(),
});
export type AnalyticsSource = z.infer<typeof AnalyticsSource>;

/** POST /v1/dashboard/analytics/sources (org admins). */
export const AnalyticsSourceCreate = z
  .object({
    provider: AnalyticsProvider,
    externalId: z.string().trim().min(1).max(64),
    label: z.string().trim().min(1).max(100),
    timezone: z.enum(ANALYTICS_TIMEZONES).default("Australia/Brisbane"),
  })
  .superRefine((v, ctx) => {
    const ok = v.provider === "ga4" ? /^\d{5,15}$/.test(v.externalId) : /^[a-f0-9]{32}$/.test(v.externalId);
    if (!ok)
      ctx.addIssue({
        code: "custom",
        path: ["externalId"],
        message: v.provider === "ga4" ? "Enter the property ID: numbers only, for example 123456789." : "Enter the site tag: 32 letters and numbers.",
      });
  });
export type AnalyticsSourceCreate = z.input<typeof AnalyticsSourceCreate>;

/** GET /v1/dashboard/analytics */
export const AnalyticsOverview = z.object({
  sources: z.array(AnalyticsSource),
  /** How many websites the plan allows (soft limit shared with `sites`). */
  maxSources: z.number().int(),
  /** Which providers this Pulse server can read from. A provider that is off cannot be connected yet. */
  providers: z.object({
    ga4: z.object({
      enabled: z.boolean(),
      /** The address the business adds as a Viewer on its GA4 property. Null while GA4 is off. */
      serviceAccountEmail: z.string().nullable(),
    }),
    cloudflare: z.object({ enabled: z.boolean() }),
  }),
});
export type AnalyticsOverview = z.infer<typeof AnalyticsOverview>;

export const AnalyticsTopItem = z.object({ label: z.string(), value: z.number().int() });
export type AnalyticsTopItem = z.infer<typeof AnalyticsTopItem>;

/** GET /v1/dashboard/analytics/sources/:id/report?days=30 */
export const AnalyticsReportQuery = z.object({ days: z.coerce.number().int().refine((d) => (ANALYTICS_RANGES as readonly number[]).includes(d), "Choose 7, 30 or 90 days.").default(30) });

export const AnalyticsReport = z.object({
  source: AnalyticsSource,
  days: z.number().int(),
  /** First and last day of the range (YYYY-MM-DD), in the source's time zone. The last day is yesterday. */
  from: z.string(),
  to: z.string(),
  totals: z.object({ visitors: z.number().int(), pageviews: z.number().int() }),
  /** The same number of days immediately before `from`, for "up or down". Null unless all of those days are stored. */
  previous: z.object({ visitors: z.number().int(), pageviews: z.number().int() }).nullable(),
  /** Every day of the range, oldest first. `synced` is false for a day not pulled yet (shown as a gap, not as zero). */
  series: z.array(z.object({ date: z.string(), visitors: z.number().int(), pageviews: z.number().int(), synced: z.boolean() })),
  top: z.object({ pages: z.array(AnalyticsTopItem), referrers: z.array(AnalyticsTopItem), devices: z.array(AnalyticsTopItem), countries: z.array(AnalyticsTopItem) }),
});
export type AnalyticsReport = z.infer<typeof AnalyticsReport>;
