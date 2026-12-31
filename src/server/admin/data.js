// Batched reads shared by the Landlords and Tenants sections: one query per table, never one per row, so a list of
// every organisation costs a fixed handful of queries. Values are derived exactly as the landlord's own screens derive
// them: the balance is the sum of the ledger (domain.bal), seats follow src/server/billing.js (charge on activation).
import { PLANS } from '../../shared/domain.js';

export const PAID_STATES = ['active', 'cancelling', 'past_due'];
// Subscription state as staff read it (Trialing, Active, Past due, Cancelling, Lapsed, Payment pending).
export const stateOf = sub => (!sub ? 'none' : sub.state === 'trial' ? 'trialing' : ['cancelled', 'grace_over'].includes(sub.state) ? 'lapsed' : sub.state);
export const planOf = sub => (!sub ? 'none' : sub.state === 'trial' ? 'trial' : sub.plan || (PAID_STATES.includes(sub.state) ? 'basic' : 'none'));
export const awaitingBuy = (b, t) => b?.state === 'awaiting' && !(b.expiresAt && b.expiresAt < t);
// A tenancy's status in staff words: Awaiting payment (its seat payment waits for the bank), Draft, Active, Ended, …
export const tenancyStatus = (status, buy, t) => (status === 'draft' && awaitingBuy(buy, t) ? 'awaiting_payment' : status === 'archived' ? 'ended' : status);
const json = s => { try { return JSON.parse(s); } catch { return {}; } };

export function makeData(db, { env = 'test', clock }) {
  const billingOf = () => Object.fromEntries(db.all('SELECT org_id, doc FROM org_settings').map(r => [r.org_id, json(r.doc).billing || {}]));
  const subsOf = () => Object.fromEntries(db.all('SELECT org_id, state, plan, trial_ends, period_end, grace_ends FROM subscriptions').map(r => [r.org_id, r]));
  const balances = () => Object.fromEntries(db.all('SELECT tenancy_id, SUM(pence) AS bal FROM ledger GROUP BY tenancy_id').map(r => [r.tenancy_id, Number(r.bal) || 0]));
  const receiving = () => Object.fromEntries(db.all('SELECT org_id, state FROM receiving_accounts WHERE env = ? AND effective_to IS NULL', env).map(r => [r.org_id, r.state]));
  const lastSessions = () => Object.fromEntries(db.all('SELECT user_id, MAX(created_at) AS at FROM sessions GROUP BY user_id').map(r => [r.user_id, Number(r.at)]));
  // Tenancies with the few document fields staff lists need (never the whole document).
  const tenancies = (orgId = null) => db.all(`SELECT id, org_id, status, doc, created_at FROM tenancies${orgId ? ' WHERE org_id = ?' : ''}`, ...(orgId ? [orgId] : [])).map(r => {
    const d = json(r.doc);
    return { id: r.id, orgId: r.org_id, status: r.status, createdAt: Number(r.created_at), address: d.address || '', postcode: d.postcode || '', ref: d.ref || '', rent: d.rent ?? null,
      start: d.start || null, tenant: d.tenant || null, pause: d.pause || null, invite: d.invite || null, fromOnboarding: !!d.fromOnboarding };
  });
  // Seats on a paid plan: paid (Stripe's applied quantity), held (active tenancies plus seats paid for a tenancy still
  // being confirmed), and the purchases in flight. Trials have no seats (null).
  function seats(sub, refs, list, t) {
    const active = list.filter(x => x.status === 'active').length;
    const buys = Object.entries(refs?.buys || {});
    const statusOf = Object.fromEntries(list.map(x => [x.id, x.status]));
    const paid = sub && PAID_STATES.includes(sub.state) && planOf(sub) !== 'trial';
    return {
      active,
      seatsPaid: paid ? (Number.isInteger(refs?.seats) ? refs.seats : Math.max(1, active)) : null,
      seatsHeld: paid ? active + buys.filter(([tid, b]) => b.state === 'paid' && statusOf[tid] === 'draft').length : null,
      awaiting: buys.filter(([, b]) => awaitingBuy(b, t)).length,
      failed: buys.filter(([tid, b]) => b.state === 'failed' && statusOf[tid] === 'draft').length,
      buys,
    };
  }
  // Monthly recurring revenue estimated from seats (plan, section 3.4): seats paid × the plan's price, paying landlords only.
  const mrr = (sub, seatsPaid) => (sub && ['active', 'past_due'].includes(sub.state) && seatsPaid ? seatsPaid * (PLANS[planOf(sub)]?.price || 0) : 0);
  return { billingOf, subsOf, balances, receiving, lastSessions, tenancies, seats, mrr, clock };
}
