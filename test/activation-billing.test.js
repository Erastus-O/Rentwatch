// Charge on activation (Founder decision, 31 Dec 2026): on Basic or Premium each tenancy that becomes active needs a
// paid seat on the subscription. Stripe is faked here with enough state to answer like it would: the subscription's
// applied quantity, pending updates (pending_if_incomplete), invoices and idempotent replays.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, advance } from './helpers.js';
import { now } from '../src/shared/domain.js';

const S = { quantity: 0, pending: null, pendingQ: null, outcome: 'paid', n: 0, charges: 0, byKey: {}, voided: [], invoices: {}, drop: false };
const calls = [];
const ok = data => ({ ok: true, status: 200, json: async () => data });
async function fakeStripe(url, { method, headers, body }) {
  const u = new URL(url), path = u.pathname.replace('/v1', ''), params = new URLSearchParams(method === 'GET' ? u.search : body || '');
  calls.push({ method, path, params, key: headers['Idempotency-Key'] });
  if (method === 'GET' && path === '/subscriptions/sub_seat') return ok({ id: 'sub_seat', customer: 'cus_seat', items: { data: [{ id: 'si_seat', quantity: S.quantity }] }, pending_update: S.pending, default_payment_method: { card: { last4: '4242' } } });
  if (method === 'POST' && path === '/subscriptions/sub_seat') {
    if (params.get('proration_behavior') !== 'always_invoice') { S.quantity = Number(params.get('items[0][quantity]')); return ok({ id: 'sub_seat' }); }
    const key = headers['Idempotency-Key'];
    if (S.byKey[key]) return S.byKey[key].ok ? ok(S.byKey[key].res) : S.byKey[key].res; // Stripe replays the first answer
    const q = Number(params.get('items[0][quantity]')), id = 'in_' + (++S.n), amount = 1162;
    let res;
    if (S.outcome === 'error') { res = { ok: false, status: 402, json: async () => ({ error: { message: 'Your card was declined.' } }) }; S.byKey[key] = { ok: false, res }; return res; }
    S.charges++;
    if (S.outcome === 'paid') { S.quantity = q; res = { id: 'sub_seat', pending_update: null, latest_invoice: { id, status: 'paid', amount_paid: amount, payment_intent: { status: 'succeeded' } } }; }
    else {
      S.pending = { expires_at: Math.floor(now() / 1000) + 23 * 3600 }; S.pendingQ = q;
      res = { id: 'sub_seat', pending_update: S.pending, latest_invoice: { id, status: 'open', amount_due: amount, hosted_invoice_url: 'https://invoice.stripe.com/i/' + id,
        payment_intent: S.outcome === 'action' ? { status: 'requires_action' } : { status: 'requires_payment_method', last_payment_error: { message: 'Your card has insufficient funds.' } } } };
    }
    S.byKey[key] = { ok: true, res };
    if (S.drop) { S.drop = false; throw new Error('connection reset'); } // charged, but the answer never arrived
    return ok(res);
  }
  if (method === 'GET' && path === '/invoices/upcoming') return ok({ lines: { data: [{ proration: true, amount: -3000 }, { proration: true, amount: 4162 }, { proration: false, amount: 9000 }] } });
  if (method === 'POST' && /^\/invoices\/[^/]+\/void$/.test(path)) { S.voided.push(path.split('/')[2]); S.pending = null; return ok({ status: 'void' }); }
  if (method === 'GET' && path.startsWith('/invoices/')) return ok({ id: path.split('/')[2], status: S.invoices[path.split('/')[2]] || 'open', amount_paid: 0 });
  if (path === '/checkout/sessions') return ok({ id: 'cs_1', url: 'https://checkout.stripe.com/c/pay/cs_1' });
  return { ok: false, status: 404, json: async () => ({ error: { message: 'No such route' } }) };
}
const seatCalls = () => calls.filter(c => c.method === 'POST' && c.path === '/subscriptions/sub_seat' && c.params.get('proration_behavior') === 'always_invoice');

let env, o, org, db, billing, evn = 0;
const active = () => db.get(`SELECT COUNT(*) AS n FROM tenancies WHERE org_id = ? AND status = 'active'`, org).n;
const ev = (type, object) => {
  const raw = JSON.stringify({ id: 'evt_seat_' + (++evn), type, created: Math.floor(now() / 1000), data: { object } });
  return fetch(env.base + '/api/stripe/webhook', { method: 'POST', headers: { 'Stripe-Signature': env.app.deps.stripe.signEvent(raw), 'Content-Type': 'application/json' }, body: raw });
};
// The demo landlord on Basic with a Stripe subscription whose quantity is their active tenancies.
function onBasic(extraSeats = 0) {
  billing.adopt(org, { plan: 'basic', customer: 'cus_seat', subscription: 'sub_seat', seats: active() + extraSeats });
  S.quantity = active() + extraSeats; S.pending = null; S.outcome = 'paid';
}
let k = 0;
async function draftAtConfirm(c = o) {
  const n = ++k;
  const pid = (await c.post('/api/properties', { address: `${n} Seat Row, Leeds`, postcode: 'LS6 1AA', kind: 'house', licensing: 'none' })).data.id;
  const id = (await c.post('/api/tenancies', { propertyId: pid })).data.id;
  const steps = [{ eng: true, type: true, single: true, monthly: true, auth: true }, { propertyId: pid }, { name: `Sam Seat ${n}`, start: '2026-12-18', email: `sam.seat${n}@example.com` },
    { rent: '800', firstDue: '2027-01-01', ref: 'SEAT' + n, deposit: '0' }, {}, { channel: 'email', format: 'standard' }];
  for (let i = 0; i < steps.length; i++) { const r = await c.put(`/api/tenancies/${id}/setup`, { step: i, data: steps[i] }); assert.equal(r.status, 200, `step ${i}: ${JSON.stringify(r.data)}`); }
  return id;
}
const confirm = (id, extra = {}, c = o) => c.put(`/api/tenancies/${id}/setup`, { step: 6, data: { confirm: true, ...extra } });
const status = async id => (await o.get(`/api/tenancies/${id}`)).data;

before(async () => {
  env = await start({ stripe: { secretKey: 'sk_test_rentwatch', webhookSecret: 'whsec_test', priceId: 'price_basic', premiumPriceId: 'price_premium', publicUrl: 'https://rentwatch.example', fetchImpl: fakeStripe } });
  ({ db, billing } = env.app.deps);
  o = await env.client().owner();
  org = (await o.get('/api/state')).data.org.id;
  onBasic();
});
after(() => env.close());

test('activating a tenancy on Basic charges the prorated amount now, for the right quantity, once, then starts it', async () => {
  onBasic();
  const id = await draftAtConfirm(), before = active();
  const refused = await confirm(id);
  assert.equal(refused.status, 402, 'never charged without the landlord confirming');
  assert.equal(refused.data.code, 'seat_required');
  assert.equal(seatCalls().length, 0);
  const q = (await o.get(`/api/tenancies/${id}/activation`)).data;
  assert.equal(q.charge, true); assert.equal(q.price, 1500); assert.equal(q.count, 1);
  assert.equal(q.today, 1162, 'the proration lines of Stripe\'s upcoming-invoice preview');
  assert.equal(q.about, false); assert.equal(q.card, '4242'); assert.equal(q.monthlyAfter, 1500 * (before + 1));
  const r = await confirm(id, { pay: true, prorationDate: q.prorationDate });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.result.activated); assert.equal(r.data.result.charged.amount, 1162);
  const [c] = seatCalls();
  assert.equal(c.params.get('items[0][id]'), 'si_seat');
  assert.equal(c.params.get('items[0][quantity]'), String(before + 1));
  assert.equal(c.params.get('payment_behavior'), 'pending_if_incomplete');
  assert.equal(c.params.get('proration_date'), String(q.prorationDate));
  assert.equal(c.key, `seat:${org}:${id}:0`);
  assert.equal((await status(id)).status, 'active');
  assert.equal(active(), before + 1);
  const b = (await o.get('/api/state')).data.org.billing;
  assert.equal(b.monthly, 1500 * (before + 1), 'Settings, Subscription shows the new monthly cost');
  const mail = db.get(`SELECT subject FROM outbox WHERE kind = 'owner-billing' AND tenancy_id = ?`, id);
  assert.equal(mail?.subject, 'Receipt: tenancy added to your plan');
  // Confirming again charges nothing.
  assert.equal((await confirm(id, { pay: true })).status, 400);
  assert.equal(seatCalls().length, 1);
});

test('a lost answer from Stripe is retried with the same key: one charge, one seat', async () => {
  onBasic();
  const id = await draftAtConfirm(), charges = S.charges;
  S.drop = true;
  const lost = await confirm(id, { pay: true });
  assert.equal(lost.status, 502);
  assert.equal((await status(id)).status, 'draft');
  assert.equal((await confirm(id, { pay: true })).status, 409, 'a second click while the first is in flight waits');
  advance(61e3);
  const r = await confirm(id, { pay: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(S.charges, charges + 1, 'Stripe charged once');
  // Stripe had applied the seat, so the retry reads it back and needs no second request.
  assert.equal(seatCalls().filter(c => c.key === `seat:${org}:${id}:0`).length, 1);
  assert.equal((await status(id)).status, 'active');
  // When the lost request left a pending change (bank confirmation), the retry repeats it with the same key and
  // Stripe answers with the same invoice.
  const id2 = await draftAtConfirm(), before = S.charges;
  S.outcome = 'action'; S.drop = true;
  assert.equal((await confirm(id2, { pay: true })).status, 502);
  advance(61e3);
  const again = await confirm(id2, { pay: true });
  assert.equal(again.data.result.awaiting, true);
  assert.equal(S.charges, before + 1);
  assert.deepEqual(seatCalls().slice(-2).map(c => c.key), [`seat:${org}:${id2}:0`, `seat:${org}:${id2}:0`]);
  S.pending = null; S.outcome = 'paid';
});

test('a seat paid whose activation then failed is used by the next confirmation, and the sync never credits it back', async () => {
  onBasic();
  const id = await draftAtConfirm(), n = active();
  assert.deepEqual(await billing.buySeat(org, id, { pay: true }), { ok: true, charged: { amount: 1162, invoice: 'in_' + S.n, card: '4242' } });
  assert.equal(S.quantity, n + 1);
  assert.equal((await o.get(`/api/tenancies/${id}/activation`)).data.charge, false);
  const synced = await billing.syncQuantity(org);
  assert.equal(synced.quantity, n + 1, 'the paid seat is held for the tenancy');
  assert.equal(S.quantity, n + 1);
  const charges = S.charges;
  const r = await confirm(id);
  assert.equal(r.status, 200); assert.ok(r.data.result.activated);
  assert.equal(S.charges, charges, 'no extra seat bought');
});

test('when the bank asks the landlord to confirm, the tenancy waits as awaiting payment and starts on invoice.paid', async () => {
  onBasic();
  const id = await draftAtConfirm(), n = active();
  S.outcome = 'action';
  const r = await confirm(id, { pay: true });
  assert.equal(r.status, 200);
  assert.equal(r.data.result.awaiting, true);
  assert.match(r.data.result.url, /^https:\/\/invoice\.stripe\.com\/i\/in_/);
  const t = await status(id);
  assert.equal(t.status, 'draft'); assert.equal(t.seat.state, 'awaiting'); assert.equal(t.seat.url, r.data.result.url);
  assert.equal(S.quantity, n, 'Stripe hasn\'t applied the new quantity');
  // Again: the same hosted invoice, no new charge. The sync leaves the pending change alone.
  const charges = S.charges;
  assert.equal((await confirm(id, { pay: true })).data.result.url, r.data.result.url);
  assert.equal(S.charges, charges);
  assert.match((await billing.syncQuantity(org)).skipped, /awaiting/);
  // The landlord completes the payment on Stripe's page; Stripe applies the quantity and tells us.
  const inv = r.data.result.url.split('/').pop();
  S.quantity = S.pendingQ; S.pending = null;
  assert.equal((await ev('invoice.paid', { id: inv, subscription: 'sub_seat', customer: 'cus_seat', amount_paid: 1162, billing_reason: 'subscription_update' })).status, 200);
  assert.equal((await status(id)).status, 'active');
  assert.equal(active(), n + 1);
  assert.ok(db.get(`SELECT id FROM outbox WHERE kind = 'owner-billing' AND tenancy_id = ?`, id), 'receipt sent');
  assert.equal((await status(id)).seat, null);
  // A replayed event changes nothing.
  assert.equal((await ev('invoice.paid', { id: inv, subscription: 'sub_seat', customer: 'cus_seat', amount_paid: 1162, billing_reason: 'subscription_update' })).status, 200);
  assert.equal(active(), n + 1);
});

test('one seat payment awaits the bank at a time; deleting its tenancy voids the invoice and frees the way', async () => {
  onBasic();
  const a = await draftAtConfirm(), b = await draftAtConfirm();
  S.outcome = 'action';
  const w = await confirm(a, { pay: true });
  assert.equal(w.data.result.awaiting, true);
  S.outcome = 'paid';
  const blocked = await confirm(b, { pay: true });
  assert.equal(blocked.status, 409); assert.match(blocked.data.error, /Another tenancy is awaiting payment/);
  assert.equal((await o.post('/api/billing/plan', { plan: 'premium' })).status, 409, 'no plan change over a pending seat');
  const rev = (await status(a)).rev;
  assert.equal((await o.req('DELETE', `/api/tenancies/${a}`, { rev, reason: 'mistake' }, { 'Idempotency-Key': 'del-seat-a' })).status, 200);
  assert.equal(S.voided.at(-1), w.data.result.url.split('/').pop());
  assert.equal((await confirm(b, { pay: true })).status, 200);
});

test('a declined card adds nothing: the tenancy stays in set-up, the invoice is voided, and the next try is a new attempt', async () => {
  onBasic();
  const id = await draftAtConfirm(), n = active(), voided = S.voided.length;
  S.outcome = 'declined';
  const r = await confirm(id, { pay: true });
  assert.equal(r.status, 402);
  assert.match(r.data.error, /insufficient funds.*Nothing was charged/);
  assert.equal((await status(id)).status, 'draft');
  assert.equal(S.voided.length, voided + 1); assert.equal(S.quantity, n);
  assert.equal((await billing.get(org)).state, 'active', 'the subscription is not put past due');
  // Stripe's own refusal (an error answer) is handled the same way.
  S.outcome = 'error';
  const e = await confirm(id, { pay: true });
  assert.equal(e.status, 402); assert.match(e.data.error, /declined/);
  S.outcome = 'paid';
  const ok2 = await confirm(id, { pay: true });
  assert.equal(ok2.status, 200);
  assert.deepEqual(seatCalls().slice(-3).map(c => c.key), [`seat:${org}:${id}:0`, `seat:${org}:${id}:1`, `seat:${org}:${id}:2`]);
  assert.equal((await status(id)).status, 'active');
});

test('a failed prorated invoice for a seat does not put the subscription past due', async () => {
  onBasic();
  assert.equal((await ev('invoice.payment_failed', { id: 'in_x', subscription: 'sub_seat', customer: 'cus_seat', amount_due: 1162, billing_reason: 'subscription_update' })).status, 200);
  assert.equal(billing.get(org).state, 'active');
});

test('tenancies paid for in the website Checkout are confirmed without another charge', async () => {
  onBasic(2); // Checkout paid for two tenancies not yet confirmed in the app
  const a = await draftAtConfirm(), b = await draftAtConfirm(), c = await draftAtConfirm(), charges = S.charges;
  assert.equal((await o.get(`/api/tenancies/${a}/activation`)).data.charge, false);
  assert.ok((await confirm(a)).data.result.activated);
  assert.ok((await confirm(b)).data.result.activated);
  assert.equal(S.charges, charges);
  assert.equal((await confirm(c)).status, 402, 'the third needs its own seat');
});

test('ending a tenancy lowers the quantity with create_prorations (a credit on the next invoice); the daily sync catches drift', async () => {
  onBasic();
  const n = active(), victim = db.get(`SELECT id FROM tenancies WHERE org_id = ? AND status = 'active' LIMIT 1`, org).id;
  db.run(`UPDATE tenancies SET status = 'returned' WHERE id = ?`, victim);
  const out = await billing.syncAllQuantities();
  assert.equal(out.find(x => x.org === org).quantity, n - 1);
  const c = calls.filter(x => x.method === 'POST' && x.path === '/subscriptions/sub_seat').pop();
  assert.equal(c.params.get('proration_behavior'), 'create_prorations');
  assert.equal(c.params.get('items[0][quantity]'), String(n - 1));
  assert.equal(S.quantity, n - 1);
  // Drift the other way (a tenancy started outside the seat check): raised to match, billed on the next invoice.
  S.quantity = n - 3;
  await billing.syncAllQuantities();
  assert.equal(S.quantity, n - 1);
  assert.equal((await billing.syncQuantity(org)).unchanged, true);
});

test('the free trial refuses a third active tenancy with the existing choose-a-plan message, and charges nothing', async () => {
  const id = await draftAtConfirm();
  db.run(`UPDATE subscriptions SET state = 'trial', plan = NULL, trial_ends = ? WHERE org_id = ?`, '2027-01-01', org);
  const charges = S.charges;
  assert.equal((await o.get(`/api/tenancies/${id}/activation`)).data.charge, false);
  const r = await confirm(id, { pay: true });
  assert.equal(r.status, 400); assert.match(r.data.error, /free trial covers up to 2 active tenancies\. Choose Basic or Premium/);
  assert.equal(S.charges, charges);
  // A plan checkout still waiting for Stripe can't start tenancies either.
  db.run(`UPDATE subscriptions SET state = 'pending', plan = 'basic' WHERE org_id = ?`, org);
  assert.equal((await confirm(id, { pay: true })).status, 402);
  onBasic();
});

test('demo server (no Stripe): the charge is simulated, including bank confirmation', async () => {
  const d = await start();
  try {
    const c = await d.client().owner(), ddb = d.app.deps.db;
    const id = await draftAtConfirm(c);
    assert.equal((await confirm(id, {}, c)).status, 402);
    const q = (await c.get(`/api/tenancies/${id}/activation`)).data;
    assert.equal(q.charge, true); assert.equal(q.card, '4242'); assert.equal(q.price, 2500, 'the demo landlord is on Premium');
    assert.ok(q.today > 0 && q.today <= 2500);
    const invoices = (await c.get('/api/state')).data.org.billing.invoices.length;
    const r = await confirm(id, { pay: true }, c);
    assert.ok(r.data.result.activated); assert.equal(r.data.result.charged.amount, q.today);
    const b = (await c.get('/api/state')).data.org.billing;
    assert.equal(b.invoices.length, invoices + 1); assert.equal(b.invoices.at(-1).amt, q.today);
    // Bank confirmation, simulated.
    const id2 = await draftAtConfirm(c);
    const w = await confirm(id2, { pay: true, simulate: 'action' }, c);
    assert.equal(w.data.result.awaiting, true);
    assert.equal((await c.get(`/api/tenancies/${id2}`)).data.seat.state, 'awaiting');
    assert.equal((await c.post(`/api/tenancies/${id2}/activation/demo-paid`)).data.status, 'active');
    assert.ok(ddb.get(`SELECT id FROM outbox WHERE kind = 'owner-billing' AND tenancy_id = ?`, id2));
    const id3 = await draftAtConfirm(c);
    assert.equal((await confirm(id3, { pay: true, simulate: 'declined' }, c)).status, 402);
    assert.equal((await c.get(`/api/tenancies/${id3}`)).data.status, 'draft');
  } finally { d.close(); }
});
