// P1-06 with a stand-in Stripe: "Re-sync seats from Stripe" sends at most one quantity update for two calls (the second
// finds the quantity already right), and only finance (or the owner) may run it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { staffByRole } from './admin-helpers.js';
import { DEMO } from '../src/server/seed.js';

const S = { quantity: 9, updates: 0 };
const ok = data => ({ ok: true, status: 200, json: async () => data });
async function fakeStripe(url, { method, body }) {
  const path = new URL(url).pathname.replace('/v1', ''), params = new URLSearchParams(method === 'GET' ? '' : body || '');
  if (method === 'GET' && path === '/subscriptions/sub_resync') return ok({ id: 'sub_resync', items: { data: [{ id: 'si_resync', quantity: S.quantity }] }, pending_update: null });
  if (method === 'POST' && path === '/subscriptions/sub_resync') { S.updates++; S.quantity = Number(params.get('items[0][quantity]')); return ok({ id: 'sub_resync' }); }
  return { ok: false, status: 404, json: async () => ({ error: { message: 'No such route' } }) };
}

let env, by, org, active;
before(async () => {
  env = await start({ adminHost: null, stripe: { secretKey: 'sk_test_rentwatch', webhookSecret: 'whsec_test', priceId: 'price_basic', premiumPriceId: 'price_premium', publicUrl: 'https://rentwatch.example', fetchImpl: fakeStripe } });
  const { db, billing } = env.app.deps;
  org = db.get('SELECT org_id FROM users WHERE email = ?', DEMO.owner.email).org_id;
  active = db.get(`SELECT COUNT(*) AS n FROM tenancies WHERE org_id = ? AND status = 'active'`, org).n;
  billing.adopt(org, { plan: 'basic', customer: 'cus_resync', subscription: 'sub_resync', seats: 9 });
  by = await staffByRole(env, ['finance', 'manager', 'support', 'owner']);
});
after(() => env.close());

test('two re-syncs make one Stripe update at most; non-finance roles are refused', async () => {
  assert.equal((await by.manager.post(`/api/v1/ops/landlords/${org}/resync-seats`)).status, 403);
  assert.equal((await by.support.post(`/api/v1/ops/landlords/${org}/resync-seats`)).status, 403);
  const a = await by.finance.post(`/api/v1/ops/landlords/${org}/resync-seats`);
  assert.equal(a.status, 200); assert.equal(a.data.quantity, active); assert.equal(a.data.from, 9);
  const b = await by.finance.post(`/api/v1/ops/landlords/${org}/resync-seats`);
  assert.equal(b.status, 200); assert.equal(b.data.unchanged, true);
  assert.equal((await by.owner.post(`/api/v1/ops/landlords/${org}/resync-seats`)).data.unchanged, true, 'the owner may run it too');
  assert.equal(S.updates, 1, 'one update for three calls');
  assert.equal(S.quantity, active);
  assert.equal(env.app.deps.db.get(`SELECT COUNT(*) AS n FROM ops_audit WHERE action = 'landlord.resync_seats' AND target = ?`, org).n, 3, 'each call audited');
});
