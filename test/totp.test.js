// Two-step verification with an authenticator app, for landlords and for staff, outside demo mode.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeAt, check, stepAt, base32 } from '../src/server/totp.js';
import { start, advance } from './helpers.js';
import { now } from '../src/shared/domain.js';

test('RFC 6238 test vector and the replay guard', () => {
  const secret = base32(Buffer.from('12345678901234567890'));
  assert.equal(codeAt(secret, 1), '287082'); // T = 59 s
  assert.equal(codeAt(secret, 37037036), '081804'); // T = 1111111109 s
  const at = 59e3;
  assert.equal(check(secret, '287082', { now: at }), 1);
  assert.equal(check(secret, '287082', { now: at, lastStep: 1 }), null, 'a used step is refused');
  assert.equal(check(secret, '000000', { now: at }), null);
  assert.equal(check(secret, 'abc', { now: at }), null);
});

const code = enrol => codeAt(enrol.secret.replace(/ /g, ''), stepAt(now()));

test('landlord, outside demo mode: first sign-in sets up the authenticator; later sign-ins need its code; no code is emailed', async () => {
  const env = await start({ demo: false });
  try {
    const c = env.client();
    const email = 'founder@example.com', password = 'a-long-password-123';
    assert.equal((await c.post('/api/auth/signup', { name: 'Founder', email, password, confirm: password, terms: true, privacy: true })).status, 200);
    const s1 = await c.post('/api/auth/signin', { email, password });
    assert.equal(s1.status, 200); assert.equal(s1.data.method, 'enrol');
    assert.match(s1.data.enrol.qr, /^<svg/); assert.match(s1.data.enrol.uri, /^otpauth:\/\/totp\/RentWatch:founder%40example\.com\?secret=/);
    assert.equal(s1.data.demo, undefined, 'no code shown outside demo mode');
    assert.ok(!env.app.deps.db.get(`SELECT id FROM outbox WHERE kind = 'mfa'`), 'nothing emailed');
    const raw = env.app.deps.db.get('SELECT totp_pending FROM users WHERE email = ?', email).totp_pending;
    assert.match(raw, /^enc:v1:/, 'the secret is sealed at rest');
    assert.equal((await c.post('/api/auth/mfa', { pending: s1.data.pending, code: '000000' })).status, 400);
    assert.equal((await c.post('/api/auth/mfa', { pending: s1.data.pending, code: code(s1.data.enrol) })).status, 200);
    assert.equal((await c.get('/api/state')).status, 200, 'signed in');
    await c.post('/api/auth/signout');
    // Next sign-in: the authenticator code, not set-up; the same code can't be used twice.
    const s2 = await c.post('/api/auth/signin', { email, password });
    assert.equal(s2.data.method, 'totp'); assert.equal(s2.data.enrol, undefined);
    assert.equal((await c.post('/api/auth/mfa', { pending: s2.data.pending, code: code(s1.data.enrol) })).status, 400, 'replayed code refused');
    advance(30e3);
    assert.equal((await c.post('/api/auth/mfa', { pending: s2.data.pending, code: code(s1.data.enrol) })).status, 200);
  } finally { env.close(); }
});

test('staff, outside demo mode: authenticator set-up at first sign-in; a wrong code is refused and counted', async () => {
  const env = await start({ demo: false, adminHost: null });
  try {
    await env.app.deps.ops.addStaff({ name: 'Ada', email: 'ada@rentwatch.org.uk', password: 'correct horse battery', roles: ['manager'] });
    const c = env.client();
    const s = await c.post('/api/v1/ops/signin', { email: 'ada@rentwatch.org.uk', password: 'correct horse battery' });
    assert.equal(s.data.method, 'enrol'); assert.match(s.data.enrol.qr, /^<svg/);
    assert.equal((await c.post('/api/v1/ops/mfa', { code: '123456' })).status, 401, 'any six digits are no longer enough');
    assert.equal((await c.get('/api/v1/ops/me')).status, 403);
    assert.equal((await c.post('/api/v1/ops/mfa', { code: code(s.data.enrol) })).status, 200);
    assert.equal((await c.get('/api/v1/ops/me')).status, 200);
    const again = await env.client().post('/api/v1/ops/signin', { email: 'ada@rentwatch.org.uk', password: 'correct horse battery' });
    assert.equal(again.data.method, 'totp');
  } finally { env.close(); }
});

test('staff change their own password: current one required, at least 12 characters, other sessions ended', async () => {
  const env = await start({ adminHost: null });
  try {
    await env.app.deps.ops.addStaff({ name: 'Bo', email: 'bo@rentwatch.org.uk', password: 'first password 1', roles: ['support'] });
    const a = env.client(), b = env.client();
    for (const c of [a, b]) { await c.post('/api/v1/ops/signin', { email: 'bo@rentwatch.org.uk', password: 'first password 1' }); await c.post('/api/v1/ops/mfa', { code: '123456' }); }
    assert.equal((await a.post('/api/v1/ops/password', { current: 'wrong', password: 'second password 2' })).status, 400);
    assert.equal((await a.post('/api/v1/ops/password', { current: 'first password 1', password: 'short' })).status, 400);
    const ok = await a.post('/api/v1/ops/password', { current: 'first password 1', password: 'second password 2' });
    assert.equal(ok.status, 200); assert.equal(ok.data.signedOut, 1);
    assert.equal((await a.get('/api/v1/ops/me')).status, 200, 'this session stays');
    assert.equal((await b.get('/api/v1/ops/me')).status, 401, 'the other session is ended');
    assert.equal((await env.client().post('/api/v1/ops/signin', { email: 'bo@rentwatch.org.uk', password: 'first password 1' })).status, 401);
    assert.equal((await env.client().post('/api/v1/ops/signin', { email: 'bo@rentwatch.org.uk', password: 'second password 2' })).status, 200);
    assert.equal((await env.client().post('/api/v1/ops/password', { current: 'x', password: 'y'.repeat(12) })).status, 401, 'needs a staff sign-in');
  } finally { env.close(); }
});
