// Sign in using Google (src/server/google.js). Synthetic: Google's token and key endpoints are faked through an injected
// fetch, with a key made here; nothing goes to the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start, advance } from './helpers.js';
import { DEMO } from '../src/server/seed.js';
import { now } from '../src/shared/domain.js';
import { GOOGLE, pkceChallenge } from '../src/server/google.js';

const CLIENT = 'test-client.apps.googleusercontent.com', SECRET = 'test-secret-not-real';
const RS = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const b64u = v => Buffer.from(typeof v === 'string' ? v : new Uint8Array(v)).toString('base64url');
const newKey = () => crypto.subtle.generateKey({ ...RS, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']);
const KEY = await newKey(), OTHER = await newKey();
const JWK = { ...(await crypto.subtle.exportKey('jwk', KEY.publicKey)), kid: 'k1', use: 'sig', alg: 'RS256' };

async function sign(claims, { key = KEY, kid = 'k1', alg = 'RS256' } = {}) {
  const head = b64u(JSON.stringify({ alg, kid, typ: 'JWT' })) + '.' + b64u(JSON.stringify(claims));
  return head + '.' + b64u(await crypto.subtle.sign(RS, key.privateKey, Buffer.from(head)));
}

// A fake Google: authorize() stands in for the consent screen and returns a code; the token endpoint checks the
// client, the redirect URI and PKCE, then returns an ID token with the scenario's claims.
function fakeGoogle() {
  const codes = new Map();
  const calls = { token: 0, jwks: 0 };
  return {
    calls,
    authorize(params, { claims = {}, signWith = {} } = {}) {
      const code = 'code-' + Math.random().toString(36).slice(2);
      codes.set(code, { params, claims, signWith });
      return code;
    },
    fetch: async (url, init = {}) => {
      if (url === GOOGLE.jwks) { calls.jwks++; return new Response(JSON.stringify({ keys: [JWK] }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=20000' } }); }
      if (url === GOOGLE.token) {
        calls.token++;
        const f = new URLSearchParams(init.body);
        const c = codes.get(f.get('code')); codes.delete(f.get('code'));
        if (!c || f.get('client_id') !== CLIENT || f.get('client_secret') !== SECRET || f.get('grant_type') !== 'authorization_code'
          || f.get('redirect_uri') !== c.params.redirect_uri || pkceChallenge(f.get('code_verifier')) !== c.params.code_challenge)
          return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
        const iat = Math.floor(now() / 1000);
        const claims = { iss: 'https://accounts.google.com', aud: CLIENT, azp: CLIENT, sub: 'g-sub-1', email: DEMO.owner.email, email_verified: true, iat, exp: iat + 3600, nonce: c.params.nonce, ...c.claims };
        return new Response(JSON.stringify({ id_token: await sign(claims, c.signWith) }), { headers: { 'Content-Type': 'application/json' } });
      }
      throw new Error('no network in tests: ' + url);
    },
  };
}

// A browser: keeps every cookie by name and doesn't follow redirects.
function browser(base) {
  const jar = new Map();
  async function req(method, path, body) {
    const r = await fetch(base + path, { method, redirect: 'manual',
      headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1', Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') },
      body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of r.headers.getSetCookie()) {
      const [kv, ...attrs] = c.split(';'); const [k, v] = kv.split('=');
      if (!v || attrs.some(a => /max-age=0/i.test(a.trim()))) jar.delete(k); else jar.set(k, v);
    }
    const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data, location: r.headers.get('location'), setCookie: r.headers.getSetCookie() };
  }
  return { jar, get: p => req('GET', p), post: (p, b) => req('POST', p, b ?? {}) };
}

async function setup(opts = {}) {
  const google = fakeGoogle();
  const env = await start({ demo: false, google: { clientId: CLIENT, clientSecret: SECRET, fetch: google.fetch }, ...opts });
  return { env, google, b: () => browser(env.base) };
}
async function begin(b) {
  const r = await b.get('/api/auth/google/start');
  assert.equal(r.status, 302);
  const u = new URL(r.location);
  return { r, u, params: Object.fromEntries(u.searchParams) };
}
const callback = (b, q) => b.get('/api/auth/google/callback?' + new URLSearchParams(q));
// One whole round trip as far as the app's return address.
async function roundTrip(env, google, b, scenario) {
  const { params } = await begin(b);
  const code = google.authorize(params, scenario);
  return callback(b, { state: params.state, code });
}

test('landlord: Google sign-in links the account and lands on the authenticator step, with no session before it', async () => {
  const { env, google, b } = await setup();
  try {
    const br = b();
    const { r, u, params } = await begin(br);
    assert.equal(u.origin + u.pathname, GOOGLE.auth);
    assert.equal(params.client_id, CLIENT); assert.equal(params.response_type, 'code'); assert.equal(params.scope, 'openid email profile');
    assert.equal(params.code_challenge_method, 'S256'); assert.match(params.code_challenge, /^[\w-]{43}$/);
    assert.ok(params.state && params.nonce && params.state !== params.nonce);
    assert.equal(params.redirect_uri, env.base + '/api/auth/google/callback', 'the redirect URI follows the app address');
    assert.ok(!r.location.includes(SECRET), 'the client secret never goes to the browser');
    const cookie = r.setCookie.find(c => c.startsWith('rw_g='));
    assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Lax/); assert.match(cookie, /Path=\/api\/auth\/google/); assert.match(cookie, /Max-Age=600/);
    const row = env.app.deps.db.get('SELECT verifier FROM google_logins');
    assert.match(row.verifier, /^enc:v1:/, 'the PKCE verifier is sealed at rest');

    const back = await callback(br, { state: params.state, code: google.authorize(params, { claims: { email: DEMO.owner.email.toUpperCase() } }) });
    assert.equal(back.status, 302);
    const handle = (back.location.match(/^\/app#google=([\w-]+)$/) || [])[1];
    assert.ok(handle, back.location);
    assert.equal((await br.get('/api/state')).status, 401, 'no session yet');
    const fin = await br.post('/api/auth/google/finish', { handle });
    assert.equal(fin.status, 200); assert.equal(fin.data.mfa, true); assert.equal(fin.data.method, 'enrol', 'outside demo mode the authenticator is set up first');
    assert.ok(fin.data.pending); assert.equal(fin.data.demo, undefined);
    assert.equal((await br.get('/api/state')).status, 401, 'still no session until the second step');
    assert.equal((await br.post('/api/auth/mfa', { pending: fin.data.pending, code: '000000' })).status, 400, 'the usual authenticator check applies');
    assert.equal((await br.post('/api/auth/google/finish', { handle })).status, 400, 'the handle works once');
    const u2 = env.app.deps.db.get('SELECT google_sub FROM users WHERE email = ?', DEMO.owner.email);
    assert.equal(u2.google_sub, 'g-sub-1', 'the Google subject is stored the first time');
    const audit = env.app.deps.db.all(`SELECT action FROM ops_audit WHERE action LIKE 'user.google%'`).map(a => a.action);
    assert.ok(audit.includes('user.google_linked') && audit.includes('user.google_signin'));
  } finally { env.close(); }
});

test('tenant: Google sign-in signs straight in, as their password sign-in does', async () => {
  const { env, google, b } = await setup();
  try {
    const br = b();
    const back = await roundTrip(env, google, br, { claims: { email: DEMO.tenant.email, sub: 'g-tenant' } });
    const handle = back.location.split('#google=')[1];
    const fin = await br.post('/api/auth/google/finish', { handle });
    assert.equal(fin.status, 200); assert.equal(fin.data.mfa, undefined);
    assert.ok(!br.jar.has('rw_g'), 'the login cookie is cleared');
    const s = await br.get('/api/state');
    assert.equal(s.status, 200); assert.equal(s.data.user.role, 'tenant');
  } finally { env.close(); }
});

test('refusals: unknown email, unverified email, wrong nonce, audience, issuer, signature, expired token', async () => {
  const { env, google, b } = await setup();
  try {
    const users = env.app.deps.db.get('SELECT COUNT(*) AS n FROM users').n;
    const cases = [
      [{ claims: { email: 'someone.new@example.com', sub: 'g-new' } }, 'unknown'],
      [{ claims: { email_verified: false } }, 'unverified'],
      [{ claims: { email_verified: undefined } }, 'unverified'],
      [{ claims: { nonce: 'not-the-nonce' } }, 'failed'],
      [{ claims: { aud: 'someone-else.apps.googleusercontent.com' } }, 'failed'],
      [{ claims: { iss: 'https://evil.example' } }, 'failed'],
      [{ signWith: { key: OTHER } }, 'failed'],
      [{ signWith: { alg: 'HS256' } }, 'failed'],
      [{ claims: { iat: Math.floor(now() / 1000) - 7200, exp: Math.floor(now() / 1000) - 3600 } }, 'expired'],
    ];
    for (const [scenario, code] of cases) {
      advance(61e3); // past the per-address lock that five failures in a row set
      const back = await roundTrip(env, google, b(), scenario);
      assert.equal(back.location, '/app#google-error=' + code, JSON.stringify(scenario));
    }
    assert.equal(env.app.deps.db.get('SELECT COUNT(*) AS n FROM users').n, users, 'Google never creates an account');
    assert.equal(env.app.deps.db.get('SELECT google_sub FROM users WHERE email = ?', DEMO.owner.email).google_sub, null, 'nothing linked by a refused token');
    assert.equal(env.app.deps.db.get('SELECT COUNT(*) AS n FROM sessions').n, 0);
    // Each refusal for its own reason (the audit records why; the browser only gets the short code).
    assert.deepEqual(env.app.deps.db.all(`SELECT detail FROM ops_audit WHERE action = 'user.google_failed' ORDER BY at`).map(r => r.detail),
      ['no account for this Google email', 'email not verified by Google', 'email not verified by Google', 'bad nonce', 'bad aud', 'bad iss', 'bad signature', 'unexpected alg', 'id_token expired']);
  } finally { env.close(); }
});

test('state: a wrong state, a replayed state, no login cookie, an expired login, and Cancel on Google', async () => {
  const { env, google, b } = await setup();
  try {
    // Wrong state, then the right one: the login is already spent.
    let br = b(), { params } = await begin(br);
    assert.equal((await callback(br, { state: 'forged-state', code: google.authorize(params) })).location, '/app#google-error=expired');
    assert.equal((await callback(br, { state: params.state, code: google.authorize(params) })).location, '/app#google-error=expired');
    // Replay after a success.
    br = b(); ({ params } = await begin(br));
    const q = { state: params.state, code: google.authorize(params) };
    assert.match((await callback(br, q)).location, /^\/app#google=/);
    const again = await callback(br, { state: params.state, code: google.authorize(params) });
    assert.equal(again.location, '/app#google-error=expired', 'the state works once');
    // Someone else's browser (no login cookie): a login CSRF attempt.
    const victim = b(); br = b(); ({ params } = await begin(br));
    assert.equal((await callback(victim, { state: params.state, code: google.authorize(params) })).location, '/app#google-error=expired');
    // Older than 10 minutes.
    br = b(); ({ params } = await begin(br));
    advance(11 * 60e3);
    assert.equal((await callback(br, { state: params.state, code: google.authorize(params) })).location, '/app#google-error=expired');
    // Cancel on Google's screen.
    br = b(); ({ params } = await begin(br));
    assert.equal((await callback(br, { state: params.state, error: 'access_denied' })).location, '/app#google-error=cancelled');
    // Finishing needs the handle and the same browser's cookie.
    br = b(); ({ params } = await begin(br));
    const ok = await callback(br, { state: params.state, code: google.authorize(params, { claims: { email: DEMO.tenant.email, sub: 'g-t' } }) });
    const handle = ok.location.split('#google=')[1];
    assert.equal((await b().post('/api/auth/google/finish', { handle })).status, 400, 'another browser cannot use the handle');
    assert.equal((await br.post('/api/auth/google/finish', { handle: 'x'.repeat(43) })).status, 400);
    advance(3 * 60e3);
    assert.equal((await br.post('/api/auth/google/finish', { handle })).status, 400, 'the handle expires after two minutes');
  } finally { env.close(); }
});

test('the Google subject must match once linked; repeated failures are rate limited', async () => {
  const { env, google, b } = await setup();
  try {
    const first = await roundTrip(env, google, b(), { claims: { sub: 'g-owner-A' } });
    assert.match(first.location, /^\/app#google=/);
    const other = await roundTrip(env, google, b(), { claims: { sub: 'g-owner-B' } });
    assert.equal(other.location, '/app#google-error=mismatch');
    // The same Google account can't be linked to a second user.
    const tenantWithOwnersGoogle = await roundTrip(env, google, b(), { claims: { email: DEMO.tenant.email, sub: 'g-owner-A' } });
    assert.equal(tenantWithOwnersGoogle.location, '/app#google-error=mismatch');
    assert.match((await roundTrip(env, google, b(), { claims: { sub: 'g-owner-A' } })).location, /^\/app#google=/, 'the linked account still works');
    // Five failures in a row from one address lock Google sign-in there for a minute, as with passwords.
    for (let i = 0; i < 5; i++) await roundTrip(env, google, b(), { claims: { nonce: 'bad' } });
    const limited = await b().get('/api/auth/google/start');
    assert.equal(limited.location, '/app#google-error=limited');
    advance(61e3);
    assert.equal((await b().get('/api/auth/google/start')).status, 302);
  } finally { env.close(); }
});

test('the session reports Google only when it is configured, and never in the self-contained demo', async () => {
  const saved = [process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET];
  delete process.env.GOOGLE_CLIENT_ID; delete process.env.GOOGLE_CLIENT_SECRET;
  try {
    let env = await start({ demo: false });
    try {
      assert.equal((await env.client().get('/api/session')).data.google, false);
      assert.equal((await env.client().get('/api/auth/google/start')).status, 404);
      assert.equal((await env.client().get('/api/auth/google/callback?state=x&code=y')).status, 404);
      assert.equal((await env.client().get('/api/auth/google/sandbox')).status, 404, 'no sandbox outside demo mode');
    } finally { env.close(); }
    process.env.GOOGLE_CLIENT_ID = CLIENT;
    env = await start({ demo: false });
    try { assert.equal((await env.client().get('/api/session')).data.google, false, 'both values are needed'); } finally { env.close(); }
    process.env.GOOGLE_CLIENT_SECRET = SECRET;
    env = await start({ demo: false });
    try { assert.equal((await env.client().get('/api/session')).data.google, true); } finally { env.close(); }
    env = await start({ demo: true, google: false }); // what web/demo/server.js passes
    try { assert.equal((await env.client().get('/api/session')).data.google, false); } finally { env.close(); }
  } finally {
    if (saved[0] === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = saved[0];
    if (saved[1] === undefined) delete process.env.GOOGLE_CLIENT_SECRET; else process.env.GOOGLE_CLIENT_SECRET = saved[1];
  }
});

test('demo mode: the sandbox stands in for Google with fictional accounts, through the same checks', async () => {
  const env = await start({ demo: true });
  try {
    const br = browser(env.base);
    assert.equal((await br.get('/api/session')).data.google, true);
    const s = await br.get('/api/auth/google/start');
    assert.match(s.location, /^\/api\/auth\/google\/sandbox\?/);
    const page = await br.get(s.location);
    assert.equal(page.status, 200);
    assert.match(page.data, /Sandbox/); assert.match(page.data, new RegExp(DEMO.owner.email.replace('.', '\\.')));
    const links = [...page.data.matchAll(/href="([^"]+)"/g)].map(m => m[1].replace(/&amp;/g, '&'));
    assert.equal(links.length, 4, 'three fictional accounts and Cancel');
    const back = await br.get(links[0]);
    const handle = back.location.split('#google=')[1];
    assert.ok(handle, back.location);
    const fin = await br.post('/api/auth/google/finish', { handle });
    assert.equal(fin.data.mfa, true); assert.match(fin.data.demo.code, /^\d{6}$/, 'the demo landlord gets the demo code, as with a password');
    assert.equal((await br.post('/api/auth/mfa', { pending: fin.data.pending, code: fin.data.demo.code })).status, 200);
    assert.equal((await br.get('/api/state')).data.user.email, DEMO.owner.email);
    // The unknown fictional account is turned away.
    const br2 = browser(env.base);
    const p2 = await br2.get((await br2.get('/api/auth/google/start')).location);
    const unknown = [...p2.data.matchAll(/href="([^"]+)"/g)].map(m => m[1].replace(/&amp;/g, '&'))[2];
    assert.equal((await br2.get(unknown)).location, '/app#google-error=unknown');
    // The sandbox refuses a request that didn't come from this app's start.
    assert.equal((await br2.get('/api/auth/google/sandbox?client_id=x&response_type=code')).status, 400);
  } finally { env.close(); }
});
