// Viewing availability in Settings and bookings generated from it (Founder, 29 Dec 2026). Synthetic data only: the
// FICTIONAL demo landlord, fictional renters, the test clock (Friday 18 December 2026, 12:00 London).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, NOON } from './helpers.js';
import { T0, addDays } from '../src/shared/domain.js';
import { generatedSlots, cleanAvailability, availabilityText, DEFAULT_AVAILABILITY, weekdayOf } from '../src/shared/availability.js';

const AT = '2026-12-18T12:00'; // Friday
const days = on => Object.fromEntries(Object.entries(DEFAULT_AVAILABILITY.days).map(([k, d]) => [k, on[k] ? { on: true, from: on[k][0], to: on[k][1] } : { ...d, on: false }]));
const av = (on, extra = {}) => ({ days: days(on), length: 30, notice: 24, away: [], ...extra });
const free = list => list.filter(s => !s.taken).map(s => s.start);

/* ---------- the rules (shared, no server) ---------- */
test('slots come from the days and windows, split by the viewing length', () => {
  assert.equal(weekdayOf('2026-12-18'), 'fri'); assert.equal(weekdayOf('2026-12-21'), 'mon'); assert.equal(weekdayOf('2026-12-27'), 'sun');
  const s = generatedSlots(av({ mon: ['17:00', '19:00'] }), [], { at: AT, nowMs: NOON, horizon: 7 });
  assert.deepEqual(free(s), ['2026-12-21T17:00', '2026-12-21T17:30', '2026-12-21T18:00', '2026-12-21T18:30']);
  assert.ok(s.every(x => x.mins === 30));
  const s45 = generatedSlots(av({ mon: ['17:00', '19:00'] }, { length: 45 }), [], { at: AT, nowMs: NOON, horizon: 7 });
  assert.deepEqual(free(s45), ['2026-12-21T17:00', '2026-12-21T17:45'], 'a viewing never runs past the window');
  // Four weeks ahead by default: four Mondays.
  assert.equal(new Set(generatedSlots(av({ mon: ['17:00', '17:30'] }), [], { at: AT, nowMs: NOON }).map(x => x.start.slice(0, 10))).size, 4);
  assert.deepEqual(generatedSlots(av({}), [], { at: AT, nowMs: NOON }), [], 'no day switched on: no slots (today\u2019s behaviour)');
});

test('minimum notice, dates away and booked viewings take slots out', () => {
  // Notice: 24 hours from Friday 12:00, so Friday afternoon and Saturday morning are too soon; Saturday 12:00 is not.
  const n = generatedSlots(av({ fri: ['13:00', '15:00'], sat: ['10:00', '13:00'] }), [], { at: AT, nowMs: NOON, horizon: 2 });
  assert.deepEqual(free(n), ['2026-12-19T12:00', '2026-12-19T12:30']);
  assert.ok(n.find(x => x.start === '2026-12-18T13:00').taken, 'too soon is marked taken, so it can be refused with a reason');
  const n0 = generatedSlots(av({ fri: ['13:00', '15:00'] }, { notice: 0 }), [], { at: AT, nowMs: NOON, horizon: 1 });
  assert.equal(free(n0)[0], '2026-12-18T13:00');
  // Away: Monday 21 and Tuesday 22 off, Wednesday on.
  const a = generatedSlots(av({ mon: ['17:00', '18:00'], tue: ['17:00', '18:00'], wed: ['17:00', '18:00'] }, { away: [{ from: '2026-12-21', to: '2026-12-22' }] }), [], { at: AT, nowMs: NOON, horizon: 7 });
  assert.deepEqual(free(a), ['2026-12-23T17:00', '2026-12-23T17:30']);
  // Booked: a 30-minute viewing at 17:15 overlaps both 17:00 and 17:30; a 60-minute one at 18:00 takes 18:00 and 18:30.
  const b = generatedSlots(av({ mon: ['17:00', '19:00'] }), [{ start: '2026-12-21T17:15', mins: 30 }, { start: '2026-12-21T18:00', mins: 60 }], { at: AT, nowMs: NOON, horizon: 7 });
  assert.deepEqual(free(b), []);
  assert.equal(b.length, 4);
});

test('availability is validated', () => {
  const ok = { days: { mon: { on: true, from: '17:00', to: '19:00' }, sat: { on: true, from: '10:00', to: '14:00' } }, length: 30, notice: 24, away: [] };
  const c = cleanAvailability(ok, '2026-12-18');
  assert.equal(c.days.mon.on, true); assert.equal(c.days.tue.on, false); assert.equal(c.length, 30);
  assert.equal(availabilityText(c), 'Mon 17:00 to 19:00; Sat 10:00 to 14:00');
  assert.equal(availabilityText(cleanAvailability({ ...ok, days: Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri'].map(k => [k, { on: true, from: '17:00', to: '19:00' }])) }, '2026-12-18')), 'Mon to Fri 17:00 to 19:00');
  const bad = (patch, re) => assert.throws(() => cleanAvailability({ ...ok, ...patch }, '2026-12-18'), re);
  bad({ length: 20 }, /15, 30, 45 or 60/);
  bad({ notice: 5 }, /minimum notice/);
  bad({ days: { mon: { on: true, from: '19:00', to: '17:00' } } }, /shorter than one 30-minute viewing/);
  bad({ days: { mon: { on: true, from: '17:00', to: '17:20' } } }, /shorter than one/);
  bad({ days: { mon: { on: true, from: '06:00', to: '08:00' } } }, /between 07:00 and 21:00/);
  bad({ days: { mon: { on: true, from: '5pm', to: '7pm' } } }, /hours and minutes/);
  bad({ away: [{ from: '2026-12-24', to: '2026-12-20' }] }, /before its start/);
  bad({ away: [{ from: '2026-02-30', to: '2026-03-01' }] }, /full date/);
  bad({ away: [{ from: '2028-06-01', to: '2028-06-02' }] }, /up to a year ahead/);
  bad({ away: Array.from({ length: 21 }, () => ({ from: '2027-01-02', to: '2027-01-02' })) }, /up to 20/);
  // Past dates away are dropped, not refused; the rest are kept in order.
  assert.deepEqual(cleanAvailability({ ...ok, away: [{ from: '2027-01-10', to: '2027-01-11', note: 'Holiday' }, { from: '2026-12-01', to: '2026-12-02' }] }, '2026-12-18').away, [{ from: '2027-01-10', to: '2027-01-11', note: 'Holiday' }]);
});

/* ---------- through the server ---------- */
let env, o, A, B, hp;
const pub = (path, body) => fetch(env.base + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: body ? JSON.stringify(body) : undefined })
  .then(async r => ({ status: r.status, data: await r.json().catch(() => ({})) }));
const slots = async id => (await pub(`/api/public/homes/${id}/slots`)).data.slots.map(s => s.start);
const book = (id, start, who = 'Robin Vale', email = 'robin.vale@example.com') => pub(`/api/public/homes/${id}/bookings`, { name: who, email, start, consent: true });
const ownerMails = () => env.app.deps.db.all(`SELECT id, kind FROM outbox WHERE recipient = 'demo@rentwatch.example' AND kind = 'owner-viewing'`).length;
async function advert(title) {
  const c = await o.post('/api/listings', { title, type: 'flat', area: 'Headingley, Leeds', district: 'LS6', bedrooms: 1, rent: '800', deposit: '900', available: addDays(T0(), 30), epc: 'C',
    description: 'A FICTIONAL one-bedroom flat used by the availability tests, close to the shops and buses.' });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.equal((await o.post(`/api/listings/${c.data.id}/status`, { status: 'live' })).status, 200);
  return c.data.id;
}
const WEEK = { mon: ['17:00', '19:00'], tue: ['17:00', '19:00'], wed: ['09:30', '11:00'], thu: ['17:00', '19:00'], fri: ['17:00', '19:00'] };
const body = (on = WEEK, extra = {}) => ({ days: days(on), length: 30, notice: 24, away: [], ...extra });

before(async () => {
  env = await start(); o = await env.client().owner();
  hp = (await o.get('/api/state')).data.listings.find(l => l.status === 'live' && l.availability?.length);
  A = await advert('FICTIONAL test flat A'); B = await advert('FICTIONAL test flat B');
});
after(() => env.close());

test('with no availability set, an advert without its own times offers none, as before', async () => {
  assert.deepEqual(await slots(A), []);
  assert.equal((await book(A, '2026-12-21T17:00')).status, 400);
  assert.ok((await slots(hp.id)).length > 0, 'the seeded advert keeps its own times');
  const l = (await o.get('/api/state')).data.listings.find(x => x.id === A);
  assert.equal(l.slotSource, 'none');
  assert.equal((await o.get('/api/state')).data.settings.viewings.days.mon.on, false);
});

test('only the landlord sets availability, and the server validates it', async () => {
  const tn = await env.client().tenant();
  assert.equal((await tn.put('/api/settings/viewings', body())).status, 404);
  assert.equal((await o.put('/api/settings/viewings', body(WEEK, { length: 25 }))).status, 400);
  const r = await o.put('/api/settings/viewings', body({ mon: ['19:00', '17:00'] }));
  assert.equal(r.status, 400); assert.match(r.data.error, /Monday/);
  const ok = await o.put('/api/settings/viewings', body(WEEK, { away: [{ from: '2026-12-22', to: '2026-12-22', note: 'Away' }] }));
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const s = (await o.get('/api/state')).data.settings.viewings;
  assert.equal(s.days.wed.from, '09:30'); assert.equal(s.notice, 24); assert.deepEqual(s.away.map(x => x.from), ['2026-12-22']);
});

test('adverts without their own times offer the generated slots, minus away dates, notice and bookings on any advert', async () => {
  const a = await slots(A);
  assert.equal(a[0], '2026-12-21T17:00', 'Friday 12:00 plus 24 hours notice, weekdays only: Monday evening first');
  assert.ok(!a.some(x => x.startsWith('2026-12-22')), 'Tuesday 22 is a date away');
  // The seeded advert has a viewing booked on Wednesday 23 at 10:00 for 30 minutes: that time isn't offered on other adverts.
  assert.deepEqual(a.filter(x => x.startsWith('2026-12-23')), ['2026-12-23T09:30', '2026-12-23T10:30']);
  assert.ok(a.every(x => x <= addDays(T0(), 28) + 'T23:59'), 'up to four weeks ahead');
  assert.deepEqual(await slots(B), a);
  // The seeded advert keeps its own times (per-advert times override the default).
  const own = await slots(hp.id);
  assert.ok(own.every(x => ['17:', '18:', '10:', '11:'].includes(x.slice(11, 14))) && !own.includes('2026-12-21T17:00'));
  const l = (await o.get('/api/state')).data.listings;
  assert.equal(l.find(x => x.id === A).slotSource, 'default'); assert.equal(l.find(x => x.id === hp.id).slotSource, 'listing');
  assert.ok((await pub('/api/public/homes')).data.homes.find(h => h.id === A).openViewings > 0, 'the website shows the advert as bookable');
});

test('a renter books a generated slot; the landlord is emailed; the time is gone on every advert', async () => {
  const before = ownerMails();
  const r = await book(A, '2026-12-21T17:00');
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.booking.mins, 30);
  assert.equal(ownerMails(), before + 1, 'landlord notified of the new booking');
  const mail = env.app.deps.db.all(`SELECT id FROM outbox WHERE kind = 'owner-viewing' ORDER BY created_at DESC, rowid DESC`).map(x => env.app.deps.outbox.read(x.id))[0];
  assert.match(mail.subject, /Viewing booked: FICTIONAL test flat A/);
  assert.ok(!(await slots(A)).includes('2026-12-21T17:00'));
  assert.ok(!(await slots(B)).includes('2026-12-21T17:00'), 'the landlord can\u2019t be at two viewings at once');
  // Double booking is refused, on the same advert and on another one.
  assert.equal((await book(A, '2026-12-21T17:00', 'Kit Moss', 'kit.moss@example.com')).status, 409);
  assert.equal((await book(B, '2026-12-21T17:00', 'Kit Moss', 'kit.moss@example.com')).status, 409);
  const booked = env.app.deps.db.all(`SELECT listing_id FROM viewing_bookings WHERE start_at = '2026-12-21T17:00' AND status = 'booked'`);
  assert.equal(booked.length, 1);
  // The notification choice is respected.
  const n = (await o.get('/api/state')).data.settings.notifications;
  assert.equal(n.viewing, true);
  assert.equal((await o.put('/api/settings/notifications', { ...n, viewing: false })).status, 200);
  const c = ownerMails();
  assert.equal((await book(B, '2026-12-21T18:00', 'Lee Hart', 'lee.hart@example.com')).status, 200);
  assert.equal(ownerMails(), c, 'no email when the landlord turned it off');
  await o.put('/api/settings/notifications', { ...n, viewing: true });
});

test('two renters racing for the same generated time: exactly one gets it', async () => {
  const at = '2026-12-24T17:30';
  const rs = await Promise.all([book(A, at, 'Ash Ray', 'ash.ray@example.com'), book(B, at, 'Bo Finch', 'bo.finch@example.com'), book(A, at, 'Cy Dale', 'cy.dale@example.com')]);
  assert.deepEqual(rs.map(r => r.status).sort(), [200, 409, 409]);
  assert.equal(env.app.deps.db.all(`SELECT id FROM viewing_bookings WHERE start_at = ? AND status = 'booked'`, at).length, 1);
});

test('a time inside the minimum notice is refused, and a time not offered is refused', async () => {
  await o.put('/api/settings/viewings', body({ ...WEEK, fri: ['13:00', '15:00'] }, { notice: 2 }));
  const r = await book(A, '2026-12-18T13:00', 'Dee Hall', 'dee.hall@example.com');
  assert.equal(r.status, 409); assert.match(r.data.error, /too soon/);
  assert.equal((await book(A, '2026-12-18T14:00', 'Dee Hall', 'dee.hall@example.com')).status, 200, 'two hours from noon is fine');
  assert.equal((await book(A, '2026-12-21T17:10', 'Eli Park', 'eli.park@example.com')).status, 400, 'not one of the times shown');
  await o.put('/api/settings/viewings', body());
});

test('times opened on an advert override the default for that advert; removing them brings the default back', async () => {
  const date = addDays(T0(), 20);
  const add = await o.post(`/api/listings/${B}/availability`, { date, from: '10:00', to: '11:00', slot: 20 });
  assert.equal(add.status, 200, JSON.stringify(add.data));
  assert.deepEqual(await slots(B), [`${date}T10:00`, `${date}T10:20`, `${date}T10:40`]);
  assert.ok((await slots(A)).length > 3, 'other adverts still use the default');
  const l = (await o.get('/api/state')).data.listings.find(x => x.id === B);
  assert.equal(l.slotSource, 'listing');
  assert.equal((await book(B, `${date}T10:20`, 'Fay Moor', 'fay.moor@example.com')).status, 200, 'per-advert slots still book as before');
  // Cancel that booking, remove the times: the default is offered again.
  const bk = (await o.get('/api/state')).data.listings.find(x => x.id === B).bookings.find(b => b.start === `${date}T10:20`);
  assert.equal((await o.put(`/api/viewings/${bk.id}`, { status: 'cancelled' })).status, 200);
  assert.equal((await o.post(`/api/listings/${B}/availability/${l.availability[0].id}/remove`)).status, 200);
  assert.deepEqual(await slots(B), await slots(A));
  assert.equal((await o.get('/api/state')).data.listings.find(x => x.id === B).slotSource, 'default');
});

test('switching every day off returns to the old behaviour', async () => {
  assert.equal((await o.put('/api/settings/viewings', body({}))).status, 200);
  assert.deepEqual(await slots(A), []);
  assert.ok((await slots(hp.id)).length > 0);
});
