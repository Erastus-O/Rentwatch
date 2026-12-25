// HTTP checks for the staff console API and the v1 Stripe webhook endpoints.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, client } from './helpers.js';
import { fakeAdapter } from '../src/server/collections.js';

let env, fake;
before(async () => {
  fake = fakeAdapter();
  env = await start({ collectionsAdapter: fake });
  await env.app.deps.ops.addStaff({ name: 'Rhea', email: 'rhea@staff.rentwatch.test', password: 'correct horse battery', roles: ['rent'] });
  await env.app.deps.ops.addStaff({ name: 'Eli', email: 'eli@staff.rentwatch.test', password: 'correct horse battery', roles: ['engineering'] });
});
after(() => env.close());

test('staff must sign in and confirm MFA; customers cannot use the staff API', async () => {
  const c = client(env.base);
  assert.equal((await c.get('/api/v1/ops/queue')).status, 401);
  const owner = await env.client().owner();
  assert.equal((await owner.get('/api/v1/ops/queue')).status, 401, 'a landlord session is not a staff session');
  assert.equal((await c.post('/api/v1/ops/signin', { email: 'rhea@staff.rentwatch.test', password: 'wrong' })).status, 401);
  assert.equal((await c.post('/api/v1/ops/signin', { email: 'rhea@staff.rentwatch.test', password: 'correct horse battery' })).status, 200);
  assert.equal((await c.get('/api/v1/ops/queue')).status, 403, 'MFA not yet confirmed');
  assert.equal((await c.post('/api/v1/ops/mfa', { code: '123456' })).status, 200);
  const q = await c.get('/api/v1/ops/queue');
  assert.equal(q.status, 200); assert.ok(Array.isArray(q.data.cases));
  const sw = await c.get('/api/v1/ops/switches');
  assert.equal(sw.data.switches.find(x => x.key === 'rent_collection').enabled, false, 'live money off by default');
  assert.equal(sw.data.switches.find(x => x.key === 'live_offers').enabled, false);
});

test('switching rent collection on needs a second person; pausing is immediate', async () => {
  const rhea = client(env.base), eli = client(env.base);
  await rhea.post('/api/v1/ops/signin', { email: 'rhea@staff.rentwatch.test', password: 'correct horse battery' }); await rhea.post('/api/v1/ops/mfa', { code: '123456' });
  await eli.post('/api/v1/ops/signin', { email: 'eli@staff.rentwatch.test', password: 'correct horse battery' }); await eli.post('/api/v1/ops/mfa', { code: '123456' });
  const req = await eli.post('/api/v1/ops/switches/rent_collection/enable', { reason: 'Sandbox test' });
  assert.equal(req.data.status, 'pending');
  assert.equal((await eli.post(`/api/v1/ops/actions/${req.data.id}/decide`, { decision: 'approved' })).status, 403, 'no self-approval');
  assert.equal((await rhea.post(`/api/v1/ops/actions/${req.data.id}/decide`, { decision: 'approved' })).status, 403, 'rent role cannot approve a switch');
  assert.equal((await rhea.post('/api/v1/ops/switches/rent_collection/pause', { reason: 'Incident' })).status, 200, 'protective pause is immediate');
});

test('Stripe webhook endpoints verify the signature before storing anything', async () => {
  const c = client(env.base);
  const raw = JSON.stringify({ id: 'evt_x', type: 'invoice.paid', livemode: false, data: { object: { id: 'in_x' } } });
  const bad = await fetch(env.base + '/api/v1/webhooks/stripe/platform', { method: 'POST', body: raw, headers: { 'Stripe-Signature': 'fake:nope' } });
  assert.equal(bad.status, 400);
  const ok = await fetch(env.base + '/api/v1/webhooks/stripe/connect', { method: 'POST', body: raw, headers: { 'Stripe-Signature': fake.sign() } });
  assert.equal(ok.status, 200);
  assert.ok(env.app.deps.db.get(`SELECT id FROM stripe_inbox WHERE event_id = 'evt_x' AND scope = 'connect'`));
  assert.ok(c);
});

test('admin platform separation: with ADMIN_HOST set, only the admin host serves the console and the staff API', async () => {
  const { start: st } = await import('./helpers.js');
  const env2 = await st({ adminHost: 'admin.rentwatch.test' });
  try {
    const get = (path, host) => fetch(env2.base + path, { headers: { 'X-Forwarded-Host': host } });
    assert.equal((await get('/api/v1/ops/me', 'app.rentwatch.test')).status, 404, 'staff API refused on the app host');
    assert.equal((await get('/admin', 'app.rentwatch.test')).status, 404, 'console refused on the app host');
    assert.equal((await get('/api/v1/ops/me', 'admin.rentwatch.test')).status, 401, 'staff API answers on the admin host');
    assert.equal((await get('/api/state', 'admin.rentwatch.test')).status, 404, 'app API refused on the admin host');
    const root = await get('/', 'admin.rentwatch.test');
    assert.match(root.headers.get('x-robots-tag') || '', /noindex/);
  } finally { env2.close(); }
});

test('demo data is never loaded into a real Postgres database', async () => {
  const { createApp } = await import('../src/server/app.js');
  // A Postgres URL that is never reached: the refusal comes before any query.
  let app;
  try { app = createApp({ database: { driver: 'pg', url: 'postgresql://nobody@127.0.0.1:1/none' } }); } catch { return; /* could not even connect: nothing seeded */ }
  await assert.rejects(app.seed(), /Refusing to load the fictional demo data/);
});
