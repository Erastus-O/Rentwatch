---
title: Payment provider export, December 2026 (FICTIONAL TEST DATA)
author: Supplied by the Founder for the functional test (FICTIONAL)
created: 2026-12-24
last_updated: 2026-12-24
version: 1.0
status: Approved
project: Functional test
sources: FICTIONAL
---

# Payment provider export (FICTIONAL TEST DATA)

| Account | Charge ID | Date | Amount | Description | Subscription item | Active tenancies on date |
|---|---|---|---|---|---|---|
| LL-FICT-1042 | ch_FICT_8812 | 2026-12-20 09:14 | £25.00 | Premium, Dec 2026 | si_FICT_A (1 tenancy) | 1 |
| LL-FICT-1042 | ch_FICT_8813 | 2026-12-20 09:14 | £25.00 | Premium, Dec 2026 | si_FICT_A (1 tenancy) | 1 |
| LL-FICT-1900 | ch_FICT_7001 | 2026-10-05 | £25.00 | Premium, Oct 2026 | si_FICT_B | 1 |
| LL-FICT-1900 | ch_FICT_7302 | 2026-11-05 | £25.00 | Premium, Nov 2026 | si_FICT_B | 1 |
| LL-FICT-1900 | ch_FICT_7655 | 2026-12-05 | £25.00 | Premium, Dec 2026 | si_FICT_B | 1 |

Notes (FICTIONAL): the two LL-FICT-1042 charges have the same invoice period and subscription item, 0.3 seconds apart (retry
without an idempotency key). LL-FICT-1900 last signed in on 2026-10-19; signed up 2026-09-21 (trial), first paid 2026-10-05;
cancelled 2026-12-24, effective end of the paid period (2027-01-04).
