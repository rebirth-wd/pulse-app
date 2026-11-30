---
paths:
  - "apps/api/src/modules/tenant-features/**"
  - "apps/api/src/modules/instant-response/**"
  - "apps/api/src/modules/attribution/**"
  - "apps/api/src/modules/consent/**"
  - "apps/api/src/modules/sms/**"
  - "apps/api/src/lib/features.ts"
  - "apps/api/src/lib/secrets.ts"
  - "apps/api/src/lib/tenant-email.ts"
  - "apps/api/src/lib/sms.ts"
  - "apps/api/src/test/features.ts"
  - "packages/shared/src/features.ts"
  - "packages/db/src/features*"
  - "packages/widget/src/consent*"
  - "apps/dashboard/src/features/toggled.ts"
  - "apps/dashboard/src/features/tenant-features/**"
  - "apps/dashboard/src/features/instant-response/**"
  - "apps/dashboard/src/features/attribution/**"
  - "apps/api/e2e/phase1.spec.ts"
---

# Per-client features (Phase 1 prototype, P1-P50 in DECISIONS.md)

- Feature keys: `instant-response`, `consent-banner`, `attribution`, `sms` (`packages/shared/src/features.ts`). Every one is off for every tenant until the operator switches it on (operator console, "Features" on a business row). No plan includes a feature.
- Stored in `entitlement_overrides` beside module overrides; written only by `pulse_op_set_feature` (audited). Read as `c.var.entitlements().features`, `site.features` and `DashboardMe.features`.
- Off means nothing runs and nothing shows. API: guard `/dashboard/*` routes with `requireFeature("<key>")` (404 `feature_off`) and check `job.features` in queue subscribers. SPA: add entries to `apps/dashboard/src/features/toggled.ts`, never to `registry.ts`; use `useFeature`. A new feature needs both, plus an E2E check that off shows and fetches nothing.
- Modules react to an enquiry through `on: { "enquiry.created" }` in their `PulseModule` (idempotent, the queue retries). The event is only sent for a tenant with at least one feature on.
- Per-client Resend key: encrypted by `apps/api/src/lib/secrets.ts` (AES-256-GCM, secret `SETTINGS_ENCRYPTION_KEY`, tenant id as AAD). Never log it, never return it or its ciphertext, never put it in `operator_audit`. Send through `tenantSender()` in `lib/tenant-email.ts`.
- AI (`replyProvider()` in `lib/ai.ts`, D50): output is only ever stored as a `pending` draft. The one path that emails a draft is the `/send` route a signed-in person calls. Never add a job that sends AI text.
- SMS (`lib/sms.ts`): provider-agnostic; unset `SMS_PROVIDER` means "Not configured" and the toggle is refused. Only the `mock` provider is tested.
- Consent: `<pulse-consent>` in `packages/widget`. With the banner on, the widget stores nothing optional before a choice, and the API drops pages viewed unless tracking was allowed. The banner config is edge-cached for 5 minutes.
- With instant response on, the lead drawer shows its suggested-reply panel and hides the plan's "Draft a reply with AI" button (D50): one reply writer at a time.
- Tests: Resend, OpenRouter and SMS are a fake behind `fetch` in Vitest (`apps/api/src/test/features.ts`) and `e2e/mock-services.mjs` in E2E. `pnpm --filter @rebirth-wd/api demo` opens the stack for a person to click through (`docs/PROTOTYPE-TEST-GUIDE.md`).
