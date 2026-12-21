import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, advance, onPlan } from './helpers.js';
import { payFee } from '../src/shared/domain.js';

let env;
before(async () => { env = await start(); onPlan(env, 'basic'); });
after(() => env.close());

test('the wallet holds rent paid in RentWatch: it clears, then the landlord can withdraw it, once per request', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  assert.equal((await t.get('/api/wallet')).status, 404, 'tenants have no wallet view');
  let w = (await o.get('/api/wallet')).data;
  assert.ok(w.payments.length >= 3 && w.withdrawals.length >= 1);
  const cleared = w.payments.filter(p => p.state === 'available').reduce((a, p) => a + p.net, 0);
  assert.equal(w.available, cleared - w.withdrawn, 'available = cleared payments less withdrawals');
  for (const p of w.payments.filter(x => x.state !== 'failed')) assert.equal(p.fee + p.covered, payFee(p.method, p.amount), 'the fee is charged, or covered by RentWatch on Premium');

  // A new payment from the tenant appears as clearing and can't be withdrawn yet.
  const hg = (await t.get('/api/state')).data.tenancy;
  const pay = await t.post(`/api/tenancies/${hg.id}/payments`, { amount: '100', method: 'card' }, { 'Idempotency-Key': 'w1' });
  assert.equal(pay.status, 200);
  await t.post(`/api/payments/${pay.data.payment.id}/demo-complete`, { outcome: 'succeeded' });
  w = (await o.get('/api/wallet')).data;
  const mine = w.payments.find(p => p.id === pay.data.payment.id);
  assert.equal(mine.state, 'pending'); assert.equal(mine.net, 10000 - payFee('card', 10000));
  const avail = w.available, clearing = w.pending;
  assert.equal((await o.post('/api/wallet/withdrawals', { amount: (avail + 1) / 100 }, { 'Idempotency-Key': 'too-much' })).status, 409, 'not more than is available');
  assert.equal((await o.post('/api/wallet/withdrawals', { amount: '0.5' }, { 'Idempotency-Key': 'too-little' })).status, 400, 'at least £1');
  assert.equal((await t.post('/api/wallet/withdrawals', { amount: '1' }, { 'Idempotency-Key': 'tenant' })).status, 404, 'tenants cannot withdraw');

  const r1 = await o.post('/api/wallet/withdrawals', { amount: '100' }, { 'Idempotency-Key': 'wd-1' });
  assert.equal(r1.status, 200);
  const r2 = await o.post('/api/wallet/withdrawals', { amount: '100' }, { 'Idempotency-Key': 'wd-1' });
  assert.equal(r2.data.withdrawal.id, r1.data.withdrawal.id, 'a repeated request is one withdrawal');
  w = (await o.get('/api/wallet')).data;
  assert.equal(w.available, avail - 10000);
  assert.equal(w.withdrawals[0].status, 'on_its_way');

  // After clearing, the new payment is available too; after the arrival date the withdrawal shows as paid in.
  advance(5 * 864e5);
  const o2 = await env.client().owner();
  w = (await o2.get('/api/wallet')).data;
  assert.equal(w.payments.find(p => p.id === pay.data.payment.id).state, 'available');
  assert.equal(w.available, avail - 10000 + clearing, 'everything that was clearing is now available');
  assert.equal(w.withdrawals.find(x => x.id === r1.data.withdrawal.id).status, 'paid');
});
