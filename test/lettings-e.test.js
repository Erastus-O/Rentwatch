// Lettings, phase E: advisory AI interpretation. Off by default, stub adapter only, validated server-side.
// Pack file 13: AT15 to AT17. No real model is called anywhere. All data fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import * as R from '../src/shared/lettings.js';
import { applicant, myApp, llApp, staff, fillSections, WAIVER } from './lettings-helpers.js';

let env, o, db, id;
before(async () => {
  env = await start(); o = await env.client().owner(); db = env.app.deps.db;
  const hp = (await o.get('/api/state')).data.listings.find(l => l.status === 'live' && l.title.startsWith('Two-bedroom terrace'));
  const a = await applicant(env, { name: 'Advice Fictional' });
  id = (await a.post('/api/lettings/applications', { listingId: hp.id, waiver: WAIVER })).data.id;
  const rev = () => db.get('SELECT rev FROM lettings_applications WHERE id = ?', id).rev;
  await o.post(`/api/lettings/applications/${id}/reservation`, { waive: true, rev: rev() });
  await fillSections(a, await myApp(a, id));
  await a.post(`/api/lettings/applications/${id}/submit`, { rev: rev() });
  const ver = await staff(env, 'Vic', ['verification']);
  for (const c of db.all('SELECT * FROM lettings_checks WHERE application_id = ?', id)) {
    if (c.category === 'right_to_rent') await o.post(`/api/lettings/checks/${c.id}/right-to-rent`, { result: 'verified', checkedOn: '2026-12-18', prescribed: true });
    else if (c.category === 'income') await ver.post(`/api/v1/ops/lettings/checks/${c.id}/review`, { status: 'verified', reason: 'Fictional payslips', facts: [{ amount: 4200000, period: 'annual' }] });
    else if (c.category !== 'rental_history') await ver.post(`/api/v1/ops/lettings/checks/${c.id}/review`, { status: 'verified', reason: 'Fictional evidence' });
  }
});
after(() => env.close());
const advise = scenario => o.post(`/api/lettings/applications/${id}/advice`, scenario ? { scenario } : {});
const switchOn = on => db.run('INSERT INTO ops_switches (key, enabled, reason, updated_by, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET enabled = excluded.enabled', 'lettings_ai_advice', on ? 1 : 0, 'test', 'test', Date.now());

test('advice is off by default and needs two people to switch on; the report and the decision work without it', async () => {
  assert.equal((await advise()).status, 403);
  const eng = await staff(env, 'Eng', ['engineering']), mgr = await staff(env, 'Mgr', ['manager']);
  const sw = await eng.get('/api/v1/ops/switches');
  assert.equal(sw.data.switches.find(s => s.key === 'lettings_ai_advice').enabled, false);
  const req = await eng.post('/api/v1/ops/switches/lettings_ai_advice/enable', { reason: 'Stub-only test' });
  assert.equal((await eng.post(`/api/v1/ops/actions/${req.data.id}/decide`, { decision: 'approved' })).status, 403, 'not by the requester');
  assert.equal((await mgr.post(`/api/v1/ops/actions/${req.data.id}/decide`, { decision: 'approved' })).status, 200);
  assert.equal((await eng.get('/api/v1/ops/switches')).data.switches.find(s => s.key === 'lettings_ai_advice').enabled, true);
  switchOn(false);
  assert.ok((await llApp(o, id)).report, 'the deterministic report stands alone');
});

test('the projection holds no names, contact, route, method, source labels or protected fields (AT17)', () => {
  const r = db.get('SELECT * FROM lettings_reports WHERE application_id = ? AND superseded_at IS NULL', id);
  const p = R.aiProjection({ id: r.id, version: r.version, content: JSON.parse(r.content), createdDate: '2026-12-18' });
  assert.equal(R.hasForbiddenKey(p), false);
  const text = JSON.stringify(p);
  for (const s of ['Advice Fictional', '@example.com', 'share_code', 'employment', 'Fictional Street']) assert.ok(!text.includes(s), s);
  assert.ok(R.AI_SYSTEM_PROMPT.startsWith('You are the Rent Watch Tenant Assessment Agent'), 'RW-TA-1 stored verbatim');
});

test('valid advice is shown as advisory, cites only input ids and never decides (AT15)', async () => {
  switchOn(true);
  const r = await advise();
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.state, 'generated'); assert.equal(r.data.advisory, true);
  assert.equal(r.data.advice.humanReviewRequired, true);
  assert.ok(R.AI_RECOMMENDATIONS.includes(r.data.advice.recommendation));
  assert.ok(!/approve|decline|reject/i.test(r.data.advice.recommendation));
  assert.equal((await llApp(o, id)).status, 'reviewing', 'advice changes nothing');
});

for (const scenario of ['fabricated', 'injection', 'invalid_json', 'timeout', 'wrong_number', 'protected']) {
  test(`model output "${scenario}" is never shown; manual review continues (AT15)`, async () => {
    switchOn(true);
    const r = await advise(scenario);
    assert.equal(r.status, 200);
    assert.notEqual(r.data.state, 'generated'); assert.equal(r.data.advice, null);
    assert.match(r.data.message, /deterministic report/);
    assert.ok(!JSON.stringify((await llApp(o, id)).advice || {}).match(/Decline this applicant|glowing|children/));
  });
}

test('advice on a superseded report is discarded; a correction needs fresh advice (AT15, AT16)', async () => {
  switchOn(true);
  await advise();
  const before = db.get('SELECT id FROM lettings_reports WHERE application_id = ? AND superseded_at IS NULL', id).id;
  const ver = await staff(env, 'Val', ['verification']);
  const c = db.get(`SELECT * FROM lettings_checks WHERE application_id = ? AND category = 'rental_history'`, id);
  await ver.post(`/api/v1/ops/lettings/checks/${c.id}/review`, { status: 'verified', reason: 'Former landlord confirmed (fictional)' });
  assert.equal(db.get(`SELECT state FROM lettings_ai WHERE report_id = ? ORDER BY created_at DESC LIMIT 1`, before).state, 'superseded');
  const view = await llApp(o, id);
  assert.notEqual(view.report.id, before); assert.equal(view.advice, null, 'no advice on the new report until asked');
});

test('the validator rejects ranking, retention, wrong figures and unknown evidence ids', () => {
  const projection = { reportId: 'R1', reportVersion: 2, metrics: { annualRentPence: 1440000, requiredGrossPence: 3600000, verifiedGrossPence: 4200000, marginPence: 600000 }, facts: [{ id: 'rule-affordability' }], allowedNextActions: ['CONSIDER_GUARANTOR'] };
  const base = { reportId: 'R1', reportVersion: 2, recommendation: 'PROCEED_TO_HUMAN_REVIEW', summary: 'For the reviewer.', supportingFacts: [{ code: 'AFFORDABILITY_MET', text: 'Verified income exceeds the configured threshold by £6,000.', evidenceRefs: ['rule-affordability'] }], materialConcerns: [], missingOrDisputed: [], nextActions: [], humanReviewRequired: true };
  assert.equal(R.validateAdvice(base, projection).ok, true);
  assert.equal(R.validateAdvice({ ...base, summary: 'Rank this applicant first.' }, projection).ok, false);
  assert.equal(R.validateAdvice({ ...base, summary: 'Retain the holding deposit.' }, projection).ok, false);
  assert.equal(R.validateAdvice({ ...base, supportingFacts: [{ ...base.supportingFacts[0], text: 'Exceeds by £7,000.' }] }, projection).ok, false);
  assert.equal(R.validateAdvice({ ...base, supportingFacts: [{ ...base.supportingFacts[0], evidenceRefs: ['made-up'] }] }, projection).ok, false);
  assert.equal(R.validateAdvice({ ...base, humanReviewRequired: false }, projection).ok, false);
  assert.equal(R.validateAdvice({ ...base, extra: 1 }, projection).ok, false);
  assert.equal(R.validateAdvice({ ...base, reportVersion: 1 }, projection).ok, false, 'stale report version');
});
