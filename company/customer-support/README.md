---
title: Customer Support and Customer Experience
author: Head of Customer Support
created: 2026-12-24
last_updated: 2026-12-24
version: 1.0
status: Approved
project: Executive team expansion
sources: Founder's expansion specification, 2026-12-24
---

# Customer Support and Customer Experience

Owner: Head of Customer Support (`@SUPPORT`, `.claude/agents/customer-support.md`). Reports to the CEO.

## Standard operating procedures

| Procedure | File |
|---|---|
| Handling and routing a customer issue (10 steps) | `workflows/customer-support.md` |
| Complaints | `workflows/complaint-management.md` |
| Incidents (P0) | `workflows/incident-escalation.md` |

## Templates

`templates/support-reply.md`, `engineering-escalation.md`, `kb-article.md`, `voice-of-customer.md`, `support-agent-prompt.md`.

## Rules

- Every contact is a ticket in the restricted store: `node company/tools/exec.mjs ticket add --as support …`.
- No channel is configured today. Replies are drafts; the Founder sends them, unless a communication policy is approved.
- Never mark an unresolved issue Resolved (the tool requires resolution and evidence). Never promise times the company
  can't meet. Never issue refunds, discounts or billing changes. Never ask for passwords, card numbers, security or one-time codes.
- Verify identity through the approved process before discussing an account (process to be approved: see service levels).
- Respect cancellations. No deceptive retention.
