// Stripe Identity for the tenant's Identity step (src/server/identity-stripe.js; Founder decision 28 Dec 2026, TEST MODE
// ONLY; CLO DPIA addendum 1). Stripe is mocked: no network. Synthetic (FICTIONAL) data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { start, advance } from './helpers.js';
import { createApp } from '../src/server/app.js';
import { fakeAdapter, verifyStripeSignature } from '../src/server/collections.js';
import { identityConfig, makeStripeIdentity, nameMatches, pickSession } from '../src/server/identity-stripe.js';
import * as V from '../src/shared/verification.js';
import { addDays, T0 } from '../src/shared/domain.js';

const WHSEC = 'whsec_test_FICTIONAL';
const CREATED = Math.floor(Date.parse('2026-12-18T12:00:00Z') / 1000);

// A stand-in for Stripe's Identity API. Keeps sessions; tests set their outcome.
function mockStripe() {
  const m = { requests: [], sessions: {}, seq: 0, failDobExpand: false };
  m.fetch = async (url, init) => {
    const u = new URL(url), body = init.body ? new URLSearchParams(init.body) : null;
    m.requests.push({ method: init.method, path: u.pathname, query: u.searchParams, body, headers: init.headers });
    const json = (status, data) => ({ ok: status < 400, status, json: async () => data });
    let mt;
    if (init.method === 'POST' && u.pathname === '/v1/identity/verification_sessions') {
      const id = `vs_test_${++m.seq}`;
      const metadata = {};
      for (const [k, v] of body) { const x = k.match(/^metadata\[(\w+)\]$/); if (x) metadata[x[1]] = v; }
      m.sessions[id] = { id, object: 'identity.verification_session', status: 'requires_input', livemode: false, metadata, last_error: null, outcome: null };
      return json(200, { ...m.sessions[id], url: `https://verify.stripe.com/start/test_${id}`, client_secret: 'vs_secret_FICTIONAL' });
    }
    if ((mt = u.pathname.match(/^\/v1\/identity\/verification_sessions\/([\w]+)(\/(cancel|redact))?$/))) {
      const s = m.sessions[mt[1]];
      if (!s) return json(404, { error: { message: 'No such session' } });
      if (mt[3] === 'cancel') { if (s.status !== 'requires_input') return json(400, { error: { message: 'Cannot cancel' } }); s.status = 'canceled'; return json(200, s); }
      if (mt[3] === 'redact') { s.redaction = { status: 'processing' }; return json(200, s); }
      const expand = u.searchParams.getAll('expand[]').concat([0, 1, 2, 3].map(i => u.searchParams.get(`expand[${i}]`)).filter(Boolean));
      if (expand.includes('verified_outputs.dob') && m.failDobExpand) return json(400, { error: { message: 'This key cannot read sensitive verification results.' } });
      const out = { ...s, outcome: undefined };
      if (s.status === 'verified') {
        out.last_verification_report = expand.includes('last_verification_report') ? { id: 'vr_test', created: CREATED, document: { type: s.outcome.type, issuing_country: 'GB', first_name: s.outcome.first, last_name: s.outcome.last, files: ['file_FICTIONAL'] } } : 'vr_test';
        if (expand.includes('verified_outputs')) out.verified_outputs = { first_name: s.outcome.first, last_name: s.outcome.last, address: { line1: '1 FICTIONAL Road' }, ...(expand.includes('verified_outputs.dob') ? { dob: s.outcome.dob } : {}) };
      }
      return json(200, out);
    }
    return json(404, { error: { message: 'Unknown path ' + u.pathname } });
  };
  m.set = (id, patch) => Object.assign(m.sessions[id], patch);
  m.calls = re => m.requests.filter(r => re.test(`${r.method} ${r.path}`));
  return m;
}
const signed = (obj) => { const raw = JSON.stringify(obj), t = Math.floor(Date.now() / 1000); return { raw, sig: `t=${t},v1=${createHmac('sha256', WHSEC).update(`${t}.${raw}`).digest('hex')}` }; };
const adapter = () => ({ ...fakeAdapter(), verify: (raw, sig, scope) => verifyStripeSignature(raw, sig, { platform: WHSEC }[scope]) });

let env, D, mock;
before(async () => { mock = mockStripe(); env = await start({ adminHost: null, collectionsAdapter: adapter(), identity: { provider: 'stripe', secretKey: 'sk_test_FICTIONAL123', fetchImpl: mock.fetch } }); D = env.app.deps; });
after(() => env.close());

const pdf = (text = 'synthetic') => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`, 'latin1').toString('base64');
// A tenancy that has not started, held for verification, and its tenant signed in.
let n = 0;
async function verifiedTenancy(o, { stripeIdentity, name = 'Casey Synthetic' } = {}) {
  n++;
  const pc = `LS${n} ${n}ID`;
  const pid = (await o.post('/api/properties', { address: `${n} Identity Row, Leeds (FICTIONAL)`, postcode: pc, kind: 'house', licensing: 'none' })).data.id;
  const id = (await o.post('/api/tenancies', { propertyId: pid })).data.id;
  const email = `tenant${n}.identity@example.com`;
  const steps = [{ eng: true, type: true, single: true, monthly: true, auth: true }, { propertyId: pid }, { name, start: addDays(T0(), 20), email },
    { rent: '1000', firstDue: addDays(T0(), 20), ref: 'IDV' + n, deposit: '0' }, {}, { channel: 'email', format: 'standard', sendInvite: true, verifyTenant: true, ...(stripeIdentity === undefined ? {} : { stripeIdentity }) }, { confirm: true }];
  let res;
  for (let i = 0; i < steps.length; i++) { res = await o.put(`/api/tenancies/${id}/setup`, { step: i, data: steps[i] }); assert.equal(res.status, 200, JSON.stringify(res.data)); }
  const c = env.client();
  assert.equal((await c.post('/api/invites/accept', { code: res.data.result.invite.code, postcode: pc, email, password: 'long-password-1', terms: true })).status, 200);
  return { id, c };
}
const COMPLETE = {
  personal: { legalName: 'Casey Synthetic', dob: '1990-01-01', currentAddress: '1 Test Lane, Leeds', currentSince: '2022-01-01' },
  right_to_rent: { route: 'share_code', shareCode: 'ABC123XYZ', dob: '1990-01-01' },
  address: { evidence: 'explain', explanation: 'Living with family (synthetic).' },
  employment: { status: 'employed', employer: 'Synthetic Ltd' },
  income: { sources: [{ who: 'me', kind: 'employment', amount: '3000', period: 'monthly', basis: 'gross' }] },
  rental_history: { firstTime: true },
  reference: { available: 'no', reason: 'First home (synthetic).' },
};
const fill = async c => { await c.post('/api/verification/checks/income/documents', { name: 'payslip.pdf', type: 'payslip', data: pdf('payslip') }); for (const [k, a] of Object.entries(COMPLETE)) assert.equal((await c.put(`/api/verification/checks/${k}`, { answers: a, submit: true })).status, 200, k); };
const sessionOf = rid => D.db.get('SELECT * FROM tv_identity WHERE id = ?', rid);
const latest = tid => D.db.get('SELECT * FROM tv_identity WHERE tenancy_id = ? AND session_id IS NOT NULL ORDER BY seq DESC LIMIT 1', tid);

/* ---------------- gating ---------------- */
test('gating: test keys only, live keys refused outright, never on the website project; LIVE stays false', () => {
  assert.equal(identityConfig({ provider: 'stripe', secretKey: 'sk_test_abc' }).on, true);
  assert.equal(identityConfig({ provider: 'stripe', secretKey: 'rk_test_abc' }).on, true);
  const live = identityConfig({ provider: 'stripe', secretKey: 'sk_live_abc' });
  assert.equal(live.on, false); assert.equal(live.refusedLive, true);
  assert.equal(identityConfig({ provider: 'stripe', secretKey: 'rk_live_abc' }).on, false);
  assert.equal(identityConfig({ provider: '', secretKey: 'sk_test_abc' }).on, false, 'flag off');
  assert.equal(identityConfig({ provider: 'stripe', secretKey: 'sk_test_abc', surface: 'site' }).on, false, 'the website project never runs it');
  assert.throws(() => makeStripeIdentity({ secretKey: 'sk_live_abc' }), /test mode only/);
  assert.equal(V.LIVE.identity_provider_live, false);
  const app = createApp({ demo: true, webhookSecret: 'x', identity: { provider: 'stripe', secretKey: 'sk_live_FICTIONAL', fetchImpl: () => { throw new Error('no network'); } } });
  try { assert.ok(app.deps.verification && !app.deps.verification.identityOn, 'verification runs, Stripe Identity does not'); } finally { app.deps.db.close(); }
});

test('a live-mode session from Stripe is refused even with a test key', async () => {
  const idv = makeStripeIdentity({ secretKey: 'sk_test_x', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ id: 'vs_1', livemode: true, status: 'verified' }) }) });
  await assert.rejects(idv.retrieve('vs_1'), /live-mode/);
});

test('flag off: the Identity step is today\'s upload flow, the routes do not exist, the landlord switch is ignored', async () => {
  const e = await start({ adminHost: null });
  try {
    assert.equal(e.app.deps.verification.identityOn, false);
    const o = await e.client().owner();
    assert.equal((await o.get('/api/state')).data.verifyIdentity, undefined);
    const pid = (await o.post('/api/properties', { address: '1 Off Row, Leeds', postcode: 'LS9 9OF', kind: 'house', licensing: 'none' })).data.id;
    const id = (await o.post('/api/tenancies', { propertyId: pid })).data.id;
    const steps = [{ eng: true, type: true, single: true, monthly: true, auth: true }, { propertyId: pid }, { name: 'Off Tenant', start: addDays(T0(), 20), email: 'off.tenant@example.com' },
      { rent: '900', firstDue: addDays(T0(), 20), ref: 'OFF1', deposit: '0' }, {}, { channel: 'email', format: 'standard', sendInvite: true, verifyTenant: true, stripeIdentity: true }, { confirm: true }];
    let res; for (let i = 0; i < steps.length; i++) res = await o.put(`/api/tenancies/${id}/setup`, { step: i, data: steps[i] });
    assert.equal((await o.get(`/api/tenancies/${id}`)).data.verify.stripeIdentity, undefined);
    const c = e.client();
    await c.post('/api/invites/accept', { code: res.data.result.invite.code, postcode: 'LS9 9OF', email: 'off.tenant@example.com', password: 'long-password-1', terms: true });
    const st = (await c.get('/api/state')).data.verification;
    assert.equal(st.identity, null);
    assert.ok(!st.checks.some(x => x.kind === 'identity'), 'share code route: no identity step, as today');
    for (const p of ['/api/verification/identity/stripe/start', '/api/verification/identity/stripe/refresh', '/api/verification/identity/another-way']) assert.equal((await c.post(p, { consent: true })).status, 404, p);
    // The "help" route still asks for an uploaded document, as today.
    await c.put('/api/verification/checks/right_to_rent', { answers: { route: 'help' }, submit: true });
    const idc = (await c.get('/api/state')).data.verification.checks.find(x => x.kind === 'identity');
    assert.ok(idc.required); assert.deepEqual(idc.missing, ['At least one document']);
  } finally { await e.close(); }
});

/* ---------------- the Stripe route ---------------- */
test('consent first; the session asks for a live selfie; metadata carries ids only; the return retrieval stores only allowed fields', async () => {
  const o = await env.client().owner();
  assert.equal((await o.get('/api/state')).data.verifyIdentity, 'stripe');
  const { id, c } = await verifiedTenancy(o);
  assert.equal((await o.get(`/api/tenancies/${id}`)).data.verify.stripeIdentity, true, 'on by default');
  let st = (await c.get('/api/state')).data.verification;
  const idc = st.checks.find(x => x.kind === 'identity');
  assert.ok(idc && idc.required, 'the landlord asked for it');
  assert.equal(st.identity.route, 'stripe'); assert.match(st.identity.screen.consent, /biometric/); assert.match(st.identity.screen.notRightToRent, /not a right to rent check/);
  assert.equal(st.identity.noticeVersion, V.IDENTITY_NOTICE_VERSION);

  // No consent, no session.
  assert.equal((await c.post('/api/verification/identity/stripe/start', {})).status, 400);
  assert.equal((await c.post('/api/verification/identity/stripe/start', { consent: 'yes' })).status, 400, 'an explicit true only');
  assert.equal(mock.calls(/^POST \/v1\/identity\/verification_sessions$/).length, 0, 'nothing sent to Stripe before consent');

  await c.put('/api/verification/checks/personal', { answers: COMPLETE.personal, submit: true });
  const s1 = await c.post('/api/verification/identity/stripe/start', { consent: true });
  assert.equal(s1.status, 200); assert.match(s1.data.url, /^https:\/\/verify\.stripe\.com\//);
  const req = mock.calls(/^POST \/v1\/identity\/verification_sessions$/)[0];
  const b = Object.fromEntries(req.body);
  assert.equal(b.type, 'document');
  assert.equal(b['options[document][require_matching_selfie]'], 'true');
  assert.equal(b['options[document][require_live_capture]'], 'true');
  assert.match(b.return_url, /\/app#verify-return$/);
  assert.deepEqual(Object.keys(b).filter(k => k.startsWith('metadata')).sort(), ['metadata[tenancy]', 'metadata[verification]']);
  assert.equal(b['metadata[tenancy]'], id);
  assert.ok(!/Casey|Synthetic|@|1990/.test(req.body.toString()), 'no name, email or date of birth sent');
  assert.match(req.headers.Authorization, /^Bearer sk_test_/); assert.ok(req.headers['Idempotency-Key']);
  const rec = latest(id);
  assert.equal(rec.status, 'requires_input'); assert.ok(rec.consent_at); assert.equal(rec.consent_version, V.IDENTITY_NOTICE_VERSION);
  assert.equal(b['metadata[verification]'], rec.id);

  // Stripe verifies; the tenant comes back to /app#verify-return and the app retrieves the session (no webhook needed).
  mock.set(rec.session_id, { status: 'verified', outcome: { type: 'passport', first: 'CASEY', last: 'SYNTHETIC', dob: { day: 1, month: 1, year: 1990 } } });
  const back = await c.post('/api/verification/identity/stripe/refresh');
  assert.equal(back.status, 200); assert.equal(back.data.identity.record.status, 'verified');
  const get = mock.calls(/^GET \/v1\/identity\/verification_sessions\//).at(-1);
  const exp = [...get.query.values()];
  assert.ok(exp.includes('verified_outputs') && exp.includes('verified_outputs.dob') && exp.includes('last_verification_report'));
  const row = sessionOf(rec.id);
  assert.equal(row.status, 'verified'); assert.equal(row.document_type, 'passport'); assert.equal(row.name_match, 1); assert.equal(row.dob_match, 1);
  assert.equal(row.verified_at, CREATED * 1000);
  assert.ok(!('issuing_country' in row), 'no issuing country column (D16)');
  const stored = JSON.stringify(D.db.all('SELECT * FROM tv_identity')) + JSON.stringify(D.db.all('SELECT * FROM audit WHERE tenancy_id = ?', id));
  assert.ok(!/"GB"|CASEY|SYNTHETIC|FICTIONAL Road|file_FICTIONAL|"year"|vs_secret/.test(stored), 'nothing else from Stripe is stored');
  st = (await c.get('/api/state')).data.verification;
  assert.equal(st.checks.find(x => x.kind === 'identity').state, 'submitted', 'the step is complete');
  assert.ok(!JSON.stringify(st.identity).match(/"GB"|CASEY|"year"/));

  // The landlord's report: neutral wording; no document type, country or error; not a Right to Rent check.
  await fill(c);
  assert.equal((await c.post('/api/verification/submit', { confirm: true })).status, 200);
  const L = (await o.get(`/api/verification/tenancies/${id}`)).data;
  const ic = L.report.content.checks.find(x => x.kind === 'identity');
  assert.equal(ic.status, 'provider_verified'); assert.equal(V.REPORT_STATUS[ic.status][0], 'Confirmed with Stripe');
  assert.equal(ic.identity.line, 'Identity: confirmed with Stripe on 18 Dec 2026 · Name matches the invitation');
  assert.ok(!/passport|GB|issuing|last_error|fail|mismatch/i.test(JSON.stringify(L.report.content.checks.find(x => x.kind === 'identity'))));
  assert.ok(L.report.content.notes.includes(V.IDENTITY_NOT_RTR));
  assert.match(V.IDENTITY_NOT_RTR, /not a Right to Rent check and gives no statutory excuse/);
  assert.equal(L.identity.line, ic.identity.line);
  // Right to Rent is unchanged: still only the landlord's own record, and approval waits for it.
  assert.equal(L.report.content.rightToRentNotice, V.RIGHT_TO_RENT_LANDLORD_NOTICE);
  assert.match(V.RIGHT_TO_RENT_LANDLORD_NOTICE, /^RentWatch does not check Right to Rent\./);
  assert.equal(L.report.content.rightToRent.status, 'rtr_not_recorded');
  assert.equal((await o.post(`/api/verification/tenancies/${id}/decision`, { reportVersion: L.report.version, outcome: 'APPROVE', reasons: ['AP1'], explanation: 'Checks complete.' })).status, 422);
  assert.equal(V.RTR_METHODS.length, 4); assert.ok(!V.RTR_METHODS.some(([k]) => /stripe/i.test(k)));
});

test('webhooks: signature checked, stored once, re-fetched from Stripe; the reason stays with the tenant; neutral to the landlord', async () => {
  const o = await env.client().owner();
  const { id, c } = await verifiedTenancy(o, { name: 'Robin Example' });
  await c.put('/api/verification/checks/personal', { answers: { ...COMPLETE.personal, legalName: 'Robin Example' }, submit: true });
  assert.equal((await c.post('/api/verification/identity/stripe/start', { consent: true })).status, 200);
  const rec = latest(id);
  mock.set(rec.session_id, { status: 'requires_input', last_error: { code: 'selfie_face_mismatch', reason: 'FICTIONAL reason text' } });
  const ev = { id: 'evt_idv_1', type: 'identity.verification_session.requires_input', livemode: false, data: { object: { id: rec.session_id, object: 'identity.verification_session', status: 'verified', metadata: { tenancy: id }, last_error: { code: 'selfie_face_mismatch' } } } };
  const { raw, sig } = signed(ev);
  const post = (r, s) => fetch(env.base + '/api/v1/webhooks/stripe/platform', { method: 'POST', body: r, headers: { 'Stripe-Signature': s } });
  assert.equal((await post(raw, sig.replace(/v1=./, 'v1=0'))).status, 400, 'bad signature');
  assert.equal((await post(raw, 't=1,v1=' + 'a'.repeat(64))).status, 400, 'stale timestamp');
  assert.equal((await post(raw, sig)).status, 200);
  assert.equal((await post(raw, sig)).status, 200, 'Stripe may deliver twice');
  const inbox = D.db.all('SELECT * FROM stripe_inbox WHERE event_id = ?', 'evt_idv_1');
  assert.equal(inbox.length, 1, 'stored once');
  assert.ok(!/selfie_face_mismatch|metadata|status/.test(inbox[0].payload), 'the stored event is minimised');
  const gets = () => mock.calls(new RegExp(`^GET /v1/identity/verification_sessions/${rec.session_id}$`)).length;
  const g0 = gets();
  await D.collections.processInbox(); await D.collections.processInbox();
  assert.equal(gets(), g0 + 1, 'processed once, from the canonical session');
  let row = sessionOf(rec.id);
  assert.equal(row.status, 'requires_input', 'the event body (which said verified) is not trusted');
  assert.equal(row.last_error, 'selfie_face_mismatch');
  const tv = (await c.get('/api/state')).data.verification.identity;
  assert.match(tv.record.notCompleted, /did not complete: the selfie and the document photo could not be matched\. You can try again, or use another way instead\. This does not count against you, and your landlord is not told the reason\./);
  const ll = (await o.get(`/api/verification/tenancies/${id}`)).data;
  assert.equal(ll.identity.line, 'Identity: not yet completed');
  assert.ok(!/selfie|mismatch|match|fail/i.test(ll.identity.line));

  // Tries again; verified with a different name: "differs: ask your tenant", never a failure.
  assert.equal((await c.post('/api/verification/identity/stripe/start', { consent: true })).status, 200);
  assert.equal(mock.sessions[rec.session_id].status, 'canceled', 'the earlier unfinished session is cancelled');
  const rec2 = latest(id);
  mock.set(rec2.session_id, { status: 'verified', last_error: null, outcome: { type: 'id_card', first: 'Robyn', last: 'Exampel', dob: { day: 2, month: 2, year: 1991 } } });
  const e2 = signed({ id: 'evt_idv_2', type: 'identity.verification_session.verified', livemode: false, data: { object: { id: rec2.session_id } } });
  assert.equal((await post(e2.raw, e2.sig)).status, 200);
  await D.collections.processInbox();
  row = sessionOf(rec2.id);
  assert.equal(row.status, 'verified'); assert.equal(row.name_match, 0); assert.equal(row.dob_match, 0);
  const l2 = (await o.get(`/api/verification/tenancies/${id}`)).data.identity;
  assert.equal(l2.line, 'Identity: confirmed with Stripe on 18 Dec 2026 · Name differs from the invitation: ask your tenant (married names, spelling and translated names often differ)');
  assert.ok(!/id_card|identity card/.test(JSON.stringify(l2)), 'document type never shown to the landlord');
  // A livemode event is refused at the door; an unknown session is ignored.
  const lv = signed({ id: 'evt_idv_live', type: 'identity.verification_session.verified', livemode: true, data: { object: { id: rec2.session_id } } });
  assert.equal((await post(lv.raw, lv.sig)).status, 400);
  assert.deepEqual(await D.verification.identityEvent({ type: 'identity.verification_session.verified', data: { object: { id: 'vs_unknown' } } }), { ignored: 'unknown identity session' });
});

test('the website project leaves identity events in the inbox for the app', async () => {
  const site = createApp({ demo: true, webhookSecret: 'x', collectionsAdapter: adapter(), identity: { provider: 'stripe', secretKey: 'sk_test_x', surface: 'site', fetchImpl: () => { throw new Error('no network'); } } });
  try {
    const d = site.deps;
    assert.equal(d.verification.identityOn, false);
    const { raw, sig } = signed({ id: 'evt_site_1', type: 'identity.verification_session.verified', livemode: false, data: { object: { id: 'vs_x' } } });
    d.collections.receive('platform', raw, sig);
    await d.collections.processInbox();
    assert.equal(d.db.get('SELECT state FROM stripe_inbox WHERE event_id = ?', 'evt_site_1').state, 'received');
  } finally { site.deps.db.close(); }
});

test('"Use another way": a decline or a withdrawal opens the upload route with equal standing and never blocks the application', async () => {
  const o = await env.client().owner();
  // Declines before ever consenting.
  const a = await verifiedTenancy(o);
  assert.equal((await a.c.post('/api/verification/identity/another-way')).status, 200);
  assert.ok(D.db.get(`SELECT declined_at FROM tv_identity WHERE tenancy_id = ? AND status = 'declined'`, a.id).declined_at, 'decline recorded');
  assert.equal(mock.calls(/^POST \/v1\/identity\/verification_sessions$/).filter(r => r.body.get('metadata[tenancy]') === a.id).length, 0);
  let st = (await a.c.get('/api/state')).data.verification;
  assert.equal(st.identity.route, 'upload');
  assert.deepEqual(st.checks.find(x => x.kind === 'identity').missing, ['At least one document']);
  await a.c.post('/api/verification/checks/identity/documents', { name: 'id.pdf', type: 'passport', data: pdf('id') });
  assert.equal((await a.c.put('/api/verification/checks/identity', { answers: { method: 'upload' }, submit: true })).status, 200);
  await fill(a.c);
  assert.equal((await a.c.post('/api/verification/submit', { confirm: true })).status, 200, 'the application goes ahead');
  const rep = (await o.get(`/api/verification/tenancies/${a.id}`)).data.report.content;
  const ic = rep.checks.find(x => x.kind === 'identity');
  assert.equal(ic.identity.line, 'Identity: your tenant chose to upload a document for you to review');
  assert.equal(ic.status, 'pending', 'reviewed by the landlord like any document');
  assert.ok(!/declin|refus|fail/i.test(ic.identity.line));

  // Consents, is verified, then withdraws: Stripe is asked to redact at once.
  const b = await verifiedTenancy(o);
  await b.c.post('/api/verification/identity/stripe/start', { consent: true });
  const rec = latest(b.id);
  mock.set(rec.session_id, { status: 'verified', outcome: { type: 'passport', first: 'Casey', last: 'Synthetic', dob: null } });
  await b.c.post('/api/verification/identity/stripe/refresh');
  assert.equal((await b.c.post('/api/verification/identity/another-way')).status, 200);
  const row = sessionOf(rec.id);
  assert.ok(row.withdrawn_at, 'withdrawal recorded'); assert.ok(row.redaction_requested_at, 'redaction requested at once');
  assert.equal(mock.calls(new RegExp(`^POST /v1/identity/verification_sessions/${rec.session_id}/redact$`)).length, 1);
  st = (await b.c.get('/api/state')).data.verification;
  assert.equal(st.identity.route, 'upload'); assert.equal(st.checks.find(x => x.kind === 'identity').state, 'draft');
  assert.equal((await o.get(`/api/verification/tenancies/${b.id}`)).data.identity.line, 'Identity: your tenant chose to upload a document for you to review');
});

test('date of birth: compared only where the tenant gave one; a key without the permission leaves it empty', async () => {
  const o = await env.client().owner();
  const { id, c } = await verifiedTenancy(o);
  await c.put('/api/verification/checks/personal', { answers: { ...COMPLETE.personal, dob: '' }, submit: true });
  await c.post('/api/verification/identity/stripe/start', { consent: true });
  const rec = latest(id);
  mock.set(rec.session_id, { status: 'verified', outcome: { type: 'passport', first: 'Casey', last: 'Synthetic', dob: { day: 1, month: 1, year: 1990 } } });
  await c.post('/api/verification/identity/stripe/refresh');
  const get = mock.calls(new RegExp(`^GET /v1/identity/verification_sessions/${rec.session_id}$`)).at(-1);
  assert.ok(![...get.query.values()].includes('verified_outputs.dob'), 'not asked for');
  assert.equal(sessionOf(rec.id).dob_match, null); assert.equal(sessionOf(rec.id).name_match, 1);
  assert.equal(nameMatches('Casey Synthetic', { first: 'CASEY', last: 'SYNTHÉTIC' }), true, 'accents and case ignored');
  assert.equal(nameMatches('Casey Synthetic', { first: 'Casey', last: '' }), null);
  assert.equal(pickSession({ id: 'x', status: 'verified', last_verification_report: { document: { issuing_country: 'GB' } } }).issuingCountry, undefined);
  mock.failDobExpand = true;
  const idv = makeStripeIdentity({ secretKey: 'sk_test_x', fetchImpl: mock.fetch, returnUrl: '/x' });
  const s = await idv.retrieve(rec.session_id, { withDob: true });
  assert.equal(s.status, 'verified'); assert.equal(s.verified_outputs.dob, undefined, 'falls back without the date of birth');
  mock.failDobExpand = false;
});

test('redaction at Stripe: 30 days after a final state, unfinished sessions cancelled and redacted after 7 days, paused by a legal hold', async () => {
  const o = await env.client().owner();
  const u = await verifiedTenancy(o);
  await u.c.post('/api/verification/identity/stripe/start', { consent: true });
  const open = latest(u.id);
  const redacts = id => mock.calls(new RegExp(`^POST /v1/identity/verification_sessions/${id}/redact$`)).length;
  // A tenancy under review (legal hold) is skipped.
  const h = await verifiedTenancy(o);
  await h.c.post('/api/verification/identity/stripe/start', { consent: true });
  const held = latest(h.id);
  D.repo.mutate(h.id, t => { t.verify.reviewOpen = { at: 1, decision: 'synthetic' }; t.rev++; });
  // Not yet due.
  await D.verification.redactionSweep();
  assert.equal(redacts(open.session_id), 0);
  advance(8 * 864e5);
  await D.verification.redactionSweep();
  assert.equal(mock.sessions[open.session_id].status, 'canceled', 'unfinished: cancelled'); assert.equal(redacts(open.session_id), 1, 'and redacted');
  assert.ok(sessionOf(open.id).redaction_requested_at);
  assert.equal(redacts(held.session_id), 0, 'legal hold');
  D.repo.mutate(h.id, t => { t.verify.reviewOpen = null; t.rev++; });
  // Verified sessions from the earlier tests are now past 30 days only after more time.
  const verified = D.db.all(`SELECT * FROM tv_identity WHERE status = 'verified' AND redaction_requested_at IS NULL`);
  assert.ok(verified.length > 0);
  advance(31 * 864e5);
  const r = await D.verification.redactionSweep();
  assert.ok(r.ran && r.requested >= verified.length);
  assert.equal(D.db.get(`SELECT COUNT(*) AS n FROM tv_identity WHERE session_id IS NOT NULL AND redaction_requested_at IS NULL`).n, 0);
  // Stripe confirms; the record keeps the session id (needed for requests and disputes) and notes the redaction.
  const one = verified[0];
  const e = signed({ id: 'evt_redacted_1', type: 'identity.verification_session.redacted', livemode: false, data: { object: { id: one.session_id } } });
  assert.equal((await fetch(env.base + '/api/v1/webhooks/stripe/platform', { method: 'POST', body: e.raw, headers: { 'Stripe-Signature': e.sig } })).status, 200);
  await D.collections.processInbox();
  assert.ok(sessionOf(one.id).redacted_at);
});

test('report wording', () => {
  const at = Date.parse('2026-12-28T10:00:00Z');
  assert.equal(V.identityLandlordLine({ status: 'verified', verifiedAt: at, nameMatch: true }), 'Identity: confirmed with Stripe on 28 Dec 2026 · Name matches the invitation');
  assert.equal(V.identityLandlordLine({ status: 'verified', verifiedAt: at, nameMatch: null }), 'Identity: confirmed with Stripe on 28 Dec 2026');
  assert.equal(V.identityLandlordLine({ status: 'requires_input', lastError: 'document_expired' }), 'Identity: not yet completed');
  assert.equal(V.identityLandlordLine({ status: 'canceled' }), 'Identity: not yet completed');
  assert.equal(V.identityLandlordLine(null, { declined: true }), 'Identity: your tenant chose to upload a document for you to review');
  const lv = V.identityLandlordView({ status: 'verified', verifiedAt: at, nameMatch: false, dobMatch: true, documentType: 'passport', lastError: 'x' });
  assert.deepEqual(Object.keys(lv).sort(), ['chosenRoute', 'confirmed', 'line', 'nameMatch', 'provider', 'verifiedOn']);
  assert.match(V.IDENTITY_LANDLORD_SWITCH, /^Identity check with Stripe is not a Right to Rent check\./);
  assert.equal(V.IDENTITY_SETTINGS.storeIssuingCountry, false);
});
