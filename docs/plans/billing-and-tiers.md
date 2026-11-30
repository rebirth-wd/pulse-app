# Plan: Pulse as the site back end, with free and paid tiers (Stripe)

Status: **steps 1, 2 and 4 of §10 are built** (entitlements and gating, self-serve Free signup, Stripe Checkout, portal and webhook in test mode with billing switched off). The §12 questions were settled with reversible defaults, recorded as D32-D36 and D40 in [DECISIONS.md](../../DECISIONS.md); Alex approved them on 2026-11-30. Not built: the analytics, content and AI modules (steps 3, 5, 6; D37-D39 stay proposals), an operator "comp plan" screen, and site setup for self-serve tenants. No Stripe account or Stripe resources exist yet.

> **Checkpoint 2026-11-29.** To switch billing on in test mode: Alex creates a Stripe account and adds a test-mode secret key as the GitHub secret `STRIPE_SECRET_KEY`; the next API deploy sets up Stripe test mode (products, prices, portal, webhook) and the Worker's secrets; then `BILLING_MODE` in `apps/api/wrangler.jsonc` goes from `off` to `test`. Where this document and the code differ, DECISIONS.md and the code win (for example the webhook handles only the three `customer.subscription.*` events).

Researched 2026-11-29 from current vendor docs (links inline). **PAID** marks anything that costs money beyond Stripe's per-transaction fees. **VERIFY** marks things to test at build time.

---

## 0. TL;DR

- **Product shape.** Pulse becomes each business's website back end. One tenant gets **modules**: Analytics (free), Enquiries, Site content (gallery, products, blog), AI. A tenant's **plan** turns modules on. Adding a module is still one folder plus one registry line, plus one entry in the plan catalogue.
- **Free tier = analytics only**, from a source that never touches our Worker per page view: **Cloudflare Web Analytics** for sites Rebirth hosts and **GA4** (the business adds Pulse's service account as a Viewer) for everyone else. A cron job pulls daily totals into Neon. Page views never hit the Worker or the DB (D9 holds).
- **Billing = Stripe Checkout + Customer Portal + one signed webhook** into the API Worker. No stripe-node SDK needed (form-encoded `fetch` plus WebCrypto HMAC). Webhook CPU is about 1 ms.
- **Entitlements** are computed in the database from plan, operator overrides and suspension, and returned by the same SECURITY DEFINER call that already maps a Clerk org to a tenant (D25). So there is no extra query per request.
- **Self-serve vs operator approval.** A self-serve signup gets a new **free, analytics-only** tenant automatically. It can't send email or take enquiries, so strangers cost almost nothing. Paying through Stripe unlocks modules automatically. Linking an org to an **existing** tenant (a Rebirth-built client) still needs operator approval, and the operator keeps suspend/resume, which overrides billing.
- **Clerk's 100-org cap counts only orgs with 2+ members** (MRO). A one-person free tenant does not count. Free = 1 seat, so the cap only bites at about 100 paying teams.
- **Costs besides Stripe card fees:** Stripe Billing takes **0.7% of subscription volume** (PAID, unavoidable with Stripe subscriptions). Stripe Tax (0.5%) is avoided by using a fixed GST tax rate. Other triggers: Clerk B2B add-on above 100 MROs, Workers Paid (US$5/mo) once AI use passes 10k Neurons/day, R2 above 10 GB.

## 1. Product model

| Module key | What the business gets | Built today? |
|---|---|---|
| `analytics` | Visitors, page views, top pages, referrers, devices, countries, 30/90-day trend. Read-only. | No |
| `enquiries` | The `<pulse-enquiry>` widget, lead inbox, alerts, 24 h follow-ups, form settings | Yes (Phases 5-6) |
| `content` | Edit gallery images, shop products (catalogue only) and blog posts. Publishing rebuilds the site. | No |
| `ai` | Draft a reply to a lead, draft a blog post, write image alt text | No |

A tenant is one business. It has one or more sites and one Clerk org. Rebirth-built client sites and self-serve businesses are both tenants. They differ only in how they were linked and how they pay.

## 2. Tiers and prices (Alex's pick)

These are suggestions, not market research. Prices are AUD per month and **GST-inclusive** (the Australian Consumer Law expects the total price shown). Annual billing would be 10× monthly ("2 months free").

**Option A: ladder (recommended).** Each step unlocks one module, so it is easy to explain and to upsell.

| Tier | Modules | Seats | Sites | AI | Price |
|---|---|---|---|---|---|
| Free | analytics | 1 | 1 | none | $0 |
| Leads | + enquiries | 3 | 1 | none | $29 |
| Site | + content | 5 | 1 | none | $59 |
| Pro | + ai | 10 | 2 | daily cap | $99 |

**Option B: two paid tiers.** Free, Essentials $39 (enquiries + content), Pro $79 (+ ai). Simpler, but less room to upsell.

**Option C: add-ons.** Free, then each module $19-29 a month on its own. The most flexible, but the hardest to explain and it makes more Stripe line items.

**Managed (all options).** Rebirth retainer clients get any module set, comped by the operator. They pay Alex's retainer invoice, not Stripe. No Stripe fee and no Stripe customer.

What Stripe takes per month (domestic card 1.65% + A$0.30 from 1 Oct 2026, plus Billing 0.7%):

| Price | Card fee | Billing 0.7% | Total | Share |
|---|---|---|---|---|
| $29 | $0.78 | $0.20 | $0.98 | 3.4% |
| $59 | $1.27 | $0.41 | $1.68 | 2.8% |
| $99 | $1.93 | $0.69 | $2.62 | 2.6% |

International cards are 3.5% + A$0.30 until 1 Apr 2027, then 2.8% + A$0.30. Sources: [Stripe AU card pricing from Oct 2026](https://support.stripe.com/questions/updates-to-card-pricing-in-australia-from-october-2026), [Stripe pricing (Billing 0.7%, Tax 0.5%)](https://stripe.com/en-gb-sg/pricing).

## 3. Entitlements (the gating layer)

### Source of truth

- **Plan catalogue in code**, `packages/shared/src/plans.ts`: plan id to module keys and limits (seats, sites, AI per day). It is versioned with the contract. Stripe Price ids are not in it: the API maps Stripe `lookup_key`s (for example `pulse_leads_monthly`) to plan ids, so test and live modes share one catalogue.
- **DB, owned per tenant (RLS ENABLE + FORCE, D2):**
  - `subscriptions`: `tenant_id` (PK), `plan`, `source` (`stripe` | `operator` | `free`), `status`, `stripe_customer_id` (unique), `stripe_subscription_id`, `current_period_end`, `cancel_at_period_end`, `stripe_event_at` (last applied event time), `updated_at`.
  - `entitlement_overrides`: `tenant_id`, `module`, `granted` (true or false), `reason`, `by_user_id`, `created_at`. The operator comps or removes a module without touching Stripe.
  - Suspension comes from the operator thread (`tenants.suspended_at` or equivalent). Suspended means no modules.
- **Effective modules** = suspended ? none : (plan modules ∪ granted overrides) − revoked overrides. Status `past_due` keeps the plan during Stripe's retry window. `unpaid`, `canceled` or `incomplete_expired` falls back to Free.

### How it is enforced

- **One lookup.** Extend D25's SECURITY DEFINER `pulse_tenant_for_clerk_org()` (or add `pulse_tenant_context()`) to return `tenant_id` **and** the effective module array. `c.var.auth` gains `modules: ModuleKey[]`. It costs no extra round trip.
- **Modules declare what they need.** `PulseModule` gets `requires?: ModuleKey`. `createApp` wraps that module's `/dashboard/*` routes in `requireModule()`, which answers `402 {error: "module_locked", module}`. Modules contain no plan logic, so adding a module touches nothing else.
- **Public routes.** The site-key lookup (`findSiteKey`, D19) also returns the tenant's modules. Without `enquiries`, `GET /v1/widget-config` returns `{enabled: false}` and `POST /v1/enquiries` returns 402. The widget then shows its light-DOM fallback form, which posts to the site's own `/api/contact` (D6). **A downgrade never loses a lead.**
- **Cron jobs.** Each SECURITY DEFINER "tenants with work" function (for example `pulse_tenants_with_overdue`) filters on the module, so free tenants never get follow-ups.
- **Dashboard.** Each entry in `src/features/registry.ts` declares `requires`. Locked features show an "Upgrade to Leads" card instead of hiding, so the business sees what it is missing.
- **Data is kept on downgrade.** Leads, content and analytics stay in the DB, and editing is locked. The live site keeps its last published content, because it is static.

## 4. Stripe integration

Stripe account: Alex creates it (AU, ABN, bank account, identity check). This is a step only Alex can do. Everything is built and tested in **test mode** first.

### Setup (scripted, idempotent)

`pnpm --filter @rebirth-wd/api stripe:sync` reads the plan catalogue and creates or updates Products and Prices by `lookup_key`, the Customer Portal configuration, and the webhook endpoint. It runs against test mode from a cloud thread, if `api.stripe.com` is reachable (VERIFY: proxy), or else from Alex's Mac. Live mode is set up once, by hand.

### Flows

1. **Upgrade.** An org admin clicks a plan, then `POST /v1/dashboard/billing/checkout {plan}` (`requireAdmin`). The Worker creates a Checkout Session (`mode=subscription`, existing `customer` reused, `client_reference_id` and `subscription_data.metadata.tenant_id` = tenant id from the token, never the body, `tax_id_collection` for an ABN, `billing_address_collection=required`, success and cancel URLs from `DASHBOARD_ORIGINS`). It returns the URL and the SPA redirects.
2. **Manage.** `POST /v1/dashboard/billing/portal` creates a Billing Portal session. In the portal, the business changes plan, updates its card, cancels at period end, and downloads invoices. We build no card UI.
3. **Webhook.** `POST /v1/billing/stripe/webhook` (public, signed):
   - Read the raw body and verify `Stripe-Signature` (HMAC-SHA256 via WebCrypto, 5-minute tolerance, constant-time compare). About 1 ms CPU.
   - Record the event id in `billing_events` (owner-only table, insert through a SECURITY DEFINER function). Duplicates return 200 at once.
   - Handle `checkout.session.completed`, `customer.subscription.created|updated|deleted`, `invoice.paid` and `invoice.payment_failed`. Map them to `subscriptions` through SECURITY DEFINER `pulse_billing_apply(tenant_id, …)`. It checks that the tenant exists and that `stripe_customer_id` matches, and ignores events older than `stripe_event_at` (Stripe does not guarantee order). `pulse_app` gets no cross-tenant write.
   - Return 2xx fast. Stripe retries failed deliveries for up to 3 days.
4. **Emails.** Stripe sends receipts, upcoming-renewal and failed-payment emails itself (turned on in Stripe settings). This uses **none of the Resend 100/day quota**.

### Worker config

- Secrets `STRIPE_SECRET_KEY` (a **restricted key**: Checkout Sessions, Billing Portal, Customers, Subscriptions read) and `STRIPE_WEBHOOK_SECRET`. The deploy workflow refreshes them from GitHub secrets, like `RESEND_API_KEY`.
- Var `BILLING_MODE`: `off` (tests, E2E, and while no Stripe account exists: a "Needs Alex" item), `test`, `live`. It mirrors `EMAIL_MODE`.
- No stripe-node by default: about 4 REST calls, form-encoded. VERIFY its bundle size if we ever want it.

### Why not Clerk Billing

Clerk Billing also runs on Stripe, but it adds **its own 0.7%** on top of Stripe's fees, ties plans to the auth vendor, and we'd lose the operator comp and override model. ([Clerk pricing](https://clerk.com/pricing))

## 5. Signup, Clerk orgs and operator approval

### Two ways in

| Path | Who | How the tenant appears | Who approves |
|---|---|---|---|
| **Self-serve** | Any business | Signs up, creates an org, presses **Start free**, and a new Free tenant is created for that org | Nobody. Free is analytics-only, so nothing can send email or take leads. |
| **Rebirth client** | Sites Alex builds | Signs up, presses **Link this business**, and the request appears in the operator bell (operator thread) | Operator, who picks the existing tenant |

- **Start free** calls SECURITY DEFINER `pulse_self_provision(org_id, name)`. It makes at most one tenant per org, enforced by the existing unique `clerk_org_id`, and creates no site key, so no widget and no email. Rate-limited per user (VERIFY: Workers rate limiting binding on Free, otherwise a DB counter).
- **Paying needs no approval.** A completed Checkout is proof enough, and the webhook flips entitlements. The operator still sees every new paying tenant in the bell.
- **The operator keeps the final say.** Suspend and resume override any plan (the "not active" page from the operator thread). Comp grants Managed. Unlink stays for fixing a wrong link. Every action is audited, as the operator thread already does.
- **Merging a self-serve tenant into a Rebirth one** (a business that started free and then hired Alex) is an operator action: move the site and subscription to the existing tenant. It is rare, so build it later.

### The 100-org free cap

Clerk counts **MROs**: orgs with at least 2 members, one of whom is a retained user that month. 100 MROs are free. Above that there is a one-month grace period, then the **B2B Authentication add-on (PAID)**. Members per org are capped at 20 without it. ([Clerk pricing](https://clerk.com/pricing))

- Free = 1 seat, so free tenants **never count** toward the 100.
- Paid seats (3, 5 or 10) make an org an MRO, so the cap is about **100 paying teams**. At $29 or more each, that is at least about A$2,900 a month, and the add-on is affordable well before then. A cost alert at 80 MROs is part of the operator overview.
- Seat enforcement: Clerk org `max_allowed_memberships` can only be set through Clerk's Backend API, which needs the Clerk secret key. **D25 says the Worker holds no Clerk secret.** There are two choices (see §12, question 2):
  1. (Recommended) Set the instance default to 1 member. The billing webhook raises a paid org's limit through the Backend API, using a **restricted** Clerk secret held only for that call. This changes D25.
  2. Keep D25. Hide the invite UI on Free and let the API refuse a second member's token on Free. This is soft: an invite made through Clerk's own UI still creates an MRO.

## 6. Free tier: analytics sources

The rule from D9 stands: **page views never hit our Worker or Neon.** We pull daily totals from a vendor that collects for free.

| Option | Cost to us per page view | Limits | Fit |
|---|---|---|---|
| **Cloudflare Web Analytics**, sites on Alex's Cloudflare account | None. The beacon goes to Cloudflare, not our Worker. | **Unlimited sites if proxied through a zone on our account. Only 10 non-proxied sites.** ([limits](https://developers.cloudflare.com/web-analytics/limits/)) Read via the GraphQL Analytics API with an Account Analytics Read token. | **Rebirth-hosted client sites.** Cookieless, no consent banner. VERIFY whether a `*.workers.dev` site counts as proxied. Client custom domains on our zones will. |
| **GA4 (bring your own)** | None | Google Data API quotas per property per day and hour ([quotas](https://developers.google.com/analytics/devguides/reporting/data/v1/quotas)). VERIFY the numbers at build. | **Self-serve businesses.** They add Pulse's Google service-account email as a Viewer on their GA4 property. No OAuth consent screen and no Google app verification. The Worker signs a JWT (RS256, WebCrypto) to get a token. |
| Workers Analytics Engine with our own beacon | **One Worker request per page view**, against the 100k/day account-wide cap shared with the API | 100k data points written and 10k reads per day on Workers Free, 3-month retention ([pricing](https://developers.cloudflare.com/analytics/analytics-engine/pricing/)) | No. It breaks D9 and would cap the whole platform at well under 100k page views a day. Revisit on Workers Paid. |
| Self-hosted Plausible or Umami | Needs a server | Not free | No |

**Design.**
- New module `apps/api/src/modules/analytics/` with one adapter per source (`cloudflare.ts`, `ga4.ts`) behind one interface `fetchDaily(site, date) → DailyStats`.
- Table `analytics_daily(tenant_id, site_id, date, metric, dimension, value)`, RLS. About 50 rows per site per day, so 1,000 sites a year is about 18M rows. Neon Free's 1 GB fits about 2 years at that size. Roll up to monthly after 13 months.
- Cron (D10, the existing `*/15` trigger): each run takes the next batch of sites not yet synced for yesterday, at most 10 per run. That is 960 sites a day inside 50 subrequests and the 10 ms CPU (I/O wait doesn't count, and parsing a small JSON report is well under 1 ms). The cron already wakes Neon every 15 minutes for follow-ups, so **this adds no Neon wake-ups**.
- The dashboard reads only `analytics_daily`. No vendor call happens on page load.
- Credentials: the Cloudflare analytics token and the Google service-account key are Worker secrets. Per-site config (`cf_site_tag` or `ga4_property_id`) lives on `sites`.

## 7. Paid module: site content edits

**Goal.** A business adds a gallery photo, a product or a blog post in Pulse, presses Publish, and its Astro site shows it a few minutes later. Sites stay static (D8, D13, Lighthouse 95+).

- **Store.** `content_items(tenant_id, site_id, collection, slug, status draft|published, data jsonb, position, updated_at)`, RLS. Collections and their Zod schemas (`gallery`, `products`, `posts`) live in `packages/shared`, so the dashboard and the site build validate the same shape.
- **Images.** Upload to R2 bucket `pulse-media` under `tenant/<id>/…` through the API (R2 binding, streamed, size and type checked). The site build pulls them through `astro:assets` remote images, so resizing happens at build time for free. R2 Free covers 10 GB, 1M writes and 10M reads a month ([pricing](https://developers.cloudflare.com/workers/platform/pricing/)). **PAID** above that ($0.015 per GB-month). VERIFY whether enabling R2 needs a card on file.
- **How edits reach the site.**
  1. Public read endpoint `GET /v1/content/:siteKey/:collection` (published items only, edge-cached, like D21).
  2. The template (pulse-site) gets an Astro content loader, `src/content/pulse.ts`, that reads it at build time. The site key is already in `site.config.ts`, so clone-and-swap stays four files.
  3. Publish sets `sites.content_dirty_at`. The cron (D10), or a rate-limited **Publish now**, triggers one rebuild per dirty site: a GitHub `repository_dispatch` to the site repo's deploy workflow (pulse-site deploys with GitHub Actions), or a Workers Builds Deploy Hook for sites built by Cloudflare ([deploy hooks](https://developers.cloudflare.com/workers/ci-cd/builds/deploy-hooks/), at most 10 builds a minute per Worker). The hook URL or a fine-grained GitHub token is stored per site as an encrypted secret.
  4. Debouncing means 20 edits make 1 build. GitHub Actions is free for public repos and 2,000 minutes a month for private ones. A site build is about 1-2 minutes.
- **Shop products** are a catalogue (name, photo, price, "Enquire" or an optional Stripe Payment Link the business owns). Taking payments for a client's shop means Stripe Connect, which is a separate project and out of scope.

## 8. Paid module: AI

- **Workers AI** binding. The free allocation is **10,000 Neurons a day for the whole account** ([pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)). Some large models now need Workers Paid. Use a Free-plan model (for example `@cf/zai-org/glm-4.7-flash`).
- Features: draft a reply to a lead, draft a blog post from bullet points, alt text for gallery images. Always a draft for a human to approve, never auto-sent.
- Per-tenant daily cap from the plan catalogue, metered in `ai_usage(tenant_id, date, neurons)`. Over the cap returns "try again tomorrow".
- **PAID trigger:** once paying tenants together need more than 10k Neurons a day, Workers Paid (US$5/mo plus $0.011 per 1,000 Neurons). Pro revenue covers it.
- Privacy: lead text sent to the model stays in Cloudflare. Disclose it in Pulse's privacy policy.

## 9. Compliance

**GST and invoicing.**
- GST registration is required at A$75k turnover. Below that it is optional. **Alex's call, ideally with an accountant** (§12, question 3).
- Not registered: prices are shown as "$29/mo (no GST)", or just $29, and Stripe invoices carry no tax line. Don't title them "Tax invoice".
- Registered: add one Stripe **Tax Rate** (GST 10%, inclusive, AU). Fixed tax rates are free, unlike Stripe Tax's 0.5%. Name invoices "Tax invoice" and add Alex's ABN and business name in the invoice settings. Checkout collects the customer's ABN (`tax_id_collection`, `au_abn`) so they can claim the credit.
- Prices are always shown GST-inclusive in Pulse.

**Privacy Act.**
- Signup and Checkout collect business contact details: add Privacy Act consent wording and a link to Pulse's privacy policy on the signup and billing screens.
- Pulse's privacy policy names Stripe (US, overseas disclosure under APP 8), Clerk, Cloudflare and Google (if GA4 is connected).
- Pulse stores only **aggregate** analytics, never visitor-level data. Cloudflare Web Analytics is cookieless. GA4 consent on a client's site is the client's own setup, and our onboarding note says so.

**Spam Act.**
- Billing emails (receipts, failed payments) are factual and transactional. Stripe sends them.
- Any Pulse marketing or onboarding nurture email to free signups needs consent at signup plus a one-click unsubscribe. Reuse the existing signed-unsubscribe module.

**Consumer law (ACL).**
- Self-serve cancel in the portal, cancel at period end.
- Show the renewal price and interval before Checkout.
- Terms of Service checked against the unfair contract terms rules for small business contracts (penalties since Nov 2023). Legal review of the terms is a "Needs Alex" item; until then the terms page ships as a labelled draft.

## 10. Build order (each step is one PR with tests)

1. **Entitlements, no Stripe.** Plan catalogue, `subscriptions` and `entitlement_overrides` tables, the extended tenant-context function, `requires` on modules and SPA features, widget fallback on a locked tenant, an operator "comp plan" action. Tenant #1 = Managed (all modules). Tests: tenant A/B isolation for each new repository, a locked module returns 402, the widget falls back.
2. **Self-serve free signup.** `pulse_self_provision`, a Start free screen, rate limit, consent wording.
3. **Analytics module.** Cloudflare adapter first (tenant #1's site), then GA4. Cron batching, dashboard charts.
4. **Stripe billing, test mode.** Checkout, portal, webhook, `stripe:sync`. `BILLING_MODE=off` in CI.
5. **Content module.** Store, R2 uploads, public read, pulse-site content loader, rebuild trigger.
6. **AI module.**

**Testing (no quotas burned).**
- Webhook tests sign payloads with a throwaway secret using the same HMAC code. Stripe REST calls are mocked with `fetch` stubs. Analytics vendors are mocked.
- E2E runs with `BILLING_MODE=off` plus seeded `subscriptions` rows.
- One manual end-to-end in Stripe **test mode** (card `4242 4242 4242 4242`) once Alex's Stripe account exists. Never a live charge from tests.

## 11. Decisions as first proposed (the final wording is in DECISIONS.md)

| # | Area | Proposed decision | Why (short) |
|---|---|---|---|
| D32 | Product model | Pulse is the site back end. Features are modules with keys (`analytics`, `enquiries`, `content`, `ai`). A plan catalogue in `@rebirth-wd/shared` maps plans to modules and limits. | One place to add a module and its price. Modules stay free of plan logic. |
| D33 | Entitlements | Effective modules = plan ∪ operator grants − revocations, none if suspended. They are returned by the SECURITY DEFINER tenant-context lookup with the tenant id (extends D25 and D19). `PulseModule.requires` and SPA `requires` gate routes and features (402 `module_locked`). Locked enquiries make the widget fall back to the site form (D6). | No extra query per request. No lead is ever lost on downgrade. |
| D34 | Billing | Stripe Checkout (subscriptions) plus Customer Portal plus one signed webhook into the API Worker. Plain `fetch`, WebCrypto HMAC, idempotent `billing_events`, ordered by event time. Writes go through SECURITY DEFINER. `BILLING_MODE` is off, test or live. Stripe sends billing emails. Not Clerk Billing. | Per-transaction fees only (+0.7% Billing). About 1 ms CPU. No Resend quota. |
| D35 | Signup | Self-serve signup provisions a Free, analytics-only tenant with no site key. Linking to an existing tenant still needs operator approval (operator thread). Paying unlocks modules without approval. Operator suspend and comp override billing. | Strangers can't use email or leads. Alex still gates Rebirth tenants. |
| D36 | Seats and Clerk | Free = 1 seat, so it never counts as a Clerk MRO. Paid seats per plan. Seat limit enforced by [option 1 or 2, §5]. Alert at 80 MROs. | Keeps the 100-MRO free cap for paying teams only. |
| D37 | Analytics source | Daily aggregates pulled by the `*/15` cron into `analytics_daily`, about 10 sites per run. Cloudflare Web Analytics for Rebirth-hosted sites, GA4 via a service-account Viewer for self-serve. No own beacon (D9). | Zero Worker requests per page view. No new Neon wake-ups. |
| D38 | Content | Content in Postgres (`content_items`, RLS), images in R2, a public published-content endpoint, an Astro build-time loader in the template, and a debounced rebuild (cron or Publish now) through `repository_dispatch` or a Deploy Hook. | Sites stay static and fast. 20 edits make 1 build. |
| D39 | AI | Workers AI, Free-plan models, drafts only, per-tenant daily caps metered in the DB. | Inside the 10k Neurons a day, with a clear paid trigger. |
| D40 | Tax | No Stripe Tax. One fixed GST 10% inclusive Tax Rate if Alex registers. ABN collected at Checkout. Prices shown GST-inclusive. | Saves 0.5% per transaction. Meets AU tax-invoice rules. |

## 12. Questions settled with reversible defaults (D32-D36, D40)

1. **Tiers and prices:** Option A, B or C (§2)? Names are open too.
2. **Seat limits:** allow a restricted Clerk secret in the Worker to enforce seats (changes D25), or keep soft enforcement?
3. **GST:** are you GST-registered, or planning to be? This changes invoice wording only.
4. **Stripe account:** you create it when you're ready (AU, ABN, bank). Until then everything is built and tested with `BILLING_MODE=off`.
5. **Order vs Phase 7:** start this after Phase 7 (integration, perf, a11y) and Phase 8 (docs), or interleave step 1 (entitlements) now? Recommendation: step 1 now, because it is small and makes every later module gated from day one.

## 13. Paid triggers to watch

| What | When | Cost |
|---|---|---|
| Stripe Billing | Every subscription invoice | 0.7% of volume (on top of card fees) |
| Stripe Tax | Only if turned on | 0.5% per transaction. Avoided (D40). |
| Clerk B2B add-on | Above 100 MROs (about 100 paying teams) | See clerk.com/pricing |
| Clerk Pro | Above 50k monthly retained users | US$25/mo |
| Workers Paid | AI above 10k Neurons a day, or the 10 ms CPU or 100k requests a day becomes tight | US$5/mo plus usage |
| R2 | Above 10 GB of images | US$0.015 per GB-month |
| GitHub Actions | Private client repos above 2,000 minutes a month | Per minute |
| Resend Pro | Unchanged: about 30 leads a day across all tenants | See RESEARCH §8 |
