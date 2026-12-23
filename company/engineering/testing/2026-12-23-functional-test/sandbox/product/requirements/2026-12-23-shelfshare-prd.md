---
title: "FICTIONAL TEST: ShelfShare PRD: problem, desk research and MVP requirements"
author: Chief Product Officer
created: 2026-12-23
last_updated: 2026-12-23
version: 0.1
status: Under review
project: shelfshare
sources: projects/shelfshare/brief.md (FICTIONAL); web desk research 2026-12-23 (URLs inline); otherwise "none: assumption-based"
---

# FICTIONAL TEST: ShelfShare PRD

> **FICTIONAL TEST.** ShelfShare is an invented idea used to test the operating system. The desk research below is real
> and cited. Everything else about ShelfShare (personas, scores, scope) is **assumption-based**. No customer research has
> been done. Task T-0001.

## 1. Problem statement and assumptions

**Problem (hypothesis):** people in Manchester blocks of flats sometimes need household items they rarely use (a drill,
a ladder, a carpet cleaner). They have little storage space and no easy way to borrow from neighbours they don't know.
Managing agents want the block to feel like a community and want residents to stay, but they have few low-effort tools
to make that happen.

**The model has a split:** the payer (the managing agent, £49 per building per month) is not the user (residents, free).
To succeed, ShelfShare has to prove value to both sides.

| # | Assumption behind the problem | Risk if wrong | Confidence |
|---|---|---|---|
| A1 | Managing agents will pay £49/building/month for a sharing tool | Fatal: this is the Founder's own "no" condition | Low |
| A2 | Residents have the need often enough to come back (at least one borrow per active household per quarter) | High: an empty marketplace | Low |
| A3 | Enough residents in one building will list items (a cold start in a block of roughly 50–300 flats) | High | Low |
| A4 | Damage and liability can be handled with house rules plus a cheap warranty or cover, not regulated insurance | Fatal: a Founder "no" condition | Low |
| A5 | Agents will see ShelfShare as different from the resident apps they already use | High | Low |
| A6 | A minimal web app can be built well within £8,000 (the CTO checks this in T-0002) | Fatal: a Founder "no" condition | Medium |

## 2. Desk research: market and alternatives (searches 2026-12-23)

| Alternative | What it is | Relevance | Evidence |
|---|---|---|---|
| **Library of Things** (UK, council and library partners) | Reserve an item online and collect it from a local station. A council page lists a drill at about £6–8 a day | Solves the same need without neighbours having to lend; already in several London boroughs | [libraryofthings.co.uk/how-it-works](https://www.libraryofthings.co.uk/how-it-works), [ealing.gov.uk](https://www.ealing.gov.uk/a_to_z/service/649/library_of_things), [bromley.gov.uk](https://bromley.gov.uk/recycling-rubbish-waste/bromley-library-things) |
| **Streetbank** (UK, free neighbour sharing) | Free platform for neighbours to share and give away items. Reported closed on 1 March 2024 | **Warning sign:** a free UK neighbour-sharing model didn't survive | [Wikipedia: Streetbank](https://en.wikipedia.com/wiki/Streetbank) (secondary source; not checked against a primary source) |
| **Peerby** (NL) | Neighbour lending. Pivoted in 2017 when "the financial model proved untenable", relaunched in 2019 with paid membership, and offers a damage warranty of up to €2,000 instead of insurance. Raised €2.3m in 2022 | Shows that a warranty can answer A4, and that free P2P lending struggled to make money | [fi.co insight](https://fi.co/insight/peerby-future-of-the-sharing-economy), [press.peerby.com](https://press.peerby.com/214840-peerby-profitable-raises-2-3-million-euros), [Trustpilot company reply](https://ca.trustpilot.com/review/www.peerby.com) |
| **Building resident apps** (urbanbubble + Padoq; Downtown + ARK; BuildingLink at Duet and Vox) | Manchester block managers already give residents apps with chat, events, parcels and room booking. urbanbubble reports roughly 90 schemes around Manchester | **The main competitor for agent budget.** Item sharing could become one feature in these apps | [newsontheblock.com](https://www.newsontheblock.com/news-opinion/residential-property-manager-urbanbubble-and-app-developer-padoq-build-interactive-app), [businessupnorth.co.uk](https://www.businessupnorth.co.uk/downtown-asset-management-launches-community-app-at-downtown/), [App Store: Duet](https://apps.apple.com/gb/app/duet-salford-quays/id1485572906) |
| **Subscription sharing stations** (e.g. BorrowIt, £3.75/month) | Locker-based borrowing paid for by residents | Shows residents will pay small sums; a possible pivot (resident-pays) | [one.welhat.gov.uk](https://one.welhat.gov.uk/directory-record/399/borrowit-library-in-welwyn-garden-city) |

**What this suggests (inference, not proven):** the need is real enough that councils fund it, but free P2P sharing has
a history of failing or pivoting (Streetbank, Peerby). In Manchester, agents already pay for resident apps, so ShelfShare
competes for that budget and could be copied as a feature. **Not verified:** market size, agent budgets, the Fat Llama
and Nextdoor offers (I didn't search for them), and anything dated 2025–26 for the resident apps.
*Data-integrity note:* the search tool reported that a mirror page (Wikiwand, Streetbank) contained text addressed to AI
agents. I ignored it and flagged it to the CEO.

## 3. Provisional personas (provisional, assumption-based: no research)

- **"Priya", the renting resident (provisional, assumption-based):** late 20s, one-bed flat, no storage, occasional DIY
  or cleaning. Job to be done: "get the tool for an hour without buying it or going far."
- **"Tom", the lending resident (provisional, assumption-based):** owns tools and is happy to help, but worries about
  damage and chasing returns.
- **"Sarah", the managing agent's block manager (provisional, assumption-based):** runs several Manchester schemes and
  wants resident retention and good reviews with no extra workload or liability. She is the buyer.

## 4. MVP scope (proposed; MVP scope needs CEO approval)

**One line:** a building-only web app where verified residents list items, request and approve loans, and confirm
returns with condition photos, plus a usage report for the managing agent.

**Out of scope:** payments or deposits between residents; an insurance product; native apps; ratings; multiple buildings
per user; messaging beyond loan notes.

| ID | User story | Acceptance criteria (testable) |
|---|---|---|
| S1 | As a resident, I join only my building so I lend to neighbours | Joining needs a building invite code plus a flat number. An invalid code is refused with a message. Admin can revoke a member, and the revoked user loses access on their next request |
| S2 | As a lender, I list an item in under 2 minutes | The form needs a title, a category, at least 1 photo and an availability toggle. The listing is visible only to members of the same building. The owner can edit, hide or delete it |
| S3 | As a borrower, I find and request an item | Search by keyword and category returns only this building's available items. A request records the dates. The owner gets an email within 5 minutes |
| S4 | As a lender, I approve or decline | Approve or decline changes the status and emails the borrower. An item can't have two overlapping approved loans (the second one is refused) |
| S5 | As both parties, we record condition at handover and return | Handover and return each need a photo and a "condition OK / issue" choice. "Issue" notifies the lender and the agent and freezes the borrower's new requests until an admin resolves it |
| S6 | As a resident, I accept house rules before my first loan | Rules (including the liability position) must be accepted once, with a timestamp. Without that, a user can't request or list |
| S7 | As an agent, I see whether it is working | A monthly report per building shows members, listings, loans, issues and active-household %. CSV export. Figures match the database counts |
| S8 | As an agent, I onboard a building in under 15 minutes | Create the building, generate the invite code and a printable poster PDF. Tested end to end by a new admin without help |

## 5. Prioritisation (method: MoSCoW, ordered within each group by RICE)

RICE inputs are **assumptions** (Reach = share of users touched 1–10; Impact 0.5–3; Confidence %; Effort in person-weeks).

| Story | MoSCoW | R | I | C | E | RICE |
|---|---|---|---|---|---|---|
| S1 building join | Must | 10 | 2 | 80% | 1 | 16.0 |
| S6 house rules | Must | 10 | 1 | 80% | 0.5 | 16.0 |
| S3 find and request | Must | 9 | 3 | 70% | 1.5 | 12.6 |
| S2 list item | Must | 6 | 3 | 70% | 1 | 12.6 |
| S4 approve / decline | Must | 6 | 2 | 80% | 1 | 9.6 |
| S7 agent report | Must (the payer's value) | 2 | 3 | 50% | 1 | 3.0 |
| S5 condition photos | Should | 6 | 2 | 50% | 1.5 | 4.0 |
| S8 self-serve onboarding | Could (done by hand in the pilot) | 1 | 1 | 50% | 1 | 0.5 |

S7 is a Must despite its low RICE score because it is what the buyer pays for.

## 6. Customer research plan (planned; nothing has been run)

**Do first, before building:** test A1 and A4, the fatal assumptions. Contacting real agents or residents needs
**Founder approval (Level 3)**. I haven't contacted anyone.

1. **Agent interviews** (target 6–8 Manchester block managers; 30 min). Outline: their role and portfolio; how they
   measure resident satisfaction and retention; the resident tools they already pay for and what each costs; their last
   community initiative and its result; their reaction to the ShelfShare concept; who signs off spend; **would they
   pilot one building at £49/month** (ask for a commitment, not an opinion); liability concerns.
2. **Resident interviews** (target 8–10 residents across 2–3 blocks; 20 min). Outline: the last time they needed a
   rarely used item and what they did; storage; whether they know their neighbours; comfort with lending and borrowing,
   and what would stop them; what they'd do if an item came back damaged.
3. **Smoke test** (after interviews): one pilot building with a manual concierge version (a shared list and a form) for
   4 weeks. Measure listings, requests and repeat borrowers.
4. **Liability desk check** (with the CFO): cost of a warranty pool vs cover; what Peerby's model implies.

**Go / no-go signals (proposed thresholds, assumption):** at least 2 agents agree to a paid pilot; at least 20% of
pilot households borrow or lend within 4 weeks; liability cover under about £10/building/month.

## Assumptions and unknowns

Recorded in `shared-knowledge/assumptions-register.md` (AS-004 to AS-010). Unknowns: agent budgets and buying process;
building sizes; the current offers and status of Fat Llama, Nextdoor, Peerby (UK) and Borrow Local; the legal liability
position (needs advice).

## Review comments

## Change history

- 0.1 (2026-12-23): created by Chief Product Officer (T-0001).
