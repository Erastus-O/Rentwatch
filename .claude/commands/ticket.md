---
description: Create or review a customer support ticket
---

Read `company/CLAUDE.md` first and follow it.

Arguments: $ARGUMENTS

Launch the customer-support subagent. To create: `node company/tools/exec.mjs ticket add --as support …` (customer reference, channel, category, description, impact, priority). To review: `ticket show TK-… --as support --reason …`. Follow `company/workflows/customer-support.md`.
