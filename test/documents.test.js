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
  assert.equal(hg.documents.length, 1);
  const first = hg.documents[0];
  const file = (await t.get(`/api/tenancies/${hg.id}/documents/${first.id}`)).data;
  assert.equal(file.mime, 'application/pdf'); assert.ok(Buffer.from(file.data, 'base64').subarray(0, 5).toString() === '%PDF-');
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64');
  const up = await upload(o, hg.id, { name: 'Check-in photos.png', data: png });
  assert.equal(up.status, 200); assert.equal(up.data.document.mime, 'image/png');
  const now = (await t.get('/api/state')).data.tenancy;
  assert.deepEqual(now.documents.map(d => d.name), ['Check-in photos.png'], 'tenant sees only the current version');
  assert.equal((await t.get(`/api/tenancies/${hg.id}/documents/${first.id}`)).status, 404, 'tenant cannot open the superseded one');
  assert.equal((await o.get(`/api/tenancies/${hg.id}/documents/${first.id}`)).status, 200, 'the landlord keeps it');
  assert.equal((await o.post(`/api/tenancies/${hg.id}/documents/${up.data.document.id}/remove`)).status, 409, 'no removing once active');
  assert.ok(now.audit.some(a => /Check-in report uploaded: Check-in photos\.png\. The tenant can now open it/.test(a.text)));
});
