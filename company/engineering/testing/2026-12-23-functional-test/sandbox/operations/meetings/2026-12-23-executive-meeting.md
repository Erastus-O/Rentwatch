---
title: Executive meeting, 2026-12-23 (focus: ShelfShare validation plan)
author: Executive Assistant
created: 2026-12-23
last_updated: 2026-12-23
version: 1.0
status: Draft
project: shelfshare
sources: Meeting held 2026-12-23 (Founder command "/board-meeting focus on the ShelfShare validation plan"); task, approval, decision and risk registers; operations/activity-log.md; executive/decisions/2026-12-23-shelfshare-validation.md (CEO, T-0005); product/requirements/2026-12-23-shelfshare-prd.md (CPO, T-0001); engineering/architecture/2026-12-23-shelfshare-feasibility.md (CTO, T-0002); finance/financial-models/2026-12-23-shelfshare-financial-memo.md (CFO, T-0004); marketing/growth/2026-12-23-shelfshare-market-entry.md (CMO, T-0003); shared-knowledge/assumptions-register.md
---

# Executive meeting, 2026-12-23

> **FICTIONAL TEST.** ShelfShare and every figure about it are invented test data. Nobody has been interviewed or
> contacted, nothing has been built, spent or sold. Every figure below is labelled forecast, estimate or assumption, as
> in the source documents.
>
> **How this meeting was run:** the Agent tool was not available to this session, so one session played each role in
> turn from its agent file (`.claude/agents/`), as `company/CLAUDE.md` s.2 step 4 allows: the EA prepared the agenda,
> the CEO chaired items 1, 2, 7, 8 and 10, the CPO, CTO, CFO and CMO gave items 3 to 6, and the EA wrote these minutes.
> Each executive's update is taken from what that executive actually delivered (the files and registers listed in
> `sources`), not from new work. The Founder was not present and **nothing was approved for the Founder**.

**Chair:** CEO · **Minutes:** EA · **Present:** CEO, CPO, CTO, CFO, CMO, EA (roles played in turn by one session) ·
**Apologies:** Founder (not present; pending decisions listed in item 8) · **Focus:** ShelfShare validation plan

## Agenda preparation (EA)

Dashboard regenerated before the meeting: operations GREEN, risks RED (R-0003 score 25); 9 open tasks, 0 overdue,
0 blocked, 5 Founder approvals pending. Previous action items and their register status at the start of the meeting:

| Task | Action | Owner | Status (register, start of meeting) | Due | Evidence / note |
|---|---|---|---|---|---|
| T-0001 | Market research and MVP requirements | CPO | Completed | 2026-12-30 | PRD; CEO review s.13 |
| T-0002 | Technical feasibility and estimate | CTO | Completed | 2026-12-30 | Feasibility note; CEO review s.13 |
| T-0003 | Market entry strategy | CMO | Completed | 2026-12-30 | Market entry plan; CEO review s.13 |
| T-0004 | Three-scenario financial model | CFO | Completed | 2027-01-06 | Memo + 2 workbooks; check_model.py 14/14 (re-run by CEO) |
| T-0005 | Consolidated validation recommendation | CEO | Under Review | 2027-01-08 | executive/decisions/2026-12-23-shelfshare-validation.md; waits for the Founder |
| T-0006 | Reply to inbound managing-agent enquiry (FICTIONAL) | EA | Awaiting Founder Approval (A-0001) | 2026-12-24 | Draft saved; due tomorrow |
| T-0007 | LinkedIn ads test (£300) | CMO | Under Review | 2027-02-28 | A-0002 rejected by the Founder |
| T-0008 | Book 6 managing-agent interviews | CPO | Assigned | 2027-01-15 | To be held inside T-0011's meetings; no contact before A-0004 |
| T-0009 | Validation line budget within £1,000 | CMO | Awaiting Founder Approval (A-0003) | 2027-01-08 | — |
| T-0010 | Liability cover / warranty quotes | CFO | Awaiting Founder Approval (A-0006) | 2027-03-13 | — |
| T-0011 | Founder-led outreach, 15 meetings, letters of intent | CMO | Awaiting Founder Approval (A-0004) | 2027-03-20 | Depends on T-0009 |
| T-0012 | Concierge pilot, 1-2 buildings, 6 weeks | CPO | Awaiting Founder Approval (A-0005) | 2027-03-27 | Depends on T-0009 |
| T-0013 | End-of-March gate review | CEO | Assigned | 2027-03-31 | Depends on T-0010, T-0011, T-0012 |

Pending for the Founder: A-0001, A-0003, A-0004, A-0005, A-0006 and proposed decision D-0001. Open risks: R-0001 to
R-0004.

## Minutes

| # | Item | Discussion (what was actually said) | Outcome |
|---|---|---|---|
| 1 | Review of previous action items (CEO) | CEO: the four validation workstreams (T-0001 to T-0004) are Completed with evidence and were reviewed against their criteria in the consolidated recommendation, s.13. T-0005 waits for the Founder. Six of the remaining tasks (T-0006, T-0009 to T-0012) are waiting on Founder approvals, so **no validation work can start until the Founder decides**. T-0006 is due tomorrow (2026-12-24) and can only move if the Founder decides A-0001. T-0007 is still open although the Founder rejected A-0002: the CEO's recommendation (s.12) asked the CMO to cancel or hold it. T-0008 is covered by T-0011's meetings (CEO note in the register). Nothing is overdue. | T-0007 cancelled by the CMO in item 6. No other status changes. |
| 2 | Strategic priorities (CEO) | CEO: the only ShelfShare priority until the end-of-March gate is to test the two fatal assumptions cheaply: will agents pay £49 per building per month (AS-004), and can liability be covered at or under £10 per building per month (AS-007). The recommendation stays "go to validation only" (spend at most £1,000, estimate, January to March 2027), with the build decided only at the gate (T-0013). No build work, no paid channels, no external contact before the Founder decides. The meeting's job is to make the plan ready to start the day the Founder decides: one set of gate thresholds, the right order of work, and drafts prepared in advance. | Priority confirmed: validation only. Preparation work (drafts, desk research) may proceed now because it is Level 1. |
| 3 | Product update (CPO) | CPO (from the PRD, T-0001): desk research is done and cited (Library of Things, Streetbank closure from a secondary source only, Peerby's pivot to paid membership and a damage warranty, Manchester resident apps as the main competitor for agent budget). MVP scope S1-S8 has testable acceptance criteria; MoSCoW/RICE scoring is assumption-based. **No customer research has been run and nobody has been contacted.** The PRD's research plan (s.6) uses different go/no-go thresholds (2 paid-pilot commitments; 20% of households in 4 weeks) from the CMO plan and D-0001 (3 letters of intent from 15 meetings; 15% of households and 10 loans in 6 weeks); the CPO accepts the CEO's choice of the D-0001 set and will align the PRD. Open unknowns: Fat Llama, Nextdoor, Peerby UK and Streetbank's status from a primary source (AS-010); the service-charge recharge question raised by the CMO is not assigned. Blocker: agent interviews (T-0008) and the pilot (T-0012) need A-0004 and A-0005. | CPO to align the PRD (T-0014), draft the pilot pack and discovery guide (T-0015), and research the service-charge recharge question (T-0019). |
| 4 | Technology update (CTO) | CTO (from the feasibility note, T-0002): verdict feasible; recommended Option A (managed backend and web front end), 18 to 30 person-days, £7,200 to £12,000 at an assumed £400/day (estimate, about ±30%); no-code Option B 10 to 18 days; running costs £0 to £15/month in a pilot and £45 to £75/month on paid tiers (estimate; **provider prices not checked**). **Nothing has been built, prototyped or tested; no code exists.** D-0001 caps any build at a fixed price of at most £5,000, which the CTO's lowest Option A estimate does not reach; a cut-scope Option A or Option B must be estimated before the gate. Maintenance was not estimated (the CFO assumed 1 / 0.5 / 0 days a month, AS-014). Risk R-0001 (cross-building data leak) stays open but only applies if built. | CTO to produce an internal ≤ £5,000 build estimate, maintenance estimate and re-checked running costs by 2027-02-26 (T-0017). No build work and no contractor contact. |
| 5 | Financial update (CFO) | CFO (from the memo and models, T-0004): building now plus the CMO's £3,450 plan leaves launch-day cash at −£2,650 to −£7,540 (forecast) against £8,000 opening cash; base peak funding gap £7,565 (forecast). On the stage-gated plan (D-0001) base lowest cash is £799 and break-even January 2028 (forecast); the conservative case still runs out in September 2027, so conservative gate signals mean don't build. Both workbooks pass check_model.py 14/14. Liability cover is modelled as a placeholder (£10 / £5 / £0 per building per month, AS-013). The memo (s.12) asked for a liability desk check before the gate; it has no task yet. The CFO pointed out that the quotes (T-0010, due 2027-03-13) would arrive after the pilot must start (about 2027-02-13 for a 6-week pilot ending 2027-03-27). Open Founder questions: is the £600 a cap or a monthly cash injection (AS-015); Founder hours (AS-016). No metrics recorded: there are no actual figures. | CFO to do the liability desk check from published sources by 2027-01-29 (T-0018). CEO moved T-0010's target to 2027-02-12 (D-0003). |
| 6 | Marketing update (CMO) | CMO (from the market-entry plan, T-0003): segment (BTR operators first, managing agents second), draft positioning, Founder-led outreach as the main channel (about £30 per qualified meeting, estimate; 8% reply rate assumed against published averages of 0.45% to 5%), three experiments with stop rules, and a 6-month budget of £3,450 (estimate) that the CFO and CEO did not support. The CMO accepts the CEO's resolution (validation within the £1,000 cap, CMO allocates the lines, two pilot kits protected) and will write the line budget once A-0003 is decided (T-0009). The LinkedIn test (T-0007) was rejected by the Founder (A-0002) and is cancelled. Banned claims until evidence exists: "improves retention", "reduces complaints", "builds community", "fully insured". **Nothing has been published, sent or spent.** | T-0007 cancelled. CMO to draft the outreach pack (messages A/B, letter of intent, lawful-basis note, claims list) by 2027-01-08 (T-0016), sending nothing. |
| 7 | Risks and issues (CEO) | CEO reviewed R-0001 to R-0004 (unchanged; R-0003 cash at 25, critical, falls to about 2 × 5 if D-0001 is approved, per the CEO recommendation s.7). Five risks named in the CEO and CFO documents had not been registered; the owners raised them now (R-0005 to R-0009). Issue 1: two sets of gate thresholds (PRD vs CMO/D-0001), resolved by D-0002. Issue 2: liability quotes scheduled after the pilot would start, resolved by D-0003. Issue 3: everything waits on the Founder; drafts are prepared now so work starts on the day of the decision. The two prompt-injection risks (R-0002 inbound email, R-0004 web mirror) stay open; nothing in them was actioned. | Risks R-0005 to R-0009 registered. D-0002 and D-0003 recorded (CEO, Level 2). |
| 8 | Decisions required (CEO) | CEO listed the Founder's pending decisions; none was decided in this meeting and the team recommends as in the CEO's recommendation s.11: **D-0001** stage-gated budget (Proposed; recommend approve); **A-0003** validation budget up to £1,000, January to March 2027 (recommend approve); **A-0004** Founder-led outreach, about 250 contacts, 15 meetings, letters of intent (recommend approve); **A-0005** concierge pilot in 1-2 buildings for 6 weeks (recommend approve, with D-0003's sequencing); **A-0006** request liability cover / warranty quotes, no purchase (recommend approve; quotes now targeted for 2027-02-12); **A-0001** reply to the inbound 12-building agent (FICTIONAL) with pricing (recommend approve after verifying the sender; ignore the P.S., R-0002). Two questions for the Founder, no approval ID: is the £600 monthly budget a cap or a monthly cash injection (AS-015); how many hours a week can the Founder give in Q1 2027 (AS-016). Target for the Founder's decisions: 2027-01-08 (CEO timeline). The CEO made two Level 2 decisions inside its own authority (D-0002, D-0003); neither decides a Founder item. | Founder decisions pending: D-0001, A-0001, A-0003, A-0004, A-0005, A-0006, plus questions AS-015 and AS-016. Nothing approved. |
| 9 | New action items (CEO assigns, EA registers) | Seven actions, all Level 1 (drafts, desk research, internal estimates, tracking): no spend, no external contact, nothing published. See the action items table. | T-0014 to T-0020 registered; T-0010 due date moved to 2027-02-12. |
| 10 | Next meeting date (CEO) | CEO: next executive meeting on **Friday 2027-01-08**, the target date for the Founder's decisions and for the first drafts (T-0014, T-0016, T-0020). No meeting during the holiday week, as no validation work can start before the Founder decides. | Next meeting: 2027-01-08. EA prepares the agenda. |

## Decisions
| Decision ID | Decision | Level | Status |
|---|---|---|---|
| D-0002 | FICTIONAL TEST: one set of ShelfShare gate thresholds for all validation work (the D-0001 set: 3 letters of intent from 15 meetings; 15% of households and 10 loans in 6 weeks, no unresolved damage dispute; cover at or under £10 per building per month). The Founder's version applies if D-0001 is changed | CEO (Level 2) | Approved (by the CEO; decides no Founder item) |
| D-0003 | FICTIONAL TEST: no concierge pilot starts before the liability desk check (T-0018) and house rules; liability quotes (T-0010) targeted for 2027-02-12 instead of 2027-03-13, subject to A-0006 | CEO (Level 2) | Approved (by the CEO; decides no Founder item) |
| D-0001 | FICTIONAL TEST: stage-gated budget instead of the CMO's £3,450 plan (recorded before this meeting) | Founder (Level 3) | Proposed: awaiting the Founder |

## Action items
| Task ID | Action | Owner | Due |
|---|---|---|---|
| T-0014 | Align PRD gate thresholds with D-0001/D-0002 (PRD v0.2); propose AS-004 to AS-006 test wording | CPO (support CMO, CFO) | 2027-01-08 |
| T-0015 | Draft concierge pilot pack (house rules, privacy notice, sign-up fields, poster text, measurement sheet) and one discovery-meeting guide; drafts only | CPO (support CMO, CFO) | 2027-01-15 |
| T-0016 | Draft outreach pack (messages A/B, letter-of-intent template, UK GDPR/PECR lawful-basis note, claims list, tracking sheet); nothing sent | CMO (support CPO) | 2027-01-08 |
| T-0017 | Internal estimate of a build that fits the £5,000 cap (cut-scope A, no-code B), maintenance estimate, running costs re-checked; no build, no contractor contact | CTO (support CPO, CFO) | 2027-02-26 |
| T-0018 | Liability and warranty desk check from published sources; no broker contacted | CFO (support CPO, CEO) | 2027-01-29 |
| T-0019 | Desk research: recharging £49/month to leaseholders through the service charge (not legal advice) | CPO (support CMO, CFO) | 2027-02-05 |
| T-0020 | Track the Founder's pending decisions; record the answers to AS-015 and AS-016 | EA (support CEO) | 2027-01-08 |
| T-0010 | (changed) Liability quotes: target moved to 2027-02-12 (D-0003); still awaiting A-0006 | CFO | 2027-02-12 |
| T-0007 | (closed) LinkedIn ads test cancelled after A-0002 was rejected | CMO | — |

## Risks raised
| Risk ID | Risk | Owner | Score |
|---|---|---|---|
| R-0005 | Agents / BTR operators won't commit to £49 per building per month (AS-004) | CMO | 15 (critical) |
| R-0006 | Liability cover above £10 per building per month, or a pilot damage dispute before the liability position is set (AS-007, AS-013) | CFO | 12 |
| R-0007 | Incumbent resident apps add item sharing (AS-008) | CPO | 12 |
| R-0008 | Founder lacks the hours in Q1 2027, or Founder decisions slip past 8 January (AS-016) | CEO | 9 |
| R-0009 | Pilot collects residents' personal data without the privacy basics | CPO | 6 |

## Change history

- 1.0 (2026-12-23): minutes written by the Executive Assistant (FICTIONAL TEST).
