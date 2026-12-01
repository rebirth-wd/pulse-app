# On-call agent

Decision D60. Code: `apps/oncall` (the agent), `.github/workflows/oncall.yml` (what wakes it),
`apps/api/src/modules/oncall` (the page behind the emailed approve link).

## What it does

1. **Wakes** when one of these fails on `main`: the uptime check, a release (API or dashboard), the nightly
   backup, the security checks, the checks on a merged change.
2. **Assesses.** It re-checks the addresses, reads the provider status pages, the recent releases and Cloudflare's
   release history, and applies the runbooks' rules. With the model switched on, Claude writes the summary.
3. **Alerts.** A comment on a GitHub issue labelled `oncall` (GitHub emails the owner), and an email to
   `ONCALL_EMAIL_TO`.
4. **Waits for approval.** Nothing runs by itself, ever. Approve by replying `approve` on the issue (replying to
   GitHub's notification email works), or with the link in the alert email, which shows a confirm page first.
   `approve 2` picks another option. `dismiss` turns them all down. An alert stays open for 12 hours and can be
   used once.
5. **Acts**, then writes what happened on the same issue and emails it.

The agent runs in GitHub Actions, not in a Worker: it keeps working when the API is down, uses no Workers cron
trigger and no Worker CPU, and costs nothing on a public repository.

## What it may run

| Action | When it is offered | Undo |
| --- | --- | --- |
| Roll the API or the dashboard back to the version that was live before the last release | That service is down and a release went out in the last 24 hours (recommended inside 3 hours, unless Cloudflare reports a major incident) | Run the release again |
| Re-run the failed jobs of a release | A release failed on its first attempt | Nothing to undo |
| Release again from `main` | That service is down | Roll back |
| Drill action | A drill | Changes nothing |

Before a rollback runs it checks again: the Worker still has the name the alert was made for, the address is
still down, nothing else was released since, and the version is still in Cloudflare's history. If any is false
it refuses and says why.

Everything else is alert-only, on purpose: a failed backup, a failed security check, failed checks on `main`,
and anything about the database, secrets, a breach or a privacy request. Those follow `docs/RUNBOOKS.md` by hand.

Not covered yet: the demo site and the landing page (other repositories: the alert names them and offers no
action), Sentry error alerts and "Report a problem" (each already reaches the owner directly), and switching
something off for one business (no check reports which business is affected).

## The log

The incident issue is the log: the alert, who approved what, how and when, and the result, each a comment by the
workflows' bot with GitHub's timestamp. Every incident: issues labelled `oncall`, open and closed. The repository
is public, so nothing a customer typed is ever written there or sent to the model.

## Switches

Repository variables (Settings > Secrets and variables > Actions > Variables). All optional.

| Variable | Default | Meaning |
| --- | --- | --- |
| `ONCALL_MODE` | `on` | `alert` alerts but never runs anything. `off` stops the agent. |
| `ONCALL_AI` | off | `on` lets Claude write the assessment. Also needs the secret `ANTHROPIC_API_KEY`. |
| `ONCALL_AI_MODEL` | `claude-haiku-5-5` | The model. |
| `ONCALL_AI_MAX_PER_MONTH` | `100` | Most model calls in a calendar month. |
| `ONCALL_EMAIL_TO` | `info@rebirthwebdesign.com.au` | Where alert emails go. |
| `ONCALL_EMAIL_FROM` | `Pulse on-call <no-reply@rebirthwebdesign.com.au>` | Sender, on the domain verified in Resend. |
| `ONCALL_APPROVERS` | the repository owner | GitHub logins who may approve, comma-separated. |
| `ONCALL_APPROVAL_HOURS` | `12` | How long an alert can be approved. |

Secrets it reads: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (rollback), `RESEND_API_KEY` (email),
`ANTHROPIC_API_KEY` (the model, optional), and `ONCALL_GITHUB_TOKEN` (the approve link, optional: the API deploy
copies it into the Worker).

## What the model costs

Claude Haiku 5.5 is US$0.10 per million tokens in and US$0.50 out (checked 2026-11-03).

- One assessment is about 5,000 tokens in and 800 out: about US$0.001.
- A realistic month is 5 to 10 incidents: about one US cent.
- Hard limits in the code: one model call per incident, 100 a month, a reply of at most 2,000 tokens, and no
  call at all when the prompt would pass 60,000 characters. The most the agent can spend is about US$0.30 a month.
- Set a monthly spend limit on the API key's workspace in the Anthropic Console as well. That limit is the one
  the provider enforces.

Without the model the agent works the same from its built-in rules; only the wording of the summary differs.

## The approve link

`https://<API>/v1/oncall/approve?c=<comment>&o=<option>&k=<key>`. The key is random, sent only in the email, and
only its SHA-256 is in the public issue. The page reads that one comment from GitHub, checks the workflows' bot
wrote it, the key matches and the alert is still open, and shows what will run. Only the button acts, so a mail
scanner that opens links runs nothing. The button starts the on-call workflow, which checks everything again.

Off until the secret `ONCALL_GITHUB_TOKEN` exists; until then the page says to reply `approve` on the issue.

## Try it

Actions > On-call > Run workflow > `drill`. It opens an "On-call drill" issue with one harmless option. Reply
`approve`, or use the emailed link; the result appears on the issue. Close the issue afterwards.

## Not verified against the live services

The tests run against stand-ins. Not yet exercised for real: a Cloudflare rollback through the API, an alert
email through Resend from a workflow, the approve link against GitHub, and a model call. A drill proves the
alert, the email, the link and the approval. The first real rollback is the first real test of that call.
