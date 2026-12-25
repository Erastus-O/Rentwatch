// Lettings, phase D: verification (fixtures and reviewer facts), report, human decision, challenge, draft tenancy.
// Pack file 13: AT12 to AT14, AT16 to AT18. All data fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { applicant, myApp, llApp, staff, fillSections, newProperty, WAIVER } from './lettings-helpers.js';

let env, o, db, ver, listingId, propertyId;
before(async () => {
  env = await start(); o = await env.client().owner(); db = env.app.deps.db;
  ver = await staff(env, 'Vera', ['verification']);
  // A fictional £1,200 a month home, so the figures match the pack's worked example.
  const l = await o.post('/api/listings', { title: 'Fictional flat for the worked example', type: 'flat', area: 'Headingley, Leeds', district: 'LS6', bedrooms: 1, rent: '1200', deposit: '1384.60', available: '2027-01-20', epc: 'C', description: 'A fictional one-bedroom flat used only to test the Lettings worked example figures.' });
  listingId = l.data.id;
  const live = await o.post(`/api/listings/${listingId}/status`, { status: 'live' });
  assert.equal(live.status, 200, JSON.stringify(live.data));
  propertyId = await newProperty(o, '12 Example Lane, Leeds');
});
after(() => env.close());

const appRev = id => db.get('SELECT rev FROM lettings_applications WHERE id = ?', id).rev;
const checksOf = id => db.all('SELECT * FROM lettings_checks WHERE application_id = ? AND status != ? ORDER BY created_at', id, 'superseded');
const free = () => db.run(`UPDATE lettings_reservations SET status = 'cancelled' WHERE status IN ('offered','checkout_locked','received','resolution_due')`);
// An application submitted with no holding deposit, ready for checks.
async function submitted(name, { idRoute = 'share_code', evidence = 'manual' } = {}) {
  free();
  const a = await applicant(env, { name });
  const { data: { id } } = await a.post('/api/lettings/applications', { listingId, waiver: WAIVER, intendedStart: '2027-01-20' });
  await o.post(`/api/lettings/applications/${id}/reservation`, { waive: true, rev: appRev(id) });
  const app = await myApp(a, id);
  await fillSections(a, app);
  const pid = app.me.participantId;
  await a.post(`/api/lettings/participants/${pid}/sections/identity`, { values: { idRoute }, submit: true });
  await a.post(`/api/lettings/participants/${pid}/sections/income`, { values: { sources: [{ kind: 'employment', amount: 350000, period: 'monthly', evidence }] }, submit: true });
  const s = await a.post(`/api/lettings/applications/${id}/submit`, { rev: appRev(id) });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  return { a, id };
}
const review = (c, status, extra = {}) => ver.post(`/api/v1/ops/lettings/checks/${c.id}/review`, { status, reason: 'Checked against fictional evidence', ...extra });
async function verifyAll(id, { gross = 4200000, rtr = 'verified', history = 'unavailable', credit = 'verified', material = false } = {}) {
  for (const c of checksOf(id)) {
    if (c.category === 'identity') await review(c, 'verified');
    if (c.category === 'right_to_rent') await o.post(`/api/lettings/checks/${c.id}/right-to-rent`, { result: rtr, checkedOn: '2026-12-18', prescribed: true, followUpDate: '2027-06-30' });
    if (c.category === 'income') await review(c, 'verified', { facts: [{ amount: gross, period: 'annual', sourceKind: 'employment', dedupeGroup: 'salary' }, { amount: gross, period: 'annual', sourceKind: 'bank_credit', dedupeGroup: 'salary' }] });
    if (c.category === 'credit') await review(c, credit, { finding: material ? 'material' : 'none' });
    if (c.category === 'rental_history' && c.status !== history) await review(c, history);
  }
}
const decide = (id, body, rev = appRev(id)) => o.post(`/api/lettings/applications/${id}/decisions`, body, { 'If-Match': `"${rev}"`, 'Idempotency-Key': 'd-' + Math.random() });

test('checks start on submission; identity and right to rent are independent; RTR pending blocks approval (AT12)', async () => {
  const { id } = await submitted('Checks Fictional');
  const cs = checksOf(id);
  assert.deepEqual([...new Set(cs.map(c => c.category))].sort(), ['credit', 'identity', 'income', 'rental_history', 'right_to_rent']);
  assert.ok(cs.every(c => c.status === 'pending'), 'nothing verified by submission or redirect');
  await review(cs.find(c => c.category === 'identity'), 'verified');
  const ll = await llApp(o, id);
  assert.equal(ll.report.content.identity, 'COMPLETE'); assert.equal(ll.report.content.rightToRent, 'PENDING');
  await o.post(`/api/lettings/applications/${id}/property`, { propertyId, rev: appRev(id) });
  const d = await decide(id, { reportId: (await llApp(o, id)).report.id, outcome: 'APPROVE', reasonCodes: ['REQUIRED_CHECKS_COMPLETE'], explanation: 'Trying to approve before right to rent is complete.' });
  assert.equal(d.status, 422); assert.match(d.data.error, /Right to rent/);
});

test('£42k verified on £1,200 rent gives the file 08 figures; payroll and bank credit count once; no history is neutral (AT13, AT14)', async () => {
  const { id } = await submitted('Figures Fictional');
  await verifyAll(id);
  const rep = (await llApp(o, id)).report.content;
  assert.equal(rep.annualRentPence, 1440000); assert.equal(rep.requiredGrossPence, 3600000); assert.equal(rep.verifiedGrossPence, 4200000);
  assert.equal(rep.grossRatio, 2.9167); assert.equal(rep.rentShareGross, 0.3429); assert.equal(rep.marginPence, 600000); assert.equal(rep.affordability, 'MET');
  assert.equal(rep.rentalHistory, 'UNAVAILABLE'); assert.ok(rep.missingFacts.includes('rental_reference'));
  assert.ok(rep.alternatives.includes('REVIEW_ALTERNATIVE_RENTAL_EVIDENCE'));
  assert.ok(!('score' in rep) && !('rank' in rep) && !('probability' in rep), 'no score, rank or probability');
  // Missing history is not a reason to decline.
  await o.post(`/api/lettings/applications/${id}/property`, { propertyId, rev: appRev(id) });
  const r = await decide(id, { reportId: (await llApp(o, id)).report.id, outcome: 'DECLINE', reasonCodes: ['AFFORDABILITY_NOT_MET_AFTER_ALTERNATIVES'], explanation: 'Declining because there is no reference.', consideredAlternatives: 'None considered at all' });
  assert.equal(r.status, 422);
});

test('a disputed finding is not treated as confirmed; the decision on the old report is stale (AT14, AT16)', async () => {
  const { a, id } = await submitted('Dispute Fictional');
  await verifyAll(id, { material: true });
  await o.post(`/api/lettings/applications/${id}/property`, { propertyId, rev: appRev(id) });
  const before = await llApp(o, id);
  assert.equal(before.report.content.credit, 'MATERIAL_FINDINGS');
  const credit = (await myApp(a, id)).me.checks.find(c => c.category === 'credit');
  assert.equal((await a.post(`/api/lettings/checks/${credit.id}/dispute`, { reason: 'This county court judgment is not mine (fictional).' })).status, 200);
  const after = await llApp(o, id);
  assert.equal(after.report.content.credit, 'DISPUTED'); assert.ok(after.report.version > before.report.version);
  const stale = await decide(id, { reportId: before.report.id, outcome: 'APPROVE', reasonCodes: ['REQUIRED_CHECKS_COMPLETE'], explanation: 'Approving on the report I saw earlier today.' }, before.rev);
  assert.equal(stale.status, 412, 'stale revision and report');
  const stale2 = await decide(id, { reportId: before.report.id, outcome: 'APPROVE', reasonCodes: ['REQUIRED_CHECKS_COMPLETE'], explanation: 'Approving on the report I saw earlier today.' });
  assert.equal(stale2.status, 412, 'current revision but old report');
  assert.equal((await decide(id, { reportId: after.report.id, outcome: 'DECLINE', reasonCodes: ['VERIFIED_MATERIAL_FINDING'], explanation: 'Declining on the disputed finding.', consideredAlternatives: 'Guarantor considered' })).status, 422, 'a disputed finding is not a verified material finding');
  const ok = await decide(id, { reportId: after.report.id, outcome: 'APPROVE', reasonCodes: ['AFFORDABILITY_MET', 'REQUIRED_CHECKS_COMPLETE'], explanation: 'Verified income meets the criterion; the disputed item is not relied on.', consideredAlternatives: 'n/a' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data)); assert.ok(ok.data.draftTenancy.tenancyId);
});

test('decisions need reasons and refuse protected criteria; only the human landlord decides (AT16, AT17)', async () => {
  const { id } = await submitted('Reasons Fictional');
  await verifyAll(id);
  const rep = (await llApp(o, id)).report;
  assert.equal((await decide(id, { reportId: rep.id, outcome: 'APPROVE', reasonCodes: [], explanation: 'Fine.' })).status, 422);
  assert.equal((await decide(id, { reportId: rep.id, outcome: 'DECLINE', reasonCodes: ['VERIFIED_MATERIAL_FINDING'], explanation: 'Declined because the applicant has children and is on benefits.', consideredAlternatives: 'none' })).status, 422);
  const noMatch = await o.post(`/api/lettings/applications/${id}/decisions`, { reportId: rep.id, outcome: 'APPROVE', reasonCodes: ['AFFORDABILITY_MET'], explanation: 'Approving without sending a revision header.' }, { 'Idempotency-Key': 'x1' });
  assert.equal(noMatch.status, 428, 'If-Match is required');
  const t = await applicant(env);
  assert.equal((await t.post(`/api/lettings/applications/${id}/decisions`, { reportId: rep.id, outcome: 'APPROVE' }, { 'If-Match': '1', 'Idempotency-Key': 'x2' })).status, 403, 'a tenant cannot decide');
  // A service principal (such as the advisory AI) is refused even with an owner role.
  assert.throws(() => env.app.deps.lettings.decide({ role: 'owner', service: 'ai', org_id: 'x' }, id, {}), /Only the landlord/);
});

test('identical evidence with a different verification route or method gives the same rules output (AT17)', async () => {
  const A = await submitted('Pair One Fictional', { idRoute: 'share_code', evidence: 'open_banking' });
  await verifyAll(A.id);
  const B = await submitted('Pair Two Fictional', { idRoute: 'documents', evidence: 'manual' });
  await verifyAll(B.id);
  const strip = c => { const { evidenceRefs, disputedFacts, ...rest } = c; return rest; };
  assert.deepEqual(strip((await llApp(o, A.id)).report.content), strip((await llApp(o, B.id)).report.content));
});

test('concurrent approvals create one draft tenancy through the existing model (AT18)', async () => {
  const { id } = await submitted('Approve Fictional');
  await verifyAll(id);
  await o.post(`/api/lettings/applications/${id}/property`, { propertyId, rev: appRev(id) });
  const rep = (await llApp(o, id)).report, rev = appRev(id);
  const body = { reportId: rep.id, outcome: 'APPROVE', reasonCodes: ['AFFORDABILITY_MET', 'REQUIRED_CHECKS_COMPLETE'], explanation: 'Verified income meets the published criterion; checks complete.', consideredAlternatives: 'No additional evidence required' };
  const rs = await Promise.all([decide(id, body, rev), decide(id, body, rev), decide(id, body, rev)]);
  assert.equal(rs.filter(r => r.status === 200).length, 1, rs.map(r => r.status).join(','));
  assert.equal(db.get('SELECT COUNT(*) AS n FROM lettings_tenancy_links WHERE application_id = ?', id).n, 1);
  const link = db.get('SELECT * FROM lettings_tenancy_links WHERE application_id = ?', id);
  const t = env.app.deps.repo.load(link.tenancy_id);
  assert.equal(t.status, 'draft'); assert.equal(t.propertyId, propertyId); assert.equal(t.rent, 120000); assert.equal(t.lettings.applicationId, id);
  assert.equal((await llApp(o, id)).status, 'tenancy_linked');
  // The setup wizard can't start it by hand.
  const s = await o.put(`/api/tenancies/${t.id}/setup`, { step: 0, data: { eng: true, type: true, single: true, monthly: true, auth: true } });
  assert.equal(s.status, 400); assert.match(s.data.error, /Lettings/);
});

test('a challenge goes to an independent reviewer; upheld reopens review on a fresh report (AT14, AT16)', async () => {
  const { a, id } = await submitted('Challenge Fictional');
  await verifyAll(id, { material: true });
  const rep = (await llApp(o, id)).report;
  const d = await decide(id, { reportId: rep.id, outcome: 'DECLINE', reasonCodes: ['VERIFIED_MATERIAL_FINDING'], explanation: 'A verified material credit finding after alternatives were considered.', consideredAlternatives: 'Guarantor and savings considered (fictional)' });
  assert.equal(d.status, 200, JSON.stringify(d.data));
  const mine = await myApp(a, id);
  assert.equal(mine.status, 'declined'); assert.match(mine.decisions.at(-1).explanation, /verified material/);
  const ch = await a.post(`/api/lettings/applications/${id}/challenges`, { decisionId: d.data.decisionId, text: 'The finding belongs to someone else at my old address (fictional).' });
  assert.equal(ch.status, 200);
  assert.equal((await ver.post(`/api/v1/ops/lettings/challenges/${ch.data.id}/review`, { outcome: 'upheld', note: 'x'.repeat(30) })).status, 403, 'not the person who reviewed the checks');
  const indep = await staff(env, 'Indy', ['reviewer']);
  const up = await indep.post(`/api/v1/ops/lettings/challenges/${ch.data.id}/review`, { outcome: 'upheld', note: 'The address match was wrong; the landlord should review again (fictional).' });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  const again = await llApp(o, id);
  assert.equal(again.status, 'reviewing');
  assert.ok(again.decisions.every(x => !x.current), 'the earlier decision is superseded');
});
