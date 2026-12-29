// Deleting a tenancy that never started (Founder request, 29 Dec 2026). Only a draft (set-up not finished, or held for
// tenant verification before activation) can go, and only while no money and no landlord signature is recorded on it:
// an active, ended, returned or archived tenancy is a record the landlord must keep.
//
// What goes, in one transaction: the tenancy and its set-up (documents, plans, holds, obligations, inventory bookings in
// its record), every invitation (the code stops working), queued messages for it, and everything tenant verification
// holds for it (verification.purgeTenancy). A tenant account made for this tenancy only is closed: sessions and links
// ended, sign-in details removed so the email can be invited again, and the tenant gets a short neutral email. After the
// commit, Stripe is asked to redact any identity session (the redaction hook; the sweep retries a failure). An audit
// entry keeps who deleted which address and when; nothing more about the tenant.
import { bad, conflict, notFound } from './repo.js';
import { now, contactRestricted } from '../shared/domain.js';

const SUPPORT = 'Contact RentWatch support if it was set up by mistake.';
const OPEN_ORDER = ['awaiting_payment', 'paid', 'kept'];

export function makeTenancyDelete({ db, repo, outbox, auth, ops, verification }) {
  const count = (sql, ...a) => Number(db.get(sql, ...a)?.n || 0);
  // Tenant accounts on this tenancy. One made for another tenancy too (never for a draft today) is left to support.
  const tenantUsers = t => {
    const ids = new Set(db.all(`SELECT id FROM users WHERE role = 'tenant' AND tenancy_id = ?`, t.id).map(r => r.id));
    if (t.tenantUser) ids.add(t.tenantUser);
    return [...ids].map(id => db.get('SELECT id, email, name, tenancy_id, revoked_at FROM users WHERE id = ?', id)).filter(Boolean);
  };
  const sharedElsewhere = (t, u) => (u.tenancy_id && u.tenancy_id !== t.id) ||
    db.all('SELECT id, doc FROM tenancies WHERE org_id = ? AND id <> ?', t.orgId, t.id).some(r => JSON.parse(r.doc).tenantUser === u.id);

  // Why this tenancy can't be deleted, in plain words with what to do instead; null when it can.
  function blocker(t) {
    if (t.status === 'active') return 'This tenancy is active, so it is kept as a record. To finish it, end the tenancy instead.';
    if (t.status !== 'draft') return 'This tenancy has ended, so it is kept as a record and can\u2019t be deleted.';
    if (count('SELECT COUNT(*) AS n FROM ledger WHERE tenancy_id = ?', t.id)) return `Money is recorded on this tenancy\u2019s rent account, so it is kept as a record. ${SUPPORT}`;
    if (count('SELECT COUNT(*) AS n FROM payments WHERE tenancy_id = ?', t.id) || count('SELECT COUNT(*) AS n FROM receipts WHERE tenancy_id = ?', t.id) || count('SELECT COUNT(*) AS n FROM payment_reports WHERE tenancy_id = ?', t.id))
      return `A payment has been made or reported for this tenancy, so it is kept as a record. ${SUPPORT}`;
    if (count('SELECT COUNT(*) AS n FROM payer_bindings WHERE tenancy_id = ?', t.id) || count('SELECT COUNT(*) AS n FROM collection_attempts WHERE tenancy_id = ?', t.id))
      return `Your tenant has set up a Direct Debit for this tenancy, so it is kept as a record. ${SUPPORT}`;
    if ((t.inventories || []).some(i => OPEN_ORDER.includes(i.order?.status))) return 'An inventory booking for this tenancy has been paid for or is waiting for payment. Cancel the booking first (a paid booking cancelled before the day is refunded), then delete the tenancy.';
    if ((t.repairs || []).some(r => OPEN_ORDER.includes(r.order?.status) || OPEN_ORDER.includes(r.quote?.order?.status))) return `A repair for this tenancy has been paid for, so it is kept as a record. ${SUPPORT}`;
    if ((t.insurance?.claims || []).length) return `An insurance claim is recorded on this tenancy, so it is kept as a record. ${SUPPORT}`;
    if (t.lettings) return `This tenancy came from a lettings application, and its records stay with that application. ${SUPPORT}`;
    if (t.verify?.agreement || ['agreed', 'signed', 'released'].includes(t.verify?.stage)) return `You have signed the tenancy agreement, so this tenancy is kept as a record. ${SUPPORT}`;
    if (t.verify?.reviewOpen) return 'Your tenant has asked you to review your decision. Record the outcome of the review first.';
    const v = verification?.deletionBlock(t);
    if (v === 'deposit') return `Your tenant\u2019s deposit has been paid or protected, so this tenancy is kept as a record. ${SUPPORT}`;
    if (v === 'signed') return `You have signed the tenancy agreement, so this tenancy is kept as a record. ${SUPPORT}`;
    if (count(`SELECT COUNT(*) AS n FROM cases WHERE tenancy_id = ? AND status NOT IN ('resolved','closed')`, t.id)) return `RentWatch\u2019s team has an open case on this tenancy. ${SUPPORT}`;
    if (tenantUsers(t).some(u => sharedElsewhere(t, u))) return `Your tenant\u2019s account is linked to another tenancy too. ${SUPPORT}`;
    return null;
  }

  // For the landlord's view: whether Delete is offered, why not, and whether a tenant account would be closed.
  function preview(t) {
    if (t.status !== 'draft') return null;
    const why = blocker(t);
    return why ? { ok: false, reason: why } : { ok: true, joined: tenantUsers(t).some(u => !u.revoked_at) };
  }

  // Inside the caller's transaction. Returns what was done (no personal data).
  function remove(user, tid, expectedRev) {
    const t = repo.load(String(tid));
    if (!t || user.role !== 'owner' || t.orgId !== user.org_id) throw notFound();
    if (expectedRev == null || Number(expectedRev) !== t.rev) throw conflict('This tenancy changed while you were looking at it. Check it again, then delete it.');
    const why = blocker(t);
    if (why) throw bad(why);
    const ts = now();
    const invites = Number(db.run('DELETE FROM invites WHERE tenancy_id = ?', t.id).changes);
    // Nothing queued for this tenancy goes out now (an invitation email still waiting, for example).
    db.run(`UPDATE outbox SET status = 'cancelled', last_error = 'Tenancy deleted', updated_at = ? WHERE tenancy_id = ? AND status = 'queued'`, ts, t.id);
    const bookings = (t.inventories || []).filter(i => i.status === 'booked').length;
    const ver = verification ? verification.purgeTenancy(t.id) : { pending: [] };
    let closed = 0, told = 0;
    for (const u of tenantUsers(t)) {
      if (u.revoked_at) continue;
      // A short neutral note, only to a tenant who had joined (never while contact is paused or restricted).
      if (u.email && !contactRestricted(t)) {
        outbox.enqueue({ orgId: t.orgId, kind: 'tenancy_deleted', channel: 'email', recipient: u.email, dedupe: 'tenancy-deleted:' + t.id + ':' + u.id,
          subject: 'Your tenancy set-up has been cancelled',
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
    for (const sql of ['DELETE FROM documents WHERE tenancy_id = ?', 'DELETE FROM plans WHERE tenancy_id = ?', 'DELETE FROM holds WHERE tenancy_id = ?', 'DELETE FROM obligations WHERE tenancy_id = ?']) db.run(sql, t.id);
    const res = db.run('DELETE FROM tenancies WHERE id = ? AND rev = ?', t.id, t.rev);
    if (Number(res.changes) !== 1) throw conflict('This tenancy changed while you were looking at it. Check it again, then delete it.');
    const parts = [invites && 'invitation cancelled', bookings && `${bookings} inventory booking${bookings === 1 ? '' : 's'} cancelled`, closed && 'the tenant\u2019s account closed' + (told ? ' and they were told by email' : ''), ver.removed && 'verification records deleted'].filter(Boolean);
    repo.audit({ orgId: t.orgId, tid: t.id, actor: user.name, text: `Tenancy at ${t.address || 'a new home'} deleted before it started${parts.length ? ' (' + parts.join('; ') + ')' : ''}.` });
    ops?.audit(user.id, 'tenancy.deleted', t.id, `draft tenancy deleted by the landlord${closed ? '; tenant account closed' : ''}`);
    return { result: { deleted: true, id: t.id, accountClosed: closed > 0, tenantTold: told > 0 }, pendingRedaction: ver.pending };
  }

  return { blocker, preview, remove };
}
