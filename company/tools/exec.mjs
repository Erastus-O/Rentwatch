#!/usr/bin/env node
// Executive operating system: the registers behind the AI leadership team.
//
// Tasks, approvals, decisions, risks and metrics live as JSON (the source of truth) next to a Markdown view that is
// regenerated on every change. Every change is validated, versioned and logged, so no agent can silently overwrite
// another's work:
//   - each record has a version; an update must name the version it read (--expect-version) or it is refused;
//   - every change keeps a history entry (who, when, what changed);
//   - writes take a lock file and are atomic (temp file + rename);
//   - every change is appended to operations/activity-log.md.
// Rules from the operating model are enforced here, not left to good behaviour:
//   - status and priority must be one of the defined values;
//   - a task can't be Completed without completion evidence;
//   - a task that needs Founder approval can't be Completed until that approval is approved;
//   - a Blocked task needs a reason;
//   - dashboard metrics come only from recorded figures, each with its period, source and kind; anything missing is GREY.
//
// Usage: node company/tools/exec.mjs <command> [options]   (run with no command for help)
// The company folder defaults to the folder above this script; set COMPANY_DIR to use another (tests do).
// Set TODAY=YYYY-MM-DD to fix "today" (tests do).
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, openSync, closeSync, unlinkSync, appendFileSync, readdirSync, statSync, chmodSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.COMPANY_DIR || join(HERE, '..');
const TODAY = () => process.env.TODAY || new Date().toISOString().slice(0, 10);
const NOW = () => (process.env.TODAY ? `${process.env.TODAY}T09:00:00Z` : new Date().toISOString());

export const AGENTS = ['founder', 'ceo', 'ea', 'cpo', 'cto', 'cfo', 'cmo', 'chro', 'clo', 'support'];
export const AGENT_NAMES = { founder: 'Founder and Chairman', ceo: 'Chief Executive Officer', ea: 'Executive Assistant', cpo: 'Chief Product Officer', cto: 'Chief Technology Officer', cfo: 'Chief Financial Officer', cmo: 'Chief Marketing Officer', chro: 'Chief Human Resources Officer', clo: 'Chief Legal Officer', support: 'Head of Customer Support' };
export const HANDLES = { '@CEO': 'ceo', '@EA': 'executive-assistant', '@CPO': 'cpo', '@CTO': 'cto', '@CFO': 'cfo', '@CMO': 'cmo', '@HR': 'chro', '@LEGAL': 'clo', '@SUPPORT': 'customer-support' };
export const STATUSES = ['Backlog', 'Assigned', 'In Progress', 'Blocked', 'Under Review', 'Awaiting Founder Approval', 'Completed', 'Cancelled'];
export const PRIORITIES = ['P0', 'P1', 'P2', 'P3'];
export const APPROVAL_LEVELS = ['none', 'ceo', 'founder'];
export const DECISION_STATUSES = ['Proposed', 'Approved', 'Rejected', 'Superseded'];
export const METRIC_KINDS = ['actual', 'forecast', 'estimate', 'assumption', 'benchmark'];

const FILES = {
  task: { json: 'operations/tasks/tasks.json', md: 'operations/tasks/task-register.md', prefix: 'T' },
  approval: { json: 'operations/approvals/approvals.json', md: 'operations/approvals/approval-register.md', prefix: 'A' },
  decision: { json: 'executive/decisions/decisions.json', md: 'executive/decisions/decision-log.md', prefix: 'D' },
  risk: { json: 'shared-knowledge/risks.json', md: 'shared-knowledge/risk-register.md', prefix: 'R' },
  metric: { json: 'operations/reports/metrics.json', md: 'operations/reports/metrics.md', prefix: 'M' },
  legalrisk: { json: 'legal/risk-register/legal-risks.json', md: 'legal/risk-register/legal-risk-register.md', prefix: 'LR' },
  contract: { json: 'legal/contracts/contracts.json', md: 'legal/contracts/contract-register.md', prefix: 'C' },
};

export class ExecError extends Error {}
const fail = msg => { throw new ExecError(msg); };

/* ---------- storage ---------- */
const path = rel => join(ROOT, rel);
function load(kind) {
  const p = path(FILES[kind].json);
  if (!existsSync(p)) return { next: 1, items: [] };
  return JSON.parse(readFileSync(p, 'utf8'));
}
function withLock(fn) {
  const lock = path('operations/.lock');
  mkdirSync(dirname(lock), { recursive: true });
  let fd;
  for (let i = 0; i < 50 && fd === undefined; i++) {
    try { fd = openSync(lock, 'wx'); } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      // A lock older than 30 seconds was left by a crashed run: take it over.
      try { if (Date.now() - statSync(lock).mtimeMs > 30e3) unlinkSync(lock); } catch { /* gone already */ }
      const until = Date.now() + 100; while (Date.now() < until) { /* wait */ }
    }
  }
  if (fd === undefined) fail('Another agent is writing to the registers. Try again in a moment.');
  try { return fn(); } finally { closeSync(fd); try { unlinkSync(lock); } catch { /* ignore */ } }
}
function save(kind, db) {
  const p = path(FILES[kind].json);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p + '.tmp', JSON.stringify(db, null, 2) + '\n');
  renameSync(p + '.tmp', p);
  writeFileSync(path(FILES[kind].md), RENDER[kind](db.items));
}
function log(by, text) {
  const p = path('operations/activity-log.md');
  mkdirSync(dirname(p), { recursive: true });
  if (!existsSync(p)) writeFileSync(p, '# Activity log\n\nAppend-only record of every change to the company registers. Written by `company/tools/exec.mjs`; do not edit by hand.\n\n| When (UTC) | By | Change |\n|---|---|---|\n');
  appendFileSync(p, `| ${NOW().slice(0, 16).replace('T', ' ')} | ${by} | ${String(text).replace(/\|/g, '/').replace(/\n/g, ' ')} |\n`);
}
const id = (kind, n) => `${FILES[kind].prefix}-${String(n).padStart(4, '0')}`;
const agent = (v, what = 'agent') => { const a = String(v || '').toLowerCase(); if (!AGENTS.includes(a)) fail(`Unknown ${what} "${v}". Use one of: ${AGENTS.join(', ')}.`); return a; };
const isoDate = (v, what) => { if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) fail(`${what} must be a date like 2027-01-31.`); return v || null; };
const need = (v, what) => { if (v === undefined || v === null || String(v).trim() === '' || v === true) fail(`${what} is required.`); return String(v).trim(); };
const list = v => (v ? String(v).split(',').map(s => s.trim()).filter(Boolean) : []);

// Optimistic concurrency: an update must say which version it read.
function checkVersion(rec, expect) {
  if (expect === undefined) fail(`${rec.id} is at version ${rec.version}. Read it first, then pass --expect-version ${rec.version} so a newer change by someone else isn't overwritten.`);
  if (Number(expect) !== rec.version) fail(`Conflict: ${rec.id} is now at version ${rec.version}, not ${expect}. Someone changed it since you read it (last change by ${rec.history.at(-1)?.by || 'unknown'}). Read it again and reapply your change.`);
}
function change(rec, by, fields, note, redact = []) {
  const diff = {};
  // Redacted fields (personal pay, for example) are changed but never copied into the history.
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && JSON.stringify(rec[k]) !== JSON.stringify(v)) { diff[k] = redact.includes(k) ? { from: '[redacted]', to: '[redacted]' } : { from: rec[k] ?? null, to: v }; rec[k] = v; }
  if (!Object.keys(diff).length && !note) fail('Nothing to change.');
  rec.version += 1; rec.updated = TODAY();
  rec.history.push({ version: rec.version, at: NOW(), by, changes: diff, note: note || '' });
  return diff;
}

/* ---------- tasks ---------- */
export function addTask(o) {
  return withLock(() => {
    const db = load('task');
    const by = agent(need(o.by, '--by (who is creating the task)'), 'author');
    const status = o.status || 'Assigned';
    if (!STATUSES.includes(status)) fail(`Status must be one of: ${STATUSES.join(', ')}.`);
    if (!['Backlog', 'Assigned', 'In Progress'].includes(status)) fail('A new task starts as Backlog, Assigned or In Progress.');
    const priority = (o.priority || 'P2').toUpperCase();
    if (!PRIORITIES.includes(priority)) fail(`Priority must be one of: ${PRIORITIES.join(', ')}.`);
    const approval = (o.approval || 'none').toLowerCase();
    if (!APPROVAL_LEVELS.includes(approval)) fail(`Approval must be one of: ${APPROVAL_LEVELS.join(', ')}.`);
    const deps = list(o.depends);
    for (const d of deps) if (!db.items.some(t => t.id === d)) fail(`Dependency ${d} doesn't exist.`);
    const t = {
      id: id('task', db.next), title: need(o.title, '--title'), description: o.description || '', owner: agent(need(o.owner, '--owner'), 'owner'),
      support: list(o.support).map(a => agent(a, 'supporting agent')), priority, status, created: TODAY(), due: isoDate(o.due, '--due'), review: isoDate(o.review, '--review'),
      depends: deps, deliverable: need(o.deliverable, '--deliverable'), criteria: need(o.criteria, '--criteria'), approval, approvalId: null,
      project: o.project || '', evidence: [], blockedBy: [], blockedReason: '', version: 1, updated: TODAY(), history: [{ version: 1, at: NOW(), by, changes: {}, note: 'Created' }],
    };
    if (!t.due && !t.review) fail('Give a --due date or a --review date: every task needs one.');
    db.items.push(t); db.next += 1;
    save('task', db); log(by, `Task ${t.id} created: "${t.title}" for ${t.owner} (${t.priority}).`);
    return t;
  });
}
export function updateTask(tid, o) {
  return withLock(() => {
    const db = load('task'), t = db.items.find(x => x.id === tid);
    if (!t) fail(`Task ${tid} doesn't exist.`);
    const by = agent(need(o.by, '--by'), 'author');
    checkVersion(t, o.expectVersion);
    const fields = {};
    if (o.status) {
      if (!STATUSES.includes(o.status)) fail(`Status must be one of: ${STATUSES.join(', ')}.`);
      if (['Completed', 'Cancelled'].includes(t.status)) fail(`${t.id} is ${t.status}. Create a new task instead of reopening it.`);
      // A task waiting on the Founder stays there until the Founder decides (or the CEO or Founder cancels it).
      const pend = t.approvalId && load('approval').items.find(x => x.id === t.approvalId);
      if (t.status === 'Awaiting Founder Approval' && pend?.status === 'Pending' && !(o.status === 'Cancelled' && ['ceo', 'founder'].includes(by)))
        fail(`${t.id} is waiting on the Founder's decision on ${pend.id}. Add your review with --evidence or --note; the status changes when the Founder decides.`);
      fields.status = o.status;
    }
    if (o.priority) { const p = o.priority.toUpperCase(); if (!PRIORITIES.includes(p)) fail(`Priority must be one of: ${PRIORITIES.join(', ')}.`); if (p !== t.priority && !['ceo', 'founder'].includes(by)) fail('Only the CEO or the Founder sets priorities.'); fields.priority = p; }
    if (o.owner) { if (!['ceo', 'founder', 'ea'].includes(by)) fail('Only the CEO, the Founder or the EA (recording a CEO decision) reassigns a task.'); fields.owner = agent(o.owner, 'owner'); }
    if (o.due) fields.due = isoDate(o.due, '--due');
    if (o.evidence) fields.evidence = [...t.evidence, ...list(o.evidence)];
    const next = fields.status || t.status;
    if (next === 'Blocked') {
      const reason = o.reason || t.blockedReason;
      if (!reason) fail('Say why the task is blocked (--reason).');
      fields.blockedReason = reason;
      const bl = list(o.blockedBy);
      for (const d of bl) if (!db.items.some(x => x.id === d)) fail(`Blocking task ${d} doesn't exist.`);
      if (bl.length) fields.blockedBy = bl;
    } else if (t.status === 'Blocked' && fields.status) { fields.blockedReason = ''; fields.blockedBy = []; }
    if (next === 'Completed') {
      const ev = fields.evidence || t.evidence;
      if (!ev.length) fail(`${t.id} can't be Completed without evidence of completion (--evidence: a file path, link or test result).`);
      if (t.approval === 'founder') {
        const a = t.approvalId && load('approval').items.find(x => x.id === t.approvalId);
        if (!a || a.status !== 'Approved') fail(`${t.id} needs Founder approval before it can be Completed${a ? ` (${a.id} is ${a.status})` : ''}. Raise it with "approval add --task ${t.id}".`);
      }
    }
    const diff = change(t, by, fields, o.note);
    save('task', db);
    log(by, `Task ${t.id} updated: ${Object.entries(diff).map(([k, v]) => `${k} ${fmt(v.from)} → ${fmt(v.to)}`).join('; ') || o.note}.`);
    return t;
  });
}
const fmt = v => (Array.isArray(v) ? `[${v.join(', ')}]` : v === null || v === '' ? '—' : String(v));
export function tasks(f = {}) {
  let items = load('task').items;
  if (f.status) items = items.filter(t => t.status === f.status);
  if (f.owner) items = items.filter(t => t.owner === f.owner || t.support.includes(f.owner));
  if (f.overdue) items = items.filter(isOverdue);
  if (f.open) items = items.filter(t => !['Completed', 'Cancelled'].includes(t.status));
  return items;
}
export const isOverdue = t => !['Completed', 'Cancelled'].includes(t.status) && !!t.due && t.due < TODAY();

/* ---------- approvals ---------- */
export function addApproval(o) {
  return withLock(() => {
    const db = load('approval');
    const by = agent(need(o.by, '--by'), 'requester');
    const level = (o.level || 'founder').toLowerCase();
    if (!['ceo', 'founder'].includes(level)) fail('Approval level must be ceo or founder.');
    const a = { id: id('approval', db.next), title: need(o.title, '--title'), requestedBy: by, level, reason: need(o.reason, '--reason'), cost: o.cost || '', recurring: o.recurring || '',
      alternatives: o.alternatives || '', runway: o.runway || '', task: o.task || '', status: 'Pending', decidedBy: null, decided: null, note: '', created: TODAY(), version: 1, updated: TODAY(),
      history: [{ version: 1, at: NOW(), by, changes: {}, note: 'Requested' }] };
    db.items.push(a); db.next += 1;
    if (a.task) {
      const tdb = load('task'), t = tdb.items.find(x => x.id === a.task);
      if (!t) fail(`Task ${a.task} doesn't exist.`);
      t.approvalId = a.id;
      if (level === 'founder' && !['Completed', 'Cancelled'].includes(t.status)) change(t, by, { status: 'Awaiting Founder Approval' }, `Waiting for ${a.id}`);
      save('task', tdb);
    }
    save('approval', db); log(by, `Approval ${a.id} requested from the ${level === 'founder' ? 'Founder' : 'CEO'}: "${a.title}"${a.cost ? ` (${a.cost})` : ''}.`);
    return a;
  });
}
export function decideApproval(aid, o) {
  return withLock(() => {
    const db = load('approval'), a = db.items.find(x => x.id === aid);
    if (!a) fail(`Approval ${aid} doesn't exist.`);
    const by = agent(need(o.by, '--by'), 'decider');
    if (a.level === 'founder' && by !== 'founder') fail(`${a.id} needs the Founder's decision. Agents can recommend, not approve.`);
    if (a.level === 'ceo' && !['ceo', 'founder'].includes(by)) fail(`${a.id} needs the CEO's (or Founder's) decision.`);
    if (a.status !== 'Pending') fail(`${a.id} was already ${a.status}.`);
    const map = { approved: 'Approved', rejected: 'Rejected', changes: 'Changes requested' };
    const status = map[String(o.decision || '').toLowerCase()] || fail('Decision must be approved, rejected or changes.');
    checkVersion(a, o.expectVersion);
    change(a, by, { status, decidedBy: by, decided: TODAY(), note: o.note || '' });
    if (a.task) {
      const tdb = load('task'), t = tdb.items.find(x => x.id === a.task);
      // Approved or changes requested: back to work. Rejected: Blocked with the reason, so the owner revises or cancels it.
      if (t && t.status === 'Awaiting Founder Approval') {
        const f = status === 'Rejected' ? { status: 'Blocked', blockedReason: `Founder rejected ${a.id}${o.note ? `: ${o.note}` : ''}. Revise and request again, or cancel.` } : { status: 'In Progress' };
        change(t, by, f, `${a.id} ${status.toLowerCase()}${o.note ? `: ${o.note}` : ''}`); save('task', tdb);
      }
    }
    save('approval', db); log(by, `Approval ${a.id} ${status.toLowerCase()}${o.note ? `: ${o.note}` : ''}.`);
    return a;
  });
}

/* ---------- decisions ---------- */
export function addDecision(o) {
  return withLock(() => {
    const db = load('decision');
    const by = agent(need(o.by, '--by'), 'author');
    const status = o.status || 'Proposed';
    if (!DECISION_STATUSES.includes(status)) fail(`Decision status must be one of: ${DECISION_STATUSES.join(', ')}.`);
    if (status === 'Approved' && by !== 'founder' && (o.level || 'founder') === 'founder') fail('Only the Founder approves a Founder-level decision. Record it as Proposed.');
    const d = { id: id('decision', db.next), title: need(o.title, '--title'), decision: need(o.decision, '--decision'), rationale: need(o.rationale, '--rationale'), level: o.level || 'founder',
      by, status, project: o.project || '', supersedes: o.supersedes || '', created: TODAY(), version: 1, updated: TODAY(), history: [{ version: 1, at: NOW(), by, changes: {}, note: 'Recorded' }] };
    if (d.supersedes) {
      const old = db.items.find(x => x.id === d.supersedes);
      if (!old) fail(`Decision ${d.supersedes} doesn't exist.`);
      change(old, by, { status: 'Superseded' }, `Superseded by ${d.id}`);
    }
    db.items.push(d); db.next += 1;
    save('decision', db); log(by, `Decision ${d.id} recorded (${status}): "${d.title}".`);
    return d;
  });
}
export function setDecision(did, o) {
  return withLock(() => {
    const db = load('decision'), d = db.items.find(x => x.id === did);
    if (!d) fail(`Decision ${did} doesn't exist.`);
    const by = agent(need(o.by, '--by'), 'author');
    if (!DECISION_STATUSES.includes(o.status)) fail(`Decision status must be one of: ${DECISION_STATUSES.join(', ')}.`);
    if (['Approved', 'Rejected'].includes(o.status) && d.level === 'founder' && by !== 'founder') fail('Only the Founder approves or rejects a Founder-level decision.');
    checkVersion(d, o.expectVersion);
    change(d, by, { status: o.status }, o.note);
    save('decision', db); log(by, `Decision ${d.id} is now ${o.status}.`);
    return d;
  });
}

/* ---------- risks ---------- */
export function addRisk(o) {
  return withLock(() => {
    const db = load('risk');
    const by = agent(need(o.by, '--by'), 'author');
    const L = Number(o.likelihood), I = Number(o.impact);
    if (!(L >= 1 && L <= 5 && I >= 1 && I <= 5)) fail('Likelihood and impact are 1 (low) to 5 (high).');
    const r = { id: id('risk', db.next), title: need(o.title, '--title'), owner: agent(need(o.owner, '--owner'), 'owner'), likelihood: L, impact: I, score: L * I,
      mitigation: need(o.mitigation, '--mitigation'), status: 'Open', project: o.project || '', created: TODAY(), version: 1, updated: TODAY(), history: [{ version: 1, at: NOW(), by, changes: {}, note: 'Raised' }] };
    db.items.push(r); db.next += 1;
    save('risk', db); log(by, `Risk ${r.id} raised: "${r.title}" (score ${r.score}).`);
    return r;
  });
}
export function closeRisk(rid, o) {
  return withLock(() => {
    const db = load('risk'), r = db.items.find(x => x.id === rid);
    if (!r) fail(`Risk ${rid} doesn't exist.`);
    const by = agent(need(o.by, '--by'), 'author');
    checkVersion(r, o.expectVersion);
    change(r, by, { status: o.status || 'Closed' }, o.note);
    save('risk', db); log(by, `Risk ${r.id} is now ${r.status}.`);
    return r;
  });
}

/* ---------- metrics ---------- */
export function setMetric(o) {
  return withLock(() => {
    const db = load('metric');
    const by = agent(need(o.by, '--by'), 'author');
    const kind = String(o.kind || '').toLowerCase();
    if (!METRIC_KINDS.includes(kind)) fail(`Say what kind of figure this is (--kind): ${METRIC_KINDS.join(', ')}. Never record a forecast or assumption as actual.`);
    const m = { id: id('metric', db.next), area: need(o.area, '--area'), key: need(o.key, '--key'), value: need(o.value, '--value'), unit: o.unit || '', period: need(o.period, '--period'),
      source: need(o.source, '--source'), kind, by, created: TODAY(), version: 1, updated: TODAY(), history: [{ version: 1, at: NOW(), by, changes: {}, note: 'Recorded' }] };
    db.items.push(m); db.next += 1;
    save('metric', db); log(by, `Metric ${m.area}.${m.key} = ${m.value}${m.unit} for ${m.period} (${kind}, source: ${m.source}).`);
    return m;
  });
}
// The latest figure for each area.key (by period, then by when it was recorded).
export function latestMetrics() {
  const out = {};
  for (const m of load('metric').items) { const k = `${m.area}.${m.key}`; if (!out[k] || m.period > out[k].period || (m.period === out[k].period && m.id > out[k].id)) out[k] = m; }
  return out;
}

/* ---------- knowledge recall ---------- */
// Searches the knowledge base so agents find earlier work instead of asking the Founder again.
export function recall(query, { limit = 20 } = {}) {
  const words = String(need(query, 'A search term')).toLowerCase().split(/\s+/).filter(Boolean);
  const hits = [];
  const walk = dir => {
    for (const f of readdirSync(dir)) {
      if (f.startsWith('.') || f === 'tools' || f === 'node_modules') continue;
      const p = join(dir, f), s = statSync(p);
      if (s.isDirectory()) walk(p);
      else if (/\.(md|csv)$/.test(f)) { // Markdown views carry the JSON registers' content
        // A file matches when it holds every word; its lines are ranked by how many of the words they hold.
        const text = readFileSync(p, 'utf8'), low = text.toLowerCase();
        if (!words.every(w => low.includes(w))) continue;
        text.split('\n').forEach((line, i) => {
          const l = line.toLowerCase(), score = words.filter(w => l.includes(w)).length;
          if (score) hits.push({ file: relative(ROOT, p), line: i + 1, score, text: line.trim().slice(0, 200) });
        });
      }
    }
  };
  walk(ROOT);
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

/* ---------- dashboard ---------- */
const H = { GREEN: '🟢 GREEN', AMBER: '🟠 AMBER', RED: '🔴 RED', GREY: '⚪ GREY' };
const DASH = {
  Finance: [['cash', 'Available cash'], ['revenue', 'Revenue'], ['expenses', 'Expenses'], ['net', 'Net profit or loss'], ['mrr', 'Monthly recurring revenue'], ['burn', 'Monthly burn rate'], ['runway', 'Cash runway'], ['budget_used', 'Budget utilisation'], ['commitments', 'Upcoming financial commitments']],
  Marketing: [['customers_acquired', 'Customers acquired'], ['leads', 'Leads generated'], ['conversion', 'Conversion rate'], ['spend', 'Marketing expenditure'], ['cac', 'Customer acquisition cost'], ['roi', 'Marketing return on investment']],
  Product: [['adoption', 'Product adoption'], ['feature_completion', 'Feature completion'], ['feedback', 'Customer feedback']],
  Engineering: [['defects_open', 'Outstanding defects'], ['uptime', 'Application availability'], ['deploy_success', 'Deployment success rate']],
};
export function dashboard() {
  const all = load('task').items, open = all.filter(t => !['Completed', 'Cancelled'].includes(t.status));
  const overdue = open.filter(isOverdue), blocked = open.filter(t => t.status === 'Blocked'), awaiting = load('approval').items.filter(a => a.status === 'Pending');
  const risks = load('risk').items.filter(r => r.status === 'Open').sort((a, b) => b.score - a.score);
  const decisions = load('decision').items.filter(d => d.status === 'Proposed');
  const M = latestMetrics();
  const appr = load('approval').items;
  const noRequest = open.filter(t => t.approval === 'founder' && (!t.approvalId || appr.find(a => a.id === t.approvalId)?.status === 'Rejected') && t.status !== 'Blocked');
  const waitingFounder = open.filter(t => t.status === 'Awaiting Founder Approval');
  const soon = open.filter(t => t.due && t.due >= TODAY() && t.due <= addDays(TODAY(), 14)).sort((a, b) => (a.due < b.due ? -1 : 1));
  const opsHealth = !all.length ? 'GREY' : open.some(t => ['P0'].includes(t.priority) && (isOverdue(t) || t.status === 'Blocked')) ? 'RED' : overdue.length || blocked.length ? 'AMBER' : 'GREEN';
  const riskHealth = !load('risk').items.length ? 'GREY' : risks.some(r => r.score >= 15) ? 'RED' : risks.some(r => r.score >= 9) ? 'AMBER' : 'GREEN';
  const metricRows = rows => rows.map(([k, label]) => {
    const m = Object.values(M).find(x => x.key === k);
    return m ? `| ${label} | ${m.value}${m.unit ? ' ' + m.unit : ''} | ${m.kind} | ${m.period} | ${m.source} |` : `| ${label} | ${H.GREY} not recorded | — | — | — |`;
  }).join('\n');
  const areaHealth = rows => (rows.some(([k]) => Object.values(M).some(x => x.key === k && x.kind === 'actual')) ? 'see figures' : 'GREY');
  const TS = ticketStats(), LR = load('legalrisk').items, CT = load('contract').items;
  const openLR = LR.filter(r => ['Open', 'Mitigating'].includes(r.status)), critical = openLR.filter(r => r.severity === 'Critical');
  const legalHealth = !LR.length && !CT.length ? 'GREY' : critical.length ? 'RED' : openLR.some(r => r.severity === 'High' || r.review < TODAY()) ? 'AMBER' : 'GREEN';
  const supportHealth = !TS.total ? 'GREY' : TS.critical || TS.overdue ? 'RED' : TS.open > 10 || TS.refundsPending || TS.recurring.length ? 'AMBER' : 'GREEN';
  const renewals = CT.filter(c => c.status === 'Active' && c.renewal && c.renewal <= addDays(TODAY(), 60));
  const val = (v, unit = '') => (v === null || v === undefined ? `${H.GREY} not available` : `${v}${unit}`);
  const mrow = (label, key) => { const m = Object.values(M).find(x => x.key === key); return m ? `| ${label} | ${m.value}${m.unit ? ' ' + m.unit : ''} | ${m.kind}, ${m.period}, ${m.source} |` : `| ${label} | ${H.GREY} not recorded | — |`; };
  const humans = countRec('hr', 'employee');
  const dept = owner => { const o = open.filter(t => t.owner === owner); return `${o.length} open · ${o.filter(t => t.status === 'Blocked').length} blocked · ${o.filter(isOverdue).length} overdue`; };
  const md = `---
title: Company dashboard
author: Executive Assistant (generated by company/tools/exec.mjs)
created: ${TODAY()}
last_updated: ${TODAY()}
version: generated
status: Live view (regenerate with \`node company/tools/exec.mjs dashboard\`)
---

# Company dashboard

Generated ${TODAY()} from the company registers. Figures appear only when recorded with a period, source and kind
(actual, forecast, estimate, assumption or benchmark). Anything not recorded is ${H.GREY}: never filled with invented data.

## Executive overview

| Area | Health | Basis |
|---|---|---|
| Operations | ${H[opsHealth]} | ${all.length ? `${open.length} open tasks, ${overdue.length} overdue, ${blocked.length} blocked` : 'No tasks recorded yet'} |
| Risks | ${H[riskHealth]} | ${risks.length} open risk(s)${risks[0] ? `, highest score ${risks[0].score} (${risks[0].id})` : ''} |
| Finance | ${areaHealth(DASH.Finance) === 'GREY' ? H.GREY : 'See figures'} | ${areaHealth(DASH.Finance) === 'GREY' ? 'No actual financial figures recorded' : 'Recorded figures below'} |
| Marketing | ${areaHealth(DASH.Marketing) === 'GREY' ? H.GREY : 'See figures'} | ${areaHealth(DASH.Marketing) === 'GREY' ? 'No actual marketing figures recorded' : 'Recorded figures below'} |
| Product | ${areaHealth(DASH.Product) === 'GREY' ? H.GREY : 'See figures'} | Product tasks: ${dept('cpo')} |
| Engineering | ${areaHealth(DASH.Engineering) === 'GREY' ? H.GREY : 'See figures'} | Engineering tasks: ${dept('cto')} |
| Human resources | ${H.GREY} | HR tasks: ${dept('chro')}; no workforce metrics recorded |
| Legal and compliance | ${H[legalHealth]} | ${openLR.length} open legal risk(s), ${critical.length} critical; ${CT.filter(c => c.status === 'Active').length} active contract(s) |
| Customer support | ${H[supportHealth]} | ${TS.total ? `${TS.open} open ticket(s), ${TS.overdue} past their first-reply target, ${TS.critical} critical` : 'No tickets recorded yet'} |

**Pending Founder decisions:** ${awaiting.filter(a => a.level === 'founder').length} approval(s), ${decisions.length} proposed decision(s). See \`/decisions\`.

## Strategic priorities and active projects

See \`executive/objectives/\` and \`projects/\`. Active projects with open tasks: ${[...new Set(open.map(t => t.project).filter(Boolean))].join(', ') || 'none recorded'}.

## Major risks

${risks.length ? `| ID | Risk | Owner | Score | Mitigation |\n|---|---|---|---|---|\n${risks.slice(0, 5).map(r => `| ${r.id} | ${r.title} | ${r.owner} | ${r.score} | ${r.mitigation} |`).join('\n')}` : `${H.GREY} No risks recorded.`}

## Finance

| Metric | Value | Kind | Period | Source |
|---|---|---|---|---|
${metricRows(DASH.Finance)}

## Marketing

| Metric | Value | Kind | Period | Source |
|---|---|---|---|---|
${metricRows(DASH.Marketing)}

## Product

| Metric | Value | Kind | Period | Source |
|---|---|---|---|---|
${metricRows(DASH.Product)}

## Engineering

| Metric | Value | Kind | Period | Source |
|---|---|---|---|---|
${metricRows(DASH.Engineering)}

## Human resources

Counts come from the registers; personal records stay in the restricted store (aggregates only here).

| Measure | Value | Basis |
|---|---|---|
| Active AI agents | ${AGENTS.length - 1} | Agent definitions in \`.claude/agents/\` (see the AI workforce register) |
| Human employees | ${humans ? humans : `${H.GREY} not recorded (only the Founder is known)`} | Restricted HR records of type employee |
| Open positions | ${countRec('hr', 'position') || `${H.GREY} none recorded`} | Restricted HR records of type position |
| Outstanding HR actions | ${open.filter(t => t.owner === 'chro').length} | Open tasks owned by the CHRO |
${mrow('Recruitment expenditure', 'recruitment_spend')}
${mrow('Workforce expenditure', 'workforce_cost')}
${mrow('Departmental capacity', 'capacity')}
${mrow('Employee onboarding progress', 'onboarding_completion')}
${mrow('Training completion', 'training_completion')}

## Legal and compliance

| Measure | Value | Basis |
|---|---|---|
| Active contracts | ${CT.filter(c => c.status === 'Active').length} | Contract register |
| Contract renewals in the next 60 days | ${renewals.length}${renewals.length ? ': ' + renewals.map(c => `${c.id} (${c.renewal})`).join(', ') : ''} | Contract register |
| Contracts awaiting review or signature | ${CT.filter(c => ['Draft', 'Under review', 'Awaiting Founder approval'].includes(c.status)).length} | Contract register |
| Outstanding legal reviews | ${open.filter(t => t.owner === 'clo').length} | Open tasks owned by the CLO |
| Critical legal risks | ${critical.length}${critical.length ? ': ' + critical.map(r => r.id).join(', ') : ''} | Legal risk register |
| Legal risk reviews due in 30 days | ${openLR.filter(r => r.review <= addDays(TODAY(), 30)).length} | Legal risk register |
| Compliance actions in progress | ${LR.filter(r => r.status === 'Mitigating').length} | Legal risks being mitigated |
| Outstanding disputes | ${countRec('legal', 'dispute')} | Restricted legal records (count only) |
| Open privacy requests | ${TS.privacyOpen} | Support tickets of category privacy (count only) |
| Policies requiring review | ${H.GREY} not tracked yet | Add with \`legalrisk\` or a CLO task |

## Customer support

Counts and times come from the ticket records (aggregates only). Satisfaction appears only from ratings customers gave.

| Measure | Value |
|---|---|
| Total tickets | ${TS.total || `${H.GREY} no tickets recorded`} |
| Open tickets | ${TS.open} |
| Resolved or closed | ${TS.resolved} |
| Past their first-reply target | ${TS.overdue} |
| Critical (P0) open | ${TS.critical} |
| Average first response | ${val(TS.avgResponseMin, ' minutes')} |
| Average resolution time | ${val(TS.avgResolutionMin, ' minutes')} |
| Customer satisfaction (CSAT, 1 to 5) | ${TS.csat === null ? `${H.GREY} no ratings` : `${TS.csat} from ${TS.csatCount} rating(s)`} |
| Complaints | ${TS.complaints} |
| Recurring problems (3+ tickets in a category) | ${TS.recurring.join(', ') || 'none'} |
| Refund decisions pending | ${TS.refundsPending} |
${(m => (m ? `| Customer churn | ${m.value}${m.unit ? ' ' + m.unit : ''} (${m.kind}, ${m.period}, ${m.source}) |` : `| Customer churn | ${H.GREY} not recorded |`))(Object.values(M).find(x => x.key === 'churn'))}
| Product improvement opportunities | ${open.filter(t => t.owner === 'cpo' && /^Ticket TK-/.test(t.title)).length} open task(s) from tickets |

## Operations

| Measure | Count |
|---|---|
| Active tasks | ${open.length} |
| Completed tasks | ${all.filter(t => t.status === 'Completed').length} |
| Overdue tasks | ${overdue.length} |
| Blocked tasks | ${blocked.length} |
| Outstanding approvals | ${awaiting.length} |
| Tasks waiting on a Founder approval | ${waitingFounder.length} |
| Tasks that need a Founder approval but have no request raised | ${noRequest.length} |
| Upcoming deadlines (14 days) | ${soon.length} |

${overdue.length ? `### Overdue\n\n${overdue.map(t => `- ${t.id} ${t.title} (${t.owner}, ${t.priority}, due ${t.due})`).join('\n')}\n` : ''}
${blocked.length ? `### Blocked\n\n${blocked.map(t => `- ${t.id} ${t.title} (${t.owner}): ${t.blockedReason}${t.blockedBy.length ? ` · waiting on ${t.blockedBy.map(b => `${b} (${all.find(x => x.id === b)?.owner})`).join(', ')}` : ''}`).join('\n')}\n` : ''}
${noRequest.length ? `### Founder approval not yet requested\n\n${noRequest.map(t => `- ${t.id} ${t.title} (${t.owner}): raise it with \`approval add --task ${t.id}\` before starting gated work`).join('\n')}\n` : ''}
${soon.length ? `### Upcoming deadlines\n\n${soon.map(t => `- ${t.due}: ${t.id} ${t.title} (${t.owner})`).join('\n')}\n` : ''}
### By department

| Department | Tasks |
|---|---|
${['ceo', 'ea', 'cpo', 'cto', 'cfo', 'cmo', 'chro', 'clo', 'support'].map(a => `| ${AGENT_NAMES[a]} | ${dept(a)} |`).join('\n')}
`;
  writeFileSync(path('company-dashboard.md'), md);
  return { opsHealth, riskHealth, legalHealth, supportHealth, open: open.length, overdue: overdue.length, blocked: blocked.length, approvals: awaiting.length, md };
}
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/* ---------- Markdown views ---------- */
const head = (title, note) => `---\ntitle: ${title}\nauthor: Executive Assistant (generated by company/tools/exec.mjs)\nlast_updated: ${TODAY()}\nversion: generated\nstatus: Live register\n---\n\n# ${title}\n\n${note}\n\n`;
const RENDER = {
  task: items => head('Task register', 'Source of truth: `tasks.json`. Change tasks only with `node company/tools/exec.mjs task …` so every change is versioned and logged.')
    + (items.length ? `| ID | Task | Owner | Support | Priority | Status | Due / review | Depends on | Deliverable | Approval | Evidence | v |\n|---|---|---|---|---|---|---|---|---|---|---|---|\n`
      + items.map(t => `| ${t.id} | ${t.title}${t.status === 'Blocked' ? ` (blocked: ${t.blockedReason})` : ''} | ${t.owner} | ${t.support.join(', ') || '—'} | ${t.priority} | ${t.status}${isOverdue(t) ? ' ⚠ overdue' : ''} | ${t.due || 'review ' + t.review} | ${t.depends.join(', ') || '—'} | ${t.deliverable} | ${t.approval}${t.approvalId ? ` (${t.approvalId})` : ''} | ${t.evidence.join('; ') || '—'} | ${t.version} |`).join('\n') + '\n' : '_No tasks yet._\n'),
  approval: items => head('Approval register', 'Decisions waiting for the Founder or the CEO. Agents recommend; only the named level can approve.')
    + (items.length ? `| ID | Request | Requested by | Level | Cost | Reason | Status | Decided |\n|---|---|---|---|---|---|---|---|\n` + items.map(a => `| ${a.id} | ${a.title}${a.task ? ` (${a.task})` : ''} | ${a.requestedBy} | ${a.level} | ${a.cost || '—'} | ${a.reason} | ${a.status} | ${a.decided ? `${a.decided} by ${a.decidedBy}${a.note ? ': ' + a.note : ''}` : '—'} |`).join('\n') + '\n' : '_No approval requests yet._\n'),
  decision: items => head('Decision log', 'Every strategic decision, its rationale and its status. Superseded decisions stay here for history.')
    + (items.length ? `| ID | Decision | Rationale | Level | Status | Recorded by | Date |\n|---|---|---|---|---|---|---|\n` + items.map(d => `| ${d.id} | **${d.title}**: ${d.decision} | ${d.rationale} | ${d.level} | ${d.status}${d.supersedes ? ` (supersedes ${d.supersedes})` : ''} | ${d.by} | ${d.created} |`).join('\n') + '\n' : '_No decisions yet._\n'),
  risk: items => head('Risk register', 'Score = likelihood × impact (1 to 25). 15+ is critical, 9 to 14 needs attention.')
    + (items.length ? `| ID | Risk | Owner | L | I | Score | Mitigation | Status |\n|---|---|---|---|---|---|---|---|\n` + items.map(r => `| ${r.id} | ${r.title} | ${r.owner} | ${r.likelihood} | ${r.impact} | ${r.score} | ${r.mitigation} | ${r.status} |`).join('\n') + '\n' : '_No risks yet._\n'),
  legalrisk: items => head('Legal risk register', 'Owned by the Chief Legal Officer. Severity: Critical, High, Medium, Low. A Critical risk is escalated to the CEO and the Founder immediately. Prepared by an AI legal assistant; not legal advice.')
    + (items.length ? `| ID | Risk | Jurisdiction | Law or clause | L | I | Severity | Mitigation | Owner | Review by | Status | Evidence | Solicitor review |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|\n` + items.map(r => `| ${r.id} | ${r.title} | ${r.jurisdiction} | ${r.legislation} | ${r.likelihood} | ${r.impact} | ${r.severity} | ${r.mitigation} | ${r.owner} | ${r.review}${r.review < TODAY() && ['Open', 'Mitigating'].includes(r.status) ? ' ⚠ overdue' : ''} | ${r.status} | ${r.evidence} | ${r.professionalReview} |`).join('\n') + '\n' : '_No legal risks yet._\n'),
  contract: items => head('Contract register', 'Every contract, its status and renewal dates. Only the Founder signs (Active) or terminates. Contract texts with personal data stay out of this folder.')
    + (items.length ? `| ID | Contract | Counterparty | Type | Value | Start | Renewal | Notice (days) | Owner | Status | Review |\n|---|---|---|---|---|---|---|---|---|---|---|\n` + items.map(c => `| ${c.id} | ${c.title} | ${c.counterparty} | ${c.type} | ${c.value || '—'} | ${c.start || '—'} | ${c.renewal || '—'} | ${c.noticeDays ?? '—'} | ${c.owner} | ${c.status} | ${c.review || '—'} |`).join('\n') + '\n' : '_No contracts yet._\n'),
  metric: items => head('Recorded metrics', 'Every figure with its period, source and kind. "actual" means measured company data; everything else is labelled for what it is.')
    + (items.length ? `| ID | Metric | Value | Kind | Period | Source | By |\n|---|---|---|---|---|---|---|\n` + items.map(m => `| ${m.id} | ${m.area}.${m.key} | ${m.value}${m.unit ? ' ' + m.unit : ''} | ${m.kind} | ${m.period} | ${m.source} | ${m.by} |`).join('\n') + '\n' : '_No metrics yet._\n'),
};

/* ---------- restricted store: support tickets, HR records, legal matters ---------- */
// Personal and confidential data (customers, employees, candidates, grievances, disputes, privacy requests) never goes in
// the shared company folder or git. It lives in a separate store (COMPANY_RESTRICTED_DIR; by default a folder named STORE in the home directory,
// folder 0700, files 0600) and is read only through this tool, which checks the role's access to each record and logs
// every attempt, allowed or denied. Shared reports get aggregated counts only (ticket stats, record stats).
// LIMIT (stated, not hidden): every agent runs as the same operating-system user and states its own role with --as, so
// this is a guardrail with an audit trail, not a security boundary. A project hook blocks direct file access to the
// store; real access control needs systems with their own accounts (a helpdesk, an HR system, a document vault).
// A company folder given with COMPANY_DIR (a test sandbox, for example) keeps its store next to it, so commands never need
// to name the store's path.
const STORE = '.company-restricted';
export const RDIR = () => process.env.COMPANY_RESTRICTED_DIR || (process.env.COMPANY_DIR ? join(process.env.COMPANY_DIR, '..', STORE) : join(homedir(), STORE));
const RFILES = { ticket: { file: 'tickets.json', prefix: 'TK' }, record: { file: 'records.json', prefix: 'RR' } };
export const DOMAINS = { hr: { owner: 'chro', access: ['founder', 'chro'] }, legal: { owner: 'clo', access: ['founder', 'clo'] } };
function rload(kind) { const p = join(RDIR(), RFILES[kind].file); return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : { next: 1, items: [] }; }
function rsave(kind, db) {
  mkdirSync(RDIR(), { recursive: true, mode: 0o700 });
  try { chmodSync(RDIR(), 0o700); } catch { /* not supported */ }
  const p = join(RDIR(), RFILES[kind].file);
  writeFileSync(p + '.tmp', JSON.stringify(db, null, 2) + '\n', { mode: 0o600 });
  renameSync(p + '.tmp', p);
}
const rid = (kind, n) => `${RFILES[kind].prefix}-${String(n).padStart(4, '0')}`;
// Every attempt to read or change a restricted record is logged in the restricted store; denials are also noted
// (without details) in the shared activity log, so the CEO and the Founder see them.
function rlog(as, action, target, allowed, reason) {
  mkdirSync(RDIR(), { recursive: true, mode: 0o700 });
  const p = join(RDIR(), 'access-log.md');
  if (!existsSync(p)) writeFileSync(p, '# Restricted access log\n\n| When (UTC) | Role | Action | Record | Result | Reason given |\n|---|---|---|---|---|---|\n', { mode: 0o600 });
  appendFileSync(p, `| ${NOW().slice(0, 16).replace('T', ' ')} | ${as} | ${action} | ${target} | ${allowed ? 'allowed' : 'DENIED'} | ${String(reason || '—').replace(/\|/g, '/')} |\n`);
  if (!allowed) log(as, `Access denied: ${AGENT_NAMES[as] || as} tried to ${action} restricted record ${target}. Details are in the restricted access log.`);
}
function guard(rec, as, action, reason) {
  if (!rec.access.includes(as)) { rlog(as, action, rec.id, false, reason); fail(`Access denied: ${AGENT_NAMES[as] || as} has no access to ${rec.id}. Ask its owner or the Founder to grant access for an operational need. This attempt was logged.`); }
  rlog(as, action, rec.id, true, reason);
}
const role = o => agent(need(o.as, '--as (your role)'), 'role');

// ----- support tickets -----
export const TICKET_STATUSES = ['New', 'Open', 'In Progress', 'Awaiting Customer Response', 'Awaiting Internal Review', 'Escalated', 'Resolved', 'Closed', 'Reopened'];
export const TICKET_CATEGORIES = ['account', 'sign-in', 'billing', 'payment', 'refund', 'cancellation', 'technical', 'defect', 'usability', 'feature-request', 'privacy', 'complaint', 'marketing', 'contract', 'employee-conduct', 'incident', 'general'];
// Proposed first-response targets (minutes) until the Founder confirms staffing, hours and service levels.
export const ACK_MINUTES = { P0: 15, P1: 60, P2: 240, P3: 1440 };
// Where Customer Support routes an issue it can't handle itself.
export const ROUTES = { usability: 'cpo', 'feature-request': 'cpo', defect: 'cto', technical: 'cto', incident: 'ceo', payment: 'cfo', billing: 'cfo', refund: 'cfo', marketing: 'cmo', privacy: 'clo', contract: 'clo', complaint: 'clo', 'employee-conduct': 'chro' };
const DEFECT_FIELDS = ['expected', 'actual', 'steps', 'environment', 'frequency', 'workarounds'];
const plusMinutes = (iso, m) => new Date(new Date(iso).getTime() + m * 60e3).toISOString();
const plusMonth = iso => { const d = new Date(iso); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 10); };

export function addTicket(o) {
  return withLock(() => {
    const as = role(o);
    if (!['support', 'founder'].includes(as)) fail('Only Customer Support (or the Founder) records customer tickets.');
    const priority = String(o.priority || 'P3').toUpperCase();
    if (!PRIORITIES.includes(priority)) fail(`Priority must be one of: ${PRIORITIES.join(', ')}.`);
    const category = need(o.category, '--category');
    if (!TICKET_CATEGORIES.includes(category)) fail(`Category must be one of: ${TICKET_CATEGORIES.join(', ')}.`);
    const db = rload('ticket'), received = o.received || NOW();
    const t = { id: rid('ticket', db.next), customerRef: need(o.customerRef, '--customer-ref'), channel: need(o.channel, '--channel'), received, category,
      description: need(o.description, '--description'), impact: need(o.impact, '--impact'), priority, assigned: 'support', status: 'New',
      ackDue: plusMinutes(received, ACK_MINUTES[priority]), firstResponse: null, evidence: list(o.evidence), actions: [], escalations: [],
      legalDeadline: category === 'privacy' ? plusMonth(received) : null, resolution: '', resolvedAt: null, csat: null, rootCause: '', refund: null,
      access: ['founder', 'support'], version: 1, updated: TODAY(), history: [{ version: 1, at: NOW(), by: as, changes: {}, note: 'Received' }] };
    db.items.push(t); db.next += 1; rsave('ticket', db);
    rlog(as, 'create', t.id, true, `${category}, ${priority}`);
    log(as, `Ticket ${t.id} recorded (${category}, ${priority}). Customer details are in the restricted store.`);
    if (priority === 'P0') log(as, `P0 ticket ${t.id}: escalate immediately to the CTO, the CEO and, where relevant, the CLO (workflows/incident-escalation.md).`);
    return t;
  });
}
function getTicket(id, as, action, reason) { const db = rload('ticket'), t = db.items.find(x => x.id === id); if (!t) fail(`Ticket ${id} doesn't exist.`); guard(t, as, action, reason); return { db, t }; }
export function showTicket(id, o) { return getTicket(id, role(o), 'read', need(o.reason, '--reason (why you need it)')).t; }
export function listTickets(o) {
  const as = role(o), reason = need(o.reason, '--reason (why you need it)');
  const mine = rload('ticket').items.filter(t => t.access.includes(as));
  rlog(as, 'list', `${mine.length} tickets`, true, reason);
  return mine;
}
export function updateTicket(id, o) {
  return withLock(() => {
    const as = role(o), { db, t } = getTicket(id, as, 'update', o.note || o.action || o.status);
    checkVersion(t, o.expectVersion);
    const f = {};
    if (o.status) {
      if (!TICKET_STATUSES.includes(o.status)) fail(`Ticket status must be one of: ${TICKET_STATUSES.join(', ')}.`);
      if (o.status === 'Resolved') fail('Use "ticket resolve" so the resolution and its evidence are recorded.');
      if (o.status === 'Closed' && t.status !== 'Resolved') fail(`${t.id} can only be Closed once Resolved (it is ${t.status}). Never close an unresolved issue.`);
      if (o.status === 'Reopened' && !['Resolved', 'Closed'].includes(t.status)) fail('Only a Resolved or Closed ticket can be Reopened.');
      f.status = o.status;
    }
    if (o.firstResponse) f.firstResponse = NOW();
    if (o.evidence) f.evidence = [...t.evidence, ...list(o.evidence)];
    if (o.rootCause) f.rootCause = o.rootCause;
    if (o.related) { const rel = list(o.related); const all = rload('ticket').items; for (const r of rel) if (!all.some(x => x.id === r)) fail(`Ticket ${r} doesn't exist.`); f.related = [...new Set([...(t.related || []), ...rel])]; }
    if (o.csat) { const c = Number(o.csat); if (!(c >= 1 && c <= 5)) fail('CSAT is 1 to 5, and only as the customer gave it.'); f.csat = c; }
    if (o.action) f.actions = [...t.actions, { at: NOW(), by: as, text: o.action }];
    change(t, as, f, o.note); rsave('ticket', db);
    log(as, `Ticket ${t.id} updated${f.status ? ` to ${f.status}` : ''}.`);
    return t;
  });
}
// Escalation grants the receiving department access to this ticket only, and opens a task for it in the shared register
// (the task carries the ticket ID and a summary without personal data).
export function escalateTicket(tid, o) {
  return withLock(() => {
    const as = role(o);
    if (!['support', 'founder'].includes(as)) fail('Customer Support coordinates escalations.');
    const to = agent(need(o.to, '--to'), 'department');
    const { db, t } = getTicket(tid, as, 'escalate', `to ${to}`);
    checkVersion(t, o.expectVersion);
    const summary = need(o.summary, '--summary (no personal data)');
    const details = {};
    if (to === 'cto') {
      const missing = DEFECT_FIELDS.filter(k => !o[k]);
      if (missing.length) fail(`An engineering escalation needs every field: ticket, summary, expected, actual, steps, environment (device or browser), frequency, impact, priority, redacted evidence, workarounds. Missing: ${missing.map(k => '--' + k).join(', ')}.`);
      for (const k of DEFECT_FIELDS) details[k] = o[k];
    }
    const access = t.access.includes(to) ? t.access : [...t.access, to];
    const esc = [...t.escalations, { at: NOW(), by: as, to, summary, details }];
    change(t, as, { status: 'Escalated', access, escalations: esc }, `Escalated to ${to}`);
    // tickets linked to this one (the same issue from other customers) are shared with the department too
    for (const r of t.related || []) { const rt = db.items.find(x => x.id === r); if (rt && !rt.access.includes(to)) { change(rt, as, { access: [...rt.access, to] }, `Shared with ${to} as related to ${t.id}`); rlog(as, `grant ${to}`, rt.id, true, `related to ${t.id}`); } }
    rsave('ticket', db);
    rlog(as, `grant ${to}`, t.id, true, 'escalation');
    // the department's task (no customer details)
    const tdb = load('task');
    const due = addDays(TODAY(), { P0: 0, P1: 1, P2: 3, P3: 7 }[t.priority]);
    const task = { id: id('task', tdb.next), title: `Ticket ${t.id} (${t.category}, ${t.priority}): ${summary}`, description: `Investigate and record findings with "ticket finding ${t.id}". Customer details are in the restricted store.`,
      owner: to, support: ['support'], priority: t.priority, status: 'Assigned', created: TODAY(), due, review: null, depends: [], deliverable: `Findings recorded on ${t.id}`,
      criteria: 'Root cause or decision recorded on the ticket', approval: 'none', approvalId: null, project: 'Customer support', evidence: [], blockedBy: [], blockedReason: '',
      version: 1, updated: TODAY(), history: [{ version: 1, at: NOW(), by: as, changes: {}, note: `Escalated from ${t.id}` }] };
    tdb.items.push(task); tdb.next += 1; save('task', tdb);
    log(as, `Ticket ${t.id} escalated to ${AGENT_NAMES[to]} as task ${task.id}.`);
    return { ticket: t, task };
  });
}
export function ticketFinding(tid, o) {
  return withLock(() => {
    const as = role(o), { db, t } = getTicket(tid, as, 'add finding', 'investigation');
    const text = need(o.text, '--text');
    change(t, as, { actions: [...t.actions, { at: NOW(), by: as, text: `Finding: ${text}` }], status: 'Awaiting Internal Review', ...(o.rootCause ? { rootCause: o.rootCause } : {}) }, `Finding from ${as}`);
    rsave('ticket', db);
    log(as, `Finding recorded on ticket ${t.id}; Customer Support consolidates the reply.`);
    return t;
  });
}
// Support recommends a refund; only the Founder approves it, after CFO review. The tool issues no money: it records.
export function recommendRefund(tid, o) {
  return withLock(() => {
    const as = role(o);
    if (!['support', 'cfo'].includes(as)) fail('Customer Support or the CFO recommends refunds. Nobody issues one without Founder approval.');
    const { db, t } = getTicket(tid, as, 'recommend refund', 'refund');
    const amount = need(o.amount, '--amount');
    // --recommend decline records a customer's refund request that Support recommends refusing; the Founder still decides.
    const rec = String(o.recommend || 'approve').toLowerCase();
    if (!['approve', 'decline'].includes(rec)) fail('--recommend is approve or decline.');
    const adb = load('approval');
    const a = { id: id('approval', adb.next), title: `Refund request for ${t.id}: ${amount} (${as} recommends ${rec === 'decline' ? 'declining' : 'approving'})`, requestedBy: as, level: 'founder', reason: need(o.reason, '--reason'), cost: `${amount} refund`, recurring: 'none',
      alternatives: o.alternatives || '', runway: 'CFO to review before the Founder decides', task: '', status: 'Pending', decidedBy: null, decided: null, note: '', created: TODAY(), version: 1, updated: TODAY(),
      history: [{ version: 1, at: NOW(), by: as, changes: {}, note: 'Requested' }] };
    adb.items.push(a); adb.next += 1; save('approval', adb);
    change(t, as, { refund: { amount, approvalId: a.id, recommendation: rec, issued: false } }, `Refund request raised for the Founder (${a.id}, recommend ${rec})`);
    rsave('ticket', db);
    log(as, `Refund for ticket ${t.id} recommended to the Founder as ${a.id}; CFO review first.`);
    return { ticket: t, approval: a };
  });
}
export function resolveTicket(tid, o) {
  return withLock(() => {
    const as = role(o), { db, t } = getTicket(tid, as, 'resolve', 'resolution');
    if (!['support', 'founder'].includes(as)) fail('Customer Support resolves tickets after consolidating findings.');
    checkVersion(t, o.expectVersion);
    const resolution = need(o.resolution, '--resolution');
    const evidence = [...t.evidence, ...list(o.evidence)];
    if (!list(o.evidence).length) fail(`${t.id} can't be Resolved without evidence (--evidence: the reply sent, a fix commit, a decision ID).`);
    let refund = t.refund;
    if (refund) {
      const a = load('approval').items.find(x => x.id === refund.approvalId);
      if (a?.status === 'Pending') fail(`${t.id} has a refund decision pending (${a.id}). Resolve after the Founder decides.`);
      if (o.refundIssued) {
        if (a?.status !== 'Approved') fail(`A refund can't be recorded as issued: ${refund.approvalId} is ${a?.status || 'missing'}.`);
        refund = { ...refund, issued: true };
      }
    } else if (o.refundIssued) fail('No refund was recommended or approved for this ticket.');
    change(t, as, { status: 'Resolved', resolution, resolvedAt: NOW(), evidence, refund, ...(o.rootCause ? { rootCause: o.rootCause } : {}) }, 'Resolved');
    rsave('ticket', db);
    log(as, `Ticket ${t.id} resolved.`);
    return t;
  });
}
const OPEN_T = t => !['Resolved', 'Closed'].includes(t.status);
export function ticketStats() {
  const all = rload('ticket').items, open = all.filter(OPEN_T), now = NOW();
  const mins = (a, b) => (new Date(b) - new Date(a)) / 60e3;
  const resp = all.filter(t => t.firstResponse).map(t => mins(t.received, t.firstResponse));
  const reso = all.filter(t => t.resolvedAt).map(t => mins(t.received, t.resolvedAt));
  const avg = a => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);
  const csat = all.filter(t => t.csat).map(t => t.csat);
  const byCat = {};
  for (const t of all) byCat[t.category] = (byCat[t.category] || 0) + 1;
  return { total: all.length, open: open.length, resolved: all.filter(t => !OPEN_T(t)).length, overdue: open.filter(t => !t.firstResponse && t.ackDue < now).length,
    critical: open.filter(t => t.priority === 'P0').length, complaints: all.filter(t => t.category === 'complaint').length,
    privacyOpen: open.filter(t => t.category === 'privacy').length, refundsPending: all.filter(t => t.refund && !t.refund.issued && load('approval').items.find(a => a.id === t.refund.approvalId)?.status === 'Pending').length,
    avgResponseMin: avg(resp), avgResolutionMin: avg(reso), csat: csat.length ? +(csat.reduce((a, b) => a + b, 0) / csat.length).toFixed(1) : null, csatCount: csat.length,
    recurring: Object.entries(byCat).filter(([, n]) => n >= 3).map(([c, n]) => `${c} (${n})`), byCategory: byCat };
}

// ----- HR and legal records -----
export function addRecord(o) {
  return withLock(() => {
    const as = role(o), domain = need(o.domain, '--domain');
    if (!DOMAINS[domain]) fail('Domain must be hr or legal.');
    if (!DOMAINS[domain].access.includes(as)) { rlog(as, `create ${domain} record`, '—', false, o.reason); fail(`Access denied: only ${DOMAINS[domain].access.join(' or ')} record ${domain} records. This attempt was logged.`); }
    const db = rload('record');
    const r = { id: rid('record', db.next), domain, type: need(o.type, '--type'), subjectRef: need(o.subjectRef, '--subject-ref'), summary: need(o.summary, '--summary'),
      details: o.details || '', status: o.status || 'Open', due: isoDate(o.due, '--due'), access: [...DOMAINS[domain].access], version: 1, updated: TODAY(),
      history: [{ version: 1, at: NOW(), by: as, changes: {}, note: 'Recorded' }] };
    db.items.push(r); db.next += 1; rsave('record', db);
    rlog(as, 'create', r.id, true, `${domain}/${r.type}`);
    log(as, `Restricted ${domain} record ${r.id} (${r.type}) created.`);
    return r;
  });
}
function getRecord(id, as, action, reason) { const db = rload('record'), r = db.items.find(x => x.id === id); if (!r) fail(`Record ${id} doesn't exist.`); guard(r, as, action, reason); return { db, r }; }
export function showRecord(id, o) { return getRecord(id, role(o), 'read', need(o.reason, '--reason (why you need it)')).r; }
export function listRecords(o) {
  const as = role(o), reason = need(o.reason, '--reason (why you need it)');
  const all = rload('record').items.filter(r => !o.domain || r.domain === o.domain);
  const mine = all.filter(r => r.access.includes(as));
  if (all.length && !mine.length) { rlog(as, `list ${o.domain || 'all'} records`, `${all.length} records`, false, reason); fail(`Access denied: ${AGENT_NAMES[as]} has no access to any ${o.domain || ''} records. Use "record stats" for aggregated figures. This attempt was logged.`); }
  rlog(as, 'list', `${mine.length} records`, true, reason);
  return mine;
}
export function updateRecord(id, o) {
  return withLock(() => {
    const as = role(o), { db, r } = getRecord(id, as, 'update', o.note || o.status);
    checkVersion(r, o.expectVersion);
    change(r, as, { status: o.status, details: o.details ? `${r.details}\n${TODAY()}: ${o.details}`.trim() : undefined }, o.note);
    rsave('record', db); return r;
  });
}
export function grantRecord(id, o) {
  return withLock(() => {
    const as = role(o), to = agent(need(o.to, '--to'), 'role'), reason = need(o.reason, '--reason (the operational need)');
    const db = rload('record'), r = db.items.find(x => x.id === id);
    if (!r) fail(`Record ${id} doesn't exist.`);
    if (![DOMAINS[r.domain].owner, 'founder'].includes(as)) { rlog(as, `grant ${to}`, r.id, false, reason); fail(`Only the ${AGENT_NAMES[DOMAINS[r.domain].owner]} or the Founder grants access to ${r.id}. This attempt was logged.`); }
    if (!r.access.includes(to)) change(r, as, { access: [...r.access, to] }, `Access granted to ${to}: ${reason}`);
    rsave('record', db); rlog(as, `grant ${to}`, r.id, true, reason);
    log(as, `Access to restricted record ${r.id} granted to ${AGENT_NAMES[to]} (${reason}).`);
    return r;
  });
}
export function recordStats(domain) {
  const all = rload('record').items.filter(r => !domain || r.domain === domain), out = {};
  for (const r of all) { const k = `${r.domain}/${r.type}/${r.status}`; out[k] = (out[k] || 0) + 1; }
  return out;
}
const countRec = (domain, type, open = true) => rload('record').items.filter(r => r.domain === domain && r.type === type && (!open || !['Closed', 'Resolved', 'Left', 'Filled'].includes(r.status))).length;

/* ---------- legal registers (shared: no personal data) ---------- */
export const SEVERITIES = ['Critical', 'High', 'Medium', 'Low'];
export function addLegalRisk(o) {
  return withLock(() => {
    const by = agent(need(o.by, '--by'), 'author');
    const L = Number(o.likelihood), I = Number(o.impact);
    if (!(L >= 1 && L <= 5 && I >= 1 && I <= 5)) fail('Likelihood and impact are 1 (low) to 5 (high).');
    const severity = need(o.severity, '--severity');
    if (!SEVERITIES.includes(severity)) fail(`Severity must be one of: ${SEVERITIES.join(', ')}.`);
    const db = load('legalrisk');
    const r = { id: id('legalrisk', db.next), title: need(o.title, '--title'), jurisdiction: need(o.jurisdiction, '--jurisdiction'), legislation: need(o.legislation, '--legislation (law or clause, with an official source)'),
      likelihood: L, impact: I, severity, mitigation: need(o.mitigation, '--mitigation'), owner: agent(need(o.owner, '--owner (responsible department)'), 'owner'),
      review: isoDate(need(o.review, '--review (review deadline)'), '--review'), status: 'Open', evidence: need(o.evidence, '--evidence'), professionalReview: o.professionalReview === 'no' ? 'no' : 'yes',
      created: TODAY(), version: 1, updated: TODAY(), history: [{ version: 1, at: NOW(), by, changes: {}, note: 'Raised' }] };
    db.items.push(r); db.next += 1; save('legalrisk', db);
    log(by, `Legal risk ${r.id} raised (${severity}): "${r.title}".`);
    if (severity === 'Critical') log(by, `ESCALATION: critical legal risk ${r.id} raised. The CEO and the Founder must be told immediately.`);
    return r;
  });
}
export function updateLegalRisk(lid, o) {
  return withLock(() => {
    const db = load('legalrisk'), r = db.items.find(x => x.id === lid);
    if (!r) fail(`Legal risk ${lid} doesn't exist.`);
    const by = agent(need(o.by, '--by'), 'author');
    checkVersion(r, o.expectVersion);
    if (o.status && !['Open', 'Mitigating', 'Closed', 'Accepted'].includes(o.status)) fail('Status must be Open, Mitigating, Closed or Accepted.');
    if (o.status === 'Accepted' && by !== 'founder') fail('Only the Founder accepts a legal risk.');
    if (o.severity && !SEVERITIES.includes(o.severity)) fail(`Severity must be one of: ${SEVERITIES.join(', ')}.`);
    change(r, by, { status: o.status, severity: o.severity, review: o.review ? isoDate(o.review, '--review') : undefined }, o.note);
    save('legalrisk', db); log(by, `Legal risk ${r.id} updated.`);
    return r;
  });
}
export const CONTRACT_STATUSES = ['Draft', 'Under review', 'Awaiting Founder approval', 'Active', 'Expired', 'Terminated'];
export function addContract(o) {
  return withLock(() => {
    const by = agent(need(o.by, '--by'), 'author');
    const status = o.status || 'Draft';
    if (!['Draft', 'Under review', 'Awaiting Founder approval'].includes(status)) fail('A new contract starts as Draft, Under review or Awaiting Founder approval. Only the Founder makes one Active (signing is Level 3).');
    // Employment contracts concern an identifiable person: no pay and no names in this shared register. The signed
    // contract and its terms go in the restricted store (record add --domain hr --type contract).
    if (String(o.type).toLowerCase() === 'employment' && o.value) fail('Employment contracts carry no pay in the shared contract register. Keep the draft with its pay in the restricted store (record add --domain legal --type employment-contract, then record grant --to chro), and refer to the record ID here.');
    const db = load('contract');
    const c = { id: id('contract', db.next), title: need(o.title, '--title'), counterparty: need(o.counterparty, '--counterparty'), type: need(o.type, '--type'), value: o.value || '',
      start: isoDate(o.start, '--start'), renewal: isoDate(o.renewal, '--renewal'), noticeDays: o.notice ? Number(o.notice) : null, owner: agent(o.owner || 'clo', 'owner'), status,
      review: o.review || '', created: TODAY(), version: 1, updated: TODAY(), history: [{ version: 1, at: NOW(), by, changes: {}, note: 'Recorded' }] };
    db.items.push(c); db.next += 1; save('contract', db);
    log(by, `Contract ${c.id} recorded (${status}): "${c.title}" with ${c.counterparty}.`);
    return c;
  });
}
export function setContract(cid, o) {
  return withLock(() => {
    const db = load('contract'), c = db.items.find(x => x.id === cid);
    if (!c) fail(`Contract ${cid} doesn't exist.`);
    const by = agent(need(o.by, '--by'), 'author');
    if (o.status && !CONTRACT_STATUSES.includes(o.status)) fail(`Status must be one of: ${CONTRACT_STATUSES.join(', ')}.`);
    if (['Active', 'Terminated'].includes(o.status) && by !== 'founder') fail(`Only the Founder signs or terminates a contract (${o.status}).`);
    const value = o.value === undefined ? undefined : o.value === true ? '' : String(o.value);
    if (value && c.type === 'employment') fail('Employment contracts carry no pay in the shared contract register.');
    checkVersion(c, o.expectVersion);
    change(c, by, { status: o.status, value, counterparty: o.counterparty, renewal: o.renewal ? isoDate(o.renewal, '--renewal') : undefined }, o.note, c.type === 'employment' ? ['value', 'counterparty'] : []);
    if (c.type === 'employment' && value !== undefined) for (const h of c.history) for (const k of ['value', 'counterparty']) if (h.changes?.[k]) h.changes[k] = { from: '[redacted]', to: '[redacted]' };
    save('contract', db); log(by, `Contract ${c.id} updated${o.status ? ` to ${o.status}` : ''}.`);
    return c;
  });
}

/* ---------- init ---------- */
// Writes any missing register (empty) and its Markdown view, then the dashboard.
export function init() {
  return withLock(() => {
    for (const kind of Object.keys(FILES)) if (!existsSync(path(FILES[kind].json))) save(kind, { next: 1, items: [] });
    return dashboard();
  });
}

/* ---------- command line ---------- */
function args(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) { const k = a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase()); const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true; o[k] = v; } else o._.push(a);
  }
  return o;
}
const HELP = `Executive operating system registers

  task add --by ROLE --title T --owner cfo --deliverable D --criteria C (--due 2027-01-31 | --review DATE)
           [--priority P0-P3] [--support cto,cmo] [--depends T-0001] [--approval none|ceo|founder] [--project P] [--by ea]
  task update T-0001 --by cfo --expect-version N [--status S] [--evidence E] [--reason R --blocked-by T-0002] [--due D] [--priority P] [--owner A] [--note N]
  task show T-0001 | task list [--status S] [--owner A] [--overdue] [--open]
  approval add --title T --by cfo --reason R [--level founder|ceo] [--cost "£X one-off"] [--recurring R] [--alternatives A] [--runway R] [--task T-0001]
  approval decide A-0001 --by founder --decision approved|rejected|changes --expect-version N [--note N]
  approval list [--pending]
  decision add --title T --decision D --rationale R --by ceo [--level founder|ceo] [--status Proposed|Approved] [--supersedes D-0001] [--project P]
  decision set D-0001 --status Approved|Rejected|Superseded --by founder --expect-version N
  decision list [--proposed]
  risk add --title T --owner cto --likelihood 1-5 --impact 1-5 --mitigation M --by cto [--project P]
  risk close R-0001 --by cto --expect-version N [--status Closed|Accepted]
  risk list
  metric set --area finance --key mrr --value 0 --unit GBP --period 2026-12 --source "where it came from" --kind actual|forecast|estimate|assumption|benchmark --by cfo
  ticket add --as support --customer-ref REF --channel email --category C --description D --impact I [--priority P0-P3] [--evidence E]
  ticket show|list TK-0001 --as ROLE --reason R          (access-checked and logged)
  ticket update TK-0001 --as ROLE --expect-version N [--status S] [--action A] [--first-response] [--evidence E] [--csat 1-5] [--root-cause R] [--related TK-0004]
  ticket escalate TK-0001 --as support --to cto|cfo|cpo|cmo|clo|chro|ceo --summary S --expect-version N
           (to cto also: --expected --actual --steps --environment --frequency --workarounds)
  ticket finding TK-0001 --as ROLE --text T [--root-cause R]
  ticket refund TK-0001 --as support --amount "£15" --reason R [--recommend approve|decline]   (raises a Founder approval; issues nothing)
  ticket resolve TK-0001 --as support --expect-version N --resolution R --evidence E [--refund-issued]
  ticket stats                                            (aggregates only, for anyone)
  record add --domain hr|legal --as ROLE --type T --subject-ref REF --summary S [--details D] [--due DATE]
  record show|list RR-0001 --as ROLE --reason R [--domain hr]   (access-checked and logged)
  record update RR-0001 --as ROLE --expect-version N [--status S] [--details D]
  record grant RR-0001 --as chro|clo|founder --to ROLE --reason R
  record stats [--domain hr]                              (aggregates only, for anyone)
  legalrisk add --by clo --title T --jurisdiction J --legislation L --likelihood 1-5 --impact 1-5 --severity Critical|High|Medium|Low
           --mitigation M --owner DEPT --review DATE --evidence E [--professional-review yes|no]
  legalrisk update LR-0001 --by clo --expect-version N [--status Open|Mitigating|Closed|Accepted] [--severity S] [--review DATE]
  legalrisk list
  contract add --by clo --title T --counterparty C --type T [--value V] [--start D] [--renewal D] [--notice DAYS] [--status Draft|Under review|Awaiting Founder approval]
  contract set C-0001 --by founder|clo --expect-version N [--status Active|...] [--value V | --value (clears)] [--counterparty C]
  contract list
  init                      create any missing register and the dashboard
  dashboard                 regenerate company-dashboard.md and print a summary
  recall <words…>           search the knowledge base
  log --by ea --text "…"    add a note to the activity log
Statuses: ${STATUSES.join(' | ')}   Priorities: ${PRIORITIES.join(' | ')}   Agents: ${AGENTS.join(', ')}`;

export function main(argv) {
  const o = args(argv), [area, cmd, target] = o._;
  const out = x => console.log(typeof x === 'string' ? x : JSON.stringify(x, null, 2));
  const row = t => `${t.id}  ${t.priority}  ${t.status.padEnd(25)} ${t.owner.padEnd(4)} ${t.due || 'review ' + t.review}  ${t.title}${isOverdue(t) ? '  ⚠ overdue' : ''}  (v${t.version})`;
  switch (`${area || ''} ${area === 'dashboard' || area === 'init' || area === 'recall' || area === 'log' ? '' : cmd || ''}`.trim()) {
    case 'task add': return out(addTask(o));
    case 'task update': return out(updateTask(target, o));
    case 'task show': return out(load('task').items.find(t => t.id === target) || fail(`Task ${target} doesn't exist.`));
    case 'task list': { const l = tasks({ status: o.status, owner: o.owner, overdue: o.overdue, open: o.open }); return out(l.length ? l.map(row).join('\n') : 'No matching tasks.'); }
    case 'approval add': return out(addApproval(o));
    case 'approval decide': return out(decideApproval(target, o));
    case 'approval list': return out(load('approval').items.filter(a => !o.pending || a.status === 'Pending').map(a => `${a.id}  ${a.status.padEnd(18)} ${a.level.padEnd(8)} ${a.title}${a.cost ? ' · ' + a.cost : ''}  (v${a.version})`).join('\n') || 'No approvals.');
    case 'decision add': return out(addDecision(o));
    case 'decision set': return out(setDecision(target, o));
    case 'decision list': return out(load('decision').items.filter(d => !o.proposed || d.status === 'Proposed').map(d => `${d.id}  ${d.status.padEnd(11)} ${d.title}: ${d.decision}  (v${d.version})`).join('\n') || 'No decisions.');
    case 'risk add': return out(addRisk(o));
    case 'risk close': return out(closeRisk(target, o));
    case 'risk list': return out(load('risk').items.map(r => `${r.id}  ${String(r.score).padStart(2)}  ${r.status.padEnd(8)} ${r.owner.padEnd(4)} ${r.title}  (v${r.version})`).join('\n') || 'No risks.');
    case 'metric set': return out(setMetric(o));
    case 'ticket add': return out(addTicket(o));
    case 'ticket show': return out(showTicket(target, o));
    case 'ticket list': return out(listTickets(o).map(t => `${t.id}  ${t.priority}  ${t.status.padEnd(26)} ${t.category.padEnd(16)} ${t.customerRef}  (v${t.version})`).join('\n') || 'No tickets you can see.');
    case 'ticket update': return out(updateTicket(target, o));
    case 'ticket escalate': return out(escalateTicket(target, o));
    case 'ticket finding': return out(ticketFinding(target, o));
    case 'ticket refund': return out(recommendRefund(target, o));
    case 'ticket resolve': return out(resolveTicket(target, o));
    case 'ticket stats': return out(ticketStats());
    case 'record add': return out(addRecord(o));
    case 'record show': return out(showRecord(target, o));
    case 'record list': return out(listRecords(o).map(r => `${r.id}  ${r.domain}/${r.type}  ${r.status}  ${r.subjectRef}  (v${r.version})`).join('\n') || 'No records.');
    case 'record update': return out(updateRecord(target, o));
    case 'record grant': return out(grantRecord(target, o));
    case 'record stats': return out(recordStats(o.domain));
    case 'legalrisk add': return out(addLegalRisk(o));
    case 'legalrisk update': return out(updateLegalRisk(target, o));
    case 'legalrisk list': return out(load('legalrisk').items.map(r => `${r.id}  ${r.severity.padEnd(8)} ${r.status.padEnd(10)} review ${r.review}  ${r.title}  (v${r.version})`).join('\n') || 'No legal risks.');
    case 'contract add': return out(addContract(o));
    case 'contract set': return out(setContract(target, o));
    case 'contract list': return out(load('contract').items.map(c => `${c.id}  ${c.status.padEnd(26)} ${c.renewal || '—'}  ${c.title} (${c.counterparty})  (v${c.version})`).join('\n') || 'No contracts.');
    case 'init': init(); return out('Registers and dashboard are in place.');
    case 'dashboard': { const d = dashboard(); return out(`Dashboard written to company-dashboard.md. Operations ${d.opsHealth}, risks ${d.riskHealth}; ${d.open} open tasks, ${d.overdue} overdue, ${d.blocked} blocked, ${d.approvals} approvals pending.`); }
    case 'recall': { const h = recall(o._.slice(1).join(' ')); return out(h.length ? h.map(x => `${x.file}:${x.line}  ${x.text}`).join('\n') : 'Nothing found in the knowledge base. Record it as unknown, or ask the Founder.'); }
    case 'log': { log(agent(need(o.by, '--by'), 'author'), need(o.text, '--text')); return out('Logged.'); }
    default: return out(HELP);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { main(process.argv.slice(2)); } catch (e) { if (e instanceof ExecError) { console.error('Refused: ' + e.message); process.exit(2); } throw e; }
}
