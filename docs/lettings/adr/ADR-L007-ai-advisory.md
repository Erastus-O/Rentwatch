# ADR-L007: AI advisory interpretation is disabled and stub-only

Status: Accepted (CTO, 25 Dec 2026).

## Decision
- The prompt RW-TA-1 from pack file 09 is stored verbatim in `src/shared/lettings.js`.
- Input is a minimised projection of the frozen report: report id and version, deterministic metrics, fact records
  `{id, category, status, verifiedValue, observedAt}` and allowed next-action codes. Names, dates of birth, addresses,
  nationality, immigration route or expiry, benefit labels, income source labels, verification method, children,
  disability or any protected or proxy field are never included; a test checks the projection.
- The only adapter is a deterministic stub that derives its output from the report's own statuses. No real model is
  called. Output is validated server-side: schema (additionalProperties false, enums, lengths, array limits,
  `humanReviewRequired: true`), report id and version match, every evidence ref in the input allowlist, numbers in
  text match deterministic metrics, no prohibited terms or refusal/retention/ranking language. Invalid output is never
  shown; the landlord sees the deterministic report and a note that advice is unavailable.
- Advice is never an input to a decision; the decision route refuses any actor that is not the authorised human
  landlord.
- Behind the `lettings_ai_advice` switch, default off.
