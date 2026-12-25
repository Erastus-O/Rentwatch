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
  function adopt(orgId, { plan, customer, subscription, periodEnd }) {
    paidPlan(plan);
    ensure(orgId);
    db.run(`UPDATE subscriptions SET state = 'active', plan = ?, pending_plan = NULL, period_end = ?, grace_ends = NULL WHERE org_id = ?`, plan, periodEnd || addMonths(T0(), 1), orgId);
    if (customer || subscription) setRefs(orgId, { customer, subscription });
  }
  // Moving between Basic and Premium while subscribed takes effect now; the provider prorates the difference.
  async function changePlan(orgId, plan) {
    paidPlan(plan);
    const b = get(orgId);
    if (!['active', 'cancelling', 'past_due'].includes(b.state)) throw bad('Start a subscription first.');
    if (b.plan === plan) throw bad(`You're already on ${PLANS[plan].name}.`);
    const sub = refs(orgId).subscription;
    if (live && sub) await stripe.updateSubscription(sub, { plan, quantity: Math.max(1, b.active) });
    db.run(`UPDATE subscriptions SET plan = ?, pending_plan = NULL WHERE org_id = ?`, plan, orgId);
    return { plan };
  }
  // Keep the provider's quantity in step with the number of active tenancies.
  async function syncQuantity(orgId) {
    const b = get(orgId), sub = refs(orgId).subscription;
    if (!live || !sub || !b.plan || !['active', 'cancelling', 'past_due'].includes(b.state)) return { skipped: true };
    await stripe.updateSubscription(sub, { plan: b.plan, quantity: Math.max(1, b.active) });
    return { quantity: Math.max(1, b.active) };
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
    const type = { 'invoice.paid': 'invoice.paid', 'invoice.payment_failed': 'invoice.payment_failed', 'customer.subscription.deleted': 'subscription.deleted' }[ev.type];
    if (!type) return { ignored: true };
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

  return { ensure, adopt, get, blocked, checkout, changePlan, syncQuantity, cancel, reactivate, sign, webhook, simulate, stripeEvent, live };
}
