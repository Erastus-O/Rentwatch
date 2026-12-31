// The tenant platform (Founder, 30 Dec 2026): Dashboard (paid to date, owed now, next rent, To do, the tenancy in
// brief), Rent account (statement, documents, what the landlord can see) and Settings (the tenant's own details).
// Through the HTTP routes, with the fictional demo data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { start } from './helpers.js';
import { DEMO_VERIFY, DEMO_JOURNEY } from '../src/server/verification.js';
import { tenantFigures, tenantTasks, checksProgress, tenantPage, returnPage, waitingLine, TENANT_VIEWS, dashFigures, howToPay, owedDetail, owedFrom, checkPaymentReport, showHomes, moveInStep, checksSent, MOVE_IN_STEPS } from '../src/shared/tenant-platform.js';
import { TENANT_KINDS } from '../src/server/documents.js';
import { nextDue, T0, fDL, addMonths } from '../src/shared/domain.js';

let env, D;
before(async () => { env = await start({ adminHost: null }); D = env.app.deps; });
after(() => env.close());

const signin = async (email, password) => { const c = env.client(); const r = await c.post('/api/auth/signin', { email, password }); assert.equal(r.status, 200, 'signed in as ' + email); return c; };
const tidOf = email => D.db.get('SELECT tenancy_id FROM users WHERE email = ?', email).tenancy_id;
const pdf = Buffer.from('%PDF-1.4 synthetic').toString('base64');
// Leah Brooks (Flat 2, 88 Kirkstall Road) is the demo tenant who is up to date; the seed gives her no sign-in, so add one.
async function leah() {
  if (!D.db.get('SELECT id FROM users WHERE email = ?', 'leah.b@example.com')) {
    const j = D.db.get('SELECT * FROM users WHERE email = ?', 'jordan.ellis@example.com');
    const tid = D.db.all('SELECT id FROM tenancies').map(r => D.repo.load(r.id)).find(t => t.tenant.name === 'Leah Brooks').id;
    D.db.run(`INSERT INTO users (id, org_id, role, name, email, pw_hash, verified, tenancy_id, created_at) VALUES (?,?, 'tenant', 'Leah Brooks', 'leah.b@example.com', ?, 1, ?, ?)`, 'leah-user', j.org_id, j.pw_hash, tid, Date.now());
  }
  return signin('leah.b@example.com', 'tenant-demo-2026');
}

/* ---------------- Dashboard figures ---------------- */
test('dashboard figures match the ledger: paid to date, owed now, next rent due', async () => {
  const t = await env.client().tenant();
  const S = (await t.get('/api/state')).data, ledger = D.repo.load(S.tenancy.id).entries;
  const reversed = new Set(ledger.filter(e => e.type === 'reversal').map(e => e.rev));
  const paid = ledger.filter(e => e.type === 'receipt' && !reversed.has(e.id)).reduce((n, e) => n - e.p, 0);
  const balance = ledger.reduce((n, e) => n + e.p, 0);
  const f = tenantFigures(S.tenancy);
  assert.ok(balance > 0, 'Jordan owes rent in the demo');
  assert.equal(f.paid, paid, 'paid to date: every payment received, less reversed ones');
  assert.equal(f.owed, balance); assert.equal(f.credit, 0);
  assert.equal(f.nextDue, nextDue(D.repo.load(S.tenancy.id))); assert.ok(f.nextDue > T0());
  assert.equal(f.rent, 95000);

  const L = (await (await leah()).get('/api/state')).data.tenancy;
  const lf = tenantFigures(L);
  assert.equal(lf.owed, 0, 'up to date: £0 owed'); assert.equal(lf.credit, 0);
  assert.equal(lf.paid, D.repo.load(L.id).entries.filter(e => e.type === 'charge').reduce((n, e) => n + e.p, 0), 'every charge paid');
});

test('figures: a credit is shown as credit, never as a negative amount owed; a reversed payment is not counted', () => {
  const base = { status: 'active', rent: 10000, dueDay: 1, firstDue: '2026-01-01', start: '2026-01-01', shortMonth: 'last' };
  const credit = tenantFigures({ ...base, entries: [{ id: 'c', type: 'charge', p: 10000, d: '2026-12-01' }, { id: 'r', type: 'receipt', p: -15000, d: '2026-12-02' }] });
  assert.deepEqual([credit.paid, credit.owed, credit.credit], [15000, 0, 5000]);
  const rev = tenantFigures({ ...base, entries: [{ id: 'c', type: 'charge', p: 10000, d: '2026-12-01' }, { id: 'r', type: 'receipt', p: -10000, d: '2026-12-02' }, { id: 'x', type: 'reversal', p: 10000, d: '2026-12-03', rev: 'r' }] });
  assert.deepEqual([rev.paid, rev.owed, rev.credit], [0, 10000, 0]);
  assert.equal(tenantFigures({ ...base, status: 'returned', entries: [] }).nextDue, null, 'an ended tenancy has no next rent');
});

/* ---------------- To do ---------------- */
test('tasks: the landlord’s plan proposal comes first, then the payment (pay what you can), then the inventory report (F2)', async () => {
  const S = (await (await env.client().tenant()).get('/api/state')).data;
  const tasks = tenantTasks(S);
  assert.equal(tasks[0].key, 'plan', 'a proposed plan leads, so the whole sum is not the main action');
  assert.equal(tasks[0].to, 'rent-account'); assert.equal(tasks[0].anchor, 'tplan');
  assert.equal(tasks[1].key, 'pay'); assert.match(tasks[1].title, /^Pay £2,850 owed$/); assert.equal(tasks[1].action, 'Pay now', 'payments in RentWatch are on in the demo');
  assert.equal(tasks[1].detail, 'Pay what you can now, or reply to the plan');
  assert.ok(tasks.some(k => k.title === 'Check your inventory report' && k.to === 'rent-account'));
  assert.ok(!tasks.some(k => k.key === 'messages'), 'payment notices are covered by the payment task');
  // Paying in RentWatch off: the same task asks the tenant to say they've paid.
  assert.equal(tenantTasks({ ...S, tenancy: { ...S.tenancy, pay: { enabled: false, methods: [] } } }).find(k => k.key === 'pay').action, 'Tell us you’ve paid');
  // No plan proposed: the payment comes first, and says what makes up the sum (F12).
  const noPlan = { ...S, tenancy: { ...S.tenancy, plans: [] } };
  const first = tenantTasks(noPlan)[0];
  assert.equal(first.key, 'pay'); assert.equal(first.statement, true, 'with See statement');
  assert.equal(first.detail, owedDetail(noPlan.tenancy)); assert.match(first.detail, /^(Unpaid rent since|Includes the balance carried over on) \d{1,2} [A-Z][a-z]+ \d{4}$/);
});

test('what makes up the sum owed: the oldest charge not yet paid, first in first out (F12)', () => {
  const base = { status: 'active', rent: 10000, dueDay: 1, firstDue: '2026-01-01', start: '2026-01-01', shortMonth: 'last' };
  const e = (id, type, p, d) => ({ id, type, p, d });
  const t = { ...base, entries: [e('a', 'charge', 10000, '2026-09-01'), e('b', 'charge', 10000, '2026-10-01'), e('c', 'charge', 10000, '2026-11-01'), e('r', 'receipt', -15000, '2026-10-05')] };
  assert.deepEqual(owedFrom(t), { d: '2026-10-01', type: 'charge' }, 'September is paid, October half paid');
  assert.equal(owedDetail(t), 'Unpaid rent since 1 October 2026');
  const opening = { ...base, entries: [e('o', 'opening', 20000, '2026-08-01'), e('a', 'charge', 10000, '2026-09-01')] };
  assert.equal(owedDetail(opening), 'Includes the balance carried over on 1 August 2026');
  assert.equal(owedFrom({ ...base, entries: [e('a', 'charge', 10000, '2026-09-01'), e('r', 'receipt', -10000, '2026-09-01')] }), null, 'nothing owed');
});

test('how to pay when paying in RentWatch is off: the landlord and the reference RentWatch holds, no bank details (F4)', async () => {
  const S = (await (await env.client().tenant()).get('/api/state')).data;
  assert.ok(S.tenancy.ref, 'the demo tenancy has a reference');
  assert.equal(howToPay(S.tenancy), `Pay ${S.tenancy.orgName} the usual way (bank transfer or standing order), using the reference ${S.tenancy.ref}.`);
  assert.equal(howToPay({ orgName: 'Patel Homes', ref: '' }), 'Pay Patel Homes the usual way (bank transfer or standing order).');
  assert.equal(howToPay({}), 'Pay your landlord the usual way (bank transfer or standing order).');
  assert.ok(!/sort code|account number/i.test(JSON.stringify(S.tenancy.pay || {})), 'no landlord bank details are sent to the tenant');
  // The Dashboard shows it on the payment task, before "Tell us you've paid", and the dialog repeats it.
  const ui = readFileSync(new URL('../web/tenant.jsx', import.meta.url), 'utf8');
  assert.match(ui, /k\.pay && !A\.pay\.enabled && <small>\{howToPay\(t\)\}<\/small>/);
  assert.match(ui, /intro: !pay\.enabled \? <p>\{howToPay\(t\)\}<\/p>/);
});

test('dashboard figures: the next payment first (amount as the figure, due date in the label), then owed now; ended: no next rent (F5, F6, F15)', async () => {
  const S = (await (await env.client().tenant()).get('/api/state')).data;
  const f = dashFigures(S.tenancy);
  assert.deepEqual(f.map(x => x.key), ['next', 'owed']);
  assert.equal(f[0].value, '£950'); assert.equal(f[0].label, `Next rent, due ${fDL(nextDue(D.repo.load(S.tenancy.id)))}`);
  assert.equal(f[1].label, 'Owed now'); assert.equal(f[1].value, '£2,850'); assert.equal(f[1].alert, true);
  assert.ok(!f.some(x => /Paid to date/.test(x.label)), 'paid to date is on the Rent account');
  const ended = dashFigures({ ...S.tenancy, status: 'returned' });
  assert.deepEqual(ended.map(x => x.key), ['owed'], 'no "Next rent due: Ended" tile');
  assert.ok(!ended.some(x => /Ended/.test(x.value)));
  const credit = dashFigures({ ...S.tenancy, entries: [{ id: 'r', type: 'receipt', p: -5000, d: '2026-12-01' }] });
  assert.deepEqual(credit[1], { key: 'owed', value: '£50', label: 'In credit' });
});

test('"Tell us you’ve paid": no future date, an amount above £0, a warning (not a block) above the balance (F16)', () => {
  const t = { entries: [{ id: 'a', type: 'charge', p: 95000, d: '2026-12-01' }] };
  const today = '2026-12-30';
  assert.equal(checkPaymentReport({ amount: '', date: today }, t, today).error, 'Enter the amount you paid.');
  assert.equal(checkPaymentReport({ amount: '0', date: today }, t, today).error, 'Enter the amount you paid.');
  assert.equal(checkPaymentReport({ amount: '100', date: '' }, t, today).error, 'Enter the date you paid.');
  assert.equal(checkPaymentReport({ amount: '100', date: '2026-12-31' }, t, today).error, 'The date you paid can’t be in the future.');
  assert.deepEqual(checkPaymentReport({ amount: '950', date: today }, t, today), { warn: null });
  const over = checkPaymentReport({ amount: '1000', date: '2026-12-29' }, t, today);
  assert.equal(over.error, undefined); assert.match(over.warn, /more than the £950 our statement shows owed/);
  assert.equal(checkPaymentReport({ amount: '10', date: today }, { entries: [] }, today).warn, null, 'paying ahead with nothing owed is fine');
});

test('homes to rent: off a current tenant’s Dashboard until their tenancy is ending (F13)', async () => {
  const S = (await (await env.client().tenant()).get('/api/state')).data;
  assert.equal(showHomes(S.tenancy), false);
  assert.equal(showHomes({ ...S.tenancy, ending: { status: 'scheduled', end: addMonths(T0(), 2), route: 'tenant' } }), true);
  assert.equal(showHomes({ ...S.tenancy, ending: { status: 'cancelled' } }), false);
  assert.equal(showHomes({ locked: true, ending: { status: 'scheduled' } }), false);
});

test('tasks: an up-to-date tenant sees the repair visit to confirm, then nothing to do', async () => {
  const c = await leah();
  let S = (await c.get('/api/state')).data;
  let tasks = tenantTasks(S);
  assert.deepEqual(tasks.map(k => k.title), ['Confirm the repair visit']);
  const rep = S.tenancy.repairs.find(r => r.status === 'booked');
  assert.equal((await c.post(`/api/tenancies/${S.tenancy.id}/tenant/repairs/${rep.id}/attendance`, { answer: 'confirmed' })).status, 200);
  S = (await c.get('/api/state')).data;
  assert.deepEqual(tenantTasks(S), [], 'Nothing to do right now');
});

test('tasks while verification is in progress: Complete your checks with x of y done; sent: nothing to do and who has it', async () => {
  const tid = tidOf(DEMO_VERIFY.email);
  D.repo.mutate(tid, t => { t.verify.stage = 'in_progress'; t.rev++; });
  D.db.run(`UPDATE tv_checks SET state = 'draft', review = NULL WHERE tenancy_id = ? AND kind IN ('income', 'reference')`, tid);
  const c = await signin(DEMO_VERIFY.email, DEMO_VERIFY.password);
  let S = (await c.get('/api/state')).data;
  assert.equal(S.tenancy.locked, true);
  const p = checksProgress(S.verification);
  let tasks = tenantTasks(S);
  assert.equal(tasks.length, 1); assert.equal(tasks[0].title, 'Complete your checks'); assert.equal(tasks[0].to, 'checks');
  assert.equal(tasks[0].detail, `${p.done} of ${p.total} done`); assert.ok(p.done < p.total);
  // The landlord asked about a step again.
  D.db.run(`UPDATE tv_checks SET review = 'requested' WHERE tenancy_id = ? AND kind = 'address'`, tid);
  assert.equal(tenantTasks((await c.get('/api/state')).data)[0].title, 'Add what your landlord asked for');
  D.db.run(`UPDATE tv_checks SET review = NULL WHERE tenancy_id = ? AND kind = 'address'`, tid);
  // Every step done: send them.
  D.db.run(`UPDATE tv_checks SET state = 'submitted' WHERE tenancy_id = ? AND kind IN ('income', 'reference')`, tid);
  tasks = tenantTasks((await c.get('/api/state')).data);
  assert.equal(tasks[0].title, 'Send your checks to your landlord');
  // Sent: nothing to do; the dashboard says who has them.
  D.repo.mutate(tid, t => { t.verify.stage = 'submitted'; t.rev++; });
  S = (await c.get('/api/state')).data;
  assert.deepEqual(tenantTasks(S), []);
  assert.equal(waitingLine(S), 'Your landlord is reviewing your checks.');
  // The move-in steps (F7): Landlord review is the current step, and what was sent can be opened.
  assert.deepEqual(MOVE_IN_STEPS, ['Checks', 'Landlord review', 'Agreement', 'Payments', 'Move in']);
  assert.equal(moveInStep(S), 1); assert.equal(checksSent(S), true);
  const at = (stage, journey) => moveInStep({ tenancy: { locked: true }, verification: { stage, journey } });
  assert.deepEqual(['in_progress', 'evidence_requested', 'approved', 'signed', 'declined', 'lapsed'].map(st => at(st)), [0, 0, 2, 2, null, null]);
  assert.equal(at('agreed', { canPayDeposit: true }), 3); assert.equal(at('agreed', { rentWaiting: true }), 3); assert.equal(at('agreed', {}), 4);
  assert.equal(moveInStep({ tenancy: { locked: false }, verification: { stage: 'submitted' } }), null, 'only while the tenancy is locked');
});

test('tasks in the full journey: sign the agreement, then pay the deposit and first rent, then read the inventory', async () => {
  const S = (await (await signin(DEMO_JOURNEY.email, DEMO_JOURNEY.password)).get('/api/state')).data;
  assert.ok(S.verification.journey, 'Avery is on the full journey');
  const withJ = j => ({ ...S, verification: { ...S.verification, stage: 'submitted', canSubmit: false, journey: { ...S.verification.journey, ...j } } });
  assert.deepEqual(tenantTasks(withJ({ canSign: true, agreed: false, agreement: { signed: false } })).map(k => k.title), ['Sign your tenancy agreement']);
  assert.deepEqual(tenantTasks(withJ({ canSign: false, agreed: false, agreement: { signed: false, needsResign: true } })).map(k => k.title), ['Sign the updated tenancy agreement']);
  const pay = tenantTasks(withJ({ agreed: true, canSign: false, canPayDeposit: true, canPayRent: true, deposit: { amount: 109615 }, rent: { amount: 95000 }, inventory: null }));
  assert.equal(pay[0].title, 'Pay your deposit and first month’s rent'); assert.equal(pay[0].detail, '£1,096.15 deposit and £950 first month’s rent');
  assert.deepEqual(tenantTasks(withJ({ agreed: true, canPayDeposit: false, canPayRent: false, inventory: { document: { name: 'Check-in.pdf' }, comments: [] } })).map(k => k.title), ['Read your check-in inventory']);
  // First rent due but the landlord hasn't switched on rent payments: still shown, with why (30 Dec 2026).
  const wait = tenantTasks(withJ({ agreed: true, canPayDeposit: false, canPayRent: false, rentWaiting: true, rent: { amount: 95000 }, inventory: null }));
  assert.equal(wait[0].title, 'Pay your first month’s rent'); assert.match(wait[0].detail, /^£950\. Your landlord is setting up rent payments/);
});

/* ---------------- the verification lock ---------------- */
test('a tenant waiting for verification gets only what the dashboard needs; every rent-account route stays refused', async () => {
  const tid = tidOf(DEMO_VERIFY.email);
  const c = await signin(DEMO_VERIFY.email, DEMO_VERIFY.password);
  const s = (await c.get('/api/state')).data;
  assert.deepEqual(Object.keys(s.tenancy).sort(), ['address', 'deposit', 'dueDay', 'firstDue', 'id', 'locked', 'orgName', 'postcode', 'rent', 'start', 'status', 'tenant', 'verify', 'views'].sort());
  assert.deepEqual(Object.keys(s.tenancy.tenant).sort(), ['channel', 'format', 'name', 'phone'], 'their own name and contact preferences (Settings), nothing else of the rent account');
  assert.equal(s.tenancy.tenant.name, DEMO_VERIFY.name);
  assert.ok(s.tenancy.dueDay > 0 && s.tenancy.deposit > 0);
  for (const [m, p, b] of [['GET', `/api/v1/tenancies/${tid}/statement`], ['PUT', `/api/tenancies/${tid}/tenant/details`, { name: 'Riley M' }], ['PUT', `/api/tenancies/${tid}/tenant/contact`, { channel: 'email', format: 'standard' }],
    ['POST', `/api/tenancies/${tid}/tenant/report-payment`, { amount: '1', date: T0() }], ['GET', `/api/tenancies/${tid}/statement.csv`], ['GET', '/api/public/homes']]) {
    const r = await c.req(m, p, b);
    assert.ok([403, 404].includes(r.status), `${m} ${p} refused (${r.status})`);
  }
  assert.equal((await c.get(`/api/v1/tenancies/${tid}/statement`)).status, 403, 'the lock refuses it, not just a missing route');
  assert.equal((await c.get('/api/session')).status, 200);
});

test('once the tenancy starts, the rent account keeps what the tenant saw during verification: who opened their documents, the summary', async () => {
  const tid = tidOf(DEMO_JOURNEY.email);
  const c = await signin(DEMO_JOURNEY.email, DEMO_JOURNEY.password);
  const before = (await c.get('/api/state')).data.verification;
  D.repo.mutate(tid, t => { t.verify.stage = 'released'; t.status = 'active'; t.rev++; });
  const S = (await c.get('/api/state')).data;
  assert.ok(!S.tenancy.locked && Array.isArray(S.tenancy.entries), 'the rent account is open');
  assert.deepEqual(S.tenancy.verified.access, before.access, 'the same access log the tenant saw');
  assert.deepEqual(S.tenancy.verified.summary, before.journey.summary, 'the same summary');
  assert.equal(S.tenancy.verified.deposit, null, 'the deposit was never paid, so no protection is claimed');
});

/* ---------------- Rent account ---------------- */
test('rent account: the documents the tenant can see, and none they can’t; what the landlord holds, nothing private', async () => {
  const o = await env.client().owner(), t = await env.client().tenant();
  const me = (await t.get('/api/state')).data.tenancy;
  assert.equal((await o.post(`/api/tenancies/${me.id}/documents`, { kind: 'policy', name: 'Rent guarantee policy.pdf', data: pdf })).status, 200);
  const all = D.db.all('SELECT id, kind, status FROM documents WHERE tenancy_id = ?', me.id);
  const S = (await t.get('/api/state')).data.tenancy;
  assert.ok(S.documents.length > 0, 'the demo tenancy has shared documents');
  for (const d of S.documents) assert.ok(d.status === 'current' && (TENANT_KINDS.includes(d.kind) || d.kind.startsWith('repairphoto-')), `${d.kind} is one the tenant may see`);
  const hidden = all.filter(d => !S.documents.some(x => x.id === d.id));
  assert.ok(hidden.some(d => d.kind === 'policy'), 'the insurance policy is not listed');
  for (const d of hidden) assert.equal((await t.get(`/api/tenancies/${me.id}/documents/${d.id}`)).status, 404, `${d.kind} cannot be opened by the tenant`);
  // What your landlord can see about you: the tenant's own details only; never the landlord's notes or legal work.
  assert.deepEqual(S.tenant, { name: 'Jordan Ellis', email: 'jordan.ellis@example.com', phone: '07700 900123', channel: 'email', format: 'standard' });
  for (const k of ['evidence', 'legal', 'pause', 'pauses', 'queries']) assert.ok(!(k in S) || (Array.isArray(S[k]) ? !S[k].length : S[k] == null), `${k} is not exposed`);
  assert.ok(!('safe' in S.tenant));
  assert.equal(S.verified, null, 'no verification record for a tenancy that had none');
  assert.ok(S.entries.length > 12, 'the full statement is there (earlier entries one click away)');
});

/* ---------------- Settings ---------------- */
test('settings: the tenant saves their name, phone and contact preferences, with validation; the landlord sees it', async () => {
  const t = await env.client().tenant();
  const tid = (await t.get('/api/state')).data.tenancy.id, path = `/api/tenancies/${tid}/tenant/details`;
  for (const [body, msg] of [[{ name: '' }, /full name/], [{ name: 'J' }, /full name/], [{ name: '12345' }, /full name/], [{ name: 'Jordan Ellis', phone: 'call me' }, /phone number/], [{ name: 'Jordan Ellis', phone: '12' }, /phone number/],
    [{ name: 'Jordan Ellis', phone: '', channel: 'text' }, /mobile number/], [{ name: 'Jordan Ellis', channel: 'pigeon' }, /how we contact/i], [{ name: 'Jordan Ellis', format: 'huge' }, /format/]]) {
    const r = await t.put(path, body);
    assert.equal(r.status, 400, JSON.stringify(body)); assert.match(r.data.error, msg);
  }
  const r = await t.put(path, { name: '  Jordan   Ellis-Shaw ', phone: '+44 7700 900999', channel: 'text', format: 'large print' });
  assert.equal(r.status, 200); assert.deepEqual(r.data.result.changed, ['name', 'phone number', 'contact preferences']);
  const S = (await t.get('/api/state')).data;
  assert.deepEqual(S.tenancy.tenant, { name: 'Jordan Ellis-Shaw', email: 'jordan.ellis@example.com', phone: '+44 7700 900999', channel: 'text', format: 'large print' });
  assert.equal(S.user.name, 'Jordan Ellis-Shaw', 'the sign-in name follows');
  const o = await env.client().owner();
  const mine = (await o.get('/api/state')).data.tenancies.find(x => x.id === tid);
  assert.equal(mine.tenant.phone, '+44 7700 900999');
  assert.ok(mine.audit.some(a => /Tenant updated their name, phone number and contact preferences/.test(a.text)));
  assert.equal((await t.put(path, { name: 'Jordan Ellis-Shaw', phone: '+44 7700 900999', channel: 'text', format: 'large print' })).data.result.changed.length, 0, 'saving unchanged details records nothing');
  // Only the tenant, only their own tenancy.
  const other = D.db.all('SELECT id FROM tenancies').map(x => x.id).find(id => id !== tid);
  assert.equal((await t.put(`/api/tenancies/${other}/tenant/details`, { name: 'Someone Else' })).status, 404);
  assert.equal((await o.put(path, { name: 'Landlord Edit' })).status, 404);
  await t.put(path, { name: 'Jordan Ellis', phone: '07700 900123', channel: 'email', format: 'standard' });
});

/* ---------------- navigation ---------------- */
test('navigation: #dashboard, #rent-account, #marketplace and #settings; old tenant links (#account, #pay, #homes, #applications) still land', () => {
  for (const v of ['dashboard', 'rent-account', 'marketplace', 'settings', 'homes', 'applications', 'checks']) assert.equal(tenantPage(v), v);
  assert.equal(tenantPage('account'), 'rent-account', 'the old Rent account link');
  for (const v of ['portfolio', 'tenancy', 'guide', undefined, '']) assert.equal(tenantPage(v), 'dashboard', `a landlord page (${v}) opens the Dashboard`);
  assert.equal(returnPage('verify-return'), 'checks'); assert.equal(returnPage('deposit-return'), 'checks'); assert.equal(returnPage('pay-cancelled'), 'checks');
  assert.equal(returnPage('home?dd=done'), 'rent-account'); assert.equal(returnPage('dashboard'), null);
  // The app recognises every tenant page in the address bar, keeps #pay opening the payment form on the Dashboard,
  // and the navigation has exactly the four tenant items (Marketplace, 30 Dec 2026: shown once the tenant has moved in).
  const app = readFileSync(new URL('../web/App.jsx', import.meta.url), 'utf8'), nav = readFileSync(new URL('../web/nav.jsx', import.meta.url), 'utf8');
  // Help (Contact RentWatch, 31 Dec 2026) is recognised too; it sits in the Account group for both roles.
  assert.match(app, /const NAV = \[\.\.\.PAGES, \.\.\.TENANT_PAGES, \['applications'\], \['homes'\], \['checks'\], \['account'\], \['help'\]\];/);
  assert.match(app, /v === 'pay'\) \{[^\n]*sessionStorage\.setItem\('rw_pay', '1'\)[^\n]*view: 'dashboard'/);
  assert.match(nav, /TENANT_PAGES = \[\['dashboard', 'Dashboard', [^\]]+\], \['rent-account', 'Rent account', [^\]]+\], \['marketplace', 'Marketplace', [^\]]+\], \['settings', 'Settings', [^\]]+\]\];/);
  assert.match(nav, /k !== 'marketplace' \|\| showMarket\(S\.tenancy\)/);
  assert.ok(TENANT_VIEWS.every(v => tenantPage(v) === v));
});

test('the invitation link still opens Join your rent account', async () => {
  const app = readFileSync(new URL('../web/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /invite=\(\[A-Za-z0-9-\]\{4,24\}\)/); assert.match(app, /const joining = !!S && pendingInvite\(\)/);
});

test('deposit protection: the tenant sees whether it is recorded, the reference and when the information was given, nothing private (30 Dec 2026)', async () => {
  const c = await env.client().tenant();
  const t = (await c.get('/api/state')).data.tenancy;
  assert.ok(t.deposit > 0);
  assert.deepEqual(Object.keys(t.depositProtection).sort(), ['infoGiven', 'recorded', 'ref']);
  assert.equal(typeof t.depositProtection.recorded, 'boolean');
  assert.equal(JSON.stringify(t).includes('verifier'), false, 'who checked it stays with the landlord');
});
