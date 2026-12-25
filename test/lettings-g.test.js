// Lettings, phase G: staff queue and views, deadlines independent of waiting, notices, aggregates, existing flows.
// Pack file 13: AT26, AT27 (partial), AT30, AT32. All data fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { applicant, liveListing, staff, myApp, fillSections, WAIVER } from './lettings-helpers.js';

let env, o, db, hp;
before(async () => { env = await start(); o = await env.client().owner(); db = env.app.deps.db; hp = await liveListing(o); });
after(() => env.close());

test('the Lettings workspace is for its roles only; others are refused (AT26)', async () => {
  const fin = await staff(env, 'Fin', ['finance']), sup = await staff(env, 'Sup', ['support']);
  assert.ok((await fin.get('/api/v1/ops/me')).data.workspaces.includes('lettings'));
  assert.ok(!(await sup.get('/api/v1/ops/me')).data.workspaces.includes('lettings'));
  assert.equal((await sup.get('/api/v1/ops/lettings')).status, 403);
  const ov = await fin.get('/api/v1/ops/lettings');
  assert.equal(ov.status, 200); assert.match(ov.data.testMode, /Test mode/);
  assert.equal(ov.data.journalBalanced.total, 0);
  const owner = await env.client().owner();
  assert.equal((await owner.get('/api/v1/ops/lettings')).status, 401, 'a landlord session is not a staff session');
});

test('two staff claiming the same lettings case: one owner; waiting never moves a statutory date (AT26)', async () => {
  const a = await applicant(env, { name: 'Queue Fictional' });
  const { data: { id } } = await a.post('/api/lettings/applications', { listingId: hp.id, waiver: WAIVER });
  const rev = () => db.get('SELECT rev FROM lettings_applications WHERE id = ?', id).rev;
  db.run(`UPDATE lettings_reservations SET status = 'cancelled' WHERE listing_id = ? AND status IN ('offered','checkout_locked','received','resolution_due')`, hp.id);
  await o.post(`/api/lettings/applications/${id}/reservation`, { amount: 20000, rev: rev() });
  const res = db.get('SELECT * FROM lettings_reservations WHERE application_id = ?', id);
  const co = await a.post(`/api/lettings/reservations/${res.id}/checkout`, {}, { 'Idempotency-Key': 'g1' });
  await a.post(`/api/lettings/sandbox/attempts/${co.data.attemptId}`, { scenario: 'succeeded' });
  await a.post(`/api/lettings/applications/${id}/withdraw`, { confirm: true });
  const c = db.get(`SELECT * FROM cases WHERE key = ?`, 'lettings:refund:' + res.id);
  assert.ok(c, 'refund case opened'); assert.equal(c.team, 'lettings');
  const s1 = await staff(env, 'One', ['finance']), s2 = await staff(env, 'Two', ['finance']);
  const both = await Promise.all([s1.post(`/api/v1/cases/${c.id}/claim`), s2.post(`/api/v1/cases/${c.id}/claim`)]);
  assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
  const owner = both[0].status === 200 ? s1 : s2;
  const due = db.get(`SELECT due_date FROM lettings_resolutions WHERE reservation_id = ?`, res.id).due_date;
  await owner.post(`/api/v1/cases/${c.id}/wait`, { dependency: 'Provider confirmation', followUp: Date.now() + 30 * 864e5, rev: db.get('SELECT rev FROM cases WHERE id = ?', c.id).rev });
  assert.equal(db.get(`SELECT due_date FROM lettings_resolutions WHERE reservation_id = ?`, res.id).due_date, due, 'statutory date unchanged by waiting');
});

test('notices carry no applicant details in the subject and say test mode; one per event (AT27)', async () => {
  const rows = db.all(`SELECT id, subject, dedupe_key FROM outbox WHERE kind = 'lettings'`);
  assert.ok(rows.length > 0);
  for (const r of rows) {
    assert.match(r.subject, /test mode/i);
    assert.ok(!/@|Fictional|Queue/.test(r.subject), r.subject);
    assert.match(env.app.deps.outbox.read(r.id).body, /Test mode/);
  }
  assert.equal(new Set(rows.map(r => r.dedupe_key)).size, rows.length);
});

test('aggregates only, with small groups suppressed; no applicant data on investor or developer routes (AT30)', async () => {
  const fin = await staff(env, 'Agg', ['finance']);
  const f = (await fin.get('/api/v1/ops/lettings')).data.funnel;
  assert.equal(f.applications, '<10', 'fewer than 10 are not shown as a number');
  const text = JSON.stringify(f);
  assert.ok(!/Fictional|@/.test(text));
  const pub = await fetch(env.base + '/api/v1/dev/me'); assert.notEqual(pub.status, 200);
  const inv = await fetch(env.base + '/api/public/investors/example');
  assert.ok(!(await inv.text()).includes('lettings'));
});

test('the staff application view is minimal and audited: no section answers', async () => {
  const a = await applicant(env, { name: 'Minimal Fictional' });
  const { data: { id } } = await a.post('/api/lettings/applications', { listingId: hp.id, waiver: WAIVER });
  await fillSections(a, await myApp(a, id));
  const v = await staff(env, 'Ver', ['verification']);
  const r = await v.get(`/api/v1/ops/lettings/applications/${id}`);
  assert.equal(r.status, 200);
  assert.ok(!JSON.stringify(r.data).includes('Fictional Street'), 'no addresses or answers');
  assert.ok(db.get(`SELECT id FROM ops_audit WHERE action = 'lettings.application.read' AND target = ?`, id));
});

test('existing flows are unchanged: direct tenancy invitation and tenant sign-in still work (AT32)', async () => {
  const s = (await o.get('/api/state')).data;
  const t = s.tenancies.find(x => x.status === 'active' && x.inviteStatus.state !== 'joined');
  if (t) { const r = await o.post(`/api/tenancies/${t.id}/invites`); assert.equal(r.status, 200, JSON.stringify(r.data)); }
  const tn = await env.client().tenant();
  const st = (await tn.get('/api/state')).data;
  assert.ok(st.tenancy, 'the seeded tenant still sees their rent account');
  assert.equal(st.lettings, true);
  assert.deepEqual((await tn.get('/api/lettings/state')).data.applications, [], 'no applications for an existing tenant who has not applied');
});
