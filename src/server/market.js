// Marketplace: landlords advertise homes to rent; tenants browse live adverts and send enquiries.
// A listing belongs to a landlord's organisation, not to a tenancy, so it lives in its own table.
import { now, T0, addDays, pence, isISODate, gbp, fD, londonStamp, viewingSlots, blockSlots, slotText, VIEW_SLOT_MINS, listingProblems, PROPERTY_TYPES, FURNISHING, EPC_BANDS, TAX_BANDS, AMENITIES, AMENITY_EXTRAS, amenitiesOf } from '../shared/domain.js';
import { uid, bad, notFound, conflict, HttpError } from './repo.js';
import { notifyOwner } from './settings.js';
import { generatedSlots, hasAvailability, normaliseAvailability } from '../shared/availability.js';

const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const PHOTO_MAX = 1_000_000; // characters of data URL, about 750 KB of image
const PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
export const MAX_PHOTOS = 12;

// availabilityOf(orgId): the landlord's viewing availability from Settings (settings.availabilityOf); without it only the
// times opened on each advert are offered, as before.
export function makeMarket(db, { outbox, availabilityOf = () => null } = {}) {
  const rowToListing = (r, { withOrg = false } = {}) => {
    const photos = db.all('SELECT id FROM listing_photos WHERE listing_id = ? ORDER BY pos, created_at', r.id).map(p => p.id);
    const l = { ...JSON.parse(r.doc), id: r.id, status: r.status, photos, photo: photos.length > 0, photoV: r.updated_at, created: r.created_at, published: r.published_at, updated: r.updated_at };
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
    if (has('amenities')) {
      const src = body.amenities || {}, out = {};
      for (const [k, def] of Object.entries(AMENITIES)) { const v = str(src[k], 20); if (v && !def.options.some(o => o[0] === v)) throw bad(`Choose a valid option for ${def.label.toLowerCase()}.`); out[k] = v; }
      out.extras = (Array.isArray(src.extras) ? src.extras : []).filter(x => AMENITY_EXTRAS.some(e => e[0] === x));
      l.amenities = out;
    }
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

  const checkPhoto = v => {
    const p = String(v ?? '');
    if (!p || p.length > PHOTO_MAX || !PHOTO_RE.test(p)) throw bad('Use a JPEG, PNG or WebP photo under about 750 KB.');
    return p;
  };
  const listPhotos = id => db.all('SELECT id FROM listing_photos WHERE listing_id = ? ORDER BY pos, created_at', id).map(p => p.id);
  const renumber = (id, ids) => { ids.forEach((pid, i) => db.run('UPDATE listing_photos SET pos = ? WHERE id = ?', i, pid)); db.run('UPDATE listings SET updated_at = ? WHERE id = ?', now(), id); };
  const ownPhoto = (r, pid) => { if (!db.get('SELECT id FROM listing_photos WHERE id = ? AND listing_id = ?', pid, r.id)) throw notFound(); };

  // Adds a photo at the end. The first photo is the cover on cards and search results.
  function addPhoto(user, id, body) {
    const r = own(user, id), data = checkPhoto(body.photo), ids = listPhotos(r.id);
    if (ids.length >= MAX_PHOTOS) throw conflict(`A listing can have up to ${MAX_PHOTOS} photos. Remove one to add another.`);
    const pid = uid();
    db.run('INSERT INTO listing_photos (id, listing_id, pos, data, created_at) VALUES (?,?,?,?,?)', pid, r.id, ids.length, data, now());
    renumber(r.id, [...ids, pid]);
    return { id: pid, count: ids.length + 1 };
  }
  function removePhoto(user, id, pid) {
    const r = own(user, id); ownPhoto(r, pid);
    db.run('DELETE FROM listing_photos WHERE id = ?', pid);
    renumber(r.id, listPhotos(r.id));
    return { ok: true };
  }
  // Moves a photo: to the front (cover), or one place left or right.
  function movePhoto(user, id, pid, body) {
    const r = own(user, id); ownPhoto(r, pid);
    const ids = listPhotos(r.id), i = ids.indexOf(pid), to = body.to === 'cover' ? 0 : body.to === 'left' ? i - 1 : body.to === 'right' ? i + 1 : NaN;
    if (!Number.isInteger(to)) throw bad('Choose where to move the photo.');
    if (to < 0 || to >= ids.length || to === i) return { ok: true };
    ids.splice(i, 1); ids.splice(to, 0, pid);
    renumber(r.id, ids);
    return { ok: true };
  }
  const canSee = (user, r) => r && (r.status === 'live' || (user.role === 'owner' && r.org_id === user.org_id));
  function photoById(user, id, pid) {
    const r = db.get('SELECT org_id, status FROM listings WHERE id = ?', id);
    if (!canSee(user, r)) throw notFound();
    const p = db.get('SELECT data FROM listing_photos WHERE id = ? AND listing_id = ?', pid, id);
    if (!p) throw notFound();
    return { photo: p.data };
  }

  // Older single-photo calls: PUT sets the cover (or clears every photo when empty); GET returns the cover.
  function setPhoto(user, id, body) {
    const r = own(user, id);
    if (body.photo == null || body.photo === '') { db.run('DELETE FROM listing_photos WHERE listing_id = ?', r.id); renumber(r.id, []); return { ok: true }; }
    const data = checkPhoto(body.photo), ids = listPhotos(r.id);
    if (ids.length) db.run('UPDATE listing_photos SET data = ? WHERE id = ?', data, ids[0]);
    else { const pid = uid(); db.run('INSERT INTO listing_photos (id, listing_id, pos, data, created_at) VALUES (?,?,?,?,?)', pid, r.id, 0, data, now()); }
    renumber(r.id, listPhotos(r.id));
    return { ok: true };
  }
  function photo(user, id) {
    const r = db.get('SELECT org_id, status FROM listings WHERE id = ?', id);
    if (!canSee(user, r)) throw notFound();
    const p = db.get('SELECT data FROM listing_photos WHERE listing_id = ? ORDER BY pos, created_at LIMIT 1', id);
    return { photo: p?.data || null };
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
        for (const v of db.all(`SELECT * FROM viewing_bookings WHERE listing_id = ? AND status = 'booked' AND start_at > ?`, id, londonStamp())) {
          db.run(`UPDATE viewing_bookings SET status = 'cancelled', cancel_reason = ?, updated_at = ? WHERE id = ?`, to === 'let' ? 'The home has been let.' : 'The advert was withdrawn.', now(), v.id);
          email(v.email, `Viewing cancelled: ${JSON.parse(r.doc).title}`, `${msg} Your viewing on ${slotText(v.start_at, v.mins)} is cancelled.`, 'viewing-cancel:' + v.id, v.org_id);
        }
      }
    });
    return { ok: true };
  }

  function forOwner(user) {
    return db.all('SELECT * FROM listings WHERE org_id = ? ORDER BY created_at DESC', user.org_id).map(r => ({
      ...rowToListing(r),
      enquiries: db.all('SELECT * FROM enquiries WHERE listing_id = ? ORDER BY created_at DESC', r.id).map(rowToEnquiry),
      bookings: bookingsFor(r.id),
      // Where renters' viewing times come from for this advert, and how many are free now (live adverts only).
      ...(() => { const { source, slots } = slotsFor(r); return { slotSource: source, freeSlots: r.status === 'live' ? slots.filter(x => !x.taken).length : 0 }; })(),
    }));
  }

  // What a tenant sees: live adverts from every landlord, never drafts or the landlord's tenancy link.
  // The landlord a tenant rents from: the organisation of their tenancy.
  const tenantOrg = user => (user?.role === 'tenant' ? db.get('SELECT org_id FROM tenancies WHERE id = ?', user.tenancy_id)?.org_id || null : null);
  // What a tenant sees in the app: live adverts from their own landlord only.
  function market(user) {
    const org = tenantOrg(user);
    if (!org) return [];
    return db.all(`SELECT * FROM listings WHERE status = 'live' AND org_id = ? ORDER BY published_at DESC`, org).map(r => {
      const { tenancyId, availability, ...l } = rowToListing(r, { withOrg: true });
      return { ...l, openViewings: freeSlots(r.id).length };
    });
  }
  /* ---------- the tenant's Marketplace (Founder, 30 Dec 2026) ----------
     A current tenant sees the live adverts of the landlord they rent from (the organisation of their tenancy): never
     another landlord's, never a draft, let or withdrawn advert, never the landlord's tenancy link or viewing blocks. With
     each advert, the tenant's own upcoming viewing and enquiry on it, so the page says "you have a viewing" instead of
     offering another. Applying is not here: Lettings has its own page where it runs. */
  const ownLive = (user, id) => {
    const org = tenantOrg(user);
    const r = org && db.get(`SELECT * FROM listings WHERE id = ? AND status = 'live' AND org_id = ?`, String(id || ''), org);
    if (!r) throw notFound();
    return r;
  };
  // The tenant's own upcoming viewings with this landlord: booked in the app (user_id) or, with the same email, on the
  // website before they signed in.
  const tenantViewings = (user, org) => db.all(`SELECT b.*, l.doc, l.status AS listing_status FROM viewing_bookings b JOIN listings l ON l.id = b.listing_id
      WHERE b.org_id = ? AND l.org_id = ? AND b.status = 'booked' AND b.start_at > ? AND (b.user_id = ? OR lower(b.email) = ?) ORDER BY b.start_at`,
    org, org, londonStamp(), user.id, String(user.email || '').toLowerCase())
    .map(r => { const d = JSON.parse(r.doc); return { id: r.id, listingId: r.listing_id, start: r.start_at, mins: r.mins, title: d.title || 'A home', area: d.area || '', listed: r.listing_status === 'live' }; });
  function tenantMarket(user) {
    if (user?.role !== 'tenant' || !user.tenancy_id) throw notFound();
    const org = tenantOrg(user);
    if (!org) throw notFound();
    const viewings = tenantViewings(user, org);
    const enquiries = enquiriesOf(user).filter(e => db.get('SELECT org_id FROM listings WHERE id = ?', e.listingId)?.org_id === org);
    const listings = market(user).map(l => ({ ...l, viewing: viewings.find(v => v.listingId === l.id) || null }));
    return { landlord: db.get('SELECT name FROM orgs WHERE id = ?', org)?.name || '', listings, viewings, enquiries };
  }
  const tenantSlots = (user, id) => { ownLive(user, id); return freeSlots(id); };
  // Booked with the details on the tenant's account (bookViewing takes the name and email from it).
  function tenantBook(user, id, body) {
    ownLive(user, id);
    return bookViewing(id, { start: body?.start, phone: body?.phone, note: body?.note }, user);
  }
  // The tenant cancels their own upcoming viewing (Founder, 31 Dec 2026). Only a booked viewing that has not started,
  // with their current landlord, made with their account or email. The time becomes free again, the landlord is
  // emailed and it goes in the landlord's activity log. The reason is optional.
  function tenantCancel(user, bid, body) {
    if (user?.role !== 'tenant' || !user.tenancy_id) throw notFound();
    const org = tenantOrg(user);
    const b = db.get(`SELECT * FROM viewing_bookings WHERE id = ? AND org_id = ? AND (user_id = ? OR lower(email) = ?)`, String(bid || ''), org, user.id, String(user.email || '').toLowerCase());
    if (!b) throw notFound();
    if (b.status !== 'booked') throw conflict('This viewing is already cancelled or has happened.');
    if (b.start_at <= londonStamp()) throw conflict('This viewing has already started, so it can no longer be cancelled here.');
    const reason = str(body?.reason, 300);
    db.run(`UPDATE viewing_bookings SET status = 'cancelled', cancel_reason = ?, updated_at = ? WHERE id = ?`, reason ? 'Cancelled by the renter: ' + reason : 'Cancelled by the renter.', now(), b.id);
    const title = docOf(db.get('SELECT doc FROM listings WHERE id = ?', b.listing_id)).title || 'A home';
    notifyOwner(db, outbox, b.org_id, 'enquiry', { subject: `Viewing cancelled by ${b.name}: ${title}`, body: `${b.name} cancelled their viewing of "${title}" on ${slotText(b.start_at, b.mins)}.${reason ? ' Their reason: ' + reason : ''} The time is free for others to book.`, dedupe: 'viewing-tenant-cancel:' + b.id });
    email(b.email, `Viewing cancelled: ${title}`, `You cancelled your viewing of "${title}" on ${slotText(b.start_at, b.mins)}. Your landlord has been told. You can book another time in RentWatch.`, 'viewing-cancel-own:' + b.id, b.org_id);
    logOrg(b.org_id, b.name, `Viewing of "${title}" on ${slotText(b.start_at, b.mins)} cancelled by the renter, ${b.name}.${reason ? ' Reason: ' + reason : ''}`);
    return { id: b.id, status: 'cancelled' };
  }

  // The public website's list: live adverts only, with what a visitor needs to decide whether to enquire and the cover
  // photo. Never the landlord's tenancy link, enquiries, drafts or anything private; enquiring needs a tenant account.
  function publicHomes() {
    return db.all(`SELECT * FROM listings WHERE status = 'live' ORDER BY published_at DESC`).map(r => {
      const l = rowToListing(r, { withOrg: true });
      const cover = db.get('SELECT data FROM listing_photos WHERE listing_id = ? ORDER BY pos, created_at LIMIT 1', r.id)?.data || null;
      const pick = ['title', 'type', 'area', 'district', 'bedrooms', 'bathrooms', 'rent', 'deposit', 'available', 'furnished', 'bills', 'epc', 'councilTax', 'features', 'landlord', 'published'];
      return { id: r.id, openViewings: freeSlots(r.id).length, ...Object.fromEntries(pick.map(k => [k, l[k]])), amenities: amenitiesOf(l), description: String(l.description || '').slice(0, 280), photos: l.photos.length, cover };
    });
  }
  const enquiriesOf = user => db.all('SELECT * FROM enquiries WHERE user_id = ? ORDER BY created_at DESC', user.id).map(rowToEnquiry);

  function enquire(user, listingId, body) {
    if (user.role !== 'tenant') throw notFound();
    const l = db.get(`SELECT * FROM listings WHERE id = ? AND status = 'live'`, listingId);
    if (!l) throw bad('This advert is no longer live.');
    if (l.org_id !== tenantOrg(user)) throw notFound();
    const kind = body.kind === 'viewing' ? 'viewing' : 'enquiry';
    const message = str(body.message, 1500);
    if (message.length < 10) throw bad('Write a short message to the landlord.');
    const preferred = kind === 'viewing' ? str(body.preferred, 200) : '';
    if (kind === 'viewing' && !preferred) throw bad('Say when you could view the home.');
    if (db.get(`SELECT id FROM enquiries WHERE listing_id = ? AND user_id = ? AND status != 'closed'`, listingId, user.id)) throw conflict('You have already contacted the landlord about this home. Their reply will appear here.');
    const id = uid();
    db.run(`INSERT INTO enquiries (id, listing_id, org_id, user_id, kind, name, email, phone, message, preferred, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?, 'new', ?)`,
      id, listingId, l.org_id, user.id, kind, user.name, user.email, str(body.phone, 30), message, preferred, now());
    notifyOwner(db, outbox, l.org_id, 'enquiry', { subject: 'New enquiry about ' + JSON.parse(l.doc).title, body: 'Open RentWatch to read and reply.', dedupe: 'enquiry:' + id });
    return { id };
  }

  // From the public website, without an account: the landlord sees it with their other enquiries and replies by email.
  function enquireGuest(listingId, body) {
    const l = db.get(`SELECT * FROM listings WHERE id = ? AND status = 'live'`, listingId);
    if (!l) throw bad('This advert is no longer live.');
    const kind = body.kind === 'viewing' ? 'viewing' : 'enquiry';
    const name = str(body.name, 120), email = str(body.email, 200).toLowerCase(), phone = str(body.phone, 30), message = str(body.message, 1500);
    if (!name) throw bad('Enter your name.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Enter a valid email, so the landlord can reply.');
    if (message.length < 10) throw bad('Write a short message to the landlord.');
    const preferred = kind === 'viewing' ? str(body.preferred, 200) : '';
    if (kind === 'viewing' && !preferred) throw bad('Say when you could view the home.');
    if (!body.consent) throw bad('Agree to your details being passed to the landlord.');
    // A repeat from the same email gets the same answer, without a second enquiry.
    if (db.get(`SELECT id FROM enquiries WHERE listing_id = ? AND email = ? AND user_id IS NULL AND status != 'closed'`, listingId, email)) return { ok: true };
    const id = uid();
    db.run(`INSERT INTO enquiries (id, listing_id, org_id, user_id, kind, name, email, phone, message, preferred, status, created_at) VALUES (?,?,?,NULL,?,?,?,?,?,?, 'new', ?)`,
      id, listingId, l.org_id, kind, name, email, phone, message, preferred, now());
    notifyOwner(db, outbox, l.org_id, 'enquiry', { subject: 'New enquiry about ' + JSON.parse(l.doc).title, body: 'Open RentWatch to read and reply.', dedupe: 'enquiry:' + id });
    return { ok: true };
  }

  /* ---------- viewings ---------- */
  const rowToBooking = r => ({ id: r.id, listingId: r.listing_id, start: r.start_at, mins: r.mins, name: r.name, email: r.email, phone: r.phone || '', note: r.note || '',
    source: r.source, status: r.status, t: r.created_at, updated: r.updated_at, cancelReason: r.cancel_reason || '' });
  // except: a booking left out (the one being moved, so its own time counts as free).
  const takenStarts = (listingId, except = null) => db.all(`SELECT id, start_at FROM viewing_bookings WHERE listing_id = ? AND status = 'booked'`, listingId).filter(r => r.id !== except).map(r => r.start_at);
  const docOf = r => JSON.parse(r.doc);
  const saveDoc = (id, doc) => db.run('UPDATE listings SET doc = ?, updated_at = ? WHERE id = ?', JSON.stringify(doc), now(), id);
  const email = (to, subject, body, dedupe, orgId) => to && outbox?.enqueue({ orgId, kind: 'viewing', channel: 'email', recipient: to, subject, body, dedupe });
  const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

  // Open viewing times: a date, from and to, and the length of each viewing; optionally the same times weekly.
  function addAvailability(user, id, body) {
    const r = own(user, id), doc = docOf(r);
    const date = str(body.date, 10), from = str(body.from, 5), to = str(body.to, 5), slot = Number(body.slot), weeks = Math.min(8, Math.max(1, Number(body.weeks) || 1));
    if (!isISODate(date) || date < T0()) throw bad('Choose today or a later date.');
    if (date > addDays(T0(), 90)) throw bad('Open viewings up to 90 days ahead.');
    if (!HM.test(from) || !HM.test(to) || from < '07:00' || to > '21:00') throw bad('Choose times between 07:00 and 21:00.');
    if (!VIEW_SLOT_MINS.includes(slot)) throw bad('Choose how long each viewing lasts.');
    const av = doc.availability || [];
    const added = [];
    for (let w = 0; w < weeks; w++) {
      const b = { id: uid(), date: addDays(date, 7 * w), from, to, slot };
      if (!blockSlots(b).length) throw bad('The time between "from" and "to" is shorter than one viewing.');
      if (av.concat(added).some(x => x.date === b.date && x.from < b.to && b.from < x.to)) throw conflict(`These times overlap viewing times you already opened on ${fD(b.date)}.`);
      added.push(b);
    }
    if (av.length + added.length > 60) throw conflict('Up to 60 blocks of viewing times can be open at once. Remove some old ones first.');
    doc.availability = av.concat(added).sort((a, b) => (a.date + a.from < b.date + b.from ? -1 : 1));
    saveDoc(id, doc);
    return { added: added.length, slots: added.reduce((n, b) => n + blockSlots(b).length, 0) };
  }
  function removeAvailability(user, id, blockId) {
    const r = own(user, id), doc = docOf(r);
    const b = (doc.availability || []).find(x => x.id === blockId);
    if (!b) throw notFound();
    const starts = new Set(blockSlots(b)), booked = takenStarts(id).filter(s => starts.has(s));
    if (booked.length) throw conflict(`${booked.length} viewing${booked.length === 1 ? ' is' : 's are'} booked in these times. Cancel ${booked.length === 1 ? 'it' : 'them'} first; the renter is emailed.`);
    doc.availability = doc.availability.filter(x => x.id !== blockId);
    saveDoc(id, doc);
    return { ok: true };
  }
  // Where an advert's viewing slots come from. Times opened on the advert itself win ('listing'); an advert without any
  // future ones uses the landlord's viewing availability from Settings ('default'), minus their dates away, minus
  // anything booked across all their adverts, never sooner than their minimum notice; with neither there are none.
  const orgBooked = (orgId, except = null) => db.all(`SELECT id, start_at, mins FROM viewing_bookings WHERE org_id = ? AND status = 'booked' AND start_at >= ?`, orgId, T0()).filter(b => b.id !== except).map(b => ({ start: b.start_at, mins: b.mins }));
  function slotsFor(r, except = null) {
    const own = viewingSlots(docOf(r).availability, takenStarts(r.id, except));
    if (own.length) return { source: 'listing', slots: own };
    const av = availabilityOf(r.org_id);
    if (!hasAvailability(av)) return { source: 'none', slots: [] };
    return { source: 'default', slots: generatedSlots(av, orgBooked(r.org_id, except)) };
  }
  // Free slots for renters: live adverts only, future slots that aren't taken.
  function freeSlots(listingId) {
    const r = db.get(`SELECT * FROM listings WHERE id = ? AND status = 'live'`, listingId);
    if (!r) throw notFound();
    return slotsFor(r).slots.filter(s => !s.taken).map(({ start, mins }) => ({ start, mins }));
  }
  // A renter books a slot, from the website (no account) or the tenant app. Both sides are emailed.
  function bookViewing(listingId, body, user = null) {
    const r = db.get(`SELECT * FROM listings WHERE id = ? AND status = 'live'`, listingId);
    if (!r) throw bad('This advert is no longer live.');
    // A signed-in tenant books with their own details on their own landlord's homes; anywhere else they book as a guest.
    const tenant = user?.role === 'tenant' && tenantOrg(user) === r.org_id ? user : null;
    const name = str(tenant?.name || body.name, 120), mail = str(tenant?.email || body.email, 200).toLowerCase(), phone = str(body.phone, 30), note = str(body.note, 800);
    if (!name) throw bad('Enter your name.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) throw bad('Enter a valid email, so the landlord can confirm.');
    if (!tenant && !body.consent) throw bad('Agree to your details being passed to the landlord.');
    const start = str(body.start, 16);
    // One transaction, holding the landlord's row: two renters (or two servers) can't both take the same time. The
    // free slots are worked out again inside it, from what is booked now.
    return db.tx(() => {
      db.run('UPDATE orgs SET name = name WHERE id = ?', r.org_id);
      const { source, slots } = slotsFor(r);
      const slot = slots.find(s => s.start === start);
      if (!slot) throw bad('Choose one of the viewing times shown.');
      if (slot.taken) throw conflict(source === 'default' && start < londonStamp(now() + (availabilityOf(r.org_id)?.notice || 0) * 36e5) ? 'That time is too soon for the landlord. Choose a later one.' : 'Someone has just booked that time. Choose another.');
      if (db.get(`SELECT id FROM viewing_bookings WHERE listing_id = ? AND email = ? AND status = 'booked' AND start_at > ?`, listingId, mail, londonStamp()))
        throw conflict('You already have a viewing booked for this home. The landlord has your details.');
      const id = uid(), title = docOf(r).title, area = docOf(r).area;
      try {
        db.run(`INSERT INTO viewing_bookings (id, listing_id, org_id, start_at, mins, name, email, phone, note, user_id, source, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?, 'booked', ?, ?)`,
          id, listingId, r.org_id, start, slot.mins, name, mail, phone, note, tenant?.id || null, tenant ? 'app' : 'website', now(), now());
      } catch (e) { if (/UNIQUE/i.test(e.message)) throw conflict('Someone has just booked that time. Choose another.'); throw e; }
      email(mail, `Viewing booked: ${title}`, `Your viewing of "${title}" (${area}) is booked for ${slotText(start, slot.mins)}. The landlord will confirm the address by email. If you can't make it, reply to the landlord to cancel.`, 'viewing:' + id, r.org_id);
      // The landlord's notification choice "A renter books a viewing" (Settings, Notifications).
      notifyOwner(db, outbox, r.org_id, 'viewing', { subject: `Viewing booked: ${title}, ${slotText(start, slot.mins)}`, body: `${name} booked a viewing of "${title}" for ${slotText(start, slot.mins)}. Open RentWatch to see the details.`, dedupe: 'viewing-owner:' + id });
      return { id, start, mins: slot.mins };
    });
  }
  // The landlord cancels a viewing (the renter is emailed) or records how it went.
  function updateBooking(user, bid, body) {
    const b = db.get('SELECT * FROM viewing_bookings WHERE id = ?', bid);
    if (!b || user.role !== 'owner' || b.org_id !== user.org_id) throw notFound();
    const to = String(body.status || '');
    if (!['cancelled', 'attended', 'no_show'].includes(to)) throw bad('Choose what happened.');
    if (b.status !== 'booked') throw conflict('This viewing is already ' + (b.status === 'no_show' ? 'marked as missed' : b.status) + '.');
    if (to !== 'cancelled' && b.start_at > londonStamp()) throw conflict('You can record how a viewing went once its time has come.');
    const reason = to === 'cancelled' ? str(body.reason, 300) : '';
    db.run('UPDATE viewing_bookings SET status = ?, cancel_reason = ?, updated_at = ? WHERE id = ?', to, reason || null, now(), bid);
    if (to === 'cancelled') {
      const title = docOf(db.get('SELECT doc FROM listings WHERE id = ?', b.listing_id)).title;
      email(b.email, `Viewing cancelled: ${title}`, `Your viewing of "${title}" on ${slotText(b.start_at, b.mins)} has been cancelled by the landlord.${reason ? ' ' + reason : ''} You can book another time on RentWatch if one is open.`, 'viewing-cancel:' + bid, b.org_id);
    }
    return { ok: true };
  }
  /* ---------- the landlord's Bookings page (Founder, 29 Dec 2026) ----------
     Every viewing booked on any of the landlord's adverts, with the renter's contact details as they gave them when
     booking. Only the advert's landlord sees them; tenants and other landlords get 404. */
  const ownBooking = (user, bid) => {
    const b = db.get('SELECT * FROM viewing_bookings WHERE id = ?', String(bid || ''));
    if (!b || user?.role !== 'owner' || b.org_id !== user.org_id) throw notFound();
    return b;
  };
  // The landlord's activity log (Settings, Activity): an org-level entry with no tenancy.
  const logOrg = (orgId, actor, text) => db.run(`INSERT INTO audit (id, org_id, tenancy_id, actor, text, vis, entity_rev, correlation_id, at) VALUES (?,?,NULL,?,?,'internal',NULL,NULL,?)`, uid(), orgId, actor || 'Landlord', text, now());
  function listBookings(user) {
    if (user?.role !== 'owner') throw notFound();
    const at = londonStamp();
    const rows = db.all(`SELECT b.*, l.doc, l.status AS listing_status FROM viewing_bookings b JOIN listings l ON l.id = b.listing_id WHERE b.org_id = ? AND l.org_id = ?`, user.org_id, user.org_id);
    const list = rows.map(r => { const d = JSON.parse(r.doc); return { ...rowToBooking(r), title: d.title || 'Untitled advert', area: d.area || '', listingStatus: r.listing_status }; });
    // Soonest upcoming first, then everything else, most recent first.
    const up = b => b.status === 'booked' && b.start > at;
    list.sort((a, b) => (up(a) !== up(b) ? (up(a) ? -1 : 1) : up(a) ? (a.start < b.start ? -1 : a.start > b.start ? 1 : 0) : (a.start < b.start ? 1 : a.start > b.start ? -1 : 0)));
    return { now: at, bookings: list, adverts: db.all('SELECT id, doc, status FROM listings WHERE org_id = ? ORDER BY created_at DESC', user.org_id).map(r => ({ id: r.id, title: JSON.parse(r.doc).title || 'Untitled advert', status: r.status })) };
  }
  // Why a booking can't be moved, or null.
  const unmovable = (b, r) => b.status !== 'booked' ? 'Only a booked viewing can be moved. This one is ' + (b.status === 'no_show' ? 'marked as missed' : b.status) + '.'
    : b.start_at <= londonStamp() ? 'This viewing has already happened, so it can\'t be moved.'
    : !r || !['live', 'draft'].includes(r.status) ? 'This advert is closed, so its viewings can\'t be moved.' : null;
  // The times a booking can move to: that advert's own times, or the Settings availability, minus what is booked (other
  // than this booking), dates away and the minimum notice.
  function rescheduleSlots(user, bid) {
    const b = ownBooking(user, bid), r = db.get('SELECT * FROM listings WHERE id = ?', b.listing_id);
    const why = unmovable(b, r);
    if (why) throw conflict(why);
    const { source, slots } = slotsFor(r, b.id);
    return { source, current: b.start_at, slots: slots.filter(s => !s.taken && s.start !== b.start_at).map(({ start, mins }) => ({ start, mins })) };
  }
  // Moves a booking to another free time, in the same transaction and lock as booking, so two people can't end up with
  // the same time. The renter is emailed and the move is written to the landlord's activity log.
  function reschedule(user, bid, body) {
    const b0 = ownBooking(user, bid), start = str(body?.start, 16);
    return db.tx(() => {
      db.run('UPDATE orgs SET name = name WHERE id = ?', b0.org_id);
      const b = db.get('SELECT * FROM viewing_bookings WHERE id = ?', b0.id), r = db.get('SELECT * FROM listings WHERE id = ?', b.listing_id);
      const why = unmovable(b, r);
      if (why) throw conflict(why);
      if (start === b.start_at) throw bad('Choose a different time from the current one.');
      const { source, slots } = slotsFor(r, b.id);
      const slot = slots.find(s => s.start === start);
      if (!slot) throw bad('Choose one of the times shown.');
      if (slot.taken) {
        const av = normaliseAvailability(availabilityOf(r.org_id));
        throw conflict(source === 'default' && start < londonStamp(now() + av.notice * 36e5) ? 'That time is sooner than your minimum notice. Choose a later one.' : 'That time is already booked. Choose another.');
      }
      try {
        db.run('UPDATE viewing_bookings SET start_at = ?, mins = ?, updated_at = ? WHERE id = ?', start, slot.mins, now(), b.id);
      } catch (e) { if (/UNIQUE|duplicate key/i.test(e.message)) throw conflict('That time is already booked. Choose another.'); throw e; }
      const d = docOf(r), was = slotText(b.start_at, b.mins), is = slotText(start, slot.mins);
      email(b.email, `Viewing moved: ${d.title}`, `The landlord has moved your viewing of "${d.title}" (${d.area}) from ${was} to ${is}. If the new time doesn't suit you, reply to the landlord.`, `viewing-move:${b.id}:${start}`, b.org_id);
      logOrg(b.org_id, user.name, `Viewing of "${d.title}" with ${b.name} moved from ${was} to ${is}. ${b.name} was emailed.`);
      return { id: b.id, start, mins: slot.mins };
    });
  }
  // Cancels a booked viewing with a reason, which is emailed to the renter and logged.
  function cancelBooking(user, bid, body) {
    const b = ownBooking(user, bid), reason = str(body?.reason, 300);
    if (reason.length < 3) throw bad('Say why you are cancelling. The renter sees this in their email.');
    if (b.status === 'booked' && b.start_at <= londonStamp()) throw conflict('This viewing has already happened. Record whether they came instead.');
    const r = updateBooking(user, bid, { status: 'cancelled', reason });
    const d = docOf(db.get('SELECT doc FROM listings WHERE id = ?', b.listing_id));
    logOrg(b.org_id, user.name, `Viewing of "${d.title}" with ${b.name} on ${slotText(b.start_at, b.mins)} cancelled: ${reason} ${b.name} was emailed.`);
    return r;
  }
  const bookingsFor = listingId => db.all('SELECT * FROM viewing_bookings WHERE listing_id = ? ORDER BY start_at DESC', listingId).map(rowToBooking);

  function reply(user, id, body) {
    const e = db.get('SELECT * FROM enquiries WHERE id = ?', id);
    if (!e || user.role !== 'owner' || e.org_id !== user.org_id) throw notFound();
    const text = str(body.reply, 1500), status = body.status === 'closed' ? 'closed' : 'replied';
    if (status === 'replied' && text.length < 2) throw bad('Write a reply.');
    // Rental bidding is banned: a reply cannot ask for more than the advertised rent.
    if (/\b(offer|bid|pay)\s+(more|over|above|extra)\b/i.test(text)) throw bad('A reply cannot invite more than the advertised rent: rental bidding is banned.');
    db.run('UPDATE enquiries SET reply = ?, status = ?, replied_at = ? WHERE id = ?', text || e.reply, status, now(), id);
    // Replies go to the person by email (and appear in their RentWatch account if they have one).
    if (status === 'replied' && text) {
      const title = docOf(db.get('SELECT doc FROM listings WHERE id = ?', e.listing_id)).title;
      email(e.email, `Reply about ${title}`, `${text}\n\nThis is the landlord's reply to your ${e.kind === 'viewing' ? 'viewing request' : 'question'} about "${title}", sent through RentWatch. Reply to this email to answer the landlord.`, `enq-reply:${id}:${now()}`, e.org_id);
    }
    return { ok: true, emailed: status === 'replied' && !!e.email };
  }

  return { tenantMarket, tenantSlots, tenantBook, tenantCancel, publicHomes, enquireGuest, addAvailability, removeAvailability, freeSlots, bookViewing, updateBooking, bookingsFor, listBookings, rescheduleSlots, reschedule, cancelBooking, create, update, setPhoto, photo, addPhoto, removePhoto, movePhoto, photoById, setStatus, forOwner, market, enquiriesOf, enquire, reply };
}
