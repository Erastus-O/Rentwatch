// FRD release tests 1 to 6, run against the real HTTP API.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, advance, tenancyByAddress } from './helpers.js';
import { DEMO } from '../src/server/seed.js';
import { addDays, T0 } from '../src/shared/domain.js';

let env;
before(async () => { env = await start(); });
after(() => env.close());

test('release 1: replayed due events and payment events create one charge and one receipt', async () => {
  const o = await env.client().owner();
  const t = await tenancyByAddress(o, '5 Chapel');
  const charges = t.entries.filter(e => e.type === 'charge').length;
  env.app.deps.repo.syncAll(); env.app.deps.repo.syncAll();
  assert.equal((await tenancyByAddress(o, '5 Chapel')).entries.filter(e => e.type === 'charge').length, charges);

  const body = { amount: '10.00', date: T0(), ref: 'X1', source: 'Owner-confirmed bank statement' };
  assert.equal((await o.post(`/api/tenancies/${t.id}/entries`, body)).status, 400, 'idempotency key required');
  const a = await o.post(`/api/tenancies/${t.id}/entries`, body, { 'Idempotency-Key': 'k-1' });
  const b = await o.post(`/api/tenancies/${t.id}/entries`, body, { 'Idempotency-Key': 'k-1' });
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.equal(b.headers.get('idempotent-replay'), 'true');
  const after1 = await tenancyByAddress(o, '5 Chapel');
  assert.equal(after1.entries.filter(e => e.type === 'receipt' && e.ref === 'X1').length, 1);
  // A different key with identical details is caught as a probable duplicate.
  assert.equal((await o.post(`/api/tenancies/${t.id}/entries`, body, { 'Idempotency-Key': 'k-2' })).status, 409);

  // A signed billing webhook delivered twice grants one entitlement and one invoice.
  const { billing } = env.app.deps;
  const orgId = (await o.get('/api/state')).data.org.id;
  const raw = JSON.stringify({ id: 'evt_dup', type: 'invoice.paid', org: orgId, created: Date.now() });
  const sig = billing.sign(raw);
  for (let i = 0; i < 2; i++) {
    const r = await fetch(env.base + '/api/billing/webhook', { method: 'POST', headers: { 'RentWatch-Signature': sig }, body: raw });
    assert.equal(r.status, 200);
  }
  const s = (await o.get('/api/state')).data.org.billing;
  assert.equal(s.state, 'active');
  assert.equal(s.invoices.length, 1);
  const bad = await fetch(env.base + '/api/billing/webhook', { method: 'POST', headers: { 'RentWatch-Signature': 't=1,v1=00' }, body: raw });
  assert.equal(bad.status, 400, 'unsigned events are refused');
});

test('release 2: a dispute received while a reminder waits prevents dispatch; billing cannot override a hold', async () => {
  const o = await env.client().owner(), tn = await env.client().tenant();
  const t = await tenancyByAddress(o, '12 Hawthorn');
  assert.equal((await o.post(`/api/tenancies/${t.id}/messages`)).status, 400, 'one message only without review');
  await o.post(`/api/tenancies/${t.id}/messages/allow-repeat`, { reason: 'New month' });
  const q = await o.post(`/api/tenancies/${t.id}/messages`);
  assert.equal(q.status, 200, JSON.stringify(q.data));
  assert.equal((await tn.post(`/api/tenancies/${t.id}/tenant/dispute`, { text: 'I paid in November' })).status, 200);
  advance(120e3);
  env.app.deps.outbox.process();
  const job = env.app.deps.db.get('SELECT status FROM outbox WHERE id = ?', q.data.result.job);
  assert.equal(job.status, 'cancelled');
  const now1 = await tenancyByAddress(o, '12 Hawthorn');
  assert.ok(!now1.rec.msgs.some(m => m.job === q.data.result.job && m.status === 'sent'));
  // Changing billing does not lift the hold.
  await o.post('/api/demo/billing-event', { type: 'paid' });
  assert.equal((await o.post(`/api/tenancies/${t.id}/messages/allow-repeat`, { reason: 'x' })).status, 200);
  const blocked = await o.post(`/api/tenancies/${t.id}/messages`);
  assert.equal(blocked.status, 400);
  assert.match(blocked.data.error, /hold is active/);
  // Only an authorised review with reason and evidence clears it.
  const hold = (await tenancyByAddress(o, '12 Hawthorn')).holds.find(h => !h.cleared);
  assert.equal((await o.post(`/api/tenancies/${t.id}/holds/${hold.id}/clear`, { reason: 'Checked bank' })).status, 400);
  assert.equal((await o.post(`/api/tenancies/${t.id}/holds/${hold.id}/clear`, { reason: 'Checked bank', evidence: 'STMT-11', reviewer: 'Sam Patel' })).status, 200);
});

test('release 4: two simultaneous acceptances make one agreement; a stale counteroffer cannot replace it', async () => {
  const o = await env.client().owner(), tn = await env.client().tenant();
  const t = await tenancyByAddress(o, '12 Hawthorn');
  const p = t.plans.find(x => x.status === 'proposed');
  assert.equal((await o.post(`/api/tenancies/${t.id}/plans/${p.v}/accept`)).status, 403, 'proposer cannot accept own version');
  const [a, b] = await Promise.all([tn.post(`/api/tenancies/${t.id}/plans/${p.v}/accept`), tn.post(`/api/tenancies/${t.id}/plans/${p.v}/accept`)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  const after1 = await tenancyByAddress(o, '12 Hawthorn');
  assert.equal(after1.plans.filter(x => x.status === 'accepted').length, 1);
  assert.equal(after1.plans.find(x => x.status === 'accepted').baseline, 285000);
  const stale = await tn.post(`/api/tenancies/${t.id}/plans`, { extra: '50', first: addDays(T0(), 7), review: addDays(T0(), 60), expectedVersion: null });
  assert.equal(stale.status, 409);
  const counter = await tn.post(`/api/tenancies/${t.id}/plans`, { extra: '50', first: addDays(T0(), 7), review: addDays(T0(), 60), expectedVersion: p.v });
  assert.equal(counter.status, 409, 'an agreed plan needs a review before new terms');
  // Plans never add to the debt.
  assert.equal(after1.entries.reduce((s, e) => s + e.p, 0), 285000);
});

test('release 5: tenants see only their own records and never internal notes', async () => {
  const jordan = await env.client().tenant(), o = await env.client().owner();
  const hawthorn = await tenancyByAddress(o, '12 Hawthorn'), kirkstall = await tenancyByAddress(o, 'Flat 4');
  const morgan = env.client();
  const chk = await morgan.post('/api/invites/check', { code: DEMO.invite.code, postcode: 'ls31hs' });
  assert.equal(chk.status, 200);
  assert.equal((await morgan.post('/api/invites/accept', { code: DEMO.invite.code, postcode: 'LS3 1HS', email: 'morgan@example.com', password: 'morgan-pass-123', terms: true })).status, 200);
  assert.equal((await env.client().post('/api/invites/check', { code: DEMO.invite.code, postcode: 'LS3 1HS' })).status, 400, 'invite is single use');

  for (const path of [`/api/tenancies/${hawthorn.id}`, `/api/tenancies/${hawthorn.id}/statement.csv`]) assert.equal((await morgan.get(path)).status, 404);
  assert.equal((await morgan.post(`/api/tenancies/${hawthorn.id}/tenant/dispute`, { text: 'x' })).status, 404);
  assert.equal((await jordan.post(`/api/tenancies/${hawthorn.id}/reconcile`)).status, 404, 'tenants cannot call owner actions');
  assert.equal((await jordan.post(`/api/tenancies/${hawthorn.id}/drafts`, { kind: 'notice' })).status, 404);

  const ms = (await morgan.get('/api/state')).data;
  assert.equal(ms.tenancy.id, kirkstall.id);
  assert.equal(ms.tenancies, undefined);
  const raw = JSON.stringify(ms);
  assert.ok(!raw.includes('No calls before 10am'), 'contact restrictions stay internal');
  assert.ok(!raw.includes('"legal"'), 'no legal workspace');
  assert.ok(!raw.includes('sent by bank transfer yesterday'), 'hold reasons stay internal');
  assert.ok(ms.tenancy.audit.every(a => a.vis === 'shared'));
  assert.ok(!JSON.stringify((await jordan.get('/api/state')).data).includes(kirkstall.id));
});

test('release 6: suspended orders and missing writs cannot advance; a confirmed return stops rent', async () => {
  const o = await env.client().owner();
  const t = await tenancyByAddress(o, '12 Hawthorn');
  const P = p => `/api/tenancies/${t.id}${p}`;
  const stage = async () => (await o.get(P(''))).data;
  const { legalStage } = await import('../src/shared/domain.js');
  const ev = async (type, data = {}) => o.post(P('/events'), { type, prior: legalStage(await stage()), ...data });

  // Clear blockers: current evidence and a reviewer.
  for (const k of ['terms', 'deposit', 'gas', 'eicr', 'epc', 'alarms'])
    assert.equal((await o.put(P('/evidence/' + k), { applies: true, ref: 'NEW-' + k, delivered: addDays(T0(), -1), review: addDays(T0(), 300), verifier: 'Ravi Shah', owner: 'Sam Patel' })).status, 200);
  assert.equal((await o.post(P('/drafts'), { kind: 'notice' })).status, 400, 'no reviewer yet');
  await o.put(P('/legal/reviewer'), { name: 'Alex Moor', role: 'Housing solicitor', withoutCover: true });
  assert.equal((await ev('service', { date: addDays(T0(), -30), method: 'hand delivery', recipient: 'Jordan Ellis', evidence: 'N215' })).status, 400, 'no service without approval');
  const d = await o.post(P('/drafts'), { kind: 'notice' });
  assert.equal(d.status, 200, JSON.stringify(d.data));
  assert.equal((await o.post(P(`/drafts/notice/${d.data.result.version}/approve`))).status, 200);
  assert.equal((await ev('service', { date: addDays(T0(), -30), method: 'hand delivery', recipient: 'Jordan Ellis', evidence: 'N215-1' })).status, 200);
  assert.equal((await ev('filing', { court: 'Leeds', ref: 'K1', date: T0(), route: 'PCOL' })).status, 400, 'claim pack first');
  assert.equal((await o.post(P('/drafts'), { kind: 'claim' })).status, 200);
  assert.equal((await ev('filing', { court: 'Leeds County Court', ref: 'K00LS123', date: T0(), route: 'PCOL', hc: true })).status, 200);
  assert.equal((await ev('outcome', { outcome: 'suspended', date: T0(), terms: '£950 rent plus £50 a month' })).status, 200);

  // Suspended order with maintained terms: no enforcement.
  assert.equal((await ev('check', { key: 'ck_enf', value: true })).status, 400);
  assert.equal((await ev('step', { key: 'warrant', evidence: 'N325-1' })).status, 400);
  assert.equal((await ev('breach', { evidence: 'Missed January payment', reviewer: 'Alex Moor' })).status, 200);

  // High Court route: a writ cannot be recorded before transfer and permission.
  assert.equal((await ev('route', { route: 'high' })).status, 200);
  for (const k of ['ck_enf', 'ck_occ', 'ck_nostay']) assert.equal((await ev('check', { key: k, value: true })).status, 200);
  const writ = await ev('step', { key: 'writ', evidence: 'W-1' });
  assert.equal(writ.status, 400);
  assert.match(writ.data.error, /earlier steps/);
  for (const k of ['transfer', 'permission', 'occnotice', 'costs', 'writ']) assert.equal((await ev('step', { key: k, evidence: 'REF-' + k })).status, 200, k);
  // A stale screen cannot move the case.
  assert.equal((await o.post(P('/events'), { type: 'appointment', prior: 'Court', officer: 'X', date: T0(), evidence: 'n' })).status, 409);
  assert.equal((await ev('appointment', { officer: 'Northern HCEO Ltd', date: T0(), evidence: 'Notice of eviction delivered' })).status, 200);
  assert.equal((await ev('return', { date: T0() })).status, 400, 'no return before confirmed possession');
  assert.equal((await ev('confirm-possession', { lastChecks: true, date: T0(), evidence: 'HCEO-CONF-1' })).status, 200);
  assert.equal((await ev('return', { date: T0(), keys: 'All keys', inventory: 'Done', belongings: 'None', deposit: 'Claim raised', forwarding: 'Email' })).status, 200);

  const before1 = (await stage()).entries.length;
  advance(70 * 864e5); // beyond the next two due dates
  env.app.deps.repo.syncAll();
  assert.equal((await o.get(P(''))).status, 401, 'sessions expire');
  await o.owner();
  const after1 = await stage();
  assert.equal(after1.status, 'returned');
  assert.equal(after1.entries.length, before1, 'no rent after a verified return');
  assert.equal(after1.entries.reduce((s, e) => s + e.p, 0), 285000, 'outstanding balance preserved');
});
