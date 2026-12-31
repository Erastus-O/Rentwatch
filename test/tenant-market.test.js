// The tenant's Marketplace (Founder, 30 Dec 2026): a current tenant sees the live adverts of their own landlord only,
// books a viewing with their account's details, and sees their own viewings. Never another landlord's adverts, never a
// draft, let or withdrawn one; no Lettings application route while Lettings is off.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { heldBack, heldArea } from '../src/shared/release.js';
import { T0, addDays, addMonths } from '../src/shared/domain.js';
import { marketControls, sortListings, filterBeds, slotDays, movingNote, showMarket, longDay, slotLine, tenantPage, TENANT_VIEWS } from '../src/shared/tenant-platform.js';

let env, o, tn, db, org;
before(async () => {
  env = await start(); o = await env.client().owner(); tn = await env.client().tenant(); db = env.app.deps.db;
  org = db.get(`SELECT org_id FROM users WHERE email = 'jordan.ellis@example.com'`).org_id;
});
after(() => env.close());
const rows = () => db.all('SELECT id, org_id, status FROM listings');
const other = () => rows().find(r => r.org_id !== org && r.status === 'live');

test('the tenant sees only their own landlord’s live adverts, without anything private', async () => {
  const r = await tn.get('/api/tenant/market');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.landlord, 'Patel Homes, Leeds');
  const ownLive = rows().filter(x => x.org_id === org && x.status === 'live').map(x => x.id).sort();
  assert.ok(ownLive.length >= 1);
  assert.deepEqual(r.data.listings.map(l => l.id).sort(), ownLive, 'exactly the landlord’s live adverts');
  const others = new Set(rows().filter(x => x.org_id !== org).map(x => x.id));
  assert.ok(others.size > 0 && r.data.listings.every(l => !others.has(l.id)), 'never another landlord’s');
  for (const l of r.data.listings) {
    assert.equal(l.status, 'live');
    assert.equal(l.tenancyId, undefined); assert.equal(l.availability, undefined); assert.equal(l.enquiries, undefined); assert.equal(l.bookings, undefined);
    assert.equal(l.landlord, 'Patel Homes, Leeds');
    for (const k of ['apply', 'canApply', 'application']) assert.equal(l[k], undefined, 'nothing about applying');
  }
  // Seeded viewings belong to other people: none of them is the tenant's.
  assert.deepEqual(r.data.viewings, []);
});

test('another landlord’s advert, a draft and a let advert: 404 for slots and booking', async () => {
  const foreign = other(), draft = rows().find(x => x.org_id === org && x.status === 'draft'), let_ = rows().find(x => x.org_id === org && x.status === 'let');
  for (const x of [foreign, draft, let_]) {
    assert.equal((await tn.get(`/api/tenant/market/${x.id}/slots`)).status, 404, x.status);
    assert.equal((await tn.post(`/api/tenant/market/${x.id}/viewings`, { start: `${addDays(T0(), 3)}T10:00` })).status, 404, x.status);
  }
  // The other landlord's advert has real free times on the website, but not through the tenant's Marketplace.
  assert.ok((await env.client().get(`/api/public/homes/${foreign.id}/slots`)).data.slots.length > 0);
  assert.equal((await tn.get('/api/tenant/market/nope/slots')).status, 404);
});

test('only a signed-in tenant has a Marketplace', async () => {
  assert.equal((await env.client().get('/api/tenant/market')).status, 401);
  assert.equal((await o.get('/api/tenant/market')).status, 404, 'a landlord gets 404');
  const live = rows().find(x => x.org_id === org && x.status === 'live');
  assert.equal((await o.get(`/api/tenant/market/${live.id}/slots`)).status, 404);
});

test('the tenant books a viewing with their account’s details; it shows, and a second one is refused', async () => {
  const live = (await tn.get('/api/tenant/market')).data.listings[0];
  const slots = (await tn.get(`/api/tenant/market/${live.id}/slots`)).data.slots;
  assert.ok(slots.length > 1, 'the landlord’s real free times');
  const r = await tn.post(`/api/tenant/market/${live.id}/viewings`, { start: slots[0].start, phone: '07700 900123', note: 'After work suits me.', name: 'Someone Else', email: 'else@example.com' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const b = db.get('SELECT * FROM viewing_bookings WHERE id = ?', r.data.booking.id);
  assert.equal(b.email, 'jordan.ellis@example.com', 'the account’s email, not one typed in');
  assert.equal(b.name, 'Jordan Ellis'); assert.equal(b.phone, '07700 900123'); assert.equal(b.source, 'app'); assert.ok(b.user_id);
  const m = (await tn.get('/api/tenant/market')).data;
  const seen = m.listings.find(l => l.id === live.id);
  assert.equal(seen.viewing.id, b.id); assert.equal(seen.viewing.start, slots[0].start);
  assert.equal(m.viewings.length, 1); assert.equal(m.viewings[0].listed, true);
  assert.ok(!(await tn.get(`/api/tenant/market/${live.id}/slots`)).data.slots.some(s => s.start === slots[0].start), 'the time is taken');
  const again = await tn.post(`/api/tenant/market/${live.id}/viewings`, { start: slots[1].start });
  assert.equal(again.status, 409); assert.match(again.data.error, /already have a viewing/);
  // The landlord sees it on their Bookings page.
  assert.ok((await o.get('/api/bookings')).data.bookings.some(x => x.id === b.id && x.email === 'jordan.ellis@example.com'));
});

test('the tenant cancels their own viewing: the time is freed, the landlord is told and it is logged (31 Dec 2026)', async () => {
  const m = (await tn.get('/api/tenant/market')).data;
  const v = m.viewings[0]; assert.ok(v, 'the viewing booked in the test before');
  // Nobody else can cancel it: the landlord through this route, or an unknown id.
  assert.equal((await o.post(`/api/tenant/viewings/${v.id}/cancel`, {})).status, 404);
  assert.equal((await tn.post('/api/tenant/viewings/nope/cancel', {})).status, 404);
  const r = await tn.post(`/api/tenant/viewings/${v.id}/cancel`, { reason: 'Found somewhere else.' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const b = db.get('SELECT * FROM viewing_bookings WHERE id = ?', v.id);
  assert.equal(b.status, 'cancelled'); assert.match(b.cancel_reason, /renter: Found somewhere else/);
  assert.ok((await tn.get(`/api/tenant/market/${v.listingId}/slots`)).data.slots.some(s => s.start === v.start), 'the time is free again');
  assert.equal((await tn.get('/api/tenant/market')).data.viewings.length, 0);
  assert.ok(db.get(`SELECT id FROM outbox WHERE dedupe_key = ?`, 'viewing-tenant-cancel:' + v.id), 'the landlord is told');
  assert.ok(db.get(`SELECT id FROM audit WHERE text LIKE ?`, '%cancelled by the renter, Jordan Ellis%'), 'in the landlord’s activity log');
  assert.equal((await tn.post(`/api/tenant/viewings/${v.id}/cancel`, {})).status, 409, 'only once');
});

test('a withdrawn advert leaves the Marketplace and its viewing is cancelled', async () => {
  const live = (await tn.get('/api/tenant/market')).data.listings[0];
  assert.equal((await o.post(`/api/listings/${live.id}/status`, { status: 'withdrawn' })).status, 200);
  const m = (await tn.get('/api/tenant/market')).data;
  assert.ok(!m.listings.some(l => l.id === live.id));
  assert.deepEqual(m.viewings, [], 'the cancelled viewing is no longer upcoming');
  assert.equal((await tn.get(`/api/tenant/market/${live.id}/slots`)).status, 404);
});

test('outside demo mode, with Lettings off (production): the Marketplace works and no application route exists', async () => {
  const prod = await start({ demo: false });
  // Not a held-back area: released with batch 1's homes and viewings, whatever production holds back.
  for (const p of ['/api/tenant/market', '/api/tenant/market/x/slots', '/api/tenant/market/x/viewings']) assert.equal(heldArea(p, heldBack('developers,investors,lettings,verification')), null);
  try {
    const t2 = await prod.client().tenant();
    const m = await t2.get('/api/tenant/market');
    assert.equal(m.status, 200); assert.ok(m.data.listings.length >= 1);
    assert.equal((await t2.post('/api/lettings/applications', { listingId: m.data.listings[0].id })).status, 404);
    assert.equal((await t2.get('/api/lettings/state')).status, 404);
    assert.equal((await t2.get('/api/state')).data.lettings, undefined, 'the app shows no Apply link');
  } finally { prod.close(); }
});

test('UI helpers: controls only when they help, newest first, days of times, the moving line', () => {
  const L = (id, published, rent, bedrooms, available) => ({ id, published, rent, bedrooms, available });
  const three = [L('a', 3, 900, 1), L('b', 1, 700, 2), L('c', 2, 800, 2)];
  assert.deepEqual(marketControls([]), { sort: false, beds: false });
  assert.deepEqual(marketControls(three), { sort: false, beds: false }, 'one to three homes: no controls');
  const six = [...three, L('d', 4, 1200, 0, '2027-01-02'), L('e', 5, 650, 4, '2027-01-01'), L('f', 6, 1000, 3)];
  assert.deepEqual(marketControls(six), { sort: true, beds: true });
  assert.deepEqual(marketControls(six.map(l => ({ ...l, bedrooms: 2 }))), { sort: true, beds: false }, 'all the same size: no bedrooms filter');
  assert.deepEqual(sortListings(three).map(l => l.id), ['a', 'c', 'b'], 'newest first by default');
  assert.deepEqual(sortListings(three, 'rent-asc').map(l => l.id), ['b', 'c', 'a']);
  assert.deepEqual(sortListings(six, 'soonest').map(l => l.id).slice(0, 2), ['e', 'd'], 'dated homes first, soonest first');
  assert.deepEqual(filterBeds(six, '3').map(l => l.id).sort(), ['e', 'f'], '3+ beds');
  assert.deepEqual(filterBeds(six, '0').map(l => l.id), ['d']);
  assert.equal(filterBeds(six, '').length, 6);
  const days = slotDays([{ start: '2027-01-06T10:00', mins: 30 }, { start: '2027-01-05T17:30', mins: 30 }, { start: '2027-01-05T17:00', mins: 30 }]);
  assert.deepEqual(days.map(d => [d.date, d.slots.map(s => s.start.slice(11))]), [['2027-01-05', ['17:00', '17:30']], ['2027-01-06', ['10:00']]]);
  assert.equal(longDay('2027-01-05'), 'Tuesday 5 January');
  assert.equal(slotLine('2027-01-05T17:30', 30), 'Tuesday 5 January 2027, 17:30 to 18:00');
  // The moving line: notice on an active tenancy, the end date once arranged, nothing after it ended.
  const today = '2026-12-30', active = { status: 'active' };
  const n = movingNote(active, { available: '2027-01-10' }, today);
  assert.equal(n.end, addMonths(today, 2)); assert.equal(n.early, true); assert.match(n.text, /at least 2 months' notice/); assert.match(n.text, /available from 10 January 2027/);
  assert.equal(movingNote(active, { available: '2027-04-01' }, today).early, false);
  const ending = movingNote({ status: 'active', ending: { status: 'scheduled', end: '2027-03-01' } }, null, today);
  assert.equal(ending.text, 'Your current tenancy ends on 1 March 2027.');
  assert.equal(movingNote({ status: 'returned' }, null, today), null);
  // In the navigation once the tenant has moved in.
  assert.equal(showMarket({ status: 'active' }), true);
  assert.equal(showMarket({ locked: true }), false); assert.equal(showMarket({ setupWaiting: true }), false); assert.equal(showMarket(null), false);
  assert.ok(TENANT_VIEWS.includes('marketplace')); assert.equal(tenantPage('marketplace'), 'marketplace');
});
