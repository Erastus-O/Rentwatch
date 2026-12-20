// Tenancy aggregate persistence. A tenancy is one row plus its ledger entries, holds and plans.
import { randomBytes, createHash } from 'node:crypto';
import { now, duePeriods, monthLabel, bal, oldest, T0, curPlan, gbp } from '../shared/domain.js';

export const uid = () => randomBytes(9).toString('base64url');
export const sha256 = s => createHash('sha256').update(String(s)).digest('hex');

export class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
export const bad = m => new HttpError(400, m);
export const notFound = () => new HttpError(404, 'Not found.');
export const conflict = (m, extra) => new HttpError(409, m, extra);

const CORE = ['id', 'orgId', 'status', 'rev', 'entries', 'holds', 'plans', 'orgName', 'landlordName'];

export function makeRepo(db) {
  const hooks = {}; // set by the app, e.g. onShortfall(t, amount) to email the landlord
  const rowToEntry = r => ({ id: r.id, type: r.type, p: r.pence, d: r.effective_date, period: r.period || undefined, ref: r.ref || '', src: r.source || '', rev: r.reverses || undefined, note: r.note || undefined, sourceEvent: r.source_event || undefined });
  const rowToHold = r => ({ id: r.id, type: r.type, reason: r.reason, opened: r.opened_at, by: r.opened_by, cleared: r.cleared ? JSON.parse(r.cleared) : null });
  const rowToPlan = r => ({ id: r.id, v: r.version, by: r.originator, extra: r.extra, first: r.first_date, review: r.review_date, status: r.status, t: r.created_at, baseline: r.baseline ?? undefined, acceptedAt: r.accepted_at || undefined, acceptedBy: r.accepted_by || undefined });

  function load(id) {
    const r = db.get('SELECT * FROM tenancies WHERE id = ?', id);
    if (!r) return null;
    const org = db.get('SELECT o.name, u.name AS landlord FROM orgs o LEFT JOIN users u ON u.id = o.owner_id WHERE o.id = ?', r.org_id);
    const t = { ...JSON.parse(r.doc), id: r.id, orgId: r.org_id, status: r.status, rev: r.rev, orgName: org?.name || '', landlordName: org?.landlord || '' };
    t.entries = db.all('SELECT * FROM ledger WHERE tenancy_id = ? ORDER BY effective_date, created_at', id).map(rowToEntry);
    t.holds = db.all('SELECT * FROM holds WHERE tenancy_id = ? ORDER BY opened_at', id).map(rowToHold);
    t.plans = db.all('SELECT * FROM plans WHERE tenancy_id = ? ORDER BY version', id).map(rowToPlan);
    return t;
  }

  function create(t) {
    const doc = docOf(t), ts = now();
    db.run('INSERT INTO tenancies (id, org_id, status, rev, doc, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', t.id, t.orgId, t.status, t.rev || 1, JSON.stringify(doc), ts, ts);
    return load(t.id);
  }

  // Writes the row with an optimistic revision check, then upserts holds and plans.
  function save(t, loadedRev) {
    const res = db.run('UPDATE tenancies SET status = ?, rev = ?, doc = ?, updated_at = ? WHERE id = ? AND rev = ?',
      t.status, t.rev, JSON.stringify(docOf(t)), now(), t.id, loadedRev);
    if (res.changes !== 1) throw conflict('This record changed while you were working. Reload and try again.');
    for (const h of t.holds) {
      db.run(`INSERT INTO holds (id, tenancy_id, type, reason, opened_at, opened_by, cleared) VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET cleared = excluded.cleared`, h.id, t.id, h.type, h.reason, h.opened, h.by, h.cleared ? JSON.stringify(h.cleared) : null);
    }
    for (const p of t.plans) {
      db.run(`INSERT INTO plans (id, tenancy_id, version, originator, extra, first_date, review_date, status, baseline, accepted_at, accepted_by, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, baseline = excluded.baseline,
        accepted_at = excluded.accepted_at, accepted_by = excluded.accepted_by`,
        p.id, t.id, p.v, p.by, p.extra, p.first, p.review, p.status, p.baseline ?? null, p.acceptedAt || null, p.acceptedBy || null, p.t);
    }
  }

  // Ledger entries are append-only. Corrections are new linked entries.
  function addEntry(t, e, actor) {
    const entry = { id: uid(), ...e };
    try {
      db.run(`INSERT INTO ledger (id, tenancy_id, type, pence, effective_date, period, ref, source, source_event, reverses, note, actor, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, entry.id, t.id, entry.type, entry.p, entry.d, entry.period || null, entry.ref || null,
        entry.src || null, entry.sourceEvent || null, entry.rev || null, entry.note || null, actor || null, now());
    } catch (err) {
      if (/UNIQUE/.test(err.message)) return null;
      throw err;
    }
    t.entries.push(entry);
    return entry;
  }

  function audit({ orgId, tid, actor, text, vis = 'internal', rev = null, cid = null }) {
    db.run('INSERT INTO audit (id, org_id, tenancy_id, actor, text, vis, entity_rev, correlation_id, at) VALUES (?,?,?,?,?,?,?,?,?)',
      uid(), orgId || null, tid || null, actor || 'System', text, vis, rev, cid, now());
  }
  const auditFor = (tid, { sharedOnly = false } = {}) =>
    db.all(`SELECT actor, text, vis, at FROM audit WHERE tenancy_id = ? ${sharedOnly ? "AND vis = 'shared'" : ''} ORDER BY at, rowid`, tid)
      .map(a => ({ actor: a.actor, text: a.text, vis: a.vis, t: a.at }));

  // Posts any charge whose due date has arrived and moves the recovery state. Safe to run any number of times:
  // the unique (tenancy, period) index means a replayed due event creates no second charge.
  // `now`: a payment just failed or fell short, so a shortfall on rent due today is flagged at once.
  function sync(t, { now: soon = false } = {}) {
    if (t.status !== 'active') return false;
    let changed = false;
    for (const { period, d } of duePeriods(t)) {
      if (t.entries.some(e => e.type === 'charge' && e.period === period)) continue;
      if (addEntry(t, { type: 'charge', p: t.rent, d, period, src: 'Scheduled from agreement', ref: 'Rent ' + monthLabel(d) }, 'RentWatch')) { t.rev++; changed = true; }
    }
    const b = bal(t), o = oldest(t);
    if (b > 0 && (t.rec.state === 'none' || t.rec.state === 'cleared') && o && (o < T0() || (soon && o <= T0()))) {
      t.rec.state = 'unmatched'; t.rec.allowRepeat = false; changed = true;
      audit({ orgId: t.orgId, tid: t.id, actor: 'RentWatch', text: `Shortfall of ${gbp(b)} flagged ${o < T0() ? 'after the due cut-off' : 'after a payment ' + (soon === 'failed' ? "didn't go through" : 'fell short')}. Owner alerted.`, rev: t.rev });
      hooks.onShortfall?.(t, b);
    }
    if (b <= 0 && !['none', 'cleared'].includes(t.rec.state)) {
      t.rec.state = 'cleared'; changed = true;
      const pl = curPlan(t);
      if (pl && pl.status === 'accepted') pl.status = 'completed';
      db.run(`UPDATE outbox SET status = 'cancelled', last_error = 'Arrears cleared', updated_at = ? WHERE tenancy_id = ? AND status = 'queued'`, now(), t.id);
      for (const m of t.rec.msgs) if (m.status === 'queued') m.status = 'cancelled';
      audit({ orgId: t.orgId, tid: t.id, actor: 'RentWatch', vis: 'shared', text: 'Arrears cleared. Reminders cancelled.' + (t.legal.reviewer ? ' Legal reviewer alerted.' : ''), rev: t.rev });
    }
    return changed;
  }

  // Loads, syncs and saves one tenancy inside a transaction, applying fn to it.
  function mutate(id, fn) {
    return db.tx(() => {
      const t = load(id);
      if (!t) throw notFound();
      const loadedRev = t.rev;
      sync(t);
      const result = fn(t);
      save(t, loadedRev);
      return result;
    });
  }

  function syncAll(orgId) {
    const ids = db.all(`SELECT id FROM tenancies WHERE status = 'active' ${orgId ? 'AND org_id = ?' : ''}`, ...(orgId ? [orgId] : [])).map(r => r.id);
    for (const id of ids) db.tx(() => { const t = load(id); const r0 = t.rev; if (sync(t)) save(t, r0); });
  }

  return { load, create, save, addEntry, audit, auditFor, sync, mutate, syncAll, hooks };
}

function docOf(t) {
  const doc = {};
  for (const [k, v] of Object.entries(t)) if (!CORE.includes(k)) doc[k] = v;
  return doc;
}
