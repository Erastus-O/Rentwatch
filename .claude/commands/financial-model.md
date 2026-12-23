---
description: Build or update the editable three-scenario financial model
---

Read `company/CLAUDE.md` first and follow it.

Parameters: $ARGUMENTS

Launch the cfo subagent: write a JSON inputs file in `company/finance/financial-models/` (copy `example-inputs.json`), run `python3 company/tools/build_financial_model.py <inputs.json> <output.xlsx>`, then recalculate and check it with `python3 company/tools/check_model.py <output.xlsx>`. Report the key outputs as forecasts, and list the assumptions the Founder must confirm.
