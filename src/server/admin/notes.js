// Internal staff notes on a landlord or a tenant (docs/admin/PLAN.md, sections 2.4 and 3.2). Never shown to the
// customer. Adding one, reading them and deleting one are audited; deleting is a soft delete by its author or a manager.
import { uid, bad, notFound, HttpError } from '../repo.js';
import { now } from '../../shared/domain.js';
import { need, can } from './policy.js';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS staff_notes (
  id TEXT PRIMARY KEY, subject_kind TEXT NOT NULL, subject_id TEXT NOT NULL, text TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0, author TEXT NOT NULL, created_at INTEGER NOT NULL, deleted_at INTEGER, deleted_by TEXT
);
CREATE INDEX IF NOT EXISTS staff_notes_subject ON staff_notes(subject_kind, subject_id, created_at);
`;
export const NOTE_MAX = 2000;
// Who may read the notes of each kind of record: the same people who may open the record.
const DETAIL_CAP = { landlord: 'landlords.detail', tenant: 'tenants.detail', request: 'inventory.read' };

export function makeNotes(db, { ops, exists, clock = now }) {
  db.exec(SCHEMA);
  const parse = subject => {
    const [kind, ...rest] = String(subject || '').split(':'), id = rest.join(':');
    if (!DETAIL_CAP[kind] || !id) throw bad('Name the record as landlord:<id>, tenant:<id> or request:<id>.');
    return { kind, id };
  };
  const names = () => Object.fromEntries(db.all('SELECT id, name FROM staff').map(x => [x.id, x.name]));

  function list(s, subject) {
    const { kind, id } = parse(subject);
    need(ops, s, 'notes.read'); need(ops, s, DETAIL_CAP[kind]);
    if (!exists(kind, id)) throw notFound();
    const n = names();
    const rows = db.all('SELECT * FROM staff_notes WHERE subject_kind = ? AND subject_id = ? AND deleted_at IS NULL ORDER BY pinned DESC, created_at DESC LIMIT 200', kind, id);
    ops.audit(s.id, 'note.read', id, `${rows.length} note(s)`, null, { subjectKind: kind });
    return { notes: rows.map(r => ({ id: r.id, text: r.text, pinned: !!r.pinned, by: n[r.author] || 'Staff', mine: r.author === s.id, at: r.created_at,
      canDelete: r.author === s.id || can(s, 'notes.delete_any') })), canWrite: can(s, 'notes.write') };
  }
  function add(s, { subject, text, pinned = false } = {}) {
    const { kind, id } = parse(subject);
    need(ops, s, 'notes.write'); need(ops, s, DETAIL_CAP[kind]);
    if (!exists(kind, id)) throw notFound();
    const t = String(text || '').trim();
    if (!t) throw bad('Write the note first.');
    if (t.length > NOTE_MAX) throw bad(`Keep a note under ${NOTE_MAX.toLocaleString('en-GB')} characters.`);
    const nid = 'note_' + uid();
    db.run('INSERT INTO staff_notes (id, subject_kind, subject_id, text, pinned, author, created_at) VALUES (?,?,?,?,?,?,?)', nid, kind, id, t, pinned ? 1 : 0, s.id, clock());
    ops.audit(s.id, 'note.add', id, `${t.length} characters${pinned ? ', pinned' : ''}`, null, { subjectKind: kind });
    return { id: nid };
  }
  function remove(s, noteId, { reason } = {}) {
    ops.requireStaff(s);
    const r = db.get('SELECT * FROM staff_notes WHERE id = ? AND deleted_at IS NULL', noteId);
    if (!r) throw notFound();
    need(ops, s, DETAIL_CAP[r.subject_kind]);
    if (r.author !== s.id && !can(s, 'notes.delete_any')) throw new HttpError(403, 'Only the author or a manager can delete a note.');
    if (r.author !== s.id && !String(reason || '').trim()) throw bad("Give the reason for deleting a colleague's note.");
    db.run('UPDATE staff_notes SET deleted_at = ?, deleted_by = ? WHERE id = ?', clock(), s.id, noteId);
    ops.audit(s.id, 'note.delete', r.subject_id, String(reason || 'deleted by its author').slice(0, 300), null, { subjectKind: r.subject_kind });
    return { ok: true };
  }
  return { list, add, remove };
}
