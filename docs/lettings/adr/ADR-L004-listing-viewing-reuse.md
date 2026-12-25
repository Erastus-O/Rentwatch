# ADR-L004: Listing as letting scope; viewing reuse

Status: Accepted (CTO, 25 Dec 2026).

## Decision
- The letting scope is the live listing (`listings.id`). The reservation lock is one unresolved reservation per listing
  (unique partial index). The landlord links the application to a property and flat/room from their own properties
  before approving; the draft tenancy uses that property.
- Viewings are the existing `viewing_bookings`. A booking in a slot the landlord opened is treated as confirmed; the
  landlord records attended or not attended as today. An application needs an attended viewing matched to the
  applicant's verified email, or a waiver recorded by the landlord with a reason (accessible or virtual viewing, no
  viewing by agreement). No viewing fee exists.
- The price is snapshotted on the application; an offer above the advertised rent is rejected (rental bidding ban).

## Consequences
No change to the listing editor or booking screens. A request/confirm/reschedule viewing flow is not built (gap G3).
