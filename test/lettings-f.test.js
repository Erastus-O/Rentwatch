// Lettings, phase F: documents, signatures, move-in money, deposit protection, handover and activation.
// Pack file 13: AT19 to AT25 (one fictional journey, in order). All sandbox; no legal document is produced.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { T0 } from '../src/shared/domain.js';
import * as R from '../src/shared/lettings.js';
import { applicant, myApp, llApp, staff, fillSections, newProperty, WAIVER } from './lettings-helpers.js';

let env, o, db, a, id, tid, resId, listingId;
const key = () => ({ 'Idempotency-Key': 'k-' + Math.random().toString(36).slice(2) });
const appRev = () => db.get('SELECT rev FROM lettings_applications WHERE id = ?', id).rev;
const link = () => db.get('SELECT * FROM lettings_tenancy_links WHERE application_id = ?', id);
before(async () => {
  env = await start(); o = await env.client().owner(); db = env.app.deps.db;
  const l = await o.post('/api/listings', { title: 'Fictional flat for the move-in example', type: 'flat', area: 'Headingley, Leeds', district: 'LS6', bedrooms: 1, rent: '1200', deposit: '1384.60', holding: '276.92', available: T0(), epc: 'C', description: 'A fictional one-bedroom flat used only to test the Lettings move-in example figures.' });
  listingId = l.data.id;
  await o.post(`/api/listings/${listingId}/status`, { status: 'live' });
  const pid = await newProperty(o, '14 Example Lane, Leeds');
  a = await applicant(env, { name: 'Mover Fictional' });
  id = (await a.post('/api/lettings/applications', { listingId, waiver: WAIVER })).data.id;
  // Holding deposit of one week (£276.92), paid in the sandbox.
  await o.post(`/api/lettings/applications/${id}/reservation`, { amount: 27692, rev: appRev() });
  resId = db.get('SELECT id FROM lettings_reservations WHERE application_id = ?', id).id;
  const co = await a.post(`/api/lettings/reservations/${resId}/checkout`, {}, key());
  await a.post(`/api/lettings/sandbox/attempts/${co.data.attemptId}`, { scenario: 'succeeded' });
  await fillSections(a, await myApp(a, id));
  await a.post(`/api/lettings/applications/${id}/submit`, { rev: appRev() });
  const ver = await staff(env, 'Vin', ['verification']);
  for (const c of db.all('SELECT * FROM lettings_checks WHERE application_id = ?', id)) {
    if (c.category === 'right_to_rent') await o.post(`/api/lettings/checks/${c.id}/right-to-rent`, { result: 'verified', checkedOn: T0(), prescribed: true });
    else if (c.category === 'income') await ver.post(`/api/v1/ops/lettings/checks/${c.id}/review`, { status: 'verified', reason: 'Fictional payslips', facts: [{ amount: 4200000, period: 'annual' }] });
    else await ver.post(`/api/v1/ops/lettings/checks/${c.id}/review`, { status: 'verified', reason: 'Fictional evidence' });
  }
  await o.post(`/api/lettings/applications/${id}/property`, { propertyId: pid, rev: appRev() });
  const rep = (await llApp(o, id)).report;
  const d = await o.post(`/api/lettings/applications/${id}/decisions`, { reportId: rep.id, outcome: 'APPROVE', reasonCodes: ['AFFORDABILITY_MET', 'REQUIRED_CHECKS_COMPLETE'], explanation: 'Verified income meets the published criterion; checks complete.', consideredAlternatives: 'None needed' }, { 'If-Match': String(appRev()), ...key() });
  assert.equal(d.status, 200, JSON.stringify(d.data));
  tid = d.data.draftTenancy.tenancyId;
});
after(() => env.close());

test('no rent or deposit before the agreement is signed (AT21)', async () => {
  const r = await a.post(`/api/lettings/tenancies/${tid}/move-in-checkout`, {}, key());
  assert.equal(r.status, 422); assert.match(r.data.error, /before the tenancy agreement is signed/);
  assert.equal((await a.post(`/api/lettings/reservations/${resId}/credit-consents`, { destination: 'deposit', agree: true })).status, 422, 'no credit before signing');
});

test('terms: deposit within the cap; a new version is immutable history; the preview says it is not a legal document', async () => {
  const over = await o.req('PATCH', `/api/lettings/tenancies/${tid}/draft-terms`, { depositPence: R.depositCapPence(120000) + 1, rev: link().rev });
  assert.equal(over.status, 422);
  const ok = await o.req('PATCH', `/api/lettings/tenancies/${tid}/draft-terms`, { depositPence: 138461, startDate: T0(), rev: link().rev });
  assert.equal(ok.status, 200, JSON.stringify(ok.data)); assert.equal(ok.data.version, 2);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM lettings_terms WHERE tenancy_id = ?', tid).n, 2, 'version 1 kept');
  const view = (await llApp(o, id)).tenancy;
  assert.match(view.agreementPreview, /NOT A LEGAL DOCUMENT/); assert.equal(view.terms.depositPence, 138461);
});

test('missing statutory information blocks issue; delivery is recorded with evidence; other tenants are denied (AT19)', async () => {
  const issue = () => o.post(`/api/lettings/tenancies/${tid}/signature-envelopes`, { termsVersion: link().terms_version, rev: link().rev });
  const blocked = await issue();
  assert.equal(blocked.status, 422); assert.ok(blocked.data.blockers.some(b => /Written statement/.test(b))); assert.ok(blocked.data.blockers.some(b => /Gas safety/.test(b)));
  assert.equal((await o.post(`/api/lettings/tenancies/${tid}/documents/terms`, { deliveredOn: T0() })).status, 400, 'a reference is needed before delivery');
  for (const item of ['terms', 'epc', 'eicr']) assert.equal((await o.post(`/api/lettings/tenancies/${tid}/documents/${item}`, { ref: item.toUpperCase() + '-FICTIONAL-1', deliveredOn: T0(), validUntil: '2030-01-01' })).status, 200);
  assert.equal((await o.post(`/api/lettings/tenancies/${tid}/documents/gas`, { applicability: 'NOT_REQUIRED' })).status, 400, 'say why');
  assert.equal((await o.post(`/api/lettings/tenancies/${tid}/documents/gas`, { applicability: 'NOT_REQUIRED', reason: 'No gas supply at the property (fictional)' })).status, 200);
  const stranger = await applicant(env);
  assert.equal((await stranger.post(`/api/lettings/tenancies/${tid}/documents/terms/ack`)).status, 404, 'cross-tenant access denied');
  assert.equal((await a.post(`/api/lettings/tenancies/${tid}/documents/terms/ack`)).status, 200);
  const r = await issue();
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(link().stage, 'issued');
});

test('a partial signature is not execution; a stale or tampered completion is refused; all signers and the exact version execute once (AT20)', async () => {
  const lead = (await myApp(a, id)).tenancy;
  assert.equal(lead.envelope.signers.length, 2);
  await a.post(`/api/lettings/tenancies/${tid}/sign`, {});
  assert.equal(link().stage, 'issued', 'one of two signatures');
  // The landlord changes the terms before signing: the unsigned envelope is withdrawn... but the tenant has signed,
  // so the change is refused and goes to legal review.
  const change = await o.req('PATCH', `/api/lettings/tenancies/${tid}/draft-terms`, { startDate: T0(), rev: link().rev });
  assert.equal(change.status, 409); assert.ok(db.get('SELECT id FROM cases WHERE key = ?', 'lettings:terms-after-sign:' + tid));
  // A tampered final document is not accepted.
  const env1 = db.get(`SELECT * FROM lettings_envelopes WHERE tenancy_id = ? AND status IN ('sent','partially_signed')`, tid);
  await o.post(`/api/lettings/tenancies/${tid}/sign`, { action: 'tamper', envelopeRef: env1.provider_ref });
  assert.notEqual(link().stage, 'executed');
  assert.ok(db.get('SELECT id FROM cases WHERE key = ?', 'lettings:stale-envelope:' + env1.id));
  assert.equal(link().stage, 'draft', 'the failed envelope returns the agreement to draft');
  // After legal review (fictional), a fresh envelope on a new version.
  const v3 = await o.req('PATCH', `/api/lettings/tenancies/${tid}/draft-terms`, { startDate: T0(), rev: link().rev });
  assert.equal(v3.status, 200, JSON.stringify(v3.data));
  const iss = await o.post(`/api/lettings/tenancies/${tid}/signature-envelopes`, { termsVersion: link().terms_version, rev: link().rev });
  assert.equal(iss.status, 200, JSON.stringify(iss.data));
  // The old envelope completing late is refused.
  await o.post(`/api/lettings/tenancies/${tid}/sign`, { action: 'complete_stale', envelopeRef: env1.provider_ref });
  assert.equal(link().stage, 'issued');
  await a.post(`/api/lettings/tenancies/${tid}/sign`, {});
  await o.post(`/api/lettings/tenancies/${tid}/sign`, {});
  await o.post(`/api/lettings/tenancies/${tid}/sign`, {});
  assert.equal(link().stage, 'executed');
  assert.equal(db.get(`SELECT COUNT(*) AS n FROM lettings_obligations WHERE tenancy_id = ? AND kind = 'INITIAL_RENT'`, tid).n, 1);
  assert.equal(db.get(`SELECT COUNT(*) AS n FROM lettings_obligations WHERE tenancy_id = ? AND kind = 'TENANCY_DEPOSIT'`, tid).n, 1);
  // Entering the agreement is a holding-deposit trigger: refund by default unless the tenant agrees to a credit.
  const rs = db.get(`SELECT * FROM lettings_resolutions WHERE reservation_id = ? AND status = 'due'`, resId);
  assert.equal(rs.trigger, 'agreement_entered'); assert.equal(rs.due_date, R.refundDeadline(T0()));
});

test('with explicit consent the holding deposit is credited once; the move-in total is £2,307.69 (AT09, AT21)', async () => {
  assert.equal((await a.post(`/api/lettings/reservations/${resId}/credit-consents`, { destination: 'deposit' })).status, 422, 'consent must be explicit');
  const c = await a.post(`/api/lettings/reservations/${resId}/credit-consents`, { destination: 'deposit', agree: true });
  assert.equal(c.status, 200, JSON.stringify(c.data)); assert.equal(c.data.credited, 27692);
  assert.equal((await a.post(`/api/lettings/reservations/${resId}/credit-consents`, { destination: 'deposit', agree: true })).status, 409, 'not twice');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM lettings_receipts WHERE attempt_id IN (SELECT id FROM lettings_attempts WHERE scope_key = ?)', 'holding:' + resId).n, 1, 'no new receipt for the credit');
  const t = (await myApp(a, id)).tenancy;
  assert.equal(t.money.total, 230769);
  assert.deepEqual(t.money.lines.map(l => [l.kind, l.due]).sort(), [['INITIAL_RENT', 120000], ['TENANCY_DEPOSIT', 110769]]);
  assert.equal(db.get('SELECT status FROM lettings_reservations WHERE id = ?', resId).status, 'credited');
  const prot = db.get('SELECT * FROM lettings_protection WHERE tenancy_id = ?', tid);
  assert.equal(prot.receipt_date, T0(), 'the protection clock starts on the credit date');
});

test('move-in payment once; protection needs scheme, reference, date and proof; the 30-day date is tracked (AT21, AT22)', async () => {
  const co = await a.post(`/api/lettings/tenancies/${tid}/move-in-checkout`, {}, key());
  assert.equal(co.status, 200, JSON.stringify(co.data)); assert.equal(co.data.amountPence, 230769);
  await a.post(`/api/lettings/sandbox/attempts/${co.data.attemptId}`, { scenario: 'duplicate' });
  assert.equal((await myApp(a, id)).tenancy.money.total, 0);
  assert.equal(db.get(`SELECT COUNT(*) AS n FROM lettings_journal WHERE type = 'move_in_received'`).n, 1);
  const bal = env.app.deps.lettings.journalBalance();
  assert.equal(bal.total, 0, 'the journal balances');
  const prot = db.get('SELECT * FROM lettings_protection WHERE tenancy_id = ?', tid);
  assert.equal(prot.due_date, R.protectionDeadline(T0()));
  assert.equal((await o.post(`/api/lettings/tenancies/${tid}/deposit-protection`, { step: 'registered', scheme: 'Fictional Deposit Scheme', protectedOn: T0() })).status, 422, 'no confirmation without proof');
  assert.equal(db.get('SELECT status FROM lettings_protection WHERE tenancy_id = ?', tid).status, 'pending');
  assert.equal((await o.post(`/api/lettings/tenancies/${tid}/deposit-protection`, { step: 'registered', scheme: 'Fictional Deposit Scheme', schemeRef: 'FDS-0001', protectedOn: T0(), proofRef: 'CERT-FICTIONAL-1' })).status, 200);
  assert.equal((await o.post(`/api/lettings/tenancies/${tid}/deposit-protection`, { step: 'information', deliveredOn: T0(), proofRef: 'EMAIL-FICTIONAL-1' })).status, 200);
  assert.equal(db.get('SELECT status FROM lettings_protection WHERE tenancy_id = ?', tid).status, 'information_delivered');
});

test('an appointment is not a handover; keys need the tenant’s confirmation; problems open an urgent case, never a lockout (AT23)', async () => {
  await o.post(`/api/lettings/tenancies/${tid}/move-in`, { action: 'schedule', at: T0() + 'T10:00' });
  assert.equal(db.get('SELECT status FROM lettings_move_in WHERE tenancy_id = ?', tid).status, 'coordinated');
  assert.equal((await a.post(`/api/lettings/tenancies/${tid}/move-in`, { action: 'confirm_keys' })).status, 409, 'nothing to confirm yet');
  await a.post(`/api/lettings/tenancies/${tid}/move-in`, { action: 'problem', issue: 'The front door key does not work (fictional).' });
  assert.ok(db.get(`SELECT id FROM cases WHERE key = ? AND priority = 'P0'`, 'lettings:move-in:' + tid));
  assert.equal(link().stage, 'executed', 'nothing cancelled');
  await o.post(`/api/lettings/tenancies/${tid}/move-in`, { action: 'keys', note: 'Two keys and a fob (fictional)' });
  assert.notEqual(db.get('SELECT status FROM lettings_move_in WHERE tenancy_id = ?', tid).status, 'handed_over');
  await a.post(`/api/lettings/tenancies/${tid}/move-in`, { action: 'confirm_keys' });
  assert.equal(db.get('SELECT status FROM lettings_move_in WHERE tenancy_id = ?', tid).status, 'handed_over');
});

test('activation runs the existing setup once: one first charge, the initial rent once, the same login (AT24)', async () => {
  const r = await o.post(`/api/lettings/tenancies/${tid}/activate`);
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.commenced, true);
  assert.equal((await o.post(`/api/lettings/tenancies/${tid}/activate`)).status, 409, 'replay refused');
  assert.equal(env.app.deps.lettings.postInitialRent(tid), null, 'posting again does nothing');
  const t = env.app.deps.repo.load(tid);
  assert.equal(t.status, 'active');
  assert.equal(t.entries.filter(e => e.type === 'charge').length, 1);
  assert.equal(t.entries.filter(e => e.type === 'receipt').length, 1); assert.equal(t.entries.find(e => e.type === 'receipt').p, -120000, 'receipts are negative in the rent ledger');
  assert.equal(t.entries.reduce((n, e) => n + e.p, 0), 0, 'nothing outstanding after the first month was paid');
  assert.equal(t.deposit, 138461); assert.equal(t.evidence.terms.ref, 'TERMS-FICTIONAL-1');
  const s = (await a.get('/api/state')).data;
  assert.equal(s.tenancy.id, tid, 'the applicant signs in to their rent account with the same login');
  assert.equal(s.tenancy.entries.reduce((n, e) => n + e.p, 0), 0, 'first month paid');
});

test('the tenant keeps their documents and rent records if the landlord’s subscription lapses (AT25)', async () => {
  db.run(`UPDATE subscriptions SET state = 'cancelled' WHERE org_id = (SELECT org_id FROM tenancies WHERE id = ?)`, tid);
  const s = (await a.get('/api/state')).data;
  assert.equal(s.tenancy.id, tid);
  const lt = await a.get('/api/lettings/state');
  assert.equal(lt.status, 200); assert.ok(lt.data.applications.find(x => x.id === id).tenancy.documents.length >= 5);
  const stranger = await applicant(env);
  assert.equal((await stranger.get(`/api/tenancies/${tid}`)).status, 404);
});
