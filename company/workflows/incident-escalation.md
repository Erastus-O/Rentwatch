---
title: Incident escalation workflow
author: Head of Customer Support
created: 2026-12-24
last_updated: 2026-12-24
version: 1.0
status: Approved
project: Executive team expansion
sources: Founder's expansion specification, 2026-12-24
---

# Incident escalation workflow

Triggered by `/incident`, or by any P0 ticket: suspected data exposure, widespread outage, widespread payment failure,
or an account security incident.

| Minute | Step | Owner |
|---|---|---|
| 0 | Record the P0 ticket (the tool logs a P0 escalation notice) | Support |
| 0 to 15 | Tell the CTO, the CEO and, for data, security or payment matters, the CLO; open an incident note in `customer-support/escalations/<date>-incident.md` (no personal data) | Support |
| 15 | Acknowledge affected customers with a holding message, Founder-approved (pre-approve one in the communication policy) | Support |
| ASAP | Contain and diagnose; record a timeline | CTO |
| Within 72 hours of awareness | **Personal data breach:** the CLO assesses whether the ICO must be notified (UK GDPR Art. 33) and whether individuals must be told (Art. 34); the Founder decides and submits | CLO, Founder |
| Payments | Check with the payment provider; the CFO quantifies the impact; no refunds or credits without the Founder | CFO |
| Resolution | Customer update; tickets resolved with evidence | Support |
| Within 5 working days | Post-incident review: cause, impact, fixes, lessons learned, risks | CEO |
