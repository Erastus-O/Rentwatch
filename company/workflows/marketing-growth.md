---
title: Marketing and growth workflow
author: Chief Marketing Officer
created: 2026-12-23
last_updated: 2026-12-23
version: 1.0
status: Approved
project: Executive operating system
sources: Founder's specification, sections 2 (CMO) and 17
---

# Marketing and growth workflow

Triggered by `/marketing`. The CMO owns it; the CFO reviews every cost; the Founder approves anything public or paid.

| Step | Owner | Support | Output | Gate |
|---|---|---|---|---|
| 1. Audience and segments (desk research, cited; real research only with approval) | CMO | CPO | `marketing/research/<date>-audience.md` | Contacting people: Founder |
| 2. Positioning and messaging (problem, promise, proof, tone) | CMO | CPO | `marketing/brand/<date>-positioning.md` | CEO approves |
| 3. Channel plan: each channel with rationale, estimated cost per lead and per customer (labelled estimate/benchmark with source) | CMO | CFO | `marketing/growth/<date>-channels.md` | — |
| 4. Funnel and experiments: stages, conversion assumptions, hypothesis per experiment, success threshold, stop rule | CMO | CPO, CTO | `marketing/growth/<date>-experiments.md` | — |
| 5. Budget and forecast | CFO | CMO | Model scenario, runway effect | **Founder approves spend** |
| 6. Content and campaign plan (drafts only) | CMO | — | `marketing/campaigns/`, `marketing/content/` | **Founder approves publishing and paid ads** |
| 7. Measurement plan: which tool records each metric | CMO | CTO | Metric definitions | Analytics tool: Founder approves if paid |
| 8. Run, measure, learn: real results only, recorded with `metric set --kind actual` | CMO | EA | Dashboard; lessons learned | — |

Claims must be truthful and substantiated (UK CAP Code, consumer protection law). Testimonials and reviews only from real,
consenting customers.
