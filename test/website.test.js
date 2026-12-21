import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { resolveLocation, suggest, searchHomes, encodeSearch, decodeSearch, describeSearch, miles, weekly, EMPTY_SEARCH } from '../src/shared/homesearch.js';
import { checkPartner } from '../src/shared/partners.js';

let env, homes;
before(async () => {
  env = await start();
  homes = (await (await fetch(env.base + '/api/public/homes', { headers: { 'X-RentWatch': '1' } })).json()).homes;
});
after(() => env.close());
const post = (path, body) => fetch(env.base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: JSON.stringify(body) })
  .then(async r => ({ status: r.status, data: await r.json().catch(() => ({})) }));
const S = s => searchHomes(homes, { ...EMPTY_SEARCH, ...s }).homes;

test('rent a space: a location is a town, a postcode district or words in the advert', () => {
  assert.equal(resolveLocation('leeds').kind, 'place');
  assert.deepEqual(resolveLocation('LS6 2AB').name, 'LS6', 'a full postcode searches its district');
  assert.equal(resolveLocation('Kirkstall').kind, 'text');
  assert.equal(resolveLocation(''), null);
  assert.ok(suggest('peterb').some(x => x.value === 'Peterborough'));
  assert.ok(suggest('LS1').every(x => x.value.startsWith('LS1')));
  const d = miles(resolveLocation('Leeds').centre, resolveLocation('York').centre);
  assert.ok(d > 18 && d < 28, `Leeds to York is about 22 miles, got ${d}`);
  assert.equal(weekly(82500), 19038, '£825 a month is £190.38 a week');
});

test('rent a space: radius, bedrooms, rent, type and more filters narrow the adverts', () => {
  const all = S({});
  assert.equal(all.length, homes.length);
  const pb = S({ loc: 'Peterborough' });
  assert.ok(pb.length >= 3 && pb.every(h => /Peterborough/.test(h.area)));
  assert.ok(S({ loc: 'Leeds' }).every(h => /Leeds/.test(h.area)));
  assert.equal(S({ loc: 'Leeds', r: 40 }).some(h => /York/.test(h.area)), true, 'York is within 40 miles of Leeds');
  assert.equal(S({ loc: 'Leeds', r: 15 }).some(h => /York/.test(h.area)), false);
  const pe1 = S({ loc: 'PE1' });
  assert.ok(pe1.length && pe1.every(h => h.district === 'PE1'));
  // A neighbourhood with no point of its own is centred on the adverts that name it.
  assert.ok(S({ loc: 'Kirkstall', r: 3 }).length > S({ loc: 'Kirkstall' }).length);
  assert.ok(S({ bmin: '2' }).every(h => h.bedrooms >= 2 && h.type !== 'studio'));
  assert.ok(S({ bmin: '0', bmax: '0' }).every(h => h.type === 'studio' || h.bedrooms === 0));
  assert.ok(S({ pmin: '80000', pmax: '100000' }).every(h => h.rent >= 80000 && h.rent <= 100000));
  assert.ok(S({ type: 'house' }).every(h => h.type === 'house'));
  assert.ok(S({ must: ['bills'] }).every(h => h.bills));
  assert.ok(S({ must: ['stepfree'] }).length >= 1);
  assert.ok(S({ must: ['parking'] }).every(h => !['none', 'onstreet', undefined].includes(h.amenities.parking)));
  const cheap = S({ sort: 'price-asc' });
  assert.ok(cheap.every((h, i) => !i || cheap[i - 1].rent <= h.rent));
  const near = S({ loc: 'Leeds', r: 40, sort: 'nearest' });
  assert.ok(near.every((h, i) => !i || near[i - 1].miles <= h.miles));
});

test('rent a space: a search round-trips through the address and reads well when saved', () => {
  const s = { ...EMPTY_SEARCH, loc: 'Leeds', r: 3, bmin: '2', pmax: '100000', must: ['parking', 'wifi'] };
  assert.deepEqual(decodeSearch(encodeSearch(s)), s);
  assert.equal(encodeSearch(EMPTY_SEARCH), '');
  assert.deepEqual(decodeSearch('must=parking,hottub').must, ['parking']);
  assert.equal(describeSearch(s), 'Leeds + 3 mi · 2+ beds · up to £1,000 · 2 more filters');
});

test('the website sends an enquiry or viewing request to the landlord, without an account', async () => {
  const h = homes[0];
  const good = { kind: 'viewing', name: 'Sam Lee', email: 'sam@example.com', message: 'I would love to see the flat this week.', preferred: 'Thursday after 6pm', consent: true };
  assert.equal((await post(`/api/public/homes/${h.id}/enquiries`, { ...good, consent: false })).status, 400);
  assert.equal((await post(`/api/public/homes/${h.id}/enquiries`, { ...good, preferred: '' })).status, 400);
  assert.equal((await post(`/api/public/homes/${h.id}/enquiries`, { ...good, email: 'nope' })).status, 400);
  assert.equal((await post(`/api/public/homes/${h.id}/enquiries`, good)).status, 200);
  assert.equal((await post(`/api/public/homes/${h.id}/enquiries`, good)).status, 200, 'a repeat gets the same answer');
  const rows = env.app.deps.db.all('SELECT * FROM enquiries WHERE listing_id = ? AND email = ?', h.id, 'sam@example.com');
  assert.equal(rows.length, 1, 'but only one enquiry');
  assert.equal(rows[0].kind, 'viewing');
  const draft = env.app.deps.db.get(`SELECT id FROM listings WHERE status = 'draft'`);
  assert.equal((await post(`/api/public/homes/${draft.id}/enquiries`, good)).status, 400, 'only live adverts');
});

test('inventory companies apply to join the clerk panel from the website', async () => {
  const good = { company: 'Ouse Inventories Ltd', contact: 'Ada Okoro', email: 'ada@ouse.example', areas: 'YO10, yo1, LS', services: ['checkin', 'checkout', 'nonsense'], size: '2-5', body: 'aiic', insured: true, consent: true };
  assert.deepEqual(checkPartner(good).value.areas, ['YO10', 'YO1', 'LS']);
  assert.deepEqual(checkPartner(good).value.services, ['checkin', 'checkout']);
  assert.deepEqual(checkPartner({ ...good, services: ['repairs'] }).value.services, ['repairs'], 'repairs is a service partners can offer');
  assert.match(checkPartner({ ...good, areas: 'York' }).error, /postcode/);
  assert.match(checkPartner({ ...good, insured: false }).error, /insurance/);
  assert.match(checkPartner({ ...good, services: [] }).error, /service/);
  assert.equal((await post('/api/public/partners', { ...good, consent: false })).status, 400);
  assert.equal((await post('/api/public/partners', good)).status, 200);
  assert.equal((await post('/api/public/partners', good)).status, 200, 'a repeat gets the same answer');
  const rows = env.app.deps.db.all('SELECT * FROM partner_applications WHERE email = ?', 'ada@ouse.example');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'new');
  assert.deepEqual(JSON.parse(rows[0].doc).areas, ['YO10', 'YO1', 'LS']);
});
