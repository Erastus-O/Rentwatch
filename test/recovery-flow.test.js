import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, tenancyByAddress, advance } from './helpers.js';
import { journey, bal, addDays, T0 } from '../src/shared/domain.js';

let env;
before(async () => { env = await start(); });
after(() => env.close());

const P = (t, p) => `/api/tenancies/${t.id}${p}`;

test('a dispute opens a hold, the landlord is asked to check, and finding the payment ends it and tells the tenant', async () => {
  const o = await env.client().owner(), tc = await env.client().tenant();
  const before = (await tc.get('/api/state')).data.tenancy;
  assert.ok(before.notices.length >= 2, 'the tenant sees their notices');
  assert.equal((await tc.post(P(before, '/tenant/notices/read'))).status, 200);
  assert.ok((await tc.get('/api/state')).data.tenancy.notices.every(n => n.read));
  assert.equal((await tc.post(P(before, '/tenant/dispute'), { text: 'I paid £950 on the 2nd by bank transfer.' })).status, 200);
  let hg = await tenancyByAddress(o, '12 Hawthorn');
  const h = hg.holds.find(x => !x.cleared && x.type === 'dispute');
  assert.ok(h); assert.equal(journey(hg).stage, 'check');
  assert.ok(env.app.deps.db.all(`SELECT subject FROM outbox WHERE kind = 'owner' OR subject LIKE '%please check and reconcile%'`).some(r => /check and reconcile/.test(r.subject)), 'the landlord is asked to check');
  assert.equal((await tc.get('/api/state')).data.tenancy.notices.slice(-1)[0].kind, 'checking');
  assert.equal((await o.post(P(hg, `/holds/${h.id}/resolve`), { outcome: 'found' })).status, 400, 'found needs an amount');
  const owed = bal(hg);
  const r = await o.post(P(hg, `/holds/${h.id}/resolve`), { outcome: 'found', amount: '950', date: T0(), ref: 'BACS ELLIS' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  hg = await tenancyByAddress(o, '12 Hawthorn');
  assert.equal(bal(hg), owed - 95000); assert.ok(hg.holds.find(x => x.id === h.id).cleared);
  assert.equal((await tc.get('/api/state')).data.tenancy.notices.slice(-1)[0].kind, 'received');
});

test('no payment found: the hold ends, the tenant is told and offered a plan; reminders every 14 days', async () => {
  const o = await env.client().owner();
  let f4 = await tenancyByAddress(o, 'Flat 4');
  const h = f4.holds.find(x => !x.cleared && x.type === 'reported');
  assert.equal(journey(f4).stage, 'check');
  assert.equal((await o.post(P(f4, '/recovery/reminder'))).status, 409, 'no reminder while the hold is on');
  assert.equal((await o.post(P(f4, `/holds/${h.id}/resolve`), { outcome: 'not_found' })).status, 400, 'say what you checked');
  const r = await o.post(P(f4, `/holds/${h.id}/resolve`), { outcome: 'not_found', evidence: 'Bank statement 1 to 19 December', extra: '50', first: addDays(T0(), 10), review: addDays(T0(), 90) });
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

test('restricted contact stops notices; only the landlord can run the recovery steps', async () => {
  const o = await env.client().owner(), tc = await env.client().tenant();
  const hg = await tenancyByAddress(o, '12 Hawthorn');
  assert.equal((await tc.post(P(hg, '/recovery/reminder'))).status, 404);
  assert.equal((await tc.post(P(hg, '/recovery/unpaid'), { checked: true })).status, 404);
  await o.post(P(hg, '/holds'), { type: 'unsafe', reason: 'Tenant asked for no contact this week.' });
  const now = await tenancyByAddress(o, '12 Hawthorn');
  assert.ok(journey(now).paused, 'the journey shows the pause');
  assert.equal((await o.post(P(hg, '/recovery/reminder'))).status, 409);
  assert.equal((await o.post(P(hg, '/recovery/unpaid'), { checked: true })).status, 409);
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
  assert.equal((await o2.post(P(ch, '/recovery/unpaid'), {})).status, 400, 'the landlord confirms they checked the bank');
  const r = await o2.post(P(ch, '/recovery/unpaid'), { checked: true });
  assert.equal(r.status, 200); assert.equal(r.data.result.told, true);
  ch = await tenancyByAddress(o2, '5 Chapel');
  assert.equal(ch.rec.state, 'contacted'); assert.equal(journey(ch).stage, 'plan');
});
