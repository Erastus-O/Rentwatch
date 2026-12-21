import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, tenancyByAddress } from './helpers.js';
import { T0 } from '../src/shared/domain.js';

let env;
before(async () => { env = await start(); });
after(() => env.close());

test('every payment gets a numbered receipt the tenant is told about and can download', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const me = (await t.get('/api/state')).data.tenancy;
  const pay = async (amount, key) => {
    const r = await t.post(`/api/tenancies/${me.id}/payments`, { amount, method: 'card' }, { 'Idempotency-Key': key });
    await t.post(`/api/payments/${r.data.payment.id}/demo-complete`, { outcome: 'succeeded' });
  };
  await pay('950', 'r1');
  let s = (await t.get('/api/state')).data.tenancy;
  const r1 = s.receipts[0];
  assert.match(r1.number, /^RW-\d{4}-\d{5}$/); assert.equal(r1.amount, 95000); assert.equal(r1.method, 'Debit card');
  assert.match(r1.toward, /October 2026 rent/, 'put towards the oldest unpaid rent');
  assert.equal(s.notices.slice(-1)[0].kind, 'receipt', 'the tenant is told in RentWatch');
  assert.ok(env.app.deps.db.get(`SELECT id FROM outbox WHERE kind = 'receipt' AND subject LIKE ?`, `%${r1.number}%`), 'and by email');

  const pdf = await t.get(`/api/receipts/${r1.id}`);
  assert.equal(pdf.status, 200); assert.equal(pdf.data.mime, 'application/pdf');
  const text = Buffer.from(pdf.data.data, 'base64').toString('latin1');
  assert.ok(text.startsWith('%PDF-')); assert.match(text, new RegExp(r1.number)); assert.match(text, /950\.00|950/);
  assert.equal((await o.get(`/api/receipts/${r1.id}`)).status, 200, 'the landlord can download it too');

  await pay('100', 'r2');
  s = (await t.get('/api/state')).data.tenancy;
  const n = x => Number(x.number.slice(-5));
  assert.equal(n(s.receipts[0]), n(r1) + 1, 'numbers run in order');
  assert.match(s.receipts[0].toward, /part/, 'a part payment says so');
});

test('Universal Credit paid by the DWP gets a receipt too; tenants only see their own', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const f4 = await tenancyByAddress(o, 'Flat 4');
  const raw = JSON.stringify({ id: 'evt_uc_r', type: 'dwp', tenancy: f4.id, kind: 'managed', amount: 20000, ref: 'DWP-UC-9' });
  const r = env.app.deps.payments.webhook(raw, env.app.deps.payments.sign(raw));
  assert.equal(r.status, 'received');
  const rc = (await tenancyByAddress(o, 'Flat 4')).receipts.find(x => x.entryId === r.entry);
  assert.ok(rc); assert.match(rc.method, /Universal Credit/);
  assert.equal((await t.get(`/api/receipts/${rc.id}`)).status, 404, "another tenant's receipt is hidden");
});
