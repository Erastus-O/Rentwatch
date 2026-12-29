// Credit risk check provider adapter (full tenant journey, Founder 29 Dec 2026).
//
// The interface a real credit reference agency or referencing company would implement: run({ tenancyId, subject,
// scenario }) → { ref, outcome, simulated, checkedAt }, where outcome is one of CREDIT_OUTCOMES' keys
// (src/shared/verification.js). RentWatch keeps only that outcome (and the reference), never a score or the file.
//
// Only the SANDBOX exists: it contacts nobody and returns a simulated outcome. The live adapter is an interface that
// refuses: there is no contract with a credit reference agency yet, and LIVE.credit_provider_live is frozen false.
import { uid } from './repo.js';
import { now } from '../shared/domain.js';
import { LIVE, CREDIT_OUTCOMES } from '../shared/verification.js';

export const LIVE_CREDIT = Object.freeze({
  name: 'Credit reference agency (live; for example Experian, Equifax or TransUnion through a referencing partner)',
  live: () => LIVE.credit_provider_live,
  run() { throw new Error('No credit reference provider is enabled. A contract, a DPIA update and the Founder\u2019s approval are needed first.'); },
});

// Deterministic sandbox. scenario picks the outcome ('no_records' by default); nothing about the person is looked up.
export function makeSandboxCredit({ clock = now } = {}) {
  return Object.freeze({
    name: 'Sandbox credit check (simulated, test mode)',
    sandbox: true,
    live: () => false,
    run({ tenancyId, scenario = 'no_records' }) {
      if (!tenancyId) throw new Error('A tenancy is needed.');
      const outcome = Object.hasOwn(CREDIT_OUTCOMES, scenario) ? scenario : 'no_records';
      return { ref: 'crd_sbx_' + uid(), outcome, simulated: true, checkedAt: clock() };
    },
  });
}
