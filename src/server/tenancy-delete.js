// Deleting a tenancy (Founder decisions, 29 Dec 2026).
//
// A tenancy can be deleted only when it is NOT active and has NO payment record at all: no payment on its rent account,
// no payment made or reported in RentWatch, no receipt, no Direct Debit set up or collected and no deposit payment. That
// holds for one that never started (a draft, or referred at the first set-up step) and for one that has ended (keys
// back) alike. Active and paid-on tenancies show Delete disabled with LOCKED reasons; the server refuses with the same
// words (409). Other refusals (a landlord-signed agreement, the deposit still protected, an open case, claim or review,
// a lettings tenancy, a tenant account used for another tenancy, ...) are explained when Delete is pressed.
//
// The landlord gives a reason (REASONS; "Other" needs an explanation). One transaction removes the tenancy and its
// records (rent charges, documents, plans, holds, obligations, invitations, messages, its activity entries, RentWatch's
// handling of its inventory and repair bookings with the staff notes on them and on its tenant, and everything tenant
// verification holds for it). A refund RentWatch still owes on a booking it cancelled keeps the tenancy until it is sent. A tenant account made for this tenancy only is closed: sessions and
// links ended, sign-in details removed so the email can be invited again, and the tenant gets a short neutral email.
// After the commit, Stripe is asked to redact any identity session (the sweep retries a failure). One activity entry
// is kept for the landlord's Activity log in Settings: who, when, the address and the reason (no tenant details), plus
// a staff audit entry.
import { bad, conflict, notFound } from './repo.js';
import { now, contactRestricted } from '../shared/domain.js';
import { REFUND_OWED } from './commands.js';

const SUPPORT = 'Contact RentWatch support if it was set up by mistake.';
const OPEN_ORDER = ['awaiting_payment', 'paid', 'kept'];
export const LOCKED = {
  active: 'You can delete this tenancy once it has ended and has no payment records.',
  paid: 'Tenancies with payment records can\u2019t be deleted.',
};
export const REASONS = { mistake: 'Set up by mistake', not_ahead: 'Tenant didn\u2019t go ahead', duplicate: 'Duplicate', other: 'Other' };
const CHANGED = 'This tenancy changed while you were looking at it. Check it again, then delete it.';

const stageOf = t => (t.status === 'active' ? 'active' : t.status === 'draft' || t.status === 'referred' ? 'draft' : 'ended');

export function makeTenancyDelete({ db, repo, outbox, auth, ops, verification, viewLog = null, requests = () => null }) {
  const count = (sql, ...a) => Number(db.get(sql, ...a)?.n || 0);
  // Tenant accounts on this tenancy.
  const tenantUsers = t => {
    const ids = new Set(db.all(`SELECT id FROM users WHERE role = 'tenant' AND tenancy_id = ?`, t.id).map(r => r.id));
    if (t.tenantUser) ids.add(t.tenantUser);
    return [...ids].map(id => db.get('SELECT id, email, name, tenancy_id, revoked_at FROM users WHERE id = ?', id)).filter(Boolean);
  };
  const sharedElsewhere = (t, u) => (u.tenancy_id && u.tenancy_id !== t.id) ||
    db.all('SELECT id, doc FROM tenancies WHERE org_id = ? AND id <> ?', t.orgId, t.id).some(r => JSON.parse(r.doc).tenantUser === u.id);

  // Any payment record at all on this tenancy.
  const hasPaymentRecord = t =>
    count(`SELECT COUNT(*) AS n FROM ledger WHERE tenancy_id = ? AND type = 'receipt'`, t.id) > 0 ||
    count('SELECT COUNT(*) AS n FROM payments WHERE tenancy_id = ?', t.id) > 0 ||
    count('SELECT COUNT(*) AS n FROM receipts WHERE tenancy_id = ?', t.id) > 0 ||
    count('SELECT COUNT(*) AS n FROM payment_reports WHERE tenancy_id = ?', t.id) > 0 ||
    count('SELECT COUNT(*) AS n FROM payer_bindings WHERE tenancy_id = ?', t.id) > 0 ||
    count('SELECT COUNT(*) AS n FROM collection_attempts WHERE tenancy_id = ?', t.id) > 0 ||
    (!!verification && count('SELECT COUNT(*) AS n FROM tv_deposits WHERE tenancy_id = ? AND paid_at IS NOT NULL', t.id) > 0) ||
    !!t.depositReturn?.repaid;

  // Why Delete is disabled outright (shown as the button's tooltip); null when it may be offered.
  function locked(t) {
    if (stageOf(t) === 'active') return LOCKED.active;
    if (hasPaymentRecord(t)) return LOCKED.paid;
    return null;
  }

  // Anything else that keeps it, in plain words with what to do first; null when it can go.
  function blocker(t) {
    const lock = locked(t);
    if (lock) return lock;
    const ended = stageOf(t) === 'ended';
    if (!ended && count('SELECT COUNT(*) AS n FROM ledger WHERE tenancy_id = ?', t.id)) return `Money is recorded on this tenancy\u2019s rent account, so it is kept as a record. ${SUPPORT}`;
    // A full refund RentWatch owes for a booking it cancelled (terms B7) stays on record until it has been sent.
    if ([...(t.inventories || []).map(i => i.order), ...(t.repairs || []).flatMap(r => [r.order, r.quote?.order])].some(o => REFUND_OWED.includes(o?.status))) return `RentWatch is refunding you for a booking it cancelled on this tenancy, and the refund hasn\u2019t been sent yet. You can delete the tenancy once it has been sent. ${SUPPORT}`;
    if ((t.inventories || []).some(i => OPEN_ORDER.includes(i.order?.status) && (!ended || i.status === 'booked'))) return 'An inventory booking for this tenancy has been paid for or is waiting for payment. Cancel the booking first (a paid booking cancelled before the day is refunded), then delete the tenancy.';
    if ((t.repairs || []).some(r => ['booked', 'approved'].includes(r.status) || r.order?.status === 'awaiting_payment' || r.quote?.order?.status === 'awaiting_payment')) return 'A repair on this tenancy still has a contractor booked or a payment waiting. Record it as done or cancel it first, then delete the tenancy.';
    if (!ended && (t.repairs || []).some(r => OPEN_ORDER.includes(r.order?.status) || OPEN_ORDER.includes(r.quote?.order?.status))) return `A repair for this tenancy has been paid for, so it is kept as a record. ${SUPPORT}`;
    if (!ended && (t.insurance?.claims || []).length) return `An insurance claim is recorded on this tenancy, so it is kept as a record. ${SUPPORT}`;
    if ((t.insurance?.claims || []).some(c => c.status !== 'closed')) return 'An insurance claim on this tenancy is still open. Close it on the Insurance tab first, then delete the tenancy.';
    if (t.lettings) return `This tenancy came from a lettings application, and its records stay with that application. ${SUPPORT}`;
    if (t.verify?.agreement || ['agreed', 'signed', 'released'].includes(t.verify?.stage)) return `You have signed the tenancy agreement, so this tenancy is kept as a record. ${SUPPORT}`;
    if (t.verify?.reviewOpen) return 'Your tenant has asked you to review your decision. Record the outcome of the review first.';
    const v = verification?.deletionBlock(t);
    if (v === 'deposit') return `Your tenant\u2019s deposit has been paid or protected, so this tenancy is kept as a record. ${SUPPORT}`;
    if (v === 'signed') return `You have signed the tenancy agreement, so this tenancy is kept as a record. ${SUPPORT}`;
    if (ended && t.deposit > 0 && !t.depositMoved && t.depositReturn?.status !== 'repaid') return 'The deposit is still protected: it hasn\u2019t been returned yet. Record the deposit return first, then delete the tenancy.';
    if (count(`SELECT COUNT(*) AS n FROM cases WHERE tenancy_id = ? AND status NOT IN ('resolved','closed')`, t.id)) return `RentWatch\u2019s team has an open case on this tenancy. ${ended ? 'Wait until it is resolved, then delete the tenancy.' : SUPPORT}`;
    const L = t.legal || {};
    if (ended && L.filing && !(L.enf?.confirmed || L.surrender)) return 'A possession claim at court is still open on this tenancy. Record the court\u2019s outcome and close the claim first, then delete the tenancy.';
    if (tenantUsers(t).some(u => sharedElsewhere(t, u))) return `Your tenant\u2019s account is linked to another tenancy too. ${SUPPORT}`;
    return null;
  }

  // For the landlord's view: { ok, joined } when Delete is offered; { ok: false, locked: true, reason } when it is shown
  // disabled (active, or payment records); { ok: false, reason } when pressing it explains what to do first.
  function preview(t) {
    const lock = locked(t);
    if (lock) return { ok: false, locked: true, reason: lock };
    const why = blocker(t);
    return why ? { ok: false, reason: why } : { ok: true, joined: tenantUsers(t).some(u => !u.revoked_at) };
  }

  // The landlord's reason: one of REASONS; "Other" needs an explanation (up to 500 characters).
  function reasonOf(body) {
    const code = String(body?.reason || '');
    if (!REASONS[code]) throw bad('Choose why you are deleting this tenancy.');
    const detail = String(body?.detail ?? '').trim().replace(/\s+/g, ' ');
    if (detail.length > 500) throw bad('Keep the explanation to 500 characters.');
    if (code === 'other' && !detail) throw bad('Say why you are deleting this tenancy.');
    return { code, label: REASONS[code], detail };
  }

  // Inside the caller's transaction. Returns what was done (no personal data).
  function remove(user, tid, body = {}) {
    const t = repo.load(String(tid));
    if (!t || user.role !== 'owner' || t.orgId !== user.org_id) throw notFound();
    const lock = locked(t);
    if (lock) throw conflict(lock);
    if (body.rev == null || Number(body.rev) !== t.rev) throw conflict(CHANGED);
    const why = blocker(t);
    if (why) throw conflict(why);
    const reason = reasonOf(body);
    const ts = now(), stage = stageOf(t);
    const invites = Number(db.run('DELETE FROM invites WHERE tenancy_id = ?', t.id).changes);
    // Nothing queued for this tenancy goes out now (an invitation email still waiting, for example).
    db.run(`UPDATE outbox SET status = 'cancelled', last_error = 'Tenancy deleted', updated_at = ? WHERE tenancy_id = ? AND status = 'queued'`, ts, t.id);
    const bookings = (t.inventories || []).filter(i => i.status === 'booked').length;
    const ver = verification ? verification.purgeTenancy(t.id) : { pending: [], removed: 0 };
    let closed = 0, told = 0;
    for (const u of tenantUsers(t)) {
      if (u.revoked_at) continue;
      // A short neutral note, only to a tenant who had joined (never while contact is paused or restricted).
      if (u.email && !contactRestricted(t)) {
        outbox.enqueue(stage === 'ended'
          ? { orgId: t.orgId, kind: 'tenancy_deleted', channel: 'email', recipient: u.email, dedupe: 'tenancy-deleted:' + t.id + ':' + u.id, subject: 'Your RentWatch account has been closed',
            body: `Your tenancy at ${t.address || 'the home'} has ended, and ${t.orgName || 'your landlord'} has removed it from RentWatch.\n\nYour RentWatch account for it has been closed. You don\u2019t need to do anything. If you have a question, contact your landlord.` }
          : { orgId: t.orgId, kind: 'tenancy_deleted', channel: 'email', recipient: u.email, dedupe: 'tenancy-deleted:' + t.id + ':' + u.id, subject: 'Your tenancy set-up has been cancelled',
            body: `${t.orgName || 'Your landlord'} has cancelled the set-up of the tenancy at ${t.address || 'the home'} in RentWatch.\n\nYour RentWatch account for it has been closed, and the details and documents you added for it are being deleted. You don\u2019t need to do anything. If you have a question, contact your landlord.` });
        told++;
      }
      auth.endAllSessions(u.id);
      db.run('DELETE FROM tokens WHERE user_id = ?', u.id);
      if (verification) db.run('DELETE FROM tv_stepups WHERE user_id = ?', u.id);
      db.run(`UPDATE users SET revoked_at = ?, email = ?, name = 'Closed account', pw_hash = '!', phone = NULL, totp_secret = NULL, totp_pending = NULL, totp_step = NULL WHERE id = ?`,
        ts, `closed-${u.id}@closed.invalid`, u.id);
      closed++;
    }
    // Its records (no payment tables: a tenancy with a payment record is never deleted). Its own activity entries go
    // too; the deletion entry below is the one kept.
    const charges = Number(db.run('DELETE FROM ledger WHERE tenancy_id = ?', t.id).changes);
    const docs = Number(db.run('DELETE FROM documents WHERE tenancy_id = ?', t.id).changes);
    // Who opened the tenant's details goes with the tenancy record.
    if (viewLog) viewLog.purge(t.id); else db.run('DELETE FROM tenant_views WHERE tenancy_id = ?', t.id);
    // RentWatch's handling of its bookings (service_requests) and the staff notes on them go with the tenancy record,
    // and so do staff notes on its tenant (privacy notice s.8). The staff audit (who opened or changed what) is kept.
    const svc = requests()?.purgeTenancy(t) || { rows: 0, notes: 0 };
    const tenantNotes = Number(db.run(`DELETE FROM staff_notes WHERE subject_kind = 'tenant' AND subject_id = ?`, t.id).changes);
    for (const sql of ['DELETE FROM plans WHERE tenancy_id = ?', 'DELETE FROM holds WHERE tenancy_id = ?', 'DELETE FROM obligations WHERE tenancy_id = ?', 'DELETE FROM audit WHERE tenancy_id = ?']) db.run(sql, t.id);
    if (stage === 'ended') db.run(`DELETE FROM outbox WHERE tenancy_id = ?`, t.id);
    const res = db.run('DELETE FROM tenancies WHERE id = ? AND rev = ?', t.id, t.rev);
    if (Number(res.changes) !== 1) throw conflict(CHANGED);
    const parts = [invites && 'invitation cancelled', bookings && `${bookings} inventory booking${bookings === 1 ? '' : 's'} cancelled`, charges && `${charges} rent charge${charges === 1 ? '' : 's'}`,
      docs && `${docs} document${docs === 1 ? '' : 's'}`, closed && 'the tenant\u2019s account closed' + (told ? ' and they were told by email' : ''), ver.removed && 'verification records deleted'].filter(Boolean);
    const said = reason.detail ? (reason.code === 'other' ? reason.detail : `${reason.label}: ${reason.detail}`) : reason.label;
    repo.audit({ orgId: t.orgId, tid: t.id, actor: user.name,
      text: `Tenancy at ${t.address || 'a new home'} deleted ${stage === 'ended' ? 'after it ended' : 'before it started'}. Reason: ${said.replace(/[.\s]+$/, '')}.${parts.length ? ' (' + parts.join('; ') + '.)' : ''}` });
    ops?.audit(user.id, 'tenancy.deleted', t.id, `${stage === 'ended' ? 'ended' : 'draft'} tenancy deleted by the landlord; reason: ${reason.label}${closed ? '; tenant account closed' : ''}${svc.rows || svc.notes || tenantNotes ? `; ${svc.rows} booking handling record(s) and ${svc.notes + tenantNotes} staff note(s) deleted` : ''}`);
    return { result: { deleted: true, id: t.id, accountClosed: closed > 0, tenantTold: told > 0 }, pendingRedaction: ver.pending };
  }

  // The landlord's Activity log (Settings): every activity entry of their organisation, newest first, a page at a time.
  function activity(user, { offset = 0, limit = 100 } = {}) {
    if (user.role !== 'owner') throw notFound();
    const off = Math.max(0, Math.floor(Number(offset) || 0)), lim = Math.min(200, Math.max(1, Math.floor(Number(limit) || 100)));
    const rows = db.all('SELECT a.id, a.tenancy_id, a.actor, a.text, a.at FROM audit a WHERE a.org_id = ? ORDER BY a.at DESC, a.id DESC LIMIT ? OFFSET ?', user.org_id, lim + 1, off);
    const addr = new Map();
    const where = tid => {
      if (!tid) return '';
      if (!addr.has(tid)) { const r = db.get('SELECT doc FROM tenancies WHERE id = ?', tid); addr.set(tid, r ? JSON.parse(r.doc).address || 'New tenancy' : ''); }
      return addr.get(tid);
    };
    return { entries: rows.slice(0, lim).map(r => ({ id: r.id, at: r.at, actor: r.actor, text: r.text, address: where(r.tenancy_id), deleted: !where(r.tenancy_id) && /^Tenancy at .* deleted/.test(r.text) })), more: rows.length > lim, offset: off };
  }

  return { blocker, preview, remove, activity };
}
