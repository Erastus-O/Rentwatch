# RentWatch

Rent accounts for small private landlords in England and their tenants. See README.md for the product, the
server, the tests and the build scripts.

## Environment

Three Vercel projects in the team "Rentwatch" (`team_BKBB7e1LkQlgVSAGYLBDT77f`), all linked to the GitHub repository
erastus-o/rentwatch and deploying production from the branch `claude/sweet-ritchie-netawp`. One `vercel.json` serves
all three; the environment variable `RW_SURFACE` picks what each builds (`scripts/vercel-build.mjs`) and serves
(`api/server.js`). Functions run in Dublin (`dub1`), next to the Supabase database.

| Project | `RW_SURFACE` | Address | Project ID |
|---|---|---|---|
| rentwatch (website: static pages plus its public form API) | site | https://rentwatch.org.uk (production), https://staging.rentwatch.org.uk (staging, branch `staging`) | `prj_lKXt1gXxhENvYpRvdptMvDCi0gxw` |
| rentwatch-app (landlord and tenant app) | app | https://app.rentwatch.org.uk | `prj_Ur9ydeTgDMzDELxhzNsD036B881l` |
| rentwatch-admin (staff platform) | admin | https://admin.rentwatch.org.uk | `prj_CXGsklhE5N2Q1yh4IWp1xqvxMMsj` |

The website project answers only its public form API (`SITE_API` in `api/server.js`: home listings, enquiries and
viewings, alerts, partner applications, investor updates, developer access requests) and Stripe's two webhook
endpoints (`/api/v1/webhooks/stripe/platform|connect`, since the app is behind Vercel's sign-in) from the same database.

**Environments:** localhost → staging → production (`docs/ENVIRONMENTS.md`). The branch `staging` deploys
https://staging.rentwatch.org.uk, https://staging-app.rentwatch.org.uk and https://staging-admin.rentwatch.org.uk with
its own Supabase database and branch-scoped Preview env vars, behind Vercel's sign-in; promote with a fast-forward merge.
**Release batches:** production hides areas listed in `RW_HOLD_BACK` (Production env, all three projects; `src/shared/release.js`).
Batch 1 (Founder, 26 Dec 2026): landlord and tenant only; `RW_HOLD_BACK=developers,investors`. Batch 2 (Lettings, viewings and applications) pending: add `lettings` to `RW_HOLD_BACK` until released. Staging and localhost show everything.

The developer workspace (For Developers, FRD F01–F19) is served at `/develop` by the app and, while the app is closed, publicly by the website (https://rentwatch.org.uk/develop; `SITE_DEV` in `api/server.js`, `DEVELOP_URL` for email links) (`web/develop`,
`src/server/devspace.js`, API `/api/v1/dev/*`). Developer members have their own identity, authenticator app and
memberships; operations approve access requests in the admin platform (Developments), which creates the organisation
and emails a single-use 48-hour invitation. Partner, investment and handover capabilities (F20–F32) stay off.

The investor area is at https://rentwatch.org.uk/invest (`web/invest`, `src/server/investor-portal.js`, API
`/api/v1/invest/*`), in illustration mode (Founder decision, 25 Dec 2026): investors sign up with a password and an
authenticator app (forgotten password: a one-hour single-use emailed link plus the authenticator code; `INVEST_URL`), browse the fictional public and private catalogue (`src/shared/invest-demo.js`), register interest
(no amount, reservation or payment) and see a sample portfolio. Every screen says "Illustration only. No investment is
available." Real offers need an FCA-authorised partner and stay behind the switches in `src/server/investments.js`.

Staff reset forgotten passwords from the admin sign-in (30-minute single-use emailed link plus authenticator code; `src/server/ops.js`). All three projects have their own `BREVO_API_KEY` (admin since 25 Dec 2026) and `EMAIL_MODE=live` (D-0005, 25 Dec 2026: every address receives email); a server without one leaves queued email for one that has it (`leaveForSender` in `src/server/outbox.js`).

First-time landlord onboarding is on the website (`#start?plan=basic|premium`, `web/site/Onboard.jsx`, `src/server/onboarding.js`,
API `/api/v1/onboarding/*` served by the website project): properties and tenancies (typed or from an Excel/CSV sheet), a
Stripe subscription Checkout for one unit per tenancy, payment confirmed from Stripe, then the account with prefilled
draft tenancies and the paid plan attached. The self-contained preview simulates payment and account creation.

The admin platform is separate from the app: with `ADMIN_HOST=admin.rentwatch.org.uk`, only that host serves the staff
console and the staff API (`/api/v1/ops`, `/api/v1/cases`); every other host refuses them.

**Database:** Supabase project `oalqpwcolhyflgvbfmzd` (organisation "Rentwatch", eu-west-1, free plan). Tables are in the
private schema `rentwatch` (not exposed by Supabase's API), generated from the app's SQLite definitions
(`db/postgres-schema.sql`, `scripts/pg-schema.mjs`). Locally the app still uses SQLite; `DATABASE_URL` switches it to
Postgres, and `npm run test:pg` runs the suite on in-memory Postgres.

**Secrets the Founder sets in Vercel (never in git or chat):** `DATABASE_URL` (Supabase connection string, session
pooler), `APP_SECRET`, `CRON_SECRET`, and Stripe test keys (`STRIPE_SECRET_KEY`, `STRIPE_PLATFORM_WEBHOOK_SECRET`,
`STRIPE_CONNECT_WEBHOOK_SECRET`), `BREVO_API_KEY` for email, and `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` for "Sign in using Google" (rentwatch-app, Production and the `staging` Preview; `docs/google-signin.md`). `DATABASE_URL` and `APP_SECRET` are needed on all three
projects (the same `APP_SECRET` everywhere), and the Stripe keys on both `rentwatch` and `rentwatch-app`; without them the app, admin and the website's forms answer 503.

**DNS (GoDaddy, nameservers `ns25/ns26.domaincontrol.com`):** root A record to 216.198.79.1; CNAMEs `www` and `staging` →
`5b0d9ffa46a20552.vercel-dns-017.com` (`www` redirects to the root), `app` → `85f3f2c2a7bb000a.vercel-dns-017.com`, `admin` →
`cfa82b6fcf9bd117.vercel-dns-017.com`.

The app is open (Founder decision D-0004, 25 Dec 2026). Every way to create a landlord account (Start free trial, Choose
Basic, Choose Premium, the app's Create account) goes to the onboarding page `/start?plan=trial|basic|premium` (the free
trial: up to 2 tenancies, no payment); Sign in opens `https://app.rentwatch.org.uk/app#signin`, the tenant invite
`#invite`; developer and investor buttons open `/develop` and `/invest`, and "Try the live demo" opens the clickable demo (`RW_APP_URL`,
`RW_DEMO_URL` in `scripts/build-site-preview.mjs`; previews keep the demo for every app button).

**Lettings (25 Dec 2026; batch 2 mode 26 Dec 2026):** viewing to active tenancy for prospective tenants, built from the Founder's
Lettings implementation pack. Plan, requirement mapping, gates and ADRs: `docs/lettings/PLAN.md`. Code: `src/shared/lettings.js`
(rules), `src/server/lettings.js` (module, routes `/api/lettings/*` and staff `/api/v1/ops/lettings*`),
`src/server/lettings-sandbox.js` (sandbox payments, checks, signatures, AI stub; no network), `web/lettings.jsx`,
`web/admin/lettings.jsx`, tests `test/lettings-*.test.js`. Two modes (`lettingsMode`): `full` (everything simulated) only in
demo mode; `applications` (release batch 2, Founder decision 26 Dec 2026: viewings and applications only, the landlord decides
with reasons, next steps outside RentWatch) only with `RW_LETTINGS=applications` and `lettings` not in `RW_HOLD_BACK`; otherwise
off (no routes, no tables, nothing shown). Only `APPLICATION_ROUTES` are registered in that mode; every money, check,
signature, AI and tenancy route answers 404. Batch 2 is pending on production (`RW_HOLD_BACK=developers,investors,lettings`
until released); staging needs `RW_LETTINGS=applications` on rentwatch-app and rentwatch-admin. Applicant-data retention:
`retentionSweep`, periods in `APPLICANT_RETENTION` (pending Founder approval, so it does nothing yet). Live flags in `LIVE` are frozen
false; the advisory AI switch `lettings_ai_advice` defaults off. The browser demo passes `lettings: false`.
Private demo (25 Dec 2026, Founder request): preview deployments of rentwatch-app run in demo mode with an in-memory
database and the fictional demo data (preview-only env vars `DEMO_MODE=true`, `RW_DB=pglite`, `DATABASE_URL=pglite`,
`WEBHOOK_SECRET`; production keeps `DEMO_MODE=false`). They sit behind Vercel's sign-in, so only team members open them.

## AI executive team

The company also runs an AI executive team (CEO, Executive Assistant, CPO, CTO, CFO, CMO, CHRO, CLO, Head of Customer Support)
from `company/`. A QA team supports it: journey tester, payments tester and product analyst (`.claude/agents/qa-journey-tester.md`,
`qa-payments-tester.md`, `product-analyst.md`; handles `@QA-JOURNEY`, `@QA-PAYMENTS`, `@ANALYST`; `/qa-review`; `docs/qa/README.md`). When a message starts with `@CEO`, `@EA`, `@CPO`, `@CTO`, `@CFO`, `@CMO`, `@HR`, `@LEGAL`, `@SUPPORT`, `@QA-JOURNEY`, `@QA-PAYMENTS`, `@ANALYST` or `@TEAM`, or uses one of its slash commands, read and follow
`company/CLAUDE.md`. How to use it: `company/README.md`.
