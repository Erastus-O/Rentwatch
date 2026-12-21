import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start, tenancyByAddress } from './helpers.js';
import { bal, addDays, T0, depositSummary } from '../src/shared/domain.js';
import { uid } from '../src/server/repo.js';

const P = (t, p) => `/api/tenancies/${t.id}${p}`;

test('deposit return rests on the check-out inventory; the tenant agrees or disputes; rent kept goes on the account', async () => {
  const env = await start();
  try {
    const o = await env.client().owner(), tn = await env.client().tenant();
    let hg = await tenancyByAddress(o, '12 Hawthorn');
    const dep = hg.deposit, owed = bal(hg);
    assert.equal((await o.post(P(hg, '/deposit/proposal'), { items: [] })).status, 400, 'only once the tenancy is ending');
    assert.equal((await o.post(P(hg, '/ending'), { route: 'agreed', end: addDays(T0(), 14), evidence: 'Signed surrender' })).status, 200);

    const damage = { kind: 'damage', text: 'Carpet burn, bedroom 2 (check-out photo 14)', amount: '120' };
    assert.equal((await o.post(P(hg, '/deposit/proposal'), { items: [damage] })).status, 409, 'damage needs the check-out inventory');
    assert.equal((await o.post(P(hg, '/deposit/proposal'), { items: [{ kind: 'rent', text: 'Rent owed', amount: String(owed / 100 + 1) }] })).status, 400, 'no more rent than is owed');
    // The check-out inventory is done.
    env.app.deps.repo.mutate(hg.id, t => { t.inventories.push({ id: uid(), type: 'checkout', status: 'completed', date: T0(), completed: T0(), reportRef: 'INV-HG12-OUT', differences: 'Carpet burn in bedroom 2.' }); });
    assert.equal((await o.post(P(hg, '/deposit/proposal'), { items: [damage, { kind: 'cleaning', text: 'Oven clean', amount: '2000' }] })).status, 400, 'not more than the deposit');
    let r = await o.post(P(hg, '/deposit/proposal'), { items: [damage, { kind: 'rent', text: 'Rent owed', amount: '500' }] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    let me = (await tn.get('/api/state')).data.tenancy;
    assert.equal(me.depositReturn.status, 'proposed'); assert.match(me.notices.slice(-1)[0].title, /^Your deposit:/);

    assert.equal((await tn.post(P(hg, '/tenant/deposit'), { version: 1, answer: 'dispute' })).status, 400, 'say what you disagree with');
    assert.equal((await tn.post(P(hg, '/tenant/deposit'), { version: 1, answer: 'dispute', reason: 'The burn was there at check-in.' })).status, 200);
    hg = await tenancyByAddress(o, '12 Hawthorn');
    assert.equal(hg.depositReturn.status, 'disputed');
    r = await o.post(P(hg, '/deposit/proposal'), { items: [{ kind: 'rent', text: 'Rent owed', amount: '500' }] });
    assert.equal(r.status, 200, 'the landlord revises it');
    assert.equal((await tn.post(P(hg, '/tenant/deposit'), { version: 1, answer: 'agree' })).status, 409, 'an old version cannot be agreed');
    assert.equal((await tn.post(P(hg, '/tenant/deposit'), { version: 2, answer: 'agree' })).status, 200);
    hg = await tenancyByAddress(o, '12 Hawthorn');
    const s = depositSummary(hg);
    assert.equal(s.status, 'agreed'); assert.equal(s.toTenant, dep - 50000); assert.equal(s.deadline, addDays(T0(), 10), 'repay within 10 days');
    assert.equal((await o.post(P(hg, '/deposit/proposal'), { items: [] })).status, 409, 'agreed: not changed without asking');

    assert.equal((await o.post(P(hg, '/deposit/repaid'), { date: T0() })).status, 400, 'the scheme reference is needed');
    assert.equal((await o.post(P(hg, '/deposit/repaid'), { date: T0(), ref: 'DPS-REP-881' })).status, 200);
    hg = await tenancyByAddress(o, '12 Hawthorn');
    assert.equal(hg.depositReturn.status, 'repaid');
    assert.equal(bal(hg), owed - 50000, 'the rent kept is on the account');
    assert.ok(hg.entries.some(e => e.src === 'Deposit kept for unpaid rent' && e.p === -50000));
    me = (await tn.get('/api/state')).data.tenancy;
    assert.equal(me.notices.slice(-1)[0].title, `Your deposit has been repaid: £${((dep - 50000) / 100).toLocaleString('en-GB')}`);
  } finally { env.close(); }
});
