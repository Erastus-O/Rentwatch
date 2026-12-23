---
title: Product launch workflow
author: Chief Executive Officer
created: 2026-12-23
last_updated: 2026-12-23
version: 1.0
status: Approved
project: Executive operating system
sources: Founder's specification, sections 4, 7, 8
---

# Product launch workflow

Triggered by `/launch`. The CEO coordinates; every external action is a Founder approval.

| Step | Owner | Support | Output | Gate |
|---|---|---|---|---|
| 1. Launch readiness: features accepted, known defects, support plan | CPO | CTO | Readiness checklist | — |
| 2. Technical readiness: production host, monitoring, backups, rollback, security review | CTO | — | `engineering/deployment/<date>-launch-plan.md` | Founder approves infrastructure spend |
| 3. Positioning, messaging, launch content, channels | CMO | CPO | `marketing/campaigns/<date>-launch.md` | CEO approves positioning |
| 4. Launch budget and forecast | CFO | CMO | Budget and model scenario | Founder approves budget |
| 5. Legal and compliance check (claims, privacy, terms) | CEO | CMO, CTO | Checklist; external adviser if needed | Founder approves |
| 6. Go/no-go meeting | CEO | all | Minutes and decision | **Founder approves the launch** |
| 7. Deploy to production | CTO | — | Deploy record, verified URL | **Founder approves deploy** |
| 8. Publish and announce | CMO | — | Published items list | **Founder approves each publication** |
| 9. Measure (day 1, 7, 30): real metrics only | CMO, CFO, CPO | EA | Dashboard metrics with sources | — |
| 10. Launch retrospective | CEO | all | Lessons learned entry | — |
