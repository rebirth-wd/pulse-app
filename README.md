# Rebirth Pulse (pulse-app)

The back end behind a small business's website: it collects enquiries from the site, tells the business straight away, and gives them a dashboard to work their leads. One system serves many businesses, each fenced off from the others.

Built and run by Rebirth Web Design on free tiers only.

## What is in here

| Part | Folder | What it does |
|---|---|---|
| API | `apps/api` | Cloudflare Worker. Takes enquiries, sends emails, serves the dashboard's data. |
| Dashboard | `apps/dashboard` | The screen a business signs in to. Also the operator console at `/operator`. |
| Widget | `packages/widget` | `<pulse-enquiry>`, the enquiry form a website embeds. Falls back to the site's own form if Pulse is down. |
| Shared | `packages/shared` | The contract between widget, dashboard and API. |
| Design system | `packages/design-system` | Colours, type and components used by every site and the dashboard. |
| Database | `packages/db` | Tables, the rules that keep each business's data separate, and migrations. |

Live: [API](https://pulse-app-api.alexharris0079.workers.dev/v1/health) and [dashboard](https://pulse-app-dashboard.alexharris0079.workers.dev). The demo website that uses it is [rebirth-wd/pulse-site](https://github.com/rebirth-wd/pulse-site); the marketing page is [rebirth-wd/pulse-landing](https://github.com/rebirth-wd/pulse-landing).

## What is switched on

On: enquiries, email alerts, the lead inbox, form settings, the operator console (add a business, invite its login).

Pulse is done-for-you ([D72](./DECISIONS.md)): it comes with each website Rebirth Web Design builds. Self-serve sign-up, the Plan page and Stripe billing are kept in the code and switched off (`SELF_SERVE` and `BILLING_MODE` in `apps/api/wrangler.jsonc`).

Built and switched off until an account or key exists: website analytics (Google Analytics, Cloudflare), image uploads, AI drafts, SMS. Per-client extras (instant response, consent banner, attribution) are off for every business until switched on in the operator console.

No new features are being added until one real client is using the enquiry tracker ([D47](./DECISIONS.md)).

## Run it

Node 22.12 or newer and pnpm.

```
pnpm install
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm --filter @rebirth-wd/api dev          # API on localhost:8787
pnpm --filter @rebirth-wd/dashboard dev    # dashboard on localhost:5173
pnpm --filter @rebirth-wd/api test:e2e     # browser tests of the whole stack
```

Database tests need a throwaway PostgreSQL 17: set `TEST_DATABASE_URL` (see [CLAUDE.md](./CLAUDE.md), "Commands"). No test sends a real email, calls a real AI model or costs anything.

## How a change goes live

Every change is a pull request. Checks run (style, types, tests, browser tests), it merges when they pass, and once the same checks pass on `main` the API and dashboard deploy by themselves. About six minutes from merge to live.

## Where to read more

- [DECISIONS.md](./DECISIONS.md): every decision and why, newest first.
- [RESEARCH.md](./RESEARCH.md): the evidence behind the first decisions.
- [CLAUDE.md](./CLAUDE.md): working rules for this repository. Rules for one module are in `.claude/rules/`.
- [docs/BACKUPS.md](./docs/BACKUPS.md): nightly backups and how to restore one.
- [docs/DATA-PROCESSING-AGREEMENT.md](./docs/DATA-PROCESSING-AGREEMENT.md): draft data processing terms for clients. Not reviewed by a lawyer, not published.
- [docs/PROTOTYPE-TEST-GUIDE.md](./docs/PROTOTYPE-TEST-GUIDE.md): how to try the per-client features.
- [docs/plans/billing-and-tiers.md](./docs/plans/billing-and-tiers.md): plans and pricing background.
