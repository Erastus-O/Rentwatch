// Who pays Stripe's processing fee on rent (Founder approval A-0003, 30 Dec 2026): the landlord on the free trial and
// Basic; on Premium RentWatch covers it for Bacs Direct Debit and pay by bank only, never for cards. Checked on both
// rent paths: the direct charge on the landlord's account (src/server/payments.js, fee transferred back) and the
// Direct Debit / Pay now destination charge from the platform (src/server/collections.js, application fee).
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { start, onPlan } from './helpers.js';
import { PAY_FEES, payFee, rentFee, coversFee, FEE_COVER_METHODS, feeCovered } from '../src/shared/domain.js';
import { fakeAdapter, TERMS_VERSION, realAdapter } from '../src/server/collections.js';
import { codeAt, stepAt } from '../src/server/totp.js';
import { now } from '../src/shared/domain.js';

/* ---------- the fee calculation, per plan and method ---------- */
test('fee estimates: Bacs 1% + 20p capped at £4; card 1.5% + 20p; pay by bank 20p', () => {
  assert.deepEqual(PAY_FEES.bacs, { pct: 1, fixed: 20, cap: 400 });
  assert.equal(payFee('bacs', 95000), 400, '£950: the £4 cap');
  assert.equal(payFee('bacs', 38000), 400, '£380 reaches the cap exactly');
  assert.equal(payFee('bacs', 37900), 399, 'just under the cap');
  assert.equal(payFee('bacs', 500000), 400, 'large rents stay at £4');
  assert.equal(payFee('bacs', 100), 21, 'the 20p fixed part is the floor');
  assert.equal(payFee('card', 95000), 1445);
  assert.equal(payFee('card', 100), 22);
  assert.equal(payFee('bank', 95000), 20);
  assert.equal(payFee('bank', 100), 20);
  assert.equal(payFee('unknown', 10000), payFee('card', 10000), 'an unknown method is estimated as a card');
});

test('who pays: Basic and the trial pay every fee; Premium is covered on Bacs and pay by bank only', () => {
  assert.deepEqual(FEE_COVER_METHODS, ['bacs', 'bank']);
  const plans = { trial: feeCovered({ state: 'trial' }), basic: feeCovered({ state: 'active', plan: 'basic' }), premium: feeCovered({ state: 'active', plan: 'premium' }) };
  const want = { // £950: [fee, covered by RentWatch, landlord pays, landlord receives]
    trial: { card: [1445, 0, 1445, 93555], bacs: [400, 0, 400, 94600], bank: [20, 0, 20, 94980] },
    basic: { card: [1445, 0, 1445, 93555], bacs: [400, 0, 400, 94600], bank: [20, 0, 20, 94980] },
    premium: { card: [1445, 0, 1445, 93555], bacs: [400, 400, 0, 95000], bank: [20, 20, 0, 95000] },
  };
  for (const [plan, byMethod] of Object.entries(want)) for (const [method, [fee, covered, landlord, net]] of Object.entries(byMethod)) {
    assert.deepEqual(rentFee({ planCovers: plans[plan], method, amount: 95000 }), { fee, covered, landlord, net }, `${plan} ${method}`);
    assert.equal(coversFee(plans[plan], method), covered > 0);
  }
  assert.equal(feeCovered({ state: 'cancelled', plan: 'premium' }), false, 'an ended Premium covers nothing');
  assert.deepEqual(rentFee({ planCovers: true, method: 'card', amount: 95000, fee: 1500 }), { fee: 1500, covered: 0, landlord: 1500, net: 93500 }, "Stripe's actual fee replaces the estimate");
});

/* ---------- the direct-charge path: the fee comes back to the landlord only on Premium Bacs or pay by bank ---------- */
describe('direct charge on the landlord\'s account (payments.js)', () => {
  const calls = []; let n = 0;
  const FEES = { pi_card: 1445, pi_bacs: 400, pi_bank: 20 };
  async function fakeStripe(url, { method, headers, body }) {
    const path = new URL(url).pathname.replace('/v1', ''), params = new URLSearchParams(body || new URL(url).search);
    calls.push({ method, path, account: headers['Stripe-Account'], params, key: headers['Idempotency-Key'] });
    const ok = data => ({ ok: true, status: 200, json: async () => data });
    if (path === '/accounts' && method === 'POST') return ok({ id: 'acct_landlord' });
    if (path === '/account_links') return ok({ url: 'https://connect.stripe.com/setup/e/acct_landlord/abc' });
    if (path.startsWith('/payment_method_configurations')) return ok({ id: 'pmc_rent' });
    if (path.startsWith('/accounts/')) return ok({ id: 'acct_landlord' });
    if (path === '/checkout/sessions') { n++; return ok({ id: 'cs_' + n, url: 'https://checkout.stripe.com/c/pay/cs_' + n }); }
    if (path.startsWith('/payment_intents/')) { const id = path.split('/')[2]; return ok({ id, latest_charge: { balance_transaction: { fee: FEES[id.replace(/_\d+$/, '')] } } }); }
    if (path === '/transfers') return ok({ id: 'tr_' + (++n) });
    return { ok: false, status: 404, json: async () => ({ error: { message: 'No such route' } }) };
  }
  let env, t, me;
  before(async () => {
    env = await start({ stripe: { secretKey: 'sk_test_rentwatch', webhookSecret: 'whsec_test', priceId: 'price_rentwatch', premiumPriceId: 'price_premium', publicUrl: 'https://rentwatch.example', fetchImpl: fakeStripe } });
    t = await env.client().tenant();
    me = (await t.get('/api/state')).data.tenancy;
    // Connect the landlord's Stripe account (as Stripe's own pages would) and offer every method.
    const o = await env.client().owner();
    assert.equal((await o.post('/api/settings/payments/stripe')).status, 200);
    const raw = JSON.stringify({ id: 'evt_acct', type: 'account.updated', account: 'acct_landlord', created: Math.floor(Date.now() / 1000), data: { object: { id: 'acct_landlord', charges_enabled: true, payouts_enabled: true, details_submitted: true, external_accounts: { data: [{ last4: '6789', bank_name: 'Barclays', routing_number: '200000' }] } } } });
    assert.equal((await fetch(env.base + '/api/stripe/webhook', { method: 'POST', headers: { 'Stripe-Signature': env.app.deps.stripe.signEvent(raw), 'Content-Type': 'application/json' }, body: raw })).status, 200);
    assert.equal((await o.put('/api/settings/payments', { bank: true, card: true, bacs: true, payoutInterval: 'daily', reminders: true, reminderDays: '3' })).status, 200);
    assert.equal((await t.get('/api/state')).data.tenancy.pay.enabled, true);
  });
  after(() => env.close());

  let k = 0;
  async function pay(method) {
    const r = await t.post(`/api/tenancies/${me.id}/payments`, { amount: '950', method }, { 'Idempotency-Key': 'fee-' + (++k) });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const pid = r.data.payment.id, intent = `pi_${method}_${k}`;
    const raw = JSON.stringify({ id: 'evt_f' + k, type: 'checkout.session.completed', account: 'acct_landlord', created: Math.floor(Date.now() / 1000), data: { object: { id: 'cs_f' + k, payment_status: 'paid', payment_intent: intent, metadata: { kind: 'rent', payment: pid } } } });
    const res = await fetch(env.base + '/api/stripe/webhook', { method: 'POST', headers: { 'Stripe-Signature': env.app.deps.stripe.signEvent(raw), 'Content-Type': 'application/json' }, body: raw });
    assert.equal(res.status, 200);
    const o = await env.client().owner();
    return { pid, wallet: (await o.get('/api/wallet')).data.payments.find(p => p.id === pid), transfers: calls.filter(c => c.path === '/transfers' && c.params.get('metadata[payment]') === pid) };
  }

  test('Premium: a card payment carries the card fee; Bacs and pay by bank are transferred back in full', async () => {
    onPlan(env, 'premium');
    const card = await pay('card');
    assert.equal(card.transfers.length, 0, 'no fee transfer for a card payment');
    assert.deepEqual([card.wallet.fee, card.wallet.covered, card.wallet.net], [1445, 0, 95000 - 1445]);
    for (const [method, fee] of [['bacs', 400], ['bank', 20]]) {
      const p = await pay(method);
      assert.equal(p.transfers.length, 1, `one fee transfer for ${method}`);
      assert.equal(p.transfers[0].params.get('amount'), String(fee), "Stripe's actual fee");
      assert.equal(p.transfers[0].params.get('destination'), 'acct_landlord');
      assert.equal(p.transfers[0].key, 'fee-cover:' + p.pid, 'idempotent');
      assert.deepEqual([p.wallet.fee, p.wallet.covered, p.wallet.net], [0, fee, 95000]);
    }
    // The hourly retry never covers a card payment, even one marked covered before the fix.
    env.app.deps.db.run(`UPDATE payments SET fee_covered = 1, fee_transfer = NULL WHERE id = ?`, card.pid);
    const before = calls.filter(c => c.path === '/transfers').length;
    await env.app.deps.payments.retryFeeCovers();
    assert.equal(calls.filter(c => c.path === '/transfers' && c.params.get('metadata[payment]') === card.pid).length, 0);
    assert.equal(calls.filter(c => c.path === '/transfers').length, before);
  });

  test('Basic: the landlord pays the fee on every method; nothing is transferred', async () => {
    onPlan(env, 'basic');
    for (const [method, fee] of [['card', 1445], ['bacs', 400], ['bank', 20]]) {
      const p = await pay(method);
      assert.equal(p.transfers.length, 0, method);
      assert.deepEqual([p.wallet.fee, p.wallet.covered, p.wallet.net], [fee, 0, 95000 - fee], method);
    }
  });
});

/* ---------- the destination-charge path: the application fee passes Stripe's fee on ---------- */
describe('Direct Debit and Pay now destination charges (collections.js)', () => {
  let env, D, fake, owner, tenant, tid;
  const deliver = async raw => { D.collections.receive('platform', raw, fake.sign()); return D.collections.processInbox(); };
  const evt = (type, object) => JSON.stringify({ id: 'evt_' + Math.random().toString(36).slice(2), type, livemode: false, data: { object } });
  const freeObligation = () => D.collections.ensureObligations(tid).find(o => !D.db.get(`SELECT id FROM collection_attempts WHERE obligation_id = ? AND state IN ('succeeded','reserved','submitted','processing','unknown')`, o.id));
  async function staff(name, roles) {
    await D.ops.addStaff({ name, email: `${name.toLowerCase()}@staff.rentwatch.test`, password: 'correct horse battery', roles });
    const { token, enrol } = await D.ops.signIn(`${name.toLowerCase()}@staff.rentwatch.test`, 'correct horse battery');
    D.ops.confirmMfa(token, enrol ? codeAt(enrol.secret.replace(/ /g, ''), stepAt(now())) : '123456');
    return D.ops.session(token);
  }
  before(async () => {
    fake = fakeAdapter();
    env = await start({ collectionsAdapter: fake });
    D = env.app.deps;
    owner = D.db.get(`SELECT * FROM users WHERE role = 'owner' LIMIT 1`);
    tenant = D.db.get(`SELECT * FROM users WHERE role = 'tenant' AND tenancy_id IS NOT NULL LIMIT 1`);
    tid = tenant.tenancy_id;
    D.repo.mutate(tid, t => { t.rent = 95000; for (const period of ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08']) if (!t.entries.some(e => e.type === 'charge' && e.period === period)) { D.repo.addEntry(t, { type: 'charge', p: 95000, d: period + '-01', period, src: 'Test', ref: 'Rent ' + period }, 'Test'); t.rev++; } });
    await D.collections.onboard(owner);
    fake.completeAccount(D.collections.current(owner.org_id).stripe_account);
    await D.collections.refreshAccount(owner.org_id);
    const eng = await staff('Eli', ['engineering']), mgr = await staff('Mina', ['manager']);
    await D.ops.approve(mgr, D.ops.request(eng, 'switch_on', { key: 'rent_collection' }, 'Fee tests').id);
    await D.collections.startMandate(tenant, tid, { accept: TERMS_VERSION });
    const si = D.db.get(`SELECT setup_intent FROM mandates ORDER BY created_at DESC LIMIT 1`).setup_intent;
    fake.succeedSetup(si); await D.collections.confirmSetup(si);
  });
  after(() => env.close());

  // One scheduled Direct Debit collection to success; returns the attempt, the intent Stripe got and the statement row.
  async function directDebit() {
    const ob = freeObligation();
    const a = D.collections.reserve(tid, ob.id, 'scheduler');
    await D.collections.dispatch(a.id);
    await D.collections.dispatch(a.id); // a transport retry: same idempotency key, same request
    const row = D.db.get('SELECT * FROM collection_attempts WHERE id = ?', a.id);
    const intents = Object.values(fake.state.intents).filter(i => i.metadata.attempt_id === a.id);
    assert.equal(intents.length, 1, 'one financial submission');
    fake.settle(row.intent, 'succeeded');
    await deliver(evt('payment_intent.succeeded', { id: row.intent, metadata: { flow: 'rent', attempt_id: a.id } }));
    return { row: D.db.get('SELECT * FROM collection_attempts WHERE id = ?', a.id), pi: fake.state.intents[row.intent] };
  }
  async function payNow(method) {
    const ob = freeObligation();
    const r = await D.collections.payNow(tenant, tid, ob.id, method ? { method } : {});
    const row = D.db.get(`SELECT * FROM collection_attempts WHERE obligation_id = ? AND source = 'paynow' ORDER BY created_at DESC LIMIT 1`, ob.id);
    const pi = fake.state.intents[row.intent];
    fake.settle(row.intent, 'succeeded');
    await deliver(evt('payment_intent.succeeded', { id: row.intent, metadata: { flow: 'rent', attempt_id: row.id } }));
    return { r, row: D.db.get('SELECT * FROM collection_attempts WHERE id = ?', row.id), pi };
  }

  test('Basic: the Direct Debit application fee is the Bacs fee (£4 at £950); the landlord receives £946', async () => {
    onPlan(env, 'basic');
    const { row, pi } = await directDebit();
    assert.equal(row.state, 'succeeded');
    assert.equal(pi.application_fee_amount, 400, 'RentWatch nets zero: the fee Stripe charges the platform is passed on');
    assert.deepEqual([row.method, row.fee, row.app_fee, row.fee_covered], ['bacs', 400, 400, 0]);
    const st = D.collections.statement({ role: 'owner', org_id: owner.org_id }, tid);
    assert.equal(st.collected.length, 1);
    assert.deepEqual(st.collected[0], { amount: 95000, method: 'bacs', fee: 400, covered: 0, landlordFee: 400, net: 94600, t: st.collected[0].t });
    assert.equal(D.collections.statement(tenant, tid).collected, undefined, 'tenants never see fees');
    assert.equal(D.repo.load(tid).entries.find(e => e.sourceEvent === 'stripe:pi:' + pi.id).p, -95000, 'the tenant is credited the full rent');
  });

  test('Premium: Direct Debit has no application fee (RentWatch covers about £4); the landlord receives the full rent', async () => {
    onPlan(env, 'premium');
    const { row, pi } = await directDebit();
    assert.equal(pi.application_fee_amount, null);
    assert.deepEqual([row.method, row.fee, row.app_fee, row.fee_covered], ['bacs', 400, 0, 1]);
    const c = D.collections.statement({ role: 'owner', org_id: owner.org_id }, tid).collected.find(x => x.covered);
    assert.deepEqual([c.method, c.covered, c.landlordFee, c.net], ['bacs', 400, 0, 95000]);
  });

  test('Pay now: Premium card carries the card fee; Premium pay by bank is covered; Basic pays both', async () => {
    onPlan(env, 'premium');
    let p = await payNow();
    assert.deepEqual(p.pi.payment_method_types, ['card'], 'card by default');
    assert.equal(p.pi.application_fee_amount, 1445, 'Premium does not cover card fees');
    assert.deepEqual([p.row.method, p.row.app_fee, p.row.fee_covered, p.row.state], ['card', 1445, 0, 'succeeded']);
    p = await payNow('bank');
    assert.deepEqual(p.pi.payment_method_types, ['pay_by_bank']);
    assert.equal(p.pi.application_fee_amount, null);
    assert.deepEqual([p.row.method, p.row.app_fee, p.row.fee_covered], ['bank', 0, 1]);
    onPlan(env, 'basic');
    p = await payNow('bank');
    assert.equal(p.pi.application_fee_amount, 20);
    await assert.rejects(D.collections.payNow(tenant, tid, freeObligation().id, { method: 'bacs' }), /card or pay by bank/);
  });

  test('a payment whose application fee differs from the attempt is quarantined, not credited', async () => {
    onPlan(env, 'basic');
    const ob = freeObligation();
    const a = D.collections.reserve(tid, ob.id, 'scheduler');
    await D.collections.dispatch(a.id);
    const row = D.db.get('SELECT * FROM collection_attempts WHERE id = ?', a.id);
    fake.state.intents[row.intent].application_fee_amount = 0;
    fake.settle(row.intent, 'succeeded');
    await deliver(evt('payment_intent.succeeded', { id: row.intent, metadata: { flow: 'rent', attempt_id: a.id } }));
    assert.notEqual(D.db.get('SELECT state FROM collection_attempts WHERE id = ?', a.id).state, 'succeeded');
    assert.ok(D.db.get(`SELECT id FROM stripe_inbox WHERE state = 'quarantined' AND error = 'Payment does not match its attempt: application fee'`), 'quarantined for the fee');
  });

  test('the real adapter sends application_fee_amount, and omits it when RentWatch covers the fee', async () => {
    const sent = [];
    const stub = { enabled: true, call: async (m, p, params) => { sent.push({ p, params }); return { id: 'x' }; } };
    const ad = realAdapter(stub, { publicUrl: 'https://app.test' });
    await ad.createIntent({ amount: 95000, customer: 'cus', paymentMethod: 'pm', destination: 'acct', attempt: 'ca', applicationFee: 400 }, 'k1');
    await ad.createIntent({ amount: 95000, customer: 'cus', paymentMethod: 'pm', destination: 'acct', attempt: 'ca2', applicationFee: 0 }, 'k2');
    await ad.payNowSession({ amount: 95000, destination: 'acct', attempt: 'ca3', description: 'Rent', method: 'card', applicationFee: 1445 }, 'k3');
    assert.equal(sent[0].params.application_fee_amount, 400);
    assert.equal(sent[1].params.application_fee_amount, undefined);
    assert.equal(sent[2].params.payment_intent_data.application_fee_amount, 1445);
    assert.deepEqual(sent[2].params.payment_method_types, ['card']);
  });
});
