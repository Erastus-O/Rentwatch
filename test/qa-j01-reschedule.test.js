// QA journey tester, proposed regression case J01 (PROPOSAL, extends AT01; not an approved requirement).
// Pack: file 02 L03 (landlord accepts/reschedules/declines), file 04 Viewing state machine
// (confirmed -> reschedule_pending -> confirmed), file 06 POST /viewings/{id}/actions (reschedule, accept_reschedule).
// Build note: docs/lettings/PLAN.md gap G3 says reschedule is cancel and rebook; no request/confirm flow is built.
// These tests record what the build does. The J01 sub-cases themselves are skipped as Blocked until a reschedule
// proposal exists. Every person, address and email here is fictional (example.com).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, advance } from './helpers.js';
import { T0, addDays } from '../src/shared/domain.js';
import { applicant } from './lettings-helpers.js';

let env, o, tenant, other, live;
const day = addDays(T0(), 21);
const A = `${day}T10:00`, B = `${day}T10:20`, C = `${day}T10:40`;
const pub = (path, body) => fetch(env.base + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: body ? JSON.stringify(body) : undefined })
  .then(async r => ({ status: r.status, data: await r.json().catch(() => ({})) }));
const freeStarts = async () => (await pub(`/api/public/homes/${live.id}/slots`)).data.slots.map(s => s.start);
const bookingsOf = email => env.app.deps.db.all('SELECT id, start_at, status FROM viewing_bookings WHERE listing_id = ? AND email = ? ORDER BY created_at, rowid', live.id, email);
const mailCount = (email, re) => env.app.deps.db.all('SELECT subject FROM outbox WHERE recipient = ?', email).filter(m => re.test(m.subject)).length;
const book = (c, start) => c.post(`/api/public/homes/${live.id}/bookings`, { name: c.name, email: c.email, start, consent: true, note: 'Fictional QA booking.' });

before(async () => {
  env = await start();
  o = await env.client().owner();                                   // landlord session
  tenant = await applicant(env, { name: 'Tenant Fictional' });       // lead applicant session
  other = await applicant(env, { name: 'Other Fictional' });         // unrelated renter session
  live = (await o.get('/api/state')).data.listings.find(l => l.status === 'live');
  const r = await o.post(`/api/listings/${live.id}/availability`, { date: day, from: '10:00', to: '11:00', slot: 20 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
});
after(() => env.close());

test('J01-probe: the build has no reschedule proposal, accept, decline or revision (file 04, file 06, PLAN G3)', async () => {
  const r = await book(tenant, A);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const id = r.data.booking.id;
  // Pack API shape (file 06) is not registered anywhere.
  for (const path of [`/api/lettings/viewings/${id}/actions`, `/api/viewings/${id}/actions`]) {
    const p = await o.post(path, { action: 'reschedule', slotStart: B, revision: 1 });
    assert.equal(p.status, 404, `${path} -> ${p.status}`);
  }
  // The only viewing write the landlord has accepts cancelled / attended / no_show.
  const rs = await o.put(`/api/viewings/${id}`, { status: 'reschedule_pending', start: B });
  assert.equal(rs.status, 400);
  // The tenant has no viewing action at all (cannot accept, decline or cancel): owner-only route answers 404.
  const tc = await tenant.put(`/api/viewings/${id}`, { status: 'cancelled' });
  assert.equal(tc.status, 404);
  // No revision column and no reschedule state in the schema.
  const cols = env.app.deps.db.all(`SELECT * FROM viewing_bookings WHERE id = ?`, id).map(Object.keys)[0];
  assert.ok(!cols.some(k => /rev/i.test(k)), 'no viewing revision number: ' + cols.join(','));
  assert.throws(() => env.app.deps.db.run(`UPDATE viewing_bookings SET status = 'reschedule_pending' WHERE id = ?`, id), 'status CHECK has no reschedule state');
  // No viewing reminders are scheduled (only the booking confirmation to each side).
  assert.equal(mailCount(tenant.email, /remind/i), 0);
  assert.equal(mailCount(tenant.email, /Viewing booked/), 1, 'one confirmation to the tenant');
  assert.equal(env.app.deps.db.get(`SELECT COUNT(*) AS n FROM outbox WHERE dedupe_key = ?`, 'viewing-owner:' + id).n, 1, 'one notice to the landlord');
  // Tenant still holds only A.
  assert.deepEqual(bookingsOf(tenant.email).map(b => [b.start_at, b.status]), [[A, 'booked']]);
});

const BLOCKED = 'Blocked: no reschedule proposal exists in this build (PLAN G3: reschedule is cancel and rebook); J01 policy is a proposal awaiting CPO/Founder';
test('J01-a: tenant accepts proposed slot B -> B confirmed, A released, revision +1, reminders for B only', { skip: BLOCKED }, () => {});
test('J01-b: tenant declines B -> A stays confirmed, B hold released, reminders only for A', { skip: BLOCKED }, () => {});
test('J01-c: B expires unanswered -> A stays confirmed, B hold released, reminders only for A', { skip: BLOCKED }, () => {});
test('J01-d: late acceptance of B after decline or expiry -> no change', { skip: BLOCKED }, () => {});

test('J01-W1 (workaround "accept"): landlord cancels A, tenant rebooks B; A returns to capacity; one notice each', async () => {
  const a = bookingsOf(tenant.email).find(b => b.status === 'booked' && b.start_at === A);
  assert.ok(a, 'A booked by the probe');
  assert.equal((await o.put(`/api/viewings/${a.id}`, { status: 'cancelled', reason: 'Could you do 10:20 instead? (fictional)' })).status, 200);
  assert.equal(mailCount(tenant.email, /Viewing cancelled/), 1, 'tenant told once');
  assert.ok((await freeStarts()).includes(A), 'slot A is back in capacity');
  // Double cancel (retry) is refused, no second email.
  assert.equal((await o.put(`/api/viewings/${a.id}`, { status: 'cancelled' })).status, 409);
  assert.equal(mailCount(tenant.email, /Viewing cancelled/), 1);
  const b = await book(tenant, B);
  assert.equal(b.status, 200, JSON.stringify(b.data));
  assert.ok(!(await freeStarts()).includes(B), 'slot B taken');
  assert.deepEqual(bookingsOf(tenant.email).map(x => [x.start_at, x.status]), [[A, 'cancelled'], [B, 'booked']]);
  // While B is booked the tenant cannot also hold another slot (no double hold).
  assert.equal((await book(tenant, C)).status, 409);
});

test('J01-W2 (workaround "decline"): after the landlord cancels to offer another time, the original slot is not protected', async () => {
  // Tenant holds B (from W1). Landlord cancels B to offer C. Before the tenant answers, another renter takes B.
  const b = bookingsOf(tenant.email).find(x => x.status === 'booked');
  assert.equal((await o.put(`/api/viewings/${b.id}`, { status: 'cancelled', reason: 'Could you do 10:40? (fictional)' })).status, 200);
  const taken = await book(other, B);
  assert.equal(taken.status, 200, 'the original slot went to someone else while the "proposal" was open');
  // Tenant declines C (does nothing) and tries to keep the original slot: refused, tenant has no viewing.
  assert.equal((await book(tenant, B)).status, 409);
  assert.equal(bookingsOf(tenant.email).filter(x => x.status === 'booked').length, 0, 'proposed J01 policy "A stays confirmed" is not achievable with cancel and rebook');
});

test('AT01-concurrency: two concurrent bookings for the final slot -> exactly one succeeds (L03)', async () => {
  const d2 = addDays(T0(), 30);
  const r = await o.post(`/api/listings/${live.id}/availability`, { date: d2, from: '12:00', to: '12:20', slot: 20 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const s = `${d2}T12:00`;
  const x = await applicant(env, { name: 'Racer One' }), y = await applicant(env, { name: 'Racer Two' });
  const res = await Promise.all([book(x, s), book(y, s)]);
  assert.deepEqual(res.map(q => q.status).sort(), [200, 409]);
  assert.equal(env.app.deps.db.get(`SELECT COUNT(*) AS n FROM viewing_bookings WHERE listing_id = ? AND start_at = ? AND status = 'booked'`, live.id, s).n, 1);
});

test('J01-W3 (workaround "expiry / late acceptance"): once the offered time passes it cannot be booked', async () => {
  assert.ok((await freeStarts()).includes(C));
  advance(22 * 864e5); // past the whole viewing day
  assert.ok(!(await freeStarts()).includes(C));
  assert.equal((await book(tenant, C)).status, 400, 'late acceptance of an expired time changes nothing');
  assert.equal(bookingsOf(tenant.email).filter(x => x.status === 'booked').length, 0);
});
