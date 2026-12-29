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
