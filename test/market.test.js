import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, tenancyByAddress } from './helpers.js';
import { listingProblems, depositCap, holdingCap } from '../src/shared/domain.js';

let env;
before(async () => { env = await start(); });
after(() => env.close());

const GOOD = { title: 'Bright two-bed flat', type: 'flat', area: 'Headingley, Leeds', district: 'LS6', bedrooms: 2, rent: '950', deposit: '1096', holding: '219',
  available: '2027-02-01', epc: 'C', councilTax: 'B', furnished: 'unfurnished', description: 'A bright flat near the park with a modern kitchen and good transport links.' };

test('advert rules: deposit caps, EPC minimum, discriminatory wording and rental bidding', () => {
  assert.equal(depositCap(95000), 109615, "5 weeks' rent");
  assert.equal(holdingCap(95000), 21923, "1 week's rent");
  assert.equal(depositCap(500000), 692304, "6 weeks' rent at £60,000 a year");
  const ok = { ...GOOD, rent: 95000, deposit: 109600, holding: 21900 };
  assert.deepEqual(listingProblems(ok), []);
  assert.match(listingProblems({ ...ok, deposit: 120000 }).join(' '), /deposit is above the legal cap/);
  assert.match(listingProblems({ ...ok, epc: 'F' }).join(' '), /below the legal minimum of E/);
  assert.match(listingProblems({ ...ok, description: ok.description + ' Sorry, no DSS.' }).join(' '), /benefits/);
  assert.match(listingProblems({ ...ok, description: ok.description + ' No children please.' }).join(' '), /families/);
  assert.match(listingProblems({ ...ok, description: ok.description + ' Offers over the asking rent considered.' }).join(' '), /rental bidding/);
});

test('a landlord drafts, publishes, lets and reopens a listing; tenants see only live adverts', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const id = (await o.post('/api/listings', { title: 'Test flat' })).data.id;
  const notReady = await o.post(`/api/listings/${id}/status`, { status: 'live' });
  assert.equal(notReady.status, 400); assert.match(notReady.data.error, /Fix these before the advert goes live/);
  assert.equal((await o.put(`/api/listings/${id}`, GOOD)).status, 200);
  assert.equal((await t.get('/api/state')).data.market.some(l => l.id === id), false, 'a draft is never shown to tenants');
  assert.equal((await o.post(`/api/listings/${id}/status`, { status: 'live' })).status, 200);
  const seen = (await t.get('/api/state')).data.market.find(l => l.id === id);
  assert.ok(seen); assert.equal(seen.landlord, 'Patel Homes, Leeds'); assert.equal(seen.tenancyId, undefined);
  // A live advert cannot be edited into breaking the rules.
  const breaking = await o.put(`/api/listings/${id}`, { deposit: '5000' });
  assert.equal(breaking.status, 400); assert.match(breaking.data.error, /legal cap/);
  // Tenants and other landlords cannot change it.
  assert.equal((await t.put(`/api/listings/${id}`, { title: 'Hacked' })).status, 404);
  assert.equal((await o.post(`/api/listings/${id}/status`, { status: 'let' })).status, 200);
  assert.equal((await t.get('/api/state')).data.market.some(l => l.id === id), false);
  assert.equal((await o.post(`/api/listings/${id}/status`, { status: 'live' })).status, 409, 'a let listing is reopened as a draft first');
  assert.equal((await o.post(`/api/listings/${id}/status`, { status: 'draft' })).status, 200);
});

test('photos must be small images, and drafts\' photos stay private', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const id = (await o.post('/api/listings', GOOD)).data.id;
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  assert.equal((await o.put(`/api/listings/${id}/photo`, { photo: 'data:text/html;base64,PHNjcmlwdD4=' })).status, 400);
  assert.equal((await o.put(`/api/listings/${id}/photo`, { photo: png })).status, 200);
  assert.equal((await o.get(`/api/listings/${id}/photo`)).data.photo, png);
  assert.equal((await t.get(`/api/listings/${id}/photo`)).status, 404, 'draft photo is private');
  await o.post(`/api/listings/${id}/status`, { status: 'live' });
  assert.equal((await t.get(`/api/listings/${id}/photo`)).data.photo, png);
});

test('a listing holds up to 12 photos in order; the first is the cover; tenants see them only once live', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const id = (await o.post('/api/listings', { ...GOOD, title: 'Gallery flat' })).data.id;
  const img = n => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII' + '='.repeat(n % 2 + 1);
  const P = `/api/listings/${id}/photos`;
  assert.equal((await o.post(P, { photo: 'data:image/gif;base64,R0lGOD' })).status, 400, 'only JPEG, PNG or WebP');
  const ids = [];
  for (let n = 0; n < 12; n++) { const r = await o.post(P, { photo: img(n) }); assert.equal(r.status, 200); ids.push(r.data.id); }
  assert.equal((await o.post(P, { photo: img(0) })).status, 409, 'thirteenth photo refused');
  // Make the last one the cover, move it right, then remove one.
  assert.equal((await o.post(`${P}/${ids[11]}/move`, { to: 'cover' })).status, 200);
  assert.equal((await o.get(`/api/listings/${id}/photo`)).data.photo, img(11), 'cover is now the twelfth upload');
  assert.equal((await o.post(`${P}/${ids[11]}/move`, { to: 'right' })).status, 200);
  assert.equal((await o.get(`/api/listings/${id}/photo`)).data.photo, img(0));
  assert.equal((await o.post(`${P}/${ids[3]}/remove`)).status, 200);
  assert.equal((await o.get(`${P}/${ids[3]}`)).status, 404);
  assert.equal((await t.get(`${P}/${ids[0]}`)).status, 404, 'draft photos stay private');
  await o.post(`/api/listings/${id}/status`, { status: 'live' });
  const live = (await t.get('/api/state')).data.market.find(l => l.id === id);
  assert.equal(live.photos.length, 11); assert.equal(live.photos[0], ids[0]); assert.equal(live.photos[1], ids[11]);
  assert.equal((await t.get(`${P}/${live.photos[1]}`)).data.photo, img(11));
  assert.equal((await t.post(P, { photo: img(0) })).status, 404, 'tenants cannot add photos');
  const other = (await t.get('/api/state')).data.market.find(l => l.id !== id);
  assert.equal((await o.get(`/api/listings/${other.id}/photos/${ids[0]}`)).status, 404, 'a photo only opens through its own listing');
});

test('a tenant enquires once; the landlord replies; letting the home closes open enquiries', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const id = (await o.post('/api/listings', GOOD)).data.id;
  await o.post(`/api/listings/${id}/status`, { status: 'live' });
  assert.equal((await t.post(`/api/listings/${id}/enquiries`, { kind: 'viewing', message: 'Could I see the flat please?' })).status, 400, 'a viewing needs preferred times');
  const e = await t.post(`/api/listings/${id}/enquiries`, { kind: 'viewing', message: 'Could I see the flat please?', preferred: 'Saturday morning' });
  assert.equal(e.status, 200);
  assert.equal((await t.post(`/api/listings/${id}/enquiries`, { message: 'Hello again, any news?' })).status, 409, 'one open enquiry per home');
  const mine = (await o.get('/api/state')).data.listings.find(l => l.id === id).enquiries[0];
  assert.equal(mine.kind, 'viewing'); assert.equal(mine.name, 'Jordan Ellis'); assert.equal(mine.status, 'new');
  assert.equal((await o.put(`/api/enquiries/${mine.id}`, { reply: 'Happy to, but would you pay more than the rent?' })).status, 400, 'no rental bidding in replies');
  assert.equal((await o.put(`/api/enquiries/${mine.id}`, { reply: 'Saturday at 10am works. See you there.' })).status, 200);
  assert.equal((await t.get('/api/state')).data.enquiries.find(x => x.id === mine.id).reply, 'Saturday at 10am works. See you there.');
  assert.equal((await t.put(`/api/enquiries/${mine.id}`, { reply: 'x' })).status, 404, 'tenants cannot reply as the landlord');
  await o.post(`/api/listings/${id}/status`, { status: 'let' });
  assert.equal((await t.get('/api/state')).data.enquiries.find(x => x.id === mine.id).status, 'closed');
});

test('inventories: book, confirm, move, complete, tenant comments; tenants never see private notes', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const hg = await tenancyByAddress(o, '12 Hawthorn');
  assert.equal(hg.inventories[0].status, 'completed');
  // A second check-in is refused while one is on record.
  const OR = `/api/tenancies/${hg.id}/inventories/order`;
  assert.equal((await o.post(`/api/tenancies/${hg.id}/inventories`, { type: 'checkout', date: '2027-01-10', time: '10:00', conductor: 'self' })).status, 404, 'landlords cannot carry out inventories themselves');
  assert.equal((await o.post(OR, { type: 'checkin', date: '2027-01-10', time: '10:00', method: 'card' })).status, 409);
  assert.equal((await o.post(OR, { type: 'checkout', date: '2026-12-01', time: '10:00', method: 'card' })).status, 400, 'no past dates');
  assert.equal((await o.post(OR, { type: 'checkout', date: '2027-01-10', time: '22:00', method: 'card' })).status, 400, 'sensible hours only');
  const b = await o.post(OR, { type: 'checkout', date: '2027-01-10', time: '10:00', method: 'card', conductor: 'self', clerkName: 'Me', notes: 'Private: check the boiler cupboard.' });
  assert.equal(b.status, 200);
  const iid = b.data.result.id;
  let tv = (await t.get('/api/state')).data.tenancy.inventories.find(i => i.id === iid);
  assert.equal(tv.notes, undefined); assert.equal(tv.clerk.contact, undefined); assert.equal(tv.clerk.name, 'Dana Okafor', 'always a RentWatch clerk, whatever is sent');
  assert.equal((await tenancyByAddress(o, '12 Hawthorn')).inventories.find(i => i.id === iid).conductor, 'clerk');
  assert.equal((await t.post(`/api/tenancies/${hg.id}/tenant/inventories/${iid}/attendance`, { answer: 'change' })).status, 400, 'a change request needs times');
  assert.equal((await t.post(`/api/tenancies/${hg.id}/tenant/inventories/${iid}/attendance`, { answer: 'change', note: 'Any afternoon that week' })).status, 200);
  assert.equal((await o.put(`/api/tenancies/${hg.id}/inventories/${iid}`, { date: '2027-01-12', time: '14:00' })).status, 404, 'once set, the date is the date');
  let ov = (await tenancyByAddress(o, '12 Hawthorn')).inventories.find(i => i.id === iid);
  assert.equal(ov.date, '2027-01-10'); assert.equal(ov.attendance.answer, 'change');
  assert.equal((await t.post(`/api/tenancies/${hg.id}/tenant/inventories/${iid}/response`, { answer: 'agreed' })).status, 409, 'no response before the report');
  assert.equal((await o.post(`/api/tenancies/${hg.id}/inventories/${iid}/complete`, { completed: '2026-12-18', reportRef: 'INV-HG12-OUT', summary: 'Clean, but carpet stain in bedroom two.' })).status, 400, 'a check-out records differences');
  assert.equal((await o.post(`/api/tenancies/${hg.id}/inventories/${iid}/complete`, { completed: '2026-12-18', reportRef: 'INV-HG12-OUT', summary: 'Clean, but carpet stain in bedroom two.', differences: 'Carpet stain in bedroom two, not in the check-in report.', keys: '4' })).status, 200);
  assert.equal((await t.post(`/api/tenancies/${hg.id}/tenant/inventories/${iid}/response`, { answer: 'comments', text: 'The stain was there when I moved in; see photo 31 of the check-in.' })).status, 200);
  assert.equal((await t.post(`/api/tenancies/${hg.id}/tenant/inventories/${iid}/response`, { answer: 'agreed' })).status, 409, 'one response only');
  tv = (await t.get('/api/state')).data.tenancy;
  assert.ok(tv.audit.some(a => /Tenant commented on the check-out inventory report/.test(a.text)), 'the comment is on the shared record');
  // Tenants cannot book inventories.
  assert.equal((await t.post(OR, { type: 'checkout', date: '2027-02-01', time: '10:00', method: 'card' })).status, 404);
});

test('mid-tenancy checks: active tenancies only, 24 hours notice, one booking at a time, repeatable', async () => {
  const o = await env.client().owner();
  const { addDays, T0 } = await import('../src/shared/domain.js');
  const ch = await tenancyByAddress(o, '5 Chapel'), draft = await tenancyByAddress(o, '21 Otley');
  const I = t => `/api/tenancies/${t.id}/inventories`;
  const book = (t, date, extra = {}) => o.post(I(t) + '/order', { type: 'midterm', date, time: '10:00', method: 'card', tenantInvited: false, ...extra });
  assert.equal((await book(draft, addDays(T0(), 3))).status, 400, 'not before the tenancy starts');
  assert.equal((await book(ch, T0())).status, 400, 'not today: the tenant needs 24 hours notice');
  const r = await book(ch, addDays(T0(), 1));
  assert.equal(r.status, 200);
  const inv = (await tenancyByAddress(o, '5 Chapel')).inventories.find(i => i.id === r.data.result.id);
  assert.equal(inv.tenantInvited, true, 'the tenant is always told: that is the notice');
  assert.equal((await book(ch, addDays(T0(), 5))).status, 409, 'one mid-tenancy check booked at a time');
  assert.equal((await o.post(`${I(ch)}/${inv.id}/complete`, { completed: T0(), reportRef: 'MID-1', summary: 'Clean and tidy; small leak under the kitchen sink.', differences: 'Leak under sink: plumber booked.' })).status, 200);
  assert.equal((await book(ch, addDays(T0(), 90))).status, 200, 'another one can be booked after the last is done');
});

test('paid inventory bookings: the server sets the price, refunds before the day, keeps the fee on the day, and tenants never see it', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const { addDays, T0, INV_PRICES } = await import('../src/shared/domain.js');
  const fl = await tenancyByAddress(o, 'Flat 2, 88'), hg = (await t.get('/api/state')).data.tenancy;
  const O = x => `/api/tenancies/${x.id}/inventories/order`;
  assert.equal((await o.post(O(fl), { type: 'midterm', date: addDays(T0(), 2), time: '10:00', method: 'cash', amount: 1 })).status, 400, 'only card or bank');
  const r = await o.post(O(fl), { type: 'midterm', date: addDays(T0(), 2), time: '10:00', method: 'card', amount: 1 });
  assert.equal(r.status, 200); assert.equal(r.data.result.amount, INV_PRICES.midterm, 'the browser cannot set the price');
  let inv = (await tenancyByAddress(o, 'Flat 2, 88')).inventories.find(i => i.id === r.data.result.id);
  assert.equal(inv.order.status, 'paid'); assert.equal(inv.conductor, 'clerk');
  assert.equal((await o.post(`/api/tenancies/${fl.id}/inventories/${inv.id}/cancel`, {})).status, 200);
  inv = (await tenancyByAddress(o, 'Flat 2, 88')).inventories.find(i => i.id === inv.id);
  assert.equal(inv.order.status, 'refunded', 'cancelled before the day: refunded');
  // Booked for today (a check-out can be), then cancelled on the day: the fee is kept.
  const r2 = await o.post(O(fl), { type: 'checkout', date: T0(), time: '16:00', method: 'bank' });
  assert.equal(r2.status, 200);
  await o.post(`/api/tenancies/${fl.id}/inventories/${r2.data.result.id}/cancel`, {});
  assert.equal((await tenancyByAddress(o, 'Flat 2, 88')).inventories.find(i => i.id === r2.data.result.id).order.status, 'kept');
  assert.equal((await t.post(O(hg), { type: 'midterm', date: addDays(T0(), 2), time: '10:00', method: 'card' })).status, 404, 'tenants cannot order');
  const r3 = await o.post(O(hg), { type: 'midterm', date: addDays(T0(), 3), time: '10:00', method: 'card' });
  assert.equal(r3.status, 200);
  const seen = (await t.get('/api/state')).data.tenancy.inventories.find(i => i.id === r3.data.result.id);
  assert.ok(seen && seen.order === undefined, 'the tenant sees the visit but not what the landlord paid');
});

test('the public website lists live adverts only, without anything private, and needs no sign-in', async () => {
  const env = await start();
  try {
    const r = await fetch(env.base + '/api/public/homes', { headers: { 'X-RentWatch': '1' } });
    assert.equal(r.status, 200);
    const { homes } = await r.json();
    const all = env.app.deps.db.all('SELECT id, status FROM listings');
    assert.deepEqual(homes.map(h => h.id).sort(), all.filter(l => l.status === 'live').map(l => l.id).sort(), 'every landlord\'s live adverts, and only those');
    assert.ok(all.some(l => l.status !== 'live'), 'the demo has adverts that are not live');
    assert.ok(homes.length > 0 && homes.every(h => h.rent > 0 && h.title));
    const raw = JSON.stringify(homes);
    assert.ok(!/tenancyId|enquiries|"email"|"phone"/.test(raw), 'nothing private');
  } finally { env.close(); }
});

test('adverts say what the home offers: parking, Wi-Fi and the rest, checked by the server', async () => {
  const env = await start();
  try {
    const o = await env.client().owner();
    const draft = (await o.get('/api/state')).data.listings.find(l => l.status === 'draft');
    assert.equal((await o.put(`/api/listings/${draft.id}`, { amenities: { parking: 'helipad' } })).status, 400);
    const ok = await o.put(`/api/listings/${draft.id}`, { amenities: { parking: 'garage', wifi: 'included', extras: ['lift', 'jacuzzi'] } });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    const l = (await o.get('/api/state')).data.listings.find(x => x.id === draft.id);
    assert.equal(l.amenities.parking, 'garage'); assert.deepEqual(l.amenities.extras, ['lift'], 'unknown extras are dropped');
    const { homes } = await (await fetch(env.base + '/api/public/homes', { headers: { 'X-RentWatch': '1' } })).json();
    assert.ok(homes.every(h => h.amenities && h.amenities.parking), 'the website shows parking for every live advert');
  } finally { env.close(); }
});

test('in the tenant app, tenants only see and contact homes advertised by their own landlord', async () => {
  const tn = await env.client().tenant();
  const st = (await tn.get('/api/state')).data;
  const db = env.app.deps.db;
  const own = db.get('SELECT org_id FROM tenancies WHERE id = ?', st.tenancy.id).org_id;
  assert.ok(st.market.length > 0, 'their landlord has live adverts');
  assert.ok(st.market.every(l => db.get('SELECT org_id FROM listings WHERE id = ?', l.id).org_id === own), 'only their own landlord');
  const other = db.get(`SELECT id FROM listings WHERE status = 'live' AND org_id != ?`, own);
  assert.ok(other, 'other landlords do advertise');
  assert.equal((await tn.post(`/api/listings/${other.id}/enquiries`, { kind: 'enquiry', message: 'Is this still available please?' })).status, 404);
});
