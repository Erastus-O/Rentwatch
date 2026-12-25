// For Developers pilot (FRD F01–F18), against the launch checklist's Gate B acceptance list, with the product
// specification's fictional fixture: £300k gap, £410k peak need, £399k downside gap, £100k operating income.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, advance } from './helpers.js';
import { DEMO_STAFF } from '../src/server/app.js';
import { now } from '../src/shared/domain.js';
import { codeAt, stepAt } from '../src/server/totp.js';

let env, D, priya, morgan;
const PDF = Buffer.from('%PDF-1.4\n% fictional evidence\n').toString('base64');
const K = 100; // pence per pound
const staff = async who => { const c = env.client(); await c.post('/api/v1/ops/signin', who); await c.post('/api/v1/ops/mfa', { code: '123456' }); return c; };
const secrets = {};
async function join(token, email, name) {
  const c = env.client();
  const r = await c.post('/api/v1/dev/invites/accept', { token, email, name, password: 'a long developer password', confirm: 'a long developer password' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  if (r.data.enrol) secrets[email] = r.data.enrol.secret.replace(/ /g, '');
  advance(31e3);
  assert.equal((await c.post('/api/v1/dev/mfa', { code: codeAt(secrets[email], stepAt(now())) })).status, 200);
  return c;
}
async function signInDev(email) {
  const c = env.client();
  await c.post('/api/v1/dev/signin', { email, password: 'a long developer password' }); advance(31e3);
  assert.equal((await c.post('/api/v1/dev/mfa', { code: codeAt(secrets[email], stepAt(now())) })).status, 200);
  return c;
}
async function applyAndApprove(email, company) {
  await D.investments.requestAccess({ name: 'Dee Rector', email, role: 'Director', company, stage: 'planning', privacy: 'developer-access-2026-12' });
  const req = D.db.get('SELECT id FROM developer_requests WHERE email = ?', email);
  const r = await priya.post(`/api/v1/ops/developer-requests/${req.id}/decide`, { decision: 'approve', note: 'Director confirmed', source: 'Companies House officer record', checkedOn: '2026-12-24' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.demoToken;
}

let admin, finance, reviewer, pid, orgA;
before(async () => {
  env = await start({ adminHost: null });
  D = env.app.deps;
  priya = await staff(DEMO_STAFF[1]); morgan = await staff(DEMO_STAFF[0]);
});
after(() => env.close());

test('F01–F03: approval needs recorded evidence; the invite is single-use, bound to the email, and expires after 48 hours', async () => {
  await D.investments.requestAccess({ name: 'Dee Rector', email: 'dee@build.example', role: 'Director', company: 'Build Co Ltd', stage: 'planning', privacy: 'developer-access-2026-12' });
  const req = D.db.get(`SELECT id FROM developer_requests WHERE email = 'dee@build.example'`);
  assert.equal((await priya.post(`/api/v1/ops/developer-requests/${req.id}/decide`, { decision: 'approve', note: 'ok' })).status, 400, 'a registry match alone cannot approve');
  const ok = await priya.post(`/api/v1/ops/developer-requests/${req.id}/decide`, { decision: 'approve', note: 'Director confirmed', source: 'Companies House', checkedOn: '2026-12-24' });
  const token = ok.data.demoToken;
  const anon = env.client();
  assert.equal((await anon.post('/api/v1/dev/invites/info', { token })).data.org, 'Build Co Ltd');
  assert.equal((await anon.post('/api/v1/dev/invites/accept', { token, email: 'someone@else.example', name: 'X', password: 'a long developer password', confirm: 'a long developer password' })).status, 400, 'email mismatch');
  admin = await join(token, 'dee@build.example', 'Dee Rector');
  const me = (await admin.get('/api/v1/dev/me')).data;
  assert.equal(me.member.role, 'admin'); assert.equal(me.member.orgName, 'Build Co Ltd');
  orgA = me.member.orgId;
  assert.equal((await env.client().post('/api/v1/dev/invites/info', { token })).status, 400, 'reuse grants nothing');
  // An expired invite grants nothing.
  const late = (await admin.post('/api/v1/dev/team/invite', { email: 'late@build.example', role: 'finance' })).data.demoToken;
  advance(49 * 3600e3);
  assert.equal((await env.client().post('/api/v1/dev/invites/info', { token: late })).status, 400);
});

test('F05: the admin invites a finance editor and a reviewer; the last admin cannot be removed; a suspended member is blocked at once', async () => {
  // A full sign-in again after the clock moved (sessions last 12 hours).
  admin = env.client();
  const s = await admin.post('/api/v1/dev/signin', { email: 'dee@build.example', password: 'a long developer password' });
  assert.equal(s.data.mfa, 'totp'); advance(31e3);
  assert.equal((await admin.post('/api/v1/dev/mfa', { code: codeAt(secrets['dee@build.example'], stepAt(now())) })).status, 200);
  finance = await join((await admin.post('/api/v1/dev/team/invite', { email: 'fin@build.example', role: 'finance' })).data.demoToken, 'fin@build.example', 'Fin Ance');
  reviewer = await join((await admin.post('/api/v1/dev/team/invite', { email: 'rev@build.example', role: 'reviewer' })).data.demoToken, 'rev@build.example', 'Rev Iewer');
  const members = (await admin.get('/api/v1/dev/team')).data.members;
  const mine = members.find(m => m.you);
  assert.equal((await admin.post(`/api/v1/dev/team/${mine.id}`, { role: 'finance' })).status, 409, 'keeps one administrator');
  assert.equal((await finance.post('/api/v1/dev/team/invite', { email: 'x@build.example', role: 'admin' })).status, 403, 'finance cannot change the team');
  const temp = await join((await admin.post('/api/v1/dev/team/invite', { email: 'temp@build.example', role: 'delivery' })).data.demoToken, 'temp@build.example', 'Temp');
  const t = (await admin.get('/api/v1/dev/team')).data.members.find(m => m.email === 'temp@build.example');
  assert.equal((await admin.post(`/api/v1/dev/team/${t.id}`, { status: 'suspended' })).status, 200);
  assert.equal((await temp.get('/api/v1/dev/projects')).status, 403, 'revocation blocks the next request');
});

test('F07, F12: a draft saves with missing fields flagged; a stale edit is refused with the sections that changed', async () => {
  const p = await admin.post('/api/v1/dev/projects', { name: 'Riverside Homes' }, { 'Idempotency-Key': 'k1' });
  assert.equal(p.status, 200); pid = p.data.id;
  assert.equal((await admin.post('/api/v1/dev/projects', { name: 'Riverside Homes' }, { 'Idempotency-Key': 'k1' })).data.id, pid, 'a repeated create returns the same project');
  assert.ok(p.data.eligibility.blockers.length > 3);
  const s1 = await admin.post(`/api/v1/dev/projects/${pid}/save`, { rev: 1, changes: { details: { name: 'Riverside Homes', site: '1 River Road, Leeds', postcode: 'LS1 1AA', legalEntity: 'Riverside Homes Ltd', tenure: 'Freehold', phase: '1' } } });
  assert.equal(s1.status, 200); assert.equal(s1.data.rev, 2);
  const stale = await finance.post(`/api/v1/dev/projects/${pid}/save`, { rev: 1, changes: { budget: { contingencyBp: 1000, costs: [], sources: [] } } });
  assert.equal(stale.status, 409); assert.deepEqual(stale.data.changedSections, ['details']);
  assert.equal((await reviewer.post(`/api/v1/dev/projects/${pid}/save`, { rev: 2, changes: { notes: 'x' } })).status, 403, 'reviewers cannot edit the source');
});

test('F08–F11: evidence by content type; costs, committed funding and scenarios reproduce the specification fixture to the penny', async () => {
  const bad = await admin.post(`/api/v1/dev/projects/${pid}/files`, { kind: 'planning', name: 'evil.pdf', data: Buffer.from('MZ not a pdf').toString('base64') });
  assert.equal(bad.status, 400);
  const up = async (kind, name, extra = {}) => (await admin.post(`/api/v1/dev/projects/${pid}/files`, { kind, name, data: PDF, ...extra })).data.id;
  const equityFile = await up('funding', 'equity-letter.pdf'), facilityFile = await up('funding', 'facility-agreement.pdf');
  const oldPlanning = await up('planning', 'decision.pdf', { expiresOn: '2026-01-01' });
  const cur = (await admin.get(`/api/v1/dev/projects/${pid}`)).data;
  const budget = {
    contingencyBp: 1000,
    costs: [
      { category: 'land', label: 'Land', net: 300000 * K, tax: 0, eligible: false, phasing: [300000 * K, 0, 0] },
      { category: 'works', label: 'Works', net: 900000 * K, tax: 0, eligible: true, phasing: [150000 * K, 450000 * K, 300000 * K] },
      { category: 'fees', label: 'Professional fees', net: 100000 * K, tax: 0, eligible: false, phasing: [50000 * K, 50000 * K, 0] },
      { category: 'finance', label: 'Finance', net: 60000 * K, tax: 0, eligible: false, phasing: [0, 60000 * K, 0] },
      { category: 'other', label: 'Other', net: 40000 * K, tax: 0, eligible: false, phasing: [0, 40000 * K, 0] },
    ],
    contingencyPhasing: [0, 0, 90000 * K],
    sources: [
      { type: 'equity', label: 'Verified equity', amount: 390000 * K, status: 'committed', evidenceFile: equityFile, draws: [390000 * K, 0, 0] },
      { type: 'debt', label: 'Development facility', amount: 800000 * K, status: 'committed', evidenceFile: facilityFile, draws: [0, 300000 * K, 500000 * K] },
      { type: 'equity', label: 'Indicative interest', amount: 100000 * K, status: 'indicative' },
    ],
  };
  const scenarios = { base: { label: 'Base', homes: 12, monthlyRent: 1000 * K, occupancyBp: 9500, operatingCosts: 36800 * K }, downside: { label: 'Downside', worksUpliftBp: 1000, homes: 12, monthlyRent: 1000 * K, occupancyBp: 9500, operatingCosts: 36800 * K } };
  const s = await finance.post(`/api/v1/dev/projects/${pid}/save`, { rev: cur.rev, changes: { budget, scenarios } });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  const base = s.data.forecast.scenarios.base, down = s.data.forecast.scenarios.downside;
  assert.equal(base.direct, 1400000 * K); assert.equal(base.contingency, 90000 * K); assert.equal(base.total, 1490000 * K);
  assert.equal(base.committed, 1190000 * K); assert.equal(base.gap, 300000 * K);
  assert.deepEqual(base.cash.periods.map(x => x.closing), [-110000 * K, -410000 * K, -300000 * K]);
  assert.equal(base.cash.peakNeed, 410000 * K); assert.equal(base.cash.peakPeriod, 2);
  assert.equal(down.total, 1589000 * K); assert.equal(down.gap, 399000 * K);
  assert.equal(base.operations.gross, 144000 * K); assert.equal(base.operations.expected, 136800 * K); assert.equal(base.operations.noi, 100000 * K);
  assert.ok(base.explain.some(t => /never add the two/.test(t)));
  // Expired planning proof blocks review until a current version replaces it; the old version is kept.
  const e = s.data.eligibility.blockers.map(b => b.field);
  assert.ok(e.includes('files.planning'));
  const replaced = (await admin.post(`/api/v1/dev/projects/${pid}/files`, { kind: 'planning', name: 'decision-2026.pdf', data: PDF, expiresOn: '2028-01-01', replaces: oldPlanning })).data;
  assert.equal(replaced.version, 2);
  const files = (await admin.get(`/api/v1/dev/files?project=${pid}`)).data;
  assert.ok(files.some(f => f.id === oldPlanning && f.status === 'superseded'), 'old version persists');
});

test('Review eligibility, then an independent review: the last editor cannot approve their own change', async () => {
  let p = (await admin.get(`/api/v1/dev/projects/${pid}`)).data;
  assert.equal((await admin.post(`/api/v1/dev/projects/${pid}/submit`)).status, 400, 'blockers listed');
  await admin.post(`/api/v1/dev/projects/${pid}/files`, { kind: 'site_control', name: 'title.pdf', data: PDF });
  p = (await admin.post(`/api/v1/dev/projects/${pid}/save`, { rev: p.rev, changes: { planning: { authority: 'Leeds City Council', reference: '26/01234/FU', decisionDate: '2026-06-01', status: 'Granted', conditions: 'None outstanding' }, team: { deliveryLead: 'Dee Rector', architect: 'A Architects', contractor: 'B Builders', otherMembers: '' } } })).data;
  assert.deepEqual(p.eligibility.blockers, []);
  assert.equal((await admin.post(`/api/v1/dev/projects/${pid}/submit`)).status, 200);
  assert.equal((await admin.post(`/api/v1/dev/projects/${pid}/review`, { decision: 'reviewed', reason: 'x' })).status, 403, 'self-review blocked');
  assert.equal((await reviewer.post(`/api/v1/dev/projects/${pid}/review`, { decision: 'reviewed', reason: 'Pack complete for review' })).status, 200);
});

test('F13–F14: dependency cycles are rejected; a blocked predecessor prevents completion; self-approval blocked; reopening flags dependants', async () => {
  let p = (await admin.get(`/api/v1/dev/projects/${pid}`)).data;
  const cyc = [{ id: 'm1', name: 'Groundworks', predecessors: ['m2'] }, { id: 'm2', name: 'Frame', predecessors: ['m1'] }];
  assert.equal((await admin.post(`/api/v1/dev/projects/${pid}/save`, { rev: p.rev, changes: { milestones: cyc } })).status, 400);
  assert.equal((await admin.post(`/api/v1/dev/projects/${pid}/save`, { rev: p.rev, changes: { milestones: [{ id: 'm1', name: 'Groundworks', start: '2027-02-01', end: '2027-01-01' }] } })).status, 400, 'end before start');
  p = (await admin.post(`/api/v1/dev/projects/${pid}/save`, { rev: p.rev, changes: { milestones: [{ id: 'm1', name: 'Groundworks', owner: 'Dee', start: '2027-01-01', end: '2027-03-01', criteria: 'Engineer sign-off' }, { id: 'm2', name: 'Frame', owner: 'Dee', predecessors: ['m1'], start: '2027-03-01', end: '2027-06-01' }] } })).data;
  const ev = (await admin.post(`/api/v1/dev/projects/${pid}/files`, { kind: 'evidence', name: 'engineer-certificate.pdf', data: PDF })).data.id;
  assert.equal((await admin.post(`/api/v1/dev/projects/${pid}/milestones/m2/evidence`, { fileId: ev })).status, 409, 'predecessor not accepted');
  assert.equal((await admin.post(`/api/v1/dev/projects/${pid}/milestones/m1/evidence`, { fileId: ev, note: 'Certificate attached' })).status, 200);
  assert.equal((await admin.post(`/api/v1/dev/projects/${pid}/milestones/m1/review`, { decision: 'accepted', reason: 'x' })).status, 403, 'no self-approval');
  assert.equal((await reviewer.post(`/api/v1/dev/projects/${pid}/milestones/m1/review`, { decision: 'accepted', reason: 'Independent certificate seen' })).status, 200);
  assert.equal((await admin.post(`/api/v1/dev/projects/${pid}/milestones/m2/evidence`, { fileId: ev })).status, 200);
  const r = await reviewer.post(`/api/v1/dev/projects/${pid}/milestones/m1/reopen`, { reason: 'Certificate withdrawn' });
  assert.equal(r.status, 200);
  assert.match(r.data.doc.milestones.find(m => m.id === 'm2').flagged, /reopened/);
  assert.equal(r.data.doc.milestones.find(m => m.id === 'm1').baseline.end, '2027-03-01', 'baseline kept');
});

test('F15–F17: a snapshot is approved by someone else, shared with a named member for a limited time, and superseded by a material change', async () => {
  const k = (await admin.post(`/api/v1/dev/projects/${pid}/packs`)).data.id;
  const view = (await admin.get(`/api/v1/dev/packs/${k}`)).data;
  assert.equal(view.payload.notes, undefined, 'internal notes omitted');
  assert.equal((await admin.post(`/api/v1/dev/packs/${k}/review`, { decision: 'approved', note: 'x' })).status, 403);
  assert.equal((await reviewer.post(`/api/v1/dev/packs/${k}/review`, { decision: 'approved', note: 'Reproduced the figures' })).status, 200);
  const finId = (await admin.get('/api/v1/dev/team')).data.members.find(m => m.email === 'fin@build.example').userId;
  assert.equal((await finance.get(`/api/v1/dev/packs/${k}/export`)).status, 403, 'no grant yet');
  const g = await admin.post(`/api/v1/dev/packs/${k}/grants`, { userId: finId, action: 'export', days: 1 });
  assert.equal(g.status, 200);
  const exp = await finance.get(`/api/v1/dev/packs/${k}/export`);
  assert.equal(exp.status, 200); assert.match(exp.data, /Fin Ance · Build Co Ltd · revision/);
  assert.ok(D.db.get(`SELECT id FROM dev_audit WHERE action = 'pack.export' AND entity = ?`, k), 'exports are logged');
  // A material change supersedes the snapshot and revokes its sharing: the old link fails.
  const p = (await admin.get(`/api/v1/dev/projects/${pid}`)).data;
  await admin.post(`/api/v1/dev/projects/${pid}/save`, { rev: p.rev, changes: { dates: { start: '2027-01-01', completion: '2028-09-01' } } });
  const after = await finance.get(`/api/v1/dev/packs/${k}/export`);
  assert.equal(after.status, 409); assert.match(after.data.error, /superseded/);
  assert.equal((await admin.get(`/api/v1/dev/projects/${pid}`)).data.status, 'draft', 'needs fresh review');
});

test('F18: checkout is pending until confirmed; a repeated confirmation changes nothing; after expiry edits stop but reads continue', async () => {
  const c = await admin.post('/api/v1/dev/billing/checkout');
  assert.equal(c.data.pending, true);
  assert.equal((await admin.get('/api/v1/dev/me')).data.entitlement.state, 'pending');
  assert.equal((await admin.post('/api/v1/dev/billing/demo-confirm')).data.status, 'active');
  assert.equal((await admin.post('/api/v1/dev/billing/demo-confirm')).data.duplicate, true);
  advance(70 * 864e5); // past the trial and the paid month
  admin = await signInDev('dee@build.example');
  assert.equal((await admin.post('/api/v1/dev/projects', { name: 'Another' })).status, 402);
  assert.equal((await admin.get(`/api/v1/dev/projects/${pid}`)).status, 200, 'reads continue');
  // Landlord and tenant services are untouched by developer billing.
  assert.equal((await (await env.client().tenant()).get('/api/state')).status, 200);
});

test('Access test: a member of A cannot see anything of B; F06: operations suspend an organisation and grant temporary support access with a second approval', async () => {
  priya = await staff(DEMO_STAFF[1]); morgan = await staff(DEMO_STAFF[0]);
  const tokenB = await applyAndApprove('bee@other.example', 'Other Homes Ltd');
  const b = await join(tokenB, 'bee@other.example', 'Bee');
  await b.post('/api/v1/dev/billing/demo-confirm');
  const pb = (await b.post('/api/v1/dev/projects', { name: 'Secret scheme' })).data.id;
  assert.equal((await admin.get(`/api/v1/dev/projects/${pb}`)).status, 404, 'no B metadata');
  assert.equal((await admin.post('/api/v1/dev/context', { orgId: D.db.get('SELECT org_id FROM dev_projects WHERE id = ?', pb).org_id })).status, 404, 'no switch without membership');
  const orgB = D.db.get('SELECT org_id FROM dev_projects WHERE id = ?', pb).org_id;
  const req = await priya.post(`/api/v1/ops/dev-orgs/${orgB}/support`, { projectId: pb, reason: 'Customer asked for help with the forecast', hours: 4 });
  assert.equal(req.status, 200);
  assert.equal((await priya.get(`/api/v1/ops/dev-projects/${pb}`)).status, 403, 'not until approved');
  assert.equal((await priya.post(`/api/v1/ops/actions/${req.data.id}/decide`, { decision: 'approved' })).status, 403, 'not your own request');
  assert.equal((await morgan.post(`/api/v1/ops/actions/${req.data.id}/decide`, { decision: 'approved' })).status, 200, 'a manager approves');
  const v = await priya.get(`/api/v1/ops/dev-projects/${pb}`);
  assert.equal(v.status, 200); assert.equal(v.data.name, 'Secret scheme');
  // Suspension blocks developer access only; the member's next request is refused.
  assert.equal((await priya.post(`/api/v1/ops/dev-orgs/${orgB}/status`, { status: 'suspended', reason: 'Verification concern' })).status, 200);
  assert.equal((await b.get('/api/v1/dev/projects')).status, 403);
  assert.ok((await b.get('/api/v1/dev/me')).data.suspended);
});

test('forgotten password: one-hour single-use link, authenticator code, signs out everywhere, at most three an hour', async () => {
  const token = await applyAndApprove('rita@reset.example', 'Reset Homes Ltd');
  const c = await join(token, 'rita@reset.example', 'Rita Reset');
  const anon = env.client();
  const none = await anon.post('/api/v1/dev/reset/request', { email: 'nobody@reset.example' });
  assert.equal(none.status, 200); assert.equal(none.data.demoToken, undefined);
  const link = (await anon.post('/api/v1/dev/reset/request', { email: 'Rita@reset.example' })).data.demoToken;
  assert.ok(link);
  assert.equal(D.db.get(`SELECT recipient FROM outbox WHERE kind = 'devReset' ORDER BY created_at DESC LIMIT 1`).recipient, 'rita@reset.example');
  assert.deepEqual((await anon.post('/api/v1/dev/reset/info', { token: link })).data, { needsCode: true });
  const body = { token: link, password: 'a brand new developer password', confirm: 'a brand new developer password' };
  assert.equal((await anon.post('/api/v1/dev/reset', { ...body, code: '000000' })).status, 401);
  advance(31e3);
  assert.equal((await anon.post('/api/v1/dev/reset', { ...body, code: codeAt(secrets['rita@reset.example'], stepAt(now())) })).status, 200);
  assert.equal((await c.get('/api/v1/dev/me')).status, 401);
  assert.equal((await anon.post('/api/v1/dev/reset/info', { token: link })).status, 400);
  assert.equal((await anon.post('/api/v1/dev/signin', { email: 'rita@reset.example', password: 'a long developer password' })).status, 401);
  assert.equal((await anon.post('/api/v1/dev/signin', { email: 'rita@reset.example', password: 'a brand new developer password' })).data.mfa, 'totp');
  // Rate limit: the first request above plus two more, then no further links this hour.
  const t2 = (await anon.post('/api/v1/dev/reset/request', { email: 'rita@reset.example' })).data.demoToken;
  const t3 = (await anon.post('/api/v1/dev/reset/request', { email: 'rita@reset.example' })).data.demoToken;
  assert.ok(t2 && t3);
  assert.equal((await anon.post('/api/v1/dev/reset/request', { email: 'rita@reset.example' })).data.demoToken, undefined);
  advance(61 * 60e3);
  assert.equal((await anon.post('/api/v1/dev/reset/info', { token: t3 })).status, 400); // expired
});
