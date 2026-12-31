// Rent payments made inside RentWatch. A tenant starts a payment; the payment provider confirms it
// with a signed event; only then is a receipt added to the rent account. RentWatch never holds the
// money itself: the provider holds it for the landlord (their wallet, see wallet.js) until they withdraw it.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { now, T0, hourNow, pence, gbp, fD, bal, nextDue, dayDiff, payLabel, curPlan, planTable, ucAccess, maxPayment, MIN_PAYMENT, SAFE_HOURS, DISPUTE_FEE, payFee, coversFee } from '../shared/domain.js';
import { uid, bad, conflict, notFound, HttpError } from './repo.js';
import { notifyOwner } from './settings.js';
import { noticeTenant, DWP_KINDS } from './commands.js';
import { towards } from './receipts.js';

const STALE_MS = 30 * 60e3; // an unfinished checkout older than this is treated as abandoned

export function makePayments(db, repo, { demo, secret, outbox, settings, receipts, stripe }) {
  const live = !!stripe?.enabled;
  let hooks = {}; // set by the app: inventory and subscription events from Stripe
  const setHooks = h => { hooks = { ...hooks, ...h }; };
  // A disputed card payment shows as such to both sides: open, it's 'disputed'; lost, 'reversed'.
  const disputeOf = id => db.get('SELECT status FROM payment_disputes WHERE payment_id = ?', id)?.status;
  const row = r => { const d = r.status === 'succeeded' && disputeOf(r.id); return { id: r.id, tenancyId: r.tenancy_id, amount: r.amount, method: r.method, status: d === 'open' ? 'disputed' : d === 'lost' ? 'reversed' : r.status, failure: r.failure || '', t: r.created_at, updated: r.updated_at }; };
  const forTenancy = tid => db.all('SELECT * FROM payments WHERE tenancy_id = ? ORDER BY created_at DESC LIMIT 50', tid).map(row);

  // opts.firstRent: the first month's rent of a full-journey tenancy (src/server/verification-journey.js), paid after
  // both signatures and before the rent account opens: exactly one month's rent, to the landlord's own account.
  function create(user, tid, body, opts = {}) {
    if (user.role !== 'tenant' || user.tenancy_id !== tid) throw notFound();
    const t = repo.load(tid);
    const first = !!(opts.firstRent && hooks.firstRentAllowed?.(t));
    if (!t || (t.status !== 'active' && !first)) throw bad('Payments are only possible on an active tenancy.');
    const cfg = settings.payConfig(t.orgId);
    if (!cfg.enabled) throw bad("Your landlord hasn't switched on payments in RentWatch yet. Pay the way you usually do.");
    if (!cfg.methods.includes(body.method)) throw bad('Choose one of the payment methods offered.');
    const amount = pence(body.amount);
    if (!Number.isFinite(amount) || amount < MIN_PAYMENT) throw bad(`Enter an amount of at least ${gbp(MIN_PAYMENT)}.`);
    if (first && amount !== t.rent) throw bad(`The first payment is one month\u2019s rent: ${gbp(t.rent)}.`);
    if (!first && amount > maxPayment(t)) throw bad(`The most you can pay at once is ${gbp(maxPayment(t))}: what you owe plus one month's rent.`);
    if (!live && !demo) throw new HttpError(503, "Online payments aren't switched on in this build yet.");
    const start = () => db.tx(() => {
      const open = db.get(`SELECT * FROM payments WHERE tenancy_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1`, tid);
      if (open && now() - open.created_at < STALE_MS) throw conflict('A payment is already in progress. Finish or cancel it first.');
      if (open) db.run(`UPDATE payments SET status = 'cancelled', failure = 'Checkout abandoned', updated_at = ? WHERE id = ?`, now(), open.id);
      const id = 'pay_' + uid();
      db.run(`INSERT INTO payments (id, org_id, tenancy_id, user_id, amount, method, status, provider, created_at, updated_at) VALUES (?,?,?,?,?,?, 'pending', ?, ?, ?)`,
        id, t.orgId, tid, user.id, amount, body.method, live ? 'stripe' : 'demo', now(), now());
      return { id, amount, method: body.method, status: 'pending', checkout: { simulated: true } };
    });
    if (!live) return start();
    // Stripe: a Checkout session on the landlord's own Stripe account, offering the method the tenant chose.
    return (async () => {
      const acct = settings.get(t.orgId).payments.stripe;
      const p = start();
      try {
        const cs = await stripe.rentCheckout({ account: acct.account, pmcId: acct.pmc, paymentId: p.id, tenancyId: tid, amount, description: `Rent for ${t.address}`, email: user.email, reference: t.ref, method: body.method });
        db.run('UPDATE payments SET provider_ref = ?, checkout_url = ?, updated_at = ? WHERE id = ?', cs.id, cs.url, now(), p.id);
        return { ...p, checkout: { url: cs.url } };
      } catch (e) {
        db.run(`UPDATE payments SET status = 'failed', failure = ?, updated_at = ? WHERE id = ?`, 'Checkout could not start', now(), p.id);
        throw e;
      }
    })();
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
        // A declined payment counts as a shortfall at once if rent is due.
        repo.mutate(p.tenancy_id, t => { repo.sync(t, { now: 'failed' }); });
        return { status: 'failed' };
      }
      let entryId = null, status = 'succeeded', note = '';
      repo.mutate(p.tenancy_id, t => {
        const first = t.status !== 'active' && !!hooks.firstRentAllowed?.(t);
        if (t.status !== 'active' && !first) { status = 'failed'; note = 'The tenancy is no longer active, so the payment must be refunded.'; return; }
        const toward = towards(t, p.amount);
        const e = repo.addEntry(t, { type: 'receipt', p: -p.amount, d: T0(), ref: t.ref, src: 'Paid in RentWatch (' + payLabel(p.method).toLowerCase() + ')', sourceEvent: 'pay:' + id }, 'RentWatch');
        if (!e) return;
        entryId = e.id; t.rev++;
        repo.audit({ orgId: t.orgId, tid: t.id, actor: t.tenant.name, text: `Paid ${gbp(p.amount)} in RentWatch by ${payLabel(p.method).toLowerCase()}. Balance now ${gbp(Math.max(0, bal(t)))}${bal(t) < 0 ? ` with ${gbp(-bal(t))} in credit` : ''}.`, vis: 'shared', rev: t.rev });
        if (t.legal?.reviewer) repo.audit({ orgId: t.orgId, tid: t.id, actor: 'RentWatch', text: 'Account changed during legal review. Reviewer alerted; earlier approvals lapse.', rev: t.rev });
        repo.sync(t, { now: 'short' }); // a part payment of rent due counts as a shortfall at once
        if (first) hooks.firstRentPaid?.(t); // the deposit too? then the rent account opens
        // Every payment gets a numbered receipt: in the tenant's notifications, by email, and as a PDF.
        const say = (text, vis = 'shared') => repo.audit({ orgId: t.orgId, tid: t.id, actor: 'RentWatch', text, vis, rev: t.rev });
        receipts?.issue(t, { amount: p.amount, method: payLabel(p.method), paidOn: T0(), paymentId: id, entryId: e.id, toward },
          { outbox, notice: n => noticeTenant(t, { outbox, audit: say }, n.kind, n, n.key, { force: true }) });
      });
      // Premium: RentWatch covers the processing fee on pay by bank and Direct Debit, so the landlord receives the full
      // amount. A card payment's fee is the landlord's on every plan (A-0003).
      const covered = status === 'succeeded' && coversFee(hooks.feeCovered?.(p.org_id), p.method);
      db.run('UPDATE payments SET status = ?, failure = ?, entry_id = ?, fee_covered = ?, updated_at = ? WHERE id = ?', status, note, entryId, covered ? 1 : 0, now(), id);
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
    if (ev.type === 'dwp') {
      if (!ev.id || !ev.tenancy || !DWP_KINDS[ev.kind] || !(Number.isInteger(ev.amount) && ev.amount > 0) || !ev.ref) throw bad('Invalid event.');
      return db.tx(() => {
        if (db.get('SELECT id FROM payment_events WHERE id = ?', ev.id)) return { duplicate: true };
        const r = receiveDwp(ev);
        db.run('INSERT INTO payment_events (id, payment_id, received_at, outcome) VALUES (?,?,?,?)', ev.id, 'dwp:' + ev.tenancy, now(), r.status);
        return r;
      });
    }
    const isDispute = ev.type === 'dispute';
    if (!ev.id || !ev.payment || (isDispute ? !['opened', 'won', 'lost'].includes(ev.status) : !['succeeded', 'failed'].includes(ev.outcome))) throw bad('Invalid event.');
    return db.tx(() => {
      if (db.get('SELECT id FROM payment_events WHERE id = ?', ev.id)) return { duplicate: true };
      const r = isDispute ? dispute(ev.payment, ev.status, ev.reason) : settle(ev.payment, ev.outcome, { failure: ev.failure });
      db.run('INSERT INTO payment_events (id, payment_id, received_at, outcome) VALUES (?,?,?,?)', ev.id, ev.payment, now(), r.status || 'duplicate');
      return r;
    });
  }

  // A chargeback: the tenant's bank disputes a card payment. Opened: the provider takes the money back, so the
  // receipt is reversed while the bank decides. Won: the money returns and the
  // payment counts again. Lost: it stays off the account, the scheme's fee is charged, and recovery resumes.
  function dispute(id, status, reason = '') {
    const p = db.get('SELECT * FROM payments WHERE id = ?', id);
    if (!p) throw notFound();
    if (p.status !== 'succeeded' || p.method === 'bank') throw conflict('Only a completed card or Direct Debit payment can be disputed.');
    const d = db.get('SELECT * FROM payment_disputes WHERE payment_id = ?', id);
    const say = (t, text, vis = 'shared') => repo.audit({ orgId: t.orgId, tid: t.id, actor: 'RentWatch', text, vis, rev: t.rev });
    if (status === 'opened') {
      if (d) return { duplicate: true, status: d.status };
      const did = 'dsp_' + uid(); let revId = null;
      repo.mutate(p.tenancy_id, t => {
        const e = p.entry_id && t.entries.find(x => x.id === p.entry_id);
        if (e && !t.entries.some(x => x.rev === e.id)) {
          const r = repo.addEntry(t, { type: 'reversal', p: -e.p, d: T0(), rev: e.id, src: 'Card payment disputed', ref: t.ref, note: 'The tenant\'s bank disputed this card payment and the money was taken back while it is decided.', sourceEvent: 'dispute:' + id }, 'RentWatch');
          if (r) { revId = r.id; t.rev++; }
        }
        say(t, `The ${gbp(p.amount)} card payment of ${fD(new Date(p.updated_at).toISOString().slice(0, 10))} was disputed through the tenant's bank. It has been taken off the account while the bank decides.`);
        noticeTenant(t, { outbox, audit: (text, vis) => say(t, text, vis) }, 'dispute', { title: 'Your card payment is being disputed', body: `Your bank has told us you disputed your ${gbp(p.amount)} rent payment, so it has been taken off your account while your bank decides. If this was a mistake, contact your bank.` }, 'dispute:' + id, { force: true });
        repo.sync(t);
      });
      db.run('INSERT INTO payment_disputes (id, payment_id, org_id, tenancy_id, amount, reason, status, fee, hold_id, reversal_id, opened_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        did, id, p.org_id, p.tenancy_id, p.amount, String(reason).slice(0, 200), 'open', 0, null, revId, now());
      notifyOwner(db, outbox, p.org_id, 'paymentFailed', { tid: p.tenancy_id, subject: `A card payment of ${gbp(p.amount)} has been disputed`, body: 'The tenant\'s bank disputed a rent payment. The money has been taken back while the bank decides, and the payment is off the rent account for now. You may be asked for evidence such as the tenancy agreement and rent statement.', dedupe: 'dispute:' + id });
      return { status: 'open' };
    }
    if (!d) throw conflict('There is no open dispute for this payment.');
    if (d.status !== 'open') return { duplicate: true, status: d.status };
    const won = status === 'won';
    repo.mutate(p.tenancy_id, t => {
      if (won) {
        const e = repo.addEntry(t, { type: 'receipt', p: -p.amount, d: T0(), ref: t.ref, src: 'Card payment restored after dispute', sourceEvent: 'dispute-won:' + id }, 'RentWatch');
        if (e) t.rev++;
        say(t, `The bank decided the dispute: the ${gbp(p.amount)} card payment stands and is back on the account.`);
        noticeTenant(t, { outbox, audit: (text, vis) => say(t, text, vis) }, 'dispute', { title: 'Your bank has decided the dispute', body: `Your ${gbp(p.amount)} payment stands and is back on your account.` }, `dispute:${id}:won`, { force: true });
      } else {
        say(t, `The bank decided the dispute for the tenant: the ${gbp(p.amount)} card payment stays off the account and is owed as rent.`);
        noticeTenant(t, { outbox, audit: (text, vis) => say(t, text, vis) }, 'dispute', { title: 'Your bank has decided the dispute', body: `The ${gbp(p.amount)} was returned to you, so it is shown on your account as rent still to pay. You can pay now, or suggest a repayment plan if that's hard.` }, `dispute:${id}:lost`, { force: true });
      }
      repo.sync(t);
    });
    db.run('UPDATE payment_disputes SET status = ?, fee = ?, closed_at = ? WHERE id = ?', won ? 'won' : 'lost', won ? 0 : DISPUTE_FEE, now(), d.id);
    notifyOwner(db, outbox, p.org_id, 'paymentFailed', { tid: p.tenancy_id, subject: won ? `Dispute won: ${gbp(p.amount)} returned` : `Dispute lost: ${gbp(p.amount)} is owed as rent`, body: won ? 'The payment is back in your wallet and on the rent account.' : `The payment stays off the rent account and a ${gbp(DISPUTE_FEE)} dispute fee was charged. Use Trigger message on the tenancy's Recovery tab to follow it up.`, dedupe: `dispute:${id}:${status}` });
    return { status: won ? 'won' : 'lost' };
  }

  /* ---------- Stripe events ---------- */
  // Each event is applied once (Stripe may send it more than once), and only after its signature is checked.
  const byRef = (obj, md = obj?.metadata || {}) => (md.payment && db.get('SELECT * FROM payments WHERE id = ?', md.payment))
    || (obj?.payment_intent && db.get('SELECT * FROM payments WHERE provider_intent = ?', obj.payment_intent))
    || (obj?.id && db.get('SELECT * FROM payments WHERE provider_ref = ? OR provider_intent = ?', obj.id, obj.id));
  async function succeed(p, account, intent) {
    if (intent) db.run('UPDATE payments SET provider_intent = ? WHERE id = ?', intent, p.id);
    let fee = null;
    try { if (intent) fee = await stripe.feeFor(account, intent); } catch { /* the estimate stands until Stripe's figure is known */ }
    if (Number.isInteger(fee)) db.run('UPDATE payments SET fee = ? WHERE id = ?', fee, p.id);
    const out = settle(p.id, 'succeeded');
    // Premium with Stripe, pay by bank or Direct Debit: the fee Stripe took from the landlord's account is paid back to it
    // from RentWatch's.
    const row = db.get('SELECT fee, fee_covered, fee_transfer, method, amount FROM payments WHERE id = ?', p.id);
    if (row.fee_covered && !row.fee_transfer && account) {
      const amount = Number.isInteger(row.fee) ? row.fee : payFee(row.method, row.amount);
      try {
        const tr = await stripe.coverFee({ account, amount, paymentId: p.id });
        db.run('UPDATE payments SET fee_transfer = ? WHERE id = ?', tr.id, p.id);
      } catch (e) {
        repo.audit({ orgId: p.org_id, tid: p.tenancy_id, actor: 'RentWatch', text: `Covering the ${gbp(amount)} processing fee did not go through yet: ${String(e.message).slice(0, 120)}. RentWatch will retry.` });
      }
    }
    return out;
  }
  // Retry covering fees that didn't go through first time (run with the hourly jobs).
  async function retryFeeCovers() {
    if (!stripe?.enabled) return 0;
    let n = 0;
    for (const p of db.all(`SELECT * FROM payments WHERE status = 'succeeded' AND fee_covered = 1 AND fee_transfer IS NULL AND provider = 'stripe' AND method IN ('bacs','bank') LIMIT 50`)) {
      const account = settings.get(p.org_id).payments.stripe?.account;
      if (!account) continue;
      const amount = Number.isInteger(p.fee) ? p.fee : payFee(p.method, p.amount);
      try { const tr = await stripe.coverFee({ account, amount, paymentId: p.id }); db.run('UPDATE payments SET fee_transfer = ? WHERE id = ?', tr.id, p.id); n++; } catch { /* next run */ }
    }
    return n;
  }
  async function stripeEvent(ev) {
    if (!ev?.id || !ev.type) throw bad('Invalid event.');
    if (db.get('SELECT id FROM payment_events WHERE id = ?', ev.id)) return { duplicate: true };
    const obj = ev.data?.object || {}, md = obj.metadata || {};
    let out = { ignored: true };
    switch (ev.type) {
      case 'account.updated': out = settings.stripeAccountUpdated(obj); break;
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
        if (md.kind === 'rent') {
          const p = byRef(obj);
          if (!p) break;
          if (obj.payment_intent) db.run('UPDATE payments SET provider_intent = ? WHERE id = ?', obj.payment_intent, p.id);
          // Pay by bank and Direct Debit can complete Checkout before the money arrives: wait for async_payment_succeeded.
          out = obj.payment_status === 'paid' ? await succeed(p, ev.account, obj.payment_intent) : { status: 'processing' };
        } else if (md.kind && hooks[md.kind]) out = (await hooks[md.kind](ev, obj)) || { ok: true };
        break;
      case 'checkout.session.async_payment_failed':
      case 'payment_intent.payment_failed': {
        const p = byRef(obj);
        if (p && p.status === 'pending') out = settle(p.id, 'failed', { failure: obj.last_payment_error?.message || "The bank didn't confirm the payment." });
        break;
      }
      case 'checkout.session.expired': {
        const p = md.kind === 'rent' && byRef(obj);
        if (p && p.status === 'pending') { db.run(`UPDATE payments SET status = 'cancelled', failure = 'Checkout expired', updated_at = ? WHERE id = ?`, now(), p.id); out = { status: 'cancelled' }; }
        else if (md.kind && hooks[md.kind]) out = (await hooks[md.kind](ev, obj)) || { ok: true };
        break;
      }
      case 'charge.dispute.created':
      case 'charge.dispute.closed': {
        const p = byRef({ payment_intent: obj.payment_intent });
        if (!p) break;
        if (ev.type === 'charge.dispute.created') out = dispute(p.id, 'opened', obj.reason ? `Reason given: ${String(obj.reason).replace(/_/g, ' ')}` : '');
        else if (['won', 'lost'].includes(obj.status)) out = dispute(p.id, obj.status);
        break;
      }
      case 'payout.paid':
      case 'payout.failed': out = hooks.payout ? hooks.payout(ev, obj) : out; break;
      case 'invoice.paid': case 'invoice.payment_failed': case 'customer.subscription.deleted':
      case 'invoice.voided': case 'invoice.marked_uncollectible': case 'customer.subscription.pending_update_expired':
        if (hooks.subscription) out = (await hooks.subscription(ev, obj)) || { ok: true };
        break;
    }
    db.run('INSERT OR IGNORE INTO payment_events (id, payment_id, received_at, outcome) VALUES (?,?,?,?)', ev.id, md.payment || obj.id || null, now(), out?.status || ev.type);
    return out;
  }

  // Demo only: the landlord can simulate the tenant's bank disputing a card payment, and the bank's decision.
  // It goes through the same signed provider event as a real dispute would.
  function demoDispute(user, id, status) {
    if (!demo) throw notFound();
    const p = db.get('SELECT org_id FROM payments WHERE id = ?', id);
    if (!p || user.role !== 'owner' || p.org_id !== user.org_id) throw notFound();
    const raw = JSON.stringify({ id: 'evt_' + uid(), type: 'dispute', payment: id, status, reason: status === 'opened' ? 'Tenant told their bank they did not recognise the payment (simulated).' : '' });
    return webhook(raw, sign(raw));
  }

  // Universal Credit from the DWP: it arrives in the bank account connected to RentWatch, so the provider reports it
  // with the DWP's reference. It's added to the rent account and the tenant gets a receipt, like any payment.
  function receiveDwp(ev) {
    let out = { status: 'ignored' };
    repo.mutate(ev.tenancy, t => {
      if (t.status !== 'active') return;
      const toward = towards(t, ev.amount), d = T0();
      const e = repo.addEntry(t, { type: 'receipt', p: -ev.amount, d, ref: ev.ref, src: DWP_KINDS[ev.kind], sourceEvent: 'dwp:' + ev.id }, 'DWP');
      if (!e) return;
      t.rev++;
      const say = (text, vis = 'shared') => repo.audit({ orgId: t.orgId, tid: t.id, actor: 'RentWatch', text, vis, rev: t.rev });
      say(`Universal Credit: ${DWP_KINDS[ev.kind].replace('DWP ', '')} of ${gbp(ev.amount)} received from the DWP (reference ${ev.ref}).`);
      receipts?.issue(t, { amount: ev.amount, method: `Universal Credit (${DWP_KINDS[ev.kind]})`, paidOn: d, entryId: e.id, toward },
        { outbox, notice: n => noticeTenant(t, { outbox, audit: say }, n.kind, n, n.key, { force: true }) });
      repo.sync(t);
      notifyOwner(db, outbox, t.orgId, 'paymentReceived', { tid: t.id, subject: 'Universal Credit received', body: `${gbp(ev.amount)} from the DWP was paid into your account for ${t.address}.`, dedupe: 'dwp:' + ev.id });
      out = { status: 'received', entry: e.id };
    });
    return out;
  }
  // Demo only: the landlord simulates the DWP paying Universal Credit into their account, through the same signed event.
  function demoDwp(user, tid, kind) {
    if (!demo) throw notFound();
    const t = repo.load(tid);
    if (!t || user.role !== 'owner' || t.orgId !== user.org_id) throw notFound();
    if (ucAccess(t) !== 'shared') throw conflict("You do not have access to the tenant's Universal Credit.");
    const amount = kind === 'deduction' ? Math.min(9000, Math.max(1000, Math.round(bal(t) * 0.05))) : (t.uc.expected || t.rent);
    const raw = JSON.stringify({ id: 'evt_' + uid(), type: 'dwp', tenancy: tid, kind: kind === 'deduction' ? 'deduction' : 'managed', amount, ref: 'DWP-' + uid().slice(0, 8).toUpperCase() });
    return webhook(raw, sign(raw));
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
      if (!due || dayDiff(T0(), due) > s.reminders.days || t.pause || /no contact/i.test(t.tenant?.safe || '')) continue;
      if (bal(t) <= -t.rent) continue; // already paid ahead
      const to = t.tenant.channel === 'text' ? t.tenant.phone : t.tenant.email;
      if (!to || t.tenant.channel === 'post') continue;
      // With an agreed repayment plan, the instalment is included in the amount due.
      const p = curPlan(t), pi = p?.status === 'accepted' ? planTable(t, p).find(x => x.key !== 'paid' && x.d <= due) : null;
      outbox?.enqueue({ orgId: t.orgId, tid: t.id, kind: 'reminder', channel: t.tenant.channel, recipient: to, subject: 'Rent due soon',
        body: (pi ? `Your rent of ${gbp(t.rent)} is due on ${fD(due)}, plus ${gbp(pi.instalment)} under your repayment plan: ${gbp(t.rent + pi.instalment)} in total.` : `Your rent of ${gbp(t.rent)} is due on ${fD(due)}.`) + (settings.payConfig(t.orgId).enabled ? ' You can pay in RentWatch.' : ''), dedupe: `remind:${t.id}:${due}` });
      n++;
    }
    return n;
  }

  return { forTenancy, create, cancel, settle, webhook, sign, demoComplete, demoDispute, demoDwp, sendReminders, stripeEvent, setHooks, retryFeeCovers, live };
}
