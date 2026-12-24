---
title: Email delivery through Brevo: Founder setup steps and build plan
author: Chief Technology Officer
created: 2026-12-24
last_updated: 2026-12-24
version: 0.1
status: Draft, awaiting Founder confirmation
project: RentWatch launch readiness (risk R-0001)
sources: Founder message 2026-12-24 ("I'm currently using Brevo for my email"); code read of src/server/outbox.js, app.js, commands.js, settings.js, payments.js, receipts.js, collections.js, market.js, alerts.js, documents.js, insurance.js, wallet.js, investments.js, api/server.js, api/cron.js, vercel.json; Brevo public docs NOT reachable from this session (see section 6)
---

# Email delivery through Brevo

The app is closed (Vercel Authentication) and stays closed. Nothing in this plan opens it. This plan gets the domain
and Brevo ready, then I build the sender and test it only with allow-listed addresses.

## 1. What the app does today (code read, 2026-12-24)

**No email is sent. Nothing is connected to any provider.** Every message goes into a database table, `outbox`
(`src/server/outbox.js`), written in the same transaction as the change that caused it. A worker (`outbox.process()`)
picks messages up: on Vercel, at most once a minute after a request (`api/server.js`) and once a day by the cron
(`api/cron.js`, 06:17 UTC).

What the worker does with them:

| Message | What happens now |
|---|---|
| `supportive` (arrears message to a tenant) | Safety checks run again, then the row is marked `sent` and the audit log says "Supportive message sent by email". The code comment says "A real provider call would go here". **Nothing is sent.** |
| Every other kind | Marked `delivered` straight away. **Nothing is sent.** |
| `collect` | Not a message: it is the Direct Debit collection job (a handler in `collections.js`). Not affected by email. |

So the status `sent`/`delivered` and audit lines such as "Invitation sent by email" or "Tenant notified" are not true
today. In the demo, codes and links are shown on screen (`demo: { verifyToken, code, resetToken }`) instead.

### Message types that need email

| Group | Kind | Recipient | Where |
|---|---|---|---|
| Account security | `verify` (email verification at sign-up and resend) | landlord | `app.js` |
| | `mfa` (6-digit sign-in code, expires in 5 minutes) | landlord | `app.js` |
| | `reset` (password reset link, 1 hour) | landlord or tenant | `app.js` |
| Tenant | `invite` (join code) | tenant (email, text or post) | `commands.js` |
| | `supportive` (arrears message, 30 s delay, final safety check) | tenant | `commands.js`, `outbox.js` |
| | `reminder` (rent due soon) | tenant | `payments.js` |
| | `receipt` (rent receipt) | tenant | `receipts.js`, `collections.js` |
| | `notice` (Universal Credit, end of tenancy, transfer, deposit, recovery notices) | tenant | `commands.js` |
| | `document`, `inventory` | tenant | `documents.js`, `commands.js` |
| Landlord notifications (respect the landlord's notification settings) | `owner-paymentReceived`, `owner-paymentFailed`, `owner-shortfall`, `owner-enquiry`, `owner-inventory`, `owner-insurance` | landlord | `settings.js` `notifyOwner`, `insurance.js` |
| Public / marketplace | `viewing` (viewing booked), `alert` (home alert confirmation and alert digests) | enquirer, alert subscriber | `market.js`, `alerts.js` |
| | `developerReceipt` (request received) | requester | `investments.js` |
| | `investorConfirm` (investor updates double opt-in) | investor | `investments.js`; investment features stay off at launch |

The staff platform (admin) sends no email today.

### Defects the build must fix (found in this read)

1. **Verification, reset and sign-in-code emails carry no link or code.** The body is only "Open your verification
   link"; the token exists only in the demo response. The sender must put the link or code in the email.
2. **Secrets would sit in the database.** Tokens are stored hashed, but the invite code is already written in plain
   text into `outbox.body`, and the alert and investor confirmation links carry raw tokens there too. Passing reset
   links and sign-in codes the same way would undo the hashing.
3. **The sign-in code can arrive too late.** It expires in 5 minutes, but the worker runs at most once a minute and
   only after a request. Security emails must be sent at once, not left to the worker.
4. **False statuses and audit lines** (`sent`/`delivered`, "sent by email") while nothing is sent.
5. **One receipt path has no recipient** (`collections.js`, Direct Debit receipt: no `channel` or `recipient`).
6. **No retries.** One failure marks a message `failed` for ever; temporary provider errors (rate limit, outage)
   need a limited retry.
7. **Text messages (SMS) and post** are queued but there is no SMS provider. Out of scope here; they will be marked
   "not sent, no provider" instead of `delivered`.

## 2. What the Founder does in Brevo

The exact record names and values come from your Brevo dashboard. Copy them from there; do not use values from this
document or from chat.

1. **Check the account is allowed to send transactional email.** Brevo sometimes asks new accounts to complete a
   profile or an activation review before sending. Do that first.
2. **Add the domain.** Senders, domains and dedicated IPs → Domains → Add a domain → `rentwatch.org.uk`. Choose to
   authenticate it yourself (manual DNS), not the automatic GoDaddy connection, so you can see each record.
   Brevo will show:
   - a **brevo-code TXT** record (proves you own the domain),
   - **DKIM** records (signatures; currently shown as CNAME records, older accounts may show one TXT),
   - a **DMARC** TXT record at `_dmarc`,
   - possibly an **SPF** include.
   Keep this page open for step 3.
3. **Add the sender addresses** (Senders → Add a sender), after the domain is authenticated:
   - `noreply@rentwatch.org.uk`, name "RentWatch": all app email.
   - `support@rentwatch.org.uk`: used as the **reply-to**, so replies reach a person.
   Brevo does not host mailboxes. `support@` must be a real inbox or a forward (see decision D2).
4. **Turn off open and click tracking for transactional email** (Transactional → Settings). Click tracking rewrites
   links through Brevo's servers, which would pass password-reset and invite links through a third party, and the
   tracking pixel raises PECR questions. We do not need either.
5. **Check "Authorised IPs" / IP security** (Security settings). If Brevo blocks API calls from unknown IP addresses,
   our calls from Vercel will fail, because Vercel's addresses change. Turn this off for the API key, or tell me what
   the setting shows.
6. **Create the API key** (SMTP and API → API keys → Generate a new API key), name it `rentwatch-app-production`.
   Copy it straight into Vercel (section 4). Do not paste it in chat, email, a document or this repository. If it is
   ever exposed, delete it in Brevo and create a new one.
7. **Keep marketing separate.** Do not import app users into Brevo contact lists or campaigns. App email goes only
   through the transactional API. Any newsletter needs its own consent (section 5).

## 3. What the Founder does in GoDaddy (DNS)

GoDaddy → My Products → `rentwatch.org.uk` → DNS → Manage DNS. Leave the existing A and CNAME records for the website,
`app`, `admin` and `staging` alone.

1. **Before adding anything, write down the existing TXT and MX records.** If you already receive mail at the domain
   (Microsoft 365, Google Workspace, GoDaddy email), its MX and SPF records must stay.
2. **brevo-code:** add a TXT record, name `@`, value exactly as Brevo shows (starts `brevo-code:`).
3. **DKIM:** add each record exactly as Brevo shows (type, name and value). GoDaddy adds `.rentwatch.org.uk` to the
   name itself, so enter only the part before it (for example `brevo1._domainkey`, if that is what Brevo shows).
4. **SPF, only one record allowed.** A domain may have only one TXT record starting `v=spf1`; two break SPF for
   everything. If Brevo asks for an SPF include:
   - no SPF record yet: add TXT `@` = `v=spf1 include:spf.brevo.com ~all` (use the include Brevo shows);
   - an SPF record already exists (for example `v=spf1 include:secureserver.net -all`): **edit it** and add the Brevo
     include before the ending, for example `v=spf1 include:secureserver.net include:spf.brevo.com -all`. Do not add a
     second one.
   - If Brevo's page does not ask for SPF, skip this.
5. **DMARC:** if there is no `_dmarc` record, add TXT, name `_dmarc`, starting at
   `v=DMARC1; p=none; rua=mailto:<a reporting address>` (Brevo's suggested value includes a Brevo reporting address;
   you can use that or your own). `p=none` only monitors. After a few weeks of clean reports we move to
   `p=quarantine`. If a DMARC record already exists, keep it and tell me what it says.
6. **Back in Brevo, press "Authenticate this email domain".** DNS can take from minutes to a few hours; GoDaddy is
   usually quick. All records should show green.

## 4. What the Founder does in Vercel

Project **rentwatch-app** → Settings → Environment Variables, environment **Production** only:

| Variable | Value | Sensitive |
|---|---|---|
| `BREVO_API_KEY` | the key from Brevo step 6 | **Yes** (tick Sensitive) |
| `EMAIL_FROM` | `noreply@rentwatch.org.uk` | no |
| `EMAIL_FROM_NAME` | `RentWatch` | no |
| `EMAIL_REPLY_TO` | `support@rentwatch.org.uk` | no |
| `EMAIL_MODE` | `allowlist` (see below) | no |
| `EMAIL_ALLOWLIST` | your own address(es), comma separated | no, but it is personal data, so set it here, not in git |

`EMAIL_MODE` is what I will build: `off` (default, nothing sent), `allowlist` (only sends to `EMAIL_ALLOWLIST`; all
other messages are held and logged), `live` (sends to everyone; only after you approve launch).

Also check `PUBLIC_URL` is `https://app.rentwatch.org.uk` on rentwatch-app, so links in emails are right.

**rentwatch-admin:** nothing yet; staff email doesn't exist. If we add it later, it gets its own key.

The variables take effect on the next deployment. Tell me when they are set (not their values) and I will check
that the names exist without reading the key.

## 5. Brevo account considerations

- **Transactional vs marketing.** Account, security, rent, receipt and tenancy notices are service messages and don't
  need marketing consent. Newsletters, offers and "investor updates" are marketing. They need consent under PECR and
  UK GDPR and go through Brevo campaigns with their own list, never the transactional API. Home alerts already use a
  double opt-in. **@LEGAL to confirm** how home alerts and investor updates are classed, add Brevo to the privacy
  notice as a processor, and check Brevo's data processing agreement and where data is stored.
- **Sensitive content.** Arrears and Universal Credit messages are sensitive. I suggest emails say little ("You have
  a new message about your rent account, sign in to read it") with the detail in the app. **@CPO / @LEGAL** to agree.
- **Sending limits.** Brevo's free plan has a daily limit (about 300 emails a day when last checked; please confirm on
  your plan page). That is enough for testing and a small closed beta. Before launch, the CFO should cost a paid plan
  sized for expected volume.
- **Test mode.** Two safeguards: our own `EMAIL_MODE=allowlist`, and Brevo's sandbox header, which accepts and checks
  a request without delivering it. I will use the sandbox in automated tests against the real API.
- **Reputation.** Start with low volume to your own addresses, check mail lands in the inbox (not spam) at Gmail and
  Outlook, and check DMARC reports before widening.

## 6. What I will build after you confirm

Not started. No code, Vercel or DNS changes have been made.

1. **Brevo adapter** (`src/server/email.js`): `POST https://api.brevo.com/v3/smtp/email` with the `api-key` header;
   sender, reply-to, recipient, subject, text and simple HTML; tag per message type; a 10-second timeout. No new
   package (Node 22 `fetch`).
2. **Fail-closed.** No key, `EMAIL_MODE=off`, or a recipient not on the allow-list: nothing sent, the row is marked
   held or not sent with the reason, and a log line without the address or content. Never marked `sent` unless Brevo
   accepted it (store Brevo's message ID).
3. **Outbox changes.** Claim a job before sending so two workers can't send it twice, mark it sent only after the
   provider accepts it, retry temporary errors (429, 5xx, timeout) up to 3 times with back-off, and make permanent
   errors a task for a person. Correct the statuses and audit wording. Needs a small schema change (`db.js`,
   `db/postgres-schema.sql`).
4. **Security emails.** Verification, reset and sign-in codes are sent immediately in the request, with the link or
   code put into the email at send time and **not stored in the outbox** (only a placeholder). Same for invite codes
   and confirmation links. Fixes defects 1 to 3.
5. **Templates** for every type in section 1: plain text first, a simple branded HTML version, a footer with sender
   identity and, for alerts, a one-click stop link. Copy reviewed by CPO, and by CLO for arrears and notice wording.
6. **Tests.** Unit tests with a fake Brevo (no key, allow-list, retries, no double send, no secrets in the outbox),
   the existing suite (`npm test`, `npm run test:pg`), then one real send to your allow-listed address on production
   while the app stays closed, with the Brevo message ID as evidence.
7. **Later:** Brevo webhook for bounces, complaints and blocks (stop emailing bad addresses, show "email not
   delivered" to the landlord), and a staff view of failed messages in admin.

**Estimate:** items 1 to 6 take 3 to 5 working days (I'm fairly sure of the range; most of the risk is in the outbox
and security-email changes, not the Brevo call). The webhook (item 7) takes 1 to 2 days more. Your part (sections 2
to 4) is about an hour plus DNS waiting time.

**Not verified.** The Brevo documentation sites (developers.brevo.com, help.brevo.com) and public DNS lookups were
blocked from this session, so these points come from my own knowledge and need checking against Brevo's dashboard or
docs: menu names; the DKIM record format (CNAME `brevo1/brevo2._domainkey` vs one TXT); whether SPF is still asked
for; the free-plan daily limit; the sandbox header (`X-Sib-Sandbox: drop`); the Authorised IPs setting; and where
tracking settings sit. I could not see the domain's current TXT, MX or DMARC records either, so step 3.1 matters.

## 7. Decisions needed from the Founder

- **D1.** Go ahead with sections 2 to 4, and approve Brevo as the email provider (a new external service, which needs
  CEO approval; the free plan costs nothing; a paid plan before launch needs Founder approval with the CFO's costing).
- **D2.** Where should `support@rentwatch.org.uk` (replies) go: an existing mailbox, a new one, or a forward to your
  current address?
- **D3.** Confirm the sender addresses (`noreply@` for sending, `support@` for replies) and the display name
  "RentWatch".
- **D4.** Allow me to start the build on a development branch (Level 1) once D1 is confirmed.

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-24 | Chief Technology Officer | First draft |
