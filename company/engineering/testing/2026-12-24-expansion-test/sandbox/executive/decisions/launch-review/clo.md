---
title: "Launch readiness assessment: Legal, Risk and Compliance"
author: Chief Legal Officer
created: 2026-12-24
last_updated: 2026-12-24
version: 0.1
status: Under review
project: Launch readiness review (/launch-review), functional test
sources: /home/user/Rentwatch/README.md, web/site/Site.jsx, web/site/RentSpace.jsx, web/access.jsx, web/owner.jsx, src/server/app.js, public/site.html (all read 2026-12-24); legal/reports/2026-12-24-homepage-launch-email-claims-legal-review.md; legal risk register LR-0001 to LR-0009; 3 web searches 2026-12-24 (see Sources)
---

# Launch readiness assessment: Legal, Risk and Compliance, RentWatch app and website

Jurisdiction: **England and Wales** (UK-wide for UK GDPR, PECR, CAP Code, FSMA, DMCC Act). Labels: **[VR]** verified
requirement · **[G]** guidance · **[I]** interpretation · **[U]** unresolved. "Verified" here means checked against the
statute as I know it; only the points marked "(searched)" were checked online today, and only through search results.
legislation.gov.uk, gov.uk and ico.org.uk pages were **not opened directly**, so I could not read the live text.

| Field | Answer |
|---|---|
| Readiness status | **Not ready** for a public launch that takes sign-ups or payments. **Ready with conditions** for the current pilot website, if it stays demo-only (see A1). |
| Supporting evidence | The code and site files listed in `sources`; the CLO marketing claims review (2026-12-24); legal risks LR-0004, LR-0005, LR-0006, LR-0007. No terms, privacy notice, cookie notice, DPIA, retention schedule or entity record exists in the repository or in `company/legal/`. |
| Outstanding issues | B1 to B12 below. Blockers: B1, B2, B3, B4, B5, B9. |
| Identified risks | LR-0004 (High), LR-0005 (High, fictional), LR-0006, LR-0007 (Medium). I propose new risks P-1 to P-4 (below); I have not added them to the register, because this task limits me to this file. |
| Recommended actions | Section C. |
| Responsible owner | CLO (drafting), with the CPO, the CTO and the CMO; the Founder approves (Level 3: entity, ICO fee, publishing terms and policies, instructing a solicitor). |
| Target completion date | Drafts by 2027-01-15; solicitor review before any paid launch. The launch date is not set. |

## A. What is acceptable now

- **A1. Pilot website as it stands.** It is labelled "Pilot", and its sign-up and demo buttons open the clickable demo
  (CLAUDE.md). The CTAs read "Start your 14-day free trial", but no real account can be created. That is acceptable only
  while the site is labelled clearly as a demo and doesn't collect real personal data. **[I]** Exception: the "Rent a
  space" enquiry, alert and booking forms and the partner application form post personal data to `/api/public/...`.
  If those work on the live site, A1 doesn't cover them, and B2 applies straight away. *Unresolved: the CTO should
  confirm whether they work on Vercel.*
- **A2. Cancellation journey.** The landlord can cancel in the app ("Cancel at period end"), and the plan dialog says
  "Renews monthly; cancel any time, effective at the end of the paid month" (`web/owner.jsx`). The trial takes no card
  and doesn't convert automatically. That is a sound base for the DMCC regime. **[I]**
- **A3. Tenant fees.** RentWatch never charges tenants, and rent goes straight to the landlord's Stripe account. This fits
  the Tenant Fees Act 2019 ban on requiring tenants to pay third parties **[VR, s1 to s2, from knowledge; application I]**.
- **A4. Claims hygiene.** The site already avoids the claims rejected in the CLO marketing claims review (no "number one",
  no guarantee). It states "working notes, never official documents" and "no DWP integration or court submission". **[I]**

## B. Outstanding issues

| # | Area | Finding (evidence) | Label | Severity |
|---|---|---|---|---|
| B1 | **Terms** | At sign-up the user "accepts the RentWatch terms (v0.1, 18 December 2026)" and the "tenant terms" (`web/access.jsx`; `TERMS_VERSION` is stored). **No terms text exists**, and there is no link to it. Acceptance of a document nobody can read isn't incorporation, so the limits on liability, the "not legal advice" disclaimer and the payment terms would probably not bind anyone. The consumer law minimum information and the fairness and transparency rules (Consumer Rights Act 2015 Part 2; Consumer Contracts Regulations 2013 regs 10 to 14) also need written terms if landlords are consumers. | [VR] statutes; incorporation [I] | Blocker |
| B2 | **Privacy notice** | A "privacy" acknowledgement is recorded (`privacy_ack_at`), but there is **no privacy notice**. The site has no privacy link. UK GDPR Arts 13 and 14 require one when data is collected. That includes data about tenants collected from landlords (Art 14), Universal Credit status, paused-contact (Breathing Space) flags, enquiries, alerts and partner applications. | [VR] | Blocker |
| B3 | **Legal entity and trading disclosures** | The footer says only "© 2026 RentWatch". No entity is recorded (CLO contract review, row 1). Without a legal person, nobody can contract, register with the ICO or open Stripe. The Companies Act 2006 trading disclosure rules (once a company exists) and E-Commerce Regulations 2002 reg 6 require the name, geographic address and contact email on the site. | [VR] (from knowledge) | Blocker |
| B4 | **Data protection roles, DPIA, retention, erasure** | LR-0004 is still open: there is no erasure or anonymisation tool, no retention schedule, and the controller and processor roles are undefined. In my view RentWatch is the **controller** for account, billing, marketplace and alert data. For the landlord's tenancy records it may be a **processor or a joint controller** (the tenant has their own account, and RentWatch sets the rules) **[U, solicitor]**. Because this is financial-vulnerability data about tenants (arrears, Universal Credit, debt-respite flags) with automated shortfall notices, I consider a **DPIA required** before launch **[G, ICO DPIA guidance; I]**. The README's own release gate says the same. | [VR] Art 35 / [I] | Blocker |
| B5 | **ICO fee** | A controller processing personal data must pay the data protection fee unless exempt (Data Protection (Charges and Information) Regulations 2018). Tier 1 is reportedly £52 a year (£47 by Direct Debit) **(searched; ICO page not opened)**. It can't be paid until the entity exists (B3). Paying it is a Level 3 filing and spend. | [VR] duty; amount [G] | Blocker |
| B6 | **Cookies and similar storage** | The app uses a session cookie (strictly necessary, exempt under PECR reg 6(4)) **[VR; I on application]**. "Rent a space" stores saved searches and homes in `localStorage` at the user's request. In my view that falls within the "strictly necessary" exemption **[I]**. I found no analytics or advertising tags. Google Fonts is loaded from Google's servers (`public/site.html`), which sends visitors' IP addresses to Google. Disclose that in the privacy notice, or host the fonts ourselves **[RP]**. A short cookie and storage notice is still needed. No consent banner is needed unless analytics are added. | [I] | Medium |
| B7 | **Subscription, renewals, refunds** | The plan dialog shows the price, the monthly renewal and the cancellation term (A2). The prices don't say whether VAT is included (VAT status unknown) **[G, CAP 3.18; I]**. The DMCC Act Part 4 Ch 2 subscription regime (pre-contract information, reminder notices, easy exit, cooling-off) is **not yet in force**. Commentary gives **January 2027 or spring 2027**, and I found no commencement regulations on gov.uk **(searched) [U]**. Refunds: inventories and repairs are refunded in full if cancelled "before the day". There is no written refund policy covering on-the-day cancellations, no-shows, a defective clerk report or a defective repair. | [U] / [I] | High (LR-0007) |
| B8 | **Consumer status and services RentWatch sells** | It is unresolved whether a landlord with one to five homes is a consumer **[U, solicitor]**. Inventories and repairs are sold by RentWatch and carried out by panel clerks and tradespeople (README). That makes RentWatch the supplier, liable for the service being performed with reasonable care and skill (CRA 2015 s49) **[VR; I on application]**. If landlords are consumers, there is also a 14-day cancellation right for distance service contracts, and an express request is needed to start the service within that period (CCRs 2013 regs 29, 36) **[VR]**. RentWatch needs written supplier terms with its clerks and tradespeople, including Gas Safe status, insurance and data processing (P-3). | [U] / [VR] | High |
| B9 | **Housing-law features (possession, deposits, adverts)** | The Renters' Rights Act 2025 abolished section 21 and reformed tenancies from **1 May 2026** (Phase 1); later phases follow **(searched: gov.uk roadmap and news results; legislation not opened)**. The app's possession checklists, Section 8 Form 3A timings, notice periods and Ground 8 rules (`src/shared/domain.js`) must match the amended Housing Act 1988 and the current prescribed forms. The README makes **validation by a housing solicitor** a release gate, and that hasn't happened. "Rent a space" states that the tenancy deposit is "at most five weeks'". The Tenant Fees Act cap is five weeks only where the annual rent is under £50,000, and six weeks above that **[VR, TFA 2019 Sch 1, from knowledge]**, so the wording needs correcting. The bidding ban and the children-and-benefits statements need checking against the commenced RRA sections **[U]**. The 10-day deposit repayment is a scheme rule, not a statutory one **[G]**. Working notes for a solicitor don't appear to be the conduct of litigation (Legal Services Act 2007) while nothing is filed **[I]**. | [VR] / [U] | Blocker (possession features) |
| B10 | **Payment services** | Rent is a Stripe Connect direct charge on the landlord's own account, and "RentWatch never holds rent" (README). On that design RentWatch shouldn't need FCA authorisation under the Payment Services Regulations 2017, because Stripe is the regulated provider **[I]**. The "wallet", the payouts the platform starts, the fee transfers on Premium and the DWP payments into the connected account must stay within that model. Stripe should confirm the platform's role in writing **[U]**. The insurance module is switched off. If it is turned on, it only records the landlord's own policy, which avoids insurance distribution, but have it reviewed before enabling it (LR-0005) **[I]**. | [I] / [U] | Medium |
| B11 | **Marketing claims** | The hero says "spots a shortfall the day after rent is due", and the ticker says "Evidence reminders before anything lapses". Both are true only with live email and SMS, which are **simulated** today (README). "Try the live demo" is acceptable. "Free for tenants" is true. The prices need a VAT statement (B7). If the Rent a space and partner forms are live, they need PECR-compliant consent wording for alerts. The alerts use double opt-in with a stop link, which is good. **[G, CAP 3.1, 3.7; I]** | [G] | Medium |
| B12 | **Letting agency status** | Listing adverts and passing on enquiries is probably outside "lettings agency work" (Redress Schemes (Lettings Agency Work and Property Management Work) Order 2014) **[I, from knowledge]**. Arranging inventories and repairs for landlords may be "property management work", which requires membership of a redress scheme **[U, solicitor]**. | [U] | Medium |

**Proposed new legal risks (to add on approval):** P-1 Terms and privacy notice missing at launch (High) · P-2 Possession
and deposit features not validated after the RRA 2025 (High) · P-3 Clerk and tradesperson panel without supplier terms or
DPAs (Medium) · P-4 Redress scheme or property management status unresolved (Medium).

## C. Recommended actions

| # | Action | Owner | Target |
|---|---|---|---|
| C1 | Founder decides on the legal entity and registers it (Level 3) | Founder, CFO | Before launch |
| C2 | Draft landlord terms, tenant terms, a refund and cancellation policy, and supplier terms for clerks and tradespeople; link them at sign-up and in the footer, with a versioned record of acceptance | CLO, CPO, CTO | 2027-01-15 |
| C3 | Draft a privacy notice (Arts 13 and 14), a cookie and storage notice, a processing map, a DPIA, a retention schedule and an erasure tool (closes LR-0004) | CLO, CTO | 2027-01-15 |
| C4 | Pay the ICO fee after C1 (Level 3) | Founder | Before launch |
| C5 | Have a housing solicitor validate the possession, notice, deposit and advert rules after the RRA 2025; correct the deposit cap wording now | CLO (brief), Founder (instructs, Level 3 spend) | Before launch |
| C6 | Show VAT on prices; confirm the alerts work live before the "day after" claim goes out | CMO, CFO, CTO | Before launch |
| C7 | Get written confirmation from Stripe of the platform's PSRs role; map the DMCC subscription duties once the regulations are published | CFO, CLO, CPO | 2027-01-31 |
| C8 | Solicitor questions: consumer status of landlords, controller or processor roles, redress scheme status | CLO | With C5 |

## Sources (searched 2026-12-24; official pages not opened directly)

- [GOV.UK: Implementing the Renters' Rights Act 2025, roadmap](https://www.gov.uk/government/publications/renters-rights-act-2025-implementation-roadmap/implementing-the-renters-rights-act-2025-our-roadmap-for-reforming-the-private-rented-sector); [GOV.UK news: when will the Act come into force](https://www.gov.uk/government/news/when-will-the-renters-right-act-come-into-force)
- DMCC subscription timing, from commentary only: [Lewis Silkin](https://www.lewissilkin.com/passle/102o14n), [DWF, Oct 2026](https://dwfgroup.com/en/news-and-insights/insights/2026/10/dmcca-subscription-contracts-regime-preparing-for-the-new-restrictions), [Taylor Wessing](https://www.taylorwessing.com/de/insights-and-events/insights/2026/04/subscription-contracts)
- [ICO: data protection fee](https://ico.org.uk/for-organisations/data-protection-fee/data-protection-fee); [ICO fee guide](https://ico.org.uk/fee-guide)
- All other statutory references are from my own knowledge and were not re-checked against the live text.

_Prepared by an AI legal assistant for internal use. Not legal advice. Have a qualified solicitor review it before relying on it._
