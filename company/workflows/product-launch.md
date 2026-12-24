---
title: Product launch workflow
author: Chief Executive Officer
created: 2026-12-23
last_updated: 2026-12-24
version: 1.1
status: Approved
project: Executive operating system
sources: Founder's specification, sections 4, 7, 8
---

# Product launch workflow

Triggered by `/launch` and `/launch-review`. The CEO coordinates; every external action is a Founder approval.

## Launch readiness review (`/launch-review`)

Before recommending a launch, each department gives an assessment (`templates/launch-readiness.md`) with: readiness status
(Ready, Ready with conditions, Not ready), supporting evidence, outstanding issues, risks, recommended actions, owner and
target date.

| Department | Assesses |
|---|---|
| CPO | Product readiness: features accepted against criteria, known defects |
| CTO | Technical readiness: hosting, monitoring, backups, rollback, security review, tests |
| CFO | Financial readiness: budget, pricing set up, payment flows tested, runway |
| CMO | Marketing readiness: positioning, content, channels, substantiated claims |
| CHRO | Operational and workforce readiness: who supports, runs and fixes it, and at what hours |
| CLO | Legal risk and compliance: terms, privacy notice, cancellation and refunds, consumer law, marketing claims, sector law |
| Customer Support | Support readiness: channel, help centre, templates, escalation matrix, service levels approved |
| EA | Documentation and outstanding actions |
| CEO | Overall business readiness, and the consolidated recommendation |

**The Founder gives final launch authorisation.** Any department marked Not ready blocks the recommendation unless the
Founder accepts the risk in writing (a decision record).

## Launch steps

| Step | Owner | Support | Output | Gate |
|---|---|---|---|---|
| 1. Launch readiness review (above) | CEO | all | `executive/decisions/<date>-launch-readiness.md` | — |
| 2. Technical readiness | CTO | — | `engineering/deployment/<date>-launch-plan.md` | Founder approves infrastructure spend |
| 3. Positioning, messaging, launch content, channels | CMO | CPO, CLO | `marketing/campaigns/<date>-launch.md` | CEO approves positioning |
| 4. Launch budget and forecast | CFO | CMO | Budget and model scenario | Founder approves budget |
| 5. Legal and compliance assessment | CLO | CPO, CTO, CMO | `legal/reports/<date>-launch-legal-assessment.md` | Founder approves |
| 6. Support readiness | Support | CPO, CLO | Help centre, templates, service levels | Founder approves the service levels and policy |
| 7. Go/no-go meeting | CEO | all | Minutes and decision | **Founder authorises the launch** |
| 8. Deploy to production | CTO | — | Deploy record, verified URL | **Founder approves the deploy** |
| 9. Publish and announce | CMO | — | Published items list | **Founder approves each publication** |
| 10. Measure (day 1, 7 and 30): real metrics only, including tickets | CMO, CFO, CPO, Support | EA | Dashboard metrics with sources | — |
| 11. Launch retrospective | CEO | all | Lessons learned entry | — |
