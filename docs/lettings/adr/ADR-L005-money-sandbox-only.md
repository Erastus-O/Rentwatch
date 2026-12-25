# ADR-L005: Money is sandbox only, in a separate journal

Status: Accepted (CTO, 25 Dec 2026). Founder rule: no live payments; Stripe stays test mode; rent collection stays off.

## Decision
- Holding deposits, tenancy deposits and initial rent go through `lettings-sandbox.js` only. It never calls Stripe or
  any network. It models a hosted checkout with deterministic scenarios and emits HMAC-signed events into
  `lettings_inbox`; the processor verifies the signature, "retrieves" the authoritative object from the sandbox store,
  checks amount, currency, account and environment, and applies one effect per provider transaction.
- Money records are separate from the rent ledger: obligations, attempts, receipts, allocations, refunds and a
  balanced, append-only `lettings_journal` (clearing, holding liability, tenancy deposit liability, rent receivable).
  Payouts and fees are out of scope.
- Initial rent reaches the existing rent ledger once, at activation, as a receipt keyed by
  `source_event = lettings-initial:<receipt id>`, so a replay posts nothing twice. The first period charge comes from
  the existing scheduler (unique per period).
- No application or referencing fee type exists. The holding quote is capped at one week's rent and is optional.
- Retention of a holding deposit is never automatic: it needs a recorded legal reason, written reasons and a second
  authorised person (`lettings_retention` two-person action); otherwise the refund stands.

## Consequences
Nothing in Lettings can move real money. Turning on any real route needs the money gate (PLAN section 8) and new code.
