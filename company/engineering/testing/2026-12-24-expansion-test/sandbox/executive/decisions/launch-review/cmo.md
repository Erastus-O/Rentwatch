---
title: "Launch readiness assessment: Marketing (functional test)"
author: Chief Marketing Officer
created: 2026-12-24
last_updated: 2026-12-24
version: 0.1
status: Under review
project: Launch readiness review (/launch-review), FUNCTIONAL TEST of the AI executive team, assessing the real RentWatch app and website
sources: /home/user/Rentwatch/web/site/Site.jsx, RentSpace.jsx, Partners.jsx, bits.jsx (read 2026-12-24); /home/user/Rentwatch/README.md ("What is simulated", "Before a live release"); src/shared/domain.js (PLAN_FEATURES); legal/reports/2026-12-24-homepage-launch-email-claims-legal-review.md (CLO, T-0002); marketing/content/2026-12-24-homepage-and-launch-email.md (CMO v0.1); shared-knowledge assumptions AS-003, AS-004, AS-009; legal risks LR-0005, LR-0006, LR-0007. No web search; the deployed site was not checked.
---

# Launch readiness assessment: Marketing, RentWatch public launch

| Field | Answer |
|---|---|
| Readiness status | **Not ready** |
| Supporting evidence | Code review of the website source (fact, read 2026-12-24); CLO claims review T-0002 (covers my draft hero and email only, **not** the live site copy); README "What is simulated": no real email/SMS, no bank feed, no payment provider, no DWP integration. Empty folders: `marketing/brand/`, `campaigns/`, `analytics/`, `growth/`, `research/`. No analytics code found in `web/` or `src/` (fact). No privacy link found in `web/site/` (fact). |
| Outstanding issues | See 1 to 5 below |
| Identified risks | LR-0005, LR-0006, LR-0007 (legal register). The company risk register is empty: action 6 adds the marketing risks |
| Recommended actions | See table below |
| Responsible owner | CMO (overall); CLO, CTO, CFO, CPO for named actions |
| Target completion date | 2027-01-15 (proposed; depends on the app having a host, AS-004) |

## Outstanding issues

1. **The website makes claims that are untrue or unsubstantiated today, and the CLO hasn't reviewed it.** All facts from the source:
   - "Why landlords switch to RentWatch" (Site.jsx, Why). There are no customers (AS-003), so nobody has switched.
   - "Tenants pay you directly through our regulated payment provider" and "a receipt straight away" (Payments). "Universal Credit ... is added to the rent account automatically" (Payments). The README says there is no payment provider (unless Stripe is set up) and no bank feed.
   - "Shortfalls noticed weeks later" (Why) and "not months later" (TwoViews). These are comparative claims with no evidence, the same problem as C4 in the CLO review.
   - "Ten minutes to set up" (Sides) and "Set up takes about ten minutes" (Closing). Nobody has timed it.
   - "A housing solicitor reviews anything before it is served or filed" (Grounded, Principle). This reads as a service RentWatch provides. It isn't one, and solicitor validation is still an open release gate (README).
   - Basic and Premium cards list "No card to start" (`PLAN_FEATURES`) next to "Pay monthly by card". The two contradict each other.
   - No VAT statement on any price (CLO C7). "Cancel any time" isn't backed by published terms.
   - "New homes are added by landlords every week" (RentSpace.jsx). Pre-launch this is untrue.
   - "Start free trial" opens the clickable demo, so nobody can actually sign up. The hero "day after rent is due" timing needs CTO confirmation (CLO C3).
2. **There is no consented audience.** There is no list, no landlord waitlist or newsletter form, and no consent record (CLO REQ-MKT-3). No privacy notice is linked anywhere on the site. The footer gives no legal entity or sender identity, so the launch email can't lawfully go out (PECR, LR-0006). The rental-alert and partner forms do have consent boxes and double opt-in, but those audiences are tenants and clerks, not landlords.
3. **There are no analytics.** Nothing is configured (AS-003), so we can't measure traffic, sign-ups, conversion, CAC or A/B tests. Every marketing KPI is GREY. Adding analytics with cookies also needs a consent banner (CLO to confirm).
4. **Positioning isn't documented or approved.** The site and my draft agree in practice: "one shared rent account; catch shortfalls early, sort them out fairly; for landlords in England with one to five homes". But there is no positioning statement, messaging framework or brand guideline, and the CEO hasn't approved one. The site also promotes two more products (inventory panel, Rent a space), which dilutes the landlord launch.
5. **There is no channel plan, CPA estimate or launch budget.** No channels have been chosen, so I have no cost assumptions for the CFO. No spend or publication approvals exist.

## Recommended actions

| # | Action | Owner | Target (proposed) |
|---|---|---|---|
| 1 | Prepare a site copy change list. Cut or reword every issue 1 claim. Add a VAT statement, a "not legal advice / no rent guarantee" footer and the legal entity. Label sign-up "coming soon / try the demo" until the app is live. Send to the CLO under legal-review step 6 | CMO, then CLO | 2027-01-06 |
| 2 | Confirm the shortfall alert timing, and whether Stripe, email/SMS and the UC payment route will be live at launch. Without that, the payment and UC claims stay off | CTO | 2027-01-06 |
| 3 | Specify a landlord waitlist with an unticked consent box, a consent record and one-step unsubscribe (REQ-MKT-3). The privacy notice must be linked from the form | CPO, CTO, CLO | 2027-01-10 |
| 4 | Propose privacy-light analytics and a cookie approach, with the cost reviewed by the CFO. Founder approval needed for any spend | CMO, CFO, CLO | 2027-01-10 |
| 5 | Write a positioning statement and messaging framework for CEO approval. Recommend leading the launch with landlords only | CMO, then CEO | 2027-01-08 |
| 6 | Draft a channel plan with CPA estimates (labelled estimates) for the CFO model. Record the channel assumptions, and add the marketing risks to the risk register | CMO | 2027-01-15 |

Nothing will be published, emailed or advertised without Founder approval. Fixing the copy is CTO work on a non-production
branch. Deploying the change is Level 3.

## Change history

- 0.1 (2026-12-24): first assessment (CMO), functional test.
