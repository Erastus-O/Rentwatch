---
title: Legal, Risk and Compliance
author: Chief Legal Officer
created: 2026-12-24
last_updated: 2026-12-24
version: 1.0
status: Approved
project: Executive team expansion
sources: Founder's expansion specification, 2026-12-24
---

# Legal, Risk and Compliance

Owner: Chief Legal Officer (`@LEGAL`, `.claude/agents/clo.md`). Reports to the CEO. **An AI legal research and drafting
assistant, not a solicitor. Nothing here is legal advice or creates legal professional privilege.**

## Standard operating procedures

| Procedure | File |
|---|---|
| Legal review (products, marketing claims, decisions) | `workflows/legal-review.md` |
| Contract review (20 points) | `workflows/contract-review.md` |
| Compliance review (regulatory applicability) | `workflows/compliance-review.md` |

## Templates

`templates/contract-review.md`, `regulatory-assessment.md`, `privacy-assessment.md`, `legal-risk-entry.md`.

## Registers

- Legal risks: `node company/tools/exec.mjs legalrisk add|update|list` (view: `legal/risk-register/legal-risk-register.md`).
- Contracts: `node company/tools/exec.mjs contract add|set|list` (view: `legal/contracts/contract-register.md`).
- Disputes and sensitive matters: restricted store, `record add --domain legal --as clo`.

## Rules

- Jurisdiction: England and Wales unless stated. Every material conclusion cites an official source with the date checked.
- Label each point: verified requirement, guidance, contractual obligation, recommended practice, interpretation, unresolved.
- Never invent law, cases or permissions. Never guarantee compliance. Never sign, file, settle or commit (Level 3).
- Critical legal risks go to the CEO and the Founder immediately.
