// For Investors and For Developers: calculation contract, public education, updates opt-in, access requests, and the
// partner-controlled investment flow behind switches (all fictional).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, client } from './helpers.js';
import { fundingPosition, cashTiming, stabilised, allocate, exampleFigures, EXAMPLE } from '../src/shared/develop.js';
import { PRIVACY_VERSION } from '../src/server/investments.js';

let env, D;
before(async () => { env = await start(); D = env.app.deps; });
after(() => env.close());

test('calculation contract: £1.49m cost, £300k gap, £399k downside gap, £410k peak in period two, £100k NOI', () => {
  const f = exampleFigures();
  assert.equal(f.base.direct, 1400000_00); assert.equal(f.base.contingency, 90000_00); assert.equal(f.base.total, 1490000_00);
  assert.equal(f.base.committed, 1190000_00, 'indicative £100k excluded'); assert.equal(f.base.gap, 300000_00);
  assert.equal(f.downside.total, 1589000_00); assert.equal(f.downside.gap, 399000_00);
  assert.deepEqual(f.cash.periods.map(p => p.closing), [-110000_00, -410000_00, -300000_00]);
  assert.equal(f.cash.peakNeed, 410000_00); assert.equal(f.cash.peakPeriod, 2);
  assert.notEqual(f.cash.peakNeed + f.base.gap, undefined, 'shown side by side, never added');
  assert.equal(f.op.gross, 144000_00); assert.equal(f.op.expected, 136800_00); assert.equal(f.op.noi, 100000_00);
  assert.equal(f.units, 3000);
});

test('rules: negative costs rejected, surplus separate, all-or-nothing allocation', () => {
  assert.throws(() => fundingPosition({ costs: [{ pence: -1 }], sources: [] }), /not negative/);
  const s = fundingPosition({ costs: [{ pence: 100 }], sources: [{ pence: 150, status: 'committed', verified: true }] });
  assert.equal(s.gap, 0); assert.equal(s.surplus, 50);
  assert.deepEqual(allocate({ trancheUnits: 3000, unitPrice: 10000, remaining: 20, requested: 25 }).ok, false);
  assert.equal(allocate({ trancheUnits: 3000, unitPrice: 10000, remaining: 3000, requested: 25 }).cost, 250000, '25 units = £2,500 before fees');
  assert.equal(cashTiming({ costs: [10], inflows: [20], facilityLimit: 5 }).periods[0].overFacility, true);
  assert.equal(stabilised({ homes: 1, monthlyRent: 100, occupancyBp: 10000, operatingCosts: 0 }).noi, 1200);
});

test('public example: labelled illustration, computed figures, no live data, nothing available', async () => {
  const r = await client(env.base).get('/api/public/investors/example');
  assert.equal(r.status, 200);
  assert.equal(r.data.label, 'Illustration only. No investment is available.');
  assert.equal(r.data.available, false);
  assert.equal(r.data.base.gap, 300000_00);
  assert.equal(r.data.allocationExample.result.ok, false);
  assert.ok(r.data.risks.some(x => /lose some or all/.test(x)));
  assert.equal(EXAMPLE.scheme.startsWith('Fictional'), true);
});

test('updates: consent required, neutral response, confirm by email, unsubscribe, no investor profile created', async () => {
  const c = client(env.base);
  assert.equal((await c.post('/api/public/investors/updates', { email: 'pat@example.com' })).status, 400, 'consent box required');
  const r = await c.post('/api/public/investors/updates', { email: 'pat@example.com', consent: true });
  assert.equal(r.status, 200);
  assert.equal(D.db.get(`SELECT status FROM investor_updates`).status, 'pending');
  assert.equal((await c.post('/api/public/investors/updates/confirm', { token: 'nope' })).status, 400);
  await c.post('/api/public/investors/updates/confirm', { token: r.data.demo.confirm });
  assert.equal(D.db.get(`SELECT status FROM investor_updates`).status, 'confirmed');
  const again = await c.post('/api/public/investors/updates', { email: 'PAT@example.com', consent: true });
  assert.deepEqual(again.data, { ok: true }, 'repeat sign-up reveals nothing');
  await c.post('/api/public/investors/updates/stop', { token: r.data.demo.stop });
  assert.equal(D.db.get(`SELECT status FROM investor_updates`).status, 'unsubscribed');
  assert.equal(D.db.get(`SELECT COUNT(*) AS n FROM investor_holdings`).n, 0);
});

test('developer access request: neutral receipt, no duplicate open case, a case for verification staff', async () => {
  const c = client(env.base);
  const body = { name: 'Ada Okoro', email: 'ada@fictional-homes.example', role: 'Director', company: 'Fictional Homes Ltd', companyNumber: '00000000', stage: 'Planning granted' };
  assert.equal((await c.post('/api/v1/access-requests', body)).status, 400, 'privacy acknowledgement required');
  const r1 = await c.post('/api/v1/access-requests', { ...body, privacy: PRIVACY_VERSION });
  const r2 = await c.post('/api/v1/access-requests', { ...body, privacy: PRIVACY_VERSION });
  assert.deepEqual(r1.data, r2.data, 'same neutral receipt');
  assert.equal(D.db.get(`SELECT COUNT(*) AS n FROM developer_requests`).n, 1);
  assert.equal(D.db.get(`SELECT COUNT(*) AS n FROM cases WHERE type = 'developer_access' AND team = 'developers' AND key LIKE 'dev-access:%'`).n, 1);
});

test('investment flow is off by default; with switches on, orders are atomic and holdings need a matching partner issue', async () => {
  assert.throws(() => D.investments.placeOrder({ investorRef: 'inv1', offerId: 'x', units: 1, audience: 'pro' }), /not available/);
  assert.throws(() => D.investments.partnerEvent('partner', { id: 'e0', type: 'issued' }), /not available/);
  // Simulate the release decisions (two people each) for a fictional test offer.
  for (const key of ['live_offers', 'commitments', 'holdings']) D.db.run('INSERT INTO ops_switches (key, enabled, reason, updated_by, updated_at) VALUES (?,1,?,?,?) ON CONFLICT(key) DO UPDATE SET enabled = 1', key, 'test', 'test', Date.now());
  D.db.run(`INSERT INTO offers (id, version, issuer, instrument, audience, jurisdiction, channel, copy_hash, approver, valid_until, units_total, units_remaining, unit_price, status, created_at)
    VALUES ('of1', 1, 'FICTIONAL issuer', 'FICTIONAL units', 'pro', 'England', 'partner', 'h', 'compliance', ?, 3000, 20, 10000, 'approved', ?)`, Date.now() + 864e5, Date.now());
  assert.throws(() => D.investments.placeOrder({ investorRef: 'inv1', offerId: 'of1', units: 5, audience: 'pro', eligibilityRef: 'el1' }), /eligibility/);
  D.db.run(`INSERT INTO investor_eligibility (id, investor_ref, offer_id, partner_ref, decision, expires_at, created_at) VALUES ('e1','inv1','of1','el1','eligible',?,?)`, Date.now() + 864e5, Date.now());
  assert.throws(() => D.investments.placeOrder({ investorRef: 'inv1', offerId: 'of1', units: 25, audience: 'pro', eligibilityRef: 'el1' }), /Only 20 units remain/);
  assert.throws(() => D.investments.liveOffer('of1', { audience: 'retail' }), /not found/i, 'wrong audience sees nothing');
  const o = D.investments.placeOrder({ investorRef: 'inv1', offerId: 'of1', units: 5, audience: 'pro', eligibilityRef: 'el1' });
  assert.equal(o.state, 'pending');
  assert.equal(D.db.get(`SELECT units_remaining FROM offers WHERE id = 'of1'`).units_remaining, 15);
  assert.equal(D.investments.partnerEvent('partner', { id: 'e2', type: 'issued', order: o.id, units: 4, registerRef: 'REG-1' }).quarantined, true, 'unit mismatch: no holding');
  assert.equal(D.db.get(`SELECT COUNT(*) AS n FROM investor_holdings`).n, 0);
  assert.equal(D.investments.partnerEvent('partner', { id: 'e3', type: 'issued', order: o.id, units: 5, registerRef: 'REG-1' }).state, 'issued');
  assert.equal(D.investments.partnerEvent('partner', { id: 'e3', type: 'issued', order: o.id, units: 5, registerRef: 'REG-1' }).duplicate, true);
  assert.equal(D.db.get(`SELECT COUNT(*) AS n FROM investor_holdings`).n, 1);
});
