# ADR-L008: Statutory clocks

Status: Accepted (CTO, 25 Dec 2026). Legal to confirm before any real use.

## Decision
- Clocks use London civil dates (`YYYY-MM-DD`), computed from the triggering event's London date, stored with the rule
  version (`ENG-2026-05`) and the trigger. Staff case targets (P0 to P3) are separate and never move a statutory date.
- Holding deposit agreement deadline: the fifteenth day of the period beginning with the day of receipt (receipt + 14
  days); received 25 Dec gives 8 Jan. Only a written mutual change moves it, and the earlier date is kept.
- Holding deposit refund: within the seven-day period beginning with the trigger date (trigger + 6 days); landlord
  refusal on 27 Dec gives 2 Jan. Weekends and bank holidays do not extend either date.
- Deposit protection and prescribed information: shown as receipt + 29 days (conservative reading of "within 30 days")
  until counsel confirms.
