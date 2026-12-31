// Operations: the staff side of RentWatch.
//
// One staff console over every module (rent, payments, developers, investors, support). Routine work is automatic;
// anything that needs a person becomes a case in a team queue, with the reason, owner, urgency, deadline and active
// holds visible. Built from "Rent Watch Backend and Operations" (24 December 2026):
//   - cases move New → Assigned → In review → Waiting → Resolved → Closed; a reply or reversal reopens the case;
//   - claiming is atomic (two people can't claim the same case); a handoff keeps the deadline and needs acceptance;
//   - a stable key (case type + record + triggering episode) means repeated events add to the timeline, not new cases;
//   - Waiting needs a named dependency and a follow-up date; P0 and fixed deadlines are never paused;
//   - closing records decision code, reason, actor, evidence and the confirmed result; a pending provider response
//     keeps a case open; closing a support case can't lift another team's hold;
//   - manual financial adjustments, protected hold releases, live publication and switching a service back on need a
//     second authorised person (the two-person rule); protective pauses are immediate;
//   - staff need MFA; every read of a case, every change and every approval is audited.
// Timings are proposals for staffing and testing, not promises to customers.
import { randomBytes, createHash } from 'node:crypto';
import { uid, bad, conflict, notFound, HttpError } from './repo.js';
import { now } from '../shared/domain.js';
import { hashPassword, verifyPassword } from './auth.js';
import * as totp from './totp.js';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS staff (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE, pw_hash TEXT NOT NULL,
  roles TEXT NOT NULL, mfa INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL,
  totp_secret TEXT, totp_pending TEXT, totp_step INTEGER
);
CREATE TABLE IF NOT EXISTS staff_resets (
  token_hash TEXT PRIMARY KEY, staff_id TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS staff_sessions (
  token_hash TEXT PRIMARY KEY, staff_id TEXT NOT NULL REFERENCES staff(id), mfa_ok INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cases (
  id TEXT PRIMARY KEY, key TEXT NOT NULL, type TEXT NOT NULL, team TEXT NOT NULL, priority TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('new','assigned','in_review','waiting','resolved','closed')),
  title TEXT NOT NULL, reason TEXT NOT NULL, subject_type TEXT, subject_id TEXT, tenancy_id TEXT, org_id TEXT,
  owner TEXT, pending_owner TEXT, due_at INTEGER NOT NULL, dependency TEXT, follow_up INTEGER, provider_pending INTEGER NOT NULL DEFAULT 0,
  decision_code TEXT, decision_reason TEXT, evidence TEXT, result TEXT, closed_by TEXT,
  rev INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS cases_one_open_per_key ON cases(key) WHERE status NOT IN ('resolved','closed');
CREATE INDEX IF NOT EXISTS cases_queue ON cases(team, status, priority, due_at);
CREATE TABLE IF NOT EXISTS case_events (
  id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id), at INTEGER NOT NULL, actor TEXT NOT NULL,
  kind TEXT NOT NULL, text TEXT NOT NULL, vis TEXT NOT NULL DEFAULT 'internal'
);
CREATE TABLE IF NOT EXISTS ops_switches (
  key TEXT PRIMARY KEY, enabled INTEGER NOT NULL, reason TEXT, updated_by TEXT, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ops_actions (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL, reason TEXT NOT NULL,
  requested_by TEXT NOT NULL, approved_by TEXT, status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','done','failed')),
  result TEXT, created_at INTEGER NOT NULL, decided_at INTEGER
);
CREATE TABLE IF NOT EXISTS ops_audit (
  id TEXT PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT, detail TEXT, correlation TEXT,
  purpose TEXT, subject_kind TEXT
);
CREATE INDEX IF NOT EXISTS ops_audit_target ON ops_audit(target, at);
CREATE INDEX IF NOT EXISTS ops_audit_actor ON ops_audit(actor, at);
`;

// The eight working roles, plus (Founder decision D1, 31 Dec 2026, docs/admin/PLAN.md) `owner`, who holds every capability
// but still can't approve their own two-person request, and `readonly`, who sees counts and masked lists only and can
// never act. Capabilities per role: src/server/admin/policy.js.
export const STAFF_ROLES = ['support', 'rent', 'verification', 'finance', 'reviewer', 'engineering', 'manager', 'compliance', 'owner', 'readonly'];
export const CASE_STATUSES = ['new', 'assigned', 'in_review', 'waiting', 'resolved', 'closed'];
export const TEAMS = ['support', 'rent', 'payments', 'finance', 'developers', 'investors', 'controls'];
// Which staff roles work which team's queue. Managers see workload summaries, not case contents, by default.
export const TEAM_ROLES = { support: ['support'], rent: ['rent'], payments: ['rent', 'finance'], finance: ['finance'], developers: ['verification', 'reviewer'], investors: ['compliance', 'support'], controls: ['engineering', 'manager'] };
// Proposed first-response targets (staffed time). P0 also pages on-call and escalates after 15 minutes.
export const TARGET_MIN = { P0: 15, P1: 4 * 60, P2: 24 * 60, P3: 48 * 60 };
// Service switches. Live money and investment features default off and need two people to turn on.
export const SWITCHES = {
  rent_collection: { label: 'New rent debits and Pay now', default: false },
  recovery_send: { label: 'Recovery messages to tenants', default: false },
  refunds: { label: 'Submitting approved refunds to Stripe', default: false },
  developer_writes: { label: 'Developer workspace changes', default: true },
  investor_education: { label: 'Public investor education pages', default: true },
  investor_updates: { label: 'Investor updates sign-up', default: true },
  partner_sharing: { label: 'Sharing project packs with partners', default: false },
  live_offers: { label: 'Live investment offers', default: false },
  commitments: { label: 'Investor commitments and orders', default: false },
  holdings: { label: 'Investor holdings and statements', default: false },
  distributions: { label: 'Distributions', default: false },
  handover: { label: 'Live property handover', default: false },
};
// Actions a second authorised person must approve, and who may approve them.
export const TWO_PERSON = {
  manual_adjustment: ['finance', 'reviewer'],
  hold_release: ['reviewer', 'rent'],
  live_publication: ['compliance', 'reviewer'],
  switch_on: ['manager', 'engineering'],
  refund: ['finance', 'reviewer'],
  support_access: ['reviewer', 'manager'],
};

const sha = s => createHash('sha256').update(String(s)).digest('hex');
// Due time from a priority: P0 in clock minutes; others counted in business days (weekends skipped), London time
// approximated by UTC for the pilot.
export function dueFrom(start, priority) {
  const m = TARGET_MIN[priority];
  if (priority === 'P0' || priority === 'P1') return start + m * 60e3;
  let t = start, days = m / (24 * 60);
  while (days > 0) { t += 24 * 3600e3; const d = new Date(t).getUTCDay(); if (d !== 0 && d !== 6) days--; }
  return t;
}

export function makeOps(db, { clock = now, demo = false, sealer = { seal: x => x, open: x => x }, outbox = null, adminUrl = '' } = {}) {
  db.exec(SCHEMA);
  // Per-instance copies, so an optional module (Lettings, demo only) can add its team, switch and two-person action
  // without changing what other instances (production) list.
  const teams = [...TEAMS], teamRoles = { ...TEAM_ROLES }, switchDefs = { ...SWITCHES }, twoPerson = { ...TWO_PERSON };
  function extend({ team, roles, switches: sw = {}, actions = {} } = {}) {
    if (team && !teams.includes(team)) { teams.push(team); teamRoles[team] = roles; }
    Object.assign(switchDefs, sw); Object.assign(twoPerson, actions);
  }
  // Authenticator columns, for staff tables made before they existed (SQLite files, the first Supabase schema).
  for (const c of ['totp_secret TEXT', 'totp_pending TEXT', 'totp_step BIGINT']) { try { db.exec(`ALTER TABLE staff ADD COLUMN ${c}`); } catch { /* already there */ } }
  try { db.exec('ALTER TABLE staff_sessions ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0'); } catch { /* already there */ }
  // The purpose of a sensitive read and the kind of record it touched (admin plan, section 3.7).
  for (const c of ['purpose TEXT', 'subject_kind TEXT']) { try { db.exec(`ALTER TABLE ops_audit ADD COLUMN ${c}`); } catch { /* already there */ } }
  const audit = (actor, action, target, detail, correlation, { purpose = null, subjectKind = null } = {}) => db.run('INSERT INTO ops_audit (id, at, actor, action, target, detail, correlation, purpose, subject_kind) VALUES (?,?,?,?,?,?,?,?,?)', uid(), clock(), actor, action, target || null, detail ? String(detail).slice(0, 500) : null, correlation || null, purpose, subjectKind);
  const event = (caseId, actor, kind, text, vis = 'internal') => db.run('INSERT INTO case_events (id, case_id, at, actor, kind, text, vis) VALUES (?,?,?,?,?,?,?)', uid(), caseId, clock(), actor, kind, String(text).slice(0, 2000), vis);

  /* ---------- staff ---------- */
  const rolesOf = s => String(s.roles).split(',').filter(Boolean);
  // `owner` holds every working role; `readonly` holds none of them.
  const has = (s, ...roles) => rolesOf(s).includes('owner') || rolesOf(s).some(r => roles.includes(r));
  async function addStaff({ name, email, password, roles }, by = 'system') {
    const rs = [...new Set(roles)].filter(r => STAFF_ROLES.includes(r));
    if (!rs.length) throw bad(`Give at least one role: ${STAFF_ROLES.join(', ')}.`);
    if (!password || password.length < 12) throw bad('Staff passwords need at least 12 characters.');
    const id = 'stf_' + uid();
    db.run('INSERT INTO staff (id, name, email, pw_hash, roles, mfa, active, created_at) VALUES (?,?,?,?,?,0,1,?)', id, name, email, await hashPassword(password), rs.join(','), clock());
    audit(by, 'staff.add', id, rs.join(','));
    return { id, name, email, roles: rs };
  }
  const staffById = id => db.get('SELECT * FROM staff WHERE id = ? AND active = 1', id);
  // Sign-in gives a session that can't do anything until MFA is confirmed (codes come from the staff member's
  // authenticator; in demo mode the check is simulated).
  async function signIn(email, password) {
    const s = db.get('SELECT * FROM staff WHERE email = ? AND active = 1', email);
    if (!s || !(await verifyPassword(password, s.pw_hash))) throw new HttpError(401, 'Email or password not recognised.');
    const token = randomBytes(32).toString('base64url');
    db.run('INSERT INTO staff_sessions (token_hash, staff_id, mfa_ok, created_at, expires_at) VALUES (?,?,0,?,?)', sha(token), s.id, clock(), clock() + 8 * 3600e3);
    audit(s.id, 'staff.signin', s.id);
    if (demo || s.totp_secret) return { token, mfaRequired: true, method: demo ? 'demo' : 'totp' };
    // First sign-in: set up an authenticator app.
    const secret = totp.newSecret();
    db.run('UPDATE staff SET totp_pending = ? WHERE id = ?', sealer.seal(secret), s.id);
    return { token, mfaRequired: true, method: 'enrol', enrol: await totp.enrolment(secret, s.email, 'RentWatch Admin') };
  }
  // Demo mode accepts any 6 digits; otherwise the code must come from the staff member's authenticator app.
  function confirmMfa(token, code) {
    const row = db.get('SELECT * FROM staff_sessions WHERE token_hash = ?', sha(token));
    if (!row || row.expires_at < clock()) throw new HttpError(401, 'Session expired.');
    if (row.attempts >= 5) throw new HttpError(401, 'Too many wrong codes. Sign in again.');
    const s = db.get('SELECT * FROM staff WHERE id = ?', row.staff_id);
    let step = null;
    if (demo) step = /^\d{6}$/.test(String(code || '')) ? 0 : null;
    else if (s.totp_secret || s.totp_pending) step = totp.check(sealer.open(s.totp_secret || s.totp_pending), code, { now: clock(), lastStep: s.totp_step ?? -1 });
    if (step === null) {
      db.run('UPDATE staff_sessions SET attempts = attempts + 1 WHERE token_hash = ?', sha(token));
      audit(s.id, 'staff.mfa_failed', s.id);
      throw new HttpError(401, 'Code not recognised. Use the current 6-digit code from your authenticator app.');
    }
    if (!demo) {
      if (s.totp_secret) db.run('UPDATE staff SET totp_step = ? WHERE id = ?', step, s.id);
      else db.run('UPDATE staff SET totp_secret = totp_pending, totp_pending = NULL, totp_step = ? WHERE id = ?', step, s.id);
    }
    db.run('UPDATE staff_sessions SET mfa_ok = 1 WHERE token_hash = ?', sha(token));
    db.run('UPDATE staff SET mfa = 1 WHERE id = ?', row.staff_id);
    audit(s.id, 'staff.mfa_ok', s.id);
    return { ok: true };
  }
  // A staff member changes their own password: the current one is required, the new one must be long and different,
  // and every other session of theirs is ended.
  async function changePassword(s, token, current, next) {
    requireStaff(s);
    const row = db.get('SELECT pw_hash FROM staff WHERE id = ?', s.id);
    if (!(await verifyPassword(String(current || ''), row.pw_hash))) { audit(s.id, 'staff.password_failed', s.id); throw bad('Your current password is not right.'); }
    const pw = String(next || '');
    if (pw.length < 12) throw bad('Use at least 12 characters for the new password.');
    if (pw === current) throw bad('Choose a password you have not used here.');
    db.run('UPDATE staff SET pw_hash = ? WHERE id = ?', await hashPassword(pw), s.id);
    const ended = Number(db.run('DELETE FROM staff_sessions WHERE staff_id = ? AND token_hash <> ?', s.id, sha(token)).changes);
    audit(s.id, 'staff.password_changed', s.id, ended ? `${ended} other session(s) signed out` : null);
    return { ok: true, signedOut: ended };
  }
  // Forgotten password. A single-use link, emailed to the staff address, that expires in 30 minutes (at most three an
  // hour; the same answer for unknown or inactive addresses). Setting the new password also needs the current
  // authenticator code, ends every session and every other link, is audited, and is confirmed by email.
  const resetLink = token => `${adminUrl}#reset=${token}`;
  function requestReset(email) {
    const s = db.get('SELECT * FROM staff WHERE email = ? AND active = 1', String(email || '').trim());
    if (!s) return { ok: true };
    if (db.get('SELECT COUNT(*) AS n FROM staff_resets WHERE staff_id = ? AND created_at > ?', s.id, clock() - 3600e3).n >= 3) { audit(s.id, 'staff.reset_limited', s.id); return { ok: true }; }
    const token = randomBytes(32).toString('base64url');
    db.run('INSERT INTO staff_resets (token_hash, staff_id, expires_at, created_at) VALUES (?,?,?,?)', sha(token), s.id, clock() + 30 * 60e3, clock());
    audit(s.id, 'staff.reset_requested', s.id);
    outbox?.enqueue({ kind: 'staffReset', channel: 'email', recipient: s.email, subject: 'Reset your RentWatch Admin password',
      body: `Someone asked to reset the password for your RentWatch Admin account.\n\nChoose a new password with this link:\n${resetLink(token)}\n\nIt works once and expires in 30 minutes.${s.totp_secret ? " You'll also need your authenticator app." : ''}\n\nIf this wasn't you, ignore this email and tell the Founder: your password stays the same.`,
      dedupe: 'staff-reset:' + sha(token) });
    return { ok: true, ...(demo ? { demoToken: token } : {}) };
  }
  function resetInfo(token) {
    const r = db.get('SELECT * FROM staff_resets WHERE token_hash = ?', sha(token || ''));
    const s = r && staffById(r.staff_id);
    if (!r || !s || r.used_at || r.expires_at < clock()) throw bad('This link has expired or has already been used. Ask for a new one.');
    return { needsCode: demo || !!s.totp_secret };
  }
  async function resetPassword(token, { password, confirm, code }) {
    const r = db.get('SELECT * FROM staff_resets WHERE token_hash = ?', sha(token || ''));
    const s = r && staffById(r.staff_id);
    if (!r || !s || r.used_at || r.expires_at < clock()) throw bad('This link has expired or has already been used. Ask for a new one.');
    const pw = String(password || '');
    if (pw.length < 12 || pw !== confirm) throw bad('Use at least 12 characters and type the same password twice.');
    if (demo) { if (!/^\d{6}$/.test(String(code || ''))) throw new HttpError(401, 'Enter the current code from your authenticator app.'); }
    else if (s.totp_secret) {
      const step = totp.check(sealer.open(s.totp_secret), code, { now: clock(), lastStep: s.totp_step ?? -1 });
      if (step === null) { audit(s.id, 'staff.reset_code_failed', s.id); throw new HttpError(401, 'Enter the current code from your authenticator app.'); }
      db.run('UPDATE staff SET totp_step = ? WHERE id = ?', step, s.id);
    }
    if (await verifyPassword(pw, s.pw_hash)) throw bad('Choose a password you have not used here.');
    db.run('UPDATE staff SET pw_hash = ? WHERE id = ?', await hashPassword(pw), s.id);
    db.run('UPDATE staff_resets SET used_at = ? WHERE staff_id = ? AND used_at IS NULL', clock(), s.id);
    const ended = Number(db.run('DELETE FROM staff_sessions WHERE staff_id = ?', s.id).changes);
    audit(s.id, 'staff.password_reset', s.id, ended ? `${ended} session(s) signed out` : null);
    outbox?.enqueue({ kind: 'staffPasswordChanged', channel: 'email', recipient: s.email, subject: 'Your RentWatch Admin password was changed',
      body: `The password for your RentWatch Admin account was just changed with a reset link, and every session was signed out.\n\nIf this wasn't you, tell the Founder straight away.`, dedupe: 'staff-pw-changed:' + sha(token) });
    return { ok: true };
  }
  const signOut = token => { if (token) db.run('DELETE FROM staff_sessions WHERE token_hash = ?', sha(token)); };
  function session(token) {
    const row = token && db.get('SELECT * FROM staff_sessions WHERE token_hash = ?', sha(token));
    if (!row || row.expires_at < clock()) return null;
    const s = staffById(row.staff_id);
    if (!s) return null;
    return { ...s, roles: rolesOf(s), mfaOk: !!row.mfa_ok };
  }
  const requireStaff = (s, ...roles) => {
    if (!s) throw new HttpError(401, 'Staff sign-in needed.');
    if (!s.mfaOk) throw new HttpError(403, 'Confirm your sign-in code first.');
    if (roles.length && !has(s, ...roles)) throw new HttpError(403, 'Your role does not allow this.');
    return s;
  };
  const canSeeTeam = (s, team) => has(s, ...(teamRoles[team] || [])) || has(s, 'reviewer');

  /* ---------- cases ---------- */
  const caseRow = r => r && ({ id: r.id, key: r.key, type: r.type, team: r.team, priority: r.priority, status: r.status, title: r.title, reason: r.reason,
    subject: r.subject_type ? { type: r.subject_type, id: r.subject_id } : null, tenancyId: r.tenancy_id, orgId: r.org_id, owner: r.owner, pendingOwner: r.pending_owner,
    dueAt: r.due_at, breached: !['resolved', 'closed', 'waiting'].includes(r.status) && r.due_at < clock(), dependency: r.dependency, followUp: r.follow_up,
    providerPending: !!r.provider_pending, decision: r.decision_code ? { code: r.decision_code, reason: r.decision_reason, evidence: r.evidence, result: r.result, by: r.closed_by } : null,
    rev: r.rev, createdAt: r.created_at, updatedAt: r.updated_at });
  // Opens a case, or adds to the open one with the same stable key (case type + record + triggering episode).
  function openCase({ key, type, team, priority = 'P2', title, reason, subject, tenancyId, orgId, providerPending = false, actor = 'system' }) {
    if (!teams.includes(team)) throw bad(`Team must be one of ${teams.join(', ')}.`);
    if (!TARGET_MIN[priority]) throw bad('Priority must be P0 to P3.');
    const k = key || `${type}:${subject?.id || tenancyId || uid()}`;
    return db.tx(() => {
      const open = db.get(`SELECT * FROM cases WHERE key = ? AND status NOT IN ('resolved','closed')`, k);
      if (open) {
        event(open.id, actor, 'system', `Repeated: ${reason}`);
        db.run('UPDATE cases SET updated_at = ? WHERE id = ?', clock(), open.id);
        return { ...caseRow(open), repeated: true };
      }
      const id = 'case_' + uid(), ts = clock();
      db.run(`INSERT INTO cases (id, key, type, team, priority, status, title, reason, subject_type, subject_id, tenancy_id, org_id, due_at, provider_pending, created_at, updated_at)
        VALUES (?,?,?,?,?, 'new', ?,?,?,?,?,?,?,?,?,?)`, id, k, type, team, priority, title, reason, subject?.type || null, subject?.id || null, tenancyId || null, orgId || null, dueFrom(ts, priority), providerPending ? 1 : 0, ts, ts);
      event(id, actor, 'system', reason);
      if (priority === 'P0') event(id, 'system', 'page', 'P0: affected action blocked; on-call paged; escalate to the duty lead if not acknowledged in 15 minutes.');
      audit(actor, 'case.open', id, `${type} ${priority}`);
      return caseRow(db.get('SELECT * FROM cases WHERE id = ?', id));
    });
  }
  const getCase = id => { const r = db.get('SELECT * FROM cases WHERE id = ?', id); if (!r) throw notFound(); return r; };
  function viewCase(s, id) {
    requireStaff(s);
    const r = getCase(id);
    if (!canSeeTeam(s, r.team)) { audit(s.id, 'case.read.denied', id); throw notFound(); }
    audit(s.id, 'case.read', id);
    const names = Object.fromEntries(db.all('SELECT id, name FROM staff').map(x => [x.id, x.name]));
    return { ...caseRow(r), ownerName: names[r.owner] || null, events: db.all('SELECT at, actor, kind, text, vis FROM case_events WHERE case_id = ? ORDER BY at, rowid', id).map(e => ({ ...e, actor: names[e.actor] || e.actor })) };
  }
  // The queue: permissions are applied before counting, so totals never reveal other teams' work.
  function queue(s, { team, owner, priority, status } = {}) {
    requireStaff(s);
    const mine = teams.filter(t => canSeeTeam(s, t) && (!team || t === team));
    if (!mine.length) {
      if (has(s, 'manager')) return { summary: db.all(`SELECT team, priority, COUNT(*) AS n FROM cases WHERE status NOT IN ('resolved','closed') GROUP BY team, priority`), cases: [] };
      throw new HttpError(403, 'You have no queue.');
    }
    let rows = db.all(`SELECT * FROM cases WHERE team IN (${mine.map(() => '?').join(',')}) ORDER BY CASE priority WHEN 'P0' THEN 0 WHEN 'P1' THEN 1 WHEN 'P2' THEN 2 ELSE 3 END, due_at`, ...mine);
    if (owner) rows = rows.filter(r => (owner === 'me' ? r.owner === s.id : owner === 'none' ? !r.owner : r.owner === owner));
    if (priority) rows = rows.filter(r => r.priority === priority);
    rows = rows.filter(r => (status ? r.status === status : !['resolved', 'closed'].includes(r.status)));
    const out = { cases: rows.map(caseRow), count: rows.length };
    if (has(s, 'manager')) out.summary = db.all(`SELECT team, priority, COUNT(*) AS n FROM cases WHERE status NOT IN ('resolved','closed') GROUP BY team, priority`);
    return out;
  }
  const expect = (r, rev) => { if (rev !== undefined && Number(rev) !== r.rev) throw conflict(`The case changed since you loaded it (now revision ${r.rev}). Reload and try again.`); };
  const bump = (id, sets, args) => db.run(`UPDATE cases SET ${sets}, rev = rev + 1, updated_at = ? WHERE id = ?`, ...args, clock(), id);
  // Atomic claim: the UPDATE only succeeds while the case is unowned.
  function claim(s, id) {
    requireStaff(s);
    const r = getCase(id);
    if (!canSeeTeam(s, r.team)) throw notFound();
    const res = db.run(`UPDATE cases SET owner = ?, status = 'assigned', rev = rev + 1, updated_at = ? WHERE id = ? AND owner IS NULL AND status IN ('new','assigned')`, s.id, clock(), id);
    if (!Number(res.changes)) throw conflict('Someone else has already claimed this case.');
    event(id, s.id, 'assign', `Claimed by ${s.name}.`); audit(s.id, 'case.claim', id);
    return caseRow(getCase(id));
  }
  const mustOwn = (s, r) => { if (r.owner !== s.id) throw new HttpError(403, 'Only the case owner can do this. Claim it or ask for a handoff.'); };
  function review(s, id, rev) { requireStaff(s); const r = getCase(id); mustOwn(s, r); expect(r, rev); bump(id, "status = 'in_review'", []); event(id, s.id, 'status', 'In review.'); return caseRow(getCase(id)); }
  // Handoff keeps the original deadline and only takes effect when the new owner accepts.
  function handoff(s, id, to, reason, rev) {
    requireStaff(s); const r = getCase(id); mustOwn(s, r); expect(r, rev);
    const target = staffById(to); if (!target) throw bad('Choose an active colleague.');
    if (!reason) throw bad('Give a reason for the handoff.');
    bump(id, 'pending_owner = ?', [to]); event(id, s.id, 'handoff', `Handoff to ${target.name} proposed: ${reason}. Deadline unchanged.`);
    return caseRow(getCase(id));
  }
  function acceptHandoff(s, id) {
    requireStaff(s); const r = getCase(id);
    if (r.pending_owner !== s.id) throw new HttpError(403, 'This handoff is not addressed to you.');
    bump(id, 'owner = ?, pending_owner = NULL', [s.id]); event(id, s.id, 'assign', `Handoff accepted by ${s.name}.`);
    return caseRow(getCase(id));
  }
  // Waiting needs a named dependency and a follow-up date. P0 cases and externally fixed deadlines are never paused.
  function wait(s, id, { dependency, followUp, fixedDeadline = false }, rev) {
    requireStaff(s); const r = getCase(id); mustOwn(s, r); expect(r, rev);
    if (!dependency || !followUp) throw bad('Name what you are waiting for and when you will follow up.');
    if (r.priority === 'P0' || fixedDeadline) throw conflict('A P0 case or a fixed deadline can not be paused.');
    bump(id, "status = 'waiting', dependency = ?, follow_up = ?", [dependency, Number(followUp)]);
    event(id, s.id, 'status', `Waiting for ${dependency}; follow up ${new Date(Number(followUp)).toISOString().slice(0, 10)}.`);
    return caseRow(getCase(id));
  }
  function note(s, id, text, vis = 'internal') {
    requireStaff(s); const r = getCase(id); if (!canSeeTeam(s, r.team)) throw notFound();
    if (!['internal', 'customer'].includes(vis)) throw bad('A note is internal or customer-facing.');
    event(id, s.id, vis === 'customer' ? 'reply' : 'note', text, vis); return { ok: true };
  }
  // Resolution records the decision separately from the confirmed result. A case waiting on the provider stays open.
  function resolve(s, id, { code, reason, evidence, result }, rev) {
    requireStaff(s); const r = getCase(id); mustOwn(s, r); expect(r, rev);
    if (!code || !reason || !result) throw bad('Record a decision code, the reason and the confirmed result.');
    if (r.provider_pending) throw conflict('A provider response is still pending. The case stays open until it arrives.');
    bump(id, "status = 'resolved', decision_code = ?, decision_reason = ?, evidence = ?, result = ?, closed_by = ?", [code, reason, evidence || null, result, s.id]);
    event(id, s.id, 'decision', `${code}: ${reason}. Result: ${result}.`); audit(s.id, 'case.resolve', id, code);
    return caseRow(getCase(id));
  }
  function close(s, id, rev) { requireStaff(s); const r = getCase(id); mustOwn(s, r); expect(r, rev); if (r.status !== 'resolved') throw conflict('Resolve the case before closing it.'); bump(id, "status = 'closed'", []); event(id, s.id, 'status', 'Closed.'); return caseRow(getCase(id)); }
  // A customer reply or a reversal reopens the linked case.
  function reopen(key, why, actor = 'system') {
    const r = db.get(`SELECT * FROM cases WHERE key = ? ORDER BY created_at DESC LIMIT 1`, key);
    if (!r) return null;
    if (['resolved', 'closed'].includes(r.status)) {
      if (db.get(`SELECT id FROM cases WHERE key = ? AND status NOT IN ('resolved','closed')`, key)) return null;
      bump(r.id, "status = 'assigned'", []); event(r.id, actor, 'status', `Reopened: ${why}`);
    } else event(r.id, actor, 'system', why);
    return caseRow(getCase(r.id));
  }
  const setProviderPending = (id, pending) => bump(id, 'provider_pending = ?', [pending ? 1 : 0]);

  /* ---------- switches ---------- */
  function isOn(key) {
    if (!switchDefs[key]) throw bad('Unknown switch.');
    const r = db.get('SELECT enabled FROM ops_switches WHERE key = ?', key);
    return r ? !!r.enabled : switchDefs[key].default;
  }
  const writeSwitch = (key, on, by, reason) => db.run('INSERT INTO ops_switches (key, enabled, reason, updated_by, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET enabled = excluded.enabled, reason = excluded.reason, updated_by = excluded.updated_by, updated_at = excluded.updated_at', key, on ? 1 : 0, reason, by, clock());
  // Pausing is immediate for engineering, managers or the owning team; switching on needs a second person.
  function pause(s, key, reason) {
    requireStaff(s, 'engineering', 'manager', 'finance', 'rent', 'compliance');
    if (!reason) throw bad('Give a reason for the pause.');
    writeSwitch(key, false, s.id, reason); audit(s.id, 'switch.off', key, reason);
    return { key, enabled: false };
  }
  const switches = () => Object.entries(switchDefs).map(([key, d]) => ({ key, label: d.label, enabled: isOn(key) }));

  /* ---------- two-person actions ---------- */
  const handlers = {}, prechecks = {}, rejections = {};
  // precheck (optional) runs before an approval is recorded; if it throws, the action stays pending and the approver
  // gets the error (for example "the refund is no longer in a state that allows a replacement").
  // onRejected (optional) runs after a refusal is recorded, so the record it was about can leave its waiting state.
  const onApproved = (kind, fn, { precheck, onRejected } = {}) => { handlers[kind] = fn; if (precheck) prechecks[kind] = precheck; if (onRejected) rejections[kind] = onRejected; };
  const insertAction = (by, kind, payload, reason) => {
    if (!twoPerson[kind]) throw bad('Unknown action.');
    if (!reason) throw bad('Give a reason.');
    const id = 'act_' + uid();
    db.run(`INSERT INTO ops_actions (id, kind, payload, reason, requested_by, status, created_at) VALUES (?,?,?,?,?, 'pending', ?)`, id, kind, JSON.stringify(payload), reason, by, clock());
    audit(by, 'action.request', id, kind);
    return { id, kind, status: 'pending' };
  };
  function request(s, kind, payload, reason) {
    requireStaff(s);
    return insertAction(s.id, kind, payload, reason);
  }
  // A request made by someone outside the staff platform (for example a landlord asking for a replacement refund).
  // Server code only: `by` names the requester ('landlord:<user id>'), who can never approve it (no staff session).
  function requestFor(by, kind, payload, reason) {
    if (!/^[a-z]+:[\w-]+$/.test(String(by || ''))) throw bad('Unknown requester.');
    return insertAction(by, kind, payload, reason);
  }
  // The approver must hold an approving role and must not be the requester. If nobody else is available the item
  // simply stays pending.
  // `note`: the approver's reason (required for a refusal from the console; kept with the decision and in the audit).
  async function approve(s, id, decision = 'approved', note = '') {
    requireStaff(s);
    const a = db.get('SELECT * FROM ops_actions WHERE id = ?', id);
    if (!a) throw notFound();
    if (a.status !== 'pending') throw conflict(`This action was already ${a.status}.`);
    if (a.requested_by === s.id) { audit(s.id, 'action.self_approval.denied', id); throw new HttpError(403, 'You can not approve your own request. A second authorised person must approve it.'); }
    if (!has(s, ...twoPerson[a.kind])) throw new HttpError(403, `Approving ${a.kind.replace('_', ' ')} needs one of: ${twoPerson[a.kind].join(', ')}.`);
    if (decision !== 'rejected' && prechecks[a.kind]) await prechecks[a.kind](JSON.parse(a.payload), { requestedBy: a.requested_by, approvedBy: s.id });
    const why = String(note || '').trim().slice(0, 500);
    if (decision === 'rejected') { db.run(`UPDATE ops_actions SET status = 'rejected', approved_by = ?, decided_at = ?, result = ? WHERE id = ?`, s.id, clock(), why ? JSON.stringify({ reason: why }) : null, id); audit(s.id, 'action.reject', id, `${a.kind}${why ? ` · ${why}` : ''}`); if (rejections[a.kind]) { try { await rejections[a.kind](JSON.parse(a.payload), { requestedBy: a.requested_by, rejectedBy: s.id, reason: why }); } catch { /* the refusal stands */ } } return { id, status: 'rejected' }; }
    db.run(`UPDATE ops_actions SET status = 'approved', approved_by = ?, decided_at = ? WHERE id = ?`, s.id, clock(), id);
    audit(s.id, 'action.approve', id, `${a.kind}${why ? ` · ${why}` : ''}`);
    if (a.kind === 'switch_on') { const p = JSON.parse(a.payload); writeSwitch(p.key, true, s.id, a.reason); }
    let result = null, status = 'done';
    try { if (handlers[a.kind]) result = await handlers[a.kind](JSON.parse(a.payload), { requestedBy: a.requested_by, approvedBy: s.id }); }
    catch (e) { status = 'failed'; result = { error: e.message }; }
    db.run('UPDATE ops_actions SET status = ?, result = ? WHERE id = ?', status, JSON.stringify(result), id);
    return { id, status, result };
  }
  const actions = (s, { status = 'pending' } = {}) => { requireStaff(s); return db.all('SELECT * FROM ops_actions WHERE status = ? ORDER BY created_at', status).map(a => ({ ...a, payload: JSON.parse(a.payload) })); };

  /* ---------- daily scorecard ---------- */
  function scorecard(s) {
    requireStaff(s);
    const open = db.all(`SELECT * FROM cases WHERE status NOT IN ('resolved','closed')`);
    return {
      unassignedUrgent: open.filter(c => !c.owner && ['P0', 'P1'].includes(c.priority)).length,
      breached: open.filter(c => c.status !== 'waiting' && c.due_at < clock()).length,
      overdueFollowUps: open.filter(c => c.status === 'waiting' && c.follow_up && c.follow_up < clock()).length,
      oldestOpen: open.length ? Math.min(...open.map(c => c.created_at)) : null,
      byTeam: teams.map(t => ({ team: t, open: open.filter(c => c.team === t).length })),
      pendingApprovals: db.get(`SELECT COUNT(*) AS n FROM ops_actions WHERE status = 'pending'`).n,
    };
  }

  return { demo, extend, canSeeTeam, addStaff, signIn, confirmMfa, session, signOut, changePassword, requestReset, resetInfo, resetPassword, requireStaff, has, openCase, viewCase, queue, claim, review, handoff, acceptHandoff, wait, note, resolve, close, reopen,
    setProviderPending, isOn, pause, switches, request, requestFor, approve, onApproved, actions, scorecard, audit, event, getCase: id => caseRow(getCase(id)), approvers: twoPerson };
}
