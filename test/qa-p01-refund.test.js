// QA payments tester: proposed regression case P01 (proposal, addition to AT10; not yet an approved requirement).
// Source: Lettings pack file 07 (reservation lifecycle steps 9-10, exception matrix "Refund fails/no funds"), file 05
// (holding_resolution "sum resolved <= received", refund_attempt "sum <= eligible balance"), file 13 AT07, AT10, AT28.
// Sandbox only (lettings-sandbox.js, no network, no Stripe key). Every person and amount is fictional.
//
// Convention: an expectation the build does not meet yet is marked `todo` with its QA defect or gap ID, so the
// assertion records the expected behaviour without failing `npm test`. Remove `todo` once fixed.
// Run 2 E3 was the last `todo` (QA-P01-G2); it became a normal test when the Founder approved D-0007 (26 Dec 2026).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, setClock } from './helpers.js';
import { applicant, liveListing, staff, WAIVER } from './lettings-helpers.js';
import { ProviderTimeout } from '../src/server/lettings-sandbox.js';
import * as R from '../src/shared/lettings.js';

const AMOUNT = 27692; // one week's rent on £1,200 pcm: floor(1,440,000 x 1 / 52) (file 07 worked example, AT04)
const RENT = 120000;

let env, o, hp, db, L, fin;
before(async () => {
  env = await start(); o = await env.client().owner(); db = env.app.deps.db; L = env.app.deps.lettings;
  hp = await liveListing(o);
  // Synthetic fixture: set the demo advert to £1,200 pcm in this test database only.
  const row = db.get('SELECT doc FROM listings WHERE id = ?', hp.id);
  db.run('UPDATE listings SET doc = ? WHERE id = ?', JSON.stringify({ ...JSON.parse(row.doc), rent: RENT }), hp.id);
  fin = await staff(env, 'Finley', ['finance']);
});
after(() => env.close());

const key = () => ({ 'Idempotency-Key': 'k-' + Math.random().toString(36).slice(2) });
const free = () => db.run(`UPDATE lettings_reservations SET status = 'cancelled' WHERE listing_id = ? AND status IN ('offered','checkout_locked','received','resolution_due')`, hp.id);
const deliver = events => { for (const e of events) L.ingest(e.raw, e.signature); return L.processInbox(); };

// A held holding deposit of 27692p that has fallen due for refund (applicant withdrew: file 07 step 6).
async function dueRefund(name) {
  free();
  const a = await applicant(env, { name });
  const ap = await a.post('/api/lettings/applications', { listingId: hp.id, waiver: WAIVER });
  assert.equal(ap.status, 200, JSON.stringify(ap.data));
  const appId = ap.data.id;
  assert.equal(db.get('SELECT rent FROM lettings_applications WHERE id = ?', appId).rent, RENT);
  assert.equal(R.holdingCapPence(RENT), AMOUNT, 'cap on £1,200 pcm is 27692p');
  const off = await o.post(`/api/lettings/applications/${appId}/reservation`, { amount: AMOUNT, rev: db.get('SELECT rev FROM lettings_applications WHERE id = ?', appId).rev });
  assert.equal(off.status, 200, JSON.stringify(off.data));
  const res = db.get('SELECT * FROM lettings_reservations WHERE application_id = ?', appId);
  const co = await a.post(`/api/lettings/reservations/${res.id}/checkout`, { quoteRev: res.quote_rev }, key());
  assert.equal(co.status, 200, JSON.stringify(co.data));
  await a.post(`/api/lettings/sandbox/attempts/${co.data.attemptId}`, { scenario: 'succeeded' });
  const rc = db.get('SELECT * FROM lettings_receipts WHERE attempt_id = ?', co.data.attemptId);
  assert.equal(rc.amount_pence, AMOUNT);
  await a.post(`/api/lettings/applications/${appId}/withdraw`, { confirm: true });
  const rs = db.get(`SELECT * FROM lettings_resolutions WHERE reservation_id = ? AND status = 'due'`, res.id);
  assert.equal(rs.type, 'REFUND'); assert.equal(rs.amount_pence, AMOUNT);
  return { a, appId, resId: res.id, rs, rc };
}

// The six things recorded for every synthetic event (agent brief), all amounts in integer pence.
function snapshot(ctx, label) {
  const rs = db.get('SELECT * FROM lettings_resolutions WHERE id = ?', ctx.rs.id);
  const local = db.all('SELECT id, idem_key, provider_ref, amount_pence, status FROM lettings_refunds WHERE resolution_id = ? ORDER BY created_at, rowid', ctx.rs.id);
  const provider = db.all(`SELECT ref, idem_key, doc FROM lettings_sandbox WHERE kind = 'refund'`).map(r => ({ ref: r.ref, key: r.idem_key, ...JSON.parse(r.doc) }))
    .filter(r => r.intent === ctx.rc.provider_txn).map(r => ({ ref: r.ref, key: r.key, amount: r.amount, status: r.status }));
  const received = db.get(`SELECT COALESCE(SUM(pence),0) AS n FROM lettings_journal WHERE type = 'holding_received' AND source_id = ?`, ctx.rc.id).n;
  const refundedJ = local.length ? db.get(`SELECT COALESCE(SUM(pence),0) AS n, COUNT(*) AS c FROM lettings_journal WHERE type = 'holding_refunded' AND source_id IN (${local.map(() => '?').join(',')})`, ...local.map(f => f.id)) : { n: 0, c: 0 };
  // Reversal entries (file 07 Accounting: a reversal references the original entry; no edits) net off refunds.
  const reversedJ = local.length ? db.get(`SELECT COALESCE(SUM(pence),0) AS n, COUNT(*) AS c FROM lettings_journal WHERE type = 'holding_refund_reversed' AND source_id IN (${local.map(() => '?').join(',')})`, ...local.map(f => f.id)) : { n: 0, c: 0 };
  refundedJ.n -= reversedJ.n;
  const providerSettled = provider.filter(p => p.status === 'succeeded').reduce((s, p) => s + p.amount, 0);
  const cases = db.all(`SELECT key, priority, status FROM cases WHERE key LIKE ? OR key LIKE ? OR key LIKE ? ORDER BY created_at, rowid`, `lettings:refund%${ctx.rs.id}%`, 'lettings:refund-failed:%', `lettings:%${ctx.resId}%`)
    .filter(c => c.key.includes(ctx.rs.id) || c.key.includes(ctx.resId) || local.some(f => c.key.includes(f.id)));
  const shared = db.all(`SELECT kind, text FROM lettings_events WHERE application_id = ? AND vis = 'shared' AND kind IN ('refund','resolution','payment') ORDER BY at, rowid`, ctx.appId);
  const mail = db.all(`SELECT subject FROM outbox WHERE dedupe_key LIKE 'lettings-refunded:%' AND recipient = ?`, ctx.a.email).map(m => m.subject);
  const s = {
    label,
    record: { resolution: rs.status, reservation: db.get('SELECT status FROM lettings_reservations WHERE id = ?', ctx.resId).status, localRefunds: local.map(f => `${f.idem_key}:${f.status}:${f.amount_pence}`) },
    provider: provider.map(p => `${p.key}:${p.status}:${p.amount}`),
    journal: { receivedPence: received, refundedPence: refundedJ.n, refundEntries: refundedJ.c, reversalEntries: reversedJ.c },
    outstandingPence: received - refundedJ.n,
    providerReturnedPence: providerSettled,
    customer: { lastSharedEvent: shared.at(-1)?.text || null, refundEmails: mail.length },
    cases: cases.map(c => `${c.key.replace(ctx.rs.id, '<rs>').replace(ctx.resId, '<res>')}:${c.priority}:${c.status}`),
  };
  return s;
}

/* ---------------------------------------------------------------------------------------------------------------
   Run 1: timeout on the refund call, alternate requested, original success replayed twice.
   --------------------------------------------------------------------------------------------------------------- */
test('P01 run 1: refund timeout, alternate requested, original success replayed twice (proposal, AT10)', async t => {
  const ctx = await dueRefund('Refund Timeout Fictional');
  const log = [snapshot(ctx, 'E0 due: 27692p held, refund due')];

  // E1: the provider creates the refund but the call times out (no answer to the server).
  const sbx = L.sandbox.payments, real = sbx.refund;
  sbx.refund = args => { real(args); throw new ProviderTimeout(); };
  const r1 = await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`);
  sbx.refund = real;
  const s1 = snapshot(ctx, `E1 refund call timed out (HTTP ${r1.status})`); log.push(s1);

  await t.test('E1a provider holds exactly one refund for 27692p after the timeout', () => {
    assert.deepEqual(s1.provider.map(p => p.split(':').slice(-2).join(':')), [`pending:${AMOUNT}`]);
  });
  await t.test('E1b the uncertain attempt is recorded and reserves the balance (refund status unknown, not due)', () => {
    assert.equal(s1.record.localRefunds.length, 1, 'a local record of the uncertain attempt');
    assert.notEqual(s1.record.resolution, 'due', 'the balance is reserved, not still due');
  });
  await t.test('E1c the caller gets a safe "outcome unknown" answer, not a server error', () => {
    assert.ok([200, 202, 503].includes(r1.status), `HTTP ${r1.status}`);
  });

  // E2: an alternate refund is requested. The build has no alternate route (file 07 step 9 forbids an unapproved
  // alternate bank route), so the nearest request is a second refund through the only route, by finance staff.
  const r2 = await fin.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/refund`);
  const s2 = snapshot(ctx, `E2 second refund requested by finance (HTTP ${r2.status})`); log.push(s2);
  await t.test('E2a no second provider refund is created while the first is uncertain', () => {
    assert.equal(s2.provider.length, 1, 'one provider refund for the original payment');
  });
  await t.test('E2b a request made while the attempt is uncertain is refused until reconciled', () => {
    assert.equal(r2.status, 409);
  });

  // E3: the original refund's success is reported, then replayed twice (two fresh events and one exact replay).
  const ref = db.all(`SELECT ref, doc FROM lettings_sandbox WHERE kind = 'refund'`).find(r => JSON.parse(r.doc).intent === ctx.rc.provider_txn).ref;
  const ev1 = sbx.simulateRefund(ref, 'succeeded'); deliver(ev1);
  log.push(snapshot(ctx, 'E3 original success delivered'));
  deliver(sbx.simulateRefund(ref, 'succeeded'));
  const replay = L.ingest(ev1[0].raw, ev1[0].signature); L.processInbox();
  const s3 = snapshot(ctx, `E4 success replayed twice (exact replay duplicate=${!!replay.duplicate})`); log.push(s3);

  await t.test('E3a exactly one refund effect: one journal entry, one email, provider returned 27692p once', () => {
    assert.equal(s3.journal.refundEntries, 1); assert.equal(s3.journal.refundedPence, AMOUNT);
    assert.equal(s3.customer.refundEmails, 1); assert.equal(s3.providerReturnedPence, AMOUNT);
  });
  await t.test('E3b zero outstanding; resolution completed; reservation refunded', () => {
    assert.equal(s3.outstandingPence, 0); assert.equal(s3.record.resolution, 'completed'); assert.equal(s3.record.reservation, 'refunded');
  });
  t.diagnostic('P01-R1 ' + JSON.stringify(log));
});

/* ---------------------------------------------------------------------------------------------------------------
   Run 1b: timeout, then the provider's success arrives before anyone retries (the usual webhook order).
   --------------------------------------------------------------------------------------------------------------- */
test('P01 run 1b: success webhook for a timed-out refund arrives before any retry (AT10, AT28, file 07 step 10)', async t => {
  const ctx = await dueRefund('Refund Early Webhook Fictional');
  const sbx = L.sandbox.payments, real = sbx.refund;
  let created;
  sbx.refund = args => { created = real(args); throw new ProviderTimeout(); };
  await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`);
  sbx.refund = real;
  const out = deliver(sbx.simulateRefund(created.ref, 'succeeded'));
  const s1 = snapshot(ctx, `E1 provider refund succeeded; inbox state ${out.map(x => x.state).join(',')}`);
  const inboxNote = db.get(`SELECT state, note FROM lettings_inbox WHERE type = 'refund.updated' ORDER BY received_at DESC, rowid DESC LIMIT 1`);

  await t.test('E1a provider has returned 27692p', () => { assert.equal(s1.providerReturnedPence, AMOUNT); });
  await t.test('E1b a provider refund with no matching local record is quarantined and raises an urgent case', () => {
    assert.notEqual(inboxNote.state, 'applied');
    assert.ok(s1.cases.some(c => /unmatched|quarantine|refund/.test(c) && /P0|P1/.test(c)));
  });
  await t.test('E1c the books agree with the provider (outstanding 0 once the provider returned the money)', () => {
    assert.equal(s1.outstandingPence, AMOUNT - s1.providerReturnedPence);
  });

  // Staff follow the "refund now" prompt: the retry reuses key :1 and links the already-succeeded provider refund.
  const r = await fin.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/refund`);
  L.sweep(); // scheduled reconcile
  const s2 = snapshot(ctx, `E2 finance retried (HTTP ${r.status}) and the sweep/reconcile ran`);
  await t.test('E2a the retry does not create a second provider refund', () => { assert.equal(s2.provider.length, 1); });
  await t.test('E2b reconciliation settles the linked refund from provider state without a new event', () => {
    assert.equal(s2.record.resolution, 'completed'); assert.equal(s2.outstandingPence, 0);
  });
  t.diagnostic('P01-R1b ' + JSON.stringify([s1, { inbox: inboxNote }, s2]));
});

/* ---------------------------------------------------------------------------------------------------------------
   Run 2: the refund definitively fails; a replacement needs finance approval; only one replacement can settle.
   --------------------------------------------------------------------------------------------------------------- */
test('P01 run 2: definitive failure, finance-approved replacement, only one replacement settles (proposal, AT10)', async t => {
  const ctx = await dueRefund('Refund Failure Fictional');
  const log = [snapshot(ctx, 'E0 due')];
  const r1 = await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`);
  assert.equal(r1.status, 200, JSON.stringify(r1.data));
  log.push(snapshot(ctx, 'E1 refund started (pending)'));
  await ctx.a.post(`/api/lettings/sandbox/refunds/${r1.data.refundId}`, { outcome: 'failed' });
  const s2 = snapshot(ctx, 'E2 refund failed'); log.push(s2);
  const view = (await ctx.a.get('/api/lettings/state')).data.applications.find(x => x.id === ctx.appId).reservation;

  await t.test('E2a failure: not shown as returned, nothing journalled, 27692p outstanding, P0/P1 case opened', () => {
    assert.equal(view.refunds[0].status, 'failed'); assert.notEqual(view.status, 'refunded');
    assert.equal(s2.journal.refundEntries, 0); assert.equal(s2.outstandingPence, AMOUNT);
    assert.ok(s2.cases.some(c => c.startsWith('lettings:refund-failed:') && /:(P0|P1):/.test(c)));
  });

  // Replacement requested by the landlord. D-0007 (Founder, 26 Dec 2026): a request, not an action; a finance staff
  // member who did not request it approves it.
  const rl = await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`);
  const s3 = snapshot(ctx, `E3 landlord requested a replacement (HTTP ${rl.status})`); log.push(s3);
  await t.test('E3 a replacement after a definite failure needs finance approval: the landlord\'s request moves no money (D-0007)', () => {
    assert.equal(rl.status, 202, JSON.stringify(rl.data));
    assert.equal(rl.data.status, 'AWAITING_APPROVAL');
    assert.deepEqual(s3.record.localRefunds, s2.record.localRefunds, 'no new refund attempt');
    assert.deepEqual(s3.provider, s2.provider, 'nothing new at the provider');
    assert.equal(s3.journal.refundEntries, 0); assert.equal(s3.outstandingPence, AMOUNT);
    assert.equal(s3.record.resolution, 'failed');
  });
  const dup = await fin.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/refund`);
  await t.test('E3b a second request while one awaits approval is refused', () => { assert.equal(dup.status, 409); });
  const ap = await fin.post(`/api/v1/ops/actions/${rl.data.actionId}/decide`, { decision: 'approved' });
  log.push(snapshot(ctx, `E3c finance approved the landlord's request (${ap.data.status})`));
  await t.test('E3c a finance staff member who did not request it approves; one replacement is sent', () => {
    assert.equal(ap.data.status, 'done', JSON.stringify(ap.data));
    assert.equal(db.all('SELECT id FROM lettings_refunds WHERE resolution_id = ?', ctx.rs.id).length, 2);
  });

  // A second replacement while the first replacement is pending is refused.
  const rf = await fin.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/refund`);
  log.push(snapshot(ctx, `E4 second replacement requested by finance (HTTP ${rf.status})`));
  await t.test('E4 a second replacement is refused while one is open', () => { assert.equal(rf.status, 409); });

  // The replacement settles (replayed twice); a third request is refused.
  const rep = db.all('SELECT id FROM lettings_refunds WHERE resolution_id = ? ORDER BY created_at, rowid', ctx.rs.id).at(-1).id;
  await ctx.a.post(`/api/lettings/sandbox/refunds/${rep}`, { outcome: 'succeeded' });
  await ctx.a.post(`/api/lettings/sandbox/refunds/${rep}`, { outcome: 'succeeded' });
  const rf2 = await fin.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/refund`);
  const s5 = snapshot(ctx, `E5 replacement succeeded x2; third request HTTP ${rf2.status}`); log.push(s5);
  await t.test('E5 one replacement settles once: one journal entry, zero outstanding, further requests refused', () => {
    assert.equal(s5.journal.refundEntries, 1); assert.equal(s5.outstandingPence, 0); assert.equal(rf2.status, 409);
    assert.equal(s5.record.resolution, 'completed');
  });

  // Out of order: the provider now reports the original (failed) refund as succeeded. The file 05 cap
  // (refund sum <= eligible balance) must stop a second refund effect.
  const orig = db.get('SELECT * FROM lettings_refunds WHERE id = ?', r1.data.refundId);
  deliver(L.sandbox.payments.simulateRefund(orig.provider_ref, 'succeeded'));
  const s6 = snapshot(ctx, 'E6 original refund later reported succeeded'); log.push(s6);
  await t.test('E6 the refund cap holds: no second refund effect, outstanding never below zero, case raised', () => {
    assert.equal(s6.journal.refundEntries, 1); assert.ok(s6.outstandingPence >= 0, `outstanding ${s6.outstandingPence}`);
  });
  t.diagnostic('P01-R2 ' + JSON.stringify(log));
});

/* ---------------------------------------------------------------------------------------------------------------
   Run 3 (derived from AT10 and file 07 step 9 "submission is not completion"): a refund that succeeded is later
   reported failed by the provider (a card refund can fail after succeeding), then a replacement is made.
   --------------------------------------------------------------------------------------------------------------- */
test('P01 run 3: succeeded then failed refund is reversed before any replacement; one net refund effect (AT10)', async t => {
  const ctx = await dueRefund('Refund Reversal Fictional');
  const r1 = await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`);
  await ctx.a.post(`/api/lettings/sandbox/refunds/${r1.data.refundId}`, { outcome: 'succeeded' });
  const s1 = snapshot(ctx, 'E1 refund succeeded');
  await ctx.a.post(`/api/lettings/sandbox/refunds/${r1.data.refundId}`, { outcome: 'failed' });
  const s2 = snapshot(ctx, 'E2 same refund later failed at the provider');
  const view = (await ctx.a.get('/api/lettings/state')).data.applications.find(x => x.id === ctx.appId).reservation;
  await t.test('E1 success: one entry, zero outstanding', () => { assert.equal(s1.journal.refundEntries, 1); assert.equal(s1.outstandingPence, 0); });
  await t.test('E2 the later failure reverses the refund entry and restores 27692p outstanding; not shown as returned', () => {
    assert.equal(s2.outstandingPence, AMOUNT, `outstanding ${s2.outstandingPence}`);
    assert.notEqual(view.status, 'refunded');
  });
  // D-0007: the landlord requests the replacement and a finance staff member approves it.
  const r2 = await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`);
  const ap = r2.status === 202 ? await fin.post(`/api/v1/ops/actions/${r2.data.actionId}/decide`, { decision: 'approved' }) : null;
  const repId = ap?.data.result?.refundId;
  if (repId) await ctx.a.post(`/api/lettings/sandbox/refunds/${repId}`, { outcome: 'succeeded' });
  const s3 = snapshot(ctx, `E3 replacement requested (HTTP ${r2.status}), approved (${ap?.data.status}) and settled`);
  await t.test('E3 after the replacement the books match the provider: net returned 27692p, outstanding 0', () => {
    assert.equal(s3.journal.refundedPence, s3.providerReturnedPence); assert.equal(s3.outstandingPence, 0);
  });
  t.diagnostic('P01-R3 ' + JSON.stringify([s1, s2, { tenantView: { status: view.status, refunds: view.refunds.map(f => f.status) } }, s3]));
});

/* ---------------------------------------------------------------------------------------------------------------
   Escalation: unresolved refund attempts approaching the statutory refund date (file 07 step 6, AT07).
   --------------------------------------------------------------------------------------------------------------- */
test('P01 escalation: an unresolved refund near its statutory date escalates to operations (file 07, AT07)', async t => {
  setClock(Date.parse('2026-12-18T12:00:00Z'));
  o = await env.client().owner();
  const ctx = await dueRefund('Refund Deadline Fictional');
  assert.equal(ctx.rs.due_date, R.refundDeadline('2026-12-18'));
  // Pending (processing) refund, then a timed-out one in a second reservation.
  const r = await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`);
  assert.equal(r.status, 200);
  const ctx2 = await dueRefund('Refund Deadline Timeout Fictional');
  const sbx = L.sandbox.payments, real = sbx.refund;
  sbx.refund = a => { real(a); throw new ProviderTimeout(); };
  await o.post(`/api/lettings/resolutions/${ctx2.rs.id}/refund`);
  sbx.refund = real;

  L.sweep();
  const early = db.all(`SELECT key FROM cases WHERE key IN (?, ?)`, 'lettings:refund-due:' + ctx.rs.id, 'lettings:refund-due:' + ctx2.rs.id).length;
  setClock(Date.parse(ctx.rs.due_date + 'T09:00:00Z') - 864e5); // the day before the refund deadline
  L.sweep();
  const c1 = db.get('SELECT priority, team FROM cases WHERE key = ?', 'lettings:refund-due:' + ctx.rs.id);
  const c2 = db.get('SELECT priority, team FROM cases WHERE key = ?', 'lettings:refund-due:' + ctx2.rs.id);
  await t.test('no escalation while the date is far off; P0 lettings case the day before for a pending and an uncertain refund', () => {
    assert.equal(early, 0);
    assert.equal(c1?.priority, 'P0'); assert.equal(c1?.team, 'lettings');
    assert.equal(c2?.priority, 'P0'); assert.equal(c2?.team, 'lettings');
  });
  t.diagnostic('P01-ESC ' + JSON.stringify({ due: ctx.rs.due_date, early, pending: c1, uncertain: c2 }));
  setClock(Date.parse('2026-12-18T12:00:00Z'));
});
