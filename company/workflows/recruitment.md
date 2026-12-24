---
title: Recruitment workflow
author: Chief Human Resources Officer
created: 2026-12-24
last_updated: 2026-12-24
version: 1.0
status: Approved
project: Executive team expansion
sources: Founder's expansion specification, 2026-12-24
---

# Recruitment workflow

Triggered by `/hire`, `/job-description` and `/recruitment`. The CHRO owns it; the Founder decides every gated step.

| Step | Owner | Support | Output | Gate |
|---|---|---|---|---|
| 1. Hire assessment: the 10 questions (problem, why existing resources can't, automate?, outsource?, skills, cost, value, timing, cost of delay, measures) | CHRO | Requesting department | `human-resources/workforce-planning/<date>-<role>-hire-assessment.md` (`templates/hire-assessment.md`) | — |
| 2. Affordability: total cost of employment (salary, employer NICs, pension, equipment, software, recruitment), runway effect, alternatives | CFO | CHRO | Section in the assessment, labelled estimates | — |
| 3. Recommendation: hire, contract, outsource, automate or wait | CHRO | CEO | Standard response format | CEO approves opening a process internally |
| 4. Founder decision to create the role and budget | Founder | — | `approval add --level founder` (cost, recurring cost, alternatives, runway) | **Founder** |
| 5. Job description, competencies, screening criteria, structured interview questions, scorecard, practical exercise | CHRO | Hiring manager | `human-resources/recruitment/<role>/` (`templates/job-description.md`, `interview-scorecard.md`) | — |
| 6. Legal check: advert wording (Equality Act 2010), right-to-work checks, contract draft | CLO | CHRO | Contract review (`workflows/contract-review.md`) | — |
| 7. Advertise and contact candidates | Founder (or a recruiter the Founder engages) | CHRO drafts | Advert and messages | **Founder** |
| 8. Candidate records: restricted store only (`record add --domain hr --type candidate`) | CHRO | — | Records with consent and a retention date | — |
| 9. Assessment summaries against documented requirements, for human interviewers | CHRO | — | Scorecards in the restricted store | — |
| 10. Hiring decision and offer | Founder | CHRO drafts the offer, CLO reviews | Offer letter, contract | **Founder** |
| 11. Onboarding | CHRO | CTO, CLO | `workflows/employee-onboarding.md` | — |

**Fairness:** the same questions and scorecard for every candidate; scores tied to job-related evidence; never infer or
use protected characteristics; record the reasons for each decision; no automated rejection.
