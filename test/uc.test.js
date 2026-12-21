import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, tenancyByAddress } from './helpers.js';
import { bal, addDays, T0, ucAccess } from '../src/shared/domain.js';

let env;
before(async () => { env = await start(); });
after(() => env.close());
const P = (x, p) => `/api/tenancies/${x.id}${p}`;

test('Universal Credit is the tenant\'s: the landlord only sees it once the tenant gives access', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const me = (await t.get('/api/state')).data.tenancy;
  let hg = await tenancyByAddress(o, '12 Hawthorn');
  assert.deepEqual(hg.uc, { access: 'none' }, 'not said: the landlord sees no Universal Credit');
  assert.equal((await o.post(P(hg, '/uc/requests'), { type: 'managed', submitted: T0() })).status, 403);
  assert.equal((await o.put(P(hg, '/tenant/uc'), { has: true, shared: true })).status, 404, 'only the tenant can give access');

  assert.equal((await t.put(P(me, '/tenant/uc'), { has: true, shared: false })).status, 200);
  hg = await tenancyByAddress(o, '12 Hawthorn');
  assert.deepEqual(hg.uc, { access: 'private' }, 'gets it, no access: the landlord sees nothing more');
  assert.equal((await o.post(P(hg, '/uc/requests'), { type: 'managed', submitted: T0() })).status, 403);

  assert.equal((await t.put(P(me, '/tenant/uc'), { has: true, shared: true })).status, 200);
  hg = await tenancyByAddress(o, '12 Hawthorn');
  assert.equal(ucAccess(hg), 'shared');
  assert.ok(env.app.deps.db.get(`SELECT id FROM outbox WHERE subject LIKE '%gave you access to their Universal Credit%'`), 'the landlord is told');
  const r = await o.post(P(hg, '/uc/requests'), { type: 'managed', submitted: T0(), ref: 'UC-LR-7' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let mine = (await t.get('/api/state')).data.tenancy;
  assert.equal(mine.notices.slice(-1)[0].title, 'Your landlord made a Universal Credit request', 'the tenant is told about the request');
  assert.equal(mine.uc.requests[0].ref, 'UC-LR-7', 'and can see it');
  await o.put(P(hg, `/uc/requests/${r.data.result.request}`), { decision: 'approved', decided: T0(), expected: '400' });
  mine = (await t.get('/api/state')).data.tenancy;
  assert.equal(mine.notices.slice(-1)[0].title, 'Universal Credit request: approved', 'and about each decision');

  assert.equal((await t.put(P(me, '/tenant/uc'), { has: true, shared: false })).status, 200);
  hg = await tenancyByAddress(o, '12 Hawthorn');
  assert.deepEqual(hg.uc, { access: 'private' }, 'access taken away: the requests are hidden again');
});

test('DWP payments arrive on their own through the connected account; the landlord cannot record them', async () => {
  const o = await env.client().owner();
  const f4 = await tenancyByAddress(o, 'Flat 4'), before = bal(f4);
  assert.equal((await o.post(P(f4, '/uc/payments'), { kind: 'managed', amount: '300', date: T0(), ref: 'X' }, { 'Idempotency-Key': 'u1' })).status, 404, 'no manual recording');
  const ev = { id: 'evt_dwp1', type: 'dwp', tenancy: f4.id, kind: 'managed', amount: 30000, ref: 'DWP-UC-554100' };
  const raw = JSON.stringify(ev), sig = env.app.deps.payments.sign(raw);
  assert.equal(env.app.deps.payments.webhook(raw, sig).status, 'received');
  assert.equal(env.app.deps.payments.webhook(raw, sig).duplicate, true, 'a repeated event is ignored');
  assert.throws(() => env.app.deps.payments.webhook(raw, 't=1,v1=bad'), /signature/i);
  const now = await tenancyByAddress(o, 'Flat 4');
  assert.equal(bal(now), before - 30000);
  const e = now.entries.find(x => x.ref === 'DWP-UC-554100');
  assert.equal(e.src, 'DWP managed payment');
  assert.ok(now.receipts.some(r => r.entryId === e.id), 'the tenant gets a receipt');
  assert.equal((await o.post(P(f4, `/entries/${e.id}/reverse`), { reason: 'x' })).status, 400, 'only the provider can reverse it');
  assert.equal((await o.post(P(f4, '/uc/demo-dwp-payment'), { kind: 'deduction' })).status, 200, 'the demo can simulate one');
});

test('Universal Credit requests and their decisions are kept as a record', async () => {
  const env = await start();
  try {
    const o = await env.client().owner(), t = await env.client().tenant();
    const f4 = await tenancyByAddress(o, 'Flat 4'), ch = await tenancyByAddress(o, '5 Chapel');
    assert.equal(f4.uc.requests.length, 1, 'the demo has one request, with evidence asked for');
    const req = { type: 'deduction', submitted: addDays(T0(), -3), ref: 'UC-LR-50001' };
    assert.equal((await o.post(P(ch, '/uc/requests'), req)).status, 403, 'only with access');
    assert.equal((await o.post(P(f4, '/uc/requests'), { ...req, submitted: addDays(T0(), 1) })).status, 400, 'not in the future');
    assert.equal((await o.post(P(f4, '/uc/requests'), { ...req, decision: 'approved' })).status, 400, 'a decision needs its date');
    assert.equal((await t.post(`/api/tenancies/${f4.id}/uc/requests`, req)).status, 404, 'tenants cannot record requests');
    const r = await o.post(P(f4, '/uc/requests'), req);
    assert.equal(r.status, 200);
    let u = (await tenancyByAddress(o, 'Flat 4')).uc;
    assert.equal(u.requests.length, 2); assert.equal(u.decision, 'pending'); assert.equal(u.type, 'deduction', 'the summary follows the latest request');
    const id = r.data.result.request;
    assert.equal((await o.put(P(f4, `/uc/requests/${id}`), { decision: 'approved', decided: addDays(T0(), -4), expected: '50' })).status, 400, 'not before it was submitted');
    assert.equal((await o.put(P(f4, `/uc/requests/${id}`), { decision: 'approved', decided: T0(), expected: '50' })).status, 200);
    u = (await tenancyByAddress(o, 'Flat 4')).uc;
    const done = u.requests.find(x => x.id === id);
    assert.equal(done.decision, 'approved'); assert.equal(done.expected, 5000); assert.equal(done.history.length, 1);
    assert.equal(u.decision, 'approved'); assert.equal(u.expected, 5000);
    assert.equal((await o.put(P(f4, `/uc/requests/${id}`), { decision: 'further', decided: T0() })).status, 400, 'say what evidence was asked for');
  } finally { env.close(); }
});
