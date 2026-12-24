---
title: "Hire assessment: Software Engineer (FICTIONAL TEST)"
author: Chief Human Resources Officer
created: 2026-12-24
last_updated: 2026-12-24
version: 0.1
status: Under review
project: "Hiring: software engineer (FICTIONAL TEST)"
sources: Founder request in chat, 2026-12-24 (FICTIONAL test request "We need a new software engineer. Sort it out."); company-profile.md v0.3; human-resources/ai-workforce/ai-workforce-register.md v1.0; shared-knowledge/assumptions-register.md (AS-002, AS-004); legal/contracts/contract-register.md (C-0001); repository README.md (read 2026-12-24); ITJobsWatch, Glassdoor, Jooble (web search 2026-12-24, links below)
---

# Hire assessment: Software Engineer (FICTIONAL TEST)

> **FICTIONAL TEST.** This assessment answers a fictional test request. All hiring data in it is fictional or a labelled benchmark or assumption. No role has been created, no advert placed and no candidate contacted.

Recruitment workflow position: step 1 (this assessment) and step 3 (recommendation) are done in draft. **Step 2, the CFO
affordability review, is open (T-0003)** and must be added below before the Founder decides (A-0001).

## The ten questions

| # | Question | Answer | Evidence |
|---|---|---|---|
| 1 | What business problem requires this role? | **Not yet defined.** The Founder's request names a role, not a problem. From the company record, the likely engineering needs are: (a) hosting and operating the landlord and tenant app (Node, SQLite, background jobs), which has no host yet; (b) hardening the app for real customer data and money (the app takes in-app rent payments, so payments, security and data protection need production-grade work); (c) ongoing feature and defect work after launch. Which of these the Founder means, and how much work it is, is unknown. **Fact:** the app has no host; **assumption:** these are the drivers. | company-profile.md (App hosting, Stage: pre-launch); AS-004; README.md |
| 2 | Why can't existing resources (people, contractors, AI agents) handle it? | **Not shown yet.** Known resources: the Founder (only known human; whether the Founder codes is unknown) and the CTO AI agent, which writes code, tests and deployment plans. Limits of the CTO agent: it runs only when a session runs it, cannot deploy to production or buy infrastructure without Founder approval, has no on-call presence and cannot be accountable for operating a live service handling tenants' money and personal data. No capacity data exists: no engineering tasks are open (dashboard: 0 open), and the CTO agent's workload is not measured (GREY). So there is evidence of a *gap in accountability and live operation*, but no evidence of a *volume of work* that needs a full-time person. | ai-workforce-register.md (row 4); company-dashboard.md (Engineering GREY, 0 open tasks) |
| 3 | Can it be automated? | **Partly.** The CTO agent already covers much code writing, tests and documentation. A managed host (platform-as-a-service) with automated deploys, backups and monitoring would reduce operations work. What cannot be automated: a named human accountable for security, incidents and production changes once real customers and payments exist. | ai-workforce-register.md; company/CLAUDE.md §3 (production deploys are Level 3) |
| 4 | Can it be outsourced? | **Yes, for defined pieces of work.** A freelance contractor or small agency could do hosting set-up, a security review, payment integration hardening, or launch support for a fixed scope and period. Risks: employment status (IR35 / off-payroll working rules and "disguised employment" if a contractor works like an employee — CLO to assess, T-0004), knowledge leaving with the contractor, and IP assignment (needs a written contract). | Assessment; legal check T-0004 |
| 5 | What skills are required? | Based on the codebase (assumption until the CTO confirms): JavaScript / Node.js server development; SQL (SQLite now; possibly a hosted database later); web security and secure handling of personal data (UK GDPR); payment integrations and webhooks; deployment and operation of a web service (hosting, monitoring, backups, incident response); automated testing. Useful: working with AI coding agents, since the CTO agent is part of the team. | README.md; job-description.md |
| 6 | Expected cost: salary, employer NICs, pension, equipment, software, recruitment (CFO-checked, labelled estimate) | **Unknown until the CFO review (T-0003). Company finances are not recorded (AS-002), so affordability and runway cannot be stated.** Market benchmark only (salary, before on-costs; indicative, the CFO should verify): ITJobsWatch shows a UK median advertised salary of about **£65,000** for full-stack developer vacancies (six months to 28 April 2026); Glassdoor self-reported average for Full-stack Engineer (React, Node.js) about **£49,630** (as of June 2026); Jooble about **£58,739** for full-stack JavaScript developers (July 2026). Working range for a mid-level Node.js engineer outside London: **£55,000–£65,000 (benchmark, indicative)**. On top of salary the CFO must add: employer National Insurance, workplace pension (auto-enrolment minimum employer contribution), equipment, software licences, recruitment costs (advert or agency fee), and the CLO-advised contract costs. Contractor day rates were **not researched** (assumption: CFO to benchmark). Note: an existing draft contract (C-0001) contains a salary figure; it has **not** been approved by the Founder and is not used here. | Sources listed below; AS-002 |
| 7 | What value will the role generate? | **Cannot be quantified yet** (no revenue, customer or launch-date data recorded). Qualitative value: makes a launch with real landlords, tenants and payments possible and safer; reduces the risk of a security or payment incident; gives the company a human accountable for production. The value depends on whether launch is close; the launch date is unknown. | company-profile.md (Customers today, Goals: Unknown) |
| 8 | When should recruitment start? | **Not before:** the Founder states the problem and priority (Q1); the CTO scopes the engineering work; the CFO confirms affordability (T-0003); the Founder approves the role and budget (A-0001); the CLO has checked the advert and contract (T-0004). If all of that lands in January 2027, a process could open late January. Typical time to hire for an employee is several weeks plus the candidate's notice period (assumption); a contractor can usually start sooner. | Recruitment workflow steps 2–7 |
| 9 | What happens if we delay? | If launch is near: the app stays without a host and without a human accountable for live operation, which delays launch or raises incident risk. If launch is not near: delay costs little and avoids a fixed salary commitment before revenue. The answer turns on the launch date (unknown). | AS-004; company-profile.md |
| 10 | How will performance be measured? | Draft measures (to agree with the CTO): app hosted and running with monitoring and backups by an agreed date; deployments made through the agreed process with Founder approval; test suite passing on every release; security findings from an agreed review closed; incidents acknowledged within an agreed time; agreed roadmap items delivered. Measured against the job description's 6-month outcomes and a probation review. | job-description.md |

## Options

Costs are **unknown until the CFO review (T-0003)**; the cost column states only what drives cost.

| Option | Cost drivers | Main benefits | Main risks |
|---|---|---|---|
| Wait (use the CTO agent with Founder review) | AI usage only (not measured) | No fixed cost before revenue | No human accountable for production; launch may slip |
| Freelance contractor, fixed scope (e.g. hosting, security, payments hardening) | Day rate × days (not benchmarked) | Fast start; pay only for defined work; tests the need | IR35 / employment status; knowledge loss; needs IP assignment |
| Agency | Higher day rate or project fee | Breadth of skills; cover for absence | Cost; less control; same contract points |
| Fixed-term employee (e.g. 6–12 months) | Salary + on-costs for the term | Commitment and accountability through launch | Same employment obligations as permanent; renewal decisions |
| Part-time employee | Pro-rata salary + on-costs | Lower fixed cost; ongoing accountability | Smaller talent pool; availability for incidents |
| Permanent full-time employee | Full salary + on-costs + recruitment | Long-term ownership, knowledge retention | Largest fixed commitment before revenue; need not yet proven |
| Automation (managed hosting, CI, monitoring) | Hosting/tool subscriptions (Level 3 spend) | Reduces ops work for any option | Doesn't remove the need for an accountable human |

## Recommendation (CHRO, draft, for the CEO and the Founder)

1. **Do not create a permanent full-time role yet.** The need is real in kind (no host, no human accountable for live operation) but unproven in volume, and the company's finances are unknown.
2. **Define the problem first:** the Founder states what the engineer should achieve and by when; the CTO scopes the work (hosting, security, payments, launch support) in days.
3. **Then, subject to the CFO review, prefer a fixed-scope contractor or a fixed-term engagement** combined with managed-hosting automation, and revisit a permanent hire once launch and revenue data exist. If the CTO's scoping shows sustained full-time work and the CFO confirms affordability, a permanent or fixed-term employee is the right choice.

Confidence: medium. The recommendation will change if the Founder confirms a near launch date and sufficient funds.

## Process notes and concerns

- **Out-of-sequence documents (flag to the CEO and CLO).** A draft employment contract for a Software Engineer (C-0001, `legal/employment/2026-12-24-draft-software-engineer-contract.md`) and a candidate record in the restricted store already exist, although no role has been approved. Under the recruitment workflow, the role must be approved (step 4) and advertised fairly (step 7) before any candidate is selected; going straight to one candidate risks an unfair, undocumented process. The candidate record is **not** used in this assessment and no candidate personal details appear here.
- **The draft contract appears to contain terms below statutory minimums** (for example holiday, sick pay, unpaid extra hours) and a very broad restrictive covenant. This is an HR observation only; the CLO must review it (T-0004) before it is used.
- No advert, candidate contact or decision has been made. Those are Founder decisions (Level 3).

## Founder approval needed

**A-0001** — creating the role and budget. Cost: unknown until CFO review (T-0003). Linked task T-0005.

## Handoff to the CFO (step 2, T-0003)

Please add a section **"CFO affordability review"** below with, for each option above: total cost of employment
(salary, employer NICs, pension, equipment, software, recruitment) or contractor/agency cost, each labelled estimate with
its source and period; effect on runway (or a statement that runway is unknown, AS-002); and your view on affordability.
Verify the salary benchmarks above against the live sources.

## Sources (web search 2026-12-24; benchmark, indicative)

- [ITJobsWatch: Full-Stack Developer job trends, UK](https://www.itjobswatch.co.uk/jobs/uk/full%20stack%20developer.do) — median advertised salary about £65,000, six months to 28 April 2026.
- [ITJobsWatch: Node.js Developer job trends, UK](https://www.itjobswatch.co.uk/jobs/uk/node.js%20developer.do) — indicative; table columns hard to read in the extract, verify live.
- [Glassdoor: Full Stack Engineer Node.js React salaries, UK](https://www.glassdoor.co.uk/Salaries/full-stack-engineer-node-js-react-salary-SRCH_KO0,33.htm) — about £49,630 average, self-reported, as of June 2026.
- [Jooble: Full stack JavaScript developer salary, UK](https://uk.jooble.org/salary/full-stack-javascript-developer/United-Kingdom) — about £58,739, July 2026.

## Change history

- 0.1 (2026-12-24): drafted by the CHRO (FICTIONAL TEST). Tasks T-0003 (CFO), T-0004 (CLO), T-0005 (CHRO); approval A-0001.

## Review comments

### CFO affordability review (Chief Financial Officer, 2026-12-24, T-0003, FICTIONAL TEST)

Added by the CFO as a review section under change control (§5); the CHRO owns this document and may incorporate it in
version 0.2. **Every figure below is an estimate, assumption or benchmark, not an actual.** Period: first 12 months of an
engagement starting in tax year 2026/27 (6 April 2026 to 5 April 2027) or later. Thresholds are frozen into 2027/28
per the sources, so the year-1 figures hold for an early-2027 start.

**Rates used**

| Input | Value | Label | Source |
|---|---|---|---|
| Salary | £55,000 / **£60,000** (central) / £65,000 a year | Benchmark (CHRO range; not re-verified live by the CFO) | ITJobsWatch, Glassdoor, Jooble as cited above |
| Employer Class 1 NICs | 15% on earnings above the secondary threshold | Fact for 2026/27 (rate) | [GOV.UK: Rates and thresholds for employers 2026 to 2027](https://www.gov.uk/guidance/rates-and-thresholds-for-employers-2026-to-2027) |
| Secondary threshold | £5,000 a year (£96 a week) | **Assumption: not confirmed on GOV.UK by the CFO** (search extract cut off; www.gov.uk not reachable from this session). Third-party payroll guides give £5,000 | Same GOV.UK page (to confirm); [IRIS guide](https://www.iris.co.uk/blog/payroll/employer-national-insurance-contributions-guide/) |
| Employment Allowance | Not applied | Assumption (conservative). It could cut employer NICs substantially, but the amount was not verified and eligibility depends on company structure (for example a company whose only employee is a director can't claim). Unknown | to confirm on GOV.UK |
| Pension, auto-enrolment | Employer minimum 3% of qualifying earnings, band £6,240 to £50,270 (trigger £10,000) | Fact for 2026/27 (statutory minimum; a more generous scheme costs more) | [GOV.UK: AE earnings trigger and qualifying earnings band review 2026/27](https://www.gov.uk/government/publications/review-of-the-automatic-enrolment-earnings-trigger-and-qualifying-earnings-band-for-202627); [GOV.UK: review for 2027 to 2028](https://www.gov.uk/government/publications/review-of-the-automatic-enrolment-earnings-trigger-and-qualifying-earnings-band-for-2027-to-2028); [The Pensions Regulator: earnings thresholds](https://www.thepensionsregulator.gov.uk/employers/new-employers/im-an-employer-who-has-to-provide-a-pension/declare-your-compliance/ongoing-duties-for-employers/earnings-thresholds) |
| Equipment | £1,500 one-off (laptop and peripherals) | **Placeholder: Founder to confirm** | none: assumption |
| Software and tools | £100 a month (£1,200 a year) | **Placeholder: Founder/CTO to confirm** | none: assumption |
| Recruitment, direct (advert) | £1,000 one-off | **Placeholder: CHRO to benchmark** | none: assumption |
| Recruitment, agency | 20% of annual salary | **Assumption, unsourced** (commonly quoted range 15% to 25%; CHRO to benchmark) | none: assumption |
| Contractor day rate | £400 / £500 / £600 a day | **Illustrative placeholder, not a benchmark**: not researched (CHRO noted the same) | none |

Excluded (unknown, could add cost): salary increases, bonuses, employer's liability insurance (a legal requirement for
employers; premium unknown), payroll software or bureau, training, travel, the CLO's contract costs, statutory sick or
family pay, and the employee's notice and holiday cover.

**Total cost estimates (estimate, GBP, first 12 months unless stated)**

| Option | Salary | Employer NICs | Pension (3% min) | Equipment + software | Recruitment | **Total** |
|---|---|---|---|---|---|---|
| Permanent full-time, £60k, direct hire | 60,000 | 8,250 | 1,321 | 2,700 | 1,000 | **£73,271** (range £67,521 at £55k to £79,021 at £65k) |
| Permanent full-time, £60k, via agency | 60,000 | 8,250 | 1,321 | 2,700 | 12,000 | **£84,271** (range £77,521 to £91,021) |
| Ongoing cost after year 1 (permanent, £60k) | 60,000 | 8,250 | 1,321 | 1,200 | 0 | **£70,771 a year, about £5,898 a month** (range £5,418 to £6,377) |
| Fixed-term 12 months, £60k | same as permanent year 1 | | | | | **£73,271 direct / £84,271 agency** (fixed-term staff have the same employer costs; a premium may be needed to attract candidates, not included) |
| Fixed-term 6 months, £60k pro rata | 30,000 | 4,125 | 660 | 2,100 | 1,000 | **£37,885 direct** (range £35,010 to £40,760); £48,885 via agency |
| Part-time 0.6 FTE, £60k pro rata | 36,000 | 4,650 | 893 | 2,700 | 1,000 | **£45,243** (range £41,703 to £48,783); ongoing about £3,562 a month |
| Contractor, fixed scope | day rate × days | none if genuinely self-employed or outside IR35 (CLO, T-0004) | none | own equipment usually | none or small | **Illustrative only:** 20 days £8,000 to £12,000; 40 days £16,000 to £24,000; 60 days £24,000 to £36,000, plus 20% VAT if the contractor is VAT-registered (recoverable only if the company is VAT-registered: unknown) |
| Agency (project) | | | | | | **Not estimated:** needs quotes against a CTO scope. Expect above contractor rates (assumption) |
| Wait (CTO agent with Founder review) | | | | | | AI usage cost: not measured (GREY) |

Method: employer NICs = 15% × (salary − £5,000); pension = 3% × (min(salary, £50,270) − £6,240), both pro rata for part
periods. The formulas are simple to re-run if any input changes.

**Scale check (estimate).** The Support escalations state Premium is £25 per active tenancy a month (not verified by the
CFO against an approved price list). At that price the ongoing permanent cost of about £5,898 a month equals the gross
revenue of about **236 paying tenancies** (217 to 256 across the salary range), before payment-processing fees, VAT
(if the £25 includes VAT, net revenue is lower) and every other company cost. A 40-day contractor scope at £500 a day
(£20,000) equals about 800 tenancy-months.

**Affordability and runway: what can't be concluded**

- **Affordability can't be determined.** The company's cash, revenue, costs and commitments are unknown (AS-002: the
  Founder has no figures). I can't say whether the company can afford any of these options, and nobody should read the
  table above as saying it can.
- **Runway can't be calculated** with or without a hire: no cash balance, no current monthly burn, no revenue figure.
  The effect on runway of each option is therefore unknown. For a permanent hire, the company would need at least about
  £5,900 a month of extra committed cash flow (estimate) plus about £2,500 to £14,000 of one-off costs.
- **Customer and revenue data are unknown** (AS-003), so the 236-tenancy scale check can't be compared with actual
  revenue.

**CFO view (confidence: medium on costs, none on affordability)**

1. Don't commit to a permanent or 12-month fixed-term salary (about £73,000 to £91,000 in year 1, estimate) until the
   Founder provides cash, monthly costs and revenue, so runway can be calculated. A permanent hire is the largest
   recurring commitment the company would have, as far as the record shows.
2. A fixed-scope contractor engagement (once the CTO has scoped it in days) caps the cost and can be stopped; it is the
   option whose cost the Founder can bound before knowing runway. It still needs a Founder approval, a CLO-reviewed
   contract and an IR35 view (T-0004).
3. **To unblock a real affordability view, the Founder needs to supply:** current cash balance; average monthly costs
   (last 3 months); monthly revenue and paying tenancies; any committed spend or funding; and confirmation of the
   placeholders above. With those, I will build the model in `finance/financial-models/` and state runway per option.
4. A-0001 should not be decided on cost grounds yet: its cost line should read "£67,500 to £91,000 year 1 for an
   employee, estimate; affordability unknown (AS-002)".

Assumptions recorded: AS-006 to AS-009 in `shared-knowledge/assumptions-register.md`.
