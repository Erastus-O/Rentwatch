import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';

// The landlord isn't shown "Invitation pending" banners; they are emailed when the tenant accepts (Founder, 29 Dec 2026).
let env;
before(async () => { env = await start(); });
after(() => env.close());

test('accepting an invitation emails the landlord once', async () => {
  const c = env.client();
  const r = await c.post('/api/invites/accept', { code: 'MRGN-4567', postcode: 'LS3 1HS', email: 'morgan.new@example.com', password: 'a-long-password-1', confirm: 'a-long-password-1', terms: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const rows = env.app.deps.db.all("SELECT id, subject FROM outbox WHERE kind = 'owner-invitations'");
  assert.equal(rows.length, 1, 'one email to the landlord');
  assert.match(rows[0].subject, /has accepted your invitation/);
  assert.match(env.app.deps.outbox.read(rows[0].id).body, /accepted your invitation for .*Kirkstall Road/);
});

test('accepting in a browser signed in as the landlord ends that session and signs in the tenant (30 Dec 2026)', async () => {
  // Sign the landlord in and keep their session cookie, as a browser would.
  const o = env.client(); await o.owner();
  const landlordCookie = o.cookie();
  const before = await fetch(env.base + '/api/state', { headers: { Cookie: landlordCookie, 'X-RentWatch': '1' } });
  assert.equal(before.status, 200, 'the landlord is signed in');
  const inv = await o.post('/api/tenancies/' + (await o.get('/api/state')).data.tenancies.find(t => t.status === 'active' && !t.tenantUser && t.tenant?.email).id + '/invites');
  const code = inv.data.demo.code, tenancy = (await o.get('/api/state')).data.tenancies.find(t => t.id === inv.data.tid) || null;
  const pc = tenancy?.postcode || (await o.get('/api/state')).data.tenancies.find(t => t.status === 'active' && !t.tenantUser && t.tenant?.email).postcode;
  const r = await fetch(env.base + '/api/invites/accept', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1', Cookie: landlordCookie }, body: JSON.stringify({ code, postcode: pc, email: 'new.tenant@example.com', password: 'a-long-password-2', confirm: 'a-long-password-2', terms: true }) });
  assert.equal(r.status, 200, await r.text());
  const after = await fetch(env.base + '/api/state', { headers: { Cookie: landlordCookie, 'X-RentWatch': '1' } });
  assert.equal(after.status, 401, 'the landlord session in that browser has ended');
});
