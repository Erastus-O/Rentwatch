import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, tenancyByAddress } from './helpers.js';

let env;
before(async () => { env = await start(); });
after(() => env.close());

const pdf = (text = 'report') => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`, 'latin1').toString('base64');
const upload = (c, tid, body) => c.post(`/api/tenancies/${tid}/documents`, { kind: 'checkin', name: 'Check-in.pdf', data: pdf(), ...body });

test('a landlord uploads the check-in report while adding a tenant; files are checked by their contents', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const draft = await tenancyByAddress(o, '21 Otley');
  assert.equal((await upload(o, draft.id, { data: Buffer.from('<html><script>alert(1)</script></html>').toString('base64') })).status, 400, 'an HTML file named .pdf is refused');
  assert.equal((await upload(o, draft.id, { kind: 'payslip' })).status, 400, 'only known report kinds');
  const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(5 * 1024 * 1024)]).toString('base64');
  assert.equal((await upload(o, draft.id, { data: big })).status, 400, 'over 5 MB is refused');
  const up = await upload(o, draft.id, { name: '../../evil.html' });
  assert.equal(up.status, 200); assert.equal(up.data.document.name, 'evil.pdf', 'path and wrong extension removed');
  assert.equal((await t.post(`/api/tenancies/${draft.id}/documents`, { kind: 'checkin', name: 'x.pdf', data: pdf() })).status, 404, 'tenants cannot upload');
  assert.equal((await t.get(`/api/tenancies/${draft.id}/documents/${up.data.document.id}`)).status, 404, "another tenancy's report is hidden");
  // During setup a new upload replaces the old one, and it can be removed.
  await upload(o, draft.id, { name: 'Second.pdf' });
  let docs = (await tenancyByAddress(o, '21 Otley')).documents;
  assert.deepEqual(docs.map(d => d.name), ['Second.pdf']);
  assert.equal((await o.post(`/api/tenancies/${draft.id}/documents/${docs[0].id}/remove`)).status, 200);
  assert.equal((await tenancyByAddress(o, '21 Otley')).documents.length, 0);
});

test('the tenant opens the current check-in report; replacing it keeps the earlier version for the landlord only', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const hg = (await t.get('/api/state')).data.tenancy;
  assert.equal(hg.documents.filter(d => d.kind === 'checkin').length, 1);
  const first = hg.documents.find(d => d.kind === 'checkin');
  const file = (await t.get(`/api/tenancies/${hg.id}/documents/${first.id}`)).data;
  assert.equal(file.mime, 'application/pdf'); assert.ok(Buffer.from(file.data, 'base64').subarray(0, 5).toString() === '%PDF-');
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64');
  const up = await upload(o, hg.id, { name: 'Check-in photos.png', data: png });
  assert.equal(up.status, 200); assert.equal(up.data.document.mime, 'image/png');
  const now = (await t.get('/api/state')).data.tenancy;
  assert.deepEqual(now.documents.filter(d => d.kind === 'checkin').map(d => d.name), ['Check-in photos.png'], 'tenant sees only the current version');
  assert.ok(!now.documents.some(d => d.name.startsWith('Gas safety record 2025')), 'nor an earlier gas safety record');
  assert.equal((await t.get(`/api/tenancies/${hg.id}/documents/${first.id}`)).status, 404, 'tenant cannot open the superseded one');
  assert.equal((await o.get(`/api/tenancies/${hg.id}/documents/${first.id}`)).status, 200, 'the landlord keeps it');
  assert.equal((await o.post(`/api/tenancies/${hg.id}/documents/${up.data.document.id}/remove`)).status, 409, 'no removing once active');
  assert.ok(now.audit.some(a => /Check-in report replaced: Check-in photos\.png\. The tenant has been told/.test(a.text)));
  const n = now.notices.slice(-1)[0];
  assert.equal(n.kind, 'document'); assert.equal(n.title, 'Check-in report updated', 'the tenant is told about the new version');
  assert.ok(env.app.deps.db.get(`SELECT id FROM outbox WHERE kind = 'document' AND subject = 'Check-in report updated'`), 'and by email');
});

test('evidence documents: the tenant sees them and is told about every update; insurance papers stay private', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const hg = (await t.get('/api/state')).data.tenancy;
  const pdf = Buffer.from('%PDF-1.4 gas').toString('base64');
  assert.equal((await o.post(`/api/tenancies/${hg.id}/documents`, { kind: 'eicr', name: 'EICR 2026.pdf', data: pdf })).status, 200);
  let me = (await t.get('/api/state')).data.tenancy;
  assert.ok(me.documents.some(d => d.kind === 'eicr'), 'the tenant can open the electrical safety report');
  assert.equal(me.notices.slice(-1)[0].title, 'Electrical safety report (EICR) added');
  assert.equal((await o.post(`/api/tenancies/${hg.id}/documents`, { kind: 'gas', name: 'CP12 2027.pdf', data: pdf })).status, 200);
  me = (await t.get('/api/state')).data.tenancy;
  assert.equal(me.notices.slice(-1)[0].title, 'Gas safety record updated');
  assert.deepEqual(me.documents.filter(d => d.kind === 'gas').map(d => d.name), ['CP12 2027.pdf']);
  assert.ok((await o.get('/api/state')).data.tenancies.find(x => x.id === hg.id).documents.find(d => d.name === 'CP12 2027.pdf').notified, 'the landlord sees when the tenant was told');
  assert.equal((await o.post(`/api/tenancies/${hg.id}/documents`, { kind: 'policy', name: 'Policy.pdf', data: pdf })).status, 200);
  me = (await t.get('/api/state')).data.tenancy;
  assert.ok(!me.documents.some(d => d.kind === 'policy'), 'insurance papers are never shown to the tenant');
  assert.notEqual(me.notices.slice(-1)[0].title, 'Insurance policy schedule added');
});

test('a mid-tenancy check report can be added; the tenant can open it and is told', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const hg = (await t.get('/api/state')).data.tenancy;
  const pdf = Buffer.from('%PDF-1.4 midterm').toString('base64');
  assert.equal((await o.post(`/api/tenancies/${hg.id}/documents`, { kind: 'midterm', name: 'Mid-tenancy check.pdf', data: pdf })).status, 200);
  const me = (await t.get('/api/state')).data.tenancy;
  const d = me.documents.find(x => x.kind === 'midterm');
  assert.ok(d); assert.equal((await t.get(`/api/tenancies/${hg.id}/documents/${d.id}`)).status, 200);
  assert.equal(me.notices.slice(-1)[0].title, 'Mid-tenancy check report added');
});
