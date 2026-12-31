// The Dashboard (docs/admin/PLAN.md 2.3, 3.4; acceptance P1-05 dashboard half, P1-11): figures with definitions, money
// tiles only for money roles, "No data" (null) when a source has no rows, test accounts left out, and one
// de-duplicated "Needs attention" list from every source, each item saying why and linking to the record.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, setClock } from './helpers.js';
import { staffByRole, staffClient } from './admin-helpers.js';
import { DEMO } from '../src/server/seed.js';
import { now } from '../src/shared/domain.js';

let env, D, db, by, org, ops2;
const tiles = (d, row = 'business') => Object.fromEntries((d[row]?.tiles || []).map(t => [t.key, t]));
before(async () => {
  env = await start({ adminHost: null });
  D = env.app.deps; db = D.db;
  by = await staffByRole(env, ['support', 'finance', 'readonly', 'engineering', 'rent', 'reviewer']);
  ops2 = await staffClient(env, 'ops@rentwatch.example', 'admin-demo-2026-ops');
  org = db.get('SELECT org_id FROM users WHERE email = ?', DEMO.owner.email).org_id;
});
after(() => env.close());

test('P1-11: every demo organisation is a test account, so business figures are "No data" (null) unless test accounts are included', async () => {
  const d = (await by.finance.get('/api/v1/ops/dashboard')).data;
  const b = tiles(d);
  for (const k of ['newLandlords', 'activeTenancies', 'payingLandlords', 'mrr', 'arrears', 'rentThrough']) assert.equal(b[k].value, null, `${k} is null without rows`);
  assert.ok(d.business.testAccounts >= 1);
  assert.ok(b.mrr.definition.includes('seats paid'), 'each tile carries its exact definition');
  const inc = tiles((await by.finance.get('/api/v1/ops/dashboard?test=include')).data);
  assert.ok(inc.activeTenancies.value > 0);
  assert.equal(typeof inc.payingLandlords.value, 'number');
  // A real (non-test) landlord counts by default once there is one.
  db.run('UPDATE orgs SET is_test = 0 WHERE id = ?', org);
  const real = tiles((await by.finance.get('/api/v1/ops/dashboard')).data);
  assert.equal(real.activeTenancies.value, db.get(`SELECT COUNT(*) AS n FROM tenancies WHERE org_id = ? AND status = 'active'`, org).n);
  assert.ok(real.arrears.value >= 0);
  db.run('UPDATE orgs SET is_test = 1 WHERE id = ?', org);
});

test('role gating: money tiles only for money roles (absent, not null); readonly gets counts only; no section without its capability', async () => {
  const fin = tiles((await by.finance.get('/api/v1/ops/dashboard?test=include')).data);
  assert.ok('mrr' in fin && 'rentThrough' in fin);
  const sup = (await by.support.get('/api/v1/ops/dashboard?test=include')).data;
  assert.ok(!('mrr' in tiles(sup)) && !('rentThrough' in tiles(sup)), 'support: no money tiles');
  assert.ok(!JSON.stringify(sup.business).includes('"money":true'));
  const ro = (await by.readonly.get('/api/v1/ops/dashboard?test=include')).data;
  assert.ok(ro.business && !('mrr' in tiles(ro)));
  assert.ok(!('approvals' in tiles(ro, 'service')) && !('openConversations' in tiles(ro, 'service')), 'readonly: no approvals or conversations');
  assert.equal(ro.queue, false);
  const eng = (await by.engineering.get('/api/v1/ops/dashboard')).data;
  assert.equal(eng.business, null, 'engineering has no customer figures');
  assert.ok('system' in tiles(eng, 'service'));
  assert.ok(['healthy', 'attention', 'down', 'no_data'].includes(tiles(eng, 'service').system.value));
  // Conversations tiles: null until there is a conversation; then counted.
  assert.equal(tiles(sup, 'service').openConversations.value, null);
});

test('P1-05 and the needs-attention sources: seats, conversations, approvals, failed messages and quarantine, each once', async () => {
  // A seat payment waiting for the bank (charge on activation) and a failed one.
  const active = db.get(`SELECT COUNT(*) AS n FROM tenancies WHERE org_id = ? AND status = 'active'`, org).n;
  D.billing.adopt(org, { plan: 'basic', seats: active });
  const draft = (id, address) => db.run('INSERT INTO tenancies (id, org_id, status, rev, doc, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', id, org, 'draft', 1,
    JSON.stringify({ address, postcode: 'LS6 2AB', ref: id.toUpperCase(), rent: 85000, tenant: { name: 'Robin Fictional', email: `${id}@example.com`, channel: 'email' } }), now(), now());
  draft('tny_dash_fail', '9 Declined Row, Leeds'); draft('tny_dash_sca', '7 Awaiting Row, Leeds');
  await assert.rejects(D.billing.buySeat(org, 'tny_dash_fail', { pay: true, sim: 'declined' }));
  await D.billing.buySeat(org, 'tny_dash_sca', { pay: true, sim: 'action' });
  // A conversation past its reply target, and one escalated to a case (listed once, as the conversation).
  const owner = await env.client().owner();
  const late = (await owner.post('/api/support/conversations', { topic: 'other', subject: 'Late one', message: 'Hello?' })).data;
  db.run('UPDATE support_conversations SET next_reply_due = ? WHERE id = ?', now() - 60e3, late.id);
  const esc = (await owner.post('/api/support/conversations', { topic: 'rent', subject: 'Escalated one', message: 'Refund?' })).data;
  db.run('UPDATE support_conversations SET next_reply_due = ? WHERE id = ?', now() + 30 * 60e3, esc.id);
  const rev = (await by.support.get(`/api/v1/ops/conversations/${esc.id}`)).data.rev;
  const k = (await by.support.post(`/api/v1/ops/conversations/${esc.id}/escalate`, { team: 'support', priority: 'P1', reason: 'Refund check', rev })).data;
  // An approval for someone else to decide; a failed message; a quarantined Stripe event.
  await ops2.post('/api/v1/ops/switches/refunds/enable', { reason: 'Turn refunds on for the pilot' });
  db.run(`INSERT INTO outbox (id, kind, channel, recipient, subject, body, status, dedupe_key, available_at, created_at, updated_at, last_error) VALUES ('ob_fail','notice','email','x@example.com','S','B','failed','dash-fail',?,?,?, 'Provider refused')`, now(), now(), now());
  db.run(`INSERT INTO stripe_inbox (id, scope, env, event_id, type, payload, state, received_at) VALUES ('ev_q','platform','test','evt_q','charge.dispute.created','{}','quarantined',?)`, now());

  const sup = (await by.support.get('/api/v1/ops/dashboard?test=include')).data;
  const keys = sup.attention.map(i => i.key);
  assert.equal(new Set(keys).size, keys.length, 'each record once');
  const lateItem = sup.attention.find(i => i.key === `conversation:${late.id}`);
  assert.equal(lateItem.why, 'Reply is past its target'); assert.equal(lateItem.tone, 'error'); assert.equal(lateItem.href, `#support/inbox/${late.id}`);
  assert.ok(keys.includes(`conversation:${esc.id}`)); assert.ok(!keys.includes(`case:${k.caseId}`), 'the escalated case is folded into its conversation');
  const sca = sup.attention.find(i => i.key === 'seat:tny_dash_sca');
  assert.match(sca.why, /Awaiting payment/); assert.equal(sca.href, `#landlords/${org}/billing`);
  assert.equal(sup.attention.find(i => i.key === 'seat:tny_dash_fail').why, 'Seat payment failed');
  assert.ok(!keys.includes('outbox-failed') && !keys.includes('quarantine'), 'support sees no platform items');
  assert.equal(tiles(sup, 'service').pastTarget.value, 1);
  // The approval shows for someone who can decide it (Priya: finance, reviewer, engineering), not for the requester.
  const fin = await staffClient(env, 'finance@rentwatch.example', 'admin-demo-2026-fin');
  const fd = (await fin.get('/api/v1/ops/dashboard')).data;
  const appr = fd.attention.find(i => i.kind === 'approval');
  assert.ok(appr && /Switch on/.test(appr.title) && appr.why === 'Waiting for your approval');
  assert.ok(fd.attention.some(i => i.key === 'outbox-failed') && fd.attention.some(i => i.key === 'quarantine'));
  assert.ok(!(await ops2.get('/api/v1/ops/dashboard')).data.attention.some(i => i.kind === 'approval'), 'not for the requester');
  // Errors first.
  const tones = fd.attention.map(i => i.tone);
  assert.deepEqual(tones, [...tones].sort((a, b) => ['error', 'warning', 'info'].indexOf(a) - ['error', 'warning', 'info'].indexOf(b)));
  // Test accounts left out by default: the demo landlord's seat items disappear.
  assert.ok(!(await by.support.get('/api/v1/ops/dashboard')).data.attention.some(i => i.kind === 'seat'));
  // Audited, one row per view.
  assert.ok(db.get(`SELECT id FROM ops_audit WHERE action = 'console.read.dashboard'`));
  setClock(Date.parse('2026-12-18T12:00:00Z'));
});
