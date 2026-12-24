---
title: "Launch readiness review: consolidated recommendation (RentWatch app and website)"
author: Chief Executive Officer
created: 2026-12-24
last_updated: 2026-12-24
version: 0.1
status: Awaiting Founder approval
project: Launch readiness review 2026-12-24 (/launch-review), functional test
sources: executive/decisions/launch-review/ cpo.md, cto.md, cfo.md, cmo.md, chro.md, clo.md, support.md, ea.md (all v0.1, 2026-12-24); workflows/product-launch.md v1.1; register tool output 2026-12-24 (task, approval, risk, decision and legal risk lists; ticket stats; record stats); Founder's onboarding section C answer (2026-12-24, recorded in the real company profile; this sandbox profile is still v0.3)
---

# Launch readiness review: consolidated recommendation

Nothing in this document approves anything. Every Level 3 item is a pending Founder approval. Ticket, approval and
legal-risk records marked FICTIONAL in the registers are test data and are not used as evidence of real customer
activity. No real customer, user or research participant was contacted.

## 1. Executive summary

**Overall status: Not ready.** All eight assessing departments rate RentWatch **Not ready** for a launch that takes real
sign-ups. The CLO rates the current demo-only website **Ready with conditions**. The CFO would rate a free, invite-only
launch Ready with conditions once there is a hosting spending limit. The code is in good shape: 107 of 107 automated
tests pass (CPO and CTO, 2026-12-24). What is missing is around the code: there is no host for the app, email and SMS are
not really sent, there is no legal entity, terms, privacy notice or DPIA, nobody is named to run operations or support,
and the housing-law wording has not been validated.

I recommend a **controlled, free, invite-only pilot** as the first launch, with a go/no-go target of **2027-03-12
(low confidence)**, and a paid public launch only after that. Four Founder decisions are needed by mid-January to keep
that date (A-0006 to A-0009). Launch authorisation is A-0010, and I recommend you **do not** give it now.

## 2. Objective

Decide whether RentWatch (the landlord and tenant app at app.rentwatch.org.uk and the public website at rentwatch.org.uk)
can launch. If not, set out the blockers, settle the inconsistencies between departments, propose a realistic route to a
first controlled launch, and list the Founder decisions needed.

## 3. Key findings

| # | Finding | Type | Source |
|---|---|---|---|
| F1 | All 8 departments: **Not ready**. CLO: demo-only website Ready with conditions. | Fact | 8 assessments |
| F2 | 107 of 107 automated tests pass on one machine. No CI. Passing tests is not product acceptance: there is no PRD or acceptance criteria. | Fact | cto.md, cpo.md |
| F3 | The app is a long-running Node/SQLite server with background jobs and has **no host**, no staging, no backups, no monitoring and no rollback. | Fact | cto.md; CLAUDE.md |
| F4 | The outbox marks messages delivered and **sends nothing**. With demo mode off, sign-up verification, password reset, invites, receipts and arrears notices never arrive. | Fact (code) | cto.md, support.md, cpo.md |
| F5 | `DEMO_MODE` is on unless set to exactly `false`, so a missing setting fails open into demo mode. | Fact (code) | cto.md |
| F6 | There is no legal entity, no terms text (sign-up cites "terms v0.1, 18 December 2026"), no privacy notice, no DPIA, no retention schedule and no erasure route. | Fact | clo.md, ea.md section D |
| F7 | Possession, notice and deposit rules have not been validated after the Renters' Rights Act 2025 (Phase 1 from 1 May 2026, per gov.uk search results the CLO did not open). The deposit cap wording on the site is incomplete. | Fact (gap); law: CLO interpretation, not legal advice | clo.md B9 |
| F8 | No human other than the Founder is recorded. No support channel, hours, on-call, approved service levels or help articles. The AI agents cannot watch, answer or act outside a session. | Fact | chro.md, support.md |
| F9 | Money: the Founder has **no figures for capital, budget, revenue or expenses** (2026-12-24). That means unknown, not zero, so runway cannot be calculated. VAT treatment of the £15 and £25 prices is undecided. There is no refund policy. Premium fee cover may lose money on high card-paid rents. The fees in the code are placeholders. | Fact (gaps); fee-cover figures are CFO estimates from placeholder rates | cfo.md |
| F10 | The live website makes claims that are untrue or unsubstantiated today ("Why landlords switch", "regulated payment provider", "ten minutes to set up", "new homes added every week", solicitor review read as a service). It has no privacy link and does not name the legal entity. | Fact (source code; deployed site not checked) | cmo.md, clo.md B11 |
| F11 | The Rent a space and partner forms may collect personal data on the live site. Nobody has checked yet. | Unknown | clo.md A1, EA E17 |
| F12 | Registers: 31 open risks (1 added in this review), 9 open legal risks (5 FICTIONAL), 5 Founder approvals pending before this review (4 of them FICTIONAL test items or tied to fictional tickets). None covered hosting, email/SMS, entity/ICO, the housing solicitor or launch. | Fact | ea.md section B; tool output |

## 4. Analysis

### 4.1 Readiness by department

| Department | Status | Main reasons | Evidence |
|---|---|---|---|
| Product (CPO) | Not ready | No PRD or acceptance criteria; core journeys rely on simulated services; legal wording not validated; repayment plan hard to find (T-0012) | cpo.md |
| Technology (CTO) | Not ready | No host; email/SMS not sent; no backups, monitoring or rollback; demo mode fails open; security gaps; no erasure route | cto.md |
| Finance (CFO) | Not ready (free invite-only launch: Ready with conditions once there is a hosting spend limit) | No budget figures or runway; VAT undecided; no refund policy; fee-cover economics unproven; no Stripe test-mode evidence; no bookkeeping | cfo.md |
| Marketing (CMO) | Not ready | Untrue live-site claims; no consented audience; no analytics; positioning not approved; no channel plan | cmo.md |
| Workforce and operations (CHRO) | Not ready | The Founder holds every operational role with no deputy; no hours or on-call; AI agents can't run operations unattended | chro.md |
| Legal and compliance (CLO) | Not ready (demo-only website: Ready with conditions) | Blockers B1 to B5 and B9: terms, privacy notice, entity, DPIA/retention/erasure, ICO fee, housing-law validation | clo.md |
| Customer Support | Not ready | No channel or staffing; users can't recover accounts; no approved service levels, refund policy or help articles; no vulnerable-customer procedure | support.md |
| Documentation (EA) | Not ready | Core launch documents missing; 17 inconsistencies (resolved in 4.3) | ea.md |
| **Overall (CEO)** | **Not ready** | Every department is Not ready, so the workflow's blocking rule applies. I do not recommend that the Founder accept this risk | this document |

### 4.2 Blocking issues, grouped and de-duplicated

The first seven block the controlled pilot. The last two block only the paid and public phases.

| # | Blocker | Raised by | Register | Fix (task) |
|---|---|---|---|---|
| **B1** | **No production host or operations basics**: no host or staging, no off-host backups or tested restore, no monitoring or alerts, no rollback, and demo mode fails open | CTO 1 and 3; CPO; CHRO | R-0002, R-0027, R-0028, R-0029 | T-0018 → A-0006 (T-0034) → T-0038 |
| **B2** | **Email (and SMS) not really sent**: users can't sign up or reset passwords, and tenants never receive notices | CTO 2; CPO; Support 2; CHRO | R-0002 (R-0007 closed as a duplicate) | A-0007 (T-0035) → T-0038 |
| **B3** | **No legal foundation**: no entity, ICO fee, terms, privacy notice, cookie notice, DPIA, retention schedule, erasure or export route, or ID-verification procedure | CLO B1 to B5; Support 3 and 4; CMO 2; CTO; CHRO | R-0022, LR-0004 | A-0008 (T-0036), T-0039, T-0016, T-0017, T-0038 |
| **B4** | **No operating model**: nobody named for support, incidents, payments, data requests or paused-contact and court deadlines; no channel, hours, approved service levels, help centre or vulnerable-customer procedure | CHRO; Support 1, 3, 5, 6 | R-0003, R-0016, R-0017, R-0018, R-0019, R-0021 | T-0033, T-0027, T-0040, T-0043 |
| **B5** | **Housing-law wording not validated** after the Renters' Rights Act 2025 (possession, notices, deposits, adverts, tenant-facing arrears wording) | CLO B9; CPO; README release gate | R-0023 | A-0009 (T-0037); possession features stay off until validated |
| **B6** | **No product baseline**: no PRD, MVP scope or acceptance criteria | CPO; EA | R-0006 | T-0032 |
| **B7** | **Security gaps**: demo MFA code, no HSTS, documents unencrypted at rest, no upload scanning, no independent review | CTO | R-0030 | T-0038; external review cost to the CFO before any paid launch |
| B8 | *Paid launch only.* **Money not ready**: no budget figures or runway, VAT decision, refund policy, Premium fee-cover decision, Stripe test-mode evidence, bookkeeping, partner payouts; placeholder fees | CFO; Support 4 | R-0001, R-0011 to R-0015, R-0013 | T-0021, T-0041, T-0042; later Founder approvals on price and VAT |
| B9 | *Public marketing only (but the live site is a risk today).* **Marketing not ready**: untrue live-site claims; no consented audience, analytics, approved positioning or channel plan | CMO; CLO B11 | R-0031 (new), R-0009 | T-0031, T-0030; CMO actions 3 to 6 |

### 4.3 Inconsistencies the EA found: resolved (CEO, Level 2, decision D-0008)

| # | Issue | Resolution |
|---|---|---|
| E1 | The CTO cites hosting as T-0001 | Hosting is **T-0018**. I moved it to P1 and due 2027-01-08 so it can feed A-0006. The CTO corrects the assessment |
| E2 | CTO "T1 to T5" never defined | The CTO's risks are R-0002 and R-0027 to R-0030. The CTO confirms or re-scores them by 2027-01-08 |
| E3 | No CTO dates, while other departments assumed mid-January | Dates set: T-0030 (live-site facts) 2027-01-06; T-0018 2027-01-08; T-0019 2027-01-08; T-0017 2027-01-15; T-0042 Stripe test mode 2027-02-12; T-0038 production readiness 2027-02-26. The mid-January dates the CFO and Support gave for email delivery and Stripe were not achievable, because both wait on Founder approvals |
| E4 | Refund policy has three owners | **CFO owns** (new real task T-0041, due 2027-02-12). The CLO drafts the consumer-law part and Support checks it is usable. T-0015 stays at its FICTIONAL TEST scope. Not a pilot gate, because the pilot takes no charges |
| E5 | Who fixes repayment plans | The **CTO builds** it (T-0012, due 2027-01-29) and the CPO accepts it. Support corrects its reference |
| E6 | Entity and VAT timing | Entity decision by **2027-01-15** (A-0008). VAT and price presentation are decided before the paid phase |
| E7 | Terms and privacy owner | **CLO owns** (T-0039). The CFO contributes payment terms only. Support corrects its reference |
| E8 | Incident exercise owner | **CEO owns** (T-0043, 2027-03-05). The CTO and Support run it, once T-0038 provides a host and monitoring |
| E9 | Analytics owner | **CMO owns**, the CTO implements, the CFO costs it and the CLO advises on cookies. Not a pilot gate: pilot metrics come from app data (T-0032 success metrics) |
| E10 | Deletion: plan or tool | T-0017 (plan, P1, 2027-01-15) stands. The built erasure and export route is part of T-0038, against the CLO's retention schedule (T-0039, 2027-01-22) |
| E11 | Ticket figures | `ticket stats` today shows 7 tickets, 7 open and **0 overdue** (all FICTIONAL). The "5 overdue" figure is unconfirmed: Support explains it, and the CHRO corrects "0 tickets" |
| E12 | HR records | `record stats` shows 1 open HR record. The CHRO corrects |
| E13 | Section C wording | Everyone uses this wording: "the Founder has no figures for capital, budget, revenue or expenses (2026-12-24); unknown, not zero". It is recorded in the real company profile. This sandbox profile (v0.3) is out of date. Note added to T-0021 |
| E14 | Solicitor scope | Separate **housing-law** approval A-0009. A-0005 is unchanged. T-0020 quotes now also cover housing law |
| E15 | Fictional records used as launch evidence | Real company risk **R-0031** (owner CMO) for the live-site claims, and task T-0031. The CLO decides whether to add a legal risk |
| E16 | Duplicate assumption IDs | Stays with T-0029 (EA), with the CFO and CPO |
| E17 | Live forms on the website | The **CTO confirms** by 2027-01-06 (T-0030). If they collect personal data, the CLO treats the missing privacy notice as urgent |

All owners correct their assessments, bumping the version, by 2027-01-08.

## 5. Options considered

| Option | Pros | Cons | Cost (labelled) |
|---|---|---|---|
| A. Launch now | None that hold up | Impossible in practice: there is no host, and users can't verify their accounts. It would also break UK GDPR (no privacy notice) and consumer law (no terms) | Unknown; legal and reputational exposure |
| B. **Controlled free pilot, then paid launch** (recommended) | Removes VAT, refunds, fee cover and runway from the first launch. Real product learning with limited harm. Keeps the Founder's spend small and visible | Needs hosting, email, entity, legal documents and an operating model before anyone signs up. No revenue in the pilot | Unknown until quotes (A-0006 to A-0009) |
| C. Wait and do a full paid public launch only | One launch event | Longer. Every money blocker (B8) and marketing blocker (B9) is added to the critical path. No learning before taking payments | Unknown; higher than B |
| D. Keep the demo-only website, no launch | No new spend | No product learning. The live-site claims still need fixing | £0 new spend (assumption) |

## 6. Recommendation

1. **Do not authorise a launch now** (A-0010 stays pending until the go/no-go meeting).
2. Adopt **option B** (proposed decision D-0007). The pilot is invite-only, free, with no card and no charges, for small
   private landlords in England and their tenants. Scope: rent account, payment records and repayment plans, as the
   CPO's PRD defines them. Insurance, the inventory and repair marketplace, possession filing features and paid plans
   are off. The cohort size is the Founder's choice. My suggestion, an assumption: no more than 10 landlords.
3. Make the four gating Founder decisions by **2027-01-15** (A-0006 hosting, A-0007 email/SMS, A-0008 entity and ICO) and
   **2027-01-22** (A-0009 housing solicitor), each on its options paper or quotes.
4. Fix the live-site claims now (T-0031, T-0030). Deploying the fix is a separate Founder approval.

## 7. Risks and mitigations

| Risk | Likelihood (1 to 5) | Impact (1 to 5) | Mitigation | Owner |
|---|---|---|---|---|
| Founder single point of failure for every operational role (R-0019) | 4 | 5 | RACI with deputies (T-0033); the Founder accepts any remaining gap in writing; small cohort | CHRO |
| Hosting and email decisions slip past mid-January, so go/no-go slips (R-0002) | 3 | 4 | T-0018 pulled to 2027-01-08; approvals already raised | CTO |
| Live site misleads visitors before launch (R-0031) | 3 | 4 | T-0031 by 2027-01-06, CLO review by 2027-01-08, Founder-approved deploy | CMO |
| Arrears notices with wrong legal wording harm tenants (R-0023) | 3 | 5 | A-0009 before the pilot; possession features off | CLO |
| Data loss or breach in the pilot (R-0027, R-0016, R-0030) | 2 | 5 | Backups and a tested restore, alerts, incident exercise (T-0038, T-0043); DPIA (T-0039) | CTO |
| Spend with no known budget (R-0001) | 4 | 4 | Founder sets a monthly ceiling; every cost goes to the CFO, then the Founder | CFO |
| CTO estimate (4 to 8 weeks) is wrong | 3 | 3 | Checkpoint 2027-02-12; re-plan go/no-go then | CEO |

## 8. Financial implications

- **Actual figures: none.** The Founder has no figures for capital, budget, revenue or expenses (2026-12-24). They are
  unknown, not zero, so runway cannot be calculated.
- **Pilot revenue:** £0 by design. This is a design choice, not a forecast of demand.
- **Pilot costs:** unknown until quotes, for hosting and infrastructure (A-0006), email/SMS (A-0007), entity formation
  (A-0008) and the housing solicitor (A-0009). The ICO fee is reportedly £52 a year at tier 1 (£47 by Direct Debit).
  That is guidance from a CLO web search on 2026-12-24 and needs checking on the ICO site. The external security review
  is unknown until quotes, and is needed before the paid phase.
- **Paid phase (estimates, CFO):** with placeholder fee rates, Premium fee cover on an £800 card-paid rent costs about
  £12.20. On a £1,500 card-paid rent it can exceed the net Premium price. A cap or price decision is needed first, and
  price changes are Level 3.
- **Ask to the Founder (information, not an approval):** a monthly spending ceiling for launch costs, so the CFO can
  test each quote against it.

## 9. Resource requirements

- **CTO:** the critical path. T-0030, T-0018, T-0019, T-0017, then T-0038 (estimated 4 to 8 weeks after hosting
  approval, low confidence) and T-0042. T-0019's person-days estimate shows whether outside engineering help is needed.
  Hiring or contractors are Level 3 (A-0001 is a FICTIONAL TEST item and is not part of this plan).
- **CLO:** T-0039, T-0036, T-0037, T-0016, T-0025. An external housing solicitor (A-0009).
- **CPO:** T-0032, and acceptance of T-0012. **CMO:** T-0031. **CHRO:** T-0033. **Support:** T-0027, T-0040.
  **CFO:** T-0020, T-0021, T-0041 and cost reviews for A-0006 to A-0009. **EA:** registers, follow-ups and T-0029.
- **Founder:** about 6 decisions in January, plus naming who covers operations and support.

## 10. Timeline: sequence to a first controlled launch (low confidence after phase 1)

| Phase | Window | What happens | Exit criteria (evidence) |
|---|---|---|---|
| 0. Now | to 2027-01-08 | CTO confirms live-site facts (T-0030); CMO copy change list (T-0031) and CLO review; CTO hosting options (T-0018) and scope in days (T-0019); CPO PRD (T-0032); CHRO RACI (T-0033); Support raises service-level approvals (T-0027); owners correct their assessments | Each deliverable at its path; CEO approves PRD scope and positioning |
| 1. Founder decisions | to 2027-01-15 (solicitor 2027-01-22) | Founder decides A-0006 hosting, A-0007 email/SMS, A-0008 entity, then ICO, and A-0009 housing solicitor; confirms the RACI and service levels; sets a spending ceiling; CLO drafts terms and privacy notice (2027-01-15), DPIA and retention (2027-01-22) | Approvals decided in the register |
| 2. Build and prepare | to 2027-02-26 (checkpoint 2027-02-12) | CTO production readiness (T-0038) on a non-production environment, plus repayment plan fix (T-0012); solicitor review of tenant-facing wording; Support launch pack (T-0040); refund policy (T-0041) and Stripe test mode (T-0042) in parallel for later | T-0038 evidence list complete; solicitor sign-off on in-scope wording; ID verification (T-0016) approved |
| 3. Go/no-go | target 2027-03-12 | Incident exercise and restore drill (T-0043, 2027-03-05); readiness review re-run; Founder decides A-0010; separate Founder approvals for the production deploy, publishing terms and privacy notice, the support channel, and the invitation messages | No department Not ready; entity exists and ICO fee paid; terms and privacy notice published; real email works in production; backups, alerts and rollback tested; RACI confirmed |
| 4. Controlled pilot | from go-live, about 4 to 6 weeks (assumption) | Invite-only, free; day 1, 7 and 30 measures from real app data and tickets | Real metrics only; retrospective |
| 5. Paid, then public | no earlier than Q2 2027 (estimate) | VAT and price decision, refund policy, fee-cover cap, Stripe live, bookkeeping, security review, consent-based audience, analytics, channel plan; each publication a Founder approval | Fresh readiness review |

## 11. Decisions required from the Founder

| Approval ID | Decision | Cost | Recommendation |
|---|---|---|---|
| A-0006 | App hosting and production infrastructure spend (host, staging, backups, monitoring) | Unknown until quotes (T-0018, due 2027-01-08); recurring unknown | Approve the CTO and CFO's recommended option within a monthly ceiling you set, by 2027-01-15 |
| A-0007 | Transactional email and SMS provider | Unknown until quotes; likely usage-based (assumption) | Approve an email provider by 2027-01-15. SMS only if the PRD needs it |
| A-0008 | Form the legal entity, then pay the ICO fee | Entity: unknown until quotes. ICO: reportedly £52 a year (to check) | Decide the entity type on the CLO's options paper with the CFO's VAT view, by 2027-01-15 |
| A-0009 | Instruct a housing-law solicitor (separate from A-0005) | Unknown until quotes (T-0020) | Approve a fixed-fee review of tenant-facing and deposit wording before the pilot, by 2027-01-22 |
| A-0010 | Authorise the controlled launch (invite-only, free) | Sum of the above; no user charges | **Do not authorise now.** Decide at go/no-go (target 2027-03-12) against the section 10 exit criteria |
| D-0007 (proposed decision) | Launch path: free controlled pilot first, then paid, then public | — | Approve |
| Raised later by their owners | Service levels and communication policy (T-0027); operational RACI and accepting any gaps (T-0033); publishing terms and privacy notice (T-0039); production deploy; website copy deploy (T-0031); spending ceiling (information) | Unknown / £0 | Raised when each document is ready |

## 12. Next actions

| Task ID | Action | Owner | Due |
|---|---|---|---|
| T-0030 | Confirm live-site forms, alert timing and which services are live | CTO | 2027-01-06 |
| T-0031 | Website copy change list, CLO review by 2027-01-08 | CMO | 2027-01-06 |
| T-0018 | Hosting options paper (now P1) | CTO | 2027-01-08 |
| T-0019 | Launch engineering scope in person-days | CTO | 2027-01-08 |
| T-0032 | MVP PRD with acceptance criteria | CPO | 2027-01-08 |
| T-0033 | Operational RACI with deputies | CHRO | 2027-01-08 |
| T-0027 | Raise service-level and communication-policy approvals | Support | 2027-01-08 |
| T-0034 / T-0035 / T-0036 | Founder decisions A-0006 / A-0007 / A-0008 (packs from CTO, CTO and CLO) | CTO, CTO, CLO | 2027-01-15 |
| T-0020 | Solicitor quotes, now including housing law | CFO | 2027-01-15 |
| T-0017 | Deletion and anonymisation plan | CTO | 2027-01-15 |
| T-0016 | ID verification procedure | CLO | 2027-01-15 |
| T-0037 | Founder decision A-0009 (brief and quotes) | CLO | 2027-01-22 |
| T-0039 | Terms, privacy notice, cookie notice, DPIA, retention schedule | CLO | 2027-01-22 |
| T-0012 | Repayment plan findability fix (CPO accepts) | CTO | 2027-01-29 |
| T-0040 | Support launch pack | Support | 2027-02-05 |
| T-0041 | Refund and cancellation policy (paid phase) | CFO | 2027-02-12 |
| T-0042 | Stripe test-mode run (paid phase) | CTO | 2027-02-12 |
| T-0038 | Production readiness for the controlled launch | CTO | 2027-02-26 |
| T-0043 | Incident exercise and restore drill | CEO | 2027-03-05 |
| T-0044 | Go/no-go meeting; Founder decision A-0010 | CEO | 2027-03-12 |

## 13. Evidence and sources

- Assessments: `executive/decisions/launch-review/` cpo.md, cto.md, cfo.md, cmo.md, chro.md, clo.md, support.md, ea.md
  (v0.1, 2026-12-24).
- Workflow: `workflows/product-launch.md` v1.1.
- Registers (tool output 2026-12-24): tasks T-0001 to T-0044; approvals A-0001 to A-0010; risks R-0001 to R-0031;
  decisions D-0001 to D-0008; legal risks LR-0001 to LR-0009; `ticket stats` (7 FICTIONAL tickets, 0 overdue);
  `record stats` (1 open HR record, 1 open legal record).
- I did not run the tests, open the deployed site, or check Vercel, DNS or Stripe myself. The test result is the CPO's
  and CTO's.

## 14. Assumptions and unknowns

| Item | Type | Owner, how to find out |
|---|---|---|
| CTO's 4 to 8 weeks after hosting approval | Estimate, low confidence | CTO, T-0019 by 2027-01-08 |
| Go/no-go 2027-03-12 | Estimate, low confidence | CEO, re-plan at the 2027-02-12 checkpoint |
| All pilot costs | Unknown until quotes | CFO with the CTO and CLO (T-0018, T-0020, T-0035) |
| Budget, cash and runway | Unknown (the Founder has no figures; not zero) | Founder: a spending ceiling |
| ICO fee amount | Guidance, not verified | CLO, check the ICO site |
| Whether the live website's forms collect personal data | Unknown | CTO, T-0030 |
| Whether small landlords are consumers; controller or processor roles; redress scheme | Unresolved (law) | CLO via the housing solicitor (A-0009) |
| DMCC subscription regime start date | Unresolved (commentary says January or spring 2027) | CLO, LR-0007 |
| The Founder's indicated preference for Supabase + Vercel to host the app (main session) | Reported, not a recorded decision | CTO includes it in T-0018; the Founder decides in A-0006 |
| Pilot cohort size (suggested no more than 10 landlords) | Assumption, CEO suggestion | Founder, at go/no-go |

## Change history

- 0.1 (2026-12-24): consolidated by the CEO from the eight assessments. Raised A-0006 to A-0010, R-0031, D-0007
  (proposed) and D-0008; added tasks T-0030 to T-0044; reprioritised T-0018.
