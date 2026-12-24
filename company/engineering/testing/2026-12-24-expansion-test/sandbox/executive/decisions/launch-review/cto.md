---
title: "Launch readiness assessment: Technology"
author: Chief Technology Officer
created: 2026-12-24
last_updated: 2026-12-24
version: 0.1
status: Draft
project: RentWatch launch readiness review (/launch-review), functional test
sources: /home/user/Rentwatch at commit 0166e2a (with uncommitted changes in company/ and .claude/ only); README.md; CLAUDE.md; vercel.json; src/server/index.js, app.js, outbox.js, stripe.js, db.js; `npm test` run 2026-12-24
---

# Launch readiness assessment: Technology, RentWatch landlord and tenant app plus public website

| Field | Answer |
|---|---|
| Readiness status | **Not ready.** The app has no host, so it cannot launch. The public website on Vercel can stay up as it is: it only links to the demo. |
| Supporting evidence | `npm test` run by the CTO, 2026-12-24, commit 0166e2a: `# tests 107 # pass 107 # fail 0` (6.2 s). Code and README read (paths in Sources). I did not check the Vercel deployments, DNS, Stripe or any live host in this review. |
| Outstanding issues | See below. |
| Identified risks | None in the company risk register yet (`shared-knowledge/risk-register.md`: "No risks yet"). The CEO or EA should add T1 to T5 below. |
| Recommended actions | See below. |
| Responsible owner | CTO, except where another owner is named. |
| Target completion date | Not set. It depends on the hosting decision (T-0001). My estimate, low confidence: 4 to 8 weeks of engineering once a host is approved. That excludes the external solicitor review and the penetration test. |

## Area by area (findings from the code)

| Area | Status | Evidence and gap |
|---|---|---|
| Hosting | Not ready | The website is on Vercel and is static only (`vercel.json`, `dist/site`). The app is a long-running Node server with SQLite and timers (`src/server/index.js`) and has no host (CLAUDE.md; hosting task T-0001 is open). There is no staging environment for the app. |
| DEMO_MODE and secrets | Conditional | `DEMO_MODE` is on unless set to exactly `false` (`index.js:5`), so a missing setting fails open into demo mode: seeded accounts, MFA and reset codes shown on screen, reset endpoints live. Startup refuses to run without `WEBHOOK_SECRET` and `PAYMENTS_WEBHOOK_SECRET` when demo mode is off. It does not check `STRIPE_WEBHOOK_SECRET` (the webhook returns 503 at runtime instead, `stripe.js:123`), `SECURE_COOKIES` or `PUBLIC_URL`. No secret store has been chosen. |
| Email and SMS | **Not ready (blocker)** | The outbox marks every non-supportive message `delivered` and sends nothing (`outbox.js:50`). With demo mode off, verification, password-reset, invite, receipt and alert emails never arrive, so users cannot sign up or recover their accounts. The README says the same: "no real email or SMS". |
| Payments, live mode | Not ready | The Stripe integration is built and tested against a stand-in (`test/stripe.test.js`). Nothing in the repository records that `npm run stripe:check` has been run in test mode, or that the Stripe CLI webhook flow has been tried. The live keys, the webhook registration and the Connect platform approval are all outstanding. Going live needs Founder approval. |
| Backups | Not ready | All data, including uploaded documents (`documents.data`, `db.js:291`), sits in a single SQLite file. There is no backup job and no restore has been tested (README "Before a live release"). |
| Monitoring | Not ready | There is no health endpoint, no error tracking and no uptime alert. Errors only go to stderr (`index.js:20`). Failures in the hourly jobs are only logged to the console. Rate limits are kept in memory and are lost on restart. |
| Rollback | Not ready | The website can roll back through Vercel. The app has no deploy pipeline and no rollback procedure. Schema migrations run in place at startup with no down path, so a rollback has to restore the database from a backup. |
| Security review | Not ready | Done well: scrypt passwords, hashed single-use tokens, HMAC-signed webhooks, server-side access checks, CSP and nosniff headers. Missing: real TOTP MFA (the demo code takes its place), HSTS, documents encrypted at rest, upload virus scanning, short-lived download links and a time-limited reviewer login. No independent review or penetration test has been done. |
| Tests | Ready | 107 of 107 pass locally. There is no CI on the main branch, so this is one run on one machine. No tests exist for production configuration or load. |
| Data deletion | Not ready | There is no account-deletion or erasure route and no retention job. The only delete is the demo-wide `wipe()` (`db.js:331`). The retention schedule and privacy impact assessment are still to do (README; CLO). |

## Top issues (all block launch)

1. **No production host for the app (T-0001).** Without one, there is nothing to deploy, back up, monitor or roll back. Owner: CTO prepares an options paper with costs. The CFO reviews the costs. The Founder approves the spend.
2. **Email and SMS are not sent.** The outbox only simulates delivery, so in production sign-up, password reset and receipts break. Owner: CTO, once the CEO approves an email/SMS provider (a new service, which also needs the Founder's spend approval and the CLO's vendor check).
3. **No backups, no monitoring, no rollback, and demo mode on by default.** Owner: CTO. Make startup refuse to run without an explicit `DEMO_MODE=false` and the required secrets. Add a health check, alerting and a scheduled off-host backup of the SQLite file with a tested restore.

## Other recommended actions

- Run `npm run stripe:check` with `sk_test_` keys, then the Stripe CLI webhook flow, and record the evidence. Live keys only with Founder approval (CTO, with the CFO for fees).
- Build a data deletion and export path against the CLO's retention schedule (CTO with the CLO).
- Add TOTP MFA, HSTS, encrypted document storage with scanning, and CI on the main branch. Commission an external security review before launch (cost to the CFO, approval from the Founder).
- Rehearse an incident with the Head of Support and run a restore drill before go-live.

I made no claim beyond the evidence above. I did not deploy, configure or change anything.
