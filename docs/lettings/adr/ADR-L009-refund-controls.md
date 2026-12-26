# ADR-L009: Refund controls after a failure (D-0007) and the alternate bank-transfer route (D-0008)

Status: Accepted (CTO, 26 Dec 2026), building the Founder's decisions D-0007 and D-0008 (approvals A-0001, A-0002, 26 Dec
2026). Sandbox only: the LIVE flags stay frozen false; no network, no Stripe, no bank and no money.

## Decision

**Replacement after a definite failure (D-0007, PLAN G13 / QA-P01-G2).**
- The first refund for a receipt starts at once, as before. Any later refund on the same receipt is a replacement:
  the landlord's `POST /api/lettings/resolutions/:id/refund` and the staff route only *request* it. They answer `202`
  with `status: AWAITING_APPROVAL` and create the ops two-person action `lettings_refund_replacement`. Nothing is sent.
- Only a finance staff member approves it, and not the requester (the existing `ops.approve` self-approval refusal). A
  landlord's request is recorded with `ops.requestFor('landlord:<user id>', ...)`. The landlord has no staff session,
  so they can never approve it.
- `ops.onApproved(kind, fn, { precheck })` is new: the pre-check runs before the approval is recorded, so a failed check
  leaves the action pending and the approver gets a 409. Checks: the resolution is `failed`; no attempt is open; the
  latest attempt is `failed` and the provider also says `failed` (reconciled); the file 05 cap holds; fewer than two
  original-route attempts and no bank transfer on the receipt. The handler runs the same checks again in its transaction.
- There is one replacement on the original route per receipt. After that the refund route answers 409
  `ORIGINAL_ROUTE_EXHAUSTED` with `nextAction: bank_transfer`.
- The attempt `doc` records `replacementOf`, `failedProviderRef`, `requestedBy`, `approvedBy` and `approvedAt`. The
  tenant is told "Your refund did not go through. We are sending it again."

**Alternate route (D-0008, PLAN G13 / QA-P01-G1).**
- `lettings_refunds` gains `route` (`original_payment` | `bank_transfer`) and `doc`. A bank transfer is a refund attempt
  against the same `receipt_id`, so the existing cap (`reservedFor`, `refundedFor`) covers every route. The
  one-open-attempt index applies across routes.
- `lettings_refund_payees`: only the lead tenant enters payee details, through `POST /api/lettings/resolutions/:id/payee`,
  with the password entered again. The name on the account must match the account holder's RentWatch name, and the
  sort code (6 digits) and account number (8 digits) must be a UK format. The digits are sealed with the existing
  sealer (`account_sealed`). Only `account_last4` is kept in the clear. Timelines, cases, audit, approvals, email and
  logs never carry the full details. Timelines carry no digits at all, because joint tenants and the landlord read
  parts of them.
- The first time a refund fails, the contact details on record (account email, and the phone from the applicant's own
  section) are sealed into the resolution (`contactAtFailure`). A finance staff member verifies the payee only on one
  of those channels (sandbox stub `payeeCheck`). If the account email has changed since then, two different channels
  must confirm (approximating AS-007, because no contact-change history exists). `not_confirmed` rejects the details
  and opens a P0.
- Maker-checker: the finance member who verified the payee prepares the transfer (the ops action
  `lettings_refund_alternate`). A different finance member approves it. The pre-check repeats the entry conditions:
  the resolution is `failed`; no attempt is pending or unknown on any route; two original-route attempts were made and
  the last one is reconciled `failed`; the cap holds; and the payee is still the verified one.
- The sandbox bank (`sb.bank`) records the transfer and produces statement lines. Finance confirms the transfer
  against a matching line (`/refunds/:id/statement-match`, same transfer reference and amount). Only then is it
  journalled (`holding_refunded`, credit `refund_bank_transfer`) and shown as returned. A returned transfer becomes
  `failed`, opens a case and tells the tenant.
- If a refund on the original route later reports success after a transfer, it goes to the existing `over_cap` path
  (P0, not journalled).

**Escalation.** The sweep opens P0 `lettings:refund-waiting:<resolution>` two days before the statutory date while a
replacement or transfer approval is pending, or while payee details are waiting. On the day before, it opens P0
`lettings:founder-alert:<resolution>` and writes `lettings.founder_alert` to the staff audit. Nothing is approved
automatically.

**Not built.**
- Landlord-direct payment (CFO option C). It depends on a money model that has not been approved.
- The "original route impossible" shortcut. The alternate route opens only after the one replacement has failed.
- A separate Founder identity on the staff platform. The Founder can be the checker only through a staff account with
  the finance role.
- Delivery of the Founder alert by email or SMS. Today it is a case and an audit line only.

## Consequences

Two people with the finance role are needed to run these controls; with only the Founder as a human operator they
cannot run live. Before any live use the CLO points in PLAN section 4 (G13) must be answered and the money gate signed.
A real bank adapter would open the sealed details only at the moment of sending, and would add Confirmation of Payee.
