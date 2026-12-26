// QA (product analyst): proposed metric A01, viewing conversion. PROPOSAL, not an approved definition (docs/qa/README.md).
// Unit: distinct attended viewing IDs with a full 14 days of follow-up (mature).
// Numerator: those viewings linked to at least one application created within 14 days after attendance.
// Denominator: all mature attended viewings. Waived applications (no viewing) are excluded and reported separately.
// Empty denominator: "unavailable", never 0%. Groups under the file 11 threshold (proposed >= 10) are suppressed.
// Every person, address and amount here is fictional. No application code is changed; the build is only driven.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, setClock, NOON } from './helpers.js';
import { applicant, liveListing, WAIVER } from './lettings-helpers.js';

const DAY = 864e5;

// Pure calculation. viewings: [{ id, status, attendedAt }]; applications: [{ id, viewingId, createdAt, waived }].
// Input is a state snapshot per ID; replayed (duplicate) records are collapsed by ID, so replays cannot inflate counts.
export function viewingConversion({ viewings, applications, asOf, windowDays = 14, minGroup = 10 }) {
  const win = windowDays * DAY;
  const byId = rows => [...new Map(rows.map(r => [r.id, r])).values()];
  const vs = byId(viewings), apps = byId(applications);
  const attended = vs.filter(v => v.status === 'attended' && Number.isFinite(v.attendedAt));
  const mature = attended.filter(v => v.attendedAt + win <= asOf);
  const converted = mature.filter(v => apps.some(a => a.viewingId === v.id && a.createdAt >= v.attendedAt && a.createdAt <= v.attendedAt + win));
  const linkedOutsideWindow = mature.filter(v => !converted.includes(v) && apps.some(a => a.viewingId === v.id)).length;
  const side = {
    waivedApplications: apps.filter(a => !a.viewingId && a.waived).length,
    immatureViewings: attended.length - mature.length,
    linkedOutsideWindow,
    notAttended: vs.length - attended.length,
  };
  if (mature.length === 0) return { status: 'unavailable', numerator: null, denominator: 0, rate: null, display: 'unavailable', ...side };
  if (mature.length < minGroup) return { status: 'suppressed', numerator: null, denominator: null, rate: null, display: `<${minGroup}`, ...side };
  const rate = converted.length / mature.length;
  return { status: 'computed', numerator: converted.length, denominator: mature.length, rate, display: `${converted.length}/${mature.length} = ${Math.round(rate * 1000) / 10}%`, ...side };
}

/* ---------- 1. Pure synthetic fixture (A01 as written in the brief) ---------- */
const AS_OF = Date.parse('2027-01-15T12:00:00Z');
const at = iso => Date.parse(iso);
function fixture() {
  const viewings = [], applications = [];
  for (let i = 1; i <= 10; i++) viewings.push({ id: `v${i}`, status: 'attended', attendedAt: at(`2026-12-${String(i).padStart(2, '0')}T10:00:00Z`) });
  viewings.push({ id: 'v-noshow', status: 'no_show', attendedAt: null }); // not attended: never in the denominator
  // Four distinct converted viewings; v1 has two applications (still one converted viewing).
  applications.push({ id: 'a1', viewingId: 'v1', createdAt: at('2026-12-03T09:00:00Z'), waived: false });
  applications.push({ id: 'a1b', viewingId: 'v1', createdAt: at('2026-12-10T09:00:00Z'), waived: false });
  applications.push({ id: 'a2', viewingId: 'v2', createdAt: at('2026-12-16T10:00:00Z'), waived: false }); // exactly 14 days: inside
  applications.push({ id: 'a3', viewingId: 'v3', createdAt: at('2026-12-04T09:00:00Z'), waived: false });
  applications.push({ id: 'a4', viewingId: 'v4', createdAt: at('2026-12-05T09:00:00Z'), waived: false });
  applications.push({ id: 'a5-late', viewingId: 'v5', createdAt: at('2026-12-30T09:00:00Z'), waived: false }); // 25 days: outside
  applications.push({ id: 'w1', viewingId: null, createdAt: at('2026-12-06T09:00:00Z'), waived: true });
  applications.push({ id: 'w2', viewingId: null, createdAt: at('2026-12-07T09:00:00Z'), waived: true });
  return { viewings, applications };
}

test('A01 pure: 10 mature attended viewings, 4 distinct converted, 2 waived -> 4/10 = 40%', () => {
  const r = viewingConversion({ ...fixture(), asOf: AS_OF });
  assert.equal(r.status, 'computed');
  assert.equal(r.numerator, 4); assert.equal(r.denominator, 10); assert.equal(r.rate, 0.4);
  assert.equal(r.display, '4/10 = 40%');
  assert.equal(r.waivedApplications, 2, 'waivers reported separately, outside the denominator');
  assert.equal(r.linkedOutsideWindow, 1, 'an application after 14 days is linked but not converted');
  assert.equal(r.notAttended, 1);
});

test('A01 pure: replay every record and add one immature viewing -> still 40%', () => {
  const { viewings, applications } = fixture();
  const v11 = { id: 'v11', status: 'attended', attendedAt: at('2027-01-10T10:00:00Z') }; // 5 days of follow-up
  const a11 = { id: 'a11', viewingId: 'v11', createdAt: at('2027-01-11T10:00:00Z'), waived: false };
  const r = viewingConversion({ viewings: [...viewings, ...viewings, v11, v11], applications: [...applications, ...applications, a11, a11], asOf: AS_OF });
  assert.equal(r.display, '4/10 = 40%');
  assert.equal(r.immatureViewings, 1, 'the immature viewing is reported as an incomplete cohort, not as abandonment');
  assert.equal(r.waivedApplications, 2, 'replayed waivers are not double counted');
});

test('A01 pure: empty denominator is "unavailable", never 0%', () => {
  const none = viewingConversion({ viewings: [], applications: [], asOf: AS_OF });
  assert.equal(none.status, 'unavailable'); assert.equal(none.rate, null); assert.equal(none.display, 'unavailable');
  const onlyImmature = viewingConversion({ viewings: [{ id: 'x', status: 'attended', attendedAt: at('2027-01-14T10:00:00Z') }], applications: [], asOf: AS_OF });
  assert.equal(onlyImmature.status, 'unavailable'); assert.equal(onlyImmature.immatureViewings, 1);
  const onlyWaivers = viewingConversion({ viewings: [], applications: [{ id: 'w', viewingId: null, createdAt: AS_OF - DAY, waived: true }], asOf: AS_OF });
  assert.equal(onlyWaivers.status, 'unavailable'); assert.equal(onlyWaivers.waivedApplications, 1);
});

test('A01 pure: a group below the threshold (proposed 10) is suppressed, not shown', () => {
  const { viewings, applications } = fixture();
  const r = viewingConversion({ viewings: viewings.filter(v => v.id !== 'v10'), applications, asOf: AS_OF });
  assert.equal(r.status, 'suppressed'); assert.equal(r.numerator, null); assert.equal(r.display, '<10');
});

/* ---------- 2. The same case driven through the build (demo mode, in-memory database) ---------- */
// Viewings are inserted as synthetic attended bookings (viewing_bookings), because the build records attendance only as a
// status. Applications are created through the real route POST /api/lettings/applications, so the build's own linking
// rule sets lettings_applications.viewing_id. Attendance time has no column: the slot start (start_at) is used as a proxy.
let env;
before(async () => { env = await start(); });
after(() => env.close());

test('A01 build: the lettings module links viewings and waivers so that A01 gives 4/10 = 40%, unchanged by replay', async () => {
  const db = env.app.deps.db;
  const o = await env.client().owner();
  const l = await liveListing(o);
  assert.ok(l, 'a live fictional listing exists');
  const org = db.get('SELECT org_id FROM listings WHERE id = ?', l.id).org_id;
  const tag = 'qa_a01_' + Date.now() + '_';
  const mail = i => `qa.a01.viewer${i}.${Date.now()}@example.com`;
  const emails = {};
  const addViewing = (i, start) => {
    emails[i] = mail(i);
    db.run(`INSERT INTO viewing_bookings (id, listing_id, org_id, start_at, mins, name, email, phone, note, user_id, source, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?, 'attended', ?, ?)`,
      tag + i, l.id, org, start, 20, 'Fictional Viewer ' + i, emails[i], null, null, null, 'qa-fixture', NOON, NOON);
  };
  for (let i = 1; i <= 10; i++) addViewing(i, `2026-12-15T${String(8 + i).padStart(2, '0')}:00`);
  addViewing(11, '2027-01-10T10:00'); // immature at the as-of date

  const apply = async (c, body) => { const r = await c.post('/api/lettings/applications', { listingId: l.id, ...body }); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
  const clients = [];
  setClock(Date.parse('2026-12-20T12:00:00Z')); // 5 days after attendance: inside the window
  for (let i = 1; i <= 4; i++) { const c = await applicant(env, { name: 'Fictional Applicant ' + i, email: emails[i] }); await apply(c, {}); clients.push([c, {}]); }
  for (let w = 1; w <= 2; w++) { const c = await applicant(env, { name: 'Fictional Waiver ' + w }); await apply(c, { waiver: WAIVER }); clients.push([c, { waiver: WAIVER }]); }
  setClock(Date.parse('2027-01-10T12:00:00Z')); // viewer 5 applies 26 days after attendance: linked, outside the window
  { const c = await applicant(env, { name: 'Fictional Applicant 5', email: emails[5] }); await apply(c, {}); clients.push([c, {}]); }
  setClock(Date.parse('2027-01-12T12:00:00Z')); // viewer 11 applies 2 days after an immature viewing
  { const c = await applicant(env, { name: 'Fictional Applicant 11', email: emails[11] }); await apply(c, {}); clients.push([c, {}]); }

  // Extract the minimum fields (IDs and times only, no names or emails) for the calculation.
  const extract = () => ({
    viewings: db.all(`SELECT id, status, start_at FROM viewing_bookings WHERE id LIKE ?`, tag + '%')
      .map(v => ({ id: v.id, status: v.status, attendedAt: Date.parse(v.start_at + ':00Z') })), // London = UTC in Dec/Jan only
    applications: db.all(`SELECT id, viewing_id, created_at, doc FROM lettings_applications WHERE listing_id = ? AND created_at >= ?`, l.id, Date.parse('2026-12-19T00:00:00Z'))
      .map(a => ({ id: a.id, viewingId: a.viewing_id, createdAt: a.created_at, waived: !!JSON.parse(a.doc).waiver })),
  });
  const asOf = Date.parse('2027-01-15T12:00:00Z');
  const first = extract();
  assert.equal(first.applications.length, 8);
  assert.equal(first.applications.filter(a => a.viewingId).length, 6, 'the build linked six applications to attended viewings');
  const r1 = viewingConversion({ ...first, asOf });
  assert.equal(r1.display, '4/10 = 40%');
  assert.equal(r1.waivedApplications, 2); assert.equal(r1.immatureViewings, 1); assert.equal(r1.linkedOutsideWindow, 1);

  // Replay: every applicant submits the same application again; the build returns the existing one (no new rows).
  setClock(Date.parse('2027-01-14T12:00:00Z'));
  for (const [c, body] of clients) {
    await c.post('/api/auth/signin', { email: c.email, password: 'fictional-pass-2026' }); // sessions lapse as the clock moves
    assert.equal((await apply(c, body)).existing, true);
  }
  const second = extract();
  assert.equal(second.applications.length, 8, 'replayed submissions created no new applications');
  const r2 = viewingConversion({ viewings: [...second.viewings, ...second.viewings], applications: [...second.applications, ...second.applications], asOf });
  assert.equal(r2.display, '4/10 = 40%', 'replayed rows collapse by ID');

  // The build's own funnel (staff overview, L30) has no viewing stage and suppresses each cell under 10.
  const f = env.app.deps.lettings.metrics();
  assert.ok(!('viewings' in f) && !('attended' in f), 'no attended-viewing count in the built funnel');
  console.log('# built funnel (aggregate):', JSON.stringify(f));
  setClock(NOON);
});
