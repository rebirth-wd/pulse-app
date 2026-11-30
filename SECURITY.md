# Security

## Reporting a problem

Please report a suspected vulnerability privately, not in a public issue:
[report a vulnerability](https://github.com/rebirth-wd/pulse-app/security/advisories/new).

Say what you found, how to reproduce it and what it lets someone do. Please do not access other people's data,
send bulk enquiries or email, or run automated scans against the live sites: a local copy shows the same behaviour.

We aim to reply within 5 business days and to tell you when a fix is live. There is no bug bounty.

## What is checked automatically

`.github/workflows/security.yml` runs CodeQL on every change and weekly, and audits the shipped packages for known
high and critical vulnerabilities. The contact file served to researchers is
`apps/dashboard/public/.well-known/security.txt`; renew its `Expires` date together with the ones in pulse-site and
pulse-landing (their tests fail 30 days before it). What to do when a report arrives: `docs/RUNBOOKS.md`.
