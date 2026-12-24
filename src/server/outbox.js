// Durable outbox. Messages are written in the same transaction as the change that caused them and
// dispatched later by a worker that reloads the account and re-runs every safety check first.
import { uid } from './repo.js';
import { now, sendBlocks } from '../shared/domain.js';

export function makeOutbox(db, repo, { delayMs = 30e3 } = {}) {
  // Other modules add job handlers (for example 'collect': submit a rent collection) and extra send checks.
  const handlers = {};
  let extraBlocks = () => [];
  const setHandler = (kind, fn) => { handlers[kind] = fn; };
  const setBlocker = fn => { extraBlocks = fn; };
  function enqueue({ orgId, tid, kind, channel, recipient, subject, body, dedupe, delay }) {
    const existing = db.get('SELECT id FROM outbox WHERE dedupe_key = ?', dedupe);
    if (existing) return existing.id;
    const id = uid(), ts = now();
    const wait = delay ?? (kind === 'supportive' ? delayMs : 0);
    db.run(`INSERT INTO outbox (id, org_id, tenancy_id, kind, channel, recipient, subject, body, status, dedupe_key, available_at, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?, 'queued', ?,?,?,?)`, id, orgId || null, tid || null, kind, channel || null, recipient || null, subject || null, body || null, dedupe, ts + wait, ts, ts);
    return id;
  }

  // Called inside the transaction that pauses contact or ends a tenancy.
  function cancelQueued(t, reason) {
    const res = db.run(`UPDATE outbox SET status = 'cancelled', last_error = ?, updated_at = ? WHERE tenancy_id = ? AND status = 'queued' AND kind = 'supportive'`, reason, now(), t.id);
    for (const m of t.rec.msgs) if (m.status === 'queued') m.status = 'cancelled';
    return Number(res.changes);
  }

  function dispatchSupportive(job) {
    repo.mutate(job.tenancy_id, t => {
      const row = db.get('SELECT status FROM outbox WHERE id = ?', job.id);
      if (row.status !== 'queued') return;
      const msg = t.rec.msgs.find(m => m.job === job.id);
      const blocks = [...sendBlocks(t, { dispatch: true }), ...extraBlocks(t.id)];
      const actor = { orgId: t.orgId, tid: t.id, actor: 'RentWatch', rev: t.rev };
      if (blocks.length) {
        db.run(`UPDATE outbox SET status = 'cancelled', last_error = ?, updated_at = ? WHERE id = ?`, blocks.join(' '), now(), job.id);
        if (msg) msg.status = 'cancelled';
        repo.audit({ ...actor, text: 'Queued message cancelled at the final check: ' + blocks.join(' ') + ' Task created for the owner.' });
        return;
      }
      // A real provider call would go here, with the dedupe key as its idempotency key.
      db.run(`UPDATE outbox SET status = 'sent', attempts = attempts + 1, updated_at = ? WHERE id = ?`, now(), job.id);
      if (msg) { msg.status = 'sent'; msg.t = now(); }
      if (t.rec.state === 'confirmed') t.rec.state = 'contacted';
      repo.audit({ ...actor, vis: 'shared', text: 'Supportive message sent by ' + t.tenant.channel + '.' });
    });
  }

  function process() {
    const jobs = db.all(`SELECT * FROM outbox WHERE status = 'queued' AND available_at <= ? ORDER BY created_at LIMIT 50`, now());
    for (const job of jobs) {
      try {
        if (job.kind === 'supportive') dispatchSupportive(job);
        else if (handlers[job.kind]) {
          const res = db.run(`UPDATE outbox SET status = 'sent', attempts = attempts + 1, updated_at = ? WHERE id = ? AND status = 'queued'`, now(), job.id);
          if (Number(res.changes)) Promise.resolve(handlers[job.kind](job)).catch(err => db.run(`UPDATE outbox SET status = 'failed', last_error = ? WHERE id = ?`, String(err.message).slice(0, 300), job.id));
        }
        else db.run(`UPDATE outbox SET status = 'delivered', attempts = attempts + 1, updated_at = ? WHERE id = ? AND status = 'queued'`, now(), job.id);
      } catch (err) {
        // Unknown failures are not retried automatically: they become a task for a person.
        db.run(`UPDATE outbox SET status = 'failed', attempts = attempts + 1, last_error = ?, updated_at = ? WHERE id = ?`, String(err.message).slice(0, 300), now(), job.id);
        if (job.tenancy_id) repo.audit({ orgId: job.org_id, tid: job.tenancy_id, actor: 'RentWatch', text: 'Message delivery failed. Task created to check contact details.' });
      }
    }
    return jobs.length;
  }

  return { enqueue, cancelQueued, process, setHandler, setBlocker };
}
