// Subscription state. Entitlement changes only on a verified provider event; the browser's return from
// checkout shows "pending". The subscription is kept entirely apart from the rent ledger.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { uid, bad, HttpError } from './repo.js';
import { now, T0, addDays, addMonths, PRICE, PRICE_VERSION, TRIAL_DAYS, GRACE_DAYS } from '../shared/domain.js';

export function makeBilling(db, { secret }) {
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
    return { state: s.state, trialEnds: s.trial_ends, periodEnd: s.period_end, graceEnds: s.grace_ends, priceVersion: s.price_version, invoices };
  }
  // After the grace period (or an expired trial) new tenancies and optional automation stop.
  // Safety actions, plan responses and export always keep working.
  function blocked(orgId) {
    const b = get(orgId);
    if (b.state === 'trial' && b.trialEnds < T0()) return true;
    if (b.state === 'past_due' && b.graceEnds && b.graceEnds < T0()) return true;
    return ['grace_over', 'cancelled'].includes(b.state);
  }
  function checkout(orgId) {
    const b = get(orgId);
    if (!['trial', 'cancelled', 'grace_over'].includes(b.state)) throw bad('There is nothing to check out.');
    const session = 'cs_' + uid();
    db.run(`UPDATE subscriptions SET state = 'pending', checkout_session = ? WHERE org_id = ?`, session, orgId);
    // A real integration returns the provider's hosted checkout URL here.
    return { session, url: null };
  }
  function cancel(orgId) {
    if (get(orgId).state !== 'active') throw bad('Only an active subscription can be cancelled.');
    db.run(`UPDATE subscriptions SET state = 'cancelling' WHERE org_id = ?`, orgId);
  }
  function reactivate(orgId) {
    if (get(orgId).state !== 'cancelling') throw bad('There is nothing to reactivate.');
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
    const invoice = status => db.run('INSERT INTO invoices (id, org_id, date, amount, status, provider_event) VALUES (?,?,?,?,?,?)', 'INV-' + (1001 + n), org, T0(), ev.amount ?? PRICE, status, ev.id);
    switch (ev.type) {
      case 'invoice.paid':
        db.run(`UPDATE subscriptions SET state = 'active', period_end = ?, grace_ends = NULL WHERE org_id = ?`, ev.periodEnd || addMonths(T0(), 1), org);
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
  // Demo only: builds the event the provider would send.
  function simulate(orgId, type) {
    const map = { paid: 'invoice.paid', failed: 'invoice.payment_failed', graceover: 'subscription.grace_expired', ended: 'subscription.deleted' };
    if (!map[type]) throw bad('Unknown event.');
    const raw = JSON.stringify({ id: 'evt_' + uid(), type: map[type], org: orgId, created: now() });
    return webhook(raw, sign(raw));
  }

  return { ensure, get, blocked, checkout, cancel, reactivate, sign, webhook, simulate };
}
