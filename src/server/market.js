// Marketplace: landlords advertise homes to rent; tenants browse live adverts and send enquiries.
// A listing belongs to a landlord's organisation, not to a tenancy, so it lives in its own table.
import { now, T0, pence, isISODate, gbp, listingProblems, PROPERTY_TYPES, FURNISHING, EPC_BANDS, TAX_BANDS } from '../shared/domain.js';
import { uid, bad, notFound, conflict, HttpError } from './repo.js';

const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const PHOTO_MAX = 1_000_000; // characters of data URL, about 750 KB of image
const PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

export function makeMarket(db, { outbox } = {}) {
  const rowToListing = (r, { withOrg = false } = {}) => {
    const l = { ...JSON.parse(r.doc), id: r.id, status: r.status, photo: !!r.photo, photoV: r.updated_at, created: r.created_at, published: r.published_at, updated: r.updated_at };
    if (withOrg) l.landlord = db.get('SELECT name FROM orgs WHERE id = ?', r.org_id)?.name || '';
    return l;
  };
  const rowToEnquiry = r => ({ id: r.id, listingId: r.listing_id, kind: r.kind, name: r.name, email: r.email || '', phone: r.phone || '', message: r.message,
    preferred: r.preferred || '', status: r.status, reply: r.reply || '', repliedAt: r.replied_at, t: r.created_at });

  function own(user, id) {
    const r = db.get('SELECT * FROM listings WHERE id = ?', id);
    if (!r || user.role !== 'owner' || r.org_id !== user.org_id) throw notFound();
    return r;
  }

  // Validates and normalises the editable fields. Missing fields are allowed in a draft;
  // listingProblems() decides whether it can go live.
  function clean(body, prev = {}) {
    const has = k => Object.prototype.hasOwnProperty.call(body, k);
    const l = { ...prev };
    if (has('title')) l.title = str(body.title, 90);
    if (has('type')) { if (body.type && !PROPERTY_TYPES.some(x => x[0] === body.type)) throw bad('Choose a valid type of home.'); l.type = body.type || ''; }
    if (has('area')) l.area = str(body.area, 80);
    if (has('district')) l.district = str(body.district, 4).toUpperCase().replace(/\s/g, '');
    if (has('bedrooms')) { const n = body.bedrooms === '' ? null : Number(body.bedrooms); if (n !== null && !(Number.isInteger(n) && n >= 0 && n <= 20)) throw bad('Enter bedrooms as a whole number from 0 to 20.'); l.bedrooms = n; }
    if (has('bathrooms')) { const n = body.bathrooms === '' ? null : Number(body.bathrooms); if (n !== null && !(Number.isInteger(n) && n >= 0 && n <= 10)) throw bad('Enter bathrooms as a whole number from 0 to 10.'); l.bathrooms = n; }
    for (const [k, msg] of [['rent', 'Enter the monthly rent in pounds.'], ['deposit', 'Enter the deposit in pounds.'], ['holding', 'Enter the holding deposit in pounds.']]) {
      if (!has(k)) continue;
      if (body[k] === '' || body[k] == null) { l[k] = 0; continue; }
      const p = typeof body[k] === 'number' ? body[k] : pence(body[k]);
      if (!Number.isFinite(p) || p < 0 || p > 10_000_000) throw bad(msg);
      l[k] = p;
    }
    if (has('available')) { const d = str(body.available, 10); if (d && !isISODate(d)) throw bad('Enter a valid available date.'); l.available = d; }
    if (has('furnished')) { if (body.furnished && !FURNISHING.some(x => x[0] === body.furnished)) throw bad('Choose how the home is furnished.'); l.furnished = body.furnished || 'unfurnished'; }
    if (has('epc')) { if (body.epc && !EPC_BANDS.includes(body.epc)) throw bad('Choose an EPC rating from A to G.'); l.epc = body.epc || ''; }
    if (has('councilTax')) { if (body.councilTax && !TAX_BANDS.includes(body.councilTax)) throw bad('Choose a council tax band from A to H.'); l.councilTax = body.councilTax || ''; }
    if (has('bills')) l.bills = body.bills === true || body.bills === '1';
    if (has('features')) l.features = (Array.isArray(body.features) ? body.features : String(body.features || '').split(',')).map(x => str(x, 40)).filter(Boolean).slice(0, 12);
    if (has('description')) l.description = str(body.description, 3000);
    if (has('tenancyId')) l.tenancyId = str(body.tenancyId, 40) || null;
    return l;
  }

  function create(user, body) {
    if (user.role !== 'owner') throw notFound();
    const id = uid(), ts = now();
    const doc = clean({ furnished: 'unfurnished', bills: false, features: [], ...body }, { title: '', type: '', area: '', district: '', bedrooms: null, bathrooms: null, rent: 0, deposit: 0, holding: 0, available: '', epc: '', councilTax: '', description: '', tenancyId: null });
    if (doc.tenancyId && !db.get('SELECT id FROM tenancies WHERE id = ? AND org_id = ?', doc.tenancyId, user.org_id)) doc.tenancyId = null;
    db.run('INSERT INTO listings (id, org_id, status, doc, created_at, updated_at) VALUES (?,?,?,?,?,?)', id, user.org_id, 'draft', JSON.stringify(doc), ts, ts);
    return { id };
  }

  function update(user, id, body) {
    const r = own(user, id);
    if (r.status === 'let' || r.status === 'withdrawn') throw conflict('Reopen this listing as a draft before editing it.');
    const doc = clean(body, JSON.parse(r.doc));
    // A live advert stays live only while it still meets every rule.
    if (r.status === 'live') { const p = listingProblems(doc); if (p.length) throw bad('This change would break the advert rules: ' + p[0]); }
    db.run('UPDATE listings SET doc = ?, updated_at = ? WHERE id = ?', JSON.stringify(doc), now(), id);
    return { ok: true };
  }

  function setPhoto(user, id, body) {
    const r = own(user, id);
    const photo = body.photo == null || body.photo === '' ? null : String(body.photo);
    if (photo && (photo.length > PHOTO_MAX || !PHOTO_RE.test(photo))) throw bad('Use a JPEG, PNG or WebP photo under about 750 KB.');
    db.run('UPDATE listings SET photo = ?, updated_at = ? WHERE id = ?', photo, now(), r.id);
    return { ok: true };
  }

  function photo(user, id) {
    const r = db.get('SELECT org_id, status, photo FROM listings WHERE id = ?', id);
    if (!r || (r.status !== 'live' && !(user.role === 'owner' && r.org_id === user.org_id))) throw notFound();
    return { photo: r.photo || null };
  }

  // draft -> live (when every rule passes), live -> let | withdrawn, let | withdrawn -> draft.
  function setStatus(user, id, body, { blocked } = {}) {
    const r = own(user, id), to = String(body.status || '');
    const allowed = { draft: ['live'], live: ['let', 'withdrawn', 'draft'], let: ['draft'], withdrawn: ['draft'] }[r.status] || [];
    if (!allowed.includes(to)) throw conflict(`A ${r.status} listing cannot be moved to ${to || 'that status'}.`);
    if (to === 'live') {
      if (blocked) throw new HttpError(402, 'Your subscription is inactive. New adverts are paused.');
      const p = listingProblems(JSON.parse(r.doc));
      if (p.length) throw bad('Fix these before the advert goes live: ' + p.join(' '));
    }
    db.tx(() => {
      db.run('UPDATE listings SET status = ?, updated_at = ?, published_at = COALESCE(?, published_at) WHERE id = ?', to, now(), to === 'live' ? now() : null, id);
      // When a home is let or withdrawn, open enquiries are closed and the people who asked are told.
      if (to === 'let' || to === 'withdrawn') {
        const msg = to === 'let' ? 'This home has now been let. Thank you for your interest.' : 'This advert has been withdrawn. Thank you for your interest.';
        db.run(`UPDATE enquiries SET status = 'closed', reply = COALESCE(reply, ?), replied_at = COALESCE(replied_at, ?) WHERE listing_id = ? AND status != 'closed'`, msg, now(), id);
      }
    });
    return { ok: true };
  }

  function forOwner(user) {
    return db.all('SELECT * FROM listings WHERE org_id = ? ORDER BY created_at DESC', user.org_id).map(r => ({
      ...rowToListing(r),
      enquiries: db.all('SELECT * FROM enquiries WHERE listing_id = ? ORDER BY created_at DESC', r.id).map(rowToEnquiry),
    }));
  }

  // What a tenant sees: live adverts from every landlord, never drafts or the landlord's tenancy link.
  function market() {
    return db.all(`SELECT * FROM listings WHERE status = 'live' ORDER BY published_at DESC`).map(r => {
      const { tenancyId, ...l } = rowToListing(r, { withOrg: true });
      return l;
    });
  }
  const enquiriesOf = user => db.all('SELECT * FROM enquiries WHERE user_id = ? ORDER BY created_at DESC', user.id).map(rowToEnquiry);

  function enquire(user, listingId, body) {
    if (user.role !== 'tenant') throw notFound();
    const l = db.get(`SELECT * FROM listings WHERE id = ? AND status = 'live'`, listingId);
    if (!l) throw bad('This advert is no longer live.');
    const kind = body.kind === 'viewing' ? 'viewing' : 'enquiry';
    const message = str(body.message, 1500);
    if (message.length < 10) throw bad('Write a short message to the landlord.');
    const preferred = kind === 'viewing' ? str(body.preferred, 200) : '';
    if (kind === 'viewing' && !preferred) throw bad('Say when you could view the home.');
    if (db.get(`SELECT id FROM enquiries WHERE listing_id = ? AND user_id = ? AND status != 'closed'`, listingId, user.id)) throw conflict('You have already contacted the landlord about this home. Their reply will appear here.');
    const id = uid();
    db.run(`INSERT INTO enquiries (id, listing_id, org_id, user_id, kind, name, email, phone, message, preferred, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?, 'new', ?)`,
      id, listingId, l.org_id, user.id, kind, user.name, user.email, str(body.phone, 30), message, preferred, now());
    const owner = db.get('SELECT u.email FROM orgs o JOIN users u ON u.id = o.owner_id WHERE o.id = ?', l.org_id);
    if (owner && outbox) outbox.enqueue({ orgId: l.org_id, kind: 'enquiry', channel: 'email', recipient: owner.email, subject: 'New enquiry about ' + JSON.parse(l.doc).title, body: 'Open RentWatch to read and reply.', dedupe: 'enquiry:' + id });
    return { id };
  }

  function reply(user, id, body) {
    const e = db.get('SELECT * FROM enquiries WHERE id = ?', id);
    if (!e || user.role !== 'owner' || e.org_id !== user.org_id) throw notFound();
    const text = str(body.reply, 1500), status = body.status === 'closed' ? 'closed' : 'replied';
    if (status === 'replied' && text.length < 2) throw bad('Write a reply.');
    // Rental bidding is banned: a reply cannot ask for more than the advertised rent.
    if (/\b(offer|bid|pay)\s+(more|over|above|extra)\b/i.test(text)) throw bad('A reply cannot invite more than the advertised rent: rental bidding is banned.');
    db.run('UPDATE enquiries SET reply = ?, status = ?, replied_at = ? WHERE id = ?', text || e.reply, status, now(), id);
    return { ok: true };
  }

  return { create, update, setPhoto, photo, setStatus, forOwner, market, enquiriesOf, enquire, reply };
}
