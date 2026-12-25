// For Investors and For Developers: public entry points, built from the Rent Watch developer documents (24 Dec 2026).
//
// Live now (switches on by default):
//   - investor education: a clearly fictional worked example, computed from src/shared/develop.js;
//   - investor updates: opt-in recorded separately from any identity, confirmed by email, with one-click unsubscribe;
//   - developer access requests (F01): a neutral receipt, no duplicate open cases, a case for verification staff.
// Built but switched off (each by its own operations switch; turning one on needs two people and, before that, the
// legal, compliance and partner decisions in the launch checklist, gates C to F):
//   - offers (approved content, audience, validity), eligibility decisions from a partner, orders with atomic
//     availability, holdings only after the partner confirms issue, distributions as declared/paid records.
// There is no route that takes investor money. Sign-in, a private link or an acknowledgement alone never unlocks an offer.
import { createHash, randomBytes } from 'node:crypto';
import { uid, bad, conflict, notFound, HttpError } from './repo.js';
import { now } from '../shared/domain.js';
import { EXAMPLE, exampleFigures, allocate } from '../shared/develop.js';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS investor_updates (
  id TEXT PRIMARY KEY, email_digest TEXT NOT NULL UNIQUE, email TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending','confirmed','unsubscribed')),
  confirm_hash TEXT, stop_hash TEXT NOT NULL, consent_version TEXT NOT NULL, created_at INTEGER NOT NULL, confirmed_at INTEGER, stopped_at INTEGER
);
CREATE TABLE IF NOT EXISTS developer_requests (
  id TEXT PRIMARY KEY, email_digest TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, role TEXT NOT NULL, company TEXT NOT NULL,
  company_number TEXT, stage TEXT NOT NULL, privacy_version TEXT NOT NULL, status TEXT NOT NULL, case_id TEXT, created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS developer_requests_open ON developer_requests(email_digest) WHERE status IN ('pending','corrections');
CREATE TABLE IF NOT EXISTS offers (
  id TEXT PRIMARY KEY, version INTEGER NOT NULL, issuer TEXT NOT NULL, instrument TEXT NOT NULL, audience TEXT NOT NULL, jurisdiction TEXT NOT NULL,
  channel TEXT NOT NULL, copy_hash TEXT NOT NULL, approver TEXT NOT NULL, valid_until INTEGER NOT NULL, units_total INTEGER NOT NULL,
  units_remaining INTEGER NOT NULL CHECK (units_remaining >= 0), unit_price INTEGER NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS investor_eligibility (
  id TEXT PRIMARY KEY, investor_ref TEXT NOT NULL, offer_id TEXT NOT NULL, partner_ref TEXT NOT NULL UNIQUE, decision TEXT NOT NULL,
  category TEXT, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS investor_orders (
  id TEXT PRIMARY KEY, investor_ref TEXT NOT NULL, offer_id TEXT NOT NULL, offer_version INTEGER NOT NULL, units INTEGER NOT NULL, price INTEGER NOT NULL,
  state TEXT NOT NULL, partner_ref TEXT UNIQUE, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS investor_holdings (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL UNIQUE, investor_ref TEXT NOT NULL, offer_id TEXT NOT NULL, units INTEGER NOT NULL,
  register_ref TEXT NOT NULL, issued_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS partner_events (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, event_id TEXT NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL, received_at INTEGER NOT NULL, UNIQUE (provider, event_id)
);
`;
const sha = s => createHash('sha256').update(String(s).trim().toLowerCase()).digest('hex');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const CONSENT_VERSION = 'investor-updates-2026-12';
export const PRIVACY_VERSION = 'developer-access-2026-12';

export function makeInvestments(db, { ops, outbox, publicUrl = '', clock = now }) {
  db.exec(SCHEMA);
  const need = key => { if (!ops.isOn(key)) throw new HttpError(403, 'This is not available.'); };

  /* ---------- public education ---------- */
  function example() {
    need('investor_education');
    const f = exampleFigures();
    return { label: EXAMPLE.label, scheme: EXAMPLE.scheme, costs: EXAMPLE.costs, sources: EXAMPLE.sources, contingencyBp: EXAMPLE.contingencyBp,
      base: f.base, downside: f.downside, cash: f.cash, operation: { ...EXAMPLE.operation, ...f.op }, tranche: { ...EXAMPLE.tranche, units: f.units },
      allocationExample: { requested: 25, remaining: 20, result: allocate({ trancheUnits: f.units, unitPrice: EXAMPLE.tranche.unitPrice, remaining: 20, requested: 25 }) },
      risks: EXAMPLE.risks, available: false };
  }

  /* ---------- updates opt-in (F19) ---------- */
  // Neutral response either way, so the form never reveals whether an address is already subscribed.
  function subscribe({ email, consent }) {
    need('investor_updates');
    const e = String(email || '').trim();
    if (!EMAIL.test(e) || e.length > 200) throw bad('Enter a valid email address.');
    if (consent !== true) throw bad('Tick the box to agree to receive updates.');
    const d = sha(e), existing = db.get('SELECT * FROM investor_updates WHERE email_digest = ?', d);
    if (existing?.status === 'confirmed') return { ok: true };
    const confirm = randomBytes(24).toString('base64url'), stop = randomBytes(24).toString('base64url');
    if (existing) db.run(`UPDATE investor_updates SET status = 'pending', confirm_hash = ?, stop_hash = ?, consent_version = ? WHERE id = ?`, sha(confirm), sha(stop), CONSENT_VERSION, existing.id);
    else db.run(`INSERT INTO investor_updates (id, email_digest, email, status, confirm_hash, stop_hash, consent_version, created_at) VALUES (?,?,?, 'pending', ?,?,?,?)`, 'iu_' + uid(), d, e, sha(confirm), sha(stop), CONSENT_VERSION, clock());
    outbox.enqueue({ kind: 'investorConfirm', channel: 'email', recipient: e, subject: 'Confirm RentWatch investor updates',
      body: `Confirm: ${publicUrl}/#for-investors?confirm=${confirm}\nIf you didn't ask for this, ignore this email.\nUnsubscribe at any time: ${publicUrl}/#for-investors?stop=${stop}`, dedupe: 'iu-confirm:' + sha(confirm) });
    return { ok: true, ...(ops.demo ? { demo: { confirm, stop } } : {}) };
  }
  function confirmUpdates(token) {
    const r = token && db.get('SELECT * FROM investor_updates WHERE confirm_hash = ?', sha(token));
    if (!r || r.status === 'unsubscribed') throw bad('This link is not valid.');
    db.run(`UPDATE investor_updates SET status = 'confirmed', confirm_hash = NULL, confirmed_at = ? WHERE id = ?`, clock(), r.id);
    return { ok: true };
  }
  // Support can unsubscribe a visitor without creating any investor profile.
  function stopUpdates(token, { byEmail, staff } = {}) {
    let r;
    if (byEmail) { ops.requireStaff(staff, 'support', 'compliance'); r = db.get('SELECT * FROM investor_updates WHERE email_digest = ?', sha(byEmail)); }
    else r = token && db.get('SELECT * FROM investor_updates WHERE stop_hash = ?', sha(token));
    if (r) db.run(`UPDATE investor_updates SET status = 'unsubscribed', stopped_at = ? WHERE id = ?`, clock(), r.id);
    return { ok: true };
  }

  /* ---------- developer access requests (F01) ---------- */
  function requestAccess(body) {
    need('developer_writes');
    const f = k => String(body[k] || '').trim();
    const missing = ['name', 'email', 'role', 'company', 'stage'].filter(k => !f(k));
    if (missing.length) throw bad('Complete: ' + missing.join(', ') + '.');
    if (!EMAIL.test(f('email'))) throw bad('Enter a valid work email.');
    if (body.privacy !== PRIVACY_VERSION) throw bad('Read and acknowledge the privacy notice.');
    const d = sha(f('email'));
    if (db.get(`SELECT id FROM developer_requests WHERE email_digest = ? AND status IN ('pending','corrections')`, d)) return { received: true }; // no duplicate, no disclosure
    const id = 'dr_' + uid();
    const c = ops.openCase({ key: 'dev-access:' + d, type: 'developer_access', team: 'developers', priority: 'P2', title: 'Developer access request',
      reason: `${f('company')} (${f('role')}), stage: ${f('stage')}. Verify incorporation and the applicant's authority; a registry match alone can't approve.`, subject: { type: 'developer_request', id } });
    db.run(`INSERT INTO developer_requests (id, email_digest, name, email, role, company, company_number, stage, privacy_version, status, case_id, created_at) VALUES (?,?,?,?,?,?,?,?,?, 'pending', ?, ?)`,
      id, d, f('name'), f('email'), f('role'), f('company'), f('companyNumber') || null, f('stage'), PRIVACY_VERSION, c.id, clock());
    outbox.enqueue({ kind: 'developerReceipt', channel: 'email', recipient: f('email'), subject: 'We received your RentWatch request', body: 'Thank you. We review requests by hand and will reply by email.', dedupe: 'dev-receipt:' + id });
    return { received: true };
  }

  /* ---------- partner-controlled investment (off) ---------- */
  // Each step re-checks its switch and the offer's approval, audience and validity. All default off.
  function liveOffer(offerId, { audience }) {
    need('live_offers');
    const o = db.get('SELECT * FROM offers WHERE id = ?', offerId);
    if (!o || o.status !== 'approved' || o.valid_until < clock() || o.audience !== audience) throw notFound();
    return o;
  }
  // F23: atomic availability. A request for more units than remain is declined whole.
  function placeOrder({ investorRef, offerId, units, audience, eligibilityRef }) {
    need('commitments');
    return db.tx(() => {
      const o = liveOffer(offerId, { audience });
      const el = db.get(`SELECT * FROM investor_eligibility WHERE partner_ref = ? AND investor_ref = ? AND offer_id = ? AND decision = 'eligible'`, eligibilityRef, investorRef, offerId);
      if (!el || el.expires_at < clock()) throw conflict('The partner has not confirmed eligibility, or it has expired.');
      const a = allocate({ trancheUnits: o.units_total, unitPrice: o.unit_price, remaining: o.units_remaining, requested: Number(units) });
      if (!a.ok) throw conflict(a.reason);
      const res = db.run('UPDATE offers SET units_remaining = units_remaining - ? WHERE id = ? AND units_remaining >= ?', a.units, o.id, a.units);
      if (!Number(res.changes)) throw conflict('Availability changed. Refresh and try again.');
      const id = 'io_' + uid();
      db.run(`INSERT INTO investor_orders (id, investor_ref, offer_id, offer_version, units, price, state, created_at, updated_at) VALUES (?,?,?,?,?,?, 'pending', ?, ?)`, id, investorRef, o.id, o.version, a.units, o.unit_price, clock(), clock());
      return { id, state: 'pending', cost: a.cost };
    });
  }
  // F24: only the partner's verified event changes an order; a holding exists only after issue with a register
  // reference. Mismatches open a priority case; nothing is retried blindly.
  function partnerEvent(provider, ev) {
    need('holdings');
    return db.tx(() => {
      try { db.run('INSERT INTO partner_events (id, provider, event_id, type, payload, received_at) VALUES (?,?,?,?,?,?)', 'pe_' + uid(), provider, ev.id, ev.type, JSON.stringify(ev), clock()); }
      catch (e) { if (/UNIQUE/.test(e.message)) return { duplicate: true }; throw e; }
      const ord = db.get('SELECT * FROM investor_orders WHERE id = ?', ev.order);
      if (!ord) { ops.openCase({ key: 'partner-unmatched:' + ev.id, type: 'partner_mismatch', team: 'investors', priority: 'P1', title: 'Partner event without an order', reason: 'Reconcile with the partner.' }); return { quarantined: true }; }
      if (ev.type === 'issued') {
        if (!ev.registerRef || ev.units !== ord.units) { ops.openCase({ key: 'partner-mismatch:' + ord.id, type: 'partner_mismatch', team: 'investors', priority: 'P1', title: 'Issue does not match the order', reason: 'Money may have cleared without matching units. Never invent a holding.' }); return { quarantined: true }; }
        db.run(`UPDATE investor_orders SET state = 'issued', partner_ref = ?, updated_at = ? WHERE id = ?`, ev.id, clock(), ord.id);
        db.run('INSERT OR IGNORE INTO investor_holdings (id, order_id, investor_ref, offer_id, units, register_ref, issued_at) VALUES (?,?,?,?,?,?,?)', 'ih_' + uid(), ord.id, ord.investor_ref, ord.offer_id, ord.units, ev.registerRef, clock());
        return { state: 'issued' };
      }
      if (ev.type === 'cancelled') {
        db.run(`UPDATE investor_orders SET state = 'cancelled', updated_at = ? WHERE id = ? AND state = 'pending'`, clock(), ord.id);
        db.run('UPDATE offers SET units_remaining = units_remaining + ? WHERE id = ?', ord.units, ord.offer_id);
        return { state: 'cancelled' };
      }
      return { ignored: ev.type };
    });
  }

  return { example, subscribe, confirmUpdates, stopUpdates, requestAccess, liveOffer, placeOrder, partnerEvent };
}
