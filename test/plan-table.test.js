import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planTable, planDue, suggestedPayment } from '../src/shared/domain.js';

// Rent £950 due on the 1st; £1,900 owed (November and December unpaid).
const base = over => ({ status: 'active', rent: 95000, dueDay: 1, firstDue: '2026-10-01', shortMonth: 'last', plans: [], rec: { state: 'negotiating', msgs: [] },
  entries: [{ id: 'c1', type: 'charge', p: 95000, d: '2026-10-01' }, { id: 'r1', type: 'receipt', p: -95000, d: '2026-10-01' },
    { id: 'c2', type: 'charge', p: 95000, d: '2026-11-01' }, { id: 'c3', type: 'charge', p: 95000, d: '2026-12-01' }], ...over });

test('a proposed plan shows rent plus instalment each month, and changes nothing the tenant pays', () => {
  const p = { v: 1, by: 'owner', extra: 50000, first: '2027-01-01', review: '2027-04-01', status: 'proposed' };
  const t = base({ plans: [p] });
  const rows = planTable(t, p, '2026-12-28');
  assert.deepEqual(rows.map(r => [r.d, r.instalment, r.total, r.key]), [
    ['2027-01-01', 50000, 145000, 'proposed'], ['2027-02-01', 50000, 145000, 'proposed'], ['2027-03-01', 50000, 145000, 'proposed'], ['2027-04-01', 40000, 135000, 'proposed']]);
  assert.equal(planDue(t, '2026-12-28'), null, 'not agreed yet: nothing extra is asked for');
});

test('once agreed, the instalment is included in what the tenant is asked to pay', () => {
  const p = { v: 1, by: 'owner', extra: 50000, first: '2027-01-01', review: '2027-04-01', status: 'accepted', acceptedAt: '2026-12-20', baseline: 190000 };
  const t = base({ plans: [p] });
  assert.deepEqual(planDue(t, '2026-12-28'), { rent: 95000, instalment: 50000, total: 145000, due: '2027-01-01' });
  const rows = planTable(t, p, '2026-12-28');
  assert.equal(rows[0].key, 'due'); assert.equal(rows[1].key, 'upcoming');
  // January's rent and instalment paid: the first line is paid.
  t.entries.push({ id: 'c4', type: 'charge', p: 95000, d: '2027-01-01' }, { id: 'r2', type: 'receipt', p: -145000, d: '2027-01-01' });
  assert.equal(planTable(t, p, '2027-01-05')[0].key, 'paid');
  assert.deepEqual(planDue(t, '2027-01-05'), { rent: 95000, instalment: 50000, total: 145000, due: '2027-02-01' }, 'then the next payment in the plan');
});
