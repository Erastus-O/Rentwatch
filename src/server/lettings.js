// RentWatch Lettings: from a live listing to an active tenancy (docs/lettings/PLAN.md).
//
// Two modes (lettingsMode below):
//   'full' (demo mode only: local runs and tests): the whole journey, every adapter a sandbox (lettings-sandbox.js),
//     because no live provider is approved. lettingsAllowed() refuses 'full' anywhere else.
//   'applications' (release batch 2, Founder decision 26 Dec 2026): viewings and applications only, on real
//     deployments when RW_LETTINGS=applications and the release area 'lettings' is not held back. Only the routes in
//     APPLICATION_ROUTES are registered; no sandbox is built; nothing about money, checks, signatures, AI or tenancies
//     exists. After a decision the next steps happen outside RentWatch.
//
// Reuses the existing modules: users and sessions (applicants are tenant users), listings and viewing bookings,
// properties, the tenancy aggregate and its setup wizard (activation runs setupStep), the rent ledger (initial rent is
// posted once by source_event), the outbox, and the operations console (cases, the two-person rule, staff audit).
//
// Rules that hold everywhere below:
//   - the server computes money, dates and status; the browser's buttons are only a convenience;
//   - every state change checks the edge (src/shared/lettings.js MACHINES), the current state and the revision (412);
//   - unique indexes stop a second active application, reservation, payment attempt, receipt, tenancy or envelope;
//   - statutory dates are London civil dates from the triggering event; staff targets never move them;
//   - nothing is decided automatically: no rejection, ranking, retention, eviction or lockout;
//   - no application, referencing or viewing fee exists; the holding deposit is optional and capped at one week.
import { createHash } from 'node:crypto';
import { uid, sha256, bad, notFound, conflict, HttpError } from './repo.js';
import { hashPassword, verifyPassword } from './auth.js';
import { newTenancyDoc, setupStep } from './commands.js';
import { makeSandbox, SANDBOX, ProviderTimeout } from './lettings-sandbox.js';
import { now, T0, addDays, addMonths, isISODate, isoFromMs, gbp, fD, homeAddress, TERMS_VERSION, EVID } from '../shared/domain.js';
import * as R from '../shared/lettings.js';
import { heldBack } from '../shared/release.js';

export const LETTINGS_ORG = 'org_lettings_applicants';
// Which Lettings a deployment runs:
//   demo mode → 'full' (everything simulated), unless RW_LETTINGS=off;
//   otherwise → 'applications' only when RW_LETTINGS=applications and RW_HOLD_BACK does not list 'lettings'; else 'off'.
// 'full' never runs outside demo mode, whatever RW_LETTINGS says.
export function lettingsMode({ demo = false, setting = process.env.RW_LETTINGS, holdBack = process.env.RW_HOLD_BACK } = {}) {
  const s = String(setting ?? '').trim().toLowerCase();
  if (demo) return s === 'off' ? 'off' : 'full';
  if (heldBack(holdBack).has('lettings')) return 'off';
  return s === 'applications' ? 'applications' : 'off';
}
// Lettings has no approved live provider: 'full' may run only in demo mode. 'applications' has no provider at all.
export const lettingsAllowed = ({ demo, mode = 'full' }) => mode === 'applications' || (mode === 'full' && !!demo);

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS lettings_applications (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, listing_id TEXT NOT NULL, lead_user_id TEXT NOT NULL,
  status TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 1, rent INTEGER NOT NULL CHECK (rent > 0),
  viewing_id TEXT, property_id TEXT, unit TEXT, current_report_id TEXT, doc TEXT NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS lettings_app_one_active ON lettings_applications(listing_id, lead_user_id) WHERE status IN ('initiated','reservation_pending','assessment_in_progress','submitted','reviewing','info_required','conditional','approved');
CREATE INDEX IF NOT EXISTS lettings_app_org ON lettings_applications(org_id, status, updated_at);
CREATE TABLE IF NOT EXISTS lettings_participants (
  id TEXT PRIMARY KEY, application_id TEXT NOT NULL REFERENCES lettings_applications(id), user_id TEXT,
  role TEXT NOT NULL CHECK (role IN ('lead','joint','adult_occupier','guarantor')),
  status TEXT NOT NULL CHECK (status IN ('invited','active','removed')), invite_hash TEXT UNIQUE, invite_expires INTEGER, claimed_at INTEGER,
  name TEXT NOT NULL, contact TEXT, sections TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS lettings_part_once ON lettings_participants(application_id, user_id) WHERE user_id IS NOT NULL AND status != 'removed';
CREATE TABLE IF NOT EXISTS lettings_events (
  id TEXT PRIMARY KEY, application_id TEXT, tenancy_id TEXT, org_id TEXT, at INTEGER NOT NULL, actor TEXT NOT NULL,
  kind TEXT NOT NULL, text TEXT NOT NULL, vis TEXT NOT NULL CHECK (vis IN ('shared','landlord','tenant','staff'))
);
CREATE INDEX IF NOT EXISTS lettings_events_app ON lettings_events(application_id, at);
CREATE TABLE IF NOT EXISTS lettings_reservations (
  id TEXT PRIMARY KEY, application_id TEXT NOT NULL UNIQUE, listing_id TEXT NOT NULL, org_id TEXT NOT NULL,
  status TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 1, quote_pence INTEGER NOT NULL CHECK (quote_pence >= 0), quote_rev INTEGER NOT NULL DEFAULT 1,
  expires_at INTEGER, received_at INTEGER, received_date TEXT, deadline_date TEXT, rule_version TEXT, doc TEXT NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS lettings_res_one_active ON lettings_reservations(listing_id) WHERE status IN ('offered','checkout_locked','received','resolution_due');
CREATE TABLE IF NOT EXISTS lettings_deadline_changes (
  id TEXT PRIMARY KEY, reservation_id TEXT NOT NULL, previous_date TEXT NOT NULL, agreed_date TEXT NOT NULL,
  proposed_by TEXT NOT NULL, proposed_side TEXT NOT NULL, proposed_at INTEGER NOT NULL, accepted_by TEXT, accepted_at INTEGER,
  status TEXT NOT NULL CHECK (status IN ('proposed','agreed','withdrawn')), note TEXT
);
CREATE TABLE IF NOT EXISTS lettings_obligations (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, application_id TEXT, tenancy_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('HOLDING','TENANCY_DEPOSIT','INITIAL_RENT')),
  amount_pence INTEGER NOT NULL CHECK (amount_pence >= 0), currency TEXT NOT NULL DEFAULT 'GBP' CHECK (currency = 'GBP'),
  term_rev INTEGER NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (scope, kind, term_rev)
);
CREATE TABLE IF NOT EXISTS lettings_attempts (
  id TEXT PRIMARY KEY, scope_key TEXT NOT NULL, kind TEXT NOT NULL, amount_pence INTEGER NOT NULL CHECK (amount_pence > 0),
  provider TEXT NOT NULL, env TEXT NOT NULL, account TEXT NOT NULL, idem_key TEXT NOT NULL UNIQUE, checkout_ref TEXT, intent_ref TEXT,
  status TEXT NOT NULL, doc TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS lettings_att_one_active ON lettings_attempts(scope_key) WHERE status IN ('created','pending','processing','requires_action','unknown');
CREATE TABLE IF NOT EXISTS lettings_receipts (
  id TEXT PRIMARY KEY, attempt_id TEXT, provider TEXT NOT NULL, env TEXT NOT NULL, account TEXT NOT NULL, provider_txn TEXT NOT NULL,
  amount_pence INTEGER NOT NULL CHECK (amount_pence > 0), received_at INTEGER NOT NULL, received_date TEXT NOT NULL, isolated INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, UNIQUE (provider, env, account, provider_txn)
);
CREATE TABLE IF NOT EXISTS lettings_allocations (
  id TEXT PRIMARY KEY, receipt_id TEXT NOT NULL, obligation_id TEXT NOT NULL, pence INTEGER NOT NULL CHECK (pence > 0),
  kind TEXT NOT NULL CHECK (kind IN ('payment','credit')), consent TEXT, reversal_of TEXT, at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS lettings_alloc_once ON lettings_allocations(receipt_id, obligation_id, kind) WHERE reversal_of IS NULL;
CREATE TABLE IF NOT EXISTS lettings_journal (
  id TEXT PRIMARY KEY, event_key TEXT NOT NULL UNIQUE, type TEXT NOT NULL, debit TEXT NOT NULL, credit TEXT NOT NULL,
  pence INTEGER NOT NULL CHECK (pence > 0), source_id TEXT, reversal_of TEXT, at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lettings_resolutions (
  id TEXT PRIMARY KEY, reservation_id TEXT NOT NULL, type TEXT NOT NULL CHECK (type IN ('REFUND','CREDIT_RENT','CREDIT_DEPOSIT','RETENTION')),
  amount_pence INTEGER NOT NULL CHECK (amount_pence >= 0), status TEXT NOT NULL, trigger TEXT NOT NULL, trigger_date TEXT NOT NULL, due_date TEXT NOT NULL,
  rule_version TEXT NOT NULL, doc TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS lettings_resolution_open ON lettings_resolutions(reservation_id) WHERE status IN ('due','proposed','approved','processing','failed');
CREATE TABLE IF NOT EXISTS lettings_refunds (
  id TEXT PRIMARY KEY, resolution_id TEXT NOT NULL, receipt_id TEXT NOT NULL, idem_key TEXT NOT NULL UNIQUE, provider_ref TEXT,
  amount_pence INTEGER NOT NULL CHECK (amount_pence > 0), status TEXT NOT NULL CHECK (status IN ('pending','unknown','succeeded','failed','over_cap')), confirmed_at INTEGER, created_at INTEGER NOT NULL,
  route TEXT NOT NULL DEFAULT 'original_payment' CHECK (route IN ('original_payment','bank_transfer')), doc TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS lettings_refund_one_open ON lettings_refunds(resolution_id) WHERE status IN ('pending','unknown');
CREATE TABLE IF NOT EXISTS lettings_refund_payees (
  id TEXT PRIMARY KEY, resolution_id TEXT NOT NULL, user_id TEXT NOT NULL, payee_name TEXT NOT NULL, account_sealed TEXT NOT NULL, account_last4 TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('submitted','verified','rejected','superseded','used')), doc TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS lettings_payee_one_open ON lettings_refund_payees(resolution_id) WHERE status IN ('submitted','verified');
CREATE TABLE IF NOT EXISTS lettings_inbox (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, env TEXT NOT NULL, account TEXT NOT NULL, event_id TEXT NOT NULL, type TEXT NOT NULL,
  payload TEXT NOT NULL, received_at INTEGER NOT NULL, state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, note TEXT,
  UNIQUE (provider, env, account, event_id)
);
CREATE TABLE IF NOT EXISTS lettings_checks (
  id TEXT PRIMARY KEY, application_id TEXT NOT NULL, participant_id TEXT NOT NULL, category TEXT NOT NULL, status TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 1, session_ref TEXT, reviewer TEXT, finding TEXT, doc TEXT NOT NULL, verified_at INTEGER,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS lettings_checks_app ON lettings_checks(application_id, status);
CREATE TABLE IF NOT EXISTS lettings_income_facts (
  id TEXT PRIMARY KEY, check_id TEXT NOT NULL, application_id TEXT NOT NULL, participant_id TEXT NOT NULL, role TEXT NOT NULL,
  source_kind TEXT NOT NULL, gross_annual INTEGER, net_annual INTEGER, amount INTEGER NOT NULL, period TEXT NOT NULL, dedupe_group TEXT,
  status TEXT NOT NULL, created_at INTEGER NOT NULL, superseded_at INTEGER
);
CREATE TABLE IF NOT EXISTS lettings_reports (
  id TEXT PRIMARY KEY, application_id TEXT NOT NULL, version INTEGER NOT NULL, policy_id TEXT NOT NULL, hash TEXT NOT NULL,
  content TEXT NOT NULL, completeness TEXT NOT NULL, created_at INTEGER NOT NULL, superseded_at INTEGER, UNIQUE (application_id, version)
);
CREATE TABLE IF NOT EXISTS lettings_ai (
  id TEXT PRIMARY KEY, report_id TEXT NOT NULL, input_hash TEXT NOT NULL, prompt_version TEXT NOT NULL, model_version TEXT NOT NULL,
  output TEXT, validation TEXT NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (report_id, prompt_version, model_version, input_hash)
);
CREATE TABLE IF NOT EXISTS lettings_decisions (
  id TEXT PRIMARY KEY, application_id TEXT NOT NULL, report_id TEXT NOT NULL, app_rev INTEGER NOT NULL, actor_user_id TEXT NOT NULL, actor_name TEXT NOT NULL,
  outcome TEXT NOT NULL, doc TEXT NOT NULL, superseded_by TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lettings_challenges (
  id TEXT PRIMARY KEY, application_id TEXT NOT NULL, participant_id TEXT NOT NULL, decision_id TEXT, status TEXT NOT NULL,
  reviewer TEXT, doc TEXT NOT NULL, case_id TEXT, created_at INTEGER NOT NULL, outcome_at INTEGER
);
CREATE TABLE IF NOT EXISTS lettings_tenancy_links (
  application_id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL UNIQUE, decision_id TEXT NOT NULL, org_id TEXT NOT NULL, stage TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 1, terms_version INTEGER NOT NULL DEFAULT 1, doc TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lettings_terms (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, version INTEGER NOT NULL, hash TEXT NOT NULL, doc TEXT NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE (tenancy_id, version)
);
CREATE TABLE IF NOT EXISTS lettings_doc_items (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, item TEXT NOT NULL, applicability TEXT NOT NULL CHECK (applicability IN ('REQUIRED','NOT_REQUIRED','UNKNOWN')),
  status TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0, doc TEXT NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (tenancy_id, item)
);
CREATE TABLE IF NOT EXISTS lettings_envelopes (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, terms_version INTEGER NOT NULL, provider_ref TEXT NOT NULL UNIQUE, status TEXT NOT NULL,
  hash TEXT NOT NULL, doc TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS lettings_env_one_open ON lettings_envelopes(tenancy_id) WHERE status IN ('draft','sent','partially_signed');
CREATE TABLE IF NOT EXISTS lettings_protection (
  tenancy_id TEXT PRIMARY KEY, status TEXT NOT NULL, amount_pence INTEGER NOT NULL, receipt_date TEXT, due_date TEXT, doc TEXT NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lettings_retention_log (
  id TEXT PRIMARY KEY, at INTEGER NOT NULL, category TEXT NOT NULL, action TEXT NOT NULL, count INTEGER NOT NULL, rule TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lettings_account_warnings (
  user_id TEXT PRIMARY KEY, warned_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lettings_move_in (
  tenancy_id TEXT PRIMARY KEY, status TEXT NOT NULL, scheduled_at TEXT, legal_start TEXT, handed_over_at INTEGER, doc TEXT NOT NULL, updated_at INTEGER NOT NULL
);
`;

const J = s => (s ? JSON.parse(s) : {});
// Databases created before refunds gained 'unknown' and 'over_cap' (QA-P01, 26 Dec 2026), or before refunds gained a
// route and a doc (D-0007/D-0008, 26 Dec 2026). Demo databases only.
const ROUTE_COL = `route TEXT NOT NULL DEFAULT 'original_payment' CHECK (route IN ('original_payment','bank_transfer'))`;
export function migrateRefunds(db) {
  let sql = null;
  try { sql = db.get(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'lettings_refunds'`)?.sql; }
  catch {
    const c = db.get(`SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid WHERE t.relname = 'lettings_refunds' AND c.conname = 'lettings_refunds_status_check' AND t.relnamespace = to_regnamespace(current_schema())`);
    if (c && !String(c.def).includes('unknown')) db.exec(`ALTER TABLE lettings_refunds DROP CONSTRAINT lettings_refunds_status_check; ALTER TABLE lettings_refunds ADD CONSTRAINT lettings_refunds_status_check CHECK (status IN ('pending','unknown','succeeded','failed','over_cap'))`);
    if (c) db.exec(`ALTER TABLE lettings_refunds ADD COLUMN IF NOT EXISTS ${ROUTE_COL}; ALTER TABLE lettings_refunds ADD COLUMN IF NOT EXISTS doc TEXT`);
    return;
  }
  if (!sql) return;
  if (!sql.includes("'unknown'")) {
    db.exec(`ALTER TABLE lettings_refunds RENAME TO lettings_refunds_old;
    CREATE TABLE lettings_refunds (
      id TEXT PRIMARY KEY, resolution_id TEXT NOT NULL, receipt_id TEXT NOT NULL, idem_key TEXT NOT NULL UNIQUE, provider_ref TEXT,
      amount_pence INTEGER NOT NULL CHECK (amount_pence > 0), status TEXT NOT NULL CHECK (status IN ('pending','unknown','succeeded','failed','over_cap')), confirmed_at INTEGER, created_at INTEGER NOT NULL);
    INSERT INTO lettings_refunds (id, resolution_id, receipt_id, idem_key, provider_ref, amount_pence, status, confirmed_at, created_at)
      SELECT id, resolution_id, receipt_id, idem_key, provider_ref, amount_pence, status, confirmed_at, created_at FROM lettings_refunds_old;
    DROP TABLE lettings_refunds_old;`);
    sql = db.get(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'lettings_refunds'`).sql;
  }
  if (!/\broute\b/.test(sql)) db.exec(`ALTER TABLE lettings_refunds ADD COLUMN ${ROUTE_COL}`);
  if (!/\bdoc\b/.test(sql)) db.exec('ALTER TABLE lettings_refunds ADD COLUMN doc TEXT');
}
const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const stale = (m = 'This changed since you loaded it. Reload and try again.') => new HttpError(412, m);
const unprocessable = m => new HttpError(422, m);
const hashOf = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const ROLE_LABEL = Object.fromEntries(R.PARTICIPANT_ROLES);
const INVITE_MS = 7 * 864e5;

export function makeLettings(db, { repo, ops, outbox, auth, billing, sealer = { seal: x => x, open: x => x }, demo = false, mode = 'full', publicUrl = '', secret = 'lettings-sandbox', clock = now, log = () => {} }) {
  if (!R.MODES.includes(mode) || mode === 'off') throw new Error('Unknown Lettings mode.');
  if (!lettingsAllowed({ demo, mode })) throw new Error('Lettings (full) runs only in demo mode: it has no approved live providers.');
  const full = mode === 'full';
  if (full) migrateRefunds(db);
  db.exec(SCHEMA);
  // The sandbox (payments, checks, signatures, AI stub) exists only in 'full' (demo) mode.
  const sb = full ? makeSandbox(db, { secret: secret + ':sandbox', clock }) : null;
  ops.extend(full ? {
    team: 'lettings', roles: ['verification', 'compliance', 'finance', 'reviewer'],
    switches: { lettings_ai_advice: { label: 'Lettings: advisory AI interpretation (stub only, test mode)', default: false } },
    // D-0007: a replacement refund after a definite failure is approved by a finance staff member who did not request it.
    // D-0008: the alternate bank-transfer route is approved by a second finance staff member (the checker).
    actions: { lettings_retention: ['compliance', 'reviewer'], lettings_refund_replacement: ['finance'], lettings_refund_alternate: ['finance'] },
  } : { team: 'lettings', roles: ['compliance', 'reviewer'] }); // applications: challenges only; no switch, no money action
  const ROLE_SECTIONS = R.ROLE_SECTIONS;
  const NOTICE = full ? R.TEST_MODE_NOTICE : R.APPLICATIONS_NOTICE;
  // Subjects carry "(test mode)" only in the demo.
  const subj = s => (full ? s : s.replace(/ \(test mode\)$/, ''));

  /* ---------- small helpers ---------- */
  const today = () => isoFromMs(clock());
  const appRow = id => db.get('SELECT * FROM lettings_applications WHERE id = ?', String(id || ''));
  const listingOf = id => { const r = db.get('SELECT * FROM listings WHERE id = ?', id); return r ? { ...J(r.doc), id: r.id, status: r.status, orgId: r.org_id } : null; };
  const userOf = id => db.get('SELECT id, name, email, role, org_id, tenancy_id, verified FROM users WHERE id = ?', id);
  const sections = p => J(sealer.open(p.sections));
  const event = ({ appId = null, tid = null, orgId = null, actor, kind = 'note', text, vis = 'shared' }) =>
    db.run('INSERT INTO lettings_events (id, application_id, tenancy_id, org_id, at, actor, kind, text, vis) VALUES (?,?,?,?,?,?,?,?,?)', uid(), appId, tid, orgId, clock(), actor, kind, String(text).slice(0, 1000), vis);
  // Notices carry no personal details beyond the recipient's own; the deep link needs sign-in.
  const appLink = hash => `${publicUrl || ''}/app#${hash}`;
  const notify = (to, subject, body, dedupe, orgId = null, hash = 'applications') => { if (to) outbox.enqueue({ orgId, kind: 'lettings', channel: 'email', recipient: to, subject: subj(subject), body: `${body}\n\nOpen RentWatch: ${appLink(hash)}\n\n${NOTICE}`, dedupe }); };
  const ownerEmail = orgId => db.get('SELECT u.email FROM orgs o JOIN users u ON u.id = o.owner_id WHERE o.id = ?', orgId)?.email;
  const leadOf = appId => db.get(`SELECT * FROM lettings_participants WHERE application_id = ? AND role = 'lead'`, appId);
  const participantsOf = appId => db.all(`SELECT * FROM lettings_participants WHERE application_id = ? AND status != 'removed' ORDER BY created_at, rowid`, appId);
  const caseFor = (key, { priority = 'P2', title, reason, orgId, tenancyId = null, subject = null }) =>
    ops.openCase({ key, type: 'lettings', team: 'lettings', priority, title: title + (full ? ' (TEST MODE)' : ''), reason, orgId, tenancyId, subject });

  // Moves an application along its machine with a revision guard. rev: what the caller loaded (undefined: internal).
  function moveApp(r, to, { rev, doc, sets = {} } = {}) {
    if (rev !== undefined && Number(rev) !== r.rev) throw stale(`This application changed since you loaded it (now revision ${r.rev}). Reload and try again.`);
    if (to !== r.status && !R.canMove('application', r.status, to)) throw conflict(`An application that is ${R.APP_STATUS[r.status]?.[0].toLowerCase() || r.status} can't move to ${R.APP_STATUS[to]?.[0].toLowerCase() || to}.`);
    const cols = Object.keys(sets);
    const res = db.run(`UPDATE lettings_applications SET status = ?, doc = ?, ${cols.map(c => c + ' = ?, ').join('')}rev = rev + 1, updated_at = ? WHERE id = ? AND rev = ?`,
      to, JSON.stringify(doc ?? J(r.doc)), ...cols.map(c => sets[c]), clock(), r.id, r.rev);
    if (!Number(res.changes)) throw stale();
    return appRow(r.id);
  }
  const touchApp = (r, patch = {}) => moveApp(r, r.status, patch);

  // Access. Concealed records answer 404.
  function landlordApp(user, id) {
    const r = appRow(id);
    if (!r || user?.role !== 'owner' || r.org_id !== user.org_id) throw notFound();
    return r;
  }
  function participantOf(user, appId) {
    if (user?.role !== 'tenant') throw notFound();
    const p = db.get(`SELECT * FROM lettings_participants WHERE application_id = ? AND user_id = ? AND status = 'active'`, appId, user.id);
    if (!p) throw notFound();
    return p;
  }
  const requireLead = (user, appId) => { const p = participantOf(user, appId); if (p.role !== 'lead') throw new HttpError(403, 'Only the lead applicant can do this.'); return p; };

  /* =====================================================================================================
     Phase B: accounts, applications, participants, progressive sections
     ===================================================================================================== */
  function ensureApplicantOrg() {
    if (!db.get('SELECT id FROM orgs WHERE id = ?', LETTINGS_ORG)) db.run('INSERT INTO orgs (id, name, owner_id, created_at) VALUES (?,?,?,?)', LETTINGS_ORG, 'Prospective tenants (RentWatch Lettings)', null, clock());
  }
  // A prospective tenant's account: an ordinary tenant user with no tenancy yet (ADR-L003).
  async function signup(body) {
    const name = str(body.name, 120), email = str(body.email, 200).toLowerCase(), pw = String(body.password || '');
    if (!name) throw bad('Enter your name.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Enter a valid email.');
    if (pw.length < 10) throw bad('Use at least 10 characters.');
    if (body.confirm !== undefined && String(body.confirm) !== pw) throw bad('The passwords do not match.');
    if (!body.terms || !body.privacy) throw bad('Accept the terms and privacy information.');
    if (db.get('SELECT id FROM users WHERE email = ?', email)) return { ok: true, email }; // same answer either way
    const hash = await hashPassword(pw);
    const token = db.tx(() => {
      ensureApplicantOrg();
      const id = uid();
      db.run(`INSERT INTO users (id, org_id, role, name, email, pw_hash, verified, terms_version, privacy_ack_at, created_at) VALUES (?,?, 'tenant', ?,?,?,0,?,?,?)`, id, LETTINGS_ORG, name, email, hash, TERMS_VERSION, clock(), clock());
      const t = auth.issueToken('verify', id, 864e5);
      outbox.enqueue({ kind: 'verify', channel: 'email', recipient: email, subject: 'Verify your RentWatch email', body: `Confirm your email address to apply for homes on RentWatch:\n${appLink('verify=' + t)}\n\nThe link works once and expires in 24 hours.\n\n${NOTICE}`, dedupe: 'verify:' + sha256(t) });
      return t;
    });
    return { ok: true, email, demo: demo ? { verifyToken: token } : undefined };
  }
  function resendVerification(user) {
    if (user.role !== 'tenant' || user.verified) return { ok: true };
    const t = auth.issueToken('verify', user.id, 864e5);
    outbox.enqueue({ kind: 'verify', channel: 'email', recipient: user.email, subject: 'Verify your RentWatch email', body: `Your new verification link:\n${appLink('verify=' + t)}\n\nEarlier links no longer work.`, dedupe: 'verify:' + sha256(t) });
    return { ok: true, demo: demo ? { verifyToken: t } : undefined };
  }

  // L02 to L04: apply from a live listing after an attended viewing or an acknowledged waiver.
  function apply(user, body) {
    if (user?.role !== 'tenant') throw new HttpError(403, 'Sign in with a tenant account to apply.');
    if (!user.verified) throw new HttpError(403, 'Verify your email before you apply.');
    const l = listingOf(str(body.listingId, 40));
    if (!l || l.status !== 'live') throw unprocessable('This home is no longer advertised.');
    if (!(l.rent > 0)) throw unprocessable('This advert has no fixed rent.');
    if (body.offerRent !== undefined && body.offerRent !== '' && body.offerRent !== null) {
      const offer = Number(body.offerRent);
      if (!Number.isInteger(offer) || offer <= 0) throw bad('Enter the rent as a whole number of pence.');
      if (offer > l.rent) throw unprocessable(`Offers above the advertised rent of ${gbp(l.rent)} a month can't be made or accepted (rental bidding is banned).`);
    }
    const intendedStart = str(body.intendedStart, 10);
    if (intendedStart && (!isISODate(intendedStart) || intendedStart < today())) throw bad('Choose a move-in date from today.');
    const adults = Math.max(1, Math.min(8, Number(body.householdAdults) || 1));
    return db.tx(() => {
      const existing = db.get(`SELECT * FROM lettings_applications WHERE listing_id = ? AND lead_user_id = ? AND status IN (${R.ACTIVE_APPLICATION.map(() => '?').join(',')})`, l.id, user.id, ...R.ACTIVE_APPLICATION);
      if (existing) return { id: existing.id, existing: true };
      // Viewing: an attended booking under this verified email, or a waiver the applicant acknowledges.
      const viewing = db.get(`SELECT id FROM viewing_bookings WHERE listing_id = ? AND status = 'attended' AND (user_id = ? OR email = ?) ORDER BY start_at DESC LIMIT 1`, l.id, user.id, String(user.email).toLowerCase());
      let waiver = null;
      if (!viewing) {
        const reason = str(body.waiver?.reason, 30);
        if (!R.WAIVER_REASONS.some(w => w[0] === reason)) throw unprocessable('Book and attend a viewing first, or choose why you are applying without an in-person viewing.');
        if (body.waiver?.acknowledged !== true) throw unprocessable('Confirm that you understand you are applying without an in-person viewing.');
        waiver = { reason, note: str(body.waiver?.note, 300), acknowledgedAt: clock() };
      }
      const id = 'app_' + uid(), ts = clock();
      const doc = { title: l.title, area: l.area, district: l.district, holdingAdvertised: l.holding || 0, depositAdvertised: l.deposit || 0, intendedStart: intendedStart || '', householdAdults: adults, waiver, policyId: R.DEFAULT_POLICY, mode };
      try {
        db.run(`INSERT INTO lettings_applications (id, org_id, listing_id, lead_user_id, status, rev, rent, viewing_id, doc, created_at, updated_at) VALUES (?,?,?,?, 'initiated', 1, ?,?,?,?,?)`,
          id, l.orgId, l.id, user.id, l.rent, viewing?.id || null, JSON.stringify(doc), ts, ts);
      } catch (e) {
        if (!/UNIQUE/.test(e.message)) throw e;
        const again = db.get(`SELECT id FROM lettings_applications WHERE listing_id = ? AND lead_user_id = ? AND status IN (${R.ACTIVE_APPLICATION.map(() => '?').join(',')})`, l.id, user.id, ...R.ACTIVE_APPLICATION);
        return { id: again.id, existing: true };
      }
      db.run(`INSERT INTO lettings_participants (id, application_id, user_id, role, status, claimed_at, name, contact, sections, created_at, updated_at) VALUES (?,?,?, 'lead', 'active', ?,?,?,?,?,?)`,
        'par_' + uid(), id, user.id, ts, user.name, null, sealer.seal(JSON.stringify({})), ts, ts);
      event({ appId: id, orgId: l.orgId, actor: user.name, kind: 'created', text: `Application started at the advertised rent of ${gbp(l.rent)} a month. ${viewing ? 'Viewing attended.' : 'Applying without an in-person viewing (' + R.WAIVER_REASONS.find(w => w[0] === waiver.reason)[1].toLowerCase() + ').'} No fee is charged.` });
      // Applications mode: there is no reservation step, so the application opens straight away for completion.
      if (!full) {
        moveApp(appRow(id), 'assessment_in_progress');
        event({ appId: id, orgId: l.orgId, actor: 'RentWatch', kind: 'note', text: 'No holding deposit or other payment is taken through RentWatch. Complete your part, then submit the application to the landlord.' });
      }
      notify(ownerEmail(l.orgId), 'New application (test mode)', `A new application was started for "${l.title}".`, 'lettings-app:' + id, l.orgId, full ? 'applications' : 'lettings');
      return { id, existing: false };
    });
  }

  // L05: invite a joint applicant, adult occupier or guarantor with a single-use, expiring, hashed link.
  function invite(user, appId, body) {
    requireLead(user, appId);
    const r = appRow(appId);
    if (!['initiated', 'reservation_pending', 'assessment_in_progress', 'info_required'].includes(r.status)) throw conflict('People can be added while the application is being completed.');
    const role = str(body.role, 20), name = str(body.name, 120), email = str(body.email, 200).toLowerCase();
    if (!['joint', 'adult_occupier', 'guarantor'].includes(role)) throw bad('Choose joint applicant, adult occupier or guarantor.');
    if (!name) throw bad('Enter their name.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Enter their email.');
    if (participantsOf(appId).length >= 8) throw conflict('Up to 8 people can be on one application.');
    const token = 'lpi_' + uid() + uid();
    db.tx(() => {
      const ts = clock();
      db.run(`INSERT INTO lettings_participants (id, application_id, user_id, role, status, invite_hash, invite_expires, name, contact, sections, created_at, updated_at) VALUES (?,?,NULL,?, 'invited', ?,?,?,?,?,?,?)`,
        'par_' + uid(), appId, role, sha256('lettings-invite:' + token), ts + INVITE_MS, name, sealer.seal(email), sealer.seal('{}'), ts, ts);
      event({ appId, orgId: r.org_id, actor: user.name, kind: 'invite', text: `${ROLE_LABEL[role]} invited. The invitation works once and expires in 7 days.` });
      notify(email, 'You have been invited to a rental application (test mode)', `${user.name} added you to a rental application as ${ROLE_LABEL[role].toLowerCase()}. Sign in or create a RentWatch account with this email address, then open:\n${appLink('lettings-invite=' + token)}\n\nYou will only see and share your own information. The link works once and expires in 7 days.\n\n${String(user.name).trim().split(/\s+/)[0]} gave us your name and email address to invite you to an application for a home on RentWatch. If you do not accept, we delete your details 30 days after the invitation expires. How we use your information: rentwatch.org.uk/privacy.`, 'lettings-invite:' + sha256(token), r.org_id);
    });
    return { ok: true, demo: demo ? { token } : undefined };
  }
  function claimInvite(user, token) {
    if (user?.role !== 'tenant') throw new HttpError(403, 'Sign in with a tenant account to accept this invitation.');
    if (!user.verified) throw new HttpError(403, 'Verify your email before you accept the invitation.');
    return db.tx(() => {
      const p = db.get('SELECT * FROM lettings_participants WHERE invite_hash = ?', sha256('lettings-invite:' + String(token || '')));
      if (!p || p.status !== 'invited' || p.claimed_at) throw bad("This invitation isn't valid. Ask the lead applicant to send a new one.");
      if (p.invite_expires < clock()) throw bad('This invitation has expired. Ask the lead applicant to send a new one.');
      // The intended person only: the invitation was addressed to this email.
      if (String(sealer.open(p.contact) || '').toLowerCase() !== String(user.email).toLowerCase()) throw new HttpError(403, 'This invitation was sent to a different email address.');
      if (db.get(`SELECT id FROM lettings_participants WHERE application_id = ? AND user_id = ? AND status != 'removed'`, p.application_id, user.id)) throw conflict('You are already on this application.');
      const res = db.run(`UPDATE lettings_participants SET user_id = ?, status = 'active', claimed_at = ?, rev = rev + 1, updated_at = ? WHERE id = ? AND status = 'invited' AND claimed_at IS NULL`, user.id, clock(), clock(), p.id);
      if (!Number(res.changes)) throw bad("This invitation isn't valid. Ask the lead applicant to send a new one.");
      const r = appRow(p.application_id);
      event({ appId: r.id, orgId: r.org_id, actor: user.name, kind: 'joined', text: `${ROLE_LABEL[p.role]} joined the application.` });
      return { ok: true, applicationId: r.id };
    });
  }

  // L09: each participant's own sections, saved as drafts and resumed later. rev guards each section.
  function cleanSection(section, v = {}) {
    const o = {};
    for (const f of R.SECTIONS[section].fields) {
      if (f === 'sources') {
        o.sources = (Array.isArray(v.sources) ? v.sources : []).slice(0, 6).map(s => {
          const kind = str(s?.kind, 20);
          if (!R.INCOME_KINDS.some(k => k[0] === kind)) throw bad('Choose the type of each income.');
          const amount = kind === 'none' ? 0 : Number(s.amount);
          if (kind !== 'none' && (!Number.isInteger(amount) || amount <= 0 || amount > 1e9)) throw bad('Enter each income amount in pence.');
          const period = str(s.period || 'monthly', 12);
          if (!['annual', 'monthly', 'weekly', 'four_weekly', 'irregular'].includes(period)) throw bad('Choose how often each income is paid.');
          return { kind, amount, period, basis: s.basis === 'net' ? 'net' : 'gross', evidence: str(s.evidence, 30) || 'manual' };
        });
      } else if (['truthful', 'sharingNotice', 'shareCodeGiven', 'assistedRoute'].includes(f)) o[f] = v[f] === true;
      else if (f === 'householdAdults') o[f] = v[f] === undefined || v[f] === '' ? '' : Math.max(1, Math.min(8, Number(v[f]) || 1));
      else if (f === 'idRoute') { const x = str(v[f], 20); if (x && !R.ID_ROUTES.some(r => r[0] === x)) throw bad('Choose how you will show your right to rent.'); o[f] = x; }
      else if (f === 'hasPriorTenancy') { const x = str(v[f], 3); o[f] = ['yes', 'no'].includes(x) ? x : ''; }
      else if (['intendedStart', 'addressSince'].includes(f)) { const x = str(v[f], 10); if (x && !isISODate(x)) throw bad('Enter a valid date.'); o[f] = x; }
      else o[f] = str(v[f], f === 'alternativeEvidence' ? 600 : 200);
    }
    return o;
  }
  function saveSection(user, partId, section, body) {
    if (!R.SECTIONS[section]) throw notFound();
    return db.tx(() => {
      const p = db.get(`SELECT * FROM lettings_participants WHERE id = ? AND user_id = ? AND status = 'active'`, partId, user?.id || '');
      if (!p || user.role !== 'tenant') throw notFound();
      if (!ROLE_SECTIONS[p.role].includes(section)) throw notFound();
      const r = appRow(p.application_id);
      if (!['initiated', 'reservation_pending', 'assessment_in_progress', 'info_required'].includes(r.status)) throw conflict('This application has been submitted. Ask the landlord to reopen a section if something needs correcting.');
      const all = sections(p), cur = all[section] || { rev: 0, status: 'not_started', values: {} };
      if (body.rev !== undefined && Number(body.rev) !== cur.rev) throw stale('This section was saved somewhere else since you opened it. Reload to see the latest version.');
      const values = cleanSection(section, { ...cur.values, ...(body.values || {}) });
      const done = R.sectionComplete(section, values);
      if (body.submit && !done) throw unprocessable('Some required answers are missing. Your draft is saved.');
      // Applications mode: the short notice (CLO Part B) is shown before the first section; its version is recorded
      // when the person confirms they have read what is shared.
      if (!full && section === 'declarations' && values.sharingNotice === true) values.noticeVersion = R.APPLICATION_NOTICE_VERSION;
      all[section] = { rev: cur.rev + 1, status: body.submit ? 'submitted' : 'draft', values, savedAt: clock() };
      db.run('UPDATE lettings_participants SET sections = ?, rev = rev + 1, updated_at = ? WHERE id = ?', sealer.seal(JSON.stringify(all)), clock(), p.id);
      return { ok: true, section, rev: all[section].rev, status: all[section].status };
    });
  }
  const progressOf = p => {
    const s = sections(p), req = ROLE_SECTIONS[p.role];
    const done = req.filter(k => s[k]?.status === 'submitted').length;
    return { done, total: req.length, percent: Math.round(done / req.length * 100) };
  };

  // L09/L13: the lead submits once everyone has submitted their sections and the reservation is settled.
  function submit(user, appId, body) {
    requireLead(user, appId);
    return db.tx(() => {
      const r = appRow(appId);
      if (r.status === 'info_required') {
        const next = moveApp(r, 'reviewing', { rev: body.rev });
        if (full) createChecks(next);
        event({ appId, orgId: r.org_id, actor: user.name, kind: 'submitted', text: 'Updated information sent to the landlord.' });
        if (full) refreshReport(appId, 'resubmitted');
        else notify(ownerEmail(r.org_id), 'Application updated', `The applicant sent updated information for "${J(r.doc).title}". It is ready for your review.`, `lettings-resubmitted:${appId}:${next.rev}`, r.org_id, 'lettings');
        return { ok: true };
      }
      if (r.status !== 'assessment_in_progress') throw conflict(r.status === 'reservation_pending' || r.status === 'initiated' ? 'The landlord needs to settle the reservation (holding deposit or no deposit) first.' : 'This application is not open for submission.');
      const parts = participantsOf(appId);
      const waiting = parts.filter(p => p.status === 'invited');
      if (waiting.length) throw unprocessable(`${waiting.length} invited ${waiting.length === 1 ? 'person has' : 'people have'} not joined yet.`);
      const open = parts.filter(p => progressOf(p).done < progressOf(p).total);
      if (open.length) throw unprocessable(`Waiting for ${open.map(p => ROLE_LABEL[p.role].toLowerCase()).join(', ')} to submit their sections.`);
      const next = moveApp(r, 'submitted', { rev: body.rev, sets: {} });
      if (!full) {
        // Applications mode: no checks and no report. The landlord reviews what the applicants chose to share.
        const ready = moveApp(next, 'reviewing');
        event({ appId, orgId: r.org_id, actor: user.name, kind: 'submitted', text: 'Application submitted to the landlord for review. Nothing is decided automatically.' });
        notify(ownerEmail(r.org_id), 'Application ready for your review', `An application for "${J(r.doc).title}" was submitted and is ready for your review.`, `lettings-submitted:${appId}:${ready.rev}`, r.org_id, 'lettings');
        return { ok: true };
      }
      createChecks(next);
      event({ appId, orgId: r.org_id, actor: user.name, kind: 'submitted', text: 'Application submitted. Verification checks started.' });
      notify(ownerEmail(r.org_id), 'Application submitted (test mode)', `An application for "${J(r.doc).title}" was submitted and checks have started.`, `lettings-submitted:${appId}:${next.rev}`, r.org_id);
      refreshReport(appId, 'submitted');
      return { ok: true };
    });
  }

  // The landlord links the application to one of their properties (and flat or room) for the tenancy.
  function setProperty(user, appId, body) {
    const r = landlordApp(user, appId);
    const pid = str(body.propertyId, 40);
    const p = db.get('SELECT * FROM properties WHERE id = ? AND org_id = ?', pid, user.org_id);
    if (!p) throw bad('Choose one of your properties.');
    const prop = J(p.doc), unit = str(body.unit, 60);
    if (['flats', 'hmo', 'block'].includes(prop.kind) && !unit) throw bad('Enter the flat or room, for example "Flat 2".');
    return db.tx(() => { touchApp(r, { rev: body.rev, sets: { property_id: pid, unit } }); event({ appId, orgId: r.org_id, actor: user.name, kind: 'property', text: 'Property linked for the tenancy.', vis: 'landlord' }); return { ok: true }; });
  }

  function withdraw(user, appId, body) {
    requireLead(user, appId);
    return db.tx(() => {
      const r = appRow(appId);
      if (body.confirm !== true) throw bad('Confirm that you want to withdraw.');
      moveApp(r, 'withdrawn', { rev: body.rev });
      event({ appId, orgId: r.org_id, actor: user.name, kind: 'withdrawn', text: 'The applicant withdrew. Further checks stopped.' });
      db.run(`UPDATE lettings_checks SET status = 'superseded', updated_at = ? WHERE application_id = ? AND status IN ('not_started','pending','action_required')`, clock(), appId);
      const res = db.get('SELECT * FROM lettings_reservations WHERE application_id = ?', appId);
      if (res) settleOnEnd(res, 'tenant_withdrew', user.name);
      notify(ownerEmail(r.org_id), 'Application withdrawn (test mode)', `An application for "${J(r.doc).title}" was withdrawn.`, 'lettings-withdrawn:' + appId, r.org_id);
      return { ok: true };
    });
  }

  /* =====================================================================================================
     Phase C: reservation, holding deposit (sandbox), deadlines, resolution, refunds, credit
     ===================================================================================================== */
  const resRow = id => db.get('SELECT * FROM lettings_reservations WHERE id = ?', String(id || ''));
  function moveRes(res, to, sets = {}) {
    if (to !== res.status && !R.canMove('reservation', res.status, to)) throw conflict(`The reservation is ${res.status} and can't become ${to}.`);
    const cols = Object.keys(sets);
    const r = db.run(`UPDATE lettings_reservations SET status = ?, ${cols.map(c => c + ' = ?, ').join('')}rev = rev + 1, updated_at = ? WHERE id = ? AND rev = ?`, to, ...cols.map(c => sets[c]), clock(), res.id, res.rev);
    if (!Number(r.changes)) throw stale();
    return resRow(res.id);
  }
  const journal = (key, type, debit, credit, pence, source, reversalOf = null) => {
    try { db.run('INSERT INTO lettings_journal (id, event_key, type, debit, credit, pence, source_id, reversal_of, at) VALUES (?,?,?,?,?,?,?,?,?)', uid(), key, type, debit, credit, pence, source, reversalOf, clock()); return true; }
    catch (e) { if (/UNIQUE/.test(e.message)) return false; throw e; }
  };
  const obligation = (scope, kind, amount, termRev, ids = {}) => {
    const ex = db.get('SELECT * FROM lettings_obligations WHERE scope = ? AND kind = ? AND term_rev = ?', scope, kind, termRev);
    if (ex) return ex;
    const id = 'obl_' + uid();
    db.run(`INSERT INTO lettings_obligations (id, scope, application_id, tenancy_id, kind, amount_pence, term_rev, status, created_at) VALUES (?,?,?,?,?,?,?, 'open', ?)`, id, scope, ids.appId || null, ids.tid || null, kind, amount, termRev, clock());
    return db.get('SELECT * FROM lettings_obligations WHERE id = ?', id);
  };
  const allocated = oblId => db.get('SELECT COALESCE(SUM(pence), 0) AS n FROM lettings_allocations WHERE obligation_id = ? AND reversal_of IS NULL', oblId).n;

  // L06: the landlord offers a reservation with a holding deposit within the cap, or waives it.
  function offerReservation(user, appId, body) {
    const r = landlordApp(user, appId);
    return db.tx(() => {
      if (!['initiated'].includes(r.status)) throw conflict('A reservation can be offered once, on a new application.');
      const l = listingOf(r.listing_id);
      if (!l || l.status !== 'live') throw unprocessable('The advert is no longer live, so no reservation or payment can be taken.');
      if (body.waive) {
        const id = 'res_' + uid();
        db.run(`INSERT INTO lettings_reservations (id, application_id, listing_id, org_id, status, quote_pence, rule_version, doc, created_at, updated_at) VALUES (?,?,?,?, 'waived', 0, ?, ?, ?, ?)`,
          id, appId, r.listing_id, r.org_id, R.RULE_VERSION, JSON.stringify({ waivedBy: user.name, reason: str(body.reason, 300) || 'No holding deposit' }), clock(), clock());
        moveApp(r, 'assessment_in_progress', { rev: body.rev });
        event({ appId, orgId: r.org_id, actor: user.name, kind: 'reservation', text: 'No holding deposit: the landlord waived it. The application can be completed.' });
        notifyLead(appId, 'No holding deposit needed (test mode)', 'The landlord does not need a holding deposit. You can complete your application.', 'lettings-waived:' + appId);
        return { ok: true, status: 'waived' };
      }
      const amount = Number(body.amount);
      const cap = R.holdingCapPence(r.rent);
      if (!Number.isInteger(amount) || amount <= 0) throw bad('Enter the holding deposit in pence, or choose no holding deposit.');
      if (amount > cap) throw unprocessable(`A holding deposit can be at most one week's rent: ${gbp(cap)} on ${gbp(r.rent)} a month.`);
      const id = 'res_' + uid(), ts = clock();
      try {
        db.run(`INSERT INTO lettings_reservations (id, application_id, listing_id, org_id, status, quote_pence, quote_rev, expires_at, rule_version, doc, created_at, updated_at) VALUES (?,?,?,?, 'offered', ?, 1, ?,?,?,?,?)`,
          id, appId, r.listing_id, r.org_id, amount, ts + R.QUOTE_TTL_MS, R.RULE_VERSION, JSON.stringify({ offeredBy: user.name, terms: holdingTerms(amount) }), ts, ts);
      } catch (e) {
        if (/UNIQUE/.test(e.message)) throw conflict('Another applicant already holds a reservation for this home. Resolve it before offering a new one.');
        throw e;
      }
      moveApp(r, 'reservation_pending', { rev: body.rev });
      event({ appId, orgId: r.org_id, actor: user.name, kind: 'reservation', text: `Reservation offered with a refundable holding deposit of ${gbp(amount)} (cap ${gbp(cap)}). The offer stays open for 30 minutes and can be renewed.` });
      notifyLead(appId, 'Holding deposit requested (test mode)', `The landlord offered to reserve the home with a refundable holding deposit of ${gbp(amount)}. Read the terms before paying.`, 'lettings-offer:' + id);
      return { ok: true, id, status: 'offered', amountPence: amount };
    });
  }
  const holdingTerms = amount => ({ version: 'HD-TERMS-SANDBOX-1', amountPence: amount, fee: 0,
    text: `Refundable holding deposit of ${gbp(amount)}, at most one week's rent. The landlord and you have until the 15th day from the day it is received to enter the tenancy agreement, unless you both agree a different date in writing. If the landlord decides not to go ahead, or the deadline passes without an agreement for reasons that are not yours, it is refunded within 7 days. It can only be kept in the limited cases the law allows, with written reasons. With your agreement it can count towards the first rent or the deposit. No fees are charged.` });
  function notifyLead(appId, subject, body, dedupe) {
    const p = leadOf(appId), u = p && userOf(p.user_id), r = appRow(appId);
    if (u) notify(u.email, subject, body, dedupe, r?.org_id);
  }
  // Renews an expired quote (a product choice, not a statutory period).
  function renewQuote(user, resId) {
    const res = resRow(resId); if (!res) throw notFound(); landlordApp(user, res.application_id);
    return db.tx(() => {
      if (!['offered', 'expired'].includes(res.status)) throw conflict('Only an open or expired offer can be renewed.');
      if (res.status === 'expired') { throw conflict('This offer expired. Offer a new reservation from the application.'); }
      db.run('UPDATE lettings_reservations SET expires_at = ?, quote_rev = quote_rev + 1, rev = rev + 1, updated_at = ? WHERE id = ?', clock() + R.QUOTE_TTL_MS, clock(), res.id);
      return { ok: true };
    });
  }

  // L07: the tenant pays through the (sandbox) hosted checkout. The server computes the amount; the browser's return is
  // never a receipt. A second attempt is refused while one is still open or its outcome is unknown.
  function checkout(user, resId, body) {
    const res0 = resRow(resId); if (!res0) throw notFound();
    requireLead(user, res0.application_id);
    const attempt = db.tx(() => {
      const res = resRow(resId);
      if (res.status !== 'offered') throw conflict(res.status === 'checkout_locked' ? 'A payment for this reservation is already in progress.' : 'This reservation is not waiting for payment.');
      if (res.expires_at < clock()) { moveRes(res, 'expired'); throw conflict('This offer has expired. Ask the landlord to renew it.'); }
      if (body.quoteRev !== undefined && Number(body.quoteRev) !== res.quote_rev) throw stale('The amount or terms changed. Reload and read them again.');
      if (res.quote_pence > R.holdingCapPence(appRow(res.application_id).rent)) throw unprocessable('The amount is above the cap.');
      const l = listingOf(res.listing_id);
      if (!l || l.status !== 'live') throw unprocessable('The advert is no longer live, so no payment can be taken.');
      const obl = obligation('app:' + res.application_id, 'HOLDING', res.quote_pence, res.quote_rev, { appId: res.application_id });
      const id = 'att_' + uid();
      try {
        db.run(`INSERT INTO lettings_attempts (id, scope_key, kind, amount_pence, provider, env, account, idem_key, status, doc, created_at, updated_at) VALUES (?,?, 'holding', ?,?,?,?,?, 'created', ?,?,?)`,
          id, 'holding:' + res.id, res.quote_pence, SANDBOX.provider, SANDBOX.env, SANDBOX.account, 'holding:' + id, JSON.stringify({ reservationId: res.id, obligations: [{ id: obl.id, amount: res.quote_pence }] }), clock(), clock());
      } catch (e) { if (/UNIQUE/.test(e.message)) throw conflict('A payment for this reservation is already in progress.'); throw e; }
      moveRes(res, 'checkout_locked');
      return db.get('SELECT * FROM lettings_attempts WHERE id = ?', id);
    });
    return startCheckout(attempt, body.scenario, 'Refundable holding deposit (sandbox)');
  }
  // Calls the provider outside the transaction. On a timeout the outcome is unknown: no second attempt is created; the
  // reconcile job finds the session by its key.
  function startCheckout(attempt, scenario, label) {
    let s;
    try { s = sb.payments.createCheckout({ attemptId: attempt.id, amount: attempt.amount_pence, idemKey: attempt.idem_key, label, scenario: scenario === 'timeout' ? 'timeout' : undefined }); }
    catch (e) {
      if (!(e instanceof ProviderTimeout)) throw e;
      db.run(`UPDATE lettings_attempts SET status = 'unknown', updated_at = ? WHERE id = ?`, clock(), attempt.id);
      return { attemptId: attempt.id, status: 'UNKNOWN', amountPence: attempt.amount_pence, currency: 'GBP', checkoutUrl: null, message: 'The payment provider did not answer. Nothing is charged twice: we are checking what happened.' };
    }
    db.run(`UPDATE lettings_attempts SET status = 'pending', checkout_ref = ?, intent_ref = ?, updated_at = ? WHERE id = ? AND status = 'created'`, s.ref, s.intent, clock(), attempt.id);
    return { attemptId: attempt.id, status: 'PENDING', amountPence: attempt.amount_pence, currency: 'GBP', checkoutUrl: s.url, sandbox: true };
  }

  /* ---------- inbox: signed events, then authoritative retrieval ---------- */
  function ingest(raw, signature) {
    const ev = sb.verify(raw, signature); // invalid signature: 400, nothing stored
    if (!ev?.id || !ev.type) throw bad('Malformed event.');
    try {
      db.run(`INSERT INTO lettings_inbox (id, provider, env, account, event_id, type, payload, received_at, state) VALUES (?,?,?,?,?,?,?,?, 'pending')`,
        uid(), SANDBOX.provider, String(ev.env || ''), String(ev.account || ''), ev.id, ev.type, raw, clock());
    } catch (e) { if (/UNIQUE/.test(e.message)) return { duplicate: true }; throw e; }
    return { received: true };
  }
  const deliver = events => { for (const e of events) ingest(e.raw, e.signature); return processInbox(); };
  function processInbox() {
    const rows = db.all(`SELECT * FROM lettings_inbox WHERE state = 'pending' ORDER BY received_at, rowid LIMIT 200`);
    const out = [];
    for (const row of rows) {
      let state = 'applied', note = null;
      try {
        db.tx(() => {
          const ev = JSON.parse(row.payload), obj = ev.data?.object || {};
          if (row.env !== SANDBOX.env || row.account !== SANDBOX.account) { state = 'quarantined'; note = 'Event from an unexpected account or environment.'; caseFor('lettings:quarantine:' + row.event_id, { priority: 'P1', title: 'Payment event quarantined', reason: 'A provider event came from an unexpected account or environment. Nothing was applied.' }); return; }
          if (ev.type.startsWith('checkout.') || ev.type.startsWith('payment_intent.')) { const r = paymentEvent(obj); state = r.state; note = r.note || null; }
          else if (ev.type.startsWith('refund.')) { const r = refundEvent(obj); state = r.state; note = r.note || null; }
          else if (ev.type === 'verification.updated') verificationEvent(obj);
          else if (ev.type === 'envelope.updated') envelopeEvent(obj);
          else { state = 'ignored'; note = 'Unknown event type kept for triage.'; }
        });
      } catch (e) { state = 'failed'; note = e.message; log('error', e); }
      db.run('UPDATE lettings_inbox SET state = ?, note = ?, attempts = attempts + 1 WHERE id = ?', state, note, row.id);
      out.push({ type: row.type, state });
    }
    return out;
  }
  // Applies the provider's authoritative state (retrieved, not taken from the event) to one attempt.
  function paymentEvent(obj) {
    const attempt = db.get('SELECT * FROM lettings_attempts WHERE checkout_ref = ? OR intent_ref = ?', obj.ref || '', obj.intent || '');
    if (!attempt) { caseFor('lettings:unmatched:' + (obj.ref || obj.intent), { priority: 'P1', title: 'Unmatched payment event', reason: 'A payment event matched no attempt. Nothing was applied.' }); return { state: 'quarantined', note: 'No matching attempt.' }; }
    const s = sb.payments.retrieve(attempt.checkout_ref);
    return applyPayment(attempt, s);
  }
  function applyPayment(attempt, s) {
    if (!s) return { state: 'ignored', note: 'Session not found at the provider.' };
    if (s.env !== attempt.env || s.account !== attempt.account || s.currency !== 'gbp' || s.amount !== attempt.amount_pence) {
      caseFor('lettings:mismatch:' + attempt.id, { priority: 'P1', title: 'Payment does not match the attempt', reason: `Provider amount or account differs from the attempt (expected ${gbp(attempt.amount_pence)}). Quarantined; not fulfilled.` });
      return { state: 'quarantined', note: 'Amount, currency or account mismatch.' };
    }
    if (!attempt.checkout_ref) db.run('UPDATE lettings_attempts SET checkout_ref = ?, intent_ref = ? WHERE id = ?', s.ref, s.intent, attempt.id);
    const setAtt = st => db.run('UPDATE lettings_attempts SET status = ?, updated_at = ? WHERE id = ?', st, clock(), attempt.id);
    if (s.payment_status === 'paid') { if (attempt.status !== 'succeeded') setAtt('succeeded'); receive(attempt, s); return { state: 'applied' }; }
    if (['succeeded', 'failed', 'cancelled'].includes(attempt.status)) return { state: 'ignored', note: 'Older state; attempt already final.' };
    if (s.payment_status === 'processing') { setAtt('processing'); return { state: 'applied' }; }
    if (s.payment_status === 'failed' || s.status === 'expired') {
      setAtt(s.status === 'expired' ? 'cancelled' : 'failed');
      releaseAfterFailure(attempt, s.status === 'expired' ? 'The checkout expired without payment.' : "The payment didn't go through. Nothing was taken.");
      return { state: 'applied' };
    }
    return { state: 'ignored', note: 'No change.' };
  }
  // A failed or expired attempt with no money releases the lock so the tenant can try again (or the offer lapses).
  function releaseAfterFailure(attempt, why) {
    const d = J(attempt.doc);
    if (attempt.kind === 'holding') {
      const res = resRow(d.reservationId);
      if (res?.status === 'checkout_locked') {
        const next = moveRes(res, res.expires_at < clock() ? 'expired' : 'offered');
        event({ appId: res.application_id, orgId: res.org_id, actor: 'RentWatch', kind: 'payment', text: why + (next.status === 'expired' ? ' The offer has expired.' : ' You can try again.') });
      }
    } else event({ tid: d.tenancyId, appId: d.applicationId, actor: 'RentWatch', kind: 'payment', text: why });
  }
  // One receipt per provider transaction, one journal entry, one unlock and one notice, however many events arrive.
  function receive(attempt, s) {
    const d = J(attempt.doc), receivedDate = isoFromMs(s.paid_at || clock()), rid = 'rct_' + uid();
    try {
      db.run(`INSERT INTO lettings_receipts (id, attempt_id, provider, env, account, provider_txn, amount_pence, received_at, received_date, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        rid, attempt.id, attempt.provider, s.env, s.account, s.intent, s.amount, s.paid_at || clock(), receivedDate, clock());
    } catch (e) { if (/UNIQUE/.test(e.message)) return null; throw e; }
    if (attempt.kind === 'holding') {
      journal('receipt:' + rid, 'holding_received', 'processor_clearing', 'holding_deposit_liability', s.amount, rid);
      const res = resRow(d.reservationId), r = appRow(res.application_id);
      for (const o of d.obligations) db.run('INSERT INTO lettings_allocations (id, receipt_id, obligation_id, pence, kind, at) VALUES (?,?,?,?,?,?)', uid(), rid, o.id, o.amount, 'payment', clock());
      if (res.status === 'checkout_locked' && r.status === 'reservation_pending') {
        // The statutory clock starts on the day the money is received (sandbox: the provider's paid time; the real
        // receipt basis depends on the approved collecting arrangement, gate 1).
        moveRes(res, 'received', { received_at: s.paid_at || clock(), received_date: receivedDate, deadline_date: R.holdingDeadline(receivedDate) });
        moveApp(r, 'assessment_in_progress');
        event({ appId: r.id, orgId: r.org_id, actor: 'RentWatch', kind: 'payment', text: `Holding deposit of ${gbp(s.amount)} received on ${fD(receivedDate)} (sandbox). Agreement deadline ${fD(R.holdingDeadline(receivedDate))} unless both sides agree another date in writing.` });
        notifyLead(r.id, 'Holding deposit received (test mode)', `Your holding deposit of ${gbp(s.amount)} was received (sandbox). The deadline to enter the agreement is ${fD(R.holdingDeadline(receivedDate))}.`, 'lettings-received:' + rid);
        notify(ownerEmail(r.org_id), 'Holding deposit received (test mode)', `A holding deposit was received for "${J(r.doc).title}".`, 'lettings-received-owner:' + rid, r.org_id);
      } else {
        // Paid after the offer lapsed or was cancelled: keep the real receipt apart, never give it to another applicant,
        // and open an urgent refund.
        db.run('UPDATE lettings_receipts SET isolated = 1 WHERE id = ?', rid);
        const rs = db.run(`INSERT INTO lettings_resolutions (id, reservation_id, type, amount_pence, status, trigger, trigger_date, due_date, rule_version, doc, created_at, updated_at) VALUES (?,?, 'REFUND', ?, 'due', 'late_payment', ?,?,?,?,?,?)`,
          'rsl_' + uid(), res.id, s.amount, receivedDate, R.refundDeadline(receivedDate), R.RULE_VERSION, JSON.stringify({ receiptId: rid, note: 'Paid after the offer lapsed: refund in full.' }), clock(), clock());
        void rs;
        caseFor('lettings:late:' + rid, { priority: 'P1', title: 'Holding deposit paid after the offer lapsed', reason: `${gbp(s.amount)} arrived after the reservation was ${res.status}. Real receipt kept apart; refund due by ${fD(R.refundDeadline(receivedDate))}. Do not allocate it to another applicant.`, orgId: res.org_id });
        event({ appId: res.application_id, orgId: res.org_id, actor: 'RentWatch', kind: 'payment', text: `Payment of ${gbp(s.amount)} arrived after the offer lapsed. It is kept apart and will be refunded.` });
      }
    } else {
      journal('receipt:' + rid, 'move_in_received', 'processor_clearing', 'move_in_clearing', s.amount, rid);
      moveInReceived(attempt, rid, receivedDate);
    }
    return rid;
  }
  // Scheduled and on-demand: retrieve anything uncertain; the same handler applies the result.
  function reconcile() {
    const out = [];
    for (const a of db.all(`SELECT * FROM lettings_attempts WHERE status IN ('created','pending','processing','unknown')`)) {
      const s = a.checkout_ref ? sb.payments.retrieve(a.checkout_ref) : sb.payments.findByKey(a.idem_key);
      if (!s) { if (a.status === 'unknown' && a.created_at < clock() - 3600e3) caseFor('lettings:unknown:' + a.id, { priority: 'P1', title: 'Payment outcome unknown', reason: 'The provider has no session for this attempt after an hour. Confirm with the provider before any new attempt.' }); continue; }
      db.tx(() => { if (a.status === 'unknown' || a.status === 'created') db.run(`UPDATE lettings_attempts SET status = 'pending', checkout_ref = ?, intent_ref = ?, updated_at = ? WHERE id = ?`, s.ref, s.intent, clock(), a.id); out.push(applyPayment(db.get('SELECT * FROM lettings_attempts WHERE id = ?', a.id), s)); });
    }
    // File 07 step 10: refunds too, pending and unknown alike (D3).
    out.push(...reconcileRefunds());
    return out;
  }

  /* ---------- deadlines (L08) ---------- */
  function proposeDeadline(user, resId, body) {
    const res = resRow(resId); if (!res) throw notFound();
    const side = user.role === 'owner' ? (landlordApp(user, res.application_id), 'landlord') : (requireLead(user, res.application_id), 'tenant');
    if (!['received', 'resolution_due'].includes(res.status) || res.status === 'resolution_due') throw conflict('A new deadline can be agreed while the holding deposit is held and before it is due for resolution.');
    const date = str(body.date, 10);
    if (!isISODate(date) || date <= res.deadline_date) throw bad('Choose a date after the current deadline.');
    if (body.inWriting !== true) throw bad('Confirm the change is being agreed in writing.');
    const id = 'ddc_' + uid();
    db.tx(() => {
      db.run(`UPDATE lettings_deadline_changes SET status = 'withdrawn' WHERE reservation_id = ? AND status = 'proposed'`, res.id);
      db.run(`INSERT INTO lettings_deadline_changes (id, reservation_id, previous_date, agreed_date, proposed_by, proposed_side, proposed_at, status, note) VALUES (?,?,?,?,?,?,?, 'proposed', ?)`, id, res.id, res.deadline_date, date, user.name, side, clock(), str(body.note, 300));
      event({ appId: res.application_id, orgId: res.org_id, actor: user.name, kind: 'deadline', text: `Proposed moving the agreement deadline from ${fD(res.deadline_date)} to ${fD(date)}. It changes only if the other side agrees in writing.` });
    });
    return { ok: true, id };
  }
  function acceptDeadline(user, changeId) {
    const c = db.get('SELECT * FROM lettings_deadline_changes WHERE id = ?', changeId); if (!c) throw notFound();
    const res = resRow(c.reservation_id);
    const side = user.role === 'owner' ? (landlordApp(user, res.application_id), 'landlord') : (requireLead(user, res.application_id), 'tenant');
    if (side === c.proposed_side) throw new HttpError(403, 'The other side must agree to the change.');
    return db.tx(() => {
      if (c.status !== 'proposed') throw conflict('This proposal is no longer open.');
      if (res.deadline_date !== c.previous_date || res.status !== 'received') throw conflict('The deadline has changed since this was proposed.');
      db.run(`UPDATE lettings_deadline_changes SET status = 'agreed', accepted_by = ?, accepted_at = ? WHERE id = ?`, user.name, clock(), c.id);
      moveRes(res, 'received', { deadline_date: c.agreed_date });
      event({ appId: res.application_id, orgId: res.org_id, actor: user.name, kind: 'deadline', text: `Written agreement: deadline moved from ${fD(c.previous_date)} to ${fD(c.agreed_date)}. The earlier date and both agreements are kept.` });
      return { ok: true, deadline: c.agreed_date };
    });
  }

  /* ---------- resolution, refund, retention review, credit (L08, L20) ---------- */
  // Called when the landlord declines, the advert is withdrawn, the applicant withdraws or the deadline passes.
  function settleOnEnd(res, trigger, actor, triggerDate = today(), { quiet = false } = {}) {
    if (['offered', 'checkout_locked'].includes(res.status)) {
      const busy = db.get(`SELECT id FROM lettings_attempts WHERE scope_key = ? AND status IN ('created','pending','processing','requires_action','unknown')`, 'holding:' + res.id);
      if (busy) { caseFor('lettings:busy:' + res.id, { priority: 'P1', title: 'Reservation ended while a payment is uncertain', reason: 'The reservation ended but a payment outcome is still open. Reconcile before releasing it.', orgId: res.org_id }); return; }
      moveRes(res, 'cancelled'); return;
    }
    if (res.status !== 'received') return;
    const rc = db.get(`SELECT r.* FROM lettings_receipts r JOIN lettings_attempts a ON a.id = r.attempt_id WHERE a.scope_key = ? AND r.isolated = 0`, 'holding:' + res.id);
    moveRes(res, 'resolution_due');
    const due = R.refundDeadline(triggerDate);
    db.run(`INSERT INTO lettings_resolutions (id, reservation_id, type, amount_pence, status, trigger, trigger_date, due_date, rule_version, doc, created_at, updated_at) VALUES (?,?, 'REFUND', ?, 'due', ?,?,?,?,?,?,?)`,
      'rsl_' + uid(), res.id, rc?.amount_pence || res.quote_pence, trigger, triggerDate, due, R.RULE_VERSION, JSON.stringify({ receiptId: rc?.id || null }), clock(), clock());
    event({ appId: res.application_id, orgId: res.org_id, actor, kind: 'resolution', text: `Holding deposit to be refunded by ${fD(due)} (seven-day period from ${fD(triggerDate)}). It can only be kept after a legal review with written reasons.` });
    if (!quiet) caseFor('lettings:refund:' + res.id, { priority: 'P2', title: 'Holding deposit refund due', reason: `Refund due by ${fD(due)} (statutory date; staff targets don't move it). Trigger: ${trigger}.`, orgId: res.org_id });
  }
  const openResolution = resId => db.get(`SELECT * FROM lettings_resolutions WHERE reservation_id = ? AND status IN ('due','proposed','approved','processing','failed') ORDER BY created_at DESC LIMIT 1`, resId);
  /* ---------- refunds: the local ledger is authoritative (file 05 refund_attempt, file 07 steps 9-10) ----------
     1. The attempt is recorded, and the balance reserved, before the provider is called (D2).
     2. A timeout or provider error leaves the attempt 'unknown'; nobody can start another refund until it is reconciled,
        and a retry re-sends the same attempt with the same idempotency key (D2).
     3. Refund effects never exceed what was received for the receipt (D4).
     4. A refund that succeeded and later fails is reversed with a new journal entry (D5).
     5. A provider refund that matches no local attempt is quarantined for staff; nothing is journalled (D1).
     6. reconcile() retrieves every pending or unknown refund (D3). */
  const OPEN_REFUND = ['pending', 'unknown'];
  // Money the provider has actually returned, or may return, against one receipt.
  const refundedFor = (receiptId, except = '') => db.get(`SELECT COALESCE(SUM(amount_pence), 0) AS n FROM lettings_refunds WHERE receipt_id = ? AND status IN ('succeeded','over_cap') AND id != ?`, receiptId, except).n;
  const reservedFor = receiptId => db.get(`SELECT COALESCE(SUM(amount_pence), 0) AS n FROM lettings_refunds WHERE receipt_id = ? AND status IN ('pending','unknown','succeeded','over_cap')`, receiptId).n;
  const soonDue = rs => !!rs && rs.due_date <= addDays(today(), 2);
  const refundRow = id => db.get('SELECT * FROM lettings_refunds WHERE id = ?', id);
  const unknownRefund = (f, why) => {
    const rs = db.get('SELECT * FROM lettings_resolutions WHERE id = ?', f.resolution_id), res = resRow(rs.reservation_id);
    db.run(`UPDATE lettings_refunds SET status = 'unknown' WHERE id = ? AND status = 'pending'`, f.id);
    caseFor('lettings:refund-unknown:' + rs.id, { priority: soonDue(rs) ? 'P0' : 'P1', title: 'Refund outcome unknown', reason: `${why} The refund of ${gbp(f.amount_pence)} (attempt ${f.id}) may or may not exist at the provider. The balance stays reserved and no other refund can start until it is reconciled. Do not send money another way. Due by ${fD(rs.due_date)}.`, orgId: res.org_id, subject: { type: 'lettings_resolution', id: rs.id } });
  };
  const refundUnknownError = f => new HttpError(503, 'The payment provider did not answer, so we do not know yet whether the refund was made. Nothing will be refunded twice: we are checking with the provider.', {
    code: 'REFUND_OUTCOME_UNKNOWN', retryable: true, refundId: f.id, refundStatus: 'UNKNOWN',
    safeNextAction: 'Do not send the money another way. Check again later: asking again re-sends the same refund (same idempotency key) and cannot pay twice.' });
  // Calls the provider for an attempt that is already recorded. Same row, same key, however many times it is sent.
  function sendRefund(f, rc) {
    let ref;
    try { ref = sb.payments.refund({ intent: rc.provider_txn, amount: f.amount_pence, idemKey: f.idem_key }); }
    catch (e) {
      db.tx(() => unknownRefund(refundRow(f.id), e instanceof ProviderTimeout ? 'The provider did not answer in time.' : 'The provider returned an error.'));
      if (!(e instanceof ProviderTimeout)) log('error', e);
      throw refundUnknownError(f);
    }
    return db.tx(() => {
      const r = applyRefund(refundRow(f.id), ref);
      if (r.state === 'quarantined') throw conflict('The provider answered with a refund that does not match this request. Staff have been asked to check it.');
      return { ok: true, refundId: f.id, providerRef: ref.ref, status: refundRow(f.id).status.toUpperCase() };
    });
  }
  // Records a new attempt (balance reserved, resolution processing) inside the caller's transaction.
  function newAttempt(rs, rc, actor, { route = 'original_payment', doc = null, text } = {}) {
    const res = resRow(rs.reservation_id);
    const id = 'rfd_' + uid(), key = 'refund:' + rs.id + ':' + (db.get('SELECT COUNT(*) AS n FROM lettings_refunds WHERE resolution_id = ?', rs.id).n + 1);
    db.run(`INSERT INTO lettings_refunds (id, resolution_id, receipt_id, idem_key, provider_ref, amount_pence, status, created_at, route, doc) VALUES (?,?,?,?, NULL, ?, 'pending', ?, ?, ?)`, id, rs.id, rc.id, key, rs.amount_pence, clock(), route, doc ? JSON.stringify(doc) : null);
    db.run(`UPDATE lettings_resolutions SET type = 'REFUND', status = 'processing', updated_at = ? WHERE id = ?`, clock(), rs.id);
    event({ appId: res.application_id, orgId: res.org_id, actor, kind: 'refund', text: text || `Refund of ${gbp(rs.amount_pence)} started (sandbox). It shows as returned only once the provider confirms it.` });
    return refundRow(id);
  }
  const capRefusal = (res, { rs, rc, reserved }) => {
    caseFor('lettings:refund-cap:' + rs.id, { priority: 'P0', title: 'Refund would exceed the amount received', reason: `A new refund of ${gbp(rs.amount_pence)} was refused: ${gbp(reserved)} of the ${gbp(rc.amount_pence)} received is already returned or in progress. Reconcile with the provider.`, orgId: res.org_id, subject: { type: 'lettings_resolution', id: rs.id } });
    return conflict('This would refund more than was received. Staff have been asked to check the refunds already made.');
  };
  const originalAttempts = receiptId => db.get(`SELECT COUNT(*) AS n FROM lettings_refunds WHERE receipt_id = ? AND route = 'original_payment'`, receiptId).n;
  const exhausted = () => new HttpError(409, 'The original payment has already had its one replacement refund. The refund now goes by verified bank transfer to the tenant (alternate route): the tenant adds their bank details in the app.', { code: 'ORIGINAL_ROUTE_EXHAUSTED', nextAction: 'bank_transfer' });
  const pendingAction = (kind, rsId) => db.all(`SELECT * FROM ops_actions WHERE kind = ? AND status = 'pending' ORDER BY created_at`, kind).find(a => J(a.payload).resolutionId === rsId) || null;
  // The landlord's and staff "refund" button. The first refund starts at once. After a definite failure a replacement
  // is only REQUESTED (D-0007): it moves no money until a finance staff member who did not request it approves it.
  function startRefund(actor, resolutionId, { scope, staff, reason } = {}) {
    const rs0 = db.get('SELECT * FROM lettings_resolutions WHERE id = ?', resolutionId); if (!rs0) throw notFound();
    const res = resRow(rs0.reservation_id);
    if (scope?.user) landlordApp(scope.user, res.application_id);
    // An attempt whose outcome is unknown: reconcile it first; re-send it (same key) only if the provider has no record.
    const open = db.get(`SELECT * FROM lettings_refunds WHERE resolution_id = ? AND status IN ('pending','unknown') ORDER BY created_at DESC, rowid DESC LIMIT 1`, rs0.id);
    if (open?.status === 'unknown' && open.route === 'original_payment') {
      reconcileRefund(open);
      const now2 = refundRow(open.id);
      if (now2.status === 'unknown' && !now2.provider_ref) return sendRefund(now2, db.get('SELECT * FROM lettings_receipts WHERE id = ?', now2.receipt_id));
    }
    const f = db.tx(() => {
      const rs = db.get('SELECT * FROM lettings_resolutions WHERE id = ?', resolutionId);
      const busy = db.get(`SELECT status FROM lettings_refunds WHERE resolution_id = ? AND status IN ('pending','unknown') LIMIT 1`, rs.id);
      if (busy) throw conflict(busy.status === 'unknown' ? 'A refund was sent and its outcome is still unknown. We are checking with the provider; no other refund can start until then.' : 'A refund is already in progress. It shows as returned once the provider confirms it.');
      if (!['due', 'failed', 'proposed'].includes(rs.status)) throw conflict('This refund is already in progress or settled.');
      const rc = db.get('SELECT * FROM lettings_receipts WHERE id = ?', J(rs.doc).receiptId);
      if (!rc) throw conflict('No verified receipt to refund.');
      // File 05: refund attempts never add up to more than was received for the receipt.
      if (reservedFor(rc.id) + rs.amount_pence > rc.amount_pence) return { overCap: { rs, rc, reserved: reservedFor(rc.id) } };
      // Any earlier attempt on this receipt means this one is a replacement after a definite failure (D-0007).
      const prior = originalAttempts(rc.id) + db.get(`SELECT COUNT(*) AS n FROM lettings_refunds WHERE receipt_id = ? AND route = 'bank_transfer'`, rc.id).n;
      if (prior > 0) return { replacement: { rs, rc } };
      return newAttempt(rs, rc, actor);
    });
    if (f.overCap) throw capRefusal(res, f.overCap);
    if (f.replacement) return requestReplacement(actor, f.replacement, { user: scope?.user, staff, reason });
    return sendRefund(f, db.get('SELECT * FROM lettings_receipts WHERE id = ?', f.receipt_id));
  }
  function requestReplacement(actor, { rs, rc }, { user, staff, reason }) {
    const res = resRow(rs.reservation_id);
    if (originalAttempts(rc.id) >= 2 || db.get(`SELECT id FROM lettings_refunds WHERE receipt_id = ? AND route = 'bank_transfer' LIMIT 1`, rc.id)) throw exhausted();
    if (pendingAction('lettings_refund_replacement', rs.id)) throw conflict('A replacement refund is already waiting for finance approval.');
    const why = `Replacement refund of ${gbp(rs.amount_pence)} after a definite failure (resolution ${rs.id}, due ${rs.due_date}).${reason ? ' ' + str(reason, 300) : ''}`;
    const act = staff ? ops.request(staff, 'lettings_refund_replacement', { resolutionId: rs.id }, why) : ops.requestFor('landlord:' + user.id, 'lettings_refund_replacement', { resolutionId: rs.id }, why);
    db.tx(() => {
      db.run('UPDATE lettings_resolutions SET doc = ?, updated_at = ? WHERE id = ?', JSON.stringify({ ...J(rs.doc), replacementRequest: { actionId: act.id, by: actor, side: staff ? 'staff' : 'landlord', at: clock() } }), clock(), rs.id);
      event({ appId: res.application_id, orgId: res.org_id, actor, kind: 'refund', vis: 'landlord', text: `Replacement refund of ${gbp(rs.amount_pence)} requested. Nothing has been sent: a RentWatch finance team member who did not make the request must approve it first.` });
      event({ appId: res.application_id, orgId: res.org_id, actor, kind: 'refund', vis: 'staff', text: `Replacement refund requested by ${actor} (action ${act.id}); awaiting approval by a different finance staff member.` });
      caseFor('lettings:refund-approval:' + rs.id, { priority: soonDue(rs) ? 'P0' : 'P1', title: 'Replacement refund awaiting finance approval', reason: `${why} A finance staff member who did not request it approves it under Approvals (action ${act.id}). A statutory refund must not wait on this queue: due by ${fD(rs.due_date)}.`, orgId: res.org_id, subject: { type: 'lettings_resolution', id: rs.id } });
    });
    return { __status: 202, body: { ok: true, status: 'AWAITING_APPROVAL', actionId: act.id, message: 'Replacement requested. Nothing has been sent yet: a finance team member who did not make the request must approve it.' } };
  }
  // System pre-checks before a replacement is approved (D-0007 control 3), run again inside the approval.
  function replacementCheck({ resolutionId }) {
    const rs = db.get('SELECT * FROM lettings_resolutions WHERE id = ?', String(resolutionId || ''));
    if (!rs) throw notFound();
    if (rs.status !== 'failed') throw conflict('This refund is not in a failed state, so no replacement can be approved.');
    if (db.get(`SELECT id FROM lettings_refunds WHERE resolution_id = ? AND status IN ('pending','unknown') LIMIT 1`, rs.id)) throw conflict('Another refund attempt is still open. Reconcile it first.');
    const rc = db.get('SELECT * FROM lettings_receipts WHERE id = ?', J(rs.doc).receiptId);
    if (!rc) throw conflict('No verified receipt to refund.');
    const last = db.get('SELECT * FROM lettings_refunds WHERE receipt_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1', rc.id);
    if (!last || last.status !== 'failed') throw conflict('The latest refund attempt has not failed, so no replacement can be approved.');
    const real = last.provider_ref && last.route === 'original_payment' ? sb.payments.retrieve(last.provider_ref) : null;
    if (!real || real.status !== 'failed') throw conflict('The failure is not reconciled with the provider yet. Reconcile before approving a replacement.');
    if (reservedFor(rc.id) + rs.amount_pence > rc.amount_pence) throw conflict('This would refund more than was received.');
    if (originalAttempts(rc.id) >= 2 || db.get(`SELECT id FROM lettings_refunds WHERE receipt_id = ? AND route = 'bank_transfer' LIMIT 1`, rc.id)) throw exhausted();
    return { rs, rc, last };
  }
  function approveReplacement(payload, { requestedBy, approvedBy }) {
    const f = db.tx(() => {
      const { rs, rc, last } = replacementCheck(payload);
      const res = resRow(rs.reservation_id);
      const row = newAttempt(rs, rc, 'Finance team', { doc: { replacementOf: last.id, failedProviderRef: last.provider_ref, requestedBy, approvedBy, approvedAt: clock() },
        text: `Replacement refund of ${gbp(rs.amount_pence)} approved by a second person and sent to the original payment (sandbox). It shows as returned only once the provider confirms it.` });
      event({ appId: res.application_id, orgId: res.org_id, actor: 'RentWatch', kind: 'refund', vis: 'tenant', text: 'Your refund did not go through. We are sending it again.' });
      notifyLead(res.application_id, 'Holding deposit refund: sending it again (test mode)', 'Your refund did not go through. We are sending it again. It shows as returned only once the payment provider confirms it (sandbox).', 'lettings-refund-again:' + row.id);
      db.run('UPDATE lettings_resolutions SET doc = ?, updated_at = ? WHERE id = ?', JSON.stringify({ ...J(db.get('SELECT doc FROM lettings_resolutions WHERE id = ?', rs.id).doc), replacementRequest: null }), clock(), rs.id);
      return row;
    });
    try { return sendRefund(f, db.get('SELECT * FROM lettings_receipts WHERE id = ?', f.receipt_id)); }
    catch (e) { if (e instanceof HttpError && e.extra?.code === 'REFUND_OUTCOME_UNKNOWN') return { refundId: f.id, status: 'UNKNOWN' }; throw e; }
  }

  /* ---------- D-0008: the alternate route, a verified bank transfer to a UK account in the tenant's own name ----------
     Payee details come only from the lead tenant in the signed-in app, with the password entered again. They are sealed
     at rest and shown only as the last four digits; they are never written to events, cases, audit or logs. A finance
     staff member confirms them out of band on a contact channel recorded before the refund failed, prepares the transfer
     (maker), and a second finance staff member approves it (checker). The transfer is a refund attempt with
     route = bank_transfer against the same receipt, so one cap covers every route. It shows as returned only after
     Finance matches it to a bank statement line. Sandbox only: no bank, no money. */
  const normName = v => String(v || '').toLowerCase().normalize('NFKD').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  const payeeRow = id => db.get('SELECT * FROM lettings_refund_payees WHERE id = ?', String(id || ''));
  const openPayee = rsId => db.get(`SELECT * FROM lettings_refund_payees WHERE resolution_id = ? AND status IN ('submitted','verified') ORDER BY created_at DESC, rowid DESC LIMIT 1`, rsId);
  const maskContact = (channel, v) => channel === 'email' ? String(v).replace(/^(.).*(@.*)$/, '$1***$2') : '*** ' + String(v).replace(/\D/g, '').slice(-3);
  // The contact details on record when a refund first fails, kept sealed: verification uses these, never details given
  // with the bank details.
  function snapshotContact(rs, res) {
    if (J(rs.doc).contactAtFailure) return;
    const lead = leadOf(res.application_id), u = lead && userOf(lead.user_id);
    if (!u) return;
    const phone = str(sections(lead).personal?.values?.phone, 40) || null;
    const snap = sealer.seal(JSON.stringify({ email: u.email, phone, at: clock() }));
    db.run('UPDATE lettings_resolutions SET doc = ? WHERE id = ?', JSON.stringify({ ...J(db.get('SELECT doc FROM lettings_resolutions WHERE id = ?', rs.id).doc), contactAtFailure: snap }), rs.id);
  }
  // Entry conditions for the alternate route (D-0008 control 1).
  function alternateCheck(rs) {
    if (!rs) throw notFound();
    if (rs.status !== 'failed') throw conflict('The alternate route is only for a refund that has failed.');
    if (db.get(`SELECT id FROM lettings_refunds WHERE resolution_id = ? AND status IN ('pending','unknown') LIMIT 1`, rs.id)) throw conflict('A refund attempt is still pending or its outcome is unknown. Nothing can be sent another way until it is reconciled.');
    const rc = db.get('SELECT * FROM lettings_receipts WHERE id = ?', J(rs.doc).receiptId);
    if (!rc) throw conflict('No verified receipt to refund.');
    if (db.get(`SELECT id FROM lettings_refunds WHERE receipt_id = ? AND route = 'original_payment' AND status IN ('pending','unknown') LIMIT 1`, rc.id)) throw conflict('An original-route refund is still pending or unknown.');
    if (originalAttempts(rc.id) < 2) throw new HttpError(409, 'The original payment can still take one replacement refund (approved by finance). The bank transfer route opens only after that also fails.', { code: 'REPLACEMENT_FIRST' });
    const lastOriginal = db.get(`SELECT * FROM lettings_refunds WHERE receipt_id = ? AND route = 'original_payment' ORDER BY created_at DESC, rowid DESC LIMIT 1`, rc.id);
    const real = lastOriginal?.provider_ref ? sb.payments.retrieve(lastOriginal.provider_ref) : null;
    if (lastOriginal?.status !== 'failed' || real?.status !== 'failed') throw conflict('The original-route failure is not reconciled with the provider yet.');
    if (reservedFor(rc.id) + rs.amount_pence > rc.amount_pence) throw conflict('This would refund more than was received.');
    return rc;
  }
  async function submitPayee(user, resolutionId, body) {
    const rs = db.get('SELECT * FROM lettings_resolutions WHERE id = ?', String(resolutionId || '')); if (!rs) throw notFound();
    const res = resRow(rs.reservation_id);
    requireLead(user, res.application_id);
    // Fresh sign-in: the password is entered again for this step.
    const u = db.get('SELECT name, pw_hash FROM users WHERE id = ?', user.id);
    if (!(await verifyPassword(String(body.password || ''), u.pw_hash))) throw new HttpError(403, 'Enter your RentWatch password again to add bank details.');
    if (rs.status !== 'failed' || !db.get(`SELECT id FROM lettings_refunds WHERE resolution_id = ? AND route = 'original_payment' AND status = 'failed' LIMIT 1`, rs.id))
      throw conflict('Bank details are only asked for when a refund to your original payment has failed.');
    const name = str(body.accountName, 120), sort = String(body.sortCode || '').replace(/[\s-]/g, ''), acct = String(body.accountNumber || '').replace(/\s/g, '');
    if (!/^\d{6}$/.test(sort) || !/^\d{8}$/.test(acct)) throw unprocessable('Enter a UK sort code (6 digits) and account number (8 digits).');
    if (!name || normName(name) !== normName(u.name)) throw unprocessable('The account must be in your own name, as it appears on your RentWatch account.');
    if (body.ukAccountInOwnName !== true) throw unprocessable('Confirm that this is a UK bank account in your own name.');
    return db.tx(() => {
      const prev = openPayee(rs.id);
      if (prev) db.run(`UPDATE lettings_refund_payees SET status = 'superseded', updated_at = ? WHERE id = ?`, clock(), prev.id);
      const id = 'pye_' + uid(), last4 = acct.slice(-4);
      db.run(`INSERT INTO lettings_refund_payees (id, resolution_id, user_id, payee_name, account_sealed, account_last4, status, doc, created_at, updated_at) VALUES (?,?,?,?,?,?, 'submitted', ?, ?, ?)`,
        id, rs.id, user.id, name, sealer.seal(JSON.stringify({ sortCode: sort, accountNumber: acct })), last4, JSON.stringify({ enteredIn: 'app', freshSignIn: true, checks: [] }), clock(), clock());
      // Timeline texts never carry account digits: joint tenants and the landlord can read parts of the timeline.
      event({ appId: res.application_id, orgId: res.org_id, actor: user.name, kind: 'refund', vis: 'tenant', text: 'Bank details for the refund were added by the lead applicant. A RentWatch finance team member will contact them on the contact details already held to confirm them. RentWatch never asks for them to be changed by email or phone.' });
      event({ appId: res.application_id, orgId: res.org_id, actor: 'RentWatch', kind: 'refund', vis: 'staff', text: `Tenant added refund bank details (account ending ${last4}); out-of-band verification needed.` });
      caseFor('lettings:refund-alternate:' + rs.id, { priority: soonDue(rs) ? 'P0' : 'P1', title: 'Alternate refund route: verify the payee', reason: `The tenant added bank details (account ending ${last4}) for a failed refund of ${gbp(rs.amount_pence)}. Confirm them on a contact channel recorded before the failure, then prepare the transfer for a second finance approver. Due by ${fD(rs.due_date)}.`, orgId: res.org_id, subject: { type: 'lettings_resolution', id: rs.id } });
      return { ok: true, payeeId: id, accountEnding: last4, status: 'SUBMITTED' };
    });
  }
  function verifyPayee(staff, payeeId, body) {
    ops.requireStaff(staff, 'finance');
    const p = payeeRow(payeeId); if (!p) throw notFound();
    if (p.status !== 'submitted') throw conflict(`These bank details are ${p.status}.`);
    const rs = db.get('SELECT * FROM lettings_resolutions WHERE id = ?', p.resolution_id), res = resRow(rs.reservation_id);
    const sealed = J(rs.doc).contactAtFailure;
    if (!sealed) throw conflict('There are no contact details on record from before the refund failed, so the payee cannot be verified.');
    const contact = J(sealer.open(sealed));
    const channel = ['email', 'phone'].includes(body.channel) ? body.channel : null;
    if (!channel || !contact[channel]) throw unprocessable('Choose a contact channel held before the refund failed (email, or phone if one was recorded).');
    const d = J(p.doc);
    if (d.checks.some(c => c.channel === channel && c.outcome === 'confirmed')) throw conflict('This channel already confirmed the details. Use the other channel for a second check.');
    // A change of contact details since the failure needs a second check on another channel (AS-007 approximation).
    const current = userOf(p.user_id);
    const changed = current?.email?.toLowerCase() !== String(contact.email || '').toLowerCase();
    const r = sb.payeeCheck({ payeeId: p.id, channel, scenario: body.scenario || 'confirmed' });
    const check = { ref: r.ref, channel, contact: maskContact(channel, contact[channel]), outcome: r.outcome, by: staff.id, at: clock() };
    return db.tx(() => {
      const checks = [...d.checks, check];
      const confirmed = new Set(checks.filter(c => c.outcome === 'confirmed').map(c => c.channel));
      let status = 'submitted';
      if (r.outcome === 'not_confirmed') status = 'rejected';
      else if (confirmed.size >= (changed ? 2 : 1)) status = 'verified';
      db.run('UPDATE lettings_refund_payees SET status = ?, doc = ?, updated_at = ? WHERE id = ?', status, JSON.stringify({ ...d, checks, contactChanged: changed, ...(status === 'verified' ? { verifiedBy: staff.id, verifiedAt: clock() } : {}) }), clock(), p.id);
      ops.audit(staff.id, 'lettings.payee.verify', p.id, `${channel} ${r.outcome}`);
      if (status === 'rejected') {
        caseFor('lettings:refund-payee-rejected:' + p.id, { priority: 'P0', title: 'Refund bank details not confirmed by the tenant', reason: `The tenant did not confirm the bank details ending ${p.account_last4} on a channel held before the failure. Possible fraud: do not send money. Ask the tenant to sign in and enter their details again. Due by ${fD(rs.due_date)}.`, orgId: res.org_id, subject: { type: 'lettings_resolution', id: rs.id } });
        event({ appId: res.application_id, orgId: res.org_id, actor: 'RentWatch', kind: 'refund', vis: 'tenant', text: 'We could not confirm the bank details you added, so nothing was sent to them. Sign in and add your details again, or contact support.' });
      }
      return { ok: true, status: status.toUpperCase(), checks: checks.length, secondCheckNeeded: status === 'submitted' && changed && confirmed.size === 1 };
    });
  }
  // The maker: the finance staff member who verified the payee prepares the transfer for a second approver.
  function requestBankTransfer(staff, resolutionId, body = {}) {
    ops.requireStaff(staff, 'finance');
    const rs = db.get('SELECT * FROM lettings_resolutions WHERE id = ?', String(resolutionId || ''));
    alternateCheck(rs);
    const p = openPayee(rs.id);
    if (!p || p.status !== 'verified') throw conflict('The tenant\'s bank details have not been verified out of band yet.');
    if (J(p.doc).verifiedBy !== staff.id) throw new HttpError(403, 'The finance team member who verified the bank details prepares the transfer.');
    if (pendingAction('lettings_refund_alternate', rs.id)) throw conflict('A bank transfer for this refund is already waiting for approval.');
    const act = ops.request(staff, 'lettings_refund_alternate', { resolutionId: rs.id, payeeId: p.id }, `Refund of ${gbp(rs.amount_pence)} by bank transfer to the tenant's verified account ending ${p.account_last4} (resolution ${rs.id}, due ${rs.due_date}).${body.reason ? ' ' + str(body.reason, 300) : ''}`);
    const res = resRow(rs.reservation_id);
    event({ appId: res.application_id, orgId: res.org_id, actor: 'Finance team', kind: 'refund', vis: 'staff', text: `Bank transfer prepared (action ${act.id}); awaiting a second finance approver.` });
    return { __status: 202, body: { ok: true, status: 'AWAITING_APPROVAL', actionId: act.id } };
  }
  function alternatePrecheck({ resolutionId, payeeId }, { approvedBy }) {
    const rs = db.get('SELECT * FROM lettings_resolutions WHERE id = ?', String(resolutionId || ''));
    const rc = alternateCheck(rs);
    const p = payeeRow(payeeId);
    if (!p || p.status !== 'verified' || p.resolution_id !== rs.id || openPayee(rs.id)?.id !== p.id) throw conflict('The verified bank details changed since the transfer was prepared. Verify the new details and prepare it again.');
    if (J(p.doc).verifiedBy === approvedBy) throw new HttpError(403, 'The person who verified the bank details can not approve the transfer.');
    return { rs, rc, p };
  }
  function approveAlternate(payload, who) {
    const f = db.tx(() => {
      const { rs, rc, p } = alternatePrecheck(payload, who);
      const res = resRow(rs.reservation_id), d = J(p.doc);
      const row = newAttempt(rs, rc, 'Finance team', { route: 'bank_transfer',
        doc: { payeeId: p.id, accountEnding: p.account_last4, verification: d.checks.map(c => ({ channel: c.channel, outcome: c.outcome, by: c.by, at: c.at })), maker: who.requestedBy, checker: who.approvedBy, approvedAt: clock() },
        text: `Refund of ${gbp(rs.amount_pence)} approved by two people and sent by bank transfer to the tenant's verified account (sandbox). It shows as returned only once Finance confirms it on the bank statement.` });
      db.run(`UPDATE lettings_refund_payees SET status = 'used', updated_at = ? WHERE id = ?`, clock(), p.id);
      const t = sb.bank.transfer({ amount: row.amount_pence, idemKey: row.idem_key, payeeId: p.id, accountEnding: p.account_last4 });
      db.run('UPDATE lettings_refunds SET provider_ref = ? WHERE id = ?', t.ref, row.id);
      notifyLead(res.application_id, 'Holding deposit refund by bank transfer (test mode)', `Your refund of ${gbp(row.amount_pence)} is being sent by bank transfer to your account ending ${p.account_last4} (sandbox). We will tell you when it is confirmed.`, 'lettings-refund-transfer:' + row.id);
      return refundRow(row.id);
    });
    return { refundId: f.id, transferRef: f.provider_ref, status: 'PENDING' };
  }
  // Finance confirms the transfer against a (sandbox) bank statement line: only then is it shown as returned.
  function confirmTransfer(staff, refundId, body) {
    ops.requireStaff(staff, 'finance');
    return db.tx(() => {
      const f = refundRow(String(refundId || ''));
      if (!f || f.route !== 'bank_transfer') throw notFound();
      if (f.status !== 'pending') throw conflict(`This transfer is already ${f.status}.`);
      const line = sb.bank.statementLine(body.statementRef);
      if (!line || line.transferRef !== f.provider_ref || line.amount !== f.amount_pence || line.currency !== 'gbp') throw unprocessable('That statement line does not match this transfer (reference and amount).');
      const evidence = { statementRef: line.ref, statementDate: line.date, statementStatus: line.status, confirmedBy: staff.id, confirmedAt: clock() };
      db.run('UPDATE lettings_refunds SET doc = ? WHERE id = ?', JSON.stringify({ ...J(f.doc), statement: evidence }), f.id);
      ops.audit(staff.id, 'lettings.transfer.confirm', f.id, line.status);
      const r = applyRefund(refundRow(f.id), { status: line.status === 'paid' ? 'succeeded' : 'failed', transfer: true });
      return { ok: true, state: r.state, status: refundRow(f.id).status.toUpperCase() };
    });
  }
  function simulateTransfer(staff, refundId, outcome) {
    ops.requireStaff(staff, 'finance');
    const f = refundRow(String(refundId || ''));
    if (!f || f.route !== 'bank_transfer') throw notFound();
    return sb.bank.simulate(f.provider_ref, String(outcome || ''));
  }

  // Applies the provider's authoritative refund object to one local attempt. Runs inside a transaction.
  function applyRefund(f, real) {
    if (!real) return { state: 'ignored', note: 'Refund not found at the provider.' };
    const rs = db.get('SELECT * FROM lettings_resolutions WHERE id = ?', f.resolution_id), res = resRow(rs.reservation_id);
    const rc = db.get('SELECT * FROM lettings_receipts WHERE id = ?', f.receipt_id);
    const transfer = f.route === 'bank_transfer';
    // A bank transfer is settled only by Finance's statement match (confirmTransfer), never by a card-provider object.
    if (transfer !== !!real.transfer) return { state: 'ignored', note: 'Route mismatch: not applied.' };
    if (!transfer && (real.env !== SANDBOX.env || real.account !== SANDBOX.account || real.currency !== 'gbp' || real.amount !== f.amount_pence || real.intent !== rc.provider_txn)) {
      caseFor('lettings:refund-mismatch:' + f.id, { priority: 'P1', title: 'Refund does not match the attempt', reason: `The provider's refund differs from attempt ${f.id} (expected ${gbp(f.amount_pence)} on the original payment). Nothing was journalled.`, orgId: res.org_id });
      return { state: 'quarantined', note: 'Refund amount, currency, account or payment mismatch.' };
    }
    if (!f.provider_ref) db.run('UPDATE lettings_refunds SET provider_ref = ? WHERE id = ?', real.ref, f.id);
    if (real.status === 'pending') {
      if (f.status === 'unknown') db.run(`UPDATE lettings_refunds SET status = 'pending' WHERE id = ?`, f.id);
      return { state: f.status === 'unknown' ? 'applied' : 'ignored', note: f.status === 'unknown' ? null : 'No change.' };
    }
    if (real.status === f.status || (real.status === 'succeeded' && f.status === 'over_cap')) return { state: 'ignored', note: 'No change.' };
    if (real.status === 'succeeded') {
      // File 05 cap: the money returned for a receipt never exceeds the money received (D4).
      if (refundedFor(rc.id, f.id) + f.amount_pence > rc.amount_pence) {
        db.run(`UPDATE lettings_refunds SET status = 'over_cap', confirmed_at = ? WHERE id = ?`, clock(), f.id);
        caseFor('lettings:refund-over-cap:' + f.id, { priority: 'P0', title: 'Refund exceeds the amount received', reason: `The provider reports refund ${f.id} of ${gbp(f.amount_pence)} succeeded, but ${gbp(refundedFor(rc.id, f.id))} of the ${gbp(rc.amount_pence)} received was already returned. It was not journalled and the tenant was not told again. Reconcile with the provider and decide recovery with Finance.`, orgId: res.org_id, subject: { type: 'lettings_resolution', id: rs.id } });
        event({ appId: res.application_id, orgId: res.org_id, actor: 'RentWatch', kind: 'refund', vis: 'staff', text: `Provider reported a second refund of ${gbp(f.amount_pence)} that would exceed the amount received. Not journalled; P0 case opened.` });
        return { state: 'quarantined', note: 'Refund would exceed the amount received: not journalled; P0 case opened.' };
      }
      db.run(`UPDATE lettings_refunds SET status = 'succeeded', confirmed_at = ? WHERE id = ?`, clock(), f.id);
      // A bank transfer leaves from the (sandbox) refund bank account, not the card processor's balance.
      journal('refund:' + f.id, 'holding_refunded', 'holding_deposit_liability', transfer ? 'refund_bank_transfer' : 'processor_clearing', f.amount_pence, f.id);
      db.run(`UPDATE lettings_resolutions SET status = 'completed', updated_at = ? WHERE id = ?`, clock(), rs.id);
      if (['resolution_due', 'refund_failed'].includes(res.status)) moveRes(res, 'refunded');
      event({ appId: res.application_id, orgId: res.org_id, actor: 'RentWatch', kind: 'refund', text: transfer ? `Holding deposit of ${gbp(f.amount_pence)} returned by bank transfer (confirmed on the bank statement, sandbox).` : `Holding deposit of ${gbp(f.amount_pence)} returned (provider confirmed, sandbox).` });
      notifyLead(res.application_id, 'Holding deposit returned (test mode)', `Your holding deposit of ${gbp(f.amount_pence)} has been returned (sandbox).`, 'lettings-refunded:' + f.id);
      return { state: 'applied' };
    }
    if (real.status === 'failed') {
      const was = f.status;
      db.run(`UPDATE lettings_refunds SET status = 'failed' WHERE id = ?`, f.id);
      snapshotContact(rs, res);
      if (was === 'succeeded') {
        // File 07: a reversal references the original entry; nothing is edited (D5).
        const orig = db.get('SELECT id FROM lettings_journal WHERE event_key = ?', 'refund:' + f.id);
        journal('refund-reversal:' + f.id, 'holding_refund_reversed', transfer ? 'refund_bank_transfer' : 'processor_clearing', 'holding_deposit_liability', f.amount_pence, f.id, orig?.id || null);
        db.run(`UPDATE lettings_resolutions SET status = 'failed', updated_at = ? WHERE id = ?`, clock(), rs.id);
        if (res.status === 'refunded') moveRes(res, 'refund_failed');
        event({ appId: res.application_id, orgId: res.org_id, actor: 'RentWatch', kind: 'refund', text: `The provider reports that the refund of ${gbp(f.amount_pence)} did not complete. Your holding deposit has not been returned yet; it is still owed and will be refunded by ${fD(rs.due_date)} (sandbox).` });
        notifyLead(res.application_id, 'Holding deposit refund did not complete (test mode)', `The refund of your holding deposit of ${gbp(f.amount_pence)} did not complete, so it has not been returned yet. It is still owed to you and we are arranging it (sandbox). You do not need to do anything.`, 'lettings-refund-reversed:' + f.id);
      } else if (rs.status === 'processing') db.run(`UPDATE lettings_resolutions SET status = 'failed', updated_at = ? WHERE id = ?`, clock(), rs.id);
      if (transfer && was !== 'succeeded') {
        event({ appId: res.application_id, orgId: res.org_id, actor: 'RentWatch', kind: 'refund', vis: 'tenant', text: `The bank transfer of ${gbp(f.amount_pence)} was returned by the bank, so your holding deposit has not been returned yet. It is still owed to you; we will contact you (sandbox).` });
        notifyLead(res.application_id, 'Holding deposit refund did not complete (test mode)', `The bank transfer of your holding deposit of ${gbp(f.amount_pence)} was returned, so it has not been returned yet. It is still owed to you and we will contact you (sandbox).`, 'lettings-transfer-returned:' + f.id);
      }
      const reason = transfer ? 'The bank transfer was returned (sandbox statement).' : was === 'succeeded' ? `The refund had been confirmed and then failed at the provider (sandbox). A reversal entry restores ${gbp(f.amount_pence)} owed; the applicant was told it was not returned.` : was === 'over_cap' ? 'A refund held over the cap later failed at the provider. Nothing was journalled for it; confirm with the provider.' : 'The refund failed (sandbox).';
      caseFor('lettings:refund-failed:' + f.id, { priority: soonDue(rs) ? 'P0' : 'P1', title: 'Holding deposit refund failed', reason: `${reason} Due by ${fD(rs.due_date)}. It is not shown as returned. Next (D-0007/D-0008): one replacement on the original payment, requested and approved by a different finance staff member; if that fails too, a verified bank transfer to the tenant's own UK account.`, orgId: res.org_id });
      return { state: 'applied' };
    }
    return { state: 'ignored', note: 'No change.' };
  }
  // Retrieves one pending or unknown attempt from the provider (by its reference, or by its key if the call timed out).
  function reconcileRefund(f) {
    const real = f.provider_ref ? sb.payments.retrieve(f.provider_ref) : sb.payments.findByKey(f.idem_key);
    if (!real) {
      if (f.status === 'unknown' && f.created_at < clock() - 3600e3) db.tx(() => unknownRefund(f, 'The provider still has no record of this refund after an hour.'));
      return null;
    }
    return db.tx(() => applyRefund(refundRow(f.id), real));
  }
  function reconcileRefunds() {
    return db.all(`SELECT * FROM lettings_refunds WHERE status IN ('pending','unknown') AND route = 'original_payment' ORDER BY created_at, rowid`).map(reconcileRefund).filter(Boolean);
  }
  function refundEvent(obj) {
    let f = db.get('SELECT * FROM lettings_refunds WHERE provider_ref = ?', obj.ref || '');
    if (f) return applyRefund(f, sb.payments.retrieve(f.provider_ref));
    // No attempt carries this reference. File 07 step 10: reconcile uncertain attempts by their own key first.
    reconcileRefunds();
    f = db.get('SELECT * FROM lettings_refunds WHERE provider_ref = ?', obj.ref || '');
    if (f) return { state: 'reconciled', note: `Matched uncertain refund attempt ${f.id} by its idempotency key; provider state retrieved and applied.` };
    // D1: a provider refund with no local attempt. Keep it as an exception; journal nothing; staff match it.
    const real = obj.ref ? sb.payments.retrieve(obj.ref) : null;
    const rc = db.get('SELECT * FROM lettings_receipts WHERE provider_txn = ?', real?.intent || obj.intent || '');
    const rs = rc && db.all('SELECT * FROM lettings_resolutions ORDER BY created_at DESC, rowid DESC').find(x => J(x.doc).receiptId === rc.id);
    const res = rs && resRow(rs.reservation_id);
    caseFor('lettings:refund-unmatched:' + (obj.ref || 'unknown'), { priority: soonDue(rs) ? 'P0' : 'P1', title: 'Provider refund with no matching record',
      reason: `The provider reports a refund ${obj.ref || '(no reference)'} of ${real ? gbp(real.amount) : 'an unknown amount'} (${real?.status || 'status unknown'}) that matches no RentWatch refund. Nothing was journalled. Match it to a refund record before any further refund.${rs ? ` Refund due by ${fD(rs.due_date)}.` : ''}`,
      orgId: res?.org_id || null, subject: rs ? { type: 'lettings_resolution', id: rs.id } : null });
    return { state: 'quarantined', note: 'No local refund matches this provider refund. Nothing journalled; case opened.' };
  }
  // The landlord may ask for a retention review on a lawful ground with written reasons; staff need two people.
  function proposeRetention(user, resolutionId, body) {
    const rs = db.get('SELECT * FROM lettings_resolutions WHERE id = ?', resolutionId); if (!rs) throw notFound();
    const res = resRow(rs.reservation_id); landlordApp(user, res.application_id);
    if (rs.status !== 'due') throw conflict('A retention review can be asked for only while the refund is due and not started.');
    const ground = str(body.ground, 40);
    if (R.NOT_RETENTION.includes(ground)) throw unprocessable('That is never a lawful reason to keep a holding deposit. The refund stands.');
    if (!R.RETENTION_GROUNDS.some(g => g[0] === ground)) throw unprocessable('Choose one of the limited lawful grounds, or refund the deposit.');
    const reasons = str(body.reasons, 2000);
    if (reasons.length < 40) throw unprocessable('Write the reasons the applicant will receive (at least 40 characters).');
    if (rs.due_date < today()) throw unprocessable('The refund deadline has passed; the deposit must be refunded.');
    return db.tx(() => {
      db.run(`UPDATE lettings_resolutions SET status = 'proposed', doc = ?, updated_at = ? WHERE id = ?`, JSON.stringify({ ...J(rs.doc), retention: { ground, reasons, evidence: str(body.evidence, 500), by: user.name, at: clock() } }), clock(), rs.id);
      caseFor('lettings:retention:' + rs.id, { priority: rs.due_date <= addDays(today(), 2) ? 'P0' : 'P1', title: 'Holding deposit retention review', reason: `Landlord asks to keep ${gbp(rs.amount_pence)} on ground "${ground}". Legal review and two people required before ${fD(rs.due_date)}; otherwise refund.`, orgId: res.org_id, subject: { type: 'lettings_resolution', id: rs.id } });
      event({ appId: res.application_id, orgId: res.org_id, actor: user.name, kind: 'resolution', text: 'The landlord asked for a review to keep the holding deposit. Nothing is kept unless two authorised reviewers approve it before the refund deadline; otherwise it is refunded.' });
      return { ok: true };
    });
  }
  // Second-person approval (ops two-person handler).
  function approveRetention(payload, { requestedBy, approvedBy }) {
    return db.tx(() => {
      const rs = db.get('SELECT * FROM lettings_resolutions WHERE id = ?', payload.resolutionId);
      if (!rs || rs.status !== 'proposed') throw conflict('This retention request is no longer open.');
      if (rs.due_date < today()) throw conflict('The refund deadline passed; the deposit must be refunded.');
      const res = resRow(rs.reservation_id);
      db.run(`UPDATE lettings_resolutions SET type = 'RETENTION', status = 'completed', doc = ?, updated_at = ? WHERE id = ?`, JSON.stringify({ ...J(rs.doc), approval: { requestedBy, approvedBy, at: clock() } }), clock(), rs.id);
      journal('retain:' + rs.id, 'holding_retained', 'holding_deposit_liability', 'landlord_payable', rs.amount_pence, rs.id);
      moveRes(res, 'retained');
      event({ appId: res.application_id, orgId: res.org_id, actor: 'RentWatch', kind: 'resolution', text: 'After legal review and approval by two people, the holding deposit is kept. The written reasons were sent to the applicant.' });
      notifyLead(res.application_id, 'Holding deposit decision (test mode)', `After a legal review the landlord is keeping the holding deposit. Reasons: ${J(rs.doc).retention.reasons}\n\nYou can challenge this through RentWatch support.`, 'lettings-retained:' + rs.id);
      return { retained: true };
    });
  }
  function rejectRetentionToRefund(staff, resolutionId) {
    const rs = db.get('SELECT * FROM lettings_resolutions WHERE id = ?', resolutionId); if (!rs) throw notFound();
    if (rs.status !== 'proposed') throw conflict('Not under review.');
    db.run(`UPDATE lettings_resolutions SET status = 'due', updated_at = ? WHERE id = ?`, clock(), rs.id);
    ops.audit(staff.id, 'lettings.retention.refused', rs.id);
    return { ok: true };
  }
  // L08/L20: credit the holding deposit to the first rent or the deposit, only after the agreement is signed and with the
  // tenant's recorded agreement. The original receipt is reused; no new money is invented.
  function creditConsent(user, resId, body) {
    const res = resRow(resId); if (!res) throw notFound();
    requireLead(user, res.application_id);
    const link = db.get('SELECT * FROM lettings_tenancy_links WHERE application_id = ?', res.application_id);
    if (!link || !['executed', 'commenced'].includes(link.stage)) throw unprocessable('The holding deposit can be credited only after the tenancy agreement is signed.');
    if (body.agree !== true) throw unprocessable('Confirm that you agree to the holding deposit counting towards this payment.');
    const kind = body.destination === 'rent' ? 'INITIAL_RENT' : body.destination === 'deposit' ? 'TENANCY_DEPOSIT' : null;
    if (!kind) throw bad('Choose the first rent or the deposit.');
    return db.tx(() => {
      const r2 = resRow(resId), open = openResolution(resId);
      const creditable = r2.status === 'received' || (r2.status === 'resolution_due' && open?.status === 'due' && open.trigger === 'agreement_entered');
      if (!creditable) throw conflict('The holding deposit is not available to credit.');
      const rc = db.get(`SELECT r.* FROM lettings_receipts r JOIN lettings_attempts a ON a.id = r.attempt_id WHERE a.scope_key = ? AND r.isolated = 0`, 'holding:' + res.id);
      const obl = db.get(`SELECT * FROM lettings_obligations WHERE tenancy_id = ? AND kind = ? ORDER BY term_rev DESC LIMIT 1`, link.tenancy_id, kind);
      if (!rc || !obl) throw conflict('Nothing to credit.');
      const amount = Math.min(rc.amount_pence, obl.amount_pence - allocated(obl.id));
      if (amount <= 0) throw conflict('That payment is already covered.');
      const consent = JSON.stringify({ by: user.name, at: clock(), terms: 'HD-CREDIT-SANDBOX-1', destination: kind });
      db.run('INSERT INTO lettings_allocations (id, receipt_id, obligation_id, pence, kind, consent, at) VALUES (?,?,?,?,?,?,?)', uid(), rc.id, obl.id, amount, 'credit', consent, clock());
      journal('credit:' + rc.id, 'holding_credited', 'holding_deposit_liability', kind === 'INITIAL_RENT' ? 'rent_receivable' : 'tenancy_deposit_liability', amount, rc.id);
      if (open) db.run(`UPDATE lettings_resolutions SET status = 'superseded', updated_at = ? WHERE id = ?`, clock(), open.id);
      if (r2.status === 'received') moveRes(r2, 'resolution_due');
      db.run(`INSERT INTO lettings_resolutions (id, reservation_id, type, amount_pence, status, trigger, trigger_date, due_date, rule_version, doc, created_at, updated_at) VALUES (?,?,?,?, 'completed', 'agreement_entered', ?,?,?,?,?,?)`,
        'rsl_' + uid(), res.id, kind === 'INITIAL_RENT' ? 'CREDIT_RENT' : 'CREDIT_DEPOSIT', amount, today(), R.refundDeadline(today()), R.RULE_VERSION, JSON.stringify({ receiptId: rc.id, consent: J(consent) }), clock(), clock());
      moveRes(resRow(resId), 'credited');
      if (kind === 'TENANCY_DEPOSIT') startProtectionClock(link.tenancy_id, today());
      event({ appId: res.application_id, tid: link.tenancy_id, orgId: res.org_id, actor: user.name, kind: 'credit', text: `With the tenant's written agreement, the holding deposit of ${gbp(amount)} counts towards the ${kind === 'INITIAL_RENT' ? 'first rent' : 'deposit'}. No new payment was created.` });
      return { ok: true, credited: amount };
    });
  }

  /* =====================================================================================================
     Phase D: verification checks, report, decision, challenge, draft tenancy
     ===================================================================================================== */
  const CATS = { lead: ['identity', 'right_to_rent', 'income', 'credit', 'rental_history'], joint: ['identity', 'right_to_rent', 'income', 'credit', 'rental_history'], adult_occupier: ['identity', 'right_to_rent'], guarantor: ['identity', 'income', 'credit'] };
  function createChecks(r) {
    for (const p of participantsOf(r.id)) {
      const s = sections(p);
      for (const cat of CATS[p.role]) {
        if (db.get(`SELECT id FROM lettings_checks WHERE participant_id = ? AND category = ? AND status != 'superseded'`, p.id, cat)) continue;
        const id = 'chk_' + uid();
        const noHistory = cat === 'rental_history' && s.history?.values?.hasPriorTenancy === 'no';
        const session = noHistory ? null : sb.verification.begin({ checkId: id, category: cat });
        db.run(`INSERT INTO lettings_checks (id, application_id, participant_id, category, status, session_ref, doc, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)`,
          id, r.id, p.id, cat, noHistory ? 'unavailable' : 'pending', session?.sessionRef || null, JSON.stringify({ role: p.role, method: cat === 'income' ? 'declared' : 'sandbox', note: noHistory ? 'No previous tenancy: not adverse.' : '' }), clock(), clock());
      }
    }
  }
  const checkRow = id => db.get('SELECT * FROM lettings_checks WHERE id = ?', String(id || ''));
  function setCheck(c, status, { reviewer = null, finding = null, note = '', facts = null, method = null }) {
    if (status !== c.status && !R.canMove('check', c.status, status)) throw conflict(`A check that is ${c.status} can't become ${status}.`);
    const d = { ...J(c.doc), note: note || J(c.doc).note, ...(method ? { method } : {}) };
    db.run('UPDATE lettings_checks SET status = ?, reviewer = COALESCE(?, reviewer), finding = ?, doc = ?, verified_at = ?, rev = rev + 1, updated_at = ? WHERE id = ?',
      status, reviewer, finding, JSON.stringify(d), status === 'verified' ? clock() : null, clock(), c.id);
    if (c.category === 'income' && facts) {
      db.run('UPDATE lettings_income_facts SET superseded_at = ? WHERE check_id = ? AND superseded_at IS NULL', clock(), c.id);
      for (const f of facts.slice(0, 6)) {
        const amount = Number(f.amount), period = str(f.period || 'annual', 12);
        if (!Number.isInteger(amount) || amount <= 0) throw bad('Enter verified amounts in pence.');
        const annual = R.annualise(amount, period);
        db.run(`INSERT INTO lettings_income_facts (id, check_id, application_id, participant_id, role, source_kind, gross_annual, net_annual, amount, period, dedupe_group, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          'inc_' + uid(), c.id, c.application_id, c.participant_id, J(c.doc).role, str(f.sourceKind || 'employment', 20), f.basis === 'net' ? null : annual, f.basis === 'net' ? annual : null, amount, period, str(f.dedupeGroup, 40) || null, status === 'verified' ? 'verified' : 'pending', clock());
      }
    }
    if (status === 'superseded' || status === 'disputed') db.run(`UPDATE lettings_income_facts SET status = ? WHERE check_id = ? AND superseded_at IS NULL`, status === 'disputed' ? 'disputed' : 'superseded', c.id);
    refreshReport(c.application_id, 'check');
  }
  // A verification specialist records a result from permitted evidence (manual fixture route; no uploads in this build).
  function staffReviewCheck(staff, checkId, body) {
    ops.requireStaff(staff, 'verification', 'reviewer', 'compliance');
    const c = checkRow(checkId); if (!c) throw notFound();
    const status = str(body.status, 20);
    if (!['verified', 'action_required', 'unavailable', 'not_applicable', 'pending'].includes(status)) throw bad('Choose a result.');
    const reason = str(body.reason, 500);
    if (!reason) throw bad('Give the reason and the evidence reviewed.');
    const finding = c.category === 'credit' ? (body.finding === 'material' ? 'material' : 'none') : null;
    return db.tx(() => {
      setCheck(c, status, { reviewer: staff.id, finding, note: reason, facts: c.category === 'income' ? body.facts : null, method: 'reviewer' });
      ops.audit(staff.id, 'lettings.check.review', c.id, `${c.category} → ${status}`);
      event({ appId: c.application_id, actor: 'Verification team', kind: 'check', text: `${c.category.replace('_', ' ')} check: ${R.CHECK_STATUS[status][0].toLowerCase()}.`, vis: 'landlord' });
      return { ok: true };
    });
  }
  // The landlord conducts the prescribed Right to Rent check; a time-limited permission is recorded as verified, the same
  // as an unlimited one. The route and expiry go to the restricted compliance follow-up, never into the report.
  function landlordRecordRtr(user, checkId, body) {
    const c = checkRow(checkId); if (!c || c.category !== 'right_to_rent') throw notFound();
    landlordApp(user, c.application_id);
    const result = str(body.result, 20);
    if (!['verified', 'action_required'].includes(result)) throw bad('Record the result of the prescribed check.');
    const checkedOn = str(body.checkedOn, 10);
    if (!isISODate(checkedOn) || checkedOn > today()) throw bad('Enter the date you made the check.');
    if (body.prescribed !== true) throw bad('Confirm you used a prescribed method.');
    return db.tx(() => {
      setCheck(c, result, { reviewer: 'landlord:' + user.id, note: `Prescribed check recorded by the landlord on ${fD(checkedOn)}.`, method: 'landlord_prescribed' });
      if (full && body.followUpDate && isISODate(body.followUpDate)) caseFor('lettings:rtr-follow:' + c.id, { priority: 'P3', title: 'Right to rent follow-up date (restricted)', reason: `Follow-up check due ${fD(body.followUpDate)}. Restricted to compliance; not part of any suitability assessment.`, orgId: user.org_id });
      event({ appId: c.application_id, actor: user.name, kind: 'check', text: 'Right to rent check recorded.', vis: 'landlord' });
      return { ok: true };
    });
  }
  // Sandbox verification provider: the result arrives as a signed event and is retrieved, never taken from a redirect.
  function simulateCheck(user, checkId, outcome, facts) {
    const c = checkRow(checkId); if (!c || !c.session_ref) throw notFound();
    if (user) landlordApp(user, c.application_id);
    return deliver(sb.verification.simulate(c.session_ref, outcome, facts));
  }
  function verificationEvent(obj) {
    const c = db.get('SELECT * FROM lettings_checks WHERE session_ref = ?', obj.ref || '');
    if (!c) return;
    const v = sb.verification.retrieve(c.session_ref);
    if (!v || v.checkId !== c.id || v.status === c.status) return; // duplicates and replays change nothing
    if (!R.canMove('check', c.status, v.status)) return;
    setCheck(c, v.status, { reviewer: 'sandbox', finding: c.category === 'credit' ? (v.facts?.material ? 'material' : 'none') : null, note: `Sandbox provider: ${v.outcome}.`, facts: c.category === 'income' && v.facts?.income ? v.facts.income : null, method: 'sandbox_provider' });
  }
  // A participant disputes a finding about themselves: it stops counting as confirmed and the report is rebuilt.
  function disputeCheck(user, checkId, body) {
    const c = checkRow(checkId); if (!c) throw notFound();
    const p = participantOf(user, c.application_id);
    if (p.id !== c.participant_id) throw notFound();
    const reason = str(body.reason, 1000);
    if (reason.length < 10) throw bad('Say what is wrong.');
    return db.tx(() => {
      setCheck(c, 'disputed', { note: 'Disputed by the applicant: ' + reason });
      caseFor('lettings:dispute:' + c.id, { priority: 'P2', title: 'Applicant disputes a check', reason: `A ${c.category.replace('_', ' ')} finding is disputed. Restrict it, ask for correction evidence and assign an independent reviewer. The holding deposit clock is not affected.` });
      event({ appId: c.application_id, actor: user.name, kind: 'dispute', text: 'A finding was disputed. It is not treated as confirmed while it is reviewed.' });
      return { ok: true };
    });
  }

  // L13: rebuilds the report whenever evidence changes; the earlier version is kept and marked superseded, which makes any
  // decision or advice based on it stale.
  function refreshReport(appId, why) {
    if (!full) return null; // applications mode has no checks and no report
    const r = appRow(appId);
    if (!['submitted', 'reviewing', 'info_required', 'conditional', 'declined', 'approved'].includes(r.status)) return null;
    const checks = db.all(`SELECT * FROM lettings_checks WHERE application_id = ? AND status != 'superseded'`, appId).map(c => ({ id: c.id, participantId: c.participant_id, role: J(c.doc).role, category: c.category, status: c.status, finding: c.finding }));
    const facts = db.all(`SELECT * FROM lettings_income_facts WHERE application_id = ? AND superseded_at IS NULL`, appId).map(f => ({ id: f.id, role: f.role, status: f.status, grossAnnual: f.gross_annual, netAnnual: f.net_annual, dedupeGroup: f.dedupe_group }));
    const content = R.buildReport({ application: { rent: r.rent }, checks, facts, policyId: J(r.doc).policyId });
    const hash = hashOf({ content, checks, facts });
    const cur = r.current_report_id && db.get('SELECT * FROM lettings_reports WHERE id = ?', r.current_report_id);
    if (cur && cur.hash === hash) return cur;
    const version = (db.get('SELECT MAX(version) AS v FROM lettings_reports WHERE application_id = ?', appId).v || 0) + 1, id = 'rpt_' + uid();
    db.run('INSERT INTO lettings_reports (id, application_id, version, policy_id, hash, content, completeness, created_at) VALUES (?,?,?,?,?,?,?,?)', id, appId, version, content.policyVersion, hash, JSON.stringify(content), content.completeness, clock());
    if (cur) { db.run('UPDATE lettings_reports SET superseded_at = ? WHERE id = ?', clock(), cur.id); db.run(`UPDATE lettings_ai SET state = 'superseded' WHERE report_id = ?`, cur.id); }
    const to = r.status === 'submitted' ? 'reviewing' : r.status === 'info_required' && why === 'check' ? 'reviewing' : r.status;
    moveApp(appRow(appId), to, { sets: { current_report_id: id } });
    event({ appId, orgId: r.org_id, actor: 'RentWatch', kind: 'report', text: `Assessment report version ${version} prepared (${content.completeness === 'COMPLETE' ? 'complete' : 'some evidence outstanding'}).${cur ? ' The earlier version is kept and any decision on it needs review.' : ''}`, vis: 'landlord' });
    return db.get('SELECT * FROM lettings_reports WHERE id = ?', id);
  }

  // L15: only the authorised human landlord decides, on the current report and revision, with genuine reasons.
  function decide(user, appId, body, ifMatch) {
    if (!user || user.role !== 'owner' || user.service) throw new HttpError(403, 'Only the landlord or their authorised reviewer can decide.');
    if (!full) return decideApplication(user, appId, body, ifMatch);
    const r = landlordApp(user, appId);
    const rev = ifMatch ?? body.rev;
    if (rev === undefined || rev === null || rev === '') throw new HttpError(428, 'Send the application revision you reviewed (If-Match).');
    if (Number(rev) !== r.rev) throw stale(`The application changed since you reviewed it (now revision ${r.rev}). Reload the current report.`);
    if (!['reviewing', 'info_required', 'conditional'].includes(r.status)) throw conflict('This application is not waiting for a decision.');
    if (!body.reportId || body.reportId !== r.current_report_id) throw stale('That report is out of date. Review the current report before deciding.');
    const outcome = str(body.outcome, 30);
    if (!R.DECISION_OUTCOMES.some(o => o[0] === outcome)) throw bad('Choose a decision.');
    const codes = (Array.isArray(body.reasonCodes) ? body.reasonCodes : []).map(c => str(c, 60));
    if (!codes.length || codes.some(c => !R.REASON_CODES.some(x => x[0] === c))) throw unprocessable('Choose at least one reason from the list.');
    const explanation = str(body.explanation, 2000), alternatives = str(body.consideredAlternatives, 1000);
    if (explanation.length < 20) throw unprocessable('Explain the decision in your own words (at least 20 characters). The applicant will see it.');
    if (R.PROHIBITED_TERMS.test(explanation + ' ' + alternatives)) throw unprocessable('The explanation mentions a protected characteristic or an unlawful criterion. Decisions must rest on relevant, verified evidence.');
    const report = J(db.get('SELECT content FROM lettings_reports WHERE id = ?', r.current_report_id).content);
    const approving = outcome === 'APPROVE' || outcome === 'APPROVE_WITH_CONDITION';
    const negative = ['AFFORDABILITY_NOT_MET_AFTER_ALTERNATIVES', 'VERIFIED_MATERIAL_FINDING', 'RIGHT_TO_RENT_NOT_ESTABLISHED'];
    if (approving && codes.some(c => negative.includes(c))) throw unprocessable('Those reasons contradict an approval.');
    if (approving && R.approvalBlockers(report).length) throw unprocessable(R.approvalBlockers(report)[0]);
    if (outcome === 'APPROVE_WITH_CONDITION' && str(body.condition, 500).length < 10) throw unprocessable('State the lawful condition.');
    if (outcome === 'DECLINE') {
      if (!codes.some(c => negative.includes(c))) throw unprocessable('A decline needs a verified reason, after alternatives were considered.');
      if (alternatives.length < 10) throw unprocessable('Record the alternatives you considered before declining.');
      if (codes.includes('AFFORDABILITY_NOT_MET_AFTER_ALTERNATIVES') && report.affordability !== 'BELOW_THRESHOLD') throw unprocessable('Missing income evidence is not a reason to decline. Request the evidence instead.');
      if (codes.includes('VERIFIED_MATERIAL_FINDING') && report.credit !== 'MATERIAL_FINDINGS') throw unprocessable('There is no verified material finding in the current report.');
    }
    if (approving && !r.property_id) throw unprocessable('Link the property for the tenancy before approving.');
    return db.tx(() => {
      const id = 'dec_' + uid();
      db.run(`UPDATE lettings_decisions SET superseded_by = ? WHERE application_id = ? AND superseded_by IS NULL`, id, appId);
      db.run(`INSERT INTO lettings_decisions (id, application_id, report_id, app_rev, actor_user_id, actor_name, outcome, doc, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
        id, appId, r.current_report_id, r.rev, user.id, user.name, outcome, JSON.stringify({ reasonCodes: codes, explanation, evidenceRefs: (body.evidenceRefs || []).slice(0, 20).map(x => str(x, 60)), consideredAlternatives: alternatives, overrideReason: str(body.overrideReason, 500) || null, condition: str(body.condition, 500) || null }), clock());
      const to = { APPROVE: 'approved', APPROVE_WITH_CONDITION: 'conditional', REQUEST_INFO: 'info_required', REFER: 'reviewing', DECLINE: 'declined' }[outcome];
      const next = moveApp(r, to);
      const label = R.DECISION_OUTCOMES.find(o => o[0] === outcome)[1];
      event({ appId, orgId: r.org_id, actor: user.name, kind: 'decision', text: `Decision: ${label}. ${explanation}` });
      if (outcome === 'REFER') caseFor('lettings:refer:' + appId, { priority: 'P2', title: 'Application referred for specialist review', reason: 'The landlord referred the application. Review the minimum report and evidence; do not decide for the landlord.', orgId: r.org_id });
      notifyLead(appId, 'Update on your application (test mode)', outcome === 'DECLINE' ? 'The landlord has made a decision on your application. Open RentWatch to read the reasons. You can correct information or challenge the decision there; any holding deposit is handled separately.' : 'There is an update on your application. Open RentWatch to see it.', `lettings-decision:${id}`);
      let draft = null;
      if (outcome === 'APPROVE') draft = createDraftTenancy(next, id, user);
      if (outcome === 'DECLINE') { const res = db.get('SELECT * FROM lettings_reservations WHERE application_id = ?', appId); if (res) settleOnEnd(res, 'landlord_declined', user.name); }
      return { decisionId: id, applicationRevision: appRow(appId).rev, draftTenancy: draft ? { status: 'CREATED', tenancyId: draft } : null };
    });
  }
  // Applications mode (batch 2): the landlord approves, asks for more information or declines, on the revision they
  // reviewed, with reasons from the list and their own explanation, which the applicant sees. No report, no property link,
  // no draft tenancy, no holding deposit: after an approval the next steps happen outside RentWatch.
  function decideApplication(user, appId, body, ifMatch) {
    const r = landlordApp(user, appId);
    const rev = ifMatch ?? body.rev;
    if (rev === undefined || rev === null || rev === '') throw new HttpError(428, 'Send the application revision you reviewed (If-Match).');
    if (Number(rev) !== r.rev) throw stale(`The application changed since you reviewed it (now revision ${r.rev}). Reload it before deciding.`);
    if (r.status !== 'reviewing') throw conflict('This application is not waiting for a decision.');
    const outcome = str(body.outcome, 30);
    if (!R.APPLICATION_OUTCOMES.some(o => o[0] === outcome)) throw bad('Choose approve, request more information or decline.');
    const codes = [...new Set((Array.isArray(body.reasonCodes) ? body.reasonCodes : []).map(c => str(c, 60)))];
    if (!codes.length) throw unprocessable('Choose at least one reason from the list.');
    if (codes.some(c => R.APPLICATION_REASONS.find(x => x[0] === c)?.[2] !== outcome)) throw unprocessable('Choose reasons that match your decision.');
    const explanation = str(body.explanation, 2000), alternatives = str(body.consideredAlternatives, 1000);
    if (explanation.length < 20) throw unprocessable('Explain the decision in your own words (at least 20 characters). The applicant will see it.');
    // Protected-criteria refusal: a decision may not rest on, or mention, a protected characteristic or an unlawful criterion.
    if (R.PROHIBITED_TERMS.test(explanation + ' ' + alternatives)) throw unprocessable('The explanation mentions a protected characteristic or an unlawful criterion. Decisions must rest on relevant information about the tenancy, never on who someone is.');
    if (outcome === 'DECLINE' && alternatives.length < 10) throw unprocessable('Record the alternatives you considered before declining.');
    return db.tx(() => {
      const id = 'dec_' + uid();
      db.run(`UPDATE lettings_decisions SET superseded_by = ? WHERE application_id = ? AND superseded_by IS NULL`, id, appId);
      db.run(`INSERT INTO lettings_decisions (id, application_id, report_id, app_rev, actor_user_id, actor_name, outcome, doc, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
        id, appId, '', r.rev, user.id, user.name, outcome, JSON.stringify({ mode, reasonCodes: codes, explanation, consideredAlternatives: alternatives, condition: null }), clock());
      moveApp(r, { APPROVE: 'approved', REQUEST_INFO: 'info_required', DECLINE: 'declined' }[outcome]);
      const label = R.APPLICATION_OUTCOMES.find(o => o[0] === outcome)[1];
      event({ appId, orgId: r.org_id, actor: user.name, kind: 'decision', text: `Decision: ${label}. ${explanation}` });
      if (outcome === 'APPROVE') event({ appId, orgId: r.org_id, actor: 'RentWatch', kind: 'next_steps', text: 'Next steps happen outside RentWatch. ' + R.NEXT_STEPS_APPLICANT });
      const text = outcome === 'APPROVE' ? `The landlord has approved your application for "${J(r.doc).title}".\n\n${R.NEXT_STEPS_APPLICANT}`
        : outcome === 'DECLINE' ? 'The landlord has made a decision on your application. Open RentWatch to read the reasons. If you think it is wrong, you can ask for an independent review there.'
        : 'The landlord has asked for more information. Open RentWatch to see what is needed, update your answers and submit again.';
      for (const p of participantsOf(appId).filter(x => x.status === 'active' && ['lead', 'joint'].includes(x.role))) notify(userOf(p.user_id)?.email, 'Update on your application', text, `lettings-decision:${id}:${p.id}`, r.org_id);
      return { decisionId: id, applicationRevision: appRow(appId).rev, outcome, nextSteps: outcome === 'APPROVE' ? 'outside_rentwatch' : null };
    });
  }
  function resolveCondition(user, appId, body) {
    const r = landlordApp(user, appId);
    if (r.status !== 'conditional') throw conflict('No condition is outstanding.');
    if (str(body.note, 500).length < 10) throw bad('Record how the condition was met.');
    return db.tx(() => {
      const next = moveApp(r, 'approved', { rev: body.rev });
      const d = db.get('SELECT id FROM lettings_decisions WHERE application_id = ? AND superseded_by IS NULL', appId);
      event({ appId, orgId: r.org_id, actor: user.name, kind: 'decision', text: 'Condition met: ' + str(body.note, 500) });
      return { ok: true, tenancyId: createDraftTenancy(next, d.id, user) };
    });
  }
  // L16: a participant challenges a decision; an independent staff reviewer (not someone who reviewed this application's
  // checks) decides whether it is upheld. Upheld reopens review with a fresh report.
  function challenge(user, appId, body) {
    const p = participantOf(user, appId);
    const d = db.get('SELECT * FROM lettings_decisions WHERE id = ? AND application_id = ?', str(body.decisionId, 40), appId);
    if (!d || d.superseded_by) throw unprocessable('Challenge the current decision.');
    const text = str(body.text, 2000);
    if (text.length < 20) throw bad('Explain what you think is wrong (at least 20 characters).');
    if (db.get(`SELECT id FROM lettings_challenges WHERE decision_id = ? AND status IN ('open','in_review')`, d.id)) throw conflict('A challenge to this decision is already open.');
    return db.tx(() => {
      const id = 'chl_' + uid();
      const c = caseFor('lettings:challenge:' + id, { priority: 'P2', title: 'Applicant challenges a lettings decision', reason: full ? 'Independent review needed. The reviewer must not have reviewed checks on this application. The holding deposit deadline is unaffected.' : 'Independent review needed of a landlord decision on an application (viewings and applications only: no money or checks involved). Read the decision, its reasons and the timeline; do not decide for the landlord.', subject: { type: 'lettings_challenge', id } });
      db.run(`INSERT INTO lettings_challenges (id, application_id, participant_id, decision_id, status, doc, case_id, created_at) VALUES (?,?,?,?, 'open', ?,?,?)`, id, appId, p.id, d.id, JSON.stringify({ text, disputedFacts: (body.disputedFacts || []).slice(0, 10).map(x => str(x, 60)) }), c.id, clock());
      event({ appId, actor: user.name, kind: 'challenge', text: 'The decision was challenged. An independent reviewer will look at it.' });
      return { ok: true, id };
    });
  }
  function reviewChallenge(staff, id, body) {
    ops.requireStaff(staff, 'reviewer', 'compliance');
    const ch = db.get('SELECT * FROM lettings_challenges WHERE id = ?', id); if (!ch) throw notFound();
    if (!['open', 'in_review'].includes(ch.status)) throw conflict('This challenge is closed.');
    if (db.get('SELECT id FROM lettings_checks WHERE application_id = ? AND reviewer = ?', ch.application_id, staff.id)) throw new HttpError(403, 'You reviewed checks on this application. An independent reviewer must decide the challenge.');
    const outcome = body.outcome === 'upheld' ? 'upheld' : body.outcome === 'not_upheld' ? 'not_upheld' : null;
    if (!outcome) throw bad('Choose upheld or not upheld.');
    const note = str(body.note, 1000);
    if (note.length < 20) throw bad('Explain the outcome for the applicant.');
    return db.tx(() => {
      db.run('UPDATE lettings_challenges SET status = ?, reviewer = ?, outcome_at = ?, doc = ? WHERE id = ?', outcome, staff.id, clock(), JSON.stringify({ ...J(ch.doc), note }), ch.id);
      const r = appRow(ch.application_id);
      if (outcome === 'upheld') {
        db.run('UPDATE lettings_decisions SET superseded_by = ? WHERE id = ? AND superseded_by IS NULL', 'challenge:' + ch.id, ch.decision_id);
        if (r.status !== 'tenancy_linked') moveApp(r, 'reviewing');
        refreshReport(r.id, 'challenge');
      }
      ops.audit(staff.id, 'lettings.challenge.' + outcome, ch.id);
      event({ appId: r.id, orgId: r.org_id, actor: 'Independent reviewer', kind: 'challenge', text: `Challenge ${outcome === 'upheld' ? 'upheld: the landlord must review the application again on the current report' : 'not upheld'}. ${note}` });
      notifyLead(r.id, subj('Your challenge has been reviewed (test mode)'), 'An independent reviewer has looked at your challenge. Open RentWatch to read the outcome.', 'lettings-challenge:' + ch.id);
      return { ok: true, outcome };
    });
  }

  // L17: one draft tenancy per application, through the existing tenancy model. The link row is written first, so a
  // concurrent or repeated approval finds it and creates nothing.
  function createDraftTenancy(r, decisionId, user) {
    const existing = db.get('SELECT tenancy_id FROM lettings_tenancy_links WHERE application_id = ?', r.id);
    if (existing) return existing.tenancy_id;
    const p = db.get('SELECT * FROM properties WHERE id = ? AND org_id = ?', r.property_id, r.org_id);
    if (!p) throw unprocessable('Link the property for the tenancy first.');
    const prop = J(p.doc), d = J(r.doc), lead = leadOf(r.id), leadUser = userOf(lead.user_id);
    const doc = newTenancyDoc({ orgId: r.org_id, actorName: user.name, propertyId: p.id });
    const depositCap = R.depositCapPence(r.rent);
    const deposit = Math.min(d.depositAdvertised || 0, depositCap ?? 0);
    const start = d.intendedStart && d.intendedStart > today() ? d.intendedStart : addDays(today(), 14);
    try { db.run(`INSERT INTO lettings_tenancy_links (application_id, tenancy_id, decision_id, org_id, stage, terms_version, doc, created_at, updated_at) VALUES (?,?,?,?, 'draft', 1, ?,?,?)`, r.id, doc.id, decisionId, r.org_id, '{}', clock(), clock()); }
    catch (e) { if (/UNIQUE/.test(e.message)) return db.get('SELECT tenancy_id FROM lettings_tenancy_links WHERE application_id = ?', r.id).tenancy_id; throw e; }
    Object.assign(doc, { unit: r.unit || '', address: homeAddress(r.unit, prop.address), postcode: prop.postcode, authority: prop.authority || '', licensing: prop.licensing || 'none', rent: r.rent, start, deposit,
      lettings: { applicationId: r.id }, tenant: { ...doc.tenant, name: lead.name, email: leadUser?.email || '' } });
    repo.create(doc);
    repo.audit({ orgId: r.org_id, tid: doc.id, actor: user.name, text: 'Draft tenancy created from an approved Lettings application (test mode). It is completed and started from Lettings.' });
    const parties = participantsOf(r.id).filter(x => ['lead', 'joint'].includes(x.role)).map(x => ({ participantId: x.id, userId: x.user_id, name: x.name, role: x.role }));
    writeTerms(doc.id, 1, { legalClass: 'assured_periodic', rentPence: r.rent, frequency: 'monthly', startDate: start, depositPence: deposit, parties, address: doc.address, landlord: db.get('SELECT name FROM orgs WHERE id = ?', r.org_id).name, template: R.TEMPLATES.agreement.id });
    for (const [item, , stage] of R.DOC_ITEMS) {
      const applicability = item === 'licence' ? (prop.licensing && prop.licensing !== 'none' ? 'REQUIRED' : 'NOT_REQUIRED') : item === 'gas' ? 'UNKNOWN' : item === 'deposit' ? (deposit > 0 ? 'REQUIRED' : 'NOT_REQUIRED') : 'REQUIRED';
      db.run(`INSERT INTO lettings_doc_items (id, tenancy_id, item, applicability, status, version, doc, updated_at) VALUES (?,?,?,?, 'missing', 0, ?, ?)`, 'doc_' + uid(), doc.id, item, applicability, JSON.stringify({ stage, history: [] }), clock());
    }
    moveApp(appRow(r.id), 'tenancy_linked');
    event({ appId: r.id, tid: doc.id, orgId: r.org_id, actor: 'RentWatch', kind: 'tenancy', text: `Draft tenancy prepared for ${doc.address}: ${gbp(r.rent)} a month from ${fD(start)}. Nothing is binding until the agreement is signed.` });
    return doc.id;
  }
  function writeTerms(tid, version, terms) {
    const hash = hashOf({ tid, version, terms });
    db.run('INSERT INTO lettings_terms (id, tenancy_id, version, hash, doc, created_at) VALUES (?,?,?,?,?,?)', 'trm_' + uid(), tid, version, hash, JSON.stringify(terms), clock());
    return hash;
  }
  const termsOf = (tid, version) => { const t = version ? db.get('SELECT * FROM lettings_terms WHERE tenancy_id = ? AND version = ?', tid, version) : db.get('SELECT * FROM lettings_terms WHERE tenancy_id = ? ORDER BY version DESC LIMIT 1', tid); return t ? { ...J(t.doc), version: t.version, hash: t.hash } : null; };

  /* =====================================================================================================
     Phase E: advisory AI (disabled by default, stub only)
     ===================================================================================================== */
  function generateAdvice(user, appId, body = {}) {
    const r = landlordApp(user, appId);
    if (!ops.isOn('lettings_ai_advice')) throw new HttpError(403, 'Advisory interpretation is switched off. The deterministic report is complete without it.');
    if (!r.current_report_id) throw conflict('There is no report yet.');
    const rep = db.get('SELECT * FROM lettings_reports WHERE id = ?', r.current_report_id);
    const projection = R.aiProjection({ id: rep.id, version: rep.version, content: J(rep.content), createdDate: isoFromMs(rep.created_at) });
    if (R.hasForbiddenKey(projection)) throw new Error('Projection contains a forbidden field.');
    const inputHash = hashOf(projection), scenario = demo ? str(body.scenario, 20) || 'valid' : 'valid';
    const prior = db.get(`SELECT * FROM lettings_ai WHERE report_id = ? AND prompt_version = ? AND model_version = ? AND input_hash = ?`, rep.id, R.AI_PROMPT_VERSION, sb.MODEL_VERSION, inputHash);
    if (prior && !body.scenario) return adviceView(prior);
    let raw = null, out = null, validation = { ok: false, errors: [] }, state = 'invalid';
    // At most one safe retry, then the deterministic report alone.
    for (let attempt = 0; attempt < 2 && !validation.ok; attempt++) {
      try { raw = sb.advise(projection, attempt === 0 ? scenario : (scenario === 'valid' ? 'valid' : scenario)); out = JSON.parse(raw); validation = R.validateAdvice(out, projection); }
      catch (e) { validation = { ok: false, errors: [e instanceof ProviderTimeout ? 'The model did not answer.' : 'Output was not valid JSON.'] }; state = e instanceof ProviderTimeout ? 'unavailable' : 'invalid'; }
    }
    if (validation.ok) state = 'generated';
    db.tx(() => {
      db.run(`DELETE FROM lettings_ai WHERE report_id = ? AND prompt_version = ? AND model_version = ? AND input_hash = ?`, rep.id, R.AI_PROMPT_VERSION, sb.MODEL_VERSION, inputHash);
      db.run(`INSERT INTO lettings_ai (id, report_id, input_hash, prompt_version, model_version, output, validation, state, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
        'ai_' + uid(), rep.id, inputHash, R.AI_PROMPT_VERSION, sb.MODEL_VERSION, validation.ok ? JSON.stringify(out) : null, JSON.stringify(validation), state, clock());
      if (!validation.ok) caseFor('lettings:ai:' + rep.id, { priority: 'P3', title: 'Advisory output failed validation', reason: `Hidden from the landlord: ${validation.errors.slice(0, 3).join(' ')} The deterministic report stands; human review continues.` });
    });
    return adviceView(db.get(`SELECT * FROM lettings_ai WHERE report_id = ? AND input_hash = ? AND prompt_version = ? AND model_version = ?`, rep.id, inputHash, R.AI_PROMPT_VERSION, sb.MODEL_VERSION));
  }
  // Invalid output is never shown.
  const adviceView = a => (a.state === 'generated' ? { state: 'generated', advice: J(a.output), promptVersion: a.prompt_version, modelVersion: a.model_version, advisory: true }
    : { state: a.state, advice: null, message: 'Advisory interpretation is unavailable for this report. Use the deterministic report; a person decides either way.' });

  /* =====================================================================================================
     Phase F: terms, documents, signatures, move-in money, deposit protection, handover, activation
     ===================================================================================================== */
  const linkRow = tid => db.get('SELECT * FROM lettings_tenancy_links WHERE tenancy_id = ?', String(tid || ''));
  function landlordLink(user, tid) { const l = linkRow(tid); if (!l || user?.role !== 'owner' || l.org_id !== user.org_id) throw notFound(); return l; }
  function participantLink(user, tid) { const l = linkRow(tid); if (!l) throw notFound(); return { link: l, p: participantOf(user, l.application_id) }; }
  function moveLink(l, to, { rev, sets = {} } = {}) {
    if (rev !== undefined && Number(rev) !== l.rev) throw stale();
    if (to !== l.stage && !R.canMove('tenancy', l.stage, to)) throw conflict(`The tenancy is ${l.stage} and can't become ${to}.`);
    const cols = Object.keys(sets);
    const res = db.run(`UPDATE lettings_tenancy_links SET stage = ?, ${cols.map(c => c + ' = ?, ').join('')}rev = rev + 1, updated_at = ? WHERE tenancy_id = ? AND rev = ?`, to, ...cols.map(c => sets[c]), clock(), l.tenancy_id, l.rev);
    if (!Number(res.changes)) throw stale();
    return linkRow(l.tenancy_id);
  }
  // Editing terms makes a new version; an unsigned envelope on the old version is voided. Once anyone has signed, the
  // change goes to legal review instead.
  function updateTerms(user, tid, body) {
    const l = landlordLink(user, tid);
    if (!['draft', 'issued'].includes(l.stage)) throw conflict('Terms can be changed only before the agreement is signed.');
    const cur = termsOf(tid), next = { ...cur };
    delete next.version; delete next.hash;
    if (body.startDate !== undefined) { const s = str(body.startDate, 10); if (!isISODate(s) || s < today()) throw bad('Choose a start date from today.'); next.startDate = s; }
    if (body.depositPence !== undefined) {
      const dep = Number(body.depositPence), cap = R.depositCapPence(cur.rentPence);
      if (!Number.isInteger(dep) || dep < 0) throw bad('Enter the deposit in pence.');
      if (cap === null) throw unprocessable('Annual rent of £100,000 or more is outside the pilot: refer to a specialist.');
      if (dep > cap) throw unprocessable(`The deposit can be at most ${gbp(cap)} (${R.depositWeeks(cur.rentPence)} weeks' rent).`);
      next.depositPence = dep;
    }
    const open = db.get(`SELECT * FROM lettings_envelopes WHERE tenancy_id = ? AND status IN ('draft','sent','partially_signed')`, tid);
    if (open && sb.signatures.retrieve(open.provider_ref).signers.some(s => s.signed_at)) {
      // Opened outside the change's transaction so the case survives the refusal.
      caseFor('lettings:terms-after-sign:' + tid, { priority: 'P1', title: 'Terms change after someone signed', reason: 'Someone has already signed the current envelope. Legal review before changing or voiding it.', tenancyId: tid, orgId: l.org_id });
      throw conflict('Someone has already signed. A legal reviewer must handle this change.');
    }
    return db.tx(() => {
      if (open) {
        sb.signatures.void(open.provider_ref);
        db.run(`UPDATE lettings_envelopes SET status = 'voided', updated_at = ? WHERE id = ?`, clock(), open.id);
      }
      const v = l.terms_version + 1;
      writeTerms(tid, v, next);
      const nl = moveLink(l, 'draft', { rev: body.rev, sets: { terms_version: v } });
      void nl;
      if (next.depositPence !== cur.depositPence) db.run(`UPDATE lettings_doc_items SET applicability = ? WHERE tenancy_id = ? AND item = 'deposit'`, next.depositPence > 0 ? 'REQUIRED' : 'NOT_REQUIRED', tid);
      event({ appId: l.application_id, tid, orgId: l.org_id, actor: user.name, kind: 'terms', text: `Terms version ${v} prepared.${open ? ' The unsigned agreement on the earlier version was withdrawn.' : ''}` });
      return { ok: true, version: v };
    });
  }
  // L18: the landlord records each document: applicable or not (with a reason), reference, dates and delivery.
  function recordDocItem(user, tid, item, body) {
    const l = landlordLink(user, tid);
    const def = R.DOC_ITEMS.find(x => x[0] === item); if (!def) throw notFound();
    const row = db.get('SELECT * FROM lettings_doc_items WHERE tenancy_id = ? AND item = ?', tid, item);
    const applicability = body.applicability ? str(body.applicability, 15) : row.applicability;
    if (!['REQUIRED', 'NOT_REQUIRED', 'UNKNOWN'].includes(applicability)) throw bad('Say whether this applies.');
    const d = J(row.doc);
    if (applicability === 'NOT_REQUIRED' && !str(body.reason || d.reason, 300)) throw bad('Say why it does not apply.');
    const ref = str(body.ref ?? d.ref, 80), delivered = str(body.deliveredOn ?? d.deliveredOn, 10), validUntil = str(body.validUntil ?? d.validUntil, 10);
    if (delivered && (!isISODate(delivered) || delivered > today())) throw bad('Enter the date it was given to the tenant (not in the future).');
    if (validUntil && !isISODate(validUntil)) throw bad('Enter a valid expiry date.');
    if (delivered && !ref) throw bad('Give the document reference before recording delivery.');
    const status = applicability !== 'REQUIRED' ? 'recorded' : delivered ? 'delivered' : ref ? 'recorded' : 'missing';
    db.run('UPDATE lettings_doc_items SET applicability = ?, status = ?, version = version + 1, doc = ?, updated_at = ? WHERE id = ?', applicability, status,
      JSON.stringify({ ...d, reason: str(body.reason ?? d.reason, 300), ref, deliveredOn: delivered, validUntil, channel: str(body.channel || d.channel || 'email', 20), ackAt: delivered === d.deliveredOn ? d.ackAt || null : null, history: [...(d.history || []), { at: clock(), by: user.name, status, ref, delivered }].slice(-20) }), clock(), row.id);
    event({ appId: l.application_id, tid, orgId: l.org_id, actor: user.name, kind: 'document', text: `${def[1]}: ${applicability === 'NOT_REQUIRED' ? 'does not apply' : status === 'delivered' ? 'given to the tenant on ' + fD(delivered) : status}.` });
    return { ok: true, status };
  }
  function ackDocItem(user, tid, item) {
    const { link } = participantLink(user, tid);
    const row = db.get('SELECT * FROM lettings_doc_items WHERE tenancy_id = ? AND item = ?', tid, item); if (!row) throw notFound();
    if (row.status !== 'delivered') throw conflict('This document has not been given to you yet.');
    const d = J(row.doc);
    db.run(`UPDATE lettings_doc_items SET status = 'acknowledged', doc = ?, updated_at = ? WHERE id = ?`, JSON.stringify({ ...d, ackAt: clock(), ackBy: user.name }), clock(), row.id);
    event({ appId: link.application_id, tid, actor: user.name, kind: 'document', text: `${R.DOC_ITEMS.find(x => x[0] === item)[1]}: receipt acknowledged.` });
    return { ok: true };
  }
  const preBlockers = tid => db.all('SELECT * FROM lettings_doc_items WHERE tenancy_id = ?', tid).filter(x => J(x.doc).stage === 'pre' || R.DOC_ITEMS.find(d => d[0] === x.item)[2] === 'pre')
    .filter(x => x.applicability === 'UNKNOWN' || (x.applicability === 'REQUIRED' && !['delivered', 'acknowledged'].includes(x.status)))
    .map(x => `${R.DOC_ITEMS.find(d => d[0] === x.item)[1]}: ${x.applicability === 'UNKNOWN' ? 'say whether it applies' : 'give it to the tenant and record delivery'}.`);
  // The illustrative agreement. Never a legal document in this build.
  function agreementText(tid) {
    const t = termsOf(tid);
    return [R.NOT_LEGAL, '', `Assured periodic tenancy (illustration, template ${t.template}, terms version ${t.version}, hash ${t.hash.slice(0, 16)})`, `Property: ${t.address}`, `Landlord: ${t.landlord}`,
      `Tenant(s): ${t.parties.map(p => p.name).join(', ')}`, `Rent: ${gbp(t.rentPence)} a month, periodic, no fixed end date`, `Start: ${fD(t.startDate)}`, `Deposit: ${gbp(t.depositPence)} (to be protected in an approved scheme)`, '', R.NOT_LEGAL].join('\n');
  }
  // L19: issue the exact terms version to every required signer. Blocked while any pre-agreement item is missing.
  function issueAgreement(user, tid, body) {
    const l = landlordLink(user, tid);
    if (l.stage !== 'draft') throw conflict('The agreement can be issued from the draft stage.');
    if (Number(body.termsVersion) !== l.terms_version) throw stale('Issue the current terms version.');
    const blockers = preBlockers(tid);
    if (blockers.length) throw new HttpError(422, 'Before issuing the agreement: ' + blockers.join(' '), { blockers });
    const t = termsOf(tid);
    const signers = [{ id: 'landlord', role: 'landlord', name: t.landlord, userId: user.id }, ...t.parties.map(p => ({ id: p.participantId, role: p.role, name: p.name, userId: p.userId }))];
    const e = sb.signatures.createEnvelope({ tenancyId: tid, termsVersion: t.version, hash: t.hash, signers, idemKey: `env:${tid}:${t.version}` });
    return db.tx(() => {
      try { db.run(`INSERT INTO lettings_envelopes (id, tenancy_id, terms_version, provider_ref, status, hash, doc, created_at, updated_at) VALUES (?,?,?,?, 'sent', ?, ?, ?, ?)`, 'env_' + uid(), tid, t.version, e.ref, t.hash, JSON.stringify({ signers: signers.map(s => ({ id: s.id, role: s.role, name: s.name, userId: s.userId })) }), clock(), clock()); }
      catch (err) { if (/UNIQUE/.test(err.message)) throw conflict('An agreement is already out for signature.'); throw err; }
      moveLink(l, 'issued', { rev: body.rev });
      event({ appId: l.application_id, tid, orgId: l.org_id, actor: user.name, kind: 'agreement', text: `Agreement (terms version ${t.version}) sent for signature (sandbox, illustration only).` });
      notifyLead(l.application_id, 'Agreement ready to sign (test mode)', 'Your tenancy agreement is ready to review and sign in RentWatch (sandbox, illustration only).', `lettings-issue:${tid}:${t.version}`);
      return { ok: true, envelope: e.ref };
    });
  }
  // A signer signs in the sandbox (the tenant for themselves, the landlord for themselves). Staff or tests can drive
  // decline, expiry, stale completion or tampering.
  function simulateSignature(user, tid, body) {
    const l = linkRow(tid); if (!l) throw notFound();
    const env = db.get(`SELECT * FROM lettings_envelopes WHERE tenancy_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`, tid);
    const target = body.envelopeRef ? db.get('SELECT * FROM lettings_envelopes WHERE provider_ref = ? AND tenancy_id = ?', body.envelopeRef, tid) : env;
    if (!target) throw notFound();
    const action = str(body.action || 'sign', 20);
    let signer = null;
    if (user.role === 'owner') { landlordLink(user, tid); signer = 'landlord'; }
    else { const { p } = participantLink(user, tid); signer = p.id; }
    if (action !== 'sign' && !demo) throw notFound();
    return deliver(sb.signatures.simulate(target.provider_ref, action, signer));
  }
  function envelopeEvent(obj) {
    const row = db.get('SELECT * FROM lettings_envelopes WHERE provider_ref = ?', obj.ref || '');
    if (!row) return;
    const e = sb.signatures.retrieve(row.provider_ref);
    const l = linkRow(row.tenancy_id);
    const current = row.terms_version === l.terms_version && !['voided'].includes(row.status);
    if (e.status === 'completed') {
      // Only the exact current revision, every required signer and the matching final document execute the tenancy.
      const allSigned = e.signers.every(s => s.signed_at);
      if (!current || e.termsVersion !== l.terms_version || !allSigned || e.final_hash !== row.hash || !e.certificate) {
        db.run(`UPDATE lettings_envelopes SET status = ?, updated_at = ? WHERE id = ?`, row.status === 'voided' ? 'voided' : 'declined', clock(), row.id);
        // The current envelope failed: back to draft, so a fresh one can be issued after legal review.
        if (current && l.stage === 'issued') moveLink(l, 'draft');
        caseFor('lettings:stale-envelope:' + row.id, { priority: 'P1', title: 'Signed envelope does not match the current agreement', reason: 'A completed envelope was for an old revision, missed a signer or its final document did not match. Not executed; legal review.', tenancyId: l.tenancy_id, orgId: l.org_id });
        return;
      }
      if (row.status === 'completed') return;
      db.run(`UPDATE lettings_envelopes SET status = 'completed', doc = ?, updated_at = ? WHERE id = ?`, JSON.stringify({ ...J(row.doc), certificate: e.certificate, finalHash: e.final_hash }), clock(), row.id);
      if (l.stage === 'issued') executed(l, row);
      return;
    }
    if (e.status === 'partially_signed' && row.status !== 'partially_signed' && current) { db.run(`UPDATE lettings_envelopes SET status = 'partially_signed', updated_at = ? WHERE id = ?`, clock(), row.id); event({ tid: l.tenancy_id, appId: l.application_id, actor: 'RentWatch', kind: 'agreement', text: 'A signer has signed. The agreement is not in force until everyone has signed.' }); }
    if (['declined', 'expired'].includes(e.status) && current) {
      db.run(`UPDATE lettings_envelopes SET status = ?, updated_at = ? WHERE id = ?`, e.status, clock(), row.id);
      moveLink(l, 'draft');
      caseFor('lettings:envelope:' + row.id, { priority: 'P2', title: `Agreement ${e.status}`, reason: 'The signature envelope ended without execution. A person contacts the parties; nothing is cancelled automatically.', tenancyId: l.tenancy_id, orgId: l.org_id });
    }
  }
  // Execution: the agreement is signed by everyone. Only now are the deposit and first rent asked for.
  function executed(l, env) {
    const t = termsOf(l.tenancy_id, env.terms_version);
    moveLink(l, 'executed');
    obligation('ten:' + l.tenancy_id, 'INITIAL_RENT', Math.min(t.rentPence, R.initialRentCapPence(t.rentPence)), t.version, { tid: l.tenancy_id, appId: l.application_id });
    if (t.depositPence > 0) obligation('ten:' + l.tenancy_id, 'TENANCY_DEPOSIT', t.depositPence, t.version, { tid: l.tenancy_id, appId: l.application_id });
    try { db.run(`INSERT INTO lettings_protection (tenancy_id, status, amount_pence, doc, updated_at) VALUES (?,?,?,?,?)`, l.tenancy_id, t.depositPence > 0 ? 'pending' : 'not_required', t.depositPence, '{}', clock()); } catch { /* already there */ }
    try { db.run(`INSERT INTO lettings_move_in (tenancy_id, status, legal_start, doc, updated_at) VALUES (?, 'scheduled', ?, '{}', ?)`, l.tenancy_id, t.startDate, clock()); } catch { /* already there */ }
    // Entering the agreement is a trigger for the holding deposit (credit by agreement, or refund).
    const res = db.get('SELECT * FROM lettings_reservations WHERE application_id = ?', l.application_id);
    if (res?.status === 'received') {
      settleOnEnd(res, 'agreement_entered', 'RentWatch', today(), { quiet: true });
      event({ appId: l.application_id, tid: l.tenancy_id, actor: 'RentWatch', kind: 'resolution', text: `The agreement is signed. With the tenant's agreement the holding deposit can count towards the first rent or the deposit; otherwise it is refunded by ${fD(R.refundDeadline(today()))}.` });
    }
    event({ appId: l.application_id, tid: l.tenancy_id, orgId: l.org_id, actor: 'RentWatch', kind: 'agreement', text: `Agreement signed by everyone (sandbox, illustration). First rent of ${gbp(t.rentPence)}${t.depositPence ? ` and deposit of ${gbp(t.depositPence)}` : ''} can now be paid.` });
    notifyLead(l.application_id, 'Agreement signed (test mode)', 'Everyone has signed. Open RentWatch to see the move-in payments and checklist.', 'lettings-executed:' + l.tenancy_id);
  }
  // Amounts still to pay after credits.
  const dueOf = tid => db.all('SELECT * FROM lettings_obligations WHERE tenancy_id = ? ORDER BY kind', tid).map(o => ({ id: o.id, kind: o.kind, amount: o.amount_pence, covered: allocated(o.id), due: o.amount_pence - allocated(o.id) }));
  // L20: move-in checkout, only after execution; no fee lines; amounts within caps.
  function moveInCheckout(user, tid, body = {}) {
    const { link, p } = participantLink(user, tid);
    if (p.role !== 'lead') throw new HttpError(403, 'Only the lead applicant pays through RentWatch in this pilot.');
    if (!['executed', 'commenced'].includes(link.stage)) throw unprocessable('No rent or deposit can be asked for or taken before the tenancy agreement is signed.');
    const t = termsOf(tid);
    const lines = dueOf(tid).filter(o => o.due > 0);
    if (!lines.length) throw conflict('Nothing is due.');
    for (const o of lines) {
      if (o.kind === 'INITIAL_RENT' && o.amount > R.initialRentCapPence(t.rentPence)) throw unprocessable('Initial rent is above one month.');
      if (o.kind === 'TENANCY_DEPOSIT' && o.amount > (R.depositCapPence(t.rentPence) ?? 0)) throw unprocessable('The deposit is above the cap.');
    }
    const total = lines.reduce((n, o) => n + o.due, 0);
    const attempt = db.tx(() => {
      const id = 'att_' + uid();
      try {
        db.run(`INSERT INTO lettings_attempts (id, scope_key, kind, amount_pence, provider, env, account, idem_key, status, doc, created_at, updated_at) VALUES (?,?, 'move_in', ?,?,?,?,?, 'created', ?,?,?)`,
          id, 'movein:' + tid, total, SANDBOX.provider, SANDBOX.env, SANDBOX.account, 'movein:' + id, JSON.stringify({ tenancyId: tid, applicationId: link.application_id, obligations: lines.map(o => ({ id: o.id, kind: o.kind, amount: o.due })) }), clock(), clock());
      } catch (e) { if (/UNIQUE/.test(e.message)) throw conflict('A move-in payment is already in progress.'); throw e; }
      return db.get('SELECT * FROM lettings_attempts WHERE id = ?', id);
    });
    return { ...startCheckout(attempt, body.scenario, 'Move-in: first rent and deposit (sandbox)'), lines: lines.map(o => ({ kind: o.kind, amountPence: o.due })) };
  }
  function moveInReceived(attempt, rid, receivedDate) {
    const d = J(attempt.doc);
    for (const o of d.obligations) {
      db.run('INSERT INTO lettings_allocations (id, receipt_id, obligation_id, pence, kind, at) VALUES (?,?,?,?,?,?)', uid(), rid, o.id, o.amount, 'payment', clock());
      journal(`alloc:${rid}:${o.id}`, 'move_in_allocated', 'move_in_clearing', o.kind === 'TENANCY_DEPOSIT' ? 'tenancy_deposit_liability' : 'rent_receivable', o.amount, rid);
      if (o.kind === 'TENANCY_DEPOSIT') startProtectionClock(d.tenancyId, receivedDate);
    }
    const l = linkRow(d.tenancyId);
    event({ appId: l.application_id, tid: l.tenancy_id, orgId: l.org_id, actor: 'RentWatch', kind: 'payment', text: `Move-in payment of ${gbp(attempt.amount_pence)} received on ${fD(receivedDate)} (sandbox).` });
    if (l.stage === 'commenced') postInitialRent(l.tenancy_id);
  }
  // L21: the protection clock starts on the legally effective receipt of the deposit money (or the credit date).
  function startProtectionClock(tid, receiptDate) {
    const p = db.get('SELECT * FROM lettings_protection WHERE tenancy_id = ?', tid);
    if (!p || p.receipt_date) return;
    db.run('UPDATE lettings_protection SET receipt_date = ?, due_date = ?, updated_at = ? WHERE tenancy_id = ?', receiptDate, R.protectionDeadline(receiptDate), clock(), tid);
  }
  function recordProtection(user, tid, body) {
    const l = landlordLink(user, tid);
    const p = db.get('SELECT * FROM lettings_protection WHERE tenancy_id = ?', tid);
    if (!p || p.status === 'not_required') throw conflict('No deposit to protect.');
    const d = J(p.doc);
    return db.tx(() => {
      if (body.step === 'registered') {
        const scheme = str(body.scheme, 80), ref = str(body.schemeRef, 60), on = str(body.protectedOn, 10), proof = str(body.proofRef, 80);
        if (!scheme || !ref || !isISODate(on) || !proof) throw unprocessable('Protection is confirmed only with the scheme, its reference, the date and proof (the scheme certificate reference).');
        if (on > today()) throw bad('The protection date cannot be in the future.');
        if (!R.canMove('protection', p.status, 'registered')) throw conflict('Already recorded.');
        db.run(`UPDATE lettings_protection SET status = 'registered', doc = ?, updated_at = ? WHERE tenancy_id = ?`, JSON.stringify({ ...d, scheme, schemeRef: ref, protectedOn: on, proofRef: proof, late: p.due_date && on > p.due_date }), clock(), tid);
        event({ appId: l.application_id, tid, orgId: l.org_id, actor: user.name, kind: 'protection', text: `Deposit protection recorded with ${scheme} on ${fD(on)}${p.due_date && on > p.due_date ? ' (after the due date; legal review)' : ''}.` });
      } else if (body.step === 'information') {
        const on = str(body.deliveredOn, 10), proof = str(body.proofRef, 80);
        if (!isISODate(on) || !proof) throw unprocessable('Record when the prescribed information was given and the proof of delivery.');
        if (!R.canMove('protection', p.status, 'information_delivered')) throw conflict('Record the protection first.');
        db.run(`UPDATE lettings_protection SET status = 'information_delivered', doc = ?, updated_at = ? WHERE tenancy_id = ?`, JSON.stringify({ ...d, infoDeliveredOn: on, infoProof: proof }), clock(), tid);
        db.run(`UPDATE lettings_doc_items SET status = 'delivered', doc = ?, updated_at = ? WHERE tenancy_id = ? AND item = 'deposit'`, JSON.stringify({ stage: 'post', ref: d.schemeRef, deliveredOn: on, history: [] }), clock(), tid);
        event({ appId: l.application_id, tid, orgId: l.org_id, actor: user.name, kind: 'protection', text: `Prescribed deposit information given on ${fD(on)}.` });
      } else throw bad('Choose what to record.');
      return { ok: true };
    });
  }
  // L22: appointment and keys are separate facts; a key handover needs the tenant's confirmation.
  function moveIn(user, tid, body) {
    const isOwner = user.role === 'owner';
    const l = isOwner ? landlordLink(user, tid) : participantLink(user, tid).link;
    const m = db.get('SELECT * FROM lettings_move_in WHERE tenancy_id = ?', tid);
    if (!m) throw conflict('Move-in starts once the agreement is signed.');
    const d = J(m.doc);
    return db.tx(() => {
      if (body.action === 'schedule' && isOwner) {
        const at = str(body.at, 16);
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at)) throw bad('Choose a date and time.');
        db.run(`UPDATE lettings_move_in SET status = 'coordinated', scheduled_at = ?, updated_at = ? WHERE tenancy_id = ?`, at, clock(), tid);
        event({ appId: l.application_id, tid, actor: user.name, kind: 'move_in', text: `Move-in appointment ${fD(at.slice(0, 10))} at ${at.slice(11)}.` });
      } else if (body.action === 'keys' && isOwner) {
        if (m.status === 'handed_over') throw conflict('Keys are already recorded.');
        db.run('UPDATE lettings_move_in SET doc = ?, updated_at = ? WHERE tenancy_id = ?', JSON.stringify({ ...d, keysOffered: { at: clock(), by: user.name, note: str(body.note, 300) } }), clock(), tid);
        event({ appId: l.application_id, tid, actor: user.name, kind: 'move_in', text: 'The landlord recorded handing over the keys. Waiting for the tenant to confirm.' });
      } else if (body.action === 'confirm_keys' && !isOwner) {
        if (!d.keysOffered) throw conflict('The landlord has not recorded a handover yet.');
        if (m.status === 'handed_over') return { ok: true };
        db.run(`UPDATE lettings_move_in SET status = 'handed_over', handed_over_at = ?, doc = ?, updated_at = ? WHERE tenancy_id = ?`, clock(), JSON.stringify({ ...d, keysConfirmed: { at: clock(), by: user.name } }), clock(), tid);
        event({ appId: l.application_id, tid, actor: user.name, kind: 'move_in', text: 'Keys received: the tenant confirmed the handover.' });
      } else if (body.action === 'problem') {
        const issue = str(body.issue, 600);
        if (issue.length < 10) throw bad('Describe the problem.');
        db.run(`UPDATE lettings_move_in SET status = CASE WHEN status = 'handed_over' THEN status ELSE 'exception' END, doc = ?, updated_at = ? WHERE tenancy_id = ?`, JSON.stringify({ ...d, problems: [...(d.problems || []), { at: clock(), by: user.name, issue }] }), clock(), tid);
        caseFor('lettings:move-in:' + tid, { priority: 'P0', title: 'Move-in or key access problem', reason: 'Urgent: contact the landlord and tenant directly and check contractual rights. No automatic lockout, cancellation or denial of access.', tenancyId: tid, orgId: l.org_id });
        event({ appId: l.application_id, tid, actor: user.name, kind: 'move_in', text: 'A move-in problem was reported. RentWatch support will contact both sides; nothing changes automatically.' });
      } else throw bad('Choose an action.');
      return { ok: true };
    });
  }
  // L23: start the tenancy in the existing module once the agreement is executed and the start date has come. Runs the
  // existing setup steps, so their checks apply. Physical handover is tracked separately and does not block this.
  function activate(user, tid) {
    const l = landlordLink(user, tid);
    if (l.stage === 'commenced') throw conflict('This tenancy has already started.');
    if (l.stage !== 'executed') throw unprocessable('The tenancy starts only after everyone has signed the agreement.');
    const t = termsOf(tid);
    if (t.startDate > today()) throw unprocessable(`The tenancy starts on ${fD(t.startDate)}.`);
    const lead = leadOf(l.application_id), leadUser = userOf(lead.user_id);
    if (leadUser.tenancy_id && leadUser.tenancy_id !== tid && db.get(`SELECT id FROM tenancies WHERE id = ? AND status = 'active'`, leadUser.tenancy_id)) {
      caseFor('lettings:identity:' + tid, { priority: 'P1', title: 'Tenant already has another active tenancy', reason: 'The lead applicant has an active tenancy elsewhere. Link the account by hand once the other tenancy ends (ADR-L003). The new tenancy is not blocked in law.', tenancyId: tid, orgId: l.org_id });
      throw conflict('The tenant has another active tenancy in RentWatch. Support will link the account; the tenancy itself is unaffected.');
    }
    const items = Object.fromEntries(db.all('SELECT * FROM lettings_doc_items WHERE tenancy_id = ?', tid).map(x => [x.item, x]));
    const evidence = Object.fromEntries(EVID.map(([k]) => {
      const x = items[k], d = x ? J(x.doc) : {};
      return [k, { applies: k === 'licence' ? x?.applicability === 'REQUIRED' : true, ref: d.ref || '', delivered: d.deliveredOn && d.deliveredOn <= today() ? d.deliveredOn : '', review: d.validUntil || '', verifier: '' }];
    }));
    const single = t.parties.length === 1;
    return db.tx(() => {
      const plan = billing.get(user.org_id);
      const ctx = { db, repo, outbox, user, plan, actor: user.name, side: 'owner', lettingsActivation: true, audit: (text, vis = 'internal') => repo.audit({ orgId: user.org_id, tid, actor: user.name, text, vis }) };
      const out = repo.mutate(tid, tt => {
        const steps = [
          { eng: true, type: true, single, monthly: true, auth: true },
          { propertyId: tt.propertyId, unit: tt.unit },
          { name: lead.name, email: leadUser.email, phone: '', start: t.startDate, termsGiven: true },
          { rent: (t.rentPence / 100).toFixed(2), firstDue: t.startDate, ref: 'RW-' + tid.slice(0, 6).toUpperCase(), deposit: (t.depositPence / 100).toFixed(2), shortMonth: 'last' },
          evidence,
          { channel: 'email', format: 'standard', safe: '', sendInvite: false },
          { confirm: true },
        ];
        let r = null;
        for (let s = tt.setupStep || 0; s <= 6; s++) { r = setupStep(tt, { step: s, data: steps[s] }, ctx); if (r?.referred) return r; }
        if (tt.status === 'active') { tt.tenantUser = leadUser.id; tt.lettingsCommenced = { at: clock(), applicationId: l.application_id }; }
        return r;
      });
      if (out?.referred) {
        caseFor('lettings:referred:' + tid, { priority: 'P2', title: 'Joint tenancy outside the current product scope', reason: 'RentWatch tenancies have one named tenant. The tenancy was referred for specialist handling; the agreement itself stands.', tenancyId: tid, orgId: l.org_id });
        event({ appId: l.application_id, tid, actor: 'RentWatch', kind: 'tenancy', text: 'Joint tenancies are outside the rent account scope for now. Referred for specialist handling; the agreement stands.' });
        return { ok: true, referred: true };
      }
      db.run('UPDATE users SET org_id = ?, tenancy_id = ? WHERE id = ?', l.org_id, tid, leadUser.id);
      moveLink(l, 'commenced');
      postInitialRent(tid);
      const m = db.get('SELECT * FROM lettings_move_in WHERE tenancy_id = ?', tid);
      event({ appId: l.application_id, tid, orgId: l.org_id, actor: user.name, kind: 'tenancy', text: `Tenancy started on ${fD(t.startDate)} in the rent account. ${m?.status === 'handed_over' ? 'Keys handed over.' : 'Key handover is tracked separately and has not been confirmed yet.'}` });
      notifyLead(l.application_id, 'Your tenancy has started (test mode)', 'Your rent account is ready in RentWatch with the same sign-in.', 'lettings-commenced:' + tid);
      return { ok: true, commenced: true };
    });
  }
  // The initial rent paid through Lettings goes into the rent ledger once (unique source event), against the first
  // period charge the existing scheduler posts.
  function postInitialRent(tid) {
    const obl = db.get(`SELECT * FROM lettings_obligations WHERE tenancy_id = ? AND kind = 'INITIAL_RENT' ORDER BY term_rev DESC LIMIT 1`, tid);
    if (!obl || allocated(obl.id) < obl.amount_pence) return null;
    const t = repo.load(tid);
    if (t?.status !== 'active') return null;
    return repo.mutate(tid, tt => {
      const e = repo.addEntry(tt, { type: 'receipt', p: -obl.amount_pence, d: tt.start, ref: 'Initial rent (Lettings, sandbox)', src: 'Paid before the start through RentWatch Lettings (test mode)', sourceEvent: 'lettings-initial:' + obl.id }, 'RentWatch');
      if (e) { tt.rev++; repo.audit({ orgId: tt.orgId, tid: tt.id, actor: 'RentWatch', vis: 'shared', text: `Initial rent of ${gbp(obl.amount_pence)} paid before the start recorded once (test mode).` }); }
      return e?.id || null;
    });
  }

  /* =====================================================================================================
     Phase G: sweep, staff views and aggregate metrics
     ===================================================================================================== */
  // Hourly (and on demand): lapse open quotes, open resolutions when a deadline passes, and raise cases before statutory
  // dates. Waiting cases never move these dates.
  function sweep() {
    const out = { expired: 0, deadlines: 0, alerts: 0 };
    db.tx(() => {
      for (const res of db.all(`SELECT * FROM lettings_reservations WHERE status = 'offered' AND expires_at < ?`, clock())) { moveRes(res, 'expired'); out.expired++; event({ appId: res.application_id, orgId: res.org_id, actor: 'RentWatch', kind: 'reservation', text: 'The holding deposit offer expired without payment.' }); }
      for (const res of db.all(`SELECT * FROM lettings_reservations WHERE status = 'received' AND deadline_date < ?`, today())) {
        const link = db.get('SELECT stage FROM lettings_tenancy_links WHERE application_id = ?', res.application_id);
        if (link && ['executed', 'commenced'].includes(link.stage)) continue;
        settleOnEnd(res, 'deadline_passed', 'RentWatch', addDays(res.deadline_date, 1)); out.deadlines++;
      }
      for (const res of db.all(`SELECT * FROM lettings_reservations WHERE status = 'received'`)) {
        const left = Math.round((Date.parse(res.deadline_date) - Date.parse(today())) / 864e5);
        if (left <= 2) { caseFor('lettings:deadline:' + res.id, { priority: left <= 1 ? 'P0' : 'P1', title: 'Holding deposit deadline close', reason: `Agreement deadline ${fD(res.deadline_date)}. Confirm progress, or agree a new date in writing; otherwise a refund falls due.`, orgId: res.org_id }); out.alerts++; }
      }
      for (const rs of db.all(`SELECT * FROM lettings_resolutions WHERE status IN ('due','proposed','processing','failed') AND due_date <= ?`, addDays(today(), 2))) {
        if (rs.status === 'proposed' && rs.due_date < today()) db.run(`UPDATE lettings_resolutions SET status = 'due', updated_at = ? WHERE id = ?`, clock(), rs.id);
        const openRefund = db.get(`SELECT status FROM lettings_refunds WHERE resolution_id = ? AND status IN ('pending','unknown') LIMIT 1`, rs.id);
        caseFor('lettings:refund-due:' + rs.id, { priority: 'P0', title: 'Holding deposit refund deadline', reason: `Refund due by ${fD(rs.due_date)}. ` + (openRefund ? `A refund attempt is ${openRefund.status === 'unknown' ? 'sent with an unknown outcome' : 'pending at the provider'}: confirm it with the provider. Do not start another refund or send money another way.` : 'Retention was not approved in time, or the refund is not confirmed. Refund now.'), orgId: db.get('SELECT org_id FROM lettings_reservations WHERE id = ?', rs.reservation_id)?.org_id }); out.alerts++;
      }
      // D-0007/D-0008 escalation: a refund waiting on an approval or on the alternate route becomes P0 two days before
      // its statutory date, and the Founder is alerted the day before. A statutory refund never waits on a queue.
      const waiting = new Map();
      for (const a of db.all(`SELECT * FROM ops_actions WHERE status = 'pending' AND kind IN ('lettings_refund_replacement','lettings_refund_alternate')`)) waiting.set(J(a.payload).resolutionId, a.kind === 'lettings_refund_replacement' ? 'a replacement refund awaiting finance approval' : 'a bank transfer awaiting a second finance approver');
      for (const p of db.all(`SELECT resolution_id FROM lettings_refund_payees WHERE status IN ('submitted','verified')`)) if (!waiting.has(p.resolution_id)) waiting.set(p.resolution_id, 'the alternate route (tenant bank details waiting for verification or a transfer)');
      for (const [rsId, what] of waiting) {
        const rs = db.get('SELECT * FROM lettings_resolutions WHERE id = ?', rsId);
        if (!rs || rs.status !== 'failed' || rs.due_date > addDays(today(), 2)) continue;
        const orgId = db.get('SELECT org_id FROM lettings_reservations WHERE id = ?', rs.reservation_id)?.org_id;
        caseFor('lettings:refund-waiting:' + rs.id, { priority: 'P0', title: 'Statutory refund waiting on approval', reason: `The refund of ${gbp(rs.amount_pence)} is due by ${fD(rs.due_date)} and is waiting on ${what}. Approve or decide it now.`, orgId, subject: { type: 'lettings_resolution', id: rs.id } }); out.alerts++;
        if (rs.due_date <= addDays(today(), 1)) {
          caseFor('lettings:founder-alert:' + rs.id, { priority: 'P0', title: 'Founder alert: statutory refund due tomorrow is still waiting', reason: `For the Founder: the holding deposit refund of ${gbp(rs.amount_pence)} is due by ${fD(rs.due_date)} and is still waiting on ${what}. If the deadline will be missed, tell the CLO now.`, orgId, subject: { type: 'lettings_resolution', id: rs.id } });
          ops.audit('system', 'lettings.founder_alert', rs.id, what); out.alerts++;
        }
      }
      for (const p of db.all(`SELECT * FROM lettings_protection WHERE status IN ('pending','registered') AND due_date IS NOT NULL AND due_date <= ?`, addDays(today(), 7))) {
        caseFor('lettings:protection:' + p.tenancy_id, { priority: p.due_date <= addDays(today(), 2) ? 'P0' : 'P1', title: 'Deposit protection deadline', reason: `Protection and prescribed information due by ${fD(p.due_date)}. Task stays open until proof is recorded.`, tenancyId: p.tenancy_id }); out.alerts++;
      }
    });
    out.inbox = processInbox().length;
    out.reconciled = reconcile().length;
    return out;
  }
  function staffOverview(staff) {
    ops.requireStaff(staff);
    if (!ops.canSeeTeam(staff, 'lettings')) throw new HttpError(403, "Your role doesn't include Lettings.");
    ops.audit(staff.id, 'lettings.overview');
    // Applications mode: cases, challenges for independent review and aggregate counts only. No applicant list.
    if (!full) return {
      mode, testMode: null, notice: NOTICE,
      cases: (() => { try { return ops.queue(staff, { team: 'lettings' }).cases; } catch { return []; } })(),
      challenges: db.all(`SELECT * FROM lettings_challenges WHERE status IN ('open','in_review') ORDER BY created_at`).map(c => ({ id: c.id, applicationId: c.application_id, status: c.status, text: J(c.doc).text, createdAt: c.created_at })),
      funnel: metrics(),
      retention: R.APPLICANT_RETENTION,
    };
    const appStatus = id => appRow(id)?.status;
    return {
      mode, testMode: R.TEST_MODE_NOTICE, notice: NOTICE,
      cases: (() => { try { return ops.queue(staff, { team: 'lettings' }).cases; } catch { return []; } })(),
      deadlines: db.all(`SELECT * FROM lettings_reservations WHERE status IN ('received','resolution_due') ORDER BY deadline_date`).map(r => ({ id: r.id, applicationId: r.application_id, status: r.status, amountPence: r.quote_pence, receivedDate: r.received_date, deadline: r.deadline_date, applicationStatus: appStatus(r.application_id) })),
      resolutions: db.all(`SELECT * FROM lettings_resolutions WHERE status NOT IN ('completed','superseded') ORDER BY due_date`).map(r => ({ id: r.id, type: r.type, status: r.status, amountPence: r.amount_pence, trigger: r.trigger, triggerDate: r.trigger_date, due: r.due_date, retention: J(r.doc).retention ? { ground: J(r.doc).retention.ground, reasons: J(r.doc).retention.reasons } : null })),
      checks: db.all(`SELECT * FROM lettings_checks WHERE status IN ('pending','action_required','disputed') ORDER BY created_at`).map(c => ({ id: c.id, applicationId: c.application_id, category: c.category, status: c.status, role: J(c.doc).role, age: clock() - c.created_at })),
      challenges: db.all(`SELECT * FROM lettings_challenges WHERE status IN ('open','in_review') ORDER BY created_at`).map(c => ({ id: c.id, applicationId: c.application_id, status: c.status, text: J(c.doc).text, createdAt: c.created_at })),
      protection: db.all(`SELECT * FROM lettings_protection WHERE status IN ('pending','registered') ORDER BY due_date`).map(p => ({ tenancyId: p.tenancy_id, status: p.status, amountPence: p.amount_pence, receiptDate: p.receipt_date, due: p.due_date })),
      moveIns: db.all(`SELECT * FROM lettings_move_in WHERE status != 'handed_over' ORDER BY legal_start`).map(m => ({ tenancyId: m.tenancy_id, status: m.status, legalStart: m.legal_start, scheduledAt: m.scheduled_at, problems: (J(m.doc).problems || []).length })),
      payments: { unknown: db.get(`SELECT COUNT(*) AS n FROM lettings_attempts WHERE status = 'unknown'`).n, quarantined: db.get(`SELECT COUNT(*) AS n FROM lettings_inbox WHERE state = 'quarantined'`).n, isolated: db.get('SELECT COUNT(*) AS n FROM lettings_receipts WHERE isolated = 1').n, failedRefunds: db.get(`SELECT COUNT(*) AS n FROM lettings_refunds WHERE status = 'failed'`).n, unknownRefunds: db.get(`SELECT COUNT(*) AS n FROM lettings_refunds WHERE status = 'unknown'`).n, overCapRefunds: db.get(`SELECT COUNT(*) AS n FROM lettings_refunds WHERE status = 'over_cap'`).n, unmatchedRefunds: db.get(`SELECT COUNT(*) AS n FROM lettings_inbox WHERE state = 'quarantined' AND type LIKE 'refund.%'`).n },
      refundApprovals: db.all(`SELECT * FROM ops_actions WHERE status = 'pending' AND kind IN ('lettings_refund_replacement','lettings_refund_alternate') ORDER BY created_at`).map(a => ({ actionId: a.id, kind: a.kind, resolutionId: J(a.payload).resolutionId, due: db.get('SELECT due_date FROM lettings_resolutions WHERE id = ?', J(a.payload).resolutionId)?.due_date, requestedBy: a.requested_by === staff.id ? 'you' : a.requested_by.startsWith('landlord:') ? 'landlord' : 'staff', createdAt: a.created_at })),
      // Bank details only as the last four digits; never the sort code or account number.
      payees: db.all(`SELECT * FROM lettings_refund_payees WHERE status IN ('submitted','verified') ORDER BY created_at`).map(p => ({ id: p.id, resolutionId: p.resolution_id, status: p.status, accountEnding: p.account_last4, checks: J(p.doc).checks.length, contactChanged: !!J(p.doc).contactChanged, verifiedByYou: J(p.doc).verifiedBy === staff.id })),
      transfers: db.all(`SELECT * FROM lettings_refunds WHERE route = 'bank_transfer' AND status = 'pending' ORDER BY created_at`).map(f => ({ id: f.id, resolutionId: f.resolution_id, amountPence: f.amount_pence, accountEnding: J(f.doc).accountEnding, transferRef: f.provider_ref })),
      journalBalanced: journalBalance(),
      ai: { switchOn: ops.isOn('lettings_ai_advice'), invalid: db.get(`SELECT COUNT(*) AS n FROM lettings_ai WHERE state != 'generated'`).n, generated: db.get(`SELECT COUNT(*) AS n FROM lettings_ai WHERE state = 'generated'`).n, promptVersion: R.AI_PROMPT_VERSION, modelVersion: sb.MODEL_VERSION },
      funnel: metrics(),
    };
  }
  // Per-account balances from the journal; every entry is balanced by construction (one debit, one credit).
  function journalBalance() {
    const acc = {};
    for (const j of db.all('SELECT debit, credit, pence FROM lettings_journal')) { acc[j.debit] = (acc[j.debit] || 0) + j.pence; acc[j.credit] = (acc[j.credit] || 0) - j.pence; }
    return { accounts: acc, total: Object.values(acc).reduce((a, b) => a + b, 0) };
  }
  // L30: aggregate counts only; groups under 10 are shown as "<10". No applicant details.
  function metrics() {
    const n = sql => db.get(sql).n;
    if (!full) return {
      applications: R.suppress(n('SELECT COUNT(*) AS n FROM lettings_applications')),
      withWaiver: R.suppress(db.all('SELECT doc FROM lettings_applications').filter(r => J(r.doc).waiver).length),
      submitted: R.suppress(n(`SELECT COUNT(*) AS n FROM lettings_applications WHERE status NOT IN ('initiated','reservation_pending','assessment_in_progress')`)),
      decided: R.suppress(n('SELECT COUNT(DISTINCT application_id) AS n FROM lettings_decisions')),
      approved: R.suppress(n(`SELECT COUNT(*) AS n FROM lettings_applications WHERE status = 'approved'`)),
      declined: R.suppress(n(`SELECT COUNT(*) AS n FROM lettings_applications WHERE status = 'declined'`)),
      withdrawn: R.suppress(n(`SELECT COUNT(*) AS n FROM lettings_applications WHERE status = 'withdrawn'`)),
      challenges: R.suppress(n('SELECT COUNT(*) AS n FROM lettings_challenges')),
    };
    return {
      applications: R.suppress(n('SELECT COUNT(*) AS n FROM lettings_applications')),
      withWaiver: R.suppress(db.all('SELECT doc FROM lettings_applications').filter(r => J(r.doc).waiver).length),
      reserved: R.suppress(n(`SELECT COUNT(*) AS n FROM lettings_reservations WHERE status NOT IN ('offered','expired','cancelled')`)),
      submitted: R.suppress(n(`SELECT COUNT(*) AS n FROM lettings_applications WHERE status NOT IN ('initiated','reservation_pending','assessment_in_progress')`)),
      decided: R.suppress(n('SELECT COUNT(DISTINCT application_id) AS n FROM lettings_decisions')),
      executed: R.suppress(n(`SELECT COUNT(*) AS n FROM lettings_tenancy_links WHERE stage IN ('executed','commenced')`)),
      commenced: R.suppress(n(`SELECT COUNT(*) AS n FROM lettings_tenancy_links WHERE stage = 'commenced'`)),
      challenges: R.suppress(n('SELECT COUNT(*) AS n FROM lettings_challenges')),
      duplicatePaymentsPrevented: n(`SELECT COUNT(*) AS n FROM lettings_inbox WHERE state = 'ignored'`) > 0 ? 'some' : 'none',
    };
  }
  // The minimum a staff member needs to work a case: status, dates, checks and the report, never section contents.
  function staffApplication(staff, appId) {
    ops.requireStaff(staff);
    if (!ops.canSeeTeam(staff, 'lettings')) throw notFound();
    const r = appRow(appId); if (!r) throw notFound();
    ops.audit(staff.id, 'lettings.application.read', appId);
    const rep = r.current_report_id && db.get('SELECT * FROM lettings_reports WHERE id = ?', r.current_report_id);
    return { id: r.id, status: r.status, rev: r.rev, title: J(r.doc).title, rentPence: r.rent, participants: participantsOf(r.id).map(p => ({ id: p.id, role: p.role, status: p.status, progress: progressOf(p) })),
      checks: db.all('SELECT * FROM lettings_checks WHERE application_id = ? ORDER BY created_at', appId).map(c => ({ id: c.id, category: c.category, status: c.status, role: J(c.doc).role, note: J(c.doc).note, reviewer: c.reviewer ? (c.reviewer === staff.id ? 'you' : c.reviewer.startsWith('landlord') ? 'landlord' : c.reviewer === 'sandbox' ? 'sandbox' : 'staff') : null })),
      report: rep ? { id: rep.id, version: rep.version, content: J(rep.content) } : null,
      events: db.all(`SELECT at, actor, kind, text FROM lettings_events WHERE application_id = ? ORDER BY at, rowid`, appId) };
  }

  /* =====================================================================================================
     Views for the app
     ===================================================================================================== */
  // LR-0007 / CLO M1: decision, condition, challenge and next-step events go only to the lead and joint applicants (and
  // the landlord), never to guarantors or adult occupiers, because an explanation can describe another person.
  const eventsFor = (appId, side, role = null) => db.all(`SELECT at, actor, kind, text, vis FROM lettings_events WHERE application_id = ? AND vis IN ('shared', ?) ORDER BY at, rowid`, appId, side)
    .filter(e => side !== 'tenant' || R.sharesDecisions(role) || !R.PARTY_ONLY_EVENT_KINDS.includes(e.kind));
  function reservationView(appId, viewer = null) {
    const res = db.get('SELECT * FROM lettings_reservations WHERE application_id = ?', appId);
    if (!res) return null;
    const rs = db.all('SELECT * FROM lettings_resolutions WHERE reservation_id = ? ORDER BY created_at', res.id);
    const refunds = rs.length ? db.all(`SELECT * FROM lettings_refunds WHERE resolution_id IN (${rs.map(() => '?').join(',')}) ORDER BY created_at, rowid`, ...rs.map(x => x.id)) : [];
    const att = db.get(`SELECT * FROM lettings_attempts WHERE scope_key = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`, 'holding:' + res.id);
    return { id: res.id, status: res.status, rev: res.rev, quoteRev: res.quote_rev, amountPence: res.quote_pence, capPence: R.holdingCapPence(appRow(appId).rent), expiresAt: res.expires_at, receivedDate: res.received_date, deadline: res.deadline_date, terms: J(res.doc).terms || null,
      attempt: att ? { id: att.id, status: att.status, checkoutUrl: att.checkout_ref ? `#lettings-checkout=${att.checkout_ref}` : null } : null,
      changes: db.all('SELECT * FROM lettings_deadline_changes WHERE reservation_id = ? ORDER BY proposed_at', res.id).map(c => ({ id: c.id, previous: c.previous_date, agreed: c.agreed_date, status: c.status, proposedBy: c.proposed_by, side: c.proposed_side, acceptedBy: c.accepted_by })),
      resolutions: rs.map(x => ({ id: x.id, type: x.type, status: x.status, amountPence: x.amount_pence, trigger: x.trigger, due: x.due_date, retention: J(x.doc).retention ? { ground: J(x.doc).retention.ground } : null })),
      refunds: refunds.map(f => ({ id: f.id, status: f.status, route: f.route, amountPence: f.amount_pence, confirmedAt: f.confirmed_at, providerRef: f.provider_ref,
        // The last four digits are shown only to the tenant whose account it is.
        accountEnding: f.route === 'bank_transfer' && viewer && payeeRow(J(f.doc).payeeId)?.user_id === viewer ? J(f.doc).accountEnding : undefined })),
      refundRoute: (() => {
        const open = rs.find(x => x.type === 'REFUND' && x.status === 'failed');
        if (!open) return null;
        const p = db.get('SELECT * FROM lettings_refund_payees WHERE resolution_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1', open.id);
        const rc = J(open.doc).receiptId;
        const originals = rc ? originalAttempts(rc) : 0;
        return { resolutionId: open.id, replacementRequested: !!pendingAction('lettings_refund_replacement', open.id), originalRouteUsedUp: originals >= 2,
          payee: p && viewer && p.user_id === viewer ? { status: p.status, accountEnding: p.account_last4 } : p ? { status: p.status } : null };
      })() };
  }
  function tenancyView(appId, side, viewer) {
    const l = db.get('SELECT * FROM lettings_tenancy_links WHERE application_id = ?', appId);
    if (!l) return null;
    const t = termsOf(l.tenancy_id);
    const env = db.get(`SELECT * FROM lettings_envelopes WHERE tenancy_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`, l.tenancy_id);
    const e = env ? sb.signatures.retrieve(env.provider_ref) : null;
    const prot = db.get('SELECT * FROM lettings_protection WHERE tenancy_id = ?', l.tenancy_id), mi = db.get('SELECT * FROM lettings_move_in WHERE tenancy_id = ?', l.tenancy_id);
    const lines = dueOf(l.tenancy_id);
    return {
      tenancyId: l.tenancy_id, stage: l.stage, rev: l.rev, termsVersion: l.terms_version, terms: { ...t, parties: t.parties.map(p => ({ name: p.name, role: p.role })) },
      documents: db.all('SELECT * FROM lettings_doc_items WHERE tenancy_id = ?', l.tenancy_id).map(x => { const d = J(x.doc); return { item: x.item, label: R.DOC_ITEMS.find(i => i[0] === x.item)[1], stage: R.DOC_ITEMS.find(i => i[0] === x.item)[2], applicability: x.applicability, status: x.status, ref: d.ref || '', deliveredOn: d.deliveredOn || '', validUntil: d.validUntil || '', reason: d.reason || '', ackAt: d.ackAt || null }; }),
      blockers: l.stage === 'draft' ? preBlockers(l.tenancy_id) : [],
      envelope: env ? { ref: env.provider_ref, status: env.status, termsVersion: env.terms_version, signers: (e?.signers || []).map(s => ({ id: s.id, name: s.name, role: s.role, signed: !!s.signed_at, you: side === 'landlord' ? s.id === 'landlord' : s.userId === viewer })) } : null,
      money: { lines, total: lines.reduce((n, o) => n + o.due, 0), attempt: (a => (a ? { id: a.id, status: a.status } : null))(db.get(`SELECT * FROM lettings_attempts WHERE scope_key = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`, 'movein:' + l.tenancy_id)) },
      protection: prot ? { status: prot.status, amountPence: prot.amount_pence, receiptDate: prot.receipt_date, due: prot.due_date, ...(side === 'landlord' ? J(prot.doc) : { scheme: J(prot.doc).scheme || '' }) } : null,
      moveIn: mi ? { status: mi.status, scheduledAt: mi.scheduled_at, legalStart: mi.legal_start, keysOffered: !!J(mi.doc).keysOffered, keysConfirmed: !!J(mi.doc).keysConfirmed, problems: (J(mi.doc).problems || []).length } : null,
      agreementPreview: agreementText(l.tenancy_id),
    };
  }
  function decisionsView(appId) {
    return db.all('SELECT * FROM lettings_decisions WHERE application_id = ? ORDER BY created_at', appId).map(d => {
      const x = J(d.doc);
      return { id: d.id, outcome: d.outcome, label: (R.DECISION_OUTCOMES.find(o => o[0] === d.outcome) || R.APPLICATION_OUTCOMES.find(o => o[0] === d.outcome))[1], reasons: x.reasonCodes.map(c => (R.REASON_CODES.find(r => r[0] === c) || R.APPLICATION_REASONS.find(r => r[0] === c))?.[1] || c), explanation: x.explanation, condition: x.condition, by: d.actor_name, at: d.created_at, current: !d.superseded_by,
        challenge: (c => (c ? { id: c.id, status: c.status, note: J(c.doc).note || '' } : null))(db.get('SELECT * FROM lettings_challenges WHERE decision_id = ? ORDER BY created_at DESC LIMIT 1', d.id)) };
    });
  }
  function tenantState(user) {
    if (user?.role !== 'tenant') return null;
    const mine = db.all(`SELECT p.*, a.status AS app_status FROM lettings_participants p JOIN lettings_applications a ON a.id = p.application_id WHERE p.user_id = ? AND p.status = 'active' ORDER BY a.created_at DESC`, user.id);
    return {
      mode, testMode: full ? R.TEST_MODE_NOTICE : null, notice: NOTICE, nextSteps: full ? null : R.NEXT_STEPS_APPLICANT, verified: !!user.verified,
      applications: mine.map(p => {
        const r = appRow(p.application_id), d = J(r.doc), s = sections(p);
        const myChecks = db.all(`SELECT * FROM lettings_checks WHERE participant_id = ? AND status != 'superseded'`, p.id).map(c => ({ id: c.id, category: c.category, status: c.status }));
        return {
          id: r.id, status: r.status, rev: r.rev, title: d.title, area: d.area, rentPence: r.rent, intendedStart: d.intendedStart, waiver: d.waiver ? { reason: d.waiver.reason } : null, createdAt: r.created_at,
          me: { participantId: p.id, role: p.role, sections: Object.fromEntries(ROLE_SECTIONS[p.role].map(k => [k, s[k] || { rev: 0, status: 'not_started', values: {} }])), progress: progressOf(p), checks: myChecks },
          // Others on the application: role, name and progress only, never their answers or evidence.
          people: participantsOf(r.id).map(x => ({ id: x.id, role: x.role, name: x.name, status: x.status, progress: x.status === 'active' ? progressOf(x) : null, you: x.id === p.id })),
          reservation: p.role === 'lead' || p.role === 'joint' ? reservationView(r.id, user.id) : null,
          decisions: p.role === 'guarantor' || p.role === 'adult_occupier' ? [] : decisionsView(r.id),
          tenancy: ['lead', 'joint'].includes(p.role) ? tenancyView(r.id, 'tenant', user.id) : null,
          events: eventsFor(r.id, 'tenant', p.role),
        };
      }),
    };
  }
  function landlordState(user) {
    if (user?.role !== 'owner') return null;
    const props = db.all('SELECT id, doc FROM properties WHERE org_id = ? ORDER BY created_at', user.org_id).map(p => ({ id: p.id, address: J(p.doc).address, kind: J(p.doc).kind }));
    if (!full) return landlordApplicationsState(user);
    return {
      mode, testMode: R.TEST_MODE_NOTICE, notice: NOTICE, aiSwitch: ops.isOn('lettings_ai_advice'), properties: props,
      listings: db.all(`SELECT id, doc, status FROM listings WHERE org_id = ? AND status = 'live'`, user.org_id).map(l => ({ id: l.id, title: J(l.doc).title, rentPence: J(l.doc).rent, holdingCapPence: R.holdingCapPence(J(l.doc).rent || 0) })),
      applications: db.all('SELECT * FROM lettings_applications WHERE org_id = ? ORDER BY updated_at DESC', user.org_id).map(r => {
        const d = J(r.doc), rep = r.current_report_id && db.get('SELECT * FROM lettings_reports WHERE id = ?', r.current_report_id);
        const ai = rep && db.get(`SELECT * FROM lettings_ai WHERE report_id = ? ORDER BY created_at DESC LIMIT 1`, rep.id);
        return {
          id: r.id, status: r.status, rev: r.rev, title: d.title, area: d.area, rentPence: r.rent, listingId: r.listing_id, intendedStart: d.intendedStart, householdAdults: d.householdAdults,
          viewing: r.viewing_id ? 'attended' : d.waiver ? 'waived: ' + R.WAIVER_REASONS.find(w => w[0] === d.waiver.reason)?.[1] : 'none', propertyId: r.property_id, unit: r.unit || '', createdAt: r.created_at, updatedAt: r.updated_at,
          people: participantsOf(r.id).map(x => ({ id: x.id, role: x.role, name: x.name, status: x.status, progress: x.status === 'active' ? progressOf(x) : null })),
          checks: db.all(`SELECT * FROM lettings_checks WHERE application_id = ? AND status != 'superseded' ORDER BY created_at`, r.id).map(c => ({ id: c.id, participantId: c.participant_id, category: c.category, status: c.status, role: J(c.doc).role })),
          report: rep ? { id: rep.id, version: rep.version, createdAt: rep.created_at, content: J(rep.content) } : null,
          advice: ai ? adviceView(ai) : null,
          reservation: reservationView(r.id), decisions: decisionsView(r.id), tenancy: tenancyView(r.id, 'landlord', user.id), events: eventsFor(r.id, 'landlord'),
        };
      }),
    };
  }
  // Applications mode, landlord view (CLO DPIA 3.3, M9, M10). Once submitted, the landlord sees each person's answers,
  // labelled as declared by the applicant and not checked by RentWatch, with the rent but no affordability verdict (the
  // 30x policy is a demonstration, approved: false). The income type is not shown (Founder decision F3 pending), so a
  // source such as benefits is never visible as such. The account email appears only after an approval.
  function declaredAnswers(x) {
    const v = Object.fromEntries(Object.entries(sections(x)).map(([k, sec]) => [k, sec?.values || {}]));
    const has = k => ROLE_SECTIONS[x.role].includes(k);
    return {
      label: R.DECLARED_LABEL,
      personal: { legalName: v.personal?.legalName || '', phone: v.personal?.phone || '', currentAddress: v.personal?.currentAddress || '', addressSince: v.personal?.addressSince || '', intendedStart: v.personal?.intendedStart || '', householdAdults: v.personal?.householdAdults ?? '' },
      identity: has('identity') ? { route: R.ID_ROUTES.find(r => r[0] === v.identity?.idRoute)?.[1] || '', shareCodeGiven: !!v.identity?.shareCodeGiven, assistedRoute: !!v.identity?.assistedRoute } : null,
      income: has('income') ? (v.income?.sources || []).map(src => ({ amountPence: src.amount, period: src.period, basis: src.basis })) : null,
      history: has('history') ? { rentedBefore: v.history?.hasPriorTenancy || '', referee: v.history?.referee || '', alternativeEvidence: v.history?.alternativeEvidence || '' } : null,
      declarations: v.declarations?.truthful === true && v.declarations?.sharingNotice === true,
    };
  }
  function landlordApplicationsState(user) {
    return {
      mode, testMode: null, notice: NOTICE, nextSteps: R.NEXT_STEPS_LANDLORD, aiSwitch: false, properties: [],
      listings: db.all(`SELECT id, doc, status FROM listings WHERE org_id = ? AND status = 'live'`, user.org_id).map(l => ({ id: l.id, title: J(l.doc).title, rentPence: J(l.doc).rent })),
      applications: db.all('SELECT * FROM lettings_applications WHERE org_id = ? ORDER BY updated_at DESC', user.org_id).map(r => {
        const d = J(r.doc), submitted = !['initiated', 'reservation_pending', 'assessment_in_progress'].includes(r.status), approved = r.status === 'approved';
        return {
          id: r.id, status: r.status, rev: r.rev, title: d.title, area: d.area, rentPence: r.rent, listingId: r.listing_id, intendedStart: d.intendedStart, householdAdults: d.householdAdults,
          viewing: r.viewing_id ? 'attended' : d.waiver ? 'waived: ' + R.WAIVER_REASONS.find(w => w[0] === d.waiver.reason)?.[1] : 'none', createdAt: r.created_at, updatedAt: r.updated_at,
          people: participantsOf(r.id).map(x => {
            const base = { id: x.id, role: x.role, name: x.name, status: x.status, progress: x.status === 'active' ? progressOf(x) : null };
            if (!submitted || x.status !== 'active') return base;
            return { ...base, declared: declaredAnswers(x), email: approved ? userOf(x.user_id)?.email || '' : null };
          }),
          checks: [], report: null, advice: null, reservation: null, tenancy: null,
          decisions: decisionsView(r.id), events: eventsFor(r.id, 'landlord'),
        };
      }),
    };
  }
  // The listing a tenant is looking at: what they need to decide whether to apply (and whether they can yet).
  function listingForApplicant(user, listingId) {
    const l = listingOf(listingId);
    if (!l || l.status !== 'live') throw notFound();
    const attended = user ? !!db.get(`SELECT id FROM viewing_bookings WHERE listing_id = ? AND status = 'attended' AND (user_id = ? OR email = ?)`, l.id, user.id, String(user.email).toLowerCase()) : false;
    return { id: l.id, mode, title: l.title, area: l.area, rentPence: l.rent, depositPence: l.deposit || 0, holdingPence: full ? l.holding || 0 : 0, available: l.available, attendedViewing: attended, fees: 'No application, referencing or viewing fees.',
      existing: user ? db.get(`SELECT id FROM lettings_applications WHERE listing_id = ? AND lead_user_id = ? AND status IN (${R.ACTIVE_APPLICATION.map(() => '?').join(',')})`, l.id, user.id, ...R.ACTIVE_APPLICATION)?.id || null : null };
  }

  // Sandbox helpers for demo screens and tests (never present outside demo mode, where the module is not built at all).
  function attemptAccess(user, a) {
    const d = J(a.doc), appId = d.applicationId || resRow(d.reservationId)?.application_id;
    if (user.role === 'owner') landlordApp(user, appId); else participantOf(user, appId);
  }
  function simulatePayment(user, attemptId, scenario) {
    const a = db.get('SELECT * FROM lettings_attempts WHERE id = ?', attemptId); if (!a) throw notFound();
    attemptAccess(user, a);
    if (!a.checkout_ref) { reconcile(); const again = db.get('SELECT * FROM lettings_attempts WHERE id = ?', attemptId); if (!again.checkout_ref) throw conflict('The provider has no session yet.'); return deliver(sb.payments.simulate(again.checkout_ref, scenario)); }
    return deliver(sb.payments.simulate(a.checkout_ref, scenario));
  }
  function simulateRefund(user, refundId, outcome) {
    const f = db.get('SELECT * FROM lettings_refunds WHERE id = ?', refundId); if (!f) throw notFound();
    const res = resRow(db.get('SELECT reservation_id FROM lettings_resolutions WHERE id = ?', f.resolution_id).reservation_id);
    if (user.role === 'owner') landlordApp(user, res.application_id); else participantOf(user, res.application_id);
    return deliver(sb.payments.simulateRefund(f.provider_ref, outcome));
  }

  /* =====================================================================================================
     Retention (CLO DPIA section 7, M5). Periods in R.APPLICANT_RETENTION, pending Founder approval: until approved the
     job does nothing unless forced. Deletion log rows carry a category, an action, a count and the rule, never personal data.
     ===================================================================================================== */
  function retentionSweep({ force = false } = {}) {
    const cfg = R.APPLICANT_RETENTION, P = cfg.periods;
    if (!cfg.approved && !force) return { skipped: 'The retention periods are not approved yet (Founder decision F5). Nothing was deleted.' };
    const out = { unsuccessful: 0, held: 0, successful: 0, invitations: 0, challenges: 0, accountsWarned: 0, accountsDeleted: 0 };
    const logRow = (category, action, count, rule) => { if (count) db.run('INSERT INTO lettings_retention_log (id, at, category, action, count, rule) VALUES (?,?,?,?,?,?)', 'rtl_' + uid(), clock(), category, action, count, rule); };
    const t = today();
    db.tx(() => {
      // 1. Unsuccessful applications (refused, withdrawn, lapsed): answers, people, timeline and free text deleted after the
      // period; held while a challenge is open. A record without names stays (outcome and reason codes only).
      const cutU = addMonths(t, -P.unsuccessfulApplicationMonths);
      for (const r of db.all(`SELECT * FROM lettings_applications WHERE status IN ('declined','withdrawn','expired')`)) {
        const d = J(r.doc);
        if (d.minimised || isoFromMs(r.updated_at) >= cutU) continue;
        if (db.get(`SELECT id FROM lettings_challenges WHERE application_id = ? AND status IN ('open','in_review')`, r.id)) { out.held++; continue; }
        if (full && db.get(`SELECT id FROM lettings_reservations WHERE application_id = ? AND status NOT IN ('waived','expired','cancelled')`, r.id)) { out.held++; continue; } // money records follow their own schedule
        db.run('DELETE FROM lettings_participants WHERE application_id = ?', r.id);
        db.run('DELETE FROM lettings_events WHERE application_id = ?', r.id);
        for (const tb of ['lettings_income_facts', 'lettings_checks']) db.run(`DELETE FROM ${tb} WHERE application_id = ?`, r.id);
        db.run('DELETE FROM lettings_ai WHERE report_id IN (SELECT id FROM lettings_reports WHERE application_id = ?)', r.id);
        db.run('DELETE FROM lettings_reports WHERE application_id = ?', r.id);
        for (const dc of db.all('SELECT * FROM lettings_decisions WHERE application_id = ?', r.id))
          db.run(`UPDATE lettings_decisions SET actor_user_id = '', actor_name = '', doc = ? WHERE id = ?`, JSON.stringify({ reasonCodes: J(dc.doc).reasonCodes || [], minimised: true }), dc.id);
        db.run(`UPDATE lettings_applications SET lead_user_id = 'deleted', viewing_id = NULL, current_report_id = NULL, doc = ?, updated_at = updated_at WHERE id = ?`,
          JSON.stringify({ title: d.title, area: d.area, mode: d.mode || 'full', minimised: true, minimisedOn: t }), r.id);
        out.unsuccessful++;
      }
      logRow('unsuccessful_application', 'minimised', out.unsuccessful, `${P.unsuccessfulApplicationMonths} months after the decision or withdrawal`);
      // 2. Successful applications (approved, no RentWatch tenancy): the answers go 6 months after the intended start
      // (or the approval, if no start was given).
      for (const r of db.all(`SELECT * FROM lettings_applications WHERE status = 'approved'`)) {
        const d = J(r.doc);
        if (d.answersDeleted) continue;
        const start = d.intendedStart && isISODate(d.intendedStart) ? d.intendedStart : isoFromMs(r.updated_at);
        if (addMonths(start, P.successfulApplicationMonthsAfterStart) >= t) continue;
        db.run(`UPDATE lettings_participants SET sections = ?, contact = NULL, rev = rev + 1, updated_at = ? WHERE application_id = ?`, sealer.seal('{}'), clock(), r.id);
        db.run('UPDATE lettings_applications SET doc = ? WHERE id = ?', JSON.stringify({ ...d, answersDeleted: true, answersDeletedOn: t }), r.id);
        out.successful++;
      }
      logRow('successful_application', 'answers_deleted', out.successful, `${P.successfulApplicationMonthsAfterStart} months after the tenancy start`);
      // 3. Invitations never accepted: 30 days after expiry or after the application ended, whichever is first.
      const dayMs = 864e5, lim = P.unacceptedInvitationDays * dayMs;
      for (const x of db.all(`SELECT p.id, p.invite_expires, a.status, a.updated_at FROM lettings_participants p JOIN lettings_applications a ON a.id = p.application_id WHERE p.status = 'invited'`)) {
        const ended = !R.ACTIVE_APPLICATION.includes(x.status);
        const from = Math.min(Number(x.invite_expires) || Infinity, ended ? Number(x.updated_at) : Infinity);
        if (from + lim < clock()) { db.run('DELETE FROM lettings_participants WHERE id = ?', x.id); out.invitations++; }
      }
      logRow('unaccepted_invitation', 'deleted', out.invitations, `${P.unacceptedInvitationDays} days after expiry or the end of the application`);
      // 4. Challenges: their text goes 3 years after closure.
      const cutC = clock() - P.challengeYearsAfterClosure * 365 * dayMs;
      for (const c of db.all(`SELECT id, doc FROM lettings_challenges WHERE status IN ('upheld','not_upheld') AND outcome_at < ?`, cutC)) {
        if (J(c.doc).deleted) continue;
        db.run('UPDATE lettings_challenges SET doc = ? WHERE id = ?', JSON.stringify({ deleted: true }), c.id); out.challenges++;
      }
      logRow('challenge', 'text_deleted', out.challenges, `${P.challengeYearsAfterClosure} years after closure`);
      // 5. Prospective-tenant accounts with no activity and nothing left on any application: warned by email, then deleted.
      const cutA = addMonths(t, -P.inactiveAccountMonths), wait = P.inactiveAccountWarningDays * dayMs;
      for (const u of db.all(`SELECT id, email, created_at FROM users WHERE org_id = ? AND role = 'tenant' AND tenancy_id IS NULL`, LETTINGS_ORG)) {
        if (db.get('SELECT id FROM lettings_participants WHERE user_id = ? LIMIT 1', u.id)) { db.run('DELETE FROM lettings_account_warnings WHERE user_id = ?', u.id); continue; }
        const last = Math.max(Number(u.created_at) || 0, Number(db.get('SELECT MAX(created_at) AS m FROM sessions WHERE user_id = ?', u.id)?.m) || 0);
        const warned = db.get('SELECT warned_at FROM lettings_account_warnings WHERE user_id = ?', u.id);
        if (isoFromMs(last) >= cutA || (warned && last > warned.warned_at)) { if (warned) db.run('DELETE FROM lettings_account_warnings WHERE user_id = ?', u.id); continue; }
        if (!warned) {
          db.run('INSERT INTO lettings_account_warnings (user_id, warned_at) VALUES (?,?)', u.id, clock());
          outbox.enqueue({ kind: 'lettings', channel: 'email', recipient: u.email, subject: 'Your RentWatch renter account will be deleted', body: `You have not used your RentWatch renter account for ${P.inactiveAccountMonths} months. We will delete it in ${P.inactiveAccountWarningDays} days. To keep it, sign in before then.\n\nOpen RentWatch: ${appLink('signin')}`, dedupe: 'lettings-inactive:' + u.id });
          out.accountsWarned++; continue;
        }
        if (warned.warned_at + wait > clock()) continue;
        if (db.get('SELECT id FROM enquiries WHERE user_id = ? LIMIT 1', u.id) || db.get('SELECT id FROM viewing_bookings WHERE user_id = ? LIMIT 1', u.id)) continue; // their own schedule (12 months after the advert closes)
        db.run('DELETE FROM sessions WHERE user_id = ?', u.id); db.run('DELETE FROM tokens WHERE user_id = ?', u.id);
        db.run('DELETE FROM lettings_account_warnings WHERE user_id = ?', u.id); db.run('DELETE FROM users WHERE id = ?', u.id);
        out.accountsDeleted++;
      }
      logRow('inactive_account', 'warned', out.accountsWarned, `${P.inactiveAccountMonths} months without activity`);
      logRow('inactive_account', 'deleted', out.accountsDeleted, `${P.inactiveAccountWarningDays} days after the warning`);
    });
    return out;
  }

  // Two-person money actions exist only in 'full' (demo) mode.
  if (full) {
    ops.onApproved('lettings_retention', (payload, who) => approveRetention(payload, who));
    ops.onApproved('lettings_refund_replacement', (payload, who) => approveReplacement(payload, who), { precheck: payload => { replacementCheck(payload); } });
    ops.onApproved('lettings_refund_alternate', (payload, who) => approveAlternate(payload, who), { precheck: (payload, who) => { alternatePrecheck(payload, who); } });
  }

  return {
    mode, retentionSweep, sandbox: sb, signup, resendVerification, apply, invite, claimInvite, saveSection, submit, setProperty, withdraw,
    offerReservation, renewQuote, checkout, ingest, processInbox, reconcile, proposeDeadline, acceptDeadline, startRefund, submitPayee, verifyPayee, requestBankTransfer, confirmTransfer, simulateTransfer, proposeRetention, rejectRetentionToRefund, creditConsent,
    staffReviewCheck, landlordRecordRtr, simulateCheck, disputeCheck, refreshReport, decide, resolveCondition, challenge, reviewChallenge,
    generateAdvice, updateTerms, recordDocItem, ackDocItem, issueAgreement, simulateSignature, moveInCheckout, recordProtection, moveIn, activate, postInitialRent,
    sweep, staffOverview, staffApplication, metrics, journalBalance, tenantState, landlordState, listingForApplicant, simulatePayment, simulateRefund,
    landlordApp, participantOf,
  };
}

/* ---------- routes ---------- */
// The only routes registered in 'applications' mode (release batch 2). Everything else (holding deposits, payments,
// refunds, bank details, checks, the report and its AI advice, conditions, property linking, tenancy, signatures,
// deposit protection, move-in, sandbox and sweep) is not registered there, so it answers 404.
export const APPLICATION_ROUTES = Object.freeze([
  'POST /api/lettings/signup', 'POST /api/lettings/resend-verification', 'GET /api/lettings/state', 'GET /api/lettings/listings/:id',
  'POST /api/lettings/applications', 'POST /api/lettings/applications/:id/participants', 'POST /api/lettings/invites/claim',
  'PATCH /api/lettings/participants/:id/sections/:section', 'POST /api/lettings/participants/:id/sections/:section',
  'POST /api/lettings/applications/:id/submit', 'POST /api/lettings/applications/:id/withdraw',
  'POST /api/lettings/applications/:id/decisions', 'POST /api/lettings/applications/:id/challenges',
  'GET /api/v1/ops/lettings', 'GET /api/v1/ops/lettings/applications/:id', 'POST /api/v1/ops/lettings/challenges/:id/review',
]);
// Registered only when Lettings is on: every route in 'full' (demo) mode, APPLICATION_ROUTES in 'applications' mode.
// Every write carries the X-RentWatch header (checked by app.js).
export function mountLettings({ route: addRoute, sroute: addStaffRoute, L, ops, demo, sendNow, mode = 'full' }) {
  const allowed = new Set(APPLICATION_ROUTES);
  const pick = add => (method, path, ...rest) => { if (mode === 'full' || allowed.has(`${method} ${path}`)) add(method, path, ...rest); };
  const route = pick(addRoute), sroute = pick(addStaffRoute);
  const ifMatch = req => { const h = req.headers['if-match']; return h === undefined ? undefined : String(h).replace(/"/g, ''); };
  route('POST', '/api/lettings/signup', async ({ body }) => { const r = await L.signup(body); await sendNow(); return r; }, { auth: false, bodyLimit: 4096 });
  route('POST', '/api/lettings/resend-verification', async ({ user }) => { const r = L.resendVerification(user); await sendNow(); return r; });
  route('GET', '/api/lettings/state', ({ user }) => (user.role === 'owner' ? L.landlordState(user) : L.tenantState(user)));
  route('GET', '/api/lettings/listings/:id', ({ user, params }) => L.listingForApplicant(user, params.id));
  route('POST', '/api/lettings/applications', ({ user, body }) => L.apply(user, body), { bodyLimit: 8192 });
  route('POST', '/api/lettings/applications/:id/participants', ({ user, params, body }) => L.invite(user, params.id, body));
  route('POST', '/api/lettings/invites/claim', ({ user, body }) => L.claimInvite(user, body.token));
  route('PATCH', '/api/lettings/participants/:id/sections/:section', ({ user, params, body }) => L.saveSection(user, params.id, params.section, body), { bodyLimit: 16384 });
  route('POST', '/api/lettings/participants/:id/sections/:section', ({ user, params, body }) => L.saveSection(user, params.id, params.section, body), { bodyLimit: 16384 });
  route('POST', '/api/lettings/applications/:id/submit', ({ user, params, body, req }) => L.submit(user, params.id, { ...body, rev: ifMatch(req) ?? body.rev }));
  route('POST', '/api/lettings/applications/:id/withdraw', ({ user, params, body }) => L.withdraw(user, params.id, body));
  route('POST', '/api/lettings/applications/:id/property', ({ user, params, body, req }) => L.setProperty(user, params.id, { ...body, rev: ifMatch(req) ?? body.rev }));
  route('POST', '/api/lettings/applications/:id/reservation', ({ user, params, body, req }) => L.offerReservation(user, params.id, { ...body, rev: ifMatch(req) ?? body.rev }));
  route('POST', '/api/lettings/reservations/:id/renew', ({ user, params }) => L.renewQuote(user, params.id));
  route('POST', '/api/lettings/reservations/:id/checkout', ({ user, params, body }) => L.checkout(user, params.id, body), { idempotent: true });
  route('POST', '/api/lettings/reservations/:id/deadline-agreements', ({ user, params, body }) => L.proposeDeadline(user, params.id, body));
  route('POST', '/api/lettings/deadline-agreements/:id/accept', ({ user, params }) => L.acceptDeadline(user, params.id));
  route('POST', '/api/lettings/reservations/:id/credit-consents', ({ user, params, body }) => L.creditConsent(user, params.id, body));
  route('POST', '/api/lettings/resolutions/:id/refund', ({ user, params, body }) => L.startRefund(user.name, params.id, { scope: { user }, reason: body.reason }));
  // D-0008: the lead tenant adds refund bank details (password entered again). Never logged.
  route('POST', '/api/lettings/resolutions/:id/payee', ({ user, params, body }) => L.submitPayee(user, params.id, body), { bodyLimit: 2048 });
  route('POST', '/api/lettings/resolutions/:id/retention', ({ user, params, body }) => L.proposeRetention(user, params.id, body));
  route('POST', '/api/lettings/checks/:id/right-to-rent', ({ user, params, body }) => L.landlordRecordRtr(user, params.id, body));
  route('POST', '/api/lettings/checks/:id/dispute', ({ user, params, body }) => L.disputeCheck(user, params.id, body));
  route('POST', '/api/lettings/applications/:id/decisions', ({ user, params, body, req }) => L.decide(user, params.id, body, ifMatch(req)), { idempotent: true, bodyLimit: 16384 });
  route('POST', '/api/lettings/applications/:id/condition', ({ user, params, body, req }) => L.resolveCondition(user, params.id, { ...body, rev: ifMatch(req) ?? body.rev }));
  route('POST', '/api/lettings/applications/:id/challenges', ({ user, params, body }) => L.challenge(user, params.id, body), { bodyLimit: 8192 });
  route('POST', '/api/lettings/applications/:id/advice', ({ user, params, body }) => L.generateAdvice(user, params.id, body));
  route('PATCH', '/api/lettings/tenancies/:id/draft-terms', ({ user, params, body, req }) => L.updateTerms(user, params.id, { ...body, rev: ifMatch(req) ?? body.rev }));
  route('POST', '/api/lettings/tenancies/:id/documents/:item', ({ user, params, body }) => L.recordDocItem(user, params.id, params.item, body));
  route('POST', '/api/lettings/tenancies/:id/documents/:item/ack', ({ user, params }) => L.ackDocItem(user, params.id, params.item));
  route('POST', '/api/lettings/tenancies/:id/signature-envelopes', ({ user, params, body, req }) => L.issueAgreement(user, params.id, { ...body, rev: ifMatch(req) ?? body.rev }));
  route('POST', '/api/lettings/tenancies/:id/sign', ({ user, params, body }) => L.simulateSignature(user, params.id, body));
  route('POST', '/api/lettings/tenancies/:id/move-in-checkout', ({ user, params, body }) => L.moveInCheckout(user, params.id, body), { idempotent: true });
  route('POST', '/api/lettings/tenancies/:id/deposit-protection', ({ user, params, body }) => L.recordProtection(user, params.id, body));
  route('POST', '/api/lettings/tenancies/:id/move-in', ({ user, params, body }) => L.moveIn(user, params.id, body));
  route('POST', '/api/lettings/tenancies/:id/activate', ({ user, params }) => L.activate(user, params.id));
  // Sandbox provider (demo mode only; the module isn't built outside it): signed webhook and the scenario buttons.
  route('POST', '/api/lettings/webhooks/sandbox', ({ rawBody, req }) => ({ ok: true, ...L.ingest(rawBody, req.headers['x-sandbox-signature']), processed: L.processInbox().length }), { auth: false, bodyLimit: 64 * 1024 });
  route('POST', '/api/lettings/sandbox/attempts/:id', ({ user, params, body }) => ({ ok: true, events: L.simulatePayment(user, params.id, String(body.scenario || '')) }));
  route('POST', '/api/lettings/sandbox/refunds/:id', ({ user, params, body }) => ({ ok: true, events: L.simulateRefund(user, params.id, String(body.outcome || '')) }));
  // In the demo the landlord drives the fictional verification provider for their own applications.
  route('POST', '/api/lettings/sandbox/checks/:id', ({ user, params, body }) => { if (user.role !== 'owner') throw notFound(); return { ok: true, events: L.simulateCheck(user, params.id, String(body.outcome || ''), body.facts || null) }; });
  route('POST', '/api/lettings/sweep', ({ user }) => { if (user.role !== 'owner' || !demo) throw notFound(); return L.sweep(); });
  // Staff (admin host only, through the staff API prefix).
  sroute('GET', '/api/v1/ops/lettings', ({ staff }) => L.staffOverview(staff));
  sroute('GET', '/api/v1/ops/lettings/applications/:id', ({ staff, params }) => L.staffApplication(staff, params.id));
  sroute('POST', '/api/v1/ops/lettings/checks/:id/review', ({ staff, params, body }) => L.staffReviewCheck(staff, params.id, body));
  sroute('POST', '/api/v1/ops/lettings/challenges/:id/review', ({ staff, params, body }) => L.reviewChallenge(staff, params.id, body));
  sroute('POST', '/api/v1/ops/lettings/resolutions/:id/refund', ({ staff, params, body }) => { ops.requireStaff(staff, 'finance', 'reviewer'); return L.startRefund('Finance team', params.id, { staff, reason: body.reason }); });
  sroute('POST', '/api/v1/ops/lettings/payees/:id/verify', ({ staff, params, body }) => L.verifyPayee(staff, params.id, body));
  sroute('POST', '/api/v1/ops/lettings/resolutions/:id/bank-transfer', ({ staff, params, body }) => L.requestBankTransfer(staff, params.id, body));
  sroute('POST', '/api/v1/ops/lettings/refunds/:id/statement-match', ({ staff, params, body }) => L.confirmTransfer(staff, params.id, body));
  sroute('POST', '/api/v1/ops/lettings/sandbox/transfers/:id', ({ staff, params, body }) => L.simulateTransfer(staff, params.id, body.outcome));
  sroute('POST', '/api/v1/ops/lettings/resolutions/:id/retention-approval', ({ staff, params, body }) => { ops.requireStaff(staff, 'compliance', 'reviewer', 'finance'); return ops.request(staff, 'lettings_retention', { resolutionId: params.id }, body.reason); });
  sroute('POST', '/api/v1/ops/lettings/resolutions/:id/retention-refuse', ({ staff, params }) => { ops.requireStaff(staff, 'compliance', 'reviewer'); return L.rejectRetentionToRefund(staff, params.id); });
  sroute('POST', '/api/v1/ops/lettings/sweep', ({ staff }) => { ops.requireStaff(staff, 'engineering', 'manager', 'finance', 'compliance', 'reviewer', 'verification'); return L.sweep(); });
}
