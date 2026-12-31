// Subscription state. Entitlement changes only on a verified provider event; the browser's return from
// checkout shows "pending". The subscription is kept entirely apart from the rent ledger.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { uid, bad, HttpError } from './repo.js';
import { now, T0, addDays, addMonths, PRICE_VERSION, TRIAL_DAYS, GRACE_DAYS, PLANS, planCost } from '../shared/domain.js';

export function makeBilling(db, { secret, stripe }) {
  const live = !!stripe?.enabled;
  // Stripe's references for an organisation's subscription, kept beside it.
  const refs = orgId => { const r = db.get(`SELECT doc FROM org_settings WHERE org_id = ?`, orgId); return (r && JSON.parse(r.doc).billing) || {}; };
  const setRefs = (orgId, add) => { const r = db.get(`SELECT doc FROM org_settings WHERE org_id = ?`, orgId); const doc = r ? JSON.parse(r.doc) : {}; doc.billing = { ...(doc.billing || {}), ...add }; db.run(`INSERT INTO org_settings (org_id, doc, updated_at) VALUES (?,?,?) ON CONFLICT(org_id) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at`, orgId, JSON.stringify(doc), now()); };
  function ensure(orgId) {
    if (!db.get('SELECT org_id FROM subscriptions WHERE org_id = ?', orgId))
      db.run(`INSERT INTO subscriptions (org_id, state, trial_ends, price_version) VALUES (?, 'trial', ?, ?)`, orgId, addDays(T0(), TRIAL_DAYS), PRICE_VERSION);
  }
  function get(orgId) {
    ensure(orgId);
    let s = db.get('SELECT * FROM subscriptions WHERE org_id = ?', orgId);
    if (s.state === 'cancelling' && s.period_end && s.period_end < T0()) {
      db.run(`UPDATE subscriptions SET state = 'cancelled' WHERE org_id = ?`, orgId);
      s = db.get('SELECT * FROM subscriptions WHERE org_id = ?', orgId);
    }
    const invoices = db.all('SELECT id, date, amount, status FROM invoices WHERE org_id = ? ORDER BY date, id', orgId).map(i => ({ id: i.id, d: i.date, amt: i.amount, status: i.status }));
    const active = activeCount(orgId), plan = s.state === 'trial' ? null : s.plan || 'basic';
    return { state: s.state, plan, pendingPlan: s.pending_plan || null, trialEnds: s.trial_ends, periodEnd: s.period_end, graceEnds: s.grace_ends, priceVersion: s.price_version,
      active, monthly: plan ? planCost(plan, active) : 0, invoices };
  }
  // Plans are per active tenancy.
  const activeCount = orgId => db.get(`SELECT COUNT(*) AS n FROM tenancies WHERE org_id = ? AND status = 'active'`, orgId).n;
  const paidPlan = p => { if (!['basic', 'premium'].includes(p)) throw bad('Choose Basic or Premium.'); return p; };
  // After the grace period (or an expired trial) new tenancies and optional automation stop.
  // Safety actions, plan responses and export always keep working.
  function blocked(orgId) {
    const b = get(orgId);
    if (b.state === 'trial' && b.trialEnds < T0()) return true;
    if (b.state === 'past_due' && b.graceEnds && b.graceEnds < T0()) return true;
    return ['grace_over', 'cancelled'].includes(b.state);
  }
  // Starts the subscription. With Stripe: a subscription Checkout on RentWatch's own account; entitlement changes
  // only when Stripe's invoice.paid event arrives.
  async function checkout(orgId, email, plan = 'basic') {
    paidPlan(plan);
    const b = get(orgId);
    if (!['trial', 'cancelled', 'grace_over'].includes(b.state)) throw bad('There is nothing to check out.');
    if (live) {
      const cs = await stripe.subscriptionCheckout({ orgId, email, plan, quantity: Math.max(1, b.active) });
      db.run(`UPDATE subscriptions SET state = 'pending', pending_plan = ?, checkout_session = ? WHERE org_id = ?`, plan, cs.id, orgId);
      return { session: cs.id, url: cs.url };
    }
    const session = 'cs_' + uid();
    db.run(`UPDATE subscriptions SET state = 'pending', pending_plan = ?, checkout_session = ? WHERE org_id = ?`, plan, session, orgId);
    return { session, url: null };
  }
  // A subscription paid before the account existed (website onboarding): the organisation starts on that plan.
  // `seats`: the tenancies that Checkout paid for, so confirming those tenancies in the app charges nothing more.
  function adopt(orgId, { plan, customer, subscription, periodEnd, seats }) {
    paidPlan(plan);
    ensure(orgId);
    db.run(`UPDATE subscriptions SET state = 'active', plan = ?, pending_plan = NULL, period_end = ?, grace_ends = NULL WHERE org_id = ?`, plan, periodEnd || addMonths(T0(), 1), orgId);
    setRefs(orgId, { ...(customer || subscription ? { customer, subscription } : {}), ...(Number.isInteger(seats) && seats > 0 ? { seats } : {}), buys: {} });
  }
  // Moving between Basic and Premium while subscribed takes effect now; the provider prorates the difference.
  async function changePlan(orgId, plan) {
    paidPlan(plan);
    const b = get(orgId);
    if (!['active', 'cancelling', 'past_due'].includes(b.state)) throw bad('Start a subscription first.');
    if (b.plan === plan) throw bad(`You're already on ${PLANS[plan].name}.`);
    if (Object.values(buysOf(orgId)).some(awaiting)) throw new HttpError(409, 'A tenancy is awaiting payment. Complete that payment first, then change your plan.');
    const sub = refs(orgId).subscription;
    if (live && sub) await stripe.updateSubscription(sub, { plan, quantity: seatTarget(orgId) });
    db.run(`UPDATE subscriptions SET plan = ?, pending_plan = NULL WHERE org_id = ?`, plan, orgId);
    return { plan };
  }

  /* ---------- paid seats: charge on activation (Founder decision, 31 Dec 2026) ----------
     On Basic and Premium every active tenancy holds a paid seat: one unit of the subscription's quantity. A tenancy
     becomes active only once its seat is paid. The rules (docs/billing-seats.md):
     - seats: the quantity Stripe has applied, so already paid for this period. Kept in org_settings.billing.seats; a
       live server reads it again from Stripe before it decides to charge.
     - held: active tenancies plus seats paid for a tenancy that hasn't become active yet (buys[tid].state 'paid').
     - A tenancy activates without a new charge while seats > held: seats paid in the website Checkout for the
       prefilled tenancies, or a seat paid whose activation then failed. Otherwise the landlord confirms a prorated
       charge (always_invoice, pending_if_incomplete): paid now, or awaiting payment (SCA) with Stripe's hosted invoice,
       activated by invoice.paid; a declined card adds nothing and the tenancy stays in set-up.
     - Quantity sync (daily cron, a tenancy ended or deleted, a plan change) sets the quantity to max(1, held). It never
       goes below held, so a seat paid for a tenancy still being confirmed isn't credited back, and it waits while a
       seat payment is awaiting the landlord. Decreases use create_prorations: a credit on the next invoice, never a
       refund to the card. Increases found by the sync (a tenancy started outside the seat check) also use
       create_prorations: charged on the next invoice. */
  const PAID = ['active', 'cancelling', 'past_due'];
  const buysOf = orgId => refs(orgId).buys || {};
  const setBuy = (orgId, tid, v) => { const buys = { ...buysOf(orgId) }; if (v) buys[tid] = v; else delete buys[tid]; setRefs(orgId, { buys }); };
  const statusOf = tid => db.get('SELECT status FROM tenancies WHERE id = ?', tid)?.status;
  const reservedFor = (orgId, except) => Object.entries(buysOf(orgId)).filter(([tid, b]) => tid !== except && b.state === 'paid' && statusOf(tid) === 'draft').length;
  const seatsOf = orgId => { const n = refs(orgId).seats; return Number.isInteger(n) ? n : Math.max(1, activeCount(orgId)); };
  const heldSeats = (orgId, except) => activeCount(orgId) + reservedFor(orgId, except);
  const seatTarget = orgId => Math.max(1, heldSeats(orgId));
  const awaiting = b => b?.state === 'awaiting' && !(b.expiresAt && b.expiresAt < now());
  const unitPrice = plan => PLANS[plan].price;
  // The share of a month's price for the rest of this billing period, as Stripe prorates it (by time left).
  function prorate(b, pence) {
    if (!b.periodEnd) return pence;
    const end = Date.parse(b.periodEnd), start = Date.parse(addMonths(b.periodEnd, -1)), today = Date.parse(T0());
    return Math.round(pence * Math.min(1, Math.max(0, (end - today) / (end - start))));
  }
  // Activation check (synchronous, inside the tenancy's transaction): throws unless this tenancy may start now.
  function requireSeat(orgId, tid) {
    const b = get(orgId);
    if (b.state === 'trial') return; // the trial limit applies (setupStep)
    if (!PAID.includes(b.state)) throw new HttpError(402, b.state === 'pending' ? 'Your payment for the plan is still being confirmed. Try again in a moment.' : 'Your subscription is inactive. Choose a plan in Settings, Subscription to start this tenancy.');
    if (buysOf(orgId)[tid]?.state === 'paid') return;
    if (seatsOf(orgId) - heldSeats(orgId, tid) >= 1) return;
    throw new HttpError(402, `Adding this tenancy adds ${fmt(unitPrice(b.plan))} a month to your plan. Confirm the payment to start it.`, { code: 'seat_required' });
  }
  const fmt = p => '£' + (p / 100).toFixed(2).replace(/\.00$/, '');
  // Live: the subscription's applied quantity, item and saved card, read from Stripe (and the mirror updated).
  async function readSub(orgId) {
    const sub = refs(orgId).subscription;
    if (!live || !sub) return null;
    const s = await stripe.getSubscription(sub);
    const item = s.items?.data?.[0];
    if (!item?.id) throw new HttpError(502, 'The subscription has no item to update.');
    if (Number.isInteger(item.quantity)) setRefs(orgId, { seats: item.quantity });
    return { sub, obj: s, item: item.id, quantity: item.quantity, pending: !!s.pending_update };
  }
  // Settle a seat purchase whose invoice was paid: the seat is held for the tenancy until it activates.
  function markPaid(orgId, tid, buy, { quantity, amount, invoice }) {
    setBuy(orgId, tid, { ...buy, state: 'paid', amount: amount ?? buy.amount, invoice: invoice || buy.invoice, paidAt: now(), url: null });
    if (Number.isInteger(quantity)) setRefs(orgId, { seats: Math.max(seatsOf(orgId), quantity) });
  }
  // What confirming this tenancy costs today. { charge: false } when it needs no new seat.
  async function seatQuote(orgId, tid) {
    const b = get(orgId);
    if (!b.plan || !PAID.includes(b.state)) return { charge: false };
    const buy = buysOf(orgId)[tid];
    if (awaiting(buy)) return { charge: true, awaiting: true, url: buy.url || null, amount: buy.amount ?? null };
    if (buy?.state === 'paid') return { charge: false, paid: true };
    const s = await readSub(orgId).catch(() => null);
    const seats = seatsOf(orgId), held = heldSeats(orgId, tid);
    if (seats - held >= 1) return { charge: false };
    const quantity = held + 1, count = quantity - seats, price = unitPrice(b.plan), prorationDate = Math.floor(now() / 1000);
    let today = null, about = false, card = live ? null : '4242';
    if (s) {
      today = await stripe.previewSeats(s.sub, { item: s.item, quantity, prorationDate }).catch(() => null);
      card = await stripe.cardOf(s.obj).catch(() => null);
    }
    if (today === null) { today = prorate(b, price * count); about = live; }
    return { charge: true, plan: b.plan, price, count, today, about, card, periodEnd: b.periodEnd, monthlyAfter: planCost(b.plan, b.active + count), prorationDate };
  }
  // Buy the seat for this tenancy (the landlord confirmed the charge). Returns { ok } once the seat is paid (or wasn't
  // needed), or { awaiting, url } when the bank asks the landlord to confirm. Throws when the card is declined.
  // `sim` (servers without Stripe only): 'action' or 'declined', to show those outcomes in the demo.
  async function buySeat(orgId, tid, { pay = false, by = null, prorationDate, sim } = {}) {
    const b = get(orgId);
    if (!b.plan || !PAID.includes(b.state)) return { ok: true };
    let buy = buysOf(orgId)[tid];
    if (buy?.state === 'paid') return { ok: true };
    if (buy?.state === 'charging' && now() - buy.at < 60e3) throw new HttpError(409, 'The payment for this tenancy is already in progress. Wait a moment, then try again.');
    if (buy?.state === 'awaiting') {
      if (live && buy.invoice) {
        const inv = await stripe.getInvoice(buy.invoice).catch(() => null);
        if (inv?.status === 'paid') { markPaid(orgId, tid, buy, { quantity: buy.quantity, amount: inv.amount_paid }); return { ok: true, charged: { amount: inv.amount_paid, invoice: inv.id } }; }
      }
      if (awaiting(buy)) return { awaiting: true, url: buy.url || null, amount: buy.amount ?? null };
      // The pending change expired: Stripe's invoice can't be paid any more; void it and charge afresh.
      if (live && buy.invoice) await stripe.voidInvoice(buy.invoice).catch(() => {});
      buy = { ...buy, state: 'failed', attempt: (buy.attempt || 0) + 1 };
      setBuy(orgId, tid, buy);
    }
    const s = await readSub(orgId);
    const seats = seatsOf(orgId), held = heldSeats(orgId, tid);
    if (seats - held >= 1) return { ok: true };
    // One seat payment at a time: a payment awaiting the bank fixed its quantity when it started.
    if (Object.entries(buysOf(orgId)).some(([x, v]) => x !== tid && awaiting(v))) throw new HttpError(409, 'Another tenancy is awaiting payment. Complete that payment first, then try again.');
    if (!pay) throw new HttpError(402, `Adding this tenancy adds ${fmt(unitPrice(b.plan))} a month to your plan. Confirm the payment to start it.`, { code: 'seat_required' });
    // A pending change at Stripe that isn't this tenancy's unanswered request: one seat payment at a time.
    if (s?.pending && buy?.state !== 'charging') throw new HttpError(409, 'Another payment for your plan is waiting to be completed. Complete it first, then try again.');
    const quantity = held + 1, attempt = buy?.attempt || 0, key = `seat:${orgId}:${tid}:${attempt}`;
    const base = { state: 'charging', attempt, quantity, key, by, at: now() };
    setBuy(orgId, tid, base);
    if (!live) {
      const amount = prorate(b, unitPrice(b.plan) * (quantity - seats));
      if (sim === 'declined') { setBuy(orgId, tid, { ...base, state: 'failed', attempt: attempt + 1 }); throw new HttpError(402, 'Your card was declined (simulated). Nothing was charged and the tenancy is still being set up.'); }
      if (sim === 'action') { setBuy(orgId, tid, { ...base, state: 'awaiting', amount, url: null, expiresAt: now() + 23 * 36e5 }); return { awaiting: true, url: null, amount }; }
      const invoice = simInvoice(orgId, amount, key);
      markPaid(orgId, tid, base, { quantity, amount, invoice });
      return { ok: true, charged: { amount, invoice, card: '4242' } };
    }
    let res;
    try {
      res = await stripe.buySeats(s.sub, { item: s.item, quantity, key, prorationDate: validProration(prorationDate) });
    } catch (e) {
      // A refusal (card declined, Stripe said no): nothing changed. Unreachable: unknown, so the same key is kept.
      if (e.status === 400) { setBuy(orgId, tid, { ...base, state: 'failed', attempt: attempt + 1, error: e.message }); throw new HttpError(402, `The payment didn't go through: ${e.message} Nothing was charged and the tenancy is still being set up.`); }
      throw e;
    }
    const inv = res.latest_invoice && typeof res.latest_invoice === 'object' ? res.latest_invoice : null, pi = inv?.payment_intent;
    if (!res.pending_update && (!inv || inv.status === 'paid')) {
      markPaid(orgId, tid, base, { quantity, amount: inv?.amount_paid ?? 0, invoice: inv?.id });
      return { ok: true, charged: { amount: inv?.amount_paid ?? 0, invoice: inv?.id, card: await stripe.cardOf(s.obj).catch(() => null) } };
    }
    if (pi?.status === 'requires_action' || pi?.status === 'requires_confirmation' || pi?.status === 'processing') {
      setBuy(orgId, tid, { ...base, state: 'awaiting', invoice: inv.id, url: inv.hosted_invoice_url || null, amount: inv.amount_due, expiresAt: res.pending_update?.expires_at ? res.pending_update.expires_at * 1000 : now() + 23 * 36e5 });
      return { awaiting: true, url: inv.hosted_invoice_url || null, amount: inv.amount_due };
    }
    // Declined (requires_payment_method): the pending change is dropped with its invoice; nothing is charged.
    if (inv?.id) await stripe.voidInvoice(inv.id).catch(() => {});
    const why = pi?.last_payment_error?.message || 'Your card was declined.';
    setBuy(orgId, tid, { ...base, state: 'failed', attempt: attempt + 1, error: why });
    throw new HttpError(402, `The payment didn't go through: ${why} Nothing was charged and the tenancy is still being set up.`);
  }
  // The proration date from the quote the landlord saw (so the charge matches it), if it is recent.
  const validProration = d => { const n = Number(d), t = Math.floor(now() / 1000); return Number.isInteger(n) && n <= t && t - n < 3600 ? n : undefined; };
  function simInvoice(orgId, amount, key) {
    const n = db.get('SELECT COUNT(*) AS n FROM invoices WHERE org_id = ?', orgId).n, id = 'INV-' + (1001 + n);
    db.run('INSERT INTO invoices (id, org_id, date, amount, status, provider_event) VALUES (?,?,?,?,?,?)', id, orgId, T0(), amount, 'paid', key);
    return id;
  }
  // The tenancy was deleted: a payment still awaiting the bank is cancelled (its invoice voided, so it can't be paid).
  // A seat already paid stays on the subscription until the next sync credits it, or the next tenancy uses it.
  async function releaseSeat(orgId, tid) {
    const buy = buysOf(orgId)[tid];
    if (!buy) return;
    if (buy.state === 'awaiting' && live && buy.invoice) await stripe.voidInvoice(buy.invoice).catch(() => {});
    if (buy.state !== 'paid') setBuy(orgId, tid, null);
  }
  // The tenancy is active: its seat now counts as an active tenancy.
  const seatUsed = (orgId, tid) => { if (buysOf(orgId)[tid]) setBuy(orgId, tid, null); };
  // The activation hook (app.js): starts a tenancy whose seat was paid later, from Stripe's invoice.paid.
  let activator = null;
  const onSeatPaid = fn => { activator = fn; };
  function activateAfterPayment(orgId, tid, buy) {
    if (!activator) return;
    try { activator(orgId, tid, { by: buy.by, amount: buy.amount, invoice: buy.invoice }); } catch { /* stays in set-up; the seat stays held */ }
  }
  // Demo only: the bank confirmation the landlord would complete on Stripe's page.
  function simulateSeatPaid(orgId, tid) {
    if (live) throw new HttpError(404, 'Not found.');
    const buy = buysOf(orgId)[tid];
    if (!buy || buy.state !== 'awaiting') throw bad('There is no payment waiting for this tenancy.');
    const invoice = simInvoice(orgId, buy.amount, buy.key);
    markPaid(orgId, tid, buy, { quantity: buy.quantity, amount: buy.amount, invoice });
    activateAfterPayment(orgId, tid, { ...buy, invoice });
    return { ok: true };
  }
  // A seat invoice from Stripe (invoice.paid, invoice.payment_failed, invoice.voided, pending update expired).
  function seatEvent(orgId, type, obj) {
    const inv = type.startsWith('invoice.') ? obj.id : obj.latest_invoice?.id || obj.latest_invoice;
    const hit = Object.entries(buysOf(orgId)).find(([, b]) => b.invoice && b.invoice === inv);
    if (!hit) return null;
    const [tid, buy] = hit;
    if (type === 'invoice.paid') {
      if (buy.state !== 'paid') markPaid(orgId, tid, buy, { quantity: buy.quantity, amount: obj.amount_paid });
      return { status: 'seat paid', activate: statusOf(tid) === 'draft' ? [tid, { ...buy, amount: obj.amount_paid ?? buy.amount, invoice: obj.id }] : null };
    }
    if (type === 'invoice.payment_failed') { if (buy.state === 'awaiting') setBuy(orgId, tid, { ...buy, error: obj.last_finalization_error?.message || 'The payment did not go through.' }); return { status: 'seat payment failed' }; }
    // Voided, or the pending change expired: nothing was charged; the landlord can try again.
    if (buy.state === 'awaiting') {
      if (type === 'customer.subscription.pending_update_expired' && live && inv) Promise.resolve().then(() => stripe.voidInvoice(inv)).catch(() => {});
      setBuy(orgId, tid, { ...buy, state: 'failed', attempt: (buy.attempt || 0) + 1, url: null });
    }
    return { status: 'seat released' };
  }
  // The seat state of a tenancy for the landlord's screens.
  function seatView(orgId, tid) {
    const buy = buysOf(orgId)[tid];
    if (awaiting(buy)) return { state: 'awaiting', url: buy.url || null, amount: buy.amount ?? null };
    if (buy?.state === 'paid' && statusOf(tid) === 'draft') return { state: 'paid', amount: buy.amount ?? null };
    return null;
  }

  // Keep the provider's quantity in step with the seats held (the rules above). Safety net: the daily cron, and after a
  // tenancy ends or is deleted.
  async function syncQuantity(orgId) {
    const b = get(orgId), r = refs(orgId), sub = r.subscription;
    if (!b.plan || !PAID.includes(b.state)) return { skipped: true };
    if (Object.values(buysOf(orgId)).some(awaiting)) return { skipped: 'a seat payment is awaiting the landlord' };
    // Settled purchases for tenancies that are active now, ended or deleted are no longer reservations.
    for (const [tid, x] of Object.entries(buysOf(orgId))) if (x.state !== 'charging' && statusOf(tid) !== 'draft') setBuy(orgId, tid, null);
    const target = seatTarget(orgId);
    if (!live || !sub) { setRefs(orgId, { seats: target }); return { quantity: target, simulated: true }; }
    const s = await readSub(orgId);
    if (s.pending) return { skipped: 'a pending change is waiting for payment' };
    if (s.quantity === target) return { quantity: target, unchanged: true };
    await stripe.updateSubscription(sub, { plan: b.plan, quantity: target });
    setRefs(orgId, { seats: target });
    return { quantity: target, from: s.quantity };
  }
  // Every organisation with a live subscription (the daily cron).
  async function syncAllQuantities() {
    const out = [];
    for (const { org_id } of db.all(`SELECT org_id FROM subscriptions WHERE state IN ('active','cancelling','past_due')`)) {
      try { out.push({ org: org_id, ...(await syncQuantity(org_id)) }); } catch (e) { out.push({ org: org_id, error: String(e.message || e) }); }
    }
    return out;
  }
  async function cancel(orgId) {
    if (get(orgId).state !== 'active') throw bad('Only an active subscription can be cancelled.');
    const sub = refs(orgId).subscription;
    if (live && sub) await stripe.cancelSubscription(sub, true);
    db.run(`UPDATE subscriptions SET state = 'cancelling' WHERE org_id = ?`, orgId);
  }
  async function reactivate(orgId) {
    if (get(orgId).state !== 'cancelling') throw bad('There is nothing to reactivate.');
    const sub = refs(orgId).subscription;
    if (live && sub) await stripe.cancelSubscription(sub, false);
    db.run(`UPDATE subscriptions SET state = 'active' WHERE org_id = ?`, orgId);
  }

  const sign = (raw, ts = Math.floor(now() / 1000)) => `t=${ts},v1=${createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex')}`;
  function verify(raw, header) {
    const parts = Object.fromEntries(String(header || '').split(',').map(p => p.split('=')));
    if (!parts.t || !parts.v1) return false;
    if (Math.abs(now() / 1000 - Number(parts.t)) > 300) return false;
    const want = Buffer.from(createHmac('sha256', secret).update(`${parts.t}.${raw}`).digest('hex'));
    const got = Buffer.from(String(parts.v1));
    return want.length === got.length && timingSafeEqual(want, got);
  }

  // Verifies the signature, ignores replays by event id and refuses to let an older event overwrite newer state.
  function webhook(raw, header) {
    if (!verify(raw, header)) throw new HttpError(400, 'Invalid signature.');
    let ev;
    try { ev = JSON.parse(raw); } catch { throw bad('Invalid payload.'); }
    if (!ev.id || !ev.type || !ev.org || !Number.isFinite(ev.created)) throw bad('Invalid event.');
    return db.tx(() => {
      if (db.get('SELECT id FROM billing_events WHERE id = ?', ev.id)) return { duplicate: true };
      ensure(ev.org);
      const s = db.get('SELECT * FROM subscriptions WHERE org_id = ?', ev.org);
      let outcome = 'applied';
      if (s.last_event_at && ev.created < s.last_event_at) outcome = 'stale';
      else apply(ev);
      db.run('INSERT INTO billing_events (id, org_id, type, created, received_at, outcome) VALUES (?,?,?,?,?,?)', ev.id, ev.org, ev.type, ev.created, now(), outcome);
      if (outcome === 'applied') db.run('UPDATE subscriptions SET last_event_at = ?, last_event_id = ? WHERE org_id = ?', ev.created, ev.id, ev.org);
      return { outcome };
    });
  }
  function apply(ev) {
    const org = ev.org, n = db.get('SELECT COUNT(*) AS n FROM invoices WHERE org_id = ?', org).n;
    const cur = db.get('SELECT plan, pending_plan FROM subscriptions WHERE org_id = ?', org), plan = cur.pending_plan || cur.plan || 'basic';
    const invoice = status => db.run('INSERT INTO invoices (id, org_id, date, amount, status, provider_event) VALUES (?,?,?,?,?,?)', 'INV-' + (1001 + n), org, T0(), ev.amount ?? planCost(plan, activeCount(org)), status, ev.id);
    switch (ev.type) {
      case 'invoice.paid':
        // A new subscription (Checkout): its quantity is the active tenancies, at least one.
        if (db.get('SELECT state FROM subscriptions WHERE org_id = ?', org)?.state === 'pending') setRefs(org, { seats: Math.max(1, activeCount(org)), buys: {} });
        db.run(`UPDATE subscriptions SET state = 'active', plan = ?, pending_plan = NULL, period_end = ?, grace_ends = NULL WHERE org_id = ?`, plan, ev.periodEnd || addMonths(T0(), 1), org);
        invoice('paid'); break;
      case 'invoice.payment_failed':
        db.run(`UPDATE subscriptions SET state = 'past_due', grace_ends = ? WHERE org_id = ?`, addDays(T0(), GRACE_DAYS), org);
        invoice('failed, retrying'); break;
      case 'subscription.grace_expired':
        db.run(`UPDATE subscriptions SET state = 'grace_over' WHERE org_id = ?`, org); break;
      case 'subscription.deleted':
        db.run(`UPDATE subscriptions SET state = 'cancelled' WHERE org_id = ?`, org); break;
      default: break;
    }
  }
  // Stripe's subscription events, turned into the events above. The organisation comes from the subscription's
  // metadata (set at Checkout) or from the subscription id stored when Checkout completed.
  function stripeEvent(ev, obj) {
    const orgOf = () => obj.metadata?.org || obj.subscription_details?.metadata?.org || obj.parent?.subscription_details?.metadata?.org
      || db.all('SELECT org_id, doc FROM org_settings').find(r => { const b = JSON.parse(r.doc).billing; return b && (b.subscription === (obj.subscription || obj.id) || b.customer === obj.customer); })?.org_id;
    const org = orgOf();
    if (!org) return { ignored: true };
    if (ev.type === 'checkout.session.completed') { setRefs(org, { customer: obj.customer, subscription: obj.subscription }); return { status: 'linked' }; }
    // A seat bought for a new tenancy (charge on activation). Matched by its invoice, so replays are harmless.
    const seat = ['invoice.paid', 'invoice.payment_failed', 'invoice.voided', 'invoice.marked_uncollectible', 'customer.subscription.pending_update_expired'].includes(ev.type) ? db.tx(() => seatEvent(org, ev.type, obj)) : null;
    if (seat?.activate) activateAfterPayment(org, ...seat.activate);
    // A failed prorated invoice for a change (seat or plan) never puts the whole subscription past due: with
    // pending_if_incomplete Stripe keeps the subscription as it was.
    if (ev.type === 'invoice.payment_failed' && obj.billing_reason === 'subscription_update') return { status: seat?.status || 'ignored' };
    const type = { 'invoice.paid': 'invoice.paid', 'invoice.payment_failed': 'invoice.payment_failed', 'customer.subscription.deleted': 'subscription.deleted' }[ev.type];
    if (!type) return seat ? { status: seat.status } : { ignored: true };
    const periodEnd = obj.lines?.data?.[0]?.period?.end ? new Date(obj.lines.data[0].period.end * 1000).toISOString().slice(0, 10) : undefined;
    const e = { id: ev.id, type, org, created: (ev.created || Math.floor(now() / 1000)) * 1000, amount: obj.amount_paid ?? obj.amount_due, periodEnd };
    return db.tx(() => {
      if (db.get('SELECT id FROM billing_events WHERE id = ?', e.id)) return { duplicate: true };
      ensure(org);
      const s = db.get('SELECT * FROM subscriptions WHERE org_id = ?', org);
      const outcome = s.last_event_at && e.created < s.last_event_at ? 'stale' : 'applied';
      if (outcome === 'applied') { apply(e); db.run('UPDATE subscriptions SET last_event_at = ?, last_event_id = ? WHERE org_id = ?', e.created, e.id, org); }
      db.run('INSERT INTO billing_events (id, org_id, type, created, received_at, outcome) VALUES (?,?,?,?,?,?)', e.id, org, e.type, e.created, now(), outcome);
      return { status: outcome };
    });
  }
  // Demo only: builds the event the provider would send.
  function simulate(orgId, type) {
    const map = { paid: 'invoice.paid', failed: 'invoice.payment_failed', graceover: 'subscription.grace_expired', ended: 'subscription.deleted' };
    if (!map[type]) throw bad('Unknown event.');
    const raw = JSON.stringify({ id: 'evt_' + uid(), type: map[type], org: orgId, created: now() });
    return webhook(raw, sign(raw));
  }

  return { ensure, adopt, get, blocked, checkout, changePlan, syncQuantity, syncAllQuantities, requireSeat, seatQuote, buySeat, seatUsed, releaseSeat, seatView, onSeatPaid, simulateSeatPaid, cancel, reactivate, sign, webhook, simulate, stripeEvent, live };
}
