// Tenants (docs/admin/PLAN.md 2.5; acceptance P1-04): the masked list and overview, the rent account behind a purpose
// window with one line in the tenant's view log (the purpose, never the staff member), invitations, actions.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { staffByRole } from './admin-helpers.js';
import { DEMO } from '../src/server/seed.js';

let env, D, db, by, tid, jordan;
before(async () => {
  env = await start({ adminHost: null });
  D = env.app.deps; db = D.db;
  by = await staffByRole(env, ['support', 'rent', 'finance', 'compliance', 'manager']);
  jordan = db.get('SELECT * FROM users WHERE email = ?', DEMO.tenant.email);
  tid = jordan.tenancy_id;
});
after(() => env.close());
const views = async () => (await (await env.client().tenant()).get('/api/state')).data;

test('the list: masked emails, account state, flags; filters, sorts and search', async () => {
  const all = (await by.support.get('/api/v1/ops/tenants?limit=100')).data;
  assert.ok(all.total >= 5);
  const j = all.items.find(x => x.id === tid);
  assert.equal(j.account, 'joined'); assert.match(j.email, /•••@example\.com/); assert.equal(j.landlord, 'Patel Homes, Leeds');
  assert.ok(!JSON.stringify(all).includes(DEMO.tenant.email), 'no full email in the list');
  assert.equal(typeof j.balance, 'number', 'support has the rent-account capability');
  assert.ok(!('balance' in (await by.compliance.get('/api/v1/ops/tenants?limit=100')).data.items[0]), 'compliance: flags, no balance');
  assert.ok((await by.support.get('/api/v1/ops/tenants?f.account=joined')).data.items.every(x => x.account === 'joined'));
  assert.ok((await by.support.get('/api/v1/ops/tenants?f.arrears=yes')).data.items.every(x => x.inArrears));
  assert.equal((await by.support.get('/api/v1/ops/tenants?q=' + encodeURIComponent(DEMO.tenant.email))).data.items[0].id, tid, 'exact email');
  assert.equal((await by.support.get('/api/v1/ops/tenants?q=jordan')).data.items[0].id, tid, 'name');
  assert.ok((await by.support.get('/api/v1/ops/tenants?q=' + encodeURIComponent('ls62qt'))).data.items.some(x => x.id === tid), 'postcode, spaces ignored');
  assert.equal((await by.support.get('/api/v1/ops/tenants?sort=-balance')).status, 200);
  assert.equal((await by.compliance.get('/api/v1/ops/tenants?sort=-balance')).status, 400);
  assert.equal((await by.support.get('/api/v1/ops/tenants?f.account=ghost')).status, 400);
});

test('overview is masked and never shows the reason for paused contact', async () => {
  const doc = JSON.parse(db.get('SELECT doc FROM tenancies WHERE id = ?', tid).doc);
  db.run('UPDATE tenancies SET doc = ? WHERE id = ?', JSON.stringify({ ...doc, pause: { reason: 'unsafe', note: 'PRIVATE REASON TEXT', since: Date.now(), by: jordan.id } }), tid);
  const o = (await by.support.get(`/api/v1/ops/tenants/${tid}`)).data;
  assert.equal(o.contact, 'paused'); assert.equal(o.facts.paused.by, 'The tenant');
  assert.ok(!JSON.stringify(o).includes('PRIVATE REASON TEXT') && !JSON.stringify(o).includes(DEMO.tenant.email));
  assert.equal(o.tenancy.landlord, 'Patel Homes, Leeds'); assert.equal(o.window, null);
  db.run('UPDATE tenancies SET doc = ? WHERE id = ?', JSON.stringify(doc), tid);
});

test('P1-04: the Tenancy tab needs a purpose; opening it writes one view-log line with the purpose and nothing about who', async () => {
  db.run('DELETE FROM tenant_views');
  const path = `/api/v1/ops/tenants/${tid}/tenancy`;
  const no = await by.rent.get(path);
  assert.equal(no.status, 428); assert.equal(no.data.purposeRequired, true); assert.equal(no.data.subjectKind, 'tenant');
  assert.equal((await by.rent.post('/api/v1/ops/access', { subjectKind: 'tenant', subjectId: tid, purpose: 'payment_investigation', note: 'Matching a reported payment' })).status, 200);
  const v = await by.rent.get(path);
  assert.equal(v.status, 200); assert.ok(v.data.ledger.length); assert.equal(v.data.purpose, 'payment investigation');
  await by.rent.get(path); await by.rent.get(path); // repeated opens in the same window
  const rows = db.all('SELECT * FROM tenant_views WHERE tenancy_id = ?', tid);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].what, 'Opened your details (payment investigation)');
  assert.equal(rows[0].actor_name, 'RentWatch staff');
  const state = JSON.stringify(await views());
  assert.ok(state.includes('Opened your details (payment investigation)'));
  assert.ok(!state.includes('Rent Person'), "the staff member's name never reaches the tenant");
  assert.ok(db.get(`SELECT id FROM ops_audit WHERE action = 'console.read.tenancy' AND target = ? AND purpose = 'payment_investigation'`, tid));
  // Finance may read the rent account through Tenants (it couldn't on the old route); manager may not.
  assert.equal((await by.manager.get(path)).status, 403);
  await by.finance.post('/api/v1/ops/access', { subjectKind: 'tenant', subjectId: tid, purpose: 'payment_investigation' });
  assert.equal((await by.finance.get(path)).status, 200);
});

test('contact details behind the window; invitations list states, never codes', async () => {
  assert.equal((await by.support.get(`/api/v1/ops/tenants/${tid}/contact`)).status, 428);
  const c = D.ops.openCase({ key: 'tenant-contact', type: 'support', team: 'support', priority: 'P3', title: 'Tenant asks (FICTIONAL)', reason: 'Test', tenancyId: tid });
  await by.support.post('/api/v1/ops/access', { subjectKind: 'tenant', subjectId: tid, purpose: 'customer_request', ref: c.id });
  assert.equal((await by.support.get(`/api/v1/ops/tenants/${tid}/contact`)).data.email, DEMO.tenant.email);
  const inv = (await by.support.get(`/api/v1/ops/tenants/${tid}/invitations`)).data.items;
  assert.ok(inv.every(i => ['open', 'used', 'cancelled', 'expired'].includes(i.state) && !('hash' in i) && !('code' in i)));
  const sup = (await by.support.get(`/api/v1/ops/tenants/${tid}/support`)).data;
  assert.ok(sup.cases.some(x => x.id === c.id));
});

test('resend invitation runs the landlord’s invite rules; end sessions needs a case for support', async () => {
  // A tenant who hasn't joined: an active tenancy of the demo landlord without a tenant account.
  const other = db.all(`SELECT t.id FROM tenancies t WHERE t.status = 'active' AND t.org_id = ? AND NOT EXISTS (SELECT 1 FROM users u WHERE u.tenancy_id = t.id)`, jordan.org_id)
    .map(r => r.id).find(id => JSON.parse(db.get('SELECT doc FROM tenancies WHERE id = ?', id).doc).tenant?.email);
  assert.ok(other, 'fixture: an un-joined tenant');
  const before = db.get('SELECT COUNT(*) AS n FROM invites WHERE tenancy_id = ?', other).n;
  const r = await by.support.post(`/api/v1/ops/tenants/${other}/resend-invitation`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(db.get('SELECT COUNT(*) AS n FROM invites WHERE tenancy_id = ?', other).n, before + 1);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM invites WHERE tenancy_id = ? AND used_at IS NULL AND cancelled_at IS NULL', other).n, 1, 'earlier invitations stop working');
  assert.ok(!('code' in r.data), 'staff never see the code');
  assert.ok(db.get(`SELECT id FROM audit WHERE tenancy_id = ? AND actor = 'RentWatch support'`, other), "the landlord's trail says RentWatch support sent it");
  assert.equal((await by.support.post(`/api/v1/ops/tenants/${tid}/resend-invitation`)).status, 400, 'already joined');
  assert.equal((await by.rent.post(`/api/v1/ops/tenants/${other}/resend-invitation`)).status, 403);

  const t = await env.client().tenant();
  assert.equal((await by.support.post(`/api/v1/ops/tenants/${tid}/end-sessions`, { reason: 'Lost phone' })).status, 400);
  const c = D.ops.openCase({ key: 'tenant-signout', type: 'support', team: 'support', priority: 'P2', title: 'Lost phone (FICTIONAL)', reason: 'Test', tenancyId: tid });
  assert.equal((await by.support.post(`/api/v1/ops/tenants/${tid}/end-sessions`, { reason: 'Lost phone', caseId: c.id })).status, 200);
  assert.equal((await t.get('/api/state')).status, 401);
});
