import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, tenancyByAddress } from './helpers.js';
import { insuranceView, notifyDue, bal, addDays, T0, tags, nextAction, setInsuranceOn } from '../src/shared/domain.js';

setInsuranceOn(true); // insurance is switched off in the app for now; these tests keep it working for when it returns

let env;
before(async () => { env = await start(); });
after(() => env.close());

const pdf = () => Buffer.from('%PDF-1.4\n% schedule\n%%EOF\n', 'latin1').toString('base64');
const policy = (over = {}) => ({ provider: 'Test Cover (fictional)', number: 'TC-1', type: 'rent', start: addDays(T0(), -400), end: addDays(T0(), 200), notifyDays: 30, ...over });

test('the insurer clock starts at the first missed rent; cover that began later is flagged', () => {
  const day = '2026-10-01';
  const t = { status: 'active', rent: 100000, entries: [{ id: 'c1', type: 'charge', d: day, p: 100000 }], plans: [], rec: { msgs: [] },
    insurance: { policies: [{ id: 'p1', provider: 'A', type: 'rent', start: '2026-01-01', notifyDays: 31, contactDays: 14 }], claims: [] } };
  const v = insuranceView(t, '2026-10-20');
  assert.equal(v.first, day); assert.equal(v.state, 'to_notify');
  assert.deepEqual(notifyDue(v), { key: 'notify', label: 'Notify A', due: '2026-11-01', daysLeft: 12, done: false, kind: 'deadline' });
  assert.equal(v.deadlines.find(d => d.key === 'contact').due, '2026-10-15');
  t.insurance.policies[0].start = '2026-10-05';
  assert.equal(insuranceView(t, '2026-10-20').state, 'before_cover', 'arrears began before cover started');
  t.insurance.policies = [];
  assert.equal(insuranceView(t, '2026-10-20').state, 'uninsured');
  t.entries.push({ id: 'p', type: 'payment', d: '2026-10-10', p: -100000 });
  assert.equal(insuranceView(t, '2026-10-20').state, 'clear');
});

test('the tenant never sees insurance and cannot use its routes', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const hg = (await t.get('/api/state')).data.tenancy;
  assert.equal(hg.insurance, undefined);
  assert.ok((await tenancyByAddress(o, '12 Hawthorn')).insurance.policies.length, 'the landlord sees it');
  assert.equal((await t.post(`/api/tenancies/${hg.id}/policies`, policy())).status, 404);
  const claim = (await tenancyByAddress(o, '12 Hawthorn')).insurance.claims[0];
  assert.equal((await t.post(`/api/tenancies/${hg.id}/claims/${claim.id}/notes`, { text: 'hello' })).status, 404);
  // A policy schedule is the landlord's own file.
  const up = await o.post(`/api/tenancies/${hg.id}/documents`, { kind: 'policy', name: 'Schedule.pdf', data: pdf() });
  assert.equal(up.status, 200);
  assert.equal((await t.get(`/api/tenancies/${hg.id}/documents/${up.data.document.id}`)).status, 404);
  assert.ok(!(await t.get('/api/state')).data.tenancy.documents.some(d => d.kind === 'policy'));
});

test('policies are checked before they are saved', async () => {
  const o = await env.client().owner();
  const ch = await tenancyByAddress(o, '5 Chapel');
  const P = `/api/tenancies/${ch.id}/policies`;
  assert.equal((await o.post(P, policy({ notifyDays: '' }))).status, 400, 'the notice period is required');
  assert.equal((await o.post(P, policy({ end: addDays(T0(), -500) }))).status, 400, 'end before start');
  assert.equal((await o.post(P, policy({ lateExcessDays: 10 }))).status, 400, 'excess period shorter than notice');
  assert.equal((await o.post(P, policy({ provider: '' }))).status, 400);
  const r = await o.post(P, policy());
  assert.equal(r.status, 200);
  const id = r.data.result.id;
  assert.equal((await o.put(`${P}/${id}`, policy({ notifyDays: 60 }))).status, 200);
  assert.equal((await tenancyByAddress(o, '5 Chapel')).insurance.policies.find(p => p.id === id).notifyDays, 60);
  assert.equal((await o.post(`${P}/${id}/remove`)).status, 200);
});

test('notifying the insurer opens a claim; insurer money never changes what the tenant owes', async () => {
  const o = await env.client().owner();
  let f4 = await tenancyByAddress(o, 'Flat 4');
  const v = insuranceView(f4);
  assert.equal(v.state, 'to_notify');
  assert.ok(tags(f4).some(([l]) => /^(Notify insurer|Insurer notice)/.test(l)));
  assert.match(nextAction(f4), /^Notify Aire Rent Protect/);
  const C = `/api/tenancies/${f4.id}/claims`;
  assert.equal((await o.post(C, { date: addDays(T0(), 1), method: 'email', reference: 'X' })).status, 400, 'not in the future');
  assert.equal((await o.post(C, { date: addDays(v.first, -1), method: 'email', reference: 'X' })).status, 400, 'not before the shortfall');
  assert.equal((await o.post(C, { date: T0(), method: 'email' })).status, 400, 'a reference is required');
  const n = await o.post(C, { date: T0(), method: 'email', reference: 'ARP-C-1' });
  assert.equal(n.status, 200);
  assert.equal(n.data.result.late, T0() > addDays(v.first, 45));
  assert.equal((await o.post(C, { date: T0(), method: 'email', reference: 'again' })).status, 409, 'one claim per arrears');
  f4 = await tenancyByAddress(o, 'Flat 4');
  const claim = f4.insurance.claims[0], owed = bal(f4);
  assert.equal(notifyDue(insuranceView(f4)), null, 'the notice deadline is done');
  assert.equal((await o.post(`${C}/${claim.id}/payments`, { amount: 500, date: T0() })).status, 409, 'accept first');
  assert.equal((await o.post(`${C}/${claim.id}/decision`, { decision: 'accepted', date: T0(), excess: 100 })).status, 200);
  assert.equal((await o.post(`${C}/${claim.id}/payments`, { amount: 500, date: T0(), reference: 'BACS1' })).status, 200);
  assert.equal((await o.post(`${C}/${claim.id}/payments`, { amount: 500, date: T0(), reference: 'BACS1' })).status, 409, 'duplicate');
  f4 = await tenancyByAddress(o, 'Flat 4');
  assert.equal(bal(f4), owed, "the tenant's balance is unchanged");
  const after = insuranceView(f4);
  assert.equal(after.received, 50000); assert.equal(after.excess, 10000); assert.equal(after.cashGap, owed - 50000);
  assert.equal((await o.post(`/api/tenancies/${f4.id}/policies/${claim.policyId}/remove`)).status, 409, 'a policy with a claim is kept');
});

test('an insurer that must approve plans blocks the landlord until approval is recorded', async () => {
  const o = await env.client().owner();
  let f4 = await tenancyByAddress(o, 'Flat 4');
  const p = f4.insurance.policies[0], claim = f4.insurance.claims[0];
  assert.equal((await o.put(`/api/tenancies/${f4.id}/policies/${p.id}`, { ...p, planApproval: true })).status, 200);
  const cur = f4.plans.slice(-1)[0];
  const plan = { extra: 5000, first: addDays(T0(), 7), review: addDays(T0(), 90), expectedVersion: cur ? cur.v : '' };
  const r = await o.post(`/api/tenancies/${f4.id}/plans`, plan);
  assert.equal(r.status, 409); assert.match(r.data.error, /approve a repayment plan/);
  assert.equal((await o.post(`/api/tenancies/${f4.id}/claims/${claim.id}/approval`, { kind: 'plan', date: T0(), reference: 'ok' })).status, 200);
  const ok = await o.post(`/api/tenancies/${f4.id}/plans`, plan);
  assert.notEqual(ok.status, 409, JSON.stringify(ok.data));
});

test('legal cover that needs approval asks before a solicitor is named, unless the landlord goes ahead without it', async () => {
  const o = await env.client().owner();
  const hg = await tenancyByAddress(o, '12 Hawthorn');
  const R = `/api/tenancies/${hg.id}/legal/reviewer`;
  const r = await o.put(R, { name: 'Alex Moor', role: 'Housing solicitor' });
  assert.equal(r.status, 409); assert.match(r.data.error, /legal/i);
  assert.equal((await o.put(R, { name: 'Alex Moor', role: 'Housing solicitor', withoutCover: true })).status, 200);
  assert.ok((await tenancyByAddress(o, '12 Hawthorn')).audit.some(a => /may not be covered/i.test(a.text || a.msg || '')));
});

test('insurer reminders go to the landlord once each', async () => {
  const { db, insurance } = env.app.deps;
  const count = () => db.get(`SELECT COUNT(*) n FROM outbox WHERE kind = 'owner-insurance'`).n;
  insurance.sendReminders();
  const n = count();
  assert.ok(n >= 1, 'the renewal on 5 Chapel Street is due a reminder');
  insurance.sendReminders();
  assert.equal(count(), n, 'no duplicates');
  assert.ok(!db.all(`SELECT recipient FROM outbox WHERE kind = 'owner-insurance'`).some(r => /alex\.k|morgan|jordan/i.test(r.recipient)), 'never sent to tenants');
});
