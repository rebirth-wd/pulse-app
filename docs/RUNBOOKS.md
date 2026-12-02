# Runbooks

What to do when something goes wrong. Written for one person at a keyboard, in the order to do things.
Covers all three repos: pulse-app (API, dashboard, widget), pulse-site (demo and client sites) and pulse-landing.

| Live thing | Cloudflare Worker | Deployed by |
| --- | --- | --- |
| API and widget script | `pulse-app-api` | pulse-app `.github/workflows/deploy-api.yml` |
| Dashboard and operator console | `pulse-app-dashboard` | pulse-app `.github/workflows/deploy-dashboard.yml` |
| Demo site | `pulse-site` | pulse-site `.github/workflows/deploy.yml` |
| Landing page | `pulse-landing` | pulse-landing `.github/workflows/deploy.yml` |

Database: Neon project `rebirth-pulse-dev`, branch `main`, database `pulse` (Sydney).

The on-call agent (`docs/ONCALL.md`) raises most of these itself: it comments on an issue labelled `oncall` with
what it found and what it can do, and runs a fix only after a reply of `approve`. The steps below are what it
follows, and what to do by hand when it offers nothing.

## 1. Something is down

The uptime check (`.github/workflows/uptime.yml`, list of addresses in `scripts/uptime.sh`) opens an issue titled
"Site down: the uptime check failed" and closes it when everything answers again.

1. Open the address from the issue in a browser. If it loads, it was a blip: leave the issue to close itself.
2. Check the providers before the code: <https://www.cloudflarestatus.com>, <https://neonstatus.com>,
   <https://status.clerk.com>, <https://resend-status.com>. If one is red, wait; nothing here fixes it.
3. Look at the last deploy: the repo's Actions tab, newest "Deploy" run. If it is red, or the outage started just
   after a green one, roll back (section 2).
4. Read the Worker's logs: Cloudflare dashboard > Workers & Pages > the Worker > Logs.
5. API answers `/v1/health` but the dashboard shows errors: the database is the likely cause. Neon console >
   project > Monitoring. A paused database wakes on the first query; a project over its free allowance does not.
6. Enquiries during an API outage are not lost on sites built from pulse-site: the plain form posts to the site's
   own `/api/contact` and emails the business directly.

Afterwards, write three lines in the issue before closing it: what broke, how long, what changed so it will not
happen again.

## 2. Roll back a bad release

Cloudflare keeps earlier versions of every Worker. Rolling back switches traffic to one of them in seconds.

- In the browser: Cloudflare dashboard > Workers & Pages > the Worker > Deployments > the last good version >
  "Roll back".
- From a terminal with a Cloudflare token: `npx wrangler rollback --name <worker name>`.

Then fix `main`, or the next merge deploys the bad code again: revert the change on GitHub (the merged change's
page has a "Revert" button) and let it merge on green.

The database does not roll back with the Worker. Migrations are additive for this reason (new tables, new nullable
or defaulted columns), so the previous Worker keeps working against the newer schema. Never roll back a migration
by hand on the live database; ship a new one.

## 3. Suspected data breach

Examples: a secret pushed to a public repo, one business seeing another's leads, an account taken over, a lost
laptop that was signed in, a provider telling you they were breached.

The Notifiable Data Breaches scheme (Privacy Act 1988, Part IIIC) applies when personal information is accessed,
disclosed or lost and serious harm to a person is likely. A suspected breach must be assessed within 30 days, and
if it is an eligible breach the OAIC and the affected people must be told as soon as practicable. This runbook is
not legal advice; for anything beyond a clearly contained mistake, get advice.

1. **Contain, the same hour.** Rotate the secret (section 5). Suspend the business in the operator console if an
   account is involved. Roll back if a release caused it.
2. **Write down the facts** in a private note, not a public issue: when it started and ended, what data (names,
   emails, phones, messages), which businesses, how many people, how it was found.
3. **Assess serious harm.** Enquiry details are contact details and a message: lower risk than financial or
   health data, but a message can hold anything. If unsure, treat it as likely.
4. **Tell the businesses affected.** Pulse holds their customers' details on their behalf; they decide with you
   who notifies the customers.
5. **Notify** if it is an eligible breach: the OAIC form at <https://www.oaic.gov.au/privacy/notifiable-data-breaches>
   and the affected people, saying what happened, what information, and what they should do.
6. **Record it** in DECISIONS.md: what happened and what was changed.

## 4. A privacy request (see, correct or delete my information)

Anyone can ask a business what it holds about them, to correct it, or to delete it. The business owns the answer;
Pulse does the work. Reply within 30 days.

Until the dashboard has its own delete and export buttons (gap audit, legal 1 and 7), this is done by hand in the Neon SQL editor as the
owner role, always scoped to one business. Find the tenant id in the operator console.

```sql
-- What do we hold about this person? (send the business the result)
SELECT id, created_at, name, email, phone, suburb, project_label, message, status
FROM enquiries WHERE tenant_id = '<tenant id>' AND lower(email) = lower('<their email>');

-- Delete it. Rows that hang off the enquiry (notes, drafts, attribution, text messages) must go too:
-- check each table that has an enquiry_id column in packages/db/src/schema.ts before running the delete.
BEGIN;
DELETE FROM enquiries WHERE tenant_id = '<tenant id>' AND lower(email) = lower('<their email>') RETURNING id;
-- look at the ids returned, then COMMIT; or ROLLBACK;
```

Leave `email_suppressions` and `sms_opt_outs` alone: they exist so the person is not contacted again.
The nightly backups (once switched on) still hold the deleted rows until they age out; say so if asked.

## 5. Secrets: where they live and how to rotate them

No secret is in a repo. GitHub repo secrets are copied into the Workers by the deploy workflows.

| Secret | Lives in | To rotate |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | GitHub secrets, each repo | New token in Cloudflare (pulse-app's also needs Account > Hyperdrive > Edit), replace the secret, run Deploy |
| `DATABASE_URL_MIGRATIONS` (owner role) | GitHub secret, pulse-app | Neon console > Roles > reset `pulse_owner` password, update the secret |
| `pulse_app` database password | Only inside Cloudflare Hyperdrive `pulse-db` | Delete the Hyperdrive config and run Deploy API: the workflow makes a new password and config |
| `RESEND_API_KEY` | GitHub secret, pulse-app and pulse-site | New key in Resend, replace the secret, run Deploy |
| `UNSUBSCRIBE_SECRET` | Worker secret, made once by the deploy | Rotating breaks unsubscribe links in emails already sent. Only if leaked. |
| `SETTINGS_ENCRYPTION_KEY` | Worker secret, made once by the deploy | Do not rotate casually: saved per-client Resend keys stop decrypting and must be re-entered in the operator console |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | GitHub secret; Worker secrets set by the deploy | Roll the key in Stripe, replace the secret, run Deploy API. It must be the Secret key (`sk_test_`), not the Publishable key (`pk_`): the "Set secrets" step of Deploy API warns with the kind of value it found and skips Stripe setup |
| Clerk keys | Publishable key is public (in `wrangler.jsonc`). No Clerk secret is in the Worker. | Clerk dashboard |
| `NPM_TOKEN` | GitHub secret, pulse-app | New token on npmjs.com, replace the secret |
| `ANTHROPIC_API_KEY` (optional) | GitHub secret, pulse-app. Read only by the on-call workflow | New key in the Anthropic Console, replace the secret |
| `ONCALL_GITHUB_TOKEN` (optional) | GitHub secret, pulse-app; copied to the API Worker by the deploy | New fine-grained token (this repository only, Actions: read and write), replace the secret, run Deploy API |
| `PUBLISH_GITHUB_TOKEN` (optional) | GitHub secret, pulse-app; copied to the API Worker by the deploy | New fine-grained token (the client site repositories only, Actions: read and write), replace the secret, run Deploy API |

A secret that reached a public repo or a log is burnt: rotate it first, then tidy up. Removing it from git
history does not un-leak it.

## 6. A security report arrives

Reports come through GitHub's private vulnerability reporting (linked from `SECURITY.md` and each site's
`/.well-known/security.txt`). Reply within 5 business days. Fix on a private branch if the hole is serious, merge,
confirm the deploy, then tell the reporter. If personal information was exposed, section 3 applies as well.

`security.txt` carries an `Expires` date. pulse-site and pulse-landing have a test that fails 30 days before it;
the dashboard's copy is `apps/dashboard/public/.well-known/security.txt`: move all three forward together.

## 7. Email complaints

Every email to a lead carries a one-click unsubscribe (Spam Act 2003). If someone complains anyway: check
`email_suppressions` for their address, add it if missing, and reply to them the same day. A complaint from the
ACMA goes to legal advice before any reply.
