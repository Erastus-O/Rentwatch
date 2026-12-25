// Lettings, phase A (foundation): flags, availability gate, money caps, statutory dates, state machines, scope denial.
// Pack file 13: AT04 (cap), AT07 (dates), AT21 (caps), AT30/AT32 (gates). All data fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { createApp } from '../src/server/app.js';
import * as R from '../src/shared/lettings.js';
import { applicant, liveListing, WAIVER } from './lettings-helpers.js';

test('every live capability is off and has no code path (Founder rule: nothing live)', () => {
  for (const [k, v] of Object.entries(R.LIVE)) assert.equal(v, false, k);
  assert.ok(Object.isFrozen(R.LIVE));
});

test('Lettings is never built outside demo mode, whatever is asked for', async () => {
  const prod = createApp({ demo: false, lettings: true, database: {}, dbFile: ':memory:', webhookSecret: 'x', paymentsSecret: 'y' });
  assert.equal(prod.deps.lettings, null);
  await new Promise(r => prod.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${prod.server.address().port}`;
  const r = await fetch(base + '/api/lettings/signup', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: '{}' });
  assert.equal(r.status, 404, 'routes are not registered');
  const tables = prod.deps.db.all(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'lettings_%'`);
  assert.equal(tables.length, 0, 'no Lettings tables in a non-demo database');
  assert.ok(!prod.deps.ops.switches().some(s => s.key.startsWith('lettings')), 'no Lettings switch listed in production');
  await prod.close();
  const off = createApp({ lettings: false, database: {}, dbFile: ':memory:' });
  assert.equal(off.deps.lettings, null);
  off.deps.db.close();
});

test('caps: holding one week, deposit five weeks under £50k, six weeks to £100k, specialist above (AT04, AT21)', () => {
  assert.equal(R.holdingCapPence(120000), 27692);
  assert.equal(R.depositCapPence(120000), 138461);
  assert.equal(R.depositCapPence(120000) - R.holdingCapPence(120000) + 120000, 230769, 'move-in total after credit £2,307.69');
  assert.equal(R.depositWeeks(416667), 6, '£50,000.04 a year');
  assert.equal(R.depositWeeks(416666), 5);
  assert.equal(R.depositCapPence(900000), null, '£108,000 a year is outside the pilot');
});

test('statutory dates: received 25 Dec gives 8 Jan; refusal 27 Dec gives 2 Jan; holidays do not move them (AT07)', () => {
  assert.equal(R.holdingDeadline('2026-12-25'), '2027-01-08');
  assert.equal(R.refundDeadline('2026-12-27'), '2027-01-02');
  assert.equal(R.refundDeadline('2027-01-02'), '2027-01-08', 'a Saturday stays a Saturday trigger');
  assert.equal(R.protectionDeadline('2027-01-10'), '2027-02-08');
});

test('state machines allow only their edges', () => {
  assert.ok(R.canMove('reservation', 'offered', 'checkout_locked'));
  assert.ok(!R.canMove('reservation', 'received', 'offered'), 'money received cannot go back to an open offer');
  assert.ok(!R.canMove('reservation', 'resolution_due', 'expired'), 'a held deposit never simply expires');
  assert.ok(!R.canMove('application', 'tenancy_linked', 'declined'));
  assert.ok(!R.canMove('tenancy', 'draft', 'executed'), 'no execution without issue');
  assert.ok(!R.canMove('envelope', 'voided', 'completed'));
  assert.ok(!R.canMove('move_in', 'scheduled', 'scheduled'));
});

test('affordability matches file 08 exactly; net-only income is not treated as gross (AT13)', () => {
  const a = R.affordability(120000, [{ id: 'inc-1', role: 'lead', status: 'verified', grossAnnual: 4200000 }]);
  assert.equal(a.annualRentPence, 1440000); assert.equal(a.requiredGrossPence, 3600000); assert.equal(a.verifiedGrossPence, 4200000);
  assert.equal(a.grossRatio, 2.9167); assert.equal(a.rentShareGross, 0.3429); assert.equal(a.marginPence, 600000); assert.equal(a.affordability, 'MET');
  const dup = R.affordability(120000, [{ id: 'p', role: 'lead', status: 'verified', grossAnnual: 4200000, dedupeGroup: 'salary' }, { id: 'b', role: 'lead', status: 'verified', grossAnnual: 4200000, dedupeGroup: 'salary' }]);
  assert.equal(dup.verifiedGrossPence, 4200000, 'payroll and the matching bank credit count once');
  const net = R.affordability(120000, [{ id: 'n', role: 'lead', status: 'verified', netAnnual: 2880000 }]);
  assert.equal(net.affordability, 'INSUFFICIENT_EVIDENCE'); assert.equal(net.verifiedGrossPence, 0);
  const guar = R.affordability(120000, [{ id: 'g', role: 'guarantor', status: 'verified', grossAnnual: 9000000 }]);
  assert.equal(guar.affordability, 'INSUFFICIENT_EVIDENCE', 'guarantor income is not household income');
});

let env;
before(async () => { env = await start(); });
after(() => env.close());

test('scope: a landlord cannot see another organisation’s application, an unrelated tenant gets 404 (AT03, AT30)', async () => {
  const o = await env.client().owner();
  const other = (await o.get('/api/state')).data; void other;
  // An application on another landlord's listing (Aire Valley Homes, fictional).
  const anyLive = env.app.deps.db.get(`SELECT l.id FROM listings l JOIN orgs g ON g.id = l.org_id WHERE l.status = 'live' AND g.name LIKE 'Aire Valley%' LIMIT 1`);
  const a = await applicant(env);
  const app = await a.post('/api/lettings/applications', { listingId: anyLive.id, waiver: WAIVER });
  assert.equal(app.status, 200, JSON.stringify(app.data));
  assert.equal((await o.post(`/api/lettings/applications/${app.data.id}/reservation`, { waive: true, rev: 1 })).status, 404, 'another landlord’s application is concealed');
  assert.ok(!(await o.get('/api/lettings/state')).data.applications.some(x => x.id === app.data.id));
  const b = await applicant(env);
  assert.equal((await b.post(`/api/lettings/applications/${app.data.id}/submit`, { rev: 1 })).status, 404);
  assert.equal((await b.post(`/api/lettings/applications/${app.data.id}/withdraw`, { confirm: true })).status, 404);
  // Investors and developers have no route to applicant data at all.
  assert.equal((await b.get('/api/v1/invest/portfolio')).status === 200 && JSON.stringify((await b.get('/api/v1/invest/portfolio')).data).includes(app.data.id), false);
  void liveListing;
});
