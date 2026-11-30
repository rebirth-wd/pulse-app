# Phase 1 prototype: decisions

Every choice made while building the Phase 1 features (instant response, consent banner, attribution, SMS backend), one line of reason each. These are prototype decisions: none is in `DECISIONS.md` yet. Promote the ones you keep.

Fixed by the brief and not decided here: each client has its own Resend account with the key encrypted at rest and never returned; $0 budget, free tiers only, AI and SMS mocked in tests; an unsubscribe on every lead-facing email; AI text is never sent automatically; every feature off by default.

## Feature toggles

| # | Decision | Reason |
|---|---|---|
| P1 | The four toggles are feature keys (`instant-response`, `consent-banner`, `attribution`, `sms`) stored in the existing `entitlement_overrides` table, set through a new audited function `pulse_op_set_feature`. | PR #24 already built per-business overrides and their audit trail; a second mechanism would be a parallel one. |
| P2 | Features are separate from plan modules. A feature is on only when the operator grants it; no plan includes one, and a feature key never appears in the plan editor's granted or revoked lists. | "Off by default for existing and new tenants" must hold whatever plan a tenant is on or moves to. |
| P3 | The dashboard reads features from `DashboardMe.features` (optional array), not from `entitlements`. | Additive to the contract (minor bump), and existing tests that compare `entitlements` exactly stay untouched. |
| P4 | Off means three things, each enforced separately: the SPA mounts nothing and fetches nothing for the feature; its `/dashboard/*` routes answer 404 `feature_off`; its queue subscriber returns without working. The API only emits `enquiry.created` for a tenant that has at least one feature on. | "If a feature is off, nothing of it runs and nothing of it shows." A hidden screen over a live route would not meet that. |
| P5 | A feature that cannot work yet is refused with 409 `not_configured` and shown as "Not configured" with a disabled switch. Only SMS is in that state. | The brief asks for SMS to be visible but impossible to enable. |
| P6 | Features talk to each other only through queue events (`enquiry.created`) and `packages/db` repositories. | Keeps the rule that a module never imports another module. |
| P7 | D10 ("queues carry email jobs only") is widened to "small background jobs caused by an enquiry or the cron": `enquiry.created`, `email.monthly_report`, `sms.send`. Still one queue, still no page views. | An AI call takes seconds and cannot run inside the 10 ms request budget; the queue is the only free place to run it. |

## Per-client email (Resend)

| # | Decision | Reason |
|---|---|---|
| P8 | The key is encrypted with AES-256-GCM in the Worker before it reaches the database. The encryption key is the Worker secret `SETTINGS_ENCRYPTION_KEY`; the tenant id is bound in as authenticated data; stored form is `v1.<iv>.<ciphertext>`. | A database leak or a row copied to another tenant yields nothing usable. The `v1` prefix leaves room to rotate. |
| P9 | The API never returns the key or the ciphertext, only `resendKeySet` and when it was saved. The operator form field is write-only and empties on save. The key is not written to logs or to `operator_audit`. | Brief: "never logged, never returned by any API". |
| P10 | The deploy workflow generates `SETTINGS_ENCRYPTION_KEY` once and it lives only in the Worker. | No step for Alex, and the key is never seen by a person. If it is lost, saved keys are re-entered. |
| P11 | When a client has a key and a "Send from" address, all of its mail goes through its own account, lead-facing mail included, even while the platform is in `sandbox` mode. Without one, mail behaves exactly as before. | A client's own verified domain is not limited by Pulse's sandbox (D17). |
| P12 | A key that cannot be decrypted is treated as "not set" and the platform sender is used. | An enquiry alert should still arrive when a secret has been rotated. |
| P13 | The sending domain is stored as the "Send from" address on that domain, not as a separate domain field. | One field does both jobs, and Resend validates the domain itself on send. |

## Instant response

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

## Consent banner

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

## Attribution and the monthly report

| # | Decision | Reason |
|---|---|---|
| P35 | Source is worked out on the server from the journey the widget already sends (UTM first, then click ids, then referrer), and stored in a new `enquiry_attribution` table. | No change to the widget's payload, and the rules can improve without a widget release. |
| P36 | Pipeline status and job value are the existing lead fields. Nothing new was added for them. | They already exist (Phase 6). |
| P37 | The monthly email goes out from 8 am Brisbane on the 1st, for the previous month, with days 2 and 3 as a catch-up window. It rides the existing 15-minute cron, at most 10 tenants per tick. | D10 allows one cron trigger; outside the window the job returns before touching the database, so Neon stays asleep. |
| P38 | A `monthly_reports` row per tenant and month makes the scheduled report send once. "Send now" in the operator console covers the month so far and can be pressed any number of times. | Idempotent schedule, and a test button that does not use up the real send. |
| P38a | Each accepted "Send now" press is written to `operator_audit` (`monthly_report`) through `pulse_op_log_report`. | Every operator action on a client is audited (D29). |
| P39 | Brisbane time is fixed UTC+10. | Queensland has no daylight saving. |
| P40 | Won jobs are counted in the month the enquiry arrived, not the month it was won. | Simplest correct-enough rule for a prototype. Known gap, listed in the PR. |

## SMS

| # | Decision | Reason |
|---|---|---|
| P41 | One provider interface in `apps/api/src/lib/sms.ts` with adapters `mock`, `http` (generic JSON gateway), `twilio` and `clicksend`, chosen by the var `SMS_PROVIDER`. | Provider-agnostic as asked. Only `mock` is exercised by tests; the two named adapters follow the providers' public APIs and are unverified. |
| P42 | With no `SMS_PROVIDER` the toggle reads "Not configured" and the API refuses to enable it. | The brief: it cannot be enabled yet. |
| P43 | Sending is queued (`sms.send`), logged in `sms_messages` with a status, and a provider failure is recorded as failed, not retried. | A retry could double-send a text that costs money. |
| P44 | Opt-outs are per tenant and per number (`sms_opt_outs`). An inbound STOP opts the number out of every tenant that has texted it; START opts back in. Other inbound text is acknowledged and not stored. | Spam Act opt-out with a shared sender number, without building an inbox. |
| P45 | The inbound webhook is authenticated by a shared secret (`SMS_WEBHOOK_SECRET`), compared in constant time. | Providers cannot sign in; signature schemes differ per provider and can be added per adapter. |

## Schema, retention, naming

| # | Decision | Reason |
|---|---|---|
| P46 | Two additive migrations: `0016` (seven new tables) and `0017` (RLS, grants, functions). No existing column is changed or dropped. A test applies them on top of a database at `0015` (main today) with data in it. | "Additive and safe", and proven against the current schema. |
| P47 | Every new tenant table has `tenant_id`, RLS `ENABLE` + `FORCE`, and a cross-tenant test for each repository function. Cross-tenant work goes only through SECURITY DEFINER functions. | D2. |
| P48 | Drafts, attribution rows and SMS log rows live and die with their enquiry or tenant (cascade). Only the consent log has its own retention clock. | No new personal data outlives the enquiry it belongs to. |
| P49 | UI: operator toggles and settings live in a "Features" panel on each business row; the business sees a Reply and a Source section in the lead, a response-clock tile, and a Sources page. | Extends the screens that exist rather than adding a new area. |
| P50 | Names: module folders `tenant-features`, `instant-response`, `attribution`, `consent`, `sms`; error codes `feature_off`, `not_configured`, `encryption_not_configured`. | Match the toggle names in the brief. |
