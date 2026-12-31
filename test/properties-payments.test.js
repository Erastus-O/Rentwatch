import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, tenancyByAddress, setClock, NOON } from './helpers.js';
import { splitAddress, suggestedPayment, maxPayment } from '../src/shared/domain.js';

let env;
let k = 0;
const pay = (c, path, body) => c.post(path, body, { 'Idempotency-Key': 'test-' + (++k) });
before(async () => { env = await start(); });
after(() => env.close());

const SETUP = unit => [
  { eng: true, type: true, single: true, monthly: true, auth: true },
  null, // property step, filled per test
  { name: 'Sam Lee', start: '2026-12-01', email: 'sam.lee@example.com' },
  { rent: '700', firstDue: '2026-12-01', ref: 'SL-' + unit, deposit: '800' },
  {},
  { channel: 'email', format: 'standard', sendInvite: false },
  { confirm: true, pay: true }, // the demo landlord is on Premium: they confirm the charge for the new tenancy (charge on activation)
];
async function setup(o, id, property) {
  const steps = SETUP(property.unit || 'house'); steps[1] = property;
  for (let i = 0; i < steps.length; i++) {
    const r = await o.put(`/api/tenancies/${id}/setup`, { step: i, data: steps[i] });
    if (r.status !== 200) return r;
  }
  return { status: 200 };
}

test('existing addresses are split into a building and a flat', () => {
  assert.deepEqual(splitAddress('Flat 4, 88 Kirkstall Road, Leeds'), { unit: 'Flat 4', building: '88 Kirkstall Road, Leeds' });
  assert.deepEqual(splitAddress('Room 3, 9 Burley Lodge Road, Leeds'), { unit: 'Room 3', building: '9 Burley Lodge Road, Leeds' });
  assert.deepEqual(splitAddress('12 Hawthorn Grove, Leeds'), { unit: '', building: '12 Hawthorn Grove, Leeds' });
});

test('flats in one building are grouped under one property', async () => {
  const o = await env.client().owner();
  const s = (await o.get('/api/state')).data;
  const kr = s.properties.find(p => p.address === '88 Kirkstall Road, Leeds');
  assert.equal(kr.kind, 'flats');
  assert.deepEqual(s.tenancies.filter(t => t.propertyId === kr.id).map(t => t.unit).sort(), ['Flat 2', 'Flat 4']);
  assert.ok(s.tenancies.every(t => t.propertyId), 'every tenancy has a property');
});

test('a tenant can only be added to a property that already exists', async () => {
  const o = await env.client().owner();
  const none = await o.post('/api/tenancies', {});
  assert.equal(none.status, 400); assert.match(none.data.error, /Add the property first/);
  assert.equal((await o.post('/api/tenancies', { propertyId: 'not-a-property' })).status, 400);
  // Setup's property step cannot create a property on the fly.
  const draft = await tenancyByAddress(o, '21 Otley');
  const r = await o.put(`/api/tenancies/${draft.id}/setup`, { step: 1, data: { propertyId: 'new', address: '7 Elsewhere Road, Leeds', postcode: 'LS6 1AB', kind: 'house' } });
  assert.equal(r.status, 400); assert.match(r.data.error, /Choose the property this tenant is joining/);
  assert.ok(!(await o.get('/api/state')).data.properties.some(p => p.address === '7 Elsewhere Road, Leeds'), 'no property was created');
});

test('a landlord adds a building, lets two flats in it, and cannot let the same flat twice', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  assert.equal((await o.post('/api/properties', { address: '3 Mill Yard, Leeds', postcode: 'nope', kind: 'flats' })).status, 400, 'postcode checked');
  assert.equal((await t.post('/api/properties', { address: '3 Mill Yard, Leeds', postcode: 'LS2 7AA', kind: 'flats' })).status, 404, 'tenants cannot add properties');
  const pid = (await o.post('/api/properties', { address: '3 Mill Yard, Leeds', postcode: 'ls27aa', kind: 'flats', authority: 'Leeds City Council' })).data.id;
  assert.equal((await o.post('/api/properties', { address: '3 Mill Yard, Leeds', postcode: 'LS2 7AA', kind: 'flats' })).status, 400, 'no duplicate property');
  const a = (await o.post('/api/tenancies', { propertyId: pid })).data.id;
  const noUnit = await setup(o, a, { propertyId: pid });
  assert.equal(noUnit.status, 400); assert.match(noUnit.data.error, /flat or room/);
  assert.equal((await setup(o, a, { propertyId: pid, unit: 'Flat 1' })).status, 200);
  const ta = (await o.get(`/api/tenancies/${a}`)).data;
  assert.equal(ta.address, 'Flat 1, 3 Mill Yard, Leeds'); assert.equal(ta.postcode, 'LS2 7AA'); assert.equal(ta.status, 'active');
  // The plan's 5 active tenancies are now used, so try the same flat on the existing draft (21 Otley Road).
  const draft = (await tenancyByAddress(o, '21 Otley'));
  const dup = await o.put(`/api/tenancies/${draft.id}/setup`, { step: 1, data: { propertyId: pid, unit: 'flat 1' } });
  assert.equal(dup.status, 400); assert.match(dup.data.error, /already an active tenancy for flat 1/i);
  // Renaming the building updates its homes and records it.
  assert.equal((await o.put(`/api/properties/${pid}`, { address: '3 Mill Yard, Holbeck, Leeds' })).status, 200);
  const after1 = (await o.get(`/api/tenancies/${a}`)).data;
  assert.equal(after1.address, 'Flat 1, 3 Mill Yard, Holbeck, Leeds');
  assert.ok(after1.audit.some(x => /Property details updated/.test(x.text)));
});

test('a tenant pays rent in RentWatch; the receipt is added once and the landlord sees it', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const hg = (await t.get('/api/state')).data.tenancy;
  assert.deepEqual(hg.pay, { enabled: true, methods: ['bank', 'card'] });
  assert.equal(suggestedPayment(hg), 285000); assert.equal(maxPayment(hg), 380000);
  const path = `/api/tenancies/${hg.id}/payments`;
  assert.equal((await pay(t, path, { amount: '3800.01', method: 'bank' })).status, 400, 'no more than owed plus a month');
  assert.equal((await pay(t, path, { amount: '0.50', method: 'bank' })).status, 400, 'at least £1');
  assert.equal((await pay(t, path, { amount: '950', method: 'cheque' })).status, 400, 'only offered methods');
  const p = (await pay(t, path, { amount: '950', method: 'bank' })).data.payment;
  assert.equal(p.status, 'pending');
  assert.equal((await pay(t, path, { amount: '10', method: 'card' })).status, 409, 'one checkout at a time');
  const r = await t.post(`/api/payments/${p.id}/demo-complete`, { outcome: 'succeeded' });
  assert.equal(r.data.status, 'succeeded');
  assert.equal((await t.post(`/api/payments/${p.id}/demo-complete`, { outcome: 'succeeded' })).data.duplicate, true, 'settled once');
  const after1 = (await tenancyByAddress(o, '12 Hawthorn'));
  const receipts = after1.entries.filter(e => e.src === 'Paid in RentWatch (pay by bank)');
  assert.equal(receipts.length, 1); assert.equal(receipts[0].p, -95000);
  assert.equal(after1.entries.reduce((a, e) => a + e.p, 0), 190000);
  assert.equal(after1.payments[0].status, 'succeeded');
  assert.ok(after1.audit.some(x => /Paid £950 in RentWatch by pay by bank/.test(x.text) && x.vis === 'shared'));
  // A declined payment changes nothing.
  const f = (await pay(t, path, { amount: '100', method: 'card' })).data.payment;
  assert.equal((await t.post(`/api/payments/${f.id}/demo-complete`, { outcome: 'failed' })).data.status, 'failed');
  assert.equal((await tenancyByAddress(o, '12 Hawthorn')).entries.reduce((a, e) => a + e.p, 0), 190000);
  // A tenant cannot pay into, or settle, someone else's tenancy.
  const flat4 = await tenancyByAddress(o, 'Flat 4');
  assert.equal((await pay(t, `/api/tenancies/${flat4.id}/payments`, { amount: '10', method: 'bank' })).status, 404);
  // Cancelling an open checkout frees the next one.
  const c = (await pay(t, path, { amount: '20', method: 'bank' })).data.payment;
  assert.equal((await t.post(`/api/payments/${c.id}/cancel`)).status, 200);
  assert.equal((await pay(t, path, { amount: '20', method: 'bank' })).status, 200);
});

test('the provider confirms payments with signed events; bad signatures and replays change nothing', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const hg = (await t.get('/api/state')).data.tenancy;
  // Clear any open checkout from the previous test.
  for (const x of hg.payments.filter(x => x.status === 'pending')) await t.post(`/api/payments/${x.id}/cancel`);
  const p = (await pay(t, `/api/tenancies/${hg.id}/payments`, { amount: '50', method: 'card' })).data.payment;
  const before = (await tenancyByAddress(o, '12 Hawthorn')).entries.reduce((a, e) => a + e.p, 0);
  const ev = { id: 'evt_pay_1', payment: p.id, outcome: 'succeeded' };
  const raw = JSON.stringify(ev), sig = env.app.deps.payments.sign(raw);
  const hook = (h, body = ev) => env.client().req('POST', '/api/payments/webhook', body, { 'rentwatch-signature': h });
  assert.equal((await hook('t=1,v1=bad')).status, 400);
  assert.equal((await hook(sig)).status, 200);
  assert.equal((await hook(sig)).data.duplicate, true, 'replayed event ignored');
  const after1 = (await tenancyByAddress(o, '12 Hawthorn')).entries.reduce((a, e) => a + e.p, 0);
  assert.equal(before - after1, 5000, 'exactly one £50 receipt');
});

test('switching payments off stops new payments; settings are validated and owner-only', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  assert.equal((await t.put('/api/settings/payments', { bank: true })).status, 404, 'tenants cannot change settings');
  assert.equal((await o.put('/api/settings/payments', { bank: false, card: false, reminders: true, reminderDays: 3, receipts: true })).status, 400);
  assert.equal((await o.put('/api/settings/payments', { bank: true, card: false, reminders: true, reminderDays: 3, receipts: true })).status, 200);
  assert.deepEqual((await t.get('/api/state')).data.tenancy.pay.methods, ['bank']);
  assert.equal((await o.put('/api/settings/business', { orgName: 'Patel Homes, Leeds', noticeAddress: '' })).status, 400, 'an address for notices is required');
  assert.equal((await o.put('/api/settings/business', { orgName: 'Patel Homes, Leeds', noticeAddress: '14 Park Row, Leeds', companyNumber: '123' })).status, 400, 'company number format');
  assert.equal((await o.put('/api/settings/business', { orgName: 'Patel Homes Ltd', noticeAddress: '14 Park Row, Leeds LS1 5HD', companyNumber: '01234567' })).status, 200);
  assert.equal((await o.get('/api/state')).data.org.name, 'Patel Homes Ltd');
  assert.equal((await o.post('/api/settings/payments/disconnect')).status, 200);
  const hg = (await t.get('/api/state')).data.tenancy;
  assert.equal(hg.pay.enabled, false);
  assert.equal((await pay(t, `/api/tenancies/${hg.id}/payments`, { amount: '10', method: 'bank' })).status, 400);
  assert.equal((await o.post('/api/settings/payments/connect', { holder: 'Patel Homes Ltd', sortCode: '12-34-5', account: '12345678' })).status, 400, 'sort code checked');
  assert.equal((await o.post('/api/settings/payments/connect', { holder: 'Patel Homes Ltd', sortCode: '12-34-56', account: '12345678' })).status, 200);
  const payout = (await o.get('/api/state')).data.settings.payments.payout;
  assert.equal(payout.last4, '5678'); assert.equal(payout.account, undefined, 'full account number never stored');
});

test('changing a password needs the current one and signs out other devices', async () => {
  const a = env.client(), b = env.client();
  await a.post('/api/auth/signup', { name: 'Kai Moss', email: 'kai@example.com', password: 'first-password-1', terms: true, privacy: true });
  for (const c of [a, b]) { const r = await c.post('/api/auth/signin', { email: 'kai@example.com', password: 'first-password-1' }); await c.post('/api/auth/mfa', { pending: r.data.pending, code: r.data.demo.code }); }
  assert.equal((await a.post('/api/account/password', { current: 'wrong-password', password: 'second-password-2', confirm: 'second-password-2' })).status, 400);
  assert.equal((await a.post('/api/account/password', { current: 'first-password-1', password: 'second-password-2', confirm: 'other' })).status, 400);
  assert.equal((await a.post('/api/account/password', { current: 'first-password-1', password: 'second-password-2', confirm: 'second-password-2' })).status, 200);
  assert.equal((await a.get('/api/state')).status, 200, 'this device stays signed in');
  assert.equal((await b.get('/api/state')).status, 401, 'other devices are signed out');
});

test('rent reminders go out once per due date, never while contact is paused', async () => {
  const { db, payments, repo } = env.app.deps;
  const f4 = db.get(`SELECT id FROM tenancies WHERE doc LIKE '%Flat 4, 88 Kirkstall%'`).id;
  repo.mutate(f4, t => { t.pause = { reason: 'protect', note: '', since: Date.now(), by: 'Sam Patel' }; });
  setClock(Date.parse('2026-12-29T12:00:00Z')); // 3 days before rent is due on 1 January
  try {
    payments.sendReminders(); payments.sendReminders();
    const rows = db.all(`SELECT recipient, dedupe_key FROM outbox WHERE kind = 'reminder'`);
    assert.equal(rows.filter(r => r.recipient === 'jordan.ellis@example.com').length, 1, 'one reminder, not two');
    assert.ok(!rows.some(r => r.recipient === '07700 900456'), 'no reminder while contact with Flat 4 is paused');
  } finally { setClock(NOON); }
});
