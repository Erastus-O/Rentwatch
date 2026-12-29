// The set-up's "Rent payments" step (Founder, 29 Dec 2026): the landlord's own Stripe Connect account for rent, set up on
// Stripe's hosted pages, after the subscription payment (after Review for the free trial). Shown only where rent
// collection runs (the operations switch rent_collection with a Stripe test key, or simulated on a demo server without
// Stripe). Synthetic: Stripe is faked, nothing goes to the network; every name and number is FICTIONAL.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';

const calls = [];
let account = { charges_enabled: false, payouts_enabled: false, details_submitted: false, requirements: { currently_due: ['individual.dob.day'] } };
async function fakeStripe(url, { method, headers, body }) {
  const path = new URL(url).pathname.replace('/v1', ''), params = new URLSearchParams(body || new URL(url).search);
  calls.push({ method, path, params, account: headers['Stripe-Account'] });
  const ok = data => ({ ok: true, status: 200, json: async () => data });
  if (path === '/accounts' && method === 'POST') return ok({ id: 'acct_onb_' + calls.filter(c => c.path === '/accounts').length });
  if (path === '/account_links') return ok({ url: 'https://connect.stripe.com/setup/e/' + params.get('account') });
  if (/^\/accounts\/acct_onb_\d+$/.test(path) && method === 'GET') return ok({ id: path.split('/')[2], ...account });
  if (path.startsWith('/payment_method_configurations')) return ok({ id: 'pmc_1' });
  if (path.startsWith('/accounts/')) return ok({ id: path.split('/')[2] });
  return { ok: false, status: 404, json: async () => ({ error: { message: 'No such route' } }) };
}
const STRIPE = { secretKey: 'sk_test_x', webhookSecret: 'whsec_x', priceId: 'price_basic', premiumPriceId: 'price_premium', publicUrl: 'https://rentwatch.org.uk', fetchImpl: fakeStripe };
const PW = 'a long password';
const LANDLORD = { firstName: 'Rae', lastName: 'Example', email: 'rae@landlord.example', password: PW, confirm: PW, adult: true, terms: true, privacy: true }; // FICTIONAL
const TRIAL = { plan: 'trial', properties: [{ id: 'p1', address: '9 Elm Row, York', postcode: 'YO1 7HH', kind: 'house' }], tenancies: [{ propertyId: 'p1', name: 'Kit Example', email: 'kit@example.com', rent: '800', dueDay: '1', start: '' }] };

let env, db;
before(async () => { env = await start({ adminHost: null, publicUrl: 'https://rentwatch.org.uk', stripe: STRIPE }); db = env.app.deps.db; });
after(() => env.close());
const rentCollection = (e, on) => e.app.deps.db.run('INSERT INTO ops_switches (key, enabled, reason, updated_by, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET enabled = excluded.enabled', 'rent_collection', on ? 1 : 0, 'test', 'test', Date.now());
const settingsOf = (e, orgId) => JSON.parse(e.app.deps.db.get('SELECT doc FROM org_settings WHERE org_id = ?', orgId).doc);
const audits = (e, orgId, action) => e.app.deps.db.all('SELECT * FROM ops_audit WHERE target = ? AND action = ?', orgId, action);

// Phase 1 (details and the emailed code), then the trial set-up finished: the account is complete.
async function landlord(e, email, { finish = true } = {}) {
  const c = e.client();
  const s = await c.post('/api/v1/onboarding/signup', { ...LANDLORD, email });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  const code = s.data.demo?.code || e.app.deps.db.all(`SELECT subject FROM outbox WHERE kind = 'verifyCode' AND dedupe_key LIKE ?`, `verify-code:${s.data.id}:%`).at(-1).subject.slice(0, 6);
  const v = await c.post(`/api/v1/onboarding/${s.data.id}/verify`, { token: s.data.token, code });
  assert.equal(v.status, 200, JSON.stringify(v.data));
  const { id, token } = s.data;
  if (finish) {
    assert.equal((await c.post(`/api/v1/onboarding/${id}/setup`, { token, ...TRIAL })).status, 200);
    const f = await c.post(`/api/v1/onboarding/${id}/finish`, { token });
    assert.equal(f.status, 200, JSON.stringify(f.data));
  }
  const user = e.app.deps.db.get('SELECT * FROM users WHERE email = ?', email);
  return { c, id, token, user, options: v.data.options, pay: (path = '', body = {}) => c.post(`/api/v1/onboarding/${id}/payments${path}`, { token, ...body }) };
}

test('the step is offered only where rent collection is switched on (production keeps it off)', async () => {
  rentCollection(env, false);
  const off = await landlord(env, 'off@landlord.example');
  assert.equal(off.options.rentPayments, false, 'switch off: the set-up page is told there is no step');
  assert.equal((await off.c.post(`/api/v1/onboarding/${off.id}/status`, { token: off.token })).data.options.rentPayments, false);
  for (const p of ['', '/connect', '/methods', '/skip', '/demo-connect']) assert.equal((await off.pay(p, { bank: true })).status, 404, `${p} answers 404 while off`);
  assert.equal(calls.filter(c => c.path === '/accounts').length, 0, 'no Stripe account created');
  rentCollection(env, true);
  const on = await landlord(env, 'on@landlord.example');
  assert.equal(on.options.rentPayments, true);
  const v = await on.pay();
  assert.equal(v.status, 200); assert.equal(v.data.state, 'none'); assert.equal(v.data.connected, false);
  assert.deepEqual(v.data.methods, { bank: true, card: true, bacs: false }, 'the same defaults as Settings');
  // Pausing the switch hides it again at once.
  rentCollection(env, false);
  assert.equal((await on.pay()).status, 404);
  rentCollection(env, true);
});

test('a live Stripe key never shows the step, even with the switch on', async () => {
  const e = await start({ adminHost: null, publicUrl: 'https://rentwatch.org.uk', paymentEnv: 'production', stripe: { ...STRIPE, secretKey: 'sk_live_x' } });
  try {
    rentCollection(e, true);
    const l = await landlord(e, 'live@landlord.example', { finish: false });
    assert.equal(l.options.rentPayments, false);
    assert.equal((await l.pay('/connect')).status, 404);
  } finally { e.close(); }
});

test('Set up with Stripe creates one Connect account, reuses it, and returns to /start', async () => {
  rentCollection(env, true);
  const l = await landlord(env, 'connect@landlord.example');
  const before = calls.filter(c => c.path === '/accounts' && c.method === 'POST').length;
  const a = await l.pay('/connect');
  assert.equal(a.status, 200, JSON.stringify(a.data));
  assert.match(a.data.url, /^https:\/\/connect\.stripe\.com\//);
  const link = calls.findLast(c => c.path === '/account_links');
  assert.equal(link.params.get('type'), 'account_onboarding');
  assert.equal(link.params.get('return_url'), `https://rentwatch.org.uk/start?d=${l.id}&connect=return`);
  assert.equal(link.params.get('refresh_url'), `https://rentwatch.org.uk/start?d=${l.id}&connect=refresh`);
  const acct = settingsOf(env, l.user.org_id).payments.stripe.account;
  assert.match(acct, /^acct_onb_/);
  const b = await l.pay('/connect');
  assert.equal(b.status, 200);
  assert.equal(calls.filter(c => c.path === '/accounts' && c.method === 'POST').length, before + 1, 'one account, reused');
  assert.equal(settingsOf(env, l.user.org_id).payments.stripe.account, acct);
  assert.equal(calls.findLast(c => c.path === '/account_links').params.get('account'), acct);
  const created = calls.findLast(c => c.path === '/accounts' && c.method === 'POST');
  assert.equal(created.params.get('email'), 'connect@landlord.example');
  assert.equal(audits(env, l.user.org_id, 'onboarding.rent_payments_started').length, 2);
  // Settings uses the same account.
  assert.equal((await l.c.post(`/api/v1/onboarding/${l.id}/payments`, { token: l.token })).data.state, 'pending');
});

test('back from Stripe: read back from Stripe; "needs more information", then Connected with the last digits only', async () => {
  rentCollection(env, true);
  const l = await landlord(env, 'return@landlord.example');
  await l.pay('/connect');
  account = { charges_enabled: false, payouts_enabled: false, details_submitted: true, requirements: { currently_due: ['individual.verification.document'] } };
  const more = await l.pay('', { refresh: true });
  assert.equal(more.data.state, 'more'); assert.equal(more.data.requirements, 1); assert.equal(more.data.connected, false);
  assert.equal((await l.pay('/connect')).data.url.startsWith('https://connect.stripe.com/'), true, 'Continue to Stripe again: a new onboarding link');
  account = { charges_enabled: true, payouts_enabled: true, details_submitted: true, requirements: { currently_due: [] },
    external_accounts: { data: [{ last4: '6789', routing_number: '108800', account_holder_name: 'Rae Example', bank_name: 'FICTIONAL BANK' }] } };
  const ok = await l.pay('', { refresh: true });
  assert.equal(ok.data.state, 'connected'); assert.equal(ok.data.connected, true); assert.equal(ok.data.last4, '6789');
  assert.ok(!JSON.stringify(ok.data).includes('108800'), 'no sort code in the answer');
  assert.equal(env.app.deps.settings.payConfig(l.user.org_id).enabled, true, 'tenants can pay');
  await l.pay('', { refresh: true });
  assert.equal(audits(env, l.user.org_id, 'onboarding.rent_payments_connected').length, 1, 'connected is audited once');
  assert.equal(db.get('SELECT pay_status FROM onboarding_drafts WHERE id = ?', l.id).pay_status, 'connected');
  account = { charges_enabled: false, payouts_enabled: false, details_submitted: false, requirements: { currently_due: ['individual.dob.day'] } };
});

test('payment methods: the same check as Settings (at least one on), saved to the account', async () => {
  rentCollection(env, true);
  const l = await landlord(env, 'methods@landlord.example');
  const none = await l.pay('/methods', { bank: false, card: false, bacs: false });
  assert.equal(none.status, 400); assert.match(none.data.error, /at least one payment method/);
  const r = await l.pay('/methods', { bank: true, card: false, bacs: true });
  assert.equal(r.status, 200);
  const p = settingsOf(env, l.user.org_id).payments;
  assert.deepEqual(p.methods, { bank: true, card: false, bacs: true });
  assert.equal(p.reminders.enabled, true, 'the rest of the configuration keeps its values');
  assert.equal(p.payoutSchedule.interval, 'daily');
});

test('Set up later: nothing connected, audited, and the set-up is already complete', async () => {
  rentCollection(env, true);
  const l = await landlord(env, 'later@landlord.example');
  assert.equal(db.get('SELECT status FROM onboarding_drafts WHERE id = ?', l.id).status, 'claimed', 'finished before the step');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM tenancies WHERE org_id = ?', l.user.org_id).n, 1);
  const s = await l.pay('/skip');
  assert.equal(s.status, 200); assert.equal(s.data.outcome, 'skipped'); assert.equal(s.data.connected, false);
  assert.equal(audits(env, l.user.org_id, 'onboarding.rent_payments_skipped').length, 1);
  assert.equal(settingsOf(env, l.user.org_id).payments?.stripe ?? null, null, 'no Stripe account');
  assert.equal(env.app.deps.settings.payConfig(l.user.org_id).enabled, false, 'the app shows its not-set-up prompts');
});

test('finishing without touching rent payments works (trial and the switch on)', async () => {
  rentCollection(env, true);
  const l = await landlord(env, 'nopay@landlord.example');
  assert.equal(db.get('SELECT status, pay_status FROM onboarding_drafts WHERE id = ?', l.id).status, 'claimed');
  assert.equal(db.get('SELECT pay_status FROM onboarding_drafts WHERE id = ?', l.id).pay_status, null);
  assert.equal(env.app.deps.billing.get(l.user.org_id).state, 'trial');
  const fin = await l.c.post(`/api/v1/onboarding/${l.id}/finish`, { token: l.token });
  assert.equal(fin.status, 200); assert.equal(fin.data.options.rentPayments, true);
});

test('only the set-up\u2019s own account can be connected: id and token must match', async () => {
  rentCollection(env, true);
  const a = await landlord(env, 'own-a@landlord.example'), b = await landlord(env, 'own-b@landlord.example');
  for (const p of ['', '/connect', '/skip', '/methods']) {
    assert.equal((await a.c.post(`/api/v1/onboarding/${a.id}/payments${p}`, { token: b.token, bank: true })).status, 404, `${p}: another set-up\u2019s token`);
    assert.equal((await a.c.post(`/api/v1/onboarding/${a.id}/payments${p}`, { token: 'nope', bank: true })).status, 404);
  }
  const r = await b.pay('/connect', { org: a.user.org_id, orgId: a.user.org_id });
  assert.equal(r.status, 200);
  assert.ok(settingsOf(env, b.user.org_id).payments.stripe.account, 'B\u2019s own organisation');
  assert.equal(settingsOf(env, a.user.org_id).payments?.stripe ?? null, null, 'A untouched');
  assert.equal((await b.pay('/demo-connect', { holder: 'X', sortCode: '000000', account: '00000000' })).status, 404, 'no simulated connect with Stripe configured');
});

test('the step needs the email verified first', async () => {
  rentCollection(env, true);
  const c = env.client();
  const s = await c.post('/api/v1/onboarding/signup', { ...LANDLORD, email: 'unverified@landlord.example' });
  assert.equal((await c.post(`/api/v1/onboarding/${s.data.id}/payments/connect`, { token: s.data.token })).status, 400);
});

test('demo server without Stripe: the step is simulated and only the last digits are kept', async () => {
  const e = await start({ adminHost: null });
  try {
    const l = await landlord(e, 'demo@landlord.example');
    assert.equal(l.options.rentPayments, true, 'simulated on a demo server');
    const v = await l.pay();
    assert.equal(v.data.demo, true); assert.equal(v.data.live, false);
    assert.equal((await l.pay('/connect')).status, 400, 'no Stripe link in the demo');
    assert.equal((await l.pay('/demo-connect', { holder: 'Rae Example', sortCode: '12-34-56', account: '1234' })).status, 400, 'account number checked');
    const r = await l.pay('/demo-connect', { holder: 'Rae Example', sortCode: '12-34-56', account: '87654321' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.connected, true); assert.equal(r.data.last4, '4321');
    const raw = e.app.deps.db.get('SELECT doc FROM org_settings WHERE org_id = ?', l.user.org_id).doc;
    assert.ok(!raw.includes('87654321') && !raw.includes('123456'), 'the full account number and sort code are not stored');
    assert.ok(!JSON.stringify(r.data).includes('87654321') && !JSON.stringify(r.data).includes('123456'));
    assert.equal(JSON.parse(raw).payments.payout.last4, '4321');
    assert.equal(audits(e, l.user.org_id, 'onboarding.rent_payments_connected').length, 1);
    const audit = JSON.stringify(e.app.deps.db.all('SELECT detail FROM ops_audit WHERE target = ?', l.user.org_id));
    assert.ok(!audit.includes('4321') && !audit.includes('87654321'), 'no bank details in the audit log');
  } finally { e.close(); }
});
