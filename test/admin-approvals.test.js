// Readable approvals (docs/admin/PLAN.md 2.8, critique item 2): each two-person action as a sentence with who asked,
// what changes, the records it touches, the reason and how long it stays open; never raw JSON. Refusing needs a reason;
// the requester can't approve their own request.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { staffClient } from './admin-helpers.js';
import { DEMO } from '../src/server/seed.js';

let env, D, db, ops2, fin;
before(async () => {
  env = await start({ adminHost: null });
  D = env.app.deps; db = D.db;
  ops2 = await staffClient(env, 'ops@rentwatch.example', 'admin-demo-2026-ops'); // manager, rent, support
  fin = await staffClient(env, 'finance@rentwatch.example', 'admin-demo-2026-fin'); // finance, reviewer, engineering
});
after(() => env.close());

test('a switch-on request reads as a sentence with facts, never JSON; the requester sees it as theirs', async () => {
  const req = (await ops2.post('/api/v1/ops/switches/refunds/enable', { reason: 'Pilot refunds for two landlords' })).data;
  const list = (await fin.get('/api/v1/ops/approvals')).data.items;
  const a = list.find(x => x.id === req.id);
  assert.equal(a.sentence, 'Switch on “Submitting approved refunds to Stripe”.');
  assert.equal(a.requestedBy, 'Morgan Hale'); assert.equal(a.reason, 'Pilot refunds for two landlords');
  assert.ok(a.facts.some(([k]) => k === 'What changes')); assert.match(a.expiry, /doesn’t expire/);
  assert.equal(a.canDecide, true); assert.deepEqual(a.whoCanApprove, ['manager', 'engineering']);
  assert.ok(!JSON.stringify(a).includes('"key":"refunds"'), 'no raw payload');
  const mine = (await ops2.get('/api/v1/ops/approvals')).data.items.find(x => x.id === req.id);
  assert.equal(mine.mine, true); assert.equal(mine.canDecide, false);
  assert.equal((await ops2.post(`/api/v1/ops/approvals/${req.id}/decide`, { decision: 'approved' })).status, 403, "can't approve your own");
  // Refusing needs a reason, which is kept with the decision.
  assert.equal((await fin.post(`/api/v1/ops/approvals/${req.id}/decide`, { decision: 'rejected' })).status, 400);
  assert.equal((await fin.post(`/api/v1/ops/approvals/${req.id}/decide`, { decision: 'rejected', reason: 'Wait for the CLO review of refunds wording' })).data.status, 'rejected');
  const done = (await ops2.get('/api/v1/ops/approvals?status=decided')).data.items.find(x => x.id === req.id);
  assert.equal(done.status, 'rejected'); assert.equal(done.decisionNote, 'Wait for the CLO review of refunds wording'); assert.equal(done.approvedBy, 'Priya Shah');
  assert.ok(db.get(`SELECT id FROM ops_audit WHERE action = 'action.reject' AND target = ? AND detail LIKE '%CLO review%'`, req.id));
});

test('a hold release names the tenancy, the hold and links to the record', async () => {
  const tid = db.get('SELECT tenancy_id FROM users WHERE email = ?', DEMO.tenant.email).tenancy_id;
  db.run(`INSERT INTO holds (id, tenancy_id, type, reason, opened_at, opened_by) VALUES ('hold_app', ?, 'staff_review', 'Possible duplicate payment (FICTIONAL)', ?, 'stf_x')`, tid, Date.now());
  const req = (await ops2.post('/api/v1/ops/holds/hold_app/release', { reason: 'Duplicate ruled out' })).data;
  const a = (await fin.get('/api/v1/ops/approvals')).data.items.find(x => x.id === req.id);
  assert.match(a.sentence, /^Release the staff review hold on /);
  assert.ok(a.facts.some(([k, v]) => k === 'Hold reason' && v.includes('duplicate')));
  assert.equal(a.records[0].href, `#tenants/${tid}/overview`);
  assert.equal((await fin.post(`/api/v1/ops/approvals/${req.id}/decide`, { decision: 'approved' })).data.status, 'done');
  assert.ok(db.get(`SELECT cleared FROM holds WHERE id = 'hold_app'`).cleared);
});

test('an unknown kind still reads as words, with its fields labelled', () => {
  const d = D.admin.approvals.describe({ id: 'act_x', kind: 'future_thing', payload: JSON.stringify({ planName: 'Basic', count: 3 }), reason: 'Because', requested_by: 'stf_none', created_at: 1, status: 'pending' });
  assert.equal(d.sentence, 'Future thing.');
  assert.deepEqual(d.facts, [['Plan Name', 'Basic'], ['Count', '3']]);
});
