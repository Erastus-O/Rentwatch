# Tenant verification before letting

Founder request and decisions, 28 December 2026; built to the CLO's DPIA of the same day (conditions C1 to C15).
Code: `src/shared/verification.js` (rules), `src/server/verification.js` (module and routes), `web/verification.jsx`
(screens), `test/verification.test.js`.

## When it runs

Only where **both** of these are true:

- the release area `verification` is not in `RW_HOLD_BACK` (`src/shared/release.js`), and
- `VERIFY_DOC_KEY` is set (at least 16 characters). Demo mode (local runs, tests) uses a stand-in key.

Otherwise nothing of it exists: no tables, no routes, no tickbox, and invited tenants join exactly as before. The
public browser demo passes `verification: false`.

`VERIFY_DOC_KEY` is the document key and **must not** be `APP_SECRET` (the website project shares `APP_SECRET`).
Set it on rentwatch-app and rentwatch-admin only, never on the website project. Losing it makes every stored
verification document and answer unreadable. Rotating it is not built yet: it needs a re-wrap job.

## The flow

1. Adding a tenancy that has not started, the landlord ticks **Verify this tenant before letting** (setup step 5).
   Confirming setup holds the tenancy as a draft (no rent is charged) and sends the invitation.
2. The tenant accepts the invitation, creates their account and goes straight to their checks. Until the tenancy
   starts they see only their checks: the server refuses every other tenant route (403).
3. Steps: personal information, Right to Rent route (share code, documents, or the Landlord Checking Service),
   identity document only when the Right to Rent route doesn't identify the person, address, work, income (benefits:
   amount, frequency and payer only), optional credit report summary, rental history, previous landlord (with
   permission), guarantor (when the landlord asks). Save and continue later; correct and resubmit at any time before
   a decision.
4. Sending builds report version 1. Any change (new evidence, a review, a Right to Rent record) makes a new version;
   a decision must name the current version or it is refused (409).
5. The landlord reviews each step, records each adult's Right to Rent check (route, result, date; follow-up date for
   a time-limited right, landlord only, reminders 28 and 7 days before), and records a decision with reason codes and
   an explanation: Approve (blocked until every adult has a record with a right to rent), Request evidence, Conditional
   (guarantor, evidence by a date, or another adult's check; never advance rent, deposit or fees), Decline (D1-D6;
   D1, D2, D4 need alternatives considered; missing evidence is never a decline: after the deadline it is **lapsed**).
6. After approval the landlord records the agreement as signed outside RentWatch, then the initial rent (at most one
   month, posted once to the ledger). The tenancy starts and the tenant's rent account opens.

The tenant can ask the landlord to review a decline or condition within 28 days; RentWatch operations get a case to
check the process, and deletion is held while the review is open.

## Data protection

- Documents: PDF, JPEG or PNG, up to 3 MB (Vercel's 4.5 MB request limit with base64), checked by their bytes; image
  metadata stripped (no re-encoding: no image library is installed). Envelope encryption: a random key per document,
  wrapped with a key derived from `VERIFY_DOC_KEY`; removing a document destroys its key.
- Answers, messages, reports, decisions' explanations and reference answers are sealed with the same derived key.
- Access: the tenant (after an emailed one-time code), the landlord organisation's owner, and staff with a reason
  plus a second person's approval (`verification_access`, up to 24 hours). Staff never open Right to Rent copies.
  Every opening is logged and shown to the tenant.
- The share code is deleted when the landlord records the tenant's check.
- Retention: `TV_RETENTION` (CLO's recommendation) is inert until the Founder approves it; the daily cron runs
  `retentionSweep` and `remindFollowUps`. The deletion log holds no content.
- Provider adapters (`PROVIDERS`) are interfaces only, never registered; `LIVE` flags are frozen false.

## Not built yet (before production)

Malware scanning or server-side rendering of uploads; PDF sanitising; download watermarks; key rotation; emailing the
referee from RentWatch (the landlord records the referee's factual answers); a guarantor's own account and invitation;
inviting other adult occupiers to their own Right to Rent step; an admin console screen for staff access (the API
exists); landlord team members other than the owner; the fix for LR-0011 T2 (pre-registration hijack) that the DPIA
requires before production.
