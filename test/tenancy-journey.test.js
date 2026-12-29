// Landlord set-up phase 2 and the invited tenant's full journey (Founder, 29 Dec 2026; reworked on the Founder's
// decisions on Legal's memo of the same day). Order: tenant details -> checks -> the tenant signs the agreement (tick) ->
// RentWatch summary -> landlord report -> "Approve and sign" -> the deposit (custodial scheme, sandbox) and the first
// month's rent (the landlord's own account, the existing rent payment) -> the rent account opens; the tenancy starts on
// its start date. Synthetic data only; no network.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { cleanDraft } from '../src/server/onboarding.js';
import { DEMO_JOURNEY } from '../src/server/verification.js';
import { LIVE_SCHEME, DEPOSIT_LIVE, makeSandboxScheme } from '../src/server/deposit-scheme.js';
import { LIVE_CREDIT, makeSandboxCredit } from '../src/server/credit-check.js';
import * as V from '../src/shared/verification.js';
import { buildAssessment, assertAdvisory, FORBIDDEN, ASSESSMENT_SETTINGS, SUMMARY_NAME } from '../src/shared/tenant-assessment.js';
import { renderAgreement, termsOf, TEMPLATE_VERSION, tickLabel, poundsInWords } from '../src/shared/tenancy-agreement.js';
import { addDays, T0, depositCap } from '../src/shared/domain.js';
import { sha256 } from '../src/server/repo.js';
import { readFileSync, readdirSync } from 'node:fs';

let env, D;
before(async () => { env = await start({ adminHost: null }); D = env.app.deps; });
after(() => env.close());

const PW = 'a long password';
const ADDRESS = '9 Notice Road, Leeds LS1 9ZZ';
const LANDLORD = { firstName: 'Jo', lastName: 'Landlord', business: 'Jo Lets', email: 'jo@landlord.example', phone: '', registration: '', noRegistration: true, password: PW, confirm: PW, adult: true, terms: true, privacy: true };
const pdf = (text = 'synthetic') => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`, 'latin1').toString('base64');
const codeFor = email => D.db.all(`SELECT subject FROM outbox WHERE kind = 'verifyCode' AND recipient = ? ORDER BY created_at`, email).map(m => m.subject.slice(0, 6)).at(-1);
const START = () => addDays(T0(), 30);
const draft = (over = {}) => ({
  plan: 'trial', scope: true, serviceAddress: ADDRESS,
  properties: [{ id: 'p1', address: '7 Synthetic Street, Leeds', postcode: 'LS6 3AA', kind: 'house' }],
  tenancies: [{ propertyId: 'p1', name: 'Casey Invited', email: 'casey.tenant@example.com', rent: '1000', dueDay: '5', start: START(), ...over }],
});

// Phase 1 and phase 2 for a new landlord: the landlord client (signed in, rent payments switched on), the invitations.
async function setUp(email, d = draft()) {
  const c = env.client();
  const s = await c.post('/api/v1/onboarding/signup', { ...LANDLORD, email });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  const v = await c.post(`/api/v1/onboarding/${s.data.id}/verify`, { token: s.data.token, code: codeFor(email) });
  assert.equal(v.status, 200); assert.equal(v.data.options.verification, true, 'verification offered in phase 2');
  const su = await c.post(`/api/v1/onboarding/${s.data.id}/setup`, { token: s.data.token, ...d });
  assert.equal(su.status, 200, JSON.stringify(su.data));
  const f = await c.post(`/api/v1/onboarding/${s.data.id}/finish`, { token: s.data.token });
  assert.equal(f.status, 200, JSON.stringify(f.data));
  const o = env.client();
  const si = await o.post('/api/auth/signin', { email, password: PW });
  assert.equal((await o.post('/api/auth/mfa', { pending: si.data.pending, code: si.data.demo.code })).status, 200);
  // The landlord's own payout account (simulated provider), so rent payments go to the landlord.
  assert.equal((await o.post('/api/settings/payments/connect', { holder: 'Jo Landlord', sortCode: '112233', account: '12345678' })).status, 200);
  const user = D.db.get('SELECT * FROM users WHERE email = ?', email);
  return { owner: o, user, invites: f.data.demo.invites, tid: D.db.get('SELECT id FROM tenancies WHERE org_id = ?', user.org_id).id };
}
const load = tid => D.repo.load(tid);
const join = (code, over = {}) => ({ code, postcode: 'LS6 3AA', firstName: 'Casey', lastName: 'Synthetic', phone: '07700 900111', password: 'tenant-long-pass', confirm: 'tenant-long-pass', terms: true, ...over });
async function tenantJoins(invite, over = {}) {
  const t = env.client();
  const r = await t.post('/api/invites/accept', join(invite.code, over));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return t;
}
async function completeChecks(t) {
  const put = async (kind, answers) => { const r = await t.put(`/api/verification/checks/${kind}`, { answers, submit: true }); assert.equal(r.status, 200, `${kind}: ${JSON.stringify(r.data)}`); };
  assert.equal((await t.post('/api/verification/checks/identity/documents', { type: 'passport', name: 'passport.pdf', data: pdf('id') })).status, 200);
  await put('identity', { method: 'upload' });
  await put('right_to_rent', { route: 'share_code', shareCode: 'ABC123XYZ', dob: '1990-01-01' });
  assert.equal((await t.post('/api/verification/checks/address/documents', { type: 'address_bank_statement', name: 'statement.pdf', data: pdf('addr') })).status, 400, 'a bank statement needs the covered-up tick');
  assert.equal((await t.post('/api/verification/checks/address/documents', { type: 'address_bank_statement', name: 'statement.pdf', data: pdf('addr'), redacted: true })).status, 200);
  await put('address', { currentAddress: '1 Old Road, Leeds', evidence: 'document' });
  await put('employment', { status: 'employed', employer: 'Synthetic Ltd' });
  await put('income', { annualGross: '36000' });
  assert.equal((await t.post('/api/verification/credit/check', { consent: true })).status, 200);
  assert.equal((await t.post('/api/verification/credit/share', { explanation: '' })).status, 200);
  await put('guarantor', { provide: 'no' });
  const s = await t.post('/api/verification/submit', { confirm: true });
  assert.equal(s.status, 200, JSON.stringify(s.data));
}
async function sign(t) {
  const a = (await t.get('/api/verification/agreement')).data;
  assert.equal((await t.post('/api/verification/agreement/shown', { item: 'agreement', hash: a.hash })).status, 200);
  const r = await t.post('/api/verification/agreement/sign', { agree: true, hash: a.hash }, { 'User-Agent': 'synthetic-browser/1.0' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return a;
}
const rtr = (o, tid) => o.post(`/api/verification/tenancies/${tid}/right-to-rent`, { person: 'Casey Synthetic', method: 'home_office_online', result: 'unlimited', checkedOn: T0() });
const approve = async (o, tid, over = {}) => { const s = (await o.get(`/api/verification/tenancies/${tid}`)).data; return o.post(`/api/verification/tenancies/${tid}/decision`, { reportVersion: s.report.version, outcome: 'APPROVE', reasons: ['AP1'], explanation: 'The checks I needed are complete.', confirm: true, ...over }); };
async function payDeposit(t) {
  const p = await t.post('/api/verification/deposit/pay');
  assert.equal(p.status, 200, JSON.stringify(p.data)); assert.equal(p.data.sandbox, true);
  const c = await t.post('/api/verification/deposit/confirm', { ref: p.data.ref });
  assert.equal(c.status, 200, JSON.stringify(c.data)); assert.equal(c.data.status, 'protected');
  return c.data;
}
async function payRent(t) {
  const p = await t.post('/api/verification/rent/pay', { method: 'card' });
  assert.equal(p.status, 200, JSON.stringify(p.data));
  const c = await t.post(`/api/payments/${p.data.payment.id}/demo-complete`, {});
  return { payment: p.data.payment, complete: c };
}

/* ---------------- set-up phase 2 ---------------- */
test('phase 2: tenant email required; deposit capped at 5 weeks (6 at £50,000 a year); verification only for a future start; address for service', () => {
  const opts = { verification: true };
  assert.throws(() => cleanDraft(draft({ email: '' }), opts), /email for Casey Invited/);
  assert.throws(() => cleanDraft(draft({ email: '' })), /email/, 'required wherever phase 1 runs');
  const d = cleanDraft(draft(), opts);
  assert.equal(d.tenancies[0].verify, true); assert.equal(d.tenancies[0].deposit, depositCap(100000)); assert.equal(d.serviceAddress, ADDRESS);
  assert.throws(() => cleanDraft(draft({ deposit: String(depositCap(100000) / 100 + 1) }), opts), /above the legal cap/);
  assert.equal(cleanDraft(draft({ rent: '5000', deposit: String(depositCap(500000) / 100) }), opts).tenancies[0].deposit, depositCap(500000));
  assert.throws(() => cleanDraft(draft({ rent: '4000', deposit: String(Math.floor(400000 * 12 / 52) * 6 / 100) }), opts), /5 weeks/, '£48,000 a year: 5 weeks');
  assert.throws(() => cleanDraft(draft({ start: addDays(T0(), -10), verify: true }), opts), /hasn.t started/);
  assert.equal(cleanDraft(draft({ start: addDays(T0(), -10) }), opts).tenancies[0].verify, false, 'a tenant already living there: off');
  assert.throws(() => cleanDraft({ ...draft(), scope: false }, opts), /Confirm at Review/);
  assert.throws(() => cleanDraft({ ...draft(), serviceAddress: '' }, opts), /address for service/);
});

test('set-up complete: the address for service is saved, then each tenant is emailed the existing invitation', async () => {
  const { tid, invites, user } = await setUp('invites@landlord.example', { ...draft(), tenancies: [draft().tenancies[0], { ...draft().tenancies[0], name: 'Lee Livesthere', email: 'lee.lives@example.com', start: addDays(T0(), -60), verify: false }] });
  assert.equal(JSON.parse(D.db.get('SELECT doc FROM org_settings WHERE org_id = ?', user.org_id).doc).business.noticeAddress, ADDRESS);
  assert.equal(invites.length, 2);
  for (const iv of invites) {
    const m = D.outbox.read(D.db.get(`SELECT id FROM outbox WHERE kind = 'invite' AND recipient = ?`, iv.email)?.id);
    assert.ok(m && m.subject === 'Your RentWatch invitation' && m.body.includes(`Your code is ${iv.code}`) && m.body.includes(`/app#invite=${encodeURIComponent(iv.code)}`));
  }
  const t = load(tid);
  assert.equal(t.status, 'draft'); assert.equal(t.verify.flow, 'full'); assert.equal(t.verify.stage, 'awaiting_tenant'); assert.equal(t.dueDay, 5);
  const other = D.db.all('SELECT id, doc, status FROM tenancies').map(r => ({ ...JSON.parse(r.doc), id: r.id, status: r.status })).find(x => x.tenant.name === 'Lee Livesthere');
  const w = env.client(), iv = invites.find(i => i.name === 'Lee Livesthere');
  assert.equal((await w.post('/api/invites/accept', { code: iv.code, postcode: 'LS6 3AA', email: 'lee.lives@example.com', password: 'tenant-long-pass', confirm: 'tenant-long-pass', terms: true })).status, 200, 'today\u2019s join form');
  assert.equal((await w.get('/api/state')).data.tenancy.setupWaiting, true);
  assert.equal((await w.get(`/api/tenancies/${other.id}`)).status, 403);
});

/* ---------------- tenant phase 1 ---------------- */
test('tenant phase 1: the invitation\u2019s email is read-only; names, phone, password and the terms box create the account', async () => {
  const { tid, invites } = await setUp('phase1@landlord.example', draft({ email: 'casey.p1@example.com' }));
  const iv = invites[0], t = env.client();
  const chk = (await t.post('/api/invites/check', { code: iv.code, postcode: 'LS6 3AA' })).data.invite;
  assert.equal(chk.journey, 'full'); assert.equal(chk.email, 'casey.p1@example.com');
  assert.match((await t.post('/api/invites/accept', join(iv.code, { email: 'someone.else@example.com' }))).data.error, /comes from your invitation/);
  assert.match((await t.post('/api/invites/accept', join(iv.code, { firstName: '' }))).data.error, /first name/);
  assert.match((await t.post('/api/invites/accept', join(iv.code, { phone: '12345' }))).data.error, /UK phone/);
  assert.match((await t.post('/api/invites/accept', join(iv.code, { terms: false }))).data.error, /18 or over/);
  assert.equal((await t.post('/api/invites/accept', join(iv.code))).status, 200);
  const u = D.db.get('SELECT * FROM users WHERE email = ?', 'casey.p1@example.com');
  assert.equal(u.name, 'Casey Synthetic'); assert.equal(u.phone, '07700 900111');
  const st = (await t.get('/api/state')).data;
  assert.deepEqual(st.verification.checks.map(c => c.kind), V.FULL_KINDS);
  assert.deepEqual(st.verification.journey.phases.map(p => p.key), ['details', 'checks', 'agreement', 'landlord', 'pay'], 'the new order');
  assert.equal(load(tid).verify.tenantDetails.firstName, 'Casey');
});

/* ---------------- credit check ---------------- */
test('credit check: consent first, soft search, the tenant sees the facts first and can explain; the landlord sees facts only, after sharing', async () => {
  const { invites, owner, tid } = await setUp('credit@landlord.example', draft({ email: 'casey.credit@example.com' }));
  const t = await tenantJoins(invites[0]);
  assert.equal((await t.post('/api/verification/credit/check', {})).status, 400);
  assert.equal((await t.post('/api/verification/credit/check', { consent: 'yes' })).status, 400, 'only an explicit tick');
  assert.equal((await t.put('/api/verification/checks/credit', { answers: { provide: 'yes' }, submit: true })).status, 400);
  assert.match(V.CREDIT_CHECK.points[0], /soft search/); assert.match(V.CREDIT_CHECK.consent, /soft credit search/);
  const r = await t.post('/api/verification/credit/check', { consent: true, scenario: 'records_found' });
  assert.equal(r.status, 200); assert.match(r.data.facts.join(' '), /County court judgment, 2022-03, £640, satisfied/);
  let st = (await t.get('/api/state')).data.verification;
  assert.equal(st.journey.credit.canShare, true); assert.equal(st.checks.find(c => c.kind === 'credit').state, 'draft', 'not complete until shared');
  assert.equal(st.journey.credit.answers.result.search, 'soft');
  await t.post('/api/verification/credit/share', { explanation: 'Paid in full in 2023 (synthetic).' });
  st = (await t.get('/api/state')).data.verification;
  assert.equal(st.checks.find(c => c.kind === 'credit').state, 'submitted');
  const line = V.creditLandlordLine(st.journey.credit.answers);
  assert.match(line, /soft search/); assert.match(line, /explanation: Paid in full/);
  assert.ok(!/\b(score|band|pass|fail|risk|colour|red|amber|green)\b/i.test(line), line);
  assert.equal((await t.post('/api/verification/credit/check', { consent: true })).status, 409);
  assert.equal(V.creditLandlordLine({ result: { nameLinked: true, records: [] } }), 'Credit check: not shared yet.', 'nothing before the tenant shares');
  assert.ok(V.LIVE.credit_provider_live === false && LIVE_CREDIT.live() === false); assert.throws(() => LIVE_CREDIT.run());
  assert.equal(makeSandboxCredit().run({ tenancyId: 'x' }).search, 'soft');
  void owner; void tid;
});

/* ---------------- the agreement ---------------- */
test('agreement: the landlord\u2019s name and address for service are there before signing; the tick is the signature; full signature record; re-sign on change', async () => {
  const { invites, owner, tid } = await setUp('agree@landlord.example', draft({ email: 'casey.agr@example.com' }));
  const t = await tenantJoins(invites[0]);
  await completeChecks(t);
  let a = (await t.get('/api/verification/agreement')).data;
  assert.ok(a.text.includes('Landlord: Jo Landlord trading as Jo Lets') && a.text.includes(`Landlord's address for notices (clause 15): ${ADDRESS}`), 'landlord details from the start');
  assert.ok(a.text.includes('section 48 of the Landlord and Tenant Act 1987') && a.text.includes('DRAFT: staging only'));
  assert.equal(a.tickLabel, tickLabel('Casey Synthetic')); assert.match(a.tickLabel, /I intend ticking this box to be my signature/);
  assert.equal((await t.post('/api/verification/agreement/sign', { agree: true, hash: a.hash })).status, 409, 'open it first');
  assert.equal((await t.post('/api/verification/agreement/shown', { item: 'agreement', hash: 'old' })).status, 409);
  assert.equal((await t.post('/api/verification/agreement/shown', { item: 'agreement', hash: a.hash })).status, 200);
  assert.equal((await t.post('/api/verification/agreement/sign', { agree: false, hash: a.hash })).status, 400);
  assert.equal((await t.post('/api/verification/agreement/sign', { agree: true, hash: 'stale' })).status, 409);
  const ready = () => D.db.get(`SELECT COUNT(*) AS n FROM outbox WHERE subject = ? AND recipient = ?`, 'Your tenant\u2019s report is ready', 'agree@landlord.example').n;
  assert.equal(ready(), 0);
  assert.equal((await t.post('/api/verification/agreement/sign', { agree: true, hash: a.hash }, { 'User-Agent': 'synthetic-browser/1.0' })).status, 200);
  const row = D.db.get(`SELECT * FROM tv_agreements WHERE tenancy_id = ? AND kind = 'tenant_signed'`, tid);
  assert.equal(row.template_version, TEMPLATE_VERSION); assert.equal(row.doc_hash, sha256(a.text), 'SHA-256 of the exact text shown');
  assert.equal(row.tick_label, tickLabel('Casey Synthetic')); assert.equal(row.unticked_default, 1); assert.ok(row.tick_version && row.ip && row.user_agent === 'synthetic-browser/1.0');
  assert.equal(JSON.parse(row.deliveries)[0].item, 'agreement', 'documents shown before signing');
  assert.equal(row.auth_method, null, 'the emailed code at signing is a pending Founder decision');
  assert.equal(ready(), 1, 'checks sent and agreement signed: the landlord is told once');
  // A change to the landlord's details after signing: the tenant signs again.
  assert.equal((await owner.put('/api/settings/business', { orgName: 'Jo Lets', noticeAddress: '10 New Notice Road, Leeds LS1 1AB', prsRegistration: '' })).status, 200);
  a = (await t.get('/api/verification/agreement')).data;
  assert.equal(a.signed, false); assert.equal(a.needsResign, true);
  assert.ok(D.db.get(`SELECT id FROM outbox WHERE recipient = ? AND subject = ?`, 'casey.agr@example.com', 'Please sign your tenancy agreement again'));
  assert.equal((await owner.get(`/api/verification/tenancies/${tid}`)).data.journey.ready, false);
  // A change to the terms too.
  await sign(t);
  assert.equal((await owner.post(`/api/verification/tenancies/${tid}/terms`, { rent: '1100' })).status, 200);
  assert.equal((await t.get('/api/verification/agreement')).data.needsResign, true);
  await sign(t);
  // Withdrawing before the landlord signs.
  assert.equal((await t.post('/api/verification/agreement/withdraw')).status, 200);
  assert.equal((await t.get('/api/verification/agreement')).data.signed, false);
  await sign(t);
  assert.equal(D.db.get('SELECT COUNT(*) AS n FROM tv_agreements WHERE tenancy_id = ? AND kind = ?', tid, 'tenant_signed').n, 4, 'one row per signature; never overwritten');
  assert.equal(D.db.get('SELECT doc_hash FROM tv_agreements WHERE tenancy_id = ? AND seq = 1', tid).doc_hash, row.doc_hash);
});

test('RentWatch summary: rules-based, never a decision; the tenant sees the same summary', async () => {
  const report = V.buildReport({ rent: 100000, tenantName: 'Casey', rows: { personal: { state: 'submitted', answers: { legalName: 'Casey' } }, income: { state: 'submitted', answers: { annualGross: 3600000, sources: [] } } }, docs: [], rtr: [], flow: 'full' });
  const a = buildAssessment(report, { identity: { confirmed: true, nameMatch: false }, agreement: { signed: false }, tenantName: 'Casey S', invitedName: 'Casey', guarantorRequired: true });
  assert.equal(a.name, 'RentWatch summary'); assert.equal(SUMMARY_NAME, 'RentWatch summary');
  assert.match(a.title, /^RentWatch summary: for your information/); assert.match(a.tenantNote, /This is the summary your landlord sees/);
  assert.ok(!/\bAI\b|artificial intelligence/i.test(JSON.stringify(a)), 'never called AI');
  assert.equal(a.affordability.percent, '33.33%');
  for (const w of ['We recommend letting', 'Approve this tenant', 'Decline', 'low risk', 'credit score 700', 'the tenant passed', 'ranked first', 'suitable tenant']) assert.throws(() => assertAdvisory({ missing: [{ text: w }] }), /decision words/, w);
  assert.ok(!FORBIDDEN.test(JSON.stringify({ ...a, sources: [], title: '', note: '', tenantTitle: '', tenantNote: '' })));
  assert.equal(ASSESSMENT_SETTINGS.externalAi, false);
  // The same summary on both sides, in the app.
  const o = await env.client().owner();
  const id = D.db.get('SELECT tenancy_id FROM users WHERE email = ?', DEMO_JOURNEY.email).tenancy_id;
  const tc = env.client(); assert.equal((await tc.post('/api/auth/signin', { email: DEMO_JOURNEY.email, password: DEMO_JOURNEY.password })).status, 200);
  const ls = (await o.get(`/api/verification/tenancies/${id}`)).data.journey.summary, ts = (await tc.get('/api/state')).data.verification.journey.summary;
  assert.deepEqual({ ...ts, note: null }, { ...ls, note: null });
  // No "escrow" anywhere in the product.
  const files = ['src/server', 'src/shared', 'web'].flatMap(d => readdirSync(d, { recursive: true }).filter(f => /\.(js|jsx)$/.test(f)).map(f => `${d}/${f}`));
  assert.ok(!files.some(f => /escrow/i.test(readFileSync(f, 'utf8'))), 'never the word escrow');
});

/* ---------------- approval, money, activation, inventory ---------------- */
test('order: no deposit or rent before both signatures; Approve needs Right to Rent and the tenant\u2019s signature, not the deposit', async () => {
  const { invites, owner, tid } = await setUp('order@landlord.example', draft({ email: 'casey.order@example.com' }));
  const t = await tenantJoins(invites[0]);
  await completeChecks(t);
  assert.equal((await t.post('/api/verification/deposit/pay')).status, 409, 'no deposit before approval (it would be a holding deposit)');
  assert.equal((await t.post('/api/verification/rent/pay', { method: 'card' })).status, 409, 'no rent before approval');
  let r = await approve(owner, tid);
  assert.equal(r.status, 422); assert.match(r.data.error, /Right to Rent/); assert.match(r.data.error, /not signed/); assert.ok(!/deposit/i.test(r.data.error));
  assert.equal((await rtr(owner, tid)).status, 200);
  r = await approve(owner, tid);
  assert.equal(r.status, 422); assert.match(r.data.error, /not signed/);
  await sign(t);
  assert.equal((await approve(owner, tid, { confirm: false })).status, 400, 'the landlord\u2019s confirmation is needed');
  r = await approve(owner, tid);
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.agreed, true);
  const tt = load(tid);
  assert.equal(tt.verify.stage, 'agreed'); assert.equal(tt.status, 'draft', 'not open until the deposit and first rent are paid');
  const fin = D.db.get(`SELECT * FROM tv_agreements WHERE tenancy_id = ? AND kind = 'final'`, tid);
  assert.equal(fin.landlord_name, 'Jo Landlord'); assert.ok(fin.decision_id && fin.report_version && fin.final_hash);
  const sig = D.db.get(`SELECT * FROM tv_agreements WHERE tenancy_id = ? AND kind = 'tenant_signed'`, tid);
  assert.equal(fin.doc_hash, sig.doc_hash, 'the executed version is the text the tenant signed, plus the signature lines');
  const s = (await t.get('/api/state')).data.verification.journey;
  assert.ok(s.canPayDeposit && s.canPayRent && s.agreed);
});

test('money routes and activation: deposit to the sandbox custodial scheme, first rent to the landlord; the account opens when both are paid; inventory before the start date; both Evidence sections', async () => {
  const { invites, owner, tid, user } = await setUp('money@landlord.example', draft({ email: 'casey.money@example.com' }));
  const t = await tenantJoins(invites[0]);
  await completeChecks(t); await rtr(owner, tid); await sign(t);
  assert.equal((await approve(owner, tid)).status, 200);
  // Inventory: asked for straight after approval, before move-in.
  let lv = (await owner.get(`/api/verification/tenancies/${tid}`)).data.journey;
  assert.equal(lv.inventory.due, true); assert.equal(lv.inventory.byDate, START());
  assert.ok((await owner.get('/api/state')).data.tenancies.find(x => x.id === tid).inventoryDue);
  assert.equal((await owner.post(`/api/tenancies/${tid}/documents`, { kind: 'checkin', name: 'checkin.pdf', data: pdf('inventory') })).status, 200);
  assert.equal((await owner.get(`/api/verification/tenancies/${tid}`)).data.journey.inventory.due, false);
  assert.ok(load(tid).start > T0(), 'before the start date');
  assert.equal((await t.get('/api/verification/inventory')).status, 200, 'the tenant sees it');
  assert.equal((await t.post('/api/verification/inventory/comment', { text: 'Scratch on the kitchen door was already there (synthetic).' })).status, 200);
  assert.equal((await owner.get(`/api/verification/tenancies/${tid}`)).data.journey.inventory.comments.length, 1);
  // Deposit: the sandbox custodial scheme. RentWatch holds nothing.
  const dep = await payDeposit(t);
  assert.match(dep.schemeRef, /^DPS-SBX-/);
  const row = D.db.get(`SELECT * FROM tv_deposits WHERE tenancy_id = ? AND status = 'protected'`, tid);
  assert.equal(row.provider, 'sandbox'); assert.equal(row.protect_by, addDays(T0(), 30));
  assert.equal(load(tid).entries.length, 0, 'nothing in the rent ledger for the deposit');
  assert.equal(load(tid).status, 'draft', 'still waiting for the first rent');
  assert.ok(Object.values(DEPOSIT_LIVE).every(x => x === false) && LIVE_SCHEME.live() === false); assert.throws(() => LIVE_SCHEME.protect({}));
  assert.throws(() => makeSandboxScheme().protect({ tenancyId: 'x', amount: 0, paymentRef: 'p' }));
  // First rent: exactly one month, through the existing rent payment (to the landlord's own account).
  assert.equal((await t.post('/api/verification/rent/pay', { method: 'card' })).status, 200);
  const pay = D.db.get(`SELECT * FROM payments WHERE tenancy_id = ? ORDER BY created_at DESC LIMIT 1`, tid);
  assert.equal(pay.amount, 100000); assert.equal(pay.org_id, user.org_id);
  const c = await t.post(`/api/payments/${pay.id}/demo-complete`, {});
  assert.equal(c.status, 200, JSON.stringify(c.data)); assert.equal(c.data.status, 'succeeded');
  const tt = load(tid);
  assert.equal(tt.status, 'active'); assert.equal(tt.verify.stage, 'released');
  assert.ok(tt.entries.some(e => e.type === 'receipt' && e.p === -100000), 'the first rent is on the rent account');
  assert.ok(!tt.entries.some(e => e.type === 'charge'), 'no charge before the first due day');
  assert.equal(Number(tt.firstDue.slice(8)), 5); assert.ok(tt.firstDue >= tt.start);
  // Both Evidence sections: the executed agreement with its completion certificate.
  const doc = (await owner.get('/api/state')).data.tenancies.find(x => x.id === tid).documents.find(d => d.kind === 'terms');
  assert.ok(doc && doc.status === 'current');
  const ts = (await t.get('/api/state')).data;
  assert.ok(ts.tenancy.documents.some(d => d.kind === 'terms' && d.id === doc.id) && ts.tenancy.documents.some(d => d.kind === 'checkin'));
  const text = Buffer.from((await t.get(`/api/tenancies/${tid}/documents/${doc.id}`)).data.data, 'base64').toString('latin1');
  assert.ok(text.includes('Completion certificate') && text.includes('Approve and sign') && text.includes(ADDRESS) && !/127\.0\.0\.1|::1|::ffff/.test(text), 'certificate without IP addresses');
});

test('demo: a fictional full-journey tenancy waits at the landlord-report stage', async () => {
  const o = await env.client().owner();
  const id = D.db.get('SELECT tenancy_id FROM users WHERE email = ?', DEMO_JOURNEY.email).tenancy_id;
  const s = (await o.get(`/api/verification/tenancies/${id}`)).data;
  assert.equal(s.stage, 'submitted'); assert.equal(s.journey.ready, true); assert.equal(s.journey.agreement.signed, true);
  assert.equal(s.journey.blockers.length, 1); assert.match(s.journey.blockers[0], /Right to Rent/);
});

test('held back: phase 2 still needs the email and sends invitations; no verification, today\u2019s join form', async () => {
  const saved = process.env.RW_HOLD_BACK;
  process.env.RW_HOLD_BACK = 'developers,investors,lettings,verification';
  const e = await start({ adminHost: null });
  try {
    const c = e.client(), email = 'held@landlord.example';
    const s = await c.post('/api/v1/onboarding/signup', { ...LANDLORD, email });
    const code = e.app.deps.db.all(`SELECT subject FROM outbox WHERE kind = 'verifyCode' AND recipient = ?`, email).at(-1).subject.slice(0, 6);
    const v = await c.post(`/api/v1/onboarding/${s.data.id}/verify`, { token: s.data.token, code });
    assert.equal(v.data.options.verification, false);
    assert.equal((await c.post(`/api/v1/onboarding/${s.data.id}/setup`, { token: s.data.token, ...draft({ email: '' }) })).status, 400);
    assert.equal((await c.post(`/api/v1/onboarding/${s.data.id}/setup`, { token: s.data.token, ...draft({ verify: true, deposit: '99999' }), scope: undefined })).status, 400, 'the deposit cap still applies');
    assert.equal((await c.post(`/api/v1/onboarding/${s.data.id}/setup`, { token: s.data.token, ...draft({ verify: true }), scope: undefined, serviceAddress: undefined })).status, 200);
    const f = await c.post(`/api/v1/onboarding/${s.data.id}/finish`, { token: s.data.token });
    const iv = f.data.demo.invites[0];
    assert.ok(e.app.deps.db.get(`SELECT id FROM outbox WHERE kind = 'invite' AND recipient = ?`, 'casey.tenant@example.com'));
    const tid = e.app.deps.db.get('SELECT id FROM tenancies WHERE org_id = (SELECT org_id FROM users WHERE email = ?)', email).id;
    assert.ok(!e.app.deps.repo.load(tid).verify);
    assert.equal((await e.client().post('/api/invites/check', { code: iv.code, postcode: 'LS6 3AA' })).data.invite.journey, undefined);
    const tc = e.client();
    assert.equal((await tc.post('/api/invites/accept', { code: iv.code, postcode: 'LS6 3AA', email: 'any.email@example.com', password: 'tenant-long-pass', confirm: 'tenant-long-pass', terms: true })).status, 200);
    assert.equal((await tc.post('/api/verification/deposit/pay')).status, 404);
  } finally { await e.close(); if (saved === undefined) delete process.env.RW_HOLD_BACK; else process.env.RW_HOLD_BACK = saved; }
});

test('the agreement renderer: Legal\u2019s clauses 1 to 18, landlord details in the signed text, only signature lines added on approval', () => {
  const terms = termsOf({ id: 'x1', address: '1 A Street, Leeds', postcode: 'LS1 1AA', rent: 95050, dueDay: 1, start: '2027-02-01', firstDue: '2027-02-01', deposit: 109673, tenant: { name: 'X' } },
    { tenantName: 'Casey Synthetic', landlord: { name: 'Jo Landlord', business: 'Jo Lets', address: '1 Notice Road, Leeds LS1 2BB' }, schemeName: 'Scheme' });
  const shown = renderAgreement(terms);
  for (let n = 1; n <= 18; n++) assert.ok(shown.sections.some(s => s.heading.startsWith(`${n}. `)), `clause ${n}`);
  assert.ok(shown.text.includes('Jo Landlord trading as Jo Lets') && shown.text.includes('1 Notice Road, Leeds LS1 2BB'));
  assert.ok(!/\{\{\w+\}\}/.test(shown.text)); assert.equal(poundsInWords(95050), 'nine hundred and fifty pounds and fifty pence');
  const exec = renderAgreement(terms, { tenantSignature: { at: Date.parse('2027-01-10T10:00:00Z'), id: 'sig_t' }, landlordSignature: { at: Date.parse('2027-01-11T10:00:00Z'), id: 'sig_l' } });
  const strip = s => s.replace(/^(Tenant|Landlord): .*\| .*$/gm, '');
  assert.equal(strip(exec.text), strip(shown.text), 'only the signature lines differ');
  assert.match(exec.text, /Tenant: Casey Synthetic \| Signed 10 January 2027/);
  assert.ok(!/escrow/i.test(exec.text));
});
