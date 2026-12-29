# Landlord set-up (website /start): phase 1 and phase 2

Founder request, 29 December 2026; Legal's conditions from the memo of the same day (registration notice, 18+ terms
box, Google sign-up rules). Code: `web/site/Onboard.jsx` (page), `web/site/registration.js` (registration copy, one
constant), `src/shared/signup.js` (validation shared by page and server), `src/server/onboarding.js` (server),
Google parts in `src/server/google.js`. Tests: `test/onboarding.test.js`, `test/google.test.js`.

## Phase 1: the landlord

1. Form: first name, last name, business name (optional), email, phone (optional, UK: starts 0 with 10-11 digits or
   +44 with 9-10 digits; account contact only, never marketing or sign-in codes), password and confirmation (at least
   10 characters, with the strength meter), landlord registration number (optional, trimmed, up to 40 characters, no
   format check) with "I don't have a registration number yet", and one unticked box "I'm 18 or over, I accept the
   terms and I have read the privacy notice". When the registration number is empty, Legal's notice shows inline under
   it with a "Learn more" section and GOV.UK links. It is information only: the landlord can carry on, and a blank
   number is never used for anything else.
2. `POST /api/v1/onboarding/signup` checks the details and keeps them sealed (with the password's scrypt hash) on a
   set-up row (`onboarding_drafts`, status `signup`). A 6-digit code is emailed (hashed, 15 minutes, 5 wrong tries,
   5 sends a minute apart, at most 5 sign-ups per email an hour). **Nothing exists until the code is right.**
3. `POST /api/v1/onboarding/:id/verify` with the right code creates the account in one transaction: organisation
   (`orgs.name` = business name or the landlord's name; `orgs.business_name`, `orgs.prs_registration`), owner
   (`users.phone`, email verified, `terms_version`, `privacy_ack_at`) and the free trial. The set-up moves to `account`.
4. An email that already has an account: 409 "You already have a RentWatch account with this email. Sign in instead."
   (the set-up page has said when an email has an account since the one-phase flow; repeated tries from one address
   count towards a one-minute lock).

### Sign up with Google

- The button links to the app's `/api/auth/google/start?intent=signup&bind=RANDOM`; the set-up page keeps the bind
  value in session storage. Google's callback on the app checks the ID token as for sign-in (PKCE, state, nonce, JWKS)
  and then, for a sign-up login only: `email_verified` must be true, and neither the email nor the Google account may
  belong to a user. It never signs anyone in and never creates an account: it redirects to `SITE/start#google=HANDLE`
  (single use, 5 minutes). The set-up page exchanges the handle and its bind value (`POST /api/v1/onboarding/google`)
  for the first and last name (editable) and the email (read-only).
- On submit the account is created at once if Google's verification counts (Gmail or Googlemail address, or a
  Workspace account: the `hd` claim); otherwise the emailed code still applies. The Google account id is stored only
  when the account is created. The password is optional for Google sign-ups (`pw_hash` is a marker no password
  matches; "Forgot password" sets one). No picture or Google token is kept.
- Sign-in stays sign-in only, and now also refuses to link Google to an account whose email isn't verified yet
  (`#google-error=unconfirmed`). The landlord authenticator step applies at first sign-in exactly as before.
- Audit: `user.google_signup_verified`, `user.google_signup_failed`, `user.google_signup`, `user.signup`.
- Errors go back to `/start#google-error=CODE` (`unverified`, `exists`, `expired`, `cancelled`, `limited`, `off`,
  `failed`). `off`: Google isn't configured on the app.
- The site address for these redirects is `SITE_URL`, else the app's `PUBLIC_URL` without `app.` (production) or
  with `staging-app.` changed to `staging.`. The redirect URI registered with Google is unchanged
  (`/api/auth/google/callback` on the app), so no Google console change is needed.

## Phase 2: plan, property, tenancy, review, payment (Founder, 29 Dec 2026)

Plan, properties, tenancies, review, then payment or the free trial, on the same set-up row:
`POST /:id/setup` (saves or replaces the properties and tenancies; refused before the email is verified and after
payment), `POST /:id/checkout` (Stripe subscription Checkout, test mode; receipt to the account email),
`POST /:id/status` (reads the session back from Stripe), and `POST /:id/finish` (the free trial).

- **Tenancy step:** tenant name, tenant email (**required**: the invitation goes there), monthly rent, tenancy start
  date and rent due day (1 to 28). Where tenant verification runs (`options.verification` in the phase 1 responses: the
  area `verification` is not held back, and the app has `VERIFY_DOC_KEY`, or this is the website project), also
  **Verify this tenant before letting** (on by default; the landlord unticks it for a tenant already living there; a
  start date that isn't after today can't be verified, and an unset choice is on only for a future start), the
  **deposit** (empty means the cap; at most 5 weeks' rent, or 6 where the annual rent is £50,000 or more:
  `depositCap` in `src/shared/domain.js`, enforced by the page and the server) and **Ask for a guarantor**.
- **Review:** when any tenancy is verified, the landlord gives their **address for service** in England or Wales (it is in the agreement the tenant signs; saved in Settings, Business details, before the invitations go), and one box confirms the scope the app's first setup step asks (England, assured
  periodic, one named adult tenant, monthly rent, the landlord or authorised), because those tenancies skip the app's
  setup.
- **On completion** (payment confirmed, or the free trial), once: the properties, tenancies and paid plan are attached,
  then **each tenant is emailed their invitation** with the code and link (`issueInvite` and the existing invitation
  email in `src/server/commands.js`). A verified tenancy is held for the full tenant journey
  (`t.verify.flow = 'full'`, stage `awaiting_tenant`, setup filled in: first due date on the due day, a payment
  reference; `docs/tenant-verification.md`). A tenancy without verification is a prefilled draft as before: its tenant
  can join and sees "Your landlord is finishing the set-up" (every other tenant route answers 403) until the landlord
  confirms it in the app; confirming doesn't send a second invitation while the set-up one is valid.
- Demo servers show the invitation codes on the final screen (no email is sent there).

**Leaving after phase 1:** the account exists with the free trial. In the same browser tab, coming back to /start
resumes where they left off (the set-up id and token are in session storage; passwords never are), for 7 days. Otherwise
they sign in to the app, which already shows "Add your first property" for an empty account and lets them choose a
plan in Settings. No resume link is emailed (it would be a credential in an inbox for little gain).

## Settings

Phone (Profile), business or trading name and landlord registration number (Business details) are shown and edited
in the app's Settings. The columns are the record; the settings document keeps a copy. New columns are added at start
(`ALTER TABLE` in try/catch) and in `db/postgres-schema.sql` (`google_logins.intent`, `bind_hash`, `profile`;
`users.phone`; `orgs.business_name`, `prs_registration`).

## Website preview (no server)

Everything is simulated on the page: the code is shown on screen (123456), and the Google button fills the form with a
fictional account (Sam Newcomer, FICTIONAL); nothing is sent to Google or anywhere else. On a demo-mode server
(`DEMO_MODE=true`) the code is shown on screen too and Google is the local sandbox.
