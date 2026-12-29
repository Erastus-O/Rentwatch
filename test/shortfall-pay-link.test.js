import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, tenancyByAddress, advance } from './helpers.js';
import { bal } from '../src/shared/domain.js';

// The "We haven't received your full rent yet" email links to the payment form in the app (#pay).
let env;
before(async () => { env = await start({ publicUrl: 'https://staging-app.rentwatch.org.uk' }); });
after(() => env.close());

test('the shortfall email carries a Pay now link to the app; the in-app notice does not repeat it', async () => {
  const o = await env.client().owner();
  let ch = await tenancyByAddress(o, '5 Chapel');
  const before = (ch.notices || []).length;
  advance(40 * 864e5);
  ch = await tenancyByAddress(await env.client().owner(), '5 Chapel');
  assert.ok(bal(ch) > 0);
  const n = ch.notices.slice(before).find(x => x.kind === 'shortfall');
  assert.ok(n, 'the tenant is told');
  assert.doesNotMatch(n.body, /#pay/, 'the in-app notice has its own Pay now button');
  const row = env.app.deps.db.get(`SELECT id FROM outbox WHERE kind = 'notice' AND tenancy_id = ? AND subject = ?`, ch.id, "We haven't received your full rent yet");
  assert.ok(row, 'the email is queued');
  const mail = env.app.deps.outbox.read(row.id);
  assert.match(mail.body, /Pay now in RentWatch: https:\/\/staging-app\.rentwatch\.org\.uk\/app#pay/);
  assert.ok(mail.body.startsWith(n.body), 'the email keeps the notice wording first');
});
