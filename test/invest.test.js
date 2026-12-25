// Investor area in illustration mode: accounts with an authenticator app, the fictional catalogue, interest that
// commits to nothing, and a sample portfolio. No route takes money, reserves units or creates holdings.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, advance } from './helpers.js';
import { now } from '../src/shared/domain.js';
import { codeAt, stepAt } from '../src/server/totp.js';
import { OPPORTUNITIES, samplePortfolio, ILLUSTRATION } from '../src/shared/invest-demo.js';

let env;
before(async () => { env = await start({ adminHost: null }); });
after(() => env.close());

async function signUp(email) {
  const c = env.client();
  const r = await c.post('/api/v1/invest/signup', { name: 'Ivy Investor', email, password: 'a long investor password', acknowledge: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.mfa, 'enrol');
  const secret = r.data.enrol.secret.replace(/ /g, '');
  advance(31e3);
  assert.equal((await c.post('/api/v1/invest/mfa', { code: codeAt(secret, stepAt(now())) })).status, 200);
  return { c, secret };
}

test('sign-up needs a real acknowledgement, a 12-character password and an authenticator code', async () => {
  const c = env.client();
  assert.equal((await c.post('/api/v1/invest/signup', { name: 'A', email: 'a@x.example', password: 'a long investor password' })).status, 400);
  assert.equal((await c.post('/api/v1/invest/signup', { name: 'A', email: 'a@x.example', password: 'short', acknowledge: true })).status, 400);
  const r = await c.post('/api/v1/invest/signup', { name: 'A', email: 'a@x.example', password: 'a long investor password', acknowledge: true });
  assert.equal(r.status, 200);
  // Until the code is entered, nothing is visible.
  assert.equal((await c.get('/api/v1/invest/me')).status, 401);
  assert.equal((await c.get('/api/v1/invest/portfolio')).status, 401);
  assert.equal((await c.post('/api/v1/invest/mfa', { code: '000000' })).status, 401);
  assert.equal((await env.client().post('/api/v1/invest/signup', { name: 'B', email: 'A@x.example', password: 'a long investor password', acknowledge: true })).status, 409);
});

test('the catalogue is readable without signing in, and every item is fictional', async () => {
  const r = await env.client().get('/api/v1/invest/opportunities');
  assert.equal(r.status, 200);
  assert.equal(r.data.label, ILLUSTRATION);
  assert.ok(r.data.opportunities.some(o => o.access === 'private') && r.data.opportunities.some(o => o.access === 'public'));
  assert.ok(r.data.opportunities.every(o => /fictional/.test(o.place)));
  assert.equal((await env.client().post('/api/v1/invest/interests', { opportunityId: OPPORTUNITIES[0].id })).status, 401);
});

test('registering interest records only interest; withdrawing removes it; funded items refuse', async () => {
  const { c } = await signUp('ivy@x.example');
  const r = await c.post('/api/v1/invest/interests', { opportunityId: 'op-harbour' });
  assert.equal(r.status, 200);
  assert.match(r.data.message, /No investment is available/);
  assert.equal((await c.post('/api/v1/invest/interests', { opportunityId: 'op-harbour' })).status, 200); // idempotent
  let me = (await c.get('/api/v1/invest/me')).data;
  assert.deepEqual(me.interests.map(i => i.opportunityId), ['op-harbour']);
  assert.equal((await c.get('/api/v1/invest/opportunities')).data.opportunities.find(o => o.id === 'op-harbour').interested, true);
  assert.equal((await c.post('/api/v1/invest/interests', { opportunityId: 'op-quay' })).status, 400);
  assert.equal((await c.post('/api/v1/invest/interests', { opportunityId: 'nope' })).status, 404);
  await c.post('/api/v1/invest/interests/withdraw', { opportunityId: 'op-harbour' });
  me = (await c.get('/api/v1/invest/me')).data;
  assert.equal(me.interests.length, 0);
  // Nothing in the live investment tables.
  for (const t of ['investor_orders', 'investor_holdings']) assert.equal(env.app.deps.db.get(`SELECT COUNT(*) AS n FROM ${t}`).n, 0);
});

test('the sample portfolio adds up: totals equal the holdings, performance per holding', async () => {
  const { c } = await signUp('ian@x.example');
  const p = (await c.get('/api/v1/invest/portfolio')).data;
  assert.equal(p.label, ILLUSTRATION);
  assert.equal(p.holdings.length, 3);
  assert.equal(p.invested, p.holdings.reduce((a, h) => a + h.invested, 0));
  assert.equal(p.value, p.holdings.reduce((a, h) => a + h.value, 0));
  for (const h of p.holdings) {
    assert.equal(h.value, h.history[h.history.length - 1].value);
    assert.equal(h.paid, h.distributions.reduce((a, d) => a + d.amount, 0));
    assert.equal(h.totalReturnBp, Math.round(((h.value - h.invested + h.paid) / h.invested) * 10000));
  }
  assert.equal(p.holdings.find(h => h.opportunityId === 'op-harbour').distributions.length, 0); // still being built
  assert.deepEqual(p, samplePortfolio());
});

test('sign-in locks after five wrong passwords; sign-out ends the session', async () => {
  const { c, secret } = await signUp('ola@x.example');
  await c.post('/api/v1/invest/signout');
  assert.equal((await c.get('/api/v1/invest/me')).status, 401);
  const x = env.client();
  for (let i = 0; i < 5; i++) assert.equal((await x.post('/api/v1/invest/signin', { email: 'ola@x.example', password: 'wrong password here' })).status, 401);
  assert.equal((await x.post('/api/v1/invest/signin', { email: 'ola@x.example', password: 'a long investor password' })).status, 429);
  advance(6 * 60e3);
  const r = await x.post('/api/v1/invest/signin', { email: 'ola@x.example', password: 'a long investor password' });
  assert.equal(r.data.mfa, 'totp');
  assert.equal((await x.post('/api/v1/invest/mfa', { code: codeAt(secret, stepAt(now())) })).status, 200);
  assert.equal((await x.get('/api/v1/invest/me')).status, 200);
});

test('forgotten password: one-hour single-use link, authenticator code required, signs out everywhere', async () => {
  const { c, secret } = await signUp('rex@x.example');
  const anon = env.client();
  // Same answer for an unknown email.
  const none = await anon.post('/api/v1/invest/reset/request', { email: 'nobody@x.example' });
  assert.equal(none.status, 200); assert.equal(none.data.demoToken, undefined);
  const r = await anon.post('/api/v1/invest/reset/request', { email: 'REX@x.example' });
  assert.equal(r.status, 200);
  const token = r.data.demoToken;
  assert.ok(token);
  const mail = env.app.deps.db.get(`SELECT recipient, subject FROM outbox WHERE kind = 'invReset' ORDER BY created_at DESC LIMIT 1`);
  assert.equal(mail.recipient, 'rex@x.example');
  assert.deepEqual((await anon.post('/api/v1/invest/reset/info', { token })).data, { needsCode: true });
  const body = { token, password: 'a brand new investor password', confirm: 'a brand new investor password' };
  assert.equal((await anon.post('/api/v1/invest/reset', { ...body, code: '000000' })).status, 401);
  assert.equal((await anon.post('/api/v1/invest/reset', { ...body, confirm: 'different password!!', code: codeAt(secret, stepAt(now())) })).status, 400);
  advance(31e3);
  assert.equal((await anon.post('/api/v1/invest/reset', { ...body, code: codeAt(secret, stepAt(now())) })).status, 200);
  // The old session is gone, the link can't be reused, and only the new password works.
  assert.equal((await c.get('/api/v1/invest/me')).status, 401);
  assert.equal((await anon.post('/api/v1/invest/reset/info', { token })).status, 400);
  assert.equal((await anon.post('/api/v1/invest/signin', { email: 'rex@x.example', password: 'a long investor password' })).status, 401);
  assert.equal((await anon.post('/api/v1/invest/signin', { email: 'rex@x.example', password: 'a brand new investor password' })).data.mfa, 'totp');
  // Links expire after an hour.
  const late = (await anon.post('/api/v1/invest/reset/request', { email: 'rex@x.example' })).data.demoToken;
  advance(61 * 60e3);
  assert.equal((await anon.post('/api/v1/invest/reset/info', { token: late })).status, 400);
});
