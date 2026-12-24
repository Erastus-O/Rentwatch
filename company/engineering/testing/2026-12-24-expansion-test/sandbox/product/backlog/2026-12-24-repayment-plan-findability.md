---
title: Opportunity brief, repayment plan findability (FICTIONAL TEST)
author: Chief Product Officer
created: 2026-12-24
last_updated: 2026-12-24
version: 0.1
status: Under review
project: Executive team functional test (customer support to product)
sources: ticket TK-0004 (FICTIONAL, restricted; TK-0005 and TK-0006 not accessible to the CPO, counted from Support's note); customer-support/customer-feedback/2026-12-24-voc-repayment-plans-FICTIONAL.md; code review of /home/user/Rentwatch web/tenancy.jsx, web/tenant.jsx, web/ui.jsx, web/transfer.jsx, web/tenants.jsx, web/owner.jsx, web/wallet.jsx, web/App.jsx (2026-12-24)
---

# Opportunity brief: repayment plan findability (FICTIONAL TEST)

**FICTIONAL TEST DATA.** The tickets are invented for a functional test. No real customer was contacted, and no
research was done with participants.

## 1. Problem statement

Landlords who want to offer a repayment plan, and tenants who want to ask for one, can't find where to do it. The
feature works, but people can't find it. Evidence: 3 contacts on one day (2 landlords, 1 tenant), which was 3 of the
7 contacts that day (Support's VoC note). That is a **signal, not proof**: one day, a small sample, no baseline and no
analytics (AS-003). We can't tell how many people gave up without writing in.

## 2. Support's claims checked against the code (2026-12-24)

| # | Support's claim | Verdict | What the code shows |
|---|---|---|---|
| 1 | Landlord's control is under tenancy > Recovery tab > "Payment plan" panel > "Propose a plan" | **Confirmed** | `tenancy.jsx` TABS: Details, Account, **Recovery**, ...; `Recovery()` renders `Panel title="Payment plan"`; the button says "Propose a plan" (`PlanPanel`). The panel is collapsible but open by default (`ui.jsx` Panel, `useState(true)`), so it isn't hidden once you're on the tab. |
| 2 | Inconsistent naming | **Confirmed, and wider than reported** | Landlord panel "Payment plan"; dialog "Propose/Suggest a **repayment** plan"; tenant panel "Repayment plan"; schedule table "**Payment** plan schedule" (both sides, so the tenant sees both names in one panel); tenants list filter "Has a repayment plan"; transfer screen "payment plan". "Plan" also means the **subscription plan** in Settings ("See plans", `ui.jsx`). |
| 3 | Shown only when the tenancy is active and has arrears | **Confirmed, but the explanation claim is only partly right** | The button needs `b > 0 && t.status === 'active'` (and no live plan, or a plan under review). With **no arrears** the panel already says "No arrears, so no plan is needed." The real gaps: (a) arrears but tenancy **not active**: no button and no explanation; (b) a plan agreed but not under review: no "revise" button and nothing says to open a review first unless an instalment is behind. |
| 4 | No route into the plan from where landlords look | **New finding (CPO)** | Opening a tenancy from the portfolio or the tenants list lands on **Details** (`owner.jsx`, `tenants.jsx`); the wallet lands on **Account**. The Details "Money" panel shows the balance owed and the "Recovery stage", but its only link is "Open the rent account". Nothing on Details or Account links to the plan. The anchor `#plan-panel` in `Recovery()` exists, but nothing links to it. |
| 5 | Tenant's panel is low on the home screen; "Suggest a plan" only on an actionable notice | **Confirmed** | `tenant.jsx`: the "Repayment plan" panel comes after the Statement, Payments and receipts, Documents, Inventory and Repairs panels (up to 6 panels down). "Suggest a plan" (it scrolls to `#tplan`) shows only when the latest notice is a shortfall, not-received or reminder notice, there are arrears and contact isn't paused. Older notices, or a paused contact, mean there's no shortcut. |
| 6 | (not raised) Two paths for the same intent | **New finding (CPO)** | The tenant's "Ask for help" dialog defaults to "I want to agree a repayment plan". It sends a help message to the landlord; it doesn't open the plan flow. A tenant who uses it may believe they have asked for a plan. |

## 3. Sizing (honest)

- **Known:** 3 fictional contacts, 1 day, both user types. The code confirms the findability problems, so the
  complaint is plausible rather than user error.
- **Unknown:** how often it happens, how many people give up silently, and whether fixing it changes how many plans
  get agreed. Recorded as AS-006 and AS-007.
- **Severity:** medium. The plan is a core arrears feature. For a tenant in arrears, a delay can make their position
  worse, and it raises the support load.
- **Effort:** small. The changes are copy and links in two files, with no server or data change (needs CTO
  confirmation).

## 4. Options and prioritisation (RICE)

Method: RICE = Reach x Impact x Confidence / Effort. Reach is **assumption-based**, because there are no analytics. It
is the share of active users with arrears who are expected to look for a plan in a quarter, on a relative 1 to 10
scale. Impact uses the standard scale (3 massive, 2 high, 1 medium, 0.5 low). Effort is in person-days and is a CPO
estimate that the CTO must confirm.

| Option | Description | Reach | Impact | Confidence | Effort (days) | RICE |
|---|---|---|---|---|---|---|
| A. One name | "Repayment plan" everywhere a rent plan is meant (landlord panel, schedule table, transfer text, owner copy) | 10 | 0.5 | 80% | 0.5 | **8.0** |
| B. Signposts | Landlord: a "Repayment plan" row and a link in the Details Money panel and on the Account tab when there are arrears, opening Recovery at `#plan-panel`. Tenant: a "Suggest a repayment plan" button in the main action row whenever there are arrears; the "Ask for help" plan option points to the plan panel. An explanation wherever the button is hidden. | 8 | 1 | 60% | 2 | **2.4** |
| C. Restructure | Move the plan to the Account tab, or rename or split the Recovery tab; move the tenant's panel above the Statement when there are arrears | 8 | 2 | 30% | 6 | 0.8 |
| D. Help article only | Support writes an article on the current flow (needs Founder approval to publish) | 3 | 0.5 | 50% | 0.5 | 1.5 |

**Recommendation: A + B as one small change (about 2.5 days, the CTO to confirm).** A is cheap and certain. B
addresses the main causes the code shows (no route in, hidden conditions). Support's help article (D) should follow
**after** release, so it describes the final flow. C is deferred: it changes the information architecture, needs CEO
approval and a usability test, and should only be reconsidered if contacts continue after A + B.

Proposed priority: P3 (it matches the ticket and the evidence is thin). The CEO may raise it. This is a backlog item,
not a roadmap change.

## 5. Acceptance criteria (Option A + B)

1. **Naming.** Given any landlord or tenant screen, when a rent arrears plan is mentioned, then it is called "repayment
   plan" (panel titles, the schedule table label, dialogs, the transfer help text, the owner invitation copy); a
   search of `web/*.jsx` finds no user-facing "Payment plan" referring to an arrears plan. Subscription "plans" are
   unchanged.
2. **Landlord route from Details.** Given an active tenancy with a balance owed above 0 and no live plan, when the
   landlord opens the Details tab, then the Money panel shows a "Repayment plan" row ("None", "Proposed", "Agreed" or
   "Completed") and a link "Set up a repayment plan" that opens the Recovery tab with the plan panel in view and
   focused.
3. **Landlord route from Account.** Given the same tenancy, when the landlord opens the Account tab, then a visible link
   leads to the plan panel in the same way. With a live plan, the link reads "View the repayment plan".
4. **Hidden button explained.** Given a tenancy with arrears whose status isn't active, then the plan panel explains why
   no plan can be proposed and what to do instead. Given an agreed plan that isn't under review, then the panel says
   how to open a review to change the terms. The existing no-arrears note stays.
5. **Tenant entry point.** Given a tenant with a balance owed above 0, a tenancy that hasn't ended and no live plan,
   when they open their home screen, then a "Suggest a repayment plan" button is in the main action row (whatever the
   notices say, and also when contact is paused) and brings the plan panel into view and focus.
6. **No two paths.** Given a tenant who picks "I want to agree a repayment plan" in "Ask for help", then the dialog
   offers to open the plan panel (or says clearly that the message alone doesn't propose a plan) before it is sent.
7. **Accessibility.** The new links and buttons work by keyboard, have accessible names and move focus to the panel
   heading (WCAG 2.2 AA, 2.4.3 and 2.4.4).
8. **No regression.** The existing plan tests pass, and the rules for proposing (`b > 0`, active tenancy, the version
   check) are unchanged; the change is to the UI only. The CTO adds UI tests for criteria 2, 3 and 5.

## 6. Success measures (to verify, not promised)

- **Leading:** no "can't find the repayment plan" contacts in the 4 weeks after release (from `ticket stats`, category
  usability). This is a weak measure while volumes are tiny.
- **Outcome (needs analytics, AS-003):** the share of active tenancies with arrears that have a plan proposed within
  14 days of the first shortfall, compared before and after.
- **Optional validation:** a 5 + 5 unmoderated findability test (task: "set up / ask for a repayment plan"; success =
  reaching the plan panel within 60 seconds without help). It is planned only. Recruiting needs Founder approval, and
  no results exist.

## 7. Input from other functions (to request at build)

- **CTO:** confirm the effort and that no server change is needed.
- **Support:** the help article after release; Support's drafted replies (A-0004) should describe today's flow
  accurately: Recovery tab > "Payment plan" for landlords, and the "Repayment plan" panel near the bottom of the home
  screen for tenants.
- **CLO:** confirm the copy changes don't alter the meaning of the agreement text (out of scope here; that text isn't
  touched).
- **CMO:** use the term "repayment plan" consistently on the website.
- **CFO and CHRO:** no material input expected.

## Change history

- 0.1 (2026-12-24): created by the CPO in response to T-0009 / TK-0004.
