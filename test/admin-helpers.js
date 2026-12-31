// Shared set-up for the admin platform tests (test/admin-*.test.js): a staff client per role.
import assert from 'node:assert/strict';

export const ALL_ROLES = ['support', 'rent', 'verification', 'finance', 'reviewer', 'engineering', 'manager', 'compliance', 'owner', 'readonly'];

export async function staffClient(env, email, password) {
  const c = env.client();
  assert.equal((await c.post('/api/v1/ops/signin', { email, password })).status, 200);
  assert.equal((await c.post('/api/v1/ops/mfa', { code: '123456' })).status, 200);
  return c;
}
// One staff member per role (plus any extra roles named), signed in.
export async function staffByRole(env, roles = ALL_ROLES) {
  const out = {};
  for (const r of roles) {
    const email = `${r}.only@rentwatch.test`, password = `${r} role password 2026`;
    await env.app.deps.ops.addStaff({ name: `${r[0].toUpperCase()}${r.slice(1)} Person`, email, password, roles: [r] });
    out[r] = await staffClient(env, email, password);
  }
  return out;
}
