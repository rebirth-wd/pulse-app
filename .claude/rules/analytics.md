---
paths:
  - "apps/api/src/modules/analytics/**"
  - "packages/db/src/analytics*"
  - "packages/shared/src/analytics.ts"
  - "apps/dashboard/src/features/analytics/**"
  - "apps/api/e2e/analytics.spec.ts"
---

# Analytics (D37)

- `apps/api/src/modules/analytics/`: `providers/` (one file per analytics service, all behind `AnalyticsProviderClient.fetchDay`), `service.ts` (`syncSource`, `daysToSync`), `jobs.ts` (cron), `routes.ts`. A new provider is one file plus a line in `providerFor`/`providerStatus`, the `ANALYTICS_PROVIDERS` lists in `packages/shared` and `packages/db`, and the provider check constraint.
- A provider is on only when its credentials exist: secret `GA4_SERVICE_ACCOUNT_JSON` (whole service-account key file), or secret `CF_ANALYTICS_API_TOKEN` (Account Analytics: Read) plus var `CF_ANALYTICS_ACCOUNT_ID`. The deploy workflow copies the two secrets from repo secrets of the same names when present.
- Stored days form one unbroken range per source (`oldest_synced_date`..`last_synced_date`). Keep it that way: the report marks days outside it as "not collected", never as zero.
- Only codes from `AnalyticsErrorCode` are stored in `last_error`; never a vendor message. The cron skips a failed source for 6 hours (`pulse_analytics_due`).
- Tests never call Google or Cloudflare: API tests stub `fetch`; E2E seeds `analytics_daily` and runs with no provider configured.
- Pulse never tracks visitors itself (D9). Do not add a beacon or per-visitor rows.
