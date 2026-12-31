// Purpose-bound access to personal data (docs/admin/PLAN.md, section 3.7; UK GDPR data minimisation).
//
// Opening a tenant's rent account (Tenancy tab) and unmasking a landlord's or tenant's contact details need a live
// purpose window for that record: the staff member picks why (support request, payment investigation, …) and, for a
// support request, the case or conversation it belongs to. The window lasts 30 minutes. Without one the API answers
// 428 { purposeRequired: true } and the console shows the purpose prompt.
//
// Each window is written to sensitive_access and to the staff audit (with the purpose). Each sensitive read under it
// writes the staff audit again, and for a tenant one line in their view log: "RentWatch staff: Opened your details
// (support request)". The tenant sees why, never who (src/server/views.js).
import { uid, bad, notFound, HttpError } from '../repo.js';
import { now } from '../../shared/domain.js';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS sensitive_access (
  id TEXT PRIMARY KEY, staff_id TEXT NOT NULL, subject_kind TEXT NOT NULL, subject_id TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('customer_request','payment_investigation','safeguarding','legal_request','fraud_check','quality_check','service_fulfilment')),
  ref TEXT, note TEXT, at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sensitive_access_live ON sensitive_access(staff_id, subject_kind, subject_id, expires_at);
`;
// The words the tenant reads in their view log, after "Opened your details (…)". Proposed; the CLO confirms the list
// and the wording before Phase 1 ships (plan, section 5).
export const PURPOSES = {
  customer_request: 'support request',
  payment_investigation: 'payment investigation',
  safeguarding: 'safeguarding',
  legal_request: 'legal request',
  fraud_check: 'fraud check',
  quality_check: 'quality check',
};
// Fulfilling an inventory or repair booking (admin Inventory & repairs, Founder request 31 Dec 2026). Kept apart from
// the general purposes above: it is offered only from a booking, needs inventory.contact, its reference must be that
// booking's (INV-… or REP-…), and its window unlocks only the booking's contact details, never a rent account or the
// Landlords and Tenants contact routes.
export const FULFIL = 'service_fulfilment';
export const FULFIL_LABEL = 'inventory or repair booking';
const ALL_PURPOSES = { ...PURPOSES, [FULFIL]: FULFIL_LABEL };
export const WINDOW_MS = 30 * 60e3;
export const SUBJECTS = ['tenant', 'landlord'];

// "jordan.ellis@example.com" -> "j•••@example.com"
export const mask = email => {
  const [u, d] = String(email || '').split('@');
  return d ? `${u.slice(0, 1)}•••@${d}` : '';
};
// Readonly lists: initials instead of a person's name.
export const initials = name => String(name || '').split(/\s+/).filter(Boolean).slice(0, 3).map(w => w[0].toUpperCase() + '.').join(' ');

// Databases made before the fulfilment purpose existed keep the old CHECK: widen it once (Postgres: replace the
// constraint; SQLite: rebuild the small table).
function migrate(db) {
  if (db.driver) {
    db.exec(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sensitive_access_purpose_check' AND pg_get_constraintdef(oid) NOT LIKE '%service_fulfilment%') THEN
        ALTER TABLE sensitive_access DROP CONSTRAINT sensitive_access_purpose_check;
        ALTER TABLE sensitive_access ADD CONSTRAINT sensitive_access_purpose_check CHECK (purpose IN ('customer_request','payment_investigation','safeguarding','legal_request','fraud_check','quality_check','service_fulfilment'));
      END IF;
    END $$;`);
    return;
  }
  const t = db.get(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'sensitive_access'`);
  if (!t || String(t.sql).includes('service_fulfilment')) return;
  db.tx(() => {
    db.exec('DROP INDEX IF EXISTS sensitive_access_live; ALTER TABLE sensitive_access RENAME TO sensitive_access_old;');
    db.exec(SCHEMA);
    db.exec('INSERT INTO sensitive_access (id, staff_id, subject_kind, subject_id, purpose, ref, note, at, expires_at) SELECT id, staff_id, subject_kind, subject_id, purpose, ref, note, at, expires_at FROM sensitive_access_old; DROP TABLE sensitive_access_old;');
  });
}

export function makePrivacy(db, { ops, exists, clock = now, fulfilRef = () => false }) {
  db.exec(SCHEMA);
  migrate(db);
  // The live window on a record. A fulfilment window counts only where `fulfilment` is asked for (a booking's contact
  // details); every other sensitive read needs one of the general purposes.
  const live = (s, kind, id, { fulfilment = false } = {}) => db.get(`SELECT * FROM sensitive_access WHERE staff_id = ? AND subject_kind = ? AND subject_id = ? AND expires_at > ?${fulfilment ? '' : ` AND purpose <> '${FULFIL}'`} ORDER BY at DESC LIMIT 1`, s.id, kind, String(id), clock());

  // Opens (or renews) a 30-minute window for one record.
  function open(s, { subjectKind, subjectId, purpose, ref, note } = {}) {
    if (!SUBJECTS.includes(subjectKind)) throw bad('Choose a tenant or a landlord record.');
    if (!ALL_PURPOSES[purpose]) throw bad(`Choose why you need this record: ${Object.values(PURPOSES).join(', ')}.`);
    const r = String(ref || '').trim().slice(0, 80), n = String(note || '').trim().slice(0, 300);
    if (purpose === 'customer_request' && !r) throw bad('For a support request, give the case or conversation reference.');
    if (purpose === FULFIL && !fulfilRef(r, subjectKind, String(subjectId || ''))) throw bad('Give the reference of the inventory or repair booking (INV-… or REP-…) for this record.');
    if (r && /^case_/.test(r) && !db.get('SELECT id FROM cases WHERE id = ?', r)) throw bad('That case was not found.');
    if (!exists(subjectKind, String(subjectId || ''))) throw notFound();
    const id = 'acc_' + uid(), at = clock();
    db.run('INSERT INTO sensitive_access (id, staff_id, subject_kind, subject_id, purpose, ref, note, at, expires_at) VALUES (?,?,?,?,?,?,?,?,?)', id, s.id, subjectKind, String(subjectId), purpose, r || null, n || null, at, at + WINDOW_MS);
    ops.audit(s.id, 'access.open', String(subjectId), `${ALL_PURPOSES[purpose]}${r ? ` · ref ${r}` : ''}${n ? ` · ${n}` : ''}`, null, { purpose, subjectKind });
    return { id, purpose, label: ALL_PURPOSES[purpose], ref: r || null, expiresAt: at + WINDOW_MS };
  }

  // The live window, or 428 with what the prompt needs. `fulfilment`: a booking's contact details, where the prompt
  // offers the fulfilment purpose prefilled with the booking's reference.
  function requireWindow(s, kind, id, { fulfilment = null } = {}) {
    const w = live(s, kind, id, { fulfilment: !!fulfilment });
    if (w) return { ...w, label: ALL_PURPOSES[w.purpose] };
    throw new HttpError(428, 'Choose why you need this record before opening it.', { purposeRequired: true, subjectKind: kind, subjectId: String(id),
      purposes: fulfilment ? { [FULFIL]: FULFIL_LABEL, ...PURPOSES } : PURPOSES, ...(fulfilment ? { suggested: { purpose: FULFIL, ref: fulfilment.ref } } : {}) });
  }

  // Recent windows on a record (who looked and why), for the record's own page. Staff names, never shown to customers.
  function recent(kind, id, limit = 20) {
    const names = Object.fromEntries(db.all('SELECT id, name FROM staff').map(x => [x.id, x.name]));
    return db.all('SELECT staff_id, purpose, ref, at, expires_at FROM sensitive_access WHERE subject_kind = ? AND subject_id = ? ORDER BY at DESC LIMIT ?', kind, String(id), limit)
      .map(r => ({ by: names[r.staff_id] || 'Staff', purpose: r.purpose, label: ALL_PURPOSES[r.purpose], ref: r.ref, at: r.at, live: r.expires_at > clock() }));
  }

  return { open, requireWindow, live, recent };
}
