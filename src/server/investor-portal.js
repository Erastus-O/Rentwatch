// Investor area (rentwatch.org.uk/invest) in illustration mode.
// Investors create an account (password plus an authenticator app), browse the fictional catalogue and register
// interest, and see a sample portfolio. Registering interest records only that the person wants to hear more: no
// amount, reservation, commitment, payment or holding is created, and nothing is sent to any developer or partner.
// The live investment flows stay in src/server/investments.js behind their switches (all off).
import { createHash, randomBytes } from 'node:crypto';
import { uid, bad, notFound, HttpError } from './repo.js';
import { now } from '../shared/domain.js';
import { hashPassword, verifyPassword } from './auth.js';
import * as totp from './totp.js';
import { OPPORTUNITIES, opportunity, samplePortfolio, ILLUSTRATION } from '../shared/invest-demo.js';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS inv_users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, pw_hash TEXT NOT NULL,
  totp_secret TEXT, totp_pending TEXT, totp_step INTEGER, acknowledged TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS inv_sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, mfa_ok INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS inv_interests (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, opportunity_id TEXT NOT NULL, created_at INTEGER NOT NULL, withdrawn_at INTEGER,
  UNIQUE (user_id, opportunity_id)
);
`;
export const ACK_VERSION = 'invest-illustration-2026-12';
const SESSION_MS = 12 * 3600e3;
const sha = s => createHash('sha256').update(String(s)).digest('hex');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function makeInvestorPortal(db, { sealer, clock = now }) {
  db.exec(SCHEMA);
  const fails = new Map();

  async function startSession(u) {
    const token = randomBytes(24).toString('base64url');
    db.run('INSERT INTO inv_sessions (token_hash, user_id, mfa_ok, created_at, expires_at) VALUES (?,?,0,?,?)', sha(token), u.id, clock(), clock() + SESSION_MS);
    if (u.totp_secret) return { token, mfa: 'totp' };
    const secret = totp.newSecret();
    db.run('UPDATE inv_users SET totp_pending = ? WHERE id = ?', sealer.seal(secret), u.id);
    return { token, mfa: 'enrol', enrol: await totp.enrolment(secret, u.email, 'RentWatch Investors') };
  }

  async function signUp({ name, email, password, acknowledge }) {
    const e = String(email || '').trim().toLowerCase(), n = String(name || '').trim();
    if (!n) throw bad('Enter your name.');
    if (!EMAIL.test(e)) throw bad('Enter a valid email address.');
    if (String(password || '').length < 12) throw bad('Choose a password of at least 12 characters.');
    if (acknowledge !== true) throw bad('Confirm that you understand this is an illustration and no investment is available.');
    // The same answer whether or not the address is already registered would need email; until email is open to
    // everyone, a clear message is more useful than a silent duplicate.
    if (db.get('SELECT id FROM inv_users WHERE email = ?', e)) throw new HttpError(409, 'There is already an account for this email. Sign in instead.');
    const id = uid();
    db.run('INSERT INTO inv_users (id, email, name, pw_hash, acknowledged, created_at) VALUES (?,?,?,?,?,?)', id, e, n.slice(0, 120), await hashPassword(password), ACK_VERSION, clock());
    return startSession(db.get('SELECT * FROM inv_users WHERE id = ?', id));
  }

  async function signIn(email, password) {
    const k = String(email || '').trim().toLowerCase();
    const f = fails.get(k) || { n: 0, until: 0 };
    if (f.until > clock()) throw new HttpError(429, 'Too many attempts. Wait a few minutes and try again.');
    const u = db.get('SELECT * FROM inv_users WHERE email = ?', k);
    if (!u || !(await verifyPassword(String(password || ''), u.pw_hash))) {
      f.n++; if (f.n >= 5) { f.until = clock() + 5 * 60e3; f.n = 0; } fails.set(k, f);
      throw new HttpError(401, 'Email or password not recognised.');
    }
    fails.delete(k);
    return startSession(u);
  }

  function confirmMfa(token, code) {
    const s = db.get('SELECT * FROM inv_sessions WHERE token_hash = ?', sha(token || ''));
    if (!s || s.expires_at < clock()) throw new HttpError(401, 'Your sign-in expired. Sign in again.');
    if (s.attempts >= 5) throw new HttpError(401, 'Too many wrong codes. Sign in again.');
    const u = db.get('SELECT * FROM inv_users WHERE id = ?', s.user_id);
    const secret = u.totp_secret || u.totp_pending;
    const step = secret ? totp.check(sealer.open(secret), code, { now: clock(), lastStep: u.totp_step ?? -1 }) : null;
    if (step === null) { db.run('UPDATE inv_sessions SET attempts = attempts + 1 WHERE token_hash = ?', s.token_hash); throw new HttpError(401, 'That code is not right. Use the current code from your authenticator app.'); }
    if (u.totp_secret) db.run('UPDATE inv_users SET totp_step = ? WHERE id = ?', step, u.id);
    else db.run('UPDATE inv_users SET totp_secret = totp_pending, totp_pending = NULL, totp_step = ? WHERE id = ?', step, u.id);
    db.run('UPDATE inv_sessions SET mfa_ok = 1 WHERE token_hash = ?', s.token_hash);
    return { ok: true };
  }

  // The signed-in investor, or null. Sessions count only after the authenticator code.
  function context(token) {
    if (!token) return null;
    const s = db.get('SELECT * FROM inv_sessions WHERE token_hash = ?', sha(token));
    if (!s || !s.mfa_ok || s.expires_at < clock()) return null;
    return db.get('SELECT id, email, name FROM inv_users WHERE id = ?', s.user_id) || null;
  }
  const need = u => { if (!u) throw new HttpError(401, 'Sign in to RentWatch for Investors.'); return u; };
  const signOut = token => { if (token) db.run('DELETE FROM inv_sessions WHERE token_hash = ?', sha(token)); };

  const interestsOf = userId => db.all('SELECT opportunity_id, created_at FROM inv_interests WHERE user_id = ? AND withdrawn_at IS NULL ORDER BY created_at DESC', userId)
    .map(r => ({ opportunityId: r.opportunity_id, at: r.created_at, name: opportunity(r.opportunity_id)?.name || 'Unknown' }));

  function me(u) {
    need(u);
    return { user: { name: u.name, email: u.email }, label: ILLUSTRATION, interests: interestsOf(u.id) };
  }
  function opportunities(u) {
    const mine = u ? new Set(interestsOf(u.id).map(i => i.opportunityId)) : new Set();
    return { label: ILLUSTRATION, opportunities: OPPORTUNITIES.map(o => ({ ...o, interested: mine.has(o.id) })) };
  }
  function registerInterest(u, opportunityId) {
    need(u);
    const op = opportunity(opportunityId);
    if (!op) throw notFound();
    if (op.status === 'funded') throw bad(`${op.name} is fully funded in this illustration, so there is nothing to register interest in.`);
    const row = db.get('SELECT id FROM inv_interests WHERE user_id = ? AND opportunity_id = ?', u.id, op.id);
    if (row) db.run('UPDATE inv_interests SET withdrawn_at = NULL, created_at = ? WHERE id = ?', clock(), row.id);
    else db.run('INSERT INTO inv_interests (id, user_id, opportunity_id, created_at) VALUES (?,?,?,?)', uid(), u.id, op.id, clock());
    return { ok: true, message: `Interest in ${op.name} recorded. ${ILLUSTRATION} Nothing has been reserved and no money is taken.` };
  }
  function withdrawInterest(u, opportunityId) {
    need(u);
    db.run('UPDATE inv_interests SET withdrawn_at = ? WHERE user_id = ? AND opportunity_id = ? AND withdrawn_at IS NULL', clock(), u.id, String(opportunityId || ''));
    return { ok: true };
  }
  function portfolio(u) { need(u); return samplePortfolio(); }

  return { signUp, signIn, confirmMfa, context, signOut, me, opportunities, registerInterest, withdrawInterest, portfolio };
}
