// Background work record and service health (docs/admin/PLAN.md, section 3.6).
//
// job_runs: every scheduled step (the Vercel cron in api/cron.js, the local hourly runner in src/server/index.js)
// writes one row: when it started and finished, ok or failed, and a short detail (counts, or the error). A stopped cron
// then looks different from "0 failures".
//
// Health: one status per component, each with the threshold that decides it. A component with nothing to measure is
// "No data", never Healthy. "Down" opens a P0 case on team controls, at most once a day per component (stable key).
// Stripe signature failures on the webhook endpoints are recorded here too (job 'webhook', at most one row a minute
// per endpoint), so a broken webhook secret shows up.
import { uid } from '../repo.js';
import { now } from '../../shared/domain.js';
import { need, can } from './policy.js';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS job_runs (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL, job TEXT NOT NULL, step TEXT NOT NULL, started_at INTEGER NOT NULL, finished_at INTEGER,
  outcome TEXT CHECK (outcome IN ('ok','failed')), detail TEXT
);
CREATE INDEX IF NOT EXISTS job_runs_recent ON job_runs(job, started_at);
CREATE INDEX IF NOT EXISTS job_runs_run ON job_runs(run_id);
`;
const MIN = 60e3, H = 3600e3, DAY = 864e5;
// Thresholds (plan 3.6). Shown next to each component so staff know what "Needs attention" means.
export const THRESHOLDS = {
  cron: { downAfterMs: 26 * H, text: 'Healthy: the last run finished under 26 hours ago with no failed step. Needs attention: a step failed in the last run. Down: no run for more than 26 hours.' },
  outbox: { staleMs: 15 * MIN, downMs: 2 * H, text: 'Healthy: nothing queued for more than 15 minutes and no failures in 24 hours. Needs attention: a failure in 24 hours, or a message queued over 15 minutes. Down: a message queued for more than 2 hours.' },
  email: { failRate: 0.05, text: 'Healthy: the last email was accepted by the provider. Needs attention: more than 5% failed in 24 hours. Down: nothing delivered in 24 hours while emails were waiting.' },
  webhook: { quietMs: 7 * DAY, text: 'Healthy: an event arrived in the last 7 days (test mode is quiet) and none failed. Needs attention: a failed event. Down: a quarantined event, or a signature failure in 24 hours.' },
  inbox: { staleMs: 15 * MIN, downMs: 2 * H, text: 'Healthy: no event waiting more than 15 minutes. Needs attention: an event waiting more than 15 minutes. Down: an event waiting more than 2 hours.' },
  database: { slowMs: 500, downMs: 2000, text: 'Healthy: a test query answers under 500 ms. Needs attention: 500 to 2,000 ms. Down: slower, or an error.' },
};
export const RETENTION = { jobRunsDays: 90 }; // job_runs hold no personal data: kept 90 days (plan 3.7)
const RANK = { down: 3, attention: 2, healthy: 1, no_data: 0 };

// A short, safe summary of what a step returned (counts only; never personal data).
export function summarise(r) {
  if (r === undefined || r === null) return null;
  if (typeof r === 'number') return `${r} processed`;
  if (Array.isArray(r)) return `${r.length} processed`;
  if (typeof r === 'object') {
    if (r.skipped) return `skipped: ${String(r.skipped === true ? 'nothing to do' : r.skipped).slice(0, 160)}`;
    const parts = Object.entries(r).filter(([, v]) => typeof v === 'number' || typeof v === 'boolean').slice(0, 6).map(([k, v]) => `${k} ${v}`);
    return parts.length ? parts.join(', ') : null;
  }
  return null;
}

export function makeJobs(db, { clock = now, log = () => {} } = {}) {
  db.exec(SCHEMA);
  // Runs the named steps in order, one job_runs row each. A failing step never stops the next one.
  async function run(job, steps) {
    const runId = 'run_' + uid(), done = [];
    for (const [step, fn] of steps) {
      const id = 'job_' + uid();
      db.run('INSERT INTO job_runs (id, run_id, job, step, started_at) VALUES (?,?,?,?,?)', id, runId, job, step, clock());
      try {
        const r = await fn();
        db.run(`UPDATE job_runs SET finished_at = ?, outcome = 'ok', detail = ? WHERE id = ?`, clock(), summarise(r), id);
        done.push(step);
      } catch (e) {
        log('error', e);
        db.run(`UPDATE job_runs SET finished_at = ?, outcome = 'failed', detail = ? WHERE id = ?`, clock(), String(e?.message || e).slice(0, 300), id);
        done.push(step + ' (failed)');
      }
    }
    return { runId, done };
  }
  // A failed signature check on a Stripe webhook endpoint (at most one row a minute per endpoint).
  function webhookFailure(scope, why) {
    const t = clock();
    if (db.get(`SELECT id FROM job_runs WHERE job = 'webhook' AND step = ? AND started_at > ?`, scope, t - MIN)) return;
    db.run(`INSERT INTO job_runs (id, run_id, job, step, started_at, finished_at, outcome, detail) VALUES (?,?,?,?,?,?, 'failed', ?)`, 'job_' + uid(), 'webhook', 'webhook', scope, t, t, String(why || 'signature check failed').slice(0, 200));
  }
  // job_runs older than 90 days (no personal data in them).
  const sweep = () => ({ deleted: Number(db.run('DELETE FROM job_runs WHERE started_at < ?', clock() - RETENTION.jobRunsDays * DAY).changes) });
  // The most recent scheduled runs, newest first, each with its steps.
  function recent(limit = 10) {
    const runs = db.all(`SELECT run_id, job, MIN(started_at) AS started_at, MAX(finished_at) AS finished_at, SUM(CASE WHEN outcome = 'failed' THEN 1 ELSE 0 END) AS failed, COUNT(*) AS steps
      FROM job_runs WHERE job IN ('cron','local') GROUP BY run_id, job ORDER BY MIN(started_at) DESC, MAX(rowid) DESC LIMIT ?`, limit);
    const ids = runs.map(r => r.run_id);
    const steps = ids.length ? db.all(`SELECT run_id, step, started_at, finished_at, outcome, detail FROM job_runs WHERE run_id IN (${ids.map(() => '?').join(',')}) ORDER BY started_at, rowid`, ...ids) : [];
    return runs.map(r => ({ runId: r.run_id, job: r.job, startedAt: Number(r.started_at), finishedAt: r.finished_at == null ? null : Number(r.finished_at), failed: Number(r.failed), steps: Number(r.steps),
      items: steps.filter(x => x.run_id === r.run_id).map(x => ({ step: x.step, startedAt: Number(x.started_at), ms: x.finished_at == null ? null : Number(x.finished_at) - Number(x.started_at), outcome: x.outcome, detail: x.detail })) }));
  }
  return { run, webhookFailure, sweep, recent };
}

export function makeHealth(db, { ops, jobs, mailer = { mode: 'off' }, clock = now }) {
  const n = (sql, ...a) => Number(db.get(sql, ...a)?.n || 0);
  const at = (sql, ...a) => { const v = db.get(sql, ...a)?.at; return v == null ? null : Number(v); };

  function cron(t) {
    const last = db.get(`SELECT run_id, job, MIN(started_at) AS at FROM job_runs WHERE job IN ('cron','local') GROUP BY run_id, job ORDER BY MIN(started_at) DESC, MAX(rowid) DESC LIMIT 1`);
    if (!last) return { status: 'no_data', summary: 'No scheduled run recorded yet.', lastSeen: null };
    const failed = db.all(`SELECT step FROM job_runs WHERE run_id = ? AND outcome = 'failed'`, last.run_id).map(r => r.step);
    const age = t - Number(last.at);
    if (age > THRESHOLDS.cron.downAfterMs) return { status: 'down', summary: `No run for ${Math.floor(age / H)} hours.`, lastSeen: Number(last.at) };
    if (failed.length) return { status: 'attention', summary: `${failed.length} step${failed.length > 1 ? 's' : ''} failed in the last run: ${failed.join(', ')}.`, lastSeen: Number(last.at) };
    return { status: 'healthy', summary: `Last run ${Math.max(0, Math.round(age / MIN))} minutes ago, every step ok.`, lastSeen: Number(last.at) };
  }
  function outbox(t) {
    if (!n('SELECT COUNT(*) AS n FROM outbox WHERE created_at > ?', t - 7 * DAY) && !n(`SELECT COUNT(*) AS n FROM outbox WHERE status = 'queued'`)) return { status: 'no_data', summary: 'No messages in the last 7 days.', lastSeen: null };
    const oldest = at(`SELECT MIN(available_at) AS at FROM outbox WHERE status = 'queued' AND available_at <= ?`, t);
    const failed = n(`SELECT COUNT(*) AS n FROM outbox WHERE status = 'failed' AND updated_at > ?`, t - DAY);
    const backlog = n(`SELECT COUNT(*) AS n FROM outbox WHERE status = 'queued' AND available_at <= ?`, t);
    const lastSeen = at(`SELECT MAX(updated_at) AS at FROM outbox WHERE status IN ('sent','delivered')`);
    if (oldest && t - oldest > THRESHOLDS.outbox.downMs) return { status: 'down', summary: `${backlog} message${backlog === 1 ? '' : 's'} waiting; the oldest for ${Math.floor((t - oldest) / H)} hours.`, lastSeen, counts: { backlog, failed } };
    if (failed || (oldest && t - oldest > THRESHOLDS.outbox.staleMs)) return { status: 'attention', summary: `${failed} failed in 24 hours; ${backlog} waiting.`, lastSeen, counts: { backlog, failed } };
    return { status: 'healthy', summary: `${backlog} waiting, none failed in 24 hours.`, lastSeen, counts: { backlog, failed } };
  }
  function email(t) {
    const mode = mailer.mode || 'off';
    const sent = n(`SELECT COUNT(*) AS n FROM outbox WHERE (channel = 'email' OR channel IS NULL) AND status IN ('sent','delivered') AND updated_at > ?`, t - DAY);
    const failed = n(`SELECT COUNT(*) AS n FROM outbox WHERE (channel = 'email' OR channel IS NULL) AND status = 'failed' AND updated_at > ?`, t - DAY);
    const waiting = n(`SELECT COUNT(*) AS n FROM outbox WHERE (channel = 'email' OR channel IS NULL) AND status = 'queued' AND available_at <= ?`, t);
    const lastSeen = at(`SELECT MAX(updated_at) AS at FROM outbox WHERE (channel = 'email' OR channel IS NULL) AND status IN ('sent','delivered')`);
    const note = mode === 'off' ? ' This server has no email key; another server sends the queue.' : mode === 'demo' ? ' Demo mode: emails are not really sent.' : '';
    if (!sent && !failed && !waiting) return { status: 'no_data', summary: `No email in the last 24 hours.${note}`, lastSeen, mode };
    const last = db.get(`SELECT status FROM outbox WHERE (channel = 'email' OR channel IS NULL) AND status IN ('sent','delivered','failed') ORDER BY updated_at DESC LIMIT 1`);
    if (!sent && waiting) return { status: 'down', summary: `Nothing delivered in 24 hours; ${waiting} waiting.${note}`, lastSeen, mode };
    if (sent + failed && failed / (sent + failed) > THRESHOLDS.email.failRate) return { status: 'attention', summary: `${failed} of ${sent + failed} failed in 24 hours.${note}`, lastSeen, mode };
    if (last?.status === 'failed') return { status: 'attention', summary: `The last email failed.${note}`, lastSeen, mode };
    return { status: 'healthy', summary: `${sent} sent in 24 hours.${note}`, lastSeen, mode };
  }
  function webhook(scope, t) {
    const lastSeen = at('SELECT MAX(received_at) AS at FROM stripe_inbox WHERE scope = ?', scope);
    const quarantined = n(`SELECT COUNT(*) AS n FROM stripe_inbox WHERE scope = ? AND state = 'quarantined'`, scope);
    const failed = n(`SELECT COUNT(*) AS n FROM stripe_inbox WHERE scope = ? AND state = 'failed'`, scope);
    const sig = n(`SELECT COUNT(*) AS n FROM job_runs WHERE job = 'webhook' AND step = ? AND started_at > ?`, scope, t - DAY);
    if (quarantined || sig) return { status: 'down', summary: [quarantined && `${quarantined} quarantined event${quarantined > 1 ? 's' : ''}`, sig && 'signature check failed in the last 24 hours'].filter(Boolean).join('; ') + '.', lastSeen, counts: { quarantined, failed } };
    if (failed) return { status: 'attention', summary: `${failed} failed event${failed > 1 ? 's' : ''}.`, lastSeen, counts: { quarantined, failed } };
    if (!lastSeen || t - lastSeen > THRESHOLDS.webhook.quietMs) return { status: 'no_data', summary: 'No event in the last 7 days (Stripe test mode is quiet).', lastSeen };
    return { status: 'healthy', summary: 'Events arriving; none failed.', lastSeen };
  }
  function inbox(t) {
    if (!n('SELECT COUNT(*) AS n FROM stripe_inbox')) return { status: 'no_data', summary: 'No Stripe events received yet.', lastSeen: null };
    const oldest = at(`SELECT MIN(received_at) AS at FROM stripe_inbox WHERE state = 'received'`);
    const backlog = n(`SELECT COUNT(*) AS n FROM stripe_inbox WHERE state = 'received'`);
    const lastSeen = at('SELECT MAX(processed_at) AS at FROM stripe_inbox');
    if (oldest && t - oldest > THRESHOLDS.inbox.downMs) return { status: 'down', summary: `${backlog} waiting; the oldest for ${Math.floor((t - oldest) / H)} hours.`, lastSeen, counts: { backlog } };
    if (oldest && t - oldest > THRESHOLDS.inbox.staleMs) return { status: 'attention', summary: `${backlog} waiting for more than 15 minutes.`, lastSeen, counts: { backlog } };
    return { status: 'healthy', summary: `${backlog} waiting.`, lastSeen, counts: { backlog } };
  }
  function database() {
    const t0 = Date.now();
    try { db.get('SELECT COUNT(*) AS n FROM staff'); } catch (e) { return { status: 'down', summary: `Query failed: ${String(e.message).slice(0, 120)}`, lastSeen: null }; }
    const ms = Date.now() - t0;
    return { status: ms > THRESHOLDS.database.downMs ? 'down' : ms > THRESHOLDS.database.slowMs ? 'attention' : 'healthy', summary: `Test query took ${ms} ms.`, lastSeen: clock(), ms };
  }

  // Every component, the overall word, and P0 cases for anything Down (one a day per component).
  function check() {
    const t = clock();
    const parts = [
      ['cron', 'Scheduled jobs (cron)', cron(t), THRESHOLDS.cron.text],
      ['outbox', 'Outbox', outbox(t), THRESHOLDS.outbox.text],
      ['email', 'Email provider', email(t), THRESHOLDS.email.text],
      ['webhook_platform', 'Stripe platform webhook', webhook('platform', t), THRESHOLDS.webhook.text],
      ['webhook_connect', 'Stripe Connect webhook', webhook('connect', t), THRESHOLDS.webhook.text],
      ['stripe_inbox', 'Stripe inbox', inbox(t), THRESHOLDS.inbox.text],
      ['database', 'Database', database(), THRESHOLDS.database.text],
    ].map(([key, name, r, threshold]) => ({ key, name, threshold, ...r }));
    const worst = parts.reduce((a, p) => (RANK[p.status] > RANK[a] ? p.status : a), 'no_data');
    const day = new Date(t).toISOString().slice(0, 10);
    for (const p of parts.filter(x => x.status === 'down')) {
      try { ops.openCase({ key: `health:${p.key}:${day}`, type: 'service_health', team: 'controls', priority: 'P0', title: `${p.name} is down`, reason: `${p.summary} Threshold: ${p.threshold}`, subject: { type: 'health', id: p.key } }); } catch { /* the case table is unavailable: the page still shows Down */ }
    }
    return { status: worst, components: parts, checkedAt: t };
  }
  // The single word for the dashboard (computed without opening cases twice: check() is idempotent per day anyway).
  const overall = () => check().status;

  function view(s) {
    need(ops, s, 'system.health');
    const h = check();
    const failed = {
      messages: db.all(`SELECT id, kind, channel, status, last_error, attempts, created_at FROM outbox WHERE status = 'failed' OR (status = 'queued' AND available_at < ?) ORDER BY created_at DESC LIMIT 50`, clock() - 15 * MIN)
        .map(m => ({ id: m.id, kind: m.kind, channel: m.channel, status: m.status, error: m.last_error, attempts: m.attempts, createdAt: m.created_at })),
      stripe: db.all(`SELECT id, scope, type, state, error, attempts, received_at FROM stripe_inbox WHERE state IN ('failed','quarantined') ORDER BY received_at DESC LIMIT 50`),
    };
    ops.audit(s.id, 'console.read.health', null, `${h.status}`);
    return { ...h, runs: jobs.recent(10), failed, canRetry: ops.has(s, 'engineering', 'manager') };
  }
  return { check, overall, view, canSee: s => can(s, 'system.health') };
}
