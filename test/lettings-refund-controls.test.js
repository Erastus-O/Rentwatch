// Lettings refund controls approved by the Founder on 26 Dec 2026 (approvals A-0001, A-0002):
//   D-0007 (G2): a replacement refund after a definite failure is only requested; a finance staff member who did not
//                request it approves it after system pre-checks; one replacement on the original route per receipt;
//                escalation to P0 two days before the statutory date and a Founder alert the day before.
//   D-0008 (G1): the only alternate route is a sandbox bank transfer to a UK account in the tenant's own name, entered
//                by the tenant in the signed-in app, verified out of band on contact details held before the failure,
//                maker-checker, recorded as a refund attempt on the same receipt (one cap), returned only after a
//                statement match. Bank details sealed, shown masked, never logged.
// Sandbox only: no network, no Stripe, no bank. Every person, account number and amount is FICTIONAL.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, setClock } from './helpers.js';
import { applicant, liveListing, staff, WAIVER } from './lettings-helpers.js';

const RENT = 120000, AMOUNT = 27692; // one week on £1,200 pcm (file 07 worked example)
const T0 = Date.parse('2026-12-18T12:00:00Z');
// FICTIONAL bank details (not a real account).
const BANK = { sortCode: '00-00-99', accountNumber: '12345678' };
let env, o, hp, db, L, fin1, fin2, rev;
before(async () => {
  setClock(T0);
  env = await start(); o = await env.client().owner(); db = env.app.deps.db; L = env.app.deps.lettings;
  hp = await liveListing(o);
  const row = db.get('SELECT doc FROM listings WHERE id = ?', hp.id);
  db.run('UPDATE listings SET doc = ? WHERE id = ?', JSON.stringify({ ...JSON.parse(row.doc), rent: RENT }), hp.id);
  fin1 = await staff(env, 'Faye', ['finance']);
  fin2 = await staff(env, 'Frankie', ['finance']);
  rev = await staff(env, 'Reese', ['reviewer']);
});
after(() => env.close());

const key = () => ({ 'Idempotency-Key': 'k-' + Math.random().toString(36).slice(2) });
const deliver = events => { for (const e of events) L.ingest(e.raw, e.signature); return L.processInbox(); };
const refunds = rsId => db.all('SELECT * FROM lettings_refunds WHERE resolution_id = ? ORDER BY created_at, rowid', rsId);
const rsOf = id => db.get('SELECT * FROM lettings_resolutions WHERE id = ?', id);
const caseOf = k => db.get(`SELECT priority, status FROM cases WHERE key = ? AND status NOT IN ('resolved','closed')`, k);
const action = id => db.get('SELECT * FROM ops_actions WHERE id = ?', id);
const decide = (who, id, decision = 'approved') => who.post(`/api/v1/ops/actions/${id}/decide`, { decision });
const refundedJ = rcId => db.get(`SELECT COALESCE(SUM(j.pence),0) AS n, COUNT(*) AS c FROM lettings_journal j JOIN lettings_refunds f ON f.id = j.source_id WHERE j.type = 'holding_refunded' AND f.receipt_id = ?`, rcId);
const failRefund = (ctx, id) => ctx.a.post(`/api/lettings/sandbox/refunds/${id}`, { outcome: 'failed' });

async function dueRefund(name, { phone } = {}) {
  db.run(`UPDATE lettings_reservations SET status = 'cancelled' WHERE listing_id = ? AND status IN ('offered','checkout_locked','received','resolution_due')`, hp.id);
  const a = await applicant(env, { name });
  const ap = await a.post('/api/lettings/applications', { listingId: hp.id, waiver: WAIVER });
  assert.equal(ap.status, 200, JSON.stringify(ap.data));
  const appId = ap.data.id;
  if (phone) { // a contact phone recorded in the applicant's own section, before any refund fails
    const me = (await a.get('/api/lettings/state')).data.applications.find(x => x.id === appId).me;
    const r = await a.post(`/api/lettings/participants/${me.participantId}/sections/personal`, { values: { legalName: name, currentAddress: '1 Fictional Street, Leeds', addressSince: '2024-01-01', phone }, rev: me.sections.personal.rev });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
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
// The first refund starts at once and fails definitively at the provider.
async function firstFailure(ctx) {
  const r1 = await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`);
  assert.equal(r1.status, 200, JSON.stringify(r1.data));
  await failRefund(ctx, r1.data.refundId);
  assert.equal(rsOf(ctx.rs.id).status, 'failed');
  return r1.data.refundId;
}
// First refund fails, the approved replacement fails too: the original route is used up.
async function originalUsedUp(ctx) {
  await firstFailure(ctx);
  const req = await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`);
  assert.equal(req.status, 202, JSON.stringify(req.data));
  const ap = await decide(fin1, req.data.actionId);
  assert.equal(ap.data.status, 'done', JSON.stringify(ap.data));
  await failRefund(ctx, ap.data.result.refundId);
  assert.equal(refunds(ctx.rs.id).length, 2);
}
const addPayee = (ctx, over = {}) => ctx.a.post(`/api/lettings/resolutions/${ctx.rs.id}/payee`, { accountName: ctx.a.name, ...BANK, ukAccountInOwnName: true, password: 'fictional-pass-2026', ...over });

/* =============================== D-0007 (G2) =============================== */

test('D-0007: the landlord\'s replacement request moves no money; a finance staff member approves it and one replacement is sent', async () => {
  const ctx = await dueRefund('Control Landlord Request Fictional');
  const first = await firstFailure(ctx);
  const req = await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`, { reason: 'Tenant asked (fictional)' });
  assert.equal(req.status, 202); assert.equal(req.data.status, 'AWAITING_APPROVAL');
  assert.equal(refunds(ctx.rs.id).length, 1, 'no new attempt');
  assert.equal(db.all(`SELECT ref FROM lettings_sandbox WHERE kind = 'refund' AND doc LIKE ?`, `%${ctx.rc.provider_txn}%`).length, 1, 'nothing new at the provider');
  assert.equal(action(req.data.actionId).requested_by.startsWith('landlord:'), true);
  assert.equal(caseOf('lettings:refund-approval:' + ctx.rs.id)?.priority, 'P1');
  // Only finance approves (a reviewer is refused, the action stays pending).
  const byRev = await decide(rev, req.data.actionId);
  assert.equal(byRev.status, 403); assert.equal(action(req.data.actionId).status, 'pending');
  const ap = await decide(fin1, req.data.actionId);
  assert.equal(ap.data.status, 'done', JSON.stringify(ap.data));
  const rows = refunds(ctx.rs.id);
  assert.equal(rows.length, 2); assert.equal(rows[1].status, 'pending'); assert.equal(rows[1].route, 'original_payment');
  const doc = JSON.parse(rows[1].doc);
  assert.equal(doc.replacementOf, first); assert.ok(doc.failedProviderRef); assert.ok(doc.requestedBy.startsWith('landlord:')); assert.ok(doc.approvedBy.startsWith('stf_'));
  assert.equal(rsOf(ctx.rs.id).status, 'processing');
  const tenantEvents = db.all(`SELECT text FROM lettings_events WHERE application_id = ? AND vis IN ('shared','tenant')`, ctx.appId).map(e => e.text);
  assert.ok(tenantEvents.includes('Your refund did not go through. We are sending it again.'));
  assert.ok(!tenantEvents.some(t => /returned \(provider confirmed/.test(t)), 'never "returned" before the provider confirms');
});

test('D-0007: staff requests too; the requester can not approve their own request; a different finance member can', async () => {
  const ctx = await dueRefund('Control Self Approval Fictional');
  await firstFailure(ctx);
  const req = await fin1.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/refund`);
  assert.equal(req.status, 202, JSON.stringify(req.data));
  const self = await decide(fin1, req.data.actionId);
  assert.equal(self.status, 403); assert.match(self.data.error, /own request/);
  assert.equal(action(req.data.actionId).status, 'pending'); assert.equal(refunds(ctx.rs.id).length, 1);
  assert.ok(db.get(`SELECT id FROM ops_audit WHERE action = 'action.self_approval.denied' AND target = ?`, req.data.actionId));
  const ap = await decide(fin2, req.data.actionId);
  assert.equal(ap.data.status, 'done'); assert.equal(refunds(ctx.rs.id).length, 2);
});

test('D-0007: pre-checks at approval: failure reconciled with the provider, no open attempt, file 05 cap (the action stays pending)', async () => {
  const ctx = await dueRefund('Control Prechecks Fictional');
  const first = await firstFailure(ctx);
  const req = await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`);
  // (a) The provider now says the "failed" refund succeeded, but that is not reconciled locally yet.
  const ref = db.get('SELECT provider_ref FROM lettings_refunds WHERE id = ?', first).provider_ref;
  const doc = JSON.parse(db.get('SELECT doc FROM lettings_sandbox WHERE ref = ?', ref).doc);
  db.run('UPDATE lettings_sandbox SET doc = ? WHERE ref = ?', JSON.stringify({ ...doc, status: 'succeeded' }), ref);
  const a1 = await decide(fin1, req.data.actionId);
  assert.equal(a1.status, 409); assert.match(a1.data.error, /not reconciled/);
  db.run('UPDATE lettings_sandbox SET doc = ? WHERE ref = ?', JSON.stringify(doc), ref);
  // (b) Another attempt is open (synthetic row).
  db.run(`INSERT INTO lettings_refunds (id, resolution_id, receipt_id, idem_key, amount_pence, status, created_at) VALUES ('rfd_syn_open', ?, ?, 'syn-open', 1, 'unknown', 0)`, ctx.rs.id, ctx.rc.id);
  const a2 = await decide(fin1, req.data.actionId);
  assert.equal(a2.status, 409);
  db.run(`DELETE FROM lettings_refunds WHERE id = 'rfd_syn_open'`);
  // (c) The cap: 1p already returned against this receipt (synthetic) means a full replacement would exceed it.
  db.run(`INSERT INTO lettings_refunds (id, resolution_id, receipt_id, idem_key, amount_pence, status, created_at) VALUES ('rfd_syn_cap', 'rsl_other', ?, 'syn-cap', 1, 'succeeded', 0)`, ctx.rc.id);
  const a3 = await decide(fin1, req.data.actionId);
  assert.equal(a3.status, 409); assert.match(a3.data.error, /more than was received/);
  db.run(`DELETE FROM lettings_refunds WHERE id = 'rfd_syn_cap'`);
  assert.equal(action(req.data.actionId).status, 'pending'); assert.equal(refunds(ctx.rs.id).length, 1, 'nothing sent');
  // All clear: approved.
  assert.equal((await decide(fin1, req.data.actionId)).data.status, 'done');
});

test('D-0007: only one replacement on the original route per receipt; after it fails the request points to the bank transfer route', async () => {
  const ctx = await dueRefund('Control One Replacement Fictional');
  await originalUsedUp(ctx);
  const byLandlord = await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`);
  assert.equal(byLandlord.status, 409); assert.equal(byLandlord.data.code, 'ORIGINAL_ROUTE_EXHAUSTED'); assert.equal(byLandlord.data.nextAction, 'bank_transfer');
  const byStaff = await fin2.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/refund`);
  assert.equal(byStaff.status, 409); assert.equal(byStaff.data.code, 'ORIGINAL_ROUTE_EXHAUSTED');
  assert.equal(refunds(ctx.rs.id).length, 2, 'no third original-route attempt');
  // A rejected request sends nothing.
  const ctx2 = await dueRefund('Control Rejected Fictional');
  await firstFailure(ctx2);
  const req = await o.post(`/api/lettings/resolutions/${ctx2.rs.id}/refund`);
  assert.equal((await decide(fin1, req.data.actionId, 'rejected')).data.status, 'rejected');
  assert.equal(refunds(ctx2.rs.id).length, 1);
  assert.equal((await o.post(`/api/lettings/resolutions/${ctx2.rs.id}/refund`)).status, 202, 'can be requested again');
});

test('D-0007: an unapproved request escalates to P0 two days before the due date and alerts the Founder the day before', async () => {
  const ctx = await dueRefund('Control Escalation Fictional');
  await firstFailure(ctx);
  const req = await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`);
  assert.equal(req.status, 202);
  const due = rsOf(ctx.rs.id).due_date;
  const at = days => setClock(Date.parse(due + 'T09:00:00Z') - days * 864e5);
  at(3); L.sweep();
  assert.equal(caseOf('lettings:refund-waiting:' + ctx.rs.id), undefined, 'not yet');
  assert.equal(caseOf('lettings:founder-alert:' + ctx.rs.id), undefined);
  at(2); L.sweep();
  assert.equal(caseOf('lettings:refund-waiting:' + ctx.rs.id)?.priority, 'P0');
  assert.equal(caseOf('lettings:founder-alert:' + ctx.rs.id), undefined, 'Founder not alerted at minus 2');
  at(1); L.sweep();
  assert.equal(caseOf('lettings:founder-alert:' + ctx.rs.id)?.priority, 'P0');
  assert.ok(db.get(`SELECT id FROM ops_audit WHERE action = 'lettings.founder_alert' AND target = ?`, ctx.rs.id));
  assert.equal(action(req.data.actionId).status, 'pending', 'escalation never approves anything by itself');
  setClock(T0);
});

/* =============================== D-0008 (G1) =============================== */

test('D-0008: payee details come only from the lead tenant, signed in with the password entered again, a UK account in their own name', async () => {
  const ctx = await dueRefund('Payee Rules Fictional');
  // Not before a refund has failed.
  assert.equal((await addPayee(ctx)).status, 409);
  await firstFailure(ctx);
  assert.equal((await addPayee(ctx, { password: 'wrong-password-1' })).status, 403);
  assert.equal((await addPayee(ctx, { accountName: 'Someone Else Fictional' })).status, 422);
  assert.equal((await addPayee(ctx, { sortCode: '12345' })).status, 422);
  assert.equal((await addPayee(ctx, { accountNumber: 'GB00FICT' })).status, 422);
  assert.equal((await addPayee(ctx, { ukAccountInOwnName: false })).status, 422);
  // The landlord and another tenant can not add them.
  assert.equal((await o.post(`/api/lettings/resolutions/${ctx.rs.id}/payee`, { accountName: ctx.a.name, ...BANK, ukAccountInOwnName: true, password: 'x' })).status, 404);
  const other = await applicant(env, { name: 'Other Tenant Fictional' });
  assert.equal((await other.post(`/api/lettings/resolutions/${ctx.rs.id}/payee`, { accountName: other.name, ...BANK, ukAccountInOwnName: true, password: 'fictional-pass-2026' })).status, 404);
  const ok = await addPayee(ctx, { accountName: ctx.a.name.toUpperCase() });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.accountEnding, '5678');
  assert.equal(caseOf('lettings:refund-alternate:' + ctx.rs.id)?.priority, 'P1');
});

test('D-0008: bank details are sealed at rest, shown only as the last four digits, and never written to events, cases, audit, approvals or email', async () => {
  const ctx = await dueRefund('Payee Privacy Fictional');
  await originalUsedUp(ctx);
  assert.equal((await addPayee(ctx)).status, 200);
  const p = db.get('SELECT * FROM lettings_refund_payees WHERE resolution_id = ?', ctx.rs.id);
  assert.ok(!p.account_sealed.includes(BANK.accountNumber) && !p.account_sealed.includes('000099'), 'sealed');
  assert.equal(p.account_last4, '5678');
  const pid = p.id;
  assert.equal((await fin1.post(`/api/v1/ops/lettings/payees/${pid}/verify`, { channel: 'email' })).status, 200);
  const req = await fin1.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/bank-transfer`, {});
  assert.equal((await decide(fin2, req.data.actionId)).data.status, 'done');
  const overview = JSON.stringify((await fin1.get('/api/v1/ops/lettings')).data);
  const tenant = JSON.stringify((await ctx.a.get('/api/lettings/state')).data);
  const landlord = JSON.stringify((await o.get('/api/lettings/state')).data);
  const stores = [
    ['lettings_events', 'text'], ['cases', 'reason'], ['case_events', 'text'], ['ops_audit', 'detail'], ['ops_actions', 'payload'], ['ops_actions', 'reason'],
    ['outbox', 'body'], ['lettings_refunds', 'doc'], ['lettings_sandbox', 'doc'], ['lettings_refund_payees', 'doc'], ['lettings_resolutions', 'doc'],
  ];
  for (const [t, c] of stores) assert.equal(db.get(`SELECT COUNT(*) AS n FROM ${t} WHERE ${c} LIKE ? OR ${c} LIKE ?`, `%${BANK.accountNumber}%`, '%000099%').n, 0, `${t}.${c}`);
  for (const [label, json] of [['staff overview', overview], ['tenant view', tenant], ['landlord view', landlord]]) assert.ok(!json.includes(BANK.accountNumber) && !json.includes('000099'), label);
  assert.ok(overview.includes('5678')); assert.ok(tenant.includes('5678'), 'the tenant sees their own last four digits');
  assert.ok(!landlord.includes('5678'), 'the landlord does not see the tenant\'s account ending anywhere (views or timeline)');
  assert.equal(db.get(`SELECT COUNT(*) AS n FROM lettings_events WHERE vis != 'staff' AND text LIKE '%5678%'`).n, 0, 'no digits in shared, landlord or tenant timelines');
});

test('D-0008: verification only on contact details held before the failure, by finance; a change since then needs a second channel; a denial blocks the route', async () => {
  const ctx = await dueRefund('Payee Verify Fictional', { phone: '07700 900123' });
  await originalUsedUp(ctx);
  assert.equal((await addPayee(ctx)).status, 200);
  const pid = db.get(`SELECT id FROM lettings_refund_payees WHERE resolution_id = ? AND status = 'submitted'`, ctx.rs.id).id;
  assert.equal((await rev.post(`/api/v1/ops/lettings/payees/${pid}/verify`, { channel: 'email' })).status, 403, 'finance only');
  assert.equal((await fin1.post(`/api/v1/ops/lettings/payees/${pid}/verify`, { channel: 'post' })).status, 422);
  // The tenant's email changes after the failure: the snapshot, not the new address, is used, and two channels are needed.
  db.run('UPDATE users SET email = ? WHERE email = ?', 'changed.' + ctx.a.email, ctx.a.email);
  const v1 = await fin1.post(`/api/v1/ops/lettings/payees/${pid}/verify`, { channel: 'email' });
  assert.equal(v1.data.status, 'SUBMITTED'); assert.equal(v1.data.secondCheckNeeded, true);
  const check = JSON.parse(db.get('SELECT doc FROM lettings_refund_payees WHERE id = ?', pid).doc).checks[0];
  assert.ok(check.contact.endsWith('@example.com') && check.contact.includes('***') && !check.contact.startsWith('changed'), 'masked snapshot address');
  assert.equal((await fin1.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/bank-transfer`, {})).status, 409, 'not verified yet');
  const v2 = await fin1.post(`/api/v1/ops/lettings/payees/${pid}/verify`, { channel: 'phone' });
  assert.equal(v2.data.status, 'VERIFIED');
  db.run('UPDATE users SET email = ? WHERE email = ?', ctx.a.email, 'changed.' + ctx.a.email);
  // A tenant who says the details are not theirs: rejected, P0, nothing can be sent to them.
  const ctx2 = await dueRefund('Payee Denied Fictional');
  await originalUsedUp(ctx2);
  await addPayee(ctx2);
  const pid2 = db.get(`SELECT id FROM lettings_refund_payees WHERE resolution_id = ?`, ctx2.rs.id).id;
  const d = await fin1.post(`/api/v1/ops/lettings/payees/${pid2}/verify`, { channel: 'email', scenario: 'not_confirmed' });
  assert.equal(d.data.status, 'REJECTED');
  assert.equal(caseOf('lettings:refund-payee-rejected:' + pid2)?.priority, 'P0');
  assert.equal((await fin1.post(`/api/v1/ops/lettings/resolutions/${ctx2.rs.id}/bank-transfer`, {})).status, 409);
});

test('D-0008: entry conditions: the replacement comes first, and nothing goes by bank transfer while an original-route attempt is pending or unknown', async () => {
  const ctx = await dueRefund('Alternate Entry Fictional');
  await firstFailure(ctx);
  await addPayee(ctx); // allowed early so verification can start, but no transfer yet
  const pid = db.get(`SELECT id FROM lettings_refund_payees WHERE resolution_id = ?`, ctx.rs.id).id;
  assert.equal((await fin1.post(`/api/v1/ops/lettings/payees/${pid}/verify`, { channel: 'email' })).data.status, 'VERIFIED');
  const early = await fin1.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/bank-transfer`, {});
  assert.equal(early.status, 409); assert.equal(early.data.code, 'REPLACEMENT_FIRST');
  // The replacement is approved and still pending at the provider: no bank transfer.
  const req = await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`);
  const ap = await decide(fin2, req.data.actionId);
  assert.equal((await fin1.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/bank-transfer`, {})).status, 409);
  // It becomes unknown (synthetic): still none.
  db.run(`UPDATE lettings_refunds SET status = 'unknown' WHERE id = ?`, ap.data.result.refundId);
  assert.equal((await fin1.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/bank-transfer`, {})).status, 409);
  db.run(`UPDATE lettings_refunds SET status = 'pending' WHERE id = ?`, ap.data.result.refundId);
  await failRefund(ctx, ap.data.result.refundId);
  const ok = await fin1.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/bank-transfer`, {});
  assert.equal(ok.status, 202, JSON.stringify(ok.data));
});

test('D-0008: maker-checker; the transfer is a refund attempt on the same receipt and shows returned only after a statement match', async () => {
  const ctx = await dueRefund('Alternate Transfer Fictional');
  await originalUsedUp(ctx);
  await addPayee(ctx);
  const pid = db.get(`SELECT id FROM lettings_refund_payees WHERE resolution_id = ?`, ctx.rs.id).id;
  await fin1.post(`/api/v1/ops/lettings/payees/${pid}/verify`, { channel: 'email' });
  // The maker is the finance member who verified the payee.
  assert.equal((await fin2.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/bank-transfer`, {})).status, 403);
  const req = await fin1.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/bank-transfer`, {});
  assert.equal(req.status, 202);
  assert.ok(!JSON.stringify(action(req.data.actionId)).includes(BANK.accountNumber));
  assert.equal((await fin1.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/bank-transfer`, {})).status, 409, 'one pending transfer');
  assert.equal((await decide(fin1, req.data.actionId)).status, 403, 'the maker can not approve');
  assert.equal((await decide(rev, req.data.actionId)).status, 403, 'the checker is finance');
  const ap = await decide(fin2, req.data.actionId);
  assert.equal(ap.data.status, 'done', JSON.stringify(ap.data));
  const t = refunds(ctx.rs.id).at(-1);
  assert.equal(t.route, 'bank_transfer'); assert.equal(t.receipt_id, ctx.rc.id); assert.equal(t.status, 'pending'); assert.equal(t.amount_pence, AMOUNT);
  assert.equal(t.idem_key, `refund:${ctx.rs.id}:3`);
  const td = JSON.parse(t.doc);
  assert.equal(td.accountEnding, '5678'); assert.ok(td.maker && td.checker && td.maker !== td.checker); assert.equal(td.verification[0].channel, 'email');
  assert.equal(rsOf(ctx.rs.id).status, 'processing');
  const view = (await ctx.a.get('/api/lettings/state')).data.applications.find(x => x.id === ctx.appId).reservation;
  assert.notEqual(view.status, 'refunded'); assert.equal(view.refunds.at(-1).route, 'bank_transfer'); assert.equal(view.refunds.at(-1).accountEnding, '5678');
  // Submission is not completion: the bank pays it, but nothing is journalled until Finance matches the statement.
  const line = await fin1.post(`/api/v1/ops/lettings/sandbox/transfers/${t.id}`, { outcome: 'paid' });
  assert.equal(refundedJ(ctx.rc.id).c, 0);
  // A statement line for another (synthetic) transfer of the same amount does not match, nor does an unknown reference.
  const other = L.sandbox.bank.transfer({ amount: AMOUNT, idemKey: 'synthetic-other-' + t.id, payeeId: 'pye_syn', accountEnding: '0000' });
  const lineB = L.sandbox.bank.simulate(other.ref, 'paid');
  assert.equal((await fin1.post(`/api/v1/ops/lettings/refunds/${t.id}/statement-match`, { statementRef: lineB.statementRef })).status, 422);
  assert.equal((await fin1.post(`/api/v1/ops/lettings/refunds/${t.id}/statement-match`, { statementRef: 'stl_sbx_nothing' })).status, 422);
  assert.equal((await rev.post(`/api/v1/ops/lettings/refunds/${t.id}/statement-match`, { statementRef: line.data.statementRef })).status, 403);
  const m = await fin2.post(`/api/v1/ops/lettings/refunds/${t.id}/statement-match`, { statementRef: line.data.statementRef });
  assert.equal(m.status, 200, JSON.stringify(m.data)); assert.equal(m.data.status, 'SUCCEEDED');
  assert.deepEqual({ ...refundedJ(ctx.rc.id) }, { n: AMOUNT, c: 1 });
  assert.equal(db.get(`SELECT credit FROM lettings_journal WHERE event_key = ?`, 'refund:' + t.id).credit, 'refund_bank_transfer');
  assert.equal(JSON.parse(refunds(ctx.rs.id).at(-1).doc).statement.statementRef, line.data.statementRef);
  assert.equal(rsOf(ctx.rs.id).status, 'completed');
  assert.equal(db.get('SELECT status FROM lettings_reservations WHERE id = ?', ctx.resId).status, 'refunded');
  assert.equal((await fin2.post(`/api/v1/ops/lettings/refunds/${t.id}/statement-match`, { statementRef: line.data.statementRef })).status, 409, 'once');
  assert.equal(env.app.deps.lettings.journalBalance().total, 0);

  // One cap across routes: the original refund later reports success after the transfer was returned to the tenant.
  const origFailed = refunds(ctx.rs.id).find(f => f.route === 'original_payment');
  deliver(L.sandbox.payments.simulateRefund(origFailed.provider_ref, 'succeeded'));
  assert.equal(db.get('SELECT status FROM lettings_refunds WHERE id = ?', origFailed.id).status, 'over_cap');
  assert.deepEqual({ ...refundedJ(ctx.rc.id) }, { n: AMOUNT, c: 1 }, 'no second refund effect');
  assert.equal(caseOf('lettings:refund-over-cap:' + origFailed.id)?.priority, 'P0');
});

test('D-0008: a payee changed after the transfer was prepared blocks the approval; a returned transfer is not shown as returned', async () => {
  const ctx = await dueRefund('Alternate Swap Fictional');
  await originalUsedUp(ctx);
  await addPayee(ctx);
  const pid = db.get(`SELECT id FROM lettings_refund_payees WHERE resolution_id = ?`, ctx.rs.id).id;
  await fin1.post(`/api/v1/ops/lettings/payees/${pid}/verify`, { channel: 'email' });
  const req = await fin1.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/bank-transfer`, {});
  // New details entered after the transfer was prepared: the old verification no longer applies.
  assert.equal((await addPayee(ctx, { accountNumber: '87654321' })).status, 200);
  const blocked = await decide(fin2, req.data.actionId);
  assert.equal(blocked.status, 409); assert.equal(action(req.data.actionId).status, 'pending');
  assert.equal(refunds(ctx.rs.id).length, 2, 'nothing sent');
  await decide(fin2, req.data.actionId, 'rejected');
  const pid2 = db.get(`SELECT id FROM lettings_refund_payees WHERE resolution_id = ? AND status = 'submitted'`, ctx.rs.id).id;
  await fin1.post(`/api/v1/ops/lettings/payees/${pid2}/verify`, { channel: 'email' });
  const req2 = await fin1.post(`/api/v1/ops/lettings/resolutions/${ctx.rs.id}/bank-transfer`, {});
  assert.equal((await decide(fin2, req2.data.actionId)).data.status, 'done');
  const t = refunds(ctx.rs.id).at(-1);
  assert.equal(JSON.parse(t.doc).accountEnding, '4321');
  // The bank returns it.
  const line = await fin1.post(`/api/v1/ops/lettings/sandbox/transfers/${t.id}`, { outcome: 'returned' });
  const m = await fin1.post(`/api/v1/ops/lettings/refunds/${t.id}/statement-match`, { statementRef: line.data.statementRef });
  assert.equal(m.data.status, 'FAILED');
  assert.equal(refundedJ(ctx.rc.id).c, 0); assert.equal(rsOf(ctx.rs.id).status, 'failed');
  assert.notEqual(db.get('SELECT status FROM lettings_reservations WHERE id = ?', ctx.resId).status, 'refunded');
  assert.ok(db.get(`SELECT id FROM outbox WHERE dedupe_key = ?`, 'lettings-transfer-returned:' + t.id), 'tenant told');
  assert.ok(caseOf('lettings:refund-failed:' + t.id));
  // Still no third original-route attempt.
  assert.equal((await o.post(`/api/lettings/resolutions/${ctx.rs.id}/refund`)).data.code, 'ORIGINAL_ROUTE_EXHAUSTED');
});

test('D-0008: a refund waiting on the alternate route escalates to P0 at minus 2 days and alerts the Founder at minus 1', async () => {
  const ctx = await dueRefund('Alternate Escalation Fictional');
  await originalUsedUp(ctx);
  await addPayee(ctx);
  const due = rsOf(ctx.rs.id).due_date;
  setClock(Date.parse(due + 'T09:00:00Z') - 3 * 864e5); L.sweep();
  assert.equal(caseOf('lettings:refund-waiting:' + ctx.rs.id), undefined);
  setClock(Date.parse(due + 'T09:00:00Z') - 2 * 864e5); L.sweep();
  assert.equal(caseOf('lettings:refund-waiting:' + ctx.rs.id)?.priority, 'P0');
  setClock(Date.parse(due + 'T09:00:00Z') - 864e5); L.sweep();
  assert.equal(caseOf('lettings:founder-alert:' + ctx.rs.id)?.priority, 'P0');
  setClock(T0);
});

test('LIVE flags stay frozen false and the landlord-direct route does not exist', async () => {
  const { LIVE } = await import('../src/shared/lettings.js');
  assert.ok(Object.keys(LIVE).length > 0 && Object.values(LIVE).every(v => v === false), JSON.stringify(LIVE));
  const ctx = await dueRefund('No Landlord Route Fictional');
  await originalUsedUp(ctx);
  for (const path of [`/api/lettings/resolutions/${ctx.rs.id}/landlord-paid`, `/api/lettings/resolutions/${ctx.rs.id}/bank-transfer`]) assert.equal((await o.post(path, {})).status, 404);
});
