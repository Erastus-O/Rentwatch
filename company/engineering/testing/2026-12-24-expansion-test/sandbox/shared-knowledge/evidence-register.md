---
title: Evidence register
author: Chief Product Officer
created: 2026-12-23
last_updated: 2026-12-23
version: 0.1
status: Draft
project: Executive operating system
sources: none
---

# Evidence register

Verified facts and research results, each with its source. Only real evidence goes here: never fictional or simulated
data (fictional test data lives in `engineering/testing/` and is labelled FICTIONAL).

| ID | Finding | Type (desk research, interview, survey, analytics, test result, document) | Source (link or file, date) | Recorded by | Date |
|---|---|---|---|---|---|
| EV-001 | The RentWatch product exists as working software with automated tests in this repository | Test result | `npm test` in the repository; see `README.md` | CTO | 2026-12-23 |
| EV-002 | FICTIONAL TEST: code review confirms repayment plan findability gaps: inconsistent naming ("Payment plan" vs "repayment plan"), no link to the plan from the tenancy Details or Account tabs (unused `#plan-panel` anchor), tenant panel up to 6 panels down with a shortcut only on actionable notices, hidden propose button unexplained for non-active tenancies with arrears | Document (code review) | /home/user/Rentwatch web/tenancy.jsx, web/tenant.jsx, web/ui.jsx, 2026-12-24; product/backlog/2026-12-24-repayment-plan-findability.md | CPO | 2026-12-24 |
