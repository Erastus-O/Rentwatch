// Tenancy deposit: collection and protection in an APPROVED CUSTODIAL scheme (Founder decision 29 Dec 2026).
//
// In England a deposit must be protected in a government-approved scheme (DPS, mydeposits or TDS) within 30 days of
// receipt, and the prescribed information given to the tenant. Founder: the deposit goes into a custodial scheme (for
// example DPS custodial), which holds the money until the tenancy ends. RentWatch never holds deposit money itself.
//
// Two adapters:
//   - the custodial scheme: protect({ tenancyId, amount, paymentRef, tenant, landlord, property }) → { schemeRef,
//     status, protectedAt, certificate, prescribedInformation }. Only the SANDBOX exists: a simulated transfer to the
//     scheme with a scheme reference and placeholders for the certificate and the prescribed information. The live
//     adapter refuses (DEPOSIT_LIVE frozen false: a scheme agreement and the Founder's approval are needed first);
//   - collection: the tenant pays with Stripe Checkout in TEST MODE when a test key is configured (a live key is
//     refused), else a sandbox payment (tests, demo, local runs). Collection only ever hands the money to the scheme
//     adapter: nothing is posted to the rent ledger or any RentWatch balance.
import { uid, HttpError } from './repo.js';
import { now, addDays } from '../shared/domain.js';

export const DEPOSIT_LIVE = Object.freeze({ scheme_live: false, collection_live: false });
export const PROTECT_DAYS = 30;
export const SCHEME_LABEL = 'Sandbox custodial deposit scheme (simulated; modelled on DPS custodial)';
export const DEPOSIT_TEST_NOTE = 'Test mode: no real money moves. The payment is a test payment and the transfer to the deposit protection scheme is simulated.';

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

// Collection. Stripe test mode when a test key is set; a sandbox payment otherwise.
export function makeDepositCollector({ stripe = null, secretKey = '', appUrl = '', clock = now } = {}) {
  const key = String(secretKey || '');
  const stripeTest = !!stripe?.enabled && /^(sk|rk)_test_/.test(key);
  const refused = !!stripe?.enabled && !stripeTest;
  return {
    mode: stripeTest ? 'stripe_test' : 'sandbox',
    refusedLive: refused,
    async start({ tenancyId, amount, email, attempt }) {
      if (!(amount > 0)) throw new HttpError(400, 'There is no deposit to pay.');
      if (refused) throw new HttpError(503, 'Deposit payments run in test mode only. A live payment key is refused.');
      if (stripeTest) {
        const cs = await stripe.call('POST', '/checkout/sessions', {
          mode: 'payment', customer_email: email || undefined, client_reference_id: tenancyId,
          line_items: [{ quantity: 1, price_data: { currency: 'gbp', unit_amount: amount, product_data: { name: 'Tenancy deposit (test mode): paid to the deposit protection scheme' } } }],
          metadata: { kind: 'deposit', tenancy: tenancyId }, payment_intent_data: { metadata: { kind: 'deposit', tenancy: tenancyId } },
          success_url: `${appUrl}/app#deposit-return`, cancel_url: `${appUrl}/app#deposit-cancelled`,
        }, { idempotencyKey: `deposit:${tenancyId}:${attempt}` });
        return { provider: 'stripe_test', ref: cs.id, url: cs.url };
      }
      return { provider: 'sandbox', ref: 'dep_sbx_' + uid(), url: null };
    },
    // Whether the payment completed, from the provider (never from the browser).
    async status(p) {
      if (p.provider === 'stripe_test') {
        const s = await stripe.call('GET', `/checkout/sessions/${p.ref}`);
        if (s.livemode) throw new HttpError(409, 'A live payment was refused.');
        return s.status === 'complete' && s.payment_status === 'paid' ? { paid: true, amount: s.amount_total } : { paid: false };
      }
      return { paid: !!p.sandboxPaid, amount: p.amount };
    },
    clock,
  };
}
