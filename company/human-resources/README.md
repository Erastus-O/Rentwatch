---
title: Human Resources and People Operations
author: Chief Human Resources Officer
created: 2026-12-24
last_updated: 2026-12-24
version: 1.0
status: Approved
project: Executive team expansion
sources: Founder's expansion specification, 2026-12-24
---

# Human Resources and People Operations

Owner: Chief Human Resources Officer (`@HR`, `.claude/agents/chro.md`). Reports to the CEO.

## Standard operating procedures

| Procedure | File |
|---|---|
| Deciding whether to hire (10 questions, CFO affordability) and recruiting | `workflows/recruitment.md` |
| Employee onboarding | `workflows/employee-onboarding.md` |
| Employee offboarding | `workflows/employee-offboarding.md` |

## Templates

`templates/hire-assessment.md`, `job-description.md`, `interview-scorecard.md`, `onboarding-plan.md`, `hr-monthly-report.md`.

## Rules

- Fair, structured, documented hiring against written job requirements. Never infer or use protected characteristics (Equality Act 2010).
- No agent hires, rejects, promotes, disciplines, dismisses or changes pay. Every such decision is the Founder's (Level 3).
- Personal records (employees, candidates, pay, performance, grievances) live only in the restricted store:
  `node company/tools/exec.mjs record add --domain hr --as chro …`. Access: Founder and CHRO; others only by grant.
- Policies are drafts until the CLO has reviewed them and the Founder has approved them.
- AI agents and human employees are kept separate in all workforce records.
