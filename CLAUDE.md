# pulse-app

Multi-tenant enquiry system: API Worker, embeddable widget, dashboard, shared packages. Cross-repo rules (budget, workflow, compliance, phases) are in the project instructions; this file covers this repo only. Phases start automatically once the previous phase's exit criteria are met; there is no confirmation gate.

Sources of truth: [DECISIONS.md](./DECISIONS.md) (approved decisions, cite by number) and [RESEARCH.md](./RESEARCH.md) (evidence). Read both before changing an approach, and record a changed decision in DECISIONS.md with the reason.

## Autonomy

Never stop to ask Alex, and never leave work waiting on a decision card. Make the call, pick the simplest reversible option, record it in [DECISIONS.md](./DECISIONS.md) and keep building. Anything that needs Alex's hands (accounts, real secrets, payment, domain verification, legal review) is built pluggable behind config and mocks and goes in a "Needs Alex" list in the final report. Budget is $0: never spend money or call a paid service live; build it switched off. When one option needs Alex and another doesn't, build the one that doesn't now.

> Status: Phase 6 built, plus plans and billing (D32-D36, D40-D42). `packages/db` (schema, RLS, repositories), `packages/shared` (v1 contract incl. dashboard and plans), `packages/widget` (`<pulse-enquiry>`), `apps/api` (widget config, enquiries, email queue, unsubscribe, follow-up cron, widget CDN, dashboard inbox + account modules, operator, billing, signup, analytics, content, ai) and `apps/dashboard` (Clerk sign-in, lead inbox, lead detail, form settings, Plan page, operator dashboard at `/operator`) are real. Billing is switched off (`BILLING_MODE: "off"`) until a Stripe account exists. Phase 1 features (instant response, consent banner, attribution, SMS backend) are live and off for every tenant until the operator switches one on: see "Per-client features" below and `docs/PROTOTYPE-DECISIONS.md`.

## Pull requests

Every change goes through a PR, and no PR waits for a person. Right after opening one, turn on auto-merge (squash; `gh pr merge --auto --squash` or the GitHub tool's auto-merge call). If GitHub refuses because `main` has no required checks for auto-merge to wait on, the thread that opened the PR stays on it and squash-merges it the moment CI is green. A red check is fixed in the same thread, then merged. Never leave a PR open for review and never ask Alex to merge. The only exception is a PR Alex names himself (none at present).

## Working alongside other threads (D43)

Several threads change this repo at once. These conventions keep them out of each other's way.

- Before opening a PR, and again whenever it reports a conflict: `git fetch origin main && git merge origin/main`, resolve keeping both changes, re-run what the merge touched, push.
- Files every thread appends to: `DECISIONS.md` (new rows), `apps/api/src/registry.ts`, `apps/dashboard/src/features/registry.ts`, the Status line above, `packages/db/migrations/meta/_journal.json`. Add your line; never reorder or reformat the others. `DECISIONS.md` merges by union (`.gitattributes`), so a local merge keeps both threads' rows.
- Decision numbers: take the next free `D` number on `origin/main` just before the PR opens. If main took it first, renumber yours everywhere (code comments, docs, changeset) in the merge.
- Migrations: if main gained a migration while yours was open, rename yours to the next free number (SQL file, snapshot, journal `idx`/`tag`) and give it a `when` newer than main's last. `journal.test.ts` fails until you do.
- Migrations are additive (new tables, new nullable or defaulted columns, new functions), so the Worker already deployed keeps working while the new one rolls out and a bad deploy can be rolled back without losing data. Dropping or renaming a column or table that holds data is not additive: it ships later as its own change and is listed under "Needs Alex" first.
- `pnpm-lock.yaml` conflict: take main's (`git checkout origin/main -- pnpm-lock.yaml`), then `pnpm install` and commit the result. Never hand-edit it.
- Changesets: one new file per PR with its own name; never edit another thread's.

## When something is in the way

Finish everything that does not depend on it, and put the rest under "Needs Alex" with exact click steps.

- A live URL is unreachable from the thread (the network allows only package registries unless the project's cloud environment lists more hosts): read the deploy's GitHub Actions run, use the Cloudflare and Neon tools read-only, and prove behaviour with the local E2E. Say plainly that the live URL itself was not checked.
- A setting a thread cannot change (repo secrets, branch rules, Cloudflare/Clerk/Stripe/Resend accounts, DNS): build the feature switched off behind config and list the steps.
- A permission prompt or safety check is Alex's to answer; it cannot be switched off from here. Do not look for a way around it. Carry on with the rest and list it.
- A turn cut off by a usage limit or an error is restarted automatically: pick up from the branch and the PR; do not redo finished work.

## Operations (D56)

- `.github/workflows/security.yml`: CodeQL and a package audit, on every PR and weekly. A red `audit` is fixed like any red check (update the package).
- `.github/workflows/uptime.yml` runs `scripts/uptime.sh` every 30 minutes and opens an issue when a live address is down. Add a line there for every new live address; never add one that opens the database.
- `docs/RUNBOOKS.md`: outage, rollback, data breach, privacy request, secrets, security reports. Keep its secrets table in step when a workflow gains a secret.
- `SECURITY.md` and `apps/dashboard/public/.well-known/security.txt` tell researchers where to report.

## Report a problem (D57)

- `apps/api/src/modules/support/`: `POST /dashboard/support/reports` (any signed-in member of a linked business; tenant and user from the token), `GET /operator/problem-reports`, `POST /operator/problem-reports/:id/resolve`. Contract in `packages/shared/src/support.ts`, wrappers in `packages/db/src/support.ts`.
- The app role has no grant on `problem_reports`. Only the SECURITY DEFINER functions in migration `0019` touch it; `pulse_report_problem` caps a business at 10 reports in 24 hours.
- SPA: `features/support/ReportProblem.tsx` (button in the app bar, every plan) and `ProblemReports.tsx` (operator console). Not in `features/registry.ts`: it is not a page and no plan gates it.
- Nothing is emailed. When a contact email exists, add the alert as a queue job; do not send from the request.

## Layout

```
apps/
  api/          Cloudflare Worker, Hono router
    src/modules/<name>/   routes.ts  service.ts  schema.ts  jobs.ts  *.test.ts
    src/registry.ts       the only place modules register routes, queue handlers and cron jobs
  dashboard/    Vite + React SPA, Clerk, Workers static assets
packages/
  shared/         @rebirth-wd/shared (published): types, Zod schemas, API client. The API contract.
  widget/         @rebirth-wd/pulse-widget (published + CDN build served by the API Worker)
  design-system/  @rebirth-wd/design-system (published): Subtropic tokens + components
  db/             internal: Drizzle schema, SQL migrations, withTenant(), repositories
tooling/          internal: tsconfig, eslint
.changeset/  turbo.json  pnpm-workspace.yaml  .env.example
```

## Commands

pnpm only (no npm/yarn). Run from the repo root; Turborepo fans out.

```
pnpm install
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm --filter @rebirth-wd/<pkg> <script>   # one package
pnpm changeset                             # every change to a published package
pnpm changeset --empty                     # PR touches no published package behaviour
pnpm --filter @rebirth-wd/api dev          # wrangler dev, localhost:8787
pnpm --filter @rebirth-wd/dashboard dev    # vite, localhost:5173
pnpm test:e2e                              # Playwright: wrangler dev + Postgres + widget on a second origin
pnpm --filter @rebirth-wd/db generate      # drizzle-kit: SQL migration from src/schema.ts
DATABASE_URL_MIGRATIONS=... pnpm --filter @rebirth-wd/db migrate             # owner role only
DATABASE_URL_MIGRATIONS=... pnpm --filter @rebirth-wd/db provision site.json # onboard a client site (owner role)
```

DB tests and E2E need `TEST_DATABASE_URL`: an owner/superuser URL to a Postgres the tests may wipe (local, or CI's `postgres:17` service). Each package creates its own database on that server. Without it DB tests skip locally and fail in CI. In a cloud thread: `service postgresql start`, set the `postgres` password, then `export TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/postgres`.

Node 22.12+ (CI uses 24). TypeScript is pinned `~6.0`: typescript-eslint does not support TS 7 yet. Allow new native build scripts in `pnpm-workspace.yaml` `onlyBuiltDependencies`.

CI (`.github/workflows/ci.yml`) runs lint, typecheck, test (with a Postgres 17 service), build, the Playwright E2E and `changeset status` on every PR. A PR without a changeset fails CI.

`.github/workflows/deploy-api.yml` deploys the API on every push to `main`: migrations (owner role), then queue `pulse-email`, Hyperdrive `pulse-db` (connects as `pulse_app`; the password is generated once by the workflow and lives only in Hyperdrive) and secret `UNSUBSCRIBE_SECRET` are created only if missing. `RESEND_API_KEY` is refreshed from the repo secret each deploy. Live at `https://rebirth-pulse-api.alexharris0079.workers.dev`. The `CLOUDFLARE_API_TOKEN` needs **Account > Hyperdrive > Edit** on top of the "Edit Cloudflare Workers" template; without it the Hyperdrive step fails with "Authentication error [code: 10000]".

## Releasing

- `.github/workflows/release.yml` runs on every push to `main` and publishes each package whose `package.json` version is not on npm yet (`changeset publish`, with provenance). It skips cleanly when the `NPM_TOKEN` secret is missing. Cloud threads cannot dispatch or re-run workflows (GitHub returns 403), so a publish is triggered by merging a PR to `main`; Alex can also run it from the Actions tab.
- To release: add changesets in feature PRs, then a PR that runs `pnpm changeset version` (bumps versions and CHANGELOGs). Merging it publishes.
- Published: `@rebirth-wd/design-system`, `@rebirth-wd/shared`, `@rebirth-wd/pulse-widget`. The widget's CDN build is copied into `apps/api/public/widget/{v1,<version>}/` at build time.

## Design system (packages/design-system)

- `src/tokens.ts` is the single source of truth. `pnpm build` generates `dist/tokens.css` (`--ds-*` variables), `dist/tailwind.css` (Tailwind v4 `@theme inline`), `dist/components.css`, `dist/styles.css`.
- Theme layers: `:root` / `[data-theme="site"]` = client brand (clients override in `@layer ds.brand`), `[data-theme="pulse"]` = Rebirth Pulse brand.
- Tests check every colour pair against WCAG contrast, that tokens match `design/proposals/b-subtropic/tokens.json`, and that components use only defined tokens, no raw colours, and drop all motion under reduced motion. Changing a token value or renaming a class is a breaking change.

## Feature modules

- A feature is a folder under `apps/api/src/modules/<name>/` plus one line in `registry.ts`. Nothing else.
- A module never imports another module's internals. Share through `packages/shared` (types), `packages/db` (repositories) or `apps/api/src/lib/` (app infrastructure: DB client, email, origin checks, site loading, job shapes).
- Each module owns its routes, Zod schemas, jobs and tests. Delete the folder and the registry line and the app still builds.
- Cron: one `*/15 * * * *` trigger for the whole account (D10). Modules register jobs in `registry.ts`; never add a cron trigger. A job gets the tick time as `now` and must return before opening the database unless the tick is its own (hourly or rarer): every look wakes Neon (D45).
- Public write routes are rate limited before the database is opened: `withinLimit()` in `src/lib/rate-limit.ts` with a `ratelimits` binding in `wrangler.jsonc` (D46). E2E runs with `RATE_LIMIT: "off"`.
- Feature pause (D47): no new feature modules until one real client uses the enquiry tracker. Fix, verify and document what exists.
- Queues: email jobs, plus small background jobs caused by an enquiry or the cron (`enquiry.created`, `email.monthly_report`, `sms.send`; prototype decision P7 widens D10). Never queue page views. Job shapes live in `src/lib/jobs.ts`; a module handles them through `queues` in its `PulseModule`.
- Email: `EMAIL_MODE` var. `sandbox` (now, D17) sends business mail only; `live` once a Pulse sending domain is verified in Resend; `off` in tests and E2E.
- Per-module rules that outgrow this file go in `.claude/rules/<module>.md`. Never in a subdirectory CLAUDE.md (they do not load in cloud threads).

## Dashboard (D7, D25-D27)

- Auth: `apps/api/src/lib/auth.ts` is mounted once on `/v1/dashboard/*` by `createApp`. Dashboard modules only add routes under `/dashboard/...` and read `c.var.auth` (`userId`, `orgId`, `role`, `tenantId`). Use `requireAdmin` for admin-only routes. Never take a tenant id from the request.
- API vars: `CLERK_PUBLISHABLE_KEY` (public), `DASHBOARD_ORIGINS` (CORS + token `azp`), optional `CLERK_JWT_KEY`. No Clerk secret in the Worker.
- SPA features: `apps/dashboard/src/features/<name>/` plus one entry in `src/features/registry.ts`. Auth only through `src/auth/context.ts` (Clerk in production, `auth/test.tsx` in E2E builds only).
- Owner-role fallback for linking: `provision` JSON `tenant.clerkOrgId`, or `UPDATE tenants SET clerk_org_id = ...`.
- Linking is done in the operator dashboard: an unlinked org presses "Link this business" (`modules/link-requests`, `/v1/onboarding/link-request`) and an operator approves it. See Operator below.
- E2E lives in `apps/api/e2e/` (it starts the API, the host site and the dashboard). Tokens are signed with a throwaway RSA key; never create real Clerk users or orgs in tests.
- `.github/workflows/deploy-dashboard.yml` deploys on push to `main` to `https://rebirth-pulse-dashboard.alexharris0079.workers.dev`. Legal links are build config: `VITE_PRIVACY_URL` and `VITE_TERMS_URL` (default to the landing site's `/privacy/` and `/terms/`), overridable with the repo variables `PULSE_PRIVACY_URL` / `PULSE_TERMS_URL`.

## Operator (D28-D31)

- Operators are the Clerk user ids in the API var `OPERATOR_USER_IDS` (public ids, comma-separated, in `wrangler.jsonc`). No operator table, no Clerk secret.
- `sessionAuth(mode)` in `apps/api/src/lib/auth.ts` is mounted once per prefix by `createApp`: `tenant` on `/v1/dashboard/*` (`c.var.auth`; returns `org_not_linked` or `tenant_suspended`), `org` on `/v1/onboarding/*` (`c.var.session`, a signed-in org that need not be linked), `operator` on `/v1/operator/*`. Modules never verify tokens themselves.
- Cross-tenant access goes only through the SECURITY DEFINER `pulse_op_*` functions (migration `0005`, wrapped in `packages/db/src/operator.ts`). No BYPASSRLS. Every operator change writes `operator_audit` in the same transaction. Operator reads never return lead contact details (name, email, phone, message).
- Suspending a tenant blocks its dashboard only. The widget keeps taking enquiries and alerts keep sending (D30, a reversible default).
- SPA: `apps/dashboard/src/features/operator/` (routed by `App.tsx` before the business shell) and `features/link/LinkBusiness.tsx`. The bell polls every 2 minutes while the tab is visible; do not add faster polling (each call wakes Neon).
- E2E: `apps/api/e2e/operator.spec.ts`. The operator id there is `E2E_OPERATOR` in `e2e/env.ts`.

## Plans and billing (D32-D36, D40)

- Plan catalogue: `packages/shared/src/plans.ts` (`PLANS`, `LIVE_MODULES`). The same plan-to-modules map lives in SQL (`pulse_plan_modules()`, migration `0007`); an API test fails if they differ, so change both in one PR. Prices are not in code: var `BILLING_PRICES_AUD` and Stripe Prices by lookup key.
- Gating: an API module sets `requires: "<module>"` in its `PulseModule` and its `/dashboard/*` routes answer 402 `module_locked` when the tenant's plan lacks it. A SPA feature sets `requires` in `features/registry.ts`. Never check a plan id in a module; read `c.var.entitlements()` or use `requireModule`.
- When a module ships: add it to `LIVE_MODULES`, set `available: true` on the plan that adds it, and run `stripe:sync` so its Price exists.
- Every tenant has one `subscriptions` row (trigger). Only SECURITY DEFINER functions write it: `pulse_billing_set_customer`, `pulse_billing_apply` (webhook), `pulse_self_provision` (Start free). The app role has no write grant on it.
- Stripe: `apps/api/src/modules/billing/` uses plain `fetch` (no stripe-node). `BILLING_MODE` `off | test | live` must match the key's mode or billing stays off. The webhook handles only `customer.subscription.created/updated/deleted`.
- `pnpm --filter @rebirth-wd/api stripe:sync` sets up Stripe **test mode** (products, prices, portal configuration, webhook endpoint; `--gst` adds the GST tax rate). It refuses live keys. The deploy workflow runs it when the repo secret `STRIPE_SECRET_KEY` is a test key and sets the Worker secrets `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `BILLING_PORTAL_CONFIGURATION`.
- Tests: Stripe is always a local fake behind `fetch`; webhook bodies are signed with a throwaway secret. Never call api.stripe.com from a test, and never create live-mode resources or a charge from a thread.
- Operator plan control (D41): `pulse_op_plans` / `pulse_op_set_plan` / `pulse_op_set_module` (migration `0008`), UI in `features/operator/PlanEditor.tsx`. A plan cannot be set by hand while Stripe bills the tenant.
- Migrations from several threads: append your journal entry after main's last one with a newer `when` (drizzle skips older ones silently). `packages/db/src/journal.test.ts` enforces the order.
- Sign-up plan step: the marketing site (rebirth-wd/pulse-landing) links to `/sign-up?plan=<id>`; `lib/plan-choice.ts` keeps the choice for the tab and `features/link/ChoosePlan.tsx` preselects it. Every account starts as a Free tenant; a paid choice then goes to Checkout, or to `/billing?wanted=<id>` while billing is off. `apps/api/src/lib/plans.ts` holds the catalogue and `billingMode` for both the billing and signup modules.
- Self-serve tenants (`Start free`) start with no site and no site key. With the enquiry tracker, an org admin adds one in the dashboard (D42): `modules/sites` (`POST /v1/dashboard/sites`) calls `pulse_tenant_add_site` (migration `0009`, `packages/db/src/sites.ts`); the SPA shows `features/site-setup/AddWebsite.tsx` for any feature with `needsSite` in `features/registry.ts` while `me.sites` is empty. The embed snippet lives in `apps/dashboard/src/lib/embed.ts`. Linking to a Rebirth-built tenant still goes through the operator.

## Analytics (D37)

- `apps/api/src/modules/analytics/`: `providers/` (one file per analytics service, all behind `AnalyticsProviderClient.fetchDay`), `service.ts` (`syncSource`, `daysToSync`), `jobs.ts` (cron), `routes.ts`. A new provider is one file plus a line in `providerFor`/`providerStatus`, the `ANALYTICS_PROVIDERS` lists in `packages/shared` and `packages/db`, and the provider check constraint.
- A provider is on only when its credentials exist: secret `GA4_SERVICE_ACCOUNT_JSON` (whole service-account key file), or secret `CF_ANALYTICS_API_TOKEN` (Account Analytics: Read) plus var `CF_ANALYTICS_ACCOUNT_ID`. The deploy workflow copies the two secrets from repo secrets of the same names when present.
- Stored days form one unbroken range per source (`oldest_synced_date`..`last_synced_date`). Keep it that way: the report marks days outside it as "not collected", never as zero.
- Only codes from `AnalyticsErrorCode` are stored in `last_error`; never a vendor message. The cron skips a failed source for 6 hours (`pulse_analytics_due`).
- Tests never call Google or Cloudflare: API tests stub `fetch`; E2E seeds `analytics_daily` and runs with no provider configured.
- Pulse never tracks visitors itself (D9). Do not add a beacon or per-visitor rows.

## Site content (D38)

- `apps/api/src/modules/content/` (`routes.ts`, `images.ts`), `packages/db/src/content.ts`, contract in `packages/shared/src/content.ts`, SPA in `apps/dashboard/src/features/content/`. A new kind of content is a value in `CONTENT_KINDS` (shared and db), the kind check constraint, and labels in the SPA.
- Rules that span fields live in `contentProblems()` (shared) and are checked on the item as it would be after a change. Do not duplicate them in the SPA.
- Public reads (`GET /v1/content`, `/v1/content/media/:file`) return published rows only, never ids or drafts, and are cached 5 minutes per site key and kind. Websites read them at build time or through a cache, never per page view (D9).
- Uploads exist only when the R2 binding `CONTENT_BUCKET` is configured in `wrangler.jsonc`; without it the API answers `uploads_off` and the editor shows the address field only. The file type comes from the bytes (`sniffImage`); never accept SVG.
- Bodies are Markdown text. Pulse never turns them into HTML; the website's renderer must escape raw HTML.

## AI drafts (D39)

- `apps/api/src/modules/ai/`: `providers.ts` (one interface: `workers-ai` binding or `openai-compatible` fetch), `prompts.ts`, `routes.ts` (`GET /dashboard/ai`, `POST /dashboard/ai/draft`). Counter in `packages/db/src/ai.ts` (`ai_usage`), contract in `packages/shared/src/ai.ts`. SPA: `apps/dashboard/src/features/ai/AiDraft.tsx`, placed by other features beside the field a draft goes into; it renders nothing unless the plan has `ai` and a provider is on.
- Built and switched off. Off is the default: `AI_PROVIDER` is `off` and there is no default model. `ai` is not in `LIVE_MODULES` and Pro is not `available`.
- To switch on (a "Needs Alex" item: the provider needs an account, a key or payment): set `AI_PROVIDER` and `AI_MODEL` in `wrangler.jsonc`, plus either the `ai` binding (`workers-ai`) or `AI_BASE_URL` and the repo secret `AI_API_KEY` (`openai-compatible`); name the provider in pulse-landing's privacy policy; then add `ai` to `LIVE_MODULES`, set Pro `available: true`, run `stripe:sync`, and flip the flags in pulse-landing (its `tests/plans.spec.ts` compares its plans with the published `@rebirth-wd/shared`, D53).
- A draft is a suggestion. Never send, publish or save one without the person pressing a button. Never store a prompt or a draft; only the daily count.
- Count before calling the provider (`take`), give it back on failure (`giveBack`). Never return or log a provider's error text: it can echo the prompt.
- Reply prompts carry the first name, the job and the message. Never add email, phone or the full name.
- Tests never call a real model: API tests stub `fetch` or the binding; E2E points `AI_BASE_URL` at the stand-in in `e2e/serve.mjs`.

## Per-client features (Phase 1 prototype, P1-P50 in docs/PROTOTYPE-DECISIONS.md)

- Feature keys: `instant-response`, `consent-banner`, `attribution`, `sms` (`packages/shared/src/features.ts`). Every one is off for every tenant until the operator switches it on (operator console, "Features" on a business row). No plan includes a feature.
- Stored in `entitlement_overrides` beside module overrides; written only by `pulse_op_set_feature` (audited). Read as `c.var.entitlements().features`, `site.features` and `DashboardMe.features`.
- Off means nothing runs and nothing shows. API: guard `/dashboard/*` routes with `requireFeature("<key>")` (404 `feature_off`) and check `job.features` in queue subscribers. SPA: add entries to `apps/dashboard/src/features/toggled.ts`, never to `registry.ts`; use `useFeature`. A new feature needs both, plus an E2E check that off shows and fetches nothing.
- Modules react to an enquiry through `on: { "enquiry.created" }` in their `PulseModule` (idempotent, the queue retries). The event is only sent for a tenant with at least one feature on.
- Per-client Resend key: encrypted by `apps/api/src/lib/secrets.ts` (AES-256-GCM, secret `SETTINGS_ENCRYPTION_KEY`, tenant id as AAD). Never log it, never return it or its ciphertext, never put it in `operator_audit`. Send through `tenantSender()` in `lib/tenant-email.ts`.
- AI (`lib/ai.ts`, OpenRouter by `fetch`): output is only ever stored as a `pending` draft. The one path that emails a draft is the `/send` route a signed-in person calls. Never add a job that sends AI text.
- SMS (`lib/sms.ts`): provider-agnostic; unset `SMS_PROVIDER` means "Not configured" and the toggle is refused. Only the `mock` provider is tested.
- Consent: `<pulse-consent>` in `packages/widget`. With the banner on, the widget stores nothing optional before a choice, and the API drops pages viewed unless tracking was allowed. The banner config is edge-cached for 5 minutes.
- Tests: Resend, OpenRouter and SMS are a fake behind `fetch` in Vitest (`apps/api/src/test/features.ts`) and `e2e/mock-services.mjs` in E2E. `pnpm --filter @rebirth-wd/api demo` opens the stack for a person to click through (`docs/PROTOTYPE-TEST-GUIDE.md`).

## Tenancy (D2)

- Every tenant-owned table has `tenant_id`, RLS `ENABLE` + `FORCE`, and a policy on `current_setting('app.tenant_id')`.
- Set the tenant only through `withTenant(tenantId, fn)` in `packages/db`. It runs `fn` in one transaction with `SET LOCAL app.tenant_id`. Never `SET` session state: Hyperdrive pools in transaction mode.
- Queries also filter `tenant_id` explicitly. RLS is the backstop, not the only guard.
- The app connects as a non-owner role without BYPASSRLS. Migrations run as the owner role in CI/deploy only.
- Every repository function gets a test proving tenant A cannot read or write tenant B's rows.
- Tenant data is reached only through `inTenant(client, tenantId, (repos) => ...)`. Unauthenticated entry points: `findSiteKey()` (the `site_keys` table is a public key directory, no RLS, read-only for the app) and SECURITY DEFINER functions that return ids only (`pulse_tenants_with_overdue`).
- `pulse_app` gets LOGIN and its password out of band (deploy workflow, test setup), never in a migration.
- No Hyperdrive-unsupported features: SQL `PREPARE`, `LISTEN`/`NOTIFY`, session advisory locks.

## API contract (packages/shared)

- `packages/shared` is the only contract between widget, dashboard and API. No app imports another app.
- Versioned with Changesets. Removing or renaming a field, tightening validation, or changing a route's shape is a breaking change and a **major** bump. Additive optional fields are minor.
- API routes are versioned (`/v1/...`). A breaking route change ships as a new version alongside the old one.

## Workers free-tier limits

- 10 ms CPU per request and per cron run: handlers validate, write, enqueue, return. No SSR, no runtime React email rendering (plain HTML templates).
- 50 subrequests per invocation, 128 MB memory, 100k requests/day.
- Create the `pg` client per request (D3). Page views never touch the DB (D9).

## Testing

- Vitest for unit/integration. Playwright for widget and dashboard browser tests against `wrangler dev` / `vite preview` on localhost.
- Mock Resend, Clerk and Turnstile in tests (Turnstile test keys; Resend never called from tests). No test may send a real email or create a real Clerk org.
- DB tests run against a Neon branch per PR in CI, or a local Postgres; never the main branch.
