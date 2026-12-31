// Staff notes (add, list, soft delete; role-gated; never shown to the customer) and the audit walk (P1-13): every new
// admin write route writes an ops_audit row with actor, action and target.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { staffByRole } from './admin-helpers.js';
import { DEMO } from '../src/server/seed.js';
import { WRITE_ROUTES } from '../src/server/admin/index.js';

let env, D, db, by, org, tid, other;
before(async () => {
  env = await start({ adminHost: null });
  D = env.app.deps; db = D.db;
  by = await staffByRole(env, ['support', 'rent', 'reviewer', 'manager', 'finance', 'owner']);
  const j = db.get('SELECT * FROM users WHERE email = ?', DEMO.tenant.email);
  org = j.org_id; tid = j.tenancy_id;
  other = db.all(`SELECT t.id, t.doc FROM tenancies t WHERE t.status = 'active' AND t.org_id = ? AND NOT EXISTS (SELECT 1 FROM users u WHERE u.tenancy_id = t.id)`, org).find(r => JSON.parse(r.doc).tenant?.email).id;
});
after(() => env.close());

test('notes: added by allowed roles, listed pinned first, read by detail roles, deleted softly by the author or a manager', async () => {
  const subject = `landlord:${org}`;
  assert.equal((await by.support.post('/api/v1/ops/notes', { subject, text: '' })).status, 400);
  assert.equal((await by.support.post('/api/v1/ops/notes', { subject, text: 'x'.repeat(2001) })).status, 400);
  assert.equal((await by.support.post('/api/v1/ops/notes', { subject: 'landlord:org_missing', text: 'Hi' })).status, 404);
  assert.equal((await by.support.post('/api/v1/ops/notes', { subject: 'planet:1', text: 'Hi' })).status, 400);
  const a = (await by.support.post('/api/v1/ops/notes', { subject, text: 'Prefers email. Called about seats on 31 Dec.' })).data;
  const b = (await by.rent.post('/api/v1/ops/notes', { subject, text: 'Pinned: verify identity with the postcode first.', pinned: true })).data;
  assert.equal((await by.reviewer.post('/api/v1/ops/notes', { subject, text: 'Reviewers read, not write' })).status, 403);
  const list = (await by.reviewer.get(`/api/v1/ops/notes?subject=${subject}`)).data;
  assert.deepEqual(list.notes.map(n => n.id), [b.id, a.id], 'pinned first');
  assert.equal(list.canWrite, false); assert.equal(list.notes[0].by, 'Rent Person');
  assert.equal((await by.rent.post(`/api/v1/ops/notes/${a.id}/delete`)).status, 403, "not the author's");
  assert.equal((await by.manager.post(`/api/v1/ops/notes/${a.id}/delete`)).status, 400, "a colleague's note needs a reason");
  assert.equal((await by.manager.post(`/api/v1/ops/notes/${a.id}/delete`, { reason: 'Duplicate of the case notes' })).status, 200);
  assert.equal((await by.rent.post(`/api/v1/ops/notes/${b.id}/delete`)).status, 200, 'the author deletes their own');
  assert.equal((await by.reviewer.get(`/api/v1/ops/notes?subject=${subject}`)).data.notes.length, 0);
  assert.ok(db.get('SELECT deleted_at FROM staff_notes WHERE id = ?', a.id).deleted_at, 'kept, marked deleted');
  // Never on the customer's side.
  const o = await env.client().owner();
  assert.ok(!JSON.stringify((await o.get('/api/state')).data).includes('Prefers email'));
});

test('P1-13: every new write route writes ops_audit (actor, action, target)', async () => {
  const c = D.ops.openCase({ key: 'audit-walk', type: 'support', team: 'support', priority: 'P3', title: 'Audit walk (FICTIONAL)', reason: 'Test', orgId: org, tenancyId: tid });
  db.run('UPDATE users SET verified = 0 WHERE org_id = ? AND role = ?', org, 'owner');
  const note = (await by.owner.post('/api/v1/ops/notes', { subject: `tenant:${tid}`, text: 'For the walk' })).data;
  // A support conversation (Session B routes) and a switch-on request to refuse.
  const cust = await env.client().tenant();
  const conv = (await cust.post('/api/support/conversations', { subject: 'Audit walk (FICTIONAL)', message: 'Hello' })).data.id;
  const act = D.ops.request({ ...db.get(`SELECT * FROM staff WHERE email = 'ops@rentwatch.example'`), roles: ['manager'], mfaOk: true }, 'switch_on', { key: 'refunds' }, 'Walk');
  // Inventory & repairs: the urgent repair booked in the demo (worked through), and the booked check-in (cancelled).
  const reqs = (await by.support.get('/api/v1/ops/requests?f.status=all&f.test=shown&limit=100')).data.items;
  const rep = reqs.find(x => x.kind === 'repair' && x.status === 'new'), inv = reqs.find(x => x.kind === 'inventory' && x.status === 'new');
  const lconv = (await (await env.client().owner()).post('/api/support/conversations', { subject: 'Walk: the boiler visit (FICTIONAL)', message: 'Hello' })).data;
  // Two paid repairs RentWatch cancels (FICTIONAL): one sent back by the second person (to correct), one approved while
  // refunds couldn't be sent (to send).
  const owner = await env.client().owner();
  const hg = db.get(`SELECT id FROM tenancies WHERE org_id = ? AND doc LIKE '%Hawthorn Grove%'`, org).id;
  const walkRep = async date => 'rep_' + (await owner.post(`/api/tenancies/${hg}/repairs`, { cat: 'doors', urgency: 'standard', problem: 'Walk: the back door lock sticks (FICTIONAL).', date, window: 'am', access: 'keys', method: 'card' })).data.result.id;
  const [toCorrect, toSend] = [await walkRep('2026-12-21'), await walkRep('2026-12-22')];
  for (const x of [toCorrect, toSend]) assert.equal((await by.support.post(`/api/v1/ops/requests/${x}/cancel`, { reason: 'Walk: nobody free' })).status, 200);
  const waiting = x => db.get(`SELECT id FROM ops_actions WHERE kind = 'booking_refund' AND status = 'pending' AND payload LIKE ?`, `%${x}%`).id;
  assert.equal((await by.finance.post(`/api/v1/ops/approvals/${waiting(toCorrect)}/decide`, { decision: 'rejected', reason: 'Walk: check the amount' })).status, 200);
  D.repo.mutate(hg, t => { t.repairs.find(r => r.id === toSend.slice(4)).order.status = 'refund_approved'; });
  const calls = {
    'POST /api/v1/ops/landlords/:id/resend-verification': [by.support, `/api/v1/ops/landlords/${org}/resend-verification`, {}],
    'POST /api/v1/ops/landlords/:id/end-sessions': [by.manager, `/api/v1/ops/landlords/${org}/end-sessions`, { reason: 'Walk' }],
    'POST /api/v1/ops/landlords/:id/resync-seats': [by.finance, `/api/v1/ops/landlords/${org}/resync-seats`, {}],
    'POST /api/v1/ops/landlords/:id/mark-test': [by.manager, `/api/v1/ops/landlords/${org}/mark-test`, { test: true, reason: 'Walk' }],
    'POST /api/v1/ops/tenants/:id/resend-invitation': [by.support, `/api/v1/ops/tenants/${other}/resend-invitation`, {}],
    'POST /api/v1/ops/tenants/:id/end-sessions': [by.support, `/api/v1/ops/tenants/${tid}/end-sessions`, { reason: 'Walk', caseId: c.id }],
    'POST /api/v1/ops/access': [by.support, '/api/v1/ops/access', { subjectKind: 'tenant', subjectId: tid, purpose: 'customer_request', ref: c.id }],
    'POST /api/v1/ops/notes': [by.support, '/api/v1/ops/notes', { subject: `landlord:${org}`, text: 'Walk note' }],
    'POST /api/v1/ops/notes/:id/delete': [by.owner, `/api/v1/ops/notes/${note.id}/delete`, {}],
    'POST /api/v1/ops/conversations': [by.support, '/api/v1/ops/conversations', { email: 'walk@example.com', subject: 'Walk', message: 'Logged email' }],
    'POST /api/v1/ops/conversations/:id/reply': [by.support, `/api/v1/ops/conversations/${conv}/reply`, { body: 'Walk reply' }],
    'POST /api/v1/ops/conversations/:id/note': [by.support, `/api/v1/ops/conversations/${conv}/note`, { body: 'Walk note' }],
    'POST /api/v1/ops/conversations/:id/assign': [by.support, `/api/v1/ops/conversations/${conv}/assign`, { to: 'me' }],
    'POST /api/v1/ops/conversations/:id/status': [by.support, `/api/v1/ops/conversations/${conv}/status`, { status: 'waiting_us' }],
    'POST /api/v1/ops/conversations/:id/priority': [by.support, `/api/v1/ops/conversations/${conv}/priority`, { priority: 'P2', reason: 'Walk' }],
    'POST /api/v1/ops/conversations/:id/tags': [by.support, `/api/v1/ops/conversations/${conv}/tags`, { add: ['walk'] }],
    'POST /api/v1/ops/conversations/:id/escalate': [by.support, `/api/v1/ops/conversations/${conv}/escalate`, { team: 'support', reason: 'Walk' }],
    'POST /api/v1/ops/approvals/:id/decide': [by.manager, `/api/v1/ops/approvals/${act.id}/decide`, { decision: 'rejected', reason: 'Walk' }],
    'POST /api/v1/ops/requests/:id/acknowledge': [by.support, `/api/v1/ops/requests/${rep.id}/acknowledge`, {}],
    'POST /api/v1/ops/requests/:id/assign': [by.support, `/api/v1/ops/requests/${rep.id}/assign`, { to: 'me' }],
    'POST /api/v1/ops/requests/:id/schedule': [by.support, `/api/v1/ops/requests/${rep.id}/schedule`, { date: rep.slot.date, window: rep.slot.window }],
    'POST /api/v1/ops/requests/:id/start': [by.support, `/api/v1/ops/requests/${rep.id}/start`, {}],
    'POST /api/v1/ops/requests/:id/complete': [by.support, `/api/v1/ops/requests/${rep.id}/complete`, { visited: '2026-12-18', outcome: 'fixed', work: 'Walk: replaced the pressure sensor.' }],
    'POST /api/v1/ops/requests/:id/cancel': [by.support, `/api/v1/ops/requests/${inv.id}/cancel`, { reason: 'Walk: clerk unavailable' }],
    'POST /api/v1/ops/requests/:id/link-conversation': [by.support, `/api/v1/ops/requests/${rep.id}/link-conversation`, { ref: lconv.ref }],
    'POST /api/v1/ops/requests/:id/conversation': [by.support, `/api/v1/ops/requests/${rep.id}/conversation`, { body: 'Walk: the engineer will call ahead.' }],
    'POST /api/v1/ops/requests/:id/refund/correct': [by.support, `/api/v1/ops/requests/${toCorrect}/refund/correct`, { note: 'Walk: amount checked' }],
    'POST /api/v1/ops/requests/:id/refund/send': [by.finance, `/api/v1/ops/requests/${toSend}/refund/send`, {}],
  };
  assert.deepEqual(Object.keys(calls).sort(), [...WRITE_ROUTES].sort(), 'the walk covers every new write route');
  for (const [route, [who, path, body]] of Object.entries(calls)) {
    // The landlord's own rule: invitations need a verified owner (the resend-verification step left them unverified).
    if (route.includes('resend-invitation')) db.run('UPDATE users SET verified = 1 WHERE org_id = ? AND role = ?', org, 'owner');
    const before = db.get('SELECT COUNT(*) AS n FROM ops_audit').n;
    const r = await who.post(path, body);
    assert.equal(r.status, 200, `${route}: ${JSON.stringify(r.data)}`);
    const rows = db.all('SELECT actor, action, target FROM ops_audit ORDER BY at DESC, rowid DESC LIMIT ?', db.get('SELECT COUNT(*) AS n FROM ops_audit').n - before);
    assert.ok(rows.some(x => x.actor.startsWith('stf_') && x.action && x.target), `${route} wrote no audit row with actor, action and target`);
  }
});
