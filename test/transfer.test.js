import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, tenancyByAddress } from './helpers.js';
import { T0, addDays, bal } from '../src/shared/domain.js';

let env, o, tn;
before(async () => { env = await start(); o = await env.client().owner(); tn = await env.client().tenant(); });
after(() => env.close());

test('transfer tenancy agreement: the tenant moves to another home; old tenancy ends, new one starts, login and balance move', async () => {
  const a = await tenancyByAddress(o, '12 Hawthorn');
  const st = (await o.get('/api/state')).data;
  const flats = st.properties.find(p => /88 Kirkstall/.test(p.address));
  const owed = bal(a);
  assert.ok(owed > 0, 'Jordan owes rent');
  const good = { propertyId: flats.id, unit: 'Flat 6', moveDate: T0(), rent: '980', firstDue: addDays(T0(), 1), ref: 'RW-KR88-F6', deposit: 'carry', balance: 'carry',
    agreed: true, signed: true, protected: true, agreementRef: 'Signed by both on the move day, saved in Documents' };
  const tr = b => o.post(`/api/tenancies/${a.id}/transfer`, b);
  assert.equal((await tr({ ...good, signed: false })).status, 400, 'the new agreement must be signed');
  assert.equal((await tr({ ...good, moveDate: addDays(T0(), 3) })).status, 400, 'confirmed on the day of the move');
  assert.equal((await tr({ ...good, propertyId: a.propertyId, unit: a.unit })).status, 400, 'a different home');
  assert.equal((await tr({ ...good, unit: 'Flat 4' })).status, 400, 'not a home already let');
  assert.equal((await tr({ ...good, rent: '100' })).status, 400, 'the carried deposit must be within the cap for the new rent');
  assert.equal((await tn.post(`/api/tenancies/${a.id}/transfer`, good)).status, 404, 'only the landlord transfers');

  const r = await tr(good);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const bId = r.data.result.id;
  const after = (await o.get('/api/state')).data.tenancies;
  const A = after.find(t => t.id === a.id), B = after.find(t => t.id === bId);
  assert.equal(A.status, 'returned'); assert.equal(A.ending.route, 'transfer'); assert.equal(bal(A), 0, 'old account closes at nil');
  assert.ok(A.depositMoved);
  assert.equal(B.status, 'active'); assert.equal(B.address, 'Flat 6, 88 Kirkstall Road, Leeds'); assert.equal(B.tenant.name, 'Jordan Ellis');
  assert.equal(B.rent, 98000); assert.equal(B.deposit, a.deposit); assert.equal(B.transferFrom.tid, a.id);
  assert.equal(bal(B), owed, 'the arrears moved with the tenant');
  assert.equal(B.legal.excl.amt, owed, "moved arrears aren't rent under the new tenancy, so they don't count for possession");
  // The tenant's login now opens the new home, and they were told.
  const tv = (await tn.get('/api/state')).data.tenancy;
  assert.equal(tv.id, bId);
  assert.ok(tv.notices.some(n => /has moved to Flat 6/.test(n.title)));
  // Can't transfer the old one again.
  assert.equal((await tr(good)).status, 400);
});

test('a transfer can leave the balance on the old account and take a new deposit', async () => {
  const a = await tenancyByAddress(o, '5 Chapel');
  const flats = (await o.get('/api/state')).data.properties.find(p => /88 Kirkstall/.test(p.address));
  const r = await o.post(`/api/tenancies/${a.id}/transfer`, { propertyId: flats.id, unit: 'Flat 7', moveDate: T0(), rent: '900', firstDue: T0(), ref: 'RW-F7', deposit: 'separate', depositAmount: '1000',
    balance: 'keep', agreed: true, signed: true, protected: true, agreementRef: 'Signed 21 Dec' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const ts = (await o.get('/api/state')).data.tenancies;
  const A = ts.find(t => t.id === a.id), B = ts.find(t => t.id === r.data.result.id);
  assert.equal(bal(B), 90000, 'only the new rent due today');
  assert.equal(B.deposit, 100000);
  assert.ok(!A.depositMoved, 'the old deposit is returned through the scheme as usual');
});
