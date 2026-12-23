---
title: Executive meeting workflow
author: Chief Executive Officer
created: 2026-12-23
last_updated: 2026-12-23
version: 1.0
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

1. Review of previous action items
2. Strategic priorities
3. Product update (CPO)
4. Technology update (CTO)
5. Financial update (CFO)
6. Marketing update (CMO)
7. Risks and issues
8. Decisions required
9. New action items
10. Next meeting date

In Claude Code, the main session launches the CPO, CTO, CFO and CMO subagents in parallel for items 3 to 6, then the
CEO subagent chairs items 1, 2, 7, 8 and 10 from their updates, and the EA writes the minutes.

**After (EA):** file the minutes (`templates/meeting-minutes.md`) in `operations/meetings/YYYY-MM-DD-executive-meeting.md`;
register each action (`task add`), each decision (`decision add`; Founder-level ones stay Proposed until the Founder
approves), each risk (`risk add`); add outcomes to the company memory; regenerate the dashboard.
