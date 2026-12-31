// Tenant verification before letting (src/server/verification.js, src/shared/verification.js). Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, advance, setClock } from './helpers.js';
import { createApp, DEMO_STAFF } from '../src/server/app.js';
import { DEMO } from '../src/server/seed.js';
import { DEMO_VERIFY, PROVIDERS, stripMetadata, makeDocSealer } from '../src/server/verification.js';
import * as V from '../src/shared/verification.js';
import { heldBack, heldArea } from '../src/shared/release.js';
import { addDays, T0 } from '../src/shared/domain.js';

let env, D;
before(async () => { env = await start({ adminHost: null }); D = env.app.deps; });
after(() => env.close());

const pdf = (text = 'synthetic') => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`, 'latin1').toString('base64');
const verifyTenant = async () => { const c = env.client(); const r = await c.post('/api/auth/signin', { email: DEMO_VERIFY.email, password: DEMO_VERIFY.password }); assert.equal(r.status, 200); return c; };
const seededId = () => D.db.get('SELECT tenancy_id FROM users WHERE email = ?', DEMO_VERIFY.email).tenancy_id;
const staffClient = async (email, password) => {
  const c = env.client();
  assert.equal((await c.post('/api/v1/ops/signin', { email, password })).status, 200);
  assert.equal((await c.post('/api/v1/ops/mfa', { code: '123456' })).status, 200);
  return c;
};
const COMPLETE = {
  personal: { legalName: 'Casey Synthetic', dob: '1990-01-01', currentAddress: '1 Test Lane, Leeds', currentSince: '2022-01-01' },
  right_to_rent: { route: 'share_code', shareCode: 'ABC123XYZ', dob: '1990-01-01' },
  address: { evidence: 'explain', explanation: 'Living with family; letter attached later (synthetic).' },
  employment: { status: 'employed', employer: 'Synthetic Ltd' },
  rental_history: { firstTime: true },
  reference: { available: 'no', reason: 'First home (synthetic).' },
};

/* ---------------- rules ---------------- */
test('affordability: the worked example, joint income, weekly figures, and no pass or fail word', () => {
  const ex = V.affordability(100000, [{ id: 'a', role: 'lead', status: 'verified', grossAnnual: 3600000 }]);
  assert.equal(ex.annualRentPence, 1200000); assert.equal(ex.referenceIncomePence, 3000000, '£1,000 × 30 = £30,000');
  assert.equal(ex.percent, '33.33%', '£12,000 ÷ £36,000');
  assert.ok(!('benchmark' in ex) && !('affordability' in ex) && !JSON.stringify(ex).match(/MET|BELOW|pass|fail/i), 'figures only (C7)');
  const row = s => ({ state: 'submitted', review: 'verified', answers: { sources: s } });
  // Joint income counts only with the joint tenant's agreement; weekly × 52, monthly × 12; irregular is left out.
  let f = V.incomeFacts(row([{ who: 'me', amount: 150000, period: 'monthly', basis: 'gross' }, { who: 'joint', jointName: 'J', jointConsent: true, amount: 30000, period: 'weekly', basis: 'gross' }]));
  assert.equal(V.affordability(100000, f.facts).verifiedGrossPence, 150000 * 12 + 30000 * 52);
  f = V.incomeFacts(row([{ who: 'me', amount: 150000, period: 'monthly', basis: 'gross' }, { who: 'joint', jointName: 'J', jointConsent: false, amount: 30000, period: 'weekly', basis: 'gross' }, { who: 'me', amount: 50000, period: 'irregular', basis: 'gross' }]));
  assert.equal(V.affordability(100000, f.facts).verifiedGrossPence, 1800000); assert.deepEqual([f.excluded.length, f.irregular.length], [1, 1]);
  // Declared but not reviewed income is not "verified"; a guarantor's income is shown separately.
  assert.equal(V.incomeFacts({ state: 'submitted', review: null, answers: { sources: [{ who: 'me', amount: 300000, period: 'monthly', basis: 'gross' }] } }).facts[0].status, 'declared');
  assert.equal(V.affordability(100000, [], 4000000).withGuarantorPercent, '30.00%');
});

test('Right to Rent never comes from identity, and is never called verified', () => {
  const r = V.rightToRentStatus(['Casey'], []);
  assert.equal(r.status, 'rtr_not_recorded');
  const ok = V.rightToRentStatus(['Casey', 'Avery'], [{ person: 'Casey', result: 'time_limited', at: 1 }], 2);
  assert.equal(ok.status, 'rtr_not_recorded', 'every adult needs a record');
  assert.equal(V.rightToRentStatus(['Casey'], [{ person: 'casey', result: 'time_limited', at: 1 }]).status, 'rtr_recorded', 'time-limited counts the same');
  assert.ok(!Object.values(V.REPORT_STATUS).filter((_, i) => Object.keys(V.REPORT_STATUS)[i].startsWith('rtr')).some(([l]) => /verified|confirmed|passed|cleared/i.test(l)));
  assert.ok(!V.RTR_METHODS.some(([k, l]) => /identity document|^id$/i.test(k + l)));
  assert.equal(V.followUpDate('2027-01-10', '2027-03-01'), '2028-01-10', 'later of permission end and 12 months');
  assert.equal(V.followUpDate('2027-01-10', '2028-06-01'), '2028-06-01');
  assert.ok(!JSON.stringify(V.cleanAnswers('personal', { nationality: 'X', convictions: 'y' })).match(/nationality|conviction/));
});

test('decision words and provider adapters', () => {
  for (const w of ['Universal Credit', 'on benefits', 'children', 'pregnant', 'DLA', 'housing benefit', 'visa expiry', 'wheelchair']) assert.ok(V.PROHIBITED_TERMS.test(`Declined: ${w}.`), w);
  assert.ok(!V.PROHIBITED_TERMS.test('Payslips show £1,200 a month gross.'));
  assert.ok(!V.CONDITIONS.some(([k, l]) => /advance|deposit|fee/i.test(k + l)), 'no advance rent, deposit increase or fee');
  assert.ok(Object.values(V.LIVE).every(v => v === false));
  for (const p of Object.values(PROVIDERS)) { assert.equal(p.live(), false); assert.throws(() => p.start()); }
});

test('uploads lose image metadata; documents are sealed with their own key', () => {
  const exif = Buffer.from([0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00]);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46]), exif, Buffer.from([0xff, 0xfe, 0x00, 0x05, 0x47, 0x50, 0x53]), Buffer.from([0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0xd9])]);
  const out = stripMetadata(jpeg, 'image/jpeg');
  assert.ok(out && !out.includes(Buffer.from('Exif')) && !out.includes(Buffer.from('GPS')), 'EXIF and comments removed');
  assert.ok(out.includes(Buffer.from([0xff, 0xe0])), 'JFIF kept');
  const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8); return b; };
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', Buffer.alloc(13)), chunk('tEXt', Buffer.from('Author\0Someone')), chunk('IDAT', Buffer.alloc(4)), chunk('IEND', Buffer.alloc(0))]);
  const p2 = stripMetadata(png, 'image/png');
  assert.ok(p2 && !p2.includes(Buffer.from('Author')) && p2.includes(Buffer.from('IDAT')));
  const a = makeDocSealer('a-test-key-of-enough-length'), b = makeDocSealer('another-test-key-entirely');
  const s = a.sealFile(Buffer.from('synthetic'));
  assert.equal(a.openFile(s.data, s.wrapped).toString(), 'synthetic');
  assert.throws(() => b.openFile(s.data, s.wrapped), 'a different key (for example APP_SECRET) cannot open it');
  assert.throws(() => makeDocSealer(''), /VERIFY_DOC_KEY/);
});

/* ---------------- gating ---------------- */
test('held back, or without a document key: no routes, no tables, no tickbox, invited tenants join as today', async () => {
  const held = heldBack('developers,investors,lettings,verification');
  for (const p of ['/api/verification/checks/personal', '/api/verification/tenancies/x', '/api/v1/ops/verification/x/open']) assert.equal(heldArea(p, held), 'verification', p);
  assert.equal(heldArea('/api/tenancies/x', held), null);
  const saved = process.env.RW_HOLD_BACK;
  process.env.RW_HOLD_BACK = 'developers,investors,lettings,verification';
  try {
    const e = await start({ adminHost: null });
    try {
      assert.equal(e.app.deps.verification, null);
      assert.throws(() => e.app.deps.db.get('SELECT 1 FROM tv_checks'), 'no tables');
      const o = await e.client().owner();
      assert.equal((await o.get('/api/state')).data.verification, undefined);
      assert.equal((await o.get('/api/verification/tenancies/x')).status, 404);
      // The tickbox is ignored: the tenancy activates exactly as before and the tenant joins the rent account.
      const pid = (await o.post('/api/properties', { address: '3 Held Row, Leeds', postcode: 'LS2 2AA', kind: 'house', licensing: 'none' })).data.id;
      const id = (await o.post('/api/tenancies', { propertyId: pid })).data.id;
      const steps = [{ eng: true, type: true, single: true, monthly: true, auth: true }, { propertyId: pid }, { name: 'Held Tenant', start: addDays(T0(), 30), email: 'held.tenant@example.com' },
        { rent: '900', firstDue: addDays(T0(), 30), ref: 'HELD1', deposit: '0' }, {}, { channel: 'email', format: 'standard', sendInvite: true, verifyTenant: true }, { confirm: true, pay: true }];
      let res;
      for (let i = 0; i < steps.length; i++) { res = await o.put(`/api/tenancies/${id}/setup`, { step: i, data: steps[i] }); assert.equal(res.status, 200, JSON.stringify(res.data)); }
      assert.ok(res.data.result.activated && !res.data.result.held);
      const t = e.client();
      assert.equal((await t.post('/api/invites/accept', { code: res.data.result.invite.code, postcode: 'LS2 2AA', email: 'held.tenant@example.com', password: 'long-password-1', terms: true })).status, 200);
      const st = (await t.get('/api/state')).data;
      assert.ok(!st.tenancy.locked && st.tenancy.entries, 'rent account as today');
    } finally { await e.close(); }
    // Not held back, but no VERIFY_DOC_KEY outside demo mode: off as well.
    delete process.env.RW_HOLD_BACK;
    const live = createApp({ demo: false, webhookSecret: 'x', verifyDocKey: undefined });
    assert.equal(live.deps.verification, null);
    live.deps.db.close();
    const keyed = createApp({ demo: false, webhookSecret: 'x', verifyDocKey: 'staging-test-key-1234567890' });
    assert.ok(keyed.deps.verification);
    keyed.deps.db.close();
  } finally { if (saved === undefined) delete process.env.RW_HOLD_BACK; else process.env.RW_HOLD_BACK = saved; }
});

/* ---------------- the journey ---------------- */
test('landlord ticks verification on a tenancy that has not started; the invited tenant goes straight to verification and is locked out of the rent account', async () => {
  const o = await env.client().owner();
  const pid = (await o.post('/api/properties', { address: '7 Synthetic Street, Leeds', postcode: 'LS7 7AA', kind: 'house', licensing: 'none' })).data.id;
  const id = (await o.post('/api/tenancies', { propertyId: pid })).data.id;
  const base = [{ eng: true, type: true, single: true, monthly: true, auth: true }, { propertyId: pid }, { name: 'Casey Synthetic', start: addDays(T0(), -1), email: 'casey.synthetic@example.com' },
    { rent: '1000', firstDue: addDays(T0(), 30), ref: 'CASEY1', deposit: '0' }, {}];
  for (let i = 0; i < base.length; i++) assert.equal((await o.put(`/api/tenancies/${id}/setup`, { step: i, data: base[i] })).status, 200);
  const late = await o.put(`/api/tenancies/${id}/setup`, { step: 5, data: { channel: 'email', format: 'standard', sendInvite: true, verifyTenant: true } });
  assert.equal(late.status, 400, 'only for a tenancy that has not started'); assert.match(late.data.error, /not started/);
  await o.put(`/api/tenancies/${id}/setup`, { step: 2, data: { name: 'Casey Synthetic', start: addDays(T0(), 20), email: 'casey.synthetic@example.com' } });
  await o.put(`/api/tenancies/${id}/setup`, { step: 3, data: { rent: '1000', firstDue: addDays(T0(), 20), ref: 'CASEY1', deposit: '0' } });
  await o.put(`/api/tenancies/${id}/setup`, { step: 4, data: {} });
  assert.equal((await o.put(`/api/tenancies/${id}/setup`, { step: 5, data: { channel: 'email', format: 'standard', sendInvite: true, verifyTenant: true } })).status, 200);
  const held = await o.put(`/api/tenancies/${id}/setup`, { step: 6, data: { confirm: true } });
  assert.equal(held.status, 200); assert.ok(held.data.result.held); assert.ok(held.data.result.invite.code);
  let t = (await o.get(`/api/tenancies/${id}`)).data;
  assert.equal(t.status, 'draft'); assert.equal(t.verify.stage, 'awaiting_tenant'); assert.equal(t.entries.length, 0, 'no rent charged');
  assert.equal((await o.put(`/api/tenancies/${id}/setup`, { step: 3, data: { rent: '500', firstDue: addDays(T0(), 20), ref: 'X' } })).status, 400, 'setup is closed while verifying');

  const c = env.client();
  const chk = await c.post('/api/invites/check', { code: held.data.result.invite.code, postcode: 'LS7 7AA' });
  assert.equal(chk.data.invite.verification, true);
  assert.equal((await c.post('/api/invites/accept', { code: held.data.result.invite.code, postcode: 'LS7 7AA', email: 'casey.synthetic@example.com', password: 'long-password-1', terms: true })).status, 200);
  const st = (await c.get('/api/state')).data;
  assert.equal(st.tenancy.locked, true); assert.equal(st.verification.stage, 'in_progress');
  assert.ok(!('entries' in st.tenancy) && !('documents' in st.tenancy) && !('payments' in st.tenancy), 'nothing of the rent account');
  assert.equal(st.verification.checks[0].kind, 'personal', 'starts at Personal information');
  assert.ok(!st.verification.checks.some(x => x.kind === 'identity'), 'no separate identity step when the share code route identifies the person');
  for (const p of [`/api/tenancies/${id}`, `/api/tenancies/${id}/statement.csv`]) assert.equal((await c.get(p)).status, 403, p);
  assert.equal((await c.post(`/api/tenancies/${id}/tenant/help`, { text: 'x' })).status, 403);
  assert.equal((await c.post(`/api/tenancies/${id}/payments`, { amount: '10', method: 'card' }, { 'Idempotency-Key': 'k1' })).status, 403);

  // Uploads: checked by their bytes, size, type of evidence, redaction for bank statements.
  const up = b => c.post('/api/verification/checks/income/documents', { name: 'payslip.pdf', type: 'payslip', data: pdf(), ...b });
  assert.equal((await up({ data: Buffer.from('<html>').toString('base64') })).status, 400);
  assert.equal((await up({ data: Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(3 * 1024 * 1024)]).toString('base64') })).status, 400, 'over 3 MB');
  assert.equal((await up({ type: 'passport' })).status, 400, 'evidence type must fit the step');
  assert.equal((await up({ type: 'bank_statement' })).status, 400, 'bank statements only redacted');
  assert.equal((await up({ data: Buffer.from('GIF89a......').toString('base64'), name: 'x.gif' })).status, 400, 'GIF refused');
  const doc = await up({ name: '../../evil.html' });
  assert.equal(doc.status, 200); assert.equal(doc.data.document.name, 'evil.pdf');
  const stored = D.db.get('SELECT data, wrapped_key FROM tv_documents WHERE id = ?', doc.data.document.id);
  assert.ok(!Buffer.from(stored.data, 'base64').includes(Buffer.from('%PDF')), 'sealed at rest');

  // Save and continue later, then complete every step.
  assert.equal((await c.put('/api/verification/checks/personal', { answers: { legalName: 'Casey Synthetic' } })).data.state, 'draft');
  assert.equal((await c.put('/api/verification/checks/personal', { answers: { legalName: 'Casey' }, submit: true })).status, 400, 'incomplete step cannot be submitted');
  assert.equal((await c.post('/api/verification/submit', { confirm: true })).status, 400, 'not yet');
  for (const [k, a] of Object.entries(COMPLETE)) assert.equal((await c.put(`/api/verification/checks/${k}`, { answers: a, submit: true })).status, 200, k);
  assert.equal((await c.put('/api/verification/checks/income', { answers: { sources: [{ who: 'me', kind: 'benefits', payer: 'Synthetic payer', amount: '3000', period: 'monthly', basis: 'gross' }] }, submit: true })).status, 200);
  const sub = await c.post('/api/verification/submit', { confirm: true });
  assert.equal(sub.status, 200); assert.equal(sub.data.version, 1);
  assert.ok(D.db.get(`SELECT id FROM outbox WHERE kind = 'verification' AND subject = 'Tenant verification ready to review'`), 'landlord told');

  // The landlord reviews, records Right to Rent, approves; the tenant stays locked until the last gate.
  const L = p => `/api/verification/tenancies/${id}${p}`;
  assert.equal((await o.post(L('/checks/right_to_rent/review'), { review: 'verified' })).status, 400, 'Right to Rent cannot be marked from evidence');
  await o.post(L('/checks/income/review'), { review: 'verified' });
  let s = (await o.get(L(''))).data;
  assert.equal(s.report.content.affordability.percent, '33.33%', 'benefit income counts (C7)');
  const blocked = await o.post(L('/decision'), { reportVersion: s.report.version, outcome: 'APPROVE', reasons: ['AP1'], explanation: 'Checks complete.' });
  assert.equal(blocked.status, 422, 'no approval before Right to Rent is recorded');
  assert.equal((await o.post(L('/right-to-rent'), { method: 'identity_document', result: 'unlimited', checkedOn: T0() })).status, 400);
  assert.equal((await o.post(L('/right-to-rent'), { method: 'manual_original', result: 'unlimited', checkedOn: T0() })).status, 400, 'original seen must be confirmed');
  assert.equal((await o.post(L('/right-to-rent'), { method: 'home_office_online', result: 'time_limited', checkedOn: T0() })).status, 400, 'permission end needed');
  const rec = await o.post(L('/right-to-rent'), { method: 'home_office_online', result: 'time_limited', checkedOn: T0(), permissionEnds: addDays(T0(), 200) });
  assert.equal(rec.status, 200); assert.equal(rec.data.followUp, V.addMonthsISO(T0(), 12));
  const ans = (await o.get(L('/checks/right_to_rent'))).data.answers;
  assert.equal(ans.shareCode, ''); assert.equal(ans.shareCodeDeleted, true, 'share code deleted once the check is recorded');
  s = (await o.get(L(''))).data;
  assert.equal(s.report.content.rightToRent.status, 'rtr_recorded');
  assert.ok(!JSON.stringify(s.report.content).includes(addDays(T0(), 200)), 'no permission dates in the report');
  const stale = await o.post(L('/decision'), { reportVersion: 1, outcome: 'APPROVE', reasons: ['AP1'], explanation: 'Checks complete.' });
  assert.equal(stale.status, 409); assert.equal(stale.data.stale, true, 'a decision on an earlier report version is refused');
  assert.equal((await o.post(L('/agreement'), { signedOn: T0(), where: 'Filing cabinet', confirm: true })).status, 409, 'nothing unlocks the agreement before approval');
  assert.equal((await o.post(L('/decision'), { reportVersion: s.report.version, outcome: 'APPROVE', reasons: ['AP1'], explanation: 'Checks complete and evidence reviewed.' })).status, 200);
  assert.equal((await c.get(`/api/tenancies/${id}`)).status, 403, 'approved is not enough');
  assert.equal((await o.post(L('/initial-rent'), { amount: '1000', receivedOn: T0(), confirm: true })).status, 409, 'agreement first');
  assert.equal((await o.post(L('/agreement'), { signedOn: T0(), where: 'Signed copies kept by the landlord', confirm: true })).status, 200);
  assert.equal((await c.get(`/api/tenancies/${id}`)).status, 403, 'signed is not enough');
  assert.equal((await o.post(L('/initial-rent'), { amount: '1500', receivedOn: T0(), confirm: true })).status, 400, 'at most one month');
  assert.equal((await o.post(L('/initial-rent'), { amount: '1000', receivedOn: T0(), confirm: true })).status, 200);
  t = (await o.get(`/api/tenancies/${id}`)).data;
  assert.equal(t.status, 'active'); assert.equal(t.verify.stage, 'released');
  assert.equal(t.entries.filter(e => e.sourceEvent === 'verify-initial:' + id).length, 1, 'initial rent once');
  const open = await c.get(`/api/tenancies/${id}`);
  assert.equal(open.status, 200, 'rent account open after approve + signed + initial rent'); assert.ok(!(await c.get('/api/state')).data.tenancy.locked);
});

/* ---------------- access control ---------------- */
test('only the tenant, the organisation owner and staff with a reason and a second approval can open documents; every view is logged', async () => {
  const tid = seededId();
  const doc = D.db.get(`SELECT id FROM tv_documents WHERE tenancy_id = ? AND check_kind = 'income'`, tid).id;
  const o = await env.client().owner(), me = await verifyTenant(), jordan = await env.client().tenant();
  // Another landlord and another tenant see nothing.
  const other = env.client();
  const sg = await other.post('/api/auth/signup', { name: 'Other Landlord', email: 'other.landlord@example.com', password: 'long-password-2', terms: true, privacy: true });
  const si = await other.post('/api/auth/signin', { email: 'other.landlord@example.com', password: 'long-password-2' });
  await other.post('/api/auth/mfa', { pending: si.data.pending, code: si.data.demo.code });
  assert.ok(sg.status === 200);
  for (const c of [other, jordan]) {
    assert.equal((await c.get(`/api/verification/tenancies/${tid}`)).status, 404);
    assert.equal((await c.get(`/api/verification/tenancies/${tid}/documents/${doc}`)).status, 404);
    assert.equal((await c.get(`/api/verification/documents/${doc}`)).status, 404);
  }
  // The tenant needs an emailed code first (C2).
  const first = await me.get(`/api/verification/documents/${doc}`);
  assert.equal(first.status, 403); assert.equal(first.data.stepUp, true);
  const su = await me.post('/api/verification/step-up');
  assert.equal((await me.post('/api/verification/step-up/confirm', { pending: su.data.pending, code: '000000' })).status, 400);
  const su2 = await me.post('/api/verification/step-up');
  assert.equal((await me.post('/api/verification/step-up/confirm', { pending: su2.data.pending, code: su2.data.demo.code })).status, 200);
  const mine = await me.get(`/api/verification/documents/${doc}`);
  assert.equal(mine.status, 200); assert.ok(Buffer.from(mine.data.data, 'base64').subarray(0, 5).toString() === '%PDF-');
  // The landlord opens it deliberately; the tenant sees that it was opened.
  const ll = await o.get(`/api/verification/tenancies/${tid}/documents/${doc}`);
  assert.equal(ll.status, 200); assert.equal(ll.headers.get('cache-control'), 'no-store');
  assert.ok((await me.get('/api/state')).data.verification.access.some(a => a.type === 'landlord' && a.action === 'document.view'));
  // Staff: a reason, then a second person's approval, and never Right to Rent copies.
  await D.ops.addStaff({ name: 'Cara Check', email: 'cara@rentwatch.test', password: 'verification staff 1', roles: ['verification'] });
  const cara = await staffClient('cara@rentwatch.test', 'verification staff 1'), morgan = await staffClient(DEMO_STAFF[0].email, DEMO_STAFF[0].password);
  assert.equal((await cara.post(`/api/v1/ops/verification/${tid}/open`, {})).status, 400, 'a reason is needed');
  const sum = await cara.post(`/api/v1/ops/verification/${tid}/open`, { reason: 'Tenant review request: checking the process' });
  assert.equal(sum.status, 200); assert.ok(!JSON.stringify(sum.data).includes('followUp'));
  assert.equal((await cara.post(`/api/v1/ops/verification/${tid}/documents/${doc}`, { reason: 'Checking the evidence for a complaint' })).status, 403, 'no approval yet');
  const req = await cara.post(`/api/v1/ops/verification/${tid}/access-request`, { reason: 'Complaint about the decision process', hours: 2 });
  assert.equal((await cara.post(`/api/v1/ops/actions/${req.data.id}/decide`, { decision: 'approved' })).status, 403, 'not their own request');
  assert.equal((await morgan.post(`/api/v1/ops/actions/${req.data.id}/decide`, { decision: 'approved' })).status, 200);
  assert.equal((await cara.post(`/api/v1/ops/verification/${tid}/documents/${doc}`, { reason: 'Checking the evidence for a complaint' })).status, 200);
  const rtrDoc = (await me.post('/api/verification/checks/right_to_rent/documents', { name: 'copy.pdf', type: 'rtr_copy', data: pdf('rtr') })).data.document.id;
  assert.equal((await cara.post(`/api/v1/ops/verification/${tid}/documents/${rtrDoc}`, { reason: 'Checking the evidence for a complaint' })).status, 403, 'never Right to Rent copies');
  assert.ok((await me.get('/api/state')).data.verification.access.some(a => a.type === 'staff' && a.reason));
  advance(3 * 36e5);
  assert.equal((await cara.post(`/api/v1/ops/verification/${tid}/documents/${doc}`, { reason: 'Checking the evidence for a complaint' })).status, 403, 'the grant expires');
  assert.equal((await env.client().get(`/api/verification/tenancies/${tid}`)).status, 401);
});

/* ---------------- decisions ---------------- */
test('decision rules: request evidence and conditions loop back; decline gives reasons, a review route and never unlocks; lapse is not a decline', async () => {
  const tid = seededId(), o = await env.client().owner(), me = await verifyTenant();
  const L = p => `/api/verification/tenancies/${tid}${p}`;
  const cur = async () => (await o.get(L(''))).data.report.version;
  // Request evidence: the step reopens for the tenant; their correction gives a new report version.
  let v = await cur();
  assert.equal((await o.post(L('/decision'), { reportVersion: v, outcome: 'REQUEST_EVIDENCE', reasons: ['D1'], explanation: 'Please add a recent payslip.', checks: ['income'] })).status, 400, 'reasons must fit the outcome');
  assert.equal((await o.post(L('/decision'), { reportVersion: v, outcome: 'REQUEST_EVIDENCE', reasons: ['RE1'], explanation: 'Please add your two most recent payslips.', checks: ['income'], deadline: addDays(T0(), 7) })).status, 200);
  let st = (await me.get('/api/state')).data.verification;
  assert.equal(st.stage, 'evidence_requested'); assert.equal(st.checks.find(x => x.kind === 'income').review, 'requested');
  assert.equal((await me.post('/api/verification/submit', { confirm: true })).status, 400, 'the requested step must be answered');
  const inc = st.checks.find(x => x.kind === 'income');
  assert.equal((await me.put('/api/verification/checks/income', { answers: { sources: inc.answers.sources.map(s => ({ ...s, amount: s.amount / 100 })) }, submit: true })).status, 200);
  assert.equal((await me.post('/api/verification/submit', { confirm: true })).status, 200);
  assert.ok(await cur() > v, 'a new report version');
  // Conditional (guarantor): the guarantor step becomes required; completing it loops back to the report.
  v = await cur();
  assert.equal((await o.post(L('/decision'), { reportVersion: v, outcome: 'CONDITIONAL', reasons: ['advance_rent'], explanation: 'Pay six months up front.' })).status, 400, 'only allowed conditions');
  assert.equal((await o.post(L('/decision'), { reportVersion: v, outcome: 'CONDITIONAL', reasons: ['guarantor'], explanation: 'Because she has children, a guarantor.' })).status, 400, 'blocked words');
  assert.equal((await o.post(L('/decision'), { reportVersion: v, outcome: 'CONDITIONAL', reasons: ['guarantor'], explanation: 'Verified income is below the reference; a guarantor would let us go ahead.' })).status, 200);
  st = (await me.get('/api/state')).data.verification;
  assert.equal(st.stage, 'conditional'); assert.ok(st.decision.reviewRoute); assert.ok(st.checks.find(x => x.kind === 'guarantor').required);
  assert.equal((await o.post(L('/agreement'), { signedOn: T0(), where: 'x', confirm: true })).status, 409, 'conditional does not unlock the agreement');
  assert.equal((await me.post('/api/verification/submit', { confirm: true })).status, 400, 'guarantor first');
  await me.post('/api/verification/checks/guarantor/documents', { name: 'g.pdf', type: 'guarantor_income', data: pdf('g') });
  assert.equal((await me.put('/api/verification/checks/guarantor', { answers: { name: 'Gale Guarantor', contact: 'gale@example.com', relationship: 'Aunt', amount: '45000', period: 'annual', consent: true }, submit: true })).status, 200);
  assert.equal((await me.post('/api/verification/submit', { confirm: true })).status, 200);
  assert.equal((await me.get('/api/state')).data.verification.stage, 'submitted');
  // Decline: reasons, alternatives for D1, and the tenant's review route; nothing unlocks.
  v = await cur();
  assert.equal((await o.post(L('/decision'), { reportVersion: v, outcome: 'DECLINE', reasons: ['INFORMATION_NOT_PROVIDED'], explanation: 'Some documents were missing.' })).status, 400, 'missing evidence is never a decline reason');
  assert.equal((await o.post(L('/decision'), { reportVersion: v, outcome: 'DECLINE', reasons: ['D1'], explanation: 'After reviewing all verified income the rent is not affordable.' })).status, 400, 'alternatives considered');
  assert.equal((await o.post(L('/decision'), { reportVersion: v, outcome: 'DECLINE', reasons: ['D1'], explanation: 'After reviewing all verified income the rent is not affordable.', alternatives: 'The guarantor and the savings note were considered.' })).status, 200);
  st = (await me.get('/api/state')).data.verification;
  assert.equal(st.stage, 'declined'); assert.match(st.decision.reasons[0].label, /Affordability/); assert.match(st.decision.reviewRoute, /review it in RentWatch within 28 days/);
  assert.equal((await o.post(L('/agreement'), { signedOn: T0(), where: 'x', confirm: true })).status, 409, 'decline never unlocks');
  assert.equal((await o.post(L('/initial-rent'), { amount: '100', receivedOn: T0(), confirm: true })).status, 409);
  assert.equal((await me.get(`/api/tenancies/${tid}`)).status, 403);
  assert.equal((await me.post('/api/verification/review-request', { text: 'My guarantor income was left out; here is a corrected letter.' })).status, 200);
  assert.ok(D.db.get(`SELECT id FROM cases WHERE type = 'verification_review' AND tenancy_id = ?`, tid), 'operations check the process');
  assert.equal(D.verification.retentionSweep({ force: true }).deleted.filter(x => x.tid === tid).length, 0, 'legal hold while the review is open');
  assert.equal((await o.post(L('/review-outcome'), { outcome: 'reopen', text: 'Reconsidering with the corrected letter.' })).status, 200);
  assert.equal((await me.get('/api/state')).data.verification.stage, 'submitted');
  // Lapse: only after the deadline, and recorded as lapsed, not declined.
  v = await cur();
  await o.post(L('/decision'), { reportVersion: v, outcome: 'REQUEST_EVIDENCE', reasons: ['RE2'], explanation: 'The letter is unclear.', checks: ['guarantor'], deadline: addDays(T0(), 3) });
  assert.equal((await o.post(L('/lapse'), { explanation: 'No reply to the request of today.' })).status, 409, 'not before the deadline');
  advance(5 * 864e5);
  const o2 = await env.client().owner(), me2 = await verifyTenant(); // sessions last 12 hours
  assert.equal((await o2.post(L('/lapse'), { explanation: 'No reply to the request for a clearer letter.' })).status, 200);
  assert.equal((await me2.get('/api/state')).data.verification.stage, 'lapsed');
});

test('retention is inert until approved; forced, it deletes by the rules and logs no content', () => {
  assert.equal(V.TV_RETENTION.approved, false);
  assert.equal(D.verification.retentionSweep().ran, false);
  const tid = seededId();
  const before = D.db.get(`SELECT COUNT(*) AS n FROM tv_documents WHERE tenancy_id = ? AND data IS NOT NULL`, tid).n;
  advance(200 * 864e5);
  const r = D.verification.retentionSweep({ force: true });
  assert.ok(r.ran && before > 0);
  assert.equal(D.db.get(`SELECT COUNT(*) AS n FROM tv_documents WHERE tenancy_id = ? AND data IS NOT NULL`, tid).n, 0, 'lapsed: documents gone after 6 months');
  const log = D.db.all('SELECT * FROM tv_deletions WHERE tenancy_id = ?', tid);
  assert.ok(log.length && log.every(l => !/Riley|payslip|council/i.test(JSON.stringify(l))));
});

test('Right to Rent follow-up reminders go to the landlord 28 and 7 days before, once each', () => {
  const r = D.db.get('SELECT follow_up FROM tv_rtr WHERE follow_up IS NOT NULL');
  const sent = () => D.db.all(`SELECT recipient FROM outbox WHERE subject = 'A Right to Rent follow-up check is due'`);
  setClock(Date.parse(r.follow_up + 'T12:00:00Z') - 20 * 864e5);
  D.verification.remindFollowUps(); D.verification.remindFollowUps();
  assert.equal(sent().length, 1, 'the 28-day reminder, once');
  assert.equal(sent()[0].recipient, DEMO.owner.email, 'landlord only');
  setClock(Date.parse(r.follow_up + 'T12:00:00Z') - 5 * 864e5);
  D.verification.remindFollowUps();
  assert.equal(sent().length, 2, 'then the 7-day reminder');
});
