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
  purpose TEXT NOT NULL CHECK (purpose IN ('customer_request','payment_investigation','safeguarding','legal_request','fraud_check','quality_check')),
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
export const WINDOW_MS = 30 * 60e3;
export const SUBJECTS = ['tenant', 'landlord'];

// "jordan.ellis@example.com" -> "j•••@example.com"
export const mask = email => {
  const [u, d] = String(email || '').split('@');
  return d ? `${u.slice(0, 1)}•••@${d}` : '';
};
// Readonly lists: initials instead of a person's name.
export const initials = name => String(name || '').split(/\s+/).filter(Boolean).slice(0, 3).map(w => w[0].toUpperCase() + '.').join(' ');

export function makePrivacy(db, { ops, exists, clock = now }) {
  db.exec(SCHEMA);
  const live = (s, kind, id) => db.get('SELECT * FROM sensitive_access WHERE staff_id = ? AND subject_kind = ? AND subject_id = ? AND expires_at > ? ORDER BY at DESC LIMIT 1', s.id, kind, String(id), clock());

  // Opens (or renews) a 30-minute window for one record.
  function open(s, { subjectKind, subjectId, purpose, ref, note } = {}) {
    if (!SUBJECTS.includes(subjectKind)) throw bad('Choose a tenant or a landlord record.');
    if (!PURPOSES[purpose]) throw bad(`Choose why you need this record: ${Object.values(PURPOSES).join(', ')}.`);
    const r = String(ref || '').trim().slice(0, 80), n = String(note || '').trim().slice(0, 300);
    if (purpose === 'customer_request' && !r) throw bad('For a support request, give the case or conversation reference.');
    if (r && /^case_/.test(r) && !db.get('SELECT id FROM cases WHERE id = ?', r)) throw bad('That case was not found.');
    if (!exists(subjectKind, String(subjectId || ''))) throw notFound();
    const id = 'acc_' + uid(), at = clock();
    db.run('INSERT INTO sensitive_access (id, staff_id, subject_kind, subject_id, purpose, ref, note, at, expires_at) VALUES (?,?,?,?,?,?,?,?,?)', id, s.id, subjectKind, String(subjectId), purpose, r || null, n || null, at, at + WINDOW_MS);
    ops.audit(s.id, 'access.open', String(subjectId), `${PURPOSES[purpose]}${r ? ` · ref ${r}` : ''}${n ? ` · ${n}` : ''}`, null, { purpose, subjectKind });
    return { id, purpose, label: PURPOSES[purpose], ref: r || null, expiresAt: at + WINDOW_MS };
  }

  // The live window, or 428 with what the prompt needs.
  function requireWindow(s, kind, id) {
    const w = live(s, kind, id);
    if (w) return { ...w, label: PURPOSES[w.purpose] };
    throw new HttpError(428, 'Choose why you need this record before opening it.', { purposeRequired: true, subjectKind: kind, subjectId: String(id), purposes: PURPOSES });
  }

  // Recent windows on a record (who looked and why), for the record's own page. Staff names, never shown to customers.
  function recent(kind, id, limit = 20) {
    const names = Object.fromEntries(db.all('SELECT id, name FROM staff').map(x => [x.id, x.name]));
    return db.all('SELECT staff_id, purpose, ref, at, expires_at FROM sensitive_access WHERE subject_kind = ? AND subject_id = ? ORDER BY at DESC LIMIT ?', kind, String(id), limit)
      .map(r => ({ by: names[r.staff_id] || 'Staff', purpose: r.purpose, label: PURPOSES[r.purpose], ref: r.ref, at: r.at, live: r.expires_at > clock() }));
  }

  return { open, requireWindow, live, recent };
}
