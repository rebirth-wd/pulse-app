# Data processing terms (draft)

> **Draft. Not legal advice, and no lawyer has checked it.** Do not send it to a client or publish it until a
> legal review is recorded in [DECISIONS.md](../DECISIONS.md) (D58). Items a reviewer must settle are marked
> **[REVIEW]**. Blanks to fill in are marked **[FILL]**.

Plain-English terms for a business that uses Rebirth Pulse. They sit beside the Pulse terms of service and
privacy policy. If these terms and the terms of service disagree about personal information, these terms win.

## 1. Who is who

- **We, us, Pulse:** Rebirth Web Design, Bundaberg, Queensland. ABN **[FILL]**. Contact: info@rebirthwebdesign.com.au.
- **You, the business:** the business that holds the Pulse account.
- **Your customers:** people who send an enquiry through your website, or whose details you put into Pulse.
- **Customer information:** personal information about your customers that Pulse holds for you.

You decide why and how customer information is used. We handle it for you, on your instructions. Under the
Privacy Act 1988 (Cth) each of us is still responsible for its own handling of personal information.
**[REVIEW: whether either party is exempt as a small business operator, and whether to bind both to the
Australian Privacy Principles by contract regardless.]**

## 2. What we handle and why

| | |
| --- | --- |
| Whose information | Your customers, and the people you invite to your Pulse account |
| What | Name, email, phone, suburb, the job they ask about, their message, and the pages they viewed before sending it (only if your consent banner is on and they agreed). Notes and draft replies you write. Whether they unsubscribed. |
| What we do not ask for | Payment card details, government identifiers, health information. A customer can still type anything into a message; treat messages as possibly sensitive. |
| Why | To receive enquiries from your website, show them to you, alert you by email, send your replies and follow-ups, and report totals to you. |
| How long | While your account is open, then as set out in section 9. |

Your instructions to us are: these terms, the settings you choose in the dashboard, and anything you ask of
us in writing. We do not use customer information for our own marketing, sell it, or use it to train
AI models.

## 3. What you are responsible for

- Telling your customers, in your own privacy policy, that you collect their details, why, and that a service
  provider stores them for you.
- Having a lawful reason to contact them. Emails and text messages sent to customers through Pulse must meet
  the Spam Act 2003 (Cth): consent, your identity, and a working unsubscribe. Pulse adds the unsubscribe link
  and honours it; you must not work around it.
- Keeping your sign-in details safe and removing people from your account when they leave.
- Not putting information into Pulse that you have no right to hold.

## 4. What we are responsible for

- Handling customer information only on your instructions and only for the purposes in section 2.
- Keeping it confidential. Only people who need it to run or support Pulse can reach it, and they are bound
  to keep it confidential.
- Protecting it with the measures in section 5.
- Helping you answer a customer who asks to see, correct or delete their information (section 7).
- Telling you about a data breach (section 8).
- Deleting or returning it when the agreement ends (section 9).

## 5. Security measures

What is in place today:

- Each business's records are separated in the database by row-level security, enforced by the database
  itself and tested for every table. The application cannot read across businesses.
- Access by Pulse staff goes through audited operator functions that do not return a lead's name, email,
  phone or message.
- Encryption in transit (HTTPS everywhere) and at rest (by the database and hosting providers).
- Sign-in is handled by Clerk. No passwords are stored by Pulse.
- Keys you give us (for example your own email-sending key) are encrypted with AES-256-GCM and never shown again.
- No secrets are kept in source code. Code is scanned on every change and packages are audited weekly.
- Error reports contain no request content and no customer information.
- Written runbooks cover an outage, a rollback and a data breach.

Not yet in place, and stated here so the document stays honest: **[REVIEW before signing with any client]**

- Nightly encrypted backups are built but only run once a passphrase is set. Until then recovery relies on
  the database provider's short undo window.
- The service runs on the providers' free tiers, with no uptime commitment.
- No independent security audit or penetration test has been done.

## 6. Other providers we use

You agree that we use the providers below to run Pulse. Each is bound by its own terms to protect the
information it handles. We will tell you before adding a provider that handles customer information
**[REVIEW: notice period; suggested 14 days]**, by email or a notice in the dashboard. If you object for a
good reason and we cannot work around it, you may end your account.

| Provider | What it does | Customer information it handles | Where |
| --- | --- | --- | --- |
| Cloudflare | Hosting, security, queues | Passes through in transit | Worldwide network |
| Neon | Database | All of it, stored | Sydney, Australia |
| Clerk | Sign-in and accounts | Your team's names and emails, not your customers' | United States |
| Resend | Sends email | Alert emails to you and replies to customers: name, email and message content | United States |
| Stripe | Payments, paid plans only | None of your customers'. Your billing details. | United States and others |
| Sentry | Error reports, when switched on | None by design | United States |
| Google Analytics or Cloudflare Web Analytics | Website totals, only if you connect one | None. Daily totals only. | United States and others |
| An AI provider (OpenRouter or another we name) | Drafts a reply for you to check, only if switched on for your business | First name, the job and the message | United States and others |
| A text-message provider (named before it is switched on) | Sends text messages, only if switched on for your business | Phone number and message | To be named |

Some of these store or process information outside Australia. **[REVIEW: Australian Privacy Principle 8
(cross-border disclosure) and who carries that responsibility.]**

## 7. Requests from your customers

If a customer asks us directly about their information, we pass the request to you and do not answer for you
unless you ask us to. When you ask, we will find, correct, export or delete a customer's records within
**[REVIEW: suggested 10 business days]**, so that you can answer within the 30 days the Privacy Act allows.
Unsubscribe and opt-out records are kept after deletion so that the person is not contacted again.

## 8. Data breaches

If we become aware that customer information has been accessed, disclosed or lost without authorisation, we
will tell you without undue delay and no later than **[REVIEW: suggested 72 hours]** after confirming it, with
what we know: what happened, when, what information, which of your customers, and what we have done.
We will keep you updated and help you assess it. You decide, with us, who notifies your customers and the
Office of the Australian Information Commissioner under the Notifiable Data Breaches scheme.
**[REVIEW: which party notifies when both hold the same information.]**

## 9. When the agreement ends

You can export your leads **[REVIEW: export is not built yet; until it is, we provide a file on request]** and
ask us to delete your account. Within 30 days of the account closing we delete customer information from the
live database. Encrypted backups keep it for up to 30 more days and are then deleted. We may keep what the
law requires us to keep, such as billing records.

## 10. Checking on us

On request, at most once a year, we will answer reasonable written questions about how we meet these terms
and share the current list of providers. **[REVIEW: on-site audits are not offered; confirm that is acceptable
for the clients we expect.]**

## 11. Liability and law

The limits of liability in the terms of service apply to these terms. **[REVIEW: liability cap, indemnities
and insurance.]** These terms are governed by the law of Queensland, Australia.

## 12. Changes

We may update these terms to reflect a change in the law or in how Pulse works. We will tell you at least
**[REVIEW: suggested 30 days]** before a change that reduces your protection.

---

Version: draft 1, 1 December 2026. Keep the provider table in step with the privacy policy in
rebirth-wd/pulse-landing and with what is actually switched on.
