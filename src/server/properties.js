// Properties: a building or house a landlord owns. Each tenancy is one home inside a property
// (a flat, a room, or the whole house). Tenancies keep their own copy of the full address, so
// statements, notices and history read the same even if the property record changes later.
import { now, splitAddress, homeAddress, normPC, UK_POSTCODE, PROPERTY_KINDS } from '../shared/domain.js';
import { uid, bad, notFound } from './repo.js';

const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const LICENSING = ['none', 'selective', 'additional', 'mandatory'];

// Validates the editable fields of a property.
export function cleanProperty(d, prev = {}) {
  const p = { ...prev };
  p.address = str(d.address ?? prev.address, 200);
  if (!p.address) throw bad('Enter the property address, for example "88 Kirkstall Road, Leeds".');
  p.postcode = str(d.postcode ?? prev.postcode, 10).toUpperCase().replace(/\s+/g, ' ');
  if (!UK_POSTCODE.test(p.postcode)) throw bad('Enter a valid UK postcode.');
  if (!/\s/.test(p.postcode)) p.postcode = p.postcode.slice(0, -3) + ' ' + p.postcode.slice(-3);
  p.kind = str(d.kind ?? prev.kind ?? 'house', 20);
  if (!PROPERTY_KINDS.some(k => k[0] === p.kind)) throw bad('Choose the type of property.');
  p.authority = str(d.authority ?? prev.authority, 120);
  p.licensing = str(d.licensing ?? prev.licensing ?? 'none', 20);
  if (!LICENSING.includes(p.licensing)) throw bad('Choose a licensing option.');
  p.name = str(d.name ?? prev.name, 80);
  p.notes = str(d.notes ?? prev.notes, 1000);
  return p;
}

export function makeProperties(db, repo) {
  const row = r => ({ ...JSON.parse(r.doc), id: r.id, created: r.created_at });
  const list = orgId => db.all('SELECT * FROM properties WHERE org_id = ? ORDER BY created_at', orgId).map(row);
  const get = (orgId, id) => { const r = db.get('SELECT * FROM properties WHERE id = ? AND org_id = ?', id, orgId); return r ? row(r) : null; };

  function insert(orgId, doc) {
    const dup = list(orgId).find(p => normPC(p.postcode) === normPC(doc.postcode) && p.address.toLowerCase() === doc.address.toLowerCase());
    if (dup) throw bad('You already have this property. Add the new home to it instead.');
    const id = uid(), ts = now();
    db.run('INSERT INTO properties (id, org_id, doc, created_at, updated_at) VALUES (?,?,?,?,?)', id, orgId, JSON.stringify(doc), ts, ts);
    return id;
  }

  function create(user, body) {
    if (user.role !== 'owner') throw notFound();
    return { id: insert(user.org_id, cleanProperty(body)) };
  }

  // Editing a property updates the address on its homes that are still being set up or are active,
  // and records the change on each one.
  function update(user, id, body) {
    if (user.role !== 'owner') throw notFound();
    const p = get(user.org_id, id);
    if (!p) throw notFound();
    const { id: _, created, ...prev } = p;
    const doc = cleanProperty(body, prev);
    const other = list(user.org_id).find(x => x.id !== id && normPC(x.postcode) === normPC(doc.postcode) && x.address.toLowerCase() === doc.address.toLowerCase());
    if (other) throw bad('Another of your properties already has this address.');
    db.tx(() => {
      db.run('UPDATE properties SET doc = ?, updated_at = ? WHERE id = ?', JSON.stringify(doc), now(), id);
      const tids = db.all(`SELECT id, doc FROM tenancies WHERE org_id = ? AND status IN ('draft','active')`, user.org_id)
        .filter(r => JSON.parse(r.doc).propertyId === id).map(r => r.id);
      for (const tid of tids) repo.mutate(tid, t => {
        const before = t.address;
        Object.assign(t, { address: homeAddress(t.unit, doc.address), postcode: doc.postcode, authority: doc.authority, licensing: doc.licensing });
        if (before !== t.address) t.rev++;
        repo.audit({ orgId: t.orgId, tid: t.id, actor: user.name, text: `Property details updated${before !== t.address ? `: address now ${t.address}, ${t.postcode}` : ''}.`, rev: t.rev });
      });
    });
    return { ok: true };
  }

  // Gives every tenancy without a property one, grouping homes that share a building and postcode.
  // Safe to run at every start: tenancies already linked are left alone.
  function migrate() {
    const rows = db.all('SELECT id, org_id, doc FROM tenancies');
    db.tx(() => {
      for (const r of rows) {
        const doc = JSON.parse(r.doc);
        if (doc.propertyId || !doc.address) continue;
        const { unit, building } = splitAddress(doc.address);
        let p = list(r.org_id).find(x => normPC(x.postcode) === normPC(doc.postcode) && x.address.toLowerCase() === building.toLowerCase());
        if (!p) {
          const pc = UK_POSTCODE.test(doc.postcode || '') ? doc.postcode : '';
          if (!pc) continue; // left for the landlord to link during setup
          const id = insert(r.org_id, { address: building, postcode: pc.toUpperCase(), kind: unit ? 'flats' : 'house', authority: doc.authority || '', licensing: doc.licensing || 'none', name: '', notes: '' });
          p = { id };
        }
        db.run('UPDATE tenancies SET doc = ? WHERE id = ?', JSON.stringify({ ...doc, propertyId: p.id, unit }), r.id);
      }
    });
  }

  return { list, get, insert, create, update, migrate };
}
