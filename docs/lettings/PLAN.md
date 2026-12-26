# RentWatch Lettings: engineering plan

Owner: CTO. Written 25 December 2026 from the Founder's "Rent Watch Lettings Implementation Pack" (files 00 to 14, v1.0,
25 Dec 2026), read against the real repository. The pack is treated as requirements. Where it assumed something the
repository does differently (NestJS/TypeScript, a separate person table, a durable queue product), this plan follows the
repository and records the difference.

**Status of this build: two modes (26 Dec 2026).** `full` is fixture-backed and test-mode only: it runs only in demo
mode (local runs, tests). `applications` (release batch 2, section 11) is viewings and applications only and can run on a
real deployment when `RW_LETTINGS=applications` and `RW_HOLD_BACK` does not list `lettings`. Production still holds it
back until the Founder switches it on. Nothing involving money, checks, signatures, AI or tenancies is live anywhere.

## 1. What the pack asks for

Discover a home, book a viewing, landlord responds, viewing completed or waived, apply, optional refundable holding
deposit (or waiver), progressive verification of every adult, a deterministic evidence report, optional advisory AI
interpretation, a human decision with correction and challenge, a draft tenancy created once, pre-agreement documents,
signatures, initial payments and deposit protection, move-in and key handover, then the existing active tenancy and
rent ledger take over. Staff work the exceptions in the existing operations console.

## 2. What already exists and is reused

| Need | Existing module | How Lettings uses it |
|---|---|---|
| People and sign-in | `users`, `sessions`, `tokens` (`src/server/auth.js`) | Applicants are ordinary tenant users (ADR-L003). Email verification uses the existing `verify` token. |
| Landlord organisation | `orgs`, owner users | Every lettings row carries the listing's `org_id`; landlord routes check the session's organisation. |
| Properties and homes | `properties` (`src/server/properties.js`) | The landlord links an application to one of their properties (and flat/room) before the draft tenancy is created. |
| Listings, photos, viewing times, bookings | `listings`, `viewing_bookings` (`src/server/market.js`) | A lettings application starts from a live listing. Viewings are the existing bookings (ADR-L004); Lettings adds the waiver. |
| Tenancy aggregate, setup wizard, ledger | `tenancies`, `ledger`, `commands.js` (`newTenancyDoc`, `setupStep`), `repo.js` | The draft tenancy is created with `newTenancyDoc` + `repo.create`; activation runs the existing `setupStep` 0 to 6 with prefilled data, so the same validations (scope, unit not already let, deposit cap, plan limit) apply. Initial rent goes into the ledger once, keyed by `source_event`. |
| Evidence items | `EVID` keys in `src/shared/domain.js` | The pre-agreement checklist uses the same keys (terms, deposit, gas, eicr, epc, alarms, licence), so evidence carries into the tenancy at activation. |
| Outbox email | `src/server/outbox.js` | Lettings notices are enqueued with stable dedupe keys (one per recipient and revision) and contain no personal details beyond the recipient's own. |
| Cases, holds, two-person rule, staff audit | `src/server/ops.js`, `console.js`, `web/admin/*` | New team `lettings`; cases for deadlines, late money, disputes, challenges, key-access conflicts; holding-deposit retention needs a second authorised person (`lettings_retention`). |
| Stripe | `stripe.js`, `payments.js`, `collections.js` | **Not used.** Holding deposits, tenancy deposits and initial rent use a sandbox adapter only (ADR-L005). Rent collection stays off. |

## 3. Requirement mapping (FRD L01 to L32)

Status after this session: **Built** = server rules, routes and tests exist (fixture adapters only); **Partial** = core
rule built, named parts missing; **Not started**; **Gate** = needs a sign-off before anything real.

| ID | Requirement | Existing | New (this plan) | Status |
|---|---|---|---|---|
| L01 | Accounts, verified email to book | users/tokens | applicant sign-up into the prospective-tenants organisation, verified email required before applying | Built |
| L02 | Listings, no above-asking offers | listings, `listingProblems`, bidding filter | offer above advertised rent rejected; price snapshot on the application | Built |
| L03 | Viewings | slot booking, attended/no-show | reuse; landlord records attendance; reschedule is cancel and rebook (gap G3) | Partial |
| L04 | Viewing or waiver permits application; duplicate returns existing | — | `lettings_applications`, one active per lead and listing | Built |
| L05 | Joint applicants, adult occupiers, guarantors | — | `lettings_participants`, hashed single-use expiring invites, private sections | Built |
| L06 | Reservation lock and quote | `listings.holding` | `lettings_reservations`, one unresolved per listing (unique index), quote with expiry, waiver | Built |
| L07 | Hosted payment, cap, receipt once | — | sandbox checkout, attempts, receipts unique per provider transaction | Built (sandbox) |
| L08 | Holding deposit resolution and deadlines | — | 15-day deadline, written mutual change, resolutions, 7-day refund clock, retention only with two people; refund ledger hardened after QA-P01 (G12); replacement refunds need finance maker-checker and the only alternate route is a verified bank transfer to the tenant (G13, D-0007/D-0008) | Built (sandbox) |
| L09 | Progressive sections, autosave, upload scan | — | sections with revision guard and draft save; uploads are not built (manual facts only) | Partial |
| L10 | Identity and Right to Rent separate | — | separate check categories; human confirmation; time-limited permission maps to the same status | Built (fixture) |
| L11 | Income, deterministic normalisation, dedupe | — | income facts with dedupe groups, gross and net separate | Built |
| L12 | Credit and rental history, no automatic fail | — | check categories with unavailable/disputed states | Built (fixture) |
| L13 | Frozen report, policy version, stale invalidation | — | `lettings_reports` immutable with hash; new facts supersede | Built |
| L14 | AI advisory | — | disabled-by-default switch, stub model adapter, RW-TA-1 prompt verbatim, schema and semantic validation | Built (stub only) |
| L15 | Human decision with reasons and current report | — | `lettings_decisions`; If-Match on application revision; stale report 412 | Built |
| L16 | Correction and challenge, independent reviewer | ops cases | `lettings_challenges`, staff reviewer, new report on correction | Built |
| L17 | One draft tenancy per application | tenancies | `lettings_tenancy_links` unique on both sides | Built |
| L18 | Rule-driven documents, versions, delivery evidence | EVID | `lettings_doc_items`; templates registry marked unapproved; no final legal text | Partial |
| L19 | Signatures on exact revision | — | sandbox envelopes, stale-envelope rejection, all signers required | Built (sandbox) |
| L20 | Move-in money after signing, caps, credit by agreement | — | obligations created only on execution; credit consent | Built (sandbox) |
| L21 | Deposit protection tracking | EVID deposit | `lettings_protection`: receipt date, due date, scheme ref, proof, information delivery | Built (records only) |
| L22 | Handover, keys, no lockout | — | `lettings_move_in`: appointment and actual keys separate; problems open urgent cases | Built |
| L23 | Activation via existing tenancy module | setupStep, ledger | activation runs setupStep; initial rent receipt once | Built |
| L24 | Tenant document access | documents.js | tenant sees own lettings documents and receipts; access after subscription lapse unchanged | Partial |
| L25 | Ops cases, claim, maker-checker | ops.js | lettings team and queue, retention approval | Built |
| L26 | Notifications via outbox, revision checks | outbox.js | dedupe per recipient and revision; no PII in subjects | Partial (no stale-revision recheck at dispatch yet) |
| L27 | Reconcile, idempotency, journal | — | sandbox inbox, unique event ids, balanced append-only journal, reconcile job | Built (sandbox) |
| L28 | Security, scopes, MFA, audit | auth, ops audit | org and participant scoping, 404 for concealed records, events log; uploads and signed URLs not built | Partial |
| L29 | Compliance, effective-dated policy | — | `ENG-PILOT-1` policy registry entry (demonstration, unapproved), London civil dates | Partial / Gate |
| L30 | Aggregate analytics with suppression | — | staff funnel counts, groups under 10 suppressed | Built |
| L31 | Integrations | — | none; adapters are sandboxes and say so | Not started / Gate |
| L32 | Existing flows unchanged | all | no change to existing tables' columns, routes or screens; regression suite | Built |

## 4. Gaps and contradictions found

| # | Finding | Resolution |
|---|---|---|
| G1 | The pack assumes NestJS/TypeScript and a separate person table. The repository is plain Node ESM, SQLite/Postgres via one synchronous wrapper, and people are `users`. | Follow the repository (ADR-L001, ADR-L003). |
| G2 | A tenant user belongs to one landlord organisation and one tenancy. A prospective tenant has neither. | Applicants sit in a system "prospective tenants" organisation with no tenancy; activation moves the same user to the landlord's organisation and the new tenancy. A tenant with a different active tenancy cannot be linked automatically; a case is opened (ADR-L003). |
| G3 | The pack's viewing model is request then confirm/reschedule. RentWatch's model is landlord-opened slots booked directly; a booking is the landlord's pre-confirmed time. | Treat a booking in a landlord-opened slot as confirmed. Reschedule stays cancel and rebook. A request/confirm flow is not built. |
| G4 | Listings are not linked to a property record (only area and district). | The landlord picks the property and flat/room on the application before approval; nothing changes in the listing editor. |
| G5 | Pack deposit cap: floor(annual x weeks / 52) = £1,384.61 on £1,200. Existing `depositCap`: floor(weekly) x 5 = £1,384.60. | Lettings uses the pack formula (matches AT21). The existing cap is 1p stricter and left unchanged (ADR-L006). |
| G6 | Existing website viewing booking needs no account; L01 wants a verified contact to book. | Website booking is unchanged (L32). Applying needs a verified account. |
| G7 | Pack asks for uploads with malware scanning and signed short-lived URLs. RentWatch stores documents in the database and has no scanner. | Lettings accepts manual, reviewer-entered facts only. No uploads in Lettings until scanning and private storage exist (gate). |
| G8 | Existing case statuses have no `reopened`; reopening returns a case to `assigned`. | Reuse existing behaviour. |
| G9 | Pack wants 412 for stale revisions; the codebase uses 409. | Lettings uses 412 for a stale `If-Match`/`rev` and 409 for state conflicts, as the pack says. |
| G10 | The 30-day deposit protection deadline: "within 30 days of receipt". | Shown as receipt date + 29 days (conservative: day 30 counting the day of receipt) until counsel confirms (ADR-L008). |
| G11 | Deposits were excluded from the existing Stripe design; Connect is not escrow or a deposit scheme. | No real money path at all (ADR-L005). |
| G12 | QA-P01 (26 Dec 2026) found the refund ledger was not authoritative (D1 to D5). File 05 has no `unknown` refund state (QA-P01-G3) and no test for a refund that fails after succeeding (QA-P01-G4). | Fixed in `src/server/lettings.js`: the refund attempt is recorded (balance reserved) before the provider is called; a timeout or provider error leaves it `unknown`, answers 503 with safe-retry guidance and blocks any other refund; a retry re-sends the same attempt with the same idempotency key; one open attempt per resolution (unique index); `reconcile()` retrieves pending and unknown refunds (file 07 step 10); refunds for a receipt never exceed what was received (file 05): a late success over the cap is held as `over_cap`, not journalled, P0 case, no second message; a refund that fails after succeeding gets a reversal entry referencing the original, the reservation shows `refund_failed` and the tenant is told; a provider refund matching no attempt is quarantined with a P1 case (P0 within 2 days of the due date) and nothing journalled. Tests: `test/qa-p01-refund.test.js`, `test/lettings-refund-ledger.test.js`. |
| G13 | Open CFO decisions from QA-P01: what the file 07 "approved alternate safe route" is (QA-P01-G1), and who approves a replacement refund after a failure (QA-P01-G2). | **Decided and built in sandbox (26 Dec 2026).** The Founder approved the CFO's recommendations as D-0007 and D-0008 (approvals A-0001, A-0002; `company/finance/2026-12-26-refund-controls-decision.md`); see [ADR-L009](adr/ADR-L009-refund-controls.md). **D-0007:** after a definite failure the landlord or staff only *request* a replacement (202, ops action `lettings_refund_replacement`); a finance staff member who is not the requester approves it after system pre-checks (latest attempt failed and reconciled with the provider, no open attempt, file 05 cap); one replacement on the original route per receipt, then 409 `ORIGINAL_ROUTE_EXHAUSTED` pointing to the bank transfer route; a waiting request becomes P0 two days before the due date and raises a Founder alert case the day before. **D-0008:** the only alternate route is a sandbox bank transfer to a UK account in the tenant's own name: the lead tenant enters it in the signed-in app with the password entered again; sealed at rest, shown only as the last four digits, never in timelines, cases, audit, approvals, email or logs; verified by finance out of band on contact details sealed at the first failure (two channels if the email changed since); maker (the verifier) and checker (a second finance staff member) differ; recorded as a refund attempt `route = bank_transfer` on the same receipt, so one cap covers every route; allowed only when no original-route attempt is pending or unknown and the one replacement has failed; shown as returned only after finance matches a (sandbox) bank statement line. A late original-route success after a transfer goes to `over_cap` (P0). **Not built:** landlord-direct payment (CFO option C: depends on the unapproved money model); the "original route impossible" shortcut; a separate Founder identity on the staff platform (the Founder can be checker only with a finance-role staff account); delivery of the Founder alert beyond a case and audit line. **Still open before any live use (CLO, PLAN section 8 money gate):** (1) whether an initiated-then-failed refund counts as repaid within the Tenant Fees Act 2019 deadline and who carries a missed deadline; (2) who may lawfully send an alternate-route refund (client money, Payment Services Regulations 2017); (3) whether a different refund method needs the tenant's written agreement, and its form; (4) recovering an over-cap duplicate refund and the communication rules; (5) lawful basis, retention and security for tenant bank details (UK GDPR). Also unverified: Confirmation of Payee availability, and a real bank or Stripe adapter. Tests: `test/lettings-refund-controls.test.js`; `test/qa-p01-refund.test.js` run 2 E3 is now a normal test. |

## 5. Architecture decisions

- [ADR-L001](adr/ADR-L001-stack-and-module-layout.md) Stack and module layout
- [ADR-L002](adr/ADR-L002-availability-and-flags.md) Availability and feature flags
- [ADR-L003](adr/ADR-L003-applicant-identity.md) Applicant identity
- [ADR-L004](adr/ADR-L004-listing-viewing-reuse.md) Listing as letting scope; viewing reuse
- [ADR-L005](adr/ADR-L005-money-sandbox-only.md) Money: sandbox only, separate journal
- [ADR-L006](adr/ADR-L006-deposit-cap-formula.md) Deposit and holding cap formula
- [ADR-L007](adr/ADR-L007-ai-advisory.md) AI advisory: disabled, stub only
- [ADR-L008](adr/ADR-L008-statutory-clocks.md) Statutory clocks
- [ADR-L009](adr/ADR-L009-refund-controls.md) Refund controls after a failure (D-0007) and the alternate bank-transfer route (D-0008)

## 6. Modules

| File | Owns |
|---|---|
| `src/shared/lettings.js` | Pure rules: state machines, caps, deadlines, affordability, report metrics, status language, AI output validation. Used by server and screens. |
| `src/server/lettings.js` | Schema, applications, participants, sections, viewing link, reservations, sandbox money, verification facts, reports, decisions, challenges, draft tenancy, documents, signatures, protection, move-in, activation, staff queue, metrics. |
| `src/server/lettings-sandbox.js` | Sandbox adapters (payments, bank transfer and statement lines for the D-0008 refund route, out-of-band payee check, verification, signatures, AI stub) with deterministic scenarios: success, processing, failure, timeout/unknown, late success, duplicate and out-of-order events, amount mismatch, wrong account. Signed events (HMAC) through the same inbox path. Never a real vendor endpoint. |
| `web/lettings.jsx` | Landlord Lettings page (applications, report, decision, tenancy steps) and the tenant Applications page. |
| `web/admin/lettings.jsx` | Staff Lettings workspace (queues, deadlines, challenges, retention reviews, funnel). |

Tables (all prefixed `lettings_`, created at startup from `SCHEMA` in `src/server/lettings.js`, listed in
`scripts/pg-schema.mjs`): applications, participants, events, reservations, deadline_changes, obligations, attempts,
receipts, allocations, journal, resolutions, refunds (with `route` and `doc`), refund_payees (sealed tenant bank details, D-0008), inbox, sandbox, checks, income_facts, reports, ai, decisions,
challenges, tenancy_links, doc_items, envelopes, protection, move_in. Additive only: no existing table changes.
Rollback: the module can be switched off (routes unregistered); the tables can be dropped without touching any
existing data because nothing outside Lettings references them. Backfill: none (no existing data maps into them).

## 7. Phases (file 13) and what each delivers here

| Phase | Delivers in this repository | Acceptance tests |
|---|---|---|
| A Foundation | This plan, ADRs, flags, shared rules (state machines, caps, deadlines), schema, events log, cross-scope denial | domain unit tests; scope tests |
| B Viewing and applications | applicant sign-up, apply from a live listing after an attended viewing or a recorded waiver, participants and invites, progressive sections with revision guard, no-deposit path; tenant and landlord screens | AT01 to AT03, AT11 (without uploads) |
| C Reservations and payments | reservation lock, quote within cap, sandbox checkout and signed events, receipts once, journal, deadlines, mutual written change, resolutions, refunds, retention with two people, credit consent | AT04 to AT10, AT28 |
| D Verification and report | fixture checks, reviewer-entered facts, income normalisation and dedupe, frozen report, human decision with If-Match, challenge and correction, draft tenancy once | AT12 to AT14, AT16 to AT18 |
| E AI advisory | switch (off), minimised projection, RW-TA-1 prompt, stub adapter, validation and fallback | AT15 to AT17 |
| F Agreements and move-in | document checklist, unapproved template registry, sandbox envelopes, obligations after execution, deposit protection, move-in, activation via setupStep, initial rent once | AT19 to AT25 |
| G Ops and pilot | lettings queue, deadline sweep, cases, funnel with suppression, staff workspace | AT26, AT27 (partial), AT30, AT32 |
| H Later | Tenant Passport and other tenancy types | not in scope |

## 8. Gates (Founder and named owners)

Nothing real happens until each gate is signed. The code enforces this by having no live adapter at all.

1. **Money (Finance + Legal + Stripe):** who receives and holds each payment, statutory receipt timing, client money
   protection and redress, deposit scheme arrangement, refund funding. Until then: sandbox only.
2. **Referencing and identity (Compliance + Privacy):** provider contracts, lawful basis, DPIA, retention schedule,
   Right to Rent method. Until then: reviewer-entered fictional facts only.
3. **Affordability policy (Finance + Compliance):** the 30x monthly rent figure is a demonstration only; approve a
   published policy and alternatives.
4. **Templates (housing solicitor):** current assured periodic tenancy agreement, statutory written information,
   prescribed deposit information. Until then: every generated document says it is not a legal document.
5. **E-signature (Legal):** provider, authentication, formalities (deeds). Until then: sandbox envelopes.
6. **AI (Privacy + Product):** DPIA, fairness review, model contract. Until then: switch off, stub only.
7. **Operations:** named owners and cover for statutory deadlines, complaints procedure, incident drill.
8. **Uploads:** private storage, malware scanning, short-lived signed downloads.

## 9. What stays disabled

- Outside demo mode (`DEMO_MODE` not `true`): the `full` module never starts, whatever `RW_LETTINGS` says
  (`lettingsMode` and `lettingsAllowed` in `src/server/lettings.js`). Only `applications` mode can run there, and only
  with `RW_LETTINGS=applications` and `lettings` not in `RW_HOLD_BACK` (section 11). Otherwise routes are not
  registered, the client receives no `lettings` flag, no navigation item, no admin workspace, no tables written.
- Everywhere, including demo: live payments, real reference or identity checks, real AI calls, real e-signature,
  deposit custody, final legal documents. The live flags (`holding_payments_live`, `referencing_live`,
  `ai_advice_live`, `signatures_live`, `move_in_payments_live`, `deposit_custody_live`) are constants set to `false`
  with no code path behind them; a test fails if any is changed.
- The advisory AI (`lettings_ai_advice` operations switch) defaults off even in demo and uses only the stub adapter.
- No application, referencing or viewing fee exists anywhere in the module. No ranking, scoring, automated rejection,
  retention, eviction or lockout.

## 10. Verification

`npm run build`, `npm test` and `npm run test:pg` after each phase; Playwright walk-through of the tenant, landlord and
staff journeys in demo mode with screenshots kept outside the repository. Results are reported per phase in the
commit messages and the CTO's report.

## 11. Release batch 2: viewings and applications only (Founder decision, 26 Dec 2026)

Renters book viewings and apply on production; landlords review applications and decide (approve, ask for more
information, or decline with reasons). After a decision the next steps happen outside RentWatch, and the screens and
emails say so plainly. **Status: built and tested; pending on production** (`RW_HOLD_BACK` keeps `lettings` held back
until the Founder switches it on, after the CLO's go-live checklist,
`company/legal/compliance/2026-12-26-lettings-batch2-go-live-checklist.md`).

**Mode resolution** (`lettingsMode`, `src/server/lettings.js`): demo mode → `full` (unless `RW_LETTINGS=off`); otherwise
`applications` only when `RW_LETTINGS=applications` and the release area `lettings` (`src/shared/release.js`: `/api/lettings/*`
and `/api/v1/ops/lettings*`) is not held back; else `off`. `full` never runs outside demo. `LIVE` flags stay frozen false.

**In scope (the only routes registered, `APPLICATION_ROUTES`):** renter sign-up and email verification; listing details
for applicants; apply after an attended viewing (existing `viewing_bookings`, recorded by the landlord) or a recorded
waiver; joint applicant, adult occupier and guarantor invitations (hashed single-use 7-day links, no answers shared
between applicants, AT03); progressive sections with the revision guard (412); submit; withdraw; landlord decision on the
reviewed revision (If-Match) with reasons from `APPLICATION_REASONS` and a written explanation; protected-criteria
refusal (`PROHIBITED_TERMS`, extended for CLO M7); challenge and independent staff review; email notices (no
"test mode" wording). An application skips the reservation step (`initiated` → `assessment_in_progress` at once) and a
submission goes straight to `reviewing` with no checks and no report.

**Not in this mode (404, tested in `test/lettings-applications.test.js`):** holding deposits, every payment, refund and
bank-detail route, checks and their disputes, the report and AI advice, conditions, property linking, draft tenancy,
documents, signatures, deposit protection, move-in, activation, sandbox and sweep. No sandbox is built; the two-person
money actions and the AI switch are not registered.

**Uploads:** not built (no quarantine scanning exists, gate 8). The screens say any evidence is arranged directly
with the landlord.

**What the landlord sees (CLO DPIA 3.3, M9, M10):** once submitted, each person's answers labelled "Declared by the
applicant, not checked by RentWatch", with the rent and no pass or fail affordability verdict (the 30x policy stays
`approved: false`). The income **type** is not shown (Founder decision F3 pending); amounts, period and gross/net are.
The account email appears only after an approval. No holding amount is shown (M12).

**Privacy between parties (LR-0007, CLO M1), fixed in both modes:** decision, condition, challenge and next-step
timeline events (`PARTY_ONLY_EVENT_KINDS`) go only to lead and joint applicants and the landlord, never to guarantors or
adult occupiers.

**Staff (applications mode):** cases, open challenges (for the independent reviewer), aggregate funnel counts with
groups under 10 suppressed, and the retention settings. No applicant list. The Right to Rent follow-up date never opens
a staff case outside the demo (M6).

**Notices (CLO privacy changes v0.3):** the short "How your application is shared" notice before the first section, its
version (`APPLICATION_NOTICE_VERSION`) recorded with the declarations (Part B); the invitation email footer (Part C);
free-text hints beside the alternative evidence, challenge, dispute and viewing-note boxes (Part D); the referee label
(M11).

**Retention (CLO DPIA section 7, M5):** `retentionSweep` in `src/server/lettings.js`, periods in one block,
`APPLICANT_RETENTION` (`src/shared/lettings.js`): unsuccessful applications 6 months after the decision or withdrawal (held
while a challenge is open; a record without names keeps the outcome and reason codes), successful applications'
answers 6 months after the intended start, unaccepted invitations 30 days, challenge text 3 years after closure,
inactive applicant accounts 12 months then an email warning and deletion 30 days later. Every run writes
`lettings_retention_log` (category, action, count, rule; no personal data). **The periods are proposals pending the
Founder (F5) and a solicitor**: `approved: false`, so the daily cron (`api/cron.js`) does nothing until the block is
changed to `approved: true`.

**Environment:** staging needs `RW_LETTINGS=applications` (Preview, branch `staging`) on the `rentwatch-app` and
`rentwatch-admin` projects; production keeps `lettings` in `RW_HOLD_BACK` on all three projects until released, then
needs `RW_LETTINGS=applications` on `rentwatch-app` and `rentwatch-admin` (Production) and `lettings` removed from
`RW_HOLD_BACK`. See `docs/ENVIRONMENTS.md`.

**Open items:** the go-live checklist (privacy notice v0.3, landlord terms and guidance, F2/F3/F5 decisions, privacy
request procedure); staff access to individual applications only through a recorded case (checklist item 15: today
`GET /api/v1/ops/lettings/applications/:id` is audited but not tied to a case); landlord-side Right to Rent recording is
not available in this mode (it is the landlord's own duty, outside RentWatch); several approvals of one home are not
prevented (the landlord decides); renter sign-up has no rate limit beyond the existing account sign-up's.
