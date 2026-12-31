# RentWatch

A rent account and arrears tool for small private landlords in England (one to five homes, one named adult tenant, assured periodic tenancy, fixed monthly rent). Landlord and tenant see the same account. RentWatch tracks rent, flags shortfalls, helps the two sides agree an affordable repayment plan, prepares Universal Credit requests, keeps compliance evidence current and, as a last resort, records Section 8, court and enforcement milestones for a solicitor to review.

It is built from three documents: the product requirements, the functional requirements and the product specification (v0.1, 18 December 2026). The design follows the private prototype.

## Run it

You need Node.js 22.5 or later.

```bash
npm install
npm start
```

`npm start` builds the browser client first (`npm run build`), then starts the server. For development, `npm run dev` rebuilds the client and restarts the server when files change.

Open http://localhost:3000 for the public website and http://localhost:3000/app for the app. The website's buttons go to `/app#signup`, `/app#signin` and `/app#invite`, which open the matching tab. The first start seeds a fictional Leeds account:

| Role | Email | Password |
|---|---|---|
| Landlord | demo@rentwatch.example | leeds-demo-2026 |
| Tenant | jordan.ellis@example.com | tenant-demo-2026 |
| Tenant invite | code `MRGN-4567`, postcode `LS3 1HS` | (valid for 40 hours after seeding) |
| Tenant mid-verification (Flat 1, 9 Cardigan Road) | riley.morgan@example.com | tenant-verify-2026 |
| Tenant at the landlord-report stage of the full journey (22 Ash Grove) | avery.quinn@example.com | tenant-journey-2026 |

New landlords set up at http://localhost:3000/start: phase 1 is their details and an emailed code, which creates the account, or Sign up with Google (terms box ticked first), which creates it at once with no code; then plan, properties, tenancies (the tenant's email is required) and payment or the free trial, after which each tenant is emailed their invitation (`docs/landlord-setup.md`). Landlords sign in with a second step. In demo mode the 6-digit code is shown on screen. **Reset demo** on the sign-in page wipes the database and seeds it again.

```bash
npm test
```

### Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `DB_FILE` | `data/rentwatch.db` | SQLite file |
| `DEMO_MODE` | `true` | Seeds data, shows demo codes and links, and enables the simulated billing and reset endpoints. Set it to `false` for anything but a demo |
| `WEBHOOK_SECRET` | dev value | HMAC secret for billing webhooks. Required when `DEMO_MODE=false` |
| `PAYMENTS_WEBHOOK_SECRET` | dev value | HMAC secret for rent payment events from the payment provider. Required when `DEMO_MODE=false` |
| `STRIPE_SECRET_KEY` | none | Stripe secret key (`sk_test_…` or `sk_live_…`). When set, Stripe processes every payment; without it the simulated provider is used |
| `STRIPE_WEBHOOK_SECRET` | none | Signing secret (`whsec_…`) of the Stripe webhook endpoint `POST /api/stripe/webhook`. Subscribe it to Connect and account events (see Payments with Stripe) |
| `STRIPE_PRICE_ID` | none | The Stripe Price for Basic (per tenancy, monthly) |
| `STRIPE_PREMIUM_PRICE_ID` | none | The Stripe Price for Premium (per tenancy, monthly) |
| `PUBLIC_URL` | none | The public address of this server, used for Stripe Checkout and onboarding return links, e.g. `https://rentwatch.example` |
| `SECURE_COOKIES` | `false` | Set to `true` behind HTTPS |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | none | Google OAuth client for "Sign in using Google" (secret: set in Vercel, never in git). Both are needed; without them the button is hidden. Demo mode uses a local sandbox instead (`docs/google-signin.md`) |
| `APP_PUBLIC_URL` | from `PUBLIC_URL` | The app's own address; Google's redirect URI is `${APP_PUBLIC_URL}/api/auth/google/callback` |
| `VERIFY_DOC_KEY` | none (demo: a local stand-in) | Key for sealing tenant verification documents and answers. Its own secret, never `APP_SECRET`; set on the app and admin projects only. Without it tenant verification is off (`docs/tenant-verification.md`) |
| `DISPATCH_DELAY_MS` | `30000` | How long a supportive message waits in the queue before its final check and dispatch |

## Tenant verification before letting

When adding a tenancy that hasn't started, the landlord can tick "Verify this tenant before letting": the invited
tenant completes checks and uploads evidence after creating their account, the landlord reviews a versioned report,
records each adult's Right to Rent check and decides with reasons, and the tenancy starts once the agreement is
recorded as signed and the initial rent recorded. It runs only where the release area `verification` is not held back
and `VERIFY_DOC_KEY` is set (`docs/tenant-verification.md`).

Tenancies created by the landlord set-up follow the full tenant journey (Founder, 29 Dec 2026, reworked on Legal's
memo): the tenant's details when joining (the invitation's email read-only), the checks (including an optional soft
credit search after consent, simulated), the tenancy agreement signed by a tick (Legal's DRAFT template, with the
landlord's address for service from the start), the RentWatch summary, the landlord's "Approve and sign", then the
deposit (sandbox custodial scheme only) and the first month's rent (to the landlord's own account), after which the
rent account opens (`docs/tenant-verification.md`, "The full tenant journey").

## The tenant platform

Tenants have three pages (Founder, 30 Dec 2026; `web/tenant.jsx`, `src/shared/tenant-platform.js`): **Dashboard**
(paid to date, owed now and the next rent; a To do list with one action per task; the tenancy in brief; repairs and
help folded), **Rent account** (statement, receipts, documents, messages, and what the landlord can see about the
tenant, including who opened their verification documents) and **Settings** (name, phone and contact preferences,
`PUT /api/tenancies/:id/tenant/details`; password; privacy notice). While verification is in progress the Dashboard
shows the tasks ("Complete your checks", x of y done, which opens the checks journey) and the tenancy basics; the
server's locked state adds only the due day, first due date and deposit amount, and still refuses every other route.

## Sign in using Google

Landlords and tenants can sign in with Google (`src/server/google.js`, `test/google.test.js`): OpenID Connect with PKCE,
state and nonce, the ID token checked against Google's keys. It only signs in existing users, matched by the email
Google has verified, and it keeps the Google account it first saw for each user. Landlords still complete the
authenticator step. Setting up the Google client: `docs/google-signin.md`.

## Browser demo

`npm run build:demo` writes `dist/demo/index.html`, one self-contained page for the clickable demo link. It runs the real server code inside the page: `sql.js` (SQLite compiled to plain JavaScript, no WebAssembly) stands in for `node:sqlite`, and small shims in `web/demo/shims/` stand in for `node:crypto`, `Buffer` and the HTTP layer. The client's `/api` requests go straight to the same routes and commands. Data lives in memory and resets on reload. Demo passwords are stretched with iterated HMAC-SHA-256 instead of scrypt, which is fine for fictional accounts but never for real ones.

## How it works

`docs/how-it-works.html` explains the product end to end in six flowcharts: getting started, the monthly cycle and shortfalls, plans, possession and the system behind it. Regenerate it with `python3 scripts/flowcharts.py docs/how-it-works.html`.

## Website preview

`npm run build:site-preview` writes `dist/site/index.html`, the website as one self-contained page. Its sign-up and demo buttons open the clickable demo; set `RW_APP_URL` to point them elsewhere.

The website has three products in its top navigation:

- **For landlords** (the home page): managing properties, rent payments (card, pay by bank and Direct Debit, with only the payment provider's fee), how it works and pricing.
- **For inventory companies** (`#partners`): why and how to join RentWatch's inventory clerk panel (check-ins, mid-tenancy inspections, check-outs and repairs), what's asked of clerks, and an application form (`POST /api/public/partners`, one open application per email).
- **Rent a space** (`#rent`): every live advert, searched by location (a town, a postcode district or a neighbourhood named in adverts) and radius, bedrooms, rent a month, property type, and more filters (bathrooms, furnishing, move-in date, parking, outdoor space, Wi-Fi or bills included, step-free access), sorted by newest, rent, availability or distance. The search is kept in the address so it can be shared; searches and homes can be saved in the browser. Enquiries and viewing requests go to the landlord without an account (`POST /api/public/homes/:id/enquiries`). Where the landlord has opened viewing times, "Book a viewing" shows the free slots (`GET /api/public/homes/:id/slots`) and books one (`POST /api/public/homes/:id/bookings`); the tenant app books the same way with the tenant's own details. **Email alerts** (`POST /api/public/alerts`, then `/confirm` and `/stop`): a renter gives an email and how often (as soon as listed, daily or weekly); nothing is sent until they confirm by the link emailed to them; only homes listed after confirming are sent, each once; every email has a signed stop link, and only a hash of the confirmation token is stored. Instant alerts go out when a home goes live; daily and weekly ones on the hourly run. Links in the emails use `PUBLIC_URL`. Distances use the centre of each home's postcode district, from `src/shared/geo-england.json`, derived from the ONS Postcode Directory and OS Open Names (Open Government Licence v3.0; contains OS data © Crown copyright and database right 2026; contains Royal Mail data © Royal Mail copyright and database right 2026; source: Office for National Statistics).

## Design system

The interface uses [`@nokgridcore/ui`](https://www.npmjs.com/package/@nokgridcore/ui) (React 19) for buttons, fields, selects, checkboxes, alerts, badges, KPI figures, cards, tabs, chips, tables, modals, progress and toasts. Its stylesheet supplies the tokens; `web/app.css` only lays out pages and styles plain content, using those tokens. Two small fixes for the library live at the end of `app.css`: visually hidden labels are kept at 1px (the library's `w-full` otherwise widens the page), and read-only drafts are shown as readable text instead of a disabled field.

## Architecture

```
web/               React client built on the NokGridCore design system (@nokgridcore/ui)
  App.jsx          shell, dialogs, toasts, polling
  market.jsx       landlord Marketplace: adverts checked against the rules, enquiries and replies
  bookings.jsx     landlord Bookings: every viewing across their adverts (table or calendar), reschedule and cancel (API /api/bookings, owner only); Lettings applications as a tab where Lettings runs
  inventory.jsx    landlord inventories: step-by-step booking with payment, filterable table, record reports
  documents.jsx    upload, replace and download check-in and check-out reports
  journey.jsx      recovery journey on each tenancy: the six steps and the next action
  wallet.jsx       Payments: the landlord's wallet of rent paid in RentWatch, clearing, fees and withdrawals
  insurance.jsx    tenancy Insurance tab: policies, insurer deadlines, claim record, insurer payments
  tenants.jsx      landlord Tenants page: every tenant in one table, with search, filters and sorting
  settings.jsx     landlord settings: profile, business details, rent payments, notifications, security, subscription
  homes.jsx        tenant home search, viewing requests and enquiries
  listing.jsx      listing card, swipeable photo gallery, landlord photo manager and key facts
  analytics.jsx    landlord analytics: who paid, who hasn't, amount owed, recovery, legal readiness, risk
  nav.jsx          left sidebar (Sidebar, MenuItem); a Drawer on screens under 900px
  ui.jsx           wrappers mapping RentWatch patterns onto design-system components
  access.jsx owner.jsx tenancy.jsx possession.jsx tenant.jsx   screens
  app.css          page layout using the design-system tokens
  theme.css        RentWatch theme: overrides the design system's tokens (pink accent, Inter, radii)
  site/            public website: Site.jsx (landlords), Partners.jsx, RentSpace.jsx, site.css; same design system and theme
scripts/build.mjs  esbuild bundle of the app and the website into public/build (not committed)
public/site.html   website shell, served at /
public/index.html  app shell, served at /app
src/shared/        domain.js: money, scheduling, evidence, plan and Ground 8 rules (used by both sides)
src/server/
  app.js           HTTP routes, role-scoped views, access checks, idempotency
  commands.js      every state transition, validated on the server (including inventory bookings)
  market.js        listings and enquiries: drafts, advert rules before going live, up to 12 photos each, replies
  properties.js    properties (buildings or houses) and the homes in them; links existing tenancies at start-up
  payments.js      rent paid in RentWatch: checkout, signed provider events, one receipt per payment, reminders
  receipts.js      numbered tenant receipts (RW-YEAR-00001), what each payment was put towards, PDF
  wallet.js        the landlord's wallet: balances worked out from payments and withdrawals, withdrawals once per request
  settings.js      landlord settings and owner notifications
  documents.js     check-in and check-out reports, policy schedules and insurer letters: upload checked by file contents; tenants see only reports
  insurance.js     landlord-only reminders for insurer notice deadlines and policies about to end
  repo.js          tenancy aggregate, append-only ledger, charge posting, audit
  auth.js          scrypt passwords, sessions, hashed single-use tokens, MFA, rate limits
  outbox.js        durable message queue with a recheck right before dispatch
  billing.js       subscription state from signed, deduplicated provider events
  db.js            SQLite schema (node:sqlite)
  seed.js          fictional demo data
test/              FRD release tests plus domain and auth tests
```

How the spec's rules are enforced:

- **The server owns the rules.** Access, money and transitions are checked on the server. The browser's disabled buttons are only a convenience. Access comes from the session's membership and is never taken from a role the client selects. Tenants get a reduced view without contact restrictions, why contact is paused, the landlord's record of their queries, legal drafts or internal audit entries. Asking for another tenancy returns 404.
- **Money.** Amounts are integer pence. Due dates are Europe/London calendar dates and events are UTC instants. Each period has exactly one charge (a unique index on tenancy and period), so replayed due events do nothing. Ledger entries are never edited: a correction is a new, linked entry. Plan instalments are never posted as debt.
- **Receipts** need an `Idempotency-Key` header. The ledger has a unique source-event index, and every change runs in one transaction with a revision check.
- **Paused contact** (Breathing Space or other debt protection, or unsafe contact) cancels queued messages straight away and blocks every message and possession step. The landlord or the tenant can pause it; only the landlord resumes it, with a reason, and each pause is kept. The outbox worker reloads the account and reruns every check (paused contact, balance, safe hours, contact limits) immediately before it sends.
- **Transfer tenancy agreement.** When a tenant moves to another of the same landlord's homes, the landlord uses Transfer tenancy on the current tenancy: choose the new home (a property and, for flats, the flat; not one already let), the move date (the transfer is confirmed on the day of the move or up to 14 days after), the new rent, first due date and payment reference, whether the balance moves with the tenant or stays on the final statement, and whether the protected deposit is carried over (within the 5-week cap for the new rent) or returned as usual with a new one taken. The landlord confirms the tenant agreed in writing, the new tenancy agreement is signed, and the deposit is protected for the new home, and says where the signed agreement is kept. The current tenancy then ends on the move date (any rent from that date is reversed; final statement), and a new active tenancy starts for the new home with the same tenant, their RentWatch login, Universal Credit access and any paused contact. Moved arrears are excluded from possession grounds on the new tenancy, because they weren't rent under it. Both tenancies link to each other, and the tenant is told.
- **Homes to rent in the tenant app** show only live adverts from the tenant's own landlord (the organisation of their tenancy); asking about another landlord's home from the app is refused. The public website still lists every landlord's live adverts.
- **Marketplace: listings, viewings and enquiries.** Each listing card shows its enquiries and viewings booked, with Manage and View bookings. Manage has three tabs: **Listing** (the advert editor, photos and rule check), **Bookings** (the landlord's availability: blocks of viewing times on a date, split into 15 to 60-minute slots, optionally repeated weekly for up to 8 weeks; and a table of every booking with the renter's contact details, note and where they booked, which the landlord can cancel, or mark attended or not attended afterwards) and **Enquiries** (questions and viewing requests; replies are emailed to the person). One slot takes one booking, and a renter can hold one upcoming viewing per home. Renters are emailed when they book and if a viewing is cancelled; letting or withdrawing the advert cancels future viewings and tells them. Times with a booking can't be removed until it's cancelled.
- **Plans.** Only the other party can accept, and only the current version. A stale version or a stale counteroffer gets a 409. A partial unique index allows one current agreement.
- **Legal steps.** Drafts are tied to the ledger revision, and approval lapses when the account changes. Each milestone event carries the stage the user saw, and the server refuses it if the case has moved on. High Court steps must run in order (transfer, permission, notice, costs, writ). A suspended order cannot reach enforcement until a breach is confirmed. A verified return stops future charges.
- **Insurance** (switched off for now with `INSURANCE_ON` in `src/shared/domain.js`: no tab, deadlines, approval checks, analytics or reminders, and recorded policies are kept but ignored). RentWatch records the landlord's own rent guarantee or legal expenses cover; it does not sell, arrange or submit claims. The insurer's clock starts at the oldest unpaid charge, and the landlord is alerted at once and again as the notice deadline nears. Arrears that began before cover started are flagged. If the policy needs the insurer to approve a repayment plan or a solicitor, the landlord can't propose or accept a plan, or name a reviewer, until that approval is recorded (a solicitor can be named without cover, with a warning in the audit). A clash between an insurer's contact condition and paused contact is shown, and contact stays paused. Insurer payments are kept apart from the rent account: the tenant's balance never changes. Tenants never see any of it.
- **Recovery journey.** A shortfall after the due cut-off alerts the landlord and sends the tenant a neutral notice at once (in their notifications and by their chosen channel), with ways to pay, say they've paid or dispute it. Saying they've paid or that something looks wrong is kept on the tenancy and the landlord is alerted to review it and reply; nothing is paused. The landlord follows up with Trigger message (upcoming payment, shortfall, missed payment, plan instalment or formal reminder, at most every 14 days), a payment plan, Universal Credit or insurance, and at 3 months' rent, possession with a solicitor. Paused contact stops every message.
- **Card disputes (chargebacks).** A signed provider event opens a dispute: the receipt is reversed with a note, both sides are told, and the payment is taken out of the wallet balance. Won: the payment is restored. Lost: it stays off and the scheme's fee is charged. Disputed money already withdrawn shows as owed back, taken from the next payments.
- **Universal Credit.** It belongs to the tenant: they say in RentWatch whether they get it and whether the landlord may see it. Without access the landlord sees only "You do not have access to the tenant's Universal Credit" (or "Tenant does not have Universal Credit"). With access, the landlord records each request to the DWP (managed payment, arrears deduction or both) and its decision, and the tenant is told about every request and decision and can see them. The DWP pays into the bank account connected to RentWatch, so its payments arrive through the payment provider with the DWP's reference, are added to the rent account and get a receipt; the landlord never records them by hand. The tenant can take access away at any time.
- **Receipts.** Every payment the tenant makes gets a numbered receipt, in RentWatch and by email (unless they asked for no contact): paid in RentWatch once the provider confirms it, or paid by the DWP once recorded. It says what the money was put towards (oldest rent first) and the balance after it, and the tenant or landlord can download it as a PDF from the tenant's payments panel or the landlord's Account tab. Numbers run per landlord per year. Receipts can't be switched off.
- **Rent account.** One line per rent charge, with what has been paid towards it (oldest rent first) and a status: Confirmed (paid in full and settled), Clearing (paid in full, a payment still clearing), Part-payment (less than the full rent) or Declined (nothing received: a payment didn't go through, or none was made by the due date). Part-payment and Declined are shortfalls: a declined or part payment on the due date flags one at once. View on a charge shows its payments with their references and receipts, and is where a DWP payment is corrected. Rent charges come from the agreement and aren't corrected by hand.
- **Documents.** On the Evidence tab each document sits with the item it belongs to: the check-in and check-out reports, and each evidence item (written terms, deposit protection, gas safety record, EICR, EPC, alarm test record, licence). Insurance papers sit on the Insurance tab. The landlord can view, upload and replace each one; earlier versions are kept for the landlord. The tenant can open the current version of everything except the insurance papers, and is told every time one is added or replaced, or its reference or dates change: in their RentWatch notifications always, and by email unless contact is paused or restricted.
- **Deleting a tenancy.** Only a tenancy that isn't active and has no payment record at all (no payment on its rent account, no payment made or reported in RentWatch, no receipt, no Direct Debit, no deposit payment) can be deleted, whether it never started or has ended (`DELETE /api/tenancies/:id`, owner only, with the expected revision, an Idempotency-Key and a reason; `src/server/tenancy-delete.js`). Elsewhere, on the Tenants page and the tenancy page, Delete is greyed out and a tooltip (hover, keyboard focus or a tap) says why: "You can delete this tenancy once it has ended and has no payment records." or "Tenancies with payment records can't be deleted."; the server refuses with the same words (409). It also refuses, with the reason, for a landlord-signed agreement, a paid or protected deposit, a paid or booked inventory or repair, an insurance claim (an open one, once ended), a possession claim at court not closed, a lettings tenancy, an open review or staff case, and a tenant account used for another tenancy. The landlord chooses why (Set up by mistake, Tenant didn't go ahead, Duplicate, or Other with an explanation of up to 500 characters). Deleting removes the tenancy and its records (rent charges, documents, plans, invitations and queued messages, its activity, the verification records; Stripe is asked to redact any identity session), closes a tenant account made for it (sessions ended, sign-in details removed, a short neutral email) and keeps one activity entry with who, when, the address and the reason. **Settings, Activity log** (`GET /api/activity`) lists the landlord's activity entries newest first, 100 at a time.
- **Ending a tenancy.** End tenancy on a tenancy records one of three routes: the tenant gave notice (at least two months; tenants can also give notice in their own account), an agreed ending (a surrender, with the written agreement), or the landlord needs the home back to sell or move in (a Section 8 notice on Form 3A, at least four months, not in the first 12 months; only a court can end it if the tenant stays). No rent falls due on or after the end date. A banner prompts for the check-out inventory and the keys back; recording the keys ends the tenancy, issues the final statement and limits the tenant's access. The tenant is told at each step, and the end date can be cancelled with a reason. Possession for rent arrears stays on the Possession tab. The notice periods are set by law: check current GOV.UK guidance.
- **Deposit return.** Once a tenancy is ending, the landlord proposes how much of the deposit goes back, listing any deductions. Deductions for damage, cleaning or missing items need the completed check-out inventory (compared with the check-in one; fair wear and tear can't be charged); unpaid rent can be kept up to what's owed; the total can't exceed the deposit. The tenant sees the deductions and the check-out report and agrees or disputes. A dispute can be answered with a revised proposal or go to the deposit scheme's free dispute service. Once agreed, the landlord has 10 days to repay through the scheme and records it with the scheme's reference; money kept for unpaid rent goes onto the rent account with a receipt. The tenant is told at each step.
- **Billing** changes only on an HMAC-signed provider event. Duplicate event IDs are ignored, and older events cannot overwrite newer state. A lapsed subscription blocks new tenancies and invitations, but never safety actions, plan responses or exports.

## Payments with Stripe

Stripe processes every payment (`src/server/stripe.js`) once `STRIPE_SECRET_KEY` is set.

- **Rent** uses Stripe Connect. Each landlord connects an Express account from Settings, Rent payments; identity checks and bank details happen on Stripe's pages, and RentWatch learns the result from `account.updated`. Tenants pay through Stripe Checkout as a direct charge on the landlord's account, so the money and Stripe's fees are the landlord's and RentWatch never holds rent. The Direct Debit collection path (`src/server/collections.js`) is a destination charge from RentWatch's platform account, so Stripe's fee lands on RentWatch; an application fee passes it on (the estimated fee from `PAY_FEES` on the trial, Basic and Premium card payments; none on Premium Direct Debit and pay by bank), fixed at reservation and checked on reconciliation. Tenants are never charged a fee. The website set-up (`/start`) can also start this as its last step, "Rent payments" (after the subscription payment, after Review for the free trial; `src/server/onboarding.js`, routes `/api/v1/onboarding/:id/payments*`): only where the operations switch `rent_collection` is on with a Stripe test key (or simulated on a demo server without Stripe), and "Set up later" always finishes the set-up.
- **The landlord's payment configuration** is saved to their Stripe account: the payment methods tenants are offered (card with Apple Pay and Google Pay, pay by bank, Bacs Direct Debit) as a Payment Method Configuration; the payout schedule (every working day, weekly on a chosen day, monthly on a chosen date, or only when they withdraw); and the text on the tenant's bank statement.
- **Events.** `POST /api/stripe/webhook` checks the `Stripe-Signature` header and applies each event once: `checkout.session.completed` and `checkout.session.async_payment_succeeded`/`_failed` (pay by bank and Direct Debit confirm later), `checkout.session.expired`, `payment_intent.payment_failed`, `charge.dispute.created`/`closed`, `payout.paid`/`failed`, `account.updated`, `invoice.paid`, `invoice.payment_failed` and `customer.subscription.deleted`. Nothing changes on the browser's return from Checkout alone. Receipts carry Stripe's actual fee, read from the payment's balance transaction.
- **Withdrawals** are Stripe payouts when the landlord chose to withdraw themselves; automatic payouts are recorded from `payout.paid`.
- **Inventories are carried out only by RentWatch clerks.** Landlords book and pay for a check-in, mid-tenancy or check-out inventory; there is no option to use their own clerk or do it themselves, so every report is independent evidence for the deposit.
- **Repairs** sit beside inventories (Inventories and repairs, Repairs tab). The landlord picks the home, the type of repair (plumbing, heating, electrics, damp and mould, appliances, doors and locks, outside, other), how urgent it is (urgent: today or tomorrow; standard: from tomorrow, the tenant's 24 hours' notice), a date, morning or afternoon, and how the tradesperson gets in, then pays a fixed call-out fee covering the visit and first hour. A tradesperson from the RentWatch panel is assigned (gas and heating go to a Gas Safe registered engineer). After the visit the landlord records it as fixed, or records the tradesperson's quote for further work, which they approve and pay (booking a further visit) or decline. Cancelling before the day refunds the visit in full. The tenant is told about every visit, can confirm access or ask for another time, and sees what was fixed, never the costs. Each repair can hold the tradesperson's report or photos, visible to the landlord only. **Tenants report repairs** from their account (Repairs, Report a repair): what needs fixing, a description, times that suit them and whether it's urgent, with emergency numbers shown first. The landlord is told; the report appears first in the Repairs tab, where they book it (the booking starts from the report and keeps the same record, so the tenant follows it from report to fix) or reply and close it with a message the tenant sees. Tenants can attach up to six photos (JPEG, PNG or WebP, 5 MB each, checked by their contents) when they report, or later while the repair is open; the landlord is told and sees them with the repair, and only that tenant and the landlord can open them.
- **Inventory bookings** are paid to RentWatch's own Stripe account through Checkout; the booking is held until paid, released if Checkout expires, and refunded through Stripe if cancelled before the day.
- **Plans.** A 14-day free trial (no card, up to 2 active tenancies), then **Basic** (£15 per active tenancy a month) or **Premium** (recommended; £25 per active tenancy a month, set in `PREMIUM_PRICE` in `src/shared/domain.js`). Rent is paid in RentWatch on every plan. On the trial and Basic the payment provider's processing fee comes off each payment; on Premium RentWatch covers it for Bacs Direct Debit and pay by bank only (Founder approval A-0003, 30 Dec 2026; `FEE_COVER_METHODS`, `rentFee` in `src/shared/domain.js`): the payment is marked as covered, and with Stripe the fee is transferred back to the landlord's account (failed transfers are retried hourly). Card payments carry the card fee on every plan. Estimated fees (`PAY_FEES`): Bacs 1% + 20p capped at £4, card 1.5% + 20p, pay by bank 20p. Premium adds listing homes and booking inventories and repairs (their service costs apply); on other plans those routes answer 402 and the screens explain. Tenants can report repairs on any plan. Legal and court costs are quoted separately by the landlord's solicitor.
- **The subscription** is a Stripe subscription started through Checkout with the chosen plan's Price (`STRIPE_PRICE_ID` for Basic, `STRIPE_PREMIUM_PRICE_ID` for Premium) and a quantity equal to the active tenancies. Charge on activation (Founder, 31 Dec 2026): on Basic or Premium a tenancy starts only once its seat is paid, as a prorated invoice charged that day (SCA: "Awaiting payment" with Stripe's hosted invoice). The tenancies paid for in the website Checkout are not charged again. The daily cron keeps the quantity in step; decreases are a credit on the next invoice (`docs/billing-seats.md`). Switching plan updates the subscription with proration. `invoice.paid` and the others drive access as before.
- `npm run stripe:check` (with `STRIPE_SECRET_KEY` set to a test-mode key) checks the integration against Stripe's test mode through the same code: the key, creating a landlord's Connect account and onboarding link, saving a payment configuration, rent and inventory Checkout (and the subscription, with `STRIPE_PRICE_ID`). It refuses live keys and deletes the test account it creates.
- `test/stripe.test.js` runs the whole flow against a stand-in for Stripe's API. Before going live, try it in Stripe test mode with `sk_test_` keys and the Stripe CLI forwarding events to the webhook.

## What is simulated

There is no real email or SMS, no bank feed, no payment provider, no DWP integration and no court submission. The outbox marks messages as delivered, and in demo mode verification links, reset links, invite codes and MFA codes appear on screen. Billing events are generated locally and then go through the same signature and deduplication path as a real webhook. Without `STRIPE_SECRET_KEY`, payments use a simulated checkout and a simulated Stripe account (the in-browser demo always does); outside demo mode the server then refuses online payments. With it, Stripe processes them (see Payments with Stripe). Everything legal is a working note, never an official document.

## Before a live release

The spec's release gates still apply and are not covered by this code:

- housing solicitor validation of cases, wording and dates, plus versioned rules that disable templates when they expire
- a privacy impact assessment, lawful-basis review and retention schedule
- vendor checks, access testing, backup restoration and an incident exercise
- encrypted document storage with upload scanning and short-lived download links
- a real authenticator-app MFA (TOTP) and real email and SMS delivery
- Stripe in live mode: try the whole flow with test keys and the Stripe CLI first, register the webhook endpoint for Connect and account events, and check Stripe's current UK fees and which payment methods (pay by bank, Bacs Direct Debit) are enabled for the platform
- named operational owners for paused contact and court deadlines

Rate limiting is in memory and is lost on restart. The reviewer's case access is recorded but is not yet a separate time-limited login.
