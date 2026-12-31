// One list contract for every admin list (docs/admin/PLAN.md, section 3.3):
//
//   GET …?q=&f.<filter>=<value>&sort=[-]<field>&limit=25&cursor=<opaque>
//   → { items, nextCursor: string|null, total: number|'1000+', applied: { filters, sort } }
//
// Rules: filters and sorts come from an allow-list per resource, and an unknown one (or a value outside its list)
// answers 400. `limit` defaults to 25 and is capped at 100. The cursor is keyset based (the sort value plus the id,
// base64url), so a page never repeats or skips a row while the list is read. `total` stops counting at 1,000.
//
// Execution (Session A, CTO, 31 Dec 2026): the rows are built from a handful of batched queries and filtered, sorted and
// paged here, because several columns are derived (balances from the ledger, seats from billing settings) and don't
// exist as SQL columns yet. The contract above is fixed, so a SQL executor can replace runList without changing any
// route or client once the volume needs it (ADR 2026-12-31-admin-list-contract).
import { bad } from '../repo.js';

export const PAGE = 25, MAX_PAGE = 100, TOTAL_CAP = 1000;
const TOP = new Set(['q', 'sort', 'limit', 'cursor']);

const enc = v => Buffer.from(JSON.stringify(v)).toString('base64url');
function dec(c) {
  try { const v = JSON.parse(Buffer.from(String(c), 'base64url').toString('utf8')); if (Array.isArray(v) && v.length === 3) return v; } catch { /* below */ }
  throw bad('That page link is no longer valid. Start the list again.');
}

// spec: { filters: { name: { values?: [...], match(row, value) } }, sorts: { name: row => value }, defaultSort: '-name',
//         search?(row, q) => bool, searchMin?: 2, defaults?: { name: value } }
// `allow` (optional): a function (kind, name) => bool that hides a filter or sort from a role (it then answers 400).
export function parseList(spec, query, { allow = () => true, defaults = {} } = {}) {
  const params = query instanceof URLSearchParams ? query : new URLSearchParams(query || {});
  const filters = { ...(spec.defaults || {}), ...defaults };
  let q = '', sort = spec.defaultSort, limit = PAGE, cursor = null;
  for (const [k, raw] of params) {
    const v = String(raw).trim();
    if (k.startsWith('f.')) {
      const name = k.slice(2), f = spec.filters[name];
      if (!f || !allow('filter', name)) throw bad(`Unknown filter: ${name}.`);
      if (v === '') { delete filters[name]; continue; }
      if (f.values && !f.values.includes(v)) throw bad(`Filter ${name} takes one of: ${f.values.join(', ')}.`);
      filters[name] = v;
    } else if (!TOP.has(k)) throw bad(`Unknown parameter: ${k}.`);
    else if (k === 'q') q = v.slice(0, 200);
    else if (k === 'sort') { if (v) sort = v; }
    else if (k === 'limit') { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw bad('limit must be a whole number from 1.'); limit = Math.min(n, MAX_PAGE); }
    else if (k === 'cursor') cursor = v ? dec(v) : null;
  }
  const key = sort.replace(/^-/, '');
  if (!spec.sorts[key] || !allow('sort', key)) throw bad(`Unknown sort: ${key}.`);
  if (q && q.length < (spec.searchMin ?? 2)) throw bad(`Search with at least ${spec.searchMin ?? 2} characters.`);
  if (cursor && cursor[0] !== sort) throw bad('That page link belongs to another sort order. Start the list again.');
  return { q, filters, sort, key, desc: sort.startsWith('-'), limit, cursor };
}

// Nulls sort last in both directions; ties break on id so the order is total.
function compare(a, b) {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  if (typeof a === 'string' || typeof b === 'string') return String(a).localeCompare(String(b), 'en-GB', { sensitivity: 'base' });
  return a < b ? -1 : 1;
}

export function runList(spec, rows, p) {
  let out = rows;
  for (const [name, v] of Object.entries(p.filters)) out = out.filter(r => spec.filters[name].match(r, v));
  if (p.q && spec.search) { const q = p.q.toLowerCase(); out = out.filter(r => spec.search(r, q)); }
  const val = spec.sorts[p.key];
  // Orders (value, id) pairs: nulls last either way, then the value in the chosen direction, then the id.
  const pair = (vx, ix, vy, iy) => {
    const nx = vx === null || vx === undefined, ny = vy === null || vy === undefined;
    if (nx !== ny) return nx ? 1 : -1;
    return (nx ? 0 : compare(vx, vy) * (p.desc ? -1 : 1)) || compare(String(ix), String(iy));
  };
  out = out.slice().sort((x, y) => pair(val(x), x.id, val(y), y.id));
  const total = out.length >= TOTAL_CAP ? `${TOTAL_CAP}+` : out.length;
  let start = 0;
  if (p.cursor) {
    const [, cv, cid] = p.cursor;
    start = out.findIndex(r => pair(val(r), r.id, cv, cid) > 0);
    if (start < 0) start = out.length;
  }
  const items = out.slice(start, start + p.limit);
  const more = start + p.limit < out.length;
  const last = items[items.length - 1];
  return { items, nextCursor: more && last ? enc([p.sort, val(last) ?? null, last.id]) : null, total, applied: { filters: p.filters, sort: p.sort } };
}

// Days-ago windows shared by "signed up" and "joined" filters.
export const WINDOWS = ['7', '30', '90'];
export const within = (ms, days, nowMs) => !!ms && ms >= nowMs - Number(days) * 864e5;
