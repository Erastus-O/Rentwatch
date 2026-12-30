// Landlord dashboard (Founder, 29 Dec 2026): figures from synthetic rent accounts, and the owner-only API on the
// FICTIONAL demo data. Test clock: Friday 18 December 2026.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { incomeVsArrears, documentsDue, attentionItems, occupancy, lastMonths, growthText, arrearsText } from '../src/shared/dashboard.js';

const TODAY = '2026-12-18';
let n = 0;
// A synthetic tenancy: rent of £1,000 due on the 1st, with receipts where given. FICTIONAL.
function tenancy({ status = 'active', months = [], paid = {}, extra = [], ...o } = {}) {
  const id = 'syn' + ++n, entries = [];
  for (const m of months) {
    entries.push({ id: id + 'c' + m, type: 'charge', p: 100000, d: `${m}-01` });
    if (paid[m]) entries.push({ id: id + 'r' + m, type: 'receipt', p: -paid[m], d: `${m}-03` });
  }
  return { id, status, address: `${n} Synthetic Street, Leeds`, tenant: { name: 'Test Tenant ' + n }, rent: 100000, dueDay: 1, entries: [...entries, ...extra],
    rec: { state: 'none', msgs: [] }, legal: { drafts: [] }, plans: [], evidence: {}, repairs: [], ...o };
}

test('income against arrears, month by month, with the growth rate against the same month last year', () => {
  const ms = lastMonths(13, TODAY);
  assert.equal(ms[0], '2025-12'); assert.equal(ms[12], '2026-12');
  // Paid in full every month except October (nothing) and November (£400); December £1,000 paid.
  const paid = Object.fromEntries(ms.map(m => [m, 100000])); paid['2026-10'] = 0; paid['2026-11'] = 40000;
  const a = tenancy({ months: ms, paid });
  // A second tenancy from June 2026, paying £500 each month; one December receipt reversed.
  const ms2 = ms.filter(m => m >= '2026-06');
  const b = tenancy({ months: ms2, paid: Object.fromEntries(ms2.map(m => [m, 50000])) });
  b.entries.push({ id: 'rev1', type: 'reversal', p: 50000, d: '2026-12-10', rev: b.id + 'r2026-12' });
  const c = incomeVsArrears([a, b, tenancy({ status: 'draft' })], TODAY);
  assert.equal(c.months.length, 12);
  assert.equal(c.months[0].m, '2026-01'); assert.equal(c.months[11].m, '2026-12'); assert.ok(c.months[11].partial);
  const by = Object.fromEntries(c.months.map(x => [x.m, x]));
  assert.equal(by['2026-05'].income, 100000); assert.equal(by['2026-05'].arrears, 0);
  assert.equal(by['2026-06'].income, 150000); assert.equal(by['2026-06'].arrears, 50000, 'B owes £500 at the end of June');
  assert.equal(by['2026-07'].arrears, 100000, 'arrears build up month by month');
  assert.equal(by['2026-10'].income, 50000); assert.equal(by['2026-10'].arrears, 100000 + 250000);
  assert.equal(by['2026-11'].income, 90000); assert.equal(by['2026-11'].arrears, 160000 + 300000);
  assert.equal(by['2026-12'].income, 100000, 'the reversed receipt does not count as income');
  assert.equal(by['2026-12'].arrears, 160000 + 400000);
  // Growth: December 2026 so far (£1,000) against December 2025 (£1,000): 0%.
  assert.equal(c.growth.basis, 'year'); assert.equal(c.growth.from, '2025-12'); assert.equal(c.growth.pct, 0);
  assert.equal(c.arrearsTrend.change, 100000); assert.equal(c.arrearsTrend.direction, 'up');
  assert.match(growthText(c.growth), /unchanged on the same days last year \(£1,000 against £1,000 in 1 to 18 December 2025\)/);
  assert.match(arrearsText(c.arrearsTrend), /up £1,000 since the end of November 2026/);
});

test('growth falls back to the previous month when there was no income a year ago, and says so', () => {
  const t = tenancy({ months: ['2026-10', '2026-11', '2026-12'], paid: { '2026-10': 100000, '2026-11': 80000, '2026-12': 100000 } });
  const c = incomeVsArrears([t], TODAY);
  assert.equal(c.growth.basis, 'month'); assert.equal(c.growth.from, '2026-11'); assert.equal(c.growth.pct, 25);
  assert.match(growthText(c.growth), /up 25% on the same days last month/);
  const none = incomeVsArrears([tenancy({ months: ['2026-12'] })], TODAY);
  assert.equal(none.growth.basis, null); assert.equal(none.growth.pct, null);
  assert.equal(none.months[11].arrears, 100000);
  // Credit on one account never hides arrears on another.
  const credit = tenancy({ months: ['2026-12'], paid: { '2026-12': 300000 } });
  assert.equal(incomeVsArrears([credit, tenancy({ months: ['2026-12'] })], TODAY).months[11].arrears, 100000);
});

test('documents that need updating: expired, missing and due within 60 days, most urgent first', () => {
  const ev = (review, extra = {}) => ({ applies: true, ref: 'REF', verifier: 'Checker', review, ...extra });
  const t = tenancy({ evidence: {
    terms: ev('2027-06-01'), deposit: ev('2027-06-01'),
    gas: ev('2026-12-01'),                 // expired 17 days ago
    eicr: ev('2027-01-20'),                // due in 33 days
    epc: ev('2027-03-01'),                 // beyond 60 days: not listed
    alarms: ev('2026-12-10'),              // expired 8 days ago
    licence: { applies: false, basis: 'No scheme covers the street.' }, // not applicable: not listed
  } });
  const u = tenancy({ evidence: { terms: ev('2027-06-01'), deposit: ev('2027-06-01'), gas: ev('2027-06-01'), eicr: ev('2027-06-01'), epc: ev('2027-06-01'), alarms: ev('2027-06-01') } }); // licence missing
  const ended = tenancy({ status: 'returned', evidence: {} });
  const list = documentsDue([t, u, ended], TODAY, { rtr: [{ id: 'r1', tid: u.id, due: '2027-01-05' }, { id: 'r2', tid: u.id, due: '2027-09-01' }] });
  assert.deepEqual(list.map(x => [x.tid === t.id ? 't' : 'u', x.state, x.label, x.due, x.days]), [
    ['t', 'expired', 'Gas safety record', '2026-12-01', -17],
    ['t', 'expired', 'Smoke and carbon monoxide alarm test', '2026-12-10', -8],
    ['u', 'missing', 'Property licence', null, null],
    ['u', 'expiring', 'Right to Rent follow-up check', '2027-01-05', 18],
    ['t', 'expiring', 'Electrical safety report (EICR)', '2027-01-20', 33],
  ]);
  assert.ok(list.every(x => x.tab && x.tid && x.address));
  // A missing tenancy agreement is listed as such.
  assert.ok(documentsDue([tenancy()], TODAY).some(x => x.label === 'Tenancy agreement (written terms)' && x.state === 'missing'));
});

test('needs your attention: reports, rent, repairs, inventories, set-ups and enquiries, most pressing first', () => {
  const owes = tenancy({ months: ['2026-12'], rec: { state: 'unmatched', msgs: [] } });
  const owesMore = tenancy({ months: ['2026-11', '2026-12'] });
  const inv = tenancy({ inventoryDue: true, repairs: [
    { id: 'rep1', cat: 'heating', urgency: 'urgent', status: 'reported' },
    { id: 'rep2', cat: 'damp', status: 'quoted', quote: { amount: 26500, status: 'pending' } },
    { id: 'rep3', cat: 'plumbing', status: 'completed' },
  ] });
  const draft = tenancy({ status: 'draft', setupStep: 2 });
  const report = tenancy({ status: 'draft', verify: { required: true, stage: 'submitted', reportReadyAt: 1 } });
  const items = attentionItems([draft, inv, owes, owesMore, report, tenancy({ status: 'archived', months: ['2026-12'] })],
    { enquiries: [{ id: 'e1', listingId: 'L1', title: 'FICTIONAL flat', name: 'Sam Renter', kind: 'viewing', t: Date.parse('2026-12-17T10:00:00Z') }], today: TODAY });
  assert.deepEqual(items.map(x => x.kind), ['report', 'rent', 'rent', 'repair', 'inventory', 'setup', 'repair', 'enquiry']);
  assert.match(items[1].title, /£2,000 rent owed/, 'the larger debt first');
  assert.equal(items[2].go.tab, 'recovery');
  assert.match(items[3].title, /urgent/); assert.deepEqual(items[3].go, { view: 'inventories', invSec: 'repairs', repOpen: 'rep1' });
  assert.equal(items[4].go.view, 'inventories');
  assert.deepEqual(items[5].go, { view: 'setup', tid: draft.id }); assert.match(items[5].detail, /step 3 of 7/);
  assert.match(items[6].title, /Quote to approve: £265/);
  assert.deepEqual(items[7].go, { view: 'marketplace', lid: 'L1', ltab: 'enquiries' });
  assert.ok(items.every(x => !('rank' in x) && !('amount' in x)));
});

test('occupancy counts homes and the ones let', () => {
  const o = occupancy([tenancy(), tenancy({ status: 'draft' }), tenancy({ status: 'archived' }), { ...tenancy({ status: 'returned' }), address: '1 Synthetic Street, Leeds' }]);
  assert.deepEqual(o, { homes: 3, let: 1, pct: 33 });
  assert.deepEqual(occupancy([]), { homes: 0, let: 0, pct: null });
});

/* ---------- the API ---------- */
let env, owner;
before(async () => { env = await start(); owner = await env.client().owner(); });
after(() => env.close());

test('GET /api/dashboard is for the landlord only', async () => {
  const tn = await env.client().tenant();
  assert.equal((await tn.get('/api/dashboard')).status, 404);
  assert.equal((await env.client().get('/api/dashboard')).status, 401);
  assert.equal((await owner.get('/api/dashboard')).status, 200);
});

test('the dashboard figures agree with the rent accounts and the bookings', async () => {
  const d = (await owner.get('/api/dashboard')).data, s = (await owner.get('/api/state')).data;
  const active = s.tenancies.filter(t => t.status === 'active');
  const owed = active.reduce((a, t) => a + Math.max(0, t.entries.reduce((x, e) => x + e.p, 0)), 0);
  assert.equal(d.kpis.owed, owed); assert.equal(d.kpis.active, active.length);
  assert.equal(d.kpis.owing, active.filter(t => t.entries.reduce((x, e) => x + e.p, 0) > 0).length);
  assert.equal(d.chart.months.length, 12); assert.equal(d.chart.months[11].m, '2026-12');
  assert.equal(d.chart.arrearsTrend.now, d.chart.months[11].arrears);
  assert.ok(['year', 'month', null].includes(d.chart.growth.basis));
  // Upcoming viewings: the seeded bookings still to come, soonest first, with names but no contact details.
  const upcoming = s.listings.flatMap(l => l.bookings).filter(b => b.status === 'booked' && b.start > '2026-12-18T12:00').sort((a, b) => (a.start < b.start ? -1 : 1));
  assert.deepEqual(d.viewings.map(v => v.start), upcoming.map(b => b.start).slice(0, 8));
  assert.ok(d.viewings.length >= 2 && d.viewings.every(v => v.title && v.name && !('email' in v) && !('phone' in v)));
  const text = JSON.stringify(d);
  for (const b of upcoming) { assert.ok(!text.includes(b.email), 'no renter emails'); if (b.phone) assert.ok(!text.includes(b.phone), 'no renter phone numbers'); }
  // Documents: the seeded overdue evidence on the first home, expired first.
  assert.ok(d.documents.length > 0 && d.documents[0].state === 'expired');
  assert.ok(d.documents.every((x, i, l) => i === 0 || ({ expired: 0, missing: 1, expiring: 2 })[l[i - 1].state] <= ({ expired: 0, missing: 1, expiring: 2 })[x.state]));
  // Attention: the seeded tenant report, rent owed, the reported repair and the quote, the unfinished set-up, the enquiry.
  const kinds = new Set(d.attention.map(x => x.kind));
  for (const k of ['report', 'rent', 'repair', 'setup', 'enquiry']) assert.ok(kinds.has(k), k);
  assert.equal(d.activity.length, 5);
  assert.ok(d.kpis.money.on && d.kpis.money.available >= 0);
  assert.equal(d.availability.set, false);
});

test('a new booking shows on the dashboard', async () => {
  const s = (await owner.get('/api/state')).data, l = s.listings.find(x => x.status === 'live' && x.availability?.length);
  const slot = (await env.client().get(`/api/public/homes/${l.id}/slots`)).data.slots[0];
  const c = env.client();
  assert.equal((await c.post(`/api/public/homes/${l.id}/bookings`, { name: 'Nia Brook', email: 'nia.brook@example.com', start: slot.start, consent: true })).status, 200);
  const d = (await owner.get('/api/dashboard')).data;
  assert.ok(d.viewings.some(v => v.name === 'Nia Brook' && v.start === slot.start));
});

test('viewing availability not set is a Needs your attention item (30 Dec 2026)', () => {
  const items = attentionItems([], { availabilitySet: false });
  assert.deepEqual(items.map(i => [i.title, i.go.view, i.go.stab]), [['Set your viewing availability', 'settings', 'viewings']]);
  assert.equal(attentionItems([], { availabilitySet: true }).length, 0);
});

test('rent payments not set up is a Needs your attention item, unless a tenancy already waits on them (30 Dec 2026)', () => {
  assert.deepEqual(attentionItems([], { paymentsOn: false }).map(i => [i.title, i.go.stab]), [['Set up rent payments', 'payments']]);
  assert.equal(attentionItems([], { paymentsOn: true }).length, 0);
  const waiting = { id: 't1', status: 'draft', address: '1 A St', tenant: { name: 'Ann' }, verify: { required: true, stage: 'agreed' } };
  const items = attentionItems([waiting], { paymentsOn: false }).map(i => i.title);
  assert.ok(items.includes('Switch on rent payments') && !items.includes('Set up rent payments'));
});

test('growth compares like with like: this month so far against the same days of the other month (30 Dec 2026)', () => {
  // November: £1,000 paid on the 3rd and £1,000 more on the 25th. Today is 18 December: only November 1-18 counts.
  const t = tenancy({ months: ['2026-11', '2026-12'], paid: { '2026-11': 100000, '2026-12': 100000 },
    extra: [{ id: 'late', type: 'receipt', p: -100000, d: '2026-11-25' }] });
  const c = incomeVsArrears([t], TODAY);
  assert.equal(c.growth.basis, 'month'); assert.equal(c.growth.fromIncome, 100000, 'the receipt on 25 November is after the 18th');
  assert.equal(c.growth.pct, 0); assert.equal(c.growth.fromLabel, '1 to 18 November 2026');
  // On the last day of a month the whole comparison month counts and the label has no day range.
  const end = incomeVsArrears([t], '2026-12-31');
  assert.equal(end.growth.fromIncome, 200000); assert.equal(end.growth.fromLabel, 'November 2026');
});
