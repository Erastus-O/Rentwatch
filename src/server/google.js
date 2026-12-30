// "Sign in using Google" for the landlord and tenant app (Founder request, 28 December 2026).
//
// OpenID Connect authorization-code flow with PKCE (S256), state and nonce. Sign-in never creates an account: the
// Google email (verified by Google) must belong to an existing, non-revoked RentWatch user; the Google subject is
// stored the first time and must match afterwards. Landlords still complete the authenticator step afterwards.
//
// Sign-up (Founder, 29 Dec 2026): the landlord set-up page (/start, phase 1) may start a login with intent 'signup',
// bound to a random value the set-up page keeps (bind). Its callback never signs anyone in: it checks that Google has
// verified the email and that no RentWatch account has it or the Google subject, then hands the set-up page a
// single-use handle for the verified profile (takeGoogleSignup). The set-up page (src/server/onboarding.js) then
// creates the account straight away from that profile, with the terms the landlord ticked before choosing Google and
// no emailed code (Founder, 29 Dec 2026: Google's verification serves). A sign-up login can't
// finish a sign-in, and a sign-in login can't be taken for a sign-up.
//
// The flow:
//   GET  /api/auth/google/start     a login row (state, nonce, sealed PKCE verifier) bound to an HttpOnly cookie rw_g
//                                    (SameSite=Lax, 10 minutes); redirect to Google
//   GET  /api/auth/google/callback  checks the cookie, state (single use), exchanges the code, verifies the ID token,
//                                    matches the user; redirect to /app#google=HANDLE (single use, 2 minutes)
//   POST /api/auth/google/finish    the app exchanges the handle (with the same cookie) for what a password sign-in
//                                    returns: a session for tenants, the authenticator step for landlords
//
// Uses only node:crypto, WebCrypto (globalThis.crypto.subtle, for RS256) and fetch. Node 22's fetch goes through
// HTTPS_PROXY when NODE_USE_ENV_PROXY is set. In demo mode a sandbox stands in for Google (fictional accounts, a local
// signing key, no network) and goes through the same verification code.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { sha256 } from './repo.js';
import { now as domainNow } from '../shared/domain.js';

export const GOOGLE = {
  auth: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  jwks: 'https://www.googleapis.com/oauth2/v3/certs',
  issuers: ['https://accounts.google.com', 'accounts.google.com'],
};
const SANDBOX_AUTH = '/api/auth/google/sandbox';
const LOGIN_MS = 10 * 60e3, HANDLE_MS = 2 * 60e3, SIGNUP_HANDLE_MS = 5 * 60e3, SKEW_MS = 60e3, MAX_TOKEN_AGE_MS = 10 * 60e3;

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS google_logins (
  id_hash TEXT PRIMARY KEY,
  state_hash TEXT NOT NULL, nonce TEXT NOT NULL, verifier TEXT NOT NULL, redirect_uri TEXT NOT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER,
  user_id TEXT, handle_hash TEXT, handle_expires_at INTEGER, finished_at INTEGER,
  intent TEXT, bind_hash TEXT, profile TEXT
);
`;
// Sign-up columns, for tables made before they existed. Also run by the website's onboarding, which reads sign-up
// handles from the same database without Google being configured there.
export function ensureGoogleSchema(db) {
  db.exec(SCHEMA);
  for (const c of ['intent TEXT', 'bind_hash TEXT', 'profile TEXT']) { try { db.exec(`ALTER TABLE google_logins ADD COLUMN ${c}`); } catch { /* already there */ } }
  try { db.exec('ALTER TABLE users ADD COLUMN google_sub TEXT'); } catch { /* already there */ }
  try { db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL'); } catch { /* already there */ }
}

// Added to the users table at start (ALTER TABLE in try/catch); written out here for the generated Postgres schema.
export const PG_USERS_EXTRA = `ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL;`;

// What the browser is told when Google sign-in doesn't work. The codes travel in the address (#google-error=CODE);
// the words are the app's (web/access.jsx).
export const GOOGLE_ERRORS = ['unknown', 'unverified', 'mismatch', 'expired', 'cancelled', 'limited', 'failed', 'exists', 'off', 'unconfirmed'];
// A sign-up's bind value: random, kept by the set-up page in the browser.
export const BIND = /^[A-Za-z0-9_-]{22,128}$/;
export class GoogleError extends Error {
  constructor(code, detail) { super(detail || code); this.googleCode = code; this.detail = detail || code; }
}
const fail = (code, detail) => { throw new GoogleError(code, detail); };

const b64u = buf => Buffer.from(buf).toString('base64url');
const token = () => randomBytes(32).toString('base64url');
const sameHex = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
export const pkceChallenge = verifier => createHash('sha256').update(verifier).digest('base64url');
const subtle = () => globalThis.crypto?.subtle || fail('failed', 'WebCrypto is not available');
const RS256 = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };

// Which provider to use. An explicit option (tests) wins; false turns it off (the self-contained browser demo).
// Otherwise demo mode uses the sandbox, and a real server uses Google when both env vars are set.
export function googleConfig({ option, env = process.env, demo }) {
  if (option === false) return { mode: 'off' };
  if (option && typeof option === 'object') {
    if (option.sandbox) return { mode: 'sandbox', ...option };
    if (option.clientId && option.clientSecret) return { mode: 'live', ...option };
    return { mode: 'off' };
  }
  if (demo) return { mode: 'sandbox' };
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) return { mode: 'live', clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET };
  return { mode: 'off' };
}

// Google's signing keys, cached for as long as Google says (Cache-Control max-age, an hour if it doesn't), and
// fetched again for a key id not seen yet (at most once a minute).
function makeKeyCache(fetchFn, clock) {
  let keys = new Map(), expires = 0, fetchedAt = -Infinity;
  async function load() {
    fetchedAt = clock();
    const r = await fetchFn(GOOGLE.jwks, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10e3) });
    if (!r.ok) fail('failed', `jwks ${r.status}`);
    const j = await r.json();
    const next = new Map();
    for (const k of j.keys || []) {
      if (k.kty !== 'RSA' || !k.kid || (k.use && k.use !== 'sig') || (k.alg && k.alg !== 'RS256')) continue;
      next.set(k.kid, await subtle().importKey('jwk', { kty: 'RSA', n: k.n, e: k.e, alg: 'RS256', ext: true }, RS256, false, ['verify']));
    }
    const maxAge = Number((/max-age=(\d+)/.exec(r.headers?.get?.('cache-control') || '') || [])[1]);
    keys = next; expires = clock() + (Number.isFinite(maxAge) && maxAge > 0 ? Math.min(maxAge, 86400) : 3600) * 1000;
  }
  return async kid => {
    if (clock() >= expires || (!keys.has(kid) && clock() - fetchedAt > 60e3)) await load();
    return keys.get(kid) || fail('failed', 'unknown signing key');
  };
}

export function makeGoogle(db, { config = { mode: 'off' }, sealer, auth, audit = () => {}, clock = domainNow, accounts = [] } = {}) {
  const off = { enabled: false, mode: 'off' };
  if (config.mode === 'off') return off;
  ensureGoogleSchema(db);
  try { db.run('DELETE FROM google_logins WHERE expires_at < ?', clock() - 864e5); } catch { /* tidy-up only */ }

  const sandbox = config.mode === 'sandbox' ? makeGoogleSandbox({ accounts, clock }) : null;
  const clientId = sandbox ? sandbox.clientId : config.clientId;
  const clientSecret = sandbox ? sandbox.clientSecret : config.clientSecret;
  const fetchFn = sandbox ? sandbox.fetch : (config.fetch || ((...a) => globalThis.fetch(...a)));
  const keyFor = makeKeyCache(fetchFn, clock);

  // intent 'signin' (the app's sign-in) or 'signup' (the landlord set-up page, with its bind value).
  function begin(redirectUri, { intent = 'signin', bind } = {}) {
    if (intent !== 'signin' && intent !== 'signup') fail('failed', 'unknown intent');
    if (intent === 'signup' && !BIND.test(String(bind || ''))) fail('failed', 'no bind value');
    const bid = token(), state = token(), nonce = token(), verifier = token();
    db.run('INSERT INTO google_logins (id_hash, state_hash, nonce, verifier, redirect_uri, created_at, expires_at, intent, bind_hash) VALUES (?,?,?,?,?,?,?,?,?)',
      sha256('google:' + bid), sha256(state), nonce, sealer.seal(verifier), redirectUri, clock(), clock() + LOGIN_MS, intent, intent === 'signup' ? sha256('bind:' + bind) : null);
    const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile',
      state, nonce, code_challenge: pkceChallenge(verifier), code_challenge_method: 'S256', prompt: 'select_account' });
    return { bid, url: `${sandbox ? SANDBOX_AUTH : GOOGLE.auth}?${q}` };
  }

  async function exchange(code, verifier, redirectUri) {
    const r = await fetchFn(GOOGLE.token, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, code_verifier: verifier }).toString(),
      signal: AbortSignal.timeout(10e3),
    });
    if (!r.ok) fail('failed', `token endpoint ${r.status}`); // the body may echo the request: never logged
    const j = await r.json().catch(() => ({}));
    return j.id_token || fail('failed', 'no id_token');
  }

  async function verifyIdToken(jwt, nonce) {
    const parts = String(jwt || '').split('.');
    if (parts.length !== 3) fail('failed', 'malformed id_token');
    let header, claims;
    try { header = JSON.parse(Buffer.from(parts[0], 'base64url')); claims = JSON.parse(Buffer.from(parts[1], 'base64url')); } catch { fail('failed', 'malformed id_token'); }
    if (header.alg !== 'RS256' || !header.kid) fail('failed', 'unexpected alg');
    const key = await keyFor(header.kid);
    const ok = await subtle().verify(RS256, key, Buffer.from(parts[2], 'base64url'), Buffer.from(parts[0] + '.' + parts[1]));
    if (!ok) fail('failed', 'bad signature');
    if (!GOOGLE.issuers.includes(claims.iss)) fail('failed', 'bad iss');
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(clientId) || (aud.length > 1 && claims.azp !== clientId)) fail('failed', 'bad aud');
    const t = clock();
    if (typeof claims.exp !== 'number' || claims.exp * 1000 + SKEW_MS < t) fail('expired', 'id_token expired');
    if (typeof claims.iat !== 'number' || claims.iat * 1000 - SKEW_MS > t || claims.iat * 1000 < t - MAX_TOKEN_AGE_MS) fail('expired', 'bad iat');
    if (typeof claims.nonce !== 'string' || !sameHex(sha256(claims.nonce), sha256(nonce))) fail('failed', 'bad nonce');
    if (typeof claims.sub !== 'string' || !claims.sub) fail('failed', 'no sub');
    return claims;
  }

  // The RentWatch user for verified Google claims: sign-in only, never account creation.
  function matchUser(claims) {
    if (claims.email_verified !== true && claims.email_verified !== 'true') fail('unverified', 'email not verified by Google');
    const email = String(claims.email || '').trim().toLowerCase();
    if (!email) fail('unverified', 'no email');
    try { auth.checkRate('signin:' + email); } catch { fail('limited', 'email locked after failed sign-ins'); }
    const u = db.get('SELECT * FROM users WHERE email = ? AND revoked_at IS NULL', email);
    if (!u) fail('unknown', 'no account for this Google email');
    // Never link Google to an account whose email RentWatch hasn't verified (Legal, 29 Dec 2026, T2).
    if (!u.google_sub && !u.verified) { audit(u.id, 'user.google_refused', u.id, 'account email not verified yet'); fail('unconfirmed', 'account email not verified'); }
    if (u.google_sub && !sameHex(sha256(u.google_sub), sha256(claims.sub))) { audit(u.id, 'user.google_refused', u.id, 'Google account does not match the one linked'); fail('mismatch', 'sub mismatch'); }
    if (!u.google_sub) {
      const other = db.get('SELECT id FROM users WHERE google_sub = ?', claims.sub);
      if (other) { audit(u.id, 'user.google_refused', u.id, 'Google account already linked to another user'); fail('mismatch', 'sub linked elsewhere'); }
      db.run('UPDATE users SET google_sub = ? WHERE id = ? AND google_sub IS NULL', claims.sub, u.id);
      audit(u.id, 'user.google_linked', u.id, u.role);
    }
    return u;
  }

  // Verified Google claims for a new landlord account: the email must be verified by Google, and neither the email nor
  // the Google account may belong to a RentWatch user already (then: sign in instead).
  function signupClaims(claims) {
    if (claims.email_verified !== true && claims.email_verified !== 'true') fail('unverified', 'email not verified by Google');
    const email = String(claims.email || '').trim().toLowerCase();
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail('unverified', 'no email');
    if (db.get('SELECT id FROM users WHERE email = ?', email)) fail('exists', 'sign-up: an account already has this email');
    if (db.get('SELECT id FROM users WHERE google_sub = ?', claims.sub)) fail('exists', 'sign-up: Google account already linked');
    const first = String(claims.given_name || '').trim().slice(0, 60), last = String(claims.family_name || '').trim().slice(0, 60);
    const [f, ...rest] = String(claims.name || '').trim().split(/\s+/);
    // Google's verification of the email counts as ours for every Google sign-up (Founder, 29 Dec 2026): the set-up
    // page creates the account without the emailed code. Nothing else from Google is kept: no picture, no tokens.
    return { sub: claims.sub, email, firstName: first || (f || '').slice(0, 60), lastName: last || rest.join(' ').slice(0, 60) };
  }

  const rowFor = bid => (bid ? db.get('SELECT * FROM google_logins WHERE id_hash = ?', sha256('google:' + bid)) : null);
  // Which kind of login this browser's cookie is for (so a failure goes back to the right page).
  const intentFor = bid => rowFor(bid)?.intent || 'signin';

  // Google has sent the browser back. Returns a single-use handle for the app to finish the sign-in with.
  async function callback({ bid, query }) {
    const row = rowFor(bid);
    if (!row || row.used_at || row.expires_at < clock()) fail('expired', row ? 'login already used or expired' : 'no login cookie');
    // The state is single use, whatever happens next.
    db.run('UPDATE google_logins SET used_at = ? WHERE id_hash = ?', clock(), row.id_hash);
    if (!sameHex(sha256(String(query.state || '')), row.state_hash)) fail('expired', 'state does not match');
    if (query.error) fail(query.error === 'access_denied' ? 'cancelled' : 'failed', 'google error ' + String(query.error).slice(0, 40));
    if (!query.code) fail('failed', 'no code');
    const jwt = await exchange(String(query.code), sealer.open(row.verifier), row.redirect_uri);
    const claims = await verifyIdToken(jwt, row.nonce);
    if (row.intent === 'signup') {
      // Never a sign-in: the verified profile waits, sealed, for the set-up page that started it (same bind value).
      const profile = signupClaims(claims);
      const handle = token();
      db.run('UPDATE google_logins SET profile = ?, handle_hash = ?, handle_expires_at = ? WHERE id_hash = ?', sealer.seal(JSON.stringify(profile)), sha256(handle), clock() + SIGNUP_HANDLE_MS, row.id_hash);
      return { handle, signup: true, email: profile.email };
    }
    const u = matchUser(claims);
    const handle = token();
    db.run('UPDATE google_logins SET user_id = ?, handle_hash = ?, handle_expires_at = ? WHERE id_hash = ?', u.id, sha256(handle), clock() + HANDLE_MS, row.id_hash);
    return { handle, user: u };
  }

  // The app exchanges the handle (with the same browser cookie) for the user.
  function finish({ bid, handle }) {
    const row = rowFor(bid);
    if (!row || (row.intent && row.intent !== 'signin') || !row.user_id || !row.handle_hash || row.finished_at || row.handle_expires_at < clock() || !sameHex(sha256(String(handle || '')), row.handle_hash)) return null;
    db.run('UPDATE google_logins SET finished_at = ? WHERE id_hash = ?', clock(), row.id_hash);
    return db.get('SELECT * FROM users WHERE id = ? AND revoked_at IS NULL', row.user_id) || null;
  }

  return { enabled: true, mode: config.mode, clientId, begin, callback, finish, intentFor, sandboxPage: sandbox ? (q, r) => sandbox.page(q, r, clientId) : null };
}

// The set-up page takes a sign-up handle (with the bind value it kept) for the verified Google profile. Single use,
// five minutes, sign-up logins only. Works without Google configured on this server (the website project): it only
// reads the database. Returns null when anything doesn't match.
export function takeGoogleSignup(db, { sealer, clock = domainNow }, { handle, bind }) {
  const h = String(handle || ''), b = String(bind || '');
  if (!/^[A-Za-z0-9_-]{16,}$/.test(h) || !BIND.test(b)) return null;
  const row = db.get(`SELECT * FROM google_logins WHERE handle_hash = ? AND intent = 'signup'`, sha256(h));
  if (!row || row.finished_at || !row.profile || row.handle_expires_at < clock() || !sameHex(sha256('bind:' + b), row.bind_hash || '')) return null;
  db.run('UPDATE google_logins SET finished_at = ?, profile = NULL WHERE id_hash = ? AND finished_at IS NULL', clock(), row.id_hash);
  return JSON.parse(sealer.open(row.profile));
}

/* ---------- sandbox (demo mode only) ---------- */

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// A stand-in for Google: an authorisation page listing fictional accounts, a token endpoint and a key set, all local.
// ID tokens are signed with a key made at start, so the app's verification code runs unchanged.
export function makeGoogleSandbox({ accounts = [], clock = domainNow } = {}) {
  const clientId = 'sandbox-client.apps.googleusercontent.com', clientSecret = 'sandbox-' + token();
  const codes = new Map();
  let keys = null;
  const keyPair = async () => (keys ||= await (async () => {
    const pair = await subtle().generateKey({ ...RS256, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']);
    return { pair, jwk: { ...(await subtle().exportKey('jwk', pair.publicKey)), kid: 'sandbox-1', use: 'sig', alg: 'RS256' } };
  })());
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' } });

  async function sign(claims) {
    const { pair } = await keyPair();
    const head = b64u(JSON.stringify({ alg: 'RS256', kid: 'sandbox-1', typ: 'JWT' })) + '.' + b64u(JSON.stringify(claims));
    return head + '.' + b64u(new Uint8Array(await subtle().sign(RS256, pair.privateKey, Buffer.from(head))));
  }

  async function fetchFn(url, init = {}) {
    if (url === GOOGLE.jwks) return json({ keys: [(await keyPair()).jwk] });
    if (url === GOOGLE.token && init.method === 'POST') {
      const f = new URLSearchParams(String(init.body || ''));
      const c = codes.get(f.get('code'));
      codes.delete(f.get('code'));
      if (!c || c.exp < clock() || f.get('client_id') !== clientId || f.get('client_secret') !== clientSecret || f.get('redirect_uri') !== c.redirectUri
        || f.get('grant_type') !== 'authorization_code' || pkceChallenge(f.get('code_verifier') || '') !== c.challenge) return json({ error: 'invalid_grant' }, 400);
      const iat = Math.floor(clock() / 1000);
      return json({ id_token: await sign({ iss: 'https://accounts.google.com', aud: clientId, azp: clientId, sub: c.account.sub, email: c.account.email, email_verified: true, name: c.account.name, iat, exp: iat + 3600, nonce: c.nonce }) });
    }
    throw new Error('The Google sandbox has no network.');
  }

  function page(q, expectedRedirect, id) {
    if (q.client_id !== id || q.response_type !== 'code' || q.code_challenge_method !== 'S256' || !q.code_challenge || !q.state || !q.nonce
      || !String(q.scope || '').split(' ').includes('openid') || q.redirect_uri !== expectedRedirect) return null;
    const back = extra => '/api/auth/google/callback?' + new URLSearchParams({ state: q.state, ...extra });
    const rows = accounts.map(a => {
      const code = token();
      codes.set(code, { account: a, nonce: q.nonce, challenge: q.code_challenge, redirectUri: q.redirect_uri, exp: clock() + 5 * 60e3 });
      return `<li><a href="${esc(back({ code }))}"><b>${esc(a.name)}</b>${a.note ? ` (${esc(a.note)})` : ''}<br><span>${esc(a.email)}</span></a></li>`;
    }).join('');
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Google sign-in (sandbox)</title>
<style>body{font:16px system-ui,sans-serif;color:#131313;background:#f6f6f8;margin:0;display:grid;place-items:center;min-height:100vh}main{background:#fff;border-radius:16px;padding:32px;max-width:420px;box-shadow:0 2px 12px #0001}h1{font-size:22px;margin:0 0 8px}p{color:#6e6e73;margin:0 0 20px}ul{list-style:none;padding:0;margin:0 0 20px}li a{display:block;padding:12px 16px;border:1px solid #ddd;border-radius:10px;margin-bottom:8px;color:inherit;text-decoration:none}li a:hover{border-color:#540649}span{color:#6e6e73;font-size:14px}</style></head>
<body><main><h1>Choose an account</h1><p>Sandbox: this stands in for Google in the RentWatch demo. The accounts are fictional and nothing leaves this server.</p><ul>${rows}</ul><a href="${esc(back({ error: 'access_denied' }))}">Cancel</a></main></body></html>`;
  }

  return { clientId, clientSecret, fetch: fetchFn, page, sign };
}
