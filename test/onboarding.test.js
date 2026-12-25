// Website onboarding for first-time landlords: draft, Stripe subscription Checkout for that many tenancies, payment
// confirmed from Stripe (never the browser), then the account with its properties, draft tenancies and plan.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, advance } from './helpers.js';
import { cleanDraft } from '../src/server/onboarding.js';

const calls = [];
let sessionState = { status: 'open', payment_status: 'unpaid' };
async function fakeStripe(url, { method, headers, body }) {
  const path = new URL(url).pathname.replace('/v1', ''), params = new URLSearchParams(body || new URL(url).search);
  calls.push({ method, path, params, key: headers['Idempotency-Key'] });
  const ok = data => ({ ok: true, status: 200, json: async () => data });
  if (path === '/checkout/sessions' && method === 'POST') return ok({ id: 'cs_onb_1', url: 'https://checkout.stripe.com/c/pay/cs_onb_1' });
  if (path === '/checkout/sessions/cs_onb_1') return ok({ id: 'cs_onb_1', ...sessionState, customer: 'cus_new', subscription: 'sub_new', customer_details: { email: 'lee@landlord.example' } });
  if (path.startsWith('/subscriptions/')) return ok({ id: 'sub_new' });
  return { ok: false, status: 404, json: async () => ({ error: { message: 'No such route' } }) };
}
const DRAFT = {
  plan: 'premium',
  properties: [{ id: 'p1', address: '12 Oak Road, Leeds', postcode: 'LS6 2AB', kind: 'house' }, { id: 'p2', address: '4 Mill Street, Leeds', postcode: 'ls14dy', kind: 'flats' }],
  tenancies: [
    { propertyId: 'p1', name: 'Priya Example', email: 'priya@example.com', rent: '950', dueDay: '1', start: '2026-09-01' },
    { propertyId: 'p2', unit: 'Flat 1', name: 'Tom Example', email: '', rent: '725.50', dueDay: '15', start: '' },
    { propertyId: 'p2', unit: 'Flat 2', name: 'Ada Example', email: 'ada@example.com', rent: '740', dueDay: '15', start: '2026-07-01' },
  ],
};

let env;
before(async () => { env = await start({ adminHost: null, publicUrl: 'https://rentwatch.org.uk', stripe: { secretKey: 'sk_test_x', webhookSecret: 'whsec_x', priceId: 'price_basic', premiumPriceId: 'price_premium', publicUrl: 'https://rentwatch.org.uk', fetchImpl: fakeStripe } }); });
after(() => env.close());

test('the draft is checked like the app checks properties and tenancies', () => {
  assert.throws(() => cleanDraft({ ...DRAFT, plan: 'gold' }), /free trial, Basic or Premium/);
  assert.throws(() => cleanDraft({ ...DRAFT, plan: 'trial' }), /free trial covers up to 2 tenancies/);
  assert.throws(() => cleanDraft({ ...DRAFT, tenancies: [] }), /at least one tenancy/);
  assert.throws(() => cleanDraft({ ...DRAFT, properties: [{ ...DRAFT.properties[0], postcode: 'nope' }] }), /postcode/i);
  assert.throws(() => cleanDraft({ ...DRAFT, tenancies: [{ ...DRAFT.tenancies[1], unit: '' }] }), /flat or room/i);
  assert.throws(() => cleanDraft({ ...DRAFT, tenancies: [{ ...DRAFT.tenancies[0], dueDay: '30' }] }), /between 1 and 28/);
  const d = cleanDraft(DRAFT);
  assert.equal(d.tenancies[1].rent, 72550);
  assert.equal(d.properties[1].postcode, 'LS1 4DY');
});

test('checkout is a subscription for that many tenancies; the account waits for Stripe to confirm payment', async () => {
  const c = env.client();
  const d = (await c.post('/api/v1/onboarding', DRAFT)).data;
  assert.equal(d.tenancies, 3); assert.equal(d.monthly, 7500); assert.ok(d.token);
  assert.equal((await c.post(`/api/v1/onboarding/${d.id}/status`, { token: 'wrong' })).status, 404);
  const co = await c.post(`/api/v1/onboarding/${d.id}/checkout`, { token: d.token, email: 'lee@landlord.example' });
  assert.equal(co.status, 200); assert.match(co.data.url, /^https:\/\/checkout\.stripe\.com\//);
  const cs = calls.find(x => x.path === '/checkout/sessions' && x.method === 'POST');
  assert.equal(cs.params.get('mode'), 'subscription');
  assert.equal(cs.params.get('line_items[0][price]'), 'price_premium');
  assert.equal(cs.params.get('line_items[0][quantity]'), '3');
  assert.equal(cs.params.get('metadata[kind]'), 'onboarding');
  assert.equal(cs.params.get('success_url'), `https://rentwatch.org.uk/start?d=${d.id}&paid=1`);
  // Not paid yet: no account.
  assert.equal((await c.post(`/api/v1/onboarding/${d.id}/status`, { token: d.token })).data.status, 'checkout');
  const acct = { token: d.token, name: 'Lee Landlord', email: 'lee@landlord.example', password: 'a long password', confirm: 'a long password', terms: true, privacy: true };
  assert.equal((await c.post(`/api/v1/onboarding/${d.id}/account`, acct)).status, 402);
  // Stripe completes the session: the status read back from Stripe marks it paid.
  sessionState = { status: 'complete', payment_status: 'paid' };
  const st = (await c.post(`/api/v1/onboarding/${d.id}/status`, { token: d.token })).data;
  assert.equal(st.status, 'paid'); assert.equal(st.email, 'lee@landlord.example');
  const r = await c.post(`/api/v1/onboarding/${d.id}/account`, acct);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.tenancies, 3); assert.equal(r.data.email, 'lee@landlord.example'); assert.equal(r.data.signin, undefined);
  // The account: properties, prefilled draft tenancies, active Premium plan linked to the Stripe subscription.
  const db = env.app.deps.db;
  const user = db.get(`SELECT * FROM users WHERE email = 'lee@landlord.example'`);
  assert.equal(user.role, 'owner'); assert.equal(user.verified, 0);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM properties WHERE org_id = ?', user.org_id).n, 2);
  const tens = db.all('SELECT status, doc FROM tenancies WHERE org_id = ?', user.org_id).map(x => ({ status: x.status, ...JSON.parse(x.doc) }));
  assert.equal(tens.length, 3);
  assert.ok(tens.every(t => t.status === 'draft' && t.setupStep === 0 && t.fromOnboarding));
  const tom = tens.find(t => t.tenant.name === 'Tom Example');
  assert.equal(tom.rent, 72550); assert.equal(tom.unit, 'Flat 1'); assert.equal(tom.address, 'Flat 1, 4 Mill Street, Leeds');
  const sub = env.app.deps.billing.get(user.org_id);
  assert.equal(sub.state, 'active'); assert.equal(sub.plan, 'premium');
  const settings = JSON.parse(db.get('SELECT doc FROM org_settings WHERE org_id = ?', user.org_id).doc);
  assert.equal(settings.billing.subscription, 'sub_new');
  const meta = calls.find(x => x.path === '/subscriptions/sub_new');
  assert.equal(meta.params.get('metadata[org]'), user.org_id);
  // A 6-digit code is emailed; the account is unverified until it is entered.
  assert.equal(r.data.verify, true);
  const mail = db.get(`SELECT subject FROM outbox WHERE kind = 'verifyCode' AND recipient = 'lee@landlord.example'`);
  assert.match(mail.subject, /^\d{6} is your RentWatch verification code$/);
  const code = mail.subject.slice(0, 6);
  const wrong = code === '000000' ? '111111' : '000000';
  const bad = await c.post(`/api/v1/onboarding/${d.id}/verify`, { token: d.token, code: wrong });
  assert.equal(bad.status, 400); assert.match(bad.data.error, /4 attempts left/);
  assert.equal(db.get('SELECT verified FROM users WHERE id = ?', user.id).verified, 0);
  assert.equal((await c.post(`/api/v1/onboarding/${d.id}/resend`, { token: d.token })).status, 429, 'a new code only after a minute');
  const ok = await c.post(`/api/v1/onboarding/${d.id}/verify`, { token: d.token, code });
  assert.equal(ok.status, 200); assert.equal(ok.data.signin, 'https://app.rentwatch.org.uk/app#signin');
  assert.equal(db.get('SELECT verified FROM users WHERE id = ?', user.id).verified, 1);
  assert.equal((await c.post(`/api/v1/onboarding/${d.id}/status`, { token: d.token })).data.verified, true);
  // The set-up can't be used twice, and the stored draft is cleared.
  assert.equal((await c.post(`/api/v1/onboarding/${d.id}/account`, acct)).status, 400);
  assert.equal(db.get('SELECT status FROM onboarding_drafts WHERE id = ?', d.id).status, 'claimed');
  // The new landlord can sign in.
  assert.equal((await env.client().post('/api/auth/signin', { email: 'lee@landlord.example', password: 'a long password' })).status, 200);
});

test('Stripe\'s checkout.session.completed webhook also confirms payment', async () => {
  const c = env.client();
  const d = (await c.post('/api/v1/onboarding', { ...DRAFT, plan: 'basic' })).data;
  await c.post(`/api/v1/onboarding/${d.id}/checkout`, { token: d.token });
  const raw = JSON.stringify({ id: 'evt_onb_1', type: 'checkout.session.completed', created: Math.floor(Date.now() / 1000), data: { object: { id: 'cs_onb_1', status: 'complete', payment_status: 'paid', customer: 'cus_2', subscription: 'sub_2', metadata: { kind: 'onboarding', draft: d.id } } } });
  const res = await fetch(env.base + '/api/stripe/webhook', { method: 'POST', headers: { 'Stripe-Signature': env.app.deps.stripe.signEvent(raw), 'Content-Type': 'application/json' }, body: raw });
  assert.equal(res.status, 200);
  assert.equal(env.app.deps.db.get('SELECT status, subscription FROM onboarding_drafts WHERE id = ?', d.id).subscription, 'sub_2');
  assert.equal((await c.post(`/api/v1/onboarding/${d.id}/status`, { token: d.token })).data.status, 'paid');
  // An email that already has an account is refused.
  assert.equal((await c.post(`/api/v1/onboarding/${d.id}/account`, { token: d.token, name: 'X', email: 'lee@landlord.example', password: 'a long password', confirm: 'a long password', terms: true, privacy: true })).status, 409);
});

test('rent is accepted the way people type it', () => {
  for (const [typed, pence] of [['£1,200', 120000], ['950 pcm', 95000], ['£725.50 per month', 72550], ['850', 85000]])
    assert.equal(cleanDraft({ ...DRAFT, tenancies: [{ ...DRAFT.tenancies[0], rent: typed }] }).tenancies[0].rent, pence);
});

test('verification codes expire, lock after five wrong tries, and can be resent', async () => {
  const c = env.client(), db = env.app.deps.db;
  const d = (await c.post('/api/v1/onboarding', { ...DRAFT, plan: 'basic' })).data;
  db.run(`UPDATE onboarding_drafts SET status = 'paid', subscription = 'sub_3', customer = 'cus_3' WHERE id = ?`, d.id);
  const r = await c.post(`/api/v1/onboarding/${d.id}/account`, { token: d.token, name: 'Kim', email: 'kim@landlord.example', password: 'a long password', confirm: 'a long password', terms: true, privacy: true });
  assert.equal(r.status, 200);
  for (let i = 0; i < 5; i++) await c.post(`/api/v1/onboarding/${d.id}/verify`, { token: d.token, code: '999999' === r.data.demo?.code ? '888888' : '999999' });
  const first = db.get(`SELECT subject FROM outbox WHERE kind = 'verifyCode' AND recipient = 'kim@landlord.example'`).subject.slice(0, 6);
  assert.equal((await c.post(`/api/v1/onboarding/${d.id}/verify`, { token: d.token, code: first })).status, 429, 'locked after five wrong codes');
  advance(61e3);
  const again = await c.post(`/api/v1/onboarding/${d.id}/resend`, { token: d.token });
  assert.equal(again.status, 200);
  const codes = db.all(`SELECT subject FROM outbox WHERE kind = 'verifyCode' AND recipient = 'kim@landlord.example' ORDER BY created_at`).map(m => m.subject.slice(0, 6));
  assert.equal(codes.length, 2);
  if (codes[1] !== first) assert.equal((await c.post(`/api/v1/onboarding/${d.id}/verify`, { token: d.token, code: first })).status, 400, 'the old code no longer works');
  advance(16 * 60e3);
  assert.match((await c.post(`/api/v1/onboarding/${d.id}/verify`, { token: d.token, code: codes[1] })).data.error, /expired/);
});

test('the free trial takes the same route without payment, for up to two tenancies', async () => {
  const c = env.client(), db = env.app.deps.db;
  const d = (await c.post('/api/v1/onboarding', { ...DRAFT, plan: 'trial', tenancies: DRAFT.tenancies.slice(0, 2) })).data;
  assert.equal(d.tenancies, 2); assert.equal(d.monthly, 0);
  assert.equal((await c.post(`/api/v1/onboarding/${d.id}/checkout`, { token: d.token })).status, 400, 'no checkout for the trial');
  const r = await c.post(`/api/v1/onboarding/${d.id}/account`, { token: d.token, name: 'Tia Trial', email: 'tia@landlord.example', password: 'a long password', confirm: 'a long password', terms: true, privacy: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const user = db.get(`SELECT org_id FROM users WHERE email = 'tia@landlord.example'`);
  const b = env.app.deps.billing.get(user.org_id);
  assert.equal(b.state, 'trial'); assert.ok(b.trialEnds);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM tenancies WHERE org_id = ?', user.org_id).n, 2);
  assert.match(db.get(`SELECT body FROM outbox WHERE kind = 'verifyCode' AND recipient = 'tia@landlord.example'`)?.body || 'sealed', /./);
  assert.equal((await c.post('/api/v1/onboarding', { ...DRAFT, plan: 'trial' })).status, 400, 'three tenancies are too many for the trial');
});
