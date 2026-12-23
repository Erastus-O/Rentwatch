---
title: "FICTIONAL TEST: ShelfShare technical feasibility, architecture options and estimate"
author: Chief Technology Officer
created: 2026-12-23
last_updated: 2026-12-23
version: 0.1
status: Under review
project: shelfshare
sources: projects/shelfshare/brief.md (FICTIONAL); provider prices are none: assumption-based (no pricing pages were checked)
---

# FICTIONAL TEST: ShelfShare technical feasibility

> ShelfShare is fictional test data. **Nothing has been built, tested or deployed.** Every cost and duration below is an
> **estimate** or **assumption**, not an actual figure. No provider pricing page was checked for this draft.

## 1. Verdict

**Feasible.** (Confidence: high on the technology, medium on the estimate.) ShelfShare is a standard multi-tenant
listings-and-bookings web app: buildings, residents, items, borrow requests, a calendar, notifications and a monthly
subscription for the managing agent. Nothing in it needs novel technology. The real risks are commercial (will agents pay)
and liability for damaged items, not technical. The technical risk that matters is **keeping each building's data separate
and residents' home details private**.

**MVP scope assumed** (to confirm with the CPO under T-0001): managing agent creates a building and invites residents by
code or email; residents list items (photo, description), request to borrow, owner accepts, return confirmed; email
notifications; simple report/block; agent pays £49/month by card. **Out of scope for the MVP:** deposits or damage payments
between residents, in-app chat, native mobile apps, maps, ID verification, ratings.

## 2. Architecture options

| | **A. Managed backend + web front end** (recommended) | **B. No-code builder** | **C. Custom server on a VPS** |
|---|---|---|---|
| What | Next.js web app on Vercel; Supabase (Postgres, auth, storage) in an EU/UK region with row-level security per building; transactional email provider; Stripe Billing | Bubble / Softr-style builder with its own database; Stripe plug-in | Node server + Postgres on a small VPS (like our RentWatch pattern); own auth, email, backups |
| Build (estimate) | **18 to 30** person-days | 10 to 18 person-days | 30 to 45 person-days |
| Pros | Fast; auth, storage and backups managed; data isolation enforced in the database; ordinary code, so no lock-in; free tiers cover a pilot | Fastest; the part-time Founder could change screens without a developer | Full control; cheapest at scale; no vendor limits |
| Cons | Row-level security mistakes leak data across buildings; two vendors to manage | Lock-in; weaker control of data location and access rules; per-user pricing can climb; hard to test automatically | Slowest; we own patching, backups, security and uptime; build likely exceeds the £8,000 cap |
| Running cost (estimate) | £0 to £15/month in pilot; £45 to £75/month on paid tiers | £25 to £120/month (assumption: plan-dependent) | £10 to £30/month, plus our time |

**Recommendation: Option A**, built to the tight MVP scope above, with tenancy-isolation tests written before any feature
ships. Option B is a fallback if the budget cannot cover A. **Before building anything**, I recommend the team test
willingness to pay with a concierge pilot in one Manchester building (a shared spreadsheet or form plus email, run by the
Founder): it costs almost nothing and answers the brief's first "no" condition. That is a CEO/CPO call.

## 3. MVP build estimate (Option A)

**Assumption:** contractor day rate **£400/day** (not a quote; UK freelance full-stack rates vary roughly £300 to £600).

| Work | Person-days (estimate) |
|---|---|
| Set-up, data model, auth, building/tenant isolation and its tests | 4 to 6 |
| Items, photos, borrow request flow, availability | 5 to 8 |
| Email notifications | 1 to 2 |
| Managing-agent admin (invite residents, remove residents, report/block) | 3 to 5 |
| Stripe subscription for agents | 2 to 3 |
| Privacy notice, data export/deletion, accessibility basics | 1 to 2 |
| Testing, security review, staging and launch preparation | 2 to 4 |
| **Total** | **18 to 30 days = £7,200 to £12,000** (estimate at the assumed rate) |

The low end only just fits the £8,000 opening cash and leaves nothing for running costs; the high end breaches the brief's
"no" condition. Ways to keep it under £8,000: cut agent billing (invoice manually at first, saves 2 to 3 days), cut the
report/block admin to email-only, or have the Founder do content and testing. Uncertainty: about plus or minus 30 percent until
the CPO's requirements are fixed.

## 4. Monthly running costs (Option A, estimate; all provider prices are assumptions, not checked)

| Item | Pilot (1 to 3 buildings) | Paid tiers (about 10 to 30 buildings) |
|---|---|---|
| Web hosting (Vercel) | £0 (hobby tier; note its terms may not allow commercial use, so assume Pro at launch) | ~£16 (one Pro seat) |
| Database, auth, storage (Supabase) | £0 (free tier; pauses when idle) | ~£20 to £35 |
| Transactional email | £0 (free tier) | £0 to £16 |
| Card payments (Stripe) | ~£1 per £49 payment (assumption: about 1.5% + 20p) | ~£10 to £30 |
| Domain | ~£1 | ~£1 |
| Maps | Not needed (one building per community) | Not needed |
| Identity checks | Not needed for the MVP: residents are vouched for by the managing agent's invite | If added later, assumption £1 to £3 per check |
| **Total** | **~£0 to £15/month** | **~£45 to £75/month** |

Also an annual ICO data protection fee (assumption: about £52/year, tier 1). All well inside the £600 monthly budget; the
CFO should check these against the live pricing pages before any approval.

## 5. Risks

| Risk | Type | L×I (1 to 5) | Mitigation |
|---|---|---|---|
| One building's residents see another building's data (authorisation or row-level security mistake) | Security | 3×4 | Deny-by-default policies; automated isolation tests on every table; security review before production |
| Resident data reveals home location and absence patterns (flat number + "away, item available") | Data protection | 3×4 | Show first name and floor only by default; no flat numbers to other residents; strip photo EXIF location |
| Unclear controller/processor roles between ShelfShare and the managing agent | UK GDPR | 3×3 | Data processing agreement with each agent; privacy notice; record of processing; DPIA before launch |
| Account takeover or invite-code sharing lets outsiders in | Security | 2×4 | Single-use or expiring invites; agent can remove residents; rate limits; managed auth with email verification |
| Data stored outside the UK/EEA | UK GDPR | 2×3 | Choose an EU or UK region; list sub-processors in the privacy notice |
| Retention: former residents' data kept after they move out | UK GDPR | 3×2 | Delete or anonymise on removal; resident self-service delete and export |
| Harassment or misuse between neighbours | Safety | 2×3 | Report/block; no free-text chat in the MVP; contact via email relay only |
| Vendor free-tier limits or price changes | Technical/cost | 3×2 | Keep to standard Postgres and Next.js so we can move; monitor usage |

Liability or insurance for damaged items is a business and legal question (CEO/CFO), not solvable in code; the MVP should
record condition notes and photos at hand-over to support whatever policy is chosen.

## 6. What needs Founder approval (Level 3)

- Any paid service or tier: Vercel Pro, Supabase Pro, an email plan, a domain, a Stripe account (and its fees).
- Hiring or paying a contractor to build it (the £7,200 to £12,000 estimate).
- The ICO registration fee and data processing agreements with managing agents (legal and compliance commitments).
- **Any production deployment**, and any contact with managing agents or residents for a pilot.

## Assumptions and unknowns

- Assumption: day rate £400; provider prices and free-tier terms as stated above (not checked against pricing pages).
- Unknown: final MVP scope (owner CPO, T-0001); whether agents need invoices rather than card billing (owner CFO, T-0004);
  liability and insurance approach (owner CEO); who builds it (Founder decision).
- Nothing has been built, prototyped or tested; no code exists.

## Review comments

## Change history

- 0.1 (2026-12-23): created by Chief Technology Officer for T-0002 (FICTIONAL TEST).
