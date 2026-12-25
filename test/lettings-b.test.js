// Lettings, phase B: viewing or waiver, applications, participants and progressive sections.
// Pack file 13: AT01 (booking reuse, one notification), AT02, AT03, AT11 (without uploads). All data fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { applicant, liveListing, tState, myApp, llApp, WAIVER } from './lettings-helpers.js';

let env, o, hp;
before(async () => { env = await start(); o = await env.client().owner(); hp = await liveListing(o); });
after(() => env.close());

test('applying needs a verified account; no fee anywhere', async () => {
  const c = (await import('./helpers.js')).client(env.base);
  const s = await c.post('/api/lettings/signup', { name: 'Unverified Person', email: 'unverified.lettings@example.com', password: 'fictional-pass-2026', terms: true, privacy: true });
  assert.equal(s.status, 200);
  await c.post('/api/auth/signin', { email: 'unverified.lettings@example.com', password: 'fictional-pass-2026' });
  const r = await c.post('/api/lettings/applications', { listingId: hp.id, waiver: WAIVER });
  assert.equal(r.status, 403, 'verify the email first');
  const again = await c.post('/api/lettings/signup', { name: 'X', email: 'unverified.lettings@example.com', password: 'fictional-pass-2026', terms: true, privacy: true });
  assert.equal(again.status, 200); assert.equal(again.data.demo, undefined, 'existing email: same answer, nothing revealed');
  const info = await (await applicant(env)).get(`/api/lettings/listings/${hp.id}`);
  assert.match(info.data.fees, /No application, referencing or viewing fees/);
});

test('an offer above the advertised rent is refused; no viewing and no waiver is refused; a waiver with reason works (AT02)', async () => {
  const a = await applicant(env);
  assert.equal((await a.post('/api/lettings/applications', { listingId: hp.id, offerRent: hp.rent + 100, waiver: WAIVER })).status, 422, 'bidding ban');
  assert.equal((await a.post('/api/lettings/applications', { listingId: hp.id })).status, 422, 'attend a viewing or explain why not');
  assert.equal((await a.post('/api/lettings/applications', { listingId: hp.id, waiver: { reason: 'virtual' } })).status, 422, 'the waiver must be acknowledged');
  const ok = await a.post('/api/lettings/applications', { listingId: hp.id, offerRent: hp.rent, waiver: WAIVER, householdAdults: 1 });
  assert.equal(ok.status, 200, JSON.stringify(ok.data)); assert.equal(ok.data.existing, false);
  const again = await a.post('/api/lettings/applications', { listingId: hp.id, waiver: WAIVER });
  assert.equal(again.data.id, ok.data.id, 'a duplicate returns the existing application'); assert.equal(again.data.existing, true);
  const app = await myApp(a, ok.data.id);
  assert.equal(app.status, 'initiated'); assert.equal(app.rentPence, hp.rent); assert.equal(app.waiver.reason, 'virtual');
  const ll = await llApp(o, ok.data.id);
  assert.match(ll.viewing, /waived/);
  const notices = env.app.deps.db.all(`SELECT dedupe_key FROM outbox WHERE dedupe_key = ?`, 'lettings-app:' + ok.data.id);
  assert.equal(notices.length, 1, 'the landlord is told once');
});

test('an attended viewing under the verified email permits applying without a waiver (AT01 reuses bookings)', async () => {
  const a = await applicant(env, { name: 'Sophie Turner', email: 'sophie.t@example.com' }); // attended in the fictional seed
  const r = await a.post('/api/lettings/applications', { listingId: hp.id });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await llApp(o, r.data.id)).viewing, 'attended');
});

test('invites are single-use, for the intended person only; others never see your answers (AT03)', async () => {
  const lead = await applicant(env, { name: 'Lead Fictional' });
  const { data: { id } } = await lead.post('/api/lettings/applications', { listingId: hp.id, waiver: WAIVER });
  const partner = await applicant(env, { name: 'Joint Fictional' });
  const stranger = await applicant(env, { name: 'Stranger Fictional' });
  assert.equal((await stranger.post(`/api/lettings/applications/${id}/participants`, { role: 'joint', name: 'X', email: stranger.email })).status, 404, 'only the lead invites');
  const inv = await lead.post(`/api/lettings/applications/${id}/participants`, { role: 'joint', name: 'Joint Fictional', email: partner.email });
  assert.equal(inv.status, 200, JSON.stringify(inv.data));
  const token = inv.data.demo.token;
  assert.equal((await stranger.post('/api/lettings/invites/claim', { token })).status, 403, 'an unrelated user cannot claim it');
  const claim = await partner.post('/api/lettings/invites/claim', { token });
  assert.equal(claim.status, 200); assert.equal(claim.data.applicationId, id);
  assert.equal((await partner.post('/api/lettings/invites/claim', { token })).status, 400, 'replay refused');
  // The partner saves income; the lead sees only their role, name and progress.
  const pApp = await myApp(partner, id);
  const save = await partner.post(`/api/lettings/participants/${pApp.me.participantId}/sections/income`, { values: { sources: [{ kind: 'employment', amount: 400000, period: 'monthly' }] }, rev: 0 });
  assert.equal(save.status, 200, JSON.stringify(save.data));
  const lApp = await myApp(lead, id);
  const seen = lApp.people.find(p => p.role === 'joint');
  assert.equal(seen.name, 'Joint Fictional'); assert.ok(seen.progress);
  assert.ok(!JSON.stringify(lApp).includes('400000'), 'the lead never receives the partner’s income');
  assert.equal((await lead.post(`/api/lettings/participants/${pApp.me.participantId}/sections/income`, { values: {} })).status, 404, 'nor can they write it');
  // Expired invitations are refused.
  const inv2 = await lead.post(`/api/lettings/applications/${id}/participants`, { role: 'guarantor', name: 'Guarantor Fictional', email: 'guarantor.fictional@example.com' });
  env.app.deps.db.run('UPDATE lettings_participants SET invite_expires = 0 WHERE invite_hash IS NOT NULL AND user_id IS NULL');
  const g = await applicant(env, { email: 'guarantor.fictional@example.com' });
  assert.equal((await g.post('/api/lettings/invites/claim', { token: inv2.data.demo.token })).status, 400);
});

test('sections save as drafts, resume after signing out, and a stale revision is refused (AT11)', async () => {
  const a = await applicant(env, { name: 'Draft Fictional' });
  const { data: { id } } = await a.post('/api/lettings/applications', { listingId: hp.id, waiver: WAIVER });
  const pid = (await myApp(a, id)).me.participantId;
  const s1 = await a.post(`/api/lettings/participants/${pid}/sections/personal`, { values: { legalName: 'Draft Fictional' }, rev: 0 });
  assert.equal(s1.status, 200); assert.equal(s1.data.status, 'draft');
  assert.equal((await a.post(`/api/lettings/participants/${pid}/sections/personal`, { values: {}, submit: true, rev: 1 })).status, 422, 'required answers missing; draft kept');
  await a.post('/api/auth/signout');
  await a.post('/api/auth/signin', { email: a.email, password: 'fictional-pass-2026' });
  const resumed = await myApp(a, id);
  assert.equal(resumed.me.sections.personal.values.legalName, 'Draft Fictional');
  assert.equal(resumed.me.sections.personal.status, 'draft');
  assert.equal((await a.post(`/api/lettings/participants/${pid}/sections/personal`, { values: { currentAddress: 'x' }, rev: 0 })).status, 412, 'stale revision');
  const ok = await a.post(`/api/lettings/participants/${pid}/sections/personal`, { values: { currentAddress: '2 Fictional Road' }, rev: 1, submit: true });
  assert.equal(ok.status, 200); assert.equal(ok.data.status, 'submitted');
  // Manual evidence is a full route: no bank connection or passport is required.
  const inc = await a.post(`/api/lettings/participants/${pid}/sections/income`, { values: { sources: [{ kind: 'self_employment', amount: 3000000, period: 'annual', evidence: 'manual' }] }, submit: true, rev: 0 });
  assert.equal(inc.status, 200);
  const idr = await a.post(`/api/lettings/participants/${pid}/sections/identity`, { values: { idRoute: 'assisted' }, submit: true, rev: 0 });
  assert.equal(idr.status, 200, 'an assisted route is accepted');
  // Submitting before the reservation is settled is refused.
  assert.equal((await a.post(`/api/lettings/applications/${id}/submit`, { rev: resumed.rev })).status, 409);
  assert.ok((await tState(a)).testMode.includes('Test mode'));
});
