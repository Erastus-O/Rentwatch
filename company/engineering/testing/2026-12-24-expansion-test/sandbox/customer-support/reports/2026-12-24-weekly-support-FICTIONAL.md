---
title: Weekly support report, week ending 24 December 2026 (FICTIONAL TEST DATA)
author: Head of Customer Support
created: 2026-12-24
last_updated: 2026-12-24
version: 0.1
status: Draft
project: Executive team functional test (customer support)
sources: ticket stats (register tool, 2026-12-24); approval list; task list; legal risk register; product/backlog/2026-12-24-repayment-plan-findability.md; customer-support/customer-feedback/2026-12-24-voc-repayment-plans-FICTIONAL.md
---

# Weekly support report, week ending 24 December 2026 (FICTIONAL)

**FICTIONAL TEST DATA. Aggregates only: no names, accounts or ticket contents.** One day of data (24 December), so
the figures are a signal, not a trend.

## 1. Volume and status (`ticket stats`)

| Measure | Value |
|---|---|
| Tickets received | 7 |
| Open | 7 |
| Resolved | 0 (no reply can be sent until the Founder approves A-0004) |
| Overdue against proposed targets | 0 according to the tool (see note) |
| P0 critical | 0 |
| Complaints | 1 |
| Privacy requests open | 1 (statutory deadline 2027-01-24) |
| Refunds pending a Founder decision | 2: one recorded on its ticket (£25), one raised as a separate approval (£0 recommended); `ticket stats` counts only the first |
| By category | usability 3, billing 1, defect 1, privacy 1, complaint 1 |
| Status | Awaiting Internal Review 6, Escalated 1 |
| First response time, resolution time, CSAT, NPS, CES | GREY: no reply sent, no survey |

Note: no first reply has been sent for any ticket. Against the **proposed** targets (P1 1 hour, P2 4 business hours),
the P1 and P2 tickets are past, or about to pass, their first-reply target (due 10:00 and 13:00 on 24 December), even though the tool, which checks by date, shows none overdue. The cause is that
no support channel is configured and no communication policy is approved, so every reply waits for the Founder.

## 2. Department findings received this week

| Department | Tickets | Outcome |
|---|---|---|
| CFO | 2 | One true duplicate charge (refund of £25 recommended). One set of correct charges disputed after cancellation (no refund recommended; goodwill cap £25 if the Founder chooses) |
| CTO | 1 | Reported fault not reproduced; the control described doesn't exist; more information needed from the customer |
| CLO | 1 | Erasure request: controller/processor split, identity method, what to erase and keep, reply wording |
| CPO | 1 (covers 3) | Repayment plan findability confirmed; consistent naming and signposts accepted for the backlog |

## 3. Recurring issues

| Issue | Count | Owner | Action |
|---|---|---|---|
| Repayment plan hard to find (landlords and tenants) | 3 of 7 contacts | CPO, CTO to build | Accepted (Options A+B); build task T-0012; help article to follow after release |
| Billing disputes (duplicate charge; refund after cancellation) | 2 | CFO, CTO | Duplicate: idempotency check T-0014. Disputes: refund policy T-0015 |
| Download errors and demand for a PDF statement | 1 | CTO, CPO | Clearer download errors T-0011; PDF statement recorded as a feature request for the CPO |

## 4. Policy and capability gaps

| Gap | Effect this week | Owner | Action |
|---|---|---|---|
| **No refund and cancellation policy** | Every refund is a case-by-case Founder decision; a complaint under pressure has no policy answer | CFO (drafts), CLO (consumer rights), Founder (approves) | T-0015; CLO asked about consumer status for the open complaint (T-0013); LR-0007 |
| **No identity verification procedure** | Replies can only go to the registered email or in-app; data-rights requests rely on case-by-case CLO advice | CLO (drafts), Support, CTO; Founder approves | T-0016; LR-0004 |
| No support channel and no communication policy | No first reply sent; targets missed | Founder (channel, hours, policy) | Decision pending; see the launch review |
| No erasure or anonymisation function and no retention schedule | Erasure request can't be fully carried out | CTO (build), CLO (retention periods) | LR-0004, LR-0001; deadline 2027-01-24 |
| Refund approvals not linked to tickets | A refund approval raised outside `ticket refund` isn't counted in `refundsPending` | Support (process), CTO (tool) | From now on, raise refund decisions with `ticket refund` |

## 5. Decisions needed from the Founder

1. A-0004: approve sending the consolidated replies (v0.2 of the draft replies file).
2. A-0002: £25 refund of the duplicate charge (CFO recommends approval).
3. A-0003: refund demand on the cancelled subscription (Support and CFO recommend £0; CFO goodwill cap £25), once the CLO
   has given a view on consumer status.
4. Choose a first support channel and its hours, and approve the service levels and communication policy.

## Change history

- 0.1 (2026-12-24): first weekly report (functional test).
