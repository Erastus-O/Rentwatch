import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { T0, addDays } from '../src/shared/domain.js';

let env, o, tn, live;
before(async () => {
  env = await start(); o = await env.client().owner(); tn = await env.client().tenant();
  live = (await o.get('/api/state')).data.listings.find(l => l.status === 'live');
});
after(() => env.close());
const pub = (path, body) => fetch(env.base + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: body ? JSON.stringify(body) : undefined })
  .then(async r => ({ status: r.status, data: await r.json().catch(() => ({})) }));
const day = addDays(T0(), 20);
const mine = async () => (await o.get('/api/state')).data.listings.find(l => l.id === live.id);
const mails = to => env.app.deps.db.all(`SELECT id FROM outbox WHERE recipient = ? ORDER BY created_at, rowid`, to).map(r => env.app.deps.outbox.read(r.id));

test('the landlord opens viewing times; they split into slots; overlaps and bad times are refused', async () => {
  const add = b => o.post(`/api/listings/${live.id}/availability`, b);
  assert.equal((await add({ date: addDays(T0(), -1), from: '10:00', to: '11:00', slot: 20 })).status, 400, 'not in the past');
  assert.equal((await add({ date: day, from: '10:00', to: '10:10', slot: 20 })).status, 400, 'shorter than one viewing');
  assert.equal((await add({ date: day, from: '06:00', to: '08:00', slot: 30 })).status, 400, 'from 07:00');
  const ok = await add({ date: day, from: '10:00', to: '11:00', slot: 20, weeks: 2 });
  assert.equal(ok.status, 200, JSON.stringify(ok.data)); assert.equal(ok.data.added, 2); assert.equal(ok.data.slots, 6);
  assert.equal((await add({ date: day, from: '10:30', to: '12:00', slot: 30 })).status, 409, 'overlap');
  const slots = (await pub(`/api/public/homes/${live.id}/slots`)).data.slots.filter(x => x.start.startsWith(day));
  assert.equal(slots.length, 3);
  assert.equal(slots[0].start, `${day}T10:00`); assert.equal(slots[0].mins, 20);
});

test('a renter books a slot from the website; it is taken; both sides are told; one booking each', async () => {
  const b = { name: 'Ama Owusu', email: 'ama@example.com', phone: '07700 900111', note: 'Coming with my partner.', start: `${day}T10:20`, consent: true };
  assert.equal((await pub(`/api/public/homes/${live.id}/bookings`, { ...b, consent: false })).status, 400);
  assert.equal((await pub(`/api/public/homes/${live.id}/bookings`, { ...b, start: `${day}T10:05` })).status, 400, 'only the times shown');
  const r = await pub(`/api/public/homes/${live.id}/bookings`, b);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await pub(`/api/public/homes/${live.id}/bookings`, { ...b, email: 'other@example.com' })).status, 409, 'that slot is taken');
  assert.equal((await pub(`/api/public/homes/${live.id}/bookings`, { ...b, start: `${day}T10:40` })).status, 409, 'one upcoming viewing per person');
  assert.ok(!(await pub(`/api/public/homes/${live.id}/slots`)).data.slots.some(s => s.start === `${day}T10:20`));
  assert.match(mails('ama@example.com')[0].subject, /Viewing booked/);
  const l = await mine();
  const bk = l.bookings.filter(x => x.email === 'ama@example.com'); assert.equal(bk.length, 1); assert.equal(bk[0].source, 'website'); assert.equal(bk[0].status, 'booked');
  // The landlord can't remove times that have a booking, can't mark it attended before it happens, and can cancel it.
  const block = l.availability.find(x => x.date === day);
  assert.equal((await o.post(`/api/listings/${live.id}/availability/${block.id}/remove`)).status, 409);
  assert.equal((await o.put(`/api/viewings/${bk[0].id}`, { status: 'attended' })).status, 409);
  assert.equal((await o.put(`/api/viewings/${bk[0].id}`, { status: 'cancelled', reason: 'Sorry, the electrician is in that morning.' })).status, 200);
  assert.match(mails('ama@example.com').at(-1).subject, /Viewing cancelled/);
  assert.equal((await o.post(`/api/listings/${live.id}/availability/${block.id}/remove`)).status, 200);
});

test('a tenant signed in to the app books with their own details', async () => {
  const slots = (await pub(`/api/public/homes/${live.id}/slots`)).data.slots;
  const r = await tn.post(`/api/public/homes/${live.id}/bookings`, { start: slots[0].start, note: 'Weekday mornings suit me.' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const b = (await mine()).bookings.find(x => x.id === r.data.booking.id);
  assert.equal(b.source, 'app'); assert.equal(b.email, 'jordan.ellis@example.com');
  assert.ok((await tn.get('/api/state')).data.market.find(l => l.id === live.id).openViewings >= 1);
});

test('a reply to an enquiry is emailed to the person who asked', async () => {
  const e = (await mine()).enquiries.find(x => x.status !== 'closed');
  const r = await o.put(`/api/enquiries/${e.id}`, { reply: 'Yes, the yard is private and south-facing.' });
  assert.equal(r.status, 200); assert.equal(r.data.emailed, true);
  const m = mails(e.email).at(-1);
  assert.match(m.subject, /^Reply about /); assert.match(m.body, /the yard is private/);
});
