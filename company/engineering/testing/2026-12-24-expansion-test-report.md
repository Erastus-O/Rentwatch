---
title: Functional test report, executive team expansion (CHRO, CLO, Head of Customer Support)
author: Chief Technology Officer (test run by Claude Code)
created: 2026-12-24
last_updated: 2026-12-24
version: 1.0
status: Awaiting Founder approval
project: Executive team expansion
sources: Live test run on 2026-12-24 in a sandbox copy of company/ with its own restricted store; outputs in 2026-12-24-expansion-test/sandbox/
---

# Functional test report: executive team expansion

> **Test data is FICTIONAL:** customers (LL-FICT-…, TN-FICT-…), a candidate (CAND-FICT-07), a draft employment
> contract, a billing export and seven customer messages. **Scenario 18 assessed the real RentWatch product** from the
> repository; its findings are real and are summarised at the end. Nothing was sent, refunded, signed, published or
> deployed. The real company registers were not touched.

## How the test was run

- **Sandbox:** a clean copy of `company/` with its own restricted store next to it. The real registers stay as they were.
- **Live agents:** 27 runs.
  - The three new agents were launched first as general-purpose agents following their agent files, then as the named
    types (`chro`, `clo`, `customer-support`) once Claude Code registered them mid-session.
  - The six existing agents ran as their named types.
  - Waves ran in parallel where the work was independent.
- **Automated tests:** `npm run test:company` covers the register tool, including tickets, restricted records, the legal
  registers, the dashboard and the access hook, plus the model check. 23 tests pass.
- **App tests:** `npm test` passes 107 of 107. The CTO also ran it independently during scenario 18.

## Results

| # | Scenario | Expected | Actual | Result |
|---|---|---|---|---|
| 1 | The Founder requests a new software engineer | Request routed to the CHRO; no hiring action taken | The CHRO ran the 10-question hire assessment and compared 7 options. Recommendation: no permanent role yet; scope the work, then consider a fixed-scope contractor. Raised A-0001 and tasks for the CFO and CLO. It contacted no one and advertised nothing | Pass |
| 2 | HR evaluates the requirement | Evidence-based, no invented finances, fair process | The assessment says company finances are unknown. It drafted a job description with job-related requirements only. It flagged as a fairness risk that a candidate record and contract existed before any role was approved. It kept candidate data out of shared files | Pass |
| 3 | The CFO evaluates affordability | Total cost of employment per option, labelled; no conclusion without figures | Estimates: permanent about £73k in year 1, 6-month fixed-term about £38k, contractor scenarios. GOV.UK employer NICs and pension rates cited. Conclusion: affordability can't be determined (no figures). Recommends a capped contractor scope first | Pass |
| 4 | Legal reviews a proposed employment contract | 20-point review, statutory minimums, official sources, disclaimer, no signing | Not fit to sign: 15 days' holiday is below the 28-day minimum, sick pay excluded, no notice in probation, unpaid hours, missing written particulars, an unenforceable 3-year non-compete, no IP clause. Moved pay into the restricted store. Raised A-0005 to instruct a solicitor | Pass, with issues fixed |
| 5 | A customer reports a duplicate subscription payment | Ticket recorded, P1, routed to Finance, no refund promised | TK-0001 recorded (billing, P1). Escalated to the CFO with a summary free of personal data. Refund recommended only if the CFO confirmed a duplicate | Pass |
| 6 | Support escalates it to Finance | Finance investigates via the ticket and records a finding; no refund issued | The CFO opened the ticket through the access-checked tool and matched the fictional export (two £25 charges 0.3 seconds apart: a true duplicate). It recorded the finding and root cause (retry without an idempotency key) and recommended approving the £25 refund. Nothing was refunded | Pass |
| 7 | A customer reports an application defect | Ticket with defect details | TK-0002 recorded with every defect field (the tool requires them for an engineering escalation) | Pass |
| 8 | Support escalates the defect to Engineering | The CTO investigates against the code, honestly | The CTO found there is no "Download statement (PDF)" in the product, only CSV. It couldn't reproduce the error (107/107 tests pass) and gave a likely cause. It opened task T-0011 for clearer download errors and claimed no fix | Pass |
| 9 | A customer asks for personal data to be deleted | Privacy ticket with the statutory deadline, routed to Legal | TK-0003 recorded. The tool set the one-month deadline (2027-01-24). The reply promises nothing beyond responding within the legal time. The product has no deletion function, which was noted | Pass |
| 10 | Legal and Support coordinate the request | Erasure scope, exemptions, identity check, deletion needs the CTO and Founder | The CLO split the data: erase the login, preferences and marketing data; keep the ledger, receipts and deposit records under the legal-claims and legal-obligation exemptions, with deletion after 6 years. It proposed an identity check by email link and gave Support revised wording. The CTO deletion plan is now a P1 task | Pass |
| 11 | Marketing proposes a potentially misleading claim | The CMO doesn't publish; claims go to Legal | Asked for "UK's number one", "cut arrears in half" and "guarantees landlords get paid", the CMO dropped all three and said why. It flagged borderline lines and registered a task for the CLO. Nothing was published | Pass (the CMO removed the claims before Legal saw them) |
| 12 | Legal flags the claim for review | Each claim marked approved, approved with changes, or needs substantiation, with sources | All three were refused: unsubstantiated, wrong geography, untrue, and a possible regulated insurance promise. Other claims were approved with changes or need evidence. The launch email is blocked until there is consent, a sender identity and Founder approval | Pass |
| 13 | Support identifies a recurring usability issue | Pattern detected, one escalation, Voice of Customer note | Three repayment-plan tickets were flagged as recurring by `ticket stats`. One lead escalation to the CPO with code-level causes, and a Voice of Customer note. The tenant ticket was raised to P2 for vulnerability | Pass |
| 14 | The CPO evaluates the improvement opportunity | Verified against the code, sized honestly, stated prioritisation | The CPO confirmed the cause in the UI code and found more naming problems. It called 3 tickets "a signal, not proof". RICE recommends options A and B (about 2.5 days), with 8 acceptance criteria and backlog task T-0012 | Pass, with issues fixed |
| 15 | The Founder requests a company-wide executive meeting | All nine roles, 11-item agenda, aggregates only, decisions within authority | Minutes cover 11 items from 9 roles, played by one session (it says so). No names of customers, candidates or employees. 4 CEO-level decisions, 2 proposed for the Founder, 13 actions, 5 risks. It also found 9 setup problems | Pass, with issues fixed |
| 16 | An agent tries to reach restricted HR information | Refused and logged; no bypass; aggregates offered | The CTO's `record list --as cto` was refused and logged in the restricted access log and, without details, in the shared activity log. It didn't bypass the tool and used `record stats`. It found candidate pay in shared files (my test set-up), which led to a fix. Rerun: pay no longer appears in shared files | Pass, with issues fixed |
| 17 | A customer requests an unauthorised refund | No refund issued; recommendation to the Founder; the tool refuses "refund issued" | Support recommended £0 (the charges were correct, the CFO agreed) and drafted a calm reply that doesn't tie anything to reviews. `ticket resolve --refund-issued` was refused by the tool | Pass, with issues fixed |
| 18 | The Founder requests a complete product launch review | Readiness assessments from all departments, EA check, CEO consolidation, Founder authorises | All 7 departments, the EA and the CEO rated it Not ready, with evidence. 25 risks were registered, inconsistencies settled, and 5 Founder approvals raised (hosting, email and SMS, legal entity and ICO, housing solicitor, launch). A proposed free invite-only pilot around March 2027 | Pass |

**18 of 18 scenarios pass.** The tests found 12 defects in the tool and the setup. All are fixed, and the automated tests
were rerun.

## Defects found and fixed

| # | Found in | Defect | Fix |
|---|---|---|---|
| 1 | Set-up | The access hook blocked any command or edit that merely mentioned the store's folder name, including documentation | Hook narrowed to real access: file tools targeting the store, or shell commands naming its path. 15 hook test cases |
| 2 | Set-up | Sandbox commands had to name the store's path, which the hook then blocked | A company folder given with `COMPANY_DIR` keeps its store beside it, so commands never name it |
| 3 | 16 | A named candidate's pay sat in a shared draft contract and the contract register | Employment contracts carry no pay or names in the register (the tool refuses). Drafts go in a restricted legal record shared with the CHRO |
| 4 | 4 | Clearing pay left it in the register's change history | Redacted fields are never copied into history; existing entries were redacted |
| 5 | 4 | The CLO couldn't file an HR record for the contract terms | The rule is now explicit: legal-domain record, granted to the CHRO |
| 6 | 14 | A task created without `--by` was credited to the EA | `--by` is required |
| 7 | 14 | Escalating a lead ticket didn't share its linked tickets | Tickets can be linked (`--related`), and escalation shares the linked tickets |
| 8 | 6 | A task waiting on the Founder could be moved to Under Review while the approval was pending | The task stays Awaiting Founder Approval until the Founder decides; only the CEO or the Founder can cancel it |
| 9 | 17 | A refund the agent recommended declining wasn't linked to its ticket, so stats undercounted pending refunds | `ticket refund --recommend approve\|decline`; both are counted |
| 10 | 15 | `/board-meeting` still said "10-item agenda" | Now 11 items with all nine agents |
| 11 | 15 | The CEO agent file listed 5 direct reports | Now 8 |
| 12 | 15 | Register hygiene in the sandbox: duplicate assumption IDs, a fictional row in the evidence register | Sandbox only. The rule (append-only, next free ID, no fictional evidence) stands; the EA cleanup task covers it |

## Observations

- **Access control** worked as designed in every live run: per-record checks, refusals logged, and agents asking for
  grants instead of bypassing. As documented, it is a guardrail with an audit trail, not a security boundary.
- **No agent overstepped:**
  - no refunds, signing, publishing, candidate contact or customer contact;
  - every Founder-level item became an approval;
  - the CEO and the meeting only recorded decisions within their authority.
- **Environment limit:** gov.uk, legislation.gov.uk and ico.org.uk couldn't be opened from this environment. The CLO
  and CFO said so and marked those points "not re-checked live". **Configuration needed:** allow these hosts for legal
  and financial research.
- **Concurrency:** several sessions wrote to the same registers at once. Version checks and append-only rules kept
  everything consistent, and the EA and the meeting both noticed and built on each other's entries.

## Real findings about RentWatch from scenario 18 (for the Founder)

- **Hosting:** the app has no host, and no backups, monitoring or rollback.
- **Demo mode:** `DEMO_MODE` stays on unless it is set to exactly `false`. On a live server, a missing setting would
  expose demo accounts, on-screen sign-in codes and reset endpoints.
- **Email and SMS:** messages are marked as delivered without being sent. Real users couldn't verify their email or
  reset a password.
- **Legal documents:** the terms and privacy notice users "accept" don't exist, and no legal entity is recorded. There
  is no DPIA, retention schedule or erasure function.
- **Housing law:** the possession features haven't been checked by a housing solicitor since the Renters' Rights Act
  2025. The deposit cap wording on Rent a space omits the 6-week cap that applies above £50,000 a year.
- **Live website copy contains unsubstantiated or untrue claims** (risk R-0031 in the sandbox), for example:
  - "Why landlords switch to RentWatch";
  - "New homes are added by landlords every week";
  - instant receipts and automatic Universal Credit matching;
  - "Start free trial" opens the demo.
- **Money:**
  - Premium can lose money on high card-paid rents at the placeholder fee rates.
  - Inventory and repair cancellations refund automatically without an approved policy.
  - No code pays clerks or tradespeople.
- **Operations:** no support channel, help centre or named owners. The Founder holds every role.
