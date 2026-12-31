# Rent collection runbook (Stripe, pilot)

Operator guide for the rent collection built from the Stripe brief of 24 December 2026. Code:
`src/server/collections.js` (money), `src/server/ops.js` (cases, switches, approvals). Tests:
`test/collections.test.js` (T01–T16, fixture tests against a simulated Stripe).

## What is and isn't verified

| Verified | How |
|---|---|
| T01–T16 behaviour | Automated tests with the deterministic Stripe stand-in (`fakeAdapter`) |
| Webhook signature check, inbox, worker | Automated tests (HTTP and unit) |
| Stripe sandbox (test mode) runs | **Not yet.** Needs a test secret key on the host and both webhook endpoints registered in Stripe |
| Bacs notices, cut-offs, limits, fees, settlement merchant | **Not yet.** Needs Stripe's confirmation for this business (see "Production blockers") |

## Switches (staff console → Controls)

| Switch | Default | Effect when off |
|---|---|---|
| `rent_collection` | off | No new debit or Pay now. Events, reconciliation, statements and support keep working. The website set-up (`/start`) also leaves out its "Rent payments" step (Stripe Connect from onboarding, 29 Dec 2026); landlords still connect Stripe in Settings, Rent payments |
| `recovery_send` | off | Recovery messages are not delivered by a real provider |
| `refunds` | off | Approved refunds are recorded but not sent to Stripe |

Pausing is immediate (engineering, manager or the owning team). Switching on needs a request and a second
authorised person (manager or engineering). Investment features have their own switches, all off.

## Set-up in Stripe test mode

1. Set `STRIPE_SECRET_KEY` (a test key), `PAYMENT_ENV=test` and `PUBLIC_URL` on the host. Never commit them.
2. In Stripe (test mode), add two webhook endpoints:
   - `https://rentwatch.org.uk/api/v1/webhooks/stripe/platform` (events on your account);
   - `https://rentwatch.org.uk/api/v1/webhooks/stripe/connect` (events on connected accounts).

   They point at the website project, which is public, because the app is behind Vercel's sign-in until launch; the
   website stores them in the shared database. Put each endpoint's signing secret as `STRIPE_PLATFORM_WEBHOOK_SECRET`
   and `STRIPE_CONNECT_WEBHOOK_SECRET`, with `STRIPE_SECRET_KEY`, on both the `rentwatch` and `rentwatch-app` projects.
   Both endpoints feed the collections inbox and the card, subscription and inventory handlers; each acts only on
   its own payments. `STRIPE_WEBHOOK_SECRET` (the older single endpoint) is no longer needed.
3. Subscribe to these events:
   - `account.updated`, `payout.paid`, `payout.failed`;
   - `checkout.session.completed`, `checkout.session.expired`;
   - `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed` (pay by bank and Direct Debit
     confirm after Checkout; without these a payment can stay "processing");
   - `setup_intent.succeeded`, `setup_intent.setup_failed`, `mandate.updated`;
   - `payment_intent.processing`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`;
   - `charge.updated`, `charge.refunded`, `refund.updated`, `refund.failed`;
   - `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`;
   - `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted`;
   - `invoice.voided`, `customer.subscription.pending_update_expired` (charge on activation: a seat payment the
     landlord didn't complete; `docs/billing-seats.md`).
4. Local forwarding: `stripe listen --forward-to localhost:3000/api/v1/webhooks/stripe/platform`. For connected
   accounts, run a second listener with `--forward-connect-to localhost:3000/api/v1/webhooks/stripe/connect`.
5. Run the sandbox checks:
   - landlord onboarding;
   - tenant Bacs set-up with Stripe's test bank details;
   - one collection;
   - a failure;
   - a refund through the two-person approval.

   Record each result against T01–T16 as a **sandbox** result, separately from the fixture results.

## Daily operations

- **Payments queue:** unknown outcomes, quarantined events and failed jobs. Resolve an unknown outcome by
  reconciliation, never by resubmitting.
- **Rent queue:** payment reports, which hold contact until matched against independent evidence. Also failed
  collections, which need review before any contact.
- **Finance queue:** payout failures (the tenant stays paid), refunds and disputes. A refund needs a requester and a
  different approver; an open dispute blocks refunds.
- **Reconciliation:** `collections.reconcile()` runs on the schedule and on demand. It is idempotent.

## Incident and rollback

1. Pause `rent_collection` (and `refunds` if relevant). Ingestion, reconciliation and statements keep running.
2. Identify affected attempts. Stale reservations are cancelled at the final check before dispatch, so restarting
   never replays a debit.
3. Reconcile open attempts, then resume with a two-person approval.

## Production blockers (keep live collection off until resolved)

- Stripe confirms support for this business, landlord types, UK Bacs, the destination-charge configuration, the
  settlement merchant, the statement descriptor, mandates and notices.
- Qualified review of the money flow, agreements, client money, permissions, refund liability and data handling.
- The CFO models fees on full gross rent, and a reserve and loss policy is approved.
- If the landlord must be the settlement merchant, redesign with `on_behalf_of` consistently across set-up and collection.
