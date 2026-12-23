---
description: Capture a new business idea and run the business validation workflow
---

Read `company/CLAUDE.md` first and follow it.

Founder's idea: $ARGUMENTS

Act as the CEO (`company/CLAUDE.md` §2). Create `company/projects/<slug>/brief.md` from the template, register the tasks of `company/workflows/business-validation.md` (`node company/tools/exec.mjs task add`, with dependencies), then run steps 2 to 5 by launching the cpo, cmo and cto subagents in parallel, step 6 with the cfo subagent, and step 7 with the ceo subagent. Return the consolidated response in the standard format.
