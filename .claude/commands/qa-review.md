---
description: Run the QA team (journey tester, payments tester, product analyst) and combine findings
---

Read `company/CLAUDE.md` and `docs/qa/README.md` first and follow them.

Scope: $ARGUMENTS (if empty: the Lettings pack in `docs/lettings/pack/` against the current build, starting with the
proposed regression cases J01, P01 and A01).

1. Note the build (`git rev-parse --short HEAD`) and the environment. Sandbox only: automated tests, a local demo server
   or Stripe test mode. Never production, never live payments, never real people.
2. Launch the `qa-journey-tester`, `qa-payments-tester` and `product-analyst` subagents **in parallel** (one message, three
   Agent calls), each with the scope, the build and its own proposed case. They work independently and do not see each
   other's findings.
3. When all three report, combine their findings **by root cause** (one root cause can explain several failed cases).
   Order: duplicate money movement, data exposure, unauthorised decisions, then the rest.
4. Return, highest-priority decision first:
   - the decision the Founder or CPO must make (for example confirming a proposed policy), with the options;
   - the combined findings table (template in `docs/qa/README.md`), specification gaps separate from confirmed defects;
   - a retest checklist;
   - what remains unverified before any release.
5. Save the combined report to `company/engineering/qa/<date>-qa-review.md` with the document header, and register
   follow-up tasks for confirmed defects (owner CTO) and specification gaps (owner CPO).
