// Lettings refund ledger (QA-P01 RC1 fix, 26 Dec 2026): attempts recorded before the provider is called, unknown
// outcomes, unmatched provider refunds, the file 05 refund cap, reversal of a refund that fails after succeeding, and
// reconciliation of refunds (file 07 steps 9-10, file 06 errors). Sandbox only; every person and amount is fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, setClock } from './helpers.js';
import { applicant, liveListing, staff, WAIVER } from './lettings-helpers.js';
import { ProviderTimeout } from '../src/server/lettings-sandbox.js';
import { migrateRefunds } from '../src/server/lettings.js';

const RENT = 120000, AMOUNT = 27692; // one week on £1,200 pcm (file 07 worked example)
let env, o, hp, db, L, fin;
before(async () => {
  setClock(Date.parse('2026-12-18T12:00:00Z'));
  env = await start(); o = await env.client().owner(); db = env.app.deps.db; L = env.app.deps.lettings;
  hp = await liveListing(o);
  const row = db.get('SELECT doc FROM listings WHERE id = ?', hp.id);
  db.run('UPDATE listings SET doc = ? WHERE id = ?', JSON.stringify({ ...JSON.parse(row.doc), rent: RENT }), hp.id);
  fin = await staff(env, 'Fenna', ['finance']);
});
after(() => env.close());

const key = () => ({ 'Idempotency-Key': 'k-' + Math.random().toString(36).slice(2) });
const deliver = events => { for (const e of events) L.ingest(e.raw, e.signature); return L.processInbox(); };
const sbx = () => L.sandbox.payments;
const refunds = rsId => db.all('SELECT * FROM lettings_refunds WHERE resolution_id = ? ORDER BY created_at, rowid', rsId);
const journalFor = rcId => {
  const ids = db.all('SELECT id FROM lettings_refunds WHERE receipt_id = ?', rcId).map(r => r.id);
  const sum = type => ids.length ? db.get(`SELECT COALESCE(SUM(pence),0) AS n FROM lettings_journal WHERE type = ? AND source_id IN (${ids.map(() => '?').join(',')})`, type, ...ids).n : 0;
  return { refunded: sum('holding_refunded'), reversed: sum('holding_refund_reversed') };
};
const caseOf = k => db.get('SELECT priority, status, team FROM cases WHERE key = ?', k);

async function dueRefund(name) {
  db.run(`UPDATE lettings_reservations SET status = 'cancelled' WHERE listing_id = ? AND status IN ('offered','checkout_locked','received','resolution_due')`, hp.id);
  const a = await applicant(env, { name });
  const ap = await a.post('/api/lettings/applications', { listingId: hp.id, waiver: WAIVER });
  assert.equal(ap.status, 200, JSON.stringify(ap.data));
  const appId = ap.data.id;
  const off = await o.post(`/api/lettings/applications/${appId}/reservation`, { amount: AMOUNT, rev: db.get('SELECT rev FROM lettings_applications WHERE id = ?', appId).rev });
  assert.equal(off.status, 200, JSON.stringify(off.data));
  const res = db.get('SELECT * FROM lettings_reservations WHERE application_id = ?', appId);
  const co = await a.post(`/api/lettings/reservations/${res.id}/checkout`, { quoteRev: res.quote_rev }, key());
  await a.post(`/api/lettings/sandbox/attempts/${co.data.attemptId}`, { scenario: 'succeeded' });
  const rc = db.get('SELECT * FROM lettings_receipts WHERE attempt_id = ?', co.data.attemptId);
  await a.post(`/api/lettings/applications/${appId}/withdraw`, { confirm: true });
  const rs = db.get(`SELECT * FROM lettings_resolutions WHERE reservation_id = ? AND status = 'due'`, res.id);
  assert.equal(rs.amount_pence, AMOUNT);
  return { a, appId, resId: res.id, rs, rc };
}

test('D2: the attempt is recorded before the provider is called; a timeout answers 503 with safe-retry guidance and blocks a second refund', async () => {
  const ctx = await dueRefund('Ledger Timeout Fictional');
  const real = sbx().refund;
  let seenRow = null;
  sbx().refund = args => { seenRow = db.get('SELECT status, idem_key FROM lettings_refunds WHERE idem_key = ?', args.idemKey); real(args); throw new ProviderTimeout(); };
  const r = await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`);
  sbx().refund = real;
  assert.deepEqual({ ...seenRow }, { status: 'pending', idem_key: `refund:${ctx.rs.id}:1` }, 'the row exists before the provider is called');
  assert.equal(r.status, 503);
  assert.equal(r.data.code, 'REFUND_OUTCOME_UNKNOWN'); assert.equal(r.data.retryable, true);
  assert.match(r.data.safeNextAction, /Do not send the money another way/);
  const [f] = refunds(ctx.rs.id);
  assert.equal(f.status, 'unknown'); assert.equal(f.provider_ref, null);
  assert.equal(db.get('SELECT status FROM lettings_resolutions WHERE id = ?', ctx.rs.id).status, 'processing', 'balance reserved');
  assert.equal(caseOf('lettings:refund-unknown:' + ctx.rs.id)?.priority, 'P1');
  // The landlord asks again: the provider has the refund, so it is linked and the request is refused (409).
  const again = await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`);
  assert.equal(again.status, 409);
  assert.equal(refunds(ctx.rs.id).length, 1); assert.equal(refunds(ctx.rs.id)[0].status, 'pending');
  assert.ok(refunds(ctx.rs.id)[0].provider_ref);
  // The database itself refuses a second open attempt for the same resolution.
  assert.throws(() => db.run(`INSERT INTO lettings_refunds (id, resolution_id, receipt_id, idem_key, amount_pence, status, created_at) VALUES ('rfd_x', ?, ?, 'refund:x:9', 1, 'pending', 0)`, ctx.rs.id, ctx.rc.id));
});

test('D2: a timeout before the provider created anything is retried with the same attempt and the same idempotency key', async () => {
  const ctx = await dueRefund('Ledger Retry Fictional');
  const real = sbx().refund;
  sbx().refund = () => { throw new ProviderTimeout(); };
  assert.equal((await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`)).status, 503);
  sbx().refund = () => { throw new Error('provider 500'); };
  const r2 = await fin.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/refund`);
  assert.equal(r2.status, 503, 'a provider error is also an unknown outcome');
  const keys = [];
  sbx().refund = args => { keys.push(args.idemKey); return real(args); };
  const r3 = await fin.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/refund`);
  sbx().refund = real;
  assert.equal(r3.status, 200, JSON.stringify(r3.data));
  const rows = refunds(ctx.rs.id);
  assert.equal(rows.length, 1, 'one attempt, never a second row');
  assert.deepEqual(keys, [`refund:${ctx.rs.id}:1`]);
  assert.equal(rows[0].status, 'pending'); assert.equal(r3.data.refundId, rows[0].id);
  assert.equal(db.all(`SELECT ref FROM lettings_sandbox WHERE kind = 'refund' AND idem_key = ?`, rows[0].idem_key).length, 1);
});

test('D3: reconcile settles pending refunds from provider state when the event never arrives (success and failure)', async () => {
  const ok = await dueRefund('Ledger Reconcile Ok Fictional');
  const r1 = await o.post(`/api/lettings/resolutions/${ok.rs.id}/refund`);
  sbx().simulateRefund(r1.data.providerRef, 'succeeded'); // event lost
  const bad = await dueRefund('Ledger Reconcile Fail Fictional');
  const r2 = await o.post(`/api/lettings/resolutions/${bad.rs.id}/refund`);
  sbx().simulateRefund(r2.data.providerRef, 'failed'); // event lost
  L.reconcile();
  assert.equal(refunds(ok.rs.id)[0].status, 'succeeded');
  assert.equal(db.get('SELECT status FROM lettings_resolutions WHERE id = ?', ok.rs.id).status, 'completed');
  assert.equal(journalFor(ok.rc.id).refunded, AMOUNT);
  assert.equal(refunds(bad.rs.id)[0].status, 'failed');
  assert.equal(db.get('SELECT status FROM lettings_resolutions WHERE id = ?', bad.rs.id).status, 'failed');
  assert.ok(caseOf('lettings:refund-failed:' + refunds(bad.rs.id)[0].id));
  L.reconcile();
  assert.equal(journalFor(ok.rc.id).refunded, AMOUNT, 'reconcile is idempotent');
});

test('D1: a provider refund that matches no local attempt is quarantined, journals nothing and opens a case (P0 near the due date)', async () => {
  const ctx = await dueRefund('Ledger Unmatched Fictional');
  const stray = sbx().refund({ intent: ctx.rc.provider_txn, amount: AMOUNT, idemKey: 'stray:' + ctx.rs.id }); // made outside RentWatch
  const out = deliver(sbx().simulateRefund(stray.ref, 'succeeded'));
  assert.deepEqual(out.map(x => x.state), ['quarantined']);
  const inbox = db.get(`SELECT state, note FROM lettings_inbox WHERE payload LIKE ?`, `%${stray.ref}%`);
  assert.equal(inbox.state, 'quarantined'); assert.match(inbox.note, /Nothing journalled/);
  assert.equal(refunds(ctx.rs.id).length, 0); assert.equal(journalFor(ctx.rc.id).refunded, 0);
  assert.equal(db.get(`SELECT COUNT(*) AS n FROM lettings_journal WHERE type = 'holding_refunded' AND source_id = ?`, stray.ref).n, 0);
  assert.equal(caseOf('lettings:refund-unmatched:' + stray.ref)?.priority, 'P1');
  // Within two days of the statutory date it is P0.
  setClock(Date.parse(ctx.rs.due_date + 'T09:00:00Z') - 864e5);
  const stray2 = sbx().refund({ intent: ctx.rc.provider_txn, amount: AMOUNT, idemKey: 'stray2:' + ctx.rs.id });
  deliver(sbx().simulateRefund(stray2.ref, 'succeeded'));
  assert.equal(caseOf('lettings:refund-unmatched:' + stray2.ref)?.priority, 'P0');
  setClock(Date.parse('2026-12-18T12:00:00Z'));
  const ov = (await fin.get('/api/v1/ops/lettings')).data;
  assert.ok(ov.payments.unmatchedRefunds >= 2, JSON.stringify(ov.payments));
});

test('D4: a late success over the cap is held (no journal, no second message) with a P0 case; a new refund over the cap is refused', async () => {
  const ctx = await dueRefund('Ledger Cap Fictional');
  const r1 = await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`);
  await ctx.a.post(`/api/lettings/sandbox/refunds/${r1.data.refundId}`, { outcome: 'failed' });
  // D-0007: the landlord requests the replacement; finance approves it.
  const req = await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`);
  assert.equal(req.status, 202, JSON.stringify(req.data));
  const r2 = { data: (await fin.post(`/api/v1/ops/actions/${req.data.actionId}/decide`, { decision: 'approved' })).data.result };
  await ctx.a.post(`/api/lettings/sandbox/refunds/${r2.data.refundId}`, { outcome: 'succeeded' });
  const first = refunds(ctx.rs.id)[0];
  deliver(sbx().simulateRefund(first.provider_ref, 'succeeded'));
  deliver(sbx().simulateRefund(first.provider_ref, 'succeeded')); // and again
  assert.equal(refundRowStatus(first.id), 'over_cap');
  assert.equal(journalFor(ctx.rc.id).refunded, AMOUNT, 'one refund effect');
  assert.equal(db.get(`SELECT COUNT(*) AS n FROM outbox WHERE dedupe_key LIKE 'lettings-refunded:%' AND recipient = ?`, ctx.a.email).n, 1, 'no second "returned" message');
  assert.equal(caseOf('lettings:refund-over-cap:' + first.id)?.priority, 'P0');
  // A second resolution against the same receipt (a defect elsewhere) cannot refund past the amount received.
  const rs2 = 'rsl_cap_' + ctx.rs.id;
  db.run(`INSERT INTO lettings_resolutions (id, reservation_id, type, amount_pence, status, trigger, trigger_date, due_date, rule_version, doc, created_at, updated_at) VALUES (?, ?, 'REFUND', ?, 'due', 'test', '2026-12-18', '2026-12-24', 'v', ?, 0, 0)`,
    rs2, ctx.resId, AMOUNT, JSON.stringify({ receiptId: ctx.rc.id }));
  const r3 = await fin.post(`/api/v1/ops/lettings/resolutions/${rs2}/refund`);
  assert.equal(r3.status, 409);
  assert.equal(refunds(rs2).length, 0);
  assert.equal(caseOf('lettings:refund-cap:' + rs2)?.priority, 'P0');
});
const refundRowStatus = id => db.get('SELECT status FROM lettings_refunds WHERE id = ?', id).status;

test('D5: a confirmed refund that later fails is reversed against the original entry; the tenant is told it was not returned', async () => {
  const ctx = await dueRefund('Ledger Reversal Fictional');
  const r1 = await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`);
  await ctx.a.post(`/api/lettings/sandbox/refunds/${r1.data.refundId}`, { outcome: 'succeeded' });
  await ctx.a.post(`/api/lettings/sandbox/refunds/${r1.data.refundId}`, { outcome: 'failed' });
  const orig = db.get('SELECT id FROM lettings_journal WHERE event_key = ?', 'refund:' + r1.data.refundId);
  const rev = db.get('SELECT * FROM lettings_journal WHERE event_key = ?', 'refund-reversal:' + r1.data.refundId);
  assert.equal(rev.reversal_of, orig.id); assert.equal(rev.pence, AMOUNT);
  assert.equal(rev.debit, 'processor_clearing'); assert.equal(rev.credit, 'holding_deposit_liability');
  assert.equal(db.get('SELECT status FROM lettings_resolutions WHERE id = ?', ctx.rs.id).status, 'failed');
  const view = (await ctx.a.get('/api/lettings/state')).data.applications.find(x => x.id === ctx.appId).reservation;
  assert.equal(view.status, 'refund_failed');
  assert.ok(db.get(`SELECT id FROM outbox WHERE dedupe_key = ? AND recipient = ?`, 'lettings-refund-reversed:' + r1.data.refundId, ctx.a.email), 'tenant told');
  assert.ok(caseOf('lettings:refund-failed:' + r1.data.refundId));
  // Replay of the failure changes nothing.
  deliver(sbx().simulateRefund(refunds(ctx.rs.id)[0].provider_ref, 'failed'));
  assert.equal(db.get(`SELECT COUNT(*) AS n FROM lettings_journal WHERE type = 'holding_refund_reversed' AND source_id = ?`, r1.data.refundId).n, 1);
  const j = journalFor(ctx.rc.id);
  assert.equal(j.refunded - j.reversed, 0, 'liability restored');
});

test('older databases: the refund status constraint is widened in place, rows kept', () => {
  db.exec('DROP TABLE lettings_refunds');
  db.exec(`CREATE TABLE lettings_refunds (
  id TEXT PRIMARY KEY, resolution_id TEXT NOT NULL, receipt_id TEXT NOT NULL, idem_key TEXT NOT NULL UNIQUE, provider_ref TEXT,
  amount_pence INTEGER NOT NULL CHECK (amount_pence > 0), status TEXT NOT NULL CHECK (status IN ('pending','succeeded','failed')), confirmed_at INTEGER, created_at INTEGER NOT NULL
)`);
  db.run(`INSERT INTO lettings_refunds (id, resolution_id, receipt_id, idem_key, amount_pence, status, created_at) VALUES ('rfd_old', 'rs', 'rc', 'k-old', 100, 'succeeded', 1)`);
  assert.throws(() => db.run(`INSERT INTO lettings_refunds (id, resolution_id, receipt_id, idem_key, amount_pence, status, created_at) VALUES ('rfd_u0', 'rs', 'rc', 'k-u0', 100, 'unknown', 1)`));
  migrateRefunds(db);
  migrateRefunds(db); // idempotent
  db.run(`INSERT INTO lettings_refunds (id, resolution_id, receipt_id, idem_key, amount_pence, status, created_at) VALUES ('rfd_u1', 'rs', 'rc', 'k-u1', 100, 'unknown', 1)`);
  db.run(`INSERT INTO lettings_refunds (id, resolution_id, receipt_id, idem_key, amount_pence, status, created_at) VALUES ('rfd_u2', 'rs', 'rc', 'k-u2', 100, 'over_cap', 1)`);
  assert.equal(db.get(`SELECT status FROM lettings_refunds WHERE id = 'rfd_old'`).status, 'succeeded');
});
