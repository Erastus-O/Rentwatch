# Moving RentWatch to Supabase

**Recommendation:** move the database to Supabase Postgres in London and keep RentWatch's own Node server, sign-in and rules. Then add Supabase Storage for listing photos and, later, decide whether Supabase Auth is worth adopting. The browser keeps talking only to RentWatch's server, never to Supabase directly.

This gets a managed, backed-up Postgres database without rewriting the business rules or weakening the security model. It is mostly a change to the database layer, not a rewrite.

Status: plan only. Nothing has changed in the code yet.

---

## 1. Where things stand today

| Part | Today |
|---|---|
| Database | SQLite through Node's built-in `node:sqlite`, one file (`data/rentwatch.db`). 17 tables. |
| Database calls | About 130, across `repo.js`, `market.js`, `billing.js`, `auth.js`, `outbox.js`, `app.js` and `seed.js`. All are **synchronous**. |
| Transactions | `db.tx()` wraps synchronous work in `BEGIN IMMEDIATE`, so no two requests can interleave. The code relies on this. |
| Rules | All in the Node server and `src/shared/domain.js`. The browser never decides anything. |
| Sign-in | RentWatch's own: scrypt passwords, hashed session tokens in an HttpOnly cookie, email codes, a demo MFA code, tenant invite codes checked against the postcode. |
| Background jobs | `setInterval` in the server: outbox every 3 seconds, rent charges and shortfall checks hourly. |
| Photos | Stored as data URLs in the `listings.photo` column. |
| Tests | 27 tests on an in-memory SQLite database. |
| Browser demo | The whole server runs inside the page on sql.js (SQLite compiled to JavaScript). |

## 2. Target architecture

```
Browser ──HTTPS──> RentWatch Node server ──Postgres (TLS)──> Supabase Postgres (London)
 (website + app)     rules, sign-in, jobs         │                    tables in a private schema
                                                  └──Storage API──> Supabase Storage (private bucket: listing photos)
```

- **Supabase provides:** Postgres, backups, Storage, and (optionally, later) Auth and scheduled jobs.
- **RentWatch's server keeps:** every rule, sign-in, the outbox and billing webhooks. It connects to Postgres with a server-only connection string that never reaches the browser.
- **Hosting:** Supabase does not run a long-lived Node server. Its Edge Functions are short-lived Deno functions, not a home for this app. The Node server runs on **Fly.io in London** (section 6).

### Why not have the browser talk to Supabase directly?

Supabase's usual pattern is the browser calling the database through its Data API, protected by row-level security (RLS) policies. For RentWatch that would mean rewriting the rules (holds, safe-hours checks, Ground 8, plan allocation, advert rules) as SQL policies and functions, and keeping them in step with `domain.js`. It would also widen what an attacker can reach. Server-only access keeps one set of rules in one place.

## 3. Phases

Each phase ends with a check that must pass before the next one starts.

### Phase 0: Decisions and setup (you, about half a day)
- Create a Supabase project in the **London (eu-west-2) specific region**. Supabase's docs warn that its general "Europe" region can land outside the UK, and that the region can't be changed later.
- Create a Fly.io account and organisation for the Node server (section 6).
- Buy a domain, ideally with Amazon Route 53 (section 6b).
- Set up Amazon SES and SMS in London: sending domain, production access, sender ID and send-only keys (section 6a).
- Give me a database connection string and a scoped access token, through this environment's credential form, never in chat.
- Allow this environment to reach your project's hosts (`<project-ref>.supabase.co` and the pooler host shown in the dashboard), so I can run migrations and tests from here.

**Done when:** I can connect to the project and run `select 1`.

### Phase 1: Schema in Postgres (about 2 days)
- Write the schema as Supabase CLI migrations under `supabase/migrations/`, created with `supabase migration new`.
- Put every table in a private schema, `app`, that is **not exposed** to the Data API. Enable RLS on every table with **no policies**, so even if the schema were exposed by mistake, the Data API would return nothing. The server connects as a role that is allowed through.
- Map the types (section 4), and keep every `CHECK` and unique index. The partial unique indexes (one open enquiry per tenant per home, the idempotency keys) work the same way in Postgres.
- Add indexes on every foreign key that has none.
- Run Supabase's database advisors and fix what they find.

**Done when:** migrations apply cleanly to a fresh project and the advisors report no security warnings.

### Phase 2: An asynchronous database layer (about 7 to 11 days, including the demo adapter and sign-in hardening; the main work)
- Replace `node:sqlite` with a Postgres driver (`postgres` or `pg`), with the version pinned and the lockfile committed.
- Put every query behind one small database adapter with two implementations: **Postgres** for production and tests, and **SQLite** for the in-browser demo (section 7). Both expose the same asynchronous calls, so the rest of the server doesn't know which one it is using.
- Make every database call `await`ed. That ripples through `repo.js`, `market.js`, `billing.js`, `auth.js`, `outbox.js`, the route handlers in `app.js` and `seed.js`. The rules in `domain.js` and `commands.js` stay synchronous, because they work on an already-loaded tenancy.
- Rebuild transactions on Postgres. Today, `BEGIN IMMEDIATE` and synchronous code mean nothing interleaves. On Postgres, requests really do run at the same time, so:
  - `repo.mutate` loads the tenancy with `SELECT … FOR UPDATE` inside one transaction, keeps the existing revision check, and keeps transactions short (no network calls inside).
  - The outbox worker claims jobs with `FOR UPDATE SKIP LOCKED`, so two workers never send the same message.
  - Idempotency stays enforced by the unique index, as today.
- Connection: a persistent server uses Supabase's direct connection, or the shared pooler in session mode on an IPv4-only host. Not transaction mode, which doesn't support prepared statements.
- Tests: run all 27 against a real Postgres, using a local one started by the Supabase CLI or a disposable test database. Add concurrency tests: two simultaneous receipts, two outbox workers, a double-submitted idempotency key.

**Done when:** all tests pass on Postgres, the new concurrency tests pass, and a full walkthrough of the app works against the Supabase project.

### Phase 3: Move the data (about 1 day, plus a rehearsal)
- Write a one-off script that copies every table from SQLite to Postgres, converting types as it goes.
- Rehearse on a copy first. Then check, for every tenancy, that the number of ledger entries and the sum of pence match exactly, along with plans, holds, audit rows, listings and enquiries.
- Cut over in a short maintenance window: stop writes, copy, check, switch the server's connection string, reopen.
- Keep the SQLite file read-only for 30 days as a fallback.

**Done when:** every check matches and a landlord and a tenant can each sign in and see the same balances as before.

### Phase 4: Photos and documents in Supabase Storage (about 1 to 2 days)
- Move listing photos and tenancy documents (check-in and check-out reports, up to 5 MB each) out of the database into **private** buckets. The server uploads with its server-only key and gives the browser short-lived signed URLs.
- Storage refuses every operation until a policy allows it, so no browser-facing policies are needed, because the browser never touches Storage directly.
- Update the security policy's `img-src` to allow the Storage host.

**Done when:** photos and reports upload and open, a draft listing's photo can't be fetched without the server's say-so, and a tenant can only open the current report on their own tenancy.

### Phase 5: Background jobs (optional, about 1 day)
- Keep the server's timers (simplest), or move the hourly rent and shortfall job to Supabase `pg_cron` calling a database function. The outbox stays in the server either way, because it re-checks the rules before sending.

### Keeping RentWatch's own sign-in (decided)

Supabase Auth waits until after the move (Phase 6). Until then, RentWatch's own sign-in goes to production, so these gaps must be closed first (about 2 to 3 days, in Phase 2):

- **Real email and text delivery.** The outbox currently marks messages as delivered without sending anything, and demo mode shows sign-in codes, verification links, reset links and invite codes on screen. Production needs an email provider (and an SMS provider for text invitations) behind the outbox, with UK or EU data handling. Codes and links are then only ever sent, never shown.
- **Rate limits that survive.** Failed sign-in and invite attempts are counted in the server's memory, so a restart clears them and a second machine wouldn't see them. Move the counts to a Postgres table with an expiry.
- **Sessions and one-time tokens move to Postgres unchanged.** They're already stored hashed, never in plain text; scrypt password hashing stays.
- **Production switches.** `DEMO_MODE=false` (demo mode is on unless this is set), `SECURE_COOKIES=true`, and a real `WEBHOOK_SECRET` (the server already refuses to start without one when demo mode is off).

### Phase 6: Supabase Auth (later, after the move: about 4 to 6 days)
- **Gains:** managed password reset and verification emails, an authenticator-app MFA (TOTP) instead of emailed codes, built-in rate limits and session revocation.
- **Costs:** the tenant invite flow (code + postcode check), the generic sign-in errors and the session cookie all need reworking. The server must check every request's token, keep roles in `app_metadata` (never `user_metadata`, which users can edit), and keep tokens short-lived. If the browser uses Supabase's client library, the security policy's `connect-src` must allow the project host.
- **Revisit when** the move has run smoothly for a few weeks, or sooner if authenticator-app MFA becomes a requirement.

## 4. Type mapping

| Today (SQLite) | Postgres | Notes |
|---|---|---|
| Money in pence, `INTEGER` | `bigint` | Stays integer pence, never floating point. |
| Dates `TEXT` `YYYY-MM-DD` | `date` | Rent dates are UK calendar dates, so no time zone. |
| Timestamps, milliseconds `INTEGER` | `timestamptz` | Convert at the database layer so the rest of the code is unchanged. |
| `doc TEXT` holding JSON | `jsonb` | Tenancy and listing documents. |
| Random text IDs | `text` primary keys, kept | Already short, random and stable. Changing them would ripple through URLs and tests for no benefit. |
| `CHECK (… IN (…))` | Same `CHECK`s | Kept as they are. |
| Partial unique indexes | Same | Supported unchanged. |
| `PRAGMA journal_mode = WAL` | Removed | Not needed on Postgres. |

## 5. Security checklist for the move

- The database connection string and Supabase secret key live only in the server's environment secrets: never in the browser, the repository or chat.
- Every RentWatch table sits in an unexposed schema with RLS enabled and no policies.
- No `SECURITY DEFINER` functions in `public`. Any database function lives in the private schema.
- No views. If one is added later, create it `WITH (security_invoker = true)`.
- The server keeps its existing checks: CSRF header, role checks, the tenant-safe view, idempotency.
- Use a scoped personal access token for the CLI and migrations, not the full-account token from the browser login.
- Pin Supabase and Postgres package versions and commit the lockfile.
- Choose the London region for UK data. Supabase's docs note that region choice controls where data is stored but isn't proof of compliance on its own.

## 6. Hosting: Fly.io, London

**Decision:** run the RentWatch server on Fly.io in its London region.

Why Fly.io:
- **A long-running server.** RentWatch runs background timers (outbox, hourly rent checks) inside the server process. Fly.io runs a normal always-on machine, not a function that sleeps between requests.
- **London.** UK tenancy data stays in the UK, next to the Supabase project in London (eu-west-2), which keeps database round trips short.
- **Direct database connection.** Supabase's docs name Fly.io machines as an example of the long-running backends that should use the direct connection. That connection is IPv6 unless you buy Supabase's IPv4 add-on, and Fly.io machines can make outbound IPv6 connections.
- **Simple deploys.** One `fly.toml` and a `Dockerfile` in the repository; secrets set with `fly secrets set`, never committed.

Not chosen:
- **Render** and **Railway** run long-lived Node services well, but at last check neither offered a London region. Confirm on their sites if you prefer either; the plan works the same way on them.
- **Supabase Edge Functions** are short-lived, so the background jobs and the server's in-memory request flow don't fit.

To confirm when we set it up (I couldn't re-check these from this environment):
- Fly.io's London region code (expected `lhr`) and that outbound IPv6 reaches Supabase's direct connection. If IPv6 doesn't work, use Supabase's shared pooler in session mode, which is IPv4.
- Current Fly.io and Supabase prices for one small always-on machine and the plan tier you choose.

Setup, in Phase 0 and Phase 2:
- `fly.toml` with `primary_region` set to London, **one machine always running** (auto-stop off, because the timers must keep running), and an HTTP health check on a new `/api/health` route that also checks the database.
- A `Dockerfile` on Node 22 that runs `npm ci`, `npm run build` and `node src/server/index.js`.
- Secrets: the database URL, the webhook signing secret and later the Storage key, set with `fly secrets set`.
- **Stay on one machine at first.** A second machine is safe only once the outbox claims jobs with `SKIP LOCKED` (Phase 2). The hourly rent job is already safe to run twice, because a unique index stops duplicate charges.
- Demo mode (seeded fictional data, codes shown on screen) is **off** in production: set `DEMO_MODE=false`.

## 6a. Email and SMS: Amazon SES and AWS SMS, London

**Recommendation:** send email with **Amazon SES** and text messages with **AWS End User Messaging SMS**, both in the London region (eu-west-2). I confirmed from this environment that both services answer at their London endpoints.

Why:
- **UK data region.** Message content and recipient details are processed in London, next to the database and the server, which keeps the UK GDPR picture simple.
- **One account and one bill** for email and SMS, paid per message, which suits a pilot's low volume.
- **Fits the outbox.** The outbox already queues every message and re-checks the rules before sending. Each provider becomes a small sender behind it, and delivery and bounce events come back to update each message's status.
- **Buildable and testable from here.** This environment can reach Amazon's endpoints, but not most other providers' APIs.

What it takes (Phase 0, mostly you):
- **A sending domain** (section 6b), with the SPF, DKIM and DMARC records SES gives you added to its DNS.
- **SES production access.** New SES accounts start in a sandbox that only sends to verified addresses. You request production access in the AWS console.
- **An SMS sender.** An alphanumeric sender ID such as "RentWatch" for the UK, plus a monthly SMS spending limit. Confirm the current UK sender ID rules in the AWS console when you set it up.
- **Least-privilege keys.** An IAM user or role that can only send email and SMS, with its keys stored as Fly.io secrets.

How it's built (Phase 2):
- The outbox gets three senders: **log** (development, tests and the in-browser demo: nothing leaves the machine), **SES** for email, and **SMS** for text.
- Each tenant's chosen channel decides the sender. **Post** creates a print-and-send task for the landlord instead.
- Delivery, bounce and complaint events come back through Amazon SNS to a new route. The route **verifies each event's signature** before marking the message delivered or failed. A failure creates the same "check contact details" task the outbox already creates.
- Sign-in codes and links are never written to logs.

**Alternative if you'd rather have the simplest setup:** Postmark for email and Twilio for SMS. Both are easier to start with and have excellent developer tools, but they process data in the US, so you'd rely on their UK GDPR transfer terms. Confirm each provider's current data-residency options before choosing.

## 6b. Domain: buy one in Phase 0

You don't have a domain yet. One domain serves three purposes: the website and app address, sending email, and the text sender's credibility.

**Recommendation:** register it with **Amazon Route 53**, in the same AWS account as SES. SES can then add its email-authentication records to the domain automatically, which removes the most error-prone setup step. Any registrar works (for example Cloudflare or a UK registrar); you'd then copy the DNS records across by hand.

Steps:
1. **Pick the name.** A `.co.uk` suits a UK-only service; consider also buying the `.com` and redirecting it. Check the name is available at the registrar, and search the UK IPO trademark register so "RentWatch" doesn't clash with an existing brand.
2. **Register it** with Route 53 (confirm `.co.uk` is offered when you buy; if not, register elsewhere and point its DNS at Route 53).
3. **Website and app:** point the domain at the Fly.io app and add a certificate with `fly certs add`. The site stays at `/` and the app at `/app`.
4. **Email:** send from a subdomain such as `notify.<your domain>`, so a delivery problem can't damage the main domain's reputation. Add the SPF, DKIM and DMARC records. Start DMARC at `p=none` to monitor, then tighten to `quarantine` once reports look clean.
5. **Keep the registrar account secure:** turn on MFA and auto-renew, so the domain can't lapse or be taken over.

## 7. The clickable demo stays in the browser

**Decision:** keep the demo running entirely inside the page, as today. It needs no server, costs nothing to run, can't leak real data, and the existing demo link keeps working.

How it fits the move:
- **One adapter, two databases.** The server code talks to a small adapter (`query`, `get`, `all`, `run`, `transaction`). In production it uses Postgres; in the demo build it uses SQLite (sql.js), exactly as now. The adapter is chosen at build time, the same way the demo already swaps in its shims.
- **Portable SQL where it's free, adapter translation where it isn't.**

  | Postgres-only feature | In the demo's SQLite adapter |
  |---|---|
  | `jsonb` columns | Stored as text; the adapter parses and stringifies |
  | `timestamptz` and `date` | Converted to the same values the code expects |
  | `SELECT … FOR UPDATE` | Not needed: the demo serves one browser tab, one request at a time |
  | `FOR UPDATE SKIP LOCKED` (outbox) | Not needed for the same reason |
  | Placeholders `$1` and `?` | The adapter rewrites one to the other |

- **Tested on both.** The full test suite runs against the SQLite adapter (fast, on every change) and against Postgres (the real target, plus the concurrency tests). A change that breaks either fails the tests.
- **The schema is written twice.** Supabase migrations are the source of truth; a short SQLite schema for the demo is kept beside them. A test checks that both have the same tables and columns, so they can't drift apart unnoticed.
- **No security trade-off.** The demo never connects to Supabase and carries no keys: only fictional, seeded data that resets on reload.

Cost: about 1 to 2 extra days inside Phase 2.

## 8. Decisions still open

1. **Plan tiers.** Backups and point-in-time recovery depend on the Supabase plan. Check current Supabase, Fly.io and AWS pricing before choosing.
2. **The domain name** itself (section 6b).

Already decided: Fly.io in London, Supabase Postgres in London, Amazon SES and SMS in London, the demo stays in the browser, RentWatch's own sign-in for now with Supabase Auth later.

## 9. Risks

| Risk | How the plan handles it |
|---|---|
| Real concurrency exposes races SQLite hid | Row locks in `repo.mutate`, `SKIP LOCKED` in the outbox, new concurrency tests in Phase 2. |
| Data lost or changed in the copy | Rehearsal, per-tenancy ledger checks, read-only SQLite fallback. |
| Connection limits on small plans | One pooled connection set per server, sized to the plan's limits. |
| Secrets leaking | Server-only secrets, unexposed schema, RLS deny-all. |
| Demo shortcuts reaching production | `DEMO_MODE=false` in production; codes and links only ever sent, never shown; a deploy check that the demo routes return 404. |
| Supabase features change | Check Supabase's changelog and docs at the start of each phase. This environment can't reach supabase.com, so this plan used Supabase's docs from its official GitHub repository. |

## 10. Effort

About **12 to 17 working days** for Phases 1 to 4, including the in-browser demo and making RentWatch's own sign-in production-ready. Add about 1 day for Phase 5, and 4 to 6 days later for Supabase Auth (Phase 6).
