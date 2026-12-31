// Role scoping for the admin platform (decision D1, 31 Dec 2026; acceptance P1-02 and P1-15). Each role sees and does
// only what its work needs: the matrix in src/server/admin/policy.js, checked route by route. `owner` holds every
// capability but can't approve their own request; `readonly` sees counts and masked lists, never a record or an action.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { staffByRole, staffClient, ALL_ROLES } from './admin-helpers.js';
import { DEMO_STAFF } from '../src/server/app.js';
import { DEMO } from '../src/server/seed.js';
import { CAN } from '../src/server/admin/policy.js';

let env, D, by, org, tid;
before(async () => {
  env = await start({ adminHost: null });
  D = env.app.deps;
  by = await staffByRole(env);
  org = D.db.get(`SELECT org_id FROM users WHERE email = ?`, DEMO.owner.email).org_id;
  tid = D.db.get(`SELECT tenancy_id FROM users WHERE email = ?`, DEMO.tenant.email).tenancy_id;
});
after(() => env.close());

const allowed = cap => new Set([...CAN[cap], 'owner']);
const READS = () => [
  ['landlords.list', '/api/v1/ops/landlords'],
  ['landlords.detail', `/api/v1/ops/landlords/${org}`],
  ['landlords.detail', `/api/v1/ops/landlords/${org}/tenancies`],
  ['landlords.detail', `/api/v1/ops/landlords/${org}/activity`],
  ['landlords.detail', `/api/v1/ops/landlords/${org}/support`],
  ['landlords.billing', `/api/v1/ops/landlords/${org}/billing`],
  ['onboarding.list', '/api/v1/ops/onboarding-drafts'],
  ['tenants.list', '/api/v1/ops/tenants'],
  ['tenants.detail', `/api/v1/ops/tenants/${tid}`],
  ['tenants.detail', `/api/v1/ops/tenants/${tid}/invitations`],
  ['tenants.detail', `/api/v1/ops/tenants/${tid}/support`],
  ['notes.read', `/api/v1/ops/notes?subject=landlord:${org}`],
];

test('every read route answers 403 to roles without its capability, and 200 to roles with it', async () => {
  for (const [cap, path] of READS()) for (const r of ALL_ROLES) {
    const st = (await by[r].get(path)).status;
    if (allowed(cap).has(r)) assert.equal(st, 200, `${r} ${path}`);
    else assert.equal(st, 403, `${r} should be refused ${path}`);
  }
});

test('purpose-gated reads: 403 without the capability, 428 with it but no purpose window', async () => {
  for (const [cap, path] of [['tenants.ledger', `/api/v1/ops/tenants/${tid}/tenancy`], ['tenants.contact', `/api/v1/ops/tenants/${tid}/contact`], ['landlords.contact', `/api/v1/ops/landlords/${org}/contact`]])
    for (const r of ALL_ROLES) assert.equal((await by[r].get(path)).status, allowed(cap).has(r) ? 428 : 403, `${r} ${path}`);
  for (const r of ALL_ROLES) {
    const st = (await by[r].post('/api/v1/ops/access', { subjectKind: 'tenant', subjectId: tid, purpose: 'quality_check' })).status;
    assert.equal(st, allowed('access.open').has(r) && allowed('tenants.detail').has(r) ? 200 : 403, `${r} opening a window`);
  }
});

test('actions are refused to roles without them (re-sync seats: finance and owner only)', async () => {
  for (const r of ALL_ROLES) {
    const resync = (await by[r].post(`/api/v1/ops/landlords/${org}/resync-seats`)).status;
    assert.equal(resync, allowed('landlords.resync_seats').has(r) ? 200 : 403, `${r} resync`);
    const test = (await by[r].post(`/api/v1/ops/landlords/${org}/mark-test`, { test: true, reason: 'Fixture' })).status;
    assert.equal(test, allowed('landlords.mark_test').has(r) ? 200 : 403, `${r} mark test`);
    const note = (await by[r].post('/api/v1/ops/notes', { subject: `tenant:${tid}`, text: `Note by ${r}` })).status;
    assert.equal(note, allowed('notes.write').has(r) ? 200 : 403, `${r} note`);
  }
});

test('readonly: masked lists only (initials, postcode district, no balance), no case queue, no approvals', async () => {
  const ro = by.readonly;
  const me = (await ro.get('/api/v1/ops/me')).data;
  assert.deepEqual(me.sections, ['dashboard', 'landlords', 'tenants']);
  const t = (await ro.get('/api/v1/ops/tenants?q=' + encodeURIComponent('LS3 1HS'))).data.items[0];
  assert.match(t.name, /^([A-Z]\. ?)+$/, 'initials only');
  assert.ok(!('email' in t) && !('address' in t) && !('balance' in t) && !('userId' in t));
  assert.equal(t.postcode, 'LS3');
  assert.equal(typeof t.inArrears, 'boolean');
  assert.equal((await ro.get('/api/v1/ops/tenants?sort=-balance')).status, 400, 'no sorting by a figure it can not see');
  assert.equal((await ro.get('/api/v1/ops/queue')).status, 403);
  const today = (await ro.get('/api/v1/ops/today')).data;
  assert.equal(today.queue, false); assert.equal(today.pendingApprovals, null);
  assert.ok(today.counts && typeof today.counts.landlords === 'number');
  assert.equal((await ro.get('/api/v1/ops/actions')).status, 200, 'the list call exists, but readonly can approve nothing:');
  assert.equal((await ro.post('/api/v1/ops/switches/rent_collection/pause', { reason: 'x' })).status, 403);
  assert.equal((await ro.get('/api/v1/ops/search?q=leeds')).status, 403);
});

test('owner: every section and capability, but never approves their own request; only an owner gives the owner role', async () => {
  const me = (await by.owner.get('/api/v1/ops/me')).data;
  assert.deepEqual(me.sections, ['dashboard', 'support', 'landlords', 'tenants', 'inventory', 'developers', 'investors', 'lettings', 'finance', 'system'], 'Lettings runs on this demo server');
  assert.deepEqual(new Set(me.can), new Set(Object.keys(CAN)));
  const req = (await by.owner.post('/api/v1/ops/switches/partner_sharing/enable', { reason: 'Owner asks' })).data;
  assert.equal((await by.owner.post(`/api/v1/ops/actions/${req.id}/decide`, { decision: 'approved' })).status, 403, 'not their own');
  assert.equal((await by.manager.post(`/api/v1/ops/actions/${req.id}/decide`, { decision: 'rejected' })).status, 200);
  // A manager can't make anyone an owner, themselves included.
  const morgan = await staffClient(env, DEMO_STAFF[0].email, DEMO_STAFF[0].password);
  const morganId = D.db.get('SELECT id FROM staff WHERE email = ?', DEMO_STAFF[0].email).id;
  assert.equal((await morgan.post(`/api/v1/ops/staff/${morganId}`, { roles: ['manager', 'owner'] })).status, 403);
  assert.equal((await morgan.post('/api/v1/ops/staff', { name: 'New Owner', email: 'new.owner@rentwatch.test', roles: ['owner'] })).status, 403);
  const added = await by.owner.post('/api/v1/ops/staff', { name: 'Second Owner', email: 'second.owner@rentwatch.test', roles: ['owner'] });
  assert.equal(added.status, 200);
  assert.equal((await by.owner.post('/api/v1/ops/staff', { name: 'Mixed', email: 'mixed@rentwatch.test', roles: ['readonly', 'support'] })).status, 200, 'create accepts it…');
  const mixed = D.db.get(`SELECT id FROM staff WHERE email = 'mixed@rentwatch.test'`).id;
  assert.equal((await by.owner.post(`/api/v1/ops/staff/${mixed}`, { roles: ['readonly', 'support'] })).status, 400, '…but read-only stands alone when roles are set');
});

test('each role sees only its sections; me lists the held-back areas (P1-15)', async () => {
  const sections = async r => (await by[r].get('/api/v1/ops/me')).data.sections;
  assert.deepEqual(await sections('engineering'), ['dashboard', 'support', 'system']);
  assert.deepEqual(await sections('verification'), ['dashboard', 'support', 'developers', 'lettings'], 'Lettings runs on this demo server');
  assert.deepEqual(await sections('finance'), ['dashboard', 'support', 'landlords', 'tenants', 'inventory', 'lettings', 'finance']);
  assert.deepEqual(await sections('support'), ['dashboard', 'support', 'landlords', 'tenants', 'inventory', 'investors']);
  const prev = process.env.RW_HOLD_BACK;
  process.env.RW_HOLD_BACK = 'lettings,verification';
  try { assert.deepEqual((await by.support.get('/api/v1/ops/me')).data.held.sort(), ['lettings', 'verification']); }
  finally { if (prev === undefined) delete process.env.RW_HOLD_BACK; else process.env.RW_HOLD_BACK = prev; }
});
