// Landlord dashboard (Founder, 29 Dec 2026): the figures and lists on the first page after sign-in, worked out from the
// rent accounts and records the landlord already has. Pure functions, so the server computes them (GET /api/dashboard)
// and the tests can check them with synthetic tenancies. Money is integer pence; dates are London dates.
import { T0, pad, parse, daysInMonth, dayDiff, addDays, bal, EVID, evStatus, gbp, fD, nextAction, repairLabel, INSURANCE_ON, policyTypeLabel } from './domain.js';
import { held as verifyHeld } from './verification.js';

const ym = d => String(d).slice(0, 7);
export const monthEnd = m => `${m}-${pad(daysInMonth(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1))}`;
const monthName = (m, style) => parse(m + '-01').toLocaleDateString('en-GB', { month: style, year: style === 'long' ? 'numeric' : undefined, timeZone: 'UTC' });
// The n months up to and including today's, oldest first, as "YYYY-MM".
export function lastMonths(n, today = T0()) {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)) - 1, out = [];
  for (let i = n - 1; i >= 0; i--) { const d = new Date(Date.UTC(y, m - i, 1)); out.push(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`); }
  return out;
}
const isReceipt = (t, e) => e.type === 'receipt' || (e.type === 'reversal' && t.entries.find(x => x.id === e.rev)?.type === 'receipt');
// Rent received in a month: receipts dated in it, less any reversed.
export const incomeIn = (t, m) => -(t.entries || []).filter(e => ym(e.d) === m && isReceipt(t, e)).reduce((a, e) => a + e.p, 0);
// The rent account balance at the end of a day (positive: owed).
export const balanceAt = (t, d) => (t.entries || []).filter(e => e.d <= d).reduce((a, e) => a + e.p, 0);
const pct = (from, to) => Math.round((to - from) / from * 1000) / 10;

// Rental income against arrears, month by month, for the last n months (this month so far last).
// income: rent received in the month. arrears: what tenants owed at the month's end (today, for this month), summed
// over every tenancy with a rent account (credit on one account never offsets arrears on another).
// growth: this month's income so far against the same days of the same month last year when there was income then,
// otherwise against the same days of last month.
export function incomeVsArrears(tenancies, today = T0(), n = 12) {
  const list = tenancies.filter(t => t.status !== 'draft' && Array.isArray(t.entries) && t.entries.length);
  const cur = ym(today);
  const rows = lastMonths(n + 1, today).map(m => {
    const end = m === cur ? today : monthEnd(m);
    return {
      m, label: monthName(m, 'short'), long: monthName(m, 'long'), end, partial: m === cur,
      income: list.reduce((a, t) => a + incomeIn(t, m), 0),
      arrears: list.reduce((a, t) => a + Math.max(0, balanceAt(t, end)), 0),
    };
  });
  const months = rows.slice(1), now = rows[rows.length - 1], prev = rows[rows.length - 2], lastYear = rows[0];
  // Like for like (Founder, 30 Dec 2026, on the CTO's advice): this month so far against the same days of the month it
  // is compared with (1 to today's date, or that month's last day if shorter), not a whole month.
  const day = Number(today.slice(8, 10));
  const sameDays = r => { const last = new Date(Date.UTC(+r.m.slice(0, 4), +r.m.slice(5, 7), 0)).getUTCDate(), to = Math.min(day, last);
    return { income: list.reduce((a, t) => a + -(t.entries || []).filter(e => ym(e.d) === r.m && e.d <= `${r.m}-${String(to).padStart(2, '0')}` && isReceipt(t, e)).reduce((x, e) => x + e.p, 0), 0),
      label: `${to === last && day >= last ? '' : `1 to ${to} `}${r.long}` }; };
  const yr = sameDays(lastYear), mo = sameDays(prev);
  const growth = yr.income > 0 ? { basis: 'year', from: lastYear.m, fromLabel: yr.label, fromIncome: yr.income, to: now.m, toLabel: now.long, toIncome: now.income, pct: pct(yr.income, now.income) }
    : mo.income > 0 ? { basis: 'month', from: prev.m, fromLabel: mo.label, fromIncome: mo.income, to: now.m, toLabel: now.long, toIncome: now.income, pct: pct(mo.income, now.income) }
    : { basis: null, pct: null, to: now.m, toLabel: now.long, toIncome: now.income };
  const change = now.arrears - prev.arrears;
  const arrearsTrend = { now: now.arrears, prev: prev.arrears, prevLabel: prev.long, change, direction: change > 0 ? 'up' : change < 0 ? 'down' : 'flat',
    // Over the whole window: the first month's arrears against now.
    first: months[0].arrears, firstLabel: months[0].long };
  return { months, growth, arrearsTrend };
}

// One sentence for each, used under the chart and read by screen readers.
export function growthText(g) {
  if (!g || g.basis === null) return `No rent was received in the months to compare with, so there is no growth rate yet. ${g ? `${gbp(g.toIncome)} received in ${g.toLabel} so far.` : ''}`.trim();
  const dir = g.pct > 0 ? `up ${g.pct}%` : g.pct < 0 ? `down ${Math.abs(g.pct)}%` : 'unchanged';
  return `Income in ${g.toLabel} so far is ${dir} on the same days ${g.basis === 'year' ? 'last year' : 'last month'} (${gbp(g.toIncome)} against ${gbp(g.fromIncome)} in ${g.fromLabel}).`;
}
export function arrearsText(a) {
  const move = a.direction === 'up' ? `up ${gbp(a.change)}` : a.direction === 'down' ? `down ${gbp(-a.change)}` : 'unchanged';
  return `Arrears are ${gbp(a.now)} today, ${move} since the end of ${a.prevLabel}${a.first !== a.now ? `, and ${a.now > a.first ? 'higher' : 'lower'} than the ${gbp(a.first)} at the end of ${a.firstLabel}` : ''}.`;
}

/* ---------- documents that need updating ---------- */
const DOC_NAMES = {
  terms: 'Tenancy agreement (written terms)', deposit: 'Deposit protection and prescribed information', gas: 'Gas safety record',
  eicr: 'Electrical safety report (EICR)', epc: 'Energy performance certificate (EPC)', alarms: 'Smoke and carbon monoxide alarm test', licence: 'Property licence',
};
export const DOC_WINDOW_DAYS = 60;
const DOC_RANK = { expired: 0, missing: 1, expiring: 2 };
// Evidence that is missing, expired, or expires (or is due for review) within 60 days, on active tenancies; insurance
// cover ending without a renewal (when insurance is on); and Right to Rent follow-up checks due (rtr: [{ tid, due }]).
// Most urgent first: expired (longest overdue first), then missing, then expiring (soonest first).
export function documentsDue(tenancies, today = T0(), { rtr = [], days = DOC_WINDOW_DAYS } = {}) {
  const out = [], limit = addDays(today, days);
  const add = (t, key, label, due, state, tab) => out.push({ key: `${t.id}:${key}`, tid: t.id, address: t.address || 'New tenancy', label, due, state, days: due ? dayDiff(today, due) : null, tab });
  const active = tenancies.filter(t => t.status === 'active');
  for (const t of active) {
    for (const [k] of EVID) {
      const st = evStatus(t, k), e = t.evidence?.[k];
      if (st === 'n/a') continue;
      if (st === 'missing') add(t, k, DOC_NAMES[k], null, 'missing', 'evidence');
      else if (e?.review && e.review < today) add(t, k, DOC_NAMES[k], e.review, 'expired', 'evidence');
      else if (e?.review && e.review <= limit) add(t, k, DOC_NAMES[k], e.review, 'expiring', 'evidence');
    }
    if (INSURANCE_ON) {
      const ps = t.insurance?.policies || [];
      for (const p of ps) {
        if (!p.end || p.end > limit) continue;
        if (ps.some(q => q !== p && q.start > p.start && q.start <= addDays(p.end, 1))) continue; // renewed
        if (p.end < addDays(today, -days)) continue; // long gone
        add(t, 'ins:' + p.id, `Insurance: ${policyTypeLabel(p.type)}${p.provider ? `, ${p.provider}` : ''}`, p.end, p.end < today ? 'expired' : 'expiring', 'insurance');
      }
    }
  }
  for (const r of rtr) {
    const t = active.find(x => x.id === r.tid);
    if (!t || !r.due || r.due > limit) continue;
    add(t, 'rtr:' + (r.id || r.due), 'Right to Rent follow-up check', r.due, r.due < today ? 'expired' : 'expiring', 'details');
  }
  return out.sort((a, b) => DOC_RANK[a.state] - DOC_RANK[b.state] || String(a.due || '').localeCompare(String(b.due || '')) || a.address.localeCompare(b.address));
}

/* ---------- needs your attention ---------- */
// Each item: { key, kind, title, detail, tid?, go: { view, ...ui } }, most pressing first.
// tenancies may carry inventoryDue (worked out by the server from the documents); enquiries: unanswered marketplace
// enquiries [{ id, listingId, title, name, kind, t }].
export function attentionItems(tenancies, { enquiries = [], today = T0(), paymentsOn = true, availabilitySet = true } = {}) {
  const out = [];
  const where = t => t.address || 'New tenancy';
  for (const t of tenancies) {
    if (['archived', 'returned'].includes(t.status)) continue;
    if (verifyHeld(t) && t.verify?.reportReadyAt && t.verify.stage === 'submitted')
      out.push({ key: 'report:' + t.id, kind: 'report', rank: 0, title: `${t.tenant?.name || 'Your tenant'}'s report is ready to review`, detail: where(t), tid: t.id, go: { view: 'tenancy', tid: t.id, tab: 'details' } });
    // Approved and signed, first rent due, but rent payments aren't on: the tenant can't pay (Founder, 30 Dec 2026).
    if (!paymentsOn && verifyHeld(t) && t.verify?.stage === 'agreed')
      out.push({ key: 'rent-setup:' + t.id, kind: 'setup', rank: 0, title: 'Switch on rent payments', detail: `${t.tenant?.name || 'Your tenant'} is ready to pay the first month’s rent for ${where(t)}`, tid: t.id, go: { view: 'settings', stab: 'payments' } });
    if (t.status === 'draft' && !verifyHeld(t))
      out.push({ key: 'setup:' + t.id, kind: 'setup', rank: 4, title: 'Finish setting up this tenancy', detail: `${where(t)}: step ${(t.setupStep || 0) + 1} of 7`, tid: t.id, go: { view: 'setup', tid: t.id } });
    if (t.status !== 'active') continue;
    const b = bal(t), short = !['none', 'cleared'].includes(t.rec?.state || 'none');
    if (b > 0 || short || (t.queries || []).length) {
      const next = nextAction(t);
      out.push({ key: 'rent:' + t.id, kind: 'rent', rank: 1, amount: Math.max(0, b), title: b > 0 ? `${gbp(b)} rent owed` : 'Tenant query about rent', detail: `${where(t)}. ${/^Update evidence/.test(next) ? 'Follow it up on the Recovery tab.' : next}`, tid: t.id, go: { view: 'tenancy', tid: t.id, tab: 'recovery' } });
    }
    if (t.inventoryDue)
      out.push({ key: 'inv:' + t.id, kind: 'inventory', rank: 3, title: 'Add the check-in inventory before move-in', detail: where(t), tid: t.id, go: { view: 'inventories', invSec: 'inventories' } });
    for (const r of t.repairs || []) {
      if (r.status === 'reported') out.push({ key: 'rep:' + r.id, kind: 'repair', rank: r.urgency === 'urgent' ? 2 : 5, title: `Repair reported: ${repairLabel(r.cat).toLowerCase()}${r.urgency === 'urgent' ? ' (urgent)' : ''}`, detail: `${where(t)}. Book it or reply to the tenant.`, tid: t.id, go: { view: 'inventories', invSec: 'repairs', repOpen: r.id } });
      else if (r.status === 'quoted' && r.quote?.status === 'pending') out.push({ key: 'quote:' + r.id, kind: 'repair', rank: 5, title: `Quote to approve: ${gbp(r.quote.amount)}`, detail: `${where(t)}, ${repairLabel(r.cat).toLowerCase()}`, tid: t.id, go: { view: 'inventories', invSec: 'repairs', repOpen: r.id } });
    }
  }
  for (const e of enquiries)
    out.push({ key: 'enq:' + e.id, kind: 'enquiry', rank: 6, title: `New ${e.kind === 'viewing' ? 'viewing request' : 'enquiry'}`, detail: `${e.title}. From ${e.name}, ${fD(new Date(e.t).toISOString().slice(0, 10))}`, go: { view: 'marketplace', lid: e.listingId, ltab: 'enquiries' } });
  // Rent payments not set up: a task here, not a note under the figures (Founder, 30 Dec 2026). Only when no tenancy
  // is already waiting on them (that item says the same, more specifically).
  if (!paymentsOn && !out.some(x => x.key.startsWith('rent-setup:'))) out.push({ key: 'payments', kind: 'setup', rank: 7, title: 'Set up rent payments', detail: 'Tenants can pay you in RentWatch once you connect Stripe', go: { view: 'settings', stab: 'payments' } });
  // Viewing availability not set: a task here, not a note under Upcoming viewings (Founder, 30 Dec 2026).
  if (!availabilitySet) out.push({ key: 'availability', kind: 'setup', rank: 7, title: 'Set your viewing availability', detail: 'So renters can book viewings at times that suit you', go: { view: 'settings', stab: 'viewings' } });
  return out.sort((a, b) => a.rank - b.rank || (b.amount || 0) - (a.amount || 0) || a.key.localeCompare(b.key)).map(({ rank, amount, ...x }) => x);
}

// Homes and how many are let: each address (or each tenancy still being set up without one) is one home.
export function occupancy(tenancies) {
  const homes = new Map();
  for (const t of tenancies) {
    if (t.status === 'archived') continue;
    const k = t.address ? String(t.address).toLowerCase() : 'id:' + t.id;
    homes.set(k, homes.get(k) || t.status === 'active');
  }
  const let_ = [...homes.values()].filter(Boolean).length;
  return { homes: homes.size, let: let_, pct: homes.size ? Math.round(let_ / homes.size * 100) : null };
}
