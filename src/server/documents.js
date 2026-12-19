// Tenancy documents, starting with the check-in and check-out inventory reports. The landlord uploads;
// the tenant of that tenancy can open the current version. Files are checked by their contents, not
// their name, and earlier versions are kept for the landlord once a tenancy is active.
import { now, fD } from '../shared/domain.js';
import { uid, bad, notFound, conflict } from './repo.js';

export const DOC_KINDS = { checkin: 'Check-in report', checkout: 'Check-out report', policy: 'Insurance policy schedule', insurer: 'Insurer notification evidence' };
// Tenants only ever see their inventory reports, never the landlord's insurance papers.
const TENANT_KINDS = ['checkin', 'checkout'];
export const MAX_DOC_BYTES = 5 * 1024 * 1024;
const TYPES = [
  ['application/pdf', b => b.subarray(0, 5).toString('latin1') === '%PDF-'],
  ['image/jpeg', b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['image/png', b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ['image/webp', b => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP'],
];
const EXT = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
// A safe display name: no paths or control characters, and the extension that matches the contents.
const cleanName = (name, mime) => {
  const base = String(name || 'report').split(/[\\/]/).pop().replace(/[\x00-\x1f"<>|:*?]/g, '').trim().slice(0, 100) || 'report';
  return base.toLowerCase().endsWith(EXT[mime]) || (mime === 'image/jpeg' && /\.jpe?g$/i.test(base)) ? base : base.replace(/\.[a-z0-9]{1,5}$/i, '') + EXT[mime];
};

export function makeDocuments(db, repo, { outbox } = {}) {
  const meta = r => ({ id: r.id, kind: r.kind, name: r.name, mime: r.mime, size: r.size, status: r.status, by: r.uploaded_by, t: r.created_at });
  const list = (tid, { tenant = false } = {}) =>
    db.all(`SELECT id, kind, name, mime, size, status, uploaded_by, created_at FROM documents WHERE tenancy_id = ? ${tenant ? "AND status = 'current' AND kind IN ('checkin','checkout')" : ''} ORDER BY created_at DESC`, tid).map(meta);

  function upload(user, tid, body) {
    const kind = String(body.kind || '');
    if (!DOC_KINDS[kind]) throw bad('Choose which report this is.');
    const raw = String(body.data || '').replace(/^data:[^,]*,/, '');
    if (!raw || !/^[A-Za-z0-9+/=\s]+$/.test(raw)) throw bad('The file could not be read. Try again.');
    const buf = Buffer.from(raw, 'base64');
    if (!buf.length) throw bad('The file is empty.');
    if (buf.length > MAX_DOC_BYTES) throw bad('The file is larger than 5 MB. Save the report as a smaller PDF, or upload the key pages.');
    const type = TYPES.find(([, test]) => test(buf));
    if (!type) throw bad('Upload the report as a PDF, or as a JPEG, PNG or WebP photo.');
    const mime = type[0], name = cleanName(body.name, mime), id = uid();
    repo.mutate(tid, t => {
      if (!['draft', 'active'].includes(t.status)) throw bad('Documents can be added while the tenancy is being set up or is active.');
      // While setting up, a new upload simply replaces the old one. Once active, the old one is kept for the landlord.
      if (t.status === 'draft') db.run(`DELETE FROM documents WHERE tenancy_id = ? AND kind = ?`, tid, kind);
      else db.run(`UPDATE documents SET status = 'superseded' WHERE tenancy_id = ? AND kind = ? AND status = 'current'`, tid, kind);
      db.run(`INSERT INTO documents (id, org_id, tenancy_id, kind, name, mime, size, data, status, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?, 'current', ?, ?)`,
        id, t.orgId, tid, kind, name, mime, buf.length, buf.toString('base64'), user.name, now());
      const forTenant = TENANT_KINDS.includes(kind);
      repo.audit({ orgId: t.orgId, tid, actor: user.name, text: `${DOC_KINDS[kind]} uploaded: ${name}.${forTenant && t.status === 'active' ? ' The tenant can now open it in RentWatch.' : ''}`, vis: forTenant ? 'shared' : 'internal', rev: t.rev });
      if (forTenant && t.status === 'active' && t.tenantUser && t.tenant.email) outbox?.enqueue({ orgId: t.orgId, tid, kind: 'document', channel: 'email', recipient: t.tenant.email,
        subject: `${DOC_KINDS[kind]} added`, body: `Your landlord added the ${DOC_KINDS[kind].toLowerCase()}. You can read it in RentWatch and comment if anything is wrong.`, dedupe: 'doc:' + id });
    });
    return { id, name, mime, size: buf.length };
  }

  // The tenant only ever gets the current version of a document on their own tenancy.
  function get(user, tid, docId) {
    const r = db.get('SELECT * FROM documents WHERE id = ? AND tenancy_id = ?', docId, tid);
    if (!r || (user.role === 'tenant' && (r.status !== 'current' || !TENANT_KINDS.includes(r.kind)))) throw notFound();
    return { ...meta(r), data: r.data };
  }

  function remove(user, tid, docId) {
    repo.mutate(tid, t => {
      const r = db.get('SELECT * FROM documents WHERE id = ? AND tenancy_id = ?', docId, tid);
      if (!r) throw notFound();
      if (t.status !== 'draft') throw conflict('Once the tenancy is active, upload a replacement instead. The earlier version is kept.');
      db.run('DELETE FROM documents WHERE id = ?', docId);
      repo.audit({ orgId: t.orgId, tid, actor: user.name, text: `${DOC_KINDS[r.kind]} removed during setup: ${r.name}.`, rev: t.rev });
    });
    return { ok: true };
  }

  return { list, upload, get, remove };
}
