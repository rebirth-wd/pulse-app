---
paths:
  - "apps/api/src/modules/billing/**"
  - "apps/api/src/modules/signup/**"
  - "apps/api/src/modules/sites/**"
  - "apps/api/src/lib/plans.ts"
  - "apps/api/src/lib/entitlements.ts"
  - "apps/api/scripts/stripe-sync.mjs"
  - "packages/shared/src/plans.ts"
  - "packages/db/src/billing*"
  - "packages/db/src/sites*"
  - "apps/dashboard/src/features/billing/**"
  - "apps/dashboard/src/features/site-setup/**"
  - "apps/dashboard/src/features/link/**"
  - "apps/dashboard/src/features/operator/PlanEditor.tsx"
  - "apps/dashboard/src/features/operator/PlanFeatures.tsx"
  - "apps/api/e2e/plan-features.spec.ts"
  - "apps/api/e2e/billing.spec.ts"
  - "apps/api/e2e/done-for-you.spec.ts"
---

# Plans and billing (D32-D36, D40; switched off by D72)

- **Done-for-you (D72): self-serve and billing are off in production.** `SELF_SERVE` is `off` and `BILLING_MODE` is `off` in `apps/api/wrangler.jsonc`. Businesses are added in the operator console and pay Rebirth Web Design directly; Pulse shows no prices and takes no payment. `selfServe(env)` in `apps/api/src/lib/plans.ts` is the one test; the dashboard reads `me.selfServe` (absent = off) and then has no Plan page, plan step or payment banner, and `Locked` says to ask Rebirth Web Design. Do not add a price, a plan picker or a "buy" link anywhere while it is off. Everything below is kept working behind those two vars (tests and E2E run it with `SELF_SERVE: "on"`; `e2e/done-for-you.spec.ts` covers off). Plans are now the operator's internal bundles: a new business is Managed (every tool).

- Plan catalogue: `packages/shared/src/plans.ts` (`PLANS`, `LIVE_MODULES`). Prices are not in code: var `BILLING_PRICES_AUD` and Stripe Prices by lookup key.
- Which modules a plan includes is data (D62): table `plan_features`, read by `pulse_plan_modules()` (migration `0022`) and edited by the operator at `/operator/plans`. `PLANS[id].modules` is only the default; `pulse_plan_default_modules()` is the same default in SQL and an API test fails if they differ, so change both in one PR. Never read `PLANS[id].modules` to decide what a tenant or a plan has now: use `c.var.entitlements()` for a tenant and `planModules(db)` / `planCatalogue(env, modules)` for the plan list. `seats`, `sites`, `aiPerDay`, `lookupKey` and `available` are still code.
- The app role has no grant on `plan_features`. Writes go only through `pulse_op_set_plan_features` and `pulse_op_reset_plan_features`, which write one `operator_audit` row per save that changed something. Public read: `GET /v1/plans` (billing module, edge-cached 5 minutes, no tenant data); pulse-landing builds its plan cards from it.
- Gating: an API module sets `requires: "<module>"` in its `PulseModule` and its `/dashboard/*` routes answer 402 `module_locked` when the tenant's plan lacks it. A SPA feature sets `requires` in `features/registry.ts`. Never check a plan id in a module; read `c.var.entitlements()` or use `requireModule`.
- When a module ships: add it to `LIVE_MODULES`, set `available: true` on the plan that adds it, and run `stripe:sync` so its Price exists.
- Every tenant has one `subscriptions` row (trigger). Only SECURITY DEFINER functions write it: `pulse_billing_set_customer`, `pulse_billing_apply` (webhook), `pulse_self_provision` (Start free). The app role has no write grant on it.
- Stripe: `apps/api/src/modules/billing/` uses plain `fetch` (no stripe-node). `BILLING_MODE` `off | test | live` must match the key's mode or billing stays off. The webhook handles only `customer.subscription.created/updated/deleted`.
- `pnpm --filter @rebirth-wd/api stripe:sync` sets up Stripe **test mode** (products, prices, portal configuration, webhook endpoint; `--gst` adds the GST tax rate). It refuses live keys. The deploy workflow strips spaces and quotes pasted around the key, warns with the kind of value when it is not a test secret key (a publishable `pk_` key is the usual mistake), and otherwise runs it when the repo secret `STRIPE_SECRET_KEY` is a test key and sets the Worker secrets `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `BILLING_PORTAL_CONFIGURATION`.
- Tests: Stripe is always a local fake behind `fetch`; webhook bodies are signed with a throwaway secret. Never call api.stripe.com from a test, and never create live-mode resources or a charge from a thread.
- Operator plan control (D41): `pulse_op_plans` / `pulse_op_set_plan` / `pulse_op_set_module` (migration `0008`), UI in `features/operator/PlanEditor.tsx`. A plan cannot be set by hand while Stripe bills the tenant.
- Migrations from several threads: append your journal entry after main's last one with a newer `when` (drizzle skips older ones silently). `packages/db/src/journal.test.ts` enforces the order.
- Sign-up plan step: the marketing site (rebirth-wd/pulse-landing) links to `/sign-up?plan=<id>`; `lib/plan-choice.ts` keeps the choice for the tab and `features/link/ChoosePlan.tsx` preselects it. Every account starts as a Free tenant; a paid choice then goes to Checkout, or to `/billing?wanted=<id>` while billing is off. `apps/api/src/lib/plans.ts` holds the catalogue and `billingMode` for both the billing and signup modules.
- Self-serve tenants (`Start free`) start with no site and no site key. With the enquiry tracker, an org admin adds one in the dashboard (D42): `modules/sites` (`POST /v1/dashboard/sites`) calls `pulse_tenant_add_site` (migration `0009`, `packages/db/src/sites.ts`); the SPA shows `features/site-setup/AddWebsite.tsx` for any feature with `needsSite` in `features/registry.ts` while `me.sites` is empty. The embed snippet lives in `apps/dashboard/src/lib/embed.ts`. Linking to a Rebirth-built tenant still goes through the operator.
