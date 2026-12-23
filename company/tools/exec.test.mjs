// Tests for the executive registers. Run: npm run test:company (or node --test company/tools/exec.test.mjs)
// All data here is FICTIONAL test data in a temporary folder.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

process.env.TODAY = '2027-01-10';
const CLI = fileURLToPath(new URL('./exec.mjs', import.meta.url));
let X;
beforeEach(async () => {
  process.env.COMPANY_DIR = mkdtempSync(join(tmpdir(), 'company-'));
  X = await import(`./exec.mjs?${Math.random()}`); // fresh module so ROOT follows COMPANY_DIR
});
const base = o => ({ title: 'FICTIONAL task', owner: 'cfo', deliverable: 'memo.md', criteria: 'memo exists', due: '2027-01-20', by: 'ceo', ...o });

test('creates a task with every required field and renders the register', () => {
  const t = X.addTask(base({ support: 'cpo,cmo', priority: 'P1', approval: 'founder', project: 'fictional-project' }));
  assert.equal(t.id, 'T-0001');
  for (const k of ['id', 'title', 'description', 'owner', 'support', 'priority', 'status', 'created', 'due', 'depends', 'deliverable', 'criteria', 'approval', 'evidence']) assert.ok(k in t, k);
  assert.deepEqual(t.support, ['cpo', 'cmo']);
  const md = readFileSync(join(process.env.COMPANY_DIR, 'operations/tasks/task-register.md'), 'utf8');
  assert.match(md, /T-0001 \| FICTIONAL task \| cfo \| cpo, cmo \| P1 \| Assigned/);
  assert.match(readFileSync(join(process.env.COMPANY_DIR, 'operations/activity-log.md'), 'utf8'), /Task T-0001 created/);
});

test('rejects invalid status, priority, agent, missing fields and unknown dependencies', () => {
  assert.throws(() => X.addTask(base({ priority: 'P9' })), /Priority/);
  assert.throws(() => X.addTask(base({ owner: 'cso' })), /Unknown owner/);
  assert.throws(() => X.addTask(base({ criteria: '' })), /criteria/);
  assert.throws(() => X.addTask(base({ due: undefined })), /due/);
  assert.throws(() => X.addTask(base({ depends: 'T-0099' })), /Dependency/);
  const t = X.addTask(base());
  assert.throws(() => X.updateTask(t.id, { by: 'cfo', expectVersion: 1, status: 'Done' }), /Status must be/);
});

test('refuses completion without evidence, then accepts it with evidence', () => {
  const t = X.addTask(base());
  assert.throws(() => X.updateTask(t.id, { by: 'cfo', expectVersion: 1, status: 'Completed' }), /without evidence/);
  const done = X.updateTask(t.id, { by: 'cfo', expectVersion: 1, status: 'Completed', evidence: 'finance/reports/memo.md' });
  assert.equal(done.status, 'Completed');
  assert.deepEqual(done.evidence, ['finance/reports/memo.md']);
  assert.throws(() => X.updateTask(t.id, { by: 'cfo', expectVersion: 2, status: 'In Progress' }), /Create a new task/);
});

test('optimistic locking: a stale update is refused, so nobody silently overwrites another agent', () => {
  const t = X.addTask(base());
  assert.throws(() => X.updateTask(t.id, { by: 'cfo', status: 'In Progress' }), /expect-version 1/);
  X.updateTask(t.id, { by: 'cfo', expectVersion: 1, status: 'In Progress' });          // CFO read v1, wrote v2
  assert.throws(() => X.updateTask(t.id, { by: 'ea', expectVersion: 1, status: 'Under Review' }), /Conflict.*version 2.*cfo/); // EA still holds v1
  const t2 = X.tasks()[0];
  assert.equal(t2.status, 'In Progress');
  assert.equal(t2.history.length, 2);
  assert.deepEqual(t2.history[1].changes.status, { from: 'Assigned', to: 'In Progress' });
});

test('only the CEO or Founder sets priorities or reassigns', () => {
  const t = X.addTask(base());
  assert.throws(() => X.updateTask(t.id, { by: 'cfo', expectVersion: 1, priority: 'P0' }), /Only the CEO/);
  assert.throws(() => X.updateTask(t.id, { by: 'cmo', expectVersion: 1, owner: 'cmo' }), /Only the CEO/);
  assert.equal(X.updateTask(t.id, { by: 'ceo', expectVersion: 1, priority: 'P0' }).priority, 'P0');
});

test('blocked needs a reason and names the blocking task; unblocking clears it', () => {
  const a = X.addTask(base({ owner: 'cpo', title: 'FICTIONAL scope' }));
  const b = X.addTask(base({ title: 'FICTIONAL model', depends: a.id }));
  assert.throws(() => X.updateTask(b.id, { by: 'cfo', expectVersion: 1, status: 'Blocked' }), /why/);
  const bl = X.updateTask(b.id, { by: 'cfo', expectVersion: 1, status: 'Blocked', reason: 'Waiting for scope', blockedBy: a.id });
  assert.deepEqual(bl.blockedBy, [a.id]);
  const d = X.dashboard();
  assert.equal(d.blocked, 1);
  assert.match(d.md, /Waiting for scope · waiting on T-0001 \(cpo\)/);
  const un = X.updateTask(b.id, { by: 'cfo', expectVersion: 2, status: 'In Progress' });
  assert.equal(un.blockedReason, '');
});

test('Founder approval gate: agents cannot approve; task cannot complete until the Founder approves', () => {
  const t = X.addTask(base({ owner: 'cto', title: 'FICTIONAL production deploy', approval: 'founder' }));
  const a = X.addApproval({ title: 'Deploy to production', by: 'cto', reason: 'Release 1.0', task: t.id, cost: '£0' });
  assert.equal(X.tasks()[0].status, 'Awaiting Founder Approval');
  assert.throws(() => X.updateTask(t.id, { by: 'cto', expectVersion: 2, status: 'Completed', evidence: 'url' }), /needs Founder approval/);
  assert.throws(() => X.decideApproval(a.id, { by: 'ceo', decision: 'approved', expectVersion: 1 }), /Founder's decision/);
  X.decideApproval(a.id, { by: 'founder', decision: 'approved', expectVersion: 1, note: 'Go' });
  const t2 = X.tasks()[0];
  assert.equal(t2.status, 'In Progress');
  assert.equal(X.updateTask(t.id, { by: 'cto', expectVersion: t2.version, status: 'Completed', evidence: 'https://example.test/deploy' }).status, 'Completed');
  assert.throws(() => X.decideApproval(a.id, { by: 'founder', decision: 'rejected', expectVersion: 2 }), /already Approved/);
});

test('a rejected approval blocks its task with the reason; a gated task with no request shows on the dashboard', () => {
  const t = X.addTask(base({ owner: 'cmo', title: 'FICTIONAL ads test', approval: 'founder' }));
  const t2 = X.addTask(base({ owner: 'cpo', title: 'FICTIONAL interviews', approval: 'founder' }));
  assert.match(X.dashboard().md, /Founder approval not yet requested[\s\S]*T-0001[\s\S]*T-0002/);
  const a = X.addApproval({ title: 'Ads £300', by: 'cmo', reason: 'test', task: t.id });
  X.decideApproval(a.id, { by: 'founder', decision: 'rejected', expectVersion: 1, note: 'not yet' });
  const r = X.tasks().find(x => x.id === t.id);
  assert.equal(r.status, 'Blocked');
  assert.match(r.blockedReason, /Founder rejected A-0001: not yet/);
  const md = X.dashboard().md;
  assert.match(md, /Tasks that need a Founder approval but have no request raised \| 1 \|/);
  assert.ok(t2);
});

test('decisions: agents can only propose Founder-level decisions; superseding keeps history', () => {
  assert.throws(() => X.addDecision({ title: 'x', decision: 'y', rationale: 'z', by: 'ceo', status: 'Approved' }), /Only the Founder/);
  const d1 = X.addDecision({ title: 'FICTIONAL pricing', decision: 'Keep prices', rationale: 'Test', by: 'cfo' });
  assert.throws(() => X.setDecision(d1.id, { by: 'ceo', status: 'Approved', expectVersion: 1 }), /Only the Founder/);
  X.setDecision(d1.id, { by: 'founder', status: 'Approved', expectVersion: 1 });
  const d2 = X.addDecision({ title: 'FICTIONAL pricing v2', decision: 'Raise prices', rationale: 'Test', by: 'cfo', supersedes: d1.id });
  const md = readFileSync(join(process.env.COMPANY_DIR, 'executive/decisions/decision-log.md'), 'utf8');
  assert.match(md, new RegExp(`${d1.id} .*Superseded`));
  assert.match(md, new RegExp(`${d2.id} .*Proposed \\(supersedes ${d1.id}\\)`));
});

test('dashboard: GREY when no data; overdue tasks turn operations AMBER, P0 overdue RED; metrics need period, source and kind', () => {
  let d = X.dashboard();
  assert.equal(d.opsHealth, 'GREY');
  assert.match(d.md, /Available cash \| ⚪ GREY not recorded/);
  X.addTask(base({ due: '2027-01-05' }));
  assert.equal(X.dashboard().opsHealth, 'AMBER');
  X.addTask(base({ due: '2027-01-05', priority: 'P0' }));
  assert.equal(X.dashboard().opsHealth, 'RED');
  assert.throws(() => X.setMetric({ area: 'finance', key: 'cash', value: '1000', period: '2027-01', source: 'x', by: 'cfo' }), /kind/);
  assert.throws(() => X.setMetric({ area: 'finance', key: 'cash', value: '1000', kind: 'actual', source: 'x', by: 'cfo' }), /period/);
  X.setMetric({ area: 'finance', key: 'cash', value: '1000', unit: 'GBP', period: '2027-01', source: 'FICTIONAL bank statement', kind: 'actual', by: 'cfo' });
  d = X.dashboard();
  assert.match(d.md, /Available cash \| 1000 GBP \| actual \| 2027-01 \| FICTIONAL bank statement/);
  assert.match(d.md, /Revenue \| ⚪ GREY not recorded/);
});

test('risks are scored and sorted; dashboard shows the highest', () => {
  X.addRisk({ title: 'FICTIONAL low', owner: 'cto', likelihood: 1, impact: 2, mitigation: 'm', by: 'cto' });
  X.addRisk({ title: 'FICTIONAL critical', owner: 'cfo', likelihood: 4, impact: 5, mitigation: 'm', by: 'cfo' });
  assert.throws(() => X.addRisk({ title: 'x', owner: 'cto', likelihood: 7, impact: 2, mitigation: 'm', by: 'cto' }), /1 \(low\) to 5/);
  const d = X.dashboard();
  assert.equal(d.riskHealth, 'RED');
  assert.match(d.md, /highest score 20 \(R-0002\)/);
});

test('recall finds earlier work in the knowledge base', () => {
  X.addDecision({ title: 'FICTIONAL launch city', decision: 'Start in Leeds', rationale: 'Test', by: 'ceo' });
  const hits = X.recall('leeds');
  assert.ok(hits.some(h => h.file.endsWith('decision-log.md')));
  assert.equal(X.recall('nonexistentword').length, 0);
});

test('CLI exits with code 2 and a plain refusal on a rule breach', () => {
  const env = { ...process.env };
  const r = spawnSync(process.execPath, [CLI, 'task', 'add', '--title', 'x', '--owner', 'cfo', '--deliverable', 'd', '--criteria', 'c', '--due', '2027-01-20', '--priority', 'P7'], { env, encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Refused: Priority must be one of/);
  const ok = spawnSync(process.execPath, [CLI, 'dashboard'], { env, encoding: 'utf8' });
  assert.equal(ok.status, 0);
  assert.ok(existsSync(join(process.env.COMPANY_DIR, 'company-dashboard.md')));
});
