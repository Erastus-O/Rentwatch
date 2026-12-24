---
title: Proposed service levels
author: Head of Customer Support
created: 2026-12-24
last_updated: 2026-12-24
version: 0.1
status: Awaiting Founder approval
project: Executive team expansion
sources: Founder's expansion specification, 2026-12-24
---

# Proposed service levels

**Proposed internal targets only.** Nothing here may be promised to customers until the Founder confirms staffing, hours and
service levels. Today no support channel is configured and no one staffs support, so the realistic commitment is
"we aim to reply within one business day".

| Priority | Examples | First reply target | Escalate |
|---|---|---|---|
| P0 Critical | Suspected data exposure; widespread outage; widespread payment failure; account security incident | 15 minutes during staffed or properly configured automated coverage | Immediately: CTO, CEO, CLO (`workflows/incident-escalation.md`) |
| P1 High | Can't access a paid service; incorrect or duplicate charge; significant malfunction; time-sensitive complaint | 1 hour during support hours | Department as routed |
| P2 Medium | Single feature fault; subscription query needing investigation; non-critical difficulty | 4 business hours | As routed |
| P3 Low | General enquiry; feature suggestion; guidance; feedback | 1 business day | — |

The register tool uses these targets to compute each ticket's first-reply deadline and counts tickets past it.

## Decisions needed from the Founder

1. Support hours and who staffs them (the Founder, a contractor, or an approved automated channel).
2. Which channels to open first (for example a support email address and in-app messages).
3. An identity verification process before account details are discussed (for example replying only to the account's registered email).
4. Whether to approve a communication policy for routine replies (`communication-policy.md`).
