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
- Live provider adapters (`PROVIDERS`) are interfaces only, never registered; `LIVE` flags are frozen false. The one
  exception is Stripe Identity in **test mode** (below).

## Identity check with Stripe Identity (test mode only)

Founder decision, 28 December 2026; built to the CLO's DPIA addendum 1 (Stripe Identity), sections 5 to 7. Code:
`src/server/identity-stripe.js` (adapter and gating), `src/server/verification.js` (records, routes, webhook handling,
redaction), `src/shared/verification.js` (wording, `IDENTITY_SETTINGS`), `web/verification.jsx`, tests
`test/verification-identity.test.js` (Stripe mocked, no network).

**When it runs.** Only where all of these hold; otherwise the Identity step is the upload flow described above:

- the verification area runs on the server (released, `VERIFY_DOC_KEY` set),
- `VERIFY_IDENTITY_PROVIDER=stripe`,
- `STRIPE_SECRET_KEY` is a **test** key (`sk_test_…` or `rk_test_…`). A live key is refused outright (the adapter stays
  off and the server logs why); a session Stripe marks `livemode` is refused too. `LIVE.identity_provider_live` stays
  false until the addendum's conditions G1 to G12 are met and the Founder approves,
- not the website project (`RW_SURFACE=site` never runs it).

**The flow.**

1. Setup step 5: under "Verify this tenant before letting", the landlord sees **Ask the tenant to verify their identity
   with Stripe** (on by default, per letting) with the 7D wording: a Stripe check is not a Right to Rent check and gives
   no statutory excuse. The switch is the landlord's request, not the tenant's consent.
2. The tenant's Identity step shows the consent screen (7A) with a separate, unticked consent tick, and **Use another
   way** (7B) with equal standing. Nothing is sent to Stripe before the tick (`POST /api/verification/identity/stripe/start`
   with `consent: true`); the consent time and notice version are recorded.
3. RentWatch creates a VerificationSession (`type=document`, `require_matching_selfie`, `require_live_capture`;
   metadata: the tenancy id and our record id only) and the browser opens Stripe's hosted page. Stripe returns the tenant
   to `/app#verify-return`, where the app retrieves the session (`/api/verification/identity/stripe/refresh`). This works
   without any webhook. "Check again" does the same while Stripe is processing.
4. If the check doesn't complete, the tenant (only) sees the reason in plain words, with "Try again with Stripe" and
   "Use another way". Declining, withdrawing (Use another way after consenting: the session is cancelled and Stripe is
   asked to redact it at once), an unfinished or a failed check never blocks the application: the tenant uploads a
   document for the landlord to review instead.
5. The landlord sees only neutral lines (7D): "Identity: confirmed with Stripe on 28 Dec 2026 · Name matches the
   invitation" (or "Name differs from the invitation: ask your tenant …"), "Identity: your tenant chose to upload a
   document for you to review", or "Identity: not yet completed". Never the reason, the document type, a country or a
   score. Right to Rent is unchanged: approval still needs the landlord's own Right to Rent record for every adult.

**What is stored (`tv_identity`).** Stripe session id, status, last error code (shown to the tenant only), document type
(never shown to the landlord), verified-at time, name match and date-of-birth match (true/false), and the consent record
(given at, notice version, declined at, withdrawn at), plus redaction times. The issuing country is **not** stored
(D16). The matches are computed on the server from Stripe's `verified_outputs` (expanded only for that comparison) and
the outputs are discarded at once, never stored, logged or returned. The date of birth is compared only where the tenant
gave one, and needs a key allowed to read Stripe's sensitive results; without it the date-of-birth match stays empty.
Identity webhook events are stored in the Stripe inbox minimised (event id, type, session id only).
`IDENTITY_SETTINGS` (src/shared/verification.js) holds the Founder's open choices (D15, D16, D18).

**Redaction at Stripe** (`redactionSweep`, daily cron step "identity redaction"): 30 days after a session reaches a
final state, at once on withdrawal, and unfinished sessions cancelled and redacted after 7 days; paused while a review
is open. Vercel runs crons on production deployments only, so on staging the sweep runs only when called by hand.

**Webhooks.** Events `identity.verification_session.verified`, `.requires_input`, `.processing`, `.canceled` and
`.redacted` are accepted on the existing platform endpoint `/api/v1/webhooks/stripe/platform` (signature checked with
`STRIPE_PLATFORM_WEBHOOK_SECRET`, stored once in the Stripe inbox). The handler never trusts the event body: it
re-fetches the session. The website project receives the webhook but leaves identity events in the inbox; the app
processes them (after requests and in the daily cron).

### Staging setup (test mode)

1. **Stripe Dashboard, test mode:** open Identity and enable it for the account. If Stripe asks to accept the Stripe
   Identity Terms, that is accepting a contract: the Founder does it (addendum section 4, Level 3). Optionally set the
   branding shown on Stripe's hosted page.
2. **Vercel, rentwatch-app, Preview (branch `staging`):** `VERIFY_IDENTITY_PROVIDER=stripe`. `STRIPE_SECRET_KEY` (a
   test key), `VERIFY_DOC_KEY` and `PUBLIC_URL=https://staging-app.rentwatch.org.uk` must already be set (the return
   address is built from `PUBLIC_URL`, or `APP_PUBLIC_URL` if set). A restricted test key needs: Identity verification
   sessions (write), verification reports (read) and, for the date-of-birth match, access to recent sensitive
   verification results. Not needed on rentwatch (website) or rentwatch-admin.
3. **Optional webhook:** in Stripe (test mode), add the five events above to the platform endpoint that points at the
   staging website (`https://staging.rentwatch.org.uk/api/v1/webhooks/stripe/platform`), whose signing secret is
   `STRIPE_PLATFORM_WEBHOOK_SECRET` on the rentwatch project (Preview, `staging`). Staging sits behind Vercel's sign-in,
   so Stripe can only reach it through a Vercel protection bypass; without a webhook, the return page and "Check again"
   do the work.
4. Test with Stripe's test documents and outcomes only. Never a real document or a real person's face (addendum 6).

## The full tenant journey (landlord set-up tenancies)

Founder request, 29 December 2026. Only for tenancies created by the landlord set-up with verification on
(`t.verify.flow = 'full'`); tenancies added in the app keep the flow above. Same gating: the release area
`verification` (held back on production) and `VERIFY_DOC_KEY`. Code: `src/server/verification-journey.js`,
`src/server/credit-check.js`, `src/server/deposit-scheme.js`, `src/shared/tenancy-agreement.js`,
`src/shared/tenant-assessment.js`, the full-journey rules in `src/shared/verification.js`, screens in `web/access.jsx`
and `web/verification.jsx`. Tests: `test/tenancy-journey.test.js`.

1. **Your details** (accepting the invitation, `POST /api/invites/accept`): first and last name, the invitation's email
   (read-only; a different email is refused), phone (optional, the same UK check as the landlord's), password and
   confirmation (10+), and the box "I'm 18 or over, I accept the terms and I have read the privacy notice". The account
   is created and the details become the Personal step.
2. **Checks**, in this order: Identity verification (Stripe Identity in test mode where it runs, with the consent screen
   and "Use another way"; otherwise an upload), Right to Rent (share code, or a document upload; RentWatch doesn't check
   Right to Rent: the landlord records the Home Office check), Address verification (current address and a utility
   bill, council tax bill or bank statement; transactions may be covered up), Current employment, Annual gross income
   (one figure; evidence optional), **Credit risk check** and Guarantor (name, email, relationship and their agreement;
   optional unless the landlord asked for one). Rental history and the previous landlord reference aren't asked.
   - Credit risk check: `POST /api/verification/credit/check` needs `consent: true` (a separate, unticked box;
     `CREDIT_CHECK`, `CREDIT_NOTICE_VERSION`, wording TODO-LEGAL), then the credit adapter runs. Only the **sandbox**
     exists (simulated outcome; `LIVE.credit_provider_live` frozen false; the live adapter refuses). Only the outcome
     (`no_records`, `records_found`, `no_file`), its reference and time are kept: never a score, never pass or fail.
     `POST /api/verification/credit/decline` records "did not agree"; it never blocks sending.
3. **Deposit** (after the checks are sent): `POST /api/verification/deposit/pay` then `/deposit/confirm`. Collection
   is Stripe Checkout in test mode when a test key is set (a live key is refused; confirmed by reading the session back
   on `/app#deposit-return`), else a sandbox payment. The collected deposit goes to the **custodial scheme adapter**:
   only the sandbox exists (simulated transfer, scheme reference `DPS-SBX-…`, placeholders for the protection
   certificate and prescribed information; `DEPOSIT_LIVE` frozen false). Nothing is posted to the rent ledger or any
   RentWatch balance (`tv_deposits` records it). The 30-day protection deadline is stored and shown. The amount is the
   landlord's, capped at 5 weeks' rent (6 at £50,000 a year or more).
4. **Tenancy agreement** (after the deposit): "Review and sign your tenancy agreement" opens it in an overlay; ticking
   "I have read and agree to this tenancy agreement" signs it (`POST /api/verification/agreement/sign` with the hash
   the tenant saw): the tenant's full name and the date and time appear as the signature. Each signature is a new,
   never-updated row in `tv_agreements` with the terms hash, the document hash and the template version. The landlord's
   details are hidden until approval. If the landlord changes the terms (`POST /api/verification/tenancies/:id/terms`:
   rent, deposit before it is paid, start, due day), the signature no longer counts and the tenant is asked to sign
   again. The template is `src/shared/tenancy-agreement.js`: a DRAFT (TODO-LEGAL) placeholder for Legal to replace.
5. **Assessment and "report ready"**: when the checks are sent, the deposit protected and the current agreement
   signed, a deterministic summary is built (`buildAssessment`: missing items, discrepancies, the affordability ratio,
   the sources it used; `ASSESSMENT_SETTINGS.mode = 'deterministic'`, `externalAi` frozen false; `assertAdvisory`
   refuses any approve, decline, rank, score or recommend wording), stored in `tv_assessments`, and the landlord is
   emailed "Your tenant's report is ready" (also a banner and a portfolio tag).
6. **Approve** (the report's Approve button; Request evidence or decline as before): blocked until Right to Rent is
   recorded for every adult, the tenant has signed the current agreement and the deposit is protected. Approving needs
   the landlord's address for service (prefilled from Settings), fills in the landlord's name, business, address and
   contact and their signature, stores the final agreement (`tv_agreements`, kind `final`) and a PDF in the tenancy's
   documents as the written terms (the landlord's Evidence tab and the tenant's Your documents), starts the tenancy
   (rent account; the first charge on the due day) and records the terms evidence's reference and date (the landlord
   still names who checks it and the review date).
7. **Inventory**: after activation the landlord sees "Add the inventory report so your tenant can see the condition of
   the home" (tenancy page and portfolio) until a check-in report is uploaded or a check-in inventory is completed; the
   tenant sees it in their documents.

Demo: a FICTIONAL tenancy at the landlord-report stage (22 Ash Grove, Avery Quinn: checks sent, deposit protected in
the sandbox scheme, agreement signed; Right to Rent not yet recorded).

## Not built yet (before production)

Malware scanning or server-side rendering of uploads; PDF sanitising; download watermarks; key rotation; emailing the
referee from RentWatch (the landlord records the referee's factual answers); a guarantor's own account and invitation;
inviting other adult occupiers to their own Right to Rent step; an admin console screen for staff access (the API
exists); landlord team members other than the owner; the fix for LR-0011 T2 (pre-registration hijack) that the DPIA
requires before production.
