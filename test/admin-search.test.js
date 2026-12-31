// Carry-overs from Session A: the cross-landlord tenancies list (list contract) and the global search box, both
// role-scoped and masked.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { staffByRole } from './admin-helpers.js';
import { DEMO } from '../src/server/seed.js';

let env, db, by;
before(async () => {
  env = await start({ adminHost: null });
  db = env.app.deps.db;
  by = await staffByRole(env, ['support', 'rent', 'finance', 'readonly', 'engineering', 'verification']);
});
after(() => env.close());

test('tenancies: every landlord, list contract, balances only with the rent-account capability', async () => {
  const all = (await by.rent.get('/api/v1/ops/tenancies?limit=5')).data;
  assert.equal(all.items.length, 5); assert.ok(all.nextCursor); assert.ok(all.total > 5);
  assert.equal(all.total, db.get('SELECT COUNT(*) AS n FROM tenancies').n, 'every landlord’s tenancies (demo: test accounts shown)');
  assert.ok('balance' in all.items[0]);
  const active = (await by.rent.get('/api/v1/ops/tenancies?f.status=active&f.arrears=yes')).data.items;
  assert.ok(active.every(x => x.status === 'active' && x.inArrears));
  assert.equal((await by.rent.get('/api/v1/ops/tenancies?f.colour=red')).status, 400);
  assert.equal((await by.rent.get('/api/v1/ops/tenancies?sort=-balance')).status, 200);
  // Readonly and engineering have no tenancies list (detail roles only).
  assert.equal((await by.readonly.get('/api/v1/ops/tenancies')).status, 403, 'readonly has no tenancies list (detail roles only)');
  const m = (await by.engineering.get('/api/v1/ops/tenancies')).status;
  assert.equal(m, 403);
  assert.ok(!JSON.stringify((await by.rent.get('/api/v1/ops/tenancies')).data).includes(DEMO.tenant.email), 'no tenant email');
});

test('global search: grouped results, each group only for roles that may open it; emails masked unless the search was that exact email', async () => {
  assert.equal((await by.support.get('/api/v1/ops/find?q=ab')).status, 400);
  const r = (await by.support.get(`/api/v1/ops/find?q=${encodeURIComponent(DEMO.tenant.email)}`)).data;
  assert.ok(r.groups.tenants.length >= 1); assert.equal(r.groups.tenants[0].email, DEMO.tenant.email, 'exact email shown in full');
  assert.ok(r.groups.tenants[0].href.startsWith('#tenants/'));
  const byName = (await by.support.get('/api/v1/ops/find?q=Patel')).data;
  assert.ok(byName.groups.landlords.some(l => l.title.startsWith('Patel Homes')));
  assert.match(byName.groups.landlords[0].detail, /•••@/, 'masked otherwise');
  assert.ok(!('developers' in byName.groups), 'support has no Developers group');
  const v = (await by.verification.get('/api/v1/ops/find?q=Fictional')).status;
  assert.equal(v, 403, 'verification has no customer search');
  assert.equal((await by.readonly.get('/api/v1/ops/find?q=Patel')).status, 403);
  assert.ok(db.get(`SELECT id FROM ops_audit WHERE action = 'console.search' AND detail LIKE '%global%'`));
});
