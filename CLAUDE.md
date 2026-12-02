# pulse-app

Multi-tenant enquiry system: API Worker, embeddable widget, dashboard, shared packages. Cross-repo rules (budget, workflow, compliance, phases) are in the project instructions; this file covers this repo only. Phases start automatically once the previous phase's exit criteria are met; there is no confirmation gate.

Sources of truth: [DECISIONS.md](./DECISIONS.md) (approved decisions, cite by number) and [RESEARCH.md](./RESEARCH.md) (evidence). Read both before changing an approach, and record a changed decision in DECISIONS.md with the reason.

## Autonomy

Never stop to ask Alex, and never leave work waiting on a decision card. Make the call, pick the simplest reversible option, record it in [DECISIONS.md](./DECISIONS.md) and keep building. Anything that needs Alex's hands (accounts, real secrets, payment, domain verification, legal review) is built pluggable behind config and mocks and goes in a "Needs Alex" list in the final report. Budget is $0: never spend money or call a paid service live; build it switched off. When one option needs Alex and another doesn't, build the one that doesn't now.

> Status: Phase 6 built, plus plans and billing (D32-D36, D40-D42), which are **switched off since D72**: Pulse is done-for-you, it comes with each website Rebirth Web Design builds, the operator adds the business and invites its login, and nobody signs up or pays through Pulse (`SELF_SERVE` and `BILLING_MODE` are `off`). The enquiry form has two ways in, a quote or a supply-only order, and can open in a floating window (D66). A business adds its own questions to it in Settings (D69); a site's back-up form is never refused for a missing answer (D71). `packages/db` (schema, RLS, repositories), `packages/shared` (v1 contract incl. dashboard and plans), `packages/widget` (`<pulse-enquiry>`), `apps/api` (widget config, enquiries, email queue, unsubscribe, follow-up cron, widget CDN, dashboard inbox + account modules, operator, billing, signup, analytics, content, ai) and `apps/dashboard` (Clerk sign-in, lead inbox, lead detail, form settings, Plan page, operator dashboard at `/operator`, with `/operator/plans` to choose which modules each plan includes, D62) are real. Billing is off (`BILLING_MODE: "off"`, D72; it ran in Stripe test mode under D61 and comes back by setting the var). Site config (D67): a client site describes itself in `/pulse.config.json` and the dashboard draws its screens from it (`modules/site-config`, `modules/site-data`); "Publish now" and the operator's "Website" view are D70 (Publish now is off until `PUBLISH_GITHUB_TOKEN` exists). The catalogue of website sections is built on it in stages (D73): rich text (Tiptap), page addresses and image uploads are stage 1 (uploads are off until the R2 bucket exists); opening hours with public-holiday dates and grouped site details are stage 2. Phase 1 features (instant response, consent banner, attribution, SMS backend) are live and off for every tenant until the operator switches one on: see `.claude/rules/per-client-features.md` and P1-P50 in DECISIONS.md.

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
- On-call agent (D60): `.github/workflows/oncall.yml` runs `apps/oncall` when the uptime check, a release, the backup, the security checks or CI fail on `main`. It alerts on an issue labelled `oncall` and runs a fix (roll back, re-run or re-release the API or dashboard) only after the owner replies `approve` or uses the emailed link (`apps/api/src/modules/oncall`). How it behaves and its switches: `docs/ONCALL.md`. Rules: `.claude/rules/oncall.md`. A new scheduled or release workflow that should raise an alert is added to both `oncall.yml` and `WATCHED` in `apps/oncall/src/config.ts`.

## Report a problem (D57)

- `apps/api/src/modules/support/`: `POST /dashboard/support/reports` (any signed-in member of a linked business; tenant and user from the token), `GET /operator/problem-reports`, `POST /operator/problem-reports/:id/resolve`. Contract in `packages/shared/src/support.ts`, wrappers in `packages/db/src/support.ts`.
- The app role has no grant on `problem_reports`. Only the SECURITY DEFINER functions in migration `0019` touch it; `pulse_report_problem` caps a business at 10 reports in 24 hours.
- SPA: `features/support/ReportProblem.tsx` (button in the app bar, every plan) and `ProblemReports.tsx` (operator console). Not in `features/registry.ts`: it is not a page and no plan gates it.
- A stored report is then emailed to `SUPPORT_EMAIL` by the `email.problem_report` queue job (D59); empty var = no email. Never send from the request.

## Layout

```
apps/
  api/          Cloudflare Worker, Hono router
    src/modules/<name>/   routes.ts  service.ts  schema.ts  jobs.ts  *.test.ts
    src/registry.ts       the only place modules register routes, queue handlers and cron jobs
  dashboard/    Vite + React SPA, Clerk, Workers static assets
  oncall/       internal: the on-call agent, run by GitHub Actions (never deployed to a Worker)
packages/
  shared/         @rebirth-wd/shared (published): types, Zod schemas, API client. The API contract.
  widget/         @rebirth-wd/pulse-widget (published + CDN build served by the API Worker)
  design-system/  @rebirth-wd/design-system (published): Rebirth tokens + components (D68; source in design/rebirth/)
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

`.github/workflows/deploy-api.yml` and `deploy-dashboard.yml` run once the CI workflow has passed on `main` (D51), not straight from the push, so going live takes about six minutes after a merge. `deploy-api.yml` deploys the API: migrations (owner role), then queue `pulse-email`, Hyperdrive `pulse-db` (connects as `pulse_app`; the password is generated once by the workflow and lives only in Hyperdrive) and secret `UNSUBSCRIBE_SECRET` are created only if missing. `RESEND_API_KEY` is refreshed from the repo secret each deploy. Live at `https://pulse-app-api.alexharris0079.workers.dev`. The Workers are named after the repos (D60): `pulse-app-api` and `pulse-app-dashboard` here, `pulse-site` and `pulse-landing` in their repos. To rename one, change `name` in its `wrangler.jsonc` and the names in the workflow's `scripts/rename-worker.sh` step, which renames it in place so it keeps its secrets, queue consumer and cron; never let `wrangler deploy` create a second Worker. The `CLOUDFLARE_API_TOKEN` needs **Account > Hyperdrive > Edit** on top of the "Edit Cloudflare Workers" template; without it the Hyperdrive step fails with "Authentication error [code: 10000]".

## Backups (D48)

`.github/workflows/backup.yml` runs `scripts/backup.sh` nightly: an encrypted `pg_dump` kept 30 days as an artifact, skipped until the repo secret `BACKUP_PASSPHRASE` exists. Restore steps: `docs/BACKUPS.md`. A change to the dump or cipher options must be followed by a restore test (the steps are in that file).

## Releasing

- `.github/workflows/release.yml` runs on every push to `main` and publishes each package whose `package.json` version is not on npm yet (`changeset publish`, with provenance). It skips cleanly when the `NPM_TOKEN` secret is missing. Cloud threads cannot dispatch or re-run workflows (GitHub returns 403), so a publish is triggered by merging a PR to `main`; Alex can also run it from the Actions tab.
- To release: add changesets in feature PRs, then a PR that runs `pnpm changeset version` (bumps versions and CHANGELOGs). Merging it publishes.
- Published: `@rebirth-wd/design-system`, `@rebirth-wd/shared`, `@rebirth-wd/pulse-widget`. The widget's CDN build is copied into `apps/api/public/widget/{v1,<version>}/` at build time.

## Module rules

Rules for one module live in `.claude/rules/<name>.md`. Each loads by itself when a thread opens a file it covers (the `paths` list at its top). Read the file before changing that module, and keep its rules there, not here.

| File | Covers |
|---|---|
| `.claude/rules/design-system.md` | Design system: tokens, theme layers, what counts as a breaking change |
| `.claude/rules/operator.md` | Operator console: who is an operator, cross-tenant access, suspend |
| `.claude/rules/billing.md` | Plans, module gating, Stripe (test mode), self-serve signup and add-your-website |
| `.claude/rules/analytics.md` | Website analytics: providers, stored days, error codes |
| `.claude/rules/content.md` | Site content: kinds, public reads, uploads, Markdown bodies |
| `.claude/rules/ai.md` | AI: the one model client, how to switch it on, what a draft may and may not do |
| `.claude/rules/oncall.md` | On-call agent: what it may run, who may approve, the public-repository rules |
| `.claude/rules/site-config.md` | Site config (D67): the config file, how it syncs, entries and slots, publish now and the operator view (D70), rich text and uploads (D73), add-ons |
| `.claude/rules/per-client-features.md` | Per-client features (instant response, consent banner, attribution, SMS): toggles, off means off, per-client Resend key |

## Feature modules

- A feature is a folder under `apps/api/src/modules/<name>/` plus one line in `registry.ts`. Nothing else.
- A module never imports another module's internals. Share through `packages/shared` (types), `packages/db` (repositories) or `apps/api/src/lib/` (app infrastructure: DB client, email, origin checks, site loading, job shapes).
- Each module owns its routes, Zod schemas, jobs and tests. Delete the folder and the registry line and the app still builds.
- Cron: one `*/15 * * * *` trigger for the whole account (D10). Modules register jobs in `registry.ts`; never add a cron trigger. A job gets the tick time as `now` and must return before opening the database unless the tick is its own (hourly or rarer): every look wakes Neon (D45).
- Public write routes are rate limited before the database is opened: `withinLimit()` in `src/lib/rate-limit.ts` with a `ratelimits` binding in `wrangler.jsonc` (D46). E2E runs with `RATE_LIMIT: "off"`.
- Errors: let them reach `app.onError`, the cron runner or the queue runner; those log and report to Sentry (`src/lib/report.ts`, D49). For a failure you catch on purpose but a person must still hear about, call `reportError`. Never put request data, a tenant's data or a vendor's reply in the tags.
- Sales pitches (D63): an enquiry with the status `sales` is not a lead. Any new count, report, alert or job over `enquiries` must leave it out; only the inbox's "Sales pitches" view shows it.
- Feature pause (D47): no new feature modules until one real client uses the enquiry tracker. Fix, verify and document what exists.
- Queues: email jobs, plus small background jobs caused by an enquiry or the cron (`enquiry.created`, `email.monthly_report`, `sms.send`; prototype decision P7 widens D10). Never queue page views. Job shapes live in `src/lib/jobs.ts`; a module handles them through `queues` in its `PulseModule`.
- Email: `EMAIL_MODE` var. `live` (now, D59): everything sends from `no-reply@rebirthwebdesign.com.au`, verified in Resend. `sandbox` sends business mail only (D17); `off` in tests and E2E. Pulse's own contact address is `info@rebirthwebdesign.com.au` (`SUPPORT_EMAIL` in the API, `VITE_SUPPORT_EMAIL` in the dashboard build).
- Per-module rules go in `.claude/rules/<module>.md` with a `paths` list (see "Module rules"). Never in a subdirectory CLAUDE.md (they do not load in cloud threads).

## Dashboard (D7, D25-D27)

- Auth: `apps/api/src/lib/auth.ts` is mounted once on `/v1/dashboard/*` by `createApp`. Dashboard modules only add routes under `/dashboard/...` and read `c.var.auth` (`userId`, `orgId`, `role`, `tenantId`). Use `requireAdmin` for admin-only routes. Never take a tenant id from the request.
- API vars: `CLERK_PUBLISHABLE_KEY` (public), `DASHBOARD_ORIGINS` (CORS + token `azp`), optional `CLERK_JWT_KEY`. No Clerk secret in the Worker.
- SPA features: `apps/dashboard/src/features/<name>/` plus one entry in `src/features/registry.ts`. Auth only through `src/auth/context.ts` (Clerk in production, `auth/test.tsx` in E2E builds only).
- Owner-role fallback for linking: `provision` JSON `tenant.clerkOrgId`, or `UPDATE tenants SET clerk_org_id = ...`.
- Linking is done in the operator dashboard: an unlinked org presses "Link this business" (`modules/link-requests`, `/v1/onboarding/link-request`) and an operator approves it. See `.claude/rules/operator.md`.
- E2E lives in `apps/api/e2e/` (it starts the API, the host site and the dashboard). Tokens are signed with a throwaway RSA key; never create real Clerk users or orgs in tests.
- `.github/workflows/deploy-dashboard.yml` deploys (after CI passes on `main`, D51) to `https://pulse-app-dashboard.alexharris0079.workers.dev`. Legal links are build config: `VITE_PRIVACY_URL` and `VITE_TERMS_URL` (default to the landing site's `/privacy/` and `/terms/`), overridable with the repo variables `PULSE_PRIVACY_URL` / `PULSE_TERMS_URL`.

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
