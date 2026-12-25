// For Developers: the private development workspace (Rent Watch For Developers, PRD, FRD F01–F19, Product
// specification). Pilot scope only; partner, investment and handover capabilities (F20–F32) stay off.
//
// Identity is separate from landlord and tenant accounts: developer members have their own credentials, an
// authenticator app (MFA) and memberships in one or more verified organisations. Every request runs in one selected
// organisation; role and state checks run on the server for each call, including downloads.
import { createHash, randomBytes } from 'node:crypto';
import { uid, bad, notFound, conflict, HttpError } from './repo.js';
import { now } from '../shared/domain.js';
import { hashPassword, verifyPassword } from './auth.js';
import * as totp from './totp.js';
import { fundingPosition, cashTiming, stabilised } from '../shared/develop.js';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS dev_orgs (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, company_number TEXT, request_id TEXT, status TEXT NOT NULL,
  plan_state TEXT NOT NULL, trial_ends INTEGER, paid_through INTEGER, stripe_customer TEXT, stripe_subscription TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS dev_users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, pw_hash TEXT NOT NULL,
  totp_secret TEXT, totp_pending TEXT, totp_step INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS dev_memberships (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE (org_id, user_id)
);
CREATE TABLE IF NOT EXISTS dev_invites (
  token_hash TEXT PRIMARY KEY, org_id TEXT NOT NULL, email TEXT NOT NULL, role TEXT NOT NULL, kind TEXT NOT NULL,
  expires_at INTEGER NOT NULL, used_at INTEGER, cancelled_at INTEGER, created_by TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS dev_sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, org_id TEXT, mfa_ok INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS dev_projects (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 1,
  doc TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT
);
CREATE TABLE IF NOT EXISTS dev_files (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, project_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL,
  size INTEGER NOT NULL, sha256 TEXT NOT NULL, data TEXT NOT NULL, version INTEGER NOT NULL, supersedes TEXT, status TEXT NOT NULL,
  scan TEXT NOT NULL, expires_on TEXT, uploaded_by TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS dev_packs (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, project_id TEXT NOT NULL, rev INTEGER NOT NULL, digest TEXT NOT NULL, payload TEXT NOT NULL,
  draft INTEGER NOT NULL, status TEXT NOT NULL, created_by TEXT NOT NULL, reviewer TEXT, reviewed_at INTEGER, review_note TEXT,
  superseded_reason TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS dev_grants (
  id TEXT PRIMARY KEY, pack_id TEXT NOT NULL, user_id TEXT NOT NULL, action TEXT NOT NULL, expires_at INTEGER NOT NULL,
  revoked_at INTEGER, revoked_reason TEXT, created_by TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS dev_support_access (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, project_id TEXT, staff_id TEXT NOT NULL, reason TEXT NOT NULL, scope TEXT NOT NULL,
  expires_at INTEGER NOT NULL, approved_by TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS dev_audit (
  id TEXT PRIMARY KEY, at INTEGER NOT NULL, org_id TEXT, actor TEXT NOT NULL, role TEXT, action TEXT NOT NULL, entity TEXT, detail TEXT
);
`;

export const DEV_ROLES = { admin: 'Developer admin', finance: 'Finance editor', delivery: 'Delivery lead', reviewer: 'Reviewer' };
export const FILE_KINDS = { planning: 'Planning decision', site_control: 'Site control', appraisal: 'Appraisal', programme: 'Programme', credentials: 'Team credentials', funding: 'Funding evidence', evidence: 'Milestone evidence', other: 'Other' };
export const COST_CATEGORIES = ['land', 'works', 'fees', 'finance', 'other'];
export const PLAN = { name: 'Developer pilot', pence: 10000, trialDays: 30 }; // illustrative pilot price from the implementation plan
const INVITE_MS = 48 * 3600e3, SESSION_MS = 12 * 3600e3, MAX_FILE = 3 * 1024 * 1024; // hosting limits requests to 4.5 MB
const sha = s => createHash('sha256').update(String(s)).digest('hex');
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// What each role may do (product specification, role permissions).
const CAN = {
  members: ['admin'], billing: ['admin'], grants: ['admin'],
  details: ['admin', 'delivery'], budget: ['admin', 'finance'], programme: ['admin', 'delivery'], evidence: ['admin', 'delivery'],
  files: ['admin', 'delivery', 'finance'], packs: ['admin', 'delivery'], review: ['reviewer', 'admin'], read: ['admin', 'finance', 'delivery', 'reviewer'],
};

// Starting document for a project: every section present so the stepper can flag what is missing.
const blankDoc = name => ({
  details: { name, legalEntity: '', site: '', postcode: '', tenure: '', phase: '' },
  planning: { authority: '', reference: '', decisionDate: '', status: '', conditions: '' },
  team: { deliveryLead: '', architect: '', contractor: '', otherMembers: '' },
  units: [],
  dates: { start: '', completion: '' },
  budget: { contingencyBp: 1000, costs: [], sources: [] },
  scenarios: { base: { label: 'Base', worksUpliftBp: 0, monthlyRent: 0, occupancyBp: 9500, operatingCosts: 0, homes: 0 }, downside: null },
  milestones: [],
  risks: [],
  notes: '',
});
const SECTIONS = ['details', 'planning', 'team', 'units', 'dates', 'budget', 'scenarios', 'milestones', 'risks', 'notes'];
const MATERIAL = ['details', 'planning', 'team', 'units', 'dates', 'budget', 'scenarios', 'risks'];

export function makeDevspace(db, { ops, outbox, stripe, sealer, publicUrl = '', clock = now, demo = false, log = () => {} }) {
  db.exec(SCHEMA);
  const audit = (orgId, actor, role, action, entity, detail) => db.run('INSERT INTO dev_audit (id, at, org_id, actor, role, action, entity, detail) VALUES (?,?,?,?,?,?,?,?)', uid(), clock(), orgId || null, actor, role || null, action, entity || null, detail ? String(detail).slice(0, 500) : null);
  const need = key => { if (!ops.isOn(key)) throw new HttpError(503, 'Developer workspace changes are paused. Your work is safe; try again later.'); };
  // The workspace is public on the website (rentwatch.org.uk/develop) while the landlord app is closed.
  const link = hash => `${process.env.DEVELOP_URL || publicUrl + '/develop'}#${hash}`;

  /* ---------- organisations, invitations (F02, F03) ---------- */
  // Called by operations when a request is approved: creates the organisation and one bound invitation.
  function approveRequest(request, staffId) {
    const existing = db.get('SELECT * FROM dev_orgs WHERE request_id = ?', request.id);
    const orgId = existing?.id || 'dorg_' + uid();
    if (!existing) db.run(`INSERT INTO dev_orgs (id, name, company_number, request_id, status, plan_state, trial_ends, created_at) VALUES (?,?,?,?, 'active', 'trial', ?, ?)`,
      orgId, request.company, request.company_number || null, request.id, clock() + PLAN.trialDays * 864e5, clock());
    const inv = issueInvite(orgId, request.email, 'admin', 'founding', staffId);
    audit(orgId, staffId, 'staff', 'org.approved', orgId, request.company);
    return { orgId, ...inv };
  }
  function issueInvite(orgId, email, role, kind, by) {
    if (!DEV_ROLES[role]) throw bad('Choose a role.');
    if (!EMAIL.test(String(email || ''))) throw bad('Enter a valid work email.');
    const e = String(email).trim().toLowerCase();
    // Reissue invalidates any earlier open invitation for the same person and organisation.
    db.run('UPDATE dev_invites SET cancelled_at = ? WHERE org_id = ? AND email = ? AND used_at IS NULL AND cancelled_at IS NULL', clock(), orgId, e);
    const token = randomBytes(24).toString('base64url');
    db.run('INSERT INTO dev_invites (token_hash, org_id, email, role, kind, expires_at, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', sha(token), orgId, e, role, kind, clock() + INVITE_MS, by, clock());
    const org = db.get('SELECT name FROM dev_orgs WHERE id = ?', orgId);
    outbox.enqueue({ kind: 'devInvite', channel: 'email', recipient: e, subject: `Your invitation to ${org.name} on RentWatch for Developers`,
      body: `You've been invited to join ${org.name} on RentWatch for Developers as ${DEV_ROLES[role].toLowerCase()}.\n\nAccept your invitation (it works once and expires in 48 hours):\n${link('invite=' + token)}\n\nYou'll set a password and an authenticator app. If you weren't expecting this, ignore this email.`,
      dedupe: 'dev-invite:' + sha(token) });
    audit(orgId, by, null, 'invite.issued', e, role);
    return { invited: e, expires: clock() + INVITE_MS, ...(demo ? { demoToken: token } : {}) };
  }
  // F03: the link is single-use, bound to the email and organisation, and expires after 48 hours.
  function inviteInfo(token) {
    const i = db.get('SELECT * FROM dev_invites WHERE token_hash = ?', sha(token || ''));
    if (!i || i.used_at || i.cancelled_at || i.expires_at < clock()) throw bad('This invitation has expired or has already been used. Ask for a new one.');
    const org = db.get('SELECT name, status FROM dev_orgs WHERE id = ?', i.org_id);
    if (org.status !== 'active') throw bad('This organisation is not active. Contact RentWatch support.');
    return { org: org.name, email: i.email, role: DEV_ROLES[i.role], hasAccount: !!db.get('SELECT id FROM dev_users WHERE email = ?', i.email) };
  }
  async function acceptInvite(token, { name, password, confirm, email }) {
    need('developer_writes');
    const i = db.get('SELECT * FROM dev_invites WHERE token_hash = ?', sha(token || ''));
    if (!i || i.used_at || i.cancelled_at || i.expires_at < clock()) throw bad('This invitation has expired or has already been used. Ask for a new one.');
    if (String(email || '').trim().toLowerCase() !== i.email) { audit(i.org_id, 'anonymous', null, 'invite.mismatch', i.email); throw bad('This invitation was sent to a different email address.'); }
    let u = db.get('SELECT * FROM dev_users WHERE email = ?', i.email);
    if (u) {
      if (!(await verifyPassword(String(password || ''), u.pw_hash))) throw new HttpError(401, 'Sign in with your existing RentWatch for Developers password to accept.');
    } else {
      if (String(password || '').length < 12) throw bad('Use at least 12 characters for your password.');
      if (password !== confirm) throw bad('The passwords do not match.');
      if (!String(name || '').trim()) throw bad('Enter your name.');
      const id = 'du_' + uid();
      db.run('INSERT INTO dev_users (id, email, name, pw_hash, created_at) VALUES (?,?,?,?,?)', id, i.email, String(name).trim().slice(0, 120), await hashPassword(password), clock());
      u = db.get('SELECT * FROM dev_users WHERE id = ?', id);
    }
    const used = db.run('UPDATE dev_invites SET used_at = ? WHERE token_hash = ? AND used_at IS NULL', clock(), i.token_hash);
    if (!Number(used.changes)) throw bad('This invitation has already been used.');
    // Membership becomes active once two-step verification is confirmed (status 'invited' until then).
    db.run(`INSERT INTO dev_memberships (id, org_id, user_id, role, status, created_at) VALUES (?,?,?,?, 'invited', ?) ON CONFLICT(org_id, user_id) DO UPDATE SET role = excluded.role, status = 'invited'`, 'dm_' + uid(), i.org_id, u.id, i.role, clock());
    audit(i.org_id, u.id, i.role, 'invite.accepted', i.email);
    return startSession(u, i.org_id);
  }

  /* ---------- sessions and two-step sign-in (F04) ---------- */
  async function startSession(u, orgId) {
    const token = randomBytes(32).toString('base64url');
    db.run('INSERT INTO dev_sessions (token_hash, user_id, org_id, mfa_ok, created_at, expires_at) VALUES (?,?,?,0,?,?)', sha(token), u.id, orgId || null, clock(), clock() + SESSION_MS);
    if (u.totp_secret) return { token, mfa: 'totp' };
    const secret = totp.newSecret();
    db.run('UPDATE dev_users SET totp_pending = ? WHERE id = ?', sealer.seal(secret), u.id);
    return { token, mfa: 'enrol', enrol: await totp.enrolment(secret, u.email, 'RentWatch Developers') };
  }
  const fails = new Map();
  async function signIn(email, password) {
    const k = String(email || '').toLowerCase();
    const f = fails.get(k) || { n: 0, until: 0 };
    if (f.until > clock()) throw new HttpError(429, 'Too many attempts. Wait a few minutes and try again.');
    const u = db.get('SELECT * FROM dev_users WHERE email = ?', k);
    if (!u || !(await verifyPassword(String(password || ''), u.pw_hash))) {
      f.n++; if (f.n >= 5) { f.until = clock() + 5 * 60e3; f.n = 0; } fails.set(k, f);
      throw new HttpError(401, 'Email or password not recognised.');
    }
    fails.delete(k);
    const first = db.get(`SELECT m.org_id FROM dev_memberships m JOIN dev_orgs o ON o.id = m.org_id WHERE m.user_id = ? AND m.status IN ('active','invited') AND o.status = 'active' ORDER BY m.created_at LIMIT 1`, u.id);
    return startSession(u, first?.org_id || null);
  }
  function confirmMfa(token, code) {
    const s = db.get('SELECT * FROM dev_sessions WHERE token_hash = ?', sha(token || ''));
    if (!s || s.expires_at < clock()) throw new HttpError(401, 'Your sign-in expired. Sign in again.');
    if (s.attempts >= 5) throw new HttpError(401, 'Too many wrong codes. Sign in again.');
    const u = db.get('SELECT * FROM dev_users WHERE id = ?', s.user_id);
    const secret = u.totp_secret || u.totp_pending;
    const step = secret ? totp.check(sealer.open(secret), code, { now: clock(), lastStep: u.totp_step ?? -1 }) : null;
    if (step === null) { db.run('UPDATE dev_sessions SET attempts = attempts + 1 WHERE token_hash = ?', s.token_hash); throw new HttpError(401, 'That code is not right. Use the current code from your authenticator app.'); }
    if (u.totp_secret) db.run('UPDATE dev_users SET totp_step = ? WHERE id = ?', step, u.id);
    else db.run('UPDATE dev_users SET totp_secret = totp_pending, totp_pending = NULL, totp_step = ? WHERE id = ?', step, u.id);
    db.run('UPDATE dev_sessions SET mfa_ok = 1 WHERE token_hash = ?', s.token_hash);
    // An invited membership becomes active after MFA.
    db.run(`UPDATE dev_memberships SET status = 'active' WHERE user_id = ? AND status = 'invited'`, u.id);
    return { ok: true };
  }
  const signOut = token => { if (token) db.run('DELETE FROM dev_sessions WHERE token_hash = ?', sha(token)); };
  // Resolves the session, its user and the selected organisation's membership. Revocation blocks the next request.
  function context(token) {
    const s = token && db.get('SELECT * FROM dev_sessions WHERE token_hash = ?', sha(token));
    if (!s || s.expires_at < clock()) return null;
    const u = db.get('SELECT id, email, name FROM dev_users WHERE id = ?', s.user_id);
    if (!u) return null;
    const m = s.org_id && db.get(`SELECT m.*, o.name AS org_name, o.status AS org_status FROM dev_memberships m JOIN dev_orgs o ON o.id = m.org_id WHERE m.org_id = ? AND m.user_id = ?`, s.org_id, u.id);
    const member = m && m.status === 'active' && m.org_status === 'active' ? { orgId: m.org_id, orgName: m.org_name, role: m.role } : null;
    return { token, user: u, mfaOk: !!s.mfa_ok, member, suspended: m && (m.status === 'suspended' || m.org_status === 'suspended') };
  }
  const require = (ctx, ...perms) => {
    if (!ctx) throw new HttpError(401, 'Sign in to RentWatch for Developers.');
    if (!ctx.mfaOk) throw new HttpError(403, 'Confirm your sign-in code first.');
    if (!ctx.member) throw new HttpError(403, ctx.suspended ? 'Your access to this organisation is suspended. Contact RentWatch support.' : 'Choose an organisation you belong to.');
    for (const p of perms) if (!CAN[p].includes(ctx.member.role)) throw new HttpError(403, `Your role (${DEV_ROLES[ctx.member.role]}) can't do this.`);
    return ctx.member;
  };
  function me(ctx) {
    if (!ctx) throw new HttpError(401, 'Sign in to RentWatch for Developers.');
    if (!ctx.mfaOk) throw new HttpError(403, 'Confirm your sign-in code first.');
    const memberships = db.all(`SELECT m.org_id, m.role, m.status, o.name, o.status AS org_status FROM dev_memberships m JOIN dev_orgs o ON o.id = m.org_id WHERE m.user_id = ? AND m.status IN ('active','suspended')`, ctx.user.id)
      .map(r => ({ orgId: r.org_id, name: r.name, role: r.role, roleLabel: DEV_ROLES[r.role], available: r.status === 'active' && r.org_status === 'active' }));
    return { user: ctx.user, member: ctx.member && { ...ctx.member, roleLabel: DEV_ROLES[ctx.member.role] }, memberships, suspended: !!ctx.suspended, entitlement: ctx.member ? entitlement(ctx.member.orgId) : null, can: ctx.member ? Object.fromEntries(Object.entries(CAN).map(([k, r]) => [k, r.includes(ctx.member.role)])) : {} };
  }
  // A deliberate switch to an organisation the person actually belongs to.
  function switchOrg(ctx, orgId) {
    if (!ctx?.mfaOk) throw new HttpError(401, 'Sign in first.');
    const m = db.get(`SELECT m.* FROM dev_memberships m JOIN dev_orgs o ON o.id = m.org_id WHERE m.org_id = ? AND m.user_id = ? AND m.status = 'active' AND o.status = 'active'`, orgId, ctx.user.id);
    if (!m) throw notFound();
    db.run('UPDATE dev_sessions SET org_id = ? WHERE token_hash = ?', orgId, sha(ctx.token));
    audit(orgId, ctx.user.id, m.role, 'org.switch', orgId);
    return { ok: true };
  }
  // Password reset: an emailed link, then the authenticator code (fresh verification).
  function requestReset(email) {
    const u = db.get('SELECT * FROM dev_users WHERE email = ?', String(email || '').trim().toLowerCase());
    // At most three links an hour; the answer is the same either way, and for unknown emails.
    if (u && db.get(`SELECT COUNT(*) AS n FROM dev_invites WHERE email = ? AND kind = 'reset' AND created_at > ?`, u.email, clock() - 3600e3).n >= 3) return { ok: true };
    if (u) {
      const token = randomBytes(24).toString('base64url');
      db.run(`INSERT INTO dev_invites (token_hash, org_id, email, role, kind, expires_at, created_by, created_at) VALUES (?, '', ?, 'reset', 'reset', ?, 'system', ?)`, sha(token), u.email, clock() + 3600e3, clock());
      outbox.enqueue({ kind: 'devReset', channel: 'email', recipient: u.email, subject: 'Reset your RentWatch for Developers password', body: `Reset your password with this link:\n${link('reset=' + token)}\n\nIt works once and expires in 1 hour.${u.totp_secret ? " You'll also need your authenticator app." : ''} If you didn't ask for this, ignore this email: your password stays the same.`, dedupe: 'dev-reset:' + sha(token) });
      return { ok: true, ...(demo ? { demoToken: token } : {}) };
    }
    return { ok: true };
  }
  function resetInfo(token) {
    const i = db.get(`SELECT * FROM dev_invites WHERE token_hash = ? AND kind = 'reset'`, sha(token || ''));
    if (!i || i.used_at || i.expires_at < clock()) throw bad('This link has expired or has already been used. Ask for a new one.');
    return { needsCode: !!db.get('SELECT totp_secret FROM dev_users WHERE email = ?', i.email)?.totp_secret };
  }
  async function resetPassword(token, { password, confirm, code }) {
    const i = db.get(`SELECT * FROM dev_invites WHERE token_hash = ? AND kind = 'reset'`, sha(token || ''));
    if (!i || i.used_at || i.expires_at < clock()) throw bad('This link has expired or has already been used. Ask for a new one.');
    const u = db.get('SELECT * FROM dev_users WHERE email = ?', i.email);
    if (String(password || '').length < 12 || password !== confirm) throw bad('Use at least 12 characters and type the same password twice.');
    // Members who finished set-up need the current authenticator code; someone who never completed it sets one up at next sign-in.
    if (u.totp_secret) {
      const step = totp.check(sealer.open(u.totp_secret), code, { now: clock(), lastStep: u.totp_step ?? -1 });
      if (step === null) throw new HttpError(401, 'Enter the current code from your authenticator app.');
      db.run('UPDATE dev_users SET totp_step = ? WHERE id = ?', step, u.id);
    }
    db.run('UPDATE dev_users SET pw_hash = ? WHERE id = ?', await hashPassword(password), u.id);
    db.run(`UPDATE dev_invites SET used_at = ? WHERE email = ? AND kind = 'reset' AND used_at IS NULL`, clock(), u.email); // every outstanding link
    db.run('DELETE FROM dev_sessions WHERE user_id = ?', u.id); // signed out everywhere
    fails.delete(u.email);
    audit(null, u.id, null, 'password.reset', u.id);
    return { ok: true };
  }

  /* ---------- team (F05) ---------- */
  function team(ctx) {
    const m = require(ctx, 'read');
    return {
      members: db.all(`SELECT m.id, m.role, m.status, u.name, u.email, u.id AS uid FROM dev_memberships m JOIN dev_users u ON u.id = m.user_id WHERE m.org_id = ? ORDER BY m.status, u.name`, m.orgId)
        .map(r => ({ id: r.id, userId: r.uid, name: r.name, email: r.email, role: r.role, roleLabel: DEV_ROLES[r.role], status: r.status, you: r.uid === ctx.user.id })),
      invites: CAN.members.includes(m.role) ? db.all(`SELECT email, role, expires_at FROM dev_invites WHERE org_id = ? AND kind != 'reset' AND used_at IS NULL AND cancelled_at IS NULL AND expires_at > ?`, m.orgId, clock()).map(r => ({ email: r.email, role: r.role, expires: r.expires_at })) : [],
    };
  }
  function inviteMember(ctx, { email, role }) {
    const m = require(ctx, 'members'); need('developer_writes'); writable(m.orgId);
    return issueInvite(m.orgId, email, role, 'member', ctx.user.id);
  }
  const admins = orgId => db.get(`SELECT COUNT(*) AS n FROM dev_memberships WHERE org_id = ? AND role = 'admin' AND status = 'active'`, orgId).n;
  function setMember(ctx, membershipId, { role, status }) {
    const m = require(ctx, 'members'); need('developer_writes');
    const t = db.get('SELECT * FROM dev_memberships WHERE id = ? AND org_id = ?', membershipId, m.orgId);
    if (!t) throw notFound();
    const losingAdmin = t.role === 'admin' && t.status === 'active' && ((role && role !== 'admin') || status === 'suspended');
    if (losingAdmin && admins(m.orgId) <= 1) throw conflict('Make someone else an administrator first. An organisation always keeps one.');
    if (role) { if (!DEV_ROLES[role]) throw bad('Choose a role.'); db.run('UPDATE dev_memberships SET role = ? WHERE id = ?', role, t.id); }
    if (status) {
      if (!['active', 'suspended'].includes(status)) throw bad('Choose active or suspended.');
      db.run('UPDATE dev_memberships SET status = ? WHERE id = ?', status, t.id);
    }
    audit(m.orgId, ctx.user.id, m.role, 'member.change', t.id, JSON.stringify({ role, status }));
    return { ok: true };
  }

  /* ---------- billing and entitlement (F18) ---------- */
  function entitlement(orgId) {
    const o = db.get('SELECT * FROM dev_orgs WHERE id = ?', orgId);
    const t = clock();
    const active = (o.trial_ends && o.trial_ends > t) || (o.paid_through && o.paid_through > t);
    return { state: o.plan_state, active: !!active, trialEnds: o.trial_ends, paidThrough: o.paid_through, plan: PLAN };
  }
  // When the entitlement has ended, new edits stop; reads and exports stay.
  const writable = orgId => { if (!entitlement(orgId).active) throw new HttpError(402, 'Your subscription has ended. You can still read and export your work. An administrator can renew under Billing.'); };
  async function checkout(ctx) {
    const m = require(ctx, 'billing');
    const o = db.get('SELECT * FROM dev_orgs WHERE id = ?', m.orgId);
    if (o.plan_state === 'active' && o.paid_through > clock()) throw bad('Your subscription is already active.');
    db.run(`UPDATE dev_orgs SET plan_state = 'pending' WHERE id = ?`, m.orgId);
    audit(m.orgId, ctx.user.id, m.role, 'billing.checkout', m.orgId);
    if (!stripe?.enabled) return { pending: true, url: null, note: 'Payments are not connected in this environment.' };
    const cs = await stripe.call('POST', '/checkout/sessions', {
      mode: 'subscription', customer_email: ctx.user.email, client_reference_id: m.orgId,
      line_items: [{ quantity: 1, price_data: { currency: 'gbp', unit_amount: PLAN.pence, recurring: { interval: 'month' }, product_data: { name: `RentWatch for Developers · ${PLAN.name}` } } }],
      subscription_data: { metadata: { kind: 'dev_subscription', devOrg: m.orgId } }, metadata: { kind: 'dev_subscription', devOrg: m.orgId },
      success_url: link('billing?checkout=done'), cancel_url: link('billing?checkout=cancelled'),
    }, { idempotencyKey: `dev-checkout:${m.orgId}:${Math.floor(clock() / 600e3)}` });
    return { pending: true, url: cs.url };
  }
  const ownsSubscription = id => !!(id && db.get('SELECT id FROM dev_orgs WHERE stripe_subscription = ?', id));
  // Entitlement changes only on a verified provider event. Repeats change nothing.
  function stripeEvent(ev, obj) {
    if (ev.type === 'checkout.session.completed') {
      const orgId = obj.metadata?.devOrg;
      const o = orgId && db.get('SELECT * FROM dev_orgs WHERE id = ?', orgId);
      if (!o) return { ignored: true };
      if (o.stripe_subscription === obj.subscription && o.plan_state === 'active') return { duplicate: true };
      db.run(`UPDATE dev_orgs SET plan_state = 'active', stripe_customer = ?, stripe_subscription = ?, paid_through = ? WHERE id = ?`, obj.customer || null, obj.subscription || null, Math.max(o.paid_through || 0, clock()) + 31 * 864e5, orgId);
      audit(orgId, 'stripe', null, 'billing.active', obj.subscription);
      return { status: 'active' };
    }
    const subId = obj.subscription || (ev.type.startsWith('customer.subscription') ? obj.id : null);
    const o = subId && db.get('SELECT * FROM dev_orgs WHERE stripe_subscription = ?', subId);
    if (!o) return { ignored: true };
    if (ev.type === 'invoice.paid') {
      const end = (obj.lines?.data?.[0]?.period?.end || 0) * 1000;
      if (end && end > (o.paid_through || 0)) db.run(`UPDATE dev_orgs SET plan_state = 'active', paid_through = ? WHERE id = ?`, end, o.id);
      return { status: 'renewed' };
    }
    if (ev.type === 'invoice.payment_failed') { db.run(`UPDATE dev_orgs SET plan_state = 'past_due' WHERE id = ?`, o.id); return { status: 'past_due' }; }
    if (ev.type === 'customer.subscription.deleted') { db.run(`UPDATE dev_orgs SET plan_state = 'cancelled' WHERE id = ?`, o.id); audit(o.id, 'stripe', null, 'billing.cancelled', subId); return { status: 'cancelled' }; } // access runs to paid_through
    return { ignored: true };
  }
  // Demo and tests only: stands in for Stripe's confirmation.
  function demoConfirm(ctx) {
    if (!demo) throw notFound();
    const m = require(ctx, 'billing');
    return stripeEvent({ type: 'checkout.session.completed' }, { metadata: { devOrg: m.orgId }, subscription: 'sub_demo_' + m.orgId, customer: 'cus_demo' });
  }

  /* ---------- projects (F07, F11, F12, F17) ---------- */
  const loadProject = (m, id) => {
    const p = db.get('SELECT * FROM dev_projects WHERE id = ?', id);
    if (!p || p.org_id !== m.orgId) throw notFound(); // another organisation's project returns nothing about it
    return { ...p, doc: JSON.parse(p.doc) };
  };
  function projects(ctx) {
    const m = require(ctx, 'read');
    return db.all('SELECT * FROM dev_projects WHERE org_id = ? AND status != ? ORDER BY updated_at DESC', m.orgId, 'archived').map(p => {
      const doc = JSON.parse(p.doc);
      const elig = eligibility(m, { ...p, doc });
      return { id: p.id, name: p.name, status: p.status, rev: p.rev, updatedAt: p.updated_at, site: doc.details.site, blockers: elig.blockers.length, missingEvidence: elig.blockers.filter(b => b.kind === 'evidence').length, next: nextAction(p.status, elig) };
    });
  }
  const nextAction = (status, elig) => status === 'draft' ? (elig.blockers.length ? `Complete ${elig.blockers.length} item${elig.blockers.length > 1 ? 's' : ''} before review` : 'Submit for review')
    : status === 'review' ? 'Waiting for the reviewer' : status === 'changes' ? 'Make the requested changes' : status === 'reviewed' ? 'Prepare and share the proposal' : status === 'construction' ? 'Record milestone progress' : '';
  function createProject(ctx, { name }, idem) {
    const m = require(ctx, 'details'); need('developer_writes'); writable(m.orgId);
    if (!String(name || '').trim()) throw bad('Give the project a name.');
    if (idem) { const prior = db.get(`SELECT entity FROM dev_audit WHERE action = 'project.create' AND detail = ? AND org_id = ?`, 'idem:' + idem, m.orgId); if (prior) return project(ctx, prior.entity); }
    const id = 'dprj_' + uid();
    db.run(`INSERT INTO dev_projects (id, org_id, name, status, rev, doc, created_at, updated_at, updated_by) VALUES (?,?,?, 'draft', 1, ?,?,?,?)`, id, m.orgId, String(name).trim().slice(0, 120), JSON.stringify(blankDoc(String(name).trim())), clock(), clock(), ctx.user.id);
    audit(m.orgId, ctx.user.id, m.role, 'project.create', id, idem ? 'idem:' + idem : null);
    return project(ctx, id);
  }
  function project(ctx, id) {
    const m = require(ctx, 'read');
    const p = loadProject(m, id);
    const doc = { ...p.doc };
    if (m.role === 'reviewer') delete doc.notes; // internal notes stay with the editing team
    return { id: p.id, name: p.name, status: p.status, rev: p.rev, updatedAt: p.updated_at, doc, eligibility: eligibility(m, p), forecast: forecast(p.doc), duplicateSite: duplicateSite(m.orgId, p) };
  }
  // Which sections each role may change.
  const sectionPerm = { details: 'details', planning: 'details', team: 'details', units: 'details', dates: 'details', risks: 'details', notes: 'details', budget: 'budget', scenarios: 'budget', milestones: 'programme' };
  // F12: a write carries the revision it was based on. A stale write is refused with the fields that changed since.
  function patchProject(ctx, id, { rev, changes = {} }) {
    const m = require(ctx, 'read'); need('developer_writes'); writable(m.orgId);
    const p = loadProject(m, id);
    const keys = Object.keys(changes).filter(k => SECTIONS.includes(k));
    if (!keys.length) throw bad('Nothing to save.');
    for (const k of keys) if (!CAN[sectionPerm[k]].includes(m.role)) throw new HttpError(403, `Your role can't change ${k}.`);
    if (Number(rev) !== p.rev) {
      // The sections changed by the saves made since the caller's revision.
      const recent = db.all(`SELECT action, detail FROM dev_audit WHERE entity = ? AND action IN ('project.save','milestone.evidence','milestone.review','milestone.reopen') ORDER BY at DESC LIMIT ?`, id, Math.max(1, p.rev - Number(rev)));
      const changed = [...new Set(recent.flatMap(r => (r.action === 'project.save' ? String(r.detail || '').split(',') : ['milestones'])).filter(Boolean))];
      const e = conflict(`Someone saved this project after you opened it (now revision ${p.rev}). Review their changes, then apply yours again. Your draft is kept.`);
      e.extra = { rev: p.rev, changedSections: changed, current: Object.fromEntries(keys.map(k => [k, p.doc[k]])) };
      throw e;
    }
    const doc = { ...p.doc };
    for (const k of keys) doc[k] = validateSection(k, changes[k], doc);
    const name = doc.details.name || p.name;
    const res = db.run('UPDATE dev_projects SET doc = ?, name = ?, rev = rev + 1, updated_at = ?, updated_by = ? WHERE id = ? AND rev = ?', JSON.stringify(doc), name, clock(), ctx.user.id, id, p.rev);
    if (!Number(res.changes)) throw conflict('Someone saved at the same moment. Reload and try again.');
    audit(m.orgId, ctx.user.id, m.role, 'project.save', id, keys.join(','));
    // F17: a material change after review supersedes approved snapshots and revokes their sharing.
    if (keys.some(k => MATERIAL.includes(k))) supersede(m.orgId, id, `Changed after review: ${keys.filter(k => MATERIAL.includes(k)).join(', ')}`, ctx.user.id);
    if (p.status === 'reviewed' && keys.some(k => MATERIAL.includes(k))) db.run(`UPDATE dev_projects SET status = 'draft' WHERE id = ?`, id);
    return project(ctx, id);
  }
  function validateSection(k, v, doc) {
    const str = x => String(x ?? '').slice(0, 500);
    const pence = (x, label) => { const n = Number(x); if (!Number.isInteger(n) || n < 0) throw bad(`${label} must be a whole number of pence, not negative.`); return n; };
    switch (k) {
      case 'details': case 'planning': case 'team': case 'dates': return Object.fromEntries(Object.keys(doc[k]).map(f => [f, str(v?.[f])]));
      case 'notes': return str(v).slice(0, 4000);
      case 'risks': return (Array.isArray(v) ? v : []).slice(0, 50).map(r => ({ id: r.id || 'r' + uid().slice(0, 6), text: str(r.text), owner: str(r.owner), status: ['open', 'mitigated', 'closed'].includes(r.status) ? r.status : 'open' }));
      case 'units': {
        const seen = new Set();
        return (Array.isArray(v) ? v : []).slice(0, 500).map(u => {
          const key = str(u.key).trim();
          if (!key) throw bad('Each unit needs a unit key (for example A-101).');
          if (seen.has(key)) throw bad(`Unit key ${key} appears twice.`); seen.add(key);
          return { key, type: str(u.type), beds: Number(u.beds) || 0, rent: pence(u.rent || 0, `Rent for ${key}`) };
        });
      }
      case 'budget': {
        const ids = new Set();
        const costs = (v?.costs || []).slice(0, 500).map(c => {
          const id = c.id || 'c' + uid().slice(0, 8);
          if (ids.has(id)) throw bad('A cost line appears twice.'); ids.add(id);
          if (c.currency && c.currency !== 'GBP') throw bad('Costs must be in GBP.');
          if (!COST_CATEGORIES.includes(c.category)) throw bad(`Cost category must be one of ${COST_CATEGORIES.join(', ')}.`);
          const phasing = (c.phasing || []).map((x, i) => pence(x, `Phasing month ${i + 1}`));
          return { id, category: c.category, label: str(c.label), net: pence(c.net, 'Net cost'), tax: pence(c.tax || 0, 'Non-recoverable tax'), eligible: !!c.eligible, phasing, status: ['firm', 'estimate', 'unknown'].includes(c.status) ? c.status : 'estimate' };
        });
        const sources = (v?.sources || []).slice(0, 100).map(s => {
          const id = s.id || 's' + uid().slice(0, 8);
          if (ids.has(id)) throw bad('A funding line appears twice.'); ids.add(id);
          return { id, type: ['equity', 'debt', 'grant', 'other'].includes(s.type) ? s.type : 'other', label: str(s.label), amount: pence(s.amount, 'Funding amount'),
            status: ['committed', 'indicative', 'expired', 'withdrawn'].includes(s.status) ? s.status : 'indicative', evidenceFile: s.evidenceFile || null, expiresOn: str(s.expiresOn), draws: (s.draws || []).map((x, i) => pence(x, `Draw month ${i + 1}`)), facilityLimit: s.facilityLimit ? pence(s.facilityLimit, 'Facility limit') : null };
        });
        const bp = Number(v?.contingencyBp ?? 1000);
        if (!Number.isInteger(bp) || bp < 0 || bp > 5000) throw bad('Contingency must be between 0% and 50%.');
        const contingencyPhasing = (v?.contingencyPhasing || []).map((x, i) => pence(x, `Contingency month ${i + 1}`));
        return { contingencyBp: bp, costs, sources, contingencyPhasing };
      }
      case 'scenarios': {
        const sc = x => x && ({ label: str(x.label) || 'Scenario', worksUpliftBp: Number(x.worksUpliftBp) || 0, homes: Number(x.homes) || 0, monthlyRent: pence(x.monthlyRent || 0, 'Monthly rent'), occupancyBp: Math.min(10000, Math.max(0, Number(x.occupancyBp) || 0)), operatingCosts: pence(x.operatingCosts || 0, 'Operating costs') });
        return { base: sc(v?.base) || doc.scenarios.base, downside: v?.downside ? sc(v.downside) : null };
      }
      case 'milestones': return validateMilestones(v, doc.milestones);
    }
    return v;
  }
  const duplicateSite = (orgId, p) => {
    const pc = String(p.doc.details.postcode || '').replace(/\s/g, '').toLowerCase();
    if (!pc) return null;
    const other = db.all('SELECT id, name, doc FROM dev_projects WHERE org_id = ? AND id != ?', orgId, p.id).find(o => { const d = JSON.parse(o.doc).details; return String(d.postcode || '').replace(/\s/g, '').toLowerCase() === pc && (d.phase || '') === (p.doc.details.phase || ''); });
    return other ? { id: other.id, name: other.name, note: 'Same postcode and phase as another project. Check it is a separate scheme or phase; projects are never merged.' } : null;
  };

  /* ---------- calculations (F09–F11) ---------- */
  // Totals, monthly cash, peak need and the stabilised operation, per scenario. Every total is explained in words.
  function forecast(doc) {
    const b = doc.budget, out = {}, warnings = [];
    const committed = b.sources.filter(s => s.status === 'committed' && s.evidenceFile && !(s.expiresOn && s.expiresOn < new Date(clock()).toISOString().slice(0, 10)));
    for (const s of b.sources) {
      if (s.status === 'committed' && !s.evidenceFile) warnings.push(`${s.label || 'A funding source'} is marked committed but has no evidence, so it doesn't reduce the gap.`);
      if (s.expiresOn && s.expiresOn < new Date(clock()).toISOString().slice(0, 10)) warnings.push(`${s.label || 'A funding source'} expired on ${s.expiresOn} and is excluded.`);
      const drawn = (s.draws || []).reduce((a, x) => a + x, 0);
      if (drawn > s.amount) warnings.push(`${s.label || 'A funding source'}: scheduled draws exceed the amount.`);
    }
    for (const c of b.costs) {
      const phased = c.phasing.reduce((a, x) => a + x, 0);
      if (c.phasing.length && phased !== c.net + c.tax) warnings.push(`${c.label || c.category}: monthly phasing (£${(phased / 100).toLocaleString('en-GB')}) doesn't match its gross cost (£${((c.net + c.tax) / 100).toLocaleString('en-GB')}).`);
      if (c.status === 'unknown') warnings.push(`${c.label || c.category}: cost is unknown, not zero. Totals exclude it.`);
    }
    for (const [key, sc] of Object.entries(doc.scenarios)) {
      if (!sc) continue;
      const uplift = line => (line.category === 'works' ? Math.floor((line.net + line.tax) * (10000 + (sc.worksUpliftBp || 0)) / 10000 + 0.5) : line.net + line.tax);
      const lines = b.costs.filter(c => c.status !== 'unknown').map(c => ({ category: c.category, pence: uplift(c), eligibleForContingency: c.eligible }));
      const f = fundingPosition({ costs: lines, contingencyBp: b.contingencyBp, sources: committed.map(s => ({ pence: s.amount, status: 'committed', verified: true })) });
      const months = Math.max(0, ...b.costs.map(c => c.phasing.length), ...b.sources.map(s => (s.draws || []).length), (b.contingencyPhasing || []).length);
      const scale = c => (c.category === 'works' && sc.worksUpliftBp ? (10000 + sc.worksUpliftBp) / 10000 : 1);
      const cp = b.contingencyPhasing || [], cpTotal = cp.reduce((a, x) => a + x, 0), cpScale = cpTotal ? f.contingency / cpTotal : 0;
      const costRow = Array.from({ length: months }, (_, i) => Math.round(b.costs.reduce((a, c) => a + (c.phasing[i] || 0) * scale(c), 0) + (cp[i] || 0) * cpScale));
      const inRow = Array.from({ length: months }, (_, i) => committed.reduce((a, s) => a + ((s.draws || [])[i] || 0), 0));
      const cash = months ? cashTiming({ costs: costRow, inflows: inRow }) : { periods: [], peakNeed: 0, peakPeriod: null };
      // A draw above a facility's own limit is flagged in the month it happens (each facility checked on its own).
      for (const s of committed.filter(x => x.facilityLimit)) { let drawn = 0; cash.periods.forEach((per, i) => { drawn += (s.draws || [])[i] || 0; if (drawn > s.facilityLimit) per.overFacility = true; }); }
      const ops = sc.homes && sc.monthlyRent ? stabilised({ homes: sc.homes, monthlyRent: sc.monthlyRent, occupancyBp: sc.occupancyBp, operatingCosts: sc.operatingCosts }) : null;
      const money = p => '£' + (p / 100).toLocaleString('en-GB', { maximumFractionDigits: 0 });
      out[key] = {
        label: sc.label, ...f, cash, operations: ops,
        explain: [
          `Total cost ${money(f.total)}: costs ${money(f.direct)} plus contingency ${money(f.contingency)} (${b.contingencyBp / 100}% of eligible lines only).`,
          `Committed capital ${money(f.committed)}: verified committed sources only. ${money(b.sources.reduce((a, s) => a + s.amount, 0) - f.committed)} of other funding is excluded.`,
          f.surplus ? `Surplus ${money(f.surplus)}: verified sources exceed cost.` : `Unfunded requirement ${money(f.gap)}: total cost less committed capital.`,
          cash.peakNeed ? `Peak cash need ${money(cash.peakNeed)} in month ${cash.peakPeriod}. This is a timing need shown beside the overall gap; never add the two.` : 'No negative cash month in the schedule.',
          ops ? `Stabilised net operating income ${money(ops.noi)} a year (before debt, tax and distributions). This is not an investor payout.` : 'Add homes, rent and operating costs to see the stabilised operation.',
        ],
      };
    }
    return { scenarios: out, warnings };
  }

  /* ---------- review eligibility ---------- */
  function eligibility(m, p) {
    const d = p.doc, blockers = [];
    const files = db.all(`SELECT id, kind, expires_on, status FROM dev_files WHERE project_id = ? AND status = 'current'`, p.id);
    const today = new Date(clock()).toISOString().slice(0, 10);
    const current = kind => files.find(f => f.kind === kind && !(f.expires_on && f.expires_on < today));
    const add = (field, text, kind = 'field') => blockers.push({ field, text, kind });
    if (!d.details.site) add('details.site', 'Add the site address.');
    if (!d.planning.reference) add('planning.reference', 'Add the planning decision reference.');
    if (!current('planning')) add('files.planning', files.some(f => f.kind === 'planning') ? 'The planning evidence has expired. Upload a current version.' : 'Upload the planning decision.', 'evidence');
    if (!String(d.planning.conditions || '').trim()) add('planning.conditions', "Disclose unresolved planning conditions (write 'None' if there are none).");
    if (!current('site_control')) add('files.site_control', 'Upload evidence of site control.', 'evidence');
    if (!d.team.deliveryLead) add('team.deliveryLead', 'Name the responsible delivery lead.');
    if (!d.budget.costs.length) add('budget.costs', 'Add the cost lines.');
    for (const s of d.budget.sources.filter(x => x.status === 'committed')) if (!s.evidenceFile || !files.some(f => f.id === s.evidenceFile)) add('budget.sources', `Attach funding evidence for ${s.label || 'each committed source'}.`, 'evidence');
    for (const c of d.budget.costs) if (c.phasing.reduce((a, x) => a + x, 0) !== c.net + c.tax) { add('budget.phasing', 'Allocate every cost line across months so the monthly totals balance.'); break; }
    return { ready: !blockers.length, blockers };
  }
  function submitForReview(ctx, id) {
    const m = require(ctx, 'details'); need('developer_writes'); writable(m.orgId);
    const p = loadProject(m, id);
    if (!['draft', 'changes'].includes(p.status)) throw conflict('Only a draft can be submitted for review.');
    const e = eligibility(m, p);
    if (!e.ready) { const x = bad('Complete the items listed before review.'); x.extra = { blockers: e.blockers }; throw x; }
    db.run(`UPDATE dev_projects SET status = 'review', updated_at = ? WHERE id = ?`, clock(), id);
    audit(m.orgId, ctx.user.id, m.role, 'project.submit', id, `rev ${p.rev}`);
    return project(ctx, id);
  }
  function reviewProject(ctx, id, { decision, reason }) {
    const m = require(ctx, 'review'); need('developer_writes');
    const p = loadProject(m, id);
    if (p.status !== 'review') throw conflict('This project is not waiting for review.');
    if (p.updated_by === ctx.user.id) throw new HttpError(403, 'You made the last change, so someone else must review it.');
    if (!['reviewed', 'changes'].includes(decision) || !String(reason || '').trim()) throw bad('Approve or return it, with a reason.');
    db.run('UPDATE dev_projects SET status = ?, updated_at = ? WHERE id = ?', decision, clock(), id);
    audit(m.orgId, ctx.user.id, m.role, 'project.review', id, `${decision}: ${reason}`);
    return project(ctx, id);
  }
  const startConstruction = (ctx, id) => {
    const m = require(ctx, 'programme'); need('developer_writes'); writable(m.orgId);
    const p = loadProject(m, id);
    if (p.status !== 'reviewed') throw conflict('Start construction once the project has been reviewed.');
    db.run(`UPDATE dev_projects SET status = 'construction', updated_at = ? WHERE id = ?`, clock(), id);
    audit(m.orgId, ctx.user.id, m.role, 'project.construction', id);
    return project(ctx, id);
  };

  /* ---------- milestones (F13, F14) ---------- */
  function validateMilestones(list, prior = []) {
    const out = (Array.isArray(list) ? list : []).slice(0, 200).map(x => {
      const old = prior.find(o => o.id === x.id);
      const ms = { id: x.id || 'm' + uid().slice(0, 8), name: String(x.name || '').slice(0, 160), owner: String(x.owner || '').slice(0, 120), predecessors: (x.predecessors || []).filter(Boolean), start: String(x.start || ''), end: String(x.end || ''),
        budget: Number.isInteger(Number(x.budget)) && Number(x.budget) >= 0 ? Number(x.budget) : 0, criteria: String(x.criteria || '').slice(0, 500),
        baseline: old?.baseline || (x.start && x.end ? { start: x.start, end: x.end } : null), status: old?.status || 'planned', evidence: old?.evidence || [], reviews: old?.reviews || [] };
      if (!ms.name) throw bad('Each milestone needs a name.');
      if (ms.start && ms.end && ms.end < ms.start) throw bad(`${ms.name}: the end date is before the start.`);
      return ms;
    });
    // Reject dependency cycles.
    const byId = Object.fromEntries(out.map(m => [m.id, m]));
    for (const m of out) for (const p of m.predecessors) if (!byId[p]) throw bad(`${m.name} depends on a milestone that doesn't exist.`);
    const visiting = new Set(), done = new Set();
    const walk = id => { if (done.has(id)) return; if (visiting.has(id)) throw bad('These dependencies form a loop. A milestone cannot depend on itself through others.'); visiting.add(id); for (const p of byId[id].predecessors) walk(p); visiting.delete(id); done.add(id); };
    for (const m of out) walk(m.id);
    return out;
  }
  const milestoneOf = (doc, mid) => { const ms = doc.milestones.find(x => x.id === mid); if (!ms) throw notFound(); return ms; };
  function saveDoc(m, ctx, p, doc, action, detail) {
    const r = db.run('UPDATE dev_projects SET doc = ?, rev = rev + 1, updated_at = ?, updated_by = ? WHERE id = ? AND rev = ?', JSON.stringify(doc), clock(), ctx.user.id, p.id, p.rev);
    if (!Number(r.changes)) throw conflict('The project changed while you were working. Reload and try again.');
    audit(m.orgId, ctx.user.id, m.role, action, p.id, detail);
  }
  // Progress evidence: a file reference and a note. Completion needs an independent reviewer; no money moves.
  function submitEvidence(ctx, id, mid, { fileId, note }) {
    const m = require(ctx, 'evidence'); need('developer_writes'); writable(m.orgId);
    const p = loadProject(m, id), ms = milestoneOf(p.doc, mid);
    const blocked = ms.predecessors.map(x => p.doc.milestones.find(y => y.id === x)).filter(x => x && x.status !== 'accepted');
    if (blocked.length) throw conflict(`Waiting for: ${blocked.map(x => x.name).join(', ')}. A blocked predecessor prevents completion.`);
    if (!fileId || !db.get(`SELECT id FROM dev_files WHERE id = ? AND project_id = ? AND status = 'current'`, fileId, id)) throw bad('Attach the evidence file (upload it under Documents first).');
    ms.evidence.push({ fileId, note: String(note || '').slice(0, 500), by: ctx.user.id, at: clock() });
    ms.status = 'submitted';
    saveDoc(m, ctx, p, p.doc, 'milestone.evidence', ms.name);
    return project(ctx, id);
  }
  function reviewMilestone(ctx, id, mid, { decision, reason }) {
    const m = require(ctx, 'review'); need('developer_writes');
    const p = loadProject(m, id), ms = milestoneOf(p.doc, mid);
    if (ms.status !== 'submitted') throw conflict('There is no submitted evidence to review.');
    const last = ms.evidence[ms.evidence.length - 1];
    if (last?.by === ctx.user.id) throw new HttpError(403, 'You submitted this evidence, so someone else must review it.');
    if (!['accepted', 'returned'].includes(decision) || !String(reason || '').trim()) throw bad('Accept or return the evidence, with a reason.');
    ms.status = decision === 'accepted' ? 'accepted' : 'returned';
    ms.reviews.push({ decision, reason: String(reason).slice(0, 500), by: ctx.user.id, at: clock() });
    saveDoc(m, ctx, p, p.doc, 'milestone.review', `${ms.name}: ${decision}`);
    return project(ctx, id);
  }
  function reopenMilestone(ctx, id, mid, { reason }) {
    const m = require(ctx, 'review'); need('developer_writes');
    const p = loadProject(m, id), ms = milestoneOf(p.doc, mid);
    if (ms.status !== 'accepted') throw conflict('Only accepted progress can be reopened.');
    if (!String(reason || '').trim()) throw bad('Give the reason for reopening.');
    ms.status = 'reopened'; ms.reviews.push({ decision: 'reopened', reason: String(reason).slice(0, 500), by: ctx.user.id, at: clock() });
    // Dependent milestones are flagged for review.
    const flagged = [];
    const flag = pid => { for (const d of p.doc.milestones.filter(x => x.predecessors.includes(pid))) { if (!d.flagged) { d.flagged = `Predecessor ${ms.name} reopened: ${reason}`; flagged.push(d.name); flag(d.id); } } };
    flag(ms.id);
    saveDoc(m, ctx, p, p.doc, 'milestone.reopen', `${ms.name}; flagged: ${flagged.join(', ') || 'none'}`);
    return project(ctx, id);
  }

  /* ---------- documents (F08) ---------- */
  // Accepted file types, checked by content, not by name.
  const sniff = b => b.subarray(0, 4).toString('latin1') === '%PDF' ? 'application/pdf'
    : b[0] === 0x89 && b.subarray(1, 4).toString('latin1') === 'PNG' ? 'image/png'
    : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg'
    : b[0] === 0x50 && b[1] === 0x4b && b.includes(Buffer.from('xl/')) ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : null;
  function upload(ctx, projectId, { kind, name, data, expiresOn, replaces }) {
    const m = require(ctx, 'files'); need('developer_writes'); writable(m.orgId);
    loadProject(m, projectId);
    if (!FILE_KINDS[kind]) throw bad('Choose what this document is.');
    const buf = Buffer.from(String(data || ''), 'base64');
    if (!buf.length) throw bad('Choose a file.');
    if (buf.length > MAX_FILE) throw bad('Files can be up to 3 MB for now.');
    const mime = sniff(buf);
    if (!mime) { audit(m.orgId, ctx.user.id, m.role, 'file.rejected', projectId, String(name).slice(0, 80)); throw bad('Only PDF, XLSX, JPEG and PNG files are accepted.'); }
    if (expiresOn && !/^\d{4}-\d{2}-\d{2}$/.test(expiresOn)) throw bad('Enter the expiry as a date.');
    let version = 1, supersedes = null;
    if (replaces) {
      const old = db.get(`SELECT * FROM dev_files WHERE id = ? AND project_id = ? AND status = 'current'`, replaces, projectId);
      if (!old) throw bad('The document you are replacing was not found.');
      version = old.version + 1; supersedes = old.id;
      db.run(`UPDATE dev_files SET status = 'superseded' WHERE id = ?`, old.id); // the old version is kept
    }
    const id = 'dfile_' + uid();
    db.run(`INSERT INTO dev_files (id, org_id, project_id, kind, name, mime, size, sha256, data, version, supersedes, status, scan, expires_on, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?, 'current', 'type_checked', ?,?,?)`,
      id, m.orgId, projectId, kind, String(name || 'document').slice(0, 160), mime, buf.length, createHash('sha256').update(buf).digest('hex'), buf.toString('base64'), version, supersedes, expiresOn || null, ctx.user.id, clock());
    audit(m.orgId, ctx.user.id, m.role, 'file.upload', id, `${kind} v${version}`);
    return { id, version };
  }
  function files(ctx, projectId) {
    const m = require(ctx, 'read');
    const today = new Date(clock()).toISOString().slice(0, 10);
    const rows = projectId ? (loadProject(m, projectId), db.all('SELECT id, project_id, kind, name, mime, size, sha256, version, supersedes, status, scan, expires_on, uploaded_by, created_at FROM dev_files WHERE project_id = ? ORDER BY created_at DESC', projectId))
      : db.all('SELECT id, project_id, kind, name, mime, size, sha256, version, supersedes, status, scan, expires_on, uploaded_by, created_at FROM dev_files WHERE org_id = ? ORDER BY created_at DESC LIMIT 300', m.orgId);
    const names = Object.fromEntries(db.all('SELECT id, name FROM dev_users').map(u => [u.id, u.name]));
    const pname = Object.fromEntries(db.all('SELECT id, name FROM dev_projects WHERE org_id = ?', m.orgId).map(p => [p.id, p.name]));
    return rows.map(f => ({ id: f.id, projectId: f.project_id, project: pname[f.project_id], kind: f.kind, kindLabel: FILE_KINDS[f.kind], name: f.name, mime: f.mime, size: f.size, version: f.version, status: f.status, scan: f.scan, expiresOn: f.expires_on, expired: !!(f.expires_on && f.expires_on < today), by: names[f.uploaded_by] || '—', at: f.created_at, digest: f.sha256.slice(0, 12) }));
  }
  function download(ctx, fileId) {
    const m = require(ctx, 'read');
    const f = db.get('SELECT * FROM dev_files WHERE id = ?', fileId);
    if (!f || f.org_id !== m.orgId) throw notFound();
    if (m.role === 'reviewer' && f.kind === 'appraisal') { /* reviewers read evidence through the snapshot index */ }
    audit(m.orgId, ctx.user.id, m.role, 'file.open', fileId);
    return { name: f.name, mime: f.mime, data: Buffer.from(f.data, 'base64') };
  }

  /* ---------- proposals, packs and sharing (F15–F17) ---------- */
  function buildPayload(m, p) {
    const fc = forecast(p.doc), elig = eligibility(m, p);
    const ev = db.all(`SELECT id, kind, name, version, expires_on, sha256 FROM dev_files WHERE project_id = ? AND status = 'current' ORDER BY kind`, p.id);
    const { notes, ...rest } = p.doc; // internal notes are never in a pack
    return {
      project: { id: p.id, name: p.name, revision: p.rev, status: p.status }, generatedAt: new Date(clock()).toISOString(), template: 'pack-v1',
      scope: rest.details, planning: rest.planning, team: rest.team, units: rest.units, dates: rest.dates,
      costs: rest.budget.costs.map(({ phasing, ...c }) => c), contingencyBp: rest.budget.contingencyBp, sources: rest.budget.sources.map(({ draws, ...s }) => s),
      results: fc.scenarios, warnings: fc.warnings, risks: rest.risks, milestones: rest.milestones.map(({ evidence, reviews, ...x }) => x),
      evidenceIndex: ev.map(f => ({ kind: FILE_KINDS[f.kind], name: f.name, version: f.version, expiresOn: f.expires_on, digest: f.sha256.slice(0, 16) })),
      draft: !elig.ready, openItems: elig.blockers.map(b => b.text),
      disclaimer: 'Readiness means the pack is complete for review. It conveys no investment endorsement and is not an offer.',
    };
  }
  function createPack(ctx, projectId) {
    const m = require(ctx, 'packs'); need('developer_writes'); writable(m.orgId);
    const p = loadProject(m, projectId);
    const payload = buildPayload(m, p);
    const json = JSON.stringify(payload), digest = createHash('sha256').update(json).digest('hex');
    const same = db.get(`SELECT id FROM dev_packs WHERE project_id = ? AND digest = ? AND status != 'superseded'`, projectId, digest);
    if (same) return { id: same.id, reused: true };
    const id = 'dpack_' + uid();
    db.run(`INSERT INTO dev_packs (id, org_id, project_id, rev, digest, payload, draft, status, created_by, created_at) VALUES (?,?,?,?,?,?,?, 'prepared', ?, ?)`, id, m.orgId, projectId, p.rev, digest, json, payload.draft ? 1 : 0, ctx.user.id, clock());
    audit(m.orgId, ctx.user.id, m.role, 'pack.create', id, `rev ${p.rev}${payload.draft ? ' draft' : ''}`);
    return { id };
  }
  function packs(ctx, projectId) {
    const m = require(ctx, 'read');
    const names = Object.fromEntries(db.all('SELECT id, name FROM dev_users').map(u => [u.id, u.name]));
    const rows = db.all(`SELECT * FROM dev_packs WHERE org_id = ? ${projectId ? 'AND project_id = ?' : ''} ORDER BY created_at DESC LIMIT 100`, ...(projectId ? [m.orgId, projectId] : [m.orgId]));
    const pname = Object.fromEntries(db.all('SELECT id, name FROM dev_projects WHERE org_id = ?', m.orgId).map(p => [p.id, p.name]));
    return rows.map(k => ({ id: k.id, projectId: k.project_id, project: pname[k.project_id], rev: k.rev, digest: k.digest.slice(0, 12), draft: !!k.draft, status: k.status, by: names[k.created_by], reviewer: names[k.reviewer] || null, reviewedAt: k.reviewed_at, note: k.review_note, supersededReason: k.superseded_reason, at: k.created_at,
      grants: CAN.grants.includes(m.role) ? db.all('SELECT * FROM dev_grants WHERE pack_id = ? ORDER BY created_at DESC', k.id).map(g => ({ id: g.id, to: names[g.user_id], action: g.action, expires: g.expires_at, revoked: g.revoked_at ? (g.revoked_reason || 'Revoked') : null, live: !g.revoked_at && g.expires_at > clock() })) : [] }));
  }
  // F16: an independent reviewer approves one specific snapshot.
  function reviewPack(ctx, packId, { decision, note }) {
    const m = require(ctx, 'review'); need('developer_writes');
    const k = db.get('SELECT * FROM dev_packs WHERE id = ? AND org_id = ?', packId, m.orgId);
    if (!k) throw notFound();
    if (k.status !== 'prepared') throw conflict(k.status === 'superseded' ? `This snapshot was superseded: ${k.superseded_reason}` : 'This snapshot has already been reviewed.');
    if (k.created_by === ctx.user.id) throw new HttpError(403, 'You prepared this snapshot, so someone else must review it.');
    if (decision === 'approved' && k.draft) throw conflict('A draft snapshot (with open items) cannot be approved. Complete the project and prepare a new snapshot.');
    if (!['approved', 'returned'].includes(decision) || !String(note || '').trim()) throw bad('Approve or return the snapshot, with your questions or reason.');
    db.run('UPDATE dev_packs SET status = ?, reviewer = ?, reviewed_at = ?, review_note = ? WHERE id = ?', decision, ctx.user.id, clock(), String(note).slice(0, 1000), packId);
    audit(m.orgId, ctx.user.id, m.role, 'pack.review', packId, decision);
    return { ok: true };
  }
  function grant(ctx, packId, { userId, action, days }) {
    const m = require(ctx, 'grants'); need('developer_writes');
    const k = db.get('SELECT * FROM dev_packs WHERE id = ? AND org_id = ?', packId, m.orgId);
    if (!k) throw notFound();
    if (k.status !== 'approved') throw conflict('Only an approved snapshot can be shared.');
    if (!['view', 'export'].includes(action)) throw bad('Choose view or export.');
    if (!db.get(`SELECT id FROM dev_memberships WHERE org_id = ? AND user_id = ? AND status = 'active'`, m.orgId, userId)) throw bad('Share with a named, active member of your organisation.');
    const d = Math.min(30, Math.max(1, Number(days) || 7));
    const id = 'dgrant_' + uid();
    db.run('INSERT INTO dev_grants (id, pack_id, user_id, action, expires_at, created_by, created_at) VALUES (?,?,?,?,?,?,?)', id, packId, userId, action, clock() + d * 864e5, ctx.user.id, clock());
    audit(m.orgId, ctx.user.id, m.role, 'grant.create', id, `${action} for ${d} days`);
    return { id };
  }
  function revokeGrant(ctx, grantId) {
    const m = require(ctx, 'grants');
    const g = db.get('SELECT g.* FROM dev_grants g JOIN dev_packs k ON k.id = g.pack_id WHERE g.id = ? AND k.org_id = ?', grantId, m.orgId);
    if (!g) throw notFound();
    db.run('UPDATE dev_grants SET revoked_at = ?, revoked_reason = ? WHERE id = ?', clock(), 'Revoked by an administrator', grantId);
    audit(m.orgId, ctx.user.id, m.role, 'grant.revoke', grantId);
    return { ok: true };
  }
  function supersede(orgId, projectId, reason, actor) {
    const live = db.all(`SELECT id FROM dev_packs WHERE project_id = ? AND status IN ('prepared','approved')`, projectId);
    for (const k of live) {
      db.run(`UPDATE dev_packs SET status = 'superseded', superseded_reason = ? WHERE id = ?`, reason, k.id);
      db.run(`UPDATE dev_grants SET revoked_at = ?, revoked_reason = ? WHERE pack_id = ? AND revoked_at IS NULL`, clock(), 'Snapshot superseded', k.id);
    }
    if (live.length) audit(orgId, actor, null, 'pack.superseded', projectId, `${live.length} snapshot(s): ${reason}`);
  }
  // Opening or exporting rechecks the grant every time. Admins and the reviewer may read; others need a live grant.
  function openPack(ctx, packId, action = 'view') {
    const m = require(ctx, 'read');
    const k = db.get('SELECT * FROM dev_packs WHERE id = ? AND org_id = ?', packId, m.orgId);
    if (!k) throw notFound();
    const team = ['admin', 'delivery', 'finance'].includes(m.role) || k.reviewer === ctx.user.id || (m.role === 'reviewer' && k.status === 'prepared');
    const g = db.get(`SELECT * FROM dev_grants WHERE pack_id = ? AND user_id = ? AND revoked_at IS NULL AND expires_at > ? AND (action = ? OR action = 'export') ORDER BY expires_at DESC LIMIT 1`, packId, ctx.user.id, clock(), action);
    if (action === 'export') {
      if (k.status !== 'approved') { audit(m.orgId, ctx.user.id, m.role, 'pack.export.denied', packId, k.status); throw conflict(k.status === 'superseded' ? `This snapshot was superseded: ${k.superseded_reason}. Ask for the current version.` : 'Only an approved snapshot can be exported.'); }
      if (!g && m.role !== 'admin') { audit(m.orgId, ctx.user.id, m.role, 'pack.export.denied', packId, 'no grant'); throw new HttpError(403, 'Your access to this pack has expired or was revoked.'); }
    } else if (!team && !g) { audit(m.orgId, ctx.user.id, m.role, 'pack.view.denied', packId); throw new HttpError(403, 'Your access to this pack has expired or was revoked.'); }
    audit(m.orgId, ctx.user.id, m.role, action === 'export' ? 'pack.export' : 'pack.view', packId);
    return { id: k.id, status: k.status, rev: k.rev, digest: k.digest, draft: !!k.draft, payload: JSON.parse(k.payload), recipient: ctx.user.name, org: m.orgName };
  }

  /* ---------- operations (staff) ---------- */
  function staffOrgs() {
    return db.all('SELECT * FROM dev_orgs ORDER BY created_at DESC').map(o => ({ id: o.id, name: o.name, companyNumber: o.company_number, status: o.status, plan: o.plan_state, trialEnds: o.trial_ends, paidThrough: o.paid_through,
      members: db.get(`SELECT COUNT(*) AS n FROM dev_memberships WHERE org_id = ? AND status = 'active'`, o.id).n, projects: db.get('SELECT COUNT(*) AS n FROM dev_projects WHERE org_id = ?', o.id).n,
      pendingInvite: !!db.get(`SELECT token_hash FROM dev_invites WHERE org_id = ? AND kind = 'founding' AND used_at IS NULL AND cancelled_at IS NULL AND expires_at > ?`, o.id, clock()) }));
  }
  // F06: suspends developer access only; nothing else the people hold is touched.
  function setOrgStatus(staffId, orgId, status, reason) {
    if (!['active', 'suspended'].includes(status)) throw bad('Choose active or suspended.');
    if (!String(reason || '').trim()) throw bad('Give a reason.');
    const r = db.run('UPDATE dev_orgs SET status = ? WHERE id = ?', status, orgId);
    if (!Number(r.changes)) throw notFound();
    audit(orgId, staffId, 'staff', `org.${status}`, orgId, reason);
    return { ok: true };
  }
  function reissueFounding(staffId, orgId) {
    const o = db.get('SELECT * FROM dev_orgs WHERE id = ?', orgId);
    if (!o) throw notFound();
    const req = o.request_id && db.get('SELECT * FROM developer_requests WHERE id = ?', o.request_id);
    if (!req) throw bad('No application is linked to this organisation.');
    if (db.get(`SELECT id FROM dev_memberships WHERE org_id = ? AND status = 'active' AND role = 'admin'`, orgId)) throw bad('The organisation already has an active administrator.');
    return issueInvite(orgId, req.email, 'admin', 'founding', staffId);
  }
  // Temporary support access: recorded reason, scope and expiry, approved by a second person.
  function supportGrant(payload, { requestedBy, approvedBy }) {
    const id = 'dsa_' + uid();
    db.run('INSERT INTO dev_support_access (id, org_id, project_id, staff_id, reason, scope, expires_at, approved_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, payload.orgId, payload.projectId || null, requestedBy, payload.reason, payload.scope || 'read', clock() + Math.min(72, payload.hours || 24) * 3600e3, approvedBy, clock());
    audit(payload.orgId, requestedBy, 'staff', 'support.access', id, `${payload.reason} (approved by ${approvedBy})`);
    return { id };
  }
  function supportView(staffId, projectId) {
    const p = db.get('SELECT * FROM dev_projects WHERE id = ?', projectId);
    if (!p) throw notFound();
    const g = db.get('SELECT * FROM dev_support_access WHERE staff_id = ? AND org_id = ? AND (project_id IS NULL OR project_id = ?) AND expires_at > ?', staffId, p.org_id, projectId, clock());
    if (!g) throw new HttpError(403, 'You need approved, time-limited support access to open this project.');
    audit(p.org_id, staffId, 'staff', 'support.view', projectId, g.id);
    const doc = JSON.parse(p.doc);
    return { id: p.id, name: p.name, status: p.status, rev: p.rev, details: doc.details, planning: doc.planning, milestones: doc.milestones.map(m => ({ name: m.name, status: m.status })), accessUntil: g.expires_at };
  }
  // F02: a correction request goes only to the named applicant, through a single-use link. The application is kept.
  function requestCorrections(request, note, staffId) {
    db.run(`UPDATE dev_invites SET cancelled_at = ? WHERE kind = 'correction' AND role = ? AND used_at IS NULL AND cancelled_at IS NULL`, clock(), request.id);
    const token = randomBytes(24).toString('base64url');
    db.run(`INSERT INTO dev_invites (token_hash, org_id, email, role, kind, expires_at, created_by, created_at) VALUES (?, '', ?, ?, 'correction', ?, ?, ?)`, sha(token), request.email, request.id, clock() + 14 * 864e5, staffId, clock());
    outbox.enqueue({ kind: 'devCorrection', channel: 'email', recipient: request.email, subject: 'We need a correction to your RentWatch request',
      body: `Thank you for your request for ${request.company}. Before we can continue, please correct the following:\n\n${note}\n\nAnswer here (only you can use this link; it works once and expires in 14 days):\n${(publicUrl || '').replace('//app.', '//')}/#for-developers?correct=${token}`,
      dedupe: 'dev-correction:' + sha(token) });
    return demo ? { demoToken: token } : {};
  }
  function correctionInfo(token) {
    const i = db.get(`SELECT * FROM dev_invites WHERE token_hash = ? AND kind = 'correction'`, sha(token || ''));
    if (!i || i.used_at || i.cancelled_at || i.expires_at < clock()) throw bad('This link has expired or has already been used.');
    const r = db.get('SELECT * FROM developer_requests WHERE id = ?', i.role);
    if (!r || r.status !== 'corrections') throw bad('This request is no longer waiting for a correction.');
    const ev = r.case_id && db.get(`SELECT text FROM case_events WHERE case_id = ? AND kind = 'decision' ORDER BY at DESC LIMIT 1`, r.case_id);
    return { company: r.company, role: r.role, companyNumber: r.company_number || '', asked: ev ? String(ev.text).replace(/^corrections: /, '').split('. Evidence')[0] : '' };
  }
  function answerCorrection(token, { role, companyNumber, company, message }) {
    const i = db.get(`SELECT * FROM dev_invites WHERE token_hash = ? AND kind = 'correction'`, sha(token || ''));
    if (!i || i.used_at || i.cancelled_at || i.expires_at < clock()) throw bad('This link has expired or has already been used.');
    const r = db.get('SELECT * FROM developer_requests WHERE id = ?', i.role);
    if (!r || r.status !== 'corrections') throw bad('This request is no longer waiting for a correction.');
    if (!String(message || '').trim()) throw bad('Tell us what you corrected.');
    db.run(`UPDATE developer_requests SET status = 'pending', role = ?, company = ?, company_number = ? WHERE id = ?`, String(role || r.role).slice(0, 120), String(company || r.company).slice(0, 160), String(companyNumber || r.company_number || '').slice(0, 20) || null, r.id);
    db.run('UPDATE dev_invites SET used_at = ? WHERE token_hash = ?', clock(), i.token_hash);
    if (r.case_id) { ops.event(r.case_id, 'applicant', 'reply', `Applicant answered the correction: ${String(message).slice(0, 1000)}`, 'customer'); ops.reopen(`dev-access:${r.email_digest}`, 'The applicant answered the correction request.', 'applicant'); }
    return { received: true };
  }
  const orgAudit = orgId => db.all('SELECT * FROM dev_audit WHERE org_id = ? ORDER BY at DESC LIMIT 200', orgId);
  const projectsOf = orgId => db.all('SELECT id, name, status, updated_at FROM dev_projects WHERE org_id = ? ORDER BY updated_at DESC', orgId);

  return {
    approveRequest, issueInvite, inviteInfo, acceptInvite, signIn, confirmMfa, signOut, context, me, switchOrg, requestReset, resetInfo, resetPassword,
    team, inviteMember, setMember, entitlement, checkout, stripeEvent, ownsSubscription, demoConfirm,
    projects, createProject, project, patchProject, submitForReview, reviewProject, startConstruction, forecast,
    submitEvidence, reviewMilestone, reopenMilestone, upload, files, download,
    createPack, packs, reviewPack, grant, revokeGrant, openPack,
    requestCorrections, correctionInfo, answerCorrection, staffOrgs, setOrgStatus, reissueFounding, supportGrant, supportView, orgAudit, projectsOf,
  };
}
