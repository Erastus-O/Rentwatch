---
title: Financial review workflow
author: Chief Executive Officer
created: 2026-12-23
last_updated: 2026-12-23
version: 1.0
status: Approved
project: Executive operating system
sources: Founder's specification, sections 4, 7, 8
---

# Financial review workflow

Triggered by `/finance`, `/financial-model`, `/pricing` and monthly by `/monthly-review`.

1. **Collect** (CFO): actual figures from the Founder or accounting exports only. Record each with
   `metric set --kind actual --period YYYY-MM --source "<document>"`. Missing figures stay GREY.
2. **Model** (CFO): update the model with `python3 company/tools/build_financial_model.py` (or edit the xlsx inputs). Inputs
   are blue, formulas black. Put one-off costs (a build), extra marketing pushes and money coming in on the Schedules
   sheet (`schedules` in the inputs file), and set `launch_month` when revenue starts later than month 1. Three scenarios (conservative, base, optimistic), 12 monthly months plus 3 annual years, GBP.
3. **Compare** (CFO): actual vs forecast, with variances explained.
4. **Unit economics and runway** (CFO): CAC, LTV, payback, gross margin, burn and runway, each labelled actual or forecast.
5. **Review spend requests** (CFO): cost, recurring cost, alternatives and effect on runway for each pending approval.
6. **Report** (CFO): `finance/reports/<YYYY-MM>-financial-report.md` in the standard format; risks to the risk register.
7. **Decide** (Founder): budgets, price changes and spending are Level 3.
