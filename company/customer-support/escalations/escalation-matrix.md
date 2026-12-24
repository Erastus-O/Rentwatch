---
title: Support escalation matrix
author: Head of Customer Support
created: 2026-12-24
last_updated: 2026-12-24
version: 1.0
status: Approved
project: Executive team expansion
sources: Founder's expansion specification, 2026-12-24
---

# Support escalation matrix

| Issue | Route to | Also inform | How |
|---|---|---|---|
| Product usability issue | CPO | — | `ticket escalate --to cpo` |
| Software defect | CTO | CPO | `ticket escalate --to cto` with all defect fields |
| Payment discrepancy | CFO | — | `ticket escalate --to cfo` |
| Refund request | CFO (review), then Founder (decision) | — | `ticket refund` (raises a Founder approval) |
| Misleading marketing communication | CMO | CLO | `ticket escalate --to cmo` |
| Privacy complaint or data request | CLO | CTO | `ticket escalate --to clo` (one-month statutory deadline recorded) |
| Contractual dispute or legal threat | CLO | CEO | `ticket escalate --to clo` |
| Employee conduct complaint | CHRO and CLO | CEO | `ticket escalate --to chro`, then the CHRO grants the CLO access |
| Serious company-wide incident (P0) | CEO, CTO | CLO; Founder | `workflows/incident-escalation.md` |
