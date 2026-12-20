import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, tenancyByAddress } from './helpers.js';
import { triggerMessage } from '../src/shared/domain.js';

let env;
before(async () => { env = await start(); });
after(() => env.close());

test('the landlord triggers a message to the tenant by email', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const hg = await tenancyByAddress(o, '12 Hawthorn'), f4 = await tenancyByAddress(o, 'Flat 4'), leah = await tenancyByAddress(o, 'Flat 2, 88');
  const P = (x) => `/api/tenancies/${x.id}/messages/trigger`;
  assert.equal(triggerMessage(leah, 'missed').why, 'No rent payment has been missed.', 'a message that does not fit is explained');
  assert.equal((await o.post(P(leah), { kind: 'missed' })).status, 409);
  assert.equal((await o.post(P(hg), { kind: 'nonsense' })).status, 400);
  assert.equal((await o.post(P(f4), { kind: 'nonsense' })).status, 400);
  assert.equal((await t.post(P(hg), { kind: 'missed' })).status, 404, 'tenants cannot trigger messages');

  const r = await o.post(P(hg), { kind: 'missed' });
  assert.equal(r.status, 200); assert.equal(r.data.result.to, 'jordan.ellis@example.com');
  const mail = env.app.deps.db.get(`SELECT * FROM outbox WHERE tenancy_id = ? AND channel = 'email' AND recipient = ? ORDER BY created_at DESC LIMIT 1`, hg.id, 'jordan.ellis@example.com');
  assert.match(mail.subject, /haven't received your rent due on/);
  const mine = (await t.get('/api/state')).data.tenancy;
  assert.ok(mine.notices.some(n => n.title === mail.subject), 'and in the tenant\'s notifications');
  assert.equal((await o.post(P(hg), { kind: 'missed' })).status, 409, 'at most once a day');
  assert.equal((await o.post(P(hg), { kind: 'upcoming' })).status, 200, 'another kind can still go');
  assert.match(triggerMessage(f4, 'possession').why, /only possible once 3 months' rent is owed/, 'not below Ground 8');
  const pn = await o.post(P(hg), { kind: 'possession' });
  assert.equal(pn.status, 200, JSON.stringify(pn.data));
  assert.match((await t.get('/api/state')).data.tenancy.notices.slice(-1)[0].body, /This message is not that notice/);
  const after = await tenancyByAddress(o, '12 Hawthorn');
  assert.equal(after.rec.triggers.length, 3);
});
