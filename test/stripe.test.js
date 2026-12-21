import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, tenancyByAddress, advance, onPlan } from './helpers.js';
import { bal } from '../src/shared/domain.js';
import { formEncode } from '../src/server/stripe.js';

// A stand-in for Stripe's API: records every request and answers like Stripe would.
const calls = [];
let n = 0;
async function fakeStripe(url, { method, headers, body }) {
  const path = new URL(url).pathname.replace('/v1', ''), params = new URLSearchParams(body || new URL(url).search);
  calls.push({ method, path, account: headers['Stripe-Account'], params, key: headers['Idempotency-Key'], auth: headers.Authorization });
  const ok = data => ({ ok: true, status: 200, json: async () => data });
  if (path === '/accounts' && method === 'POST') return ok({ id: 'acct_landlord' });
  if (path === '/account_links') return ok({ url: 'https://connect.stripe.com/setup/e/acct_landlord/abc' });
  if (path.startsWith('/payment_method_configurations')) return ok({ id: 'pmc_rent' });
  if (path.startsWith('/accounts/')) return ok({ id: 'acct_landlord' });
  if (path === '/checkout/sessions') { n++; return ok({ id: 'cs_' + n, url: 'https://checkout.stripe.com/c/pay/cs_' + n }); }
  if (path.startsWith('/payment_intents/')) return ok({ id: path.split('/')[2], latest_charge: { balance_transaction: { fee: 1445 } } });
  if (path === '/payouts') return ok({ id: 'po_1', arrival_date: Math.floor(Date.parse('2026-12-28T00:00:00Z') / 1000) });
  if (path === '/refunds') return ok({ id: 're_1' });
  if (path.startsWith('/subscriptions/')) return ok({ id: 'sub_1' });
  return { ok: false, status: 404, json: async () => ({ error: { message: 'No such route' } }) };
}
const last = p => [...calls].reverse().find(c => c.path === p);

let env, o, t, me;
const ev = async (type, object, account) => {
  const raw = JSON.stringify({ id: 'evt_' + (++n), type, account, created: Math.floor(Date.now() / 1000), data: { object } });
  return fetch(env.base + '/api/stripe/webhook', { method: 'POST', headers: { 'Stripe-Signature': env.app.deps.stripe.signEvent(raw), 'Content-Type': 'application/json' }, body: raw });
};
before(async () => {
  env = await start({ stripe: { secretKey: 'sk_test_rentwatch', webhookSecret: 'whsec_test', priceId: 'price_rentwatch', publicUrl: 'https://rentwatch.example', fetchImpl: fakeStripe } });
  o = await env.client().owner(); t = await env.client().tenant();
  onPlan(env, 'basic'); // Basic: the processing fee is the landlord's
  me = (await t.get('/api/state')).data.tenancy;
});
after(() => env.close());

test('Stripe form encoding nests objects and arrays the way Stripe expects', () => {
  assert.equal(decodeURIComponent(formEncode({ a: { b: { c: 1 } }, l: [{ q: 2 }], x: undefined })), 'a[b][c]=1&l[0][q]=2');
});

test('the landlord connects a Stripe account on Stripe\'s own pages; payments start once Stripe enables them', async () => {
  assert.equal((await t.post(`/api/tenancies/${me.id}/payments`, { amount: '100', method: 'card' }, { 'Idempotency-Key': 's0' })).status, 400, 'no payments before Stripe is set up');
  const r = await o.post('/api/settings/payments/stripe');
  assert.equal(r.status, 200); assert.match(r.data.url, /^https:\/\/connect\.stripe\.com\//);
  const acct = last('/accounts');
  assert.equal(acct.params.get('type'), 'express'); assert.equal(acct.params.get('country'), 'GB');
  assert.equal(acct.params.get('capabilities[bacs_debit_payments][requested]'), 'true');
  assert.equal(acct.auth, 'Bearer sk_test_rentwatch');
  assert.equal(last('/account_links').params.get('return_url'), 'https://rentwatch.example/app#settings?stripe=return');
  assert.equal((await ev('account.updated', { id: 'acct_landlord', charges_enabled: true, payouts_enabled: true, details_submitted: true, external_accounts: { data: [{ last4: '6789', bank_name: 'Barclays', routing_number: '200000' }] } }, 'acct_landlord')).status, 200);
  const s = (await o.get('/api/state')).data.settings.payments;
  assert.equal(s.stripe.status, 'active'); assert.equal(s.payout.last4, '6789');
  assert.equal((await t.get('/api/state')).data.tenancy.pay.enabled, true);
});

test('the landlord\'s payment configuration is saved to their Stripe account', async () => {
  const cfg = { bank: true, card: true, bacs: true, payoutInterval: 'manual', descriptor: 'patel homes rent', reminders: true, reminderDays: '3' };
  assert.equal((await o.put('/api/settings/payments', { ...cfg, descriptor: '!!' })).status, 400, 'statement text is checked');
  assert.equal((await o.put('/api/settings/payments', { ...cfg, payoutInterval: 'hourly' })).status, 400);
  assert.equal((await o.put('/api/settings/payments', cfg)).status, 200);
  const pmc = last('/payment_method_configurations');
  assert.equal(pmc.account, 'acct_landlord');
  assert.equal(pmc.params.get('bacs_debit[display_preference][preference]'), 'on');
  assert.equal(pmc.params.get('card[display_preference][preference]'), 'on');
  const acct = last('/accounts/acct_landlord');
  assert.equal(acct.params.get('settings[payouts][schedule][interval]'), 'manual');
  assert.equal(acct.params.get('settings[payments][statement_descriptor]'), 'PATEL HOMES RENT');
  const s = (await o.get('/api/state')).data.settings.payments;
  assert.equal(s.stripe.pmc, 'pmc_rent'); assert.deepEqual(s.methods, { bank: true, card: true, bacs: true });
});

test('rent: Stripe Checkout on the landlord\'s account; the signed event adds the receipt with Stripe\'s actual fee', async () => {
  const before = bal(await tenancyByAddress(o, '12 Hawthorn'));
  const r = await t.post(`/api/tenancies/${me.id}/payments`, { amount: '950', method: 'card' }, { 'Idempotency-Key': 's1' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.payment.checkout.url, /^https:\/\/checkout\.stripe\.com\//);
  const cs = last('/checkout/sessions');
  assert.equal(cs.account, 'acct_landlord', 'a direct charge on the landlord\'s own account');
  assert.equal(cs.params.get('line_items[0][price_data][unit_amount]'), '95000');
  assert.equal(cs.params.get('payment_method_types[0]'), 'card');
  assert.equal(cs.params.get('metadata[kind]'), 'rent');
  assert.equal(cs.key, 'rent-checkout:' + r.data.payment.id, 'Stripe\'s own idempotency key');
  const pid = r.data.payment.id;
  assert.equal(bal(await tenancyByAddress(o, '12 Hawthorn')), before, 'nothing changes on the return from Checkout alone');

  const bad = await fetch(env.base + '/api/stripe/webhook', { method: 'POST', headers: { 'Stripe-Signature': 't=1,v1=00' }, body: '{}' });
  assert.equal(bad.status, 400, 'unsigned events are refused');
  const obj = { id: 'cs_x', payment_status: 'paid', payment_intent: 'pi_rent1', metadata: { kind: 'rent', payment: pid } };
  assert.equal((await ev('checkout.session.completed', obj, 'acct_landlord')).status, 200);
  const hg = await tenancyByAddress(o, '12 Hawthorn');
  assert.equal(bal(hg), before - 95000);
  assert.ok(hg.receipts.some(x => x.paymentId === pid), 'a numbered receipt');
  const w = (await o.get('/api/wallet')).data.payments.find(p => p.id === pid);
  assert.equal(w.fee, 1445, 'Stripe\'s actual fee, not the estimate');
});

test('Direct Debit and pay by bank wait for Stripe to confirm the money', async () => {
  const r = await t.post(`/api/tenancies/${me.id}/payments`, { amount: '100', method: 'bacs' }, { 'Idempotency-Key': 's2' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(last('/checkout/sessions').params.get('payment_method_types[0]'), 'bacs_debit');
  const obj = { id: 'cs_b', payment_status: 'unpaid', payment_intent: 'pi_bacs', metadata: { kind: 'rent', payment: r.data.payment.id } };
  await ev('checkout.session.completed', obj, 'acct_landlord');
  const p = () => env.app.deps.db.get('SELECT status FROM payments WHERE id = ?', r.data.payment.id).status;
  assert.equal(p(), 'pending', 'still processing');
  await ev('checkout.session.async_payment_succeeded', { ...obj, payment_status: 'paid' }, 'acct_landlord');
  assert.equal(p(), 'succeeded');
});

test('a card dispute from Stripe takes the payment off the account; won, it comes back', async () => {
  const before = bal(await tenancyByAddress(o, '12 Hawthorn'));
  await ev('charge.dispute.created', { id: 'dp_1', payment_intent: 'pi_rent1', reason: 'fraudulent' }, 'acct_landlord');
  assert.equal(bal(await tenancyByAddress(o, '12 Hawthorn')), before + 95000);
  await ev('charge.dispute.closed', { id: 'dp_1', payment_intent: 'pi_rent1', status: 'won' }, 'acct_landlord');
  assert.equal(bal(await tenancyByAddress(o, '12 Hawthorn')), before);
});

test('withdrawals are Stripe payouts when the landlord chose to withdraw themselves; automatic payouts are recorded', async () => {
  advance(5 * 864e5); // the card payment has cleared
  const o2 = await env.client().owner();
  const w = (await o2.get('/api/wallet')).data;
  assert.ok(w.available > 0);
  const r = await o2.post('/api/wallet/withdrawals', { amount: '500' }, { 'Idempotency-Key': 'wd1' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const po = last('/payouts');
  assert.equal(po.account, 'acct_landlord'); assert.equal(po.params.get('amount'), '50000');
  assert.equal(r.data.withdrawal.arrives, '2026-12-28');
  await o2.put('/api/settings/payments', { bank: true, card: true, bacs: true, payoutInterval: 'daily', reminders: true, reminderDays: '3' });
  assert.equal((await o2.post('/api/wallet/withdrawals', { amount: '1' }, { 'Idempotency-Key': 'wd2' })).status, 409, 'automatic payouts: no manual withdrawals');
  await ev('payout.paid', { id: 'po_auto', amount: 12345, arrival_date: Math.floor(Date.now() / 1000) }, 'acct_landlord');
  assert.ok((await o2.get('/api/wallet')).data.withdrawals.some(x => x.amount === 12345 && x.by === 'Stripe (automatic payout)'));
  o = o2;
});

test('inventory bookings are paid to RentWatch through Stripe; cancelling before the day refunds through Stripe', async () => {
  onPlan(env, 'premium');
  const leah = await tenancyByAddress(o, 'Flat 2, 88');
  const day = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10);
  const r = await o.post(`/api/tenancies/${leah.id}/inventories/order`, { type: 'midterm', date: day, time: '10:00', method: 'card' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.result.checkout.url, /checkout\.stripe\.com/);
  const cs = last('/checkout/sessions');
  assert.equal(cs.account, undefined, 'paid to RentWatch\'s own account');
  assert.equal(cs.params.get('metadata[kind]'), 'inventory');
  let inv = (await tenancyByAddress(o, 'Flat 2, 88')).inventories.find(i => i.id === r.data.result.id);
  assert.equal(inv.order.status, 'awaiting_payment');
  await ev('checkout.session.completed', { id: 'cs_inv', payment_status: 'paid', payment_intent: 'pi_inv', metadata: { kind: 'inventory', tenancy: leah.id, inventory: inv.id } });
  inv = (await tenancyByAddress(o, 'Flat 2, 88')).inventories.find(i => i.id === inv.id);
  assert.equal(inv.order.status, 'paid'); assert.equal(inv.order.intent, 'pi_inv');
  assert.equal((await o.post(`/api/tenancies/${leah.id}/inventories/${inv.id}/cancel`, { reason: 'Tenant away' })).status, 200);
  const re = last('/refunds');
  assert.equal(re.params.get('payment_intent'), 'pi_inv'); assert.equal(re.params.get('amount'), String(inv.order.amount));
});

test('the subscription is a Stripe subscription; invoices drive access', async () => {
  onPlan(env, 'trial');
  const r = await o.post('/api/billing/checkout');
  assert.equal(r.status, 200); assert.match(r.data.url, /checkout\.stripe\.com/);
  const cs = last('/checkout/sessions');
  assert.equal(cs.params.get('mode'), 'subscription'); assert.equal(cs.params.get('line_items[0][price]'), 'price_rentwatch');
  const org = (await o.get('/api/state')).data.org.id;
  await ev('checkout.session.completed', { id: 'cs_sub', customer: 'cus_1', subscription: 'sub_1', metadata: { kind: 'subscription', org } });
  await ev('invoice.paid', { id: 'in_1', subscription: 'sub_1', customer: 'cus_1', amount_paid: 1500 });
  assert.equal((await o.get('/api/state')).data.org.billing.state, 'active');
  assert.equal((await o.post('/api/billing/cancel')).status, 200);
  assert.equal(last('/subscriptions/sub_1').params.get('cancel_at_period_end'), 'true');
});
