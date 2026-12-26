// Lettings release batch 2 (Founder decision 26 Dec 2026): 'applications' mode, viewings and applications only.
// Mode resolution, route exposure in each mode, the applications journey end to end on a NON-demo server, privacy
// between parties (LR-0007, CLO DPIA M1), protected-criteria refusal, the declared-answers landlord view (M9, M10),
// retention (M5) and that nothing money-related is reachable. Every person, address and amount is FICTIONAL.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server/app.js';
import { start, client, NOON, setClock } from './helpers.js';
import { DEMO } from '../src/server/seed.js';
import { makeSealer } from '../src/server/mailer.js';
import { codeAt, stepAt } from '../src/server/totp.js';
import { lettingsMode, mountLettings, APPLICATION_ROUTES } from '../src/server/lettings.js';
import { heldArea, heldBack } from '../src/shared/release.js';
import * as R from '../src/shared/lettings.js';
import { applicant as demoApplicant, liveListing, WAIVER } from './lettings-helpers.js';

const SEAL = 'fictional-seal-secret';
const sealer = makeSealer(SEAL);
const sent = [];
const mailer = { mode: 'live', send: async m => { sent.push(m); return { status: 'sent', providerId: 'test-' + sent.length }; } };
const mailTo = (to, re) => { for (let i = sent.length - 1; i >= 0; i--) if (sent[i].to === to && re.test(sent[i].text)) return sent[i].text.match(re)[1]; return null; };

// Every route the full (demo) module registers, for exposure tests.
const FULL_ROUTES = (() => {
  const out = [];
  const rec = (method, path) => out.push(`${method} ${path}`);
  mountLettings({ route: rec, sroute: rec, L: {}, ops: {}, demo: true, sendNow: () => {}, mode: 'full' });
  return out;
})();
const MONEY = /reservation|checkout|deadline|credit-consent|resolutions|refund|payee|bank-transfer|statement|transfer|retention|checks|advice|tenancies|webhooks|sandbox|sweep|condition|property/;

test('mode resolution: demo is full, real deployments need RW_LETTINGS=applications and no hold-back', () => {
  assert.equal(lettingsMode({ demo: true, setting: '', holdBack: '' }), 'full');
  assert.equal(lettingsMode({ demo: true, setting: 'applications', holdBack: '' }), 'full', 'the demo stays full');
  assert.equal(lettingsMode({ demo: true, setting: 'off', holdBack: '' }), 'off');
  assert.equal(lettingsMode({ demo: false, setting: '', holdBack: '' }), 'off', 'off by default outside demo');
  assert.equal(lettingsMode({ demo: false, setting: 'full', holdBack: '' }), 'off', 'full is never allowed outside demo');
  assert.equal(lettingsMode({ demo: false, setting: 'applications', holdBack: '' }), 'applications');
  assert.equal(lettingsMode({ demo: false, setting: ' Applications ', holdBack: '' }), 'applications');
  assert.equal(lettingsMode({ demo: false, setting: 'applications', holdBack: 'developers,investors,lettings' }), 'off', 'held back on production');
  for (const [k, v] of Object.entries(R.LIVE)) assert.equal(v, false, k);
});

test('release area lettings covers the Lettings APIs only, not website viewings', () => {
  const held = heldBack('developers,investors,lettings');
  for (const p of ['/api/lettings/state', '/api/lettings/signup', '/api/v1/ops/lettings', '/api/v1/ops/lettings/challenges/x/review']) assert.equal(heldArea(p, held), 'lettings', p);
  for (const p of ['/api/public/homes', '/api/public/homes/x/bookings', '/app', '/api/v1/ops/me', '/api/lettingsx']) assert.equal(heldArea(p, held), null, p);
});

test('createApp reads RW_LETTINGS and RW_HOLD_BACK; held back or full outside demo builds nothing', () => {
  const saved = { s: process.env.RW_LETTINGS, h: process.env.RW_HOLD_BACK };
  try {
    process.env.RW_LETTINGS = 'applications'; process.env.RW_HOLD_BACK = 'developers,investors';
    const a = createApp({ demo: false, database: {}, dbFile: ':memory:', webhookSecret: 'x' });
    assert.equal(a.deps.lettings.mode, 'applications');
    assert.equal(a.deps.db.all(`SELECT name FROM sqlite_master WHERE name = 'lettings_sandbox'`).length, 0, 'no sandbox table in applications mode');
    assert.ok(!a.deps.ops.switches().some(s => s.key.startsWith('lettings')), 'no AI switch');
    a.deps.db.close();
    process.env.RW_HOLD_BACK = 'developers,investors,lettings';
    const b = createApp({ demo: false, database: {}, dbFile: ':memory:', webhookSecret: 'x' });
    assert.equal(b.deps.lettings, null, 'held back: off');
    b.deps.db.close();
    const c = createApp({ demo: false, lettings: 'applications', database: {}, dbFile: ':memory:', webhookSecret: 'x' });
    assert.equal(c.deps.lettings, null, 'a code option cannot override the hold-back');
    c.deps.db.close();
    process.env.RW_HOLD_BACK = ''; process.env.RW_LETTINGS = 'full';
    const d = createApp({ demo: false, database: {}, dbFile: ':memory:', webhookSecret: 'x' });
    assert.equal(d.deps.lettings, null, 'full outside demo: off');
    d.deps.db.close();
    const e = createApp({ demo: false, lettings: 'full', database: {}, dbFile: ':memory:', webhookSecret: 'x' });
    assert.equal(e.deps.lettings, null);
    e.deps.db.close();
  } finally {
    if (saved.s === undefined) delete process.env.RW_LETTINGS; else process.env.RW_LETTINGS = saved.s;
    if (saved.h === undefined) delete process.env.RW_HOLD_BACK; else process.env.RW_HOLD_BACK = saved.h;
  }
});

test('prohibited terms catch benefits by name, children, health and origin words (CLO M7)', () => {
  for (const t of ['Universal Credit', 'not on UC', 'housing benefit', 'LHA rate', 'gets PIP', 'ESA', 'no kids', 'two children', 'wheelchair user', 'No DSS', 'receives benefits', 'mental health', 'foreign applicants'])
    assert.ok(R.PROHIBITED_TERMS.test(`Declined because of ${t} here.`), t);
  for (const t of ['The home was offered to another applicant who can move in sooner.', 'Information requested about the move-in date was not provided.'])
    assert.ok(!R.PROHIBITED_TERMS.test(t), t);
});

/* ---------- a non-demo server in 'applications' mode ---------- */
let env, owner, staffA, staffB;
async function totpSignIn(c, table, email, password, path) {
  const r = await c.post(path.signin, { email, password });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const row = env.app.deps.db.get(`SELECT totp_pending, totp_secret FROM ${table} WHERE email = ?`, email);
  const code = codeAt(sealer.open(row.totp_secret || row.totp_pending), stepAt(NOON));
  const m = await c.post(path.mfa, { ...(r.data.pending ? { pending: r.data.pending } : {}), code });
  assert.equal(m.status, 200, JSON.stringify(m.data));
  return c;
}
async function staffMember(name, roles) {
  const email = `${name.toLowerCase()}@staff.rentwatch.test`;
  await env.app.deps.ops.addStaff({ name, email, password: 'correct horse battery', roles });
  return totpSignIn(client(env.base), 'staff', email, 'correct horse battery', { signin: '/api/v1/ops/signin', mfa: '/api/v1/ops/mfa' });
}
let n = 0;
async function renter(name, email = `renter${++n}@example.com`) {
  const c = client(env.base);
  const s = await c.post('/api/lettings/signup', { name, email, password: 'fictional-pass-2026', terms: true, privacy: true });
  assert.equal(s.status, 200); assert.equal(s.data.demo, undefined, 'no demo token outside demo mode');
  const token = mailTo(email, /verify=([\w-]+)/);
  assert.ok(token, 'verification email sent');
  assert.equal((await c.post('/api/auth/verify', { token })).status, 200);
  assert.equal((await c.post('/api/auth/signin', { email, password: 'fictional-pass-2026' })).status, 200);
  c.email = email; c.name = name;
  return c;
}
const state = async c => (await c.get('/api/lettings/state')).data;
const appOf = async (c, id) => (await state(c)).applications.find(a => a.id === id);
const SECTION_VALUES = name => ({
  personal: { legalName: name, currentAddress: '1 Fictional Street, Leeds', addressSince: '2024-01-01', phone: '07700 900000' },
  identity: { idRoute: 'share_code', shareCodeGiven: true },
  income: { sources: [{ kind: 'benefits', amount: 123456, period: 'monthly', basis: 'gross' }] },
  history: { hasPriorTenancy: 'yes', referee: 'Former landlord (FICTIONAL)' },
  declarations: { truthful: true, sharingNotice: true },
});
async function fill(c, a) {
  for (const k of Object.keys(a.me.sections)) {
    const r = await c.post(`/api/lettings/participants/${a.me.participantId}/sections/${k}`, { values: SECTION_VALUES(c.name)[k], submit: true, rev: a.me.sections[k].rev });
    assert.equal(r.status, 200, `${k}: ${JSON.stringify(r.data)}`);
  }
}
async function invite(lead, appId, role, person) {
  const r = await lead.post(`/api/lettings/applications/${appId}/participants`, { role, name: person.name, email: person.email });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.demo, undefined);
  await env.app.deps.outbox.process();
  const token = mailTo(person.email, /lettings-invite=([\w-]+)/);
  assert.equal((await person.post('/api/lettings/invites/claim', { token })).status, 200);
}
const decide = (o, a, body) => o.post(`/api/lettings/applications/${a.id}/decisions`, body, { 'If-Match': `"${a.rev}"`, 'Idempotency-Key': 'k' + Math.random() });

before(async () => {
  process.env.RW_LETTINGS = 'applications'; delete process.env.RW_HOLD_BACK;
  env = await start({ demo: false, mailer, sealSecret: SEAL, dispatchDelayMs: 0 });
  assert.equal(env.app.deps.lettings.mode, 'applications');
  owner = await totpSignIn(client(env.base), 'users', DEMO.owner.email, DEMO.owner.password, { signin: '/api/auth/signin', mfa: '/api/auth/mfa' });
  staffA = await staffMember('Reviewer', ['reviewer']);
  staffB = await staffMember('Compliance', ['compliance']);
});
after(() => env.close());

test('applications mode registers only the batch-2 routes; every money, check, signature, AI and tenancy route is 404', async () => {
  assert.ok(FULL_ROUTES.length > APPLICATION_ROUTES.length + 20);
  for (const r of APPLICATION_ROUTES) assert.ok(FULL_ROUTES.includes(r), r);
  const lead = await renter('Exposure Fictional');
  for (const r of FULL_ROUTES) {
    const [method, path] = r.split(' ');
    const url = path.replace(/:\w+/g, 'x');
    if (APPLICATION_ROUTES.includes(r)) {
      // Registered: a signed-out request reaches the route and is refused for its own reason, never 404.
      const res = await client(env.base).req(method, url, method === 'GET' ? undefined : {});
      assert.notEqual(res.status, 404, r);
    } else for (const c of [client(env.base), lead, owner]) {
      const res = await c.req(method, url, method === 'GET' ? undefined : {});
      assert.equal(res.status, 404, `${r} must be unreachable`);
    }
    if (!APPLICATION_ROUTES.includes(r)) assert.match(r, MONEY, `${r} is out of scope for batch 2`);
  }
  const ses = await (await client(env.base).get('/api/session')).data;
  assert.equal(ses.lettingsMode, 'applications'); assert.equal(ses.demo, false);
});

test('the applications journey end to end: apply, invite, sections, submit, request info, approve; nothing money-related', async () => {
  const hp = await liveListing(owner);
  const info = await (await renter('Viewer Fictional')).get(`/api/lettings/listings/${hp.id}`);
  assert.equal(info.data.holdingPence, 0, 'no holding amount shown (CLO M12)');
  const lead = await renter('Lead Fictional'), joint = await renter('Joint Fictional'), guar = await renter('Guarantor Fictional'), occ = await renter('Occupier Fictional');
  const ap = await lead.post('/api/lettings/applications', { listingId: hp.id, waiver: WAIVER, householdAdults: 3 });
  assert.equal(ap.status, 200, JSON.stringify(ap.data));
  const id = ap.data.id;
  let a = await appOf(lead, id);
  assert.equal(a.status, 'assessment_in_progress', 'no reservation step: straight to completing the application');
  assert.equal(a.reservation, null);
  assert.ok(!sent.some(m => /\(test mode\)/i.test(m.subject || '')), 'no test-mode subjects outside the demo');
  await invite(lead, id, 'joint', joint); await invite(lead, id, 'guarantor', guar); await invite(lead, id, 'adult_occupier', occ);
  const inviteMail = sent.find(m => m.to === joint.email && /lettings-invite=/.test(m.text));
  assert.match(inviteMail.text, /Lead gave us your name and email address/, 'invitation footer says where the details came from (CLO Part C)');
  // Stale section revision is refused (revision guard).
  a = await appOf(lead, id);
  assert.equal((await lead.post(`/api/lettings/participants/${a.me.participantId}/sections/personal`, { values: { legalName: 'X' }, rev: 7 })).status, 412);
  for (const c of [lead, joint, guar, occ]) await fill(c, await appOf(c, id));
  a = await appOf(lead, id);
  assert.equal(a.me.sections.declarations.values.noticeVersion, R.APPLICATION_NOTICE_VERSION, 'the short notice version is recorded');
  assert.equal((await joint.post(`/api/lettings/applications/${id}/submit`, { rev: a.rev })).status, 403, 'only the lead submits');
  assert.equal((await lead.post(`/api/lettings/applications/${id}/submit`, { rev: a.rev })).status, 200);
  a = await appOf(lead, id);
  assert.equal(a.status, 'reviewing'); assert.equal(a.me.checks.length, 0, 'no checks in this mode');
  // AT03: each person sees only names, roles and progress of the others, never their answers.
  const jView = await appOf(joint, id);
  assert.ok(!JSON.stringify(jView.people).includes('123456'), 'no other person’s income');
  assert.ok(!JSON.stringify(jView.people).includes('legalName'));
  // Landlord: declared answers, labelled, amounts without the income type, no verdict.
  let ll = (await state(owner)).applications.find(x => x.id === id);
  assert.equal(ll.report, null); assert.deepEqual(ll.checks, []); assert.equal(ll.reservation, null); assert.equal(ll.tenancy, null);
  const leadP = ll.people.find(p => p.role === 'lead');
  assert.equal(leadP.declared.label, 'Declared by the applicant, not checked by RentWatch');
  assert.equal(leadP.declared.income[0].amountPence, 123456);
  assert.ok(!JSON.stringify(ll).includes('benefits'), 'income type hidden from the landlord (F3 pending)');
  assert.ok(!/affordability|MET|BELOW_THRESHOLD/.test(JSON.stringify(leadP)), 'no pass or fail verdict');
  assert.equal(leadP.email, null, 'account email only after approval');
  // Decisions: reasons must match, explanation required, protected criteria refused.
  assert.equal((await decide(owner, ll, { outcome: 'APPROVE', reasonCodes: ['EVIDENCE_REQUESTED'], explanation: 'Everything is complete and reviewed.' })).status, 422, 'reasons must match');
  assert.equal((await decide(owner, ll, { outcome: 'DECLINE', reasonCodes: ['ADVERTISED_TERMS_NOT_MET'], explanation: 'We do not let to people on Universal Credit.', consideredAlternatives: 'None considered here.' })).status, 422, 'protected-criteria refusal');
  assert.equal((await decide(owner, ll, { outcome: 'DECLINE', reasonCodes: ['ADVERTISED_TERMS_NOT_MET'], explanation: 'The move-in date does not fit the advertised date.' })).status, 422, 'alternatives needed to decline');
  assert.equal((await owner.post(`/api/lettings/applications/${id}/decisions`, { outcome: 'APPROVE', reasonCodes: ['APPLICATION_COMPLETE'], explanation: 'Everything is complete and reviewed.', rev: ll.rev - 1 }, { 'Idempotency-Key': 'stale-1' })).status, 412, 'stale revision');
  const ri = await decide(owner, ll, { outcome: 'REQUEST_INFO', reasonCodes: ['EVIDENCE_REQUESTED'], explanation: 'Please confirm the move-in date you would like.' });
  assert.equal(ri.status, 200, JSON.stringify(ri.data));
  a = await appOf(lead, id); assert.equal(a.status, 'info_required');
  const r2 = await lead.post(`/api/lettings/participants/${a.me.participantId}/sections/personal`, { values: { intendedStart: '2027-02-01' }, submit: true, rev: a.me.sections.personal.rev });
  assert.equal(r2.status, 200, JSON.stringify(r2.data));
  a = await appOf(lead, id);
  assert.equal((await lead.post(`/api/lettings/applications/${id}/submit`, { rev: a.rev })).status, 200);
  ll = (await state(owner)).applications.find(x => x.id === id);
  assert.equal(ll.status, 'reviewing');
  const ok = await decide(owner, ll, { outcome: 'APPROVE', reasonCodes: ['APPLICATION_COMPLETE'], explanation: 'Your application is complete. I will contact you about the next steps.' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.nextSteps, 'outside_rentwatch'); assert.equal(ok.data.draftTenancy, undefined);
  ll = (await state(owner)).applications.find(x => x.id === id);
  assert.equal(ll.status, 'approved'); assert.equal(ll.people.find(p => p.role === 'lead').email, lead.email, 'contact after approval');
  a = await appOf(lead, id);
  assert.equal(a.status, 'approved'); assert.equal(a.tenancy, null);
  assert.ok(a.events.some(e => e.kind === 'next_steps'), 'the lead is told the next steps happen outside RentWatch');
  await env.app.deps.outbox.process();
  assert.ok(sent.some(m => m.to === lead.email && /approved your application/.test(m.text) && /None of these happen in RentWatch/.test(m.text)));
  // LR-0007 / M1: guarantor and adult occupier never get decision events; joint does.
  for (const c of [guar, occ]) {
    const v = await appOf(c, id);
    assert.deepEqual(v.decisions, []);
    assert.ok(!v.events.some(e => R.PARTY_ONLY_EVENT_KINDS.includes(e.kind)), 'no decision, challenge or next-step events');
    assert.ok(!JSON.stringify(v).includes('I will contact you'), 'the landlord’s explanation is not visible');
  }
  assert.ok((await appOf(joint, id)).events.some(e => e.kind === 'decision'));
  // Nothing money-related, no checks, reports or tenancies were written.
  const db = env.app.deps.db;
  for (const t of ['lettings_reservations', 'lettings_attempts', 'lettings_receipts', 'lettings_journal', 'lettings_refunds', 'lettings_refund_payees', 'lettings_obligations', 'lettings_checks', 'lettings_reports', 'lettings_ai', 'lettings_tenancy_links', 'lettings_envelopes'])
    assert.equal(db.get(`SELECT COUNT(*) AS n FROM ${t}`).n, 0, t);
});

test('decline, challenge and independent review; staff see aggregates only', async () => {
  const hp = await liveListing(owner);
  const lead = await renter('Challenger Fictional');
  const { data: { id } } = await lead.post('/api/lettings/applications', { listingId: hp.id, waiver: WAIVER });
  await fill(lead, await appOf(lead, id));
  assert.equal((await lead.post(`/api/lettings/applications/${id}/submit`, { rev: (await appOf(lead, id)).rev })).status, 200);
  const ll = (await state(owner)).applications.find(x => x.id === id);
  const d = await decide(owner, ll, { outcome: 'DECLINE', reasonCodes: ['HOME_OFFERED_TO_ANOTHER_APPLICANT'], explanation: 'The home has been offered to another applicant.', consideredAlternatives: 'Asked whether a later date would suit.' });
  assert.equal(d.status, 200, JSON.stringify(d.data));
  const a = await appOf(lead, id);
  assert.equal(a.status, 'declined');
  const ch = await lead.post(`/api/lettings/applications/${id}/challenges`, { decisionId: a.decisions[0].id, text: 'I was told the home was still available after this decision.' });
  assert.equal(ch.status, 200, JSON.stringify(ch.data));
  const ov = await staffA.get('/api/v1/ops/lettings');
  assert.equal(ov.status, 200, JSON.stringify(ov.data));
  assert.equal(ov.data.mode, 'applications');
  for (const k of ['deadlines', 'resolutions', 'payments', 'payees', 'transfers', 'journalBalanced', 'ai', 'checks']) assert.equal(ov.data[k], undefined, k);
  assert.ok(!JSON.stringify(ov.data.funnel).includes('Fictional'), 'aggregates only');
  assert.equal(ov.data.funnel.applications, '<10', 'small groups suppressed');
  assert.equal(ov.data.retention.approved, false);
  const c = ov.data.challenges.find(x => x.applicationId === id);
  const rv = await staffB.post(`/api/v1/ops/lettings/challenges/${c.id}/review`, { outcome: 'upheld', note: 'The landlord should look again at this application.' });
  assert.equal(rv.status, 200, JSON.stringify(rv.data));
  assert.equal((await appOf(lead, id)).status, 'reviewing', 'upheld: back to the landlord');
  assert.equal((await staffA.post('/api/v1/ops/lettings/sweep', {})).status, 404);
});

test('retention: nothing happens until approved; forced, it minimises old unsuccessful applications and logs no personal data', async () => {
  const L = env.app.deps.lettings, db = env.app.deps.db;
  assert.match(L.retentionSweep().skipped, /not approved/);
  const hp = await liveListing(owner);
  const lead = await renter('Retention Fictional'), held = await renter('Held Fictional');
  const mk = async c => { const { data: { id } } = await c.post('/api/lettings/applications', { listingId: hp.id, waiver: WAIVER }); return id; };
  const gone = await mk(lead), kept = await mk(held);
  await lead.post(`/api/lettings/applications/${gone}/participants`, { role: 'guarantor', name: 'Never Joined', email: 'never.joined@example.com' });
  await lead.post(`/api/lettings/applications/${gone}/withdraw`, { confirm: true });
  await fill(held, await appOf(held, kept));
  await held.post(`/api/lettings/applications/${kept}/submit`, { rev: (await appOf(held, kept)).rev });
  const ll = (await state(owner)).applications.find(x => x.id === kept);
  await decide(owner, ll, { outcome: 'DECLINE', reasonCodes: ['HOME_OFFERED_TO_ANOTHER_APPLICANT'], explanation: 'The home has been offered to another applicant.', consideredAlternatives: 'Offered to keep the details for the next home.' });
  const dec = (await appOf(held, kept)).decisions[0];
  await held.post(`/api/lettings/applications/${kept}/challenges`, { decisionId: dec.id, text: 'I would like an independent review of this decision.' });
  setClock(NOON + 200 * 864e5); // about 6.5 months later
  try {
    const out = L.retentionSweep({ force: true });
    assert.ok(out.unsuccessful >= 1); assert.ok(out.held >= 1, 'held while a challenge is open');
    const r = db.get('SELECT * FROM lettings_applications WHERE id = ?', gone);
    assert.equal(r.lead_user_id, 'deleted'); assert.equal(JSON.parse(r.doc).minimised, true);
    assert.equal(db.get('SELECT COUNT(*) AS n FROM lettings_participants WHERE application_id = ?', gone).n, 0, 'answers and invitations deleted');
    assert.equal(db.get('SELECT COUNT(*) AS n FROM lettings_events WHERE application_id = ?', gone).n, 0);
    assert.ok(db.get('SELECT COUNT(*) AS n FROM lettings_participants WHERE application_id = ?', kept).n > 0, 'the challenged application is kept');
    const log = db.all('SELECT * FROM lettings_retention_log');
    assert.ok(log.length > 0);
    assert.ok(!JSON.stringify(log).match(/Fictional|example\.com|app_/), 'the log holds no personal data or ids');
  } finally { setClock(NOON); }
});

test('LR-0007 in the demo (full mode): decision and condition events are hidden from guarantors and adult occupiers', async () => {
  const demo = await start();
  try {
    const o = await demo.client().owner(), hp = await liveListing(o);
    const lead = await demoApplicant(demo, { name: 'Lead Demo' }), g = await demoApplicant(demo, { name: 'Guarantor Demo' });
    const { data: { id } } = await lead.post('/api/lettings/applications', { listingId: hp.id, waiver: WAIVER });
    const inv = await lead.post(`/api/lettings/applications/${id}/participants`, { role: 'guarantor', name: 'Guarantor Demo', email: g.email });
    await g.post('/api/lettings/invites/claim', { token: inv.data.demo.token });
    const db = demo.app.deps.db;
    for (const [kind, text] of [['decision', 'Decision: Decline. The joint applicant earns too little (FICTIONAL).'], ['decision', 'Condition met: guarantor income confirmed (FICTIONAL).'], ['challenge', 'The decision was challenged.']])
      db.run(`INSERT INTO lettings_events (id, application_id, org_id, at, actor, kind, text, vis) VALUES (?,?,?,?,?,?,?, 'shared')`, 'evt' + Math.random(), id, null, NOON, 'Landlord', kind, text);
    const gv = (await g.get('/api/lettings/state')).data.applications.find(a => a.id === id);
    assert.ok(!gv.events.some(e => ['decision', 'challenge'].includes(e.kind)));
    assert.ok(!JSON.stringify(gv).includes('earns too little'));
    const lv = (await lead.get('/api/lettings/state')).data.applications.find(a => a.id === id);
    assert.equal(lv.events.filter(e => e.kind === 'decision').length, 2, 'the lead still sees them');
  } finally { await demo.close(); }
});
