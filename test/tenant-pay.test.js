// The tenant's Direct Debit screens, through the HTTP routes, against the simulated Stripe: what the tenant sees
// before and after set-up, what a reported payment does, and cancelling.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { fakeAdapter, TERMS_VERSION } from '../src/server/collections.js';

let env, D, fake, owner, tenantUser, tid, tn;
before(async () => {
  fake = fakeAdapter();
  env = await start({ collectionsAdapter: fake });
  D = env.app.deps;
  owner = D.db.get(`SELECT * FROM users WHERE role = 'owner' LIMIT 1`);
  tenantUser = D.db.get(`SELECT * FROM users WHERE role = 'tenant' AND tenancy_id IS NOT NULL LIMIT 1`);
  tid = tenantUser.tenancy_id;
  tn = await env.client().tenant();
});
after(() => env.close());

const statement = async () => (await tn.get(`/api/v1/tenancies/${tid}/statement`)).data;

test('before the landlord is ready, Direct Debit is not offered; afterwards it is', async () => {
  assert.equal((await statement()).directDebit.state, 'unavailable');
  await D.collections.onboard(owner);
  fake.completeAccount(D.collections.current(owner.org_id).stripe_account);
  await D.collections.refreshAccount(owner.org_id);
  const s = await statement();
  assert.equal(s.directDebit.state, 'none');
  assert.equal(s.directDebit.terms, TERMS_VERSION);
  assert.equal(s.directDebit.collecting, false, 'rent collection is still switched off');
});

test('set-up needs the terms, goes to Stripe, shows as setting up, then active once the bank confirms', async () => {
  assert.equal((await tn.post(`/api/v1/tenancies/${tid}/mandate-session`, {})).status, 400);
  const r = await tn.post(`/api/v1/tenancies/${tid}/mandate-session`, { accept: TERMS_VERSION });
  assert.equal(r.status, 200); assert.match(r.data.url, /checkout\.stripe\.test/);
  assert.equal((await statement()).directDebit.state, 'setup');
  const si = D.db.get(`SELECT setup_intent FROM mandates ORDER BY created_at DESC LIMIT 1`).setup_intent;
  fake.succeedSetup(si); await D.collections.confirmSetup(si);
  assert.equal((await statement()).directDebit.state, 'active');
});

test('with Direct Debit active, "I paid another way" also opens a check: under review, reminders paused, a case for the rent team', async () => {
  const r = await tn.post(`/api/tenancies/${tid}/tenant/report-payment`, { amount: '120.00', date: '2026-12-17', ref: 'BANK' });
  assert.equal(r.status, 200); assert.equal(r.data.review, true);
  const s = await statement();
  assert.equal(s.underReview, 12000);
  assert.deepEqual(s.reports[0], { amount: 12000, paidOn: '2026-12-17', state: 'open' });
  assert.ok(D.db.get(`SELECT id FROM cases WHERE type = 'payment_report' AND tenancy_id = ?`, tid), 'case opened for the rent team');
});

test('another tenant cannot read this statement; the tenant can cancel', async () => {
  const other = D.db.get(`SELECT id AS tenancy_id FROM tenancies WHERE id != ? LIMIT 1`, tid);
  if (other) assert.equal((await tn.get(`/api/v1/tenancies/${other.tenancy_id}/statement`)).status, 404);
  const c = await tn.post(`/api/v1/tenancies/${tid}/mandate/cancel`);
  assert.equal(c.status, 200); assert.match(c.data.note, /No further debits|already sent/);
  assert.equal((await statement()).directDebit.state, 'none');
});
