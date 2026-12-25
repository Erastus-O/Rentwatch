// Email through Brevo: fails closed, honours the allow-list, retries only temporary errors, seals codes at rest,
// and sends sign-in codes and links straight away. Brevo itself is replaced by a recording fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeMailer, makeSealer } from '../src/server/mailer.js';
import { start } from './helpers.js';
import { DEMO } from '../src/server/seed.js';

function fakeBrevo(replies = []) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    const r = replies.shift() || { status: 201, body: { messageId: '<m' + calls.length + '@brevo>' } };
    return { ok: r.status < 300, status: r.status, json: async () => r.body || {} };
  };
  return { calls, fetchImpl };
}
const mail = (fetchImpl, extra = {}) => makeMailer({ apiKey: 'xkeysib-test-not-real', mode: 'allowlist', allowlist: 'founder@example.com', replyTo: 'support@rentwatch.org.uk', fetchImpl, ...extra });

test('no API key: nothing is sent, the reason is recorded', async () => {
  const m = makeMailer({});
  assert.equal(m.mode, 'off');
  assert.deepEqual(await m.send({ to: 'a@example.com', subject: 's', text: 't' }), { status: 'held', reason: 'Email sending is off (no Brevo API key).' });
});

test('a key without EMAIL_MODE means allow-list mode; only listed addresses get email, with the right request to Brevo', async () => {
  const b = fakeBrevo();
  const m = makeMailer({ apiKey: 'xkeysib-test-not-real', allowlist: 'Founder@Example.com, other@example.com', fetchImpl: b.fetchImpl });
  assert.equal(m.mode, 'allowlist');
  assert.equal((await m.send({ to: 'stranger@example.com', subject: 's', text: 't' })).status, 'held');
  assert.equal(b.calls.length, 0, 'no call for a held message');
  const r = await m.send({ to: 'founder@example.com', subject: 'Hello', text: 'Body', html: '<p>Body</p>', tag: 'verify' });
  assert.deepEqual(r, { status: 'sent', providerId: '<m1@brevo>' });
  const c = b.calls[0];
  assert.equal(c.url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(c.headers['api-key'], 'xkeysib-test-not-real');
  assert.deepEqual(c.body.to, [{ email: 'founder@example.com' }]);
  assert.deepEqual(c.body.sender, { email: 'noreply@rentwatch.org.uk', name: 'RentWatch' });
  assert.equal(c.body.subject, 'Hello'); assert.equal(c.body.textContent, 'Body'); assert.deepEqual(c.body.tags, ['verify']);
});

test('Brevo errors: 5xx and 429 are temporary, 4xx are not, and the key never appears in the error', async () => {
  const b = fakeBrevo([{ status: 503 }, { status: 401, body: { code: 'unauthorized', message: 'Key not found' } }]);
  const m = mail(b.fetchImpl);
  await assert.rejects(m.send({ to: 'founder@example.com', subject: 's', text: 't' }), e => e.temporary === true);
  await assert.rejects(m.send({ to: 'founder@example.com', subject: 's', text: 't' }), e => e.temporary === false && /401 unauthorized/.test(e.message) && !e.message.includes('xkeysib'));
});

test('sealed bodies: codes are not readable in the database', () => {
  const s = makeSealer('secret-a');
  const sealed = s.seal('Your code is 123456');
  assert.match(sealed, /^enc:v1:/); assert.ok(!sealed.includes('123456'));
  assert.equal(s.open(sealed), 'Your code is 123456');
  assert.throws(() => makeSealer('secret-b').open(sealed), 'another secret cannot open it');
});

test('outbox: sent only when Brevo accepts; temporary failures retried up to 3 times, then failed; held messages never sent later', async () => {
  const b = fakeBrevo([{ status: 503 }, { status: 503 }, { status: 503 }]);
  const env = await start({ demo: false, mailer: mail(b.fetchImpl) });
  try {
    const { outbox, db } = env.app.deps;
    const row = id => db.get('SELECT status, attempts, last_error, provider_id, body, available_at FROM outbox WHERE id = ?', id);
    const ok = outbox.enqueue({ kind: 'developerReceipt', channel: 'email', recipient: 'founder@example.com', subject: 'Hi', body: 'Thanks', dedupe: 't1' });
    const held = outbox.enqueue({ kind: 'developerReceipt', channel: 'email', recipient: 'stranger@example.com', subject: 'Hi', body: 'Thanks', dedupe: 't2' });
    const text = outbox.enqueue({ kind: 'invite', channel: 'text', recipient: '07700900000', subject: 'Hi', body: 'Code 999', dedupe: 't3' });
    await outbox.process();
    assert.equal(row(ok).status, 'queued', 'first 503: back in the queue'); assert.equal(row(ok).attempts, 1);
    assert.match(row(held).last_error, /allow-list/); assert.equal(row(held).status, 'cancelled');
    assert.match(row(text).last_error, /Text messages are not connected/);
    for (let i = 0; i < 2; i++) { db.run('UPDATE outbox SET available_at = 0 WHERE id = ?', ok); await outbox.process(); }
    assert.equal(row(ok).status, 'failed'); assert.equal(row(ok).attempts, 3);
    assert.equal(b.calls.length, 3, 'the held and text messages never reached Brevo');
    db.run('UPDATE outbox SET available_at = 0'); await outbox.process();
    assert.equal(b.calls.length, 3, 'nothing is retried after it has failed or been held');
    const good = outbox.enqueue({ kind: 'developerReceipt', channel: 'email', recipient: 'founder@example.com', subject: 'Hi', body: 'Thanks', dedupe: 't4' });
    await Promise.all([outbox.process(), outbox.process()]);
    assert.equal(b.calls.length, 4, 'two workers at once: one send');
    assert.equal(row(good).status, 'sent'); assert.equal(row(good).provider_id, '<m4@brevo>');
  } finally { env.close(); }
});

test('sign-in code and reset link are emailed straight away, with the code or link in the email but not in the database', async () => {
  const b = fakeBrevo();
  const env = await start({ mailer: mail(b.fetchImpl, { allowlist: DEMO.owner.email }), publicUrl: 'https://app.rentwatch.org.uk' });
  try {
    const r = await fetch(env.base + '/api/auth/signin', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: JSON.stringify(DEMO.owner) });
    const data = await r.json();
    assert.equal(data.mfa, true);
    const sent = b.calls.find(x => x.body.subject === 'Your RentWatch sign-in code');
    assert.ok(sent, 'emailed during the request');
    assert.match(sent.body.textContent, new RegExp(`code is ${data.demo.code}`));
    const raw = env.app.deps.db.get(`SELECT body, status FROM outbox WHERE kind = 'mfa'`);
    assert.ok(!raw.body.includes(data.demo.code)); assert.equal(raw.status, 'sent');
    await fetch(env.base + '/api/auth/recover', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: JSON.stringify({ email: DEMO.owner.email }) });
    const reset = b.calls.find(x => x.body.subject === 'Reset your RentWatch password');
    assert.match(reset.body.textContent, /https:\/\/app\.rentwatch\.org\.uk\/app#reset=[\w-]{20,}/);
    assert.match(reset.body.htmlContent, /<a href="https:\/\/app\.rentwatch\.org\.uk\/app#reset=/);
  } finally { env.close(); }
});

test('a server without an email key on a shared database leaves queued email for one that can send', async () => {
  const { makeOutbox } = await import('../src/server/outbox.js');
  const { openDb } = await import('../src/server/db.js');
  const { makeRepo } = await import('../src/server/repo.js');
  const { makeMailer } = await import('../src/server/mailer.js');
  const db = openDb(':memory:', {}); const repo = makeRepo(db);
  const admin = makeOutbox(db, repo, { mailer: makeMailer({}), sealSecret: 's', leaveForSender: true });
  admin.enqueue({ kind: 'dev_invite', recipient: 'developer@rentwatch.org.uk', subject: 'Invitation', body: 'Join', dedupe: 'inv-1' });
  await admin.process();
  assert.equal(db.get(`SELECT status FROM outbox WHERE kind = 'dev_invite'`).status, 'queued');
  const sent = [];
  const site = makeOutbox(db, repo, { sealSecret: 's', mailer: makeMailer({ apiKey: 'k', allowlist: 'developer@rentwatch.org.uk', fetchImpl: async (u, o) => { sent.push(JSON.parse(o.body)); return { ok: true, json: async () => ({ messageId: 'm1' }) }; } }) });
  await site.process();
  assert.equal(db.get(`SELECT status FROM outbox WHERE kind = 'dev_invite'`).status, 'sent');
  assert.equal(sent[0].to[0].email, 'developer@rentwatch.org.uk');
});
