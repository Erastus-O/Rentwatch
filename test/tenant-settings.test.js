// Tenant Settings, Personal details (Founder, 30 Dec 2026): contact details editable at any stage, the tenancy with its
// status, and the document checks with uploads through the checks' own rules. Synthetic (FICTIONAL) demo data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { DEMO } from '../src/server/seed.js';
import { DEMO_VERIFY, DEMO_JOURNEY } from '../src/server/verification.js';
import { tenancyStatus, documentChecks } from '../src/shared/tenant-platform.js';

let env, D;
before(async () => { env = await start({ adminHost: null }); D = env.app.deps; });
after(() => env.close());

const signin = async (email, password) => { const c = env.client(); assert.equal((await c.post('/api/auth/signin', { email, password })).status, 200); return c; };
const tidOf = email => D.db.get('SELECT tenancy_id FROM users WHERE email = ?', email).tenancy_id;
const pdf = s => Buffer.from(`%PDF-1.4\n% ${s}\n`).toString('base64');

test('while checks are in progress the tenant can change phone, contact and format, not the name; the rest stays locked', async () => {
  const tid = tidOf(DEMO_VERIFY.email), riley = await signin(DEMO_VERIFY.email, DEMO_VERIFY.password);
  const r = await riley.put('/api/account/contact', { name: 'Someone Else', phone: '07700 900555', channel: 'text', format: 'large print' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const s = (await riley.get('/api/state')).data;
  assert.ok(s.tenancy.locked);
  assert.deepEqual(s.tenancy.tenant, { name: DEMO_VERIFY.name, phone: '07700 900555', channel: 'text', format: 'large print' }, 'the name is not changed');
  assert.equal(D.db.get('SELECT name FROM users WHERE email = ?', DEMO_VERIFY.email).name, DEMO_VERIFY.name);
  assert.equal((await riley.put('/api/account/contact', { phone: 'call me', channel: 'email', format: 'standard' })).status, 400, 'the same rules as the active form');
  assert.equal((await riley.put('/api/account/contact', { phone: '', channel: 'text', format: 'standard' })).status, 400, 'texts need a number');
  for (const [m, p, b] of [['PUT', `/api/tenancies/${tid}/tenant/details`, { name: 'Riley M' }], ['PUT', `/api/tenancies/${tid}/tenant/contact`, { channel: 'email', format: 'standard' }], ['GET', `/api/tenancies/${tid}/statement.csv`], ['GET', `/api/tenancies/${tid}`]])
    assert.equal((await riley.req(m, p, b)).status, 403, `${m} ${p} still refused`);
  // Only a tenant, for their own tenancy.
  const o = await env.client().owner();
  assert.equal((await o.put('/api/account/contact', { phone: '07700 900111', channel: 'email', format: 'standard' })).status, 404);
  const jordan = await env.client().tenant();
  assert.equal((await jordan.put('/api/account/contact', { phone: '07700 900222', channel: 'email', format: 'standard' })).status, 200);
  assert.equal(D.repo.load(tid).tenant.phone, '07700 900555', 'Jordan changed only their own');
  assert.equal(D.repo.load(tidOf(DEMO.tenant.email)).tenant.phone, '07700 900222');
});

test('the status line, in the tenant’s words, for each stage', () => {
  const L = (stage, journey = null) => tenancyStatus({ tenancy: { locked: true }, verification: { stage, journey } });
  assert.equal(L('in_progress'), 'Checks in progress');
  assert.equal(L('awaiting_tenant'), 'Checks in progress');
  assert.match(L('evidence_requested'), /^Checks in progress: your landlord asked/);
  assert.equal(L('submitted'), 'With your landlord for review');
  assert.equal(L('approved', { agreed: false, canSign: true, agreement: {} }), 'Agreement to sign');
  assert.equal(L('agreed', { agreed: true, canPayDeposit: true, canPayRent: true }), 'Deposit and first rent to pay');
  assert.equal(L('agreed', { agreed: true }), 'Payments being confirmed');
  assert.equal(L('agreed', { agreed: true, rentWaiting: true }), 'First rent: waiting for your landlord to set up payments');
  assert.equal(L('declined'), 'Declined');
  const A = t => tenancyStatus({ tenancy: { locked: false, ...t } });
  assert.equal(A({ status: 'active' }), 'Active');
  assert.equal(A({ status: 'active', ending: { status: 'scheduled', end: '2027-03-31' } }), 'Ending on 31 March 2027', 'dates written out on the tenant’s pages (F19)');
  assert.equal(A({ status: 'returned' }), 'Ended');
  assert.equal(tenancyStatus({ tenancy: { setupWaiting: true, locked: true } }), 'Your landlord is finishing the set-up');
});

test('document checks: each with its state, uploads through the checks’ own rules, state only once decided', async () => {
  const tid = tidOf(DEMO_VERIFY.email), riley = await signin(DEMO_VERIFY.email, DEMO_VERIFY.password);
  D.repo.mutate(tid, t => { t.verify.stage = 'in_progress'; t.rev++; });
  let S = (await riley.get('/api/state')).data;
  const list = documentChecks(S);
  assert.ok(list.length >= 3, list.map(c => c.kind).join());
  assert.ok(list.every(c => ['Done', 'Added', 'Needed', 'Asked for again', 'Optional'].includes(c.status)));
  assert.ok(list.some(c => c.kind === 'right_to_rent') && list.some(c => c.kind === 'address'));
  const target = list.find(c => c.canUpload && c.kind === 'address');
  assert.ok(target, 'proof of address can be uploaded while checks are in progress');
  const check = S.verification.checks.find(c => c.kind === 'address'), type = check.evidenceTypes.find(([k]) => k !== 'address_bank_statement')[0];
  const before = check.docCount;
  // The same server rules: file contents checked, size limit, the "covered up" tick for a bank statement.
  const up = b => riley.post('/api/verification/checks/address/documents', b);
  assert.equal((await up({ name: 'x.pdf', type, data: Buffer.from('not a pdf').toString('base64') })).status, 400);
  assert.equal((await up({ name: 'big.pdf', type, data: Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(3 * 1024 * 1024 + 10)]).toString('base64') })).status, 400);
  assert.equal((await up({ name: 'bank.pdf', type: 'address_bank_statement', data: pdf('bank') })).status, 400, 'must be ticked as covered up');
  assert.equal((await up({ name: 'bill.pdf', type, data: pdf('council tax bill, fictional') })).status, 200);
  S = (await riley.get('/api/state')).data;
  const after = documentChecks(S).find(c => c.kind === 'address');
  assert.equal(after.docCount, before + 1);
  assert.notEqual(after.status, 'Needed');
  // Once the landlord has decided: the state only, and the server refuses uploads.
  D.repo.mutate(tid, t => { t.verify.stage = 'approved'; t.rev++; });
  S = (await riley.get('/api/state')).data;
  assert.ok(documentChecks(S).every(c => !c.canUpload));
  assert.equal((await up({ name: 'bill2.pdf', type, data: pdf('again') })).status, 409);
  assert.equal(tenancyStatus(S), 'Approved: your landlord is arranging the agreement');
  D.repo.mutate(tid, t => { t.verify.stage = 'in_progress'; t.rev++; });
});

test('an active tenancy: Active, and the checks the tenant did before it started, state only', async () => {
  const tid = tidOf(DEMO_JOURNEY.email), c = await signin(DEMO_JOURNEY.email, DEMO_JOURNEY.password);
  D.repo.mutate(tid, t => { t.verify.stage = 'released'; t.status = 'active'; t.rev++; });
  const S = (await c.get('/api/state')).data;
  assert.ok(!S.tenancy.locked);
  assert.equal(tenancyStatus(S), 'Active');
  const list = documentChecks(S);
  assert.ok(list.length > 0 && list.every(x => !x.canUpload));
  assert.ok(S.tenancy.verified.checks.every(x => !('answers' in x) && !('documents' in x)), 'no answers or files, the state only');
  const jordan = (await (await env.client().tenant()).get('/api/state')).data;
  assert.equal(tenancyStatus(jordan), 'Active');
  assert.deepEqual(documentChecks(jordan), [], 'no checks were asked of Jordan');
});
