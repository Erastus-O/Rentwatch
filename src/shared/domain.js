// RentWatch domain rules shared by the server (authoritative) and the browser (display only).
// Money is integer pence. Due dates are Europe/London calendar dates as YYYY-MM-DD strings.
// Event instants are UTC milliseconds.

/* ---------------- constants ---------------- */
export const EVID = [
  ['terms', 'Written terms and information sheet', 'Statutory duty', 'Written statement of terms, or the 2026 information sheet for existing tenancies, with proof of delivery.'],
  ['deposit', 'Deposit protected and prescribed information served', 'Statutory bar', 'Protected in a government scheme with prescribed information served within 30 days. Failure blocks most possession grounds.'],
  ['gas', 'Gas safety record', 'Statutory duty', 'Annual check by a Gas Safe engineer, copy to the tenant within 28 days.'],
  ['eicr', 'Electrical safety report (EICR)', 'Statutory duty', 'Every 5 years, copy to the tenant.'],
  ['epc', 'Energy performance certificate', 'Statutory duty', 'Rated E or above, given at the start.'],
  ['alarms', 'Smoke and carbon monoxide alarms', 'Statutory duty', 'Tested on the first day of the tenancy.'],
  ['licence', 'Property licence', 'Statutory duty', 'Only where the council runs selective, additional or HMO licensing for the property.'],
];
export const EVID_KEYS = EVID.map(e => e[0]);
// Contact paused: while the tenant is in Breathing Space (or another debt protection), or contact with them is
// unsafe, no message goes to them and no possession step can be taken. Set by the landlord, or by the tenant
// asking for it; only the landlord turns it off, with a reason. t.pause = { reason, note, since, by } or null.
export const PAUSE_REASONS = [
  ['protect', 'Breathing Space or other debt protection'],
  ['unsafe', 'Unsafe or restricted contact'],
];
export const pauseLabel = r => (PAUSE_REASONS.find(x => x[0] === r) || PAUSE_REASONS[1])[1];
export const contactPaused = t => t.pause || null;
// Something the tenant raised about their account (they say they've paid, or something looks wrong). The landlord
// is alerted; nothing is paused. t.queries = [{ id, kind: 'paid' | 'dispute', text, t }].
export const QUERY_LABEL = { paid: 'Says they have paid', dispute: 'Says something looks wrong' };
export const RECS = {
  none: 'Up to date', unmatched: 'Shortfall flagged', confirmed: 'Shortfall confirmed', contacted: 'Tenant contacted',
  negotiating: 'Negotiating a plan', agreed: 'Plan agreed', cleared: 'Cleared', review: 'Needs review',
};
export const ADVICE = [
  ['StepChange Debt Charity', 'https://www.stepchange.org', '0800 138 1111'],
  ['National Debtline', 'https://nationaldebtline.org', '0808 808 4000'],
  ['Citizens Advice', 'https://www.citizensadvice.org.uk', '0800 144 8848'],
  ['Shelter England', 'https://england.shelter.org.uk', '0808 800 4444'],
  ['Turn2us benefits checker', 'https://www.turn2us.org.uk', ''],
];
export const PRICE = 1500;          // Basic: £15 a month per active tenancy, in pence
export const PREMIUM_PRICE = 2500;  // Premium: £25 a month per active tenancy, in pence
export const PRICE_VERSION = 'gbp-per-tenancy-v2';
export const TRIAL_DAYS = 14;
export const TRIAL_LIMIT = 2;       // active tenancies during the free trial
/* ---------------- plans ----------------
   Free trial: 14 days, up to two tenancies, no card. Basic: per tenancy, rent paid in RentWatch with the payment
   provider's processing fee taken from each payment. Premium (recommended): per tenancy, RentWatch covers the
   processing fee on Direct Debit and pay by bank (not cards: see FEE_COVER_METHODS), and adds listing homes and
   booking inventories and repairs (their service costs apply). */
export const PLANS = {
  trial: { name: 'Free trial', price: 0, limit: TRIAL_LIMIT, feeCovered: false, premium: false },
  basic: { name: 'Basic', price: PRICE, limit: null, feeCovered: false, premium: false },
  premium: { name: 'Premium', price: PREMIUM_PRICE, limit: null, feeCovered: true, premium: true },
};
export const PLAN_FEATURES = {
  trial: [`Up to ${TRIAL_LIMIT} tenancies`, 'Invite your tenants', 'Rent paid in RentWatch (processing fee taken from each payment)', 'No card to start'],
  basic: ['Invite your tenants', 'Rent paid in RentWatch (processing fee taken from each payment)', 'Rent accounts, plans and evidence', 'No card to start'],
  premium: ['Everything in Basic', 'No processing fee on Direct Debit or bank payments (card payments carry the card fee)', 'List homes to rent', 'Book inventories and repairs', 'No card to start'],
};
// The plan an account is on now: the trial until a paid plan starts. Paid states keep their plan.
export const planOf = b => (!b || b.state === 'trial' || !b.plan ? 'trial' : b.plan);
export const tenancyLimit = b => PLANS[planOf(b)].limit;
export const isPremium = b => PLANS[planOf(b)].premium && !['grace_over', 'cancelled'].includes(b?.state);
export const feeCovered = b => PLANS[planOf(b)].feeCovered && !['grace_over', 'cancelled'].includes(b?.state);
// What a plan costs a month for this many active tenancies (at least one).
export const planCost = (plan, active) => PLANS[plan].price * Math.max(1, active || 0);
// Kept for older screens: the most tenancies any plan allows before it is per tenancy.
export const LIMIT = TRIAL_LIMIT;
export const INVITE_HOURS = 48;
export const GRACE_DAYS = 7;
export const SAFE_HOURS = [8, 20];  // contact allowed from 08:00 to 19:59 Europe/London
// Terms and privacy notice version recorded at sign-up. Release v0.8, admin Inventory & repairs (31 Dec 2026): the date must match the release day;
// if the release moves, change it here, in web/access.jsx, web/site/legal/*.md and test/legal.test.js together.
export const TERMS_VERSION = '0.8';

// Possession enforcement steps, in the order they must be completed.
export const HC = [
  ['transfer', 'Transfer to the High Court granted (section 42 County Courts Act 1984)', 'Order or court reference'],
  ['permission', 'Permission to issue a writ of possession', 'Court reference'],
  ['occnotice', 'Notice of the application given to every occupier', 'Evidence reference'],
  ['costs', 'Officer fees and costs approved by the landlord', 'Quote reference'],
  ['writ', 'Writ of possession issued', 'Writ number'],
];
export const CC = [
  ['warrant', 'Warrant of possession requested (form N325)', 'Court reference'],
  ['bailiff', 'County Court bailiff appointment received', 'Appointment reference'],
  ['n54', 'Notice of eviction (N54) sent to occupiers', 'Evidence reference'],
];

/* ---------------- clock ---------------- */
let nowFn = () => Date.now();
export const setNow = fn => { nowFn = fn; };
export const now = () => nowFn();

const LDN = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
});
export function london(ms) {
  const p = Object.fromEntries(LDN.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
export const T0 = () => london(now()).date;
export const hourNow = () => london(now()).hour;
const LDN_MIN = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
// Now in London as "YYYY-MM-DDTHH:MM", to compare with viewing slots.
export function londonStamp(ms = now()) {
  const p = Object.fromEntries(LDN_MIN.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/* ---------------- viewings ----------------
   A landlord opens viewing times for a listing (a date, from and to, and how long each viewing is); RentWatch
   splits them into slots. Renters book a free slot from the website or the tenant app. Times are London time. */
export const VIEW_SLOT_MINS = [15, 20, 30, 45, 60];
export const VIEW_STATUS = { booked: ['Booked', 't-info'], attended: ['Attended', 't-ok'], no_show: ['Did not come', 't-warn'], cancelled: ['Cancelled', 't-mute'] };
const toMin = hm => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
const toHM = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
// The slots in one block of availability, as "YYYY-MM-DDTHH:MM" starts.
export const blockSlots = b => { const out = []; for (let m = toMin(b.from); m + b.slot <= toMin(b.to); m += b.slot) out.push(`${b.date}T${toHM(m)}`); return out; };
// Future slots for a listing, each with whether it's taken.
export function viewingSlots(availability = [], taken = [], at = londonStamp()) {
  const busy = new Set(taken);
  return availability.flatMap(b => blockSlots(b).map(start => ({ start, mins: b.slot, block: b.id, taken: busy.has(start) })))
    .filter(s => s.start > at).sort((a, b) => (a.start < b.start ? -1 : 1));
}
export const slotEnd = (start, mins) => toHM(toMin(start.slice(11)) + mins);
export const slotText = (start, mins) => `${fD(start.slice(0, 10))}, ${start.slice(11)} to ${slotEnd(start, mins)}`;

/* ---------------- dates ---------------- */
export const pad = n => String(n).padStart(2, '0');
export const isISODate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && iso(parse(s)) === s;
export const parse = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(Date.UTC(y, (m || 1) - 1, d || 1)); };
export const iso = d => d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
export const daysInMonth = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
export const addDays = (s, n) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
export function addMonths(s, n) {
  const d = parse(s), x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  x.setUTCDate(Math.min(d.getUTCDate(), daysInMonth(x.getUTCFullYear(), x.getUTCMonth())));
  return iso(x);
}
export const dayDiff = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
export const isoFromMs = ms => london(ms).date;

/* ---------------- formatting ---------------- */
export function gbp(p) {
  p = Math.round(p || 0);
  const neg = p < 0; p = Math.abs(p);
  const s = '£' + Math.floor(p / 100).toLocaleString('en-GB') + (p % 100 ? '.' + pad(p % 100) : '');
  return neg ? '−' + s : s;
}
// Parses "£1,234.56" into integer pence. Returns NaN for anything that is not a finite amount.
export function pence(v) {
  const s = String(v ?? '').replace(/[£,\s]/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return NaN;
  const [w, f = ''] = s.replace('-', '').split('.');
  const p = Number(w) * 100 + Number((f + '00').slice(0, 2));
  return s.startsWith('-') ? -p : p;
}
export const fD = s => s ? parse(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'not set';
// Dates written out ("1 December 2026"), as the design guide asks, for the tenant's pages (30 Dec 2026). fD keeps the
// short month for the landlord's dense tables and the emails, which tests and templates rely on.
export const fDL = s => s ? parse(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : 'not set';
export const fT = ms => ms ? new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }) : 'never';
export const monthLabel = s => parse(s).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const normPC = s => String(s || '').toUpperCase().replace(/\s+/g, '');

/* ---------------- schedule and ledger ---------------- */
export function dueDate(t, y, m) {
  const yy = y + Math.floor(m / 12), mm = ((m % 12) + 12) % 12, dim = daysInMonth(yy, mm);
  if (t.dueDay <= dim) return `${yy}-${pad(mm + 1)}-${pad(t.dueDay)}`;
  return t.shortMonth === 'next' ? iso(new Date(Date.UTC(yy, mm + 1, 1))) : `${yy}-${pad(mm + 1)}-${pad(dim)}`;
}
// Every rental period whose due date has arrived, derived from the agreement.
export function duePeriods(t, upto = T0()) {
  if (!t.firstDue || !t.dueDay || !t.rent) return [];
  const f = parse(t.firstDue), out = [];
  let y = f.getUTCFullYear(), m = f.getUTCMonth();
  for (let n = 0; n < 600; n++) {
    const d = dueDate(t, y, m);
    if (d > upto) break;
    if (t.ending && t.ending.status === 'scheduled' && d >= t.ending.end) break; // no rent falls due on or after the end date
    if (d >= t.firstDue) out.push({ period: `${y}-${pad(m + 1)}`, d });
    m++; if (m > 11) { m = 0; y++; }
  }
  return out;
}
export const bal = t => t.entries.reduce((a, e) => a + e.p, 0);
export const charges = t => t.entries.filter(e => e.type === 'charge' || e.type === 'opening');
export function received(t) {
  let r = 0;
  for (const e of t.entries) {
    if (e.type === 'receipt') r -= e.p;
    if (e.type === 'reversal' && t.entries.find(x => x.id === e.rev)?.type === 'receipt') r -= e.p;
  }
  return r;
}
// Due date of the oldest charge not covered by credits (first in, first out).
export function oldest(t) {
  const ch = t.entries.filter(e => e.p > 0 && e.type !== 'reversal').sort((a, b) => a.d < b.d ? -1 : 1);
  let credit = ch.reduce((a, e) => a + e.p, 0) - bal(t);
  for (const c of ch) { if (credit >= c.p) credit -= c.p; else return c.d; }
  return null;
}
export function nextDue(t, n = T0()) {
  const p = parse(n);
  let d = dueDate(t, p.getUTCFullYear(), p.getUTCMonth());
  if (d <= n) d = dueDate(t, p.getUTCFullYear(), p.getUTCMonth() + 1);
  // A tenancy that hasn't started yet: the first charge is the next one.
  return t.firstDue && d < t.firstDue ? t.firstDue : d;
}
// Rent is paid in RentWatch and confirmed by the payment provider, so the account is always current:
// there is no manual reconciliation against a bank statement.
export const fresh = () => true;
export const curPlan = t => (t.plans || []).filter(p => p.status !== 'superseded' && p.status !== 'withdrawn').slice(-1)[0];
export function ledgerRows(t) {
  const rows = t.entries.slice().sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : (a.p > 0 ? -1 : 1));
  let run = 0;
  return rows.map(e => { run += e.p; return { ...e, run, reversed: t.entries.some(x => x.rev === e.id) }; }).reverse();
}

/* ---------------- payment plans ---------------- */
// Splits a baseline into equal monthly extras plus one smaller final instalment.
export function schedule(base, extra, first) {
  if (!(extra > 0) || !(base > 0)) return [];
  const n = Math.floor(base / extra), rem = base % extra, list = [];
  for (let i = 0; i < n; i++) list.push({ d: addMonths(first, i), amt: extra });
  if (rem > 0) list.push({ d: addMonths(first, n), amt: rem });
  return list;
}
// The plan month by month: rent plus the instalment, with a status. A proposal changes nothing the tenant pays
// until it is agreed; once agreed, each month's instalment is added to what they're asked to pay with their rent.
export const PLAN_ROW = { proposed: ['Proposed', 't-info'], paid: ['Paid', 't-ok'], due: ['Due now', 't-warn'], behind: ['Behind', 't-red'], upcoming: ['Upcoming', 't-mute'] };
export function planTable(t, p, today = T0()) {
  if (!p) return [];
  const base = p.status === 'proposed' ? Math.max(0, bal(t)) : p.baseline;
  const sch = schedule(base, p.extra, p.first);
  const paid = p.status === 'accepted' || p.status === 'completed' ? (p.status === 'completed' ? base : planProgress(t, p).toPlan) : 0;
  const due = nextDue(t, today);
  let cum = 0;
  return sch.map(i => {
    cum += i.amt;
    const key = p.status === 'proposed' ? 'proposed' : paid >= cum ? 'paid' : i.d < today ? 'behind' : (due && i.d <= due) ? 'due' : 'upcoming';
    return { d: i.d, rent: t.rent, instalment: i.amt, total: t.rent + i.amt, key };
  });
}
// What the tenant is asked to pay under an agreed plan: rent still owed since the agreement, the next rent if it is
// due within a week, and the instalments due by then that aren't paid yet; if nothing is due yet, the next payment
// in the plan. Null without an agreed plan.
export function planDue(t, today = T0()) {
  const p = curPlan(t), b = bal(t);
  if (p?.status !== 'accepted' || b <= 0) return null;
  const g = planProgress(t, p), due = nextDue(t, today), soon = due && dayDiff(today, due) <= 7;
  const by = soon ? due : today;
  const instalment = Math.max(0, schedule(p.baseline, p.extra, p.first).filter(i => i.d <= by).reduce((a, i) => a + i.amt, 0) - g.toPlan);
  const rent = g.newUnpaid + (soon ? t.rent : 0);
  const total = Math.min(rent + instalment, b + (soon ? t.rent : 0));
  if (total > 0) return { rent, instalment: Math.min(instalment, total), total, due: by };
  // Nothing due yet: the next payment in the plan, so the tenant isn't asked for the whole balance.
  const next = planTable(t, p, today).find(r => r.key !== 'paid');
  return next ? { rent: next.rent, instalment: next.instalment, total: next.total, due: next.d } : null;
}
// Allocation: receipts since agreement pay current rent first, then the plan. Instalments are never posted as debt.
export function planProgress(t, p) {
  const since = p.acceptedAt;
  const ch = t.entries.filter(e => e.type === 'charge' && e.d >= since).reduce((a, e) => a + e.p, 0);
  const rc = -t.entries.filter(e => e.d >= since && (e.type === 'receipt' || e.type === 'reversal')).reduce((a, e) => a + e.p, 0);
  const toRent = Math.min(rc, ch), toPlan = Math.max(0, rc - toRent), sch = schedule(p.baseline, p.extra, p.first);
  const expected = sch.filter(i => i.d <= T0()).reduce((a, i) => a + i.amt, 0);
  return { toPlan, remaining: Math.max(0, p.baseline - toPlan), newUnpaid: Math.max(0, ch - toRent), expected, behind: toPlan < expected };
}
export function planSummary(t, base, extra, first) {
  const s = schedule(base, extra, first), last = s[s.length - 1];
  return { list: s, full: s.filter(i => i.amt === extra).length, last, odd: !!(last && last.amt !== extra), monthly: t.rent + extra };
}

/* ---------------- evidence ---------------- */
export function evStatus(t, k) {
  const e = t.evidence?.[k];
  if (!e || e.applies === undefined) return 'missing';
  if (!e.applies) return e.basis ? 'n/a' : 'missing';
  if (!e.ref || !e.verifier || !e.review) return 'missing';
  if (e.review < T0()) return 'overdue';
  if (dayDiff(T0(), e.review) <= 30) return 'upcoming';
  return 'verified';
}
export const evBad = t => EVID.filter(([k]) => ['missing', 'overdue'].includes(evStatus(t, k)));
export const evTag = { missing: ['Missing', 't-red'], overdue: ['Overdue', 't-red'], upcoming: ['Review soon', 't-warn'], verified: ['Verified', 't-ok'], 'n/a': ['Not applicable', 't-mute'] };

/* ---------------- recovery ---------------- */
// Checks before a supportive message may be queued (and again by the worker immediately before dispatch).
export function sendBlocks(t, { dispatch = false } = {}) {
  const b = [];
  if (t.status !== 'active') b.push('The tenancy is not active.');
  if (t.pause) b.push('Contact with the tenant is paused.');
  if (bal(t) <= 0) b.push('Nothing is owed.');
  if (t.rec.state === 'unmatched') b.push('Confirm the shortfall first.');
  const hr = hourNow();
  if (hr < SAFE_HOURS[0] || hr >= SAFE_HOURS[1]) b.push('Outside safe hours (8am to 8pm).');
  if (!dispatch && t.rec.msgs.some(m => m.status === 'sent' || m.status === 'queued') && !t.rec.allowRepeat) b.push('A message was already sent. Another one needs a recorded review.');
  if (/no contact/i.test(t.tenant?.safe || '')) b.push('Contact restrictions say no contact.');
  return b;
}
export function supportiveMessage(t) {
  return `We haven't matched the full rent due on ${fD(oldest(t))}. Our statement shows ${gbp(bal(t))} outstanding. If you've paid, please tell us so we can check. You can also suggest an affordable repayment amount or ask for help.\n\nView your statement in RentWatch.\nFree independent advice: StepChange 0800 138 1111, National Debtline 0808 808 4000, Citizens Advice 0800 144 8848.`;
}

/* ---------------- the recovery journey ----------------
   1 Shortfall flagged: rent is short after the due date. The landlord is alerted and the tenant gets a
     neutral notice straight away (unless contact is restricted), with ways to pay, say they've paid or dispute.
   2 Tenant responds: they pay, say they've paid, or say something looks wrong (the landlord is alerted).
   3 Payment plan: the tenant is told the payment wasn't received and offered a plan.
   4 Further action: a formal reminder, Universal Credit direct payment, an insurance claim.
   5 Court: once 3 months' rent is owed (Ground 8), possession can be prepared with a solicitor. */
export const JOURNEY = [
  ['flagged', 'Shortfall flagged'], ['tenant', 'Tenant responds'],
  ['plan', 'Payment plan'], ['further', 'Further action'], ['court', 'Court'],
];
export const REMINDER_GAP_DAYS = 14;
export const lastReminder = t => (t.rec?.reminders || []).slice(-1)[0] || null;
export const contactRestricted = t => /no contact/i.test(t.tenant?.safe || '') || !!t.pause;
export function journey(t, today = T0()) {
  const b = t.status === 'active' ? bal(t) : 0;
  if (b <= 0) return { stage: null, index: -1 };
  const p = curPlan(t), onTrack = p?.status === 'accepted' && !planProgress(t, p).behind;
  const g = g8(t);
  let stage;
  if (t.rec.state === 'none' || t.rec.state === 'cleared') stage = 'flagged'; // owed, but not past the due cut-off yet
  else if (t.rec.state === 'unmatched') stage = 'tenant';
  else if (g.ok && !onTrack) stage = 'court';
  else if ((t.rec.reminders || []).length || t.rec.state === 'review' || (p?.status === 'accepted' && !onTrack)) stage = 'further';
  else stage = 'plan';
  const index = JOURNEY.findIndex(([k]) => k === stage);
  const last = lastReminder(t);
  const reminderDue = !last || dayDiff(last.d, today) >= REMINDER_GAP_DAYS;
  return { stage, index, paused: t.pause || null, plan: p || null, onTrack, g8: g, reminderDue, nextReminder: last ? addDays(last.d, REMINDER_GAP_DAYS) : null };
}
// What the tenant is told, at each point. Neutral wording: a missing bank entry is never an accusation.
export const NOTICE = {
  shortfall: t => ({ title: `We haven't received your full rent yet`, body: `Our statement shows ${gbp(bal(t))} outstanding for the rent due on ${fD(oldest(t))}. If you've already paid, tell us and we'll check. You can also pay now, tell us if something looks wrong, or ask for help.` }),
  received: (t, a) => ({ title: `We've checked: your landlord has received your payment`, body: `${a ? gbp(a) + ' has been added to your account. ' : ''}${bal(t) > 0 ? `${gbp(bal(t))} is still outstanding.` : 'You are up to date. Thank you.'}` }),
  notReceived: (t, plan) => ({ title: `No payment has been received`, body: `No payment of the ${gbp(bal(t))} shown on your statement has been received in RentWatch. If you can, please pay now.${plan ? ` If paying in full is hard, your landlord has offered a repayment plan of ${gbp(plan.extra)} a month on top of your rent from ${fD(plan.first)}. You can accept it or suggest a different amount.` : ' If paying in full is hard, you can suggest a repayment plan you can afford.'} Free, independent advice is available from StepChange, National Debtline and Citizens Advice.` }),
  reminder: t => ({ title: `Formal reminder: ${gbp(bal(t))} rent arrears`, body: `This is a formal reminder that ${gbp(bal(t))} rent is outstanding at ${t.address}, about ${(bal(t) / t.rent).toFixed(1)} months' rent. Please pay, or agree a repayment plan with your landlord in RentWatch. If arrears reach 3 months' rent, your landlord may take legal advice about possession. Free, independent advice: StepChange 0800 138 1111, National Debtline 0808 808 4000, Citizens Advice 0800 144 8848.` }),
  checking: t => ({ title: `We've told your landlord`, body: `Thanks for letting us know. Your landlord has been asked to review it against the payments made in RentWatch and reply to you.` }),
};

// Messages the landlord can send the tenant from the Recovery tab, by email and in their RentWatch notifications.
// Each has a default text built from the account; `why` says why it can't be sent right now (or is empty).
export const TRIGGER_MESSAGES = [
  ['upcoming', 'Upcoming payment'], ['shortfall', 'Shortfall'], ['missed', 'Missed payment'],
  ['reminder', 'Formal reminder'], ['possession', 'Possession notice'],
];
export function triggerMessage(t, kind, today = T0()) {
  const b = bal(t), unpaid = unpaidCharges(t), missed = unpaid.filter(c => c.d < today), p = curPlan(t), j = journey(t);
  const live = t.status === 'active', next = live ? nextDue(t) : null;
  const sign = `\n\nYou can pay, see your statement or get in touch in RentWatch.`;
  switch (kind) {
    case 'upcoming': {
      const pi = p?.status === 'accepted' ? planTable(t, p, today).find(r => r.key !== 'paid') : null;
      if (pi && live) return {
        why: '',
        title: `Your payment of ${gbp(t.rent + pi.instalment)} is due on ${fD(next)}`,
        body: `This is a reminder that your rent of ${gbp(t.rent)} for ${t.address} is due on ${fD(next)}, plus ${gbp(pi.instalment)} towards your arrears under your repayment plan: ${gbp(t.rent + pi.instalment)} in total. You can pay in RentWatch by bank or card.` + sign };
    }
    // falls through to the plain rent reminder
    case 'upcoming-rent': return {
      why: !live ? 'The tenancy is not active.' : '',
      title: `Your rent of ${gbp(t.rent)} is due on ${fD(next)}`,
      body: `This is a reminder that your rent of ${gbp(t.rent)} for ${t.address} is due on ${fD(next)}.${b > 0 ? ` ${gbp(b)} is also still outstanding on your account.` : b < 0 ? ` You have ${gbp(-b)} in credit, which will go towards it.` : ''} You can pay in RentWatch by bank or card.` + sign };
    case 'shortfall': return { why: b <= 0 ? 'Nothing is owed.' : '', ...NOTICE.shortfall(t) };
    case 'missed': {
      const c = missed[0];
      return {
        why: !missed.length ? 'No rent payment has been missed.' : '',
        title: c ? `We haven't received your rent due on ${fD(c.d)}` : 'Missed rent payment',
        body: c ? `We haven't received ${c.amt < t.rent ? `${gbp(c.amt)} of the rent` : `the ${gbp(c.amt)} rent`} that was due on ${fD(c.d)}${missed.length > 1 ? `, or ${missed.length - 1} later rent payment${missed.length > 2 ? 's' : ''}` : ''}. In total ${gbp(b)} is outstanding. If you've already paid, tell us and we'll check. If paying is hard, you can suggest a repayment plan you can afford. Free, independent advice is available from StepChange, National Debtline and Citizens Advice.` + sign : '' };
    }
    case 'reminder': return {
      why: b <= 0 ? 'Nothing is owed.' : !j.reminderDue && j.nextReminder ? `A formal reminder was sent recently. The next one can go from ${fD(j.nextReminder)}.` : '',
      ...NOTICE.reminder(t) };
    // A warning that the landlord intends to seek possession, once Ground 8 is met (3 months' rent owed). It is not
    // the legal notice: Form 3A is served formally and recorded on the Possession tab.
    case 'possession': {
      const g = g8(t), months = (Math.max(0, g.q) / t.rent).toFixed(1);
      return {
        why: !g.ok ? `Possession is only possible once 3 months' rent is owed (${gbp(g.thr)}). ${gbp(Math.max(0, g.q))} is owed now.` : t.legal?.service ? 'A possession notice has already been served.' : '',
        title: `Your landlord intends to seek possession of ${t.address}`,
        body: `${gbp(Math.max(0, b))} rent is owed on your account, about ${months} months' rent. Because at least 3 months' rent is unpaid, your landlord intends to serve a formal notice seeking possession of your home (Form 3A, under Section 8 of the Housing Act 1988). This message is not that notice: the formal notice will be served on you separately and will say what happens next.\n\nYou may still be able to avoid this. Please pay what you can now, or agree a repayment plan with your landlord in RentWatch. If you get Universal Credit, you can ask for your housing costs to be paid to your landlord.\n\nGet free, independent advice as soon as possible: Shelter 0808 800 4444, Citizens Advice 0800 144 8848, StepChange 0800 138 1111, National Debtline 0808 808 4000.` + sign };
    }
    default: return null;
  }
}

/* ---------------- possession ---------------- */
export function g8(t) {
  const b = bal(t), ex = t.legal?.excl?.amt || 0, q = b - ex;
  return { b, ex, q, thr: t.rent * 3, ok: q >= t.rent * 3 };
}
export function legalBlocks(t) {
  const r = [], g = g8(t);
  if (t.status !== 'active') r.push(['The tenancy is not active.', 'Owner']);
  if (t.pause) r.push([`Contact paused: ${pauseLabel(t.pause.reason)}.`, 'Owner, once it no longer applies']);
  evBad(t).forEach(([k, l]) => r.push([`Evidence ${evStatus(t, k)}: ${l.toLowerCase()}.`, t.evidence?.[k]?.owner || 'Owner']));
  if (t.legal.benefitUnknown) r.push(['Benefit delay or payment allocation status is unknown, so the case needs manual review.', 'Reviewer']);
  if (!g.ok) r.push([`Qualifying unpaid rent is ${gbp(g.q)}, below the 3-month figure of ${gbp(g.thr)}.`, 'Owner']);
  if (!t.legal.reviewer) r.push(['No qualified reviewer is assigned.', 'Owner']);
  return r;
}
export const curDraft = (t, k) => t.legal.drafts.filter(d => d.kind === k).slice(-1)[0];
export const approvedNow = (t, k) => { const d = curDraft(t, k); return !!(d && d.approved && d.rev === t.rev); };
export const expiry = t => t.legal.service ? addDays(t.legal.service.d, 28) : null;
export function enfReady(t) {
  const o = t.legal.outcome;
  if (!o) return false;
  if (o.type === 'outright') return !!(o.leaveBy && o.leaveBy < T0());
  if (o.type === 'suspended') return !!o.breachConfirmed;
  return false;
}
export function legalStage(t) {
  const L = t.legal;
  if (t.status === 'returned' || t.status === 'archived') return 'Closed';
  if (L.enf?.confirmed || L.surrender) return 'Return to verify';
  if (enfReady(t)) return 'Enforcement';
  if (L.outcome) return 'Order: ' + L.outcome.type;
  if (L.filing) return 'Court';
  if (L.service) return 'Notice served';
  if (curDraft(t, 'notice')) return 'Notice drafting';
  return legalBlocks(t).length ? 'Not cleared' : 'Cleared for review';
}
export const canFile = t => !!(t.legal.service && expiry(t) <= T0() && g8(t).ok && !t.pause && !t.legal.filing);
export const enfSteps = route => route === 'high' ? HC : CC;
export const enfLive = t => enfReady(t) && !t.legal.enf?.stay && !t.legal.enf?.confirmed;
export const enfChecksOK = E => !!(E && E.ck_enf && E.ck_occ && E.ck_nostay);

/* ---------------- portfolio ---------------- */
export function urgency(t) {
  if (t.status === 'draft') return 9;
  if (t.status !== 'active') return 10;
  if (t.pause) return 0;
  if (['confirmed', 'review'].includes(t.rec.state) || (t.legal.service && !t.legal.filing)) return 1;
  if (t.rec.state === 'unmatched' || bal(t) < 0) return 2;
  if (evBad(t).length) return 3;
  if (bal(t) > 0) return 4;
  return 5;
}
export function tags(t) {
  const out = [];
  if (t.status === 'draft') return [['Setup incomplete', 't-warn']];
  if (t.status === 'referred') return [['Referred for specialist handling', 't-warn']];
  if (t.status === 'returned') return [['Possession returned', 't-mute']];
  if (t.status === 'archived') return [['Archived', 't-mute']];
  const iv = t.insurance ? insuranceView(t) : null, nd = iv && notifyDue(iv);
  if (nd) out.push([nd.daysLeft < 0 ? 'Insurer notice overdue' : `Notify insurer in ${nd.daysLeft}d`, 't-red']);
  if (t.pause) out.push(['Contact paused', 't-red']);
  if (iv?.renewals.length) out.push([`Cover ends in ${iv.renewals[0].days}d`, 't-warn']);
  if (t.rec.state !== 'none' && t.rec.state !== 'cleared') out.push([RECS[t.rec.state], 't-red']);
  if (bal(t) < 0) out.push(['Unallocated credit', 't-warn']);
  const bad = evBad(t).length;
  if (bad) out.push([bad + ' evidence item' + (bad > 1 ? 's' : '') + ' overdue or missing', 't-red']);
  if (t.legal.service || t.legal.filing || curDraft(t, 'notice')) out.push(['Possession: ' + legalStage(t), 't-red']);
  if (!out.length) out.push(['Paid up and compliant', 't-ok']);
  return out;
}
export function nextAction(t) {
  if (t.status !== 'active') return t.status === 'returned' ? 'Issue final statement and archive.' : t.status === 'referred' ? 'Specialist handling. No legal calculations.' : '';
  // An insurer's notice deadline comes first: missing it can lose the whole claim.
  const nd = t.insurance ? notifyDue(insuranceView(t)) : null;
  if (nd) return `Notify ${insuranceView(t).policy.provider} by ${fD(nd.due)}${nd.daysLeft < 0 ? ' (overdue)' : ''}.`;
  if (t.pause) return `Contact is paused (${pauseLabel(t.pause.reason)}). Send nothing and take no possession step.`;
  if (t.rec.state === 'unmatched') return 'Rent is short: the tenant has been told. Follow it up on the Recovery tab.';
  if (t.rec.state === 'confirmed') return 'Send one supportive message.';
  const p = curPlan(t);
  if (p && p.status === 'proposed') return p.by === 'tenant' ? 'Respond to the tenant’s proposal.' : 'Waiting for the tenant to respond to your proposal.';
  if (t.rec.state === 'review') return 'Review missed instalment and offer revised terms.';
  if (t.legal.service && !t.legal.filing) return expiry(t) <= T0() ? 'Notice period over: prepare claim pack.' : 'Notice period ends ' + fD(expiry(t)) + '.';
  if (enfReady(t)) return 'Choose enforcement route.';
  const bad = evBad(t);
  if (bad.length) return 'Update evidence: ' + bad[0][1].toLowerCase() + '.';
  if (g8(t).ok && !t.legal.service) return 'Arrears reach 3 months: open Possession for review.';
  if (bal(t) > 0) return 'Track the plan and next payment.';
  return 'Next rent due ' + fD(nextDue(t)) + '.';
}

/* ---------------- working-note outputs ---------------- */
export function agreementText(t, p) {
  const s = schedule(p.baseline, p.extra, p.first), last = s[s.length - 1] || { amt: 0, d: p.first };
  return `REPAYMENT AGREEMENT (version ${p.v})
Parties: ${t.orgName} (landlord) and ${t.tenant.name} (tenant)
Property: ${t.address}, ${t.postcode}
Snapshot date: ${fD(p.acceptedAt)}
Balance at snapshot: ${gbp(p.baseline)}
Ongoing rent: ${gbp(t.rent)} on day ${t.dueDay} of each month, unchanged
Instalments: ${s.filter(i => i.amt === p.extra).length} x ${gbp(p.extra)} monthly from ${fD(p.first)}${last.amt !== p.extra ? `, final instalment ${gbp(last.amt)} on ${fD(last.d)}` : ''}
Payment route: bank transfer with reference ${t.ref}
Review date: ${fD(p.review)}
Support: either party can ask to change this plan through RentWatch or in writing. Free advice: StepChange 0800 138 1111.
No interest or fees are added.
Confirmed by tenant: ${p.by === 'tenant' ? 'proposed in RentWatch' : 'accepted in RentWatch ' + fD(p.acceptedAt)}
Confirmed by landlord: ${p.by === 'owner' ? 'proposed in RentWatch' : 'accepted in RentWatch ' + fD(p.acceptedAt)}`;
}
// Universal Credit belongs to the tenant. They say in RentWatch whether they get it, and choose whether to let the
// landlord see it and make requests to the DWP for them. 'none': no Universal Credit (or not said); 'private': they
// get it but haven't given access; 'shared': the landlord has access. (Older records marked it 'relevant'.)
export const ucAccess = t => {
  const u = t.uc || {};
  if (u.access) return u.access; // the landlord's copy says only this when they don't have access
  if (u.has === false) return 'none';
  if (u.shared || (u.relevant && u.shared === undefined)) return 'shared';
  return u.has ? 'private' : 'none';
};
// A Universal Credit request's decision, as the DWP gave it.
export const UC_DECISION_LABEL = { pending: 'Waiting for the DWP', approved: 'Approved', declined: 'Declined', further: 'More evidence asked for' };
export const UC_TYPE_LABEL = { managed: 'Managed payment of housing costs', deduction: 'Deduction for existing arrears', both: 'Managed payment and arrears deduction' };

export function ucWorksheet(t, payout) {
  const u = t.uc || {};
  return `DWP WORKSHEET, working note only. Submit through the official service:
gov.uk/government/publications/universal-credit-landlord-request-for-a-managed-payment-or-rent-arrears-deduction

Request type: ${u.type === 'both' ? 'Managed payment and arrears deduction' : u.type === 'deduction' ? 'Deduction for existing arrears' : 'Managed payment of housing costs'}
Tenant: ${t.tenant.name}
Current address: ${t.address}, ${t.postcode}
Rent schedule: ${gbp(t.rent)} monthly, due day ${t.dueDay}
Verified arrears at ${fD(T0())}: ${gbp(Math.max(0, bal(t)))} (from payments recorded in RentWatch)
Bank account for DWP payments: ${payout ? `the account connected to RentWatch, ${payout.holder}, sort code ending ${payout.sortEnd}, account ending ${payout.last4} (give the full details)` : '[connect your bank account in RentWatch Settings first]'}
Relevant circumstances: [add only what the service needs]
Evidence list: tenancy agreement, rent statement from RentWatch, proof of landlord identity`;
}
export function noticeText(t, d) {
  const g = g8(t), L = t.legal, ch = charges(t).slice(-6), rc = t.entries.filter(e => e.type === 'receipt').slice(-6), inc = s => '[INCOMPLETE: ' + s + ']';
  return `DRAFT WORKING NOTE, NOT FOR SERVICE. Version ${d.v}, ledger revision ${d.rev}, ${fT(d.t)}.
Use the current prescribed Form 3A from GOV.UK and copy the exact statutory wording for each ground from the official "Form 3A legal wording for possession grounds". Never use a paraphrase in its place.

Landlord: ${t.landlordName} (${t.orgName})
Tenant: ${t.tenant.name}
Premises: ${t.address}, ${t.postcode}
Agreement: assured periodic tenancy from ${fD(t.start)}
Ground: Ground 8 (mandatory). Your reviewer should decide whether Grounds 10 and 11 are also relied on.
Prescribed wording source: Form 3A legal wording for possession grounds (GOV.UK) ${inc('reviewer to confirm current version')}

Full factual reasons:
The rent is ${gbp(t.rent)} per month payable on day ${t.dueDay}. At ${fD(T0())} the contractual balance is ${gbp(g.b)}. Excluding ${gbp(g.ex)} attributable to a qualifying benefit delay, qualifying unpaid rent is ${gbp(g.q)}, which is ${(g.q / t.rent).toFixed(2)} months' rent. The oldest unpaid rent fell due on ${fD(oldest(t))}.

Dated calculation (latest entries):
${ch.map(e => '  ' + e.d + '  charge   ' + gbp(e.p)).join('\n')}
${rc.map(e => '  ' + e.d + '  receipt  ' + gbp(-e.p)).join('\n')}

Notice period: at least 4 weeks from service. Earliest claim date: ${inc('calculate from the actual service date')}
Service plan: method ${inc('hand delivery, first class post or agreed email')}, recipient ${t.tenant.name}, evidence ${inc('certificate of service N215 and photo')}
Reviewer: ${L.reviewer ? L.reviewer.name + ', ' + L.reviewer.role : inc('assign qualified reviewer')}`;
}
export function claimText(t, audit = []) {
  const L = t.legal, g = g8(t), since = t.entries.filter(e => e.type === 'receipt' && L.service && e.d >= L.service.d), nd = curDraft(t, 'notice');
  return `CLAIM PACK, WORKING NOTE, NOT FOR FILING AS IS. Ledger revision ${t.rev}. Rebuild before the hearing.

Index
 1. Parties   2. Relief sought   3. Rent particulars   4. Tenancy
 5. Notice and service evidence   6. Chronological statement
 7. Payments since notice   8. Correspondence   9. Tenant queries and contact pauses
10. Compliance evidence   11. Outstanding reviewer questions

1. Claimant: ${t.landlordName}. Defendant: ${t.tenant.name}.
2. Possession of ${t.address}, ${t.postcode}; arrears of ${gbp(g.b)}; daily rate ${gbp(Math.round(t.rent * 12 / 365))} until possession; costs; an order under section 42 County Courts Act 1984 transferring enforcement to the High Court, with permission to issue a writ of possession.
3. Rent ${gbp(t.rent)} monthly, due day ${t.dueDay}. Qualifying unpaid rent ${gbp(g.q)} (${(g.q / t.rent).toFixed(2)} months).
4. Assured periodic tenancy from ${fD(t.start)}. Deposit ${gbp(t.deposit)} protected, reference ${t.evidence.deposit?.ref || '[missing]'}.
5. Form 3A worksheet version ${nd?.v}, approved by ${nd?.approved?.by || '[missing]'}; served ${fD(L.service?.d)} by ${L.service?.method}; evidence ${L.service?.ev}.
6. ${audit.slice().sort((a, b) => a.t - b.t).map(a => fD(isoFromMs(a.t)) + ': ' + a.text).join('\n   ')}
7. ${since.length ? since.map(e => e.d + ' ' + gbp(-e.p)).join('; ') : 'None.'}
8. Messages: ${t.rec.msgs.map(m => fT(m.t) + ' ' + m.status).join('; ') || 'none'}.
9. ${[...(t.queries || []).map(q => fD(isoFromMs(q.t)) + ' ' + QUERY_LABEL[q.kind].toLowerCase() + ': ' + q.text), ...(t.pauses || []).map(x => 'Contact paused (' + pauseLabel(x.reason) + ') ' + fD(isoFromMs(x.since)) + (x.ended ? ' to ' + fD(isoFromMs(x.ended)) + ': ' + x.endReason : ''))].join('; ') || 'None recorded.'}${t.pause ? ' CONTACT PAUSED NOW: ' + pauseLabel(t.pause.reason) + '.' : ''}
10. ${EVID.map(([k, l]) => l + ': ' + evStatus(t, k) + (t.evidence[k]?.ref ? ' (' + t.evidence[k].ref + ')' : '')).join('\n    ')}
11. Any disrepair counterclaim risk? Any benefit delay not yet evidenced? Is PCOL suitable?`;
}
export function enfText(t) {
  const L = t.legal, E = L.enf || {}, o = L.outcome || {};
  return `ENFORCEMENT RECORD
Order: ${o.type || '[none]'} made ${fD(o.d)}; leave by ${fD(o.leaveBy)}; conditions ${o.terms || 'none'}
Outstanding breach: ${o.type === 'suspended' ? (o.breachConfirmed ? 'confirmed' : 'none') : 'n/a'}
Deadline passed: ${o.leaveBy && o.leaveBy < T0() ? 'yes' : 'no'}
Occupancy confirmed: ${E.ck_occ ? 'yes' : 'no'} · Stay check: ${E.ck_nostay ? 'no stay or appeal' : 'not confirmed'}${E.stay ? ' · STAY ACTIVE' : ''}
Route: ${E.route === 'high' ? 'High Court Enforcement Officer' : 'County Court bailiff'}
Authority: transfer ${E.transfer || '-'}; permission ${E.permission || '-'}; writ ${E.writ || '-'}; warrant ${E.warrant || '-'}
Notice evidence: ${E.occnotice || E.n54 || '-'}; appointment notice ${E.apptNotice || '-'}
Officer: ${E.officer || '-'} · appointment ${fD(E.appt)}
Return date: ${fD(E.confirmed?.d)} · officer evidence ${E.confirmed?.ev || '-'}
Closing statement: balance ${gbp(bal(t))}`;
}
/* ---------------- ending a tenancy ----------------
   Three ordinary routes (possession for arrears runs on the Possession tab):
   - tenant: the tenant gives notice; under the Renters' Rights Act at least two months.
   - agreed: landlord and tenant agree a date in writing (a surrender); any date, with the agreement as evidence.
   - landlord: the landlord needs the home back on a ground the law allows (selling, or moving in themselves or a
     family member). That needs a Section 8 notice on Form 3A with at least four months' notice, and possession
     can't be taken in the first 12 months of the tenancy. If the tenant doesn't leave, only a court can end it.
   Check current GOV.UK guidance: these periods are set by law and can change. */
export const END_ROUTES = { tenant: 'The tenant gave notice', agreed: 'Agreed with the tenant', landlord: 'You need the home back' };
// Shown for a tenancy that ended because the tenant moved to another of the landlord's homes.
export const TRANSFER_LABEL = 'Transfer tenancy agreement';
export const END_GROUNDS = { sale: 'Selling the home (ground 1A)', moving: 'Moving in yourself or a family member (ground 1)' };
export const END_RULES = { tenantMonths: 2, landlordMonths: 4, protectedMonths: 12 };
// The earliest end date allowed for a route, from the date notice was given or served.
export function earliestEnd(t, route, noticeDate) {
  if (route === 'tenant') return addMonths(noticeDate, END_RULES.tenantMonths);
  if (route === 'landlord') { const a = addMonths(noticeDate, END_RULES.landlordMonths), b = addMonths(t.start, END_RULES.protectedMonths); return a > b ? a : b; }
  return null;
}
/* ---------------- deposit return ----------------
   The deposit sits in a government-approved protection scheme, so it is paid back through the scheme. At the end
   of the tenancy the landlord proposes how much goes back, with any deductions. Deductions for damage, cleaning or
   missing items rest on the check-out inventory compared with the check-in one (fair wear and tear can't be
   charged), so they need a completed check-out report. Unpaid rent can be deducted up to what's owed. The tenant
   agrees or disputes. Once agreed, it must be repaid within 10 days; a dispute goes to the scheme's free dispute
   service. Check current GOV.UK guidance: these rules are set by law and can change. */
export const DEDUCTIONS = { rent: 'Unpaid rent', damage: 'Damage beyond fair wear and tear', cleaning: 'Cleaning', missing: 'Missing items', other: 'Other' };
export const INVENTORY_DEDUCTIONS = ['damage', 'cleaning', 'missing'];
export const DEPOSIT_REPAY_DAYS = 10;
export const DEPOSIT_STATUS = { proposed: ['Waiting for the tenant', 't-info'], agreed: ['Agreed: repay now', 't-warn'], disputed: ['Disputed', 't-red'], repaid: ['Repaid', 't-ok'] };
export const depositCanStart = t => t.deposit > 0 && !t.depositMoved && (t.status === 'returned' || !!(t.ending && t.ending.status === 'scheduled'));
export function depositSummary(t) {
  const r = t.depositReturn;
  if (!r) return null;
  const kept = r.items.reduce((a, i) => a + i.amount, 0);
  return { ...r, kept, toTenant: t.deposit - kept, deadline: r.agreedAt ? addDays(r.agreedAt, DEPOSIT_REPAY_DAYS) : null };
}
export const endingNow = t => (t.ending && t.ending.status === 'scheduled' ? t.ending : null);
export function finalStatement(t) {
  const r = t.ret;
  return `FINAL STATEMENT
${t.address}, ${t.postcode} · ${t.tenant.name}
Possession date: ${fD(r.d)} · keys: ${r.keys} · inventory: ${r.inventory}
Belongings: ${r.belongings} · meter readings: ${r.meters}
Rent charged: ${gbp(charges(t).reduce((a, e) => a + e.p, 0))} · received: ${gbp(received(t))}
Outstanding balance: ${gbp(bal(t))} (remains separately reviewable)
Deposit: ${gbp(t.deposit)}, returned through the scheme: ${(() => { const d = depositSummary(t); return !d ? (r.deposit || 'return not proposed yet') : d.status === 'repaid' ? `${gbp(d.repaid.toTenant)} repaid ${fD(d.repaid.d)} (ref ${d.repaid.ref})` : `${gbp(d.toTenant)} proposed back, ${DEPOSIT_STATUS[d.status][0].toLowerCase()}`; })()}
Forwarding preference: ${r.forwarding}
Future charges stopped. Tenant access limited to this statement. Records retained under the retention schedule.`;
}

/* ---------------- portfolio analytics ----------------
   Answers the landlord's questions from the rent account alone: who has paid, who hasn't, what is owed,
   what is being done, whether the paperwork would stand up, and who is most at risk. Every figure comes
   from recorded entries, so it is only as current as the last reconciliation. */
const ym = s => s.slice(0, 7);
const monthsBack = (n, today = T0()) => {
  const d = parse(today), out = [];
  for (let i = n - 1; i >= 0; i--) out.push(iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1))).slice(0, 7));
  return out;
};
const shortMonth = m => parse(m + '-01').toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });
const receivedIn = (t, m) => -t.entries.filter(e => ym(e.d) === m && (e.type === 'receipt' || (e.type === 'reversal' && t.entries.find(x => x.id === e.rev)?.type === 'receipt'))).reduce((a, e) => a + e.p, 0);
const chargedIn = (t, m) => t.entries.filter(e => e.type === 'charge' && ym(e.d) === m).reduce((a, e) => a + e.p, 0);
const lastReceipt = t => t.entries.filter(e => e.type === 'receipt').map(e => e.d).sort().pop() || null;

// Unpaid part of each charge, oldest first (credits pay the oldest charge first, as in oldest()).
export function unpaidCharges(t) {
  const ch = t.entries.filter(e => e.p > 0 && e.type !== 'reversal').sort((a, b) => (a.d < b.d ? -1 : 1));
  let credit = ch.reduce((a, e) => a + e.p, 0) - bal(t);
  const out = [];
  for (const c of ch) {
    if (credit >= c.p) { credit -= c.p; continue; }
    out.push({ d: c.d, amt: c.p - Math.max(credit, 0) }); credit = 0;
  }
  return out;
}

// The status of each rent charge, for the rent account table. Payments (in RentWatch, or Universal Credit from
// the DWP) are applied to the oldest charge first; `pays` is the tenancy's RentWatch payments, as the wallet sees them.
//   Confirmed: paid in full and the money has settled.  Clearing: paid in full, but a payment is still clearing.
//   Part-payment: some of it paid, the rest is short.  Declined: nothing received (a payment didn't go through,
//   or none was made by the due date), so all of it is short.  A charge due today with no payment yet has no status.
export const CHARGE_STATUS = {
  confirmed: ['Confirmed', 't-ok'], clearing: ['Clearing', 't-info'], partial: ['Part-payment', 't-warn'], declined: ['Declined', 't-red'],
};
export function chargeStatuses(t, pays = [], today = T0()) {
  const revd = new Set(t.entries.filter(e => e.rev).map(e => e.rev)), byDate = (a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0);
  const ch = t.entries.filter(e => e.p > 0 && e.type !== 'reversal' && !revd.has(e.id)).sort(byDate);
  const cr = t.entries.filter(e => e.type === 'receipt' && !revd.has(e.id)).sort(byDate).map(e => ({ e, left: -e.p }));
  const pay = Object.fromEntries(pays.filter(p => p.entryId).map(p => [p.entryId, p]));
  const failed = pays.filter(p => p.state === 'failed');
  const out = {};
  let i = 0;
  ch.forEach((c, n) => {
    const from = [];
    let paid = 0;
    while (paid < c.p && i < cr.length) {
      const take = Math.min(c.p - paid, cr[i].left);
      from.push({ entry: cr[i].e, amount: take, pay: pay[cr[i].e.id] || null });
      paid += take; cr[i].left -= take;
      if (cr[i].left <= 0) i++;
    }
    const due = c.p - paid, next = ch[n + 1]?.d;
    const tries = failed.filter(p => p.paidOn >= c.d && (!next || p.paidOn < next));
    let key;
    if (due <= 0) key = from.some(f => f.pay?.state === 'pending') ? 'clearing' : 'confirmed';
    else if (paid > 0) key = 'partial';
    else if (c.d < today || tries.length) key = 'declined';
    else key = null;
    out[c.id] = { key, paid, due, from, failed: tries };
  });
  return out;
}

const PAPER_ONLY = r => !/^(Qualifying unpaid rent|Contact paused|The tenancy is not active)/.test(r[0]);

export function riskOf(t, today = T0()) {
  const b = bal(t);
  if (b <= 0 || !t.rent) return { score: 0, level: 'none', factors: [] };
  const months = b / t.rent, o = oldest(t), age = o ? Math.max(0, dayDiff(o, today)) : 0;
  const recent = monthsBack(6, today).filter(m => chargedIn(t, m) > 0);
  const missed = recent.filter(m => receivedIn(t, m) < chargedIn(t, m)).length;
  const p = curPlan(t), agreed = p?.status === 'accepted', behind = agreed && planProgress(t, p).behind;
  const sent = t.rec.msgs.some(m => m.status === 'sent'), quiet = sent && !p;
  // Three months owed (the Ground 8 level) carries most weight; age, repeated shortfalls and plan trouble add to it.
  const score = Math.round(Math.min(months, 3) / 3 * 45 + Math.min(age, 90) / 90 * 20 + (recent.length ? missed / recent.length : 0) * 20
    + (behind || t.rec.state === 'review' ? 10 : 0) + (quiet ? 5 : 0));
  const factors = [`${months.toFixed(1)} months of rent owed`];
  if (age) factors.push(`oldest unpaid rent ${age} days ago`);
  if (recent.length) factors.push(`short in ${missed} of the last ${recent.length} months`);
  if (behind) factors.push('behind on the agreed plan');
  else if (t.rec.state === 'review') factors.push('plan needs review');
  if (quiet) factors.push('message sent, no plan yet');
  if (agreed && !behind) factors.push('plan on track');
  return { score: Math.min(100, score), level: score >= 60 ? 'high' : score >= 30 ? 'medium' : 'low', factors };
}

const STAGE_ORDER = ['Enforcement', 'Return to verify', 'Court', 'Notice served', 'Notice drafting'];
export function possessionPosition(t) {
  const b = bal(t);
  if (b <= 0) return null;
  const stage = legalStage(t), g = g8(t), blocks = legalBlocks(t);
  const p = curPlan(t), onTrack = p?.status === 'accepted' && !planProgress(t, p).behind;
  if (t.pause) return { rank: 90, label: 'Contact paused', detail: pauseLabel(t.pause.reason), tone: 't-mute' };
  if (STAGE_ORDER.includes(stage) || stage.startsWith('Order')) return { rank: stage.startsWith('Order') ? 2 : STAGE_ORDER.indexOf(stage), label: 'Under way: ' + stage.toLowerCase(), tone: 't-red' };
  if (onTrack) return { rank: 80, label: 'Plan on track', detail: 'Possession not appropriate', tone: 't-ok' };
  if (!blocks.length) return { rank: 10, label: 'Ready for solicitor review', tone: 't-red' };
  if (g.ok) return { rank: 20, label: 'Ground 8 met, not ready', detail: `${blocks.length} blocker${blocks.length > 1 ? 's' : ''} to fix first`, tone: 't-warn' };
  return { rank: 30 + Math.round((1 - g.q / g.thr) * 40), label: 'Below Ground 8', detail: `${gbp(g.thr - g.q)} short of 3 months' rent`, tone: 't-info' };
}

export function portfolioAnalytics(tenancies, today = T0()) {
  const active = tenancies.filter(t => t.status === 'active');
  const month = ym(today), months = monthsBack(6, today);
  const rows = active.map(t => {
    const b = bal(t), due = chargedIn(t, month), got = receivedIn(t, month);
    const status = b <= 0 ? 'paid' : got > 0 ? 'part' : 'unpaid';
    const p = curPlan(t), prog = p?.status === 'accepted' ? planProgress(t, p) : null;
    const paper = legalBlocks(t).filter(PAPER_ONLY), g = g8(t);
    return {
      t, id: t.id, address: t.address, tenant: t.tenant?.name || '', rent: t.rent, balance: b, due, received: got, status,
      lastPaid: lastReceipt(t), fresh: fresh(t), oldest: b > 0 ? oldest(t) : null, monthsOwed: t.rent ? Math.max(0, b) / t.rent : 0,
      stage: RECS[t.rec.state], paused: t.pause ? pauseLabel(t.pause.reason) : '',
      sent: t.rec.msgs.filter(m => m.status === 'sent').length, lastSent: t.rec.msgs.filter(m => m.status === 'sent').map(m => m.t).pop() || null,
      plan: p ? { status: p.status, by: p.by, baseline: p.baseline, extra: p.extra, repaid: prog?.toPlan || 0, behind: !!prog?.behind } : null,
      uc: ucAccess(t) === 'shared' ? (t.uc.decision && t.uc.decision !== 'none' ? 'UC direct payment: ' + t.uc.decision : 'UC direct payment: not requested yet') : '',
      next: nextAction(t), legalStage: legalStage(t), paper, g8: g, evidenceOK: EVID.length - evBad(t).length - EVID.filter(([k]) => evStatus(t, k) === 'n/a').length,
      evidenceDue: EVID.filter(([k]) => evStatus(t, k) !== 'n/a').length, reviewer: !!t.legal.reviewer,
      risk: riskOf(t, today), position: possessionPosition(t),
    };
  });
  const owing = rows.filter(r => r.balance > 0);
  const aging = [['0 to 30 days', 0, 30], ['31 to 60 days', 31, 60], ['61 to 90 days', 61, 90], ['Over 90 days', 91, 1e9]].map(([label, lo, hi]) => ({
    label, amount: active.reduce((a, t) => a + unpaidCharges(t).filter(c => { const d = dayDiff(c.d, today); return d >= lo && d <= hi; }).reduce((s, c) => s + c.amt, 0), 0),
  }));
  return {
    month, monthLabel: monthLabel(today),
    totals: {
      active: active.length, owing: owing.length, owed: owing.reduce((a, r) => a + r.balance, 0),
      credit: rows.filter(r => r.balance < 0).reduce((a, r) => a - r.balance, 0),
      dueThisMonth: rows.reduce((a, r) => a + r.due, 0), receivedThisMonth: rows.reduce((a, r) => a + r.received, 0),
      high: rows.filter(r => r.risk.level === 'high').length, paperReady: rows.filter(r => !r.paper.length).length, stale: rows.filter(r => !r.fresh).length,
    },
    trend: months.map(m => ({ m, label: shortMonth(m), due: active.reduce((a, t) => a + chargedIn(t, m), 0), received: active.reduce((a, t) => a + receivedIn(t, m), 0) })),
    aging, rows,
    paid: rows.filter(r => r.status === 'paid'),
    unpaid: rows.filter(r => r.status !== 'paid').sort((a, b) => b.balance - a.balance),
    recovery: owing.slice().sort((a, b) => urgency(a.t) - urgency(b.t)),
    risk: owing.slice().sort((a, b) => b.risk.score - a.risk.score),
    possession: owing.filter(r => r.position).sort((a, b) => a.position.rank - b.position.rank || b.balance - a.balance),
  };
}

/* ---------------- marketplace listings ----------------
   Rules a rental advert in England has to meet before it goes live. RentWatch checks the advert's own
   words and figures; it is not legal advice. */
export const PROPERTY_TYPES = [['flat', 'Flat'], ['house', 'House'], ['maisonette', 'Maisonette'], ['studio', 'Studio'], ['room', 'Room in a shared house']];
export const FURNISHING = [['unfurnished', 'Unfurnished'], ['part', 'Part furnished'], ['furnished', 'Furnished']];
export const EPC_BANDS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
export const TAX_BANDS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
export const LISTING_STATUS = { draft: ['Draft', 't-mute'], live: ['Live', 't-ok'], let: ['Let agreed', 't-info'], withdrawn: ['Withdrawn', 't-mute'] };
export const typeLabel = k => (PROPERTY_TYPES.find(x => x[0] === k) || [k, k])[1];
// What a home offers, so adverts can say it plainly: parking, Wi-Fi, outdoor space, laundry, heating and a few extras.
// Each choice is [key, label]; '' means not said. (Pets can't be refused unreasonably, so there's no pets option.)
export const AMENITIES = {
  parking: { label: 'Parking', icon: 'Car', options: [['none', 'No parking'], ['onstreet', 'On-street parking'], ['permit', 'Permit parking'], ['offstreet', 'Off-street parking space'], ['driveway', 'Driveway'], ['garage', 'Garage']] },
  wifi: { label: 'Wi-Fi', icon: 'Wifi', options: [['none', 'No broadband set up'], ['available', 'Broadband available to set up'], ['included', 'Wi-Fi included in the rent']] },
  outdoor: { label: 'Outdoor space', icon: 'Sun', options: [['none', 'No outdoor space'], ['garden', 'Private garden'], ['shared', 'Shared garden'], ['balcony', 'Balcony'], ['yard', 'Yard or patio']] },
  laundry: { label: 'Laundry', icon: 'Check', options: [['none', 'No washing machine'], ['washer', 'Washing machine'], ['washerdryer', 'Washer-dryer'], ['shared', 'Shared laundry']] },
  heating: { label: 'Heating', icon: 'Zap', options: [['gas', 'Gas central heating'], ['electric', 'Electric heating'], ['heatpump', 'Heat pump']] },
};
// Shorter words for the cards; the advert's details use the full ones above.
const AMENITY_SHORT = { parking: { offstreet: 'Parking space' }, wifi: { none: 'No broadband', available: 'Broadband', included: 'Wi-Fi included' }, outdoor: { garden: 'Garden', yard: 'Yard' }, heating: { gas: 'Gas heating' } };
export const AMENITY_EXTRAS = [['bikes', 'Bike storage'], ['lift', 'Lift'], ['stepfree', 'Step-free access'], ['dishwasher', 'Dishwasher']];
export const amenityText = (k, v) => (AMENITIES[k]?.options.find(o => o[0] === v) || [])[1] || '';
// Older adverts only had free-text features; read what we can from them.
export function amenitiesOf(l) {
  const a = { ...(l.amenities || {}) }, f = (l.features || []).join(' ').toLowerCase();
  if (!a.parking) a.parking = /garage/.test(f) ? 'garage' : /driveway/.test(f) ? 'driveway' : /off.street|parking space/.test(f) ? 'offstreet' : /permit/.test(f) ? 'permit' : /parking/.test(f) ? 'onstreet' : '';
  if (!a.wifi) a.wifi = /wi-?fi|broadband/.test(f) ? (l.bills || /included/.test(f) ? 'included' : 'available') : '';
  if (!a.outdoor) a.outdoor = /shared garden/.test(f) ? 'shared' : /garden/.test(f) ? 'garden' : /balcony/.test(f) ? 'balcony' : /yard|patio/.test(f) ? 'yard' : '';
  if (!a.heating) a.heating = /gas central|gas heating/.test(f) ? 'gas' : /heat pump/.test(f) ? 'heatpump' : '';
  a.extras = [...new Set([...(a.extras || []), ...(/bike/.test(f) ? ['bikes'] : []), ...(/\blift\b/.test(f) ? ['lift'] : [])])];
  return a;
}
// The short list shown on a card: parking and Wi-Fi first, then the rest that are said.
export function amenityList(l) {
  const a = amenitiesOf(l), out = [];
  for (const k of ['parking', 'wifi', 'outdoor', 'laundry', 'heating']) if (a[k] && !(a[k] === 'none' && !['parking', 'wifi'].includes(k))) out.push([AMENITIES[k].icon, AMENITY_SHORT[k]?.[a[k]] || amenityText(k, a[k]), k]);
  for (const x of a.extras || []) { const e = AMENITY_EXTRAS.find(y => y[0] === x); if (e) out.push(['Check', e[1], x]); }
  return out;
}
export const furnLabel = k => (FURNISHING.find(x => x[0] === k) || [k, k])[1];

// Tenant Fees Act 2019: deposit capped at 5 weeks' rent (6 if annual rent is £50,000 or more); holding deposit at 1 week.
export const weeklyRent = monthly => Math.floor(monthly * 12 / 52);
export const depositCap = monthly => weeklyRent(monthly) * (monthly * 12 >= 5000000 ? 6 : 5);
export const holdingCap = monthly => weeklyRent(monthly);

// Phrases that would make an advert unlawful or misleading: refusing people on benefits or with children,
// or inviting offers above the advertised rent (rental bidding is banned).
const BANNED = [
  [/\bno\s*(dss|benefits?|housing benefit|universal credit|uc|lha)\b/i, 'It must not refuse people who receive benefits ("No DSS" and similar).'],
  [/\bno\s*(kids|children|families|babies)\b/i, 'It must not refuse families with children.'],
  [/\b(professionals?|working people) only\b/i, 'It must not limit the home to working people only, which excludes people on benefits.'],
  [/\b(offers?\s+(over|above|in excess of)|best offers?|highest offers?|bids?|bidding)\b/i, 'It must not invite offers above the advertised rent: rental bidding is banned.'],
];
export function listingProblems(l) {
  const r = [];
  if (!str2(l.title)) r.push('Add a short title.');
  if (!PROPERTY_TYPES.some(x => x[0] === l.type)) r.push('Choose the type of home.');
  if (!str2(l.area)) r.push('Add the area, for example "Headingley, Leeds".');
  if (!/^[A-Z]{1,2}\d[A-Z\d]?$/.test(String(l.district || '').toUpperCase().replace(/\s/g, ''))) r.push('Add the postcode district, for example LS6.');
  if (!(l.bedrooms >= 0 && l.bedrooms <= 20)) r.push('Add the number of bedrooms (0 for a studio).');
  if (!(l.rent > 0)) r.push('State the monthly rent: an advert must show one fixed price.');
  if (!isISODate(l.available)) r.push('Add the date the home is available from.');
  if (!EPC_BANDS.includes(l.epc)) r.push('Add the EPC rating: adverts must show it.');
  else if (['F', 'G'].includes(l.epc)) r.push(`An EPC rating of ${l.epc} is below the legal minimum of E for letting, unless a registered exemption applies.`);
  if (l.rent > 0 && l.deposit > depositCap(l.rent)) r.push(`The deposit is above the legal cap of ${gbp(depositCap(l.rent))} (${l.rent * 12 >= 5000000 ? 6 : 5} weeks' rent).`);
  if (l.rent > 0 && l.holding > holdingCap(l.rent)) r.push(`The holding deposit is above the legal cap of ${gbp(holdingCap(l.rent))} (1 week's rent).`);
  if (str2(l.description).length < 40) r.push('Write a description of at least 40 characters.');
  const text = [l.title, l.description, ...(l.features || [])].join(' ');
  for (const [re, why] of BANNED) if (re.test(text)) r.push('The wording needs changing. ' + why);
  return r;
}
const str2 = v => String(v ?? '').trim();

/* ---------------- inventories ----------------
   A check-in inventory records the home's condition when the tenant moves in; the check-out compares
   against it when they leave. Together they are the main evidence in a deposit dispute. */
export const INV_TYPES = [['checkin', 'Check-in inventory'], ['midterm', 'Mid-tenancy check'], ['checkout', 'Check-out inventory']];
// What RentWatch charges the landlord for an inventory carried out by a clerk from its panel (fictional prices).
export const INV_PRICES = { checkin: 12000, midterm: 7500, checkout: 11000 };
export const INV_DESC = {
  checkin: 'Records the condition, contents and meter readings on the day the tenant moves in.',
  midterm: 'A routine look at the condition of the home while the tenant lives there.',
  checkout: 'Compares the home with the check-in when the tenant leaves, for any deposit deductions.',
};
export const INV_PAY = [['card', 'Debit or credit card'], ['bank', 'Pay by bank']];
// A mid-tenancy check is a routine look at the home's condition during the tenancy. The tenant must get at
// least 24 hours' written notice, so it can't be booked for today.
export const invLabel = k => (INV_TYPES.find(x => x[0] === k) || [k, k])[1];
export const INV_STATUS = { booked: ['Booked', 't-info'], completed: ['Completed', 't-ok'], cancelled: ['Cancelled', 't-mute'] };
export const currentInventory = (t, type) => (t.inventories || []).filter(i => i.type === type && i.status !== 'cancelled').slice(-1)[0] || null;
// What the landlord should know before relying on the inventories, for example in a deposit dispute.
export function inventoryNotes(t) {
  const ci = currentInventory(t, 'checkin'), co = currentInventory(t, 'checkout'), r = [];
  if (!ci) r.push('No check-in inventory is recorded. Without one, deductions from the deposit are hard to justify.');
  else if (ci.status === 'booked') r.push(`Check-in booked for ${fD(ci.date)}.`);
  else if (!ci.tenantResponse) r.push('The tenant has not yet agreed or commented on the check-in report.');
  if (co?.status === 'booked' && (!ci || ci.status !== 'completed')) r.push('The check-out has no completed check-in to compare against.');
  return r;
}

/* ---------------- repairs ----------------
   Repairs are booked through RentWatch's panel of tradespeople, like inventories. The landlord pays a fixed
   call-out fee that covers the visit and the first hour. If more work is needed, the tradesperson quotes and
   the landlord approves (and pays) or declines before anything more is done. Fictional prices, VAT included. */
export const REPAIR_CATS = [['plumbing', 'Plumbing and leaks'], ['heating', 'Heating and hot water'], ['electrical', 'Electrics'], ['damp', 'Damp and mould'],
  ['appliance', 'Appliances'], ['doors', 'Doors, windows and locks'], ['outside', 'Roof, gutters and outside'], ['other', 'Something else']];
export const REPAIR_URGENCY = [['urgent', 'Urgent: within 24 hours'], ['standard', 'Standard: within 5 working days']];
export const REPAIR_PRICES = { standard: 8500, urgent: 14500 };
export const REPAIR_WINDOWS = [['am', 'Morning, 8am to 12pm'], ['pm', 'Afternoon, 12pm to 5pm']];
export const REPAIR_ACCESS = [['tenant', 'The tenant lets them in'], ['keys', 'They collect keys from me or my agent']];
export const REPAIR_STATUS = { reported: ['Reported by tenant', 't-warn'], booked: ['Booked', 't-info'], quoted: ['Quote to approve', 't-warn'], approved: ['Further work booked', 't-info'], completed: ['Fixed', 't-ok'], closed: ['Closed', 't-mute'], cancelled: ['Cancelled', 't-mute'] };
export const repairLabel = k => (REPAIR_CATS.find(x => x[0] === k) || [k, k])[1];
export const windowLabel = k => (REPAIR_WINDOWS.find(x => x[0] === k) || [k, k])[1];
// The visit that is booked now: the first one, or the further work once a quote is approved.
export const repairVisit = r => (r.status === 'approved' && r.quote?.visit ? r.quote.visit : { date: r.date || null, window: r.window || null });
// When a repair was first raised: the tenant's report, or the landlord's booking.
export const repairRaised = r => r.reported?.t || r.booked;
// What a tenant is told to do in an emergency, before anything else.
export const REPAIR_EMERGENCY = 'If you smell gas, leave the home and call the National Gas Emergency Service on 0800 111 999. For a power cut, call 105. If there is a fire, or anyone is in danger, call 999.';

/* ---------------- properties ----------------
   A property is a building or house; a tenancy is one home inside it (a flat, a room, or the whole house). */
export const PROPERTY_KINDS = [['house', 'House (let as one home)'], ['flats', 'Building of flats'], ['conversion', 'House converted into flats'], ['hmo', 'House in multiple occupation']];
export const kindLabel = k => (PROPERTY_KINDS.find(x => x[0] === k) || [k, k])[1];
export const multiUnit = k => k !== 'house';
export const homeAddress = (unit, address) => (unit ? `${unit}, ${address}` : address);
// Splits "Flat 4, 88 Kirkstall Road, Leeds" into the unit and the building, for existing tenancies.
export function splitAddress(address) {
  const m = String(address || '').match(/^\s*((?:flat|apartment|apt|room|unit|studio|maisonette)\s*[\w-]+)\s*,\s*(.+)$/i);
  return m ? { unit: m[1].trim(), building: m[2].trim() } : { unit: '', building: String(address || '').trim() };
}
export const UK_POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i;

/* ---------------- rent payments in RentWatch ----------------
   Tenants pay through a regulated payment provider; the money goes straight to the landlord's account.
   Fees are the landlord's: the Tenant Fees Act 2019 bans charging tenants for making a payment. */
export const PAY_METHODS = [['bank', 'Pay by bank'], ['card', 'Debit card'], ['bacs', 'Direct Debit (Bacs)']];
export const payLabel = k => (PAY_METHODS.find(x => x[0] === k) || [k, k])[1];
export const PAY_STATUS = { pending: ['Processing', 't-info'], succeeded: ['Paid', 't-ok'], failed: ['Failed', 't-red'], cancelled: ['Cancelled', 't-mute'], disputed: ['Disputed with your bank', 't-red'], reversed: ['Returned by your bank', 't-mute'] };
export const MIN_PAYMENT = 100; // £1
// What to suggest: anything owed now, otherwise the next month's rent if it is due within a week.
export function suggestedPayment(t) {
  const pd = planDue(t);
  if (pd) return pd.total;
  const b = bal(t);
  if (b > 0) return b;
  const due = nextDue(t);
  return due && dayDiff(T0(), due) <= 7 ? Math.max(0, t.rent + b) : 0;
}
// The landlord's wallet: rent paid in RentWatch is held by the regulated payment provider for the landlord until
// they withdraw it. Each payment clears first (pending), then is available.
// Estimated Stripe UK fees, used until Stripe reports the actual fee for each payment (and in the demo), and as the
// fee passed on to the landlord on Direct Debit destination charges (src/server/collections.js). Last reviewed
// 30 Dec 2026; stripe.com could not be reached from the build environment that day, so the figures come from the
// CEO's pricing review sources (company/executive/strategy/2026-12-30-pricing-market-fit-review.md):
//   - Bacs Direct Debit: 1% + 20p, capped at £4 (Stripe raised the cap from £2 on 1 June 2024).
//   - Card: 1.5% + 20p, Stripe's standard UK consumer card rate. Premium UK, EEA and international cards cost more
//     (unverified on 30 Dec 2026); Stripe's actual fee replaces this estimate on the direct-charge path.
//   - Pay by bank: 20p a payment (unverified on 30 Dec 2026).
export const PAY_FEES = { bank: { pct: 0, fixed: 20 }, card: { pct: 1.5, fixed: 20 }, bacs: { pct: 1, fixed: 20, cap: 400 } };
export const CLEAR_DAYS = { bank: 1, card: 3, bacs: 4 };
export const payFee = (method, amount) => { const f = PAY_FEES[method] || PAY_FEES.card; const fee = Math.round(amount * f.pct / 100) + f.fixed; return f.cap ? Math.min(f.cap, fee) : fee; };
// Who pays a rent payment's processing fee (Founder approval A-0003, 30 Dec 2026). The landlord always does on the
// free trial and Basic. Premium covers it only for Bacs Direct Debit and pay by bank; on a card payment the landlord
// pays the card fee, as on Basic. The tenant never pays a fee.
export const FEE_COVER_METHODS = ['bacs', 'bank'];
export const coversFee = (planCovers, method) => !!planCovers && FEE_COVER_METHODS.includes(method);
// The split for one payment: the processing fee, how much of it RentWatch covers, what the landlord pays and receives.
export function rentFee({ planCovers = false, method, amount, fee = payFee(method, amount) }) {
  const covered = coversFee(planCovers, method) ? fee : 0;
  return { fee, covered, landlord: fee - covered, net: amount - (fee - covered) };
}
export const MIN_WITHDRAWAL = 100; // £1
export const DISPUTE_FEE = 1500; // charged by the card scheme when a dispute is lost (fictional, £15)
// Upper limit for one payment: what is owed plus one month, so a typo can't take thousands.
export const maxPayment = t => Math.max(0, bal(t)) + t.rent;

/* ---------------- rent insurance: policy and claim tracker ----------------
   RentWatch does not sell, arrange or decide insurance. It records the landlord's own policy, starts the
   insurer's clock at the first missed rent, flags clashes with paused contact and plans, and keeps insurer money
   apart from rent: an insurance payment never reduces what the tenant owes. */
export const POLICY_TYPES = [['rent', 'Rent guarantee'], ['rent_legal', 'Rent guarantee and legal expenses'], ['legal', 'Legal expenses only'], ['guarantor', 'Guarantor service']];
export const policyTypeLabel = k => (POLICY_TYPES.find(x => x[0] === k) || [k, k])[1];
export const NOTIFY_METHODS = [['email', 'Email'], ['phone', 'Phone'], ['portal', 'Online portal'], ['post', 'Post']];
export const CLAIM_STATUS = { to_notify: ['Notify the insurer', 't-red'], notified: ['Notified', 't-info'], accepted: ['Claim accepted', 't-ok'], declined: ['Claim declined', 't-red'], closed: ['Closed', 't-mute'] };
export const coversRent = p => ['rent', 'rent_legal', 'guarantor'].includes(p.type);
export const coversLegal = p => ['rent_legal', 'legal'].includes(p.type);
export const inForce = (p, d) => !!p.start && p.start <= d && (!p.end || d <= p.end);
export const policyState = (p, d = T0()) => (d < p.start ? 'upcoming' : p.end && d > p.end ? 'expired' : 'active');

// Insurance is switched off for now: no tab, deadlines, approval checks or reminders, and any recorded policies are
// ignored. The records stay, so switching it back on restores everything.
export let INSURANCE_ON = false;
export const setInsuranceOn = on => { INSURANCE_ON = !!on; };
export function insuranceView(t, today = T0()) {
  const ins = INSURANCE_ON ? t.insurance || {} : {}, policies = ins.policies || [], claims = ins.claims || [];
  const b = t.status === 'active' ? bal(t) : 0;
  // One arrears episode at a time: an open claim keeps its own first-shortfall date even if later payments
  // move the oldest unpaid charge forward.
  const open = claims.find(c => c.status !== 'closed') || null;
  const first = open ? open.first : b > 0 ? oldest(t) : null;
  const renewals = policies.filter(p => p.end && p.end >= today && dayDiff(today, p.end) <= 30 && !policies.some(q => q !== p && q.start > p.start && q.start <= addDays(p.end, 1))).map(p => ({ p, days: dayDiff(today, p.end) }));
  const legalPolicy = policies.find(p => coversLegal(p) && inForce(p, today)) || null;
  const base = { policies, claims, renewals, legalPolicy, owed: b, deadlines: [], conflicts: [] };
  if (!first) return { ...base, first: null, state: 'clear', claim: null, policy: null, received: 0, excess: 0, cashGap: 0 };
  const claim = open;
  const policy = (claim && policies.find(p => p.id === claim.policyId)) || policies.find(p => coversRent(p) && inForce(p, first)) || null;
  const startedAfter = !policy && policies.some(p => coversRent(p) && p.start > first);
  const state = policy ? (claim ? claim.status : 'to_notify') : startedAfter ? 'before_cover' : policies.some(coversRent) ? 'not_covered' : 'uninsured';
  const deadlines = [], conflicts = [];
  if (policy) {
    const add = (key, label, days, done, kind = 'deadline') => {
      if (!(days > 0)) return;
      const due = addDays(first, days);
      deadlines.push({ key, label, due, daysLeft: dayDiff(today, due), done: !!done, kind });
    };
    const notified = !!claim?.notified;
    add('notify', `Notify ${policy.provider}`, policy.notifyDays, notified);
    add('excess', 'Notice after this date carries an excess', policy.lateExcessDays, notified, 'info');
    add('nopay', 'Notice after this date: the rent claim cannot be paid', policy.noPayDays, notified, 'info');
    const firstMs = Date.parse(first + 'T00:00:00Z');
    const contacted = (t.rec?.msgs || []).some(m => m.status === 'sent' && m.t >= firstMs) || !!claim?.contacted;
    add('contact', 'Contact the tenant (an insurer condition)', policy.contactDays, contacted);
    if (policy.contactDays && !contacted && t.pause)
      conflicts.push(`${policy.provider} expects the tenant to be contacted by ${fD(addDays(first, policy.contactDays))}, but contact is paused (${pauseLabel(t.pause.reason)}). Keep contact paused, tell the insurer through their usual channel, and get professional advice if needed.`);
    const plan = curPlan(t);
    if (policy.planApproval && plan && !claim?.approvals?.plan)
      conflicts.push(`${policy.provider} must approve a repayment plan in writing. Record their approval before you agree one.`);
  }
  const received = claim ? (claim.payments || []).reduce((a, x) => a + x.amount, 0) : 0;
  return { ...base, first, state, claim, policy, deadlines, conflicts, received, excess: claim?.excess || 0, cashGap: Math.max(0, b - received) };
}
export const notifyDue = v => v.deadlines.find(d => d.key === 'notify' && !d.done) || null;
export const dueText = d => (d.daysLeft < 0 ? `${-d.daysLeft} day${d.daysLeft === -1 ? '' : 's'} overdue` : d.daysLeft === 0 ? 'due today' : `${d.daysLeft} day${d.daysLeft === 1 ? '' : 's'} left`);
