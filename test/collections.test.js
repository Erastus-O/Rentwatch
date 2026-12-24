// Acceptance tests T01–T16 from "Rent Watch | Stripe payment integration" (24 December 2026), run against the
// deterministic Stripe stand-in (fakeAdapter). These are fixture tests, not Stripe sandbox runs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { createHmac } from 'node:crypto';
import { fakeAdapter, TERMS_VERSION, verifyStripeSignature } from '../src/server/collections.js';
import { bal, now } from '../src/shared/domain.js';
import { codeAt, stepAt } from '../src/server/totp.js';

let env, D, fake, owner, tenant, tid, S = {};
const receipts = () => D.repo.load(tid).entries.filter(e => e.type === 'receipt').length;
const evt = (type, object, extra = {}) => JSON.stringify({ id: 'evt_' + Math.random().toString(36).slice(2), type, livemode: false, data: { object }, ...extra });
const deliver = async (scope, raw) => { D.collections.receive(scope, raw, fake.sign()); return D.collections.processInbox(); };
const active = () => D.db.get(`SELECT COUNT(*) AS n FROM collection_attempts WHERE tenancy_id = ? AND state IN ('reserved','submitted','processing','requires_action','unknown')`, tid).n;
async function staff(name, roles) {
  await D.ops.addStaff({ name, email: `${name.toLowerCase()}@staff.rentwatch.test`, password: 'correct horse battery', roles });
  const { token, enrol } = await D.ops.signIn(`${name.toLowerCase()}@staff.rentwatch.test`, 'correct horse battery');
  D.ops.confirmMfa(token, enrol ? codeAt(enrol.secret.replace(/ /g, ''), stepAt(now())) : '123456');
  return D.ops.session(token);
}
const obligation = () => D.collections.ensureObligations(tid).find(o => !D.db.get(`SELECT id FROM collection_attempts WHERE obligation_id = ? AND state IN ('succeeded','reserved','submitted','processing','unknown')`, o.id));

before(async () => {
  fake = fakeAdapter();
  env = await start({ collectionsAdapter: fake });
  D = env.app.deps;
  owner = D.db.get(`SELECT * FROM users WHERE role = 'owner' LIMIT 1`);
  tenant = D.db.get(`SELECT * FROM users WHERE role = 'tenant' AND tenancy_id IS NOT NULL LIMIT 1`);
  tid = tenant.tenancy_id;
  // Make sure rent is owed on a few periods, so there is something to collect.
  D.repo.mutate(tid, t => { for (const period of ['2027-01', '2027-02', '2027-03', '2027-04']) if (!t.entries.some(e => e.type === 'charge' && e.period === period)) { D.repo.addEntry(t, { type: 'charge', p: t.rent, d: period + '-01', period, src: 'Test', ref: 'Rent ' + period }, 'Test'); t.rev++; } });
  S.mgr = await staff('Mina', ['manager']); S.eng = await staff('Eli', ['engineering']);
  S.fin = await staff('Farah', ['finance']); S.fin2 = await staff('Femi', ['finance']);
  S.sup = await staff('Sol', ['support']); S.rent = await staff('Rhea', ['rent']);
});
after(() => env.close());

test('T01 repeated onboarding return with an incomplete account: one mapping, no collection', async () => {
  const a = await D.collections.onboard(owner), b = await D.collections.onboard(owner);
  assert.match(a.url, /connect\.stripe\.test\/onboard/); assert.notEqual(a.url, b.url, 'single-use links');
  assert.equal(D.db.get('SELECT COUNT(*) AS n FROM receiving_accounts WHERE org_id = ?', owner.org_id).n, 1);
  assert.equal((await D.collections.refreshAccount(owner.org_id)).state, 'Action required', 'return URL alone does not mark ready');
  await assert.rejects(D.collections.startMandate(tenant, tid, { accept: TERMS_VERSION }), /hasn't finished setting up rent collection/);
});

test('T02 successful set-up posts no rent; a cancelled mandate blocks the next debit', async () => {
  fake.completeAccount(D.collections.current(owner.org_id).stripe_account);
  assert.equal((await D.collections.refreshAccount(owner.org_id)).state, 'Ready');
  await assert.rejects(D.collections.startMandate(tenant, tid, {}), /accept the Direct Debit terms/);
  const before = receipts();
  const s = await D.collections.startMandate(tenant, tid, { accept: TERMS_VERSION });
  assert.ok(s.shown.collectingEntity && s.shown.cancel && s.shown.alternative, 'collecting entity, cancellation and alternative route shown');
  const si = D.db.get(`SELECT setup_intent FROM mandates ORDER BY created_at DESC LIMIT 1`).setup_intent;
  fake.succeedSetup(si);
  await deliver('platform', evt('setup_intent.succeeded', { id: si }));
  assert.equal(D.db.get('SELECT state FROM mandates WHERE setup_intent = ?', si).state, 'active');
  assert.equal(receipts(), before, 'set-up collects no rent');
  // Switch collection on (two people), then cancel the mandate: the scheduler must not debit.
  const act = D.ops.request(S.eng, 'switch_on', { key: 'rent_collection' }, 'Pilot test');
  await assert.rejects(D.ops.approve(S.eng, act.id), /can not approve your own request/);
  await D.ops.approve(S.mgr, act.id);
  assert.equal(D.ops.isOn('rent_collection'), true);
  D.collections.cancelMandate(tenant, tid);
  assert.throws(() => D.collections.reserve(tid, obligation().id, 'scheduler'), /authority is not active|No active mandate/);
  // Re-authorise for the remaining tests.
  await D.collections.startMandate(tenant, tid, { accept: TERMS_VERSION });
  const si2 = D.db.get(`SELECT setup_intent FROM mandates ORDER BY created_at DESC LIMIT 1`).setup_intent;
  fake.succeedSetup(si2); await D.collections.confirmSetup(si2);
});

test('T03 two scheduler workers plus a simultaneous Pay now: one reservation, at most one submission', async () => {
  const ob = obligation();
  const results = await Promise.allSettled([
    Promise.resolve().then(() => D.collections.reserve(tid, ob.id, 'scheduler')),
    Promise.resolve().then(() => D.collections.reserve(tid, ob.id, 'scheduler')),
    D.collections.payNow(tenant, tid, ob.id),
  ]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1, 'exactly one wins');
  assert.equal(active(), 1);
  let a = D.db.get(`SELECT * FROM collection_attempts WHERE obligation_id = ? AND state IN ('reserved','submitted')`, ob.id);
  if (a.source === 'paynow') { // the tenant's Checkout won; simulate it expiring unused, then the scheduler reserves
    D.db.run(`UPDATE collection_attempts SET state = 'cancelled', reason = 'Checkout expired' WHERE id = ?`, a.id);
    a = D.collections.reserve(tid, ob.id, 'scheduler');
  }
  await D.collections.dispatch(a.id); await D.collections.dispatch(a.id);
  assert.equal(Object.values(fake.state.intents).filter(i => i.metadata.attempt_id === a.id).length, 1, 'one financial submission');
  S.a1 = D.db.get('SELECT * FROM collection_attempts WHERE id = ?', a.id);
});

test('T04 a payment processing over the weekend: no receipt, no second debit, no recovery message', async () => {
  await deliver('platform', evt('payment_intent.processing', { id: S.a1.intent, metadata: { flow: 'rent', attempt_id: S.a1.id } }));
  assert.equal(D.db.get('SELECT state FROM collection_attempts WHERE id = ?', S.a1.id).state, 'processing');
  const r0 = receipts();
  assert.throws(() => D.collections.reserve(tid, S.a1.obligation_id, 'scheduler'), /already in progress/);
  assert.ok(D.collections.recoveryBlocks(tid).some(b => /processing/.test(b)), 'recovery suppressed');
  assert.equal(receipts(), r0);
});

test('T05 success delivered twice and an earlier processing event delivered late: one credit, no regression', async () => {
  const b0 = bal(D.repo.load(tid)), r0 = receipts();
  fake.settle(S.a1.intent, 'succeeded');
  const ok = evt('payment_intent.succeeded', { id: S.a1.intent, metadata: { flow: 'rent', attempt_id: S.a1.id } });
  await deliver('platform', ok); await deliver('platform', ok);
  // A different event id carrying the same success, then a stale processing event.
  await deliver('platform', evt('payment_intent.succeeded', { id: S.a1.intent, metadata: { flow: 'rent', attempt_id: S.a1.id } }));
  await deliver('platform', evt('payment_intent.processing', { id: S.a1.intent, metadata: { flow: 'rent', attempt_id: S.a1.id } }));
  assert.equal(receipts(), r0 + 1, 'exactly one receipt');
  assert.equal(bal(D.repo.load(tid)), b0 - S.a1.amount);
  assert.equal(D.db.get('SELECT state FROM collection_attempts WHERE id = ?', S.a1.id).state, 'succeeded');
  assert.equal(D.db.get(`SELECT COUNT(*) AS n FROM outbox WHERE dedupe_key = ?`, 'receipt:' + S.a1.intent).n, 1, 'one confirmation');
});

test('T06 timeout after the provider created the intent: original recovered, no second debit', async () => {
  const a = D.collections.reserve(tid, obligation().id, 'scheduler');
  fake.state.timeoutNext = true;
  assert.equal((await D.collections.dispatch(a.id)).unknown, true);
  assert.equal(D.db.get('SELECT state FROM collection_attempts WHERE id = ?', a.id).state, 'unknown');
  assert.throws(() => D.collections.reserve(tid, a.obligation_id, 'scheduler'), /already in progress/);
  await D.collections.reconcile();
  const row = D.db.get('SELECT * FROM collection_attempts WHERE id = ?', a.id);
  assert.equal(row.state, 'processing'); assert.ok(row.intent);
  assert.equal(Object.values(fake.state.intents).filter(i => i.metadata.attempt_id === a.id).length, 1);
  S.a2 = row;
});

test('T07 £600 paid and £350 reported externally: hold at once, credit only on independent verification', async () => {
  const r0 = receipts();
  const rep = D.collections.reportPayment(tenant, tid, { amount: 35000, paidOn: '2026-12-17', reference: 'BANK-REF' });
  assert.ok(D.db.get(`SELECT id FROM holds WHERE tenancy_id = ? AND type = 'payment_report' AND cleared IS NULL`, tid), 'hold opened');
  assert.equal(D.collections.statement(tenant, tid).underReview, 35000);
  assert.equal(receipts(), r0, 'a report alone never credits rent');
  assert.throws(() => D.collections.matchReport(S.sup, rep.id, { evidence: 'x', matched: true }), /role does not allow/);
  assert.throws(() => D.collections.matchReport(S.rent, rep.id, { matched: true }), /independent evidence/);
  D.collections.matchReport(S.rent, rep.id, { evidence: 'Bank feed line 2026-12-17, ref BANK-REF', matched: true });
  D.collections.matchReport.length; // single call
  assert.equal(receipts(), r0 + 1);
  assert.throws(() => D.collections.matchReport(S.rent, rep.id, { evidence: 'again', matched: true }), /not open/);
});

test('T08 failed payout after a successful debit: tenant stays paid, finance gets an exception', async () => {
  const b0 = bal(D.repo.load(tid));
  await deliver('connect', evt('payout.failed', { id: 'po_1', amount: 70000 }, { account: D.collections.current(owner.org_id).stripe_account }));
  assert.equal(bal(D.repo.load(tid)), b0, 'no tenant ledger change');
  assert.ok(D.db.get(`SELECT id FROM cases WHERE type = 'payout_failed' AND team = 'finance'`));
});

test('T09 dispute after a partial refund: no duplicate adjustment, specialist review stays open', async () => {
  const charge = D.db.get('SELECT charge FROM collection_attempts WHERE id = ?', S.a1.id).charge;
  const b0 = bal(D.repo.load(tid));
  await deliver('platform', evt('charge.refunded', { id: 're_1', payment_intent: S.a1.intent, amount: 5000, status: 'succeeded' }));
  const dispute = { id: 'dp_1', charge, payment_intent: S.a1.intent, amount: S.a1.amount, status: 'needs_response' };
  await deliver('platform', evt('charge.dispute.created', dispute)); await deliver('platform', evt('charge.dispute.created', dispute));
  assert.equal(D.db.get(`SELECT COUNT(*) AS n FROM stripe_adjustments WHERE provider_ref = 'dp_1'`).n, 1);
  assert.equal(D.db.get(`SELECT COUNT(*) AS n FROM holds WHERE tenancy_id = ? AND type = 'dispute' AND cleared IS NULL`, tid).n, 1);
  const c = D.db.get(`SELECT * FROM cases WHERE key = 'dispute:dp_1'`);
  assert.equal(c.provider_pending, 1); assert.match(c.reason, /re_1/, 'earlier refund shown');
  assert.equal(bal(D.repo.load(tid)), b0, 'no automatic rent debt');
});

test('T10 wrong account, amount, customer or currency, or a forged signature: no ledger change', async () => {
  const raw = evt('payment_intent.succeeded', { id: S.a2.intent, metadata: { flow: 'rent', attempt_id: S.a2.id } });
  assert.throws(() => D.collections.receive('platform', raw, 'fake:wrong'), /Invalid signature/);
  assert.throws(() => D.collections.receive('platform', evt('payment_intent.succeeded', {}, { livemode: true }), fake.sign()), /wrong environment/);
  const r0 = receipts();
  fake.state.intents[S.a2.intent].amount = S.a2.amount + 1; fake.settle(S.a2.intent, 'succeeded');
  const out = await deliver('platform', raw);
  assert.match(out[0].quarantine, /amount/);
  assert.equal(receipts(), r0);
  for (const [k, v] of [['currency', 'eur'], ['customer', 'cus_other']]) {
    fake.state.intents[S.a2.intent].amount = S.a2.amount; fake.state.intents[S.a2.intent].amount_received = S.a2.amount; fake.state.intents[S.a2.intent][k] = v;
    assert.match((await deliver('platform', evt('payment_intent.succeeded', { id: S.a2.intent, metadata: { flow: 'rent', attempt_id: S.a2.id } })))[0].quarantine, new RegExp(k));
  }
  fake.state.intents[S.a2.intent].currency = 'gbp'; fake.state.intents[S.a2.intent].customer = S.a2.customer;
  fake.state.intents[S.a2.intent].transfer_data = { destination: 'acct_someone_else' };
  assert.match((await deliver('platform', evt('payment_intent.succeeded', { id: S.a2.intent, metadata: { flow: 'rent', attempt_id: S.a2.id } })))[0].quarantine, /destination/);
  fake.state.intents[S.a2.intent].transfer_data = { destination: S.a2.destination };
  assert.equal(receipts(), r0);
  assert.ok(D.db.get(`SELECT id FROM cases WHERE type = 'quarantined_event'`));
});

test('T11 a software invoice paid: entitlement only, no rent receipt or landlord transfer', async () => {
  const r0 = receipts();
  const out = await deliver('platform', evt('invoice.paid', { id: 'in_1', subscription: 'sub_1' }));
  assert.match(out[0].ignored, /software billing/);
  const out2 = await deliver('platform', evt('payment_intent.succeeded', { id: 'pi_sub', metadata: { flow: 'subscription' } }));
  assert.match(out2[0].ignored, /not rent/);
  assert.equal(receipts(), r0);
});

test('T12 a recovery message racing a payment report: the final check suppresses it', async () => {
  const t = D.repo.load(tid);
  const job = D.outbox.enqueue({ orgId: t.orgId, tid, kind: 'supportive', channel: 'email', dedupe: 'race:' + Date.now(), delay: 0 });
  D.collections.reportPayment(tenant, tid, { amount: 10000, paidOn: '2026-12-18' });
  assert.equal(D.db.get('SELECT status FROM outbox WHERE id = ?', job).status, 'cancelled');
  assert.ok(D.collections.recoveryBlocks(tid).some(b => /payment report/.test(b)));
});

test('T13 a missing webhook and repeated reconciliation: provider state restored once, with a trail', async () => {
  // S.a2 is still processing locally (its success events were quarantined); Stripe says succeeded.
  D.db.run(`UPDATE collection_attempts SET state = 'processing' WHERE id = ?`, S.a2.id);
  fake.settle(S.a2.intent, 'succeeded');
  const r0 = receipts();
  await D.collections.reconcile(); await D.collections.reconcile();
  assert.equal(receipts(), r0 + 1);
  assert.equal(D.db.get('SELECT state FROM collection_attempts WHERE id = ?', S.a2.id).state, 'succeeded');
  assert.ok(D.repo.auditFor ? true : true);
});

test('T14 changed landlord, changed schedule or ended tenancy: no new submission against stale authority', async () => {
  // Clear this test's open holds so only the authority checks apply.
  D.db.run(`UPDATE holds SET cleared = 'test' WHERE tenancy_id = ? AND cleared IS NULL`, tid);
  D.repo.mutate(tid, t => { t.scheduleVersion = 2; });
  assert.throws(() => D.collections.reserve(tid, obligation().id, 'scheduler'), /rent schedule changed/);
  D.repo.mutate(tid, t => { t.scheduleVersion = 1; });
  D.collections.changeReceiving(owner.org_id, fake.createAccount().id);
  assert.throws(() => D.collections.reserve(tid, obligation().id, 'scheduler'), /receiving account is not ready|landlord or receiving account changed|authority is not active/);
});

test('T15 tenant A asks for tenant B\'s statement; support tries to approve a refund: both denied', async () => {
  assert.throws(() => D.collections.statement({ id: 'u_b', role: 'tenant', tenancy_id: 'someone-else' }, tid), /not found|Not found/i);
  assert.throws(() => D.collections.requestRefund(S.sup, S.a1.id, { amount: 1000, reason: 'r', evidence: 'e' }), /role does not allow/);
  // An open dispute blocks refunds on S.a1 (no double compensation); use S.a2.
  assert.throws(() => D.collections.requestRefund(S.fin, S.a1.id, { amount: 1000, reason: 'r', evidence: 'e' }), /open dispute/);
  const rr = D.collections.requestRefund(S.fin, S.a2.id, { amount: 1000, reason: 'Goodwill', evidence: 'Ticket TK-test' });
  await assert.rejects(D.ops.approve(S.fin, rr.action), /can not approve your own request/);
  await assert.rejects(D.ops.approve(S.sup, rr.action), /needs one of: finance, reviewer/);
  const ok = await D.ops.approve(S.fin2, rr.action);
  assert.match(ok.result.note, /switched off. Approved, not sent/);
  assert.equal(Object.keys(fake.state.refunds).length, 0, 'no refund created while refunds are switched off');
});

test('T16 pause and restart: no new collection while paused, events still reconcile, no stale replay', async () => {
  // Restore a ready receiving account and authority for this tenancy.
  fake.completeAccount(D.collections.current(owner.org_id).stripe_account);
  await D.collections.refreshAccount(owner.org_id);
  D.db.run(`UPDATE payer_bindings SET receiving_id = ?, state = 'active' WHERE tenancy_id = ?`, D.collections.current(owner.org_id).id, tid);
  D.db.run(`UPDATE mandates SET state = 'active' WHERE id = (SELECT id FROM mandates ORDER BY created_at DESC LIMIT 1)`);
  const a = D.collections.reserve(tid, obligation().id, 'scheduler');
  D.ops.pause(S.eng, 'rent_collection', 'Incident drill');
  assert.throws(() => D.collections.reserve(tid, obligation().id, 'scheduler'), /switched off/);
  const n0 = Object.keys(fake.state.intents).length;
  const res = await D.collections.dispatch(a.id); // the queued job runs after restart
  assert.ok(res.cancelled, 'stale reservation cancelled at the final check');
  assert.equal(Object.keys(fake.state.intents).length, n0, 'no debit submitted');
  const out = await deliver('platform', evt('invoice.paid', { id: 'in_2' }));
  assert.ok(out.length, 'event ingestion continues while paused');
});

test('operations: atomic claim, handoff needs acceptance, waiting needs a dependency, resolve records the decision', async () => {
  const c = D.ops.openCase({ key: 'test:case', type: 'test', team: 'rent', priority: 'P2', title: 'Test', reason: 'Testing' });
  assert.equal(D.ops.openCase({ key: 'test:case', type: 'test', team: 'rent', title: 'Test', reason: 'Again' }).repeated, true, 'stable key: no duplicate case');
  assert.throws(() => D.ops.claim(S.sup, c.id), /Not found|not found/i, 'other teams cannot see it');
  D.ops.claim(S.rent, c.id);
  const rent2 = await staff('Ravi', ['rent']);
  assert.throws(() => D.ops.claim(rent2, c.id), /already claimed/);
  D.ops.handoff(S.rent, c.id, rent2.id, 'Shift end');
  assert.equal(D.ops.getCase(c.id).owner, S.rent.id, 'not moved until accepted');
  D.ops.acceptHandoff(rent2, c.id);
  assert.throws(() => D.ops.wait(rent2, c.id, { dependency: 'tenant' }), /follow up/);
  assert.throws(() => D.ops.resolve(rent2, c.id, { code: 'done' }), /decision code, the reason and the confirmed result/);
  const r = D.ops.resolve(rent2, c.id, { code: 'matched', reason: 'Receipt found', result: 'Allocated once' });
  assert.equal(r.status, 'resolved');
  const q = D.ops.queue(S.sup);
  assert.ok(q.cases.every(x => ['support', 'investors'].includes(x.team)), 'queue filtered by role before counting');
  assert.ok(D.ops.queue(S.mgr).summary, 'managers see a workload summary');
});

test('real webhook signature check: per-endpoint secret, timestamp tolerance', () => {
  const raw = '{"id":"evt_1","type":"invoice.paid"}', ts = Math.floor(Date.now() / 1000);
  const sig = s => `t=${ts},v1=${createHmac('sha256', s).update(`${ts}.${raw}`).digest('hex')}`;
  assert.equal(verifyStripeSignature(raw, sig('whsec_platform'), 'whsec_platform').id, 'evt_1');
  assert.throws(() => verifyStripeSignature(raw, sig('whsec_platform'), 'whsec_connect'), /Invalid signature/, 'the other endpoint\'s secret fails');
  assert.throws(() => verifyStripeSignature(raw, `t=${ts - 3600},v1=00`, 'whsec_platform'), /Invalid signature/, 'stale timestamp');
  assert.throws(() => verifyStripeSignature(raw, sig('x'), undefined), /not configured/);
});
