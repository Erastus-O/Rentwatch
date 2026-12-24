---
title: Executive meeting workflow
author: Chief Executive Officer
created: 2026-12-23
last_updated: 2026-12-24
version: 1.1
status: Approved
project: Executive operating system
sources: Founder's specification, sections 4, 7, 8
---

# Executive meeting workflow

Triggered by `/board-meeting`, or weekly by `/weekly-review`.

**Before (EA):** regenerate the dashboard; list previous action items with their current status from the register;
collect pending approvals, proposed decisions and open risks; send each executive the agenda and ask for their update.

**During (CEO chairs):** each executive gives a short written update for its item (what changed, against which
objective, with evidence; blockers; decisions needed). The standing agenda:

1. CEO: business performance and strategic priorities
2. EA: previous actions and outstanding decisions
3. CPO: product performance and roadmap
4. CTO: engineering progress and technical risks
5. CFO: financial performance and expenditure
6. CMO: marketing performance and growth
7. CHRO: workforce effectiveness and recruitment
8. CLO: legal risks and compliance
9. Head of Customer Support: customer experience and recurring issues
10. CEO: consolidation (risks and issues, decisions required, unresolved disagreements)
11. EA: new action items, dependencies and the next meeting date

In Claude Code, the main session launches the CPO, CTO, CFO, CMO, CHRO, CLO and Head of Support subagents in parallel for
items 3 to 9, then the CEO subagent chairs items 1 and 10 from their updates, and the EA covers items 2 and 11 and writes the minutes.

**Confidentiality:** updates use aggregated figures only (`ticket stats`, `record stats`). Named employees, candidates,
customers and legal matters are never discussed in the shared minutes. Where a decision needs them, the owner briefs the
Founder separately, and the minutes record only "confidential item, briefed to the Founder".

**After (EA):** record decisions, assigned responsibilities, deadlines, dependencies, outstanding approvals, unresolved
disagreements and follow-ups; file the minutes (`templates/meeting-minutes.md`) in `operations/meetings/YYYY-MM-DD-executive-meeting.md`;
register each action (`task add`), each decision (`decision add`; Founder-level ones stay Proposed until the Founder
approves), each risk (`risk add`); add outcomes to the company memory; regenerate the dashboard.
