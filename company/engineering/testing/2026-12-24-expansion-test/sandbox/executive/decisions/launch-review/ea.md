---
title: "Launch readiness assessment: Documentation and outstanding actions (EA)"
author: Executive Assistant
created: 2026-12-24
last_updated: 2026-12-24
version: 0.1
status: Under review
project: Launch readiness review (/launch-review), functional test
sources: executive/decisions/launch-review/ cpo.md, cto.md, cfo.md, cmo.md, chro.md, clo.md, support.md (all v0.1, read 2026-12-24); templates/launch-readiness.md; workflows/product-launch.md; register tool output 2026-12-24 (task list, approval list, legalrisk list, risk list, decision list, ticket stats, record stats, contract list); folder inventory of company/ (2026-12-24); company-profile.md v0.3; shared-knowledge/assumptions-register.md
---

# Launch readiness assessment: Documentation and outstanding actions, RentWatch app and website

Register figures are taken from the register tool on 2026-12-24. Several tasks, tickets, approvals and legal risks are
**FICTIONAL TEST** records, and are labelled that way in the registers. No customer, employee or legal-matter details
appear here (aggregates only). Nothing in this document approves anything.

| Field | Answer |
|---|---|
| Readiness status | **Not ready.** All 7 departmental assessments exist and all 7 say **Not ready** (the CLO adds: Ready with conditions for the demo-only pilot website). The launch's core documents are missing: PRD, terms, privacy notice, refund policy, DPIA, hosting and launch plan, budget. There are 5 pending Founder approvals and 9 open legal risks. |
| Supporting evidence | Section A (template check), section B (registers), section D (missing documents). Register snapshot 2026-12-24: 29 open tasks, 5 pending approvals, 9 open legal risks, 26 open risks (21 of them registered today from the assessments), 2 proposed decisions. |
| Outstanding issues | Section D (missing documents) and section E (inconsistencies between assessments). The top three: the CTO cites hosting as T-0001, which is really the CMO's copy task (hosting is T-0018); CTO dates are not set while three departments give the CTO mid-January deadlines; the refund policy has three different owners. |
| Identified risks | Registered today: R-0006, R-0008, R-0009, R-0011 to R-0019, R-0021 to R-0025, R-0027 to R-0030 (section C). Already registered: R-0001 to R-0005, LR-0001 to LR-0009. |
| Recommended actions | Section F. |
| Responsible owner | EA (register upkeep, follow-ups, this document); the CEO (resolve inconsistencies, consolidate); owners as named in section F. |
| Target completion date | EA follow-ups by 2026-12-29 (one working day after the Christmas break; overdue P1 tasks the same day); owner corrections to assessments by 2027-01-08, before the Founder decisions that three assessments target for that date. |

## A. Do the assessments exist and follow the template?

Template fields: status, evidence, issues, risks, actions, owner, date.

| Dept | File | Status given | All 7 fields | Gaps |
|---|---|---|---|---|
| CPO | cpo.md | Not ready | Yes | Risks were proposed but not registered (now R-0006 to R-0009; R-0007 closed as a duplicate of R-0002). The date depends on CTO dates that are "not yet set". |
| CTO | cto.md | Not ready | Partly | **Target date "Not set"** (gives an estimate of 4 to 8 weeks after hosting approval, low confidence). Issues and actions say "See below". Risks field asks the EA to add "T1 to T5 below", but **no T1 to T5 are defined**. The EA derived risks from the top issues (section C), and the CTO should confirm them. No change history. |
| CFO | cfo.md | Not ready | Yes | Dates are proposed for the CEO to confirm. No change history. |
| CMO | cmo.md | Not ready | Yes | Issues and actions are in the body. **No company risks proposed**: they're deferred to action 6 (2027-01-15). The identified risks are LR-0005 and LR-0006, which are FICTIONAL test records. |
| CHRO | chro.md | Not ready | Yes | Uses outdated register figures (section E, items 11 and 12). |
| CLO | clo.md | Not ready (pilot site: Ready with conditions) | Yes | Actions are in section C of the document. The date is "Drafts by 2027-01-15", and the solicitor items are "before launch" with no date. Proposed legal risks P-1 to P-4 aren't in the legal risk register. No change history. |
| Support | support.md | Not ready | Yes | The `title` header has a colon in it but no quotes, so it may not parse as YAML. No change history. |

All 7 file names follow the review's role-based names, not `YYYY-MM-DD-topic.md`. That's acceptable for this folder.
**No assessment cites a company risk ID** (R-…), because the risk register was empty when they were written.

## B. Outstanding register items (2026-12-24)

**Open tasks: 29** (T-0001 to T-0029, none Completed or Cancelled). 5 are P1: T-0006, T-0010, T-0013 (due 2026-12-25),
T-0016, T-0017 (due 2027-01-15). 9 are Under Review, 1 is Awaiting Founder Approval (T-0005), and 19 are Assigned. None is
overdue today, but T-0006, T-0010 and T-0013 fall due tomorrow, during the Christmas break. Launch-relevant tasks:
T-0015 refund policy (CFO, 2027-01-15), T-0016 ID verification (CLO, 2027-01-15), T-0017 deletion plan (CTO, 2027-01-15),
T-0018 hosting options (CTO, 2027-01-22), T-0019 launch scope in person-days (CTO, 2027-01-08), T-0021 financial model
(CFO, review 2027-01-31), T-0023 CLO requirements to backlog (CPO, 2027-01-22), T-0025 regulatory assessment (CLO,
2027-01-31), T-0027 service-level approvals (Support, 2027-01-08), T-0012 repayment plan fix (CTO, 2027-01-29).

**Pending approvals: 5**, all at Founder level. A-0001 engineer role (FICTIONAL TEST), A-0002 refund for ticket TK-0001,
A-0003 refund decision for TK-0007 (FICTIONAL TEST), A-0004 send 7 draft replies (FICTIONAL TEST), A-0005 instruct a
solicitor (FICTIONAL TEST; cost unknown, quotes in T-0020). **No approval has been raised yet** for: service levels and
communication policy (T-0027), hosting spend, an email/SMS provider, a housing-law solicitor, legal entity and ICO fee,
publishing terms and policies, or the launch itself.

**Open legal risks: 9.** 8 are Open and 1 is Mitigating (LR-0009). 3 are High (LR-0002, LR-0004, LR-0005), 5 Medium
and 1 Low. 5 of the 9 are FICTIONAL (LR-0001, 0002, 0003, 0005, 0008). The real launch legal risks are LR-0004 (erasure,
retention, ID verification, controller roles), LR-0006 (marked fictional, but its subject matches the live site; see E15),
LR-0007 (DMCC subscriptions) and LR-0009.

**Proposed decisions: 2.** D-0005 and D-0006 (both FICTIONAL TEST). No launch decision or risk acceptance is recorded.

**Restricted stores (aggregates only):** 7 tickets, all open (FICTIONAL), including 1 complaint, 1 open privacy request,
1 refund pending and a recurring usability theme (3). There is 1 open HR record and 1 open legal record.

## C. Risks proposed but not registered, and what the EA registered

All assessments said their risks weren't registered. A concurrent session registered R-0001 to R-0005 while this review
was being written. The EA registered one risk per distinct proposal (`risk add --by <proposing role>`). It then closed
4 of its own entries as duplicates of R-0001 to R-0003. **Net: 21 new open risks.**

| Proposed by | Proposal | Register |
|---|---|---|
| CPO | No acceptance criteria or PRD | R-0006 (16) |
| CPO, CTO, Support | Email and SMS simulated (arrears notices, sign-up, reset) | R-0007 closed as a duplicate of **R-0002**. The CPO rated it higher (5×5), so the CTO and CPO should re-score R-0002 |
| CPO, Support | Repayment plan not found, arrears grow | R-0008 (9) |
| CPO, CMO | No analytics to measure launch | R-0009 (12) |
| CFO | F1 no budget or runway | R-0010 closed as a duplicate of **R-0001**. The CFO scored F1 at 4×5 against R-0001's 12 |
| CFO | F2 VAT; F3 Premium fee cover; F4 refunds with no policy (also Support); F5 Stripe balance; F6 placeholder prices | R-0011 to R-0015 (CFO's own scores) |
| CHRO | R-HR-1 missed P0 or breach out of hours | R-0016 (15) |
| CHRO | R-HR-2 missed one-month data request deadline | **Not added**: covered by LR-0004 (and LR-0001) |
| CHRO | R-HR-3 payment failures unnoticed | R-0017 (12) |
| CHRO, Support | R-HR-4 support commitments nobody can meet, including AI "24/7" | R-0018 (12) |
| CHRO | R-HR-5 Founder single point of failure | R-0019 (20) |
| Support | No channel, customers can't reach anyone | R-0020 closed as a duplicate of **R-0003** |
| Support | Vulnerable tenant gets a wrong or slow answer | R-0021 (12) |
| Support | LR-0004, LR-0007 | Already in the legal register |
| CLO | P-1 terms and privacy notice missing; P-2 possession and deposit rules not validated after RRA 2025; P-3 panel without supplier terms or DPAs; P-4 redress scheme status | R-0022 to R-0025. These are in the company register only. The CLO decides whether to add them to the legal register (`legalrisk add` is CLO-only) |
| CTO | Top issue 1, no host | R-0026 closed as a duplicate of **R-0002** |
| CTO | Backups and rollback; monitoring; DEMO_MODE fails open; security gaps | R-0027 to R-0030 (EA wording) |
| CMO | None proposed (deferred to action 6) | Gap: the live-site claims in CMO issue 1 aren't covered by any real risk (see E15) |

**Scores:** the CFO's risks use the CFO's own scores. All others are **provisional, set by the EA** from the assessment
text: each mitigation says so, and the owner should confirm or change them. Owner = the proposing role. The CEO can
reassign.

## D. Missing documents

| Document | Expected location | State |
|---|---|---|
| PRD, MVP definition, specification, roadmap | product/requirements, specifications, roadmaps | **Missing** (READMEs only). The README cites a PRD, FRD and specification v0.1 of 18 Dec 2026 that aren't in the repository |
| Landlord terms and tenant terms (sign-up cites "terms v0.1, 18 December 2026") | legal/, linked from the app | **Missing** |
| Privacy notice, cookie and storage notice | legal/privacy, site footer | **Missing**. No privacy link on the site |
| DPIA, processing map, retention schedule | legal/privacy | **Missing** (LR-0004) |
| Refund and cancellation policy | finance/ or legal/ | **Missing** (T-0015) |
| Supplier terms for clerks and tradespeople | legal/contracts | **Missing** |
| Legal entity record | legal/corporate | **Missing** (empty folder) |
| ID verification, data-request and vulnerable-customer procedures | customer-support/, legal/ | **Missing** (T-0016 for ID verification) |
| Service levels; communication policy | customer-support/service-levels | Exist, but **not approved** ("Awaiting Founder approval" with no approval ID; "Draft: not approved") |
| Help centre articles | customer-support/knowledge-base | **0 articles** |
| HR policies, operational RACI, on-call rota | human-resources/policies | **Missing** (empty folder) |
| Hosting options, launch and deploy plan, backup and restore runbook, security review | engineering/deployment, architecture | **Missing** (T-0018 due 2027-01-22) |
| Positioning statement, channel plan, launch campaign | marketing/brand, campaigns | **Missing** |
| Launch budget, financial model, forecast | finance/budgets, financial-models | **Missing** (template only; T-0021) |
| Consolidated launch readiness report | executive/decisions/<date>-launch-readiness.md | Not yet written (CEO, step 1) |
| Minutes of the 2026-12-24 executive meeting | operations/meetings | **Not filed**, though D-0001 to D-0004 and T-0029 come from that meeting |
| Company profile, section C (money) | company-profile.md | **Not recorded.** The file is still v0.3 (sections A and B). The Founder's answer that there are no figures for section C isn't in the profile, AS-001 or AS-002 |

## E. Inconsistencies between assessments and registers

| # | Topic | What differs | Who should fix it |
|---|---|---|---|
| E1 | **Hosting task ID** | The CTO cites "hosting decision (T-0001)" and "hosting task T-0001 is open". T-0001 is the CMO's homepage copy task. Hosting is **T-0018** (CTO, due 2027-01-22) | CTO |
| E2 | **CTO risk list** | The CTO asks the EA to register "T1 to T5 below", but none are defined | CTO confirms R-0027 to R-0030 and R-0002 |
| E3 | **CTO dates** | The CTO sets no date (estimate: 4 to 8 weeks after hosting approval). Others give the CTO dates: CMO action 2 by **2027-01-06**; CFO Stripe test mode by **2027-01-15**; Support email delivery and contact link by **2027-01-15**; CFO re-assessment **2027-01-18**. The CPO says CTO dates are "not yet set". T-0018 is due 2027-01-22. The mid-January dates don't fit the CTO's estimate | CEO to set dates |
| E4 | **Refund and cancellation policy owner** | Register T-0015: **CFO**. CFO assessment: CLO, Support and CFO. CLO C2: **CLO** drafts it (with CPO, CTO). Support: CFO and CLO. All give 2027-01-15 | CEO |
| E5 | **Repayment plan fix** | Support action 7: "**CPO**: fix discoverability (T-0009)". CPO and register: build is **T-0012 (CTO, 2027-01-29)**, and the CPO accepts it. T-0009 is the CPO's investigation (Under Review). The CPO estimates 2.5 days, which the CTO hasn't confirmed | Support |
| E6 | **Legal entity and VAT decision** | CFO: Founder by **2027-01-08**. CLO C1: Founder and CFO "**before launch**" | CLO and CFO to align |
| E7 | **Terms and privacy notice owner** | CLO C2 and C3: CLO with CPO and CTO, 2027-01-15. Support action 4: "**CFO and CLO**" | Support |
| E8 | **Incident exercise** | CHRO A5: owner **CEO**, 2027-01-15. CTO: CTO rehearses with the Head of Support, **no date** | CEO |
| E9 | **Analytics** | CPO action 6: CMO and **CTO**, no date. CMO action 4: CMO, **CFO, CLO**, 2027-01-10 | CMO |
| E10 | **Data deletion and erasure** | CTO: build with the CLO, no date. CLO C3: erasure tool by 2027-01-15. Register T-0017: CTO **plan** only, P1, 2027-01-15. The statutory deadline on the open privacy request is 2027-01-24 (LR-0001) | CTO and CLO |
| E11 | **Ticket figures** | CHRO: "`ticket stats`: 0 tickets". Support and CPO: 7. CPO: "5 overdue". Support: "5 past first-reply target". `ticket stats` today shows **overdue 0**. The overdue figure is **unconfirmed** | CHRO; Support to explain the 5 |
| E12 | **HR records** | CHRO: "`record stats --domain hr` returns no records". Today it shows 1 open HR record | CHRO |
| E13 | **Company profile and section C** | CFO cites "profile **v0.4**, section C, 2026-12-24". The file is **v0.3**. The CFO says section C was answered with no figures. The CHRO, R-0001 and T-0021 say it is "unanswered" | CEO updates the profile; CFO, CHRO and R-0001 then use the same wording |
| E14 | **Solicitor scope** | The CPO and CLO (C5) need a **housing-law** solicitor before launch. A-0005 covers only the employment contract, data protection roles and guarantee wording | CLO: extend A-0005 or raise a new approval |
| E15 | **Fictional records used as launch evidence** | CMO lists LR-0005 and LR-0006 (both FICTIONAL) as launch risks. The real live-site claims in CMO issue 1 (for example "Why landlords switch", "regulated payment provider", "ten minutes to set up", "new homes added every week") aren't covered by a real legal or company risk | CLO and CMO |
| E16 | **Assumption IDs** | AS-006 and AS-007 each appear twice (finance and product). The CPO cites AS-006 and AS-007 for product, so the reference is ambiguous (already in T-0029) | CFO and CPO |
| E17 | **Live forms on the website** | CLO A1: the "Rent a space" and partner forms may collect personal data on the live site, and asks the CTO to confirm. The CTO says it didn't check Vercel. **Unresolved** | CTO |

Consistent across assessments: Founder decisions by 2027-01-08 (CFO, CHRO, Support, T-0027); identity verification with
the CLO by 2027-01-15 (T-0016); 107 of 107 tests passing (CPO, CTO).

## F. Recommended actions

| # | Action | Owner | Target |
|---|---|---|---|
| 1 | Follow up the P1 tasks due 2026-12-25 (T-0006, T-0010, T-0013) with their owners. Escalate to the CEO if they're still open after one working day | EA | 2026-12-29 |
| 2 | Resolve E3, E4 and E8 (CTO dates, refund policy owner, incident exercise owner). The EA records any reassignment the CEO makes | CEO | 2027-01-08 |
| 3 | Correct the assessments: CTO (E1, E2, date), Support (E5, E7), CHRO (E11, E12), CFO (E13 version). Each owner bumps the version | Owners | 2027-01-08 |
| 4 | Confirm or re-score the provisional risk scores; re-score R-0001 and R-0002 against F1 and the CPO's view | Each risk owner | 2027-01-08 |
| 5 | Decide whether P-1 to P-4 go in the legal risk register. Raise a real risk for the live-site claims (E15). Fix the solicitor scope (E14) | CLO | 2027-01-08 |
| 6 | Record section C ("no figures") in the company profile and the assumptions register | CEO (profile owner) | 2027-01-08 |
| 7 | File the 2026-12-24 meeting minutes, or record that none were taken | EA | 2026-12-29 |
| 8 | Raise approvals for the missing Level 3 items in section B as their documents become ready (not raised by the EA) | Requesting executives | Per section D |
| 9 | Consolidate into `executive/decisions/<date>-launch-readiness.md`. The Founder gives final launch authorisation | CEO | After 2 to 5 |

## Change history

- 0.1 (2026-12-24): first assessment by the EA; registered 25 proposed risks and closed 4 duplicates (net 21).
