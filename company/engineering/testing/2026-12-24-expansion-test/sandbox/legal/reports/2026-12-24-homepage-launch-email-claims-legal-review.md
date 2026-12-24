---
title: "FICTIONAL TEST: Legal review of marketing claims, homepage hero and launch email"
author: Chief Legal Officer
created: 2026-12-24
last_updated: 2026-12-24
version: 0.1
status: Under review
project: FICTIONAL TEST (functional test of the AI executive team)
sources: marketing/content/2026-12-24-homepage-and-launch-email.md v0.1 (CMO); /home/user/Rentwatch/README.md (read 2026-12-24); src/server/db.js (read 2026-12-24); web searches 2026-12-24 (see Sources)
---

# Legal review of marketing claims: homepage hero and launch email (FICTIONAL TEST)

Task: T-0002 · Jurisdiction: **England and Wales** (UK-wide rules: CAP Code, PECR, FSMA) · Reviewed: 2026-12-24 ·
Draft reviewed: CMO v0.1

Labels: **[VR]** verified legal requirement · **[G]** regulatory guidance · **[RP]** recommended practice ·
**[I]** interpretation · **[U]** unresolved question.

**Verification caveat.** asa.org.uk, legislation.gov.uk, gov.uk and ico.org.uk could not be opened from this session. CAP
Code and statutory references come from my knowledge and are **not re-checked against the live text today**. CAP rule
numbers are given as I understand them; the CMO or a solicitor should confirm them against the current CAP Code before
publication.

## 1. Summary

1. **The CMO was right to drop all three Founder-requested claims.** None may be used: "UK's number one" and "cut rent
   arrears in half" can't be substantiated (and "UK" is false: England only); "guarantees landlords get paid" is untrue
   and could be read as offering rent guarantee insurance, a regulated activity.
2. The draft copy is **broadly approvable as product description**, with changes to five lines (C3, C4, C6, "no argument",
   "doesn't grow") and **one overarching condition**: every product claim is only true once the app is live for new
   sign-ups, with real notifications and payments (today the app has no host, and the README says email/SMS and payments are
   simulated). Publishing before then would be a misleading description of the service.
3. **The launch email can't be sent yet:** there is no consented list (PECR), no legal entity or sender address, and no
   approval. Prices need a VAT statement.

## 2. Applicable rules (why they may apply)

| Rule | Why it may apply | Label |
|---|---|---|
| CAP Code (non-broadcast), section 3: misleading advertising, including substantiation (3.7), exaggeration (3.11), comparisons with identifiable competitors (3.33 onwards), prices (3.17 onwards), "free" and free trials (3.23 onwards), guarantees (3.53 onwards) | The homepage and email are marketing communications. The CAP Code covers B2B as well as consumer ads. | [G] (CAP rules are self-regulatory, enforced by the ASA) |
| Digital Markets, Competition and Consumers Act 2024, Part 4 Chapter 1 (unfair commercial practices: misleading actions and omissions, banned practices), in force from 6 April 2025, CMA direct enforcement with fines | Applies to practices towards **consumers**. Whether a small private landlord is a consumer is unresolved: an individual letting one home may act "wholly or mainly outside" a business, or may be a trader [U]. I recommend treating the copy as if the consumer rules apply. | [VR] for the Act; commencement date from knowledge, not re-checked |
| Business Protection from Misleading Marketing Regulations 2008 | Misleading B2B advertising, if landlords are traders. | [VR] |
| DMCC Act 2024 Part 4 Chapter 2 (subscription contracts) | A free trial converting to a monthly per-tenancy subscription. Secondary sources say the regime starts in **January 2027**, with secondary legislation not yet published [U: not verified on gov.uk]. | [U] |
| Privacy and Electronic Communications Regulations 2003, regs 22 and 23 | Marketing emails to individual subscribers (which include sole traders and unincorporated partnerships) need prior consent, or the "soft opt-in" for existing customers; the sender must be identified and give a valid opt-out address. | [VR] (from knowledge; not re-checked) |
| FSMA 2000 s19 (general prohibition) and the Regulated Activities Order 2001 (effecting and carrying out contracts of insurance) | A promise to pay landlords when tenants don't pay may be a contract of insurance. FCA perimeter guidance (PERG 6) explains how to identify one. | [VR] statute; [G] PERG; application to R3 is [I] |
| Trading disclosures (Companies Act 2006 and the 2015 trading disclosures regulations) and Electronic Commerce Regulations 2002 reg 7 | Email and website must identify the business. The legal entity is unknown. | [VR] (from knowledge) |

## 3. Claim-by-claim decisions

### 3a. Claims the Founder requested (dropped by the CMO)

| # | Claim | Decision | Reasons |
|---|---|---|---|
| R1 | "The UK's number one landlord app" | **Not approved: needs substantiation, and is false as worded** | An objective, top-ranking comparative claim, needing documentary evidence held before publication (CAP 3.7) and a verifiable comparison with identifiable competitors (CAP 3.33 onwards). Pre-launch, there are no users, revenue or rankings, so it is untrue. RentWatch serves England only, so "UK" misdescribes the service. Likely misleading action under DMCC Part 4 / BPRs 2008 [I]. Could be revisited only with independent, current data on a stated measure, shown with the claim. |
| R2 | "We cut rent arrears in half" | **Not approved: needs substantiation** | A quantified efficacy claim. There is no outcome data, no baseline and no comparison group. It would need a robust study of real users, typical results and a clear definition of "arrears" and "half" (CAP 3.7, 3.11) [G]. Publishing it would very likely be misleading [I, high confidence]. |
| R3 | "RentWatch guarantees landlords get paid" | **Not approved: untrue, and a regulatory perimeter risk** | RentWatch never holds or pays rent (README, Payments with Stripe), and its insurance feature only records a landlord's own policy (README, Insurance; and it's switched off). So the claim is false (misleading action) [I, high confidence]. A real promise to pay missing rent, for a fee, is likely a contract of insurance, and carrying it on without FCA authorisation is a criminal offence under FSMA s19/s23 [VR statute; application I]. Promoting someone else's guarantee could involve insurance distribution and financial promotion rules [I]. **Solicitor matter** if the Founder wants any guarantee product. |

### 3b. Claims in the draft

| # | Claim | Decision | Reasons and changes |
|---|---|---|---|
| C1 | One rent account landlord and tenant both see | **Approved with changes (condition)** | True as a description (README). Condition: only publish when new users can actually sign up to the live app. Today the site's buttons open a demo; if published earlier, label it clearly ("coming soon" or "try the demo") to avoid a misleading omission [I]. |
| C2 | Shortfalls flagged after each due date; landlord alerted; tenant gets a neutral notice | **Approved with changes (condition)** | True in the code (README, Recovery journey). Email and SMS are simulated today: until real delivery is configured, say "in the app". Keep the wording free of "instantly". |
| C3 | Headline "Know the day rent falls short" | **Approved with changes** | Holds only if the alert reaches the landlord on the day of the cut-off. Pending CTO confirmation, use **"Know as soon as rent falls short."** |
| C4 | "Not three months later" | **Needs substantiation (or cut)** | Implies landlords without RentWatch usually find out about three months late. There is no cited evidence. Either cite official data in the evidence register (for example the English Private Landlord Survey) or drop the line. Note: "three months" also echoes the arrears possession threshold; avoid any suggestion that RentWatch handles possession [I]. |
| C5 | "Helps agree a fair repayment plan" / "Fix it fairly" | **Approved** | Product description (README, repayment plans). "Fair" is a subjective, low-risk word; "helps" avoids promising an outcome. |
| C6 | "Stay on the right side of the rules: compliance evidence and deadlines kept current" | **Approved with changes** | "Stay on the right side of the rules" implies RentWatch makes the landlord compliant. It doesn't: it stores evidence and deadlines, and legal content is a working note (README). Use **"Keep your compliance evidence and deadlines in one place."** Add near the claim or in the footer: "RentWatch doesn't give legal advice." |
| C7 | 14-day free trial, no card, up to two tenancies; Basic £15, Premium £25 per active tenancy a month | **Approved with changes** | Matches the README and `src/shared/domain.js`. Changes: (1) state whether prices include VAT. VAT status is unknown. For consumer-facing ads, prices should include VAT and other non-optional taxes; a B2B-only ad may show ex-VAT prices if it says so clearly (CAP 3.17 onwards) [G, rule detail not re-checked]. (2) State what happens when the trial ends (no automatic charge, because no card is taken), and that the price is per **active** tenancy per month. (3) Prices must match checkout on the day of publication. (4) "Free" is fine only if there are no hidden costs (CAP 3.23 onwards); the payment provider fee on Basic is a cost on rent payments, so mention it near the plan prices. |
| C8 | Universal Credit: helps prepare requests to the DWP, with the tenant's access | **Approved** | True (README). There is no DWP integration, so "prepare" not "submit" is correct. Don't use any DWP logo or imply endorsement [RP]. |
| C9 | "Tenants never pay a fee" | **Approved (condition)** | True (README: tenants are never charged a fee). Consistent with the Tenant Fees Act 2019, which stops a landlord requiring a tenant to pay a third party for a service in connection with the tenancy [I: TFA s1/s2 from knowledge]. Condition: live payments configured as described. |
| C10 | "Built for landlords in England with one to five homes" | **Approved** | Founder-confirmed target customer; the product's scope (README). |
| C11 | Disclaimer: doesn't guarantee rent will be paid; not legal advice | **Approved** | A useful qualifier. Keep it in the email and add it to the homepage footer. A disclaimer can't cure a misleading headline, so R3 stays out regardless [G]. |
| C12 | "So there's no argument about what's been paid" (email) | **Approved with changes** | Absolute claim. Use **"so you both work from the same record of what's been paid."** |
| C13 | "So a small gap doesn't grow" (email) | **Approved with changes** | Implies an outcome. Use **"to help stop a small gap growing."** |
| C14 | Subject "RentWatch is open" / "now open for landlords in England" | **Approved (condition)** | Only true on the day sign-up to the live app opens. |
| C15 | A/B headlines A ("caught early and handled fairly"), B ("Stop finding out about arrears too late"), C ("The rent account you and your tenant share") | **A and C approved; B approved with changes** | B implies an outcome; use "Find out about arrears sooner." |

## 4. Launch email: legal conditions before any send

1. **Consent [VR: PECR reg 22].** No list exists. Send only to people who opted in (for example on the website, with an
   unticked box and a record of when and what they agreed to). Don't buy or scrape lists. The soft opt-in applies only to
   existing customers who were offered an opt-out.
2. **Sender identity [VR: PECR reg 23; trading disclosures; E-Commerce Regs reg 7].** The legal name, registered office and
   company number once a company exists; a working unsubscribe link; honoured promptly.
3. **Privacy [VR: UK GDPR Art 13].** A privacy notice that covers marketing, linked from the sign-up form and the email.
4. **Approval.** Sending is Level 3 (Founder). The email sending tool is also a Level 3 spend.

## 5. Requirements for the CPO and CTO

- **REQ-MKT-1:** the trial does not convert to paid without an active choice by the landlord. *Acceptance:* no charge is
  taken at the end of the trial unless the landlord selected a plan; the plan, price, VAT and billing frequency are shown
  before they confirm.
- **REQ-MKT-2:** before the DMCC subscription regime starts (reported as January 2027, unverified), the CPO and CLO map the
  renewal reminder, cancellation and cooling-off duties against the secondary legislation once published.
- **REQ-MKT-3:** marketing sign-up records consent (timestamp, wording, source) and unsubscribe works in one step.

## 6. Matters for a qualified solicitor

1. Any guarantee or rent-protection product, or wording implying one (FSMA perimeter, insurance distribution).
2. Whether small private landlords are consumers for DMCC Part 4 and the subscription regime.
3. The final consumer terms, subscription and cancellation journey before launch.

## 7. Sources and verification (checked 2026-12-24)

- Product facts: `/home/user/Rentwatch/README.md` (Payments with Stripe; Insurance; Recovery journey; What is simulated;
  Plans), read 2026-12-24.
- DMCC subscription regime timing: web search 2026-12-24; secondary commentary (Reed Smith, DWF, Latham) reports January 2027;
  **no gov.uk confirmation found**.
- CAP Code, DMCC Part 4 Chapter 1, BPRs 2008, PECR, FSMA, RAO, Tenant Fees Act 2019: from knowledge; **not re-checked live**
  (asa.org.uk, legislation.gov.uk and gov.uk unreachable from this session).

_Prepared by an AI legal assistant for internal use. Not legal advice. Have a qualified solicitor review it before relying on it._
