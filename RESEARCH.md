# Rebirth Pulse: Phase 1 Research

Status: approved, decisions recorded in [DECISIONS.md](./DECISIONS.md) · Researched 2026-11-28 from current vendor docs (links inline) · Demo niche: premium kitchen and bathroom renovation, Brisbane.

Budget rule: $0. Anything paid is marked **PAID**. Anything not confirmed in docs is marked **VERIFY** with the phase where we test it.

---

## 0. TL;DR (recommended picks)

| Area | Pick |
|---|---|
| Database | **Neon** (Postgres, AWS Sydney `ap-southeast-2`) via **Hyperdrive** |
| Tenant isolation | Postgres **RLS** with a transaction-local tenant id, applied by one `withTenant()` wrapper in `packages/db`, plus explicit `tenant_id` filters. Both tested. |
| ORM / migrations | **Drizzle ORM** + **drizzle-kit** (SQL migrations in git), driver **node-postgres (`pg`)** |
| Monorepo | **pnpm workspaces + Turborepo + Changesets**, packages bundled with **tsup** |
| Package distribution | **npmjs.com public scope `@rebirth-wd`** (no install token anywhere). GitHub Packages is the fallback. See §4. This changes the brief's default. |
| Widget | **Custom element + Shadow DOM** (in-page, not iframe). Ships as an npm package and a versioned CDN script served by the API Worker. Works without JS as a plain `<form>`. |
| Dashboard app | **Vite + React SPA** on Workers static assets (no SSR, because of the 10 ms CPU limit) |
| Demo site | **Astro static output** on Workers static assets. One small on-demand endpoint for the fallback contact form. |
| Visitor tracking | Journey stored **in the browser** (first-party storage) and sent **with the enquiry**. No DB write per page view. |
| Cron | **One** cron trigger (every 15 min) that dispatches to registered module jobs |

---

## 1. Database: Neon vs Supabase

Clerk handles auth, so only the database itself is compared.

| Criterion | Neon (Free) | Supabase (Free) |
|---|---|---|
| Workers / Hyperdrive | Official guides on both sides. Use the **direct (unpooled)** string, because Hyperdrive does the pooling. [Neon guide](https://neon.com/docs/guides/cloudflare-hyperdrive) | Cloudflare says use the **Direct connection** string. [CF guide](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/supabase/) But the direct host is **IPv6 by default**. IPv4 needs the add-on (**PAID**, Pro only, about $4/mo). The free IPv4 path is the shared pooler, which CF advises against with Hyperdrive. [Supabase IPv4/IPv6](https://supabase.com/docs/guides/troubleshooting/supabase--your-network-ipv4-and-ipv6-compatibility-cHe3BP) |
| Idle behaviour | Scales to zero after 5 min idle and wakes "within a few hundred milliseconds". This can't be disabled on Free. [Scale to zero](https://neon.com/docs/introduction/scale-to-zero) | **Project pauses after 1 week of inactivity** and must be restored manually. A paused client DB means lost leads. [Pricing](https://supabase.com/pricing) |
| Compute | 100 CU-hours per project per month (about 400 h at 0.25 CU), autoscale up to 2 CU | Shared CPU, 500 MB RAM |
| Storage | 1 GB per project (20 GB total), 100 projects | 500 MB per project, 2 active projects |
| Egress | 5 GB per project per month | 5 GB + 5 GB cached |
| Branching (dev/preview) | **10 branches per project, included.** Official GitHub Actions to create, delete, reset and schema-diff a branch per PR. [Branching Actions](https://neon.com/docs/guides/branching-github-actions) | **Not included on Free.** Paid branches start at $0.01344 per hour. [Branching usage](https://supabase.com/docs/guides/platform/manage-your-usage/branching) |
| Backups | Instant restore window of **6 h** (1 GB of change history) and 1 manual snapshot | **No automatic backups, no PITR** on Free |
| Multi-tenant isolation | Standard Postgres RLS. Drizzle has `drizzle-orm/neon` helpers. [Drizzle RLS](https://orm.drizzle.team/docs/rls) | Standard Postgres RLS. Supabase helpers assume Supabase Auth JWTs, which we don't use. |
| Migrations | drizzle-kit (vendor-neutral) | drizzle-kit, or the Supabase CLI |
| Region | Sydney (`aws-ap-southeast-2`) [changelog](https://neon.com/docs/changelog/2024-02-02) | Not checked (not decisive) |
| Paid step-up | Usage-based | Pro $25/mo per org |

Sources: [Neon plans](https://neon.com/docs/introduction/plans), [Supabase pricing](https://supabase.com/pricing.md).

**Recommendation: Neon.** It has the clean Hyperdrive path on Free (no IPv6/IPv4 trap), never pauses for a week, includes branching per PR, and gives us room for one project per environment. Supabase's main extras (Auth, Storage, Realtime) are things we don't use.

**Neon risks and mitigations**
- **CU-hour budget.** If every page view woke the DB, the compute would stay up about 24/7 (720 h), more than the about 400 h budget. Mitigation: no per-page-view DB writes (§8), and the dashboard and enquiries are sporadic.
- **Idle connections.** Hyperdrive keeps origin connections idle for up to 10 min ([limits](https://developers.cloudflare.com/hyperdrive/platform/limits/)). **VERIFY (Phase 5):** whether pooled idle connections stop Neon from suspending. Measure CU-hours over 48 h.
- **Short backup window (6 h).** Add a nightly `pg_dump` in GitHub Actions to a private store, such as Cloudflare R2's free tier. **VERIFY (Phase 3):** the R2 free quota.

### Tenant isolation design

Hyperdrive pools in **transaction mode**. `SET` lasts only for one transaction or query, and connections are reset when they go back to the pool. [Connection pooling](https://developers.cloudflare.com/hyperdrive/concepts/connection-pooling/) So session-level tenant context is unsafe, and transaction-local context is the safe pattern. [ClickHouse multi-tenant guide](https://clickhouse.com/resources/engineering/multi-tenant-saas-postgres-architecture)

```
packages/db
  withTenant(tenantId, (tx) => ...)
    BEGIN
    SELECT set_config('app.tenant_id', $1, true)   -- transaction-local, parameterised
    ...queries...
    COMMIT
```

- The app connects as a **non-owner role without BYPASSRLS**. Every tenant table has `ENABLE` + `FORCE ROW LEVEL SECURITY` and the policy `tenant_id = current_setting('app.tenant_id')::uuid`.
- Repositories also add `where tenant_id = …` explicitly. RLS is the backstop for mistakes.
- Every owned table has a `(tenant_id, id)` unique index and composite FKs `(tenant_id, x_id)`, so rows can't link across tenants.
- `tenantId` comes only from verified sources: the Clerk org claim (dashboard) or the site key lookup (widget). It is never taken from the request body.
- Tests: tenant A tries to read, update or join to tenant B through both the repo layer and raw SQL under the app role. Expected result: 0 rows or an error.
- Cost: one extra round trip (BEGIN plus set_config) per request. That's acceptable at our volume.

## 2. Monorepo tooling and structure

**pnpm workspaces + Turborepo + Changesets.** Turborepo's own publishing guide recommends Changesets for versioning and publishing and tsup for bundling. Published packages build to `dist/` with `dependsOn: ["^build"]`. [Turborepo: publishing libraries](https://turborepo.dev/docs/guides/publishing-libraries)

```
rebirth-pulse/
  apps/
    api/            Cloudflare Worker (Hono router), feature modules below
      src/modules/{enquiries,tenants,tracking,notifications,followups,reports}/
        routes.ts  service.ts  schema.ts  jobs.ts  *.test.ts
      src/registry.ts   modules register routes, queue handlers, cron jobs here
    dashboard/      Vite + React SPA (Clerk), Workers static assets
  packages/
    design-system/  @rebirth-wd/design-system  (published)
    widget/         @rebirth-wd/pulse-widget   (published + CDN build)
    db/             schema, migrations, withTenant(), repositories (internal)
    shared/         types, Zod schemas, API client (published; the API contract)
  tooling/
    tsconfig/  eslint/  (internal config packages)
  .changeset/  turbo.json  pnpm-workspace.yaml  .env.example
```

- Adding a feature means adding a folder under `modules/` and one line in `registry.ts`. No edits to other modules.
- `packages/shared` is versioned with Changesets. A breaking schema change means a major bump (enforced in PR review and the changelog).
- `db` and the tooling packages are internal only (not published).
- Router: **Hono** is suggested for the API because it is small and Workers-native. **VERIFY (Phase 3):** bundle size and CPU per request.

## 3. ORM / query layer: Drizzle

- Cloudflare's Drizzle + Hyperdrive guide recommends **node-postgres (`pg`)**. Drizzle with Postgres.js over Hyperdrive is listed as a known issue. Create the client per request. [CF: Drizzle + Hyperdrive](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-drivers-and-libraries/drizzle-orm)
- Drizzle defines RLS in the schema with `pgPolicy`, `pgRole` and `pgTable.withRLS(...)`. drizzle-kit can manage roles (`entities.roles`). [Drizzle RLS](https://orm.drizzle.team/docs/rls)
- Migrations: `drizzle-kit generate` creates SQL that is committed in `packages/db/migrations`. CI applies it to the PR's Neon branch, and a deploy job applies it to `main`. Neon's schema-diff Action comments on PRs.
- Avoid features Hyperdrive doesn't support: SQL-level `PREPARE`, `LISTEN`/`NOTIFY`, session advisory locks. Use transaction-level locks if needed (for example in the cron job). [Supported features](https://developers.cloudflare.com/hyperdrive/reference/supported-databases-and-features/)
- Local dev: Wrangler `localConnectionString` pointing to a Neon dev branch. [Neon guide](https://neon.com/docs/guides/cloudflare-hyperdrive)

## 4. How the dummy repo consumes Pulse packages at $0

Fact check: **rebirth-pulse is a public repo**, so the code is already visible. That makes a public registry no more exposed than the repo.

| Option | Install auth | Cost | Cloudflare build setup | Verdict |
|---|---|---|---|---|
| **npmjs public `@rebirth-wd`** | None | Free for public | None | **Recommended** |
| GitHub Packages (npm) | **Always needs a token, even for public packages.** Only classic PATs are supported (`read:packages`). [GH docs](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-npm-registry) | Free for public. Private gets 500 MB storage and 1 GB transfer. [GH billing](https://docs.github.com/en/billing/concepts/product-billing/github-packages) | `.npmrc` with `//npm.pkg.github.com/:_authToken=${GH_PACKAGES_TOKEN}` plus a build env var on every client project. [CF private registry](https://developers.cloudflare.com/pages/how-to/npm-private-registry) | Fallback |
| Git dependency | Git creds if private | Free | Builds the monorepo inside each client build. Slow and brittle with workspaces. | No |
| CDN only | None | Free | Fine for the widget, but no types or design-system tokens | Widget only |

Why npmjs beats the default: every client site we clone would otherwise need a classic PAT (a broad, account-wide credential) stored in its Cloudflare build settings and on each dev machine. That adds friction to the "new client in under 1 hour" goal and creates a leak risk. npm public needs no tokens on the consumer side. Publishing uses an npm automation token in GitHub Actions only. **VERIFY (Phase 3):** trusted publishing or provenance setup on npm.

Versioning: Changesets gives semver, a `CHANGELOG.md` per package and a "Version Packages" PR. The dummy pins `^0.x`, and Renovate or manual bumps pull updates.

If you prefer to keep packages off npm, use GitHub Packages with:
- local dev: `~/.npmrc` holding a classic PAT (`read:packages`)
- CI: `GITHUB_TOKEN`, after granting the dummy repo read access to the package
- Cloudflare build: an env var referenced in the project `.npmrc`

## 5. Modern web UX techniques (browser support, Nov 2026)

Support is from [web-features explorer](https://web-platform-dx.github.io/web-features-explorer/).

| Technique | Support | Use it for | Fallback |
|---|---|---|---|
| View Transitions, same-document | **Baseline** (Chrome 111, Safari 18, Firefox 144) | Widget step changes, dashboard list to detail | Instant swap |
| View Transitions, cross-document (`@view-transition { navigation: auto }`) | Chrome/Edge 126, Safari 18.2. **Firefox: no** | Astro page-to-page transitions with zero JS | Normal navigation (fine) |
| Scroll-driven animations (`animation-timeline`) | **Baseline as of 2026-10-27** (Chrome 115, Safari 26, Firefox 159) | Header shrink on scroll, reveal-on-scroll, reading progress | `@supports` guard, static |
| Container queries | **Widely available** | Widget and cards that adapt to their slot, not the viewport (key for embedding) | None needed |
| Popover API | **Baseline** (Safari iOS 18.3+) | Menus, tooltips, mobile nav, quick-action menus | None needed |
| `<dialog>` + `showModal()` | Widely available | Lead detail on mobile, confirms | None needed |
| `dialog closedby` | **Safari: no** | Light-dismiss | Handle Esc and backdrop click in JS |
| Anchor positioning | Chrome 157, Safari 27. **Firefox: no** | Popover placement | Use an inset fallback position |
| `:user-valid` / `:user-invalid` | **Widely available** | Inline validation that only shows after interaction | None needed |
| `prefers-reduced-motion` | Widely available | Every animation token wraps in `@media (prefers-reduced-motion: no-preference)`. View transitions turn off under `reduce`. | n/a |
| Autofill (`autocomplete="name email tel postal-code address-level2"`, `inputmode`, `enterkeyhint`) | Universal | Phone and email steps fill in one tap | n/a |

Form UX rules backed by evidence:
- Use multi-step once there are 6 or more fields. Ask easy questions first, show labelled stage progress (not just a percentage), keep to 3 to 5 steps, and **persist inputs between steps**. Fixing input loss alone lifted conversion by up to 10%. [Zuko](https://zuko.io/blog/single-page-or-multi-step-form)
- Keep the step count stable, make past steps clickable, never make future steps clickable, and use "Step X of Y" on mobile. [Baymard](https://baymard.com/blog/progress-indicator-ui-ux)
- Ask one question per page when answers branch. [GOV.UK question pages](https://design-system.service.gov.uk/patterns/question-pages)

Proposed widget flow for the niche (4 steps): **Project** (kitchen, bathroom, both, laundry; tap cards) → **Scope and budget** (budget bands, timeframe) → **Location** (suburb autocomplete with postcode) → **Contact** (name, phone, email with autofill, plus consent). Progress is saved to `localStorage` per site key.

## 6. Best-in-class navigation and enquiry flows

| Example | What makes it work |
|---|---|
| **Linear** | `Cmd/Ctrl+K` command menu for every action, `G then I`-style jump keys, `/` to search, and direct ID lookup. The keyboard never leaves home row. [Linear guide](https://linear.app/enablement/guide/navigating-linear) |
| **Stripe Dashboard** | One search box understands filters (`status:`, `amount:>`, `date:last week`), and every search is a shareable URL. [Stripe search](https://docs.stripe.com/dashboard/search) Copy for Pulse: `status:new suburb:paddington value:>30000`. |
| **Vercel-style dashboards** | Dense list, status dot plus relative time, and the row's primary action one click away. Copy the pattern only (no Vercel hosting). |
| **AU tradie marketplaces (hipages, Oneflare, Airtasker)** | Job request starts from a "what do you need?" choice and collects job details before contact details, so commitment comes before personal info. Overview: [CHOICE](https://www.choice.com.au/home-improvement/building-and-renovating/design-and-trades/articles/find-a-tradie-websites). **VERIFY (Phase 2):** walk the live flows for exact step order. |
| **Premium reno sites (pattern)** | Full-bleed project photography, a project gallery filterable by room and style, and a persistent "Start your project" CTA that opens step 1 of the enquiry in place. (Observed pattern across local renovators listed on Houzz AU. Specific sites will be picked in Phase 2.) |

Pulse dashboard triage target: open the app, see the **New** leads sorted by age, then `J/K` to move, `C` for contacted, `E` to set value, `N` for a note, `Enter` to open. A lead older than 24 h without contact gets a visible flag (same rule as the cron).

## 7. Widget embed: Web Component vs script + iframe

| | Custom element + Shadow DOM | Script-injected iframe |
|---|---|---|
| Style isolation | Strong but leaky: inherited props (font, colour, line-height), `rem` (resolves against host `<html>`) and CSS custom properties cross the boundary. ID references (`aria-labelledby`, `for`) don't cross either. [Shadow DOM gaps](https://dev.to/michael-yousrie/things-shadow-dom-does-not-isolate-3jj3) Fix: `:host{all:initial}`, px/em units, keep the whole form inside one root. | Total |
| Theming per client | Easy: design-system CSS variables pass through the boundary on purpose | Must pass the theme via URL or postMessage |
| Performance | One small script and no extra document. Can render server-side in Astro. | Extra document, layout and height-sync script. Slower first paint. |
| UX / a11y | Native focus order, autofill, smooth view transitions | Height jumps, nested scroll, autofill quirks |
| Security | Runs in the host's origin, so it trusts the host (fine, since the host is our client site). API calls go to Pulse with the site key plus Turnstile. | Strongest isolation from hostile hosts |

**Pick: custom element `<pulse-enquiry site-key="…">` with an open Shadow DOM.** Our hosts are our own client sites, so we don't need iframe-grade isolation, and UX and Lighthouse matter more. Graceful degradation:
1. In light DOM, the element wraps a real `<form method="post" action="/api/contact">` with the same fields and a honeypot. Without JS, or if the Pulse API fails its health check, that form is what the visitor uses.
2. `/api/contact` is a tiny Astro endpoint on the *site's own* Worker. It sends the enquiry straight to the business via Resend, so it still works if the Pulse API is down. It also shows the phone number and a `mailto:` link.
3. Turnstile: render explicitly into a slotted light-DOM element. **VERIFY (Phase 5):** behaviour inside Shadow DOM.
4. The CDN build is served at `api…/widget/v1/pulse.js` (immutable, versioned path) from the API Worker's static assets. Static asset requests are free.

## 8. Free-tier limits that shape the architecture

| Service | Limit (Free) | Design response |
|---|---|---|
| Workers | **10 ms CPU** per HTTP request and per cron run, 100k requests per day, 50 subrequests per invocation, 128 MB. [Limits](https://developers.cloudflare.com/workers/platform/limits/) | No SSR for the dashboard (SPA). Site is static. Keep the API handlers thin: validate, write, enqueue. Email rendering is plain HTML templates, not React rendering at runtime. |
| Static assets | Free and unlimited. [Pricing](https://developers.cloudflare.com/workers/platform/pricing/) | Site, dashboard and widget CDN are all static assets |
| Cron Triggers | **5 per account** (shared across every client and env) | **One** `*/15 * * * *` trigger. `registry.ts` dispatches to module jobs (24 h follow-up now; reports later). |
| Queues | **10,000 ops per day** (about 3 ops per message, so about 3,300 messages per day), **24 h retention**. [Changelog](https://developers.cloudflare.com/changelog/2026-02-04-queues-free-plan/) | Queue only email jobs (2 to 3 per enquiry). Never queue page views. |
| Hyperdrive | 100k queries per day, 10 configs, about 20 origin connections, 60 s query limit. [Pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/), [Limits](https://developers.cloudflare.com/hyperdrive/platform/limits/) | Page views never hit the DB |
| Workers Builds | 3,000 min per month, **1 concurrent build**. [Limits](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/) | Use Turborepo caching and only build changed apps |
| Neon | 100 CU-h per project, 1 GB, 6 h restore | See §1 |
| Resend | **100 emails per day**, 3,000 per month, 3 domains, 10 req/s. [Quotas](https://resend.com/docs/knowledge-base/account-quotas-and-limits) | About 33 enquiries per day across **all** tenants (lead confirmation + business alert + possible follow-up). Send from one Pulse domain with `reply-to` set to the business, so client domains don't need verifying. **PAID when we pass about 30 leads per day (Resend Pro).** |
| Turnstile | 20 widgets, 10 hostnames per widget, unlimited challenges. [Plans](https://developers.cloudflare.com/turnstile/plans) | One widget per 10 client domains. Plan for the 20-widget cap at about 200 sites. |
| Clerk | 50k MRU, **100 orgs per month**, 20 members per org. Clerk branding stays. [Pricing](https://clerk.com/pricing) | One Clerk Organization per tenant, mapped to `tenants.clerk_org_id`. **PAID beyond 100 active tenant orgs, or to remove branding** (Pro $25/mo). |
| Sentry | 5k errors, 5M spans, 50 replays, **1 user**. [Pricing](https://sentry.io/pricing/) | Only one of you can log in on Free. Sample spans low and drop replays. **PAID for a second seat.** |
| GitHub Actions | Public repos run standard runners free | CI on every PR in both repos |

**First-party tracking with no DB cost:** the widget script keeps the session journey in `localStorage`: landing page, referrer, UTM, pages and timestamps (capped at 50 entries), and device class. It's sent once, inside the enquiry payload. Nothing leaves the site until the visitor submits, which keeps the Privacy Act story simple. Disclose it in the consent text and privacy policy. If we later want aggregate page-view stats, **VERIFY:** Workers Analytics Engine's free allowance.

**Email compliance (affects templates):** the Spam Act requires a working, free, no-login unsubscribe that is honoured within 5 working days and keeps working for at least 30 days. [ACMA fact sheet](https://acma.gov.au/sites/default/files/2024-05/Fact%20sheet%20-%20email%20and%20SMS%20unsubscribe%20rules.pdf) Every lead-facing email gets a signed one-click unsubscribe link handled by the API.

## 9. Recommended decisions (approved, see DECISIONS.md)

| # | Decision | Recommended pick |
|---|---|---|
| 1 | Database | **Neon** Free, Sydney region, one project per environment (prod, dev), one branch per PR |
| 2 | Tenant isolation | **RLS + transaction-local `app.tenant_id`** via a single `withTenant()`, plus explicit filters, non-owner app role, `FORCE RLS` |
| 3 | ORM | **Drizzle + drizzle-kit**, `pg` driver over Hyperdrive |
| 4 | Monorepo | **pnpm + Turborepo + Changesets + tsup**, structure in §2, API router **Hono** |
| 5 | Package registry | **npmjs public `@rebirth-wd`** (changes the brief's GitHub Packages default. Reason: no tokens in client builds, and the repo is already public) |
| 6 | Widget | **Custom element + Shadow DOM**, light-DOM `<form>` fallback posting to the site's own endpoint |
| 7 | Dashboard framework | **Vite + React SPA** on Workers static assets, Clerk Organizations = tenants |
| 8 | Hosting | Site and dashboard on **Workers static assets** (official Astro guide targets Workers; Pages would also work) |
| 9 | Tracking | **Client-side journey attached on submit**, no per-page-view writes |
| 10 | Cron and queues | **One 15-min cron** dispatcher, Queues for email only |
| 11 | Email sender | **One Pulse sending domain**, `reply-to` set to the business |
| 12 | Repo visibility | rebirth-pulse is **public** now. Keep it public (free Actions, and it matches npm public) unless you want the code private. |

Paid triggers to watch: Resend at about 30 leads per day, Clerk at more than 100 tenant orgs, Sentry for a second seat, Supabase-style add-ons (avoided by choosing Neon).
