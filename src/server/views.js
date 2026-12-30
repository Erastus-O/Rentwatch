// Who has viewed a tenant's details (Founder, 30 Dec 2026: "Record all views"). The server writes one line each time
// the landlord (or a member of the landlord's organisation) or RentWatch staff open the tenancy, one of the tenant's
// documents, the rent statement or a receipt. The tenant sees the list in Settings, Audit log, merged with the
// verification access log (src/server/verification.js, viewsOf), newest first.
//
// Never logged: the tenant's own views, background jobs, the landlord's portfolio list and dashboard summaries.
// The same person opening the same thing within 30 minutes counts once. Staff are shown as "RentWatch staff" only;
// their identity stays in the staff audit (ops.audit). Lines are kept as long as the tenancy record and deleted with it.
import { now } from '../shared/domain.js';
import { uid } from './repo.js';

export const VIEW_DEDUPE_MS = 30 * 60e3;
export const VIEWS_SHOWN = 200;
export const STAFF_LABEL = 'RentWatch staff';
export const LANDLORD_LABEL = 'Your landlord';

// The table tenant_views is part of the core schema (src/server/db.js), created on start-up for both drivers.

// "Gas safety record" -> "gas safety record"; "Electrical safety report (EICR)" keeps its capitals.
const lowerFirst = s => String(s).charAt(0).toLowerCase() + String(s).slice(1);
export const docWhat = (label, name, { repairPhoto = false } = {}) =>
  repairPhoto ? `Opened a photo you added to a repair: ${name}` : `Opened your ${lowerFirst(label)}: ${name}`;

export function makeViewLog(db, { clock = now } = {}) {
  const tenancyOrg = tid => db.get('SELECT t.org_id, o.owner_id FROM tenancies t JOIN orgs o ON o.id = t.org_id WHERE t.id = ?', String(tid));

  function write(tid, role, actorId, actorName, what) {
    const at = clock();
    if (db.get('SELECT id FROM tenant_views WHERE tenancy_id = ? AND actor_id = ? AND what = ? AND at > ?', tid, actorId, what, at - VIEW_DEDUPE_MS)) return false;
    db.run('INSERT INTO tenant_views (id, tenancy_id, at, actor_role, actor_id, actor_name, what) VALUES (?,?,?,?,?,?,?)', uid(), tid, at, role, actorId, String(actorName || '').slice(0, 120), String(what).slice(0, 300));
    return true;
  }

  // A member of the tenancy's landlord organisation. Anyone else (another landlord, the tenant) writes nothing.
  function landlord(user, tid, what) {
    if (user?.role !== 'owner') return false;
    const r = tenancyOrg(tid);
    if (!r || r.org_id !== user.org_id) return false;
    return write(String(tid), 'landlord', user.id, user.name, what);
  }
  // A RentWatch staff member: kept by role only for the tenant.
  function staff(s, tid, what) {
    if (!s?.id || !tenancyOrg(tid)) return false;
    return write(String(tid), 'staff', s.id, STAFF_LABEL, what);
  }

  // The tenant's list: this log plus any extra lines (the verification access log), newest first, plain words.
  // The organisation's owner is "Your landlord"; another member of the organisation is shown by their name.
  function forTenant(tid, extra = []) {
    const r = tenancyOrg(tid);
    const own = db.all('SELECT at, actor_role, actor_id, actor_name, what FROM tenant_views WHERE tenancy_id = ? ORDER BY at DESC LIMIT ?', String(tid), VIEWS_SHOWN)
      .map(v => ({ at: v.at, role: v.actor_role, actorId: v.actor_id, actorName: v.actor_name, what: v.what }));
    return own.concat(extra).sort((a, b) => b.at - a.at).slice(0, VIEWS_SHOWN).map(v => ({
      at: v.at, what: v.what,
      who: v.role === 'staff' ? STAFF_LABEL : !r || v.actorId === r.owner_id ? LANDLORD_LABEL : v.actorName || LANDLORD_LABEL,
    }));
  }

  // With the tenancy (inside the deletion's transaction).
  const purge = tid => Number(db.run('DELETE FROM tenant_views WHERE tenancy_id = ?', String(tid)).changes);

  return { landlord, staff, forTenant, purge };
}
