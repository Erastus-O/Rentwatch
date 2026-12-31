// Staff console workspaces: role scoping, masked search, holds with two-person release, developer decisions,
// investor unsubscribe, finance, staff access and safe job retries.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { DEMO_STAFF } from '../src/server/app.js';
import { DEMO } from '../src/server/seed.js';

let env, D, morgan, priya, eng, tid;
const staffClient = async (email, password) => {
  const c = env.client();
  assert.equal((await c.post('/api/v1/ops/signin', { email, password })).status, 200);
  assert.equal((await c.post('/api/v1/ops/mfa', { code: '123456' })).status, 200);
  return c;
};
before(async () => {
  env = await start({ adminHost: null });
  D = env.app.deps;
  morgan = await staffClient(DEMO_STAFF[0].email, DEMO_STAFF[0].password); // manager, rent, support
  priya = await staffClient(DEMO_STAFF[1].email, DEMO_STAFF[1].password); // finance, reviewer, engineering
  await D.ops.addStaff({ name: 'Ena', email: 'ena@rentwatch.test', password: 'engineering only 1', roles: ['engineering'] });
  eng = await staffClient('ena@rentwatch.test', 'engineering only 1');
  tid = D.db.get(`SELECT tenancy_id FROM users WHERE email = ?`, DEMO.tenant.email).tenancy_id;
});
after(() => env.close());

test('each person sees only their workspaces; Today lists urgent work and service health', async () => {
  assert.deepEqual((await morgan.get('/api/v1/ops/me')).data.workspaces, ['today', 'people', 'rent', 'investors', 'support', 'controls']);
  assert.deepEqual((await eng.get('/api/v1/ops/me')).data.workspaces, ['today', 'controls']);
  assert.equal((await eng.get('/api/v1/ops/search?q=leeds')).status, 403, 'engineering sees job metadata, not customers');
  const t = (await morgan.get('/api/v1/ops/today')).data;
  assert.ok(Array.isArray(t.unassignedUrgent) && t.health && 'failedMessages' in t.health);
});

test('search: an exact email shows the record; a text search masks emails; nothing is merged by email', async () => {
  const exact = (await morgan.get('/api/v1/ops/search?q=' + encodeURIComponent(DEMO.tenant.email))).data;
  assert.equal(exact.exact, true);
  assert.ok(exact.results.some(r => r.kind === 'tenant' && r.email === DEMO.tenant.email));
  const text = (await morgan.get('/api/v1/ops/search?q=hawthorn')).data;
  assert.ok(text.results.some(r => r.kind === 'tenancy'));
  assert.equal((await morgan.get('/api/v1/ops/search?q=ab')).status, 400);
  assert.ok(D.db.get(`SELECT id FROM ops_audit WHERE action = 'console.search'`), 'searches are logged');
});

test('a tenancy shows ledger, holds and delivery history with masked contact; a hold needs a second person to release', async () => {
  // The rent account needs a purpose window first (admin plan 3.7): 428 without one.
  assert.equal((await morgan.get(`/api/v1/ops/tenancies/${tid}`)).status, 428);
  assert.equal((await morgan.post('/api/v1/ops/access', { subjectKind: 'tenant', subjectId: tid, purpose: 'payment_investigation' })).status, 200);
  const v = (await morgan.get(`/api/v1/ops/tenancies/${tid}`)).data;
  assert.ok(v.ledger.length && 'balance' in v && Array.isArray(v.deliveries));
  assert.match(v.tenant.email, /•••@/);
  const h = await morgan.post(`/api/v1/ops/tenancies/${tid}/holds`, { reason: 'Checking a disputed receipt' });
  assert.equal(h.status, 200);
  const req = await morgan.post(`/api/v1/ops/holds/${h.data.id}/release`, { reason: 'Receipt verified' });
  assert.equal(req.status, 200); assert.equal(req.data.status, 'pending');
  assert.equal((await morgan.post(`/api/v1/ops/actions/${req.data.id}/decide`, { decision: 'approved' })).status, 403, 'not your own request');
  assert.equal((await priya.post(`/api/v1/ops/actions/${req.data.id}/decide`, { decision: 'approved' })).status, 200);
  assert.ok(D.db.get('SELECT cleared FROM holds WHERE id = ?', h.data.id).cleared, 'released once approved');
});

test('developer requests: decide with a reason; investor updates: unsubscribe by exact email', async () => {
  await D.investments.requestAccess({ name: 'Ann Dev', email: 'ann@devco.example', role: 'Director', company: 'DevCo Ltd', stage: 'planning', privacy: 'developer-access-2026-12' });
  const list = (await priya.get('/api/v1/ops/developer-requests')).data;
  const r = list.find(x => x.company === 'DevCo Ltd');
  assert.match(r.email, /•••@/);
  assert.equal((await priya.post(`/api/v1/ops/developer-requests/${r.id}/decide`, { decision: 'changes' })).status, 400, 'reason required');
  const d = await priya.post(`/api/v1/ops/developer-requests/${r.id}/decide`, { decision: 'changes', note: 'Authority letter name differs from the director' });
  assert.equal(d.data.status, 'corrections');
  assert.equal((await morgan.get('/api/v1/ops/developer-requests')).status, 403, 'not a verification role');
  await D.investments.subscribe({ email: 'visitor@example.com', consent: true });
  assert.equal((await morgan.post('/api/v1/ops/investors/unsubscribe', { email: 'visitor@example.com' })).status, 200);
  assert.equal(D.db.get(`SELECT status FROM investor_updates WHERE email = 'visitor@example.com'`).status, 'unsubscribed');
});

test('finance shows subscriptions apart from client money; staff access is manager-only and revocation is immediate', async () => {
  const f = (await priya.get('/api/v1/ops/finance')).data;
  assert.ok(Array.isArray(f.subscriptions) && Array.isArray(f.reports) && /never counts as RentWatch income/.test(f.note));
  assert.equal((await priya.post('/api/v1/ops/staff', { name: 'X', email: 'x@rentwatch.test', roles: ['support'] })).status, 403);
  const added = await morgan.post('/api/v1/ops/staff', { name: 'Sam', email: 'sam@rentwatch.test', roles: ['support'] });
  assert.equal(added.status, 200); assert.ok(added.data.oneTimePassword.length >= 12);
  const sam = await staffClient('sam@rentwatch.test', added.data.oneTimePassword);
  assert.equal((await sam.get('/api/v1/ops/me')).status, 200);
  assert.equal((await morgan.post(`/api/v1/ops/staff/${added.data.id}`, { active: false })).status, 200);
  assert.equal((await sam.get('/api/v1/ops/me')).status, 401, 'signed out at once');
  const me = (await morgan.get('/api/v1/ops/me')).data;
  assert.equal((await morgan.post(`/api/v1/ops/staff/${me.id}`, { active: false })).status, 400, 'not yourself');
  assert.ok((await morgan.get('/api/v1/ops/audit')).data.some(a => a.action === 'staff.deactivate'));
  assert.equal((await eng.get('/api/v1/ops/audit')).status, 403);
});

test('failed jobs: a failed message can be retried, a sign-in code never', async () => {
  const id1 = D.outbox.enqueue({ kind: 'developerReceipt', channel: 'email', recipient: 'a@example.com', subject: 's', body: 'b', dedupe: 'job-1' });
  const id2 = D.outbox.enqueue({ kind: 'mfa', channel: 'email', recipient: 'a@example.com', subject: 's', body: 'b', dedupe: 'job-2' });
  D.db.run(`UPDATE outbox SET status = 'failed', last_error = 'x' WHERE id IN (?, ?)`, id1, id2);
  const jobs = (await eng.get('/api/v1/ops/jobs')).data;
  assert.ok(jobs.messages.some(m => m.id === id1));
  assert.equal((await eng.post(`/api/v1/ops/jobs/message/${id1}/retry`)).status, 200);
  assert.equal(D.db.get('SELECT status FROM outbox WHERE id = ?', id1).status, 'queued');
  assert.equal((await eng.post(`/api/v1/ops/jobs/message/${id2}/retry`)).status, 400);
});
