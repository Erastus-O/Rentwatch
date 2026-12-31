import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, tenancyByAddress, onPlan } from './helpers.js';
import { PLANS, planCost, planOf, tenancyLimit, isPremium, feeCovered, PRICE, PREMIUM_PRICE, TRIAL_LIMIT, payFee } from '../src/shared/domain.js';

let env, o, tn;
before(async () => { env = await start(); o = await env.client().owner(); tn = await env.client().tenant(); });
after(() => env.close());

test('plans: trial up to two tenancies; Basic and Premium per tenancy; Premium covers the processing fee on Direct Debit and pay by bank', () => {
  assert.equal(planOf({ state: 'trial' }), 'trial');
  assert.equal(tenancyLimit({ state: 'trial' }), TRIAL_LIMIT);
  assert.equal(tenancyLimit({ state: 'active', plan: 'basic' }), null, 'paid plans are per tenancy, no cap');
  assert.equal(planCost('basic', 3), 3 * PRICE);
  assert.equal(planCost('premium', 0), PREMIUM_PRICE, 'at least one tenancy');
  assert.ok(PLANS.premium.price > PLANS.basic.price);
  assert.equal(feeCovered({ state: 'trial' }), false);
  assert.equal(feeCovered({ state: 'active', plan: 'basic' }), false);
  assert.equal(feeCovered({ state: 'active', plan: 'premium' }), true);
  assert.equal(isPremium({ state: 'cancelled', plan: 'premium' }), false, 'an ended subscription loses Premium');
});

test('Premium: listings, inventories and repairs; Basic and the trial get a clear refusal', async () => {
  const t = await tenancyByAddress(o, '12 Hawthorn');
  onPlan(env, 'basic');
  const l = await o.post('/api/listings', { title: 'Test flat' });
  assert.equal(l.status, 402); assert.match(l.data.error, /Premium/);
  assert.equal((await o.post(`/api/tenancies/${t.id}/repairs`, {})).status, 402);
  assert.equal((await o.post(`/api/tenancies/${t.id}/inventories/order`, {})).status, 402);
  // Tenants can still report repairs on any plan; the landlord can reply.
  assert.equal((await tn.post(`/api/tenancies/${t.id}/tenant/repairs`, { cat: 'other', problem: 'The front gate latch is broken.' })).status, 200);
  onPlan(env, 'premium');
  assert.equal((await o.post('/api/listings', { title: 'Test flat' })).status, 200);
});

test('rent paid on Premium by bank reaches the landlord in full; a card fee, and every fee on Basic, comes off (A-0003)', async () => {
  const pay = async method => {
    const r = await tn.post(`/api/tenancies/${(await tn.get('/api/state')).data.tenancy.id}/payments`, { amount: '100.00', method }, { 'Idempotency-Key': 'p-' + Math.random() });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const id = r.data.result?.id || r.data.id || r.data.payment?.id;
    await tn.post(`/api/payments/${id}/demo-complete`, { outcome: 'succeeded' });
    return (await o.get('/api/wallet')).data.payments.find(p => p.id === id);
  };
  onPlan(env, 'premium');
  const premBank = await pay('bank');
  assert.equal(premBank.fee, 0); assert.equal(premBank.covered, payFee('bank', 10000)); assert.equal(premBank.net, 10000);
  const premCard = await pay('card');
  assert.equal(premCard.fee, payFee('card', 10000), 'Premium does not cover card fees'); assert.equal(premCard.covered, 0); assert.equal(premCard.net, 10000 - payFee('card', 10000));
  onPlan(env, 'basic');
  for (const method of ['card', 'bank']) {
    const basic = await pay(method);
    assert.equal(basic.fee, payFee(method, 10000)); assert.equal(basic.covered, 0); assert.equal(basic.net, 10000 - payFee(method, 10000));
  }
});

test('subscribing picks a plan; switching plans takes effect; the trial covers two tenancies', async () => {
  onPlan(env, 'trial');
  assert.equal((await o.post('/api/billing/checkout', { plan: 'gold' })).status, 400);
  assert.equal((await o.post('/api/billing/checkout', { plan: 'premium' })).status, 200);
  assert.equal((await o.get('/api/state')).data.org.billing.pendingPlan, 'premium');
  env.app.deps.billing.simulate((await o.get('/api/state')).data.org.id, 'paid');
  let b = (await o.get('/api/state')).data.org.billing;
  assert.equal(b.state, 'active'); assert.equal(b.plan, 'premium');
  assert.equal(b.invoices.at(-1).amt, planCost('premium', b.active), 'invoiced per active tenancy');
  assert.equal((await o.post('/api/billing/plan', { plan: 'basic' })).status, 200);
  b = (await o.get('/api/state')).data.org.billing;
  assert.equal(b.plan, 'basic'); assert.equal(b.monthly, planCost('basic', b.active));
  // Back on the trial with more than two active tenancies: no more can be added.
  onPlan(env, 'trial');
  const st = (await o.get('/api/state')).data;
  assert.equal(st.org.limit, 2);
  const prop = st.properties[0];
  const add = await o.post('/api/tenancies', { propertyId: prop.id });
  assert.equal(add.status, 400); assert.match(add.data.error, /free trial covers up to 2/);
});
