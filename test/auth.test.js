import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { DEMO } from '../src/server/seed.js';

let env;
before(async () => { env = await start(); });
after(() => env.close());

test('sign-in errors are generic and owners need a second factor', async () => {
  const c = env.client();
  const wrong = await c.post('/api/auth/signin', { email: DEMO.owner.email, password: 'nope-nope-nope' });
  const none = await c.post('/api/auth/signin', { email: 'nobody@example.com', password: 'nope-nope-nope' });
  assert.equal(wrong.status, 401); assert.equal(none.status, 401);
  assert.equal(wrong.data.error, none.data.error);
  const r = await c.post('/api/auth/signin', DEMO.owner);
  assert.equal(r.data.mfa, true);
  assert.equal((await c.get('/api/state')).status, 401, 'no session before the code');
  assert.equal((await c.post('/api/auth/mfa', { pending: r.data.pending, code: '000000' })).status, 400);
  assert.equal((await c.post('/api/auth/mfa', { pending: r.data.pending, code: r.data.demo.code })).status, 200);
  assert.equal((await c.get('/api/state')).status, 200);
});

test('requests without the app header are refused', async () => {
  const r = await fetch(env.base + '/api/auth/signin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(DEMO.tenant) });
  assert.equal(r.status, 403);
});

test('signup, single-use verification, and unverified owners cannot invite', async () => {
  const c = env.client();
  const s = await c.post('/api/auth/signup', { name: 'Kim Lee', email: 'kim@example.com', password: 'long-password-1', terms: true, privacy: true });
  assert.equal(s.status, 200);
  const dup = await c.post('/api/auth/signup', { name: 'X', email: 'KIM@example.com', password: 'long-password-1', terms: true, privacy: true });
  assert.equal(dup.status, 200); assert.equal(dup.data.demo, undefined, 'existing email gets the same reply, no token');
  const r = await c.post('/api/auth/signin', { email: 'kim@example.com', password: 'long-password-1' });
  await c.post('/api/auth/mfa', { pending: r.data.pending, code: r.data.demo.code });
  // Properties come first; the tenancy is added to one.
  const pid = (await c.post('/api/properties', { address: '1 Test Row, Leeds', postcode: 'LS1 1AA', kind: 'house', licensing: 'none' })).data.id;
  const id = (await c.post('/api/tenancies', { propertyId: pid })).data.id;
  // Walk setup to activation without verification.
  const steps = [
    { eng: true, type: true, single: true, monthly: true, auth: true },
    { propertyId: pid },
    { name: 'Pat Doe', start: '2026-12-01', email: 'pat@example.com' },
    { rent: '800', firstDue: '2026-12-01', ref: 'PAT1', deposit: '900' },
    {},
    { channel: 'email', format: 'standard', sendInvite: true },
    { confirm: true },
  ];
  for (let i = 0; i < steps.length; i++) { const res = await c.put(`/api/tenancies/${id}/setup`, { step: i, data: steps[i] }); assert.equal(res.status, 200, i + ' ' + JSON.stringify(res.data)); }
  const t = (await c.get(`/api/tenancies/${id}`)).data;
  assert.equal(t.status, 'active');
  assert.equal(t.entries.filter(e => e.type === 'charge').length, 1);
  assert.equal(t.inviteStatus.state, 'none', 'no invite sent while unverified');
  assert.equal((await c.post(`/api/tenancies/${id}/invites`)).status, 403);
  assert.equal((await c.post('/api/auth/verify', { token: s.data.demo.verifyToken })).status, 200);
  assert.equal((await c.post('/api/auth/verify', { token: s.data.demo.verifyToken })).status, 400, 'links work once');
  const inv = await c.post(`/api/tenancies/${id}/invites`);
  assert.equal(inv.status, 200);
  const again = await c.post(`/api/tenancies/${id}/invites`);
  assert.equal((await env.client().post('/api/invites/check', { code: inv.data.demo.code, postcode: 'LS1 1AA' })).status, 400, 'reissue cancels the old code');
  assert.equal((await env.client().post('/api/invites/check', { code: again.data.demo.code, postcode: 'LS9 9ZZ' })).status, 400, 'postcode must match');
  assert.equal((await env.client().post('/api/invites/check', { code: again.data.demo.code, postcode: 'ls1 1aa' })).status, 200);
  // The invitation carries the code and a link to the tenant platform that fills the code in (after the #, never sent to a server).
  const msg = env.app.deps.db.get("SELECT id FROM outbox WHERE kind = 'invite' ORDER BY created_at DESC, rowid DESC LIMIT 1");
  const body = env.app.deps.outbox.read(msg.id).body;
  assert.match(body, new RegExp('Your code is ' + again.data.demo.code));
  assert.match(body, new RegExp('/app#invite=' + again.data.demo.code.replace('-', '\\-')));
});

test('deposit cap and duplicate address are enforced', async () => {
  const c = await env.client().owner();
  const props = (await c.get('/api/state')).data.properties;
  const chapel = props.find(p => p.address === '5 Chapel Street, Leeds');
  const id = (await c.post('/api/tenancies', { propertyId: chapel.id })).data.id;
  await c.put(`/api/tenancies/${id}/setup`, { step: 0, data: { eng: true, type: true, single: true, monthly: true, auth: true } });
  const dup = await c.put(`/api/tenancies/${id}/setup`, { step: 1, data: { propertyId: chapel.id } });
  assert.equal(dup.status, 400, 'the whole house is already let');
  const nr = (await c.post('/api/properties', { address: '9 New Road, Leeds', postcode: 'LS6 9ZZ', kind: 'house' })).data.id;
  await c.put(`/api/tenancies/${id}/setup`, { step: 1, data: { propertyId: nr } });
  await c.put(`/api/tenancies/${id}/setup`, { step: 2, data: { name: 'Sam Two', start: '2027-01-01' } });
  const cap = await c.put(`/api/tenancies/${id}/setup`, { step: 3, data: { rent: '1000', firstDue: '2027-01-01', ref: 'R', deposit: '1200' } });
  assert.equal(cap.status, 400); assert.match(cap.data.error, /5-week cap/);
  const skip = await c.put(`/api/tenancies/${id}/setup`, { step: 6, data: { confirm: true } });
  assert.equal(skip.status, 400, 'steps cannot be skipped');
});

test('password reset ends every session', async () => {
  const a = await env.client().tenant(), b = env.client();
  const r = await b.post('/api/auth/recover', { email: DEMO.tenant.email });
  assert.equal((await b.post('/api/auth/reset', { token: r.data.demo.resetToken, password: 'brand-new-pass-1' })).status, 200);
  assert.equal((await a.get('/api/state')).status, 401);
  assert.equal((await b.post('/api/auth/signin', DEMO.tenant)).status, 401);
  assert.equal((await b.post('/api/auth/signin', { email: DEMO.tenant.email, password: 'brand-new-pass-1' })).status, 200);
});

test('a repeated password that does not match is refused at signup, reset and invite', async () => {
  const c = env.client();
  const base = { name: 'Ana Cruz', email: 'ana@example.com', password: 'long-password-1', terms: true, privacy: true };
  const bad = await c.post('/api/auth/signup', { ...base, confirm: 'long-password-2' });
  assert.equal(bad.status, 400); assert.equal(bad.data.error, 'The passwords do not match.');
  assert.equal((await c.post('/api/auth/signin', { email: base.email, password: base.password })).status, 401, 'no account was created');
  assert.equal((await c.post('/api/auth/signup', { ...base, confirm: base.password })).status, 200);
  const reset = await c.post('/api/auth/reset', { token: 'anything', password: 'long-password-3', confirm: 'long-password-4' });
  assert.equal(reset.status, 400); assert.equal(reset.data.error, 'The passwords do not match.');
  const inv = await c.post('/api/invites/accept', { code: 'MRGN-4567', postcode: 'LS3 1HS', email: 'm@example.com', password: 'long-password-5', confirm: 'nope', terms: true });
  assert.equal(inv.status, 400); assert.equal(inv.data.error, 'The passwords do not match.');
});

test('the payment reference is optional: left blank, one is made from the tenant\'s surname (Founder, 29 Dec 2026)', async () => {
  const c = await env.client().owner();
  const nr = (await c.post('/api/properties', { address: '11 Blank Ref Road, Leeds', postcode: 'LS6 8ZZ', kind: 'house' })).data.id;
  const id = (await c.post('/api/tenancies', { propertyId: nr })).data.id;
  await c.put(`/api/tenancies/${id}/setup`, { step: 0, data: { eng: true, type: true, single: true, monthly: true, auth: true } });
  await c.put(`/api/tenancies/${id}/setup`, { step: 1, data: { propertyId: nr } });
  await c.put(`/api/tenancies/${id}/setup`, { step: 2, data: { name: 'Robin Okafor', start: '2027-01-01' } });
  const r = await c.put(`/api/tenancies/${id}/setup`, { step: 3, data: { rent: '900', firstDue: '2027-01-01', ref: '', deposit: '' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const t = (await c.get('/api/state')).data.tenancies.find(x => x.id === id);
  assert.match(t.ref, /^OKAFOR-[0-9A-F]{6}$/);
  // Saving the step again keeps the same reference; a landlord's own one is kept as typed.
  await c.put(`/api/tenancies/${id}/setup`, { step: 3, data: { rent: '900', firstDue: '2027-01-01', ref: '' } });
  assert.equal((await c.get('/api/state')).data.tenancies.find(x => x.id === id).ref, t.ref);
  await c.put(`/api/tenancies/${id}/setup`, { step: 3, data: { rent: '900', firstDue: '2027-01-01', ref: 'MY-OWN-REF' } });
  assert.equal((await c.get('/api/state')).data.tenancies.find(x => x.id === id).ref, 'MY-OWN-REF');
});
