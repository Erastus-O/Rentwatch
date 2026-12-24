---
title: "Launch readiness assessment: Product (CPO)"
author: Chief Product Officer
created: 2026-12-24
last_updated: 2026-12-24
version: 0.1
status: Under review
project: Launch readiness review (/launch-review), functional test
sources: /home/user/Rentwatch README.md, CLAUDE.md, web/, src/, test/ (read 2026-12-24); `npm test` equivalent run 2026-12-24 (107 pass, 0 fail); company/product/ (requirements, roadmaps, specifications folders empty); product/backlog/2026-12-24-repayment-plan-findability.md; `ticket stats` and `ticket list --as cpo` 2026-12-24; company-profile.md; shared-knowledge/assumptions-register.md
---

# Launch readiness assessment: Product (CPO), RentWatch app and website

Ticket figures below come from the test company's register and are **FICTIONAL TEST DATA**. No real customer, user or
research participant was contacted or studied. There are no customer or usage figures (onboarding section C has none;
AS-003).

| Field | Answer |
|---|---|
| Readiness status | **Not ready** |
| Supporting evidence | **For:** 107 of 107 automated tests pass, including the FRD release tests (`test/release.test.js`), plans, receipts, chargebacks, transfer, ending and the website (run 2026-12-24, in-memory database). The feature set the Founder lists (rent account, payments, repayment plans, compliance evidence, listings, inventories, repairs, transfer) exists in `web/` and `src/`. **Against:** (1) No approved PRD, specification, MVP definition or roadmap in `company/product/` (folders hold only READMEs). The README cites "product requirements, functional requirements and product specification v0.1, 18 December 2026", but they aren't in the repository, so I can't accept features against criteria; tests passing is not product acceptance. (2) README "Before a live release": housing solicitor validation of legal wording and dates, real TOTP MFA, real email and SMS, encrypted document storage with upload scanning, Stripe live-mode trial, named owners for paused contact and court deadlines: all open. README "What is simulated": no real email/SMS, bank feed, DWP link or court submission; outside demo mode without Stripe keys, online payments are refused. (3) The app has no host; the website's sign-in and sign-up buttons open the clickable demo (CLAUDE.md, AS-004). (4) Insurance is switched off (`INSURANCE_ON`). |
| Outstanding issues | **P1** No product baseline: write the MVP PRD with testable acceptance criteria, or import the 18 December documents, and get the MVP scope approved by the CEO. **P1** Core user journeys depend on simulated services: a tenant can't receive a shortfall notice, receipt or invite by email or SMS, and landlord MFA is a demo code. **P1** Legal templates and possession wording are not solicitor-validated (CLO to assess). **P3** TK-0004 repayment plan findability: confirmed in code (inconsistent "Payment plan" / "Repayment plan" naming, no route from Details or Account, hidden button not explained); fix A+B (about 2.5 days, CTO to confirm) is not built. **Unknown to the CPO:** 7 tickets open, 5 overdue, 1 categorised as a defect, 1 complaint (`ticket stats`). Only TK-0004 is visible to me, so I can't judge whether the defect blocks launch. Support must share it. |
| Identified risks | No risk-register entries yet (register empty). Proposed: launching features with no agreed acceptance criteria (rework, failed acceptance); tenants missing arrears notices if messaging is not real (harm to tenants in arrears, legal standing for landlords); repayment plan not found, so a tenant's arrears grow (AS-006, AS-007); no analytics to measure launch success (AS-003). Legal risks LR-0001 to LR-0003 are not product risks. |
| Recommended actions | 1. CPO: draft the MVP PRD (scope, acceptance criteria, success metrics) and send it to the CEO for approval; recommend that launch is the landlord and tenant rent account plus repayment plans, with insurance off and possession limited to working notes. 2. CTO: real email and SMS, TOTP MFA, a hosted app, and a Stripe test-mode run; evidence for each. 3. CLO: solicitor validation plan for legal wording. 4. CTO: build TK-0004 fix A+B; CPO accepts it against the brief's criteria 1 to 8. 5. Support: share the defect ticket (category only, no personal data) with the CPO for triage. 6. CMO and CTO: set up analytics so the day 1, 7 and 30 metrics can be measured. 7. CPO: re-assess after 1 to 4; recruiting a usability test needs Founder approval. |
| Responsible owner | CPO (overall product readiness, actions 1, 4 acceptance, 7); CTO (2, 4 build); CLO (3); Head of Support (5); CMO (6) |
| Target completion date | PRD to the CEO by 2027-01-08; re-assessment by 2027-01-29, depending on CTO hosting and messaging dates (not yet set) |

## Change history

- 0.1 (2026-12-24): created by the CPO for the launch readiness review.
