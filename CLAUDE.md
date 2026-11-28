# rebirth-pulse

Multi-tenant enquiry system: API Worker, embeddable widget, dashboard, shared packages. Cross-repo rules (budget, workflow, compliance, phases) are in the project instructions; this file covers this repo only.

Sources of truth: [DECISIONS.md](./DECISIONS.md) (approved decisions, cite by number) and [RESEARCH.md](./RESEARCH.md) (evidence). Read both before proposing an alternative.

> Status: the monorepo is scaffolded in Phase 3. Until then the layout and commands below are the target, not yet runnable.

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
```

CI runs lint, typecheck and test on every PR. A PR that changes a published package without a changeset fails review.

## Feature modules

- A feature is a folder under `apps/api/src/modules/<name>/` plus one line in `registry.ts`. Nothing else.
- A module never imports another module's internals. Share through `packages/shared` (types) or `packages/db` (repositories).
- Each module owns its routes, Zod schemas, jobs and tests. Delete the folder and the registry line and the app still builds.
- Cron: one `*/15 * * * *` trigger for the whole account (D10). Modules register jobs in `registry.ts`; never add a cron trigger.
- Queues: email jobs only (D10). Never queue page views.
- Per-module rules that outgrow this file go in `.claude/rules/<module>.md`. Never in a subdirectory CLAUDE.md (they do not load in cloud threads).

## Tenancy (D2)

- Every tenant-owned table has `tenant_id`, RLS `ENABLE` + `FORCE`, and a policy on `current_setting('app.tenant_id')`.
- Set the tenant only through `withTenant(tenantId, fn)` in `packages/db`. It runs `fn` in one transaction with `SET LOCAL app.tenant_id`. Never `SET` session state: Hyperdrive pools in transaction mode.
- Queries also filter `tenant_id` explicitly. RLS is the backstop, not the only guard.
- The app connects as a non-owner role without BYPASSRLS. Migrations run as the owner role in CI/deploy only.
- Every repository function gets a test proving tenant A cannot read or write tenant B's rows.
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
