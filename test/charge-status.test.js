import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start, tenancyByAddress } from './helpers.js';
import { chargeStatuses } from '../src/shared/domain.js';
import { uid } from '../src/server/repo.js';

// Each rent charge is Confirmed, Clearing, Part-payment or Declined; payments count against the oldest rent first.
test('rent charge statuses', () => {
  const t = { entries: [
    { id: 'c1', type: 'charge', p: 1000, d: '2026-10-01' }, { id: 'c2', type: 'charge', p: 1000, d: '2026-11-01' },
    { id: 'c3', type: 'charge', p: 1000, d: '2026-12-01' }, { id: 'c4', type: 'charge', p: 1000, d: '2026-12-18' },
    { id: 'r1', type: 'receipt', p: -1000, d: '2026-10-01' }, { id: 'r2', type: 'receipt', p: -1400, d: '2026-11-02' },
  ] };
  const pays = [{ id: 'p2', entryId: 'r2', state: 'pending', availableOn: '2026-11-05' },
    { id: 'p3', entryId: null, state: 'failed', amount: 1000, paidOn: '2026-12-02', method: 'card' }];
  const s = chargeStatuses(t, pays, '2026-12-18');
  assert.equal(s.c1.key, 'confirmed');
  assert.equal(s.c2.key, 'clearing', 'paid in full by a payment still clearing');
  assert.equal(s.c3.key, 'partial'); assert.equal(s.c3.paid, 400); assert.equal(s.c3.due, 600);
  assert.equal(s.c3.failed.length, 1, 'the failed attempt is shown against the rent it was for');
  assert.equal(s.c4.key, null, 'due today with no payment yet: no status');
  assert.equal(chargeStatuses(t, pays, '2026-12-19').c4.key, 'declined', 'nothing received by the due date');
  assert.deepEqual(s.c2.from.map(f => [f.entry.id, f.amount]), [['r2', 1000]]);
  assert.deepEqual(s.c3.from.map(f => [f.entry.id, f.amount]), [['r2', 400]]);
});

// Leah's rent is due today (18 December). A declined or part payment flags the shortfall at once, not tomorrow.
async function payToday(outcome, amount) {
  const env = await start();
  const o = await env.client().owner(), { db, payments, repo } = env.app.deps;
  const leah = await tenancyByAddress(o, 'Flat 2, 88');
  // The demo has today's rent already paid: take that payment out so today's rent is owed.
  const paid = db.get(`SELECT id FROM ledger WHERE tenancy_id = ? AND type = 'receipt' AND effective_date = '2026-12-18'`, leah.id);
  db.run('DELETE FROM payments WHERE entry_id = ?', paid.id); db.run('DELETE FROM ledger WHERE id = ?', paid.id);
  repo.mutate(leah.id, () => {});
  assert.equal(repo.load(leah.id).rec.state, 'none', 'rent due today is not a shortfall yet');
  const id = 'pay_' + uid(), ts = Date.now();
  db.run(`INSERT INTO payments (id, org_id, tenancy_id, user_id, amount, method, status, provider, created_at, updated_at) VALUES (?,?,?,NULL,?, 'card', 'pending', 'demo', ?, ?)`, id, repo.load(leah.id).orgId, leah.id, amount, ts, ts);
  payments.settle(id, outcome);
  const t = repo.load(leah.id);
  env.close();
  return { t };
}
test('a declined payment on the due date is a shortfall at once', async () => {
  const { t } = await payToday('failed', 99000);
  assert.equal(t.rec.state, 'unmatched');
  assert.ok(t.notices.some(n => n.kind === 'shortfall'), 'the tenant is told');
});
test('a part payment on the due date is a shortfall at once', async () => {
  const { t } = await payToday('succeeded', 50000);
  assert.equal(t.rec.state, 'unmatched');
  const today = t.entries.find(e => e.type === 'charge' && e.d === '2026-12-18');
  assert.equal(chargeStatuses(t)[today.id].key, 'partial');
});
