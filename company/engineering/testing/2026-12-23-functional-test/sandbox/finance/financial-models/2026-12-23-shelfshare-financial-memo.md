---
title: "FICTIONAL TEST: ShelfShare financial model memo: scenarios, runway and review of the CMO budget"
author: Chief Financial Officer
created: 2026-12-23
last_updated: 2026-12-23
version: 0.1
status: Under review
project: shelfshare
sources: projects/shelfshare/brief.md (FICTIONAL); product/requirements/2026-12-23-shelfshare-prd.md (CPO); engineering/architecture/2026-12-23-shelfshare-feasibility.md (CTO); marketing/growth/2026-12-23-shelfshare-market-entry.md (CMO); finance/financial-models/shelfshare-model.xlsx and shelfshare-cfo-plan-model.xlsx (this task); otherwise "none: assumption-based"
---

# FICTIONAL TEST: ShelfShare financial model memo

> **FICTIONAL TEST.** ShelfShare and all its figures are fictional test data. Every number below is a **forecast**,
> **estimate** or **assumption** computed from colleagues' estimates and my assumptions. Nothing is actual performance:
> there are no customers, no revenue and no spend. Task T-0004.

## 1. Executive summary

The CTO's build estimate (£7,200 to £12,000) plus the CMO's six-month marketing budget (£3,450) costs £10,650 to £15,450
before the first paying building, against £8,000 opening cash. **Cash runs out before launch in every scenario.** On the
proposed plan the base-case lowest cash is **minus £7,565** (forecast, February 2028), so the Founder would need to put in
about £7,600 more. The unit economics look healthy if agents pay (base LTV:CAC about 5 to 8, 88% gross margin, forecast),
so the problem is the order of spending, not the business model. **I disagree with the CMO's budget.** I recommend a
stage-gated plan instead (proposed decision D-0001): spend at most £1,000 on validation before any build, build only at a
fixed price of at most £5,000 once a gate is passed, and cap marketing at £250 a month after launch. On that plan the
base case never goes below £799 (forecast) and the loss if agents won't pay is limited to about £1,000.

## 2. Objective

Build the three-scenario model for ShelfShare with the company generator; give break-even, lowest cash, runway and unit
economics per scenario; review the CMO's recommended marketing budget against the £8,000 opening cash and the CTO's build
estimate; recommend.

## 3. Key findings

1. **Fact (from the brief, FICTIONAL):** opening cash £8,000; monthly budget £600; price £49 per building per month; launch
   wanted by June 2027; "build costs more than £8,000" is a stated "no" condition.
2. **Estimate (CTO, s.3):** MVP build 18 to 30 person-days at an assumed £400/day = £7,200 to £12,000; running costs £0 to
   £15/month in pilot, £45 to £75/month on paid tiers (provider prices not checked).
3. **Estimate (CMO, s.6):** marketing £3,450 over January to June 2027 (average £575/month, 96% of the £600 monthly
   budget); expected CAC about £345 per paying building; about 10 paying buildings after six months.
4. **Forecast (this model):** build plus CMO plan leaves cash at **minus £2,650 to minus £7,540 on launch day** (July 2027),
   before any revenue. Even the CMO's lean £2,550 version with the cheapest build (£9,750 in total) breaches £8,000.
5. **Forecast:** if agents pay, ShelfShare reaches monthly operating break-even in month 9 (base, March 2028) or month 4
   (optimistic, October 2027); the conservative case does not break even in year 1.
6. **Unknown (material):** the cost of damage and liability cover per building (AS-007). I've modelled £10 / £5 / £0 per
   building per month (placeholder). At £10 it takes 20% of the price.
7. **Fact (register):** the Founder has already rejected the £300 LinkedIn ads test (A-0002), and it is still in the CMO's
   budget (month 2).

## 4. Analysis

### 4.1 How the model is built (and why)

- One customer = one building; price £49; units per customer 1; premium mix 0; payments and fee inputs 0 (no payments
  between residents in the MVP). The Stripe fee (about £1 per £49, CTO estimate) and the liability-cover placeholder are in
  the direct cost per building.
- **Month 1 = July 2027**, the first month after the June launch. The generator has no capex line and no way to vary spend
  by month or start revenue later, so I **netted the pre-launch spend off the opening cash** instead of spreading the
  build across fixed costs. Spreading it would have (a) shown customers paying from January 2027, before the product
  exists, and (b) carried the build cost into years 2 and 3 as a recurring, inflating fixed cost, which is wrong.
- Opening cash at July 2027 (estimate) = £8,000 − build − CMO January to June budget £3,450 − pre-launch running costs:

| | Conservative | Base | Optimistic |
|---|---|---|---|
| Build (CTO estimate at £400/day) | £12,000 (30 days) | £9,600 (24 days, midpoint) | £7,200 (18 days) |
| CMO budget, Jan to Jun 2027 | £3,450 | £3,450 | £3,450 |
| Pre-launch running costs (6 months) | £90 | £45 | £0 |
| **Cash on launch day (estimate)** | **−£7,540** | **−£5,095** | **−£2,650** |

- After launch: new buildings won per month 1 / 2 / 3 (assumption; optimistic is close to the CMO funnel of about 10
  paying by launch then 2 a month); churn 4% / 2.5% / 1.5% a month (assumption, no benchmark checked); fixed costs £479 /
  £264 / £49 a month (CTO running costs plus ICO fee plus contractor maintenance of 1 / 0.5 / 0 days a month, my
  assumption since the CTO didn't estimate maintenance); marketing £410 a month (the CMO's month 5 to 6 run-rate, extended).

### 4.2 Key outputs: the proposed plan (CTO build + CMO budget), `shelfshare-model.xlsx`

All figures **forecast**, FICTIONAL. Year 1 = July 2027 to June 2028.

| Output (forecast) | Conservative | Base | Optimistic |
|---|---|---|---|
| Cash on launch day (July 2027) | −£7,540 | −£5,095 | −£2,650 |
| Year 1 revenue | £3,314 | £6,985 | £10,858 |
| Year 1 operating profit / (loss) | −£8,098 | −£1,958 | £5,129 |
| Paying buildings at month 12 | 10 | 21 | 33 |
| Monthly recurring revenue, month 12 | £474 | £1,027 | £1,626 |
| Gross margin, year 1 | 78% | 88% | 98% |
| **Break-even (first month with an operating profit)** | not in year 1 | month 9 (Mar 2028) | month 4 (Oct 2027) |
| **Lowest cash (= extra funding needed)** | −£15,638 (Jun 2028, still falling) | −£7,565 (Feb 2028) | −£3,172 (Sep 2027) |
| Cash at end of year 1 | −£15,638 | −£7,053 | £2,479 |
| **Runway** | 0: cash used up before launch | 0: cash used up before launch | 0: cash used up before launch |
| Year 3 operating profit / (loss) | −£4,052 | £16,864 | £56,247 |

Runway is zero in every scenario because the build plus the CMO budget (£10,650 to £15,450) exceeds £8,000 before any
revenue. The exact month the bank balance reaches zero depends on when the contractor is paid, but it is before launch.

### 4.3 Unit economics (forecast, per building)

| | Conservative | Base | Optimistic |
|---|---|---|---|
| Gross profit per building per month (£49 − direct cost) | £38 | £43 | £48 |
| Expected lifetime (1 ÷ churn) | 25 months | 40 months | 67 months |
| LTV (gross profit ÷ churn) | £950 | £1,720 | £3,200 |
| CAC, model (post-launch marketing ÷ new buildings) | £410 | £205 | £137 |
| CAC, blended incl. the £3,450 pre-launch marketing (my arithmetic) | £698 | £349 | £233 |
| LTV : CAC (model / blended) | 2.3 / 1.4 | 8.4 / 4.9 | 23.4 / 13.7 |
| CAC payback, months (model / blended) | 10.8 / 18.4 | 4.8 / 8.1 | 2.8 / 4.9 |

The base blended CAC (£349) matches the CMO's own £345 estimate. The economics work **if** agents pay £49 and stay; they
do not cover a build that has to be paid for up front. Founder time (8 to 10 hours per building won, CMO) is not costed.

### 4.4 Review of the CMO's recommended marketing budget

**Verdict: I disagree with the CMO's £3,450 budget as recommended** (and with the £2,550 lean version), for three reasons:

1. **It isn't fundable alongside the build.** £3,450 + £7,200 (the CTO's lowest build) = £10,650, already £2,650 over the
   £8,000 opening cash; at the base build it's £5,050 over. The lean version (£2,550 + £7,200 = £9,750) still breaches.
   The CMO budget averages £575 a month against a £600 monthly budget, which leaves £25 a month for running costs and
   nothing for the build.
2. **It spends on scale before the fatal assumption is tested.** About £2,200 of the £3,450 (pilot kits beyond the
   first two £1,200, expansion kits £400, the LinkedIn test £300, contingency £300) is spent on growth before we know whether any agent will pay
   £49 (AS-004, Low confidence) or whether liability cover is affordable (AS-007). The LinkedIn test (£300, £600 to £3,000+
   per paying building by the CMO's own estimate) has already been rejected by the Founder (A-0002).
3. **It ignores the timing.** January to June spending happens while the product is being built; ShelfShare earns
   nothing until July 2027 at the earliest.

**What I agree with:** founder-led outreach as the main channel (cheapest, about £45 of tools per building won), the
letter-of-intent experiment with its stop rule, the concierge pilot before software, and the CMO's view that pilot kits
are the last thing to cut. My counter-proposal keeps all of these.

## 5. Options considered

| Option | Pros | Cons | Cost (labelled) |
|---|---|---|---|
| A. CMO plan as recommended + CTO build | Fastest to 10+ buildings; uses all channels | Unfunded: base peak funding gap £7,565; runway zero before launch; spends before validation | £10,650 to £15,450 before launch (estimate) |
| B. CMO lean plan (£2,550) + CTO build | Less marketing spend | Still unfunded (£9,750 to £14,550 before launch); same validation problem | £9,750 to £14,550 (estimate) |
| C. Founder adds about £7,600 and runs plan A | Keeps the CMO timetable | Puts £15,600 at risk on an untested willingness to pay; outside the brief's constraints | £7,565 extra funding, base (forecast) |
| **D. Stage-gated (recommended, D-0001)** | Tests the fatal assumptions for at most £1,000; base case stays cash-positive; stop keeps about £7,000 | Slower growth; build scope must be cut to fit £5,000; thin buffer in the base case | £1,000 validation cap + £5,000 build cap + £250/month marketing (assumption) |
| E. Stop now | No spend | Gives up a cheap test of an idea with good unit economics if agents pay | £0 |

## 6. Recommendation

Adopt **option D** (proposed decision **D-0001**, Founder level):

1. **January to March 2027, validation only, capped at £1,000 in total:** CMO experiments 1 to 3 (15 discovery meetings
   with a letter of intent, 1 to 2 concierge pilots, the message test). Indicative: prospecting tool £180, 2 pilot kits
   £240, events £150, print £50, ICO fee £52, contingency up to £328. **No** LinkedIn ads, expansion kits or build spend.
2. **Gate at the end of March 2027 (Founder decides):** at least 3 letters of intent from 15 meetings; concierge pilot at
   least 15% of households and 10 loans; a liability-cover quote at or under £10 per building per month. If it fails:
   stop, keeping about £7,000.
3. **If passed, April to June: build only at a fixed price of at most £5,000** (CTO's cut scope: manual invoicing,
   email-only admin; or no-code option B at 10 to 18 days), keeping at least **£2,000 cash on launch day**.
4. **After launch, marketing at most £250 a month** until monthly recurring revenue covers running costs; reconsider
   paid channels only after 5 paying buildings.

**Key outputs of option D** (`shelfshare-cfo-plan-model.xlsx`, all **forecast**, same customer, churn and cost
assumptions as section 4.2; opening cash £1,500 / £2,150 / £3,200 after validation and build):

| Output (forecast) | Conservative | Base | Optimistic |
|---|---|---|---|
| Lowest cash, year 1 | −£4,678 (runs out in month 3, Sep 2027) | **£799** (Dec 2027) | £3,032 |
| Break-even month | not in year 1 | month 7 (Jan 2028) | month 3 (Sep 2027) |
| Cash at end of year 1 | −£4,678 | £2,112 | £10,249 |
| CAC (model) | £250 | £125 | £83 |

The conservative case still runs out, which is the point of the gate: conservative signals at the March gate (1 building
a month, high churn, £10 cover) should mean **don't build**. The base-case buffer (£799) is thin; if the gate is passed
I'd want the Founder to hold £1,000 of personal contingency or the build quote to come in below £5,000.

## 7. Risks and mitigations

| Risk | Likelihood (1 to 5) | Impact (1 to 5) | Mitigation | Owner |
|---|---|---|---|---|
| R-0003: cash runs out before launch (build + CMO marketing exceed £8,000) | 5 | 5 | Stage gate (D-0001); fixed-price build ≤ £5,000; ≥ £2,000 at launch | CFO |
| Liability cover costs more than £10 per building per month (AS-007) | 3 | 4 | Get a quote or warranty-pool cost before the gate; price or stop accordingly | CFO / CEO |
| Willingness to pay below £49 or agents won't pay (AS-004) | 3 | 5 | Letters of intent before any build | CPO / CMO |
| Build overrun (CTO ±30%) | 3 | 4 | Fixed-price quote; scope cuts the CTO listed; no-code fallback | CTO |
| Fewer wins with the smaller events budget | 2 | 3 | Founder-led outreach is the main channel either way; review at 3 months | CMO |

## 8. Financial implications

- **Forecast, proposed plan (A):** cash on launch day −£2,650 to −£7,540; extra funding needed £3,172 to £15,638 (base
  £7,565). Not fundable within the brief.
- **Forecast, recommended plan (D):** maximum loss if the gate fails about £1,000 (estimate); base lowest cash £799; base
  break-even January 2028; base year-1 operating result −£38.
- **Assumption:** the £600 "monthly budget" in the brief is a spending cap, not a monthly cash injection. If instead the
  Founder adds £600 a month, that is £3,600 by launch against a base launch-day shortfall of £5,095, so plan A would
  still run out of cash before launch; please confirm which it is.

## 9. Resource requirements

Founder time (about 8 to 10 hours per building won and running concierge pilots; not costed). A contractor for the build
only after the gate, on a fixed-price quote (Founder approval, Level 3). No CFO spend.

## 10. Timeline

January to March 2027 validation; end of March gate; April to June build; July 2027 first paying month; base break-even
January 2028 (plan D, forecast).

## 11. Decisions required from the Founder

| Approval ID | Decision | Cost | Recommendation |
|---|---|---|---|
| D-0001 (proposed decision; spend approvals to follow) | Adopt the stage-gated budget instead of the CMO's £3,450 plan | £1,000 cap (validation), then £5,000 cap (build) only after the gate | Approve |
| none yet | Confirm whether the £600 monthly budget is a cap or a monthly cash injection | n/a | Answer before the CEO consolidates |
| none yet | Each actual spend (tools, pilot kits, contractor) still needs its own approval, reviewed by the CFO | per item | Raise as approvals when the plan is approved |

## 12. Next actions

| Task ID | Action | Owner | Due |
|---|---|---|---|
| T-0004 | This memo and model to Under Review | CFO | 2026-12-23 |
| T-0005 | Consolidate; take D-0001 to the Founder | CEO | 2027-01-08 |
| T-0003 | Revise the marketing budget to the £1,000 validation cap if D-0001 is approved | CMO | after D-0001 |
| T-0002 | Get a fixed-price build quote at or under £5,000 for the cut scope (after the gate) | CTO | end of March 2027 |
| new task needed | Liability-cover / warranty-pool desk check (AS-007) | CFO | before the gate |

## 13. Evidence and sources

- `finance/financial-models/shelfshare-inputs.json` → `shelfshare-model.xlsx`: `check_model.py` **14/14 checks pass, 0
  formula errors** (run 2026-12-23).
- `finance/financial-models/shelfshare-cfo-plan-inputs.json` → `shelfshare-cfo-plan-model.xlsx`: **14/14 pass, 0 errors**.
- Colleagues' deliverables listed in the header; brief `projects/shelfshare/brief.md`. Blended CAC and the cash bridge
  are my arithmetic from the model outputs.

### Generator feedback (test finding): what `build_financial_model.py` can't do for this business

1. **No capex or one-off cost line, and no time-varying spend.** Fixed costs and marketing are one flat number a month
   for all 12 months, so the build and the CMO's month-by-month budget (£500, £870, £690…) can't be entered. I had to
   net them off the opening cash.
2. **No pre-revenue period or launch month.** Customers are billed from month 1; there's no way to show a build phase or
   the CMO's 8-week free pilot before paid conversion.
3. **No opening customer base or step acquisition.** New customers are month-1 × geometric growth only; the CMO funnel
   (about 6 pilots converting at launch, then 2 a month) can't be represented.
4. **No funding or inflow line** (Founder top-up, or the £600 monthly budget if it is an inflow), so the funding need
   only shows as negative cash.
5. **CAC excludes pre-period acquisition spend** and is in-month marketing ÷ new customers, so it understates true CAC
   (base £205 in the model vs £349 blended).
6. **Runway is measured only at month-12 burn.** When cash is negative from the start it reports 0, and when the
   business is profitable by month 12 it reports blank, even if cash went negative earlier (base case). A "first month
   cash < 0" output and a peak-funding-need output would be more useful.
7. **Spreading a build cost through fixed costs would be wrong in the Annual sheet**: fixed costs roll forward and inflate
   into years 2 to 5.
8. Minor: fractional customers (9.68 buildings); the premium/payments rows are RentWatch-specific; the VAT flag changes
   nothing in the calculations; the scenario-order check covers revenue only.

## 14. Assumptions and unknowns

Recorded in `shared-knowledge/assumptions-register.md` (AS-011 to AS-015) and on each model's Assumptions sheet. Main
ones: buildings won per month 1 / 2 / 3; churn 4% / 2.5% / 1.5%; liability cover £10 / £5 / £0 per building per month
(placeholder, unknown); contractor maintenance 1 / 0.5 / 0 days a month; post-launch marketing £410 (plan A) or £250
(plan D); £600 monthly budget read as a cap; no VAT charged. Unknowns: actual cover cost; contractor payment timing;
whether a fixed-price build at £5,000 is available. Confidence: medium on the conclusion that plan A is unfunded (it holds
even at the lowest build estimate); low on the revenue forecasts.

## Review comments

## Change history

- 0.1 (2026-12-23): created by Chief Financial Officer (T-0004, FICTIONAL TEST).
