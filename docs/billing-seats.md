# Paid seats: charge on activation

Founder decision, 31 December 2026: the landlord pays for every tenancy they add, charged when the tenancy becomes
active. Prices are unchanged: £15 (Basic) or £25 (Premium) per active tenancy a month. The free trial covers up to 2
tenancies and charges nothing. Code: `src/server/billing.js` (paid seats), `src/server/stripe.js` (`buySeats`,
`previewSeats`), `src/server/app.js` (routes), `web/owner.jsx` (dialog and awaiting state). Tests:
`test/activation-billing.test.js`.

## Terms

- **Seat:** one unit of the subscription's quantity. Each active tenancy on Basic or Premium holds one.
- **Seats paid** (`org_settings.billing.seats`): the quantity Stripe has applied, so already paid for this period. A
  live server reads it again from Stripe before it decides whether to charge.
- **Seats held:** active tenancies, plus seats paid for a tenancy that hasn't become active yet
  (`org_settings.billing.buys[tenancyId].state = 'paid'`).

## Flow

1. The landlord ticks the confirmation on the last set-up step. The app asks `GET /api/tenancies/:id/activation`.
2. If seats paid > seats held, the tenancy starts without a new charge. This covers the tenancies paid for in the
   website Checkout (onboarding passes their number as `seats`), and a seat paid whose activation then failed.
3. Otherwise the app shows the charge: "Adding this tenancy adds £15 a month to your plan. £X.XX is charged today for
   the rest of this billing period, to your card ending 4242." The amount comes from the proration lines of Stripe's
   upcoming-invoice preview. If the preview fails, the app works it out the same way (time left in the period) and
   says "About".
4. **Confirm and pay** sends `PUT /api/tenancies/:id/setup` with `pay: true`. The server raises the quantity with
   `proration_behavior: always_invoice` and `payment_behavior: pending_if_incomplete`. The idempotency key is
   `seat:<org>:<tenancy>:<attempt>`. Stripe applies the new quantity only once the invoice is paid.
   - **Paid:** the tenancy starts. The landlord gets a toast and a receipt email from the outbox (whether or not Stripe
     sends its own receipt).
   - **The bank asks the landlord to confirm (SCA):** the tenancy stays in set-up as "Awaiting payment", with
     **Complete payment** (Stripe's hosted invoice) on the set-up page and in the Tenants table's row menu. Stripe's
     `invoice.paid` starts it (`billing.onSeatPaid`).
   - **Declined:** the invoice is voided and nothing is added. The tenancy stays in set-up and the dialog shows the
     error. The next try uses the next attempt number.
5. The server never starts a tenancy on a paid plan without a seat (`billing.requireSeat`, checked inside the tenancy's
   transaction). A checkout still waiting for Stripe (`pending`), or a cancelled or lapsed plan, can't start tenancies.

## Retries and double charges

- A lost answer from Stripe leaves the purchase as `charging` with the same key. A second click within 60 seconds is
  refused. After that, a retry either finds that Stripe already applied the seat (no new request), or repeats the
  request with the same key and gets Stripe's first answer back.
- Only one seat payment can wait for the bank at a time. It fixed its quantity when it started, so another seat
  purchase or a plan change is refused until it is completed. Deleting that tenancy voids its invoice. Stripe drops
  an unpaid pending change after about 23 hours; the server then treats the payment as expired, and voids the
  invoice on the next try or on `customer.subscription.pending_update_expired`.
- A failed prorated invoice (`billing_reason: subscription_update`) never puts the subscription past due.

## Quantity sync: the safety net

`billing.syncQuantity` runs from the daily cron (`api/cron.js`, all subscriptions that are active, cancelling or past
due), hourly on a local server, and after a tenancy ends or is deleted. The rule:

- **Target quantity = max(1, seats held).** The sync never goes below the seats held, so a seat paid for a tenancy
  that is still being confirmed is never credited back by surprise.
- **It changes nothing while a seat payment waits for the bank**, or while Stripe holds a pending change.
- **Decreases** (a tenancy ended or deleted) use `create_prorations`: a credit on the next invoice, never a refund to
  the card.
- **Increases** found by the sync use `create_prorations` too, so they are billed on the next invoice. These are
  tenancies started outside the seat check: Verification and Lettings start a tenancy from the tenant's own payment, so
  they don't block on the landlord's card. Both areas are held back on production.

## Stripe settings needed (Founder, test mode)

On the platform webhook endpoint, add `invoice.voided` and `customer.subscription.pending_update_expired` to the
events already listed in `docs/payments-runbook.md`. Without them, expiry is still handled on the next try. The cron
now gets the Stripe keys (`STRIPE_SECRET_KEY` and the price IDs) from the `rentwatch-app` project's environment, as
`api/server.js` does.
