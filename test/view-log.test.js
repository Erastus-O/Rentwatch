// Who has viewed the tenant's details (src/server/views.js; Founder, 30 Dec 2026: "Record all views"). Synthetic
// (FICTIONAL) demo data only; no network.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { start, advance } from './helpers.js';
import { DEMO_STAFF } from '../src/server/app.js';
import { DEMO } from '../src/server/seed.js';
import { DEMO_VERIFY } from '../src/server/verification.js';
import { issueReceipt } from '../src/server/receipts.js';
import { T0 } from '../src/shared/domain.js';

let env, D, tid;
before(async () => {
  env = await start({ adminHost: null }); D = env.app.deps;
  tid = D.db.get('SELECT tenancy_id FROM users WHERE email = ?', DEMO.tenant.email).tenancy_id;
});
after(() => env.close());

const rows = id => D.db.all('SELECT * FROM tenant_views WHERE tenancy_id = ? ORDER BY at', id);
const viewsOf = async c => (await c.get('/api/state')).data.tenancy.views;
const staffClient = async (email, password) => {
  const c = env.client();
  assert.equal((await c.post('/api/v1/ops/signin', { email, password })).status, 200);
  assert.equal((await c.post('/api/v1/ops/mfa', { code: '123456' })).status, 200);
  return c;
};
async function otherLandlord() {
  const c = env.client();
  await c.post('/api/auth/signup', { name: 'Other Viewer', email: 'other.viewer@example.com', password: 'long-password-2', terms: true, privacy: true });
  const si = await c.post('/api/auth/signin', { email: 'other.viewer@example.com', password: 'long-password-2' });
  assert.equal((await c.post('/api/auth/mfa', { pending: si.data.pending, code: si.data.demo.code })).status, 200);
  return c;
}

test('the landlord opening the tenancy page is logged once in 30 minutes; the portfolio and dashboard are not', async () => {
  D.db.run('DELETE FROM tenant_views');
  const o = await env.client().owner(), jordan = await env.client().tenant();
  await o.get('/api/state'); await o.get('/api/dashboard'); await o.get(`/api/tenancies/${tid}`);
  assert.equal(rows(tid).length, 0, 'loading the portfolio, the dashboard or the tenancy data writes nothing');
  assert.equal((await o.post(`/api/tenancies/${tid}/viewed`)).data.recorded, true);
  assert.equal((await o.post(`/api/tenancies/${tid}/viewed`)).data.recorded, false, 'the same person again within 30 minutes counts once');
  advance(29 * 60e3);
  await o.post(`/api/tenancies/${tid}/viewed`);
  assert.equal(rows(tid).length, 1);
  advance(2 * 60e3);
  await o.post(`/api/tenancies/${tid}/viewed`);
  assert.equal(rows(tid).length, 2, 'after 30 minutes it counts again');
  const v = await viewsOf(jordan);
  assert.equal(v.length, 2);
  assert.deepEqual(Object.keys(v[0]).sort(), ['at', 'what', 'who']);
  assert.deepEqual(v.map(x => [x.who, x.what]), [['Your landlord', 'Opened your tenancy details'], ['Your landlord', 'Opened your tenancy details']]);
  assert.ok(v[0].at > v[1].at, 'newest first');
});

test('documents, the statement and receipts the landlord opens are logged by name; their own insurance papers are not', async () => {
  D.db.run('DELETE FROM tenant_views');
  const o = await env.client().owner(), jordan = await env.client().tenant();
  issueReceipt(D.db, D.repo.load(tid), { amount: 95000, method: 'debit card', paidOn: T0(), toward: 'December rent', landlord: 'Demo landlord (fictional)' });
  const t = (await o.get(`/api/tenancies/${tid}`)).data;
  const dep = t.documents.find(d => d.kind === 'deposit' && d.status === 'current');
  assert.ok(dep, 'the demo deposit certificate');
  assert.equal((await o.get(`/api/tenancies/${tid}/documents/${dep.id}`)).status, 200);
  assert.equal((await o.get(`/api/tenancies/${tid}/documents/${dep.id}`)).status, 200, 'downloaded again at once');
  assert.equal((await o.get(`/api/tenancies/${tid}/statement.csv`)).status, 200);
  const rc = t.receipts[0];
  assert.ok(rc, 'a receipt');
  assert.equal((await o.get(`/api/receipts/${rc.id}`)).status, 200);
  // The landlord's own insurance papers are not the tenant's details.
  const pol = (await o.post(`/api/tenancies/${tid}/documents`, { kind: 'policy', name: 'policy.pdf', data: Buffer.from('%PDF-1.4 policy').toString('base64') })).data.document;
  assert.equal((await o.get(`/api/tenancies/${tid}/documents/${pol.id}`)).status, 200);
  const what = (await viewsOf(jordan)).map(v => v.what);
  assert.ok(what.includes(`Opened your deposit protection certificate and prescribed information: ${dep.name}`), what.join(' | '));
  assert.equal(what.filter(w => w.startsWith('Opened your deposit protection')).length, 1, 'deduplicated');
  assert.ok(what.includes('Downloaded your rent statement'));
  assert.ok(what.includes(`Downloaded your receipt ${rc.number}`), what.join(' | '));
  assert.ok(!what.some(w => /policy/i.test(w)), 'insurance papers are not logged');
});

test('staff opening the tenancy or a case about it show as "RentWatch staff", never by name', async () => {
  D.db.run('DELETE FROM tenant_views');
  const morgan = await staffClient(DEMO_STAFF[0].email, DEMO_STAFF[0].password), jordan = await env.client().tenant();
  assert.equal((await morgan.post('/api/v1/ops/access', { subjectKind: 'tenant', subjectId: tid, purpose: 'payment_investigation' })).status, 200);
  assert.equal((await morgan.get(`/api/v1/ops/tenancies/${tid}`)).status, 200);
  const c = D.ops.openCase({ key: 'viewlog:' + randomUUID(), type: 'support', team: 'support', priority: 'P3', title: 'Question about a receipt', reason: 'Synthetic test case', tenancyId: tid, actor: 'test' });
  assert.equal((await morgan.get(`/api/v1/cases/${c.id || c}`)).status, 200);
  const v = await viewsOf(jordan);
  assert.deepEqual(v.map(x => x.who), ['RentWatch staff', 'RentWatch staff']);
  assert.deepEqual(v.map(x => x.what).sort(), ['Opened a case about your tenancy', 'Opened your details (payment investigation)']);
  const all = JSON.stringify((await jordan.get('/api/state')).data);
  assert.ok(!all.includes(DEMO_STAFF[0].name), 'the staff member’s name never reaches the tenant');
  assert.ok(rows(tid).every(r => r.actor_name === 'RentWatch staff'));
});

test('the tenant’s own views are never logged', async () => {
  D.db.run('DELETE FROM tenant_views');
  const jordan = await env.client().tenant();
  const t = (await jordan.get(`/api/tenancies/${tid}`)).data;
  await jordan.get('/api/state');
  for (const d of t.documents) await jordan.get(`/api/tenancies/${tid}/documents/${d.id}`);
  await jordan.get(`/api/tenancies/${tid}/statement.csv`);
  assert.equal((await jordan.get(`/api/receipts/${t.receipts[0].id}`)).status, 200);
  assert.equal((await jordan.post(`/api/tenancies/${tid}/viewed`)).status, 404, 'the tenant can’t write to the log');
  assert.equal(rows(tid).length, 0);
  assert.deepEqual(t.views, []);
});

test('another landlord can neither write to the log nor read it', async () => {
  D.db.run('DELETE FROM tenant_views');
  const o = await env.client().owner();
  await o.post(`/api/tenancies/${tid}/viewed`);
  const dep = (await o.get(`/api/tenancies/${tid}`)).data.documents.find(d => d.kind === 'deposit');
  const other = await otherLandlord();
  assert.equal((await other.post(`/api/tenancies/${tid}/viewed`)).status, 404);
  assert.equal((await other.get(`/api/tenancies/${tid}/documents/${dep.id}`)).status, 404);
  assert.equal((await other.get(`/api/tenancies/${tid}/statement.csv`)).status, 404);
  assert.equal((await other.get(`/api/tenancies/${tid}`)).status, 404, 'nor read the tenancy or its log');
  assert.ok(!JSON.stringify((await other.get('/api/state')).data).includes('Opened your'));
  assert.equal(rows(tid).length, 1, 'only the tenancy’s own landlord wrote');
  // The landlord's own view of the tenancy doesn't carry the tenant's log either.
  assert.equal((await o.get(`/api/tenancies/${tid}`)).data.views, undefined);
  assert.equal(D.viewLog.landlord({ role: 'tenant', id: 'x', org_id: 'x' }, tid, 'Opened your tenancy details'), false);
});

test('while verification is in progress, the tenant sees the same list merged with the verification access log', async () => {
  const vt = D.db.get('SELECT tenancy_id FROM users WHERE email = ?', DEMO_VERIFY.email).tenancy_id;
  D.db.run('DELETE FROM tenant_views WHERE tenancy_id = ?', vt); D.db.run('DELETE FROM tv_access WHERE tenancy_id = ?', vt);
  const o = await env.client().owner(), riley = env.client();
  assert.equal((await riley.post('/api/auth/signin', { email: DEMO_VERIFY.email, password: DEMO_VERIFY.password })).status, 200);
  assert.deepEqual((await viewsOf(riley)), [], 'nothing yet');
  assert.equal((await o.get(`/api/verification/tenancies/${vt}`)).status, 200);
  advance(1000);
  assert.equal((await o.get(`/api/verification/tenancies/${vt}/checks/personal`)).status, 200);
  const S = (await riley.get('/api/state')).data;
  assert.ok(S.tenancy.locked);
  assert.deepEqual(S.tenancy.views.map(v => [v.who, v.what.replace(/:.*/, '')]), [['Your landlord', 'Opened your answers'], ['Your landlord', 'Opened your checks']]);
  assert.equal(S.verification.access.length, 1, 'the verification access log itself is unchanged');
});

test('deleting a tenancy removes who viewed it', async () => {
  const o = await env.client().owner();
  const pid = (await o.get('/api/state')).data.properties[0].id;
  const id = (await o.post('/api/tenancies', { propertyId: pid })).data.id;
  assert.equal((await o.post(`/api/tenancies/${id}/viewed`)).data.recorded, true);
  assert.equal(rows(id).length, 1);
  const t = (await o.get(`/api/tenancies/${id}`)).data;
  const r = await o.req('DELETE', `/api/tenancies/${id}`, { rev: t.rev, reason: 'mistake' }, { 'Idempotency-Key': randomUUID() });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(rows(id).length, 0);
});
