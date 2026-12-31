import { scrypt, randomBytes, timingSafeEqual, randomInt } from 'node:crypto';
import { promisify } from 'node:util';
import { uid, sha256, bad, HttpError } from './repo.js';
import { now } from '../shared/domain.js';

const scryptAsync = promisify(scrypt);
const SESSION_MS = 12 * 36e5;
const MAX_FAILS = 5, LOCK_MS = 60e3;

export async function hashPassword(pw) {
  const salt = randomBytes(16);
  const key = await scryptAsync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}
export async function verifyPassword(pw, stored) {
  const [alg, s, k] = String(stored || '').split('$');
  if (alg !== 'scrypt') { await scryptAsync(pw, 'x', 64); return false; }
  const key = await scryptAsync(pw, Buffer.from(s, 'base64'), 64, { N: 16384, r: 8, p: 1 });
  const want = Buffer.from(k, 'base64');
  return want.length === key.length && timingSafeEqual(want, key);
}
// Readable one-time codes: no 0/O, 1/I.
export function inviteCode() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 8; i++) s += a[randomInt(a.length)];
  return s.slice(0, 4) + '-' + s.slice(4);
}
export const normCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^(.{4})(.{4})$/, '$1-$2');
export const sixDigits = () => String(randomInt(100000, 1000000));
export const randomToken = () => randomBytes(32).toString('base64url');

export function makeAuth(db) {
  const fails = new Map();

  function checkRate(key) {
    const f = fails.get(key);
    if (f && f.until > now()) throw new HttpError(429, 'Too many attempts. Try again in a minute.');
  }
  function recordFail(key) {
    const f = fails.get(key) || { n: 0, until: 0 };
    f.n++;
    if (f.n >= MAX_FAILS) { f.until = now() + LOCK_MS; f.n = 0; }
    fails.set(key, f);
  }
  const clearFails = key => fails.delete(key);

  function createSession(userId) {
    const token = randomToken();
    db.run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)', sha256(token), userId, now(), now() + SESSION_MS);
    return token;
  }
  function userForSession(token) {
    if (!token) return null;
    const r = db.get(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.revoked_at IS NULL`, sha256(token), now());
    // "Last active" for staff (admin Landlords and Tenants): written at most once an hour per person.
    if (r && !(r.last_seen_at > now() - 36e5)) { db.run('UPDATE users SET last_seen_at = ? WHERE id = ?', now(), r.id); r.last_seen_at = now(); }
    return r || null;
  }
  const endSession = token => token && db.run('DELETE FROM sessions WHERE token_hash = ?', sha256(token));
  const endAllSessions = userId => db.run('DELETE FROM sessions WHERE user_id = ?', userId);

  // Single-use, expiring tokens are stored only as hashes.
  function issueToken(kind, userId, ttlMs, raw = randomToken()) {
    db.run(`UPDATE tokens SET used_at = ? WHERE user_id = ? AND kind = ? AND used_at IS NULL`, now(), userId, kind);
    db.run('INSERT INTO tokens (hash, kind, user_id, expires_at, created_at) VALUES (?,?,?,?,?)', sha256(kind + ':' + raw), kind, userId, now() + ttlMs, now());
    return raw;
  }
  function consumeToken(kind, raw) {
    const r = db.get('SELECT * FROM tokens WHERE hash = ? AND kind = ?', sha256(kind + ':' + raw), kind);
    if (!r || r.used_at || r.expires_at < now()) return null;
    db.run('UPDATE tokens SET used_at = ? WHERE hash = ?', now(), r.hash);
    return r.user_id;
  }
  // MFA codes are short, so they are bound to a pending sign-in id and allow few attempts.
  function issueMfa(userId) {
    const pending = uid(), code = sixDigits();
    db.run(`UPDATE tokens SET used_at = ? WHERE user_id = ? AND kind = 'mfa' AND used_at IS NULL`, now(), userId);
    db.run(`INSERT INTO tokens (hash, kind, user_id, expires_at, created_at) VALUES (?, 'mfa', ?, ?, ?)`, sha256('mfa:' + pending + ':' + code), userId, now() + 5 * 60e3, now());
    db.run(`INSERT INTO tokens (hash, kind, user_id, expires_at, created_at) VALUES (?, 'mfa', ?, ?, ?)`, sha256('mfa-pending:' + pending), userId, now() + 5 * 60e3, now());
    return { pending, code };
  }
  function consumeMfa(pending, code) {
    const p = db.get(`SELECT * FROM tokens WHERE hash = ? AND kind = 'mfa'`, sha256('mfa-pending:' + pending));
    if (!p || p.used_at || p.expires_at < now()) throw bad('This sign-in has expired. Sign in again.');
    const r = db.get(`SELECT * FROM tokens WHERE hash = ? AND kind = 'mfa'`, sha256('mfa:' + pending + ':' + String(code || '').trim()));
    if (!r || r.used_at || r.expires_at < now()) {
      db.run('UPDATE tokens SET attempts = attempts + 1 WHERE hash = ?', p.hash);
      if (p.attempts + 1 >= MAX_FAILS) db.run('UPDATE tokens SET used_at = ? WHERE hash = ?', now(), p.hash);
      throw bad('That code is not right.');
    }
    db.run('UPDATE tokens SET used_at = ? WHERE hash IN (?, ?)', now(), r.hash, p.hash);
    return r.user_id;
  }

  // Authenticator-app sign-ins: a pending sign-in id with no code attached; the code is checked by the caller.
  function issuePending(userId) {
    const pending = uid();
    db.run(`UPDATE tokens SET used_at = ? WHERE user_id = ? AND kind = 'mfa' AND used_at IS NULL`, now(), userId);
    db.run(`INSERT INTO tokens (hash, kind, user_id, expires_at, created_at) VALUES (?, 'mfa', ?, ?, ?)`, sha256('mfa-pending:' + pending), userId, now() + 10 * 60e3, now());
    return pending;
  }
  function pendingRow(pending) {
    const p = db.get(`SELECT * FROM tokens WHERE hash = ? AND kind = 'mfa'`, sha256('mfa-pending:' + String(pending || '')));
    if (!p || p.used_at || p.expires_at < now()) throw bad('This sign-in has expired. Sign in again.');
    return p;
  }
  const pendingUser = pending => pendingRow(pending).user_id;
  function finishPending(pending, ok) {
    const p = pendingRow(pending);
    if (!ok) {
      db.run('UPDATE tokens SET attempts = attempts + 1 WHERE hash = ?', p.hash);
      if (p.attempts + 1 >= MAX_FAILS) db.run('UPDATE tokens SET used_at = ? WHERE hash = ?', now(), p.hash);
      throw bad('That code is not right. Use the current 6-digit code from your authenticator app.');
    }
    db.run('UPDATE tokens SET used_at = ? WHERE hash = ?', now(), p.hash);
    return p.user_id;
  }

  return { checkRate, recordFail, clearFails, createSession, userForSession, endSession, endAllSessions, issueToken, consumeToken, issueMfa, consumeMfa, issuePending, pendingUser, finishPending };
}
