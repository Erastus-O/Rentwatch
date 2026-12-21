// Checks RentWatch's Stripe integration against Stripe TEST mode, through the same code the server uses.
// Run: STRIPE_SECRET_KEY=sk_test_... NODE_USE_ENV_PROXY=1 node scripts/stripe-check.mjs
// Optional: STRIPE_PRICE_ID (to try the subscription checkout).
// It refuses a live key, prints no secrets, and deletes the test connected account it creates.
import { makeStripe } from '../src/server/stripe.js';

const key = process.env.STRIPE_SECRET_KEY || '';
if (!key.startsWith('sk_test_') && !key.startsWith('rk_test_')) { console.error('Set STRIPE_SECRET_KEY to a TEST-mode key (sk_test_...). Live keys are refused.'); process.exit(1); }
const stripe = makeStripe({ secretKey: key, priceId: process.env.STRIPE_PRICE_ID, publicUrl: 'https://rentwatch.example' });
const results = [];
const step = async (name, fn) => {
  try { const r = await fn(); results.push(['ok', name, r || '']); return r; }
  catch (e) { results.push(['FAIL', name, e.message]); return null; }
};

await step('Key accepted (GET /balance)', async () => { const b = await stripe.call('GET', '/balance'); if (b.livemode) throw new Error('This is a live key.'); return 'test mode'; });
const acct = await step('Create a landlord account (Connect, Express, GB)', async () => (await stripe.createAccount({ email: 'landlord@example.com', name: 'RentWatch check landlord' })).id);
if (acct) {
  await step('Onboarding link', async () => { const l = await stripe.onboardingLink(acct); return l.url.replace(/\/[^/]+$/, '/…'); });
  await step('Payment configuration: methods (card, pay by bank, Bacs)', async () => (await stripe.applyMethods(acct, null, ['card', 'bank', 'bacs'])).id);
  await step('Payment configuration: weekly payouts and statement text', async () => { await stripe.applyAccountSettings(acct, { payout: { interval: 'weekly', weekday: 'friday' }, descriptor: 'RENTWATCH CHECK' }); return 'saved'; });
  await step('Rent checkout on the landlord account (fails until the test account finishes onboarding)', async () => {
    const cs = await stripe.rentCheckout({ account: acct, paymentId: 'pay_check', tenancyId: 'ten_check', amount: 95000, description: 'Rent check', reference: 'CHECK', method: 'card' });
    return cs.url ? 'checkout created' : 'no url';
  });
}
await step('Inventory checkout on the RentWatch account', async () => (await stripe.platformCheckout({ kind: 'inventory', ref: 'INV-CHECK-' + Date.now(), amount: 12000, description: 'Inventory check', back: 'inventories' })).url ? 'checkout created' : 'no url');
if (process.env.STRIPE_PRICE_ID) await step('Subscription checkout', async () => (await stripe.subscriptionCheckout({ orgId: 'org_check' })).url ? 'checkout created' : 'no url');
if (acct) await step('Clean up: delete the test landlord account', async () => { await stripe.call('DELETE', `/accounts/${acct}`); return 'deleted'; });

for (const [s, n, r] of results) console.log(`${s.padEnd(4)}  ${n}${r ? ': ' + r : ''}`);
process.exit(results.some(r => r[0] === 'FAIL' && !/onboarding/.test(r[1])) ? 1 : 0);
