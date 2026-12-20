import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';
import { portfolioAnalytics, unpaidCharges, riskOf, possessionPosition } from '../src/shared/domain.js';

const EVID_OK = Object.fromEntries(['terms', 'deposit', 'gas', 'eicr', 'epc', 'alarms'].map(k => [k, { applies: true, ref: 'x', verifier: 'v', review: '2027-12-01' }]).concat([['licence', { applies: false, basis: 'none' }]]));
let n = 0;
const T = (over = {}) => ({ id: 't' + (++n), address: 'Home ' + n, tenant: { name: 'Tenant ' + n }, status: 'active', rent: 95000, dueDay: 1, firstDue: '2026-10-01', shortMonth: 'last',
  entries: [], holds: [], plans: [], rec: { state: 'none', msgs: [] }, evidence: EVID_OK, lastRecon: Date.parse('2026-12-18T09:00:00Z'), uc: { relevant: false },
  legal: { drafts: [], reviewer: { name: 'R' }, excl: null, benefitUnknown: false }, ...over });
const ch = (d, p = 95000) => ({ id: 'c' + d, type: 'charge', p, d });
const rc = (d, p) => ({ id: 'r' + d + p, type: 'receipt', p: -p, d });
const months = ['2026-10-01', '2026-11-01', '2026-12-01'];

test('paid, part paid and unpaid tenancies are told apart, and totals add up', () => {
  const paid = T({ entries: [...months.map(d => ch(d)), ...months.map(d => rc(d, 95000))] });
  const part = T({ entries: [...months.map(d => ch(d)), rc('2026-10-01', 95000), rc('2026-11-01', 95000), rc('2026-12-02', 40000)] });
  const none = T({ entries: months.map(d => ch(d)) });
  const A = portfolioAnalytics([paid, part, none], '2026-12-18');
  assert.deepEqual(A.paid.map(r => r.id), [paid.id]);
  assert.deepEqual(A.unpaid.map(r => [r.id, r.status, r.balance]), [[none.id, 'unpaid', 285000], [part.id, 'part', 55000]]);
  assert.equal(A.totals.owed, 340000);
  assert.equal(A.totals.dueThisMonth, 285000);
  assert.equal(A.totals.receivedThisMonth, 135000);
  assert.equal(A.aging.reduce((a, b) => a + b.amount, 0), A.totals.owed, 'age buckets add up to the total owed');
});

test('unpaid rent is aged oldest first', () => {
  const t = T({ entries: [...months.map(d => ch(d)), rc('2026-10-05', 50000)] });
  assert.deepEqual(unpaidCharges(t), [{ d: '2026-10-01', amt: 45000 }, { d: '2026-11-01', amt: 95000 }, { d: '2026-12-01', amt: 95000 }]);
  const A = portfolioAnalytics([t], '2026-12-18');
  assert.deepEqual(A.aging.map(a => a.amount), [95000, 95000, 45000, 0]);
});

test('three months owed is high risk; a small recent shortfall is low', () => {
  assert.equal(riskOf(T({ entries: months.map(d => ch(d)) }), '2026-12-18').level, 'high');
  const small = riskOf(T({ entries: [...months.map(d => ch(d)), rc('2026-10-01', 95000), rc('2026-11-01', 95000), rc('2026-12-02', 85000)] }), '2026-12-18');
  assert.equal(small.level, 'low');
  assert.equal(riskOf(T({ entries: [ch('2026-12-01'), rc('2026-12-01', 95000)] }), '2026-12-18').level, 'none');
});

test('possession order: ready cases come before blocked ones; paused contact comes last', () => {
  const ready = T({ entries: months.map(d => ch(d)) });
  const blocked = T({ entries: months.map(d => ch(d)), legal: { drafts: [], reviewer: null, excl: null, benefitUnknown: false } });
  const held = T({ entries: months.map(d => ch(d)), pause: { reason: 'protect', note: '', since: 0, by: 'x' } });
  const under = T({ entries: [ch('2026-12-01')] });
  assert.equal(possessionPosition(ready).label, 'Ready for solicitor review');
  assert.equal(possessionPosition(blocked).label, 'Ground 8 met, not ready');
  assert.equal(possessionPosition(held).label, 'Contact paused');
  assert.equal(possessionPosition(under).label, 'Below Ground 8');
  const A = portfolioAnalytics([held, under, blocked, ready], '2026-12-18');
  assert.deepEqual(A.possession.map(r => r.id), [ready.id, blocked.id, under.id, held.id]);
});

test('paperwork readiness ignores the arrears threshold but counts missing evidence and reviewer', () => {
  const ok = T({ entries: [ch('2026-12-01'), rc('2026-12-01', 95000)] });
  const gaps = T({ entries: [ch('2026-12-01')], evidence: {}, legal: { drafts: [], reviewer: null, excl: null, benefitUnknown: false } });
  const A = portfolioAnalytics([ok, gaps], '2026-12-18');
  assert.equal(A.rows.find(r => r.id === ok.id).paper.length, 0);
  assert.equal(A.rows.find(r => r.id === gaps.id).paper.length, 8, 'seven evidence items (licence not yet recorded) and the reviewer');
  assert.equal(A.totals.paperReady, 1);
});
