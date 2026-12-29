// Deleting a tenancy that never started (src/server/tenancy-delete.js; Founder request 29 Dec 2026). Synthetic
// (FICTIONAL) data only; Stripe is mocked, no network.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { start } from './helpers.js';
import { DEMO_VERIFY, DEMO_JOURNEY } from '../src/server/verification.js';
import { addDays, T0 } from '../src/shared/domain.js';

let env, D;
before(async () => { env = await start({ adminHost: null }); D = env.app.deps; });
after(() => env.close());

const del = (c, t, { key = randomUUID(), rev = t.rev } = {}) => c.req('DELETE', `/api/tenancies/${t.id}`, { rev }, { 'Idempotency-Key': key });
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
  assert.equal((await o.req('DELETE', `/api/tenancies/${t.id}`, {}, { 'Idempotency-Key': randomUUID() })).status, 409, 'no revision, no delete');
  // Another landlord and a tenant get nothing (and learn nothing).
  const other = await otherLandlord(), jordan = await env.client().tenant();
  assert.equal((await del(other, t)).status, 404);
  assert.equal((await del(jordan, t)).status, 404);
  assert.ok(await view(o, t.id), 'still there');

  const key = randomUUID();
  const r = await del(o, t, { key });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.deleted, true); assert.equal(r.data.accountClosed, false);
  const again = await del(o, t, { key });
  assert.equal(again.status, 200); assert.equal(again.headers.get('idempotent-replay'), 'true', 'a repeated request replays the answer');
  assert.equal((await o.get(`/api/tenancies/${t.id}`)).status, 404);
  assert.equal((await o.get('/api/state')).data.tenancies.length, before, 'counts go back down');
  const a = D.db.get('SELECT * FROM audit WHERE tenancy_id = ? ORDER BY at DESC, rowid DESC LIMIT 1', t.id);
  assert.match(a.text, /deleted before it started/); assert.equal(a.actor, (await o.get('/api/state')).data.user.name, 'who deleted it');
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

test('refused, with a plain reason: active, ended, rent ledger, payment, Direct Debit, deposit paid, landlord signed', async () => {
  const o = await env.client().owner();
  const s = (await o.get('/api/state')).data;
  const active = s.tenancies.find(t => t.status === 'active');
  assert.equal(active.deletable, null, 'never offered');
  let r = await del(o, active);
  assert.equal(r.status, 400); assert.match(r.data.error, /active.*end the tenancy instead/);

  const ended = await draft(o);
  D.db.run(`UPDATE tenancies SET status = 'returned' WHERE id = ?`, ended.id);
  r = await del(o, await view(o, ended.id));
  assert.equal(r.status, 400); assert.match(r.data.error, /ended/);

  const ledger = await draft(o, t => D.repo.addEntry(t, { type: 'opening', p: 5000, d: T0(), ref: 'Opening (synthetic)' }, 'test'));
  assert.equal(ledger.deletable.ok, false); assert.match(ledger.deletable.reason, /Money is recorded.*Contact RentWatch support/);
  assert.equal((await del(o, ledger)).status, 400);

  const paid = await draft(o);
  D.db.run(`INSERT INTO payments (id, org_id, tenancy_id, amount, method, status, provider, created_at, updated_at) VALUES ('pay_syn', ?, ?, 1000, 'card', 'succeeded', 'sim', 1, 1)`, paid.orgId, paid.id);
  r = await del(o, await view(o, paid.id));
  assert.equal(r.status, 400); assert.match(r.data.error, /payment has been made/);

  const dd = await draft(o);
  D.db.run(`INSERT INTO payer_bindings (id, tenancy_id, tenant_id, receiving_id, customer, schedule_version, amount, terms_version, consent_at, state, created_at) VALUES ('pb_syn', ?, 'u', 'r', 'cus_syn', 1, 1000, 'v', 1, 'active', 1)`, dd.id);
  r = await del(o, await view(o, dd.id));
  assert.equal(r.status, 400); assert.match(r.data.error, /Direct Debit/);

  const agreed = await draft(o, t => { t.verify = { required: true, stage: 'agreed', flow: 'full' }; });
  r = await del(o, agreed);
  assert.equal(r.status, 400); assert.match(r.data.error, /signed the tenancy agreement/);

  const inv = await draft(o, t => { t.inventories = [{ id: 'inv_syn', type: 'checkin', status: 'booked', date: addDays(T0(), 5), time: '10:00', order: { amount: 9000, status: 'paid' } }]; });
  r = await del(o, inv);
  assert.equal(r.status, 400); assert.match(r.data.error, /Cancel the booking first/);

  // The full journey: tenant signed (not the landlord). Deposit paid or the landlord's signature keeps it.
  const jid = tidOf(DEMO_JOURNEY.email);
  D.db.run(`INSERT INTO tv_deposits (id, tenancy_id, amount, status, provider, payment_ref, paid_at, created_at, updated_at) VALUES ('dep_syn', ?, 100, 'protected', 'sandbox', 'ref_syn', 1, 1, 1)`, jid);
  r = await del(o, await view(o, jid));
  assert.equal(r.status, 400); assert.match(r.data.error, /deposit has been paid or protected/);
  D.db.run(`DELETE FROM tv_deposits WHERE id = 'dep_syn'`);
  D.db.run(`INSERT INTO tv_agreements (id, tenancy_id, seq, kind, template_version, terms_hash, doc_hash, content, tenant_name, tenant_signed_at, landlord_name, landlord_signed_at, created_at) VALUES ('agr_syn', ?, 99, 'final', 'v', 'h', 'h', 'x', 'T', 1, 'L', 2, 3)`, jid);
  r = await del(o, await view(o, jid));
  assert.equal(r.status, 400); assert.match(r.data.error, /signed the tenancy agreement/);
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
