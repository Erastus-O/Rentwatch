---
title: Contract review workflow
author: Chief Legal Officer
created: 2026-12-24
last_updated: 2026-12-24
version: 1.0
status: Approved
project: Executive team expansion
sources: Founder's expansion specification, 2026-12-24
---

# Contract review workflow

Triggered by `/contract-review`.

1. Record the contract: `node company/tools/exec.mjs contract add --by clo --status "Under review" …`.
2. Review all 20 points with `templates/contract-review.md`:
   - parties, purpose, scope;
   - financial obligations, payment terms;
   - deliverables, performance;
   - liability, indemnities;
   - confidentiality, IP, data protection;
   - termination, renewal;
   - disputes, governing law;
   - unfavourable clauses, missing protections, amendments;
   - matters needing a solicitor.
3. The CFO reviews the financial exposure. The CHRO reviews employment terms, for employment contracts. The CTO reviews data and security terms where relevant.
4. Write the report in `legal/contracts/<date>-<contract>-review.md` (no personal data; a candidate is "the candidate").
   **Employment contracts:** the draft itself (with pay and the person's details) lives in the restricted store as a legal
   record (`record add --domain legal --type employment-contract`), shared with the CHRO (`record grant --to chro`). The shared register and review carry only the record ID, and pay as a band if needed. The tool refuses pay on an
   employment contract in the register.
5. Move the contract to `Awaiting Founder approval` and raise `approval add --level founder`.
6. **Only the Founder signs** (`contract set … --status Active --by founder`). Renewal and notice dates feed the dashboard.
