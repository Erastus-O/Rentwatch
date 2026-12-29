// Deleting a tenancy (src/server/tenancy-delete.js; Founder decisions 29 Dec 2026): only one that isn't active and has no
// payment record, with the landlord's reason, which shows in the Activity log in Settings. Synthetic
// (FICTIONAL) data only; Stripe is mocked, no network.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { start, tenancyByAddress } from './helpers.js';
import { LOCKED } from '../src/server/tenancy-delete.js';
import { DEMO_VERIFY, DEMO_JOURNEY } from '../src/server/verification.js';
import { addDays, T0 } from '../src/shared/domain.js';

let env, D;
before(async () => { env = await start({ adminHost: null }); D = env.app.deps; });
after(() => env.close());

const del = (c, t, { key = randomUUID(), rev = t.rev, reason = 'mistake', detail } = {}) => c.req('DELETE', `/api/tenancies/${t.id}`, { rev, reason, detail }, { 'Idempotency-Key': key });
const view = async (o, id) => (await o.get(`/api/tenancies/${id}`)).data;
const tidOf = email => D.db.get('SELECT tenancy_id FROM users WHERE email = ?', email).tenancy_id;
async function draft(o, patch) {
  const pid = (await o.get('/api/state')).data.properties[0].id;
  const id = (await o.post('/api/tenancies', { propertyId: pid })).data.id;
  if (patch) D.repo.mutate(id, t => { patch(t); t.rev++; });
  return view(o, id);
}
async function otherLandlord() {
  const c = env.client();
  await c.post('/api/auth/signup', { name: 'Other Landlord', email: 'other.deleter@example.com', password: 'long-password-2', terms: true, privacy: true });
  const si = await c.post('/api/auth/signin', { email: 'other.deleter@example.com', password: 'long-password-2' });
  assert.equal((await c.post('/api/auth/mfa', { pending: si.data.pending, code: si.data.demo.code })).status, 200);
  return c;
}

test('a plain draft: deleted with the expected revision and an idempotency key; nobody else can delete it', async () => {
  const o = await env.client().owner();
  const before = (await o.get('/api/state')).data.tenancies.length;
  const t = await draft(o);
  assert.deepEqual(t.deletable, { ok: true, joined: false });
  assert.equal((await o.req('DELETE', `/api/tenancies/${t.id}`, { rev: t.rev })).status, 400, 'an Idempotency-Key is required');
  assert.equal((await del(o, t, { rev: t.rev + 5 })).status, 409, 'a stale revision is refused');
  assert.equal((await o.req('DELETE', `/api/tenancies/${t.id}`, { reason: 'mistake' }, { 'Idempotency-Key': randomUUID() })).status, 409, 'no revision, no delete');
  // A reason is required; "Other" needs an explanation of up to 500 characters.
  for (const [b, re] of [[{}, /Choose why/], [{ reason: 'bored' }, /Choose why/], [{ reason: 'other' }, /Say why/], [{ reason: 'other', detail: '   ' }, /Say why/], [{ reason: 'other', detail: 'x'.repeat(501) }, /500 characters/]]) {
    const r = await o.req('DELETE', `/api/tenancies/${t.id}`, { rev: t.rev, ...b }, { 'Idempotency-Key': randomUUID() });
    assert.equal(r.status, 400, JSON.stringify(b)); assert.match(r.data.error, re);
  }
  // Another landlord and a tenant get nothing (and learn nothing).
  const other = await otherLandlord(), jordan = await env.client().tenant();
  assert.equal((await del(other, t)).status, 404);
  assert.equal((await del(jordan, t)).status, 404);
  assert.ok(await view(o, t.id), 'still there');

  const key = randomUUID();
  const r = await del(o, t, { key, reason: 'other', detail: 'Entered against the wrong property.' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.deleted, true); assert.equal(r.data.accountClosed, false);
  const again = await del(o, t, { key, reason: 'other', detail: 'Entered against the wrong property.' });
  assert.equal(again.status, 200); assert.equal(again.headers.get('idempotent-replay'), 'true', 'a repeated request replays the answer');
  assert.equal((await o.get(`/api/tenancies/${t.id}`)).status, 404);
  assert.equal((await o.get('/api/state')).data.tenancies.length, before, 'counts go back down');
  const a = D.db.get('SELECT * FROM audit WHERE tenancy_id = ? ORDER BY at DESC, rowid DESC LIMIT 1', t.id);
  assert.match(a.text, /deleted before it started\. Reason: Entered against the wrong property\./); assert.equal(a.actor, (await o.get('/api/state')).data.user.name, 'who deleted it');
  assert.ok(D.db.get(`SELECT id FROM ops_audit WHERE action = 'tenancy.deleted' AND target = ?`, t.id), 'staff can see it happened');
  assert.equal((await del(o, t)).status, 404, 'gone');
});

test('a draft with an invitation: the code stops working and the queued invitation email is cancelled', async () => {
  const o = await env.client().owner();
  const t0 = await draft(o, t => Object.assign(t, { fromOnboarding: true, address: '3 Synthetic Mews, Leeds (FICTIONAL)', postcode: 'LS7 7DX', tenant: { ...t.tenant, name: 'Ari Synthetic', email: 'ari.synthetic@example.com', channel: 'email' } }));
  const inv = await o.post(`/api/tenancies/${t0.id}/invites`);
  assert.equal(inv.status, 200, JSON.stringify(inv.data));
  const code = inv.data.demo.code, anon = env.client();
  assert.equal((await anon.post('/api/invites/check', { code, postcode: 'LS7 7DX' })).status, 200);
  const t = await view(o, t0.id);
  assert.equal(t.inviteStatus.state, 'invited'); assert.equal(t.deletable.ok, true);
  assert.equal((await del(o, t)).status, 200);
  const chk = await anon.post('/api/invites/check', { code, postcode: 'LS7 7DX' });
  assert.equal(chk.status, 400); assert.match(chk.data.error, /isn't valid/);
  assert.equal((await anon.post('/api/invites/accept', { code, postcode: 'LS7 7DX', email: 'ari.synthetic@example.com', password: 'long-password-1', terms: true })).status, 400);
  assert.equal(D.db.get('SELECT COUNT(*) AS n FROM invites WHERE tenancy_id = ?', t.id).n, 0);
  assert.equal(D.db.get(`SELECT COUNT(*) AS n FROM outbox WHERE tenancy_id = ? AND status = 'queued'`, t.id).n, 0);
});

test('held for verification, tenant joined and uploaded documents: account closed, sessions ended, documents gone, tenant told', async () => {
  const o = await env.client().owner();
  const tid = tidOf(DEMO_VERIFY.email), uid = D.db.get('SELECT id FROM users WHERE email = ?', DEMO_VERIFY.email).id;
  const me = env.client();
  assert.equal((await me.post('/api/auth/signin', { email: DEMO_VERIFY.email, password: DEMO_VERIFY.password })).status, 200);
  assert.equal((await me.get('/api/state')).status, 200);
  assert.ok(D.db.get('SELECT COUNT(*) AS n FROM tv_documents WHERE tenancy_id = ?', tid).n > 0, 'synthetic documents uploaded');
  const t = await view(o, tid);
  assert.equal(t.status, 'draft'); assert.deepEqual(t.deletable, { ok: true, joined: true });

  const r = await del(o, t);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.accountClosed, true); assert.equal(r.data.tenantTold, true);
  assert.equal((await me.get('/api/state')).status, 401, 'their session ended');
  assert.notEqual((await env.client().post('/api/auth/signin', { email: DEMO_VERIFY.email, password: DEMO_VERIFY.password })).status, 200, 'they cannot sign in');
  const u = D.db.get('SELECT * FROM users WHERE id = ?', uid);
  assert.ok(u.revoked_at); assert.notEqual(u.email, DEMO_VERIFY.email); assert.equal(u.name, 'Closed account');
  assert.equal(D.db.get('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?', uid).n, 0);
  for (const tb of ['tv_documents', 'tv_checks', 'tv_reports', 'tv_decisions', 'tv_messages', 'tv_identity']) assert.equal(D.db.get(`SELECT COUNT(*) AS n FROM ${tb} WHERE tenancy_id = ?`, tid).n, 0, tb);
  assert.ok(D.db.get(`SELECT id FROM tv_deletions WHERE tenancy_id = ? AND item = 'documents' AND rule = 'tenancyDeletedByLandlord'`, tid), 'the deletion log keeps a count');
  const mail = D.db.get(`SELECT * FROM outbox WHERE kind = 'tenancy_deleted' AND recipient = ?`, DEMO_VERIFY.email);
  assert.ok(mail, 'a short note to the tenant'); assert.match(mail.subject, /set-up has been cancelled/);
  assert.match(D.outbox.read(mail.id).body, /cancelled the set-up of the tenancy at Flat 1, 9 Cardigan Road/);
  const a = D.db.all('SELECT text FROM audit WHERE tenancy_id = ? ORDER BY at DESC, rowid DESC LIMIT 1', tid)[0].text;
  assert.match(a, /Flat 1, 9 Cardigan Road/); assert.match(a, /account closed and they were told/); assert.doesNotMatch(a, /Riley|riley/, 'no tenant details in the new entry');
  // The same email can be invited again later.
  assert.equal(D.db.get('SELECT COUNT(*) AS n FROM users WHERE email = ?', DEMO_VERIFY.email).n, 0);
});

test('refused (409) with a plain reason: active and payment records (shown disabled), rent ledger, landlord signed, paid booking', async () => {
  const o = await env.client().owner();
  const s = (await o.get('/api/state')).data;
  const active = s.tenancies.find(t => t.status === 'active');
  assert.deepEqual(active.deletable, { ok: false, locked: true, reason: LOCKED.active }, 'shown disabled, with the reason');
  assert.equal(LOCKED.active, 'You can delete this tenancy once it has ended and has no payment records.');
  let r = await del(o, active);
  assert.equal(r.status, 409); assert.equal(r.data.error, LOCKED.active);

  const ledger = await draft(o, t => D.repo.addEntry(t, { type: 'opening', p: 5000, d: T0(), ref: 'Opening (synthetic)' }, 'test'));
  assert.equal(ledger.deletable.ok, false); assert.match(ledger.deletable.reason, /Money is recorded.*Contact RentWatch support/);
  assert.equal((await del(o, ledger)).status, 409);

  const paid = await draft(o);
  D.db.run(`INSERT INTO payments (id, org_id, tenancy_id, amount, method, status, provider, created_at, updated_at) VALUES ('pay_syn', ?, ?, 1000, 'card', 'succeeded', 'sim', 1, 1)`, paid.orgId, paid.id);
  r = await del(o, await view(o, paid.id));
  assert.deepEqual((await view(o, paid.id)).deletable, { ok: false, locked: true, reason: LOCKED.paid });
  assert.equal(r.status, 409); assert.equal(r.data.error, 'Tenancies with payment records can\u2019t be deleted.');

  const dd = await draft(o);
  D.db.run(`INSERT INTO payer_bindings (id, tenancy_id, tenant_id, receiving_id, customer, schedule_version, amount, terms_version, consent_at, state, created_at) VALUES ('pb_syn', ?, 'u', 'r', 'cus_syn', 1, 1000, 'v', 1, 'active', 1)`, dd.id);
  r = await del(o, await view(o, dd.id));
  assert.equal(r.status, 409); assert.equal(r.data.error, LOCKED.paid, 'a Direct Debit is a payment record');

  const agreed = await draft(o, t => { t.verify = { required: true, stage: 'agreed', flow: 'full' }; });
  r = await del(o, agreed);
  assert.equal(r.status, 409); assert.match(r.data.error, /signed the tenancy agreement/);

  const inv = await draft(o, t => { t.inventories = [{ id: 'inv_syn', type: 'checkin', status: 'booked', date: addDays(T0(), 5), time: '10:00', order: { amount: 9000, status: 'paid' } }]; });
  r = await del(o, inv);
  assert.equal(r.status, 409); assert.match(r.data.error, /Cancel the booking first/);

  // The full journey: tenant signed (not the landlord). Deposit paid or the landlord's signature keeps it.
  const jid = tidOf(DEMO_JOURNEY.email);
  D.db.run(`INSERT INTO tv_deposits (id, tenancy_id, amount, status, provider, payment_ref, paid_at, created_at, updated_at) VALUES ('dep_syn', ?, 100, 'protected', 'sandbox', 'ref_syn', 1, 1, 1)`, jid);
  r = await del(o, await view(o, jid));
  assert.equal(r.status, 409); assert.equal(r.data.error, LOCKED.paid, 'a paid deposit is a payment record');
  D.db.run(`DELETE FROM tv_deposits WHERE id = 'dep_syn'`);
  D.db.run(`INSERT INTO tv_agreements (id, tenancy_id, seq, kind, template_version, terms_hash, doc_hash, content, tenant_name, tenant_signed_at, landlord_name, landlord_signed_at, created_at) VALUES ('agr_syn', ?, 99, 'final', 'v', 'h', 'h', 'x', 'T', 1, 'L', 2, 3)`, jid);
  r = await del(o, await view(o, jid));
  assert.equal(r.status, 409); assert.match(r.data.error, /signed the tenancy agreement/);
  D.db.run(`DELETE FROM tv_agreements WHERE id = 'agr_syn'`);
  // Signed by the tenant only: it can go, with the tenant's signature record.
  const j = await view(o, jid);
  assert.ok(D.db.get(`SELECT COUNT(*) AS n FROM tv_agreements WHERE tenancy_id = ? AND kind = 'tenant_signed'`, jid).n > 0);
  assert.deepEqual(j.deletable, { ok: true, joined: true });
  assert.equal((await del(o, j)).status, 200);
  assert.equal(D.db.get('SELECT COUNT(*) AS n FROM tv_agreements WHERE tenancy_id = ?', jid).n, 0);
});

/* ---------------- Stripe Identity: the session is redacted through the existing redaction hook ---------------- */
function mockStripe() {
  const m = { requests: [], sessions: {}, seq: 0 };
  m.fetch = async (url, init) => {
    const u = new URL(url);
    m.requests.push(`${init.method} ${u.pathname}`);
    const json = (status, data) => ({ ok: status < 400, status, json: async () => data });
    if (init.method === 'POST' && u.pathname === '/v1/identity/verification_sessions') {
      const id = `vs_test_${++m.seq}`;
      m.sessions[id] = { id, object: 'identity.verification_session', status: 'requires_input', livemode: false, metadata: {}, last_error: null };
      return json(200, { ...m.sessions[id], url: `https://verify.stripe.com/start/test_${id}`, client_secret: 'vs_secret_FICTIONAL' });
    }
    const mt = u.pathname.match(/^\/v1\/identity\/verification_sessions\/(\w+)(\/(cancel|redact))?$/);
    const s = mt && m.sessions[mt[1]];
    if (!s) return json(404, { error: { message: 'No such session' } });
    if (mt[3] === 'cancel') { s.status = 'canceled'; return json(200, s); }
    if (mt[3] === 'redact') { s.redaction = { status: 'processing' }; return json(200, s); }
    return json(200, s);
  };
  return m;
}

test('Stripe Identity: deleting asks Stripe to cancel and redact the session, then drops its record', async () => {
  const mock = mockStripe();
  const e = await start({ adminHost: null, identity: { provider: 'stripe', secretKey: 'sk_test_FICTIONAL123', fetchImpl: mock.fetch } });
  try {
    const db = e.app.deps.db, o = await e.client().owner();
    const pc = 'LS8 1RD', email = 'redact.synthetic@example.com';
    const pid = (await o.post('/api/properties', { address: '1 Redaction Row, Leeds (FICTIONAL)', postcode: pc, kind: 'house', licensing: 'none' })).data.id;
    const id = (await o.post('/api/tenancies', { propertyId: pid })).data.id;
    const steps = [{ eng: true, type: true, single: true, monthly: true, auth: true }, { propertyId: pid }, { name: 'Rae Synthetic', start: addDays(T0(), 20), email },
      { rent: '1000', firstDue: addDays(T0(), 20), ref: 'RDX1', deposit: '0' }, {}, { channel: 'email', format: 'standard', sendInvite: true, verifyTenant: true, stripeIdentity: true }, { confirm: true }];
    let res;
    for (let i = 0; i < steps.length; i++) { res = await o.put(`/api/tenancies/${id}/setup`, { step: i, data: steps[i] }); assert.equal(res.status, 200, JSON.stringify(res.data)); }
    const c = e.client();
    assert.equal((await c.post('/api/invites/accept', { code: res.data.result.invite.code, postcode: pc, email, password: 'long-password-1', terms: true })).status, 200);
    await c.put('/api/verification/checks/personal', { answers: { legalName: 'Rae Synthetic', dob: '1990-01-01', currentAddress: '1 Test Lane, Leeds', currentSince: '2022-01-01' }, submit: true });
    assert.equal((await c.post('/api/verification/identity/stripe/start', { consent: true })).status, 200);
    const sid = db.get('SELECT session_id FROM tv_identity WHERE tenancy_id = ? AND session_id IS NOT NULL', id).session_id;

    const t = (await o.get(`/api/tenancies/${id}`)).data;
    assert.deepEqual(t.deletable, { ok: true, joined: true });
    const r = await del(o, t);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.ok(mock.requests.includes(`POST /v1/identity/verification_sessions/${sid}/cancel`));
    assert.ok(mock.requests.includes(`POST /v1/identity/verification_sessions/${sid}/redact`), 'redaction requested');
    assert.equal(db.get('SELECT COUNT(*) AS n FROM tv_identity WHERE tenancy_id = ?', id).n, 0);
    assert.equal((await c.get('/api/state')).status, 401);
  } finally { e.close(); }
});

test('a failed redaction request is kept for the redaction sweep', async () => {
  const o = await env.client().owner();
  const t = await draft(o, t => { t.verify = { required: true, stage: 'in_progress', flow: 'full' }; });
  // Synthetic row as if Identity had run on this tenancy; this server has no Stripe adapter, so nothing is asked yet.
  D.db.run(`INSERT INTO tv_identity (id, tenancy_id, seq, provider, session_id, status, created_at, updated_at) VALUES ('idv_syn', ?, 1, 'stripe', 'vs_syn', 'processing', 1, 1)`, t.id);
  assert.equal((await del(o, t)).status, 200);
  const row = D.db.get(`SELECT * FROM tv_identity WHERE id = 'idv_syn'`);
  assert.ok(row && row.withdrawn_at, 'kept, marked withdrawn, so the sweep asks Stripe as soon as it can');
  assert.equal((await D.verification.redactionSweep()).ran, false, 'no adapter here');
  D.db.run(`DELETE FROM tv_identity WHERE id = 'idv_syn'`);
});

/* ---------------- Ended tenancies: deletable only without a payment record ---------------- */
test('ended: with payment records it is shown disabled and refused; without any it is deleted with its records and the reason', async () => {
  const o = await env.client().owner();
  // Jordan Ellis's tenancy (FICTIONAL seed) ended: it has payments on its rent account, so it stays.
  const hg = await tenancyByAddress(o, '12 Hawthorn Grove');
  D.repo.mutate(hg.id, t => { t.status = 'returned'; t.ret = { d: '2026-12-15', keys: '2 sets (synthetic)' }; t.rev++; });
  const hgv = await view(o, hg.id);
  assert.deepEqual(hgv.deletable, { ok: false, locked: true, reason: LOCKED.paid });
  let r = await del(o, hgv);
  assert.equal(r.status, 409); assert.equal(r.data.error, LOCKED.paid);

  // An ended tenancy with rent charges but no payment at all (the tenant never paid; synthetic): it can go.
  const t0 = await draft(o, t => Object.assign(t, { address: '7 Synthetic Close, Leeds (FICTIONAL)', postcode: 'LS6 9ZZ', start: '2026-10-01', rent: 90000, tenant: { ...t.tenant, name: 'Sky Synthetic' } }));
  D.repo.addEntry(D.repo.load(t0.id), { type: 'charge', p: 90000, d: '2026-10-01', period: '2026-10', ref: 'syn', src: 'Rent due' }, 'test');
  D.repo.mutate(t0.id, t => { t.status = 'returned'; t.ret = { d: '2026-11-30', keys: '1 set' }; t.rev++; });
  D.repo.audit({ orgId: t0.orgId, tid: t0.id, actor: 'test', text: 'Tenancy ended for Sky Synthetic (synthetic).' });
  let t = await view(o, t0.id);
  assert.deepEqual(t.deletable, { ok: true, joined: false });
  // Still refused while something is open: an open staff case, an open insurance claim, a court claim.
  D.db.run(`INSERT INTO cases (id, key, type, team, priority, status, title, reason, tenancy_id, org_id, due_at, created_at, updated_at) VALUES ('case_syn', 'k:syn', 'review', 'support', 'P2', 'in_review', 'Synthetic', 'Synthetic', ?, ?, 9, 1, 1)`, t0.id, t0.orgId);
  r = await del(o, await view(o, t0.id)); assert.equal(r.status, 409); assert.match(r.data.error, /open case/);
  D.db.run(`UPDATE cases SET status = 'closed' WHERE id = 'case_syn'`);
  D.repo.mutate(t0.id, x => { x.insurance = { claims: [{ id: 'c1', status: 'notified' }] }; x.rev++; });
  r = await del(o, await view(o, t0.id)); assert.equal(r.status, 409); assert.match(r.data.error, /insurance claim.*still open/);
  D.repo.mutate(t0.id, x => { x.insurance.claims[0].status = 'closed'; x.legal.filing = { court: 'Leeds', ref: 'SYN', d: '2026-11-01' }; x.rev++; });
  r = await del(o, await view(o, t0.id)); assert.equal(r.status, 409); assert.match(r.data.error, /possession claim at court/);
  D.repo.mutate(t0.id, x => { x.legal = { drafts: [], reviewer: null, excl: null, benefitUnknown: false }; x.rev++; });

  t = await view(o, t0.id);
  r = await del(o, t, { reason: 'duplicate' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  for (const tb of ['ledger', 'documents', 'plans', 'invites']) assert.equal(Number(D.db.get(`SELECT COUNT(*) AS n FROM ${tb} WHERE tenancy_id = ?`, t0.id).n), 0, tb);
  assert.equal(D.db.get('SELECT id FROM tenancies WHERE id = ?', t0.id), undefined);
  const a = D.db.all('SELECT text FROM audit WHERE tenancy_id = ?', t0.id);
  assert.equal(a.length, 1, 'only the deletion entry is kept');
  assert.match(a[0].text, /^Tenancy at 7 Synthetic Close, Leeds \(FICTIONAL\) deleted after it ended\. Reason: Duplicate\. \(1 rent charge\.\)$/);
  assert.doesNotMatch(a[0].text, /Sky/, 'no tenant details');
});

test('Activity log in Settings: the organisation\u2019s entries newest first, with the deletion and its reason; owner only', async () => {
  const o = await env.client().owner();
  const t = await draft(o, x => Object.assign(x, { address: '9 Logbook Lane, Leeds (FICTIONAL)' }));
  assert.equal((await del(o, t, { reason: 'not_ahead', detail: 'They found somewhere closer to work.' })).status, 200);
  const r = await o.get('/api/activity');
  assert.equal(r.status, 200);
  // (The seed's entries are stamped with the real time, after this suite's fixed clock, so look the entry up.)
  const first = r.data.entries.find(e => /Logbook Lane/.test(e.text));
  assert.ok(first, 'the deletion is in the log');
  assert.match(first.text, /^Tenancy at 9 Logbook Lane, Leeds \(FICTIONAL\) deleted before it started\. Reason: Tenant didn’t go ahead: They found somewhere closer to work\.$/);
  assert.equal(first.actor, (await o.get('/api/state')).data.user.name); assert.equal(first.deleted, true);
  const at = r.data.entries.map(e => e.at);
  assert.deepEqual(at, [...at].sort((x, y) => y - x), 'newest first');
  assert.ok(r.data.entries.length <= 100);
  // Pages.
  const p2 = await o.get('/api/activity?offset=1&limit=1');
  assert.equal(p2.data.entries.length, 1); assert.equal(p2.data.entries[0].id, r.data.entries[1].id); assert.equal(p2.data.more, true);
  // Not for tenants; another landlord sees only their own.
  assert.equal((await (await env.client().tenant()).get('/api/activity')).status, 404);
  const other = await env.client();
  await other.post('/api/auth/signup', { name: 'Third Landlord', email: 'third.log@example.com', password: 'long-password-3', terms: true, privacy: true });
  const si = await other.post('/api/auth/signin', { email: 'third.log@example.com', password: 'long-password-3' });
  await other.post('/api/auth/mfa', { pending: si.data.pending, code: si.data.demo.code });
  const theirs = await other.get('/api/activity');
  assert.equal(theirs.status, 200); assert.ok(!theirs.data.entries.some(e => /Logbook Lane/.test(e.text)));
});
