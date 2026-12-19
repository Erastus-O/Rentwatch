import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';
import { schedule, planSummary, g8, legalBlocks, duePeriods, pence, gbp, bal, oldest } from '../src/shared/domain.js';

const T = (over = {}) => ({ status: 'active', rent: 95000, dueDay: 1, firstDue: '2026-10-01', shortMonth: 'last', entries: [], holds: [], plans: [],
  rec: { state: 'none', msgs: [] }, evidence: {}, legal: { drafts: [], reviewer: { name: 'R' }, excl: null, benefitUnknown: false }, ...over });

test('pence parsing is exact integer arithmetic', () => {
  assert.equal(pence('950'), 95000);
  assert.equal(pence('£1,150.5'), 115050);
  assert.equal(pence('0.01'), 1);
  assert.ok(Number.isNaN(pence('abc')));
  assert.ok(Number.isNaN(pence('1.234')));
  assert.equal(gbp(-5000), '−£50');
});

test('worked example: £2,250 at £200 extra is eleven £200 and one £50', () => {
  // Three £950 charges, one £600 cleared receipt.
  const t = T({ entries: [1, 2, 3].map(i => ({ id: 'c' + i, type: 'charge', p: 95000, d: `2026-${9 + i}-01` })).concat({ id: 'r', type: 'receipt', p: -60000, d: '2026-12-02' }) });
  assert.equal(bal(t), 225000);
  const s = planSummary(t, bal(t), 20000, '2027-01-15');
  assert.equal(s.full, 11);
  assert.equal(s.last.amt, 5000);
  assert.equal(s.monthly, 115000);
  assert.equal(t.rent + s.last.amt, 100000);
  assert.equal(schedule(225000, 20000, '2027-01-15').reduce((a, i) => a + i.amt, 0), 225000);
});

test('B04: £950 charge and £600 receipt leave £350; £1,000 payment leaves £50 credit', () => {
  const c = { id: 'c', type: 'charge', p: 95000, d: '2026-12-01' };
  assert.equal(bal(T({ entries: [c, { id: 'r', type: 'receipt', p: -60000, d: '2026-12-01' }] })), 35000);
  assert.equal(bal(T({ entries: [c, { id: 'r', type: 'receipt', p: -100000, d: '2026-12-01' }] })), -5000);
});

test('release test 3: £2,850 at £950 meets Ground 8; a penny paid or excluded removes clearance', () => {
  const charges = ['2026-10-01', '2026-11-01', '2026-12-01'].map((d, i) => ({ id: 'c' + i, type: 'charge', p: 95000, d }));
  const all = Object.fromEntries(['terms', 'deposit', 'gas', 'eicr', 'epc', 'alarms'].map(k => [k, { applies: true, ref: 'x', verifier: 'v', review: '2027-12-01' }]).concat([['licence', { applies: false, basis: 'none' }]]));
  const t = T({ entries: charges, evidence: all });
  assert.equal(g8(t).ok, true);
  assert.deepEqual(legalBlocks(t), []);
  const paid = T({ entries: [...charges, { id: 'r', type: 'receipt', p: -1, d: '2026-12-02' }], evidence: all });
  assert.equal(g8(paid).ok, false);
  assert.ok(legalBlocks(paid).some(([r]) => /below the 3-month/.test(r)));
  const excl = T({ entries: charges, evidence: all, legal: { ...t.legal, excl: { amt: 1, ev: 'DWP letter' } } });
  assert.equal(g8(excl).ok, false);
  // Spec review test: £400 confirmed benefit delay → reviewed figure £2,450, contractual account still £2,850.
  const rev = T({ entries: charges, evidence: all, legal: { ...t.legal, excl: { amt: 40000, ev: 'DWP letter' } } });
  assert.equal(g8(rev).q, 245000);
  assert.equal(bal(rev), 285000);
  // Unknown benefit status routes to manual review.
  assert.ok(legalBlocks(T({ entries: charges, evidence: all, legal: { ...t.legal, benefitUnknown: true } })).some(([r]) => /manual review/.test(r)));
});

test('short months need explicit handling for due days 29 to 31', () => {
  const last = duePeriods({ rent: 1, firstDue: '2026-01-31', dueDay: 31, shortMonth: 'last' }, '2026-04-30').map(p => p.d);
  assert.deepEqual(last, ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  const next = duePeriods({ rent: 1, firstDue: '2026-01-31', dueDay: 31, shortMonth: 'next' }, '2026-04-30').map(p => p.d);
  assert.deepEqual(next, ['2026-01-31', '2026-03-01', '2026-03-31']);
});

test('oldest unpaid charge uses first in, first out', () => {
  const t = T({ entries: [{ id: 'a', type: 'charge', p: 95000, d: '2026-11-01' }, { id: 'b', type: 'charge', p: 95000, d: '2026-12-01' }, { id: 'r', type: 'receipt', p: -95000, d: '2026-11-02' }] });
  assert.equal(oldest(t), '2026-12-01');
});
