---
title: Business validation workflow
author: Chief Executive Officer
created: 2026-12-23
last_updated: 2026-12-23
version: 1.0
status: Approved
project: Executive operating system
sources: Founder's specification, sections 4, 7, 8
---

# Business validation workflow

Triggered by `/new-idea` and `/validate`. The CEO owns the decision; each step's output is a file and a task with evidence.

| Step | Owner | Support | Output (path) | Depends on |
|---|---|---|---|---|
| 1. Frame the idea: problem, customer, hypothesis, what would make it a "no" | CEO | — | `projects/<slug>/brief.md` | — |
| 2. Market and competitor desk research (cited) | CPO | CMO | `product/research/<date>-<slug>-market.md` | 1 |
| 3. Customer problem and assumptions to test; research plan (interview guide, survey) | CPO | — | `product/research/<date>-<slug>-research-plan.md` | 1 |
| 4. Audience, segments, channels and acquisition cost assumptions | CMO | — | `marketing/research/<date>-<slug>-audience.md` | 1 |
| 5. Technical feasibility, rough architecture, build estimate | CTO | CPO | `engineering/architecture/<date>-<slug>-feasibility.md` | 1 |
| 6. Revenue model, unit economics, three-scenario model, break-even | CFO | CPO, CMO | `finance/financial-models/<slug>-model.xlsx` and memo | 2, 4, 5 |
| 7. Consolidated recommendation: go, pivot or stop, with the tests needed | CEO | all | `executive/decisions/<date>-<slug>-validation.md` (standard format) | 2 to 6 |
| 8. Founder decision | Founder | — | Decision log entry | 7 |

**Parallelism:** steps 2 to 5 run in parallel; step 6 waits for 2, 4 and 5; step 7 waits for all.

**Gates:** contacting real research participants or prospects needs Founder approval (Level 3). Until real research is
done, the recommendation says "desk research only; problem not yet validated with customers".

**Evidence standard:** every market figure cites its source and date; every unvalidated belief goes to the assumptions
register with a test.
