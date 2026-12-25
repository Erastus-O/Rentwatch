# ADR-L002: Availability and feature flags

Status: Accepted (CTO, 25 Dec 2026). Founder's standing rule: every new feature flag defaults off in production.

## Decision
1. **Module gate.** `createApp({ lettings })` defaults to `demo && process.env.RW_LETTINGS !== 'off'`. Outside demo mode
   the module refuses to register (`lettingsAllowed`), whatever the environment says, because it has no approved live
   provider and its adapters are fixtures. Production runs with `DEMO_MODE` unset, so Lettings is off there.
2. **Live flags.** `holding_payments_live`, `referencing_live`, `ai_advice_live`, `signatures_live`,
   `move_in_payments_live`, `deposit_custody_live` are exported constants, all `false`. There is no live adapter behind
   them; turning one on needs code, review and the matching gate in docs/lettings/PLAN.md. A test asserts they are false.
3. **Advisory AI switch.** `lettings_ai_advice` is an operations switch (default off, two people to switch on, anyone
   with the role can pause). Even when on, only the stub adapter exists.
4. **Visible test mode.** Every Lettings screen carries a "Test mode: fictional data, no real money, checks or
   documents" banner, and sandbox actions are labelled as simulations.

## Consequences
Production users see no change. The clickable browser demo passes `lettings: false` until the Founder decides to show it.
