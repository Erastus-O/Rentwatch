// Searching the homes advertised on RentWatch: location (a town or a postcode district), radius, bedrooms, price,
// type and more filters, plus sorting. Pure functions, shared by the website and its tests.
// Places and postcode-district centres are derived from the ONS Postcode Directory and OS Open Names (England only):
// Contains OS data © Crown copyright and database right 2026. Contains Royal Mail data © Royal Mail copyright and
// database right 2026. Source: Office for National Statistics, licensed under the Open Government Licence v3.0.
import GEO from './geo-england.json' with { type: 'json' };

export const DISTRICTS = GEO.districts, PLACES_LL = GEO.places;
export const GEO_ATTRIBUTION = 'Locations: contains OS data © Crown copyright and database right 2026; contains Royal Mail data © Royal Mail copyright and database right 2026; source: Office for National Statistics, Open Government Licence v3.0.';

export const RADII = [[0, 'This area only'], [1, 'Within 1 mile'], [3, 'Within 3 miles'], [5, 'Within 5 miles'], [10, 'Within 10 miles'], [15, 'Within 15 miles'], [20, 'Within 20 miles'], [40, 'Within 40 miles']];
export const BEDS = [[0, 'Studio'], [1, '1 bed'], [2, '2 beds'], [3, '3 beds'], [4, '4 beds'], [5, '5 beds']];
export const PRICES = [300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200, 1300, 1400, 1500, 1750, 2000, 2500, 3000].map(p => p * 100);
export const HOME_TYPES = [['flat', 'Flat'], ['house', 'House'], ['room', 'Room in a shared home'], ['studio', 'Studio'], ['maisonette', 'Maisonette'], ['bungalow', 'Bungalow']];
export { FURNISHING as FURNISHED } from './domain.js';
export const SORTS = [['recent', 'Newest first'], ['price-asc', 'Lowest rent'], ['price-desc', 'Highest rent'], ['available', 'Available soonest'], ['nearest', 'Nearest']];
// The yes/no extras under "More filters".
export const MUST = [['parking', 'Parking'], ['outdoor', 'Outdoor space'], ['wifi', 'Wi-Fi included'], ['bills', 'Bills included'], ['stepfree', 'Step-free access']];

export const EMPTY_SEARCH = { loc: '', r: 0, bmin: '', bmax: '', pmin: '', pmax: '', type: '', furn: '', bath: '', avail: '', must: [], sort: 'recent' };

const lower = s => String(s || '').trim().toLowerCase();
const PLACES = new Map(Object.entries(GEO.places).map(([n, c]) => [n.toLowerCase(), [n, c]]));
const OUTWARD = /^([A-Z]{1,2}\d[A-Z\d]?)(?:\s*\d[A-Z]{2})?$/;

// What a typed location means: a postcode district, a town or city, or just words to look for in adverts.
export function resolveLocation(q) {
  const t = String(q || '').trim();
  if (!t) return null;
  const pc = t.toUpperCase().replace(/\s+/g, ' ').match(OUTWARD);
  if (pc && GEO.districts[pc[1]]) return { kind: 'district', name: pc[1], centre: GEO.districts[pc[1]] };
  const p = PLACES.get(lower(t));
  if (p) return { kind: 'place', name: p[0], centre: p[1] };
  return { kind: 'text', name: t, centre: null };
}

// Up to n suggestions for what is being typed: towns first, then postcode districts.
export function suggest(q, n = 8) {
  const t = lower(q);
  if (t.length < 2) return [];
  const out = [];
  for (const [k, [name]] of PLACES) if (k.startsWith(t)) out.push({ value: name, label: name });
  out.sort((a, b) => a.value.length - b.value.length || a.value.localeCompare(b.value));
  const up = t.toUpperCase().replace(/\s/g, '');
  if (/^[A-Z]{1,2}\d?/.test(up)) for (const d of Object.keys(GEO.districts)) if (d.startsWith(up)) out.push({ value: d, label: `${d} (postcode district)` });
  return out.slice(0, n);
}

// Straight-line distance in miles.
export function miles(a, b) {
  const R = 3958.8, rad = x => (x * Math.PI) / 180;
  const dLat = rad(b[0] - a[0]), dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
// A home is placed at the centre of its postcode district: the full address is only shared after an enquiry.
export const homeCentre = h => GEO.districts[String(h.district || '').toUpperCase()] || null;

export const weekly = pcm => Math.round((pcm * 12) / 52);
const num = v => (v === '' || v == null ? null : Number(v));
const hasMust = (h, k) => {
  const a = h.amenities || {};
  if (k === 'parking') return !!a.parking && a.parking !== 'none' && a.parking !== 'onstreet';
  if (k === 'outdoor') return !!a.outdoor && a.outdoor !== 'none';
  if (k === 'wifi') return a.wifi === 'included';
  if (k === 'bills') return !!h.bills;
  if (k === 'stepfree') return (a.extras || []).includes('stepfree');
  return true;
};

// The filters that sit behind the "More filters" button, for its count.
export const moreCount = s => [s.bmax !== '', s.furn, s.bath !== '', s.avail].filter(Boolean).length + (s.must || []).length;

// Apply a search. Returns the matching homes (each with `miles` when there is a centre), the resolved location,
// and whether a radius was asked for but could not be used (a place we cannot locate).
export function searchHomes(homes, s0) {
  const s = { ...EMPTY_SEARCH, ...s0 };
  let where = resolveLocation(s.loc);
  const words = where ? lower(where.name) : '';
  // A neighbourhood we have no point for (such as Kirkstall): centre it on the adverts that name it.
  if (where?.kind === 'text') {
    const pts = homes.filter(h => lower(h.area).includes(words)).map(homeCentre).filter(Boolean);
    if (pts.length) where = { ...where, centre: [pts.reduce((t, p) => t + p[0], 0) / pts.length, pts.reduce((t, p) => t + p[1], 0) / pts.length] };
  }
  const r = Number(s.r) || 0;
  const bmin = num(s.bmin), bmax = num(s.bmax), pmin = num(s.pmin), pmax = num(s.pmax), bath = num(s.bath);
  const out = [];
  for (const h of homes) {
    const c = homeCentre(h);
    const d = where?.centre && c ? miles(where.centre, c) : null;
    if (where) {
      const text = lower([h.area, h.district, h.title].join(' '));
      const inArea = where.kind === 'district' ? String(h.district || '').toUpperCase() === where.name : text.includes(words);
      if (!(inArea || (r > 0 && d != null && d <= r))) continue;
    }
    const beds = h.type === 'studio' ? 0 : h.bedrooms ?? 0;
    if (bmin != null && beds < bmin) continue;
    if (bmax != null && beds > bmax) continue;
    if (pmin != null && h.rent < pmin) continue;
    if (pmax != null && h.rent > pmax) continue;
    if (s.type && h.type !== s.type) continue;
    if (s.furn && h.furnished !== s.furn) continue;
    if (bath != null && (h.bathrooms ?? 1) < bath) continue;
    if (s.avail && h.available && h.available > s.avail) continue;
    if (!(s.must || []).every(k => hasMust(h, k))) continue;
    out.push(d == null ? h : { ...h, miles: Math.round(d * 10) / 10 });
  }
  const by = {
    recent: (a, b) => (b.published || 0) - (a.published || 0),
    'price-asc': (a, b) => a.rent - b.rent,
    'price-desc': (a, b) => b.rent - a.rent,
    available: (a, b) => String(a.available || '').localeCompare(String(b.available || '')),
    nearest: (a, b) => (a.miles ?? 1e9) - (b.miles ?? 1e9),
  }[s.sort] || (() => 0);
  out.sort(by);
  return { homes: out, where, radiusIgnored: r > 0 && !!where && !where.centre };
}

// The search lives in the address (#rent?loc=Leeds&r=3...), so it can be bookmarked and shared.
const KEYS = Object.keys(EMPTY_SEARCH);
export function encodeSearch(s) {
  const p = new URLSearchParams();
  for (const k of KEYS) {
    const v = s[k];
    if (k === 'must' ? v?.length : v !== '' && v != null && v !== EMPTY_SEARCH[k]) p.set(k, k === 'must' ? v.join(',') : String(v));
  }
  return p.toString();
}
export function decodeSearch(qs) {
  const p = new URLSearchParams(qs || ''), s = { ...EMPTY_SEARCH, must: [] };
  for (const k of KEYS) if (p.has(k)) s[k] = k === 'must' ? p.get(k).split(',').filter(x => MUST.some(m => m[0] === x)) : k === 'r' ? Number(p.get(k)) || 0 : p.get(k).slice(0, 80);
  return s;
}
// A short description of a search, for the saved-searches list.
export function describeSearch(s) {
  const gbp = p => '£' + (p / 100).toLocaleString('en-GB');
  const parts = [s.loc || 'Anywhere in England'];
  if (s.loc && Number(s.r)) parts[0] += ` + ${s.r} mi`;
  if (s.bmin !== '' || s.bmax !== '') parts.push(s.bmin !== '' && s.bmax !== '' ? `${s.bmin}–${s.bmax} beds` : s.bmin !== '' ? `${s.bmin}+ beds` : `up to ${s.bmax} beds`);
  if (s.pmin || s.pmax) parts.push(s.pmin && s.pmax ? `${gbp(s.pmin)}–${gbp(s.pmax)}` : s.pmin ? `from ${gbp(s.pmin)}` : `up to ${gbp(s.pmax)}`);
  if (s.type) parts.push((HOME_TYPES.find(t => t[0] === s.type) || [, s.type])[1]);
  const more = moreCount(s);
  if (more) parts.push(`${more} more filter${more === 1 ? '' : 's'}`);
  return parts.join(' · ');
}
