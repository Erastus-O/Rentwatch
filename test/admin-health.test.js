// job_runs and System → Health (docs/admin/PLAN.md 3.6; acceptance P1-12): each scheduled step writes a row; thresholds
// decide each component; "No data" is never Healthy; a component Down opens one P0 controls case a day at most.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, setClock } from './helpers.js';
import { staffByRole, staffClient } from './admin-helpers.js';
import { now } from '../src/shared/domain.js';
import { runCron, cronSteps } from '../src/server/schedule.js';
import { summarise } from '../src/server/admin/health.js';

let env, D, db, by;
const NOON = Date.parse('2026-12-18T12:00:00Z');
const comp = (h, key) => h.components.find(c => c.key === key);
async function eng() { return staffClient(env, 'engineering.only@rentwatch.test', 'engineering role password 2026'); }
before(async () => {
  env = await start({ adminHost: null });
  D = env.app.deps; db = D.db;
  by = await staffByRole(env, ['engineering', 'support', 'manager', 'readonly']);
});
after(() => env.close());

test('no run yet: Cron is "No data", never Healthy; health is for engineering, managers and compliance', async () => {
  const h = (await by.engineering.get('/api/v1/ops/health')).data;
  assert.equal(comp(h, 'cron').status, 'no_data');
  assert.ok(comp(h, 'cron').threshold.includes('26 hours'));
  assert.equal(comp(h, 'database').status, 'healthy');
  assert.equal(comp(h, 'webhook_platform').status, 'no_data');
  for (const r of ['support', 'readonly']) assert.equal((await by[r].get('/api/v1/ops/health')).status, 403, r);
  assert.equal((await by.manager.get('/api/v1/ops/health')).status, 200);
});

test('P1-12: each cron step writes a job_runs row (start, finish, outcome, counts)', async () => {
  const { runId, done } = await runCron(D);
  const rows = db.all('SELECT * FROM job_runs WHERE run_id = ? ORDER BY started_at, rowid', runId);
  assert.equal(rows.length, cronSteps(D).length);
  assert.deepEqual(rows.map(r => r.step), cronSteps(D).map(([n]) => n));
  for (const r of rows) { assert.equal(r.job, 'cron'); assert.ok(r.started_at && r.finished_at); assert.ok(['ok', 'failed'].includes(r.outcome)); }
  assert.equal(done.length, rows.length);
  const ret = rows.find(r => r.step === 'support retention');
  assert.equal(ret.outcome, 'ok'); assert.match(ret.detail, /^skipped: .*not approved/);
  assert.equal(summarise({ sent: 3, skipped: false }), 'sent 3, skipped false');
  const h = (await by.engineering.get('/api/v1/ops/health')).data;
  assert.ok(['healthy', 'attention'].includes(comp(h, 'cron').status));
  assert.equal(h.runs[0].runId, runId); assert.equal(h.runs[0].items.length, rows.length);
});

test('a failed step: Cron needs attention; after 26 hours without a run it is Down and one P0 controls case opens a day', async () => {
  const r = await D.jobs.run('cron', [['works', () => 2], ['breaks', () => { throw new Error('Database timeout (FICTIONAL)'); }], ['after', () => ({ sent: 1 })]]);
  const rows = db.all('SELECT step, outcome, detail FROM job_runs WHERE run_id = ? ORDER BY rowid', r.runId);
  assert.deepEqual(rows.map(x => x.outcome), ['ok', 'failed', 'ok'], 'a failing step never stops the next');
  assert.match(rows[1].detail, /Database timeout/); assert.equal(rows[0].detail, '2 processed');
  let h = (await by.engineering.get('/api/v1/ops/health')).data;
  assert.equal(comp(h, 'cron').status, 'attention'); assert.match(comp(h, 'cron').summary, /breaks/);
  assert.ok(['attention', 'down'].includes(h.status));
  // 27 hours later, no run.
  setClock(now() + 27 * 3600e3);
  const e = await eng();
  h = (await e.get('/api/v1/ops/health')).data;
  assert.equal(comp(h, 'cron').status, 'down'); assert.equal(h.status, 'down');
  await e.get('/api/v1/ops/health'); await e.get('/api/v1/ops/dashboard');
  const day = new Date(now()).toISOString().slice(0, 10);
  const cases = db.all(`SELECT * FROM cases WHERE key = ?`, `health:cron:${day}`);
  assert.equal(cases.length, 1, 'once a day at most'); assert.equal(cases[0].team, 'controls'); assert.equal(cases[0].priority, 'P0');
  // The dashboard says why and links to Health.
  const d = (await e.get('/api/v1/ops/dashboard')).data;
  assert.ok(d.attention.some(i => i.key === 'down:cron' && i.href === '#system/health'));
  setClock(NOON);
});

test('outbox, email, Stripe inbox and webhook thresholds', async () => {
  const t = now();
  db.run(`INSERT INTO outbox (id, kind, channel, recipient, subject, body, status, dedupe_key, available_at, created_at, updated_at) VALUES ('ob_old','notice','email','x@example.com','S','B','queued','h-old',?,?,?)`, t - 3 * 3600e3, t - 3 * 3600e3, t - 3 * 3600e3);
  db.run(`INSERT INTO stripe_inbox (id, scope, env, event_id, type, payload, state, received_at) VALUES ('ev_wait','connect','test','evt_wait','payout.paid','{}','received',?)`, t - 20 * 60e3);
  const e = await eng();
  let h = (await e.get('/api/v1/ops/health')).data;
  assert.equal(comp(h, 'outbox').status, 'down'); assert.match(comp(h, 'outbox').summary, /oldest for 3 hours/);
  assert.equal(comp(h, 'stripe_inbox').status, 'attention');
  assert.equal(comp(h, 'webhook_connect').status, 'healthy');
  // A Stripe signature failure is recorded and makes that webhook Down.
  const bad = await env.client().req('POST', '/api/v1/webhooks/stripe/platform', { id: 'evt_x' }, { 'Stripe-Signature': 'nope' });
  assert.ok(bad.status >= 400);
  h = (await e.get('/api/v1/ops/health')).data;
  assert.equal(comp(h, 'webhook_platform').status, 'down'); assert.match(comp(h, 'webhook_platform').summary, /signature/);
  // Retry (existing rules) from Health: a failed message can be retried by engineering.
  db.run(`UPDATE outbox SET status = 'failed', last_error = 'Refused' WHERE id = 'ob_old'`);
  h = (await e.get('/api/v1/ops/health')).data;
  assert.ok(h.failed.messages.some(m => m.id === 'ob_old')); assert.equal(h.canRetry, true);
  assert.equal((await e.post('/api/v1/ops/jobs/message/ob_old/retry')).status, 200);
  assert.ok(db.get(`SELECT id FROM ops_audit WHERE action = 'console.read.health'`));
});
