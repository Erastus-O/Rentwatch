---
title: Voice of Customer note, repayment plan hard to find (FICTIONAL TEST DATA)
author: Head of Customer Support
created: 2026-12-24
last_updated: 2026-12-24
version: 0.1
status: Draft
project: Executive team functional test (customer support)
sources: tickets TK-0004, TK-0005, TK-0006 (restricted store; FICTIONAL); ticket stats 2026-12-24; product code web/tenancy.jsx, web/tenant.jsx
---

# Voice of Customer note: repayment plan hard to find (FICTIONAL)

**FICTIONAL TEST DATA.** Aggregated, with no personal data. This is one day of data, not a weekly report, so the
evidence is thin (3 tickets). Escalated to the CPO as task T-0009, through TK-0004.

| # | Question | Answer |
|---|---|---|
| 1 | What problem are customers experiencing? | Landlords and tenants can't find where to set up, offer or ask for a repayment plan. |
| 2 | How often does it occur? | 3 contacts on 24 Dec 2026 (fact, from tickets). That's 3 of 7 contacts that day. Frequency over time unknown. |
| 3 | How many customers are affected? | 3 known accounts (fact). The true number is unknown: people who give up don't write in. |
| 4 | Which segment? | Landlords (2) and tenants (1). |
| 5 | Severity | Medium. A core arrears feature exists but is hard to find. For tenants in arrears, delay can make their position worse. |
| 6 | Potential commercial impact (estimate) | Not quantified. Estimate, qualitative only: repayment plans are central to the product's promise, so failing to find them risks churn and more support contacts. |
| 7 | Evidence | TK-0004, TK-0005, TK-0006. `ticket stats` will list `usability (3)` as recurring. |
| 8 | Recommended improvement | Support's hypotheses, from reading the code, to be tested by the CPO: (a) use one name everywhere: the landlord's panel says "Payment plan" while the dialog and the tenant's screen say "repayment plan"; (b) the landlord's plan sits on a tab called "Recovery", which landlords may not connect with plans, so consider a link from the rent account or the shortfall alert; (c) the propose button only appears when there are arrears and the tenancy is active, so explain that where the button would be; (d) the tenant's panel is low on the home screen, so consider a visible entry point when rent is owing. Also a help article once the CPO confirms the flow. |
| 9 | Responsible department | CPO (with CTO for any change; Support for the help article) |

## Change history

- 0.1 (2026-12-24): created.
