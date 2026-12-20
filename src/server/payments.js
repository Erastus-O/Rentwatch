// Rent payments made inside RentWatch. A tenant starts a payment; the payment provider confirms it
// with a signed event; only then is a receipt added to the rent account. RentWatch never holds the
// money itself: the provider holds it for the landlord (their wallet, see wallet.js) until they withdraw it.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { now, T0, hourNow, pence, gbp, fD, bal, nextDue, dayDiff, activeHolds, payLabel, maxPayment, MIN_PAYMENT, SAFE_HOURS } from '../shared/domain.js';
import { uid, bad, conflict, notFound, HttpError } from './repo.js';
import { notifyOwner } from './settings.js';

const STALE_MS = 30 * 60e3; // an unfinished checkout older than this is treated as abandoned

export function makePayments(db, repo, { demo, secret, outbox, settings }) {
  const row = r => ({ id: r.id, tenancyId: r.tenancy_id, amount: r.amount, method: r.method, status: r.status, failure: r.failure || '', t: r.created_at, updated: r.updated_at });
  const forTenancy = tid => db.all('SELECT * FROM payments WHERE tenancy_id = ? ORDER BY created_at DESC LIMIT 50', tid).map(row);

  function create(user, tid, body) {
    if (user.role !== 'tenant' || user.tenancy_id !== tid) throw notFound();
    const t = repo.load(tid);
    if (!t || t.status !== 'active') throw bad('Payments are only possible on an active tenancy.');
    const cfg = settings.payConfig(t.orgId);
    if (!cfg.enabled) throw bad("Your landlord hasn't switched on payments in RentWatch yet. Pay the way you usually do.");
    if (!cfg.methods.includes(body.method)) throw bad('Choose one of the payment methods offered.');
    const amount = pence(body.amount);
    if (!Number.isFinite(amount) || amount < MIN_PAYMENT) throw bad(`Enter an amount of at least ${gbp(MIN_PAYMENT)}.`);
    if (amount > maxPayment(t)) throw bad(`The most you can pay at once is ${gbp(maxPayment(t))}: what you owe plus one month's rent.`);
    if (!demo) throw new HttpError(503, "Online payments aren't switched on in this build yet.");
    return db.tx(() => {
      const open = db.get(`SELECT * FROM payments WHERE tenancy_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1`, tid);
      if (open && now() - open.created_at < STALE_MS) throw conflict('A payment is already in progress. Finish or cancel it first.');
      if (open) db.run(`UPDATE payments SET status = 'cancelled', failure = 'Checkout abandoned', updated_at = ? WHERE id = ?`, now(), open.id);
      const id = 'pay_' + uid();
      db.run(`INSERT INTO payments (id, org_id, tenancy_id, user_id, amount, method, status, provider, created_at, updated_at) VALUES (?,?,?,?,?,?, 'pending', ?, ?, ?)`,
        id, t.orgId, tid, user.id, amount, body.method, 'demo', now(), now());
      return { id, amount, method: body.method, status: 'pending', checkout: { simulated: true } };
    });
  }

  function cancel(user, id) {
    const p = db.get('SELECT * FROM payments WHERE id = ?', id);
    if (!p || user.role !== 'tenant' || p.tenancy_id !== user.tenancy_id) throw notFound();
    if (p.status !== 'pending') throw conflict('This payment has already finished.');
    db.run(`UPDATE payments SET status = 'cancelled', failure = 'Cancelled by the tenant', updated_at = ? WHERE id = ?`, now(), id);
    return { ok: true };
  }

  // Applies the provider's outcome once. A success adds one receipt to the rent account; the ledger's
  // unique source-event index means a replayed event can never add a second.
  function settle(id, outcome, { failure = '' } = {}) {
    return db.tx(() => {
      const p = db.get('SELECT * FROM payments WHERE id = ?', id);
      if (!p) throw notFound();
      if (p.status !== 'pending') return { duplicate: true, status: p.status };
      const s = settings.get(p.org_id);
      if (outcome !== 'succeeded') {
        db.run(`UPDATE payments SET status = 'failed', failure = ?, updated_at = ? WHERE id = ?`, String(failure || 'The payment was declined.').slice(0, 200), now(), id);
        repo.audit({ orgId: p.org_id, tid: p.tenancy_id, actor: 'RentWatch', text: `An online payment of ${gbp(p.amount)} did not go through. Nothing was taken.`, vis: 'shared' });
        notifyOwner(db, outbox, p.org_id, 'paymentFailed', { tid: p.tenancy_id, subject: 'A rent payment failed', body: `A payment of ${gbp(p.amount)} did not go through.`, dedupe: 'payfail:' + id });
        return { status: 'failed' };
      }
      let entryId = null, status = 'succeeded', note = '';
      repo.mutate(p.tenancy_id, t => {
        if (t.status !== 'active') { status = 'failed'; note = 'The tenancy is no longer active, so the payment must be refunded.'; return; }
        const e = repo.addEntry(t, { type: 'receipt', p: -p.amount, d: T0(), ref: t.ref, src: 'Paid in RentWatch (' + payLabel(p.method).toLowerCase() + ')', sourceEvent: 'pay:' + id }, 'RentWatch');
        if (!e) return;
        entryId = e.id; t.rev++;
        repo.audit({ orgId: t.orgId, tid: t.id, actor: t.tenant.name, text: `Paid ${gbp(p.amount)} in RentWatch by ${payLabel(p.method).toLowerCase()}. Balance now ${gbp(Math.max(0, bal(t)))}${bal(t) < 0 ? ` with ${gbp(-bal(t))} in credit` : ''}.`, vis: 'shared', rev: t.rev });
        if (t.legal?.reviewer) repo.audit({ orgId: t.orgId, tid: t.id, actor: 'RentWatch', text: 'Account changed during legal review. Reviewer alerted; earlier approvals lapse.', rev: t.rev });
        repo.sync(t);
        if (s.payments.receipts && t.tenant.email) outbox?.enqueue({ orgId: t.orgId, tid: t.id, kind: 'receipt', channel: 'email', recipient: t.tenant.email, subject: 'Payment received', body: `We received your payment of ${gbp(p.amount)}. Thank you.`, dedupe: 'payrcpt:' + id });
      });
      db.run('UPDATE payments SET status = ?, failure = ?, entry_id = ?, updated_at = ? WHERE id = ?', status, note, entryId, now(), id);
      if (status === 'succeeded') notifyOwner(db, outbox, p.org_id, 'paymentReceived', { tid: p.tenancy_id, subject: 'Rent received', body: `${gbp(p.amount)} was paid in RentWatch.`, dedupe: 'payok:' + id });
      return { status };
    });
  }

  // The provider's signed event: "t=<unix seconds>,v1=<hex HMAC-SHA256 of `${t}.${body}`>".
  function verify(raw, header) {
    const parts = Object.fromEntries(String(header || '').split(',').map(x => x.split('=')));
    if (!parts.t || !parts.v1 || Math.abs(now() / 1000 - Number(parts.t)) > 300) return false;
    const want = Buffer.from(createHmac('sha256', secret).update(`${parts.t}.${raw}`).digest('hex')), got = Buffer.from(String(parts.v1));
    return want.length === got.length && timingSafeEqual(want, got);
  }
  const sign = (raw, ts = Math.floor(now() / 1000)) => `t=${ts},v1=${createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex')}`;
  function webhook(raw, header) {
    if (!verify(raw, header)) throw new HttpError(400, 'Invalid signature.');
    let ev; try { ev = JSON.parse(raw); } catch { throw bad('Invalid payload.'); }
    if (!ev.id || !ev.payment || !['succeeded', 'failed'].includes(ev.outcome)) throw bad('Invalid event.');
    return db.tx(() => {
      if (db.get('SELECT id FROM payment_events WHERE id = ?', ev.id)) return { duplicate: true };
      const r = settle(ev.payment, ev.outcome, { failure: ev.failure });
      db.run('INSERT INTO payment_events (id, payment_id, received_at, outcome) VALUES (?,?,?,?)', ev.id, ev.payment, now(), r.status || 'duplicate');
      return r;
    });
  }

  // Demo only: stands in for the provider's checkout page and its confirmation.
  function demoComplete(user, id, outcome) {
    if (!demo) throw notFound();
    const p = db.get('SELECT * FROM payments WHERE id = ?', id);
    if (!p || user.role !== 'tenant' || p.tenancy_id !== user.tenancy_id) throw notFound();
    return settle(id, outcome === 'failed' ? 'failed' : 'succeeded', { failure: 'Declined by the bank (simulated).' });
  }

  // Rent-due reminders: one per tenancy per due date, only when contact is allowed and something is due.
  function sendReminders() {
    const h = hourNow();
    if (h < SAFE_HOURS[0] || h >= SAFE_HOURS[1]) return 0;
    let n = 0;
    for (const r of db.all(`SELECT id, org_id FROM tenancies WHERE status = 'active'`)) {
      const s = settings.get(r.org_id).payments;
      if (!s.reminders.enabled) continue;
      const t = repo.load(r.id), due = nextDue(t);
      if (!due || dayDiff(T0(), due) > s.reminders.days || activeHolds(t).length || /no contact/i.test(t.tenant?.safe || '')) continue;
      if (bal(t) <= -t.rent) continue; // already paid ahead
      const to = t.tenant.channel === 'text' ? t.tenant.phone : t.tenant.email;
      if (!to || t.tenant.channel === 'post') continue;
      outbox?.enqueue({ orgId: t.orgId, tid: t.id, kind: 'reminder', channel: t.tenant.channel, recipient: to, subject: 'Rent due soon',
        body: `Your rent of ${gbp(t.rent)} is due on ${fD(due)}.${settings.payConfig(t.orgId).enabled ? ' You can pay in RentWatch.' : ''}`, dedupe: `remind:${t.id}:${due}` });
      n++;
    }
    return n;
  }

  return { forTenancy, create, cancel, settle, webhook, sign, demoComplete, sendReminders };
}
