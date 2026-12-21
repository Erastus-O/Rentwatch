import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start, tenancyByAddress, setClock, NOON } from './helpers.js';
import { addMonths, addDays, T0 } from '../src/shared/domain.js';

const P = (t, p) => `/api/tenancies/${t.id}${p}`;

test('the tenant gives notice: at least two months, the landlord is told, rent stops at the end, keys back ends it', async () => {
  const env = await start();
  try {
    const o = await env.client().owner(), t = await env.client().tenant();
    const me = (await t.get('/api/state')).data.tenancy;
    assert.equal((await t.post(P(me, '/tenant/notice'), { end: addMonths(T0(), 1) })).status, 400, 'less than two months is refused');
    const end = addMonths(T0(), 2);
    assert.equal((await t.post(P(me, '/tenant/notice'), { end })).status, 200);
    let hg = await tenancyByAddress(o, '12 Hawthorn');
    assert.equal(hg.ending.route, 'tenant'); assert.equal(hg.ending.end, end);
    assert.equal((await o.post(P(hg, '/ending'), { route: 'agreed', end, evidence: 'x' })).status, 409, 'one end date at a time');
    assert.equal((await t.get('/api/state')).data.tenancy.ending.end, end, 'the tenant sees it');
    assert.equal((await o.post(P(hg, '/ending/complete'), { date: T0() })).status, 400, 'the keys returned are recorded');
    // Two months on: no rent falls due on or after the end date.
    setClock(Date.parse(addDays(end, 40) + 'T12:00:00Z'));
    const o2 = await env.client().owner();
    hg = await tenancyByAddress(o2, '12 Hawthorn');
    assert.ok(!hg.entries.some(e => e.type === 'charge' && e.d >= end), 'no rent after the end date');
    const r = await o2.post(P(hg, '/ending/complete'), { date: end, keys: '4 keys', deposit: 'Returned in full' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    hg = await tenancyByAddress(o2, '12 Hawthorn');
    assert.equal(hg.status, 'returned'); assert.equal(hg.ret.keys, '4 keys'); assert.equal(hg.ending.status, 'completed');
    assert.equal(hg.notices.slice(-1)[0].title, 'Your tenancy has ended');
  } finally { setClock(NOON); env.close(); }
});

test('agreed and landlord endings: evidence, the Form 3A notice period, the first 12 months, and cancelling', async () => {
  const env = await start();
  try {
    const o = await env.client().owner();
    const ch = await tenancyByAddress(o, '5 Chapel');
    assert.equal((await o.post(P(ch, '/ending'), { route: 'agreed', end: addDays(T0(), 10) })).status, 400, 'an agreement needs evidence');
    const land = { route: 'landlord', ground: 'sale', notice: T0(), method: 'by hand', evidence: 'Photo of the notice', end: addMonths(T0(), 3) };
    assert.equal((await o.post(P(ch, '/ending'), land)).status, 400, 'at least four months after the Form 3A notice');
    assert.equal((await o.post(P(ch, '/ending'), { ...land, end: addMonths(T0(), 4), method: '' })).status, 400, 'how it was served');
    const ok = await o.post(P(ch, '/ending'), { ...land, end: addMonths(T0(), 4) });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    let now = await tenancyByAddress(o, '5 Chapel');
    assert.match(now.notices.slice(-1)[0].body, /only a court can make you leave/);
    assert.equal((await o.post(P(ch, '/ending/complete'), { date: T0(), keys: '2 keys' })).status, 400, 'not before the date unless the tenant chose to leave early');
    assert.equal((await o.post(P(ch, '/ending/cancel'), {})).status, 400, 'a reason is needed');
    assert.equal((await o.post(P(ch, '/ending/cancel'), { reason: 'Decided not to sell.' })).status, 200);
    now = await tenancyByAddress(o, '5 Chapel');
    assert.equal(now.ending.status, 'cancelled'); assert.equal(now.notices.slice(-1)[0].title, 'Your tenancy is no longer ending');
    const ag = await o.post(P(ch, '/ending'), { route: 'agreed', end: addDays(T0(), 10), evidence: 'Signed surrender 21 Dec' });
    assert.equal(ag.status, 200);
  } finally { env.close(); }
});
