---
title: Product development workflow
author: Chief Executive Officer
created: 2026-12-23
last_updated: 2026-12-23
version: 1.0
status: Approved
project: Executive operating system
sources: Founder's specification, sections 4, 7, 8
---

# Product development workflow

Triggered by `/product` and `/build`.

| Step | Owner | Support | Output | Gate |
|---|---|---|---|---|
| 1. Problem and evidence | CPO | — | PRD draft (`templates/prd.md`) | — |
| 2. Feasibility and estimate | CTO | — | Notes in the PRD; ADR if architectural | CEO approves architectural change |
| 3. Scope and acceptance criteria agreed | CPO | CTO | PRD v1.0 | CEO approves MVP scope |
| 4. Engineering breakdown into tasks | CTO | — | Tasks in the register | — |
| 5. Build on a development branch, with automated tests | CTO | — | Commits; test output | — |
| 6. Code and security review | CTO | — | Review notes in `engineering/testing/` | — |
| 7. Acceptance against criteria | CPO | — | Acceptance record (pass or fail per criterion) | — |
| 8. Release plan | CTO | CMO, CPO | `engineering/deployment/<date>-<release>.md` | **Founder approves production deploy** |
| 9. Post-release check | CTO | CPO | Verification evidence (URL, logs) | — |

A task is Completed only with evidence: commit hash, test output, acceptance record or deploy URL.
