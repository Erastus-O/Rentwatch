# Sign in using Google

Founder request, 28 December 2026. Code: `src/server/google.js` and the routes beside `/api/auth/signin` in
`src/server/app.js`; client: the button and `takeGoogleReturn` in `web/access.jsx`; tests: `test/google.test.js`.

## What it does

**Sign-up (29 Dec 2026):** the landlord set-up page (`/start`, phase 1) can also start a login with
`?intent=signup&bind=…`. That login never signs anyone in; it hands the set-up page the verified name and email, and
the set-up page creates the account at once from them (the terms box is ticked before the Google button works; no
emailed code for any Google address, Founder 29 Dec 2026). See
`docs/landlord-setup.md`. Everything below is about sign-in, which stays sign-in only.

- **Sign-in only.** Google sign-in never creates an account. The email Google has verified (`email_verified` must be true)
  must belong to an existing RentWatch user who hasn't been removed (matched without regard to capitals). Anyone else
  goes back to the sign-in screen with a plain message: landlords create accounts through onboarding (`/start`),
  tenants join with their landlord's invitation.
- **Verified accounts only.** Google is never linked to an account whose email RentWatch hasn't verified yet
  (`#google-error=unconfirmed`).
- **One Google account per user.** The Google account id (`sub`) is stored on the user (`users.google_sub`) the first
  time, and must match afterwards. A Google account already linked to another user is refused.
- **The second step still applies.** A landlord who signs in with Google gets exactly what a password sign-in gives:
  the authenticator code (or, the first time, setting it up). Tenants are signed in, as with their password.
- **Where it shows.** `/api/session` returns `google: true` when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are both
  set, or in demo mode (the sandbox below). Never in the self-contained browser demo (`web/demo/server.js` passes
  `google: false`).

## The flow

1. `GET /api/auth/google/start` creates a login (table `google_logins`: hashed `state`, `nonce`, the PKCE verifier
   sealed with `APP_SECRET`, the redirect URI, a 10-minute expiry) bound to an HttpOnly cookie `rw_g`
   (`SameSite=Lax`, `Path=/api/auth/google`, 10 minutes, `Secure` on Vercel), and redirects to Google with
   `scope=openid email profile`, `code_challenge_method=S256`, `state`, `nonce`.
2. `GET /api/auth/google/callback` needs the same browser's cookie and the matching `state`; the login is spent at
   once, whatever happens next. It exchanges the code (with the client secret and the PKCE verifier) at
   `https://oauth2.googleapis.com/token` and checks the ID token: RS256 signature against Google's keys
   (`https://www.googleapis.com/oauth2/v3/certs`, cached for Google's `max-age`, fetched again for an unknown key id at
   most once a minute), `iss`, `aud` (the client id), `exp` and `iat` (one minute's leeway, issued in the last 10
   minutes), `nonce`. Then it matches the user and redirects to `/app#google=HANDLE`, or `/app#google-error=CODE`.
3. The app posts the handle to `POST /api/auth/google/finish` (with the cookie; single use, 2 minutes) and gets what
   `/api/auth/signin` returns.

Redirects only go to fixed paths on the app's own host (no return-address parameter, so no open redirect). The redirect
URI follows the app's configured address: `APP_PUBLIC_URL`, else `PUBLIC_URL` (production
`https://app.rentwatch.org.uk`, staging `https://staging-app.rentwatch.org.uk`); a local run without either uses the
request's host. Failures count towards a per-address lock like password sign-in (five in a row, one minute), and a
lock on the email from failed passwords applies too. Every sign-in, link and refusal is in the staff audit
(`ops_audit`: `user.google_signin`, `user.google_linked`, `user.google_refused`, `user.google_failed`, with the reason
but never a token). The client secret is only sent to Google's token endpoint and is never logged. Outbound requests
use Node's `fetch`, which goes through `HTTPS_PROXY` when `NODE_USE_ENV_PROXY=1` is set. The CSP is unchanged: the
button is a top-level link, not a form or a script request.

## Demo mode: the sandbox

With `DEMO_MODE=true` a sandbox stands in for Google: `/api/auth/google/sandbox` lists three fictional accounts (the
demo landlord, the demo tenant, and one with no RentWatch account) and Cancel. Its token endpoint and key set are
answered in-process with a key made at start, so the same verification code runs and nothing goes to the network.
The sandbox route answers 404 outside demo mode.

## Founder setup (Google Cloud console)

The values are secrets: set them in Vercel only, never in git or chat.

1. Open https://console.cloud.google.com, create (or choose) a project, for example "RentWatch".
2. **Consent screen** (APIs & Services → OAuth consent screen; newer consoles call it Google Auth Platform → Branding
   and Audience):
   - User type **External**. App name **RentWatch**; user support email and developer contact: a RentWatch address.
   - Authorised domain **rentwatch.org.uk**; home page `https://rentwatch.org.uk`; privacy policy
     `https://rentwatch.org.uk/#privacy`; terms `https://rentwatch.org.uk/#terms`.
   - Scopes: only `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile` (non-sensitive, so no security review).
   - While the app is "Testing", only listed test users can sign in. Press **Publish app** (In production) for
     everyone. Uploading a logo may ask for brand verification first; it can be added later.
3. **Client** (APIs & Services → Credentials → Create credentials → OAuth client ID):
   - Application type **Web application**, name "RentWatch app".
   - Authorised JavaScript origins: none needed.
   - Authorised redirect URIs, exactly:
     - `https://app.rentwatch.org.uk/api/auth/google/callback`
     - `https://staging-app.rentwatch.org.uk/api/auth/google/callback`
   - Create, then copy the client ID and client secret.
4. **Vercel**, project `rentwatch-app`, Settings → Environment Variables:
   - `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (mark the secret Sensitive) for **Production**, and for
     **Preview** scoped to the branch `staging` (staging-app.rentwatch.org.uk). The same client can serve both, or
     make a second client for staging.
   - Not needed on `rentwatch` (website) or `rentwatch-admin`.
   - Redeploy. The button appears when `/api/session` returns `google: true`.
5. Try it on staging first with a landlord and a tenant account whose email is a Google account.

Preview deployments other than staging run in demo mode and use the sandbox, so they need no Google setting.
