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
  process.env.COMPANY_RESTRICTED_DIR = mkdtempSync(join(tmpdir(), 'restricted-'));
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
  assert.throws(() => X.addTask(base({ by: undefined })), /--by/);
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
  assert.throws(() => X.updateTask(t.id, { by: 'cto', expectVersion: 2, status: 'Completed', evidence: 'url' }), /needs Founder approval|waiting on the Founder's decision/);
  assert.throws(() => X.decideApproval(a.id, { by: 'ceo', decision: 'approved', expectVersion: 1 }), /Founder's decision/);
  assert.throws(() => X.updateTask(t.id, { by: 'cto', expectVersion: 2, status: 'Under Review' }), /waiting on the Founder's decision/);
  assert.equal(X.updateTask(t.id, { by: 'cto', expectVersion: 2, evidence: 'review.md' }).status, 'Awaiting Founder Approval');
  X.decideApproval(a.id, { by: 'founder', decision: 'approved', expectVersion: 1, note: 'Go' });
  const t2 = X.tasks().find(x => x.id === t.id);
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
  const r = spawnSync(process.execPath, [CLI, 'task', 'add', '--by', 'ceo', '--title', 'x', '--owner', 'cfo', '--deliverable', 'd', '--criteria', 'c', '--due', '2027-01-20', '--priority', 'P7'], { env, encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Refused: Priority must be one of/);
  const ok = spawnSync(process.execPath, [CLI, 'dashboard'], { env, encoding: 'utf8' });
  assert.equal(ok.status, 0);
  assert.ok(existsSync(join(process.env.COMPANY_DIR, 'company-dashboard.md')));
});

/* ---------- expansion: HR, legal, customer support ---------- */
const tk = o => X.addTicket({ as: 'support', customerRef: 'CUST-FICTIONAL-1', channel: 'email', category: 'billing', description: 'FICTIONAL: charged twice', impact: 'Paid twice for one month', priority: 'P1', ...o });

test('tickets: only Support records them; statuses and priorities are enforced; P0 escalation is logged', () => {
  assert.throws(() => tk({ as: 'cmo' }), /Only Customer Support/);
  assert.throws(() => tk({ category: 'misc' }), /Category must be/);
  const t = tk();
  assert.equal(t.id, 'TK-0001'); assert.equal(t.status, 'New');
  assert.equal(t.ackDue, '2027-01-10T10:00:00.000Z'); // P1: one hour from receipt
  assert.throws(() => X.updateTicket(t.id, { as: 'support', expectVersion: 1, status: 'Resolved' }), /ticket resolve/);
  assert.throws(() => X.updateTicket(t.id, { as: 'support', expectVersion: 1, status: 'Closed' }), /Never close an unresolved/);
  tk({ priority: 'P0', category: 'incident', description: 'FICTIONAL outage' });
  assert.match(readFileSync(join(process.env.COMPANY_DIR, 'operations/activity-log.md'), 'utf8'), /P0 ticket TK-0002: escalate immediately/);
});

test('ticket access: other departments are denied and the attempt is logged; escalation grants access to that ticket only', () => {
  const t = tk(); const t2 = tk({ customerRef: 'CUST-FICTIONAL-2' });
  assert.throws(() => X.showTicket(t.id, { as: 'cfo', reason: 'curious' }), /Access denied/);
  const r = X.escalateTicket(t.id, { as: 'support', to: 'cfo', summary: 'Possible duplicate subscription charge', expectVersion: 1 });
  assert.equal(r.ticket.status, 'Escalated'); assert.equal(r.task.owner, 'cfo'); assert.doesNotMatch(r.task.title, /CUST-FICTIONAL/);
  assert.equal(X.showTicket(t.id, { as: 'cfo', reason: 'investigate charge' }).id, t.id);
  assert.throws(() => X.showTicket(t2.id, { as: 'cfo', reason: 'x' }), /Access denied/);
  const alog = readFileSync(join(process.env.COMPANY_RESTRICTED_DIR, 'access-log.md'), 'utf8');
  assert.match(alog, /cfo \| read \| TK-0001 \| DENIED/); assert.match(alog, /cfo \| read \| TK-0001 \| allowed/);
  assert.match(readFileSync(join(process.env.COMPANY_DIR, 'operations/activity-log.md'), 'utf8'), /Access denied: Chief Financial Officer/);
  assert.doesNotMatch(readFileSync(join(process.env.COMPANY_DIR, 'operations/activity-log.md'), 'utf8'), /charged twice/); // no customer details in shared files
});

test('engineering escalation needs every defect field', () => {
  const t = tk({ category: 'defect' });
  assert.throws(() => X.escalateTicket(t.id, { as: 'support', to: 'cto', summary: 'Export fails', expectVersion: 1 }), /Missing: --expected/);
  const r = X.escalateTicket(t.id, { as: 'support', to: 'cto', summary: 'Export fails', expectVersion: 1, expected: 'PDF downloads', actual: 'Error 500', steps: '1. Open account 2. Export', environment: 'Chrome 131, Windows', frequency: 'Every time', workarounds: 'None found' });
  assert.equal(r.task.owner, 'cto');
  X.ticketFinding(t.id, { as: 'cto', text: 'Reproduced; fix in progress', rootCause: 'Null date' });
  assert.equal(X.showTicket(t.id, { as: 'support', reason: 'consolidate' }).status, 'Awaiting Internal Review');
});

test('refunds: Support recommends, only the Founder approves, and a refund cannot be recorded as issued without approval', () => {
  const t = tk({ category: 'refund' });
  assert.throws(() => X.recommendRefund(t.id, { as: 'cmo', amount: '£15', reason: 'x' }), /recommends refunds/);
  const { approval } = X.recommendRefund(t.id, { as: 'support', amount: '£15', reason: 'FICTIONAL duplicate charge' });
  assert.equal(approval.level, 'founder');
  const tDecline = tk({ category: 'refund', customerRef: 'CUST-FICTIONAL-9' });
  const d = X.recommendRefund(tDecline.id, { as: 'support', amount: '£75', reason: 'Outside policy', recommend: 'decline' });
  assert.match(d.approval.title, /recommends declining/);
  assert.equal(X.ticketStats().refundsPending, 2); // both refund decisions are counted
  assert.throws(() => X.resolveTicket(t.id, { as: 'support', expectVersion: 2, resolution: 'Refunded', evidence: 'x', refundIssued: true }), /refund decision pending/);
  assert.throws(() => X.decideApproval(approval.id, { by: 'support', decision: 'approved', expectVersion: 1 }), /Founder's decision/);
  X.decideApproval(approval.id, { by: 'founder', decision: 'rejected', expectVersion: 1, note: 'Outside policy' });
  assert.throws(() => X.resolveTicket(t.id, { as: 'support', expectVersion: 2, resolution: 'Refunded', evidence: 'x', refundIssued: true }), /can't be recorded as issued/);
  assert.throws(() => X.resolveTicket(t.id, { as: 'support', expectVersion: 2, resolution: 'Explained the policy' }), /without evidence/);
  assert.equal(X.resolveTicket(t.id, { as: 'support', expectVersion: 2, resolution: 'Explained the policy; no refund', evidence: 'draft reply file' }).status, 'Resolved');
});

test('privacy requests get the one-month statutory deadline and route to Legal', () => {
  const t = tk({ category: 'privacy', description: 'FICTIONAL erasure request', priority: 'P2' });
  assert.equal(t.legalDeadline, '2027-02-10');
  const t2 = tk({ category: 'usability' });
  assert.deepEqual(X.updateTicket(t2.id, { as: 'support', expectVersion: 1, related: t.id }).related, [t.id]);
  assert.throws(() => X.updateTicket(t2.id, { as: 'support', expectVersion: 2, related: 'TK-0099' }), /doesn't exist/);
  X.escalateTicket(t2.id, { as: 'support', to: 'cpo', summary: 'Findability', expectVersion: 2 });
  assert.equal(X.showTicket(t.id, { as: 'cpo', reason: 'related ticket' }).id, t.id); // linked ticket shared on escalation
  assert.equal(X.ROUTES.privacy, 'clo');
});

test('restricted HR records: CHRO and Founder only; grants by the owner; stats are aggregate', () => {
  assert.throws(() => X.addRecord({ as: 'cmo', domain: 'hr', type: 'candidate', subjectRef: 'CAND-1', summary: 'x' }), /Access denied/);
  const r = X.addRecord({ as: 'chro', domain: 'hr', type: 'candidate', subjectRef: 'CAND-FICTIONAL-1', summary: 'FICTIONAL candidate, salary expectation £60k' });
  for (const who of ['ceo', 'cto', 'cmo', 'clo']) assert.throws(() => X.showRecord(r.id, { as: who, reason: 'look' }), /Access denied/);
  assert.throws(() => X.listRecords({ as: 'cto', domain: 'hr', reason: 'look' }), /Access denied/);
  assert.throws(() => X.grantRecord(r.id, { as: 'ceo', to: 'ceo', reason: 'want it' }), /Only the Chief Human Resources Officer or the Founder/);
  X.grantRecord(r.id, { as: 'chro', to: 'clo', reason: 'Review the draft employment contract' });
  assert.equal(X.showRecord(r.id, { as: 'clo', reason: 'contract review' }).id, r.id);
  assert.deepEqual(X.recordStats('hr'), { 'hr/candidate/Open': 1 });
  assert.doesNotMatch(X.dashboard().md, /60k|CAND-FICTIONAL/);
});

test('legal risks: severity enforced, critical escalated, only the Founder accepts; contracts only signed by the Founder', () => {
  const base2 = { by: 'clo', title: 'FICTIONAL risk', jurisdiction: 'England and Wales', legislation: 'UK GDPR Art. 17', likelihood: 3, impact: 5, mitigation: 'm', owner: 'cto', review: '2027-02-01', evidence: 'e' };
  assert.throws(() => X.addLegalRisk({ ...base2, severity: 'Severe' }), /Severity/);
  const r = X.addLegalRisk({ ...base2, severity: 'Critical' });
  assert.match(readFileSync(join(process.env.COMPANY_DIR, 'operations/activity-log.md'), 'utf8'), /ESCALATION: critical legal risk LR-0001/);
  assert.equal(X.dashboard().legalHealth, 'RED');
  assert.throws(() => X.updateLegalRisk(r.id, { by: 'ceo', expectVersion: 1, status: 'Accepted' }), /Only the Founder accepts/);
  assert.throws(() => X.addContract({ by: 'clo', title: 'FICTIONAL employment contract', counterparty: 'Candidate', type: 'employment', status: 'Active' }), /Only the Founder makes one Active/);
  assert.throws(() => X.addContract({ by: 'clo', title: 'FICTIONAL employment contract', counterparty: 'RR-0001', type: 'employment', value: '£55,000', status: 'Under review' }), /no pay in the shared contract register/);
  const c = X.addContract({ by: 'clo', title: 'FICTIONAL employment contract', counterparty: 'FICTIONAL candidate', type: 'employment', status: 'Under review' });
  assert.throws(() => X.setContract(c.id, { by: 'ceo', status: 'Active', expectVersion: 1 }), /Only the Founder signs/);
  assert.throws(() => X.setContract(c.id, { by: 'clo', value: '£55,000', expectVersion: 1 }), /no pay/);
  const c2 = X.setContract(c.id, { by: 'clo', counterparty: 'RR-0001', expectVersion: 1 });
  assert.doesNotMatch(JSON.stringify(c2.history), /FICTIONAL candidate/); // names on employment contracts never kept in history
});

test('dashboard shows the HR, legal and support sections with GREY where nothing is recorded', () => {
  const md = X.dashboard().md;
  for (const h of ['## Human resources', '## Legal and compliance', '## Customer support']) assert.ok(md.includes(h), h);
  assert.match(md, /Active AI agents \| 9 \|/);
  assert.match(md, /Human employees \| ⚪ GREY not recorded/);
  assert.match(md, /Total tickets \| ⚪ GREY no tickets recorded/);
  assert.match(md, /Customer satisfaction \(CSAT, 1 to 5\) \| ⚪ GREY no ratings/);
});
