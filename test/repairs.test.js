import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, tenancyByAddress } from './helpers.js';
import { T0, addDays, REPAIR_PRICES } from '../src/shared/domain.js';

let env, o, tn, t;
before(async () => {
  env = await start();
  o = await env.client().owner(); tn = await env.client().tenant();
  t = await tenancyByAddress(o, '12 Hawthorn');
});
after(() => env.close());
const tomorrow = () => addDays(T0(), 1);
const BOOK = { cat: 'plumbing', urgency: 'standard', problem: 'The kitchen tap drips constantly and the cupboard below is damp.', window: 'am', access: 'tenant', method: 'card' };
const mine = async id => (await o.get('/api/state')).data.tenancies.find(x => x.id === t.id).repairs.find(r => r.id === id);

test('a repair is booked with a RentWatch tradesperson and paid for; the tenant is told, without the costs', async () => {
  assert.equal((await o.post(`/api/tenancies/${t.id}/repairs`, { ...BOOK, date: T0() })).status, 400, "a standard visit needs 24 hours' notice");
  assert.equal((await o.post(`/api/tenancies/${t.id}/repairs`, { ...BOOK, urgency: 'urgent', date: addDays(T0(), 3) })).status, 400, 'urgent is today or tomorrow');
  assert.equal((await o.post(`/api/tenancies/${t.id}/repairs`, { ...BOOK, problem: 'Leak', date: tomorrow() })).status, 400);
  const r = await o.post(`/api/tenancies/${t.id}/repairs`, { ...BOOK, date: tomorrow(), notes: 'Spare key in the safe' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.result.amount, REPAIR_PRICES.standard);
  assert.match(r.data.result.ref, /^REP-/);
  const rep = await mine(r.data.result.id);
  assert.equal(rep.status, 'booked'); assert.equal(rep.order.status, 'paid'); assert.equal(rep.trade.company, 'Whitaker Property Repairs (fictional)');
  const heat = await o.post(`/api/tenancies/${t.id}/repairs`, { ...BOOK, cat: 'heating', urgency: 'urgent', date: T0() });
  assert.equal((await mine(heat.data.result.id)).trade.note, 'Gas Safe registered engineer', 'heating goes to a Gas Safe engineer');
  assert.equal(heat.data.result.amount, REPAIR_PRICES.urgent);

  const tv = (await tn.get('/api/state')).data.tenancy;
  const seen = tv.repairs.find(x => x.id === r.data.result.id);
  assert.ok(seen);
  assert.equal(seen.visit.date, tomorrow());
  assert.ok(!/amount|order|notes|Spare key/.test(JSON.stringify(tv.repairs)), 'the tenant never sees costs or private notes');
  assert.ok(tv.notices.some(n => n.title === 'Repair visit booked'));
  // The tenant confirms access; the landlord sees it.
  assert.equal((await tn.post(`/api/tenancies/${t.id}/tenant/repairs/${seen.id}/attendance`, { answer: 'confirmed' })).status, 200);
  assert.equal((await mine(seen.id)).attendance.answer, 'confirmed');
});

test('a visit ends fixed, or with a quote the landlord approves and pays or declines', async () => {
  const id = (await o.post(`/api/tenancies/${t.id}/repairs`, { ...BOOK, cat: 'damp', date: tomorrow() })).data.result.id;
  const visit = b => o.post(`/api/tenancies/${t.id}/repairs/${id}/visit`, b);
  assert.equal((await visit({ visited: tomorrow(), outcome: 'fixed', work: 'Cleared the extractor fan and treated the wall.' })).status, 400, 'not in the future');
  assert.equal((await visit({ visited: T0(), outcome: 'quote', work: 'The gutter above is blocked and overflowing.', amount: '' })).status, 400, 'a quote needs an amount');
  assert.equal((await visit({ visited: T0(), outcome: 'quote', work: 'The gutter above is blocked and overflowing.', amount: '180' })).status, 200);
  let rep = await mine(id);
  assert.equal(rep.status, 'quoted'); assert.equal(rep.quote.amount, 18000);
  assert.ok(!JSON.stringify((await tn.get('/api/state')).data.tenancy.repairs).includes('18000'), 'the tenant does not see the quote');

  assert.equal((await o.post(`/api/tenancies/${t.id}/repairs/${id}/quote`, { decision: 'approve', date: T0(), window: 'pm', method: 'bank' })).status, 400, "the follow-up needs 24 hours' notice too");
  const ok = await o.post(`/api/tenancies/${t.id}/repairs/${id}/quote`, { decision: 'approve', date: tomorrow(), window: 'pm', method: 'bank' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  rep = await mine(id);
  assert.equal(rep.status, 'approved'); assert.equal(rep.quote.order.status, 'paid');
  assert.equal((await visit({ visited: T0(), outcome: 'quote', work: 'More work again', amount: '50' })).status, 400, 'after approval the next visit must finish it');
  assert.equal((await visit({ visited: T0(), outcome: 'fixed', work: 'Cleared the gutter and treated the damp patch.' })).status, 200);
  rep = await mine(id);
  assert.equal(rep.status, 'completed');
  const tv = (await tn.get('/api/state')).data.tenancy;
  assert.equal(tv.repairs.find(x => x.id === id).work, 'Cleared the gutter and treated the damp patch.');
  assert.ok(tv.notices.some(n => n.title === 'Repair completed'));

  // Declining a quote closes the repair.
  const id2 = (await o.post(`/api/tenancies/${t.id}/repairs`, { ...BOOK, cat: 'doors', date: tomorrow() })).data.result.id;
  await o.post(`/api/tenancies/${t.id}/repairs/${id2}/visit`, { visited: T0(), outcome: 'quote', work: 'The back door frame is rotten and needs replacing.', amount: '420' });
  assert.equal((await o.post(`/api/tenancies/${t.id}/repairs/${id2}/quote`, { decision: 'decline', reason: 'Getting another quote' })).status, 200);
  assert.equal((await mine(id2)).status, 'closed');
});

test('cancelling before the day refunds the call-out fee; the tenant is told', async () => {
  const id = (await o.post(`/api/tenancies/${t.id}/repairs`, { ...BOOK, cat: 'appliance', date: tomorrow() })).data.result.id;
  assert.equal((await o.post(`/api/tenancies/${t.id}/repairs/${id}/cancel`, { reason: 'Fixed it myself' })).status, 200);
  const rep = await mine(id);
  assert.equal(rep.status, 'cancelled'); assert.equal(rep.order.status, 'refunded');
  assert.equal((await o.post(`/api/tenancies/${t.id}/repairs/${id}/cancel`, {})).status, 409);
  assert.ok((await tn.get('/api/state')).data.tenancy.notices.some(n => n.title === 'Repair visit cancelled'));
  assert.ok(!(await tn.get('/api/state')).data.tenancy.repairs.some(x => x.id === id), 'cancelled repairs drop off the tenant view');
});

test('a tenant reports a repair; the landlord books it from the report, or replies and closes it', async () => {
  const tid = t.id;
  assert.equal((await tn.post(`/api/tenancies/${tid}/tenant/repairs`, { cat: 'plumbing', problem: 'Leak' })).status, 400, 'needs a proper description');
  assert.equal((await o.post(`/api/tenancies/${tid}/tenant/repairs`, { cat: 'plumbing', problem: 'The shower tray leaks into the ceiling below.' })).status, 404, 'only the tenant reports');
  const rep = await tn.post(`/api/tenancies/${tid}/tenant/repairs`, { cat: 'plumbing', problem: 'The shower tray leaks into the ceiling below.', urgent: true, times: 'Weekdays after 4pm' });
  assert.equal(rep.status, 200, JSON.stringify(rep.data));
  const id = rep.data.result.id;
  let r = await mine(id);
  assert.equal(r.status, 'reported'); assert.equal(r.urgency, 'urgent'); assert.equal(r.reported.times, 'Weekdays after 4pm');
  assert.ok(env.app.deps.db.get(`SELECT id FROM outbox WHERE dedupe_key = ?`, 'repreport:' + id), 'the landlord is told');
  assert.equal((await tn.get('/api/state')).data.tenancy.repairs.find(x => x.id === id).status, 'reported');

  // The landlord books it: the same record moves on, so the tenant follows it from report to fix.
  const b = await o.post(`/api/tenancies/${tid}/repairs`, { ...BOOK, reportId: id, problem: 'The shower tray leaks into the ceiling below.', urgency: 'urgent', date: T0() });
  assert.equal(b.status, 200, JSON.stringify(b.data));
  assert.equal(b.data.result.id, id);
  r = await mine(id);
  assert.equal(r.status, 'booked'); assert.ok(r.reported, 'the report is kept');
  assert.equal((await o.get('/api/state')).data.tenancies.find(x => x.id === tid).repairs.filter(x => x.id === id).length, 1, 'no duplicate');
  assert.equal((await o.post(`/api/tenancies/${tid}/repairs`, { ...BOOK, reportId: id, date: tomorrow() })).status, 409, 'a report is booked once');

  // Another report is closed with a reply the tenant sees.
  const id2 = (await tn.post(`/api/tenancies/${tid}/tenant/repairs`, { cat: 'outside', problem: 'A fence panel at the back has blown down.' })).data.result.id;
  assert.equal((await o.post(`/api/tenancies/${tid}/repairs/${id2}/close`, { reply: 'ok' })).status, 400);
  assert.equal((await o.post(`/api/tenancies/${tid}/repairs/${id2}/close`, { reply: 'My builder is fixing all the fences on Saturday morning.' })).status, 200);
  const tv = (await tn.get('/api/state')).data.tenancy;
  assert.equal(tv.repairs.find(x => x.id === id2).reply.text, 'My builder is fixing all the fences on Saturday morning.');
  assert.ok(tv.notices.some(n => n.title === 'Reply about your repair'));
});

test('a tenant adds photos to a repair they reported; only images, up to six; the landlord and that tenant can see them', async () => {
  const PNG = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]).toString('base64');
  const PDF = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4 test').toString('base64');
  const id = (await tn.post(`/api/tenancies/${t.id}/tenant/repairs`, { cat: 'damp', problem: 'Mould on the bedroom wall behind the wardrobe.' })).data.result.id;
  const add = (data, name = 'wall.png') => tn.post(`/api/tenancies/${t.id}/tenant/repairs/${id}/photos`, { name, data });
  assert.equal((await add(PDF, 'x.pdf')).status, 400, 'photos only');
  const ok = await add(PNG);
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal((await o.post(`/api/tenancies/${t.id}/tenant/repairs/${id}/photos`, { name: 'a.png', data: PNG })).status, 404, 'only the tenant adds them here');
  for (let i = 0; i < 5; i++) assert.equal((await add(PNG, `p${i}.png`)).status, 200);
  assert.equal((await add(PNG, 'seventh.png')).status, 409, 'up to six');

  const kind = 'repairphoto-' + id;
  const landlordDocs = (await o.get('/api/state')).data.tenancies.find(x => x.id === t.id).documents.filter(d => d.kind === kind);
  assert.equal(landlordDocs.length, 6);
  const tenantDocs = (await tn.get('/api/state')).data.tenancy.documents.filter(d => d.kind === kind);
  assert.equal(tenantDocs.length, 6);
  const got = await tn.get(`/api/tenancies/${t.id}/documents/${tenantDocs[0].id}`);
  assert.equal(got.status, 200); assert.equal(got.data.mime, 'image/png');
  assert.ok(env.app.deps.db.get(`SELECT id FROM outbox WHERE dedupe_key = ?`, 'repphoto:' + ok.data.document.id), 'the landlord is told');

  // Once closed, no more photos.
  await o.post(`/api/tenancies/${t.id}/repairs/${id}/close`, { reply: 'Damp specialist booked privately for Monday.' });
  assert.equal((await add(PNG, 'late.png')).status, 409);
});
