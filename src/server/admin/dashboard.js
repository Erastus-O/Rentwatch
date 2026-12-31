// The Dashboard (docs/admin/PLAN.md, sections 2.3 and 3.4): in ten seconds, is the business healthy, is the service
// healthy, and what needs a person now.
//
// Figures are live queries with exact definitions (sent with each tile, shown under "Definition"). Test accounts
// (orgs.is_test, which the FICTIONAL demo seed sets) are left out unless the person asks to include them. A figure
// whose source has no rows is null ("No data", never 0). Money tiles go only to roles with landlords.money; a role
// without a source's capability gets no tile for it (absent, not null). One failing query blanks only its own tile.
//
// "Needs attention" is one list, each record once, each item saying why it is listed and linking to the record.
import { need, can } from './policy.js';
import { PAID_STATES, awaitingBuy, planOf } from './data.js';

const DAY = 864e5, H = 3600e3;
export const DEFINITIONS = {
  newLandlords: 'Landlord organisations created in the last 7 days whose owner has verified their email. Small print: the 7 days before.',
  activeTenancies: 'Tenancies with status Active right now.',
  payingLandlords: 'Organisations whose subscription is Active or Past due on Basic or Premium. Trials and lapsed plans don’t count.',
  mrr: 'Estimate from seats: seats paid × the plan’s monthly price per seat, over paying landlords. Stripe invoices are the record. VAT follows the price (to confirm with the CFO).',
  arrears: 'Active tenancies whose rent account balance is above zero.',
  rentThrough: 'Rent tenants paid through RentWatch in the last 7 days (succeeded payments). Client money, not RentWatch revenue. Small print: the 7 days before.',
  openConversations: 'Support conversations not yet solved, in the teams you work.',
  pastTarget: 'Open conversations whose reply is past its target (staffed hours).',
  urgentCases: 'P0 and P1 cases with no owner, in the queues you work.',
  approvals: 'Two-person actions waiting for a second person.',
  system: 'The worst status of the System → Health components. “No data” means nothing to measure yet.',
  newRequests: 'Inventory bookings and repair requests that are paid for and not yet acknowledged (Inventory & repairs). Small print: how many are past their acknowledge target (urgent repairs 4 staffed hours, others 1 staffed day).',
};

export function makeDashboard(db, { ops, data, support, health, approvals, demo = false, clock, requests = () => null }) {
  const t = () => clock();
  const n = (sql, ...a) => Number(db.get(sql, ...a)?.n || 0);
  // Each tile in its own try: an error shows on that tile only.
  const tile = (key, label, fn, extra = {}) => { try { return { key, label, definition: DEFINITIONS[key], ...fn(), ...extra }; } catch (e) { return { key, label, definition: DEFINITIONS[key], value: null, error: 'Could not load this figure.' }; } };

  function business(s, { includeTest }) {
    const now = t();
    const orgs = db.all('SELECT id, created_at, is_test FROM orgs').filter(o => includeTest || !Number(o.is_test));
    const ids = new Set(orgs.map(o => o.id));
    const testCount = n('SELECT COUNT(*) AS n FROM orgs WHERE is_test = 1');
    const money = can(s, 'landlords.money');
    const tiles = [];
    const verifiedOwners = new Set(db.all(`SELECT org_id FROM users WHERE role = 'owner' AND verified = 1 AND revoked_at IS NULL`).map(r => r.org_id));
    tiles.push(tile('newLandlords', 'New landlords (7 days)', () => {
      if (!orgs.length) return { value: null };
      const inWin = (a, b) => orgs.filter(o => verifiedOwners.has(o.id) && Number(o.created_at) >= now - a && Number(o.created_at) < now - b).length;
      return { value: inWin(7 * DAY, 0), previous: inWin(14 * DAY, 7 * DAY), previousLabel: 'previous 7 days' };
    }));
    const tens = data.tenancies().filter(x => ids.has(x.orgId));
    const bal = data.balances();
    tiles.push(tile('activeTenancies', 'Active tenancies', () => ({ value: tens.length ? tens.filter(x => x.status === 'active').length : null })));
    const subs = data.subsOf(), bill = data.billingOf();
    const paying = orgs.filter(o => { const sub = subs[o.id]; return sub && ['active', 'past_due'].includes(sub.state) && ['basic', 'premium'].includes(planOf(sub)); });
    const anySubs = orgs.some(o => subs[o.id]);
    tiles.push(tile('payingLandlords', 'Paying landlords', () => ({ value: anySubs ? paying.length : null })));
    if (money) tiles.push(tile('mrr', 'MRR, estimated from seats', () => {
      if (!anySubs) return { value: null };
      const pence = paying.reduce((a, o) => { const list = tens.filter(x => x.orgId === o.id); const seat = data.seats(subs[o.id], bill[o.id] || {}, list, now); return a + data.mrr(subs[o.id], seat.seatsPaid); }, 0);
      return { value: pence, money: true };
    }));
    const active = tens.filter(x => x.status === 'active');
    tiles.push(tile('arrears', 'Tenancies in arrears', () => ({ value: active.length ? active.filter(x => (bal[x.id] || 0) > 0).length : null, bad: true })));
    if (money) tiles.push(tile('rentThrough', 'Rent paid through RentWatch (7 days)', () => {
      const rows = db.all(`SELECT org_id, amount, status, created_at FROM payments`).filter(p => ids.has(p.org_id));
      if (!rows.length) return { value: null };
      const sum = (a, b) => rows.filter(p => p.status === 'succeeded' && Number(p.created_at) >= now - a && Number(p.created_at) < now - b).reduce((x, p) => x + Number(p.amount), 0);
      return { value: sum(7 * DAY, 0), previous: sum(14 * DAY, 7 * DAY), previousLabel: 'previous 7 days', money: true, note: 'Client money, not revenue' };
    }));
    return { tiles, testAccounts: testCount, includeTest };
  }

  function service(s, sup, req) {
    const tiles = [];
    const readonly = (Array.isArray(s.roles) ? s.roles : String(s.roles).split(',')).every(r => r === 'readonly');
    if (sup) {
      const any = n('SELECT COUNT(*) AS n FROM support_conversations') > 0;
      tiles.push(tile('openConversations', 'Open conversations', () => ({ value: any ? sup.open : null })));
      tiles.push(tile('pastTarget', 'Past their reply target', () => ({ value: any ? sup.breached : null, bad: true })));
    }
    let q = null;
    try { q = readonly ? null : ops.queue(s, {}); } catch { q = null; }
    if (q?.cases) tiles.push(tile('urgentCases', 'Urgent cases, unassigned', () => ({ value: q.cases.filter(c => !c.owner && ['P0', 'P1'].includes(c.priority)).length, bad: true })));
    if (req) tiles.push(tile('newRequests', 'Bookings waiting to be acknowledged', () => ({ value: req.any ? req.new : null, note: req.any ? `${req.late} past target` : null, bad: req.late > 0 })));
    if (!readonly) tiles.push(tile('approvals', 'Waiting for a second person', () => ({ value: n(`SELECT COUNT(*) AS n FROM ops_actions WHERE status = 'pending'`) })));
    tiles.push(tile('system', 'System status', () => ({ value: health.overall(), word: true })));
    return { tiles, queue: q };
  }

  // One list, each record once. Order: errors first (late, failed, down), then warnings, oldest first.
  function attention(s, { includeTest, sup, queue, req }) {
    const now = t(), items = [], seen = new Set();
    const add = (key, it) => { if (seen.has(key)) return; seen.add(key); items.push({ key, ...it }); };
    // Support conversations: late, due within 2 hours, or new and unassigned.
    for (const c of sup?.items || []) add(`conversation:${c.id}`, { kind: 'conversation', tone: c.sla === 'breached' ? 'error' : 'warning', at: c.nextReplyDue || c.createdAt, atKind: c.nextReplyDue ? 'due' : 'since',
      title: `${c.ref}: ${c.subject}`, why: c.sla === 'breached' ? 'Reply is past its target' : c.sla === 'due_soon' ? 'Reply due within 2 hours' : 'New and unassigned', detail: `${c.customer} · ${c.priority}`, href: `#support/inbox/${encodeURIComponent(c.id)}` });
    // Cases: urgent and unassigned, late, or due within 2 hours (each once; a case escalated from a listed conversation is folded into it).
    const linked = new Set(db.all(`SELECT case_id FROM support_conversations WHERE case_id IS NOT NULL`).map(r => r.case_id));
    for (const c of queue?.cases || []) {
      const late = c.breached, soon = !late && c.status !== 'waiting' && c.dueAt < now + 2 * H, urgent = !c.owner && ['P0', 'P1'].includes(c.priority);
      if (!late && !soon && !urgent) continue;
      const conv = linked.has(c.id) ? db.get('SELECT id FROM support_conversations WHERE case_id = ?', c.id) : null;
      if (conv && seen.has(`conversation:${conv.id}`)) continue;
      add(`case:${c.id}`, { kind: 'case', caseId: c.id, tone: late || c.priority === 'P0' ? 'error' : 'warning', at: c.dueAt, atKind: 'due', title: c.title,
        why: late ? 'Case past its target' : urgent ? `${c.priority} case with no owner` : 'Case due within 2 hours', detail: `${c.team} · ${c.priority}`, href: '#support' });
    }
    // Inventory and repair bookings: new and not acknowledged (late after the target), or past their visit date.
    for (const r of req?.items || []) add(r.key, r);
    // Approvals this person can decide.
    if (approvals) for (const a of approvals.list(s).items.filter(x => x.canDecide)) add(`action:${a.id}`, { kind: 'approval', tone: 'warning', at: a.requestedAt, title: a.sentence, why: 'Waiting for your approval', detail: `Asked by ${a.requestedBy}`, href: '#support/approvals' });
    // Seat payments (charge on activation): every one waiting for the bank, and failed ones on tenancies still in draft.
    if (can(s, 'landlords.billing')) {
      const orgs = Object.fromEntries(db.all('SELECT id, name, is_test FROM orgs').map(o => [o.id, o]));
      const tens = Object.fromEntries(data.tenancies().map(x => [x.id, x]));
      for (const [orgId, b] of Object.entries(data.billingOf())) {
        if (!orgs[orgId] || (!includeTest && Number(orgs[orgId].is_test))) continue;
        for (const [tid, buy] of Object.entries(b.buys || {})) {
          const ten = tens[tid];
          if (awaitingBuy(buy, now)) add(`seat:${tid}`, { kind: 'seat', tone: (buy.at && buy.at < now - DAY) ? 'error' : 'warning', at: buy.at || null, title: `${ten ? String(ten.address).split(',')[0] : 'A tenancy'} · ${orgs[orgId].name}`,
            why: buy.at && buy.at < now - DAY ? 'Seat payment waiting for the bank over 24 hours' : 'Awaiting payment: seat payment waiting for the bank', detail: 'Charge on activation', href: `#landlords/${encodeURIComponent(orgId)}/billing` });
          else if (buy.state === 'failed' && ten?.status === 'draft') add(`seat:${tid}`, { kind: 'seat', tone: 'error', at: buy.at || null, title: `${String(ten.address).split(',')[0]} · ${orgs[orgId].name}`,
            why: 'Seat payment failed', detail: buy.error ? String(buy.error).slice(0, 80) : 'Charge on activation', href: `#landlords/${encodeURIComponent(orgId)}/billing` });
        }
      }
      for (const sub of db.all(`SELECT s.org_id, s.grace_ends, o.name, o.is_test FROM subscriptions s JOIN orgs o ON o.id = s.org_id WHERE s.state = 'past_due'`)) {
        if (!includeTest && Number(sub.is_test)) continue;
        add(`pastdue:${sub.org_id}`, { kind: 'subscription', tone: 'warning', at: null, title: sub.name, why: 'Subscription past due', detail: sub.grace_ends ? `Grace ends ${sub.grace_ends}` : '', href: `#landlords/${encodeURIComponent(sub.org_id)}/billing` });
      }
    }
    // Holds open more than 7 days (rent roles).
    if (ops.has(s, 'rent', 'reviewer')) for (const h of db.all('SELECT id, tenancy_id, type, reason, opened_at FROM holds WHERE cleared IS NULL AND opened_at < ? ORDER BY opened_at LIMIT 20', now - 7 * DAY))
      add(`hold:${h.id}`, { kind: 'hold', tone: 'warning', at: Number(h.opened_at), title: h.reason, why: 'Hold open more than 7 days', detail: h.type, href: `#tenants/${encodeURIComponent(h.tenancy_id)}/tenancy` });
    // Platform: failed messages, quarantined Stripe events, components down (System roles; finance sees quarantine too).
    if (health.canSee(s) || can(s, 'landlords.money')) {
      const q = Number(db.get(`SELECT COUNT(*) AS n FROM stripe_inbox WHERE state = 'quarantined'`).n);
      const caseShown = items.some(i => i.kind === 'case' && /quarantined/i.test(i.title));
      if (q && !caseShown) add('quarantine', { kind: 'system', tone: 'error', at: null, title: `${q} Stripe event${q > 1 ? 's' : ''} quarantined`, why: 'Needs investigation, not a retry', detail: 'Stripe inbox', href: health.canSee(s) ? '#system/health' : '#finance' });
    }
    if (health.canSee(s)) {
      const f = Number(db.get(`SELECT COUNT(*) AS n FROM outbox WHERE status = 'failed' AND updated_at > ?`, now - 7 * DAY).n);
      if (f) add('outbox-failed', { kind: 'system', tone: 'error', at: null, title: `${f} message${f > 1 ? 's' : ''} failed to send (7 days)`, why: 'Failed job', detail: 'Retry under System → Health', href: '#system/health' });
      const fj = db.all(`SELECT step FROM job_runs WHERE job IN ('cron','local') AND outcome = 'failed' AND started_at > ? GROUP BY step`, now - DAY).map(r => r.step);
      if (fj.length) add('jobs-failed', { kind: 'system', tone: 'error', at: null, title: `Scheduled step failed: ${fj.join(', ')}`, why: 'Failed job (24 hours)', detail: 'System → Health', href: '#system/health' });
      for (const c of health.check().components.filter(x => x.status === 'down')) add(`down:${c.key}`, { kind: 'system', tone: 'error', at: c.lastSeen, title: `${c.name}: down`, why: c.summary, detail: 'System → Health', href: '#system/health' });
    }
    const rank = { error: 0, warning: 1, info: 2 };
    items.sort((a, b) => rank[a.tone] - rank[b.tone] || (a.at ?? Infinity) - (b.at ?? Infinity));
    return items.slice(0, 50).map(i => ({ atKind: 'since', ...i }));
  }

  function view(s, query = {}) {
    need(ops, s, 'dashboard.read');
    const includeTest = query.test === 'include';
    const sup = support.attention(s);
    let req = null;
    try { req = requests()?.attention(s, { includeTest }) || null; } catch { req = null; }
    const svc = service(s, sup, req);
    const out = {
      business: can(s, 'landlords.list') ? business(s, { includeTest }) : null,
      service: { tiles: svc.tiles },
      attention: attention(s, { includeTest, sup, queue: svc.queue, req }),
      queue: !!svc.queue?.cases,
      mine: (svc.queue?.cases || []).filter(c => c.owner === s.id),
      demo,
    };
    ops.audit(s.id, 'console.read.dashboard', null, `${out.attention.length} item(s) needing attention${includeTest ? ', test accounts included' : ''}`);
    return out;
  }
  return { view };
}
export { PAID_STATES };
