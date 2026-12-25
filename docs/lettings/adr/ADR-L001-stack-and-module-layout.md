# ADR-L001: Stack and module layout for Lettings

Status: Accepted (CTO, 25 Dec 2026). Architectural change within the existing architecture; no new dependency.

## Context
The implementation pack proposes NestJS/TypeScript/PostgreSQL with a durable queue. RentWatch is a plain Node 22 ESM
modular monolith: one HTTP router (`src/server/app.js`), synchronous database wrapper (`src/server/db.js`; SQLite
locally, Postgres via `src/server/pg.js`), modules that create their tables at startup from a `SCHEMA` string, an outbox
table worked by the server, React 19 screens built with esbuild, and `node:test`.

## Decision
Build Lettings as ordinary modules in the same style: `src/shared/lettings.js` (pure rules shared with the screens),
`src/server/lettings.js` (schema, commands, views) and `src/server/lettings-sandbox.js` (test adapters). Tables are
prefixed `lettings_`, use TEXT ids, integer pence, London civil dates as `YYYY-MM-DD` and UTC instants in ms, and a
`rev` column for optimistic concurrency. Flexible fields live in a JSON `doc` column, as elsewhere in the codebase;
participant personal sections are sealed at rest with the existing sealer. Every mutation runs in `db.tx`, which
serialises writes on SQLite and runs a transaction with savepoints on Postgres; unique partial indexes are the final
defence against double reservations, double attempts, double receipts and double tenancies.

## Consequences
No new runtime or framework. The test suite runs unchanged against SQLite and in-memory Postgres. JSON documents trade
column-level constraints for consistency with the rest of the codebase; invariants that matter for money and uniqueness
are columns with indexes.
