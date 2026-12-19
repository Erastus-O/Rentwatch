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
export const HOLDS = [
  ['dispute', 'Tenant disputes the figures'],
  ['reported', 'Tenant reports a payment we have not matched'],
  ['unsafe', 'Unsafe or restricted contact'],
  ['protect', 'Debt protection (for example Breathing Space)'],
  ['court', 'Ongoing court matter needs urgent review'],
  ['other', 'Other reason'],
];
export const HOLD_TYPES = HOLDS.map(h => h[0]);
export const holdLabel = type => (HOLDS.find(h => h[0] === type) || HOLDS[5])[1];
export const RECS = {
  none: 'Up to date', unmatched: 'Shortfall detected', confirmed: 'Shortfall confirmed', contacted: 'Tenant contacted',
  negotiating: 'Negotiating a plan', agreed: 'Plan agreed', cleared: 'Cleared', review: 'Needs review',
};
export const ADVICE = [
  ['StepChange Debt Charity', 'https://www.stepchange.org', '0800 138 1111'],
  ['National Debtline', 'https://nationaldebtline.org', '0808 808 4000'],
  ['Citizens Advice', 'https://www.citizensadvice.org.uk', '0800 144 8848'],
  ['Shelter England', 'https://england.shelter.org.uk', '0808 800 4444'],
  ['Turn2us benefits checker', 'https://www.turn2us.org.uk', ''],
];
export const PRICE = 1500;          // £15 a month, in pence
export const PRICE_VERSION = 'gbp-1500-monthly-v1';
export const LIMIT = 5;             // active tenancies per plan
export const TRIAL_DAYS = 14;
export const INVITE_HOURS = 48;
export const GRACE_DAYS = 7;
export const SAFE_HOURS = [8, 20];  // contact allowed from 08:00 to 19:59 Europe/London
export const TERMS_VERSION = '0.1';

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
export function nextDue(t) {
  const n = T0(), p = parse(n);
  let d = dueDate(t, p.getUTCFullYear(), p.getUTCMonth());
  if (d <= n) d = dueDate(t, p.getUTCFullYear(), p.getUTCMonth() + 1);
  return d;
}
export const fresh = t => !!(t.lastRecon && now() - t.lastRecon < 864e5);
export const activeHolds = t => (t.holds || []).filter(x => !x.cleared);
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
  if (activeHolds(t).length) b.push('A hold is active.');
  if (!fresh(t)) b.push('The account has not been reconciled in the last 24 hours.');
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

/* ---------------- possession ---------------- */
export function g8(t) {
  const b = bal(t), ex = t.legal?.excl?.amt || 0, q = b - ex;
  return { b, ex, q, thr: t.rent * 3, ok: q >= t.rent * 3 };
}
export function legalBlocks(t) {
  const r = [], g = g8(t);
  if (t.status !== 'active') r.push(['The tenancy is not active.', 'Owner']);
  activeHolds(t).forEach(x => r.push([`Active hold: ${holdLabel(x.type).toLowerCase()}.`, 'Owner, then authorised reviewer to clear']));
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
export const canFile = t => !!(t.legal.service && expiry(t) <= T0() && g8(t).ok && !activeHolds(t).length && !t.legal.filing);
export const enfSteps = route => route === 'high' ? HC : CC;
export const enfLive = t => enfReady(t) && !t.legal.enf?.stay && !t.legal.enf?.confirmed;
export const enfChecksOK = E => !!(E && E.ck_enf && E.ck_occ && E.ck_nostay);

/* ---------------- portfolio ---------------- */
export function urgency(t) {
  if (t.status === 'draft') return 9;
  if (t.status !== 'active') return 10;
  if (activeHolds(t).length) return 0;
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
  if (activeHolds(t).length) out.push(['Hold: contact paused', 't-red']);
  if (t.rec.state !== 'none' && t.rec.state !== 'cleared') out.push([RECS[t.rec.state], 't-red']);
  if (bal(t) < 0) out.push(['Unallocated credit', 't-warn']);
  const bad = evBad(t).length;
  if (bad) out.push([bad + ' evidence item' + (bad > 1 ? 's' : '') + ' overdue or missing', 't-red']);
  if (t.legal.service || t.legal.filing || curDraft(t, 'notice')) out.push(['Possession: ' + legalStage(t), 't-red']);
  if (!fresh(t)) out.push(['Reconcile due', 't-warn']);
  if (!out.length) out.push(['Paid up and compliant', 't-ok']);
  return out;
}
export function nextAction(t) {
  if (t.status !== 'active') return t.status === 'returned' ? 'Issue final statement and archive.' : t.status === 'referred' ? 'Specialist handling. No legal calculations.' : '';
  if (activeHolds(t).length) return 'Review the hold before any contact.';
  if (!fresh(t)) return 'Reconcile against your bank statement.';
  if (t.rec.state === 'unmatched') return 'Confirm the shortfall after reconciling.';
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
export function ucWorksheet(t) {
  const u = t.uc || {};
  return `DWP WORKSHEET, working note only. Submit through the official service:
gov.uk/government/publications/universal-credit-landlord-request-for-a-managed-payment-or-rent-arrears-deduction

Request type: ${u.type === 'both' ? 'Managed payment and arrears deduction' : u.type === 'deduction' ? 'Deduction for existing arrears' : 'Managed payment of housing costs'}
Tenant: ${t.tenant.name}
Current address: ${t.address}, ${t.postcode}
Rent schedule: ${gbp(t.rent)} monthly, due day ${t.dueDay}
Verified arrears at ${fD(T0())}: ${gbp(Math.max(0, bal(t)))} (last reconciled ${fT(t.lastRecon)})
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
 7. Payments since notice   8. Correspondence   9. Disputes and holds
10. Compliance evidence   11. Outstanding reviewer questions

1. Claimant: ${t.landlordName}. Defendant: ${t.tenant.name}.
2. Possession of ${t.address}, ${t.postcode}; arrears of ${gbp(g.b)}; daily rate ${gbp(Math.round(t.rent * 12 / 365))} until possession; costs; an order under section 42 County Courts Act 1984 transferring enforcement to the High Court, with permission to issue a writ of possession.
3. Rent ${gbp(t.rent)} monthly, due day ${t.dueDay}. Qualifying unpaid rent ${gbp(g.q)} (${(g.q / t.rent).toFixed(2)} months).
4. Assured periodic tenancy from ${fD(t.start)}. Deposit ${gbp(t.deposit)} protected, reference ${t.evidence.deposit?.ref || '[missing]'}.
5. Form 3A worksheet version ${nd?.v}, approved by ${nd?.approved?.by || '[missing]'}; served ${fD(L.service?.d)} by ${L.service?.method}; evidence ${L.service?.ev}.
6. ${audit.slice().sort((a, b) => a.t - b.t).map(a => fD(isoFromMs(a.t)) + ': ' + a.text).join('\n   ')}
7. ${since.length ? since.map(e => e.d + ' ' + gbp(-e.p)).join('; ') : 'None.'}
8. Messages: ${t.rec.msgs.map(m => fT(m.t) + ' ' + m.status).join('; ') || 'none'}.
9. ${t.holds.map(x => holdLabel(x.type) + (x.cleared ? ' (cleared: ' + x.cleared.reason + ')' : ' (ACTIVE)')).join('; ') || 'None recorded.'}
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
export function finalStatement(t) {
  const r = t.ret;
  return `FINAL STATEMENT
${t.address}, ${t.postcode} · ${t.tenant.name}
Possession date: ${fD(r.d)} · keys: ${r.keys} · inventory: ${r.inventory}
Belongings: ${r.belongings} · meter readings: ${r.meters}
Rent charged: ${gbp(charges(t).reduce((a, e) => a + e.p, 0))} · received: ${gbp(received(t))}
Outstanding balance: ${gbp(bal(t))} (remains separately reviewable)
Deposit: ${gbp(t.deposit)}, handled through the scheme's process: ${r.deposit}
Forwarding preference: ${r.forwarding}
Future charges stopped. Tenant access limited to this statement. Records retained under the retention schedule.`;
}
