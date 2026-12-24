---
title: Customer support workflow
author: Head of Customer Support
created: 2026-12-24
last_updated: 2026-12-24
version: 1.0
status: Approved
project: Executive team expansion
sources: Founder's expansion specification, 2026-12-24
---

# Customer support workflow

Every customer issue follows these 10 steps. **Customer Support coordinates customer communication throughout.**

| Step | Who | What | Tool |
|---|---|---|---|
| 1 | Support | Receive and record the issue | `ticket add --as support --customer-ref … --channel … --category … --description … --impact … --priority …` |
| 2 | Support | Category, severity, customer impact, required response; P0 → `incident-escalation.md` | `ticket update --status Open` |
| 3 | Support | Within Support's authority? (questions, how-to, known fixes) → go to step 6 | — |
| 4 | Support | Route to the specialist (`customer-support/escalations/escalation-matrix.md`) | `ticket escalate --to <dept>` (grants access to this ticket; opens a task) |
| 5 | Receiving department | Investigate and record findings | `ticket finding --as <dept> --text …` |
| 6 | Support | Consolidate the findings; draft the reply (`templates/support-reply.md`) | Draft file |
| 7 | Support | Get any approval needed: every external reply until a communication policy is approved; refunds always: every refund request, recommended or not, goes through `ticket refund --recommend approve\|decline` so it stays linked to the ticket | `approval add` / `ticket refund` |
| 8 | Founder or Support | Send through an **authorised, configured** channel (none today: the Founder sends) | — |
| 9 | Support | Confirm the outcome; record the resolution and evidence | `ticket resolve --resolution … --evidence …` |
| 10 | Support | Prevent recurrence: root cause, Voice of Customer, task for the owning department | `ticket update --root-cause …`; `/customer-feedback` |

## Safe handling

- Verify identity before discussing account details.
- Never request passwords, full card numbers, security codes or one-time codes.
- Collect only non-sensitive diagnostics, and redact evidence.
- Tenants in arrears may be under severe stress. If someone mentions risk of harm, give the relevant emergency or support
  information, and escalate to the CEO the same day.
