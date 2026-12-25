# ADR-L006: Deposit and holding deposit cap formula

Status: Accepted (CTO, 25 Dec 2026). To be confirmed by Finance and Legal.

## Decision
Lettings computes caps as floor(monthly rent x 12 x weeks / 52) in pence: one week for a holding deposit, five weeks
for a tenancy deposit when annual rent is below £50,000, six weeks from £50,000 to below £100,000. Annual rent of
£100,000 or more is outside the pilot and is routed to a specialist (no cap computed). On £1,200 a month: holding
£276.92, deposit £1,384.61, as in the pack (AT04, AT21). The existing `depositCap` (floor of the weekly rent times five,
£1,384.60) is left as it is for existing flows.
