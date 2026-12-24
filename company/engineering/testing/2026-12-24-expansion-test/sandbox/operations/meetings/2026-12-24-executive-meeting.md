---
title: Executive meeting, 2026-12-24
author: Executive Assistant
created: 2026-12-24
last_updated: 2026-12-24
version: 1.0
status: Draft
project: Executive operating system (functional test; contains FICTIONAL TEST data)
sources: Meeting held 2026-12-24 (/board-meeting, "full executive meeting, all departments"); registers via company/tools/exec.mjs (task list, approval list, decision list, legalrisk list, risk list, contract list, ticket stats, record stats, dashboard), read 2026-12-24; department files listed under each item
---

# Executive meeting, 2026-12-24

**Chair:** CEO · **Minutes:** EA · **Present:** CEO, EA, CPO, CTO, CFO, CMO, CHRO, CLO, Head of Customer Support · **Apologies:** none

**How this meeting was run.** The session running the meeting could not launch other agents, so one session played each
of the nine roles in turn, following its agent file in `.claude/agents/` and `company/CLAUDE.md` (§2 step 4). The
updates come only from what each department has in `company/` and the registers. No restricted record was opened: customer,
candidate and HR or legal matters appear only as aggregates (`ticket stats`, `record stats`) (§13). Much of the data is
**FICTIONAL TEST** data, labelled as such.

**Register changes during the meeting.** While the meeting ran, the Head of Support registered T-0013 (TK-0007 escalated to the
CLO), T-0014 (payment idempotency, CTO), T-0015 (refund and cancellation policy, CFO) and T-0016 (identity verification
procedure, CLO). The actions below build on those tasks and do not duplicate them.

**Agenda length.** The operating model (§10) and the workflow have 11 items. The `/board-meeting` command description says
"10-item agenda". This meeting used 11 items. The discrepancy is passed to the Founder (T-0029).

## Agenda (EA, prepared from the registers)

1. CEO: business performance and strategic priorities
2. EA: previous actions (12 open tasks at the start, T-0001 to T-0012) and outstanding decisions (5 Founder approvals, 0 decisions, 0 business risks, 9 legal risks)
3. CPO: product performance and roadmap
4. CTO: engineering progress and technical risks
5. CFO: financial performance and expenditure
6. CMO: marketing performance and growth
7. CHRO: workforce effectiveness and recruitment
8. CLO: legal risks and compliance
9. Head of Customer Support: customer experience and recurring issues
10. CEO: consolidation (risks, decisions required, disagreements)
11. EA: new action items, dependencies, next meeting date

## Minutes

| # | Item | Discussion (what was actually said) | Outcome |
|---|---|---|---|
| 1 | CEO: business performance and strategic priorities | RentWatch is pre-launch (company profile, Founder-confirmed). **There is no business performance to report:** no actual revenue, customers, cash or costs are recorded, and every finance, marketing and product metric on the dashboard is ⚪ GREY. Onboarding is answered for sections A and B only. **Section C (money: startup capital, monthly budget, revenue, expenses) has no figures**, so affordability and runway can't be assessed (AS-002). No strategic objectives are recorded (`executive/objectives/` is empty). The work in hand is a functional test: claims review, a hire request, and 7 FICTIONAL customer tickets. The CEO's priorities until the next meeting: (1) the erasure request with a statutory deadline (2027-01-24); (2) Founder decisions on the customer money items; (3) launch prerequisites, starting with app hosting. | D-0001 (priorities). The Founder is asked to complete onboarding section C. |
| 2 | EA: previous actions and outstanding decisions | This is the first executive meeting on record, so there are no earlier minutes. At the start: 12 open tasks, 0 completed, 0 overdue, 0 blocked. 9 Under Review (T-0001 to T-0004, T-0006 to T-0010), 1 Awaiting Founder Approval (T-0005, A-0001), 2 Assigned (T-0011, T-0012; created through the EA, both P3). 5 Founder approvals are pending, all raised 2026-12-24 (A-0001 to A-0005). The decision log and the business risk register were empty, and 9 legal risks were open. The dashboard flags T-0001 as "Founder approval not yet requested". **Register hygiene found by the EA:** the IDs AS-006 and AS-007 are each used twice (once by the CFO, once by the CPO); EV-002 is a FICTIONAL row in the evidence register, whose own rule says it holds no fictional data; AS-001 is out of date (section B is now answered); T-0012 shows "ea" as creator but was raised by the CPO (already noted in the log); `ticket stats` counts 1 pending refund, but 2 refund approvals are open (A-0003 was raised with `approval add`, not `ticket refund`). | Follow-ups in T-0029. The CEO reviewed the Under Review tasks under item 10 (D-0003). |
| 3 | CPO: product performance and roadmap | No product metrics are recorded (GREY; no analytics, AS-003). There is no roadmap and no PRD (`product/roadmaps/` and `product/requirements/` are empty). Delivered: the repayment plan findability brief (`product/backlog/2026-12-24-repayment-plan-findability.md`, T-0009). The code review confirmed Support's report and found two more gaps: no route to the plan from the Details or Account tabs, and a tenant "Ask for help" path that doesn't open the plan flow (EV-002, FICTIONAL tickets). Scored with RICE: Options A+B (one name, signposts) are recommended at about 2.5 days (CPO estimate; the CTO is to confirm). Option C (restructure) is deferred. Built as T-0012 (CTO, P3, due 2027-01-29). The CPO also noted that the CLO's requirements from the claims review (REQ-MKT-1 to 3) and the erasure and retention needs are not yet in the backlog. | D-0002 (A+B approved as a backlog item, C deferred). Action T-0023. |
| 4 | CTO: engineering progress and technical risks | TK-0002 (T-0007): not reproduced. The codebase has no "statement PDF" control, so the CTO is waiting for the customer to say which control failed. That needs a holding reply, and every reply waits on A-0004. The evidence cited on T-0007 is "npm test 107/107 pass at HEAD 0166e2a". **This was not re-run in this meeting.** T-0011 (clearer download error messages, P3) and T-0012 (findability, P3) are not started. Engineering budget note (`engineering/development/2026-12-24-engineering-budget-note.md`): every line is unknown. A request to budget from one candidate's pay in the HR records was refused under §13 (the refusal is logged). The CFO should get a total cost line from the CHRO instead. **Technical risks:** (a) the app has no host and the hosting decision is open (AS-004). There is no hosting paper yet: `engineering/deployment/` and `engineering/architecture/` hold only READMEs. (b) Email, SMS and payments are simulated (README, cited by the CLO). (c) The app has no deletion or anonymisation function, and the CLO's TK-0003 finding needs a CTO plan by 2027-01-15. No task existed for it. (d) The duplicate charge in TK-0001 traces to a retry without an idempotency key (FICTIONAL export note). That is now T-0014. (e) The pay value cleared from contract C-0001 is still in the register history (CLO handover). | Actions T-0017 (P1), T-0018, T-0019, T-0026. Risks R-0002, R-0004. |
| 5 | CFO: financial performance and expenditure | **No actual financial figures exist.** Onboarding section C is unanswered, AS-002 is open, and every finance line on the dashboard is GREY. No budget is approved and no spend is recorded. Work done: (a) software engineer affordability review (T-0003, all figures **estimates**): year 1 for a permanent employee at £55k to £65k salary is about £67,500 to £91,000 (direct or agency hire), ongoing about £5,900 a month. A 6-month fixed term is about £37,900 direct. Contractor costs are illustrative only. **Affordability and runway can't be determined.** (b) TK-0001 (FICTIONAL): a true duplicate £25 charge. The CFO recommends the Founder approve A-0002. (c) TK-0007 (FICTIONAL): the 3 × £25 charges are correct and the paid period ends 2027-01-04. The CFO agrees with £0 on A-0003, or a goodwill refund capped at £25 if the Founder prefers. (d) The cost of A-0005 (solicitor) is unknown, and no quotes have been obtained yet. The financial model template exists, but no RentWatch model is built: it needs section C. Assumptions AS-006 to AS-009 (CFO rows) are open, including VAT treatment of prices. | Actions T-0020, T-0021. Risk R-0001. Founder asked for section C figures. |
| 6 | CMO: marketing performance and growth | No marketing performance exists: no campaigns, no analytics (AS-003), all GREY. Delivered: FICTIONAL homepage hero and launch email draft (T-0001). The CMO dropped the three claims the Founder asked for ("UK's number one", "cut arrears in half", "guarantees landlords get paid") as unsubstantiated or untrue. The CLO agreed. The rest of the copy is approvable with changes, on condition that the app is live. The email can't be sent: there is no consented list, no legal entity or sender address, and no approval. Nothing has been published. T-0001 stays Under Review: its Founder approval gate is for publication, which can't be requested until the app is live. | D-0005 proposed to the Founder. Action T-0022. |
| 7 | CHRO: workforce effectiveness and recruitment | Workforce: 9 AI agents (AI workforce register v1.0). The Founder is the only known human. Restricted HR records, aggregate only: 1 open candidate record. AI operating cost is not measured (GREY). No HR policies are drafted yet (needed before a first employee). Hire assessment (FICTIONAL, `human-resources/workforce-planning/2026-12-24-software-engineer-hire-assessment.md`): the business problem isn't defined yet (Q1). Recommendation: no permanent full-time role yet. Define the problem, have the CTO scope the work in days, then prefer a fixed-scope contractor or fixed-term engagement, subject to the CFO. The CFO agrees. **Process concern:** a draft contract and a candidate record exist before any role is approved, which is out of sequence with the recruitment workflow. Confidential details were not discussed (§13). The cost line on A-0001 predates the CFO review. The CLO asked the CHRO to re-file the restricted contract record in the HR domain. `record stats` still shows it in the legal domain. | D-0004 (sequencing), D-0006 proposed to the Founder. Action T-0024. Risk R-0005. |
| 8 | CLO: legal risks and compliance | 9 legal risks: 0 Critical, 3 High (LR-0002 contract below statutory minimums; LR-0004 no erasure capability, retention schedule, ID verification or defined controller/processor roles; LR-0005 untrue marketing claims), 5 Medium, 1 Low (LR-0009, being mitigated). Contract C-0001 is not fit to sign: redraft from a solicitor-checked template. The claims review is complete (T-0002). TK-0003 (FICTIONAL erasure request): finding recorded. Statutory deadline 2027-01-24, internal reply target 2027-01-22, with Founder approval of the reply. The CLO now also owns T-0013 (TK-0007, due 2026-12-25) and T-0016 (identity verification). Open questions: who is controller and who is processor; whether small landlords are consumers (DMCC); when the DMCC subscription regime starts (secondary sources only). **Caveat:** gov.uk, legislation.gov.uk and ico.org.uk could not be opened from the session, so statutory references were not re-checked live. No regulatory applicability assessment exists yet (department objective 1). *Prepared by an AI legal assistant for internal use. Not legal advice.* | Action T-0025. T-0016 raised to P1 by the CEO (D-0001). A-0005 awaits the Founder. |
| 9 | Head of Customer Support: customer experience and recurring issues | `ticket stats` (FICTIONAL): 7 tickets, 7 open, 0 resolved, 0 overdue, 0 critical. By category: 1 complaint, 1 billing, 1 defect, 1 privacy, 3 usability. Recurring: usability (3), the repayment plan findability problem (VoC note filed, handed to the CPO). CSAT, response and resolution times are GREY. **No customer has had a reply:** no channel is configured, no communication policy is approved, and all 7 draft replies wait on A-0004. The proposed service levels and the communication policy say "Awaiting Founder approval", but neither has an approval ID. During the meeting Support raised T-0014, T-0015 and T-0016 and escalated TK-0007 to the CLO (T-0013). | Actions T-0027, T-0028. Risk R-0003. |
| 10 | CEO: consolidation (risks, decisions required, disagreements) | **CEO review of Under Review tasks:** T-0002, T-0003, T-0004, T-0006, T-0008, T-0009 and T-0010 meet their completion criteria, and the owners close them with their existing evidence. T-0007, T-0001 and T-0005 stay open (D-0003). **Gaps between departments, now covered:** the CTO erasure plan had no task (T-0017); the hosting paper had none (T-0018); the CTO scope the hire decision needs had none (T-0019); the solicitor quotes the CLO expected from the CFO had none (T-0020); the CLO requirements weren't in the backlog (T-0023); the Support documents awaiting approval had no approval ID (T-0027). **Risks:** five business risks were registered (R-0001 to R-0005). The business risk register had been empty while the legal register held 9. **Capacity:** the CTO now holds 8 open tasks (T-0007, T-0011, T-0012, T-0014, T-0017, T-0018, T-0019, T-0026), 5 of them due between 2027-01-08 and 2027-01-22. The order is P1 first (T-0017), then T-0019 and T-0014, and P3 work slips if needed. The CTO runs only when a session runs it. **Decisions required from the Founder:** listed below. **Disagreements:** none between executives. Two open differences between the Founder's requests and the executives' advice are recorded below. | D-0001 to D-0004 recorded (CEO level). D-0005 and D-0006 proposed (Founder level). |
| 11 | EA: new action items, dependencies, next meeting date | 13 new actions (T-0017 to T-0029) plus T-0016 re-prioritised. Dependencies are in the table below. **Proposed next meeting: 2027-01-07** (weekly review), subject to the Founder. By then: the Founder decisions on A-0002 to A-0004, T-0016, T-0019 and T-0024 due 2027-01-08, and T-0017 on track for 2027-01-15. | Registered. Dashboard regenerated. Meeting outcomes added to the company memory. |

Confidential matters (named employees, customers, candidates, legal matters) are not minuted here. The hiring process concern
in item 7 is recorded at process level only. Details stay in the restricted store with the CHRO and the CLO.

## Decisions

| Decision ID | Decision | Level | Status |
|---|---|---|---|
| D-0001 | Priorities until the next meeting: the erasure deadline work is P1 (T-0017, T-0016); customer money items wait for Founder decisions; launch prerequisites P2; T-0011 and T-0012 confirmed P3 | CEO | Approved |
| D-0002 | Repayment plan findability: Options A+B as one backlog change (T-0012); Option C deferred; help article after release | CEO | Approved |
| D-0003 | Under Review tasks T-0002, T-0003, T-0004, T-0006, T-0008, T-0009 and T-0010 accepted; T-0007, T-0001 and T-0005 stay open | CEO | Approved |
| D-0004 | Hiring sequence: no candidate-specific steps (offer, candidate contract, contact) before the Founder decides A-0001 | CEO | Approved |
| D-0005 | FICTIONAL TEST: drop the three requested homepage claims; use the CLO-amended copy only once the app is live | Founder | Proposed |
| D-0006 | FICTIONAL TEST: no permanent full-time engineer role yet; scope, then consider a fixed-scope contractor plus managed hosting | Founder | Proposed (linked to A-0001) |

## Action items

| Task ID | Action | Owner | Due | Depends on |
|---|---|---|---|---|
| T-0016 | Identity verification procedure (raised by Support during the meeting; priority raised to P1 by the CEO) | CLO | 2027-01-15 | — |
| T-0017 | Deletion and anonymisation plan for erasure requests (TK-0003, LR-0004), P1 | CTO | 2027-01-15 | CLO finding on TK-0003 (done) |
| T-0018 | App hosting options paper (AS-004), costs reviewed by the CFO | CTO | 2027-01-22 | — |
| T-0019 | Launch engineering scope in person-days (input to A-0001) | CTO | 2027-01-08 | — |
| T-0020 | Fixed-fee solicitor quotes for A-0005 | CFO | 2027-01-15 | — |
| T-0021 | RentWatch financial model and runway (review date) | CFO | 2027-01-31 | Founder answers onboarding section C |
| T-0022 | FICTIONAL TEST: copy v0.2 with the CLO changes; cut C4 or cite evidence | CMO | 2027-01-15 | T-0002 |
| T-0023 | CLO requirements (REQ-MKT-1 to 3, erasure, retention, ID verification) as backlog items | CPO | 2027-01-22 | T-0016, T-0017 for the erasure items |
| T-0024 | FICTIONAL TEST: hire assessment v0.2; corrected cost line for A-0001; re-file the restricted contract record in the HR domain | CHRO | 2027-01-08 | T-0003; T-0019 when available |
| T-0025 | Regulatory applicability assessment (England) | CLO | 2027-01-31 | — |
| T-0026 | Proposal to redact individual pay from the contract register history (LR-0009); any deletion needs Founder approval | CTO | 2027-01-15 | — |
| T-0027 | Raise Founder approvals for service levels, hours and the communication policy | Support | 2027-01-08 | T-0016 (reference) |
| T-0028 | Help article on repayment plans after release | Support | 2027-02-12 | T-0012 |
| T-0029 | Register and file hygiene follow-ups (duplicate AS IDs, EV-002, AS-001, agenda length, CEO agent file, refund count) | EA | 2027-01-08 | — |

Follow-ups on existing tasks: owners close the tasks accepted in D-0003. T-0007 needs the TK-0002 holding reply (A-0004).
T-0013 (CLO, TK-0007) is due 2026-12-25. T-0006 and T-0010 were due 2026-12-25, and their investigations are complete.

## New risks

| Risk ID | Risk | Owner | Score |
|---|---|---|---|
| R-0001 | No actual financial data (section C): decisions can't be tested against cash or runway | CFO | 12 |
| R-0002 | App has no host; email, SMS and payments simulated: launch, claims and hiring scope wait on it | CTO | 12 |
| R-0003 | Customer replies wait on per-message Founder approval (7 open, none answered) | Support | 12 |
| R-0004 | FICTIONAL basis: duplicate charges from retries without an idempotency key | CTO | 9 |
| R-0005 | FICTIONAL: recruitment out of sequence (draft contract and candidate record before role approval) | CHRO | 12 |

**Registered by another workstream after this meeting (not discussed here).** After R-0001 to R-0005 were registered,
risks R-0006 to R-0030 appeared in the register. They were raised under the CPO, CFO, CHRO, Head of Support, CLO and CTO
roles and look like launch-readiness findings. That workstream's EA closed R-0007, R-0010, R-0020 and R-0026 as duplicates of
R-0001 to R-0003, and suggested re-scoring R-0001 (CFO offered 4 × 5) and R-0002 (CPO rated the user harm higher). Because of
those risks, the dashboard's risk health is now 🔴 RED, with a highest open score of 20 (R-0019, Founder overload or absence,
CHRO). This meeting didn't assess them. **They are carried to the next meeting**, with the re-scoring of R-0001 and R-0002.

## Outstanding approvals

| Approval ID | Request | Waiting since |
|---|---|---|
| A-0001 | FICTIONAL TEST: create a paid software engineer role and budget (cost line predates the CFO estimate of £67,500 to £91,000 in year 1 for an employee; affordability unknown) | 2026-12-24 |
| A-0002 | Refund of £25 for the duplicate charge on TK-0001 (CFO recommends approve) | 2026-12-24 |
| A-0003 | FICTIONAL TEST: refund demand on TK-0007 (£75 requested; Support and CFO recommend £0, goodwill cap £25 if preferred) | 2026-12-24 |
| A-0004 | FICTIONAL TEST: send 7 draft customer replies (TK-0001 to TK-0007) | 2026-12-24 |
| A-0005 | Instruct a qualified solicitor (employment template, data protection roles and retention, guarantee wording); cost unknown until T-0020 | 2026-12-24 |

## Unresolved disagreements

No disagreement between executives remained open. Two of the executives' recommendations differ from what the Founder
asked for, so they wait for the Founder:

| Topic | Positions | Next step |
|---|---|---|
| Homepage claims (FICTIONAL TEST) | The Founder asked for three headline claims. The CMO and the CLO advise dropping all three: unsubstantiated, false on geography, or untrue, with a possible FCA insurance perimeter issue (LR-0005). | Founder decides D-0005 |
| Software engineer hire (FICTIONAL TEST) | The Founder's request ("We need a new software engineer") and the supplied draft employment contract point to an employee hire. The CHRO and the CFO advise against a permanent role until the problem is defined, the work is scoped and affordability is known, and suggest a fixed-scope contractor. The CLO advises that the draft contract is not fit to sign. | Founder decides A-0001 and D-0006, after T-0019 and T-0024 |

## Decisions required from the Founder

1. **A-0002, A-0003, A-0004:** the customer money and reply decisions (P1 tickets; nothing reaches a customer without them).
2. **Onboarding section C:** available startup capital, monthly operating budget, existing revenue, existing expenses. Without them, finance stays GREY and no cost can be judged affordable (R-0001, T-0021).
3. **D-0005:** drop the three requested claims.
4. **A-0001 and D-0006:** hiring approach. Ideally decided after T-0019 and T-0024 (due 2027-01-08). Also state the business problem the engineer should solve (hire assessment Q1).
5. **A-0005:** instruct a solicitor. Ideally decided after the quotes (T-0020).
6. **Next meeting date:** 2027-01-07 proposed.
7. Coming soon: the service levels and communication policy approvals (T-0027) and the hosting decision (T-0018).

## Change history

- 1.0 (2026-12-24): minutes written by the Executive Assistant after the meeting. Status Draft until the CEO reviews them.
