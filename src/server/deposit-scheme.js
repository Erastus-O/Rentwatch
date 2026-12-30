// Tenancy deposit: protection in an APPROVED CUSTODIAL scheme (Founder decisions 29 Dec 2026 on Legal's memo).
//
// In England a deposit must be protected in a government-approved scheme (DPS, mydeposits or TDS) within 30 days of
// receipt, and the prescribed information given to the tenant. Founder: the deposit goes to a custodial scheme, which
// holds it until the tenancy ends; it is paid only after both the tenant and the landlord have signed (before that it
// would be a holding deposit). RentWatch never holds deposit money: no RentWatch account, Stripe balance or ledger.
//
// The boundary (one adapter, makeSandboxScheme / LIVE_SCHEME):
//   pay({ tenancyId, amount, payer })  → { ref, url|null }  the tenant's payment, on the scheme's own route
//   confirm({ ref, outcome })          → { paid, amount }   the scheme (never the browser) says it was paid
//   protect({ tenancyId, amount, paymentRef }) → { schemeRef, status, protectedAt, certificate, prescribedInformation }
// The REAL route is still to be confirmed with the scheme and Legal (memo 4.4): the tenant paying the scheme directly
// (a scheme-issued payment link or reference, option B), or paying through the landlord's own Stripe connected account
// and the landlord lodging it (option C). RentWatch collecting and passing the money on (option D) is not allowed: it is
// probably money remittance. Only the SANDBOX exists: a simulated payment and transfer, a scheme reference and
// placeholders for the certificate and the prescribed information. DEPOSIT_LIVE stays false.
import { uid, HttpError } from './repo.js';
import { now, addDays } from '../shared/domain.js';

export const DEPOSIT_LIVE = Object.freeze({ scheme_live: false, collection_live: false });
export const PROTECT_DAYS = 30;
export const SCHEME_LABEL = 'Sandbox custodial deposit scheme (simulated; modelled on DPS custodial)';
export const DEPOSIT_TEST_NOTE = 'Simulated: no money moves. The deposit payment and its protection by the scheme are simulated in test mode.';

export const LIVE_SCHEME = Object.freeze({
  name: 'Approved custodial deposit scheme (live; for example DPS custodial)',
  live: () => DEPOSIT_LIVE.scheme_live,
  protect() { throw new Error('No deposit protection scheme is connected. A scheme agreement and the Founder\u2019s approval are needed first.'); },
});

export function makeSandboxScheme({ clock = now } = {}) {
  return Object.freeze({
    name: SCHEME_LABEL, sandbox: true, live: () => false,
    // The (simulated) transfer of the collected deposit to the scheme. Returns the scheme's record.
    protect({ tenancyId, amount, paymentRef }) {
      if (!tenancyId || !(amount > 0) || !paymentRef) throw new Error('A tenancy, an amount and the payment are needed.');
      const at = clock(), schemeRef = 'DPS-SBX-' + uid().slice(0, 8).toUpperCase();
      return {
        schemeRef, status: 'protected', protectedAt: at, transferRef: 'tr_sbx_' + uid(), simulated: true,
        certificate: { placeholder: true, title: 'Deposit protection certificate (placeholder)', text: `SANDBOX: not a real protection certificate. Scheme reference ${schemeRef}.` },
        prescribedInformation: { placeholder: true, title: 'Prescribed information (placeholder)', text: 'SANDBOX: the scheme\u2019s prescribed information will be shown here. TODO-LEGAL: wording and how it is served.' },
      };
    },
  });
}

// The deadline to protect a deposit and give the prescribed information: 30 days from receipt.
export const protectBy = receivedMs => addDays(new Date(receivedMs).toISOString().slice(0, 10), PROTECT_DAYS);

// The sandbox's payment side (no money moves). A live scheme adapter replaces both pay/confirm and protect.
export function makeDepositCollector({ clock = now } = {}) {
  return {
    mode: 'sandbox', refusedLive: false,
    async start({ amount }) {
      if (!(amount > 0)) throw new HttpError(400, 'There is no deposit to pay.');
      return { provider: 'sandbox', ref: 'dep_sbx_' + uid(), url: null };
    },
    async status(p) { return { paid: !!p.sandboxPaid, amount: p.amount }; },
    clock,
  };
}
