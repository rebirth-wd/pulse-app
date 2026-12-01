# Decisions

Log of approved decisions. Newest first. Evidence lives in [RESEARCH.md](./RESEARCH.md).

**How decisions are made (Alex, 2026-11-30).** Threads never stop to ask Alex and never leave work waiting on a decision card. The thread makes the call, picks the simplest reversible option, records it here with the reason and keeps building. Anything that needs Alex's hands (accounts, real secrets, payment, domain verification, legal review) is built pluggable behind config and mocks, switched off, and listed under "Needs Alex" in the thread's final report. Budget stays $0: never spend money or call a paid service live. When one option needs Alex and another doesn't, the one that doesn't is built now. Entries below that say "default" are reversible defaults of this kind, not open questions.

## 2026-12-01 · Company-grade audit

From the department-by-department gap audit of 2026-12-01. Free, no account needed, reversible defaults made by the audit thread.

| # | Area | Decision | Why (short) |
|---|---|---|---|
| D56 | Security checks, uptime, runbooks | All three repos run `.github/workflows/security.yml`: CodeQL on every change and weekly, and an audit of shipped packages that opens an issue on a high or critical vulnerability. Each repo has `SECURITY.md` and serves `/.well-known/security.txt`, pointing at GitHub private vulnerability reporting. pulse-app checks the live addresses every 30 minutes (`.github/workflows/uptime.yml`, `scripts/uptime.sh`), opening an issue when one is down and closing it on recovery; the check never touches the database. `docs/RUNBOOKS.md` covers an outage, rollback, a data breach, a privacy request, secrets and security reports. Automatic package updates (Dependabot) wait until `main` has a required check, so they can merge themselves safely. | Nothing checked for vulnerable code or packages after the day a change merged, nothing noticed an outage, and no steps were written down. All free on public repos; a status page and 5-minute checks need an UptimeRobot account (Needs Alex). |
| D57 | Report a problem | Every signed-in business has a "Report a problem" button in the dashboard. A report (what they typed, the page they were on, who sent it) is stored in `problem_reports` and shown in the operator console, where the operator resolves or reopens it (audited). No email and no third-party service. The app role has no grant on the table: `pulse_report_problem` writes (at most 10 a business in 24 hours) and `pulse_op_*` functions read and close (migrations `0018`, `0019`). Module `apps/api/src/modules/support`, SPA `features/support`. This is a support channel, not a product feature, so it is outside the feature pause (D47) and no plan gates it. | Alex asked whether users can report problems: they could not, anywhere. Storing reports in Pulse needs no account, address or money; emailing them and a public contact address wait on a contact email (Needs Alex). |
| D58 | Data processing terms | `docs/DATA-PROCESSING-AGREEMENT.md` is a plain-English draft of the terms a client business gets about its customers' details: what Pulse handles, the security measures in place (and the ones not yet in place), the providers used, customer requests, breach notice, and deletion at the end. It is not published, linked from the dashboard or sent to anyone until a legal review is recorded here; open points are marked **[REVIEW]** in the file. Its provider table follows the pulse-landing privacy policy. | Pulse holds its clients' customers' details on their behalf and bigger clients ask for these terms. Drafting is free; the review is a Needs Alex item and the one likely to cost money. |
| D60 | Cloudflare Worker names | The Workers are named after the repos: `pulse-app-api`, `pulse-app-dashboard`, `pulse-site` (demo site) and `pulse-landing` (landing page), replacing `rebirth-pulse-api`, `rebirth-pulse-dashboard`, `rebirth-dummy` and `rebirth-pulse-site`. Each deploy workflow renames its Worker in place first (`scripts/rename-worker.sh`, Cloudflare's Workers API), then deploys under the new name. The live addresses change with the names: `https://<name>.alexharris0079.workers.dev`. Migration `0020` adds the demo site's new address to its allowed origins. | Alex asked for names that match the repos (the old landing Worker was called `rebirth-pulse-site` while the repo `pulse-site` is the demo). Renaming in place keeps the API Worker's secrets (unsubscribe signing key, settings encryption key), its queue consumer and its cron trigger, which a second Worker under a new name would not have, and leaves no old Workers to delete. Reversible: rename back the same way. |
| D59 | Pulse contact and sending address | Made 2026-12-01 after Alex verified `rebirthwebdesign.com.au` in Resend and set up `info@rebirthwebdesign.com.au` (Cloudflare Email Routing, forwarded to his inbox). (1) `info@` is the one public contact address: landing footer, privacy policy and terms (`contactEmail`), the dashboard's "Report a problem" form (`VITE_SUPPORT_EMAIL`), the draft data processing terms. (2) Pulse sends from `Rebirth Pulse <no-reply@rebirthwebdesign.com.au>` and `EMAIL_MODE` is `live`, so lead confirmations now send through the Pulse sender (still 100 emails a day on Resend's free plan); replies go to the business, as before. This supersedes the sandbox part of D17 for pulse-app. (3) A new problem report is also emailed to `SUPPORT_EMAIL` by a queue job (`email.problem_report`), after it is stored; empty var = no email. | One address to remember; mail from the business's own domain reaches leads; Alex hears about a report without opening the console. Each is one config value to undo. |
## 2026-12-01 · Demo site review

From the review of pulse-site as a client template (verdict: patch, do not restart). Made by the review thread as reversible defaults.

| # | Area | Decision | Why (short) |
|---|---|---|---|
| D54 | Client template | pulse-site is content-only for any trade or city. Trade lists live in `src/content/options.ts`, trade wording in `src/content/pages.ts`, city, time zone and schema.org type in `src/site.config.ts`; pages, components, the Worker and tests name no trade, city or business. Tests read what to expect from the content (`tests/content.ts`). A client starts with `npm run new-client` and the README checklist. `site.config.ts` `pulseConsentBanner` leaves `<pulse-consent>` out unless the banner is on for that business in Pulse (the demo keeps it on). The demo Worker keeps the name `rebirth-dummy` so its address does not change. | The "edit four files" promise only held for another Brisbane renovator, and a clone's tests went red on the first content edit. A trial plumber clone now passes every check with content edits only. Without the setting every visitor of every client site called the Pulse API about a banner that is off (shared 100k requests a day). |
| D55 | Sharing template code | Deferred. Client sites are separate copies of pulse-site for now. When the second or third client site exists, move the layout, components and tests into one shared place (one repo with a content folder per client, or a published package) so a template fix reaches every client. | Worth one to two days only once there is more than one copy to keep in step; before that it is cost with no benefit. |

## 2026-12-01 · Review fixes

From the code review of 2026-11-30 (verdict: patch, do not restart). Made by the review thread as reversible defaults.

| # | Area | Decision | Why (short) |
|---|---|---|---|
| D45 | Cron and the database | A cron job that opens the database must not do so on every 15-minute tick. Jobs get the tick's time (`now`) and return before connecting unless the tick is theirs. The overdue-lead check runs on the first tick of each hour. Narrows D10: still one `*/15` trigger. | Measured on Neon: the project was awake 13.9 of its first 44 hours with almost no traffic and used 3.5 CU-hours, about 57 a month projected against 100 free. Each look keeps the compute up for at least 5 minutes. A digest that is up to an hour later costs nothing. |
| D46 | Enquiry flood protection | `POST /v1/enquiries` is limited by Cloudflare's rate limiting binding before the database is opened: 5 a minute per website and visitor address, 30 a minute per website in total. Over the limit the answer is 429 `rate_limited`, and the widget offers the site's own form (D6). A limiter that fails lets the request through. Counts are approximate and per Cloudflare location, so this bounds a flood; Turnstile (D24) stays the stronger, per-site option. | The Origin check stops browsers on other sites, not scripts, and site keys are public. Every stored enquiry queues two emails against Resend's 100 a day and the queue's 10k operations a day. |
| D47 | Feature pause | No new feature modules until one real client is using the enquiry tracker end to end (widget on their site, alerts arriving, leads worked in the dashboard). Until then threads fix, verify and document what exists. Alex can lift this at any time. | About half of the 21 API modules are built switched off and have only run against stand-ins. Each one is more to keep up to date, and none has been proven against the real service. |
| D48 | Backups | `.github/workflows/backup.yml` dumps the live database every night with `pg_dump`, encrypts it with AES-256 (`scripts/backup.sh`, passphrase in the repo secret `BACKUP_PASSPHRASE`, 32+ characters), checks the file decrypts and lists its tables, and keeps it 30 days as a workflow artifact. Off until the secret exists: the run skips. Restore steps in `docs/BACKUPS.md`. Closes the open "nightly `pg_dump`" item from RESEARCH. | Neon Free keeps six hours of history. Artifacts are free and need no new account; R2 may ask for a card. The repository is public, so the dump is encrypted before it is written and the passphrase is Alex's to hold. |
| D49 | Error reports | The API reports unhandled route errors, failed cron jobs, queue jobs on their third failed attempt and a failed enqueue of a lead's alert to Sentry: one envelope by plain `fetch` (`apps/api/src/lib/report.ts`), no SDK. On when the Worker secret `SENTRY_DSN` is set; the deploy workflow copies it from the repo secret `SENTRY_DSN_API`. A report carries the error, its stack and a route pattern or job name; never the request's address, query, headers or body. | Errors only reached Cloudflare's logs, which nobody is told about. The SDK would add bundle size and CPU to every request; one `fetch` on the failure path adds nothing to the happy path. |
| D50 | One AI client | `apps/api/src/lib/ai.ts` is the only place the API calls a model: the D39 provider layer (`workers-ai` or `openai-compatible`), now also used by instant response. One set of settings (`AI_PROVIDER`, `AI_MODEL`, `AI_BASE_URL`, `AI_API_KEY`) now serves every AI feature: with nothing else set, suggested replies use it too. Where the older `OPENROUTER_API_KEY` is set it still decides for suggested replies only (OpenRouter, `AI_MODEL_DEFAULT`), so nothing changes for a setup that already uses it, and it never switches on the dashboard's AI drafts. A client's own model still overrides the default. In the lead drawer, the plan's "Draft a reply with AI" button is hidden while the instant-response panel is on. The two daily caps stay separate on purpose: the plan's allowance covers drafts a signed-in person asks for; `AI_DRAFTS_PER_DAY` covers drafts triggered by website visitors. Supersedes P16's separate client. | Two threads built "draft a reply to an enquiry" twice, with two clients, two error types and two keys. Both are off, so merging costs nothing now. |
| D51 | Releases wait for CI | `deploy-api.yml` and `deploy-dashboard.yml` start when the CI workflow finishes successfully on `main` (`workflow_run`), and check out the commit CI passed on. They no longer start from the push itself. "Run workflow" still deploys the current `main` at once. `release.yml` (npm) still runs on push: a version only changes in a release PR, which passed CI as a PR. Requiring branches to be up to date before merging is a GitHub setting and stays on the "Needs Alex" list. | Two changes that each pass alone can break once combined, and the combined commit used to go live, migrations included, while its checks were still running. Going live now takes about six minutes instead of one. |
| D52 | Docs tidy | Root `README.md` added. P1-P50 moved from `docs/PROTOTYPE-DECISIONS.md` into this file with the same numbers. Module rules moved out of `CLAUDE.md` into `.claude/rules/<module>.md`, each with a `paths` list so it loads only when a thread opens that module's files; `CLAUDE.md` went from 27 KB to 16 KB. | Every thread reads `CLAUDE.md` first. Shorter, and one home for decisions, means fewer missed rules. |

## 2026-12-01 · Repository names

Renamed by Alex on GitHub; recorded by the thread that updated the docs.

| # | Area | Decision | Why (short) |
|---|---|---|---|
| D53 | Landing page review | Reviewed 2026-12-01: pulse-landing stays a separate repo and is patched, not rebuilt. (1) It promises only what works today: while its analytics module is `live: false` the Free plan, hero and steps do not promise visitor statistics, and while `site.paymentsOpen` is false (set it true in the same change that takes `BILLING_MODE` off `off`) the pricing section says payments are not on yet and paid-plan buttons read "Start free". (2) Its hand-typed plans are checked against the published `@rebirth-wd/shared` by a test (ids, names, seats, availability, modules); prices are not in that package and stay in step with `BILLING_PRICES_AUD` by hand. (3) Its deploy fails, rather than passing quietly, when the Cloudflare secrets are missing. (4) The dashboard links to the landing site's terms page by default; the page keeps its "Draft" notice until legal review. | Australian Consumer Law: no promise the product cannot keep today. Folding the three-page site into this repo would save one token but run this repo's heavy checks on every wording change. |
| D44 | Repo names | The three repos are now `rebirth-wd/pulse-app` (was `rebirth-pulse`), `rebirth-wd/pulse-site` (was `dummy`, the demo site and client template) and `rebirth-wd/pulse-landing` (was `pulse-site`, the marketing page). Docs and package `repository` URLs use the new names. Worker names, live `workers.dev` addresses, npm package names, the Neon project name and the root `package.json` names of pulse-app and pulse-site are unchanged. | Alex's naming; his Cloudflare API tokens are named after the repos. Renaming a Worker changes its live address, so that stays a separate change. Older rows below that say "pulse-site" were written about the landing page and now read "pulse-landing". |

## 2026-11-30 · Working in parallel

Made by the autonomy-audit thread as reversible defaults.

| # | Area | Decision | Why (short) |
|---|---|---|---|
| D43 | Parallel threads | Conventions in CLAUDE.md "Working alongside other threads": merge `origin/main` into the branch before a PR and on any conflict; append-only edits to shared lists; decision and migration numbers are taken from `origin/main` just before the PR and renumbered if main got there first; migrations are additive, and a drop or rename of anything holding data ships later as its own change after being listed under "Needs Alex"; lockfile conflicts are resolved by taking main's and reinstalling. `DECISIONS.md` merges by union locally. The site Lighthouse checks (pulse-site, pulse-landing) re-measure a page that scores under 95 and judge the median of three runs. | Parallel threads lost time to conflicts and to one noisy Lighthouse run (89 on a docs-only change). Additive migrations keep an automatic deploy safe to roll back. A page that is really slow still fails all three runs. |

## 2026-11-30 · Phase 1 features (P1-P50)

Every choice made while building the Phase 1 features (instant response, consent banner, attribution, SMS backend), one line of reason each. Moved here from `docs/PROTOTYPE-DECISIONS.md` on 2026-12-01 (D52): they are decisions like any other and keep their P numbers, which code comments cite.

Fixed by the brief and not decided here: each client has its own Resend account with the key encrypted at rest and never returned; $0 budget, free tiers only, AI and SMS mocked in tests; an unsubscribe on every lead-facing email; AI text is never sent automatically; every feature off by default.

### Feature toggles

| # | Decision | Reason |
|---|---|---|
| P1 | The four toggles are feature keys (`instant-response`, `consent-banner`, `attribution`, `sms`) stored in the existing `entitlement_overrides` table, set through a new audited function `pulse_op_set_feature`. | PR #24 already built per-business overrides and their audit trail; a second mechanism would be a parallel one. |
| P2 | Features are separate from plan modules. A feature is on only when the operator grants it; no plan includes one, and a feature key never appears in the plan editor's granted or revoked lists. | "Off by default for existing and new tenants" must hold whatever plan a tenant is on or moves to. |
| P3 | The dashboard reads features from `DashboardMe.features` (optional array), not from `entitlements`. | Additive to the contract (minor bump), and existing tests that compare `entitlements` exactly stay untouched. |
| P4 | Off means three things, each enforced separately: the SPA mounts nothing and fetches nothing for the feature; its `/dashboard/*` routes answer 404 `feature_off`; its queue subscriber returns without working. The API only emits `enquiry.created` for a tenant that has at least one feature on. | "If a feature is off, nothing of it runs and nothing of it shows." A hidden screen over a live route would not meet that. |
| P5 | A feature that cannot work yet is refused with 409 `not_configured` and shown as "Not configured" with a disabled switch. Only SMS is in that state. | The brief asks for SMS to be visible but impossible to enable. |
| P6 | Features talk to each other only through queue events (`enquiry.created`) and `packages/db` repositories. | Keeps the rule that a module never imports another module. |
| P7 | D10 ("queues carry email jobs only") is widened to "small background jobs caused by an enquiry or the cron": `enquiry.created`, `email.monthly_report`, `sms.send`. Still one queue, still no page views. | An AI call takes seconds and cannot run inside the 10 ms request budget; the queue is the only free place to run it. |

### Per-client email (Resend)

| # | Decision | Reason |
|---|---|---|
| P8 | The key is encrypted with AES-256-GCM in the Worker before it reaches the database. The encryption key is the Worker secret `SETTINGS_ENCRYPTION_KEY`; the tenant id is bound in as authenticated data; stored form is `v1.<iv>.<ciphertext>`. | A database leak or a row copied to another tenant yields nothing usable. The `v1` prefix leaves room to rotate. |
| P9 | The API never returns the key or the ciphertext, only `resendKeySet` and when it was saved. The operator form field is write-only and empties on save. The key is not written to logs or to `operator_audit`. | Brief: "never logged, never returned by any API". |
| P10 | The deploy workflow generates `SETTINGS_ENCRYPTION_KEY` once and it lives only in the Worker. | No step for Alex, and the key is never seen by a person. If it is lost, saved keys are re-entered. |
| P11 | When a client has a key and a "Send from" address, all of its mail goes through its own account, lead-facing mail included, even while the platform is in `sandbox` mode. Without one, mail behaves exactly as before. | A client's own verified domain is not limited by Pulse's sandbox (D17). |
| P12 | A key that cannot be decrypted is treated as "not set" and the platform sender is used. | An enquiry alert should still arrive when a secret has been rotated. |
| P13 | The sending domain is stored as the "Send from" address on that domain, not as a separate domain field. | One field does both jobs, and Resend validates the domain itself on send. |

### Instant response

| # | Decision | Reason |
|---|---|---|
| P14 | The auto-reply and the owner alert are the existing Phase 5 emails (`notifications` module), now sent through the client's own Resend account when it has one. They are not behind the toggle. | They already existed for every tenant; putting them behind a new toggle would switch off something clients have today. |
| P15 | Owner alert channel: email, to the tenant's `notifyEmail`. | Free, already built, and the owner already reads it. SMS alerts wait for an SMS provider. |
| P16 | AI provider: OpenRouter through plain `fetch`. Default model `meta-llama/llama-3.3-70b-instruct:free` (var `AI_MODEL_DEFAULT`), per-tenant override in the operator console. | The brief names OpenRouter with a low-cost default; a `:free` model costs nothing. The id could not be checked from the build environment, so confirm it is still listed. |
| P17 | Without `OPENROUTER_API_KEY`, when the daily cap is reached, or when the model fails or returns something unusable, the suggested reply is a built-in template. | The feature works at $0 and never blocks on a third party. |
| P18 | Cap: `AI_DRAFTS_PER_DAY` AI drafts per business per rolling 24 hours, default 50. | Bounds cost if a paid model is ever set, and bounds abuse through form spam. |
| P19 | Prompt design: all rules are in the system message; the enquiry is passed as one JSON object declared untrusted; the model is told to invent no prices, dates, names or links; 60 to 120 words. | A visitor's message cannot change the rules, and the draft cannot promise what the business has not. |
| P20 | Output checks: a draft containing a link, or shorter than 40 or longer than 2,500 characters, is thrown away and the template is used. | A link in a first reply can only have come from the visitor or the model's imagination. |
| P21 | One draft per enquiry, stored as `pending`. The only code that emails a draft is the `/send` route, called when a signed-in member presses Send. The owner can edit first, or discard. | "AI text is NEVER sent automatically." There is no timer, cron or job that sends one. |
| P22 | Send marks the draft and sends the email in one transaction: a failed send rolls back, and a second press answers 409. | A reply is sent once or not at all. |
| P23 | Response clock: seconds from enquiry to first reply, per enquiry and averaged over the last 30 days. Sending the suggested reply stamps it; so does moving a lead out of "new", as before. | Uses the `contacted_at` moment the inbox already records, so old leads have a clock too. |

### Consent banner

| # | Decision | Reason |
|---|---|---|
| P24 | The banner is a second custom element in the widget package, `<pulse-consent>`, in Shadow DOM, using the same `--ds-*` tokens. | Same delivery, branding and release path as the enquiry widget. |
| P25 | "Cookies" covers what the widget remembers on the device (how the visitor found the site, a half-finished enquiry). "Website tracking" covers the list of pages viewed. Pulse sets no actual cookies; the label is the brief's. | Maps the two toggles onto the two things the widget really stores. |
| P26 | Before a choice the widget writes nothing optional to storage. Attribution for the current page is held in memory so an enquiry sent without "Cookies" still has a source. | "No non-essential script or storage until the visitor chooses", without losing the source of a one-page visit. |
| P27 | The choice is stored in `localStorage` under `pulse:consent:<siteKey>` for 12 months, then asked again. | Per site as the brief asks; 12 months is the usual re-ask period. |
| P28 | Each choice is logged server side with a timestamp: site, the two answers, which button, banner version. No IP address, user agent or visitor id. | Evidence of what was agreed without creating new personal data. |
| P29 | The server decides what a button can mean: "Necessary only" is always stored as two no's, "Accept both" as two yes's. | A tampered request cannot log a yes that was not given. |
| P30 | Consent log retention: 24 months, purged daily at 3 am Brisbane by the existing cron. | Longer than the 12-month re-ask, so the choice in force is always on record. |
| P31 | The banner config is cached at the edge for 5 minutes. | Page views must not reach the database (D9). Cost: switching the toggle can take up to 5 minutes to show on the site. |
| P32 | The site announces the choice as a `pulse:consent` document event and `getConsent(siteKey)`, so the host site can hold back its own scripts. Any `[data-pulse-consent]` element reopens the banner. | Pulse cannot block scripts it does not load; the site needs a signal. The attribute gives the footer link without site code. |
| P33 | Escape closes the reopened banner without changing anything, but not on the first visit. The first banner does not trap focus or cover the page. | A first visit needs an answer; a non-modal banner keeps the page usable and keyboard reachable. |
| P34a | The public consent-logging endpoint accepts at most 60 choices per business per minute, counted in the log table itself; beyond that it answers 429 and the choice still applies in the visitor's browser. | Nobody can flood the log, with no extra service: the free tier has no rate limiter to lean on. |
| P34 | With the banner on, the API drops pages viewed from an enquiry unless the visitor allowed tracking, whatever the browser sent. | The promise is enforced on the server, not only in the widget. |

### Attribution and the monthly report

| # | Decision | Reason |
|---|---|---|
| P35 | Source is worked out on the server from the journey the widget already sends (UTM first, then click ids, then referrer), and stored in a new `enquiry_attribution` table. | No change to the widget's payload, and the rules can improve without a widget release. |
| P36 | Pipeline status and job value are the existing lead fields. Nothing new was added for them. | They already exist (Phase 6). |
| P37 | The monthly email goes out from 8 am Brisbane on the 1st, for the previous month, with days 2 and 3 as a catch-up window. It rides the existing 15-minute cron, at most 10 tenants per tick. | D10 allows one cron trigger; outside the window the job returns before touching the database, so Neon stays asleep. |
| P38 | A `monthly_reports` row per tenant and month makes the scheduled report send once. "Send now" in the operator console covers the month so far and can be pressed any number of times. | Idempotent schedule, and a test button that does not use up the real send. |
| P38a | Each accepted "Send now" press is written to `operator_audit` (`monthly_report`) through `pulse_op_log_report`. | Every operator action on a client is audited (D29). |
| P39 | Brisbane time is fixed UTC+10. | Queensland has no daylight saving. |
| P40 | Won jobs are counted in the month the enquiry arrived, not the month it was won. | Simplest correct-enough rule for a prototype. Known gap, listed in the PR. |

### SMS

| # | Decision | Reason |
|---|---|---|
| P41 | One provider interface in `apps/api/src/lib/sms.ts` with adapters `mock`, `http` (generic JSON gateway), `twilio` and `clicksend`, chosen by the var `SMS_PROVIDER`. | Provider-agnostic as asked. Only `mock` is exercised by tests; the two named adapters follow the providers' public APIs and are unverified. |
| P42 | With no `SMS_PROVIDER` the toggle reads "Not configured" and the API refuses to enable it. | The brief: it cannot be enabled yet. |
| P43 | Sending is queued (`sms.send`), logged in `sms_messages` with a status, and a provider failure is recorded as failed, not retried. | A retry could double-send a text that costs money. |
| P44 | Opt-outs are per tenant and per number (`sms_opt_outs`). An inbound STOP opts the number out of every tenant that has texted it; START opts back in. Other inbound text is acknowledged and not stored. | Spam Act opt-out with a shared sender number, without building an inbox. |
| P45 | The inbound webhook is authenticated by a shared secret (`SMS_WEBHOOK_SECRET`), compared in constant time. | Providers cannot sign in; signature schemes differ per provider and can be added per adapter. |

### Schema, retention, naming

| # | Decision | Reason |
|---|---|---|
| P46 | Two additive migrations: `0016` (seven new tables) and `0017` (RLS, grants, functions). No existing column is changed or dropped. A test applies them on top of a database at `0015` (main today) with data in it. | "Additive and safe", and proven against the current schema. |
| P47 | Every new tenant table has `tenant_id`, RLS `ENABLE` + `FORCE`, and a cross-tenant test for each repository function. Cross-tenant work goes only through SECURITY DEFINER functions. | D2. |
| P48 | Drafts, attribution rows and SMS log rows live and die with their enquiry or tenant (cascade). Only the consent log has its own retention clock. | No new personal data outlives the enquiry it belongs to. |
| P49 | UI: operator toggles and settings live in a "Features" panel on each business row; the business sees a Reply and a Source section in the lead, a response-clock tile, and a Sources page. | Extends the screens that exist rather than adding a new area. |
| P50 | Names: module folders `tenant-features`, `instant-response`, `attribution`, `consent`, `sms`; error codes `feature_off`, `not_configured`, `encryption_not_configured`. | Match the toggle names in the brief. |

## 2026-11-29 · Plans and billing

Made by the billing thread as defaults while Alex was away. **Approved by Alex on 2026-11-30** ("Go with your recommendations"). Background and sources: [docs/plans/billing-and-tiers.md](./docs/plans/billing-and-tiers.md).

| # | Area | Decision | Why (short) |
|---|---|---|---|
| D32 | Product model, tiers | Pulse is the site back end. Features are modules (`analytics`, `enquiries`, `content`, `ai`). The plan catalogue in `@rebirth-wd/shared` (`PLANS`) maps plans to modules: **Free** (analytics) $0, **Leads** (+ enquiries) $29, **Site** (+ content) $59, **Pro** (+ ai) $99, AUD a month (plan option A), plus **Managed** (every module, for Rebirth retainer clients, never billed through Stripe). Prices are config, not code: API var `BILLING_PRICES_AUD` and Stripe Prices found by lookup key (`pulse_<plan>_monthly`). A plan whose module is not built is `available: false`: shown as "coming soon" and not sold. Today only Leads is on sale. | One place to add a module and its price. Nobody can pay for something that does not exist yet. |
| D33 | Entitlements | Every tenant has one `subscriptions` row (made by trigger; existing tenants were backfilled to Managed). Effective modules are computed in the database: plan modules, plus operator grants, minus revocations (`entitlement_overrides`); a subscription that is `unpaid`, `canceled` or expired counts as Free, `past_due` keeps the plan while Stripe retries. API modules declare `requires` and locked routes answer 402 `module_locked`; SPA features declare `requires` and show an upgrade card. A site whose tenant lacks `enquiries` gets 402 from the widget config and enquiry routes, so the widget keeps the site's own form (D6): no lead is lost. | Modules hold no plan logic. The database and the shared catalogue are checked against each other by a test. |
| D34 | Billing | Stripe Checkout (subscriptions), the Customer Portal and one signed webhook (`POST /v1/billing/stripe/webhook`) in the API Worker, feature module `billing`. Plain `fetch` and WebCrypto HMAC, no stripe-node. The webhook handles only `customer.subscription.created/updated/deleted`; events are recorded in `billing_events` (idempotent) and applied in event-time order through SECURITY DEFINER `pulse_billing_apply`, which checks the customer belongs to the tenant. `BILLING_MODE` is `off` (now), `test` or `live`, and stays off unless the Stripe key is for that same mode; events from the other mode are ignored. Stripe sends receipts and failed-payment emails. `stripe:sync` and the deploy workflow set up **test mode only**; live mode is set up by hand. Not Clerk Billing. | Per-transaction fees only. About 1 ms CPU. No Resend quota. A test key can never charge a card. |
| D35 | Self-serve signup | A signed-in org admin can press "Start free": SECURITY DEFINER `pulse_self_provision` creates a Free tenant for the org in the verified token, with no site and no site key, and writes an `operator_audit` row (`self_signup`). Limits: 3 per user and 50 in total per 24 hours. Linking to an existing Rebirth tenant still needs operator approval (D30). **Supersedes the "no self-serve tenant creation" part of D26.** | A stranger's free account cannot receive leads or send email. Alex still gates Rebirth tenants. |
| D36 | Seats | Seat and site numbers per plan are soft limits: shown, not enforced. D25 stands (no Clerk secret in the Worker). | Enforcing seats needs a Clerk secret key in the Worker. |
| D40 | GST | Not GST-registered by default: prices are charged as shown and no GST line appears. If Alex registers: run `stripe:sync --gst` and set `BILLING_GST_TAX_RATE_ID`; Checkout then adds a fixed GST 10% inclusive tax rate and collects the buyer's ABN. No Stripe Tax. | A flag, not a rebuild. Saves Stripe Tax's 0.5%. |
| D41 | Operator plan control | The operator dashboard shows each business's plan and can set it by hand (a comp, Managed for retainer clients, or back to Free) and switch single modules always on or always off on top of the plan. Done only through audited SECURITY DEFINER functions (`pulse_op_plans`, `pulse_op_set_plan`, `pulse_op_set_module`, migration `0008`); no Stripe ids reach the operator screen. Setting a plan by hand is refused while a Stripe subscription is running: the business cancels in the Customer Portal first. | Built under Alex's standing "keep building" instruction (2026-11-30). Never two sources of truth for a paying customer; every change is traceable. |
| D42 | Add your website | A business that signed up on its own adds its website from the dashboard: an org admin on a plan with the enquiry tracker gives the address (and the email for new enquiries, if none is stored) and gets a site, a public site key, a starter enquiry form and the embed code. Done only through the audited SECURITY DEFINER function `pulse_tenant_add_site` (migration `0009`), which also holds the plan's website limit under a row lock. The typed host and its www twin are both allowed. Until a website exists, Leads and Settings show this screen. | Built under Alex's standing "keep building" instruction (2026-11-30). Without it a paying self-serve business had no site key, so the Leads plan could not work. The app role still cannot insert sites or keys directly (D2, D19). |
| D37 | Analytics source | Feature module `analytics`, on every plan. A business connects a website by its Google Analytics 4 property ID (it adds Pulse's Google service account as a Viewer) or, for sites in Rebirth's Cloudflare account, its Cloudflare Web Analytics site tag. The single `*/15` cron pulls daily totals (visitors, page views, top 20 pages, referrers, devices, countries) into `analytics_daily`: at most 4 websites x 3 days a run, yesterday first, then 90 days of history. A provider is on only when its credentials are set (`GA4_SERVICE_ACCOUNT_JSON`; `CF_ANALYTICS_API_TOKEN` + `CF_ANALYTICS_ACCOUNT_ID`); with none set the page says so and the cron does nothing. No own beacon (D9): Pulse stores daily totals only, nothing per visitor. | Zero Worker requests per page view and no new cookies. Both providers are free. Live calls to Google and Cloudflare are untested until Alex adds the credentials. |
| D38 | Site content | Feature module `content`, on the Site plan and above (Site is now on sale). One table `content_items` (RLS) holds gallery photos, products and blog posts with draft/published status and an order per kind. The dashboard edits them; a website reads published items from the public, cacheable `GET /v1/content?key=<site key>&kind=<kind>` (5 minutes at the edge), meant for build-time loaders and cached reads, so D9 holds. Images: by https address always; uploads to R2 only when the `CONTENT_BUCKET` binding exists (type taken from the bytes, 5 MB, random names, served from `/v1/content/media/`). Bodies are Markdown text; Pulse never renders or serves HTML from them. Every image needs a description. Not built: an automatic website rebuild after publishing, and the template's loader in `pulse-site`. | Sites stay static and fast. R2 may need a card on file, so it is a binding to add later, not a requirement. |
| D39 | AI drafts | Feature module `ai`, in the Pro and Managed plans, **built but switched off**: Pro stays "coming soon" and `ai` stays out of `LIVE_MODULES` until a provider is configured (a "Needs Alex" item: it needs an account, a key or payment). Three drafts: notes into a blog post, a reply to an enquiry, a photo description. A draft is only a suggestion the person edits and then uses themselves; Pulse never sends or publishes one. Providers sit behind one interface: `workers-ai` (the Worker's `AI` binding) or `openai-compatible` (any Chat Completions service, secret `AI_API_KEY`); the model id is configuration, there is no default. Spend is capped per business per UTC day (`ai_usage`, the plan's `aiPerDay`, optional `AI_MAX_PER_DAY` brake); a failed draft is not counted. Pulse stores no prompt and no draft. A reply prompt carries the customer's first name and message, never their email, phone or surname. Photo descriptions need a model that reads images (`AI_VISION`). | AI costs money per call, so it is off by default and capped before it is on. Naming the provider in the privacy policy is a condition of switching it on. |

D39 (AI) is built and off; switching it on is in CLAUDE.md under "AI drafts". Suspension is unchanged (D30): a suspended tenant's dashboard is blocked whatever its plan.

## 2026-11-29 · Phase 6 (Dashboard)

Made by the Phase 6 thread under Alex's standing autonomy.

| # | Area | Decision | Why (short) |
|---|---|---|---|
| D25 | Dashboard auth | The SPA sends Clerk's session token as `Authorization: Bearer`. `createApp` mounts one middleware on `/v1/dashboard/*` that verifies it with `jose` (RS256, issuer derived from the public `CLERK_PUBLISHABLE_KEY`, JWKS cached per isolate, or a `CLERK_JWT_KEY` PEM), requires `azp` in `DASHBOARD_ORIGINS`, rejects `sts=pending`, and maps the active org (`o.id`, v1 `org_id`) to a tenant through SECURITY DEFINER `pulse_tenant_for_clerk_org()` (ids only, like D19). Org admins (`org:admin`) may edit the site form; members manage leads. The API never holds the Clerk secret key. | Tenant comes only from a verified token (RESEARCH §3). No secret in the Worker, ~1 ms CPU, no Clerk call per request. |
| D26 | Linking orgs | A Clerk org is linked to a tenant by the owner role only (`provision` with `tenant.clerkOrgId`, or SQL on `tenants.clerk_org_id`). An unlinked org sees "not connected yet" with its org id to send to Rebirth. No self-serve tenant creation in V1. | Keeps tenant creation out of the app role (D2) and inside the 100-org free tier by design. |
| D27 | Dashboard tests | Playwright runs the real SPA (built with `VITE_AUTH_MODE=test`) against `wrangler dev` + Postgres. A throwaway RSA key stands in for Clerk's signing key; the API verifies those tokens exactly as in production. The test adapter is compiled only into E2E builds; CI and the deploy job fail if it reaches the production bundle. Real Clerk sign-in is checked by hand on the deployed dashboard. | Cloud threads cannot reach Clerk hosts; no real Clerk users or orgs are created by tests (free-tier quota). |

## 2026-11-29 · Operator dashboard

| # | Area | Decision | Why (short) |
|---|---|---|---|
| D28 | Operator login | Operators (super-admins) are Clerk users whose user id is in the API var `OPERATOR_USER_IDS` (comma-separated, public ids). `/v1/operator/*` is guarded once in `createApp` by `sessionAuth("operator")`: same token checks as the dashboard (signature, issuer, `azp`, not pending), the active org is ignored. The SPA shows `/operator` and an "Operator" link only when `/v1/operator/me` answers 200. | No Clerk secret, no paid Clerk feature, no DB bootstrap. Alex is the only operator. |
| D29 | Cross-tenant access | No BYPASSRLS. Operator reads and changes go only through SECURITY DEFINER `pulse_op_*` functions (migration 0005). Every change (link, unlink, suspend, resume, decline, create tenant) writes an `operator_audit` row in the same transaction. Operator reads expose no lead contact details (name, email, phone, message): to work a client's leads, join their org. `operator_audit` and `link_requests` have RLS forced with no policy and no grants. | Keeps D2/D19 intact; an audited, narrow door instead of a role that sees everything. |
| D30 | Linking | No visible code. An unlinked org sees "Link this business"; it posts `/v1/onboarding/link-request` (org id from the verified token only, org name display-only, max 200 open requests). The operator approves by picking a tenant or creating one, or declines. Pasting an `org_` code stays as an operator-only fallback. Approval is required, not automatic. Operators can Suspend/Resume a tenant (e.g. unpaid subscription: dashboard shows "isn't active") and Unlink (wrong link). **Default (reversible):** a suspended business's website form keeps accepting and storing enquiries and its alert emails keep sending; only the dashboard is blocked, so no leads are lost while a payment is sorted out. | Anyone can sign up to Clerk, so auto-linking would hand strangers a tenant and burn free quotas, and it can't know which tenant an org belongs to. Asked by Alex. |
| D31 | Operator bell | `/v1/operator/notifications`: leads from the last 14 days (tenant, project, suburb, time), overdue counts per tenant, pending link requests. Polled every 2 min only while the tab is visible; the "seen" marker is per browser (localStorage). No new email or push. | Each poll wakes Neon (100 CU-h free); one operator, so per-device "seen" is enough. |

## 2026-11-29 · Phase 5 (API, database, widget)

Made by the Phase 5 thread under Alex's standing autonomy. D18 changes how D1's "one branch per PR" is applied; flagged to Alex in the thread report.

| # | Area | Decision | Why (short) |
|---|---|---|---|
| D18 | DB tests in CI | CI runs DB tests and E2E against a throwaway `postgres:17` service container, not a Neon branch per PR. Migrations reach Neon only in `deploy-api.yml`. A Neon branch per PR stays available if a test ever needs Neon-specific behaviour. | $0 and no Neon CU-hours per push; same Postgres major as Neon. Faster and works for fork PRs (no secrets). |
| D19 | Tenant lookup | Unauthenticated requests find their tenant through `site_keys` (public key -> ids, no RLS, SELECT-only for `pulse_app`). Cross-tenant cron work starts from SECURITY DEFINER functions that return ids only. All tenant data is read inside `inTenant()`. | Keeps RLS ENABLE + FORCE on every tenant table with no bypass in the app role (D2). |
| D20 | Price bands | Per-site form config (`sites.form_config`, shape `SiteFormConfig` in `@rebirth-wd/shared`): projects with `priceMin`/`priceMax`, budgets, timings, reassurance and thank-you copy. The server recomputes the ballpark; the client never sends it. | Simple config, no ML (D14). Dashboard can edit it in Phase 6. |
| D21 | Widget loading | `<pulse-enquiry>` loads its config only when it nears the viewport, the config is edge-cached 5 min (Cache API) and browser-cached 5 min, and enquiries post as `text/plain` JSON (CORS simple request, no preflight). | Page views mostly never reach the Worker's DB path (D9); half the requests per enquiry. |
| D22 | Email mode | `EMAIL_MODE=sandbox` until a Pulse sending domain is verified in Resend: business alerts and 24 h digests send, lead confirmations are skipped. `live` sends both, each lead email with a signed one-click unsubscribe (`List-Unsubscribe` + RFC 8058 POST). | Resend sandbox only delivers to the account owner (D17). Spam Act. |
| D23 | Provisioning | `deploy-api.yml` creates queue `pulse-email`, Hyperdrive `pulse-db` and `UNSUBSCRIBE_SECRET` if missing. The `pulse_app` password is generated in CI once and stored only in Hyperdrive. Client sites are onboarded with `pnpm --filter @rebirth-wd/db provision` (owner role). | No manual Cloudflare steps, no new GitHub secrets. |
| D24 | Turnstile | Optional per site (`sites.turnstile_site_key`). When set, the API requires a valid token. The widget renders Turnstile into a light-DOM `slot="turnstile"`, so its iframe is never inside the shadow root. | Resolves the Shadow DOM VERIFY by design; a live Turnstile check waits for a real widget. |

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
| D12 | Repo visibility | pulse-app stays public | Free Actions, consistent with D5 |

Open VERIFY items (owner phase in brackets):
- Hyperdrive idle connections vs Neon suspend, and CU-hours [P5]
- R2 free quota for nightly `pg_dump` [P3]
- npm trusted publishing and provenance [P3]
- Hono bundle size and CPU [P3]
- Turnstile inside Shadow DOM [P5]: avoided by a light-DOM slot (D24); live check pending a real Turnstile widget
- Live tradie-marketplace flows [P2]
