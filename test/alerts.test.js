import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';

let env;
before(async () => { env = await start(); });
after(() => env.close());
const post = (path, body) => fetch(env.base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: JSON.stringify(body) })
  .then(async r => ({ status: r.status, data: await r.json().catch(() => ({})) }));
const mail = to => env.app.deps.db.all(`SELECT id FROM outbox WHERE kind = 'alert' AND recipient = ? ORDER BY created_at, rowid`, to).map(r => env.app.deps.outbox.read(r.id));
const tokenIn = (body, kind) => body.match(new RegExp(`alerts\\?${kind}=([\\w.-]+)`))[1];
const GOOD = { title: 'Garden flat in Headingley', type: 'flat', area: 'Headingley, Leeds', district: 'LS6', bedrooms: 2, rent: '950', deposit: '1096', holding: '219',
  available: '2027-02-01', epc: 'C', councilTax: 'B', furnished: 'unfurnished', description: 'A bright flat near the park with a modern kitchen and good transport links.' };

test('an alert is confirmed by email first, sends only new homes, once each, and can be stopped', async () => {
  const email = 'renter@example.com', query = 'loc=Leeds&r=5&bmin=2';
  assert.equal((await post('/api/public/alerts', { email, query, frequency: 'instant' })).status, 400, 'needs consent');
  assert.equal((await post('/api/public/alerts', { email, query, frequency: 'hourly', consent: true })).status, 400);
  assert.equal((await post('/api/public/alerts', { email, query, frequency: 'instant', consent: true })).status, 200);
  const [confirmMail] = mail(email);
  assert.match(confirmMail.subject, /Confirm/);
  assert.match(confirmMail.body, /Leeds \+ 5 mi · 2\+ beds/);
  const row = env.app.deps.db.get('SELECT * FROM search_alerts WHERE email = ?', email);
  assert.equal(row.status, 'pending');
  assert.ok(!row.token_hash.includes(tokenIn(confirmMail.body, 'confirm')), 'only a hash of the token is kept');

  // Nothing is sent before confirmation.
  const o = await env.client().owner();
  const a = (await o.post('/api/listings', GOOD)).data.id;
  await o.put(`/api/listings/${a}`, GOOD);
  assert.equal((await o.post(`/api/listings/${a}/status`, { status: 'live' })).status, 200);
  assert.equal(mail(email).length, 1);

  assert.equal((await post('/api/public/alerts/confirm', { token: 'wrong' })).status, 404);
  const ok = await post('/api/public/alerts/confirm', { token: tokenIn(confirmMail.body, 'confirm') });
  assert.equal(ok.status, 200); assert.equal(ok.data.frequency, 'instant');
  env.app.deps.alerts.run();
  assert.equal(mail(email).length, 1, 'homes already listed at confirmation are not sent');

  // A new matching home goes live: one email, straight away. Running again sends nothing more.
  const b = (await o.post('/api/listings', { ...GOOD, title: 'Two-bed near the park' })).data.id;
  await o.put(`/api/listings/${b}`, { ...GOOD, title: 'Two-bed near the park' });
  await o.post(`/api/listings/${b}/status`, { status: 'live' });
  const sent = mail(email);
  assert.equal(sent.length, 2);
  assert.match(sent[1].subject, /^1 new home for your search/);
  assert.match(sent[1].body, /Two-bed near the park/);
  assert.match(sent[1].body, /#rent\?loc=Leeds/);
  env.app.deps.alerts.run();
  assert.equal(mail(email).length, 2, 'each home is sent once');

  // A one-bed does not match.
  const c = (await o.post('/api/listings', { ...GOOD, title: 'One-bed', bedrooms: 1 })).data.id;
  await o.put(`/api/listings/${c}`, { ...GOOD, title: 'One-bed', bedrooms: 1 });
  await o.post(`/api/listings/${c}/status`, { status: 'live' });
  assert.equal(mail(email).length, 2);

  // The stop link in every email works; a tampered one does not.
  const stop = tokenIn(sent[1].body, 'stop');
  assert.equal((await post('/api/public/alerts/stop', { token: stop.slice(0, -2) + 'xx' })).status, 404);
  assert.equal((await post('/api/public/alerts/stop', { token: stop })).status, 200);
  assert.equal(env.app.deps.db.get('SELECT status FROM search_alerts WHERE email = ?', email).status, 'stopped');
  assert.equal((await post('/api/public/alerts/confirm', { token: tokenIn(confirmMail.body, 'confirm') })).status, 404, 'a stopped alert cannot be revived by the old link');
});

test('daily alerts wait a day between emails; asking twice does not make two alerts', async () => {
  const email = 'daily@example.com', query = 'loc=LS6';
  await post('/api/public/alerts', { email, query, frequency: 'daily', consent: true });
  await post('/api/public/alerts', { email, query, frequency: 'daily', consent: true });
  assert.equal(env.app.deps.db.all('SELECT id FROM search_alerts WHERE email = ?', email).length, 1);
  const confirms = mail(email);
  await post('/api/public/alerts/confirm', { token: tokenIn(confirms.at(-1).body, 'confirm') });
  const db = env.app.deps.db;
  // Pretend the homes matched so far are new, then run twice: one digest only.
  db.run(`UPDATE search_alerts SET sent_ids = '[]' WHERE email = ?`, email);
  env.app.deps.alerts.run(); env.app.deps.alerts.run();
  const digests = mail(email).filter(m => /new home/.test(m.subject));
  assert.equal(digests.length, 1);
  assert.match(digests[0].body, /once a day/);
});
