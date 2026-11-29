# Decisions

Log of approved decisions. Newest first. Evidence lives in [RESEARCH.md](./RESEARCH.md).

## 2026-11-29 · Phase 4 (Demo site)

| # | Area | Decision | Why (short) |
|---|---|---|---|
| D16 | Demo photos | Demo and template sites use Unsplash photos picked through the Unsplash API (Composio). Photos are hotlinked from `images.unsplash.com` with an imgix `srcset` (`ixid` kept), each photographer is credited with UTM links on the page and on `/credits/`, and the download endpoint is called once per photo. Listed in `src/content/photos.yaml`. Client sites swap in their own photos through `astro:assets`. | Free. Unsplash API terms require hotlinking and attribution. CI Lighthouse mobile scored 99-100 with the images loading. Approved by Alex |
| D17 | Fallback-form email | `/api/contact` sends through Resend from `onboarding@resend.dev` until a sending domain is verified. In that mode Resend only delivers to the Resend account's own address, so `CONTACT_TO` must be that address. Secrets `RESEND_API_KEY` and `CONTACT_TO` are set with `wrangler secret put`. Without them the endpoint returns 503 and shows a "please call us" page. The demo business stays fictional: phone numbers in the ACMA 07 5550 xxxx drama range and `.example` email domains. | Resend Free sandbox rules. A fictional business avoids contacting real people. Approved by the coordinator |

## 2026-11-29 · Tooling

| # | Area | Decision | Why (short) |
|---|---|---|---|
| D15 | Browser tests | Playwright for all autonomous and CI browser tests, against localhost (Astro preview, `wrangler dev`, `vite preview`). Cloud threads use the Chromium pre-installed at `/opt/pw-browsers` (Playwright 1.63.0): pin `@playwright/test@1.63.0` or launch with `executablePath: '/opt/pw-browsers/chromium'`. Never run `playwright install` in a cloud thread. Claude in Chrome only for signed-in flows on Alex's Mac. | Tested 2026-11-28 in two fresh cloud threads: test passed with no install. Playwright download hosts return proxy 403. No setup script needed. |

## 2026-11-29 · Phase 2 (Design)

| # | Area | Decision | Why (short) |
|---|---|---|---|
| D14 | Design direction | **B · Subtropic** (`design/proposals/b-subtropic/`) becomes the universal design system in `packages/design-system`: its tokens, navigation (floating pill nav, Cmd+K palette, mobile dock), one-question enquiry flow with ballpark price range, and card-list Pulse dashboard. The ballpark range needs per-tenant price bands in Pulse (added to V1 scope). | Picked by Alex |

## 2026-11-28 · Site platform

| # | Area | Decision | Why (short) |
|---|---|---|---|
| D13 | Demo site | Built with **Astro 7**, hosted on **Cloudflare Workers** (static assets), not Cloudflare Pages. Design-system components stay framework-agnostic HTML/CSS so they port into Astro 7 components. | Set by Alex |

## 2026-11-28 · Phase 1 (Research)

Approved by the coordinator under Alex's delegation. Every item matches the recommendation in RESEARCH.md §9.

| # | Area | Decision | Why (short) |
|---|---|---|---|
| D1 | Database | Neon Free, Sydney (`aws-ap-southeast-2`), one project per environment, one branch per PR | Clean Hyperdrive path on Free, no 1-week pause, branching and 6 h restore included |
| D2 | Tenant isolation | Postgres RLS (`ENABLE` + `FORCE`), a transaction-local `app.tenant_id` set only in `withTenant()` in `packages/db`, explicit `tenant_id` filters, a non-owner app role without BYPASSRLS | Hyperdrive pools in transaction mode, so session state is unsafe. RLS backstops app bugs. |
| D3 | ORM | Drizzle + drizzle-kit, `pg` driver over Hyperdrive | Cloudflare's recommended pairing. SQL migrations kept in git. |
| D4 | Monorepo | pnpm workspaces + Turborepo + Changesets + tsup. API router: Hono. | Turborepo's documented publishing path |
| D5 | Package registry | npmjs public scope `@rebirth-wd` (overrides the brief's GitHub Packages default) | GitHub Packages needs a classic PAT even for public installs. The repo is already public. |
| D6 | Widget | `<pulse-enquiry>` custom element with an open Shadow DOM. A light-DOM `<form>` fallback posts to the site's own endpoint. Versioned CDN build served from the API Worker. | Best UX and performance. Still reaches the business if the API is down. |
| D7 | Dashboard | Vite + React SPA on Workers static assets. Clerk Organization = tenant. | No SSR inside the 10 ms CPU limit |
| D8 | Hosting | Site and dashboard on Workers static assets | Static asset requests are free and unlimited |
| D9 | Tracking | Journey kept in the browser and attached to the enquiry on submit. No per-page-view DB writes. | Protects the Neon CU-hours and Queues budgets. First-party only. |
| D10 | Cron and queues | One `*/15 * * * *` cron dispatching module jobs. Queues used for email jobs only. | 5 crons per account, 10k queue ops per day |
| D11 | Email sender | One Pulse sending domain, with `reply-to` set to the business | Resend Free allows 3 domains |
| D12 | Repo visibility | rebirth-pulse stays public | Free Actions, consistent with D5 |

Open VERIFY items (owner phase in brackets):
- Hyperdrive idle connections vs Neon suspend, and CU-hours [P5]
- R2 free quota for nightly `pg_dump` [P3]
- npm trusted publishing and provenance [P3]
- Hono bundle size and CPU [P3]
- Turnstile inside Shadow DOM [P5]
- Live tradie-marketplace flows [P2]
