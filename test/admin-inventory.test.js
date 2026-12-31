// Inventory & repairs in the admin platform (Founder request, 31 Dec 2026): the inbox of every booking across
// landlords, role scoping, the landlord's contact details behind a prefilled fulfilment purpose (audited), the tenant's
// contact for access behind the purpose prompt and in the tenant's audit log, each action's state change, email and
// audit, the two-person refund that reuses the refunds switch and the Stripe refund call, and Needs attention.
// All data is the FICTIONAL demo seed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { start, setClock, NOON } from './helpers.js';
import { staffByRole, staffClient } from './admin-helpers.js';
import { DEMO } from '../src/server/seed.js';
import { londonTime } from '../src/server/admin/support.js';

const ROLES = ['support', 'rent', 'finance', 'manager', 'reviewer', 'verification', 'engineering', 'compliance', 'readonly', 'owner'];
let env, D, db, by, org;
const all = async (c = by.support, q = '') => (await c.get(`/api/v1/ops/requests?f.status=all&f.test=shown&limit=100${q}`)).data;
const doc = tid => JSON.parse(db.get('SELECT doc FROM tenancies WHERE id = ?', tid).doc);
const mail = key => db.all('SELECT * FROM outbox WHERE dedupe_key = ?', key);
const audits = (action, target) => db.all('SELECT * FROM ops_audit WHERE action = ? AND target = ?', action, target);
before(async () => {
  env = await start({ adminHost: null });
  D = env.app.deps; db = D.db;
  by = await staffByRole(env, ROLES);
  org = db.get('SELECT org_id FROM users WHERE email = ?', DEMO.owner.email).org_id;
});
after(() => env.close());

test('roles: ops roles (support, rent), managers and the owner work it; finance reads; everyone else is refused', async () => {
  for (const r of ['support', 'rent', 'finance', 'manager', 'owner']) {
    assert.equal((await by[r].get('/api/v1/ops/requests')).status, 200, r);
    assert.ok((await by[r].get('/api/v1/ops/me')).data.sections.includes('inventory'), `${r} sees the section`);
  }
  for (const r of ['reviewer', 'verification', 'engineering', 'compliance', 'readonly']) {
    assert.equal((await by[r].get('/api/v1/ops/requests')).status, 403, r);
    assert.ok(!(await by[r].get('/api/v1/ops/me')).data.sections.includes('inventory'), `${r} has no section`);
  }
  const rep = (await all()).items.find(x => x.kind === 'repair' && x.status === 'new');
  const fin = (await by.finance.get(`/api/v1/ops/requests/${rep.id}`)).data;
  assert.equal(fin.can.manage, false); assert.equal(fin.can.contact, false);
  assert.equal((await by.finance.get(`/api/v1/ops/requests/${rep.id}/landlord-contact`)).status, 403, 'finance sees no contact details');
  assert.equal((await by.finance.post(`/api/v1/ops/requests/${rep.id}/acknowledge`)).status, 403, 'finance changes nothing');
  assert.equal((await by.reviewer.get(`/api/v1/ops/requests/${rep.id}`)).status, 403);
  assert.equal((await env.client().get('/api/v1/ops/requests')).status, 401);
});

test('list: every booking across landlords, list contract filters, search, sort, summary; no contact details in rows', async () => {
  const d = await all();
  const kinds = new Set(d.items.map(x => x.kind));
  assert.ok(kinds.has('inventory') && kinds.has('repair'));
  const rep = d.items.find(x => x.kind === 'repair' && x.urgency === 'urgent');
  assert.equal(rep.status, 'new'); assert.equal(rep.payment.status, 'paid'); assert.equal(rep.payment.simulated, true);
  assert.equal(rep.typeLabel, 'Heating and hot water'); assert.ok(rep.ackDue > rep.receivedAt, 'an acknowledge target');
  assert.equal(d.items.find(x => x.ref === 'INV-OTLEY21').status, 'new');
  assert.equal(d.items.find(x => x.ref === 'INV-HG12-0921').status, 'completed');
  assert.equal(d.items.find(x => x.kind === 'repair' && x.address === '5 Chapel Street, Leeds').status, 'awaiting_landlord', 'a quote waiting for the landlord');
  assert.equal(d.items.find(x => x.ref === 'REP-HG12-RPT').status, 'awaiting_landlord', 'reported by the tenant, not booked');
  // Default: open only. Filters.
  const open = (await by.support.get('/api/v1/ops/requests?f.test=shown')).data;
  assert.ok(open.items.every(x => ['new', 'acknowledged', 'scheduled', 'in_progress'].includes(x.status)));
  assert.deepEqual(open.applied.filters.status, 'open');
  assert.ok((await all(by.support, '&f.kind=inventory')).items.every(x => x.kind === 'inventory'));
  assert.ok((await all(by.support, '&f.type=heating')).items.every(x => x.type === 'heating'));
  assert.deepEqual((await all(by.support, '&f.urgency=urgent')).items.map(x => x.id), [rep.id]);
  assert.ok((await all(by.support, '&f.payment=paid')).items.length > 0);
  assert.ok((await all(by.support, `&f.landlord=${org}`)).items.every(x => x.orgId === org));
  assert.ok((await all(by.support, '&f.from=2026-12-01&f.to=2026-12-31')).items.every(x => x.slot.date >= '2026-12-01' && x.slot.date <= '2026-12-31'));
  assert.ok((await all(by.support, '&f.when=next_30')).items.some(x => x.ref === 'INV-OTLEY21'));
  assert.equal((await by.support.get('/api/v1/ops/requests?f.from=31-12-2026')).status, 400);
  assert.equal((await by.support.get('/api/v1/ops/requests?f.colour=red')).status, 400);
  assert.equal((await by.support.get('/api/v1/ops/requests?f.status=lost')).status, 400);
  // Search: reference, postcode, landlord.
  assert.deepEqual((await all(by.support, '&q=INV-OTLEY21')).items.map(x => x.ref), ['INV-OTLEY21']);
  assert.ok((await all(by.support, '&q=LS3 1HS')).items.every(x => x.postcode === 'LS3 1HS'));
  // Sort by received, newest first.
  const s = (await all(by.support, '&sort=-received')).items.map(x => x.receivedAt);
  assert.deepEqual(s, [...s].sort((a, b) => b - a));
  assert.ok(d.summary.open >= 2 && d.summary.new >= 2);
  // Rows never carry the landlord's or tenant's email or phone.
  const json = JSON.stringify(d);
  assert.ok(!json.includes(DEMO.owner.email) && !json.includes('leah.b@example.com') && !json.includes('07700 900321') && !json.includes('0113 496 0123'));
  assert.ok(db.get(`SELECT id FROM ops_audit WHERE action = 'console.list.requests'`), 'list reads are audited');
  // Test accounts follow the Landlords default (shown in demo mode).
  assert.equal((await by.support.get('/api/v1/ops/requests?f.status=all')).data.applied.filters.test, 'shown');
});

test("landlord contact: masked until a fulfilment window (prefilled), then shown and recorded; the window opens nothing else", async () => {
  const rep = (await all(by.manager)).items.find(x => x.kind === 'repair' && x.urgency === 'urgent');
  const det = (await by.manager.get(`/api/v1/ops/requests/${rep.id}`)).data;
  assert.match(det.landlordSummary.email, /•••@/); assert.match(det.landlordSummary.phone, /^•••• \d{3}$/);
  assert.ok(!JSON.stringify(det).includes(DEMO.owner.email));
  const ask = await by.manager.get(`/api/v1/ops/requests/${rep.id}/landlord-contact`);
  assert.equal(ask.status, 428); assert.equal(ask.data.purposeRequired, true);
  assert.deepEqual(ask.data.suggested, { purpose: 'service_fulfilment', ref: rep.ref }, 'prefilled: one click');
  assert.ok(ask.data.purposes.service_fulfilment);
  // The reference must be a booking of this landlord. Managers (no general access.open) can open a fulfilment window.
  assert.equal((await by.manager.post('/api/v1/ops/access', { subjectKind: 'landlord', subjectId: org, purpose: 'service_fulfilment', ref: 'INV-NOPE' })).status, 400);
  assert.equal((await by.manager.post('/api/v1/ops/access', { subjectKind: 'landlord', subjectId: org, purpose: 'customer_request', ref: 'x' })).status, 403, 'general purposes keep their roles');
  assert.equal((await by.finance.post('/api/v1/ops/access', { subjectKind: 'landlord', subjectId: org, purpose: 'service_fulfilment', ref: rep.ref })).status, 403, 'finance has no inventory.contact');
  assert.equal((await by.manager.post('/api/v1/ops/access', { subjectKind: 'landlord', subjectId: org, purpose: 'service_fulfilment', ref: rep.ref })).status, 200);
  const c = await by.manager.get(`/api/v1/ops/requests/${rep.id}/landlord-contact`);
  assert.equal(c.status, 200);
  assert.equal(c.data.email, DEMO.owner.email); assert.equal(c.data.name, 'Sam Patel'); assert.equal(c.data.phone, '0113 496 0123'); assert.equal(c.data.business, 'Patel Homes, Leeds');
  assert.equal(c.data.purpose, 'inventory or repair booking');
  const a = audits('request.landlord_contact', org);
  assert.equal(a.length, 1); assert.equal(a[0].purpose, 'service_fulfilment'); assert.equal(a[0].subject_kind, 'landlord'); assert.match(a[0].detail, new RegExp(rep.ref));
  assert.equal(audits('request.landlord_contact', rep.id).length, 1, 'also on the request');
  // A fulfilment window doesn't unlock the general landlord contact route or a tenant's rent account.
  await by.support.post('/api/v1/ops/access', { subjectKind: 'landlord', subjectId: org, purpose: 'service_fulfilment', ref: rep.ref });
  assert.equal((await by.support.get(`/api/v1/ops/landlords/${org}/contact`)).status, 428);
  await by.support.post('/api/v1/ops/access', { subjectKind: 'tenant', subjectId: rep.tenancyId, purpose: 'service_fulfilment', ref: rep.ref });
  assert.equal((await by.support.get(`/api/v1/ops/tenants/${rep.tenancyId}/tenancy`)).status, 428);
});

test("tenant contact: only where the tenant lets the visitor in, behind the purpose prompt, written to the tenant's audit log", async () => {
  const rep = (await all(by.rent)).items.find(x => x.kind === 'repair' && x.urgency === 'urgent');
  const det = (await by.rent.get(`/api/v1/ops/requests/${rep.id}`)).data;
  assert.equal(det.tenantAccess, true); assert.ok(!JSON.stringify(det).includes('leah.b@example.com'));
  const ask = await by.rent.get(`/api/v1/ops/requests/${rep.id}/tenant-contact`);
  assert.equal(ask.status, 428); assert.equal(ask.data.subjectKind, 'tenant'); assert.equal(ask.data.suggested.ref, rep.ref);
  const views0 = db.get('SELECT COUNT(*) AS n FROM tenant_views WHERE tenancy_id = ?', rep.tenancyId).n;
  assert.equal((await by.rent.post('/api/v1/ops/access', { subjectKind: 'tenant', subjectId: rep.tenancyId, purpose: 'service_fulfilment', ref: rep.ref })).status, 200);
  const c = await by.rent.get(`/api/v1/ops/requests/${rep.id}/tenant-contact`);
  assert.equal(c.status, 200); assert.equal(c.data.email, 'leah.b@example.com'); assert.equal(c.data.phone, '07700 900321');
  const v = db.all('SELECT * FROM tenant_views WHERE tenancy_id = ? ORDER BY at DESC', rep.tenancyId);
  assert.equal(v.length, views0 + 1);
  assert.equal(v[0].what, 'Opened your details (inventory or repair booking)'); assert.equal(v[0].actor_role, 'staff');
  assert.equal(audits('request.tenant_contact', rep.tenancyId)[0].purpose, 'service_fulfilment');
  // A booking where the tenant isn't involved in access: refused, whatever the window.
  const otley = (await all(by.rent)).items.find(x => x.ref === 'INV-OTLEY21');
  db.run(`UPDATE tenancies SET doc = ? WHERE id = ?`, JSON.stringify({ ...doc(otley.tenancyId), inventories: doc(otley.tenancyId).inventories.map(i => ({ ...i, tenantInvited: false })) }), otley.tenancyId);
  assert.equal((await by.rent.get(`/api/v1/ops/requests/${otley.id}/tenant-contact`)).status, 409);
  db.run(`UPDATE tenancies SET doc = ? WHERE id = ?`, JSON.stringify({ ...doc(otley.tenancyId), inventories: doc(otley.tenancyId).inventories.map(i => ({ ...i, tenantInvited: true })) }), otley.tenancyId);
});

test('actions: acknowledge, assign, confirm, move (reason, landlord and tenant told), start, complete; stale revisions refused', async () => {
  const rep = (await all()).items.find(x => x.kind === 'repair' && x.urgency === 'urgent');
  const path = `/api/v1/ops/requests/${rep.id}`;
  assert.equal((await by.support.post(`${path}/acknowledge`, { rev: 5 })).status, 409, 'stale revision');
  // The console sends the revision it loaded: a booking nobody has handled yet is at revision 1.
  const d0 = (await by.support.get(path)).data;
  assert.equal(d0.rev, 1);
  assert.equal((await by.support.post(`${path}/acknowledge`, { rev: d0.rev })).status, 200);
  let d = (await by.support.get(path)).data;
  assert.equal(d.rev, 2);
  assert.equal(d.status, 'acknowledged'); assert.ok(d.acknowledgedAt); assert.equal(d.assignee.you, true);
  assert.equal((await by.support.post(`${path}/acknowledge`)).status, 409, 'only once');
  const reviewer = db.get(`SELECT id FROM staff WHERE email = 'reviewer.only@rentwatch.test'`).id, rent = db.get(`SELECT id FROM staff WHERE email = 'rent.only@rentwatch.test'`).id;
  assert.equal((await by.support.post(`${path}/assign`, { to: reviewer })).status, 400, 'only to someone who handles requests');
  assert.equal((await by.support.post(`${path}/assign`, { to: rent })).status, 200);
  assert.equal((await by.support.get(path)).data.assignee.name, 'Rent Person');
  // Confirm the landlord's slot: the landlord is emailed; the tenant isn't (nothing changed for them).
  const tenantMail0 = db.get(`SELECT COUNT(*) AS n FROM outbox WHERE recipient = 'leah.b@example.com'`).n;
  const conf = await by.support.post(`${path}/schedule`, { date: rep.slot.date, window: rep.slot.window });
  assert.equal(conf.status, 200); assert.equal(conf.data.moved, false); assert.equal(conf.data.emailed, true);
  const m = db.all(`SELECT * FROM outbox WHERE dedupe_key LIKE ?`, `svc-confirm:${rep.id}:%`);
  assert.equal(m.length, 1); assert.equal(m[0].recipient, DEMO.owner.email); assert.equal(m[0].kind, 'serviceRequest');
  assert.match(D.outbox.read(m[0].id).body, /confirmed for 19 Dec 2026, morning/);
  assert.equal(db.get(`SELECT COUNT(*) AS n FROM outbox WHERE recipient = 'leah.b@example.com'`).n, tenantMail0);
  assert.equal((await by.support.get(path)).data.status, 'scheduled');
  // Move it: a reason is needed; the tenancy document changes; the landlord and the tenant are told.
  assert.equal((await by.support.post(`${path}/schedule`, { date: '2026-12-18', window: 'pm' })).status, 400, 'a move needs a reason');
  assert.equal((await by.support.post(`${path}/schedule`, { date: '2026-12-25', window: 'pm', reason: 'Too late' })).status, 400, 'urgent visits are today or tomorrow');
  const mv = await by.support.post(`${path}/schedule`, { date: '2026-12-18', window: 'pm', reason: 'Engineer free this afternoon (FICTIONAL)' });
  assert.equal(mv.status, 200); assert.equal(mv.data.moved, true);
  const r1 = doc(rep.tenancyId).repairs.find(x => x.id === rep.itemId);
  assert.equal(r1.date, '2026-12-18'); assert.equal(r1.window, 'pm'); assert.equal(r1.history.at(-1).reason, 'Engineer free this afternoon (FICTIONAL)');
  assert.equal(db.all(`SELECT * FROM outbox WHERE dedupe_key LIKE ? AND recipient = ?`, `svc-move:${rep.id}:%`, DEMO.owner.email).length, 1);
  assert.equal(db.all(`SELECT * FROM outbox WHERE dedupe_key = ? AND recipient = 'leah.b@example.com'`, `rep:${rep.itemId}:2026-12-18:pm`).length, 1, 'the tenant is told, as when it was booked');
  assert.match(audits('request.reschedule', rep.id)[0].detail, /Engineer free/);
  // The tenant's own view: "RentWatch", never the staff member.
  assert.ok(db.get(`SELECT id FROM audit WHERE tenancy_id = ? AND actor = 'RentWatch' AND text LIKE 'Repair visit moved by RentWatch%'`, rep.tenancyId));
  assert.equal((await by.support.post(`${path}/start`)).status, 200);
  assert.equal((await by.support.get(path)).data.status, 'in_progress');
  // Complete: the repair is fixed in the tenancy document, the tenant is told, the landlord emailed.
  assert.equal((await by.support.post(`${path}/complete`, { visited: '2026-12-18', outcome: 'fixed', work: 'short' })).status, 400);
  assert.equal((await by.support.post(`${path}/complete`, { visited: '2026-12-18', outcome: 'fixed', work: 'Replaced the pressure sensor; hot water back (FICTIONAL).' })).status, 200);
  d = (await by.support.get(path)).data;
  assert.equal(d.status, 'completed'); assert.equal(doc(rep.tenancyId).repairs.find(x => x.id === rep.itemId).status, 'completed');
  assert.equal(mail(`svc-done:${rep.id}:2026-12-18:fixed`).length, 1);
  assert.equal(db.all(`SELECT id FROM outbox WHERE dedupe_key = ?`, `rep:${rep.itemId}:done`).length, 1, 'the tenant is told it is fixed');
  assert.ok(audits('request.complete', rep.id).length === 1);
  assert.equal((await by.support.post(`${path}/start`)).status, 409, 'a completed request takes no more actions');
  // The timeline has the staff actions with names.
  assert.ok(d.timeline.some(e => e.staff && e.by === 'Support Person' && /Acknowledged/.test(e.text)));
});

test('complete an inventory with its report file (documents module): the tenant sees "RentWatch has added"', async () => {
  const inv = (await all()).items.find(x => x.ref === 'INV-OTLEY21');
  // The Otley tenancy is still being set up; make it active so the report reaches the tenant (FICTIONAL demo data).
  db.run(`UPDATE tenancies SET status = 'active', doc = ? WHERE id = ?`, JSON.stringify({ ...doc(inv.tenancyId), status: 'active' }), inv.tenancyId);
  const pdf = Buffer.from('%PDF-1.4\n% FICTIONAL inventory report\n').toString('base64');
  const r = await by.rent.post(`/api/v1/ops/requests/${inv.id}/complete`, { completed: '2026-12-18', reportRef: 'AIRE-0001 (FICTIONAL)', summary: 'Clean throughout; walls freshly painted; carpets good.', keys: '3', tenantPresent: '1', file: { name: 'report.pdf', data: pdf } });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.attached, 'report.pdf');
  const i = doc(inv.tenancyId).inventories.find(x => x.id === inv.itemId);
  assert.equal(i.status, 'completed'); assert.equal(i.completedBy, 'RentWatch'); assert.equal(i.keys, 3);
  const f = db.get(`SELECT * FROM documents WHERE tenancy_id = ? AND kind = 'checkin' AND status = 'current'`, inv.tenancyId);
  assert.equal(f.uploaded_by, 'RentWatch');
  const tn = db.get(`SELECT * FROM outbox WHERE dedupe_key = ?`, 'doc:' + f.id);
  assert.match(D.outbox.read(tn.id).body, /^RentWatch has added the check-in report/);
  assert.equal(mail(`svc-done:${inv.id}`).length, 1);
  const det = (await by.rent.get(`/api/v1/ops/requests/${inv.id}`)).data;
  assert.equal(det.files.length, 1);
  const file = await by.rent.get(`/api/v1/ops/requests/${inv.id}/files/${det.files[0].id}`);
  assert.equal(file.status, 200); assert.equal(file.data.mime, 'application/pdf');
  assert.equal(audits('request.file', inv.id).length, 1);
  // C1: the tenant's inventory report opened from a booking shows in the tenant's audit log, as "RentWatch staff".
  const v = db.get('SELECT * FROM tenant_views WHERE tenancy_id = ? ORDER BY at DESC LIMIT 1', inv.tenancyId);
  assert.equal(v.what, 'Opened your check-in report: report.pdf (inventory or repair booking)'); assert.equal(v.actor_role, 'staff'); assert.equal(v.actor_name, 'RentWatch staff');
  const t = audits('request.file', inv.tenancyId);
  assert.equal(t.length, 1); assert.equal(t[0].subject_kind, 'tenant'); assert.match(t[0].detail, /INV-OTLEY21/);
  // C4: finance reads the booking but can't open the tenant's files.
  const fin = (await by.finance.get(`/api/v1/ops/requests/${inv.id}`)).data;
  assert.equal(fin.can.openFiles, false); assert.equal(det.can.openFiles, true);
  assert.equal((await by.finance.get(`/api/v1/ops/requests/${inv.id}/files/${det.files[0].id}`)).status, 403);
});

test("C1 and C4: a tenant's repair photo opens only for inventory.manage, and shows in the tenant's audit log", async () => {
  const tn = await env.client().tenant();
  const ttid = db.get('SELECT tenancy_id FROM users WHERE email = ?', DEMO.tenant.email).tenancy_id;
  const PNG = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]).toString('base64');
  const rid = (await tn.post(`/api/tenancies/${ttid}/tenant/repairs`, { cat: 'damp', problem: 'Mould on the bedroom wall behind the wardrobe (FICTIONAL).' })).data.result.id;
  assert.equal((await tn.post(`/api/tenancies/${ttid}/tenant/repairs/${rid}/photos`, { name: 'wall.png', data: PNG })).status, 200);
  const path = `/api/v1/ops/requests/rep_${rid}`;
  const det = (await by.support.get(path)).data;
  const photo = det.files.find(f => f.kind === 'photo');
  assert.ok(photo);
  for (const r of ['finance']) assert.equal((await by[r].get(`${path}/files/${photo.id}`)).status, 403, `${r} can't open a tenant's photo`);
  for (const r of ['reviewer', 'readonly']) assert.equal((await by[r].get(`${path}/files/${photo.id}`)).status, 403, r);
  const before = db.get('SELECT COUNT(*) AS n FROM tenant_views WHERE tenancy_id = ?', ttid).n;
  assert.equal((await by.finance.get(`${path}/files/${photo.id}`)).status, 403);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM tenant_views WHERE tenancy_id = ?', ttid).n, before, 'a refused open writes nothing');
  for (const r of ['support', 'rent', 'manager', 'owner']) assert.equal((await by[r].get(`${path}/files/${photo.id}`)).status, 200, r);
  const lines = db.all(`SELECT * FROM tenant_views WHERE tenancy_id = ? AND what = 'Opened your repair photo (inventory or repair booking)'`, ttid);
  assert.equal(lines.length, 4, 'one line per member of staff (30-minute dedupe per person)');
  assert.ok(lines.every(l => l.actor_role === 'staff'));
  assert.equal(audits('request.file', ttid).filter(a => a.subject_kind === 'tenant').length, 4);
});

test('cancel and refund: a paid booking RentWatch cancels waits for a second person; simulated, switch off then sent, Stripe test, sent back and corrected, Stripe failing', async () => {
  // Four fresh paid bookings on the demo landlord's active tenancy (FICTIONAL): book them as the landlord would.
  const owner = await env.client().owner();
  const tid = db.get(`SELECT id FROM tenancies WHERE org_id = ? AND doc LIKE '%Hawthorn Grove%'`, org).id;
  const book = async (date) => (await owner.post(`/api/tenancies/${tid}/repairs`, { cat: 'doors', urgency: 'standard', problem: 'The back door lock sticks and is hard to turn (FICTIONAL).', date, window: 'am', access: 'keys', method: 'card' })).data.result;
  const ids = [];
  for (const d of ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-28']) ids.push('rep_' + (await book(d)).id);
  const cancel = id => by.support.post(`/api/v1/ops/requests/${id}/cancel`, { reason: 'No tradesperson available that week (FICTIONAL)' });
  assert.equal((await by.support.post(`/api/v1/ops/requests/${ids[0]}/cancel`, {})).status, 400, 'a reason is needed');
  const pending = id => db.get(`SELECT * FROM ops_actions WHERE kind = 'booking_refund' AND status = 'pending' AND payload LIKE ?`, `%${id}%`);
  const orderOf = id => doc(tid).repairs.find(x => x.id === id.slice(4)).order;

  // 1. Simulated payment: approval records it refunded; nothing goes to Stripe.
  const c1 = await cancel(ids[0]);
  assert.equal(c1.status, 200); assert.ok(c1.data.refundAction);
  assert.equal(orderOf(ids[0]).status, 'refund_requested');
  assert.equal(doc(tid).repairs.find(x => x.id === ids[0].slice(4)).status, 'cancelled');
  assert.equal(mail(`svc-cancel:${ids[0]}`).length, 1); assert.match(D.outbox.read(mail(`svc-cancel:${ids[0]}`)[0].id).body, /refunding it in full/);
  assert.equal((await by.support.get(`/api/v1/ops/requests/${ids[0]}`)).data.payment.status, 'refund_pending');
  const a1 = pending(ids[0]);
  assert.equal((await by.support.post(`/api/v1/ops/approvals/${a1.id}/decide`, { decision: 'approved' })).status, 403, 'not your own request');
  const appr = (await by.finance.get('/api/v1/ops/approvals')).data.items.find(x => x.id === a1.id);
  assert.match(appr.sentence, /^Refund £85\.00 to Patel Homes, Leeds for the repair visit/); assert.ok(appr.canDecide);
  assert.ok(!appr.facts.some(([k]) => ['Item id', 'Part', 'Provider', 'Request id'].includes(k)), 'no raw payload keys');
  assert.equal((await by.finance.post(`/api/v1/ops/approvals/${a1.id}/decide`, { decision: 'approved' })).status, 200);
  assert.equal(orderOf(ids[0]).status, 'refunded'); assert.equal(orderOf(ids[0]).refundSimulated, true);
  assert.equal(mail(`svc-refund:${ids[0]}`).length, 1);

  // A Stripe test-mode payment: give the next three bookings a payment intent, and stand in for Stripe's refund call.
  for (const id of ids.slice(1)) D.repo.mutate(tid, t => { t.repairs.find(x => x.id === id.slice(4)).order.intent = 'pi_test_' + id.slice(4); });
  const calls = [];
  const was = { enabled: D.stripe.enabled, refund: D.stripe.refund };
  let failNext = false;
  D.stripe.enabled = true; D.stripe.refund = async (intent, amount, opts) => { if (failNext) { failNext = false; throw new Error('card_declined (FICTIONAL)'); } calls.push({ intent, amount, ...opts }); return { id: 're_test_' + (calls.length) }; };
  const attention = async (c = by.finance) => (await c.get('/api/v1/ops/dashboard?test=include')).data.attention;
  try {
    // 2. Refunds switch off: approved, not sent. The landlord is told it is approved and will be sent; it stays in Needs
    // attention and Finance; it can't be sent until refunds can be sent.
    await cancel(ids[1]);
    await by.reviewer.post(`/api/v1/ops/approvals/${pending(ids[1]).id}/decide`, { decision: 'approved' });
    assert.equal(orderOf(ids[1]).status, 'refund_approved'); assert.equal(calls.length, 0);
    assert.equal(mail(`svc-refund-approved:${ids[1]}`).length, 1); assert.equal(mail(`svc-refund:${ids[1]}`).length, 0, 'not "sent" yet');
    assert.match(D.outbox.read(mail(`svc-refund-approved:${ids[1]}`)[0].id).body, /approved the full refund of £85\.00.*email you again when it has been sent/s);
    let d1 = (await by.finance.get(`/api/v1/ops/requests/${ids[1]}`)).data;
    assert.equal(d1.payment.status, 'refund_approved'); assert.equal(d1.refund.state, 'refund_approved'); assert.equal(d1.refund.submittable, false); assert.equal(d1.can.sendRefund, false);
    assert.equal((await attention()).find(x => x.key === `refund:${ids[1]}`)?.why, 'Refund approved, not sent yet');
    assert.equal((await by.finance.get('/api/v1/ops/finance')).data.bookingRefunds.find(x => x.id === ids[1])?.state, 'refund_approved');
    assert.equal((await by.finance.post(`/api/v1/ops/requests/${ids[1]}/refund/send`)).status, 409, 'the refunds switch is off');
    // 3. Refunds switch on (test mode): sent through the same Stripe refund call as the landlord's own cancel.
    db.run(`INSERT INTO ops_switches (key, enabled, reason, updated_by, updated_at) VALUES ('refunds', 1, 'test', 'test', 0) ON CONFLICT(key) DO UPDATE SET enabled = 1`);
    await cancel(ids[2]);
    const r3 = await by.finance.post(`/api/v1/ops/approvals/${pending(ids[2]).id}/decide`, { decision: 'approved' });
    assert.equal(r3.status, 200);
    assert.deepEqual(calls, [{ intent: 'pi_test_' + ids[2].slice(4), amount: 8500, key: `rep-refund:${ids[2].slice(4)}:2026-12-23` }]);
    assert.equal(orderOf(ids[2]).status, 'refunded'); assert.equal(orderOf(ids[2]).refund, 're_test_1');
    // The approved one from step 2 is sent now, by finance (inventory.refund), with its own idempotency key.
    d1 = (await by.finance.get(`/api/v1/ops/requests/${ids[1]}`)).data;
    assert.equal(d1.can.sendRefund, true);
    assert.equal((await by.support.post(`/api/v1/ops/requests/${ids[1]}/refund/send`)).status, 403, 'support has no inventory.refund');
    assert.equal((await by.finance.post(`/api/v1/ops/requests/${ids[1]}/refund/send`)).status, 200);
    assert.deepEqual(calls[1], { intent: 'pi_test_' + ids[1].slice(4), amount: 8500, key: `rep-refund:${ids[1].slice(4)}:2026-12-22` });
    assert.equal(orderOf(ids[1]).status, 'refunded'); assert.equal(mail(`svc-refund:${ids[1]}`).length, 1, 'the landlord is emailed when it is sent');
    assert.ok(!(await attention()).some(x => x.key === `refund:${ids[1]}`), 'gone from Needs attention once sent');
    assert.ok(!(await by.finance.get('/api/v1/ops/finance')).data.bookingRefunds.some(x => x.id === ids[1]), 'and from Finance');
    assert.equal((await by.finance.post(`/api/v1/ops/requests/${ids[1]}/refund/send`)).status, 409, 'only once');
    // 4. "Refused" sends it back to the requester to correct; it is never declined. Nothing is sent meanwhile.
    await cancel(ids[3]);
    const a4 = pending(ids[3]);
    const shown = (await by.finance.get('/api/v1/ops/approvals')).data.items.find(x => x.id === a4.id);
    assert.equal(shown.refuseLabel, 'Send back to correct'); assert.ok(shown.facts.some(([k, v]) => k === 'If something is wrong' && /can’t be declined/.test(v)));
    assert.equal((await by.finance.post(`/api/v1/ops/approvals/${a4.id}/decide`, { decision: 'rejected' })).status, 400, 'sending back needs a reason');
    assert.equal((await by.finance.post(`/api/v1/ops/approvals/${a4.id}/decide`, { decision: 'rejected', reason: 'Check it is not a duplicate of REP-1 (FICTIONAL)' })).status, 200);
    assert.equal(orderOf(ids[3]).status, 'refund_correcting'); assert.equal(calls.length, 2);
    let d4 = (await by.support.get(`/api/v1/ops/requests/${ids[3]}`)).data;
    assert.equal(d4.payment.status, 'refund_correcting'); assert.equal(d4.payment.correction, 'Check it is not a duplicate of REP-1 (FICTIONAL)');
    assert.equal(d4.refund.correction.reason, 'Check it is not a duplicate of REP-1 (FICTIONAL)'); assert.equal(d4.refund.correction.by, 'Finance Person');
    assert.equal(d4.can.correctRefund, true, 'the requester corrects it');
    assert.equal((await attention(by.support)).find(x => x.key === `refund:${ids[3]}`)?.tone, 'error');
    assert.equal((await by.finance.get('/api/v1/ops/finance')).data.bookingRefunds.find(x => x.id === ids[3])?.state, 'refund_correcting');
    assert.equal(mail(`svc-refund:${ids[3]}`).length, 0); assert.equal(mail(`svc-refund-approved:${ids[3]}`).length, 0);
    const landlordView = (await owner.get(`/api/state`)).data.tenancies.find(x => x.id === tid).repairs.find(x => x.id === ids[3].slice(4)).order.status;
    assert.equal(landlordView, 'refund_correcting', 'the landlord app shows "a full refund is on its way" for this state');
    // Only the requester (or a manager) corrects it, with a note; finance can't; the amount stays the full amount.
    assert.equal((await by.rent.post(`/api/v1/ops/requests/${ids[3]}/refund/correct`, { note: 'Checked' })).status, 403, 'not the requester');
    assert.equal((await by.finance.post(`/api/v1/ops/requests/${ids[3]}/refund/correct`, { note: 'Checked' })).status, 403, 'finance has no inventory.manage');
    assert.equal((await by.support.post(`/api/v1/ops/requests/${ids[3]}/refund/correct`, {})).status, 400, 'a note is needed');
    const c4 = await by.support.post(`/api/v1/ops/requests/${ids[3]}/refund/correct`, { note: 'Not a duplicate: REP-1 is another tenancy (FICTIONAL)', amount: 1 });
    assert.equal(c4.status, 200); assert.ok(c4.data.refundAction);
    assert.equal(orderOf(ids[3]).status, 'refund_requested');
    const a4b = pending(ids[3]);
    assert.equal(a4b.id, c4.data.refundAction); assert.equal(JSON.parse(a4b.payload).amount, 8500, 'always the full amount');
    assert.equal((await by.support.post(`/api/v1/ops/requests/${ids[3]}/refund/correct`, { note: 'Again' })).status, 409, 'not waiting to be corrected');
    assert.equal((await by.support.post(`/api/v1/ops/approvals/${a4b.id}/decide`, { decision: 'approved' })).status, 403, 'still two people');
    assert.equal((await by.finance.post(`/api/v1/ops/approvals/${a4b.id}/decide`, { decision: 'approved' })).status, 200);
    assert.equal(orderOf(ids[3]).status, 'refunded'); assert.equal(calls[2].key, `rep-refund:${ids[3].slice(4)}:2026-12-24`);
    assert.equal(mail(`svc-refund:${ids[3]}`).length, 1);
    // 5. Stripe not accepting the refund on approval: approved, not sent (never stuck waiting); sent later.
    await cancel(ids[4]);
    D.repo.mutate(tid, t => { t.repairs.find(x => x.id === ids[4].slice(4)).order.intent = 'pi_test_' + ids[4].slice(4); });
    failNext = true;
    assert.equal((await by.finance.post(`/api/v1/ops/approvals/${pending(ids[4]).id}/decide`, { decision: 'approved' })).status, 200);
    assert.equal(orderOf(ids[4]).status, 'refund_approved'); assert.equal(mail(`svc-refund-approved:${ids[4]}`).length, 1);
    assert.equal((await by.manager.post(`/api/v1/ops/requests/${ids[4]}/refund/send`)).status, 200, 'managers send too');
    assert.equal(orderOf(ids[4]).status, 'refunded');
  } finally { Object.assign(D.stripe, was); db.run(`DELETE FROM ops_switches WHERE key = 'refunds'`); }
  assert.equal(audits('request.cancel', ids[0]).length, 1);
  assert.ok(db.get(`SELECT id FROM ops_audit WHERE action = 'request.refund' AND target = ? AND detail LIKE '%sent back to be corrected%'`, ids[3]));
  // No staff-cancellation refund can end refused.
  assert.ok(!doc(tid).repairs.some(r => r.order?.status === 'refund_refused'));
});

test('C3: a legacy "refund_refused" booking is treated as needing correction, and the landlord\'s own cancel rules are unchanged', async () => {
  const owner = await env.client().owner();
  const tid = db.get(`SELECT id FROM tenancies WHERE org_id = ? AND doc LIKE '%Hawthorn Grove%'`, org).id;
  const book = async (date) => (await owner.post(`/api/tenancies/${tid}/repairs`, { cat: 'doors', urgency: 'standard', problem: 'The front door sticks in wet weather (FICTIONAL).', date, window: 'pm', access: 'keys', method: 'card' })).data.result;
  const r = await book('2026-12-29');
  const id = 'rep_' + r.id;
  await by.support.post(`/api/v1/ops/requests/${id}/cancel`, { reason: 'No tradesperson (FICTIONAL)' });
  D.repo.mutate(tid, t => { t.repairs.find(x => x.id === r.id).order.status = 'refund_refused'; });
  db.run(`UPDATE ops_actions SET status = 'rejected' WHERE kind = 'booking_refund' AND payload LIKE ?`, `%${id}%`);
  const d = (await by.support.get(`/api/v1/ops/requests/${id}`)).data;
  assert.equal(d.payment.status, 'refund_correcting'); assert.equal(d.can.correctRefund, true);
  assert.equal((await by.support.post(`/api/v1/ops/requests/${id}/refund/correct`, { note: 'Asked again (FICTIONAL)' })).status, 200);
  assert.equal(doc(tid).repairs.find(x => x.id === r.id).order.status, 'refund_requested');
  // The landlord cancelling before the day: refunded in full at once, no staff approval (unchanged).
  const own = await book('2026-12-30');
  const c = await owner.post(`/api/tenancies/${tid}/repairs/${own.id}/cancel`, {});
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.equal(doc(tid).repairs.find(x => x.id === own.id).order.status, 'refunded');
  assert.ok(!db.get(`SELECT id FROM ops_actions WHERE kind = 'booking_refund' AND payload LIKE ?`, `%rep_${own.id}%`));
});

test("C2: deleting a tenancy deletes its bookings' handling rows and the staff notes on them; an unsent refund keeps it", async () => {
  const owner = await env.client().owner();
  // A new draft tenancy for the demo landlord, given a booked, paid repair (FICTIONAL): booked on Hawthorn Grove as the
  // landlord would, then copied onto the draft.
  const pid = (await owner.get('/api/state')).data.properties[0].id;
  const tid = (await owner.post('/api/tenancies', { propertyId: pid })).data.id;
  const hg = db.get(`SELECT id FROM tenancies WHERE org_id = ? AND doc LIKE '%Hawthorn Grove%'`, org).id;
  const booked = (await owner.post(`/api/tenancies/${hg}/repairs`, { cat: 'doors', urgency: 'standard', problem: 'The back gate latch is broken (FICTIONAL).', date: '2026-12-29', window: 'am', access: 'keys', method: 'card' })).data.result;
  const copy = { ...doc(hg).repairs.find(x => x.id === booked.id), id: 'delrep' + booked.id.slice(0, 8), ref: 'REP-DEL-0001' };
  D.repo.mutate(tid, t => { t.repairs = [copy]; t.rev++; });
  const id = 'rep_' + copy.id;
  assert.equal((await by.support.get(`/api/v1/ops/requests/${id}`)).status, 200);
  // Handled by staff (a service_requests row), a note on the booking and one on its tenant, then cancelled by RentWatch.
  assert.equal((await by.support.post(`/api/v1/ops/requests/${id}/acknowledge`)).status, 200);
  assert.equal((await by.support.post('/api/v1/ops/notes', { subject: `request:${id}`, text: 'Landlord prefers mornings (FICTIONAL).' })).status, 200);
  assert.equal((await by.support.post(`/api/v1/ops/requests/${id}/cancel`, { reason: 'No tradesperson that week (FICTIONAL)' })).status, 200);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM service_requests WHERE tenancy_id = ?', tid).n, 1);
  const rev = () => db.get('SELECT rev FROM tenancies WHERE id = ?', tid).rev;
  const del = () => owner.req('DELETE', `/api/tenancies/${tid}`, { reason: 'mistake', rev: rev() }, { 'Idempotency-Key': randomUUID() });
  // While the full refund RentWatch owes isn't sent, the tenancy can't be deleted.
  const blocked = await del();
  assert.equal(blocked.status, 409); assert.match(blocked.data.error, /refund hasn’t been sent yet/);
  await by.finance.post(`/api/v1/ops/approvals/${db.get(`SELECT id FROM ops_actions WHERE kind = 'booking_refund' AND status = 'pending' AND payload LIKE ?`, `%${id}%`).id}/decide`, { decision: 'approved' });
  assert.equal(doc(tid).repairs[0].order.status, 'refunded');
  // A note on its tenant goes too (privacy s.8: notes on a tenancy are deleted with its records at the latest).
  db.run(`INSERT INTO staff_notes (id, subject_kind, subject_id, text, pinned, author, created_at) VALUES ('note_del_t', 'tenant', ?, 'FICTIONAL', 0, 'stf_x', 1)`, tid);
  const gone = await del();
  assert.equal(gone.status, 200, JSON.stringify(gone.data));
  assert.equal(db.get('SELECT COUNT(*) AS n FROM service_requests WHERE tenancy_id = ?', tid).n, 0, 'handling rows deleted');
  assert.equal(db.get(`SELECT COUNT(*) AS n FROM staff_notes WHERE subject_kind = 'request' AND subject_id = ?`, id).n, 0, 'notes on the booking deleted');
  assert.equal(db.get(`SELECT COUNT(*) AS n FROM staff_notes WHERE subject_kind = 'tenant' AND subject_id = ?`, tid).n, 0, 'notes on its tenant deleted');
  assert.equal((await by.support.get(`/api/v1/ops/requests/${id}`)).status, 404);
  assert.ok(audits('request.cancel', id).length === 1, 'the staff audit is kept (privacy s.8: 6 years)');
  assert.match(db.get(`SELECT detail FROM ops_audit WHERE action = 'tenancy.deleted' AND target = ?`, tid).detail, /1 booking handling record\(s\) and 2 staff note\(s\) deleted/);
});

test('notes and conversations on a request; Needs attention and the tile from the acknowledge target', async () => {
  const owner = await env.client().owner();
  const tid = db.get(`SELECT id FROM tenancies WHERE org_id = ? AND doc LIKE '%Chapel Street%'`, org).id;
  const b = (await owner.post(`/api/tenancies/${tid}/repairs`, { cat: 'electrical', urgency: 'urgent', problem: 'Sockets in the kitchen stopped working after a bang (FICTIONAL).', date: '2026-12-19', window: 'am', access: 'tenant', method: 'card' })).data.result;
  const id = 'rep_' + b.id;
  // Notes (request:<id>), read and written by the allowed roles.
  assert.equal((await by.support.post('/api/v1/ops/notes', { subject: `request:${id}`, text: 'Tenant prefers a call before 10am (FICTIONAL).' })).status, 200);
  assert.equal((await by.finance.get(`/api/v1/ops/notes?subject=request:${id}`)).data.notes.length, 1);
  assert.equal((await by.support.post('/api/v1/ops/notes', { subject: 'request:rep_missing', text: 'x' })).status, 404);
  // Start a conversation with the landlord from the request: emailed, in their Help, linked.
  const conv = await by.support.post(`/api/v1/ops/requests/${id}/conversation`, { body: 'Our electrician will call you this afternoon (FICTIONAL).' });
  assert.equal(conv.status, 200);
  assert.equal((await owner.get('/api/support/conversations')).data.conversations.find(c => c.ref === conv.data.ref)?.statusLabel, 'RentWatch replied');
  assert.equal((await by.support.get(`/api/v1/ops/requests/${id}`)).data.conversation.ref, conv.data.ref);
  // Linking checks the landlord.
  const tenantConv = (await (await env.client().tenant()).post('/api/support/conversations', { subject: 'Other (FICTIONAL)', message: 'Hi' })).data;
  db.run('UPDATE support_conversations SET org_id = ? WHERE id = ?', 'org_other', tenantConv.id);
  assert.equal((await by.support.post(`/api/v1/ops/requests/${id}/link-conversation`, { ref: tenantConv.ref })).status, 400);
  // Needs attention: new and not acknowledged (warning), late after 4 staffed hours (error). The demo org is a test account.
  let dash = (await by.support.get('/api/v1/ops/dashboard?test=include')).data;
  let item = dash.attention.find(x => x.key === `request:${id}`);
  assert.equal(item.tone, 'warning'); assert.equal(item.href, `#inventory/${id}`); assert.match(item.why, /urgent/i);
  const tile = dash.service.tiles.find(x => x.key === 'newRequests');
  assert.ok(tile.value >= 1); assert.ok(tile.definition);
  assert.equal((await by.support.get('/api/v1/ops/dashboard')).data.service.tiles.find(x => x.key === 'newRequests').value, null, 'test accounts left out by default: No data');
  assert.ok(!(await by.reviewer.get('/api/v1/ops/dashboard?test=include')).data.attention.some(x => x.kind === 'request'), 'no capability, no items');
  // Friday 18 Dec 12:00 + 4 staffed hours = Monday 21 Dec 11:30 London.
  setClock(londonTime(2026, 12, 21, 12, 0));
  const sup = await staffClient(env, 'support.only@rentwatch.test', 'support role password 2026');
  dash = (await sup.get('/api/v1/ops/dashboard?test=include')).data;
  item = dash.attention.find(x => x.key === `request:${id}`);
  assert.equal(item.tone, 'error'); assert.equal(item.why, 'Not acknowledged within its target');
  assert.ok((await sup.get('/api/v1/ops/requests?f.sla=late&f.test=shown')).data.items.some(x => x.id === id));
  await sup.post(`/api/v1/ops/requests/${id}/acknowledge`);
  assert.match(audits('request.acknowledge', id)[0].detail, /after its target/);
  // Acknowledged, but its visit (19 Dec) has passed without being completed: still listed, as a warning.
  item = (await sup.get('/api/v1/ops/dashboard?test=include')).data.attention.find(x => x.key === `request:${id}`);
  assert.equal(item.tone, 'warning'); assert.equal(item.why, 'Visit date passed, not completed');
  setClock(NOON);
});

test('a database made before the fulfilment purpose is widened on start, keeping its rows', async () => {
  const { openDb } = await import('../src/server/db.js');
  const { makePrivacy, SCHEMA } = await import('../src/server/admin/privacy.js');
  const old = openDb(':memory:', process.env.RW_DB === 'pglite' ? { driver: 'pglite' } : {});
  try {
    old.exec(SCHEMA.replace(",'service_fulfilment'", ''));
    old.run(`INSERT INTO sensitive_access (id, staff_id, subject_kind, subject_id, purpose, at, expires_at) VALUES ('a1','s','landlord','o','quality_check',1,2)`);
    assert.throws(() => old.run(`INSERT INTO sensitive_access (id, staff_id, subject_kind, subject_id, purpose, at, expires_at) VALUES ('a2','s','landlord','o','service_fulfilment',1,2)`));
    makePrivacy(old, { ops: { audit() {} }, exists: () => true });
    old.run(`INSERT INTO sensitive_access (id, staff_id, subject_kind, subject_id, purpose, at, expires_at) VALUES ('a3','s','landlord','o','service_fulfilment',1,2)`);
    assert.deepEqual(old.all('SELECT id FROM sensitive_access ORDER BY id').map(r => r.id), ['a1', 'a3']);
    makePrivacy(old, { ops: { audit() {} }, exists: () => true }); // a second start changes nothing
    assert.equal(old.all('SELECT id FROM sensitive_access').length, 2);
  } finally { old.close?.(); }
});
