// The landlord's wallet: rent tenants paid in RentWatch, held by the payment provider on the landlord's
// behalf, and the withdrawals the landlord has made to their bank account. Nothing here touches the rent
// account: a payment became a receipt when it succeeded. The balance is worked out from the records each
// time, never stored, so it can't drift.
import { now, T0, addDays, pence, gbp, fD, payFee, CLEAR_DAYS, MIN_WITHDRAWAL } from '../shared/domain.js';
import { uid, bad, conflict, notFound, HttpError } from './repo.js';
import { notifyOwner } from './settings.js';

// The next working day (Monday to Friday) after a date.
const nextWorkingDay = d => { let x = addDays(d, 1); while ([0, 6].includes(new Date(x + 'T12:00:00Z').getUTCDay())) x = addDays(x, 1); return x; };
const dateOf = ms => new Date(ms).toISOString().slice(0, 10);

export function makeWallet(db, repo, { demo, settings, outbox }) {
  const ownerOnly = user => { if (user.role !== 'owner') throw notFound(); };

  // One payment as the wallet sees it: fee, what the landlord receives, and whether it is clearing, available or disputed.
  function describe(p, today = T0()) {
    const fee = p.status === 'succeeded' ? payFee(p.method, p.amount) : 0;
    const paidOn = dateOf(p.updated_at), availableOn = addDays(paidOn, CLEAR_DAYS[p.method] || 3);
    // A dispute takes the money back while it's open; a lost one stays taken back. A won one counts as normal.
    const d = db.get('SELECT status, fee, reason, opened_at, closed_at FROM payment_disputes WHERE payment_id = ?', p.id);
    const dispute = d ? { status: d.status, fee: d.fee, reason: d.reason || '', opened: d.opened_at, closed: d.closed_at } : null;
    const state = p.status === 'failed' ? 'failed' : d?.status === 'open' ? 'disputed' : d?.status === 'lost' ? 'reversed' : availableOn <= today ? 'available' : 'pending';
    return { id: p.id, tenancyId: p.tenancy_id, entryId: p.entry_id || null, amount: p.amount, method: p.method, fee, net: p.amount - fee, paidOn, availableOn, state, dispute, failure: p.failure || '', t: p.created_at };
  }
  // The same, for one tenancy: what feeds its rent account.
  const forTenancy = tid => db.all(`SELECT * FROM payments WHERE tenancy_id = ? AND status IN ('succeeded','failed') ORDER BY created_at DESC`, tid).map(p => describe(p));

  function summary(orgId) {
    const today = T0(), names = new Map();
    const tenancy = id => {
      if (!names.has(id)) { const t = repo.load(id); names.set(id, t ? { address: t.address, tenant: t.tenant?.name || '', propertyId: t.propertyId || null } : { address: 'Unknown', tenant: '' }); }
      return names.get(id);
    };
    const payments = db.all(`SELECT * FROM payments WHERE org_id = ? AND status IN ('succeeded','failed') ORDER BY created_at DESC`, orgId).map(p => ({ ...describe(p, today), ...tenancy(p.tenancy_id) }));
    const withdrawals = db.all('SELECT * FROM withdrawals WHERE org_id = ? ORDER BY created_at DESC', orgId).map(w => ({
      id: w.id, amount: w.amount, status: w.status === 'failed' ? 'failed' : w.arrives <= today ? 'paid' : 'on_its_way', bank: w.bank, arrives: w.arrives, by: w.by_name, t: w.created_at,
    }));
    const sum = (list, f) => list.reduce((a, x) => a + f(x), 0);
    const cleared = sum(payments.filter(p => p.state === 'available'), p => p.net);
    const disputeFees = sum(payments.filter(p => p.dispute), p => p.dispute.fee);
    const out = sum(withdrawals.filter(w => w.status !== 'failed'), w => w.amount);
    const balance = cleared - disputeFees - out; // below zero when disputed money had already been withdrawn
    const month = today.slice(0, 7);
    const payout = settings.get(orgId).payments.payout;
    return {
      available: Math.max(0, balance), owed: Math.max(0, -balance), pending: sum(payments.filter(p => p.state === 'pending'), p => p.net),
      disputed: sum(payments.filter(p => p.state === 'disputed'), p => p.amount), disputeFees,
      receivedThisMonth: sum(payments.filter(p => p.state !== 'failed' && p.paidOn.startsWith(month)), p => p.amount),
      feesThisMonth: sum(payments.filter(p => p.state !== 'failed' && p.paidOn.startsWith(month)), p => p.fee),
      withdrawn: out, payout: payout ? { holder: payout.holder, last4: payout.last4 } : null,
      payments, withdrawals, nextArrival: nextWorkingDay(today),
    };
  }

  function get(user) { ownerOnly(user); return summary(user.org_id); }

  // Moves available money to the landlord's connected bank account. One request per Idempotency-Key.
  function withdraw(user, body, idem) {
    ownerOnly(user);
    return db.tx(() => {
      if (idem) { const seen = db.get('SELECT id, amount FROM withdrawals WHERE idem = ?', idem); if (seen) return { id: seen.id, amount: seen.amount, duplicate: true }; }
      const s = summary(user.org_id);
      if (!s.payout) throw bad('Connect a bank account in Settings, Rent payments, before withdrawing.');
      if (!demo) throw new HttpError(503, "Withdrawals go through the payment provider, which isn't switched on in this build yet.");
      const amount = pence(body.amount);
      if (!Number.isFinite(amount) || amount < MIN_WITHDRAWAL) throw bad(`Withdraw at least ${gbp(MIN_WITHDRAWAL)}.`);
      if (amount > s.available) throw conflict(s.available ? `You can withdraw up to ${gbp(s.available)} now. Money still clearing isn't available yet.` : 'Nothing is available to withdraw yet.');
      const id = 'wd_' + uid(), arrives = nextWorkingDay(T0()), bank = `${s.payout.holder} ••••${s.payout.last4}`;
      db.run('INSERT INTO withdrawals (id, org_id, amount, status, bank, arrives, idem, by_name, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
        id, user.org_id, amount, 'sent', bank, arrives, idem || null, user.name, now());
      notifyOwner(db, outbox, user.org_id, 'paymentReceived', { subject: `Withdrawal of ${gbp(amount)} on its way`, body: `${gbp(amount)} is on its way to ${bank} and should arrive by ${fD(arrives)}.`, dedupe: 'wd:' + id });
      return { id, amount, arrives, bank };
    });
  }

  return { get, withdraw, summary, forTenancy };
}
