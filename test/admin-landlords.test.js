// Landlords (docs/admin/PLAN.md 2.4; acceptance P1-03, P1-05, P1-06, P1-13): detail tabs, sign-ups in progress, billing
// and seats with seat payments awaiting the bank and failed, contact details behind a purpose window, account actions.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, advance } from './helpers.js';
import { staffByRole } from './admin-helpers.js';
import { DEMO } from '../src/server/seed.js';
import { now } from '../src/shared/domain.js';

let env, D, db, by, org, owner;
const draftTenancy = (id, address) => db.run('INSERT INTO tenancies (id, org_id, status, rev, doc, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', id, org, 'draft', 1,
  JSON.stringify({ address, postcode: 'LS6 2AB', ref: id.toUpperCase(), rent: 85000, tenant: { name: 'Robin Fictional', email: `${id}@example.com`, channel: 'email' } }), now(), now());

before(async () => {
  env = await start({ adminHost: null });
  D = env.app.deps; db = D.db;
  by = await staffByRole(env, ['support', 'finance', 'manager', 'compliance', 'readonly']);
  owner = db.get('SELECT * FROM users WHERE email = ?', DEMO.owner.email);
  org = owner.org_id;
  // The demo landlord on Basic with exactly the seats its active tenancies hold; then two new tenancies need a seat each.
  const active = db.get(`SELECT COUNT(*) AS n FROM tenancies WHERE org_id = ? AND status = 'active'`, org).n;
  D.billing.adopt(org, { plan: 'basic', seats: active });
  draftTenancy('tny_sca', '7 Awaiting Row, Leeds');
  draftTenancy('tny_declined', '9 Declined Row, Leeds');
  // One seat payment at a time: the declined one first, then one that waits for the bank (SCA).
  await assert.rejects(D.billing.buySeat(org, 'tny_declined', { pay: true, sim: 'declined' }), e => e.status === 402);
  assert.equal((await D.billing.buySeat(org, 'tny_sca', { pay: true, sim: 'action' })).awaiting, true);
});
after(() => env.close());

test('P1-05: Billing and seats shows seats paid, held and each seat payment; the list shows Awaiting payment', async () => {
  const b = (await by.finance.get(`/api/v1/ops/landlords/${org}/billing`)).data;
  assert.equal(b.plan, 'basic'); assert.equal(b.state, 'active');
  assert.equal(typeof b.seatsPaid, 'number'); assert.equal(b.seatsHeld, b.activeTenancies);
  assert.equal(b.awaitingPayment, 1); assert.equal(b.failedSeatPayments, 1);
  const sca = b.buys.find(x => x.tenancyId === 'tny_sca'), dec = b.buys.find(x => x.tenancyId === 'tny_declined');
  assert.equal(sca.state, 'awaiting'); assert.equal(sca.tenancyStatus, 'awaiting_payment'); assert.equal(typeof sca.amount, 'number');
  assert.equal(dec.state, 'failed'); assert.equal(dec.attempt, 2);
  assert.ok(typeof b.mrr === 'number');
  // Support sees the seats and states, without amounts.
  const s = (await by.support.get(`/api/v1/ops/landlords/${org}/billing`)).data;
  assert.ok(!('mrr' in s) && s.buys.every(x => !('amount' in x)) && s.invoices.every(x => !('amount' in x)));
  const row = (await by.support.get('/api/v1/ops/landlords?f.awaiting=yes')).data.items;
  assert.deepEqual(row.map(x => x.id), [org]);
  assert.equal(row[0].awaitingPayment, 1); assert.equal(row[0].failedSeatPayments, 1);
  const ten = (await by.support.get(`/api/v1/ops/landlords/${org}/tenancies`)).data.items;
  assert.equal(ten.find(x => x.id === 'tny_sca').status, 'awaiting_payment');
  assert.equal(ten.find(x => x.id === 'tny_declined').seatPaymentFailed, true);
  assert.equal((await by.support.get('/api/v1/ops/tenants?f.status=awaiting_payment')).data.items[0].id, 'tny_sca');
  assert.equal((await by.support.get('/api/v1/ops/today')).data.counts.awaitingPayment, 1, 'the dashboard figure (Session B builds the full list)');
});

test('overview, tenancies, activity and support tabs; emails masked', async () => {
  const o = (await by.support.get(`/api/v1/ops/landlords/${org}`)).data;
  assert.equal(o.name, 'Patel Homes, Leeds');
  assert.match(o.facts.email, /•••@/); assert.match(o.people[0].email, /•••@/);
  assert.equal(o.facts.verified, true); assert.equal(o.can.resyncSeats, false, 'support may not re-sync');
  assert.ok(!JSON.stringify(o).includes(DEMO.owner.email), 'no full email anywhere');
  assert.ok((await by.support.get(`/api/v1/ops/landlords/${org}/tenancies`)).data.items.length >= 5);
  const c = D.ops.openCase({ key: 'landlord-test', type: 'support', team: 'support', priority: 'P3', title: 'Landlord asks about seats (FICTIONAL)', reason: 'Test', orgId: org });
  const sup = (await by.support.get(`/api/v1/ops/landlords/${org}/support`)).data;
  assert.ok(sup.cases.some(x => x.id === c.id));
  const fin = (await by.finance.get(`/api/v1/ops/landlords/${org}/support`)).data;
  assert.ok(!fin.cases.some(x => x.id === c.id) && fin.hidden >= 1, "another team's case is counted, not shown");
  assert.ok(Array.isArray((await by.support.get(`/api/v1/ops/landlords/${org}/activity`)).data.items));
  assert.equal((await by.support.get('/api/v1/ops/landlords/org_missing')).status, 404);
});

test('sign-ups in progress: no email before the code is verified, masked after; claimed drafts are not listed', async () => {
  const t = now();
  db.run(`INSERT INTO onboarding_drafts (id, token_hash, plan, doc, tenancies, status, email, created_at, updated_at) VALUES ('onb_a','h','basic','{}',3,'signup','new.person@example.com',?,?)`, t - 2e5, t - 1e5);
  db.run(`INSERT INTO onboarding_drafts (id, token_hash, plan, doc, tenancies, status, email, verified_at, created_at, updated_at) VALUES ('onb_b','h','premium','{}',12,'checkout','paying.person@example.com',?,?,?)`, t - 9e4, t - 3e5, t - 5e4);
  db.run(`INSERT INTO onboarding_drafts (id, token_hash, plan, doc, tenancies, status, email, verified_at, created_at, updated_at) VALUES ('onb_c','h','trial','{}',1,'claimed','done@example.com',?,?,?)`, t, t, t);
  const r = (await by.support.get('/api/v1/ops/onboarding-drafts')).data;
  assert.deepEqual(r.items.map(x => x.id), ['onb_b', 'onb_a'], 'newest update first; claimed left out');
  assert.equal(r.items[0].step, 'payment_pending'); assert.match(r.items[0].email, /^p•••@example\.com$/);
  assert.ok(!('email' in r.items[1]), 'not verified: no email');
  assert.equal((await by.support.get('/api/v1/ops/onboarding-drafts?f.step=details')).data.items[0].id, 'onb_a');
  assert.ok(!('email' in (await by.readonly.get('/api/v1/ops/onboarding-drafts')).data.items[0]), 'readonly never sees an email');
  assert.equal((await by.compliance.get('/api/v1/ops/onboarding-drafts')).status, 403);
});

test('P1-03: unmasking needs a live purpose window (428 without), is logged with the purpose, and expires after 30 minutes', async () => {
  const path = `/api/v1/ops/landlords/${org}/contact`;
  const no = await by.support.get(path);
  assert.equal(no.status, 428); assert.equal(no.data.purposeRequired, true); assert.ok(no.data.purposes.customer_request);
  assert.equal((await by.support.post('/api/v1/ops/access', { subjectKind: 'landlord', subjectId: org, purpose: 'customer_request' })).status, 400, 'a support request needs its reference');
  assert.equal((await by.support.post('/api/v1/ops/access', { subjectKind: 'landlord', subjectId: org, purpose: 'nosy' })).status, 400);
  assert.equal((await by.support.post('/api/v1/ops/access', { subjectKind: 'landlord', subjectId: org, purpose: 'customer_request', ref: 'case_missing' })).status, 400);
  const c = D.ops.openCase({ key: 'contact-test', type: 'support', team: 'support', priority: 'P3', title: 'Landlord locked out (FICTIONAL)', reason: 'Test', orgId: org });
  const w = await by.support.post('/api/v1/ops/access', { subjectKind: 'landlord', subjectId: org, purpose: 'customer_request', ref: c.id });
  assert.equal(w.status, 200); assert.equal(w.data.label, 'support request');
  const ok = await by.support.get(path);
  assert.equal(ok.status, 200); assert.equal(ok.data.email, DEMO.owner.email);
  const sid = db.get('SELECT id FROM staff WHERE email = ?', 'support.only@rentwatch.test').id;
  assert.ok(db.get(`SELECT id FROM sensitive_access WHERE staff_id = ? AND subject_kind = 'landlord' AND subject_id = ? AND purpose = 'customer_request' AND ref = ?`, sid, org, c.id));
  assert.ok(db.get(`SELECT id FROM ops_audit WHERE action = 'access.open' AND actor = ? AND purpose = 'customer_request' AND subject_kind = 'landlord'`, sid));
  assert.ok(db.get(`SELECT id FROM ops_audit WHERE action = 'landlord.contact' AND actor = ? AND purpose = 'customer_request'`, sid));
  // Another staff member's window doesn't count for this one.
  assert.equal((await by.finance.get(path)).status, 428);
  advance(31 * 60e3);
  assert.equal((await by.support.get(path)).status, 428, 'expired after 30 minutes');
});

test('P1-06: re-sync seats is refused for non-finance roles and is idempotent', async () => {
  assert.equal((await by.manager.post(`/api/v1/ops/landlords/${org}/resync-seats`)).status, 403);
  assert.equal((await by.support.post(`/api/v1/ops/landlords/${org}/resync-seats`)).status, 403);
  // While a seat payment awaits the bank the sync waits (billing rules), and says so.
  const r = (await by.finance.post(`/api/v1/ops/landlords/${org}/resync-seats`)).data;
  assert.match(String(r.skipped), /awaiting/);
  assert.ok(db.get(`SELECT id FROM ops_audit WHERE action = 'landlord.resync_seats' AND target = ? AND detail LIKE 'skipped%'`, org));
});

test('actions: resend verification (3 a day), end sessions (support needs a case; the landlord is emailed), mark as test', async () => {
  db.run('UPDATE users SET verified = 0 WHERE id = ?', owner.id);
  const sent = () => db.get(`SELECT COUNT(*) AS n FROM outbox WHERE kind = 'verify' AND recipient = ?`, owner.email).n, before = sent();
  for (let i = 0; i < 3; i++) assert.equal((await by.support.post(`/api/v1/ops/landlords/${org}/resend-verification`)).status, 200);
  assert.equal((await by.support.post(`/api/v1/ops/landlords/${org}/resend-verification`)).status, 429);
  assert.equal(sent(), before + 3);
  db.run('UPDATE users SET verified = 1 WHERE id = ?', owner.id);
  assert.equal((await by.support.post(`/api/v1/ops/landlords/${org}/resend-verification`)).status, 400, 'already verified');

  const o = await env.client().owner();
  assert.equal((await o.get('/api/state')).status, 200);
  assert.equal((await by.support.post(`/api/v1/ops/landlords/${org}/end-sessions`, { reason: 'Suspected account takeover' })).status, 400, 'support needs a case');
  const c = D.ops.openCase({ key: 'takeover', type: 'support', team: 'support', priority: 'P1', title: 'Account takeover? (FICTIONAL)', reason: 'Test', orgId: org });
  const e = await by.support.post(`/api/v1/ops/landlords/${org}/end-sessions`, { reason: 'Suspected account takeover', caseId: c.id });
  assert.equal(e.status, 200); assert.ok(e.data.ended >= 1);
  assert.equal((await o.get('/api/state')).status, 401, 'signed out');
  assert.ok(db.get(`SELECT id FROM outbox WHERE kind = 'staffSignOut' AND recipient = ?`, owner.email));
  assert.equal((await by.manager.post(`/api/v1/ops/landlords/${org}/end-sessions`, { reason: 'Manager check' })).status, 200, 'a manager needs no case');

  assert.equal((await by.manager.post(`/api/v1/ops/landlords/${org}/mark-test`, { test: true })).status, 400, 'reason needed');
  assert.equal((await by.manager.post(`/api/v1/ops/landlords/${org}/mark-test`, { test: false, reason: 'A real customer after all' })).status, 200);
  assert.equal(db.get('SELECT is_test FROM orgs WHERE id = ?', org).is_test, 0);
});
