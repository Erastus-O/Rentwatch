// Credit risk check provider adapter (full tenant journey, Founder 29 Dec 2026).
//
// The interface a real credit reference agency or referencing company would implement: run({ tenancyId, subject,
// scenario }) → { ref, outcome, search: 'soft', simulated, checkedAt, nameLinked, records, limitedHistory }. RentWatch keeps
// only those facts (and the reference), never a score, the raw report or account-level data (Legal memo 5.3).
//
// Only the SANDBOX exists: it contacts nobody and returns a simulated outcome. The live adapter is an interface that
// refuses: there is no contract with a credit reference agency yet, and LIVE.credit_provider_live is frozen false.
import { uid } from './repo.js';
import { now } from '../shared/domain.js';
import { LIVE } from '../shared/verification.js';

export const LIVE_CREDIT = Object.freeze({
  name: 'Credit reference agency (live; for example Experian, Equifax or TransUnion through a referencing partner)',
  live: () => LIVE.credit_provider_live,
  run() { throw new Error('No credit reference provider is enabled. A contract, a DPIA update and the Founder\u2019s approval are needed first.'); },
});

// Deterministic sandbox. scenario picks a FICTIONAL result ('no_records' by default); nothing about the person is looked
// up and nothing is sent anywhere. Always a soft search (a real adapter must be contracted for soft searches only).
const FICTIONAL = {
  no_records: () => ({ nameLinked: true, records: [], limitedHistory: false }),
  records_found: () => ({ nameLinked: true, records: [{ type: 'County court judgment', date: '2022-03', amount: 64000, satisfied: true }], limitedHistory: false }),
  no_file: () => ({ nameLinked: false, records: [], limitedHistory: true }),
};
export function makeSandboxCredit({ clock = now } = {}) {
  return Object.freeze({
    name: 'Sandbox credit check (simulated, test mode)',
    sandbox: true, search: 'soft',
    live: () => false,
    run({ tenancyId, scenario = 'no_records' }) {
      if (!tenancyId) throw new Error('A tenancy is needed.');
      const outcome = Object.hasOwn(FICTIONAL, scenario) ? scenario : 'no_records';
      return { ref: 'crd_sbx_' + uid(), outcome, search: 'soft', simulated: true, checkedAt: clock(), ...FICTIONAL[outcome]() };
    },
  });
}
