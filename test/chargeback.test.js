import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, tenancyByAddress } from './helpers.js';
import { bal, activeHolds, journey, DISPUTE_FEE } from '../src/shared/domain.js';

let env;
before(async () => { env = await start(); });
after(() => env.close());

const payCard = async (t, tid, pounds, key) => {
  const r = await t.post(`/api/tenancies/${tid}/payments`, { amount: pounds, method: 'card' }, { 'Idempotency-Key': key });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  await t.post(`/api/payments/${r.data.payment.id}/demo-complete`, { outcome: 'succeeded' });
  return r.data.payment.id;
};

test('a disputed card payment comes off the rent account and pauses reminders; won, it comes back', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const tid = (await t.get('/api/state')).data.tenancy.id;
  const start0 = bal(await tenancyByAddress(o, '12 Hawthorn'));
  const pid = await payCard(t, tid, '100', 'cb1');
  assert.equal(bal(await tenancyByAddress(o, '12 Hawthorn')), start0 - 10000);

  assert.equal((await t.post(`/api/payments/${pid}/demo-dispute`, { status: 'opened' })).status, 404, 'only the landlord (or the provider) can');
  const opened = await o.post(`/api/payments/${pid}/demo-dispute`, { status: 'opened' });
  assert.equal(opened.status, 200, JSON.stringify(opened.data));
  let hg = await tenancyByAddress(o, '12 Hawthorn');
  assert.equal(bal(hg), start0, 'the payment is taken off the account');
  const h = activeHolds(hg).find(x => x.type === 'chargeback');
  assert.ok(h, 'a hold pauses reminders'); assert.ok(journey(hg).paused);
  assert.equal((await o.post(`/api/tenancies/${tid}/recovery/reminder`)).status, 409, 'no reminders during a dispute');
  assert.equal((await t.get('/api/state')).data.tenancy.notices.slice(-1)[0].kind, 'dispute', 'the tenant is told');
  assert.equal((await o.post(`/api/payments/${pid}/demo-dispute`, { status: 'opened' })).data.duplicate, true, 'opening twice changes nothing');
  let w = (await o.get('/api/wallet')).data;
  assert.equal(w.payments.find(p => p.id === pid).state, 'disputed'); assert.equal(w.disputed, 10000);

  assert.equal((await o.post(`/api/payments/${pid}/demo-dispute`, { status: 'won' })).status, 200);
  hg = await tenancyByAddress(o, '12 Hawthorn');
  assert.equal(bal(hg), start0 - 10000, 'won: the payment counts again');
  assert.ok(!activeHolds(hg).some(x => x.type === 'chargeback'), 'the hold ends');
  w = (await o.get('/api/wallet')).data;
  assert.equal(w.payments.find(p => p.id === pid).dispute.status, 'won'); assert.equal(w.disputed, 0);
});

test('a lost dispute stays off the account, charges the fee, and money already withdrawn is owed back', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const tid = (await t.get('/api/state')).data.tenancy.id;
  const before = bal(await tenancyByAddress(o, '12 Hawthorn'));
  const pid = await payCard(t, tid, '50', 'cb2');
  await o.post(`/api/payments/${pid}/demo-dispute`, { status: 'opened' });
  assert.equal((await o.post(`/api/payments/${pid}/demo-dispute`, { status: 'lost' })).status, 200);
  const hg = await tenancyByAddress(o, '12 Hawthorn');
  assert.equal(bal(hg), before, 'lost: the payment stays off the account');
  assert.ok(!activeHolds(hg).some(x => x.type === 'chargeback'), 'recovery can carry on');
  let w = (await o.get('/api/wallet')).data;
  assert.equal(w.payments.find(p => p.id === pid).state, 'reversed'); assert.equal(w.disputeFees, DISPUTE_FEE);

  // Withdraw everything, then a payment that had already cleared is disputed: the landlord owes it back.
  if (w.available >= 100) assert.equal((await o.post('/api/wallet/withdrawals', { amount: (w.available / 100).toFixed(2) }, { 'Idempotency-Key': 'all' })).status, 200);
  const cleared = w.payments.find(p => p.method === 'card' && p.state === 'available' && !p.dispute);
  assert.ok(cleared, 'the seed has a cleared card payment');
  await o.post(`/api/payments/${cleared.id}/demo-dispute`, { status: 'opened' });
  w = (await o.get('/api/wallet')).data;
  assert.equal(w.available, 0); assert.equal(w.owed, cleared.net, 'what was withdrawn is owed back');
});

test('dispute events only count when signed by the provider, and only for card payments', async () => {
  const base = env.base;
  const raw = JSON.stringify({ id: 'evt_fake', type: 'dispute', payment: 'pay_x', status: 'opened' });
  const r = await fetch(base + '/api/payments/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'RentWatch-Signature': 't=1,v1=bad' }, body: raw });
  assert.equal(r.status, 400);
  const o = await env.client().owner();
  const bank = (await o.get('/api/wallet')).data.payments.find(p => p.method === 'bank');
  assert.equal((await o.post(`/api/payments/${bank.id}/demo-dispute`, { status: 'opened' })).status, 409, 'pay by bank cannot be charged back');
});

test('a payment confirmed by the provider cannot be corrected by hand', async () => {
  const o = await env.client().owner();
  const w = (await o.get('/api/wallet')).data;
  const p = w.payments.find(x => x.entryId && x.state !== 'reversed' && x.state !== 'disputed');
  const r = await o.post(`/api/tenancies/${p.tenancyId}/entries/${p.entryId}/reverse`, { reason: 'Testing' });
  assert.equal(r.status, 409);
});
