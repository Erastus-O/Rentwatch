// The admin list contract (docs/admin/PLAN.md 3.3, acceptance P1-01): filters and sorts from an allow-list (unknown ones
// answer 400), 25 rows a page with a keyset cursor, a cap of 100 a page, totals capped at 1,000.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { staffByRole } from './admin-helpers.js';
import { parseList, runList, MAX_PAGE } from '../src/server/admin/lists.js';
import { LANDLORD_LIST } from '../src/server/admin/landlords.js';
import { now } from '../src/shared/domain.js';

const SPEC = {
  filters: { colour: { values: ['red', 'blue'], match: (r, v) => r.colour === v } },
  sorts: { n: r => r.n, name: r => r.name },
  defaultSort: 'n',
  search: (r, q) => r.name.toLowerCase().includes(q),
};
const ROWS = Array.from({ length: 1205 }, (_, i) => ({ id: `r${String(i).padStart(4, '0')}`, n: i % 7 === 0 ? null : i % 50, name: `Row ${i}`, colour: i % 2 ? 'red' : 'blue' }));

test('unit: unknown filters, sorts, parameters and values answer 400; limits are capped at 100', () => {
  const q = s => parseList(SPEC, new URLSearchParams(s));
  assert.throws(() => q('f.size=big'), e => e.status === 400 && /Unknown filter: size/.test(e.message));
  assert.throws(() => q('f.colour=green'), e => e.status === 400 && /red, blue/.test(e.message));
  assert.throws(() => q('sort=-height'), e => e.status === 400 && /Unknown sort/.test(e.message));
  assert.throws(() => q('page=2'), e => e.status === 400 && /Unknown parameter/.test(e.message));
  assert.throws(() => q('limit=0'), e => e.status === 400);
  assert.throws(() => q('cursor=not-a-cursor'), e => e.status === 400);
  assert.throws(() => q('q=a'), e => e.status === 400, 'search needs two characters');
  assert.equal(q('limit=500').limit, MAX_PAGE);
  assert.equal(q('').limit, 25);
});

test('unit: keyset paging walks every row once in order, nulls last, in both directions; totals stop at 1,000', () => {
  for (const sort of ['n', '-n', 'name', '-name']) {
    let cursor = null, seen = [];
    do {
      const p = parseList(SPEC, new URLSearchParams({ sort, limit: '100', ...(cursor ? { cursor } : {}) }));
      const r = runList(SPEC, ROWS, p);
      assert.equal(r.total, '1000+');
      seen.push(...r.items.map(x => x.id));
      cursor = r.nextCursor;
    } while (cursor);
    assert.equal(seen.length, ROWS.length, sort);
    assert.equal(new Set(seen).size, ROWS.length, `${sort}: no repeats`);
    if (sort.endsWith('n') && sort.length <= 2) {
      const vals = seen.map(id => ROWS.find(r => r.id === id).n), firstNull = vals.indexOf(null);
      assert.ok(vals.slice(firstNull).every(v => v === null), `${sort}: nulls last`);
    }
  }
  const p = parseList(SPEC, new URLSearchParams('f.colour=red&q=row 1&sort=-n'));
  const r = runList(SPEC, ROWS, p);
  assert.ok(r.items.every(x => x.colour === 'red' && x.name.startsWith('Row 1')));
  assert.equal(typeof r.total, 'number');
  // A cursor from one sort can't be used with another.
  const c = runList(SPEC, ROWS, parseList(SPEC, new URLSearchParams('sort=n'))).nextCursor;
  assert.throws(() => parseList(SPEC, new URLSearchParams({ sort: 'name', cursor: c })), e => e.status === 400);
});

let env, staff, db;
before(async () => {
  env = await start({ adminHost: null });
  db = env.app.deps.db;
  staff = await staffByRole(env, ['finance', 'support', 'readonly']);
  // 60 FICTIONAL landlords on different plans, signed up over 60 days.
  const t = now();
  for (let i = 0; i < 60; i++) {
    const id = `org_fx_${String(i).padStart(2, '0')}`;
    db.run('INSERT INTO orgs (id, name, owner_id, created_at, is_test) VALUES (?,?,?,?,0)', id, `Fixture Lettings ${i} (fictional)`, `usr_fx_${i}`, t - i * 864e5);
    db.run(`INSERT INTO users (id, org_id, role, name, email, pw_hash, verified, created_at) VALUES (?,?, 'owner', ?, ?, 'x', 1, ?)`, `usr_fx_${i}`, id, `Owner ${i}`, `owner${i}@fixture.example`, t - i * 864e5);
    db.run('INSERT INTO subscriptions (org_id, state, plan) VALUES (?,?,?)', id, i % 3 === 0 ? 'trial' : 'active', i % 3 === 0 ? null : i % 3 === 1 ? 'basic' : 'premium');
  }
});
after(() => env.close());

test('P1-01: the Landlords list pages 25 at a time with a cursor, sorts each sortable column and filters', async () => {
  const f = staff.finance;
  const first = (await f.get('/api/v1/ops/landlords?f.test=hidden')).data;
  assert.equal(first.items.length, 25);
  assert.equal(first.total, 60, 'the demo organisations are test accounts, hidden here');
  const second = (await f.get(`/api/v1/ops/landlords?f.test=hidden&cursor=${first.nextCursor}`)).data;
  const third = (await f.get(`/api/v1/ops/landlords?f.test=hidden&cursor=${second.nextCursor}`)).data;
  assert.equal(third.items.length, 10); assert.equal(third.nextCursor, null);
  const ids = [...first.items, ...second.items, ...third.items].map(x => x.id);
  assert.equal(new Set(ids).size, 60);
  assert.deepEqual(first.items.slice(0, 2).map(x => x.name), ['Fixture Lettings 0 (fictional)', 'Fixture Lettings 1 (fictional)'], 'newest first by default');
  for (const s of Object.keys(LANDLORD_LIST.sorts)) for (const dir of ['', '-']) assert.equal((await f.get(`/api/v1/ops/landlords?sort=${dir}${s}`)).status, 200, s);
  const premium = (await f.get('/api/v1/ops/landlords?f.plan=premium&f.test=hidden&limit=100')).data;
  assert.equal(premium.total, 20); assert.ok(premium.items.every(x => x.plan === 'premium'));
  assert.equal((await f.get('/api/v1/ops/landlords?f.state=trialing&f.test=hidden')).data.total, 20);
  assert.equal((await f.get('/api/v1/ops/landlords?f.signed_up=7&f.test=hidden')).data.total, 8, 'signed up in the last 7 days (day 0 to day 7)');
  assert.equal((await f.get('/api/v1/ops/landlords?f.awaiting=yes&f.test=hidden')).data.total, 0);
  assert.equal((await f.get('/api/v1/ops/landlords?f.arrears=yes')).status, 200);
  assert.equal((await f.get('/api/v1/ops/landlords?f.colour=red')).status, 400);
  assert.equal((await f.get('/api/v1/ops/landlords?sort=-mrr')).status, 400);
  assert.equal((await f.get('/api/v1/ops/landlords?limit=1000')).data.items.length, 63, 'capped at 100; 63 landlords in all (3 demo + 60)');
  // Search: name, exact owner email, a tenancy postcode or reference.
  assert.equal((await f.get('/api/v1/ops/landlords?q=lettings 42')).data.items[0].name, 'Fixture Lettings 42 (fictional)');
  assert.equal((await f.get('/api/v1/ops/landlords?q=owner7@fixture.example')).data.total, 1);
  assert.ok((await f.get('/api/v1/ops/landlords?q=LS3 1HS')).data.items.some(x => x.name === 'Patel Homes, Leeds'));
  // One audit row per list request, not per row.
  const n = db.get(`SELECT COUNT(*) AS n FROM ops_audit WHERE action = 'console.list.landlords'`).n;
  await f.get('/api/v1/ops/landlords');
  assert.equal(db.get(`SELECT COUNT(*) AS n FROM ops_audit WHERE action = 'console.list.landlords'`).n, n + 1);
});

test('P1-02: money fields are absent (not null) for support and readonly; readonly sees no owner', async () => {
  const fin = (await staff.finance.get('/api/v1/ops/landlords?q=patel')).data.items[0];
  assert.ok('mrr' in fin && 'arrearsTotal' in fin && fin.owner);
  const sup = (await staff.support.get('/api/v1/ops/landlords?q=patel')).data.items[0];
  assert.ok(!('mrr' in sup) && !('arrearsTotal' in sup), 'absent, not null');
  assert.match(sup.owner.email, /•••@/, 'masked');
  const ro = (await staff.readonly.get('/api/v1/ops/landlords?q=patel')).data.items[0];
  assert.ok(!('owner' in ro) && !('mrr' in ro) && !('lastActive' in ro));
  assert.equal(typeof ro.arrears, 'number', 'counts stay');
});
