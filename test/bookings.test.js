// Landlord Bookings page (Founder, 29 Dec 2026): every viewing across the landlord's adverts, owner only, reschedule and
// cancel with the renter emailed and the landlord's activity log written. All people and addresses are fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { start } from './helpers.js';
import { T0, addDays, londonStamp } from '../src/shared/domain.js';
import { heldBack, heldArea } from '../src/shared/release.js';
import { lettingsMode } from '../src/server/lettings.js';

let env, o, hp, A;
const pub = (path, body) => fetch(env.base + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: body ? JSON.stringify(body) : undefined })
  .then(async r => ({ status: r.status, data: await r.json().catch(() => ({})) }));
const mails = to => env.app.deps.db.all('SELECT id FROM outbox WHERE recipient = ? ORDER BY created_at, rowid', to).map(r => env.app.deps.outbox.read(r.id));
const list = async (c = o) => (await c.get('/api/bookings')).data;
const days = on => Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map(k => [k, on[k] ? { on: true, from: on[k][0], to: on[k][1] } : { on: false }]));
async function otherLandlord() {
  const c = env.client();
  await c.post('/api/auth/signup', { name: 'Other Bookings Landlord', email: 'other.bookings@example.com', password: 'long-password-9', terms: true, privacy: true });
  const si = await c.post('/api/auth/signin', { email: 'other.bookings@example.com', password: 'long-password-9' });
  assert.equal((await c.post('/api/auth/mfa', { pending: si.data.pending, code: si.data.demo.code })).status, 200);
  return c;
}

before(async () => {
  env = await start(); o = await env.client().owner();
  hp = (await o.get('/api/state')).data.listings.find(l => l.status === 'live' && l.bookings.length);
  // A second live advert with no times of its own: it offers the Settings availability (Friday afternoon, 24 hours' notice,
  // and Monday evening).
  const c = await o.post('/api/listings', { title: 'FICTIONAL Bookings flat', type: 'flat', area: 'Headingley, Leeds', district: 'LS6', bedrooms: 1, rent: '800', deposit: '900', available: addDays(T0(), 30), epc: 'C',
    description: 'A FICTIONAL one-bedroom flat used by the bookings tests, close to the shops and buses.' });
  A = c.data.id;
  assert.equal((await o.post(`/api/listings/${A}/status`, { status: 'live' })).status, 200);
  assert.equal((await o.put('/api/settings/viewings', { days: days({ mon: ['17:00', '19:00'], fri: ['13:00', '15:00'] }), length: 30, notice: 24, away: [] })).status, 200);
  const r = await pub(`/api/public/homes/${A}/bookings`, { name: 'Robin Vale', email: 'robin.vale@example.com', phone: '07700 900555', start: '2026-12-21T17:00', consent: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
});
after(() => env.close());

test('the landlord sees every booking across their adverts, with the contact details renters gave, soonest upcoming first', async () => {
  const d = await list();
  assert.ok(Array.isArray(d.bookings) && Array.isArray(d.adverts));
  assert.ok(new Set(d.bookings.map(b => b.listingId)).size >= 2, 'more than one advert');
  const robin = d.bookings.find(b => b.email === 'robin.vale@example.com');
  assert.equal(robin.name, 'Robin Vale'); assert.equal(robin.phone, '07700 900555'); assert.equal(robin.title, 'FICTIONAL Bookings flat'); assert.equal(robin.status, 'booked');
  const priya = d.bookings.find(b => b.email === 'priya.shah@example.com');
  assert.equal(priya.phone, '07700 900654'); assert.equal(priya.listingId, hp.id);
  assert.equal(d.bookings.find(b => b.email === 'd.ojo@example.com').phone, '', 'no phone given: none shown');
  // Upcoming (booked, still to come) first in time order, then the rest, most recent first.
  const now = londonStamp(), up = b => b.status === 'booked' && b.start > now;
  const k = d.bookings.findIndex(b => !up(b));
  assert.ok(k > 0 && d.bookings.slice(k).every(b => !up(b)));
  const ups = d.bookings.slice(0, k).map(b => b.start); assert.deepEqual(ups, [...ups].sort());
  const rest = d.bookings.slice(k).map(b => b.start); assert.deepEqual(rest, [...rest].sort().reverse());
});

test('only the advert\'s landlord: signed out 401, a tenant 404, another landlord sees none of them and can\'t act on them', async () => {
  assert.equal((await pub('/api/bookings')).status, 401);
  const tn = await env.client().tenant();
  assert.equal((await tn.get('/api/bookings')).status, 404);
  const b = (await list()).bookings.find(x => x.email === 'robin.vale@example.com');
  assert.equal((await tn.post(`/api/bookings/${b.id}/cancel`, { reason: 'Not mine to cancel' })).status, 404);
  const other = await otherLandlord();
  const theirs = await other.get('/api/bookings');
  assert.equal(theirs.status, 200); assert.deepEqual(theirs.data.bookings, []);
  assert.ok(!JSON.stringify(theirs.data).includes('robin.vale@example.com'));
  assert.equal((await other.get(`/api/bookings/${b.id}/slots`)).status, 404);
  assert.equal((await other.post(`/api/bookings/${b.id}/reschedule`, { start: '2026-12-21T17:30' })).status, 404);
  assert.equal((await other.post(`/api/bookings/${b.id}/cancel`, { reason: 'Not mine to cancel' })).status, 404);
  assert.equal((await list()).bookings.find(x => x.id === b.id).status, 'booked', 'untouched');
});

test('reschedule to a free slot: the renter is emailed the new time and the activity log records it', async () => {
  const b = (await list()).bookings.find(x => x.email === 'priya.shah@example.com');
  const s = await o.get(`/api/bookings/${b.id}/slots`);
  assert.equal(s.status, 200, JSON.stringify(s.data)); assert.equal(s.data.source, 'listing'); assert.equal(s.data.current, b.start);
  assert.ok(s.data.slots.length > 0 && !s.data.slots.some(x => x.start === b.start));
  const to = s.data.slots[0].start;
  const r = await o.post(`/api/bookings/${b.id}/reschedule`, { start: to });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.booking.start, to);
  const now = (await list()).bookings.find(x => x.id === b.id);
  assert.equal(now.start, to); assert.equal(now.status, 'booked');
  const m = mails('priya.shah@example.com').at(-1);
  assert.match(m.subject, /^Viewing moved/); assert.match(m.body, new RegExp(to.slice(11)));
  const log = (await o.get('/api/activity')).data.entries;
  assert.ok(log.some(e => /Viewing of .* with Priya Shah moved from .* to /.test(e.text)), 'activity log');
  // The old time is free again for renters; the new one is taken.
  const free = (await pub(`/api/public/homes/${hp.id}/slots`)).data.slots.map(x => x.start);
  assert.ok(!free.includes(to));
});

test('reschedule is refused for a taken time, a past or closed booking, the minimum notice and times not offered', async () => {
  const d = await list();
  const marcus = d.bookings.find(x => x.email === 'marcus.lee@example.com'), priya = d.bookings.find(x => x.email === 'priya.shah@example.com');
  const taken = await o.post(`/api/bookings/${marcus.id}/reschedule`, { start: priya.start });
  assert.equal(taken.status, 409); assert.match(taken.data.error, /already booked/);
  assert.equal((await o.post(`/api/bookings/${marcus.id}/reschedule`, { start: marcus.start })).status, 400, 'the same time');
  assert.equal((await o.post(`/api/bookings/${marcus.id}/reschedule`, { start: `${addDays(T0(), 3)}T03:00` })).status, 400, 'not a time shown');
  const attended = d.bookings.find(x => x.email === 'sophie.t@example.com');
  assert.equal((await o.post(`/api/bookings/${attended.id}/reschedule`, { start: priya.start })).status, 409, 'already happened');
  assert.equal((await o.get(`/api/bookings/${attended.id}/slots`)).status, 409);
  // A booking still marked booked whose time has passed can't be moved either.
  env.app.deps.db.run('UPDATE viewing_bookings SET status = ? WHERE id = ?', 'booked', d.bookings.find(x => x.email === 'd.ojo@example.com').id);
  const late = await o.post(`/api/bookings/${d.bookings.find(x => x.email === 'd.ojo@example.com').id}/reschedule`, { start: marcus.start });
  assert.equal(late.status, 409); assert.match(late.data.error, /already happened/);
  // The advert using Settings availability: Friday 18 at 13:30 is inside the 24 hours' notice.
  const robin = d.bookings.find(x => x.email === 'robin.vale@example.com');
  const soon = await o.post(`/api/bookings/${robin.id}/reschedule`, { start: '2026-12-18T13:30' });
  assert.equal(soon.status, 409); assert.match(soon.data.error, /minimum notice/);
  const sl = (await o.get(`/api/bookings/${robin.id}/slots`)).data;
  assert.equal(sl.source, 'default'); assert.ok(!sl.slots.some(x => x.start.startsWith('2026-12-18')), 'nothing inside the notice offered');
  assert.ok(sl.slots.some(x => x.start === '2026-12-21T17:30'));
  // Its own time doesn't block the neighbouring slot it overlaps with (it is the one moving), and the move works.
  const ok = await o.post(`/api/bookings/${robin.id}/reschedule`, { start: '2026-12-21T17:30' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
});

test('two moves to the same free time: only one gets it', async () => {
  const d = await list(), robin = d.bookings.find(x => x.email === 'robin.vale@example.com');
  const r2 = await pub(`/api/public/homes/${A}/bookings`, { name: 'Sam Brook', email: 'sam.brook@example.com', start: '2026-12-21T18:00', consent: true });
  assert.equal(r2.status, 200, JSON.stringify(r2.data));
  const [x, y] = await Promise.all([o.post(`/api/bookings/${robin.id}/reschedule`, { start: '2026-12-21T18:30' }), o.post(`/api/bookings/${r2.data.booking.id}/reschedule`, { start: '2026-12-21T18:30' })]);
  assert.deepEqual([x.status, y.status].sort(), [200, 409]);
});

test('cancel needs a reason, which is emailed to the renter; the log records it; it can\'t be cancelled twice', async () => {
  const b = (await list()).bookings.find(x => x.email === 'marcus.lee@example.com');
  assert.equal((await o.post(`/api/bookings/${b.id}/cancel`, { reason: '' })).status, 400);
  const r = await o.post(`/api/bookings/${b.id}/cancel`, { reason: 'Sorry, the boiler is being replaced that day.' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const m = mails('marcus.lee@example.com').at(-1);
  assert.match(m.subject, /^Viewing cancelled/); assert.match(m.body, /boiler is being replaced/);
  const after = (await list()).bookings.find(x => x.id === b.id);
  assert.equal(after.status, 'cancelled'); assert.match(after.cancelReason, /boiler/);
  assert.ok((await o.get('/api/activity')).data.entries.some(e => /Marcus Lee .* cancelled: Sorry, the boiler/.test(e.text)));
  assert.equal((await o.post(`/api/bookings/${b.id}/cancel`, { reason: 'Again please' })).status, 409);
  assert.equal((await o.post(`/api/bookings/${b.id}/reschedule`, { start: '2026-12-21T17:00' })).status, 409, 'a cancelled booking can\'t be moved');
});

test('the old #lettings address opens Bookings; landlords have no separate Lettings item (source check)', () => {
  const app = readFileSync(new URL('../web/App.jsx', import.meta.url), 'utf8'), nav = readFileSync(new URL('../web/nav.jsx', import.meta.url), 'utf8');
  assert.match(nav, /\['bookings', 'Bookings', 'CalendarDays'\]/);
  assert.doesNotMatch(nav, /\['lettings', 'Lettings'/);
  assert.match(app, /OLD_LETTINGS = \{ view: 'bookings'/);
  assert.equal((app.match(/v === 'lettings'\) \{ setUI\(.*OLD_LETTINGS.*history\.replaceState\(null, '', '#bookings'\)/g) || []).length, 2, 'on load and on hash change');
});

test('Lettings gating is unchanged: production config has no Lettings routes, while Bookings works', async () => {
  const prod = 'developers,investors,lettings';
  assert.equal(lettingsMode({ demo: false, setting: 'applications', holdBack: prod }), 'off');
  assert.equal(heldArea('/api/lettings/state', heldBack(prod)), 'lettings');
  for (const p of ['/api/bookings', '/api/bookings/x/slots', '/api/bookings/x/reschedule', '/api/bookings/x/cancel']) assert.equal(heldArea(p, heldBack(prod)), null, p);
  const off = await start({ lettings: 'off' });
  try {
    const c = await off.client().owner();
    assert.equal((await c.get('/api/lettings/state')).status, 404);
    assert.equal((await c.get('/api/session')).data.lettings, undefined);
    assert.equal((await c.get('/api/state')).data.lettings, undefined);
    const b = await c.get('/api/bookings');
    assert.equal(b.status, 200); assert.ok(b.data.bookings.length >= 4);
  } finally { off.close(); }
});
