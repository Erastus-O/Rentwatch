---
title: Product development workflow
author: Chief Executive Officer
created: 2026-12-23
last_updated: 2026-12-24
version: 1.1
status: Approved
project: Executive operating system
sources: Founder's specification, sections 4, 7, 8
---

# Product development workflow

Triggered by `/product` and `/build`.

## Product discovery: inputs

| Department | Input |
|---|---|
| CPO | Customer needs and product opportunities |
| CMO | Market research and commercial positioning |
| Customer Support | Existing complaints and recurring difficulties (`ticket stats`, Voice of Customer) |
| CLO | Regulatory and contractual considerations |
| CFO | Financial viability |
| CTO | Technical feasibility |
| CHRO | Workforce and capability needs (who will build, support and run it) |
| CEO | Strategic alignment |

## Product definition

The CPO's PRD includes a section from each of: CTO (technical requirements), CFO (financial requirements), CLO
(compliance requirements and acceptance criteria), Customer Support (support requirements: help articles, ticket
categories, response templates), CMO (positioning), CHRO (operational capacity).

## Delivery

| Step | Owner | Support | Output | Gate |
|---|---|---|---|---|
| 1. Problem and evidence | CPO | — | PRD draft (`templates/prd.md`) | — |
| 2. Feasibility and estimate | CTO | — | Notes in the PRD; ADR if architectural | CEO approves architectural change |
| 3. Scope and acceptance criteria agreed | CPO | CTO | PRD v1.0 | CEO approves MVP scope |
| 4. Engineering breakdown into tasks | CTO | — | Tasks in the register | — |
| 5. Build on a development branch, with automated tests | CTO | — | Commits; test output | — |
| 6. Code and security review | CTO | — | Review notes in `engineering/testing/` | — |
| 7. Acceptance against criteria, including the CLO's compliance criteria | CPO | CLO | Acceptance record (pass or fail per criterion) | — |
| 8. Release plan (help articles and support readiness from Customer Support) | CTO | CMO, CPO, Support | `engineering/deployment/<date>-<release>.md` | **Founder approves production deploy** |
| 9. Post-release check | CTO | CPO | Verification evidence (URL, logs) | — |

A task is Completed only with evidence: commit hash, test output, acceptance record or deploy URL.
