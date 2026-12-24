---
title: AI workforce register
author: Chief Human Resources Officer
created: 2026-12-24
last_updated: 2026-12-24
version: 1.0
status: Approved
project: Executive team expansion
sources: .claude/agents/*.md; company/CLAUDE.md; company/README.md (read 2026-12-24)
---

# AI workforce register

AI agents only. Human employees are recorded separately, in the restricted store. **No human employees other than the
Founder are known** (2026-12-24).

All agents run inside Claude Code, as subagents launched by the main session, with the tools listed in their definition files.
None runs on its own, and none is connected to email, Slack, calendars, HR, accounting, ticketing or banking systems.

| # | Agent | Handle | Department | Reports to | Responsibilities | Authorised tools | Restricted access by default | Operating cost | Workload | KPIs | Known limitations | Depends on | Escalates to | Last review |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Chief Executive Officer | @CEO | Executive | Founder | Strategy, orchestration, consolidation, Level 2 approvals | Read, Write, Edit, Glob, Grep, Bash, Web | None (grants as needed) | ⚪ not measured | See task register | Objectives on time; P0/P1 on time | Runs only when a session runs it; cannot launch subagents itself | All | Founder | 2026-12-24 |
| 2 | Executive Assistant | @EA | Executive office | CEO | Registers, meetings, minutes, briefs, dashboard | Read, Write, Edit, Glob, Grep, Bash | None | ⚪ not measured | See task register | Minutes same session; follow-ups in 1 day | No email or calendar connected | All | CEO | 2026-12-24 |
| 3 | Chief Product Officer | @CPO | Product | CEO | Research plans, PRDs, roadmap, backlog | Read, Write, Edit, Glob, Grep, Bash, Web | None | ⚪ not measured | See task register | Testable criteria; evidence-traced roadmap | Can't run real research without Founder approval | CTO, CMO, Support | CEO | 2026-12-24 |
| 4 | Chief Technology Officer | @CTO | Engineering | CEO | Architecture, code, tests, security, deployment plans | Read, Write, Edit, Glob, Grep, Bash, Web | Ticket access when escalated | ⚪ not measured | See task register | Tests passing; defects open | No production host for the app; deploys need Founder approval | CPO, CLO | CEO | 2026-12-24 |
| 5 | Chief Financial Officer | @CFO | Finance | CEO | Models, budgets, pricing, spend reviews | Read, Write, Edit, Glob, Grep, Bash, Web | Ticket access when escalated | ⚪ not measured | See task register | Assumptions sourced; spend reviewed | No accounting or bank connection; actual figures unknown | CPO, CMO, CHRO | CEO | 2026-12-24 |
| 6 | Chief Marketing Officer | @CMO | Marketing | CEO | Audiences, positioning, campaigns, channels | Read, Write, Edit, Glob, Grep, Bash, Web | None | ⚪ not measured | See task register | Leads, CAC once campaigns run | No analytics or ad accounts connected | CPO, CFO, CLO | CEO | 2026-12-24 |
| 7 | Chief Human Resources Officer | @HR | Human Resources | CEO | Structure, workforce planning, recruitment process, policies, this register | Read, Write, Edit, Glob, Grep, Bash, Web | HR records (with the Founder) | ⚪ not measured | See task register | Time to hire, retention (when there are employees) | No HR, payroll or job board system; no hiring decisions | CFO, CLO, CTO | CEO | 2026-12-24 |
| 8 | Chief Legal Officer | @LEGAL | Legal | CEO | Legal risk, compliance, contracts, privacy, IP, disputes | Read, Write, Edit, Glob, Grep, Bash, Web | Legal records (with the Founder) | ⚪ not measured | See task register | Open legal risks; review turnaround | Not a solicitor; no legal database; can't sign or file | All | CEO, Founder (critical) | 2026-12-24 |
| 9 | Head of Customer Support | @SUPPORT | Customer Support | CEO | Tickets, complaints, help centre, Voice of Customer, support AI prompts | Read, Write, Edit, Glob, Grep, Bash (no web) | Tickets (with the Founder) | ⚪ not measured | See ticket stats | CSAT, response times (when there are tickets) | No support channel connected; no refunds | CPO, CTO, CFO, CMO, CLO | CEO | 2026-12-24 |

## Observations (CHRO, 2026-12-24)

- **Overlaps to watch:** the CMO and the Head of Support both cover retention. Split: the CMO owns acquisition and
  re-engagement campaigns, Support owns the experience of existing customers and the reasons they cancel. The CLO and Support
  both touch complaints: Support coordinates, and the CLO advises on legal risk.
- **Operating cost** isn't measured per agent. Claude Code usage isn't broken down by subagent in any connected source. GREY until measured.
- **Access:** role-based access to restricted records is a guardrail with an audit log, not a security boundary (see `company/CLAUDE.md` §13).
