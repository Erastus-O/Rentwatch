// Staff forgotten password in the admin platform: a 30-minute single-use emailed link, the authenticator code,
// every session and link ended afterwards, an audit trail and a confirmation email.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, advance } from './helpers.js';
import { openDb } from '../src/server/db.js';
import { makeOps } from '../src/server/ops.js';
import { makeSealer } from '../src/server/mailer.js';
import { codeAt, stepAt } from '../src/server/totp.js';
import { now } from '../src/shared/domain.js';

let env;
before(async () => { env = await start({ adminHost: null }); });
after(() => env.close());
const OPS = () => env.app.deps.ops;

test('admin API: request, check, change; same answer for unknown emails; link works once', async () => {
  await OPS().addStaff({ name: 'Sam Staff', email: 'sam@rentwatch.example', password: 'the original staff password', roles: ['support'] });
  const signed = env.client();
  await signed.post('/api/v1/ops/signin', { email: 'sam@rentwatch.example', password: 'the original staff password' });
  await signed.post('/api/v1/ops/mfa', { code: '123456' });
  assert.equal((await signed.get('/api/v1/ops/me')).status, 200);

  const anon = env.client();
  const none = await anon.post('/api/v1/ops/reset/request', { email: 'nobody@rentwatch.example' });
  assert.equal(none.status, 200); assert.equal(none.data.demoToken, undefined);
  const token = (await anon.post('/api/v1/ops/reset/request', { email: 'sam@rentwatch.example' })).data.demoToken;
  assert.ok(token);
  const db = env.app.deps.db;
  assert.equal(db.get(`SELECT recipient FROM outbox WHERE kind = 'staffReset' ORDER BY created_at DESC LIMIT 1`).recipient, 'sam@rentwatch.example');
  assert.deepEqual((await anon.post('/api/v1/ops/reset/info', { token })).data, { needsCode: true });
  const body = { token, password: 'a new staff password here', confirm: 'a new staff password here' };
  assert.equal((await anon.post('/api/v1/ops/reset', { ...body })).status, 401); // no code
  assert.equal((await anon.post('/api/v1/ops/reset', { ...body, password: 'the original staff password', confirm: 'the original staff password', code: '123456' })).status, 400); // same password
  assert.equal((await anon.post('/api/v1/ops/reset', { ...body, code: '123456' })).status, 200);
  assert.equal((await signed.get('/api/v1/ops/me')).status, 401); // signed out everywhere
  assert.equal((await anon.post('/api/v1/ops/reset/info', { token })).status, 400);
  assert.equal((await anon.post('/api/v1/ops/signin', { email: 'sam@rentwatch.example', password: 'the original staff password' })).status, 401);
  assert.equal((await anon.post('/api/v1/ops/signin', { email: 'sam@rentwatch.example', password: 'a new staff password here' })).status, 200);
  assert.ok(db.get(`SELECT 1 AS x FROM outbox WHERE kind = 'staffPasswordChanged' AND recipient = 'sam@rentwatch.example'`));
  const actions = db.all(`SELECT action FROM ops_audit WHERE target = (SELECT id FROM staff WHERE email = 'sam@rentwatch.example')`).map(a => a.action);
  assert.ok(actions.includes('staff.reset_requested') && actions.includes('staff.password_reset'));
});

test('links expire after 30 minutes and at most three are sent an hour', async () => {
  await OPS().addStaff({ name: 'Tia Staff', email: 'tia@rentwatch.example', password: 'the original staff password', roles: ['support'] });
  const anon = env.client();
  const t = [];
  for (let i = 0; i < 4; i++) t.push((await anon.post('/api/v1/ops/reset/request', { email: 'tia@rentwatch.example' })).data.demoToken);
  assert.ok(t[0] && t[1] && t[2]); assert.equal(t[3], undefined);
  advance(31 * 60e3);
  assert.equal((await anon.post('/api/v1/ops/reset/info', { token: t[2] })).status, 400);
});

test('outside demo mode the code must come from the staff member\'s authenticator', async () => {
  const db = openDb(':memory:', {});
  const sent = [];
  const ops = makeOps(db, { demo: false, sealer: makeSealer('test'), outbox: { enqueue: m => sent.push(m) }, adminUrl: 'https://admin.example/' });
  await ops.addStaff({ name: 'Real', email: 'real@rentwatch.example', password: 'the original staff password', roles: ['support'] });
  const r = await ops.signIn('real@rentwatch.example', 'the original staff password');
  const secret = r.enrol.secret.replace(/ /g, '');
  ops.confirmMfa(r.token, codeAt(secret, stepAt(now())));
  ops.requestReset('real@rentwatch.example');
  const token = sent[0].body.match(/#reset=([\w-]+)/)[1];
  assert.match(sent[0].body, /^Someone asked/);
  assert.ok(sent[0].body.includes('https://admin.example/#reset='));
  await assert.rejects(ops.resetPassword(token, { password: 'a new staff password here', confirm: 'a new staff password here', code: '123456' }), /authenticator/);
  advance(31e3);
  await ops.resetPassword(token, { password: 'a new staff password here', confirm: 'a new staff password here', code: codeAt(secret, stepAt(now())) });
  assert.equal(sent[1].kind, 'staffPasswordChanged');
});
