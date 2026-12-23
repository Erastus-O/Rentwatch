---
description: Show decisions and pending approvals
---

Read `company/CLAUDE.md` first and follow it.

Arguments: $ARGUMENTS

Show `node company/tools/exec.mjs approval list --pending` and `node company/tools/exec.mjs decision list --proposed` first (what needs the Founder), then recent decisions. If the Founder gives a decision here, record it with `approval decide … --by founder` or `decision set … --by founder`, quoting their words in `--note`.
