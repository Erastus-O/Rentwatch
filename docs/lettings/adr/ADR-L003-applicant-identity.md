# ADR-L003: Applicant identity

Status: Accepted (CTO, 25 Dec 2026).

## Context
The pack requires one tenant identity from viewing to move-out. RentWatch users have `role` owner or tenant, an
`org_id` (for a tenant, the landlord's organisation) and at most one `tenancy_id`. Changing the role CHECK constraint
would mean rebuilding the users table on SQLite and altering it on Supabase.

## Decision
A prospective tenant is an ordinary `users` row with `role = 'tenant'`, `tenancy_id = NULL`, in a system organisation
"Prospective tenants (RentWatch Lettings)" (`org_lettings_applicants`, created lazily on first sign-up, only in demo
mode). Applying requires a verified email (existing `verify` token). Joint applicants, adult occupiers and guarantors
claim a hashed single-use invite with their own account; they see only their own sections. On activation of the
tenancy the lead's existing user row is moved to the landlord's organisation and the new tenancy (`tenancy_id`,
`tenantUser`), so the same login continues into the rent account. A user who already has a different active tenancy is
not moved: activation stops with a conflict and a lettings case is opened for staff.

## Consequences
No schema change to existing tables. An existing tenant of one landlord can apply to another landlord's home; the
cross-landlord move is a known gap handled by staff until a multi-tenancy identity is designed.
