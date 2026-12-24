---
title: Legal review workflow
author: Chief Legal Officer
created: 2026-12-24
last_updated: 2026-12-24
version: 1.0
status: Approved
project: Executive team expansion
sources: Founder's expansion specification, 2026-12-24
---

# Legal review workflow

Triggered by `/legal-review`, `/privacy-review`, `/terms`, `/launch-review`, and by any agent flagging a legal question.

1. **Scope** (CLO): what is being reviewed, jurisdiction (England and Wales by default), deadline, and who needs the answer.
2. **Facts** (CLO, with the owner): what the product, claim or arrangement actually does. Read the code or document; don't assume.
3. **Law** (CLO): which requirements may apply and why. Each is cited to an official source with the date checked, and labelled:
   verified requirement, guidance, contractual obligation, recommended practice, interpretation, or unresolved question.
4. **Findings and risk** (CLO): each issue becomes an entry with `legalrisk add` (severity Critical, High, Medium or Low). A Critical
   risk is escalated immediately to the CEO and the Founder.
5. **Requirements** (CLO and CPO): fixes become product requirements with acceptance criteria. The CTO estimates implementation.
6. **Marketing claims** (CLO and CMO): each claim is marked approved, approved with changes, or needing substantiation, against
   the CAP Code and consumer protection law. Unsubstantiated claims are not used.
7. **Report** (CLO): `legal/reports/<date>-<topic>-legal-review.md`, with the disclaimer, and naming the matters that need a qualified solicitor.
8. **Decision** (Founder): accepting a legal risk, publishing terms or instructing a solicitor is Level 3.
