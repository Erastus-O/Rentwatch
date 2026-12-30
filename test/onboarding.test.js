// Website set-up for first-time landlords, in two phases (Founder, 29 Dec 2026). Phase 1: the landlord's details and the
// emailed code create the account (only once the code is right). Phase 2 (interim): properties and tenancies, a Stripe
// subscription Checkout for that many tenancies confirmed from Stripe (never the browser), attached to the account.
// Google sign-up is tested in test/google.test.js. Synthetic: Stripe is faked, nothing goes to the network.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, advance } from './helpers.js';
import { DEMO } from '../src/server/seed.js';
import { cleanDraft, EXISTS } from '../src/server/onboarding.js';
import { cleanLandlord, cleanPhone } from '../src/shared/signup.js';
import { REG_NOTICE, showRegNotice } from '../web/site/registration.js';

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
    { propertyId: 'p2', unit: 'Flat 1', name: 'Tom Example', email: 'tom@example.com', rent: '725.50', dueDay: '15', start: '' },
    { propertyId: 'p2', unit: 'Flat 2', name: 'Ada Example', email: 'ada@example.com', rent: '740', dueDay: '15', start: '2026-07-01' },
  ],
};


let env;
before(async () => { env = await start({ adminHost: null, publicUrl: 'https://rentwatch.org.uk', stripe: { secretKey: 'sk_test_x', webhookSecret: 'whsec_x', priceId: 'price_basic', premiumPriceId: 'price_premium', publicUrl: 'https://rentwatch.org.uk', fetchImpl: fakeStripe } }); });
after(() => env.close());

const PW = 'a long password';
const LANDLORD = { firstName: ' Lee ', lastName: 'Landlord', business: 'Lee Lets Ltd', email: 'Lee@Landlord.example', phone: '07700 900123', registration: ' PRS-123 456 ', password: PW, confirm: PW, adult: true, terms: true, privacy: true };
const codeFor = (email, nth = -1) => env.app.deps.db.all(`SELECT subject FROM outbox WHERE kind = 'verifyCode' AND recipient = ? ORDER BY created_at`, email).map(m => m.subject.slice(0, 6)).at(nth);
// The code sent for one set-up (two set-ups can share an email and a timestamp under the fixed test clock).
const codeForDraft = id => env.app.deps.db.all(`SELECT subject FROM outbox WHERE kind = 'verifyCode' AND dedupe_key LIKE ? ORDER BY created_at`, `verify-code:${id}:%`).map(m => m.subject.slice(0, 6)).at(-1);
// Phase 1 for a landlord: details, then the emailed code. Returns the set-up (id, token) and the new user.
async function account(c, over = {}) {
  const s = await c.post('/api/v1/onboarding/signup', { ...LANDLORD, ...over });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  const v = await c.post(`/api/v1/onboarding/${s.data.id}/verify`, { token: s.data.token, code: codeForDraft(s.data.id) });
  assert.equal(v.status, 200, JSON.stringify(v.data));
  return { id: s.data.id, token: s.data.token, user: env.app.deps.db.get('SELECT * FROM users WHERE email = ?', s.data.email) };
}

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

test('rent is accepted the way people type it', () => {
  for (const [typed, pence] of [['£1,200', 120000], ['950 pcm', 95000], ['£725.50 per month', 72550], ['850', 85000]])
    assert.equal(cleanDraft({ ...DRAFT, tenancies: [{ ...DRAFT.tenancies[0], rent: typed }] }).tenancies[0].rent, pence);
});

test('phase 1 details: names required and trimmed, optional fields, loose UK phone, free-text registration', () => {
  const l = cleanLandlord(LANDLORD);
  assert.equal(l.firstName, 'Lee'); assert.equal(l.name, 'Lee Landlord'); assert.equal(l.email, 'lee@landlord.example'); assert.equal(l.registration, 'PRS-123 456');
  const min = cleanLandlord({ ...LANDLORD, business: '', phone: '', registration: '' });
  assert.equal(min.business, ''); assert.equal(min.phone, ''); assert.equal(min.registration, '');
  assert.equal(cleanLandlord({ ...LANDLORD, registration: 'ABC', noRegistration: true }).registration, '', '"I don\u2019t have one yet" wins');
  assert.throws(() => cleanLandlord({ ...LANDLORD, firstName: '  ' }), /first name/);
  assert.throws(() => cleanLandlord({ ...LANDLORD, lastName: '' }), /last name/);
  assert.throws(() => cleanLandlord({ ...LANDLORD, email: 'nope' }), /valid email/);
  assert.throws(() => cleanLandlord({ ...LANDLORD, password: 'short', confirm: 'short' }), /10 characters/);
  assert.throws(() => cleanLandlord({ ...LANDLORD, confirm: 'different password' }), /different/);
  assert.throws(() => cleanLandlord({ ...LANDLORD, adult: false }), /18 or over/);
  assert.throws(() => cleanLandlord({ ...LANDLORD, terms: false }), /terms/);
  assert.throws(() => cleanLandlord({ ...LANDLORD, registration: 'x'.repeat(41) }), /at most 40/);
  for (const ok of ['07700 900123', '+44 7700 900123', '+447700900123', '0113 496 0123', '01632 960000']) assert.equal(cleanPhone(ok), ok);
  for (const no of ['12345', '+1 202 555 0100', '07700-900123x', '0770090012345', 'phone']) assert.throws(() => cleanPhone(no), /UK phone/, no);
  // Google sign-ups: the email comes from Google and the password is optional (but checked when given).
  assert.equal(cleanLandlord({ ...LANDLORD, email: '', password: '', confirm: '' }, { google: true }).password, '');
  assert.throws(() => cleanLandlord({ ...LANDLORD, password: 'short', confirm: 'short' }, { google: true }), /10 characters/);
});

test('the no-registration notice shows when the number is empty or "not yet" is ticked, never once a number is entered', () => {
  // Shown only when "I don't have a registration number yet" is ticked (Founder, 29 Dec 2026).
  assert.equal(showRegNotice({ registration: '' }), false);
  assert.equal(showRegNotice({ registration: '', noRegistration: true }), true);
  assert.equal(showRegNotice({ registration: 'ABC123', noRegistration: true }), true);
  assert.equal(showRegNotice({ registration: 'ABC123' }), false);
  // Legal's wording and the GOV.UK links (memo of 29 Dec 2026, section 4); no penalty or fee figures.
  assert.match(REG_NOTICE.label, /^Landlord registration number \(optional\)$/);
  const all = JSON.stringify(REG_NOTICE);
  for (const u of ['https://www.gov.uk/register-your-rental-property', 'https://www.gov.uk/guidance/register-your-rental-property-service-guidance-for-landlords', 'https://www.gov.uk/house-in-multiple-occupation-licence']) assert.ok(all.includes(u), u);
  assert.doesNotMatch(all, /£\s?\d|TODO-LEGAL/);
});

test('phase 1: the account is created only once the emailed code is right; wrong code; details stored and shown in Settings', async () => {
  const c = env.client(), db = env.app.deps.db;
  const users = db.get('SELECT COUNT(*) AS n FROM users').n;
  const s = await c.post('/api/v1/onboarding/signup', LANDLORD);
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.equal(s.data.email, 'lee@landlord.example'); assert.equal(s.data.verify, true);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM users').n, users, 'no account before the code');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM users WHERE email = ?', 'lee@landlord.example').n, 0);
  assert.equal((await c.post(`/api/v1/onboarding/${s.data.id}/setup`, { token: s.data.token, ...DRAFT })).status, 400, 'no phase 2 before the email is verified');
  const mail = db.get(`SELECT subject FROM outbox WHERE kind = 'verifyCode' AND recipient = 'lee@landlord.example'`);
  assert.match(mail.subject, /^\d{6} is your RentWatch verification code$/);
  const code = mail.subject.slice(0, 6), wrong = code === '000000' ? '111111' : '000000';
  const bad = await c.post(`/api/v1/onboarding/${s.data.id}/verify`, { token: s.data.token, code: wrong });
  assert.equal(bad.status, 400); assert.match(bad.data.error, /4 attempts left/);
  assert.equal((await c.post(`/api/v1/onboarding/${s.data.id}/verify`, { token: 'wrong', code })).status, 404);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM users').n, users, 'still no account');
  const ok = await c.post(`/api/v1/onboarding/${s.data.id}/verify`, { token: s.data.token, code });
  assert.equal(ok.status, 200); assert.equal(ok.data.account, true); assert.equal(ok.data.signin, 'https://app.rentwatch.org.uk/app#signin');
  const u = db.get('SELECT * FROM users WHERE email = ?', 'lee@landlord.example');
  assert.equal(u.role, 'owner'); assert.equal(u.verified, 1); assert.equal(u.name, 'Lee Landlord'); assert.equal(u.phone, '07700 900123');
  assert.ok(u.terms_version && u.privacy_ack_at); assert.equal(u.google_sub, null);
  const org = db.get('SELECT * FROM orgs WHERE id = ?', u.org_id);
  assert.equal(org.owner_id, u.id); assert.equal(org.name, 'Lee Lets Ltd'); assert.equal(org.business_name, 'Lee Lets Ltd'); assert.equal(org.prs_registration, 'PRS-123 456');
  assert.equal(env.app.deps.billing.get(u.org_id).state, 'trial', 'the account starts on the free trial until a plan is attached');
  assert.ok(db.get(`SELECT id FROM ops_audit WHERE action = 'user.signup' AND target = ?`, u.id), 'audited');
  // A repeat of the code is harmless; the set-up moves to phase 2.
  assert.equal((await c.post(`/api/v1/onboarding/${s.data.id}/verify`, { token: s.data.token, code })).status, 200);
  assert.equal(db.get('SELECT status FROM onboarding_drafts WHERE id = ?', s.data.id).status, 'account');
  // The landlord can sign in (authenticator step next), and Settings shows and edits the details.
  const app = env.client();
  const si = await app.post('/api/auth/signin', { email: 'lee@landlord.example', password: PW });
  assert.equal(si.status, 200); assert.equal(si.data.mfa, true);
  await app.post('/api/auth/mfa', { pending: si.data.pending, code: si.data.demo.code });
  const st = (await app.get('/api/state')).data;
  assert.equal(st.settings.profile.phone, '07700 900123'); assert.equal(st.settings.business.prsRegistration, 'PRS-123 456'); assert.equal(st.org.name, 'Lee Lets Ltd');
  assert.equal((await app.put('/api/settings/profile', { name: 'Lee Landlord', phone: '+44 7700 900999' })).status, 200);
  assert.equal((await app.put('/api/settings/profile', { name: 'Lee Landlord', phone: '12' })).status, 400);
  assert.equal((await app.put('/api/settings/business', { orgName: 'Lee Homes', noticeAddress: '1 Notice Street, Leeds LS1 1AA', prsRegistration: 'NEW-1' })).status, 200);
  const o2 = db.get('SELECT * FROM orgs WHERE id = ?', u.org_id);
  assert.equal(o2.prs_registration, 'NEW-1'); assert.equal(o2.business_name, 'Lee Homes'); assert.equal(db.get('SELECT phone FROM users WHERE id = ?', u.id).phone, '+44 7700 900999');
  const st2 = (await app.get('/api/state')).data;
  assert.equal(st2.settings.profile.phone, '+44 7700 900999'); assert.equal(st2.settings.business.prsRegistration, 'NEW-1');
});

test('phase 1: an email that already has an account creates nothing and offers sign-in', async () => {
  const c = env.client(), db = env.app.deps.db;
  const rows = db.get('SELECT COUNT(*) AS n FROM onboarding_drafts').n;
  const r = await c.post('/api/v1/onboarding/signup', { ...LANDLORD, email: DEMO.owner.email.toUpperCase() });
  assert.equal(r.status, 409); assert.equal(r.data.error, EXISTS);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM onboarding_drafts').n, rows);
  // If the email gets an account while the code is out, entering the code creates nothing.
  const s = await c.post('/api/v1/onboarding/signup', { ...LANDLORD, email: 'race@landlord.example' });
  const first = await account(env.client(), { email: 'race@landlord.example' });
  assert.ok(first.user);
  const v = await c.post(`/api/v1/onboarding/${s.data.id}/verify`, { token: s.data.token, code: codeForDraft(s.data.id) });
  assert.equal(v.status, 409);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM users WHERE email = ?', 'race@landlord.example').n, 1);
});

test('phase 1: optional fields left empty; the organisation takes the landlord\u2019s name', async () => {
  const { user } = await account(env.client(), { email: 'min@landlord.example', business: '', phone: '', registration: '', noRegistration: true });
  const org = env.app.deps.db.get('SELECT * FROM orgs WHERE id = ?', user.org_id);
  assert.equal(org.name, 'Lee Landlord'); assert.equal(org.business_name, null); assert.equal(org.prs_registration, null); assert.equal(user.phone, null);
  for (const [k, v, re] of [['phone', '123', /UK phone/], ['firstName', '', /first name/], ['adult', false, /18 or over/]])
    assert.match((await env.client().post('/api/v1/onboarding/signup', { ...LANDLORD, email: 'x@landlord.example', [k]: v })).data.error, re);
});

test('verification codes expire, lock after five wrong tries, and can be resent', async () => {
  const c = env.client(), db = env.app.deps.db;
  const r = await c.post('/api/v1/onboarding/signup', { ...LANDLORD, email: 'kim@landlord.example' });
  assert.equal(r.status, 200);
  const { id, token } = r.data;
  assert.equal((await c.post(`/api/v1/onboarding/${id}/resend`, { token })).status, 429, 'a new code only after a minute');
  const first = codeFor('kim@landlord.example', 0);
  const wrong = first === '999999' ? '888888' : '999999';
  for (let i = 0; i < 5; i++) await c.post(`/api/v1/onboarding/${id}/verify`, { token, code: wrong });
  assert.equal((await c.post(`/api/v1/onboarding/${id}/verify`, { token, code: first })).status, 429, 'locked after five wrong codes');
  advance(61e3);
  const again = await c.post(`/api/v1/onboarding/${id}/resend`, { token });
  assert.equal(again.status, 200); assert.equal(again.data.email, 'kim@landlord.example');
  const codes = db.all(`SELECT subject FROM outbox WHERE kind = 'verifyCode' AND recipient = 'kim@landlord.example' ORDER BY created_at`).map(m => m.subject.slice(0, 6));
  assert.equal(codes.length, 2);
  if (codes[1] !== first) assert.equal((await c.post(`/api/v1/onboarding/${id}/verify`, { token, code: first })).status, 400, 'the old code no longer works');
  advance(16 * 60e3);
  assert.match((await c.post(`/api/v1/onboarding/${id}/verify`, { token, code: codes[1] })).data.error, /expired/);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM users WHERE email = ?', 'kim@landlord.example').n, 0, 'no account without a right code');
  // A fresh code then works.
  advance(61e3);
  await c.post(`/api/v1/onboarding/${id}/resend`, { token });
  assert.equal((await c.post(`/api/v1/onboarding/${id}/verify`, { token, code: codeFor('kim@landlord.example') })).status, 200);
  assert.equal(db.get('SELECT verified FROM users WHERE email = ?', 'kim@landlord.example').verified, 1);
});

test('phase 2 (paid): properties and tenancies attached to the account once Stripe confirms payment', async () => {
  const c = env.client(), db = env.app.deps.db;
  const { id, token, user } = await account(c, { email: 'pay@landlord.example' });
  const d = (await c.post(`/api/v1/onboarding/${id}/setup`, { token, ...DRAFT })).data;
  assert.equal(d.tenancies, 3); assert.equal(d.monthly, 7500);
  assert.equal((await c.post(`/api/v1/onboarding/${id}/status`, { token: 'wrong' })).status, 404);
  const co = await c.post(`/api/v1/onboarding/${id}/checkout`, { token });
  assert.equal(co.status, 200); assert.match(co.data.url, /^https:\/\/checkout\.stripe\.com\//);
  const cs = calls.findLast(x => x.path === '/checkout/sessions' && x.method === 'POST');
  assert.equal(cs.params.get('mode'), 'subscription');
  assert.equal(cs.params.get('line_items[0][price]'), 'price_premium');
  assert.equal(cs.params.get('line_items[0][quantity]'), '3');
  assert.equal(cs.params.get('customer_email'), 'pay@landlord.example', 'the receipt goes to the account email');
  assert.equal(cs.params.get('success_url'), `https://rentwatch.org.uk/start?d=${id}&paid=1`);
  // Not paid yet: nothing attached, and finishing is refused.
  sessionState = { status: 'open', payment_status: 'unpaid' };
  assert.equal((await c.post(`/api/v1/onboarding/${id}/status`, { token })).data.status, 'checkout');
  assert.equal((await c.post(`/api/v1/onboarding/${id}/finish`, { token })).status, 402);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM properties WHERE org_id = ?', user.org_id).n, 0);
  // Stripe completes the session: read back from Stripe, marked paid and attached at once.
  sessionState = { status: 'complete', payment_status: 'paid' };
  const st = (await c.post(`/api/v1/onboarding/${id}/status`, { token })).data;
  assert.equal(st.status, 'claimed'); assert.equal(st.signin, 'https://app.rentwatch.org.uk/app#signin');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM properties WHERE org_id = ?', user.org_id).n, 2);
  const tens = db.all('SELECT status, doc FROM tenancies WHERE org_id = ?', user.org_id).map(x => ({ status: x.status, ...JSON.parse(x.doc) }));
  assert.equal(tens.length, 3);
  assert.ok(tens.every(t => t.status === 'draft' && t.setupStep === 0 && t.fromOnboarding));
  const tom = tens.find(t => t.tenant.name === 'Tom Example');
  assert.equal(tom.rent, 72550); assert.equal(tom.unit, 'Flat 1'); assert.equal(tom.address, 'Flat 1, 4 Mill Street, Leeds');
  const sub = env.app.deps.billing.get(user.org_id);
  assert.equal(sub.state, 'active'); assert.equal(sub.plan, 'premium');
  assert.equal(JSON.parse(db.get('SELECT doc FROM org_settings WHERE org_id = ?', user.org_id).doc).billing.subscription, 'sub_new');
  await new Promise(r => setTimeout(r, 20));
  assert.equal(calls.find(x => x.path === '/subscriptions/sub_new')?.params.get('metadata[org]'), user.org_id);
  // Once only: no second copy, and no changes after payment.
  assert.equal((await c.post(`/api/v1/onboarding/${id}/finish`, { token })).status, 200);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM tenancies WHERE org_id = ?', user.org_id).n, 3);
  assert.equal((await c.post(`/api/v1/onboarding/${id}/setup`, { token, ...DRAFT })).status, 400);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM users WHERE email = ?', 'pay@landlord.example').n, 1, 'no second account');
});

test('Stripe\u2019s checkout.session.completed webhook also confirms payment and attaches the set-up', async () => {
  const c = env.client(), db = env.app.deps.db;
  const { id, token, user } = await account(c, { email: 'hook@landlord.example' });
  await c.post(`/api/v1/onboarding/${id}/setup`, { token, ...DRAFT, plan: 'basic' });
  sessionState = { status: 'open', payment_status: 'unpaid' };
  await c.post(`/api/v1/onboarding/${id}/checkout`, { token });
  const raw = JSON.stringify({ id: 'evt_onb_1', type: 'checkout.session.completed', created: Math.floor(Date.now() / 1000), data: { object: { id: 'cs_onb_1', status: 'complete', payment_status: 'paid', customer: 'cus_2', subscription: 'sub_2', metadata: { kind: 'onboarding', draft: id } } } });
  const res = await fetch(env.base + '/api/stripe/webhook', { method: 'POST', headers: { 'Stripe-Signature': env.app.deps.stripe.signEvent(raw), 'Content-Type': 'application/json' }, body: raw });
  assert.equal(res.status, 200);
  const row = db.get('SELECT status, subscription FROM onboarding_drafts WHERE id = ?', id);
  assert.equal(row.subscription, 'sub_2'); assert.equal(row.status, 'claimed');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM tenancies WHERE org_id = ?', user.org_id).n, 3);
  assert.equal(env.app.deps.billing.get(user.org_id).plan, 'basic');
});

test('phase 2 (free trial): no payment, up to two tenancies, attached to the account', async () => {
  const c = env.client(), db = env.app.deps.db;
  const { id, token, user } = await account(c, { email: 'tia@landlord.example' });
  assert.equal((await c.post(`/api/v1/onboarding/${id}/finish`, { token })).status, 400, 'nothing to attach yet');
  assert.equal((await c.post(`/api/v1/onboarding/${id}/setup`, { token, ...DRAFT, plan: 'trial' })).status, 400, 'three tenancies are too many for the trial');
  const d = (await c.post(`/api/v1/onboarding/${id}/setup`, { token, ...DRAFT, plan: 'trial', tenancies: DRAFT.tenancies.slice(0, 2) })).data;
  assert.equal(d.tenancies, 2); assert.equal(d.monthly, 0);
  assert.equal((await c.post(`/api/v1/onboarding/${id}/checkout`, { token })).status, 400, 'no checkout for the trial');
  const f = await c.post(`/api/v1/onboarding/${id}/finish`, { token });
  assert.equal(f.status, 200); assert.equal(f.data.status, 'claimed');
  const b = env.app.deps.billing.get(user.org_id);
  assert.equal(b.state, 'trial'); assert.ok(b.trialEnds);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM tenancies WHERE org_id = ?', user.org_id).n, 2);
});

test('set-up records are deleted 30 days after they were last used, the account stays (privacy v0.5 s.8, 30 Dec 2026)', async () => {
  const c = env.client();
  const a = await account(c, { email: 'sweep@landlord.example' });
  const ob = env.app.deps.onboarding, db = env.app.deps.db;
  assert.equal(ob.sweep().deleted, 0, 'a fresh set-up is kept');
  assert.ok(db.get('SELECT id FROM onboarding_drafts WHERE id = ?', a.id));
  advance(31 * 864e5);
  assert.ok(ob.sweep().deleted >= 1);
  assert.equal(db.get('SELECT id FROM onboarding_drafts WHERE id = ?', a.id), undefined);
  assert.ok(db.get('SELECT id FROM users WHERE id = ?', a.user.id), 'the account made from it is not touched');
});
