// The tenant platform (Founder, 30 Dec 2026): Dashboard, Rent account and Settings. What the Dashboard shows is worked
// out here, from the tenant's own /api/state, so the browser and the tests agree: the figures (the next payment and what
// is owed now; paid to date is on the Rent account), the short list of things the tenant has to do, each with one
// action, and what the Dashboard says around them (how to pay, the move-in steps, homes to rent).
import { bal, received, nextDue, gbp, fDL as fD, depositSummary, planDue, T0, addMonths, END_RULES, slotEnd } from './domain.js';
import { TENANT_EDIT } from './verification.js';

// Paid to date: every payment on the account, less any payment that was reversed. Owed now: the balance, never below
// £0 (a credit is shown as credit). Next rent: the next due date and the monthly rent.
export function tenantFigures(t) {
  const b = bal(t), ended = t.status === 'returned' || t.status === 'archived';
  return { paid: received(t), owed: Math.max(0, b), credit: Math.max(0, -b), nextDue: ended ? null : nextDue(t), rent: t.rent };
}

// Checks counted in "x of y done": the required ones, and any optional one the tenant finished. A step the landlord
// asked about again (requested, disputed) is not done.
export function checksProgress(v) {
  const counted = (v?.checks || []).filter(c => c.required || c.state === 'submitted');
  const done = counted.filter(c => c.state === 'submitted' && !['requested', 'disputed'].includes(c.review)).length;
  return { done, total: counted.length };
}
const needsWork = c => (c.required && c.state !== 'submitted') || c.review === 'requested' || c.review === 'disputed';

// Kinds of tenant notification that ask for money; the payment task covers them while rent is owed.
const MONEY_NOTICES = ['shortfall', 'notReceived', 'reminder'];

// What the tenant must do now. Each task: { key, title, detail, action, to, anchor, primary }.
//   to: the page the action opens ('checks', 'rent-account', 'dashboard'); anchor: the section on that page;
//   action 'pay' on the Dashboard opens the payment form.
export function tenantTasks(S) {
  const t = S?.tenancy;
  if (!t || t.setupWaiting) return [];
  const out = [];
  if (t.locked) {
    const v = S.verification;
    if (!v) return [];
    const j = v.journey, p = checksProgress(v), editable = TENANT_EDIT.includes(v.stage);
    const asked = v.stage === 'evidence_requested' || v.checks.some(c => c.review === 'requested' || c.review === 'disputed');
    if (editable && v.checks.some(needsWork)) out.push({ key: 'checks', title: asked ? 'Add what your landlord asked for' : 'Complete your checks', detail: `${p.done} of ${p.total} done`, action: 'Complete checks', to: 'checks' });
    else if (v.canSubmit) out.push({ key: 'send', title: 'Send your checks to your landlord', detail: `${p.done} of ${p.total} done`, action: 'Review and send', to: 'checks' });
    if (j && !j.agreed && (j.canSign || j.agreement?.needsResign)) out.push({ key: 'sign', title: j.agreement?.needsResign ? 'Sign the updated tenancy agreement' : 'Sign your tenancy agreement', detail: 'Read it, then tick to sign', action: 'Read and sign', to: 'checks' });
    if (j && (j.canPayDeposit || j.canPayRent)) {
      const parts = [j.canPayDeposit && `${gbp(j.deposit.amount)} deposit`, j.canPayRent && `${gbp(j.rent.amount)} first month’s rent`].filter(Boolean);
      out.push({ key: 'pay-start', title: j.canPayDeposit && j.canPayRent ? 'Pay your deposit and first month’s rent' : j.canPayDeposit ? 'Pay your deposit' : 'Pay your first month’s rent', detail: parts.join(' and '), action: 'Pay', to: 'checks' });
    }
    if (j && j.rentWaiting) out.push({ key: 'pay-first-wait', title: 'Pay your first month’s rent', detail: `${gbp(j.rent.amount)}. Your landlord is setting up rent payments in RentWatch; you can pay here once they have.`, action: 'See details', to: 'checks' });
    if (j && j.agreed && j.inventory?.document && !(j.inventory.comments || []).length) out.push({ key: 'inventory', title: 'Read your check-in inventory', detail: 'Comment if anything is wrong or missing', action: 'Read it', to: 'checks' });
    if (['declined', 'lapsed', 'conditional'].includes(v.stage) && v.decision && !out.length) out.push({ key: 'decision', title: 'See your landlord’s decision', detail: fD(new Date(v.decision.at).toISOString().slice(0, 10)), action: 'See decision', to: 'checks' });
  } else {
    const ended = t.status === 'returned' || t.status === 'archived';
    const f = tenantFigures(t), pay = t.pay || {};
    // The landlord's plan proposal, when there is one, comes before paying: the tenant isn't pushed to pay the whole
    // sum while a plan is on the table (critique F2, 30 Dec 2026).
    const proposed = !ended && planProposed(t);
    if (proposed) out.push({ key: 'plan', title: 'Reply to your landlord’s repayment plan', detail: 'Accept it or suggest another', action: 'See the plan', to: 'rent-account', anchor: 'tplan' });
    if (!ended && f.owed > 0) out.push({ key: 'pay', title: `Pay ${gbp(f.owed)} owed`, detail: proposed ? 'Pay what you can now, or reply to the plan' : owedDetail(t), action: pay.enabled ? 'Pay now' : 'Tell us you’ve paid', to: 'dashboard', pay: true, statement: true });
    const ds = t.deposit > 0 ? depositSummary(t) : null;
    if (ds?.status === 'proposed') out.push({ key: 'deposit', title: 'Reply to your deposit return', detail: `${gbp(ds.toTenant)} back to you`, action: 'See the proposal', to: 'rent-account', anchor: 'dep-h' });
    for (const i of (t.inventories || []).slice().reverse()) {
      if (i.status === 'booked' && i.tenantInvited && !i.attendance) out.push({ key: 'inv-' + i.id, title: 'Confirm the inventory visit', detail: `${fD(i.date)} at ${i.time}`, action: 'Reply', to: 'rent-account', anchor: 'inventory' });
      if (i.status === 'completed' && !i.tenantResponse) out.push({ key: 'inv-' + i.id, title: 'Check your inventory report', detail: 'Agree with it or add comments', action: 'Check it', to: 'rent-account', anchor: 'inventory' });
    }
    for (const r of (t.repairs || []).slice().reverse()) {
      if (['booked', 'approved'].includes(r.status) && r.access === 'tenant' && r.visit && !(r.attendance && r.attendance.visit === r.visit.date)) out.push({ key: 'rep-' + r.id, title: 'Confirm the repair visit', detail: fD(r.visit.date), action: 'Reply', to: 'dashboard', anchor: 'repairs' });
    }
    const unread = (t.notices || []).filter(n => !n.read && !(f.owed > 0 && MONEY_NOTICES.includes(n.kind)));
    if (!ended && unread.length) out.push({ key: 'messages', title: unread.length === 1 ? 'Read your new message' : `Read your ${unread.length} new messages`, detail: unread[unread.length - 1].title, action: 'Read', to: 'rent-account', anchor: 'messages' });
  }
  return out;
}

// What the waiting dashboard says when there is nothing to do (verification: who has it now).
export function waitingLine(S) {
  const v = S?.verification;
  if (!S?.tenancy?.locked || !v) return null;
  if (v.stage === 'submitted') return 'Your landlord is reviewing your checks.';
  if (v.stage === 'approved' || v.stage === 'signed') return 'Your landlord is arranging the tenancy agreement.';
  if (v.stage === 'agreed') return 'Your rent account opens once your payments are confirmed.';
  return null;
}

// A landlord's repayment plan waiting for the tenant's reply.
export const planProposed = t => (t.plans || []).some(x => x.status === 'proposed' && x.by !== 'tenant');

// What makes up the sum owed (critique F12): from the oldest charge not yet covered (first in, first out), in the
// tenant's words. An opening balance carried over from before RentWatch is named as such.
export function owedFrom(t) {
  if (bal(t) <= 0) return null;
  const ch = (t.entries || []).filter(e => e.p > 0 && e.type !== 'reversal').sort((a, b) => (a.d < b.d ? -1 : 1));
  let credit = ch.reduce((a, e) => a + e.p, 0) - bal(t);
  for (const c of ch) { if (credit >= c.p) credit -= c.p; else return { d: c.d, type: c.type }; }
  return null;
}
export function owedDetail(t) {
  const o = owedFrom(t);
  if (!o) return 'Our statement shows this outstanding';
  return o.type === 'opening' ? `Includes the balance carried over on ${fD(o.d)}` : `Unpaid rent since ${fD(o.d)}`;
}

// How to pay when paying in RentWatch is off (critique F4). RentWatch holds no bank details for the landlord, so the
// tenant pays the usual way with the tenancy's reference.
export function howToPay(t) {
  const who = t?.orgName || 'your landlord';
  return t?.ref ? `Pay ${who} the usual way (bank transfer or standing order), using the reference ${t.ref}.` : `Pay ${who} the usual way (bank transfer or standing order).`;
}

// The figures at the top of the Dashboard (critique F5, F6, F15): the next payment first, its amount as the figure and
// its due date in the label (under an accepted repayment plan, the plan's next payment); then what is owed now, or a
// credit. An ended tenancy has no next payment.
export function dashFigures(t, today = T0()) {
  const f = tenantFigures(t), ended = t.status === 'returned' || t.status === 'archived';
  const out = [];
  if (!ended) {
    const pd = planDue(t, today);
    out.push(pd ? { key: 'next', value: gbp(pd.total), label: `Next payment under your plan, due ${fD(pd.due)}` }
      : f.nextDue ? { key: 'next', value: gbp(f.rent), label: `Next rent, due ${fD(f.nextDue)}` } : null);
  }
  out.push(f.credit ? { key: 'owed', value: gbp(f.credit), label: 'In credit' } : { key: 'owed', value: gbp(f.owed), label: 'Owed now', alert: f.owed > 0 });
  return out.filter(Boolean);
}

// "Tell us you've paid" (critique F16): no future date, an amount above £0; a warning (not a block) when it is more
// than the statement shows owed. Amount in pounds as typed; balance in pence.
export function checkPaymentReport(v, t, today = T0()) {
  const pence = Math.round(Number(v?.amount) * 100);
  if (!(pence > 0)) return { error: 'Enter the amount you paid.' };
  if (!v?.date) return { error: 'Enter the date you paid.' };
  if (v.date > today) return { error: 'The date you paid can’t be in the future.' };
  const b = bal(t);
  return { warn: b > 0 && pence > b ? `That’s more than the ${gbp(b)} our statement shows owed. Check the amount; if it’s right, send it and the extra will show as credit.` : null };
}

// Homes to rent appear on a current tenant's Dashboard only once their tenancy is ending (critique F13); the link opens
// the Marketplace (30 Dec 2026).
export const showHomes = t => !!(t && !t.locked && t.ending && t.ending.status === 'scheduled');

/* ---------- the tenant's Marketplace (Founder, 30 Dec 2026) ----------
   Homes advertised by the tenant's own landlord (GET /api/tenant/market). In the navigation once the tenant has moved in
   (not while the checks or the landlord's set-up are in progress). */
export const showMarket = t => !!(t && !t.locked && !t.setupWaiting);
// Controls only where they help: a landlord with one to three homes needs none. Sorting from four homes; a bedrooms
// filter from six, when the homes differ in bedrooms.
export function marketControls(list = []) {
  const beds = new Set(list.map(l => bedBand(l)));
  return { sort: list.length >= 4, beds: list.length >= 6 && beds.size >= 2 };
}
export const bedBand = l => (l.bedrooms == null ? null : Math.min(3, l.bedrooms));
export const BED_FILTERS = [['', 'Any'], ['0', 'Studio'], ['1', '1 bed'], ['2', '2 beds'], ['3', '3+ beds']];
export const MARKET_SORTS = [['newest', 'Newest first'], ['rent-asc', 'Lowest rent'], ['rent-desc', 'Highest rent'], ['soonest', 'Available soonest']];
// Newest first by default (when the landlord published it). Homes without an available date go last when sorting by it.
export function sortListings(list = [], by = 'newest') {
  const out = list.slice();
  const cmp = {
    newest: (a, b) => (b.published || 0) - (a.published || 0),
    'rent-asc': (a, b) => a.rent - b.rent,
    'rent-desc': (a, b) => b.rent - a.rent,
    soonest: (a, b) => (a.available || '9999') < (b.available || '9999') ? -1 : (a.available || '9999') > (b.available || '9999') ? 1 : 0,
  }[by] || (() => 0);
  return out.sort((a, b) => cmp(a, b) || (b.published || 0) - (a.published || 0));
}
export const filterBeds = (list = [], beds = '') => (beds === '' ? list : list.filter(l => String(bedBand(l)) === String(beds)));
// Free viewing times grouped by day, in order: [{ date, slots }].
export function slotDays(slots = []) {
  const days = new Map();
  for (const s of slots.slice().sort((a, b) => (a.start < b.start ? -1 : 1))) {
    const d = s.start.slice(0, 10);
    if (!days.has(d)) days.set(d, []);
    days.get(d).push(s);
  }
  return [...days].map(([date, list]) => ({ date, slots: list }));
}
// Viewing days and times in the tenant's words: "Tuesday 5 January", "Tuesday 5 January 2027, 17:30 to 18:00".
export const longDay = (date, year = false) => {
  const d = new Date(date + 'T12:00:00Z'), f = o => d.toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });
  return `${f({ weekday: 'long' })} ${f({ day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}) })}`;
};
export const slotLine = (start, mins) => `${longDay(start.slice(0, 10), true)}, ${start.slice(11)} to ${slotEnd(start, mins)}`;
// One calm line about moving, for a current tenant only: the notice their tenancy needs (or the end already arranged)
// and, for a given home, whether it is free before they could leave. Null for an ended tenancy.
export function movingNote(t, l = null, today = T0()) {
  if (!showMarket(t) || t.status === 'returned' || t.status === 'archived') return null;
  const scheduled = t.ending && t.ending.status === 'scheduled';
  const end = scheduled ? t.ending.end : addMonths(today, END_RULES.tenantMonths);
  const early = !!(l && l.available && l.available < end);
  if (scheduled) return { scheduled: true, end, early, text: `Your current tenancy ends on ${fD(end)}.${early ? ` This home is available from ${fD(l.available)}, before then.` : ''}` };
  return { scheduled: false, end, early, text: `Moving means giving at least ${END_RULES.tenantMonths} months' notice on your current home. Given today, it could end on ${fD(end)}${early ? `; this home is available from ${fD(l.available)}` : ''}.` };
}

// The move-in steps while verification is in progress (critique F7), on the existing step progress. Null when the
// journey has stopped (declined, lapsed) or there is nothing to show.
export const MOVE_IN_STEPS = ['Checks', 'Landlord review', 'Agreement', 'Payments', 'Move in'];
export function moveInStep(S) {
  const t = S?.tenancy, v = S?.verification;
  if (!t?.locked || !v) return null;
  const j = v.journey;
  switch (v.stage) {
    case 'awaiting_tenant': case 'in_progress': case 'evidence_requested': return 0;
    case 'submitted': case 'conditional': return 1;
    case 'approved': case 'signed': return 2;
    case 'agreed': return j && !(j.canPayDeposit || j.canPayRent || j.rentWaiting) ? 4 : 3;
    default: return null;
  }
}
// "See what you sent": once the checks have gone to the landlord.
export const checksSent = S => ['submitted', 'conditional', 'approved', 'signed', 'agreed'].includes(S?.verification?.stage);

// The tenant's pages, from the address bar or a saved view. Older links still land: #account (the old rent account)
// opens the Rent account; anything else that isn't a tenant page (a landlord page from the same browser) opens the
// Dashboard.
export const TENANT_VIEWS = ['dashboard', 'rent-account', 'marketplace', 'settings', 'checks', 'homes', 'applications'];
export const tenantPage = v => (v === 'account' ? 'rent-account' : TENANT_VIEWS.includes(v) ? v : 'dashboard');
// Return addresses from the payment and identity providers open the page that finishes them.
export const returnPage = hash => (/^(verify-return|(deposit|pay)-(return|cancelled))$/.test(hash) ? 'checks' : /^home\?dd=/.test(hash) ? 'rent-account' : null);
// Where the tenant's checks are, in the tenant's words (the landlord's stage names say "your review").
export const CHECKS_STAGE = {
  awaiting_tenant: 'Not started', in_progress: 'In progress', submitted: 'Sent to your landlord', evidence_requested: 'Your landlord asked for more evidence',
  conditional: 'Your landlord set a condition', declined: 'Declined', lapsed: 'Lapsed', approved: 'Approved', signed: 'Approved', agreed: 'Signed by you and your landlord',
};

// The tenancy's status in one line, in the tenant's words (Settings, Personal details; Founder, 30 Dec 2026).
export function tenancyStatus(S) {
  const t = S?.tenancy;
  if (!t) return '';
  if (t.setupWaiting) return 'Your landlord is finishing the set-up';
  if (t.locked) {
    const v = S.verification, j = v?.journey, st = v?.stage || t.verify?.stage;
    if (['awaiting_tenant', 'in_progress'].includes(st)) return 'Checks in progress';
    if (st === 'evidence_requested') return 'Checks in progress: your landlord asked for more evidence';
    if (st === 'submitted') return 'With your landlord for review';
    if (['approved', 'signed'].includes(st)) return j && !j.agreed && (j.canSign || j.agreement?.needsResign) ? 'Agreement to sign' : 'Approved: your landlord is arranging the agreement';
    if (st === 'agreed') return j && (j.canPayDeposit || j.canPayRent) ? (j.canPayDeposit && j.canPayRent ? 'Deposit and first rent to pay' : j.canPayDeposit ? 'Deposit to pay' : 'First rent to pay') : j?.rentWaiting ? 'First rent: waiting for your landlord to set up payments' : 'Payments being confirmed';
    return CHECKS_STAGE[st] || 'Checks in progress';
  }
  if (t.status === 'returned' || t.status === 'archived') return 'Ended';
  if (t.status === 'draft') return 'Being set up';
  if (t.ending && t.ending.status === 'scheduled') return `Ending on ${fD(t.ending.end)}`;
  return 'Active';
}

// The tenant's document checks and their state: Done, Added (the step still to finish), Needed, Asked for again or
// Optional. Uploads only while the checks can be changed (TENANT_EDIT); afterwards the state only.
export function documentChecks(S) {
  const t = S?.tenancy, v = t?.locked ? S.verification : null;
  const list = v ? v.checks : t?.verified?.checks || [];
  const editable = !!v && TENANT_EDIT.includes(v.stage);
  // The same steps take uploads as on the checks page (web/verification.jsx TenantStep): not Identity on the Stripe
  // route, nor a guarantor's documents in the full journey until there are some.
  const uploads = c => c.evidence && !(c.kind === 'identity' && v?.identity?.route === 'stripe') && !(v?.journey && c.kind === 'guarantor' && !c.docCount);
  return list.filter(c => c.evidence).map(c => ({
    kind: c.kind, label: c.label, docCount: c.docCount || 0,
    status: c.review === 'requested' || c.review === 'disputed' ? 'Asked for again' : c.state === 'submitted' ? 'Done' : c.docCount ? 'Added' : c.required ? 'Needed' : 'Optional',
    canUpload: editable && uploads(c),
  }));
}
