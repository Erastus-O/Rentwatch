# Environments: localhost → staging → production

Every change goes through three places, in this order.

| | Where | Data | Who can open it |
|---|---|---|---|
| **1. Test (localhost)** | http://localhost:3000 on your own computer | A local SQLite file with the fictional Leeds demo account (and Lettings switched on) | Only you |
| **2. Staging** | https://staging.rentwatch.org.uk (website), https://staging-app.rentwatch.org.uk (app), https://staging-admin.rentwatch.org.uk (admin) | Its own Supabase database (not production's); Stripe in test mode; email only to the staging allow list | Only members of the Vercel team (Vercel sign-in) |
| **3. Production** | https://rentwatch.org.uk, https://app.rentwatch.org.uk, https://admin.rentwatch.org.uk | The production Supabase database | Everyone |

Branches: `staging` deploys staging; `claude/sweet-ritchie-netawp` deploys production. Nothing goes to production
without having run on staging first.

## 1. Test on localhost

Needs Node.js 22 or later and git.

```bash
git clone https://github.com/erastus-o/rentwatch.git
cd rentwatch
git checkout staging
npm ci
npm start
```

Then open:

| Address | What |
|---|---|
| http://localhost:3000 | Website |
| http://localhost:3000/start?plan=trial | Onboarding (free trial; `basic` or `premium` for the paid plans) |
| http://localhost:3000/app | Landlord and tenant app |
| http://localhost:3000/admin | Staff admin |
| http://localhost:3000/develop | Developer workspace |
| http://localhost:3000/invest | Investor area |

Demo sign-ins (fictional): landlord `demo@rentwatch.example` / `leeds-demo-2026` (the sign-in code shows on screen),
tenant `jordan.ellis@example.com` / `tenant-demo-2026`, staff `ops@rentwatch.example` / `admin-demo-2026-ops`
(any 6 digits as the code). Payments, email and checks are simulated locally.

`npm run dev` restarts on every change. To start again from the demo data, stop the server and delete
`data/rentwatch.db`. `npm test` runs the test suite.

## 2. Staging

Put tested work on the `staging` branch; Vercel deploys all three staging sites from it within a few minutes.

```bash
git checkout staging
git merge your-work-branch
git push origin staging
```

Check the change on the staging sites (sign in to Vercel when asked).

## 3. Production

When staging looks right, move the same commits to production:

```bash
git checkout claude/sweet-ritchie-netawp
git merge --ff-only staging
git push origin claude/sweet-ritchie-netawp
```

## How staging is configured (Vercel, branch `staging`)

Each project has environment variables scoped to the Preview environment **and the `staging` branch**, which take
precedence over the general preview demo settings:

- all three: `DATABASE_URL` (the staging Supabase project's session-pooler string) and `APP_SECRET` (a staging-only
  value, the same on all three), `DEMO_MODE=false`, `RW_DB=postgres`
- website: `PUBLIC_URL=https://staging.rentwatch.org.uk`, `APP_PUBLIC_URL=https://staging-app.rentwatch.org.uk`,
  `RW_APP_URL=https://staging-app.rentwatch.org.uk/app`, `DEVELOP_URL`/`INVEST_URL` on staging
- app: `PUBLIC_URL=https://staging-app.rentwatch.org.uk`, `SITE_URL=https://staging.rentwatch.org.uk`,
  `ADMIN_HOST=staging-admin.rentwatch.org.uk`
- admin: `ADMIN_HOST=staging-admin.rentwatch.org.uk`, `PUBLIC_URL=https://staging-app.rentwatch.org.uk`
- email: `EMAIL_MODE=allowlist` with `EMAIL_ALLOWLIST`; `BREVO_API_KEY` and the Stripe **test** keys only if wanted

Secrets (`DATABASE_URL`, `APP_SECRET`, keys) are added by the Founder in the Vercel dashboard, never in git or chat.

## Release batches

Production releases the platform in batches. `RW_HOLD_BACK` (Vercel, **Production** only, on all three projects) lists
the areas not yet released; `src/shared/release.js` says which pages and APIs each area covers. A held-back area is
hidden from the website (navigation, footer, its page) and every server answers its pages and APIs with 404.
Staging and localhost leave `RW_HOLD_BACK` unset, so they show everything.

| Batch | Released on production |
|---|---|
| 1 (26 Dec 2026) | Website, landlord and tenant app, onboarding, admin. Held back: `developers,investors` |
| 2 (**pending**) | Lettings, viewings and applications only (Founder decision 26 Dec 2026; `docs/lettings/PLAN.md` section 11). Until released, production holds back `developers,investors,lettings` |

**Lettings settings (batch 2).** Lettings runs outside the demo only with `RW_LETTINGS=applications` and `lettings` not in
`RW_HOLD_BACK`:

| Where | Setting |
|---|---|
| Staging (Preview, branch `staging`): `rentwatch-app` and `rentwatch-admin` | `RW_LETTINGS=applications` (`RW_HOLD_BACK` stays unset) |
| Production, before release: all three projects | `RW_HOLD_BACK=developers,investors,lettings` |
| Production, on release (Founder approval): `rentwatch-app` and `rentwatch-admin` | add `RW_LETTINGS=applications`; on all three remove `lettings` from `RW_HOLD_BACK`; redeploy |

The website project does not serve the Lettings API, so it needs no `RW_LETTINGS`.

To release an area: remove it from `RW_HOLD_BACK` on the three projects' Production settings and redeploy production.
