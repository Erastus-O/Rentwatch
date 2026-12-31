// Support inbox (docs/admin/PLAN.md 2.8, 3.5; acceptance P1-07 to P1-10): the customer's Help → Contact RentWatch, the
// staff inbox and conversation, reply by email through the outbox, internal notes, assign, solve and reopen, the
// staffed-hours reply targets, escalation to a case linked both ways, role scoping, logged emails, and the retention
// sweep that does nothing until approved.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, setClock, advance } from './helpers.js';
import { staffByRole, staffClient } from './admin-helpers.js';
import { DEMO } from '../src/server/seed.js';
import { addStaffed, dueFor, londonTime, SUPPORT_RETENTION, LIMITS } from '../src/server/admin/support.js';
import { now } from '../src/shared/domain.js';

const ROLES = ['support', 'rent', 'reviewer', 'verification', 'readonly', 'finance'];
let env, D, db, by, owner, tenant, ops2;
// Sessions expire (staff after 8 hours): after moving the clock, everyone signs in again.
async function signInAll() {
  by = {};
  for (const r of ROLES) by[r] = await staffClient(env, `${r}.only@rentwatch.test`, `${r} role password 2026`);
  ops2 = await staffClient(env, 'ops@rentwatch.example', 'admin-demo-2026-ops');
  owner = await env.client().owner();
  tenant = await env.client().tenant();
}
async function at(ms) { setClock(ms); await signInAll(); }
before(async () => {
  env = await start({ adminHost: null });
  D = env.app.deps; db = D.db;
  await staffByRole(env, ROLES);
  await signInAll();
});
after(() => env.close());

test('P1-09: reply targets count staffed hours (Mon–Fri 09:00–17:30 London)', () => {
  // A P3 conversation created Friday 16:00 London is due Tuesday 16:00 (two staffed days of 8.5 hours).
  assert.equal(new Date(dueFor(londonTime(2026, 12, 18, 16, 0), 'P3')).toISOString(), new Date(londonTime(2026, 12, 22, 16, 0)).toISOString());
  // P1: 4 staffed hours; created Friday 16:00 → Monday 11:30.
  assert.equal(dueFor(londonTime(2026, 12, 18, 16, 0), 'P1'), londonTime(2026, 12, 21, 11, 30));
  // Saturday counts from Monday 09:00; P2 is one staffed day → Monday 17:30.
  assert.equal(dueFor(londonTime(2026, 12, 19, 10, 0), 'P2'), londonTime(2026, 12, 21, 17, 30));
  // British Summer Time: 09:00 London is 08:00 UTC.
  assert.equal(new Date(addStaffed(Date.parse('2027-06-14T07:00:00Z'), 60)).toISOString(), '2027-06-14T09:00:00.000Z');
});

test('P1-07: a landlord and a tenant each open a conversation from Help and see only their own', async () => {
  const a = await owner.post('/api/support/conversations', { topic: 'billing', subject: 'Seat charge question', message: 'Why was I charged for a tenancy on 18 December?' });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  assert.match(a.data.ref, /^S-2026-\d{5}$/);
  assert.equal(a.data.messages.length, 1); assert.equal(a.data.messages[0].from, 'you');
  const b = await tenant.post('/api/support/conversations', { topic: 'rent', subject: 'Payment not showing', message: 'I paid £350 yesterday and it is not in my rent account.' });
  assert.equal(b.status, 200);
  assert.deepEqual((await owner.get('/api/support/conversations')).data.conversations.map(c => c.id), [a.data.id]);
  assert.deepEqual((await tenant.get('/api/support/conversations')).data.conversations.map(c => c.id), [b.data.id]);
  assert.equal((await tenant.get(`/api/support/conversations/${a.data.id}`)).status, 404, "another user's conversation is 404");
  assert.equal((await owner.post(`/api/support/conversations/${b.data.id}/reply`, { message: 'Hi' })).status, 404);
  assert.equal((await env.client().get('/api/support/conversations')).status, 401);
  // Priorities from the topic and the words: billing → P2; urgent words → P1.
  const row = db.get('SELECT * FROM support_conversations WHERE id = ?', a.data.id);
  assert.equal(row.priority, 'P2'); assert.equal(row.customer_kind, 'landlord'); assert.equal(row.org_id, db.get('SELECT org_id FROM users WHERE email = ?', DEMO.owner.email).org_id);
  const t = db.get('SELECT * FROM support_conversations WHERE id = ?', b.data.id);
  assert.equal(t.customer_kind, 'tenant'); assert.ok(t.tenancy_id);
  // Both land in the staff inbox with masked emails and no message bodies.
  const inbox = (await by.support.get('/api/v1/ops/conversations')).data;
  assert.ok(inbox.items.some(x => x.id === a.data.id) && inbox.items.some(x => x.id === b.data.id));
  assert.ok(!JSON.stringify(inbox).includes('I paid £350'));
  assert.match(inbox.items.find(x => x.id === b.data.id).email, /•••@/);
  // Audit: customer actions are recorded with the customer as actor, without the words.
  assert.ok(db.get(`SELECT id FROM ops_audit WHERE action = 'conversation.customer_create' AND target = ?`, a.data.id));
});

test('P1-08: a staff reply is queued once in the outbox, shows in the thread, sets the first reply; internal notes never reach the customer', async () => {
  const c = (await tenant.post('/api/support/conversations', { topic: 'other', subject: 'Changing my email', message: 'How do I change my email address?' })).data;
  const d0 = (await by.support.get(`/api/v1/ops/conversations/${c.id}`)).data;
  assert.equal(d0.status, 'open'); assert.equal(d0.firstRepliedAt, null); assert.ok(d0.nextReplyDue > now());
  assert.equal((await by.support.post(`/api/v1/ops/conversations/${c.id}/note`, { body: 'INTERNAL: tenant previously asked about this on the phone.', rev: d0.rev })).status, 200);
  assert.equal((await by.support.post(`/api/v1/ops/conversations/${c.id}/reply`, { body: 'Hello', rev: d0.rev })).status, 409, 'a stale revision is refused');
  const d1 = (await by.support.get(`/api/v1/ops/conversations/${c.id}`)).data;
  const r = await by.support.post(`/api/v1/ops/conversations/${c.id}/reply`, { body: 'Open Settings, then Personal details, and change it there.', rev: d1.rev });
  assert.equal(r.status, 200); assert.equal(r.data.emailed, true);
  const mail = db.all(`SELECT * FROM outbox WHERE dedupe_key = ?`, `support-reply:${r.data.messageId}`);
  assert.equal(mail.length, 1); assert.equal(mail[0].recipient, DEMO.tenant.email); assert.equal(mail[0].kind, 'supportReply');
  assert.match(D.outbox.read(mail[0].id).body, /Open Settings, then Personal details/);
  const row = db.get('SELECT * FROM support_conversations WHERE id = ?', c.id);
  assert.ok(row.first_replied_at); assert.equal(row.status, 'waiting_customer'); assert.equal(row.next_reply_due, null, 'waiting on the customer pauses the clock');
  assert.equal(row.assignee, db.get(`SELECT id FROM staff WHERE email = 'support.only@rentwatch.test'`).id, 'the first replier is assigned');
  // The customer's thread: the reply from "RentWatch", never the note, never the staff member's name.
  const mine = (await tenant.get(`/api/support/conversations/${c.id}`)).data;
  assert.deepEqual(mine.messages.map(m => m.from), ['you', 'rentwatch']);
  const json = JSON.stringify(mine);
  assert.ok(!json.includes('INTERNAL'), 'internal note hidden'); assert.ok(!json.includes('Support Person'), 'staff name hidden');
  assert.equal(mine.statusLabel, 'RentWatch replied');
  // The staff thread has the note, tinted as internal, and the email state of the reply.
  const d2 = (await by.support.get(`/api/v1/ops/conversations/${c.id}`)).data;
  assert.ok(d2.messages.some(m => m.vis === 'internal' && m.body.startsWith('INTERNAL')));
  assert.ok(d2.messages.find(m => m.id === r.data.messageId).email);
});

test('P1-09: a customer reply restarts the clock; a missed target is marked once', async () => {
  await at(londonTime(2026, 12, 18, 16, 0)); // Friday 16:00 London
  const c = (await owner.post('/api/support/conversations', { topic: 'other', subject: 'Export question', message: 'Can I export my ledger?' })).data;
  const row = () => db.get('SELECT * FROM support_conversations WHERE id = ?', c.id);
  assert.equal(row().next_reply_due, londonTime(2026, 12, 22, 16, 0));
  const d = (await by.support.get(`/api/v1/ops/conversations/${c.id}`)).data;
  await by.support.post(`/api/v1/ops/conversations/${c.id}/reply`, { body: 'Yes: Rent account, then Statement.', rev: d.rev });
  assert.equal(row().next_reply_due, null);
  await at(londonTime(2026, 12, 21, 10, 0)); // Monday 10:00
  await owner.post(`/api/support/conversations/${c.id}/reply`, { message: 'Thanks, and as a PDF?' });
  assert.equal(row().status, 'waiting_us');
  assert.equal(row().next_reply_due, dueFor(londonTime(2026, 12, 21, 10, 0), 'P3'));
  // A second customer message keeps the oldest unanswered due time.
  const due = row().next_reply_due;
  await at(londonTime(2026, 12, 21, 15, 0));
  await owner.post(`/api/support/conversations/${c.id}/reply`, { message: 'Any news?' });
  assert.equal(row().next_reply_due, due);
  // Past the target: marked once.
  await at(due + 60e3);
  assert.equal((await by.support.get(`/api/v1/ops/conversations?f.sla=breached`)).data.items.some(x => x.id === c.id), true);
  const first = row().breached_at;
  assert.equal(first, due);
  await at(due + 86400e3);
  D.admin.support.markBreaches();
  assert.equal(row().breached_at, first, 'set once');
  await at(Date.parse('2026-12-18T12:00:00Z'));
});

test('assign, tags, priority, solve and reopen; a reply after 14 days starts a new linked conversation', async () => {
  const c = (await owner.post('/api/support/conversations', { topic: 'account', subject: 'Two-step sign-in', message: 'I changed my phone.' })).data;
  const rev = async () => (await by.support.get(`/api/v1/ops/conversations/${c.id}`)).data.rev;
  const morgan = db.get(`SELECT id FROM staff WHERE email = 'ops@rentwatch.example'`).id;
  assert.equal((await by.support.post(`/api/v1/ops/conversations/${c.id}/assign`, { to: morgan, rev: await rev() })).status, 200);
  assert.equal(db.get('SELECT assignee FROM support_conversations WHERE id = ?', c.id).assignee, morgan);
  const verifier = db.get(`SELECT id FROM staff WHERE email = 'verification.only@rentwatch.test'`).id;
  assert.equal((await by.support.post(`/api/v1/ops/conversations/${c.id}/assign`, { to: verifier, rev: await rev() })).status, 400, 'only someone who works the team');
  assert.deepEqual((await by.support.post(`/api/v1/ops/conversations/${c.id}/tags`, { add: ['MFA', 'phone change'], rev: await rev() })).data.tags, ['mfa', 'phone-change']);
  assert.equal((await by.support.post(`/api/v1/ops/conversations/${c.id}/tags`, { add: ['no spaces!'], rev: await rev() })).status, 400);
  assert.equal((await by.support.post(`/api/v1/ops/conversations/${c.id}/priority`, { priority: 'P1', rev: await rev() })).status, 400, 'needs a reason');
  assert.equal((await by.support.post(`/api/v1/ops/conversations/${c.id}/priority`, { priority: 'P1', reason: 'Locked out', rev: await rev() })).status, 200);
  assert.equal((await by.support.get(`/api/v1/ops/conversations?f.tag=mfa&f.priority=P1`)).data.items[0].id, c.id);
  assert.equal((await by.support.post(`/api/v1/ops/conversations/${c.id}/status`, { status: 'solved', rev: await rev() })).status, 400, 'needs a reason category');
  assert.equal((await by.support.post(`/api/v1/ops/conversations/${c.id}/status`, { status: 'solved', reason: 'answered', rev: await rev() })).status, 200);
  assert.equal((await by.support.get('/api/v1/ops/conversations')).data.items.some(x => x.id === c.id), false, 'solved leaves the active view');
  assert.equal((await by.support.get('/api/v1/ops/conversations?f.status=solved')).data.items.some(x => x.id === c.id), true);
  assert.equal((await by.support.post(`/api/v1/ops/conversations/${c.id}/status`, { status: 'reopen', rev: await rev() })).status, 400, 'reopening needs a reason');
  assert.equal((await by.support.post(`/api/v1/ops/conversations/${c.id}/status`, { status: 'reopen', reason: 'Customer called back', rev: await rev() })).status, 200);
  assert.equal(db.get('SELECT status FROM support_conversations WHERE id = ?', c.id).status, 'waiting_us');
  // Solved again; the customer replies within 14 days → reopened; after 14 days → a new conversation that follows it.
  await by.support.post(`/api/v1/ops/conversations/${c.id}/status`, { status: 'solved', reason: 'fixed', rev: await rev() });
  await at(now() + 3 * 864e5);
  assert.equal((await owner.post(`/api/support/conversations/${c.id}/reply`, { message: 'It happened again.' })).data.id, c.id);
  assert.equal(db.get('SELECT status FROM support_conversations WHERE id = ?', c.id).status, 'waiting_us');
  await by.support.post(`/api/v1/ops/conversations/${c.id}/status`, { status: 'solved', reason: 'fixed', rev: await rev() });
  await at(now() + 15 * 864e5);
  const next = (await owner.post(`/api/support/conversations/${c.id}/reply`, { message: 'Back again.' })).data;
  assert.notEqual(next.id, c.id); assert.equal(next.followsFrom, (await by.support.get(`/api/v1/ops/conversations/${c.id}`)).data.ref);
  assert.equal(db.get('SELECT previous_id FROM support_conversations WHERE id = ?', next.id).previous_id, c.id);
  await at(Date.parse('2026-12-18T12:00:00Z'));
});

test('P1-10: escalate creates exactly one case on the chosen team, linked both ways; repeating adds to it', async () => {
  const c = (await tenant.post('/api/support/conversations', { topic: 'rent', subject: 'Refund please', message: 'I paid twice in December.' })).data;
  const rev = async () => (await by.support.get(`/api/v1/ops/conversations/${c.id}`)).data.rev;
  assert.equal((await by.support.post(`/api/v1/ops/conversations/${c.id}/escalate`, { team: 'payments', priority: 'P2', rev: await rev() })).status, 400, 'needs what the team must do');
  const e1 = (await by.support.post(`/api/v1/ops/conversations/${c.id}/escalate`, { team: 'payments', priority: 'P2', reason: 'Check the duplicate payment and refund one.', rev: await rev() })).data;
  const e2 = (await by.support.post(`/api/v1/ops/conversations/${c.id}/escalate`, { team: 'payments', priority: 'P2', reason: 'Customer chased.', rev: await rev() })).data;
  assert.equal(e1.caseId, e2.caseId); assert.equal(e2.repeated, true);
  assert.equal(db.get(`SELECT COUNT(*) AS n FROM cases WHERE key = ? AND status NOT IN ('resolved','closed')`, `conversation:${c.id}`).n, 1);
  const kase = db.get('SELECT * FROM cases WHERE id = ?', e1.caseId);
  assert.equal(kase.team, 'payments'); assert.equal(kase.subject_type, 'conversation'); assert.equal(kase.subject_id, c.id);
  // Both ways: the conversation shows the case, the case shows the conversation.
  assert.equal((await by.support.get(`/api/v1/ops/conversations/${c.id}`)).data.case.id, e1.caseId);
  assert.equal((await ops2.get(`/api/v1/cases/${e1.caseId}`)).data.conversation.id, c.id);
});

test('role scoping: who reads, who replies, and team routing', async () => {
  const c = (await owner.post('/api/support/conversations', { topic: 'other', subject: 'Scoping', message: 'Hello' })).data;
  for (const r of ['verification', 'readonly']) assert.equal((await by[r].get('/api/v1/ops/conversations')).status, 403, r);
  assert.equal((await by.reviewer.get(`/api/v1/ops/conversations/${c.id}`)).status, 200, 'reviewers read');
  const rev = async () => (await by.support.get(`/api/v1/ops/conversations/${c.id}`)).data.rev;
  assert.equal((await by.reviewer.post(`/api/v1/ops/conversations/${c.id}/reply`, { body: 'Hi', rev: await rev() })).status, 403, "reviewers don't reply");
  assert.equal((await by.rent.get(`/api/v1/ops/conversations/${c.id}`)).status, 404, 'rent works the rent team only');
  assert.equal((await by.rent.get('/api/v1/ops/conversations')).data.items.some(x => x.id === c.id), false);
  // Routed to the rent team: rent sees it; support no longer does.
  assert.equal((await by.support.post(`/api/v1/ops/conversations/${c.id}/assign`, { team: 'rent', reason: 'Rent account question', rev: await rev() })).status, 200);
  assert.equal((await by.rent.get(`/api/v1/ops/conversations/${c.id}`)).status, 200);
  assert.equal((await by.support.get(`/api/v1/ops/conversations/${c.id}`)).status, 404);
  assert.equal((await by.rent.post('/api/v1/ops/conversations', { email: 'x@example.com', subject: 'Hi', message: 'Hi' })).status, 403, 'logging emails is support');
});

test('staff log an email: an exact address links the account; replies go to that address', async () => {
  const r = await by.support.post('/api/v1/ops/conversations', { email: DEMO.tenant.email.toUpperCase(), subject: 'Email to support@', message: 'Forwarded: please call me about my rent.', topic: 'rent' });
  assert.equal(r.status, 200); assert.equal(r.data.matched, 'tenant');
  const v = await by.support.post('/api/v1/ops/conversations', { email: 'new.visitor@example.com', name: 'Casey Visitor', subject: 'Do you work in Bristol?', message: 'Do you cover Bristol?' });
  assert.equal(v.data.matched, 'visitor');
  const row = db.get('SELECT * FROM support_conversations WHERE id = ?', v.data.id);
  assert.equal(row.channel, 'staff_logged'); assert.notEqual(row.contact, 'new.visitor@example.com', 'the address is sealed at rest');
  const d = (await by.support.get(`/api/v1/ops/conversations/${v.data.id}`)).data;
  assert.equal(d.customer.name, 'Casey Visitor'); assert.match(d.customer.email, /^n•••@example\.com$/);
  const rep = (await by.support.post(`/api/v1/ops/conversations/${v.data.id}/reply`, { body: 'Yes, anywhere in England.', rev: d.rev })).data;
  assert.equal(db.get('SELECT recipient FROM outbox WHERE dedupe_key = ?', `support-reply:${rep.messageId}`).recipient, 'new.visitor@example.com');
  // The tenant sees the logged conversation in the app too (it's linked to their account).
  assert.ok((await tenant.get('/api/support/conversations')).data.conversations.some(x => x.id === r.data.id));
});

test('support retention (D5): the sweep does nothing until approved; forced, it deletes bodies and keeps the record', async () => {
  assert.equal(SUPPORT_RETENTION.approved, false);
  // Logged by staff against the landlord's address (the landlord's daily limit is used up by earlier tests).
  const c = (await by.support.post('/api/v1/ops/conversations', { email: DEMO.owner.email, subject: 'Old question', message: 'An old private message.' })).data;
  const d = (await by.support.get(`/api/v1/ops/conversations/${c.id}`)).data;
  await by.support.post(`/api/v1/ops/conversations/${c.id}/status`, { status: 'solved', reason: 'answered', rev: d.rev });
  await at(now() + 25 * 30 * 864e5);
  assert.match(D.admin.support.retentionSweep().skipped, /not approved/);
  assert.equal(db.get(`SELECT body FROM support_messages WHERE conversation_id = ? AND author_kind = 'customer'`, c.id).body, 'An old private message.');
  assert.ok(D.admin.support.retentionSweep({ force: true }).redacted >= 1);
  assert.equal(db.get(`SELECT body FROM support_messages WHERE conversation_id = ? AND author_kind = 'customer'`, c.id).body, '');
  const kept = db.get('SELECT ref, subject, redacted_at FROM support_conversations WHERE id = ?', c.id);
  assert.ok(kept.ref && kept.redacted_at);
  assert.match((await owner.get(`/api/support/conversations/${c.id}`)).data.messages[0].body, /deleted under our retention policy/);
  await at(Date.parse('2026-12-18T12:00:00Z'));
});

test('customer limits: message size, subject size, conversations a day and messages an hour', async () => {
  const c = await env.client().owner();
  assert.equal((await c.post('/api/support/conversations', { subject: 'Too long', message: 'x'.repeat(5001) })).status, 400);
  assert.equal((await c.post('/api/support/conversations', { subject: 'y'.repeat(121), message: 'Hello' })).status, 400);
  assert.equal((await c.post('/api/support/conversations', { subject: 'Empty', message: '   ' })).status, 400);
  const today = db.get('SELECT COUNT(*) AS n FROM support_conversations WHERE user_id = (SELECT id FROM users WHERE email = ?) AND created_at > ?', DEMO.owner.email, now() - 864e5).n;
  for (let i = today; i < LIMITS.conversationsPerDay; i++) assert.equal((await c.post('/api/support/conversations', { subject: `Question ${i}`, message: 'A question.' })).status, 200);
  assert.equal((await c.post('/api/support/conversations', { subject: 'One more', message: 'A question.' })).status, 429);
  // Messages an hour (across conversations).
  const first = (await c.get('/api/support/conversations')).data.conversations[0].id;
  let status = 200, sent = 0;
  while (status === 200 && sent < 30) { status = (await c.post(`/api/support/conversations/${first}/reply`, { message: `Follow-up ${sent}` })).status; sent++; }
  assert.equal(status, 429);
  // An hour later they can write again.
  await at(now() + 3601e3);
  assert.equal((await c.post(`/api/support/conversations/${first}/reply`, { message: 'After an hour' })).status, 200);
  await at(Date.parse('2026-12-18T12:00:00Z'));
});
