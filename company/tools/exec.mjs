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
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, openSync, closeSync, unlinkSync, appendFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.COMPANY_DIR || join(HERE, '..');
const TODAY = () => process.env.TODAY || new Date().toISOString().slice(0, 10);
const NOW = () => (process.env.TODAY ? `${process.env.TODAY}T09:00:00Z` : new Date().toISOString());

export const AGENTS = ['founder', 'ceo', 'ea', 'cpo', 'cto', 'cfo', 'cmo'];
export const AGENT_NAMES = { founder: 'Founder and Chairman', ceo: 'Chief Executive Officer', ea: 'Executive Assistant', cpo: 'Chief Product Officer', cto: 'Chief Technology Officer', cfo: 'Chief Financial Officer', cmo: 'Chief Marketing Officer' };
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
function change(rec, by, fields, note) {
  const diff = {};
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && JSON.stringify(rec[k]) !== JSON.stringify(v)) { diff[k] = { from: rec[k] ?? null, to: v }; rec[k] = v; }
  if (!Object.keys(diff).length && !note) fail('Nothing to change.');
  rec.version += 1; rec.updated = TODAY();
  rec.history.push({ version: rec.version, at: NOW(), by, changes: diff, note: note || '' });
  return diff;
}

/* ---------- tasks ---------- */
export function addTask(o) {
  return withLock(() => {
    const db = load('task');
    const by = agent(o.by || 'ea', 'author');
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
${['ceo', 'ea', 'cpo', 'cto', 'cfo', 'cmo'].map(a => `| ${AGENT_NAMES[a]} | ${dept(a)} |`).join('\n')}
`;
  writeFileSync(path('company-dashboard.md'), md);
  return { opsHealth, riskHealth, open: open.length, overdue: overdue.length, blocked: blocked.length, approvals: awaiting.length, md };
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
  metric: items => head('Recorded metrics', 'Every figure with its period, source and kind. "actual" means measured company data; everything else is labelled for what it is.')
    + (items.length ? `| ID | Metric | Value | Kind | Period | Source | By |\n|---|---|---|---|---|---|---|\n` + items.map(m => `| ${m.id} | ${m.area}.${m.key} | ${m.value}${m.unit ? ' ' + m.unit : ''} | ${m.kind} | ${m.period} | ${m.source} | ${m.by} |`).join('\n') + '\n' : '_No metrics yet._\n'),
};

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

  task add --title T --owner cfo --deliverable D --criteria C (--due 2027-01-31 | --review DATE)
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
