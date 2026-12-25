// Durable outbox. Messages are written in the same transaction as the change that caused them and
// dispatched later by a worker that reloads the account and re-runs every safety check first.
// Email goes out through the mailer (Brevo). A message counts as sent only once the provider accepts it.
import { uid } from './repo.js';
import { now, sendBlocks } from '../shared/domain.js';
import { makeMailer, makeSealer, renderEmail } from './mailer.js';

const LEASE_MS = 5 * 60e3; // a claimed message is not picked up again for 5 minutes
const MAX_ATTEMPTS = 3;

// leaveForSender: a server that cannot send email (no key) on a database shared with one that can leaves the
// queue alone, so the other server sends it (the admin platform has no email key; the website and the app do).
export function makeOutbox(db, repo, { delayMs = 30e3, mailer = makeMailer(), sealSecret, log = () => {}, leaveForSender = false } = {}) {
  // Other modules add job handlers (for example 'collect': submit a rent collection) and extra send checks.
  const handlers = {};
  let extraBlocks = () => [];
  const setHandler = (kind, fn) => { handlers[kind] = fn; };
  const setBlocker = fn => { extraBlocks = fn; };
  const sealer = makeSealer(sealSecret);

  function enqueue({ orgId, tid, kind, channel, recipient, subject, body, dedupe, delay }) {
    const existing = db.get('SELECT id FROM outbox WHERE dedupe_key = ?', dedupe);
    if (existing) return existing.id;
    const id = uid(), ts = now();
    const wait = delay ?? (kind === 'supportive' ? delayMs : 0);
    // Bodies can hold one-time codes and links, so they are sealed at rest.
    db.run(`INSERT INTO outbox (id, org_id, tenancy_id, kind, channel, recipient, subject, body, status, dedupe_key, available_at, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?, 'queued', ?,?,?,?)`, id, orgId || null, tid || null, kind, channel || null, recipient || null, subject || null, sealer.seal(body || null), dedupe, ts + wait, ts, ts);
    return id;
  }
  const read = id => { const r = db.get('SELECT * FROM outbox WHERE id = ?', id); return r && { ...r, body: sealer.open(r.body) }; };

  // Called inside the transaction that pauses contact or ends a tenancy.
  function cancelQueued(t, reason) {
    const res = db.run(`UPDATE outbox SET status = 'cancelled', last_error = ?, updated_at = ? WHERE tenancy_id = ? AND status = 'queued' AND kind = 'supportive'`, reason, now(), t.id);
    for (const m of t.rec.msgs) if (m.status === 'queued') m.status = 'cancelled';
    return Number(res.changes);
  }

  // Claim a message so that no other worker sends it at the same time.
  const claim = job => Number(db.run(`UPDATE outbox SET available_at = ?, attempts = attempts + 1, updated_at = ? WHERE id = ? AND status = 'queued' AND available_at <= ?`,
    now() + LEASE_MS, now(), job.id, now()).changes) === 1;

  // Deliver one message by its channel. Resolves to { status: 'sent'|'held', providerId?, reason? }; throws MailError.
  async function deliver(job) {
    if (job.channel && job.channel !== 'email') {
      if (mailer.mode === 'demo') return { status: 'sent', providerId: 'demo-' + job.channel };
      return { status: 'held', reason: job.channel === 'post' ? 'Letters are sent by the landlord; RentWatch does not post them.' : 'Text messages are not connected yet.' };
    }
    const body = sealer.open(job.body) || '';
    const { text, html } = renderEmail({ subject: job.subject, body });
    return mailer.send({ to: job.recipient, subject: job.subject || 'RentWatch', text, html, tag: job.kind, key: job.dedupe_key });
  }

  function settle(job, result) {
    if (result.status === 'sent') {
      db.run(`UPDATE outbox SET status = 'sent', provider_id = ?, last_error = NULL, updated_at = ? WHERE id = ?`, result.providerId || null, now(), job.id);
    } else {
      // Held messages are never sent later: a code or a reminder would be stale by then.
      db.run(`UPDATE outbox SET status = 'cancelled', last_error = ?, updated_at = ? WHERE id = ?`, 'Not sent: ' + result.reason, now(), job.id);
    }
  }
  function failed(job, err) {
    const attempts = (db.get('SELECT attempts FROM outbox WHERE id = ?', job.id)?.attempts) ?? MAX_ATTEMPTS;
    const why = String(err.message).slice(0, 300);
    if (err.temporary && attempts < MAX_ATTEMPTS) {
      db.run(`UPDATE outbox SET available_at = ?, last_error = ?, updated_at = ? WHERE id = ?`, now() + 2 ** attempts * 60e3, why, now(), job.id);
      return false;
    }
    db.run(`UPDATE outbox SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?`, why, now(), job.id);
    log('warn', `Message ${job.id} (${job.kind}) failed: ${why}`);
    return true;
  }

  // Supportive messages: the final safety check runs synchronously, then the message is sent.
  function prepareSupportive(job) {
    let go = false;
    repo.mutate(job.tenancy_id, t => {
      const row = db.get('SELECT status FROM outbox WHERE id = ?', job.id);
      if (row.status !== 'queued') return;
      const msg = t.rec.msgs.find(m => m.job === job.id);
      const blocks = [...sendBlocks(t, { dispatch: true }), ...extraBlocks(t.id)];
      if (blocks.length) {
        db.run(`UPDATE outbox SET status = 'cancelled', last_error = ?, updated_at = ? WHERE id = ?`, blocks.join(' '), now(), job.id);
        if (msg) msg.status = 'cancelled';
        repo.audit({ orgId: t.orgId, tid: t.id, actor: 'RentWatch', rev: t.rev, text: 'Queued message cancelled at the final check: ' + blocks.join(' ') + ' Task created for the owner.' });
        return;
      }
      go = claim(job);
    });
    if (!go) return null;
    const record = (fn) => repo.mutate(job.tenancy_id, t => fn(t, t.rec.msgs.find(m => m.job === job.id), { orgId: t.orgId, tid: t.id, actor: 'RentWatch', rev: t.rev }));
    return async () => {
      let result;
      try { result = await deliver(job); } catch (err) {
        if (failed(job, err)) record((t, msg, a) => { if (msg) msg.status = 'failed'; repo.audit({ ...a, text: 'Supportive message could not be delivered. Task created to check contact details.' }); });
        return;
      }
      settle(job, result);
      record((t, msg, a) => {
        if (result.status === 'sent') {
          if (msg) { msg.status = 'sent'; msg.t = now(); }
          if (t.rec.state === 'confirmed') t.rec.state = 'contacted';
          repo.audit({ ...a, vis: 'shared', text: 'Supportive message sent by ' + t.tenant.channel + '.' });
        } else {
          if (msg) msg.status = 'cancelled';
          repo.audit({ ...a, text: `Supportive message not sent: ${result.reason} Contact the tenant another way.` });
        }
      });
    };
  }

  function prepare(job) {
    if (job.kind === 'supportive') return prepareSupportive(job);
    if (handlers[job.kind]) {
      const res = db.run(`UPDATE outbox SET status = 'sent', attempts = attempts + 1, updated_at = ? WHERE id = ? AND status = 'queued'`, now(), job.id);
      if (!Number(res.changes)) return null;
      return async () => { try { await handlers[job.kind](job); } catch (err) { db.run(`UPDATE outbox SET status = 'failed', last_error = ? WHERE id = ?`, String(err.message).slice(0, 300), job.id); } };
    }
    if (!claim(job)) return null;
    return async () => {
      try { settle(job, await deliver(job)); } catch (err) {
        if (failed(job, err) && job.tenancy_id) repo.audit({ orgId: job.org_id, tid: job.tenancy_id, actor: 'RentWatch', text: 'Message delivery failed. Task created to check contact details.' });
      }
    };
  }

  // Safety checks and claims happen synchronously; sending is asynchronous. Resolves when every send has settled.
  function process() {
    if (leaveForSender && mailer.mode === 'off') return Promise.resolve(0);
    const jobs = db.all(`SELECT * FROM outbox WHERE status = 'queued' AND available_at <= ? ORDER BY created_at LIMIT 50`, now());
    const runs = [];
    for (const job of jobs) {
      try { const run = prepare(job); if (run) runs.push(run()); } catch (err) {
        // Unknown failures are not retried automatically: they become a task for a person.
        db.run(`UPDATE outbox SET status = 'failed', attempts = attempts + 1, last_error = ?, updated_at = ? WHERE id = ?`, String(err.message).slice(0, 300), now(), job.id);
        if (job.tenancy_id) repo.audit({ orgId: job.org_id, tid: job.tenancy_id, actor: 'RentWatch', text: 'Message delivery failed. Task created to check contact details.' });
      }
    }
    return Promise.allSettled(runs).then(() => jobs.length);
  }

  return { enqueue, read, cancelQueued, process, setHandler, setBlocker, mailer };
}
