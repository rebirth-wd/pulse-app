# Phase 1 features: how to test them

The features are live and switched off for every business. To try them, go straight to **Part C**: you switch them on for the demo business (Calder + Vale) in the operator console. Parts A and B are the automated run and a local click-through with nothing real involved; you do not need them to test on live.

Nothing in Parts A or B sends a real email, calls a real AI model or costs anything.

## Part A: the automated run (no setup)

CI runs all of this on the pull request. To run it yourself from the repo root:

```
pnpm install
service postgresql start
export TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/postgres
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm --filter @rebirth-wd/api test:e2e
```

What the browser tests in `apps/api/e2e/phase1.spec.ts` prove, on desktop and on a phone-sized screen:

| Test | What it proves |
|---|---|
| Every feature is off by default | Four switches off. The business dashboard has no Sources link, no reply section, no clock, and makes no request to a feature route. The feature routes answer 404. A site with the banner off shows no banner and cannot log a choice. An enquiry sent now gets no suggested reply. |
| The operator switches features on | Three features switch on from the operator console. SMS reads "Not configured" and is refused in the console and through the API. A Resend key is saved, the field empties, and the key is in no API response, not in the audit log, and only as ciphertext in the database. |
| Enquiry to reply | A new enquiry gets an AI suggested reply that is stored and not sent. The owner alert and auto-reply go out through the client's own Resend key. The owner edits the reply and presses Send; only then is it emailed, once, with an unsubscribe link and header. The response clock, the lead's source ("Google ads") and the Sources page update. "Send the monthly report now" emails the owner. |
| The consent banner | Both choices off. Three buttons on one row, same size, only "Accept both" in the brand colour. Nothing stored and nothing logged before a choice. Keyboard only works. The choice is stored per site and logged with a timestamp. The footer link reopens it. No animation under reduced motion. No accessibility violations (axe, WCAG 2.2 AA). |

## Part B: click through it locally (about 10 minutes)

Needs Node 22.12+, pnpm and a local Postgres (the same three lines as Part A). Then:

```
pnpm install && pnpm build && pnpm --filter @rebirth-wd/api demo
```

Four browser windows open, already signed in. Close them (or press Ctrl+C) to stop. Every run starts from a clean database.

| Window | Address | Who you are |
|---|---|---|
| Operator console | http://127.0.0.1:5173/operator | You, the operator |
| Business dashboard | http://127.0.0.1:5173 | The owner of Calder + Vale |
| Demo site | http://127.0.0.1:4400/about.html | A visitor |
| Demo outbox | http://127.0.0.1:4401 | Every email the API "sent". None is real. |

Steps:

1. **Off by default.** In the business dashboard there is no Sources link and no clock. Do not open the banner page yet: a site checks whether its banner is on at most once every 5 minutes, so looking early means waiting 5 minutes after step 2. (Part A proves the banner stays away while it is off.)
2. **Switch features on.** Operator console, find Calder + Vale, press **Features**. Switch on Instant response, Consent banner and Attribution and reporting. SMS reads "Not configured" and will not switch on.
3. **Save the client's email settings.** In the same panel: Send from `hello@calder.example`, Resend API key `re_demo_key_12345678` (any made-up key works here), **Save settings**. The field empties and the line below reads "Resend key: saved." It is never shown again.
4. **Consent banner.** In the demo site window go to http://127.0.0.1:4400/consent.html. The banner appears with both switches off and three equal buttons. Try the keyboard: Tab, Space, Enter. Choose something, then use **Privacy choices** in the footer to reopen it.
5. **Send an enquiry.** On the same page, fill in the enquiry form and send it.
6. **Emails.** Refresh the demo outbox: the owner alert and the auto-reply are there, from "Calder + Vale <hello@calder.example>". The suggested reply is not.
7. **Approve the reply.** Business dashboard, open the new lead. Under **Reply** is the suggested text, marked "Suggested by AI". Change a word, press **Send reply**. Refresh the outbox: it is there now, with an unsubscribe line. The lead shows "First reply after …".
8. **Source and report.** The lead's **Source** section shows where it came from (add `?utm_source=google&utm_medium=cpc` to the demo page address before step 5 to see "Google ads"). Pages viewed appear only if you allowed Website tracking. The **Sources** page totals it. In the operator console, **Send the monthly report now**, then refresh the outbox.
9. **Off again.** Switch a feature off in the operator console and reload the business dashboard: its screens are gone.

## Part C: on the live demo business

The live API and dashboard have the features, and the live database has the seven new tables. Every feature stays off for every business until you switch it on, so no client sees a change. To stop testing, switch the features off again: their screens and background work go away.

Settings, all optional:

| Name | Where | What for |
|---|---|---|
| `SETTINGS_ENCRYPTION_KEY` | Worker secret | Encrypts each client's Resend key. The deploy workflow creates it once. Nothing for you to do. |
| `OPENROUTER_API_KEY` | GitHub secret (repo rebirth-pulse) | AI suggested replies. Free account at openrouter.ai, no card needed for free models. Without it, replies use the built-in wording. |
| `AI_MODEL_DEFAULT` | `apps/api/wrangler.jsonc` | Default model. Check `meta-llama/llama-3.3-70b-instruct:free` is still listed at openrouter.ai/models, or change it. |
| The client's Resend key and "Send from" address | Operator console, Features | Not an environment variable. From the client's own Resend account, with their domain verified there. |
| `SMS_PROVIDER`, `SMS_FROM`, `SMS_ACCOUNT`, `SMS_API_KEY`, `SMS_WEBHOOK_SECRET` | wrangler vars and secrets | Leave unset. SMS stays "Not configured". |

Steps:

1. Open https://rebirth-pulse-dashboard.alexharris0079.workers.dev/operator, find Calder + Vale, press **Features**.
2. Switch on Instant response and Attribution and reporting.
3. Enter the Send from address and the Resend API key for the account that should send Calder + Vale's mail, and save. Until you do, mail keeps going out through Pulse in sandbox mode, where lead-facing email (the auto-reply and approved replies) is not delivered and Send is disabled with the reason shown.
4. Send an enquiry from the demo site's Get a price page. Check the owner alert arrives, open the lead in the dashboard, approve the suggested reply, and check it arrives with an unsubscribe link.
5. Press **Send the monthly report now** and check the owner's inbox.
6. Consent banner on the demo site needs one more release, because the demo site takes the widget from npm:
   1. Merge a release PR here (`pnpm changeset version`) so `@rebirth-wd/pulse-widget` with `<pulse-consent>` is published.
   2. In rebirth-wd/dummy, bump the widget, call `definePulseConsent()` next to `definePulseEnquiry()` in `src/components/Pulse.astro`, and add `<pulse-consent site-key="…">` to the layout and `<a href="#" data-pulse-consent hidden>Privacy choices</a>` to the footer.
   3. Switch on Consent banner for Calder + Vale. Allow up to 5 minutes for the site to pick it up.

   A site that loads the widget from the CDN (`/widget/v1/pulse.js`) needs only the two HTML tags.
