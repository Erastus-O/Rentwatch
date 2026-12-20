import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, tenancyByAddress, advance } from './helpers.js';
import { journey, bal, addDays, T0 } from '../src/shared/domain.js';

let env;
before(async () => { env = await start(); });
after(() => env.close());

const P = (t, p) => `/api/tenancies/${t.id}${p}`;

test('a tenant query alerts the landlord and pauses nothing', async () => {
  const o = await env.client().owner(), tc = await env.client().tenant();
  const before = (await tc.get('/api/state')).data.tenancy;
  assert.ok(before.notices.length >= 2, 'the tenant sees their notices');
  assert.equal((await tc.post(P(before, '/tenant/notices/read'))).status, 200);
  assert.ok((await tc.get('/api/state')).data.tenancy.notices.every(n => n.read));
  assert.equal((await tc.post(P(before, '/tenant/dispute'), { text: 'I paid £950 on the 2nd by bank transfer.' })).status, 200);
  const hg = await tenancyByAddress(o, '12 Hawthorn');
  const q = hg.queries.slice(-1)[0];
  assert.equal(q.kind, 'dispute'); assert.match(q.text, /£950 on the 2nd/);
  assert.ok(!hg.pause, 'contact is not paused');
  assert.ok(env.app.deps.db.all(`SELECT subject FROM outbox WHERE subject LIKE '%please review%'`).length, 'the landlord is asked to review');
  const me = (await tc.get('/api/state')).data.tenancy;
  assert.equal(me.notices.slice(-1)[0].kind, 'checking');
  assert.deepEqual(me.queries, [], 'the tenant view does not carry the landlord\'s copy');
  assert.equal((await tc.post(P(hg, '/tenant/report-payment'), { amount: '100', date: T0(), ref: 'X1' })).status, 200);
  assert.equal((await tenancyByAddress(o, '12 Hawthorn')).queries.slice(-1)[0].kind, 'paid');
});

test('no payment found: the tenant is told and offered a plan; reminders every 14 days', async () => {
  const o = await env.client().owner();
  let f4 = await tenancyByAddress(o, 'Flat 4');
  assert.equal(f4.queries[0].kind, 'paid', 'the demo has Morgan saying they paid');
  const r = await o.post(P(f4, '/recovery/unpaid'), { extra: '50', first: addDays(T0(), 10), review: addDays(T0(), 90) });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.result.told, true); assert.equal(r.data.result.plan, true);
  f4 = await tenancyByAddress(o, 'Flat 4');
  assert.equal(f4.rec.state, 'negotiating'); assert.equal(f4.plans.slice(-1)[0].extra, 5000);
  const n = f4.notices.slice(-1)[0];
  assert.equal(n.kind, 'notReceived'); assert.match(n.body, /£50 a month/);
  assert.equal(journey(f4).stage, 'plan');
  assert.equal((await o.post(P(f4, '/recovery/reminder'))).status, 200);
  assert.equal((await o.post(P(f4, '/recovery/reminder'))).status, 409, 'one formal reminder every 14 days');
  f4 = await tenancyByAddress(o, 'Flat 4');
  assert.equal(journey(f4).stage, 'further');
  assert.equal(f4.notices.slice(-1)[0].kind, 'reminder');
});

test('paused contact (Breathing Space, unsafe contact) stops every message until the landlord resumes it', async () => {
  const o = await env.client().owner(), tc = await env.client().tenant();
  const hg = await tenancyByAddress(o, '12 Hawthorn');
  assert.equal((await tc.post(P(hg, '/recovery/reminder'))).status, 404);
  assert.equal((await tc.post(P(hg, '/recovery/unpaid'), {})).status, 404);
  assert.equal((await tc.post(P(hg, '/resume'), { reason: 'x' })).status, 404, 'only the landlord resumes contact');
  assert.equal((await o.post(P(hg, '/pause'), { reason: 'later' })).status, 400, 'a known reason');
  assert.equal((await o.post(P(hg, '/pause'), { reason: 'protect', note: 'Breathing Space ref BS-1, ends 3 Feb 2027' })).status, 200);
  let now = await tenancyByAddress(o, '12 Hawthorn');
  assert.equal(now.pause.reason, 'protect'); assert.ok(journey(now).paused);
  assert.equal((await o.post(P(hg, '/recovery/reminder'))).status, 409);
  assert.equal((await o.post(P(hg, '/recovery/unpaid'), {})).status, 409);
  assert.equal((await o.post(P(hg, '/messages/trigger'), { kind: 'upcoming' })).status, 409);
  assert.equal((await tc.get('/api/state')).data.tenancy.contactPaused, true);
  assert.equal((await tc.get('/api/state')).data.tenancy.pause, null, 'the tenant isn\'t shown the landlord\'s note');
  assert.equal((await o.post(P(hg, '/resume'), {})).status, 400, 'a reason is needed');
  assert.equal((await o.post(P(hg, '/resume'), { reason: 'Breathing Space ended.' })).status, 200);
  now = await tenancyByAddress(o, '12 Hawthorn');
  assert.equal(now.pause, null); assert.equal(now.pauses.length, 1);
  assert.equal((await o.post(P(hg, '/messages/trigger'), { kind: 'upcoming' })).status, 200);
  // The tenant can ask for it themselves.
  assert.equal((await tc.post(P(hg, '/tenant/help'), { kind: 'protect', message: 'I am in Breathing Space.' })).status, 200);
  assert.equal((await tenancyByAddress(o, '12 Hawthorn')).pause.reason, 'protect');
});

test('a new shortfall flags itself and tells the tenant at once, in neutral words', async () => {
  const o = await env.client().owner();
  let ch = await tenancyByAddress(o, '5 Chapel');
  assert.equal(bal(ch), 0);
  const before = (ch.notices || []).length;
  advance(40 * 864e5); // past the next due date and its cut-off, with nothing paid
  const o2 = await env.client().owner(); // sessions don't last 40 days
  ch = await tenancyByAddress(o2, '5 Chapel');
  assert.ok(bal(ch) > 0); assert.equal(ch.rec.state, 'unmatched'); assert.equal(journey(ch).stage, 'tenant');
  const n = ch.notices.slice(before);
  assert.equal(n.length, 1); assert.equal(n[0].kind, 'shortfall'); assert.doesNotMatch(n[0].body, /arrears|fail|must/i);
  assert.ok(env.app.deps.db.get(`SELECT id FROM outbox WHERE kind = 'notice' AND tenancy_id = ?`, ch.id), 'also sent by their channel');
  const r = await o2.post(P(ch, '/recovery/unpaid'), {});
  assert.equal(r.status, 200); assert.equal(r.data.result.told, true);
  ch = await tenancyByAddress(o2, '5 Chapel');
  assert.equal(ch.rec.state, 'contacted'); assert.equal(journey(ch).stage, 'plan');
});
