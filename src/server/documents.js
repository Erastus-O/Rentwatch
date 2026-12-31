// Tenancy documents: the inventory reports, the tenancy's evidence (gas safety record, EICR, EPC and so on) and
// the landlord's insurance papers. The landlord uploads; the tenant of that tenancy can open the current version of
// every document except the insurance papers, and is told each time one is added or replaced. Files are checked by
// their contents, not their name, and earlier versions are kept for the landlord once a tenancy is active.
import { now, fD, contactRestricted } from '../shared/domain.js';
import { uid, bad, notFound, conflict } from './repo.js';
import { notifyOwner } from './settings.js';

export const EVID_DOC_KINDS = { terms: 'Written terms or information sheet', deposit: 'Deposit protection certificate and prescribed information', gas: 'Gas safety record', eicr: 'Electrical safety report (EICR)', epc: 'Energy performance certificate', alarms: 'Smoke and CO alarm test record', licence: 'Property licence' };
export const DOC_KINDS = { checkin: 'Check-in report', midterm: 'Mid-tenancy check report', checkout: 'Check-out report', ...EVID_DOC_KINDS, policy: 'Insurance policy schedule', insurer: 'Insurer notification evidence' };
// Tenants see their inventory reports and the tenancy's evidence, never the landlord's insurance papers.
export const TENANT_KINDS = ['checkin', 'midterm', 'checkout', ...Object.keys(EVID_DOC_KINDS)];
// Each repair can have its own report or photos (repair-<id>), kept for the landlord.
export const docLabel = kind => DOC_KINDS[kind] || (/^repair-[A-Za-z0-9_-]{6,24}$/.test(kind) ? 'Repair report' : /^repairphoto-[A-Za-z0-9_-]{6,24}$/.test(kind) ? 'Repair photo' : null);
// Photos a tenant adds to a repair they reported: the landlord and that tenant can see them.
export const isRepairPhoto = kind => /^repairphoto-/.test(String(kind));
export const MAX_REPAIR_PHOTOS = 6;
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
  const meta = r => ({ id: r.id, kind: r.kind, name: r.name, mime: r.mime, size: r.size, status: r.status, by: r.uploaded_by, t: r.created_at, notified: r.notified_at || null });
  const list = (tid, { tenant = false } = {}) =>
    db.all(`SELECT id, kind, name, mime, size, status, uploaded_by, created_at, notified_at FROM documents WHERE tenancy_id = ? ${tenant ? `AND status = 'current' AND (kind IN (${TENANT_KINDS.map(k => `'${k}'`).join(',')}) OR kind LIKE 'repairphoto-%')` : ''} ORDER BY created_at DESC`, tid).map(meta);

  // `byRentWatch`: RentWatch staff attach the report of an inventory RentWatch carried out (admin Inventory & repairs);
  // the tenant's notice then says RentWatch added it, not their landlord.
  function upload(user, tid, body, { byRentWatch = false } = {}) {
    const kind = String(body.kind || '');
    if (!docLabel(kind)) throw bad('Choose which document this is.');
    const raw = String(body.data || '').replace(/^data:[^,]*,/, '');
    if (!raw || !/^[A-Za-z0-9+/=\s]+$/.test(raw)) throw bad('The file could not be read. Try again.');
    const buf = Buffer.from(raw, 'base64');
    if (!buf.length) throw bad('The file is empty.');
    if (buf.length > MAX_DOC_BYTES) throw bad('The file is larger than 5 MB. Save it as a smaller PDF, or upload the key pages.');
    const type = TYPES.find(([, test]) => test(buf));
    if (!type) throw bad('Upload a PDF, or a JPEG, PNG or WebP photo.');
    const mime = type[0], name = cleanName(body.name, mime), id = uid();
    repo.mutate(tid, t => {
      if (!['draft', 'active'].includes(t.status)) throw bad('Documents can be added while the tenancy is being set up or is active.');
      // While setting up, a new upload simply replaces the old one. Once active, the old one is kept for the landlord.
      const replaced = db.get(`SELECT name FROM documents WHERE tenancy_id = ? AND kind = ? AND status = 'current'`, tid, kind);
      if (t.status === 'draft') db.run(`DELETE FROM documents WHERE tenancy_id = ? AND kind = ?`, tid, kind);
      else db.run(`UPDATE documents SET status = 'superseded' WHERE tenancy_id = ? AND kind = ? AND status = 'current'`, tid, kind);
      db.run(`INSERT INTO documents (id, org_id, tenancy_id, kind, name, mime, size, data, status, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?, 'current', ?, ?)`,
        id, t.orgId, tid, kind, name, mime, buf.length, buf.toString('base64'), user.name, now());
      const forTenant = TENANT_KINDS.includes(kind), label = docLabel(kind);
      repo.audit({ orgId: t.orgId, tid, actor: user.name, text: `${label} ${replaced ? 'replaced' : 'uploaded'}: ${name}.${forTenant && t.status === 'active' ? ' The tenant has been told and can open it in RentWatch.' : ''}`, vis: forTenant ? 'shared' : 'internal', rev: t.rev });
      // Every new or replaced document the tenant can see is announced to them: always in their RentWatch
      // notifications, and by email unless contact is paused or restricted.
      if (forTenant && t.status === 'active') {
        const title = `${label} ${replaced ? 'updated' : 'added'}`;
        const who = byRentWatch ? 'RentWatch has' : 'Your landlord has';
        const body = replaced
          ? `${who} replaced the ${label.toLowerCase()} with a new version (${name}). Open it in RentWatch under Your documents. Tell your landlord if anything in it is wrong.`
          : `${who} added the ${label.toLowerCase()} (${name}). Open it in RentWatch under Your documents. Tell your landlord if anything in it is wrong.`;
        (t.notices = t.notices || []).push({ id: uid(), kind: 'document', title, body, t: now(), read: false, doc: id });
        if (t.tenant.email && !contactRestricted(t)) outbox?.enqueue({ orgId: t.orgId, tid, kind: 'document', channel: 'email', recipient: t.tenant.email, subject: title, body, dedupe: 'doc:' + id });
        db.run(`UPDATE documents SET notified_at = ? WHERE id = ?`, now(), id);
        t.rev++;
      }
    });
    return { id, name, mime, size: buf.length };
  }

  // The tenant only ever gets the current version of a document on their own tenancy.
  function get(user, tid, docId) {
    const r = db.get('SELECT * FROM documents WHERE id = ? AND tenancy_id = ?', docId, tid);
    if (!r || (user.role === 'tenant' && (r.status !== 'current' || !(TENANT_KINDS.includes(r.kind) || isRepairPhoto(r.kind))))) throw notFound();
    return { ...meta(r), data: r.data };
  }

  function remove(user, tid, docId) {
    repo.mutate(tid, t => {
      const r = db.get('SELECT * FROM documents WHERE id = ? AND tenancy_id = ?', docId, tid);
      if (!r) throw notFound();
      if (t.status !== 'draft') throw conflict('Once the tenancy is active, upload a replacement instead. The earlier version is kept.');
      db.run('DELETE FROM documents WHERE id = ?', docId);
      repo.audit({ orgId: t.orgId, tid, actor: user.name, text: `${docLabel(r.kind)} removed during setup: ${r.name}.`, rev: t.rev });
    });
    return { ok: true };
  }

  // The tenant adds a photo to a repair they reported, while it's still open. Photos only, checked by their
  // contents; each is kept (none replace another), up to six per repair. The landlord is told.
  function addRepairPhoto(user, tid, repId, body) {
    const raw = String(body.data || '').replace(/^data:[^,]*,/, '');
    if (!raw || !/^[A-Za-z0-9+/=\s]+$/.test(raw)) throw bad('The photo could not be read. Try again.');
    const buf = Buffer.from(raw, 'base64');
    if (!buf.length) throw bad('The photo is empty.');
    if (buf.length > MAX_DOC_BYTES) throw bad('The photo is larger than 5 MB. Take a smaller one, or crop it.');
    const type = TYPES.find(([, test]) => test(buf));
    if (!type || !type[0].startsWith('image/')) throw bad('Add a photo: JPEG, PNG or WebP.');
    const mime = type[0], name = cleanName(body.name || 'photo', mime), id = uid(), kind = 'repairphoto-' + repId;
    repo.mutate(tid, t => {
      const r = (t.repairs || []).find(x => x.id === repId);
      if (!r || !r.reported) throw notFound();
      if (!['reported', 'booked', 'approved', 'quoted'].includes(r.status)) throw conflict('Photos can be added while the repair is open.');
      if (db.get(`SELECT COUNT(*) n FROM documents WHERE tenancy_id = ? AND kind = ? AND status = 'current'`, tid, kind).n >= MAX_REPAIR_PHOTOS) throw conflict(`A repair can have up to ${MAX_REPAIR_PHOTOS} photos.`);
      db.run(`INSERT INTO documents (id, org_id, tenancy_id, kind, name, mime, size, data, status, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?, 'current', ?, ?)`,
        id, t.orgId, tid, kind, name, mime, buf.length, buf.toString('base64'), user.name, now());
      repo.audit({ orgId: t.orgId, tid, actor: user.name, text: `Tenant added a photo to the repair report: ${name}.`, vis: 'shared', rev: t.rev });
      notifyOwner(db, outbox, t.orgId, 'inventory', { tid, subject: `Repair photo from ${t.tenant.name}`, body: 'Open RentWatch to see it with the repair.', dedupe: 'repphoto:' + id });
      t.rev++;
    });
    return { id, name, mime, size: buf.length };
  }

  return { list, upload, get, remove, addRepairPhoto };
}
