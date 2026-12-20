import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, tenancyByAddress } from './helpers.js';
import { bal, addDays, T0 } from '../src/shared/domain.js';

let env;
before(async () => { env = await start(); });
after(() => env.close());

test('Universal Credit paid by the DWP is the one payment recorded by hand, with its DWP reference', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const f4 = await tenancyByAddress(o, 'Flat 4'), ch = await tenancyByAddress(o, '5 Chapel');
  const P = (x, p) => `/api/tenancies/${x.id}${p}`;
  const pay = { kind: 'managed', amount: '300', date: T0(), ref: 'DWP-UC-554100' };
  assert.equal((await o.post(P(ch, '/uc/payments'), pay, { 'Idempotency-Key': 'u0' })).status, 400, 'only where Universal Credit is relevant');
  assert.equal((await o.post(P(f4, '/uc/payments'), pay)).status, 400, 'an Idempotency-Key is required');
  assert.equal((await o.post(P(f4, '/uc/payments'), { ...pay, ref: '' }, { 'Idempotency-Key': 'u1' })).status, 400, 'the DWP reference is required');
  assert.equal((await o.post(P(f4, '/uc/payments'), { ...pay, date: addDays(T0(), 2) }, { 'Idempotency-Key': 'u2' })).status, 400, 'not in the future');
  assert.equal((await o.post(P(f4, '/uc/payments'), { ...pay, kind: 'cash' }, { 'Idempotency-Key': 'u3' })).status, 400, 'only DWP payment types');
  const hgId = (await t.get('/api/state')).data.tenancy.id;
  assert.equal((await t.post(`/api/tenancies/${hgId}/uc/payments`, pay, { 'Idempotency-Key': 'u4' })).status, 404, 'tenants cannot record payments');

  const before = bal(f4);
  const r = await o.post(P(f4, '/uc/payments'), pay, { 'Idempotency-Key': 'u5' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await o.post(P(f4, '/uc/payments'), pay, { 'Idempotency-Key': 'u5' })).headers.get('idempotent-replay'), 'true', 'a repeated request records it once');
  assert.equal((await o.post(P(f4, '/uc/payments'), pay, { 'Idempotency-Key': 'u6' })).status, 409, 'the same payment twice is caught');
  let now = await tenancyByAddress(o, 'Flat 4');
  assert.equal(bal(now), before - 30000);
  const e = now.entries.find(x => x.id === r.data.result.entry);
  assert.equal(e.src, 'DWP managed payment'); assert.equal(e.ref, 'DWP-UC-554100');

  // A typo can be corrected, unlike payments made in RentWatch; nothing else can be entered by hand.
  assert.equal((await o.post(P(f4, `/entries/${e.id}/reverse`), { reason: 'Wrong amount: it was £250' })).status, 200);
  now = await tenancyByAddress(o, 'Flat 4');
  assert.equal(bal(now), before);
  assert.equal((await o.post(P(f4, '/entries'), { amount: '10', date: T0(), ref: 'X' }, { 'Idempotency-Key': 'u7' })).status, 404);
});

test('Universal Credit requests and their decisions are kept as a record', async () => {
  const env = await start();
  try {
    const o = await env.client().owner(), t = await env.client().tenant();
    const f4 = await tenancyByAddress(o, 'Flat 4'), ch = await tenancyByAddress(o, '5 Chapel');
    const P = (x, p) => `/api/tenancies/${x.id}${p}`;
    assert.equal(f4.uc.requests.length, 1, 'the demo has one request, with evidence asked for');
    const req = { type: 'deduction', submitted: addDays(T0(), -3), ref: 'UC-LR-50001' };
    assert.equal((await o.post(P(ch, '/uc/requests'), req)).status, 400, 'only where Universal Credit is relevant');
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
