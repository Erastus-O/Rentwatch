# RentWatch Admin: the operations platform plan

Founder request (31 December 2026): make the admin the power house that runs the platform end to end, with sections
for Landlords, Tenants, Developers and Investors, plus a Dashboard, Support and Analytics. The CPO led this plan and
wrote the CEO and CTO sections from their role files. It's a plan only: nothing here is built yet. The CTO builds
from it in later sessions.

- Status: draft for Founder decisions (section 6). Phase 1 scope needs CEO approval (MVP scope rule).
- Code read at: `86e7bb0` (staging work). Production runs the same code as `7ad24d6`.
- Screenshots: taken on a local demo server with FICTIONAL seed data at 1280px and 390px. They're kept outside the
  repository (session scratchpad `admin-plan/01…15`), and the findings below describe what they show.

Contents: 1 Current state · 2 Target information architecture · 3 Backend (CTO) · 4 Phased delivery ·
5 CEO view · 6 Founder decisions · 7 Assumptions and sources.

---

## 1. Current state

### 1.1 Screens today (`web/admin/`)

| Screen (nav label) | Who sees it | What it does | Data it touches |
|---|---|---|---|
| Sign-in, authenticator, forgotten password (`Admin.jsx`) | Everyone | Password, then a 6-digit authenticator code (enrolment on first sign-in). The reset link lasts 30 minutes and is single use, plus the authenticator code | `staff`, `staff_sessions`, `staff_resets`, `ops_audit` |
| Today | All staff | Four tiles (urgent unassigned, past target, mine, waiting for a second person); Claim next case; service health tiles (engineering, managers); my cases, urgent, breached, oldest, holds open more than 7 days, workload by team | `cases`, `holds`, `ops_actions`, `outbox`, `stripe_inbox` |
| Queues | All staff | Case list filtered by team, priority and owner; case drawer (claim, review, hand off, wait, note, resolve, close) | `cases`, `case_events` |
| Approvals | All staff | Two-person actions waiting (approve or reject; you can't approve your own) | `ops_actions` |
| People and organisations | support, rent, verification, finance, reviewer, compliance | Search by exact email, or by company, address or reference. Opens an organisation: people (emails masked), tenancies, subscription state, rent-collection state | `users`, `orgs`, `tenancies`, `developer_requests`, `partner_applications`, `investor_updates`, `subscriptions`, `receiving_accounts` |
| Properties and rent | rent, support, reviewer | Tenancy search, then the tenancy view: balance, rent, tenant (masked), holds (apply, or request release with two people), payment reports, ledger, plans, delivery history, cases, request review. Each opening writes the tenant view log | `tenancies` doc, `ledger`, `plans`, `holds`, `payment_reports`, `outbox`, `cases`, `tenant_views` |
| Developments | verification, reviewer | Access requests (approve with evidence, request changes, decline); developer organisations (suspend or reactivate, reissue the invitation, time-limited support access with two people, projects) | `developer_requests`, `dev_orgs`, `dev_projects`, `dev_support_access`, `dev_audit` |
| Investors | compliance, support | Update-subscriber counts, unsubscribe by exact email, investment switch states, recent sign-ups | `investor_updates`, `ops_switches` |
| Lettings (only where Lettings runs) | lettings team roles | Applications, checks, challenges, refunds (held back on production) | `lettings_*` |
| Finance | finance, reviewer | Payment reports to match, refund requests, Stripe exceptions, subscriptions (200 rows), invoices (50), adjustments | `payment_reports`, `refund_requests`, `stripe_inbox`, `subscriptions`, `invoices`, `stripe_adjustments` |
| Support | support, reviewer | Support cases (new case form), partner applications (status) | `cases`, `partner_applications` |
| Controls | manager, engineering, compliance | Tabs: service switches (pause at once, switch on with two people), staff access (add, roles, deactivate, reset MFA), audit log (300 rows), failed jobs (retry) | `ops_switches`, `ops_actions`, `staff`, `ops_audit`, `outbox`, `stripe_inbox` |
| Change password | Everyone | Signs out the person's other sessions | `staff`, `staff_sessions` |

### 1.2 Staff API today (admin host only: `ADMIN_HOST`)

All routes live in `src/server/app.js` (lines 900–967), backed by `src/server/console.js` and `src/server/ops.js`,
plus the module routes for Lettings and Verification.

- **Auth:** `POST /api/v1/ops/signin|mfa|signout|password|reset/request|reset/info|reset`, `GET /api/v1/ops/me`.
- **Work:** `GET today`, `GET colleagues`, `POST claim-next`, `GET queue`, `GET scorecard`; cases `GET /api/v1/cases/:id`,
  `POST …/claim|review|handoff|accept|wait|notes|resolve|close`; `POST /api/v1/ops/cases` (staff opens a case).
- **Records:** `GET search?q=`, `GET orgs/:id`, `GET tenancies/:id`, `POST tenancies/:id/holds|review`, `POST holds/:id/release`.
- **Developers:** `GET developer-requests`, `POST developer-requests/:id/decide`, `GET dev-orgs`, `GET dev-orgs/:id`,
  `POST dev-orgs/:id/status|reissue|support`, `GET dev-projects/:id`.
- **Partners and investors:** `GET partner-applications`, `POST partner-applications/:id/status`, `GET investors`, `POST investors/unsubscribe`.
- **Money:** `GET finance`, `POST refunds`, `POST payment-reports/:id/match`.
- **Controls:** `GET switches`, `POST switches/:key/pause|enable`, `GET actions`, `POST actions/:id/decide`, `GET|POST staff`,
  `POST staff/:id`, `POST staff/:id/reset-mfa`, `GET audit`, `GET jobs`, `POST jobs/:kind/:id/retry`.
- **Held back on production:** `/api/v1/ops/lettings*` (10 routes) and `/api/v1/ops/verification/*` (3 routes).

Strengths to keep: MFA for every staff member; host separation; cases with atomic claim, deadlines and a stable key;
two-person approvals (`TWO_PERSON`); switches that pause at once; masked emails unless the search was exact; the
tenant view log; an audit row for each read and change; skeletons on every page.

### 1.3 Gaps

| # | Gap | Effect |
|---|---|---|
| G1 | **No list of landlords, tenants, investor accounts or tenancies.** Everything starts with a search box (screenshots 03 and 04 are empty pages) | Staff can't browse, sort or filter ("who signed up this week", "who is in arrears", "whose seat payment is waiting") |
| G2 | **Two overlapping areas** ("People and organisations" and "Properties and rent") run the same search, named after internal teams, not after the customer | Staff have to know the org chart to find a person |
| G3 | **No inbound support channel.** Support cases exist only when staff type them in. There's no "Contact RentWatch" in the app and no conversation thread with the customer | The Founder's Support section has nothing to support; launch check R8 ("handle a support request") can't be shown end to end |
| G4 | **No analytics.** No signups, activation, MRR, churn, arrears or collection-rate figures anywhere | The Founder can't run the business from the admin |
| G5 | **Charge on activation isn't visible to staff:** no seats paid or seats held, no "Awaiting payment" tenancies, no seat-payment failures | The newest money flow (31 December 2026) has no operational view |
| G6 | **Health is partial:** outbox and Stripe inbox counts only. Cron runs aren't recorded (`api/cron.js` returns `done` and forgets it); there's no "last webhook received" | A stopped cron or a broken webhook looks the same as "0 failures" |
| G7 | **Opening a tenancy writes the tenant view log but asks no purpose** | UK GDPR minimisation: the reason for access isn't recorded |
| G8 | **Investors shows only update subscribers.** Investor accounts (`inv_users`) and interest registrations (`inv_interests`) aren't visible | The investor area can't be run or supported |
| G9 | **No account controls:** staff can't restrict or suspend a landlord account, resend a verification email or end sessions | Fraud or abuse can only be handled in the database |
| G10 | **No exports, no saved views, no notes on a customer** (case notes only) | Knowledge gets lost between cases |
| G11 | **Roles:** 8 staff roles exist, but nobody owns the whole console and there's no read-only role | Either over-grant (manager plus everything) or block the Founder |
| G12 | **Lists are capped** (200 subscriptions, 50 invoices, 300 audit rows) with no pagination, sorting or filters | Breaks once there are real customers |

### 1.4 Quick design critique of the current admin

*Reviewed in one pass instead of two independent reviews, because this delegated run can't start its own reviewers.*
Method: impeccable critique rubric in Operate mode, the no-slop-ui checklist and DESIGN-SYSTEM.md. The
`impeccable detect` scan of `web/admin` returned no pattern findings. Browser screenshots: 1280px and 390px, two staff roles.

**Fix first**
1. **Search-first with empty pages** (People, Properties and rent: screenshots 03 and 04). An Operate surface should open on
   a useful list. Fix: list views with filters (section 2).
2. **Approvals show raw JSON** (`JSON.stringify(a.payload)` in `Admin.jsx`). The second person can't judge what they're
   approving. Fix: a sentence per action kind ("Switch on New rent debits and Pay now, asked by Morgan Hale: reason …"),
   with a link to the record.
3. **Phone layout (390px, screenshots 08 and 12):** the sidebar wraps into a block of links above the content with no
   drawer. The Find button overflows the right edge. Stacked tables keep an empty header row, and long titles clip. Fix:
   the app's `Drawer` pattern below 900px, a full-width search row, and no header row in stacked mode.
4. **Tenant view logged with no purpose** (G7). Fix: a purpose prompt (section 3.7).
5. **Finance has no seats, MRR or awaiting-payment view** (G5).

**Worth fixing**
6. **Raw values on screen:** `active`, `premium`, `owner`, `proposed`, `charge`, lower-case team names, `rent_collection`
   keys under labels. Fix: a single label map in `shared.jsx`, words with a tinted badge.
7. **Mixed date formats:** `2026-11-14` (Finance), `15 Dec 2026`, `31 Dec, 08:58`. Fix: one `date()` and `when()` everywhere,
   following DESIGN-SYSTEM voice.
8. **Today repeats the same case** in "Urgent and unassigned" and "Oldest open cases", and "Workload by team" duplicates
   the Support page's workload line. Fix: one "Needs attention" list, de-duplicated.
9. **Zero tiles can't be told apart from "no data"** (service health shows 0 when the cron never ran). Fix: GREY "No data" state.
10. **Investors page** puts an unsubscribe form above the figures. Fix: lists first, the form as a row action.

**Polish**
11. Controls mixes four unrelated jobs (switches, staff, audit, jobs). Fix: split them under System (section 2).
12. The table action column sits far from its row label at 1280px (switches). Fix: right-align actions in a narrow last column.

What works: the figures-not-words tiles, one primary action per view (Claim next case), skeletons that match the
final layout, plain-English intros, and the "How this works" disclosure keeping explanations out of the way.

---

## 2. Target information architecture

### 2.1 Navigation (left sidebar; drawer below 900px)

```
Dashboard
Support            (Inbox · Cases · Approvals)          badge: items waiting for you
Landlords
Tenants
Developers         (hidden from roles without access)
Investors          (hidden from roles without access)
Finance            (Payments · Billing and seats · Payouts · Refunds and disputes · Reconciliation)
Analytics
System             (Health and jobs · Switches · Staff and roles · Audit log)
```

Nine items, each shown only to the roles that may use it (the server enforces the same rule). There are no empty
sections: a section ships only when it has content (Analytics arrives in Phase 2, so it's hidden until then).

Where today's pieces go:

| Today | Goes to |
|---|---|
| Today | **Dashboard** (company figures plus "needs attention") and **Support → Cases** ("My work") |
| Queues, case drawer | **Support → Cases** (every team's queue; filter by team). The case drawer opens from any record |
| Approvals | **Support → Approvals**, plus a count on the Dashboard |
| People and organisations | **Landlords** and **Tenants** (search becomes the list's search box) |
| Properties and rent (tenancy view) | **Tenants → tenant → Tenancy tab**, also reached from Landlords → Tenancies |
| Developments | **Developers** |
| Investors | **Investors** |
| Finance | **Finance** (split into tabs) |
| Support (cases, partner applications) | **Support** (partner applications become a Cases filter, type `partner_application`) |
| Controls | **System** |
| Lettings (when released) | Applications tab on **Landlords → landlord**; applicant view on **Tenants**; the Lettings queue under **Support → Cases** (team `lettings`) |
| Verification (when released) | Verification tab on **Tenants → tenant**; staff document access stays behind its existing grant flow |

Global: a search box at the top of every page (exact email, reference, postcode or company) shows results grouped as
Landlords, Tenants, Tenancies, Developers and Investors. The masking rules from `console.search` stay.

### 2.2 Conventions used in every section

- **List view:** a table (`StaffTable`) with a search box, filter chips (Select), sort by clicking the column header,
  25 rows a page with "Load more" (cursor), and a row count ("1–25 of 132"). Filters live in the URL hash so a view can
  be shared with a colleague.
- **Detail view:** a header (name, status badge, 2–4 figure tiles), tabs, and a right-hand column (Facts, flags, open
  cases, notes). Following the Stripe customer page pattern, primary content sits on the left and secondary facts on the
  right ([Stripe support, customer detail page](https://support.stripe.com/questions/updates-to-the-customer-detail-page)).
  It's a single column on phones.
- **Activity timeline** on every detail page: system events (signed up, tenancy started, seat paid, payment failed),
  staff actions (from `ops_audit`) and conversations, newest first. Message bodies are never shown here.
- **Actions** sit in a single "Actions" menu in the header, plus row actions. Every action:
  - is checked on the server against the role;
  - writes `ops_audit` (actor, action, target, reason, purpose);
  - asks for a reason when it changes a customer's state;
  - is confirmed in a Modal when it can't be undone;
  - needs a second person when it appears in `TWO_PERSON`.
- **States:** a skeleton matching the layout (`AdSk*`). An empty state says what will appear and how ("No landlords have
  signed up yet. New sign-ups from /start appear here."). An error state says what failed, with "Try again". A
  permission state says "Your role doesn't include …". Held back: "Held back on production. Staff see records only."
- **Masking:** emails and phone numbers are masked in lists. Unmasking ("Show contact details") needs a purpose
  (section 3.7).

### 2.3 Dashboard

**Jobs to be done:** see in 10 seconds whether the business and the platform are healthy, and what needs a person now.

- **Row 1, Business (figures, previous period in small print):**
  - new landlords (7 days);
  - active tenancies;
  - paying landlords;
  - MRR, estimated from seats;
  - tenancies in arrears;
  - rent paid through RentWatch (7 days, labelled "client money, not revenue").

  Finance and manager roles see the money tiles; other roles see counts only.
- **Row 2, Service:**
  - open conversations;
  - conversations past their reply target;
  - urgent unassigned cases;
  - approvals waiting for a second person;
  - system status (Healthy, Needs attention or Down, one word with the colour).
- **Needs attention** (one de-duplicated list, at most 10 rows, each linking to the record):
  - seat payments awaiting confirmation for more than 24 hours;
  - failed seat payments;
  - past-due subscriptions;
  - breached cases;
  - holds open more than 7 days;
  - payout failures;
  - quarantined Stripe events;
  - cron not run for more than 26 hours.
- **Actions:** Claim next case (the primary button). Nothing else.
- **States:** a tile with no source data shows "No data" in grey (never 0). An error shows per tile, so one failing query
  doesn't blank the page.

### 2.4 Landlords (organisation-centred: one row per landlord organisation)

**Jobs to be done:**
- find a landlord who wrote in;
- see their plan, seats and payment state;
- see why a tenancy won't start (seat payment);
- see whether rent collection is set up;
- follow onboarding drop-off;
- restrict or suspend an abusive account;
- leave a note for colleagues.

**List columns:**
- Landlord (organisation name, plus the owner's masked email);
- Plan (Trial, Basic, Premium, None);
- Subscription state (Trialing, Active, Past due, Cancelling, Lapsed);
- Active tenancies;
- Seats paid;
- Awaiting payment (count);
- Arrears (tenancies in arrears);
- Rent collection (Not set up, Pending, Ready, Restricted);
- Signed up (date);
- Last active (last owner session).

**Filters:**
- plan;
- state;
- awaiting payment (yes);
- in arrears (yes);
- rent collection state;
- signed up (7, 30 or 90 days);
- account status (Active, Restricted, Suspended);
- test accounts (shown or hidden, hidden by default).

**Search:** organisation name, exact owner email, postcode, tenancy reference. **Sort:** signed up, active tenancies,
arrears, last active.

Also a **Sign-ups in progress** tab: `onboarding_drafts` that didn't finish. Columns: plan, tenancies typed, step reached
(details, code verified, payment pending, paid), started, last updated. There's no email until the code is verified, and
the email is masked after that. Drafts are deleted 30 days after last use (existing sweep).

**Detail tabs:**
1. **Overview.** Tiles: active tenancies, seats paid, arrears total, MRR from this landlord. Facts: owner name, masked
   email (Show with purpose), verified, MFA on, Google sign-in, terms version, signed up, last active, account status.
   Plus the timeline.
2. **Tenancies.** Address, reference, status (Draft, Awaiting payment, Active, Ending, Ended), tenant (name), rent,
   balance, started. A row opens the tenancy (Tenants section view).
3. **Billing and seats.** Plan, state, period end, trial end, grace end; seats paid, seats held, pending buys
   (`org_settings.billing.buys`: tenancy, state, attempt, invoice); invoices (date, amount, status, Stripe link in test
   mode); billing events. Actions: "Re-sync seats from Stripe" (runs `billing.syncQuantity` for this org, finance role,
   audited, idempotent).
4. **Payments.** Rent payments into this landlord's account (aggregated per month: count, amount, fees, failures), the
   Connect account state, payouts and withdrawals, disputes. Client money only, never counted as revenue.
5. **Marketplace.** Listings (status, published), viewings booked, attended, no-show, enquiries; inventory and repair
   bookings.
6. **People.** Owner, plus team members when landlord team roles ship.
7. **Support.** Conversations and cases for this organisation.
8. **Notes.** Internal staff notes (pinned first).
9. **Applications** (Lettings, only when released).

**Actions (role, rules):**

| Action | Roles | Rules |
|---|---|---|
| Add note | support, rent, finance, manager, owner | Audited; never shown to the customer |
| Open case / start conversation | support, rent, finance | Linked to the org (and a tenancy if chosen) |
| Resend email verification | support | Rate limited (3 a day), audited, no reason needed |
| End all sessions | support (with a case), manager | Reason; the customer is emailed "You were signed out by RentWatch support" |
| Re-sync seats from Stripe | finance | Idempotent, audited |
| Restrict account (no new tenancies, invitations or listings; everything else works) | support, rent | Reason, immediate (protective) |
| Suspend account (sign-in blocked for the owner; tenants keep read access, safety actions and exports) | manager, owner | Reason plus a **second person** (`account_suspend`); the customer is told by email using an approved template (Founder decision D3) |
| Lift restriction or suspension | manager, owner | Reason plus a **second person** (same rule as switching on) |
| Mark as test account | engineering, manager | Excludes it from analytics; audited |
| Export this landlord's data (subject access) | compliance | Purpose `legal_request` plus a second person; the file is generated, never stored |

No staff action ever edits a ledger, a balance, a rent charge, a plan or a legal step. Those stay with the customer and
the existing two-person financial adjustment flow.

### 2.5 Tenants (person-centred: one row per tenant account or invited tenant)

**Jobs to be done:**
- find a tenant who wrote in;
- see their tenancy and rent account;
- check whether their invitation arrived;
- check paused contact;
- handle a payment report;
- see what messages were sent;
- handle Universal Credit questions (only what the landlord can see).

**List columns:**
- Tenant (name, masked email);
- Landlord;
- Tenancy (address, short);
- Tenancy status;
- Account (Invited, Joined, Not invited, Closed);
- Balance (owed or in credit);
- Contact (Normal or Paused);
- Joined.

**Filters:** account state, tenancy status, in arrears, contact paused, invitation expired, has a payment report open.
**Search:** exact email, tenancy reference, postcode.

**Detail tabs:**
1. **Overview.** Facts: name, masked contact, preferred channel, joined, last active, MFA, contact state (paused, with
   who paused it and when; never the reason text, which stays with the landlord and tenant). Plus the timeline.
2. **Tenancy** (today's TenancyView, moved): tiles (balance, rent); holds; payment reports; ledger (paged); plans;
   delivery history.
3. **Invitations.** Sent, channel, expires, used or cancelled. Action: resend (support), which goes through the
   landlord's existing invite rules.
4. **Payments.** Payments made in RentWatch (status, method, receipt number), Direct Debit mandate state, disputes.
5. **Support.** Conversations and cases.
6. **Notes.**
7. **Verification** (when released; uses the existing staff grant flow) and **Applications** (Lettings, when released).

**Actions:**
- apply hold / request hold release / request review (existing rules);
- match payment report (finance, existing);
- resend invitation (support);
- end sessions (support with a case);
- add note;
- start conversation.

**Purpose prompt:** opening the Tenancy or Payments tab, or unmasking contact details, asks for a purpose once per
tenant per 30 minutes. The tenant's view log then says "RentWatch staff opened your details (support request)".

### 2.6 Developers (held back on production; visible to staff with access)

**Jobs to be done:**
- decide access requests with evidence;
- run developer organisations (suspend, reissue invitations);
- give time-limited support access;
- see usage.

- **List tabs:**
  - Access requests: company, number, applicant (masked), stage, received, status.
  - Organisations: name, status, plan state, trial or paid through, members, projects, last activity.
  - Filters: status, plan state. Search: company, company number, exact email.
- **Detail (organisation):**
  - Overview (facts, timeline from `dev_audit`);
  - Members (name, masked email, role, MFA, status);
  - Projects (name, status, updated; opening one needs approved support access, as today);
  - Support access (grants: who, scope, until, approved by);
  - Billing (plan state, Stripe customer in test mode);
  - Notes.
- **Actions:** the existing ones (approve with evidence, request changes, decline, suspend or reactivate with a reason,
  reissue the invitation, ask for support access with two people). Added: remove a member's MFA (manager, with the
  member's identity checked; audited; the member re-enrols), and add note.

### 2.7 Investors (illustration mode; held back on production)

**Jobs to be done:**
- support investor account holders (sign-in, MFA, password);
- see interest in the fictional catalogue (aggregates);
- manage update subscribers' consent;
- keep the investment switches off.

- **List tabs:**
  - Accounts (`inv_users`): name, masked email, MFA set, acknowledged version, joined, interests count.
  - Update subscribers (`investor_updates`): masked email, status, date.
  - Interest by opportunity: an aggregate table (opportunity, interested, withdrawn). Counts under 5 show as "<5".
- **Detail (account):** facts, interests (opportunity, date, withdrawn), sessions (count, last), timeline, notes.
- **Actions:** reset MFA (manager, identity checked, two people because it's an account-takeover risk), end sessions,
  unsubscribe from updates, add note.
- **Banner:** "Illustration only. No investment is available." The switches show read-only with a link to System → Switches.

### 2.8 Support

**Jobs to be done:**
- answer customers quickly;
- route money, rent and developer questions to the right team;
- keep the reply targets;
- see the customer's context without opening five pages.

1. **Inbox** (conversations: section 3.2).
   - Columns: priority, subject, customer (name plus type badge: Landlord, Tenant, Developer, Investor, Visitor),
     channel, status (Open, Waiting on customer, Waiting on us, Solved), assignee, next reply due (red when breached),
     updated.
   - Filters: status, assignee (me, unassigned, anyone), team, customer type, tag, breached.
   - Views: "Mine", "Unassigned", "Breached", "Waiting on customer".
2. **Conversation detail:**
   - the thread (customer messages, staff replies, internal notes in a tinted well);
   - a right-hand customer panel (who they are, their landlord or tenancy, plan, open cases, the last 3 conversations,
     linked to the full record);
   - reply box (Send reply, which goes by email via the outbox and in-app; Add internal note);
   - saved replies (Phase 2);
   - set status, assign, priority, tags;
   - Escalate to a case (creates a `cases` row on the chosen team, linked both ways; for refunds, disputes, rent or
     safeguarding);
   - Solve (asks for a reason category: answered, fixed, duplicate, no reply, spam).
3. **Cases** (today's Queues and case drawer, unchanged rules): every team's queue, Claim next.
4. **Approvals:** readable sentences, the requester, the reason, a link to the record, Approve or Reject (with a reason when rejecting).

**Rules:**
- A customer reply reopens a solved conversation within 14 days; after that it opens a new conversation linked to the
  old one.
- Every outbound reply goes through the outbox: paused contact blocks marketing-type messages but never support replies
  the customer asked for. The CLO confirms that wording.
- Spam and abuse: Mark as spam (closes it, blocks the sender address for 30 days, audited).

**States:**
- Empty inbox: "No conversations waiting. Customers write from Help in the app or by email to support."
- Thread send failure: the reply stays in the box with "Not sent: try again".

### 2.9 Finance

**Jobs to be done:**
- see company revenue (subscriptions) apart from client money (rent);
- handle payment reports, refunds, disputes and payout failures;
- reconcile seats with Stripe;
- spot failed seat payments.

**Tabs:**
1. **Billing and seats:** subscriptions list (landlord, plan, state, seats paid, seats held, awaiting payment, period
   end, MRR from seats); filters: state, plan, mismatch (seats paid ≠ Stripe quantity, or held > paid); invoices (paged).
2. **Payments:** rent payments (date, landlord, tenancy reference, method, amount, fee, fee covered, status).
   Filters: status, method, date.
3. **Payouts:** payouts and withdrawals, failures first.
4. **Refunds and disputes:** refund requests (two people, existing), disputes (open, won, lost; amount, deadline),
   adjustments.
5. **Reconciliation:** payment reports to match (existing), Stripe exceptions, collection reconciliation results.

Nothing here moves money unless the `refunds` switch is on and two people approve. Stripe stays in test mode.

### 2.10 Analytics (Phase 2)

**Jobs to be done:** the Founder and managers see growth, revenue, rent health and service quality over time; aggregates
only, never a person.

**Layout:**
- a period picker (7 days, 30 days, 90 days, 12 months) and a "Compare with previous period" toggle;
- four groups, each a row of tiles and one chart:
  - **Growth:** sign-ups, activation rate, onboarding funnel (bars).
  - **Revenue:** MRR from seats (line), paying landlords, seats, logo churn.
  - **Rent:** active tenancies (line), collection rate, tenancies in arrears, arrears amount.
  - **Service:** conversations (weekly bars), first-reply time median, SLA met %, cases breached.
  - **Marketplace** (secondary): viewings booked, attended rate, enquiries.

**Chart rules:**
- Lines for trends and bars for counts per week. No pies, no 3D, no dual axes.
- Colours `nok-color-chart-1` then `-2`.
- Each chart has a "Definition" disclosure with the exact definition (section 3.4) and a "Show as table" toggle for
  accessibility.
- A metric with no source data shows grey "No data", never 0. Segments under 5 show "<5".
- Test accounts and FICTIONAL demo orgs are always excluded.

### 2.11 System

1. **Health and jobs:**
   - a status per component (Cron, Outbox, Email provider, Stripe platform webhook, Stripe Connect webhook, Stripe inbox,
     Database), each with its threshold (section 3.6) and last-seen time;
   - recent cron runs (each step, outcome, duration);
   - failed jobs with Retry (existing rules: never retry sign-in codes, never retry quarantined events).
2. **Switches:** today's table, with the state in words, the reason and who changed it last.
3. **Staff and roles:** list (name, roles, MFA, last sign-in, active sessions, status); add, change roles, deactivate,
   reset MFA (existing, manager); plus "End sessions" and a quarterly **access review** report (who has which role, unused
   accounts for more than 30 days).
4. **Audit log:** paged and filterable (actor, action prefix, target, date range); exports metadata only.

---

## 3. Backend (CTO view)

*Written by the CPO following `.claude/agents/cto.md`; the CTO reviews it before building and owns the final design.*

### 3.1 Architecture

- **Keep the current shape.** A single Node server and a single database. The admin bundle (`web/admin/*`) is served
  only on `ADMIN_HOST`. Staff routes stay under `/api/v1/ops/*` and `/api/v1/cases/*`. No new service and no new major
  dependency (CEO approval would be needed for either).
- **Split `console.js` by section** into `src/server/admin/` modules: `landlords.js`, `tenants.js`, `developers.js`,
  `investors.js`, `support.js`, `finance.js`, `analytics.js`, `health.js`, plus `policy.js` (capabilities), `lists.js`
  (the list helper) and `privacy.js` (purpose and masking). `ops.js` keeps staff, cases, switches, approvals and audit.
- **Front end:**
  - split `workspaces.jsx` the same way (`web/admin/sections/*.jsx`);
  - add shared `ListView`, `DetailLayout`, `Timeline`, `PurposePrompt`, `Filters` and `Tiles` (with the "No data" state);
  - hash routing `#landlords`, `#landlords/:id/:tab`, `#tenants/:id/tenancy`, …;
  - use the app's Drawer below 900px.
- **Release gating:** `/api/v1/ops/me` adds `held: [...]` from `RW_HOLD_BACK`. The UI hides the Lettings and
  Verification tabs when held, and the server already 404s their routes. The Developers and Investors staff sections
  stay available to staff on production (their staff routes aren't in `AREAS`), with a "Held back" banner.

### 3.2 Data model additions

SQLite definitions in the modules (as today) and generated into `db/postgres-schema.sql` with
`scripts/pg-schema.mjs`. All new tables go in the private schema `rentwatch`.

```sql
-- Support conversations with customers (Phase 1)
CREATE TABLE support_conversations (
  id TEXT PRIMARY KEY, ref TEXT NOT NULL UNIQUE,              -- human reference, e.g. S-2027-00042
  channel TEXT NOT NULL CHECK (channel IN ('in_app','email','staff_logged')),
  customer_kind TEXT NOT NULL CHECK (customer_kind IN ('landlord','tenant','developer','investor','visitor')),
  user_id TEXT, org_id TEXT, tenancy_id TEXT, dev_user_id TEXT, inv_user_id TEXT,
  contact TEXT,                                                -- sealed email for visitors/email channel (sealer)
  subject TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('open','waiting_customer','waiting_us','solved','closed')),
  priority TEXT NOT NULL DEFAULT 'P3', team TEXT NOT NULL DEFAULT 'support', assignee TEXT,
  first_reply_due INTEGER, next_reply_due INTEGER, first_replied_at INTEGER, breached_at INTEGER,
  solved_reason TEXT, case_id TEXT, previous_id TEXT, spam INTEGER NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, solved_at INTEGER
);
CREATE INDEX support_conv_queue ON support_conversations(status, team, next_reply_due);
CREATE INDEX support_conv_org ON support_conversations(org_id, created_at);
CREATE TABLE support_messages (
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES support_conversations(id),
  author_kind TEXT NOT NULL CHECK (author_kind IN ('customer','staff','system')), author_id TEXT,
  vis TEXT NOT NULL CHECK (vis IN ('public','internal')), body TEXT NOT NULL,      -- max 5,000 chars
  outbox_id TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE support_tags (conversation_id TEXT NOT NULL, tag TEXT NOT NULL, PRIMARY KEY (conversation_id, tag));
CREATE TABLE saved_replies (id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, approved_by TEXT, updated_at INTEGER NOT NULL); -- Phase 2

-- Internal notes on any record (Phase 1)
CREATE TABLE staff_notes (
  id TEXT PRIMARY KEY, subject_kind TEXT NOT NULL, subject_id TEXT NOT NULL, text TEXT NOT NULL,  -- max 2,000
  pinned INTEGER NOT NULL DEFAULT 0, author TEXT NOT NULL, created_at INTEGER NOT NULL, deleted_at INTEGER, deleted_by TEXT
);
CREATE INDEX staff_notes_subject ON staff_notes(subject_kind, subject_id, created_at);

-- Account status (Phase 2): one current row per subject; history in ops_audit
CREATE TABLE account_status (
  subject_kind TEXT NOT NULL CHECK (subject_kind IN ('org','user','dev_org','inv_user')), subject_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','restricted','suspended')), reason TEXT NOT NULL,
  set_by TEXT NOT NULL, action_id TEXT, set_at INTEGER NOT NULL, PRIMARY KEY (subject_kind, subject_id)
);

-- Purpose-bound access to personal data (Phase 1)
CREATE TABLE sensitive_access (
  id TEXT PRIMARY KEY, staff_id TEXT NOT NULL, subject_kind TEXT NOT NULL, subject_id TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('customer_request','payment_investigation','safeguarding','legal_request','fraud_check','quality_check')),
  ref TEXT, note TEXT, at INTEGER NOT NULL, expires_at INTEGER NOT NULL           -- 30 minutes
);
CREATE INDEX sensitive_access_live ON sensitive_access(staff_id, subject_kind, subject_id, expires_at);

-- Exports (Phase 2): metadata only; files are streamed, never stored
CREATE TABLE exports (
  id TEXT PRIMARY KEY, staff_id TEXT NOT NULL, kind TEXT NOT NULL, filters TEXT NOT NULL, personal INTEGER NOT NULL,
  rows INTEGER, purpose TEXT, action_id TEXT, created_at INTEGER NOT NULL
);

-- Background work record (Phase 1)
CREATE TABLE job_runs (
  id TEXT PRIMARY KEY, job TEXT NOT NULL, step TEXT NOT NULL, started_at INTEGER NOT NULL, finished_at INTEGER,
  outcome TEXT CHECK (outcome IN ('ok','failed')), detail TEXT
);
CREATE INDEX job_runs_recent ON job_runs(job, started_at);

-- Daily aggregates for Analytics (Phase 2); no personal data
CREATE TABLE metrics_daily (day TEXT NOT NULL, metric TEXT NOT NULL, segment TEXT NOT NULL DEFAULT 'all', value INTEGER, PRIMARY KEY (day, metric, segment));
```

Changes to existing tables:
- `orgs.is_test INTEGER NOT NULL DEFAULT 0`, for analytics exclusion; the demo seed sets it.
- `ops_audit` gains `purpose TEXT` and `subject_kind TEXT`, with indexes `(target, at)` and `(actor, at)`.
- `staff_sessions` gains `last_seen_at`, `ua_hash`, `ip_hash`.
- `users` gains `last_seen_at` (written at most once an hour per session).
- `viewing_bookings.attended_at` (the analyst's gap G1 in `company/product/analytics/2026-12-26-a01-and-metrics.md`).

New two-person kinds in `TWO_PERSON`:
- `account_suspend` and `account_reinstate`: manager, owner;
- `personal_export`: compliance, owner;
- `investor_mfa_reset`: manager, owner.

### 3.3 API design

**One list contract** for every list:

```
GET /api/v1/ops/<resource>?q=&f.status=active&f.plan=premium&sort=-created_at&limit=25&cursor=<opaque>
→ 200 { items: [...], nextCursor: "…" | null, total: 132 | "1000+", facets?: { status: { active: 80, … } } }
```

- `lists.js` builds parameterised SQL from an allow-list per resource (filterable fields, sortable fields, a default
  sort). An unknown field gives 400.
- The cursor is keyset based (sort value plus id, base64url).
- `limit` is at most 100. `total` is counted up to 1000.
- It works the same on SQLite and Postgres (no JSON operators in filters: values filtered on are columns, so add
  columns where today they sit only in `doc`, such as tenancy `address` and `postcode`; or keep a `search_text` column
  updated on write).

**Resources (Phase 1 unless marked):**

| Route | Returns |
|---|---|
| `GET landlords`, `GET landlords/:id`, `GET landlords/:id/{tenancies,billing,payments,marketplace,activity}` | Organisation rows and tabs |
| `GET onboarding-drafts` | Sign-ups in progress (masked) |
| `GET tenants`, `GET tenants/:id`, `GET tenants/:id/{tenancy,invitations,payments,activity}` | Tenant rows and tabs (the tenancy tab reuses `tenancy()`) |
| `GET tenancies?…` | Cross-landlord tenancy list (filters: status, arrears, awaiting payment) |
| `GET conversations`, `POST conversations` (staff logged), `GET conversations/:id`, `POST conversations/:id/{reply,note,assign,status,tags,escalate,solve,spam}` | Support (writes take `rev`; a stale `rev` gives 409) |
| `POST /api/support/conversations`, `GET /api/support/conversations`, `POST /api/support/conversations/:id/reply` (**app host**, landlord and tenant session) | The customer side: Help → Contact RentWatch, and their own threads only |
| `GET notes?subject=kind:id`, `POST notes`, `DELETE notes/:id` | Notes (deleting one is a soft delete by its author or a manager) |
| `POST access` `{subjectKind, subjectId, purpose, ref, note}` | Opens a 30-minute purpose window (section 3.7) |
| `POST landlords/:id/{resend-verification,end-sessions,resync-seats,mark-test}` | Account actions |
| `GET dashboard` | Tiles plus the needs-attention list, role-shaped |
| `GET health`, `GET jobs` (existing, extended), `POST jobs/:kind/:id/retry` (existing) | System |
| Phase 2: `GET analytics?metrics=…&from=&to=&compare=1`, `GET developers…`, `GET investors/accounts…`, `POST landlords/:id/{restrict,suspend,reinstate}`, `POST exports`, `GET finance/{subscriptions,payments,payouts,disputes}` | |

**Policy (server-side scoping).** `policy.js` holds a single matrix, `CAN[capability] = roles[]`, and `need(staff,
capability)` is called first in every handler. Examples:
- `landlords.read`: support, rent, finance, reviewer, compliance, manager, owner;
- `landlords.money`: finance, manager, owner;
- `tenants.ledger`: rent, support, reviewer, finance;
- `conversations.reply`: support;
- `analytics.read`: manager, owner, finance, readonly (money metrics finance, manager and owner only);
- `system.staff`: manager, owner.

Responses are shaped per role: fields a role can't see are left out, not nulled. Tests assert the matrix route by route.

### 3.4 Metrics: exact definitions (aggregates only)

General rules:
- Times are Europe/London calendar days.
- Exclude `orgs.is_test = 1`, FICTIONAL seed orgs, and staff test accounts.
- Every figure is labelled with its period. A metric with no rows is `null` (shown "No data").
- Money is in integer pence. Prices come from the plan, not hard-coded: Basic `1500` and Premium `PREMIUM_PRICE` (2500)
  pence per seat a month.

| Metric | Definition |
|---|---|
| Sign-ups | Count of `orgs` created in the period that have an owner `users` row (verified email) |
| Onboarding funnel | `onboarding_drafts` created → code verified (`verified_at`) → paid or trial chosen (`pay_status` paid, or plan `trial`) → completed (`org_id` set), in the period by `created_at` |
| Activation rate | Of orgs signed up in the cohort window, the share with ≥1 tenancy reaching `active` within 14 days of sign-up. Only cohorts at least 14 days old are counted |
| Active tenancies | `tenancies.status = 'active'` at the end of each day (snapshot into `metrics_daily`) |
| Awaiting payment | Tenancies with `org_settings.billing.buys[tenancyId].state` pending confirmation (SCA), at snapshot time |
| Paying landlords | `subscriptions.state IN ('active','past_due')` and `plan IN ('basic','premium')` at the end of the day |
| Seats paid | Σ `org_settings.billing.seats` over paying landlords |
| MRR (estimated from seats) | Σ over paying landlords of seats paid × unit price of their plan. Labelled "estimate from seats; Stripe invoices are the record". Trials count 0. VAT treatment follows the price (an assumption to confirm with the CFO) |
| Billed revenue | Σ `invoices.amount` with `status = 'paid'` dated in the period (actual) |
| Logo churn (monthly) | Paying landlords at the start of the month that aren't paying at its end ÷ paying landlords at the start |
| Seat contraction | Seats lost from landlords still paying ÷ seats at the start of the month |
| Tenancies in arrears | Active tenancies whose balance (`bal(t)`) > 0 after the due cut-off of the latest charge. Also shown at ≥ 1 month's rent and ≥ 2 months' rent |
| Arrears amount | Σ positive balances of active tenancies (client money, never revenue) |
| Collection rate | For rent charges with `effective_date` in the period: Σ amount settled within 7 days of the due date ÷ Σ amount charged. Settlement uses the existing oldest-first allocation (`ledgerRows`); reversed receipts don't count |
| Rent through RentWatch | Σ `payments.amount` with `status = 'succeeded'` in the period (client money) |
| Payment failure rate | `payments` failed ÷ (succeeded + failed) in the period |
| Viewings | `viewing_bookings` created in the period; attended rate = attended ÷ (attended + no_show) for slots in the period |
| Support volume | Conversations created in the period, by channel and customer type |
| First reply time | Median and p90 of (`first_replied_at` − `created_at`) for conversations created in the period with a staff public reply. Counted in staffed hours (Mon–Fri 09:00–17:30 London, an assumption). Matches Zendesk's definition ([Zendesk SLA policies](https://support.zendesk.com/hc/en-us/articles/4408829459866-Defining-SLA-policies)) |
| SLA met | Conversations whose first reply and every next reply met their targets ÷ conversations with a target that ended in the period |
| Cases breached | Open cases past `due_at` and not waiting (as `ops.scorecard`) |

Snapshots: a new cron step, `analytics snapshot`, writes yesterday's `metrics_daily` (idempotent, primary key upsert).
Range metrics are computed from the snapshots. "Today" figures on the Dashboard are live queries.

### 3.5 Support SLAs

These are proposed targets, not promises to customers; Support and the CHRO confirm staffing first.

| Priority | First reply | Next reply | Set when |
|---|---|---|---|
| P1 | 4 staffed hours | 4 staffed hours | Words matching payment failed, locked out, safety, or the customer chose "urgent"; staff can change it |
| P2 | 1 staffed day | 1 staffed day | Billing, rent account |
| P3 | 2 staffed days | 2 staffed days | Default |

- Next reply runs from the oldest unanswered customer message.
- "Waiting on customer" pauses it.
- A breach sets `breached_at` once and puts the conversation in "Needs attention".
- Reuse `dueFrom` in `ops.js`, with a staffed-hours calendar.

### 3.6 Jobs and health monitoring

- **Cron:** wrap each `step()` in `api/cron.js` and the local hourly runner to write `job_runs` (start, finish,
  outcome, a short error).
- **Health checks** (computed by `GET health`):

| Component | Healthy | Needs attention | Down |
|---|---|---|---|
| Cron | last full run < 26 h ago, no failed step | any failed step in the last run | no run for > 26 h |
| Outbox | no queued message older than 15 min, 0 failed in 24 h | failed in 24 h > 0 | queued older than 2 h > 0 |
| Email provider | last send succeeded | failure rate > 5% in 24 h | 0 delivered in 24 h while some were queued |
| Stripe webhooks (platform, connect) | an event received in 7 days (test mode is quiet), none failed | failed > 0 | quarantined > 0, or signature failures logged |
| Stripe inbox | `received` backlog older than 15 min = 0 | backlog older than 15 min | backlog older than 2 h |
| Database | query < 500 ms | 500–2000 ms | error |

- A component with no data is shown "No data", never Healthy.
- Retry rules stay as today.
- **No paging service in Phase 1.** P0-type health ("Down") opens a P0 case on team `controls`, using a stable key
  per component per day.

### 3.7 Audit and privacy

- **Every** staff read of a person-level record and every change writes `ops_audit` (that's already the rule; it's
  extended to the new routes). List reads write one audit row per request (filters, count), not per row.
- **Purpose prompt.** These need a live `sensitive_access` window for that subject:
  - unmasking contact details;
  - opening a tenant's Tenancy or Payments tab;
  - opening a conversation's customer panel for a tenant;
  - reading Verification (when released).

  Without one, the API answers `428 { purposeRequired: true }`. The UI shows `PurposePrompt` (a Select of purposes plus
  a reference: conversation or case id, required for `customer_request`). The window lasts 30 minutes.
- **Tenant view log:** each window writes `viewLog.staff(s, tenancyId, 'Opened your details (<purpose label>)')`, so the
  tenant sees that RentWatch staff looked and why, never who.
- **Minimisation:**
  - Lists never carry full emails, phone numbers, message bodies, UC details, verification answers or documents.
  - Analytics never returns person-level rows.
  - Exports with personal data need a second person (`personal_export`).
- **Retention (proposed; needs CLO and Founder approval, D5):**
  - `support_*`: 2 years after the conversation closes, then the bodies are deleted and the metadata kept;
  - `sensitive_access` and `ops_audit`: 6 years;
  - `exports`: 2 years;
  - `job_runs`: 90 days;
  - `metrics_daily`: kept (no personal data).

  A cron sweep does the deleting, and like the Lettings sweep it does nothing until the periods are approved.
- **"View as" (read-only, Phase 3, D6):** no impersonation, ever. The server builds the same role-scoped view model the
  landlord or tenant would get (the existing view functions) under the staff session. It's read-only by construction:
  write routes don't accept staff sessions. Each use needs a purpose and is audited, and for a tenant it's shown in
  their view log. There's a "Viewing as …, read-only" banner.

### 3.8 Security

- **Roles.** Keep the eight existing roles (code and `TWO_PERSON` depend on them) and add two (D1):
  - `owner`: the Founder. Every capability except approving their own requests; they can't bypass two-person rules.
  - `readonly`: Dashboard and Analytics counts, plus masked lists; no detail tabs, no actions.

  The Founder's suggested "ops" maps to `rent` + `support`.
- **Sessions.**
  - Authenticator MFA for everyone (exists).
  - Absolute lifetime 8 h (exists), plus a new **idle timeout of 30 minutes**.
  - **Step-up:** a fresh authenticator code within the last 5 minutes for unmasking, exports, suspension, staff role
    changes and approving two-person actions.
  - Five wrong codes end the session (exists).
- **Sign-in protection:** rate limit per email and IP (persisted in the database, not in memory, because the README
  notes the in-memory limits are lost on restart); an email to the staff member on sign-in from a new device
  (`ua_hash`).
- **Transport and host:** the admin host only (exists); `SameSite=Strict` and `HttpOnly` cookies (exist); the
  `x-rentwatch` header on writes (exists); a CSP on the admin shell that blocks inline scripts.
- **Production staff accounts:** real people only (go-live checklist T6). Demo staff are never seeded outside demo mode.
- **Money:** Stripe test mode only. No route moves money without the `refunds` switch and two people. Staff can't edit
  ledgers or balances.

---

## 4. Phased delivery

### Phase 1: run the platform day to day (2 build sessions, needs CEO approval)

**Session A: foundations, Landlords and Tenants**
1. The `lists.js` list helper, the `policy.js` capability matrix, `privacy.js` (masking, `sensitive_access`, 428 purpose flow).
2. New navigation and shell (Dashboard, Support, Landlords, Tenants, Developers, Investors, Finance, System), the phone
   drawer, the label map and a single date format.
3. **Landlords:** list (columns, filters and search from section 2.4), Sign-ups in progress tab, and detail tabs
   Overview, Tenancies, Billing and seats (seats paid, held, pending buys), Support, Notes. Actions: note, resend
   verification, end sessions, re-sync seats, mark test.
4. **Tenants:** list and detail tabs Overview, Tenancy (today's view, moved, behind the purpose prompt), Invitations,
   Support, Notes. Actions: existing holds and review, resend invitation, end sessions, note.
5. `staff_notes`, `orgs.is_test`, `users.last_seen_at`, the `ops_audit` columns.

**Session B: Dashboard, Support inbox, health**
6. **Dashboard** (section 2.3) from live queries; GREY "No data".
7. **Support inbox:** `support_conversations` and `support_messages`, the customer's Help → Contact RentWatch in the app
   (landlord and tenant), staff-logged email conversations, reply by email through the outbox plus in-app, internal
   notes, assign, status, SLA due times, escalate to a case. Cases and Approvals move under Support, and Approvals get
   readable sentences.
8. **System:** `job_runs` from cron, `GET health` with thresholds, Health and jobs tab; Controls is split into System tabs.
9. Developers and Investors move as they are (renamed and restyled only).

**Phase 1 acceptance criteria** (each one is testable):

| ID | Criterion |
|---|---|
| P1-01 | Landlords list returns 25 rows a page with a cursor, sorts by each sortable column and filters by plan, state, awaiting payment, arrears and signed-up window; an unknown filter or sort gives 400 |
| P1-02 | A role without `landlords.read` gets 403 on every Landlords route; a `support` role gets the list without money fields (absent, not null) |
| P1-03 | List emails are masked; unmasking without a live purpose window gives 428; with one it succeeds, writes `sensitive_access` and `ops_audit` (with purpose), and the window expires after 30 minutes |
| P1-04 | Opening a tenant's Tenancy tab writes one tenant view log entry with the purpose label and nothing that identifies the staff member |
| P1-05 | Billing and seats shows seats paid, seats held and each pending buy; on the demo, a tenancy awaiting SCA shows "Awaiting payment" in both Landlords and the Dashboard needs-attention list |
| P1-06 | "Re-sync seats" is idempotent (two calls, one Stripe update at most, a stand-in Stripe in tests) and is refused for non-finance roles |
| P1-07 | A landlord and a tenant can each open a conversation from Help in the app and see only their own; another user asking for it gets 404 |
| P1-08 | A staff reply is queued once in the outbox (dedupe key per message), appears in the customer's thread, and sets `first_replied_at`; an internal note never appears to the customer (API test on the customer route) |
| P1-09 | SLA: a P3 conversation created Friday 16:00 London is due Tuesday 16:00 (staffed days); "Waiting on customer" pauses it; a customer reply restarts next-reply timing; breach is set once |
| P1-10 | Escalate creates exactly one case on the chosen team, linked both ways; repeating it with the same conversation doesn't create a second open case (stable key) |
| P1-11 | Dashboard tiles return `null` when the source has no rows and the UI shows "No data"; FICTIONAL demo orgs marked test are excluded from counts |
| P1-12 | Each cron step writes a `job_runs` row; with no run for 26 hours, health shows Cron "Down" and a P0 `controls` case opens once a day at most |
| P1-13 | Every new write route writes an `ops_audit` row with actor, action, target and reason; a test walks the route table and fails on a route without one |
| P1-14 | At 390px: the nav is a drawer, no horizontal scroll on any section (checked by screenshot), tables stack without an empty header row |
| P1-15 | Held back: with `RW_HOLD_BACK=lettings,verification`, `/api/v1/ops/me` lists them as held and no Lettings or Verification tab or route appears |
| P1-16 | `npm test` and `npm run test:pg` pass; new tests in `test/admin-*.test.js` |

### Phase 2: money, analytics and account control (about 2–3 sessions, estimate)

- **Analytics page** (section 2.10) with the `metrics_daily` snapshot step and the definitions in section 3.4.
- **Finance tabs:** subscriptions with mismatch filter, payments, payouts, disputes, reconciliation.
- **Account status:** restrict (immediate), suspend and reinstate (two people), with the effects listed in section 2.4
  and an approved customer email template.
- **Developers and Investors full sections:** investor accounts, interests aggregate, member MFA reset, two-person
  investor MFA reset.
- **Support extras:** saved replies (approved by Support), tags, spam blocking, and inbound email if the Founder
  chooses it (D2).
- **Exports:** aggregate CSVs for any role with Analytics; personal exports only with two people.

Acceptance highlights:
- each metric has a unit test on a FICTIONAL fixture with a hand-computed answer;
- the snapshot is idempotent (running twice gives the same rows);
- segments under 5 show "<5";
- a suspended owner can't sign in, but their tenants can still sign in, see their account, pay and export;
- suspension needs a different second person;
- personal export needs `personal_export` approval and writes `exports` with a row count.

### Phase 3: depth (later, order by evidence)

- Read-only "View as" (D6).
- The Lettings and Verification tabs inside Landlords and Tenants when the Founder releases them.
- The `owner` and `readonly` roles, the access-review report, the persisted sign-in rate limit, new-device emails, the
  idle timeout and step-up (if not pulled into Phase 1 by the security review).
- Retention sweeps once approved.
- A command palette (Ctrl/Cmd-K) for global search.

### What stays hidden on production

- Developers and Investors sections: visible to staff with the role. Customer-facing areas stay held back. The sections
  show a "Held back on production" banner, and their data is whatever exists (likely none).
- Lettings and Verification: no tabs, no routes, no tables while held (unchanged behaviour), driven by `me.held`.
- Analytics is hidden until Phase 2 ships it. Live money switches stay off.

---

## 5. CEO view

*Written by the CPO following `.claude/agents/ceo.md`; the CEO consolidates it with the Founder.*

**What matters for the business now.** RentWatch is open (D-0004), charges a seat on every tenancy activation
(31 December 2026), and is about to take real customers. The admin's job in the next month is to stop three things
going wrong:
1. **a customer who can't get help** (G3);
2. **money we can't see**: seat payments waiting or failing, past-due subscriptions (G5);
3. **a silent outage**: cron or webhooks stopped (G6).

Analytics matters for running the company, but with few customers its figures will be small and mostly "No data", so
it comes second.

**Priorities (in order):**
1. Support inbox plus customer context (Landlords and Tenants).
2. Billing and seats visibility.
3. Health.
4. Analytics.
5. Account controls.
6. Developers and Investors depth (both are held back; little operational load).

**Sequencing.** Phase 1 before the first paying cohort grows past a handful of landlords. Phase 2 inside the following
month. Phase 3 driven by real tickets and evidence. Each phase goes localhost → staging → production with a QA journey
pass (`/qa-review`) and the Founder's approval for production.

**Risks and mitigations:**

| Risk | Mitigation |
|---|---|
| Scope creep: "power house" grows into a second product | Phase 1 is fixed at 2 sessions; anything new goes to the backlog with a RICE score |
| Staff over-reach into personal data (UK GDPR) | Purpose prompt, masking, tenant view log, least-privilege roles, CLO review of section 3.7 before Phase 1 ships |
| A staff account takeover gives broad access | MFA (exists), idle timeout, step-up, two-person for suspension, exports and MFA resets; quarterly access review |
| Building on no data: analytics shows misleading zeros | GREY "No data", test-account exclusion, definitions on every chart |
| Support load outgrows a built-in inbox | AS-016: review at 30 days; a paid helpdesk is a Founder spending decision |
| Suspension harms tenants | Suspension blocks only the landlord's sign-in; tenants keep access, safety actions and exports; two people approve |

**Cost.** No new paid service in Phase 1 or 2 (inbound email parsing may use the existing Brevo account; to be
confirmed with the CFO before D2 is acted on). Engineering time: about 2 sessions (Phase 1) plus 2–3 (Phase 2),
estimate, medium confidence.

**Cross-team input needed before the Phase 1 build is accepted:**
- CLO (purpose list, the tenant view log wording, retention, suspension terms);
- Support (SLA targets, solve categories, saved replies);
- CHRO (staffed hours behind the SLA);
- CFO (MRR definition and VAT treatment);
- CMO (the wording of Help → Contact RentWatch).

---

## 6. Decisions the Founder must make

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | Staff roles | (a) keep the 8 roles and add `owner` (you) and `readonly`; (b) replace them with 5 roles (owner, ops, support, finance, read-only) | **(a)**. The two-person rules and code already rely on the fine-grained roles; "ops" is rent plus support |
| D2 | How customers reach support | (a) in-app Help → Contact RentWatch plus staff log emails now, inbound email into the admin later; (b) a paid helpdesk (Zendesk, Intercom) | **(a)**. No new cost; review at 30 days against volume |
| D3 | May staff restrict or suspend a landlord account? | (a) restrict immediately, suspend with two people, tenants unaffected; (b) no suspension, cases only | **(a)**, with the CLO reviewing the terms and the customer email first |
| D4 | Data exports | (a) aggregates for anyone with Analytics; personal-data exports only for compliance or owner, with two people; (b) no exports | **(a)** |
| D5 | Retention of support conversations and staff access logs | (a) conversations 2 years after closing, audit and access logs 6 years; (b) other periods from the CLO | **(a)** as the proposal, subject to CLO approval |
| D6 | Read-only "View as" for staff | (a) Phase 3, purpose-bound, shown in the tenant's view log; (b) never | **(a)**. It cuts support time without impersonation |

---

## 7. Assumptions, unknowns and sources

- **Assumptions:**
  - staffed hours Mon–Fri 09:00–17:30 London;
  - SLA targets as in section 3.5;
  - MRR VAT treatment follows the price;
  - support volume under about 20 conversations a week at first (assumptions register AS-016);
  - whether inbound email is wanted is unknown (AS-017).
- **Estimates:** session counts are estimates, medium confidence. Nothing in this plan is built or tested yet.
- **Data:** every screen and figure was seen on the local demo server with FICTIONAL seed data; no production data was opened.
- **Sources:**
  - code at `86e7bb0`: `src/server/console.js`, `src/server/ops.js`, `src/server/app.js` (900–967), `src/server/db.js`,
    `src/server/collections.js`, `src/server/devspace.js`, `src/server/investor-portal.js`, `src/server/onboarding.js`,
    `api/cron.js`, `src/shared/release.js`, `web/admin/*`;
  - docs: `docs/DESIGN-SYSTEM.md`, `docs/billing-seats.md`, `docs/ENVIRONMENTS.md`, `docs/payments-runbook.md`,
    `docs/lettings/PLAN.md`;
  - analyst metrics note `company/product/analytics/2026-12-26-a01-and-metrics.md`;
  - [Stripe support: updates to the customer detail page](https://support.stripe.com/questions/updates-to-the-customer-detail-page) (read 31 Dec 2026);
  - [Zendesk: defining SLA policies](https://support.zendesk.com/hc/en-us/articles/4408829459866-Defining-SLA-policies) (read 31 Dec 2026).

---

## 8. Build status

**Phase 1, Session A: built on the staging branch, 31 December 2026 (CTO).** The Founder approved the plan and D1–D6
("Approve and build", 31 Dec 2026; D3 and D5 subject to the CLO's review). Not deployed.

- Server: `src/server/admin/` (`lists.js` list contract, `policy.js` capability matrix, `privacy.js` purpose windows
  and masking, `data.js` batched reads, `landlords.js`, `tenants.js`, `notes.js`, `index.js` routes). New routes:
  `GET landlords`, `GET landlords/:id[/tenancies|billing|activity|support|contact]`, `POST landlords/:id/{resend-verification,end-sessions,resync-seats,mark-test}`,
  `GET onboarding-drafts`, `GET tenants`, `GET tenants/:id[/tenancy|invitations|support|contact]`,
  `POST tenants/:id/{resend-invitation,end-sessions}`, `POST access`, `GET|POST notes`, `POST notes/:id/delete`.
  `GET me` adds `sections`, `can`, `held` and `purposes`. The older `GET tenancies/:id` now needs a purpose window too.
- Schema: `staff_notes`, `sensitive_access`, `orgs.is_test`, `users.last_seen_at`, `ops_audit.purpose`,
  `ops_audit.subject_kind` (plus indexes).
- Console: new navigation and phone drawer (`web/admin/Admin.jsx`), `web/admin/sections/landlords.jsx` and
  `tenants.jsx`, shared `ListView`, `PurposePrompt`, `Notes`, `RecordTabs`, the label map and one date format
  (`web/admin/shared.jsx`). Today became the Dashboard (one de-duplicated "Needs attention" list, "No data" tiles);
  Queues, Approvals and Partner applications sit under Support; Controls is System.
- Tests: `test/admin-*.test.js`.
- Deviations: "Mark as test account" is manager and owner only (engineering has no customer read access). Lists run
  the contract in memory over batched queries (ADR in `company/engineering/architecture/2026-12-31-adr-admin-list-contract.md`).
- Left for Session B: the Dashboard's company figures and full needs-attention list (P1-05 dashboard half, P1-11), the
  Support inbox (P1-07 to P1-10), readable Approvals, `job_runs` and System health (P1-12), the global search box, the
  cross-landlord `GET tenancies` list, and moving Developers and Investors to the list contract.

**Phase 1, Session B: built on the staging branch, 31 December 2026 (CTO).** Not deployed. Retention for support
conversations (D5) is recorded as proposed and its sweep does nothing until the CLO and the Founder approve it.

- Dashboard (P1-05 dashboard half, P1-11): `GET dashboard` (`src/server/admin/dashboard.js`). Business row: new
  landlords (7 days, previous 7 days in small print), active tenancies, paying landlords, MRR estimated from seats, tenancies
  in arrears, rent through RentWatch (7 days, "client money"). Service row: open conversations, past their reply target,
  urgent unassigned cases, waiting for a second person, system status (one word). Each tile carries its exact definition
  (shown under "Definitions"); money tiles only with `landlords.money`; a tile whose source has no rows is `null` ("No
  data"); test accounts (`orgs.is_test`, set on every FICTIONAL demo org) are left out unless "Include test accounts" is
  chosen; one failing query blanks only its tile. "Needs attention" is one list, each record once (an escalated case is
  folded into its conversation), errors first: conversations late, due within 2 hours or new and unassigned; cases late,
  due soon or urgent with no owner; approvals the viewer can decide; seat payments waiting for the bank (warning, error
  after 24 hours) and failed seat payments; past-due subscriptions; holds open more than 7 days; failed messages,
  quarantined Stripe events, failed scheduled steps and components Down (System roles; finance sees quarantine). Each
  item says why and links to the record.
- Support inbox (P1-07 to P1-10; D2): `src/server/admin/support.js`. Tables `support_conversations` (reference
  S-YYYY-NNNNN, channel, customer kind, user/org/tenancy links, sealed contact for logged emails, topic, status, priority,
  team, assignee, first and next reply due, first reply, breach, solved reason, case link, previous conversation, rev),
  `support_messages` (public or internal), `support_tags`. Customer side on the app host: Help in the landlord and tenant
  menu (`web/help.jsx`), `GET|POST /api/support/conversations`, `GET /api/support/conversations/:id`,
  `POST /api/support/conversations/:id/reply`: own conversations only (anyone else 404), public messages only, replies
  signed "RentWatch support", 5,000 characters a message, 120 a subject, 5 new conversations a day and 20 messages an
  hour per account (429). A reply reopens a solved conversation within 14 days, after that it starts a new one that
  follows the old. Staff side: `GET|POST conversations`, `GET conversations/:id`, `POST conversations/:id/{reply,note,assign,status,priority,tags,escalate}`
  (writes take `rev`; stale gives 409). Reply queues one email per message in the outbox (`supportReply`, dedupe
  `support-reply:<message id>`) and sets the first reply; contact pauses never block it. Staffed-hours reply targets
  (Mon–Fri 09:00–17:30 London; P1 4 h, P2 1 day, P3 2 days; bank holidays not yet skipped), paused while waiting on the
  customer, restarted by a customer reply from the oldest unanswered message; the first breach is marked once. Escalation
  opens one case per conversation (stable key `conversation:<id>`), linked both ways (the case page links back). Team
  routing (support, rent, payments, finance) scopes reading like cases; reviewers read and don't reply; `support.log_email`
  is support only. Every read and change is in the staff audit. The customer panel shows no rent-account or contact
  data, so it needs no purpose window; the record it links to still asks for one (the conversation reference is the
  purpose reference). Retention sweep `retentionSweep` (`SUPPORT_RETENTION.approved = false`) in the cron.
- Readable approvals: `GET approvals?status=pending|decided`, `POST approvals/:id/decide` (`src/server/admin/approvals.js`):
  a sentence per kind (switch on, hold release, refund, developer support access, verification access, Lettings refunds
  and retention, manual adjustment, live publication; unknown kinds read as labelled facts, never JSON), who asked and
  when, what changes, the records with links, the reason, how long it stays open (approvals don't expire; access grants
  end N hours after approval), and a duplicate warning when the same change waits twice. Refusing needs a reason, kept
  with the decision and in the audit; the requester still can't approve their own.
- `job_runs` and System → Health (P1-12): `src/server/admin/health.js`, `src/server/schedule.js`. The Vercel cron
  (`api/cron.js`) and the local hourly runner (`src/server/index.js`, first run a minute after start) run named steps
  through `jobs.run`, one row per step (start, finish, ok or failed, counts or the error); job_runs are kept 90 days. Stripe
  webhook signature failures are recorded (one row a minute per endpoint at most). `GET health`: Cron, Outbox, Email
  provider, Stripe platform and Connect webhooks, Stripe inbox and Database, each with its threshold from section 3.6;
  "No data" is never Healthy; Down opens a P0 `controls` case once a day per component (`health:<component>:<date>`). The
  System section's first tab is Health and jobs: components, recent runs step by step, failed jobs with Retry (existing
  rules, engineering and managers). The Failed jobs tab is folded into it.
- Carry-overs done: global search box in the header (`GET find?q=`, grouped results per role, exact-email rule kept;
  `web/admin/sections/search.jsx`), cross-landlord tenancies list (`GET tenancies`, list contract, Tenants → All
  tenancies; `src/server/admin/tenancies.js`), conversations on the Landlords and Tenants Support tabs. Not done:
  Developers and Investors on the list contract (still today's screens).
- New capabilities: `support.read`, `support.reply`, `support.log_email`, `tenancies.list`, `system.health`, `search.global`.
- Schema (also in `db/postgres-schema.sql`): `support_conversations`, `support_messages`, `support_tags`, `job_runs`.
- Tests: `test/admin-support.test.js`, `admin-dashboard.test.js`, `admin-health.test.js`, `admin-approvals.test.js`,
  `admin-search.test.js`; the P1-13 audit walk covers the new write routes.
- Deviations: approvals don't expire (no expiry existed; the screen says so instead of inventing one). The Dashboard
  shows Business, Service, then Needs attention as in section 2.3; Claim next case stays the one primary action.
- Left for Phase 2: saved replies, spam blocking, inbound email (D2 later), an SLA calendar with bank holidays, the
  Analytics page, Finance tabs, account status (D3), exports (D4), Developers and Investors on the list contract.
- Legal: support conversations are new processing. The privacy notice lines the CLO needs to add are listed in the CTO's
  Session B report (company records); no legal text was edited.

**Inventory & repairs: built on the staging branch, 31 December 2026 (CTO).** Founder request (31 Dec 2026): "an
Inventory section where I can receive inventory and repair requests, including the landlord contact details". Not
deployed. Nothing about what landlords are promised changes: the clerk and tradespeople stay FICTIONAL panel names and the
terms (B7) still say nobody visits during the pilot; every booking page says so.

- Navigation: **Inventory & repairs** after Tenants (`#inventory`, `#inventory/<inv_|rep_ id>`), for `inventory.read`.
- Capabilities (D1: "ops" is rent + support): `inventory.read` support, rent, finance, manager; `inventory.manage`
  support, rent, manager; `inventory.contact` support, rent, manager; `inventory.refund` finance, manager (sends a
  staff-cancellation refund already approved while it couldn't be sent) (owner holds all). Finance reads payment states,
  approves refunds and sends approved ones, but sees no contact details, can't open tenants' files and changes nothing
  else; reviewer, verification, engineering, compliance and readonly have no access.
- Data: bookings stay in the tenancy document (`t.inventories`, `t.repairs`); RentWatch's own handling is in the new
  table `service_requests` (stage new → acknowledged → scheduled → in progress, assignee, acknowledged/scheduled/started
  times, linked conversation, rev). Completed, cancelled, closed and payment come from the tenancy document.
  Statuses shown: New, Acknowledged, Scheduled, In progress, Completed, Cancelled, Closed by landlord, Awaiting payment,
  With the landlord (a tenant's report not yet booked, or a quote awaiting the landlord's decision).
- Server: `src/server/admin/requests.js`. Routes: `GET requests` (list contract; filters status (default open), kind,
  type, urgency, payment, assignee, sla, when, from, to, landlord, test; search reference, address, postcode, landlord;
  sorts visit (default), received, ack_due, landlord, status; plus `summary` counts), `GET requests/:id`,
  `GET requests/:id/{landlord-contact,tenant-contact}`, `GET requests/:id/files/:doc`,
  `POST requests/:id/{acknowledge,assign,schedule,start,complete,cancel,link-conversation,conversation}` (writes take
  `rev`; stale gives 409), `POST requests/:id/refund/{correct,send}`. Every read and change writes `ops_audit`.
- Acknowledge target (proposed, staffed hours as the support inbox): urgent repairs 4 staffed hours, everything else
  1 staffed day, from when the booking is paid. Needs attention: new and not acknowledged (warning; error once late) and
  open bookings whose visit date has passed. Service tile: "Bookings waiting to be acknowledged" (small print: past target).
  Staff notification is the Dashboard only: there is no staff email mechanism to reuse, so none was invented.
- Privacy: rows carry no email or phone. The landlord's name, business, email and phone open with a purpose window; a new
  purpose `service_fulfilment` ("inventory or repair booking") is prefilled with the booking's reference, so it's one
  click. It needs `inventory.contact`, its reference must be a booking of that record, and its window unlocks only the
  booking's contact routes (never Landlords → contact or a tenant's rent account). Managers can open it although they
  lack `access.open`. The tenant's contact is offered only where the tenant lets the visitor in and while the booking is
  open, behind the same prompt, and writes the tenant's audit log ("Opened your details (inventory or repair booking)").
  Files on a booking (a tenant's repair photos, inventory reports) open only for `inventory.manage` (CLO C4; finance gets
  403 and sees the names only), and a tenant's document writes the tenant's audit log plus an `ops_audit` row on the
  tenancy (subject kind tenant) as well as on the booking (CLO C1): "Opened your repair photo (inventory or repair
  booking)", "Opened your check-in report: <file> (inventory or repair booking)" (the label is the document kind's).
  A landlord's repair report (`repair-<id>`, not a tenant document) is recorded in `ops_audit` only. The `sensitive_access` CHECK is widened on start (Postgres: constraint
  replaced once; SQLite: table rebuilt) and in `db/postgres-schema.sql`.
- Actions: confirm the landlord's slot (landlord emailed) or move it with a reason (landlord emailed; tenant told as the
  booking flow does; history kept in the booking); mark in progress; complete (inventory: `completeInventory` plus an
  optional report file through the documents module, the tenant's notice says "RentWatch has added"; repair:
  `recordRepairVisit`, fixed or a quote); cancel with a reason (`cancelInventory` / `cancelRepair` with `byStaff`: a paid
  booking becomes `refund_requested`, whatever the day, and a two-person `booking_refund` action is raised for the
  `refund` approvers, finance or reviewer). A staff-cancellation refund is always made in full (terms B7; Founder,
  31 Dec 2026) and can't be declined (CLO C3): the two-person check guards the amount and the payment, and "refuse"
  (labelled "Send back to correct" in Approvals, reason required) sets `refund_correcting` with the reason (new
  `onRejected` hook in `ops.onApproved`); the requester or a manager corrects it with a note and asks again
  (`refund/correct`; the amount is always the order's full amount, never typed). On approval: no payment intent
  (simulated) → recorded refunded, landlord emailed; Stripe payment with the `refunds` switch off or not test mode, or
  Stripe not accepting it → `refund_approved` ("approved, not sent"), the landlord is emailed that it is approved and
  will be sent (`svc-refund-approved:`), and it stays in Needs attention (warning) and Finance ("Booking refunds RentWatch
  owes") until `refund/send` (finance or manager, only while it can be sent) sends it with the booking's own idempotency
  key (`order.refundKey`), when the landlord is emailed again ("Refund sent"). Sent back: Needs attention (error) and
  Finance. Older `refund_refused` records are treated as needing correction. A tenancy with a refund still owed can't be
  deleted. The landlord's own cancellations are unchanged (before the day: refunded at once; on the day: fee kept).
  Landlord emails go through the outbox (kind `serviceRequest`, transactional).
  Notes use `staff_notes` with subject `request:<id>`; a conversation can be linked by reference (same landlord only) or
  started from the booking (`support.startWith`: a staff message in the landlord's Help and by email).
- Console: `web/admin/sections/inventory.jsx` (figure tiles, views, list, booking page with the landlord panel first on
  narrow screens, purpose prompt prefilled, tenant access panel, files, history, notes, conversation, forms).
  The landlord's app shows the new payment states (`web/inventory.jsx`, `web/repairs.jsx`): waiting, sent back or
  legacy refused → "a full refund is on its way"; approved, not sent → "the full refund is approved and will be sent".
- Deletion (CLO C2): deleting a tenancy (`tenancy-delete.js`, same transaction) deletes its `service_requests` rows
  (`requests.purgeTenancy`), the staff notes on its bookings (`request:<id>`) and on its tenant (`tenant:<tenancy id>`),
  as privacy s.8 says. The staff audit (`ops_audit`, 6 years) is kept.
- Tests: `test/admin-inventory.test.js` (12 tests: C1/C4 report and photo, C3 send back/correct/send/Stripe failure and
  legacy state, C2 deletion); the P1-13 audit walk covers the 10 new write routes; nav and role expectations updated.
  `npm test`: 548 tests, 544 pass, 4 skipped; `npm run test:pg`: the same after one rerun of a flaky file
  (`test/release.test.js`, unrelated).
- Legal: staff handling bookings, seeing the landlord's contact details for them and the new purpose are not in the
  privacy notice yet; lines for the CLO are in the CTO's report (company records). No legal text was edited.
