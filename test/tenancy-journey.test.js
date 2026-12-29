// Landlord set-up phase 2 and the invited tenant's full journey (Founder, 29 Dec 2026): tenant email required,
// invitations when the set-up completes, the tenant's personal details (email read-only), verification with the credit
// check (consent first, simulated provider), the deposit (sandbox custodial scheme only), the tenancy agreement (landlord
// details hidden until approval, signature on tick, re-signing after a change, hash stored), the advisory assessment,
// approval (Right to Rent, signature and deposit first), activation (agreement in both Evidence sections) and the
// inventory prompt. Synthetic data only; no network.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { cleanDraft } from '../src/server/onboarding.js';
import { DEMO_JOURNEY } from '../src/server/verification.js';
import { LIVE_SCHEME, DEPOSIT_LIVE, makeSandboxScheme } from '../src/server/deposit-scheme.js';
import { LIVE_CREDIT, makeSandboxCredit } from '../src/server/credit-check.js';
import * as V from '../src/shared/verification.js';
import { buildAssessment, assertAdvisory, FORBIDDEN, ASSESSMENT_SETTINGS } from '../src/shared/tenant-assessment.js';
import { renderAgreement, termsOf, LANDLORD_PENDING, TEMPLATE_VERSION } from '../src/shared/tenancy-agreement.js';
import { addDays, T0, depositCap } from '../src/shared/domain.js';
import { sha256 } from '../src/server/repo.js';

let env, D;
before(async () => { env = await start({ adminHost: null }); D = env.app.deps; });
after(() => env.close());

const PW = 'a long password';
const LANDLORD = { firstName: 'Jo', lastName: 'Landlord', business: '', email: 'jo@landlord.example', phone: '', registration: '', noRegistration: true, password: PW, confirm: PW, adult: true, terms: true, privacy: true };
const pdf = (text = 'synthetic') => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`, 'latin1').toString('base64');
const codeFor = email => D.db.all(`SELECT subject FROM outbox WHERE kind = 'verifyCode' AND recipient = ? ORDER BY created_at`, email).map(m => m.subject.slice(0, 6)).at(-1);
const START = () => addDays(T0(), 30);
const draft = (over = {}) => ({
  plan: 'trial', scope: true,
  properties: [{ id: 'p1', address: '7 Synthetic Street, Leeds', postcode: 'LS6 3AA', kind: 'house' }],
  tenancies: [{ propertyId: 'p1', name: 'Casey Invited', email: 'casey.tenant@example.com', rent: '1000', dueDay: '5', start: START(), ...over }],
});

// Phase 1 and phase 2 for a new landlord: returns the landlord client (signed in), the set-up and the invitations.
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
// The tenant completes every check of the full journey and sends them.
async function completeChecks(t) {
  const put = async (kind, answers) => { const r = await t.put(`/api/verification/checks/${kind}`, { answers, submit: true }); assert.equal(r.status, 200, `${kind}: ${JSON.stringify(r.data)}`); };
  assert.equal((await t.post('/api/verification/checks/identity/documents', { type: 'passport', name: 'passport.pdf', data: pdf('id') })).status, 200);
  await put('identity', { method: 'upload' });
  await put('right_to_rent', { route: 'share_code', shareCode: 'ABC123XYZ', dob: '1990-01-01' });
  assert.equal((await t.post('/api/verification/checks/address/documents', { type: 'address_bank_statement', name: 'statement.pdf', data: pdf('addr') })).status, 200, 'a bank statement for the address needs no redaction tick');
  await put('address', { currentAddress: '1 Old Road, Leeds', evidence: 'document' });
  await put('employment', { status: 'employed', employer: 'Synthetic Ltd' });
  await put('income', { annualGross: '36000' });
  assert.equal((await t.post('/api/verification/credit/check', { consent: true })).status, 200);
  await put('guarantor', { provide: 'no' });
  const s = await t.post('/api/verification/submit', { confirm: true });
  assert.equal(s.status, 200, JSON.stringify(s.data));
}
async function payDeposit(t) {
  const p = await t.post('/api/verification/deposit/pay');
  assert.equal(p.status, 200, JSON.stringify(p.data)); assert.equal(p.data.sandbox, true);
  const c = await t.post('/api/verification/deposit/confirm', { ref: p.data.ref });
  assert.equal(c.status, 200, JSON.stringify(c.data)); assert.equal(c.data.status, 'protected');
  return c.data;
}
async function sign(t) {
  const a = (await t.get('/api/verification/agreement')).data;
  const r = await t.post('/api/verification/agreement/sign', { agree: true, hash: a.hash });
  assert.equal(r.status, 200, JSON.stringify(r.data));
}
const approve = (o, tid, version, over = {}) => o.post(`/api/verification/tenancies/${tid}/decision`, { reportVersion: version, outcome: 'APPROVE', reasons: ['AP1'], explanation: 'The checks I needed are complete.', landlordAddress: '1 Landlord Street, Leeds LS1 1AA', ...over });

/* ---------------- set-up phase 2 ---------------- */
test('phase 2: the tenant\u2019s email is required; deposit capped at 5 weeks (6 at £50,000 a year); verification only for a future start', () => {
  const opts = { verification: true };
  assert.throws(() => cleanDraft(draft({ email: '' }), opts), /email for Casey Invited/);
  assert.throws(() => cleanDraft(draft({ email: '' })), /email/, 'required wherever phase 1 runs');
  const d = cleanDraft(draft(), opts).tenancies[0];
  assert.equal(d.verify, true, 'on by default for a tenancy that has not started');
  assert.equal(d.deposit, depositCap(100000), 'the deposit defaults to the cap');
  assert.throws(() => cleanDraft(draft({ deposit: String(depositCap(100000) / 100 + 1) }), opts), /above the legal cap/);
  assert.equal(cleanDraft(draft({ rent: '5000', deposit: String(depositCap(500000) / 100) }), opts).tenancies[0].deposit, depositCap(500000));
  assert.equal(depositCap(500000), Math.floor(500000 * 12 / 52) * 6, '6 weeks at £60,000 a year');
  assert.throws(() => cleanDraft(draft({ rent: '4000', deposit: String(Math.floor(400000 * 12 / 52) * 6 / 100) }), opts), /5 weeks/, '£48,000 a year: 5 weeks');
  assert.throws(() => cleanDraft(draft({ start: addDays(T0(), -10), verify: true }), opts), /hasn.t started/);
  assert.equal(cleanDraft(draft({ start: addDays(T0(), -10) }), opts).tenancies[0].verify, false, 'a tenant already living there: off');
  assert.equal(cleanDraft(draft({ verify: false }), opts).tenancies[0].verify, false, 'the landlord can switch it off');
  assert.throws(() => cleanDraft({ ...draft(), scope: false }, opts), /Confirm at Review/);
});

test('set-up complete: each tenant is emailed the existing invitation (code and link); held for the full journey', async () => {
  const { tid, invites } = await setUp('invites@landlord.example', { ...draft(), plan: 'trial', tenancies: [draft().tenancies[0], { ...draft().tenancies[0], name: 'Lee Livesthere', email: 'lee.lives@example.com', start: addDays(T0(), -60), verify: false }] });
  assert.equal(invites.length, 2);
  for (const iv of invites) {
    const m = D.outbox.read(D.db.get(`SELECT id FROM outbox WHERE kind = 'invite' AND recipient = ?`, iv.email)?.id);
    assert.ok(m, `invitation queued for ${iv.email}`);
    assert.equal(m.subject, 'Your RentWatch invitation');
    assert.ok(m.body.includes(`Your code is ${iv.code}`) && m.body.includes(`/app#invite=${encodeURIComponent(iv.code)}`), 'the existing template with the code and link');
  }
  const t = load(tid);
  assert.equal(t.status, 'draft'); assert.equal(t.verify.flow, 'full'); assert.equal(t.verify.stage, 'awaiting_tenant'); assert.equal(t.setupStep, 6);
  assert.equal(t.firstDue, (() => { const s = START(); return Number(s.slice(8)) <= 5 ? s.slice(0, 8) + '05' : null; })() || t.firstDue);
  assert.equal(t.dueDay, 5); assert.equal(t.deposit, depositCap(100000)); assert.equal(t.tenant.email, 'casey.tenant@example.com');
  // The tenant already living there: a draft the landlord confirms in the app. They can join and wait.
  const other = D.db.all('SELECT id, doc, status FROM tenancies').map(r => ({ ...JSON.parse(r.doc), id: r.id, status: r.status })).find(x => x.tenant.name === 'Lee Livesthere');
  assert.equal(other.status, 'draft'); assert.ok(!other.verify);
  const w = env.client();
  const iv = invites.find(i => i.name === 'Lee Livesthere');
  assert.equal((await w.post('/api/invites/accept', { code: iv.code, postcode: 'LS6 3AA', email: 'lee.lives@example.com', password: 'tenant-long-pass', confirm: 'tenant-long-pass', terms: true })).status, 200, 'today\u2019s join form');
  const st = (await w.get('/api/state')).data;
  assert.equal(st.tenancy.setupWaiting, true); assert.equal(st.tenancy.entries, undefined);
  assert.equal((await w.get(`/api/tenancies/${other.id}`)).status, 403, 'nothing else until the landlord finishes the set-up');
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
  assert.match((await t.post('/api/invites/accept', join(iv.code, { confirm: 'different-pass' }))).data.error, /different|match/i);
  assert.equal(D.db.get('SELECT COUNT(*) AS n FROM users WHERE email = ?', 'casey.p1@example.com').n, 0, 'nothing created yet');
  const r = await t.post('/api/invites/accept', join(iv.code));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const u = D.db.get('SELECT * FROM users WHERE email = ?', 'casey.p1@example.com');
  assert.equal(u.name, 'Casey Synthetic'); assert.equal(u.phone, '07700 900111'); assert.equal(u.role, 'tenant'); assert.ok(u.terms_version && u.privacy_ack_at);
  const st = (await t.get('/api/state')).data;
  assert.equal(st.tenancy.locked, true); assert.equal(st.verification.journey.flow, 'full');
  assert.deepEqual(st.verification.checks.map(c => c.kind), V.FULL_KINDS, 'personal details came from joining; the full journey\u2019s steps');
  assert.equal(load(tid).verify.tenantDetails.firstName, 'Casey');
  assert.equal((await t.put('/api/verification/checks/rental_history', { answers: { firstTime: true } })).status, 404, 'not part of the full journey');
});

/* ---------------- verification: credit check ---------------- */
test('credit check: refused without consent; with consent a simulated outcome only (no score), never a pass or fail word', async () => {
  const { invites, owner, tid } = await setUp('credit@landlord.example', draft({ email: 'casey.credit@example.com' }));
  const t = await tenantJoins(invites[0]);
  assert.equal((await t.post('/api/verification/credit/check', {})).status, 400);
  assert.equal((await t.post('/api/verification/credit/check', { consent: 'yes' })).status, 400, 'only an explicit tick');
  assert.equal((await t.put('/api/verification/checks/credit', { answers: { provide: 'yes' }, submit: true })).status, 400, 'no way around the consent screen');
  const r = await t.post('/api/verification/credit/check', { consent: true, scenario: 'records_found' });
  assert.equal(r.status, 200); assert.equal(r.data.outcome, 'records_found');
  const row = (await t.get('/api/state')).data.verification.checks.find(c => c.kind === 'credit');
  assert.equal(row.state, 'submitted');
  assert.deepEqual(Object.keys(row.answers.result).sort(), ['checkedAt', 'outcome', 'ref', 'simulated']);
  assert.ok(row.answers.consentAt && row.answers.consentVersion === V.CREDIT_NOTICE_VERSION);
  assert.equal((await t.post('/api/verification/credit/check', { consent: true })).status, 409, 'once');
  for (const line of Object.values(V.CREDIT_OUTCOMES).concat(V.creditLandlordLine({ declined: true }))) assert.ok(!/score|pass|fail|\brating\b/i.test(line), line);
  assert.ok(V.LIVE.credit_provider_live === false && LIVE_CREDIT.live() === false); assert.throws(() => LIVE_CREDIT.run());
  assert.equal(makeSandboxCredit().run({ tenancyId: 'x' }).simulated, true);
  void owner; void tid;
});

/* ---------------- deposit ---------------- */
test('deposit: paid only after the checks are sent, only through the sandbox custodial scheme; RentWatch holds nothing; 30-day deadline', async () => {
  const { invites, owner, tid, user } = await setUp('deposit@landlord.example', draft({ email: 'casey.dep@example.com' }));
  const t = await tenantJoins(invites[0]);
  assert.equal((await t.post('/api/verification/deposit/pay')).status, 409, 'checks first');
  await completeChecks(t);
  const p = await t.post('/api/verification/deposit/pay');
  assert.equal(p.status, 200); assert.equal(p.data.amount, depositCap(100000));
  assert.equal((await t.post('/api/verification/deposit/confirm', { ref: 'someone-elses' })).status, 409);
  assert.equal((await t.post('/api/verification/deposit/confirm', { ref: p.data.ref, outcome: 'failed' })).data.status, 'failed');
  const c = await t.post('/api/verification/deposit/confirm', { ref: p.data.ref });
  assert.equal(c.data.status, 'protected'); assert.match(c.data.schemeRef, /^DPS-SBX-/);
  const dep = D.db.get('SELECT * FROM tv_deposits WHERE tenancy_id = ? AND status = ?', tid, 'protected');
  assert.equal(dep.provider, 'sandbox'); assert.equal(dep.amount, depositCap(100000)); assert.equal(dep.protect_by, addDays(T0(), 30));
  const rec = JSON.parse(dep.scheme_record);
  assert.ok(rec.certificate.placeholder && rec.prescribedInformation.placeholder && rec.simulated);
  // No RentWatch-held balance: nothing in the rent ledger, the wallet or payments for the deposit.
  assert.equal(load(tid).entries.length, 0);
  assert.equal(D.db.get('SELECT COUNT(*) AS n FROM payments WHERE tenancy_id = ?', tid).n, 0);
  const view = (await owner.get(`/api/verification/tenancies/${tid}`)).data.journey.deposit;
  assert.equal(view.status, 'protected'); assert.equal(view.heldBy, 'scheme'); assert.equal(view.daysLeft, 30);
  assert.equal((await t.post('/api/verification/deposit/pay')).status, 409, 'once');
  assert.ok(Object.values(DEPOSIT_LIVE).every(x => x === false) && LIVE_SCHEME.live() === false); assert.throws(() => LIVE_SCHEME.protect({}));
  assert.throws(() => makeSandboxScheme().protect({ tenancyId: 'x', amount: 0, paymentRef: 'p' }));
  void user;
});

/* ---------------- agreement, assessment, approval ---------------- */
test('agreement: landlord details hidden until approval; signature on tick; re-sign after a change; hashes stored; report ready once', async () => {
  const { invites, owner, tid } = await setUp('agree@landlord.example', draft({ email: 'casey.agr@example.com' }));
  assert.equal((await owner.put('/api/settings/business', { orgName: 'Jo Lets', noticeAddress: '9 Notice Road, Leeds LS1 9ZZ', prsRegistration: '' })).status, 200);
  const t = await tenantJoins(invites[0]);
  await completeChecks(t);
  assert.equal((await t.post('/api/verification/agreement/sign', { agree: true, hash: 'x' })).status, 409, 'deposit first');
  await payDeposit(t);
  let a = (await t.get('/api/verification/agreement')).data;
  assert.equal(a.landlordShown, false); assert.ok(a.html.includes('appear here once your landlord approves'));
  assert.ok(!a.text.includes('9 Notice Road') && !a.text.includes('agree@landlord.example'), 'no landlord details before approval');
  assert.ok(a.text.includes('DRAFT (TODO-LEGAL)'));
  assert.equal((await t.post('/api/verification/agreement/sign', { agree: false, hash: a.hash })).status, 400);
  assert.equal((await t.post('/api/verification/agreement/sign', { agree: true, hash: 'stale' })).status, 409);
  assert.equal(D.db.get(`SELECT COUNT(*) AS n FROM outbox WHERE subject = ? AND recipient = ?`, 'Your tenant\u2019s report is ready', 'agree@landlord.example').n, 0, 'not ready before the signature');
  await sign(t);
  a = (await t.get('/api/verification/agreement')).data;
  assert.equal(a.signed, true); assert.match(a.text, /Signed electronically by Casey Synthetic on /);
  const row = D.db.get(`SELECT * FROM tv_agreements WHERE tenancy_id = ? AND kind = 'tenant_signed'`, tid);
  assert.equal(row.template_version, TEMPLATE_VERSION); assert.equal(row.terms_hash, a.hash); assert.equal(row.doc_hash, sha256(a.text));
  assert.equal(D.db.get(`SELECT COUNT(*) AS n FROM outbox WHERE subject = ? AND recipient = ?`, 'Your tenant\u2019s report is ready', 'agree@landlord.example').n, 1, 'the landlord is told once');
  let s = (await owner.get(`/api/verification/tenancies/${tid}`)).data;
  assert.equal(s.journey.ready, true);
  assert.ok(s.journey.agreement.signed && !s.journey.agreement.landlordShown);
  // The landlord changes the rent: the signature no longer counts, the tenant is asked to sign again.
  assert.equal((await owner.post(`/api/verification/tenancies/${tid}/terms`, { deposit: '500' })).status, 409, 'a protected deposit can\u2019t change');
  assert.equal((await owner.post(`/api/verification/tenancies/${tid}/terms`, { rent: '2000', deposit: String(depositCap(100000) / 100) })).status, 200);
  a = (await t.get('/api/verification/agreement')).data;
  assert.equal(a.signed, false); assert.equal(a.needsResign, true);
  assert.ok(D.db.get(`SELECT id FROM outbox WHERE recipient = ? AND subject = ?`, 'casey.agr@example.com', 'Please sign your tenancy agreement again'));
  s = (await owner.get(`/api/verification/tenancies/${tid}`)).data;
  assert.equal(s.journey.ready, false);
  // RtR recorded: approval is still blocked by the missing signature.
  assert.equal((await owner.post(`/api/verification/tenancies/${tid}/right-to-rent`, { person: 'Casey Synthetic', method: 'home_office_online', result: 'unlimited', checkedOn: T0() })).status, 200);
  s = (await owner.get(`/api/verification/tenancies/${tid}`)).data;
  const blocked = await approve(owner, tid, s.report.version);
  assert.equal(blocked.status, 422); assert.match(blocked.data.error, /not signed the current tenancy agreement/);
  await sign(t);
  assert.equal(D.db.get('SELECT COUNT(*) AS n FROM tv_agreements WHERE tenancy_id = ? AND kind = ?', tid, 'tenant_signed').n, 2, 'a new signature row; the first is kept unchanged');
  assert.equal(D.db.get('SELECT terms_hash FROM tv_agreements WHERE tenancy_id = ? AND seq = 1', tid).terms_hash, row.terms_hash);
});

test('assessment summary: deterministic, advisory, never approves, declines, ranks or recommends', () => {
  const report = V.buildReport({ rent: 100000, tenantName: 'Casey', rows: { personal: { state: 'submitted', answers: { legalName: 'Casey' } }, income: { state: 'submitted', answers: { annualGross: 3600000, sources: [] } } }, docs: [], rtr: [], flow: 'full' });
  const a = buildAssessment(report, { identity: { confirmed: true, nameMatch: false }, deposit: { status: 'not_paid', amount: 200000, cap: 115384 }, agreement: { signed: false }, tenantName: 'Casey S', invitedName: 'Casey', guarantorRequired: true });
  assert.equal(JSON.stringify(a), JSON.stringify(buildAssessment(report, { identity: { confirmed: true, nameMatch: false }, deposit: { status: 'not_paid', amount: 200000, cap: 115384 }, agreement: { signed: false }, tenantName: 'Casey S', invitedName: 'Casey', guarantorRequired: true })), 'deterministic');
  assert.ok(a.missing.length >= 3 && a.discrepancies.length >= 3);
  assert.equal(a.affordability.percent, '33.33%'); assert.match(a.affordability.text, /33\.33% of the annual gross income your tenant declared/);
  assert.ok(a.sources.includes('check:income'));
  assert.ok(!FORBIDDEN.test(JSON.stringify({ ...a, sources: [] })));
  for (const w of ['We recommend letting', 'Approve this tenant', 'Decline', 'low risk', 'credit score 700', 'the tenant passed', 'ranked first', 'suitable tenant']) assert.throws(() => assertAdvisory({ note: w }), /decision words/, w);
  assert.equal(ASSESSMENT_SETTINGS.mode, 'deterministic'); assert.equal(ASSESSMENT_SETTINGS.externalAi, false);
});

test('approve: blocked until Right to Rent, signature and deposit; then the tenancy starts and the agreement is in both Evidence sections; inventory prompt', async () => {
  const { invites, owner, tid } = await setUp('approve@landlord.example', draft({ email: 'casey.ok@example.com' }));
  const t = await tenantJoins(invites[0]);
  await completeChecks(t);
  let s = (await owner.get(`/api/verification/tenancies/${tid}`)).data;
  let r = await approve(owner, tid, s.report.version);
  assert.equal(r.status, 422);
  assert.match(r.data.error, /Right to Rent/); assert.match(r.data.error, /not signed/); assert.match(r.data.error, /deposit/);
  assert.equal((await owner.post(`/api/verification/tenancies/${tid}/right-to-rent`, { person: 'Casey Synthetic', method: 'home_office_online', result: 'unlimited', checkedOn: T0() })).status, 200);
  await payDeposit(t);
  s = (await owner.get(`/api/verification/tenancies/${tid}`)).data;
  r = await approve(owner, tid, s.report.version);
  assert.equal(r.status, 422); assert.match(r.data.error, /not signed/); assert.ok(!/Right to Rent|deposit/.test(r.data.error));
  await sign(t);
  s = (await owner.get(`/api/verification/tenancies/${tid}`)).data;
  assert.deepEqual(s.journey.blockers, []);
  assert.ok(s.journey.assessment && !FORBIDDEN.test(JSON.stringify({ ...s.journey.assessment, sources: [] })));
  assert.equal((await approve(owner, tid, s.report.version, { landlordAddress: '' })).status, 400, 'an address for service is needed');
  r = await approve(owner, tid, s.report.version);
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.activated, true);
  const tt = load(tid);
  assert.equal(tt.status, 'active'); assert.equal(tt.verify.stage, 'released');
  assert.equal(tt.firstDue >= tt.start, true); assert.equal(Number(tt.firstDue.slice(8)), 5, 'the first charge falls on the due day');
  assert.equal(tt.evidence.terms.delivered, T0());
  // The final agreement: the landlord's details and signature now appear; stored once, with its hash.
  const fin = D.db.get(`SELECT * FROM tv_agreements WHERE tenancy_id = ? AND kind = 'final'`, tid);
  assert.equal(fin.doc_hash, r.data.agreement.hash); assert.equal(fin.landlord_name, 'Jo Landlord');
  const ownerState = (await owner.get('/api/state')).data.tenancies.find(x => x.id === tid);
  const doc = ownerState.documents.find(d => d.kind === 'terms');
  assert.ok(doc && doc.status === 'current', 'in the landlord\u2019s Evidence');
  const ts = (await t.get('/api/state')).data;
  assert.ok(!ts.tenancy.locked && ts.tenancy.entries, 'the rent account is open');
  assert.ok(ts.tenancy.documents.some(d => d.kind === 'terms' && d.id === doc.id), 'in the tenant\u2019s documents');
  const file = await t.get(`/api/tenancies/${tid}/documents/${doc.id}`);
  assert.equal(file.status, 200);
  const text = Buffer.from(file.data.data, 'base64').toString('latin1');
  assert.ok(text.includes('1 Landlord Street') && text.includes('Signed electronically by Casey Synthetic') && text.includes('Signed electronically by Jo Landlord'));
  // Inventory prompt until a check-in report is uploaded.
  assert.equal(ownerState.inventoryDue, true);
  assert.equal((await owner.post(`/api/tenancies/${tid}/documents`, { kind: 'checkin', name: 'checkin.pdf', data: pdf('inventory') })).status, 200);
  assert.equal((await owner.get('/api/state')).data.tenancies.find(x => x.id === tid).inventoryDue, false);
  assert.ok((await t.get('/api/state')).data.tenancy.documents.some(d => d.kind === 'checkin'), 'the tenant sees the inventory report');
});

test('demo: a fictional full-journey tenancy waits at the landlord-report stage', async () => {
  const o = await env.client().owner();
  const id = D.db.get('SELECT tenancy_id FROM users WHERE email = ?', DEMO_JOURNEY.email).tenancy_id;
  const s = (await o.get(`/api/verification/tenancies/${id}`)).data;
  assert.equal(s.stage, 'submitted'); assert.equal(s.journey.ready, true);
  assert.equal(s.journey.deposit.status, 'protected'); assert.equal(s.journey.agreement.signed, true);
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
    assert.equal((await c.post(`/api/v1/onboarding/${s.data.id}/setup`, { token: s.data.token, ...draft({ verify: true }), scope: undefined })).status, 200, 'no verification choice: ignored');
    const f = await c.post(`/api/v1/onboarding/${s.data.id}/finish`, { token: s.data.token });
    const iv = f.data.demo.invites[0];
    assert.ok(e.app.deps.db.get(`SELECT id FROM outbox WHERE kind = 'invite' AND recipient = ?`, 'casey.tenant@example.com'));
    const tid = e.app.deps.db.get('SELECT id FROM tenancies WHERE org_id = (SELECT org_id FROM users WHERE email = ?)', email).id;
    const t = e.app.deps.repo.load(tid);
    assert.ok(!t.verify && t.status === 'draft' && t.setupStep === 0);
    assert.equal((await e.client().post('/api/invites/check', { code: iv.code, postcode: 'LS6 3AA' })).data.invite.journey, undefined);
    const tc = e.client();
    assert.equal((await tc.post('/api/invites/accept', { code: iv.code, postcode: 'LS6 3AA', email: 'any.email@example.com', password: 'tenant-long-pass', confirm: 'tenant-long-pass', terms: true })).status, 200, 'today\u2019s join form');
    assert.equal((await tc.post('/api/verification/deposit/pay')).status, 404);
  } finally { await e.close(); if (saved === undefined) delete process.env.RW_HOLD_BACK; else process.env.RW_HOLD_BACK = saved; }
});

test('the agreement renderer: placeholders filled, landlord block only with details, signatures with name and time', () => {
  const terms = termsOf({ address: '1 A Street, Leeds', postcode: 'LS1 1AA', rent: 100000, dueDay: 1, start: '2027-02-01', deposit: 115384, tenant: { name: 'X' } }, { tenantName: 'Casey Synthetic', schemeName: 'Scheme' });
  const before = renderAgreement(terms);
  assert.ok(before.text.includes(LANDLORD_PENDING) && !/\{\{\w+\}\}/.test(before.text));
  const after = renderAgreement(terms, { landlord: { name: 'Jo Landlord', business: 'Jo Lets', address: '1 Notice Road', contact: 'jo@example.com' }, tenantSignature: { name: 'Casey Synthetic', at: Date.parse('2027-01-10T10:00:00Z') }, landlordSignature: { name: 'Jo Landlord', at: Date.parse('2027-01-11T10:00:00Z') } });
  assert.ok(after.text.includes('Jo Landlord, trading as Jo Lets') && after.text.includes('Address for service: 1 Notice Road') && !after.text.includes(LANDLORD_PENDING));
  assert.match(after.text, /Signed electronically by Casey Synthetic on 10 January 2027/);
  assert.ok(!after.html.includes('<script'));
});
