// Support conversations (docs/admin/PLAN.md, sections 2.8, 3.2 and 3.5; Founder decision D2, 31 Dec 2026: in-app
// Help → Contact RentWatch plus emails staff log by hand; inbound email later; no paid helpdesk).
//
// A customer (a landlord or a tenant, signed in to the app) writes from Help. They see their own conversations and the
// staff replies, never internal notes, never who on the staff answered. Staff work the conversations in Support → Inbox:
// reply (in the app and by email through the outbox), add internal notes, assign, tag, set the priority, solve and
// reopen, and escalate to a case on a team (one open case per conversation, linked both ways). Staff also log an
// email a customer sent to support@ as a conversation. Every staff read and change writes the staff audit.
//
// Reply targets are counted in staffed hours (Mon–Fri 09:00–17:30 London, an assumption until the CHRO confirms the
// rota; bank holidays are not skipped yet): P1 4 staffed hours, P2 1 staffed day, P3 2 staffed days. "Waiting on
// customer" pauses the clock, a customer reply restarts it, and the first missed target is marked once (breached_at,
// kept for the "SLA met" figure); whether a reply is late right now is `sla` (breached, due soon, paused).
//
// Retention (decision D5, proposed): message bodies 2 years after the conversation is solved, metadata kept. The sweep
// below does nothing until the CLO and the Founder approve the period (SUPPORT_RETENTION.approved).
import { uid, bad, notFound, conflict, HttpError } from '../repo.js';
import { now } from '../../shared/domain.js';
import { need, can } from './policy.js';
import { parseList, runList } from './lists.js';
import { mask } from './privacy.js';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS support_conversations (
  id TEXT PRIMARY KEY, ref TEXT NOT NULL UNIQUE,
  channel TEXT NOT NULL CHECK (channel IN ('in_app','email','staff_logged')),
  customer_kind TEXT NOT NULL CHECK (customer_kind IN ('landlord','tenant','developer','investor','visitor')),
  user_id TEXT, org_id TEXT, tenancy_id TEXT, contact TEXT, contact_name TEXT, topic TEXT,
  subject TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('open','waiting_customer','waiting_us','solved','closed')),
  priority TEXT NOT NULL DEFAULT 'P3', team TEXT NOT NULL DEFAULT 'support', assignee TEXT,
  first_reply_due INTEGER, next_reply_due INTEGER, first_replied_at INTEGER, breached_at INTEGER,
  solved_reason TEXT, case_id TEXT, previous_id TEXT, spam INTEGER NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, solved_at INTEGER, redacted_at INTEGER
);
CREATE INDEX IF NOT EXISTS support_conv_queue ON support_conversations(status, team, next_reply_due);
CREATE INDEX IF NOT EXISTS support_conv_user ON support_conversations(user_id, created_at);
CREATE INDEX IF NOT EXISTS support_conv_org ON support_conversations(org_id, created_at);
CREATE TABLE IF NOT EXISTS support_messages (
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES support_conversations(id),
  author_kind TEXT NOT NULL CHECK (author_kind IN ('customer','staff','system')), author_id TEXT,
  vis TEXT NOT NULL CHECK (vis IN ('public','internal')), body TEXT NOT NULL, outbox_id TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS support_messages_conv ON support_messages(conversation_id, created_at);
CREATE TABLE IF NOT EXISTS support_tags (conversation_id TEXT NOT NULL, tag TEXT NOT NULL, PRIMARY KEY (conversation_id, tag));
`;

// Proposed retention (D5). Approval is recorded here by changing `approved` in a reviewed commit, as for Lettings.
export const SUPPORT_RETENTION = Object.freeze({
  approved: false, status: 'proposed_pending_clo_and_founder_approval', owner: 'CLO',
  note: 'Support message bodies are kept for 2 years after the conversation is solved, then deleted; the record without the words (reference, dates, status, team) stays. Proposed in the admin plan (D5, 31 Dec 2026); waiting for the CLO and the Founder. Nothing is deleted until then.',
  periods: Object.freeze({ bodiesMonthsAfterSolved: 24 }),
});

export const BODY_MAX = 5000, SUBJECT_MAX = 120, NOTE_MAX = 5000;
// Customer limits: new conversations a day and messages an hour, per account.
export const LIMITS = Object.freeze({ conversationsPerDay: 5, messagesPerHour: 20 });
export const REOPEN_DAYS = 14;
export const STATUSES = ['open', 'waiting_us', 'waiting_customer', 'solved'];
export const SOLVE_REASONS = ['answered', 'fixed', 'duplicate', 'no_reply', 'spam'];
export const TEAMS = ['support', 'rent', 'payments', 'finance'];
export const ESCALATE_TEAMS = ['support', 'rent', 'payments', 'finance', 'developers', 'investors', 'controls'];
// What the customer chooses in Help, and the priority it starts at (staff can change it).
export const TOPICS = { account: 'Signing in and my account', billing: 'My plan and billing', rent: 'Rent, payments and my rent account', other: 'Something else' };
const URGENT = /\b(payment (has )?failed|locked out|can'?t (sign|log) ?in|cannot (sign|log) ?in|unsafe|safety|danger|emergency|urgent)\b/i;
export const priorityFor = (topic, text) => (URGENT.test(text) ? 'P1' : ['billing', 'rent'].includes(topic) ? 'P2' : 'P3');

/* ---------- staffed-hours calendar (Europe/London) ---------- */
// Proposed targets in staffed minutes (plan 3.5): P1 4 staffed hours, P2 one staffed day, P3 two staffed days.
const DAY_MIN = 8.5 * 60;
export const SLA_MIN = { P1: 4 * 60, P2: DAY_MIN, P3: 2 * DAY_MIN };
export const OPEN_AT = [9, 0], CLOSE_AT = [17, 30];
const LONDON = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23', weekday: 'short' });
export function londonParts(ms) {
  const p = Object.fromEntries(LONDON.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second, wd: p.weekday };
}
// The UTC instant of a London wall-clock time (handles the GMT/BST change).
export function londonTime(y, m, d, h, mi) {
  let t = Date.UTC(y, m - 1, d, h, mi);
  for (let i = 0; i < 2; i++) {
    const p = londonParts(t);
    t -= Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - Date.UTC(y, m - 1, d, h, mi);
  }
  return t;
}
const nextDay = p => { const x = new Date(Date.UTC(p.y, p.m - 1, p.d + 1)); return { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate() }; };
// Adds staffed minutes to a moment: time outside Mon–Fri 09:00–17:30 London doesn't count.
export function addStaffed(start, minutes) {
  let t = start, left = minutes * 60e3;
  for (let guard = 0; guard < 400; guard++) {
    const p = londonParts(t);
    const open = londonTime(p.y, p.m, p.d, ...OPEN_AT), close = londonTime(p.y, p.m, p.d, ...CLOSE_AT);
    const n = nextDay(p);
    if (p.wd === 'Sat' || p.wd === 'Sun' || t >= close) { t = londonTime(n.y, n.m, n.d, ...OPEN_AT); continue; }
    if (t < open) t = open;
    if (left <= close - t) return t + left;
    left -= close - t;
    t = londonTime(n.y, n.m, n.d, ...OPEN_AT);
  }
  return t;
}
export const dueFor = (start, priority) => addStaffed(start, SLA_MIN[priority] || SLA_MIN.P3);

const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max + 1);
const TAG_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;

export function makeSupport(db, { ops, outbox, sealer = { seal: x => x, open: x => x }, appUrl = '', clock = now, hooks = {} }) {
  db.exec(SCHEMA);
  const staffNames = () => Object.fromEntries(db.all('SELECT id, name FROM staff').map(x => [x.id, x.name]));
  const conv = id => { const c = db.get('SELECT * FROM support_conversations WHERE id = ?', id); if (!c) throw notFound(); return c; };
  const msg = (cid, author_kind, author_id, vis, body, outbox_id = null) => {
    const id = 'msg_' + uid();
    db.run('INSERT INTO support_messages (id, conversation_id, author_kind, author_id, vis, body, outbox_id, created_at) VALUES (?,?,?,?,?,?,?,?)', id, cid, author_kind, author_id || null, vis, body, outbox_id, clock());
    return id;
  };
  // A human reference, S-2027-00042: the London year and a running number.
  function newRef() {
    const y = londonParts(clock()).y;
    const n = Number(db.get('SELECT COUNT(*) AS n FROM support_conversations WHERE ref LIKE ?', `S-${y}-%`).n) + 1;
    for (let i = 0; i < 20; i++) {
      const ref = `S-${y}-${String(n + i).padStart(5, '0')}`;
      if (!db.get('SELECT id FROM support_conversations WHERE ref = ?', ref)) return ref;
    }
    return `S-${y}-${uid().slice(0, 8)}`;
  }
  const bump = (id, sets, args = []) => db.run(`UPDATE support_conversations SET ${sets}${sets ? ', ' : ''}rev = rev + 1, updated_at = ? WHERE id = ?`, ...args, clock(), id);
  const expect = (c, rev) => { if (rev !== undefined && rev !== null && Number(rev) !== c.rev) throw conflict(`The conversation changed since you loaded it (now revision ${c.rev}). Reload and try again.`); };

  // Marks missed reply targets, once each (plan 3.5). Runs before every read and from the cron.
  function markBreaches() {
    const t = clock();
    return Number(db.run(`UPDATE support_conversations SET breached_at = next_reply_due WHERE breached_at IS NULL AND next_reply_due IS NOT NULL AND next_reply_due < ? AND status IN ('open','waiting_us')`, t).changes);
  }

  /* ---------- the customer's side (app host, landlord or tenant session) ---------- */
  const kindOf = user => (user.role === 'owner' ? 'landlord' : user.role === 'tenant' ? 'tenant' : null);
  const STATUS_FOR_CUSTOMER = { open: 'Waiting for RentWatch', waiting_us: 'Waiting for RentWatch', waiting_customer: 'RentWatch replied', solved: 'Solved', closed: 'Closed' };
  const customerView = c => ({
    id: c.id, ref: c.ref, subject: c.subject, topic: c.topic, status: c.status, statusLabel: STATUS_FOR_CUSTOMER[c.status], createdAt: c.created_at, updatedAt: c.updated_at,
    // Public messages only: never internal notes, never which staff member wrote.
    messages: db.all(`SELECT id, author_kind, body, created_at FROM support_messages WHERE conversation_id = ? AND vis = 'public' ORDER BY created_at, rowid`, c.id)
      .map(m => ({ id: m.id, from: m.author_kind === 'customer' ? 'you' : 'rentwatch', body: c.redacted_at ? 'This message was deleted under our retention policy.' : m.body, at: m.created_at })),
  });
  const mine = (user, id) => {
    const c = db.get('SELECT * FROM support_conversations WHERE id = ? AND user_id = ? AND spam = 0', id, user.id);
    if (!c) throw notFound();
    return c;
  };
  function rate(user) {
    const t = clock();
    const msgs = Number(db.get(`SELECT COUNT(*) AS n FROM support_messages m JOIN support_conversations c ON c.id = m.conversation_id WHERE c.user_id = ? AND m.author_kind = 'customer' AND m.created_at > ?`, user.id, t - 3600e3).n);
    if (msgs >= LIMITS.messagesPerHour) throw new HttpError(429, `You've sent ${LIMITS.messagesPerHour} messages in the last hour. Please wait a little before sending another.`);
  }
  function checkBody(text) {
    const b = clean(text, BODY_MAX);
    if (!b) throw bad('Write your message first.');
    if (b.length > BODY_MAX) throw bad(`Keep your message under ${BODY_MAX.toLocaleString('en-GB')} characters.`);
    return b;
  }
  function customerList(user) {
    if (!kindOf(user)) throw notFound();
    return { conversations: db.all('SELECT * FROM support_conversations WHERE user_id = ? AND spam = 0 ORDER BY updated_at DESC LIMIT 50', user.id)
      .map(c => { const v = customerView(c); return { ...v, messages: undefined, last: v.messages.at(-1) ? { from: v.messages.at(-1).from, at: v.messages.at(-1).at } : null, count: v.messages.length }; }),
      topics: TOPICS, limits: { body: BODY_MAX, subject: SUBJECT_MAX } };
  }
  const customerGet = (user, id) => customerView(mine(user, id));
  function open({ channel, kind, user = null, contact = null, contactName = null, topic = 'other', subject, body, priority, previousId = null, actor }) {
    const t = clock(), id = 'conv_' + uid(), ref = newRef(), p = priority || priorityFor(topic, `${subject} ${body}`);
    const due = dueFor(t, p);
    db.tx(() => {
      db.run(`INSERT INTO support_conversations (id, ref, channel, customer_kind, user_id, org_id, tenancy_id, contact, contact_name, topic, subject, status, priority, team, first_reply_due, next_reply_due, previous_id, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?, 'open', ?, 'support', ?,?,?,?,?)`, id, ref, channel, kind, user?.id || null, user?.org_id || null, user?.tenancy_id || null,
        contact ? sealer.seal(contact) : null, contactName || null, topic, subject, p, due, due, previousId, t, t);
      msg(id, 'customer', user?.id || null, 'public', body);
      if (previousId) msg(id, 'system', null, 'internal', `Follows conversation ${db.get('SELECT ref FROM support_conversations WHERE id = ?', previousId)?.ref || previousId}, solved more than ${REOPEN_DAYS} days ago.`);
    });
    ops.audit(actor, channel === 'staff_logged' ? 'conversation.log_email' : 'conversation.customer_create', id, `${ref} · ${p} · ${TOPICS[topic] || topic}`, null, { subjectKind: 'conversation' });
    return { id, ref };
  }
  function customerCreate(user, body = {}) {
    const kind = kindOf(user);
    if (!kind) throw notFound();
    const topic = TOPICS[body.topic] ? body.topic : 'other';
    const subject = clean(body.subject, SUBJECT_MAX);
    if (!subject) throw bad('Give your message a short subject.');
    if (subject.length > SUBJECT_MAX) throw bad(`Keep the subject under ${SUBJECT_MAX} characters.`);
    const text = checkBody(body.message);
    rate(user);
    if (Number(db.get('SELECT COUNT(*) AS n FROM support_conversations WHERE user_id = ? AND created_at > ?', user.id, clock() - 864e5).n) >= LIMITS.conversationsPerDay)
      throw new HttpError(429, `You've started ${LIMITS.conversationsPerDay} conversations today. Reply in one of them, or try again tomorrow.`);
    const r = open({ channel: 'in_app', kind, user, topic, subject, body: text, actor: `${kind}:${user.id}` });
    return customerView(conv(r.id));
  }
  // A reply reopens a solved conversation within 14 days; after that it starts a new one that follows the old.
  function customerReply(user, id, body = {}) {
    const c = mine(user, id), text = checkBody(body.message), t = clock();
    rate(user);
    if (c.redacted_at) throw bad('This conversation was closed and its messages deleted. Start a new one from Help.');
    if (['solved', 'closed'].includes(c.status) && (c.solved_at || 0) < t - REOPEN_DAYS * 864e5) {
      const r = open({ channel: 'in_app', kind: c.customer_kind, user, topic: c.topic || 'other', subject: c.subject, body: text, previousId: c.id, actor: `${c.customer_kind}:${user.id}` });
      return { ...customerView(conv(r.id)), followsFrom: c.ref };
    }
    db.tx(() => {
      msg(c.id, 'customer', user.id, 'public', text);
      // The clock restarts from the oldest unanswered message: an existing due time is kept.
      const due = c.status === 'waiting_us' || c.status === 'open' ? (c.next_reply_due || dueFor(t, c.priority)) : dueFor(t, c.priority);
      bump(c.id, 'status = ?, next_reply_due = ?, solved_at = NULL, solved_reason = NULL', [c.status === 'open' ? 'open' : 'waiting_us', due]);
      if (['solved', 'closed'].includes(c.status)) msg(c.id, 'system', null, 'internal', 'Reopened by the customer’s reply.');
    });
    ops.audit(`${c.customer_kind}:${user.id}`, 'conversation.customer_reply', c.id, c.ref, null, { subjectKind: 'conversation' });
    return customerView(conv(c.id));
  }

  /* ---------- the staff side (admin host) ---------- */
  const visible = (s, c) => ops.canSeeTeam(s, c.team);
  const readable = (s, id) => {
    need(ops, s, 'support.read');
    const c = conv(id);
    if (!visible(s, c)) { ops.audit(s.id, 'conversation.read.denied', id); throw notFound(); }
    return c;
  };
  const writable = (s, id, cap = 'support.reply') => { const c = readable(s, id); need(ops, s, cap); return c; };
  const slaOf = (c, t) => (['solved', 'closed'].includes(c.status) ? 'none' : c.status === 'waiting_customer' ? 'paused' : !c.next_reply_due ? 'none'
    : c.next_reply_due < t ? 'breached' : c.next_reply_due < t + 2 * 3600e3 ? 'due_soon' : 'ok');

  // Every conversation as a list row (no message bodies, emails masked).
  function rows(s) {
    markBreaches();
    const t = clock(), names = staffNames();
    const users = Object.fromEntries(db.all('SELECT id, name, email FROM users').map(u => [u.id, u]));
    const orgs = Object.fromEntries(db.all('SELECT id, name FROM orgs').map(o => [o.id, o.name]));
    const tags = {};
    for (const r of db.all('SELECT conversation_id, tag FROM support_tags')) (tags[r.conversation_id] ||= []).push(r.tag);
    return db.all('SELECT * FROM support_conversations WHERE spam = 0').filter(c => visible(s, c)).map(c => {
      const u = users[c.user_id];
      return {
        id: c.id, ref: c.ref, subject: c.subject, channel: c.channel, kind: c.customer_kind, status: c.status, priority: c.priority, team: c.team,
        customer: u?.name || c.contact_name || 'Customer', email: mask(u?.email || (c.contact ? sealer.open(c.contact) : '')), landlord: c.org_id ? orgs[c.org_id] || null : null,
        assignee: c.assignee ? { id: c.assignee, name: names[c.assignee] || 'Staff', you: c.assignee === s.id } : null,
        nextReplyDue: ['solved', 'closed', 'waiting_customer'].includes(c.status) ? null : c.next_reply_due, sla: slaOf(c, t), everBreached: !!c.breached_at,
        tags: (tags[c.id] || []).sort(), caseId: c.case_id, createdAt: c.created_at, updatedAt: c.updated_at,
        __me: s.id, __assignee: c.assignee, __name: (u?.name || c.contact_name || '').toLowerCase(), __pri: Number(String(c.priority).slice(1)),
      };
    });
  }
  const LIST = {
    filters: {
      status: { values: ['active', 'all', ...STATUSES], match: (r, v) => (v === 'all' ? true : v === 'active' ? !['solved', 'closed'].includes(r.status) : r.status === v) },
      assignee: { values: ['me', 'none', 'anyone'], match: (r, v) => (v === 'me' ? r.__assignee === r.__me : v === 'none' ? !r.__assignee : true) },
      sla: { values: ['breached', 'due_soon', 'paused'], match: (r, v) => r.sla === v },
      kind: { values: ['landlord', 'tenant', 'developer', 'investor', 'visitor'], match: (r, v) => r.kind === v },
      priority: { values: ['P1', 'P2', 'P3'], match: (r, v) => r.priority === v },
      team: { values: TEAMS, match: (r, v) => r.team === v },
      channel: { values: ['in_app', 'email', 'staff_logged'], match: (r, v) => r.channel === v },
      tag: { match: (r, v) => r.tags.includes(String(v).toLowerCase()) },
    },
    sorts: { due: r => r.nextReplyDue ?? null, updated: r => r.updatedAt, created: r => r.createdAt, priority: r => r.__pri },
    defaultSort: 'due', defaults: { status: 'active' },
    search: (r, q) => r.ref.toLowerCase() === q || r.subject.toLowerCase().includes(q) || r.__name.includes(q),
  };
  function list(s, query) {
    need(ops, s, 'support.read');
    const p = parseList(LIST, query);
    const res = runList(LIST, rows(s), p);
    ops.audit(s.id, 'console.list.conversations', null, `${p.q ? 'search, ' : ''}${Object.entries(p.filters).map(([k, v]) => `${k}=${v}`).join(' ')} sort ${p.sort}: ${res.total} row(s)`);
    return { ...res, items: res.items.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith('__')))) };
  }

  // The thread (customer messages, staff replies, internal notes) and the customer panel: who they are, their landlord
  // or tenancy in brief, open cases and their last conversations. No rent account or contact details here: those
  // stay behind the purpose prompt on the Landlords and Tenants records (this conversation's reference is the purpose).
  function detail(s, id) {
    const c = readable(s, id), t = clock();
    markBreaches();
    const names = staffNames(), u = c.user_id ? db.get('SELECT id, name, email, role, org_id, tenancy_id, verified FROM users WHERE id = ?', c.user_id) : null;
    const org = c.org_id ? db.get('SELECT id, name FROM orgs WHERE id = ?', c.org_id) : null;
    const ten = c.tenancy_id ? db.get('SELECT id, status, doc FROM tenancies WHERE id = ?', c.tenancy_id) : null;
    const tdoc = ten ? JSON.parse(ten.doc) : null;
    const sub = c.org_id && c.customer_kind === 'landlord' ? db.get('SELECT state, plan FROM subscriptions WHERE org_id = ?', c.org_id) : null;
    const outboxState = Object.fromEntries(db.all(`SELECT o.id, o.status, o.last_error FROM outbox o JOIN support_messages m ON m.outbox_id = o.id WHERE m.conversation_id = ?`, c.id).map(o => [o.id, o]));
    const cases = c.org_id || c.tenancy_id ? db.all(`SELECT id, title, status, priority, team FROM cases WHERE status NOT IN ('resolved','closed') AND (${c.tenancy_id ? 'tenancy_id = ? OR ' : ''}org_id = ? OR (subject_type = 'conversation' AND subject_id = ?)) ORDER BY created_at DESC LIMIT 10`, ...(c.tenancy_id ? [c.tenancy_id] : []), c.org_id || '-', c.id)
      .filter(x => ops.canSeeTeam(s, x.team)) : db.all(`SELECT id, title, status, priority, team FROM cases WHERE subject_type = 'conversation' AND subject_id = ?`, c.id).filter(x => ops.canSeeTeam(s, x.team));
    const others = c.user_id ? db.all('SELECT id, ref, subject, status, created_at FROM support_conversations WHERE user_id = ? AND id <> ? ORDER BY created_at DESC LIMIT 3', c.user_id, c.id) : [];
    const linked = c.case_id ? db.get('SELECT id, title, status, team FROM cases WHERE id = ?', c.case_id) : null;
    ops.audit(s.id, 'conversation.read', c.id, c.ref, null, { subjectKind: 'conversation' });
    return {
      id: c.id, ref: c.ref, subject: c.subject, topic: c.topic, topicLabel: TOPICS[c.topic] || null, channel: c.channel, kind: c.customer_kind, status: c.status, priority: c.priority, team: c.team,
      assignee: c.assignee ? { id: c.assignee, name: names[c.assignee] || 'Staff', you: c.assignee === s.id } : null,
      firstReplyDue: c.first_reply_due, nextReplyDue: ['solved', 'closed', 'waiting_customer'].includes(c.status) ? null : c.next_reply_due, firstRepliedAt: c.first_replied_at,
      breachedAt: c.breached_at, sla: slaOf(c, t), solvedReason: c.solved_reason, solvedAt: c.solved_at, rev: c.rev, createdAt: c.created_at, redacted: !!c.redacted_at,
      previous: c.previous_id ? db.get('SELECT id, ref FROM support_conversations WHERE id = ?', c.previous_id) : null,
      case: linked ? { id: linked.id, title: linked.title, status: linked.status, team: linked.team, visible: ops.canSeeTeam(s, linked.team) } : null,
      tags: db.all('SELECT tag FROM support_tags WHERE conversation_id = ? ORDER BY tag', c.id).map(r => r.tag),
      messages: db.all('SELECT * FROM support_messages WHERE conversation_id = ? ORDER BY created_at, rowid', c.id).map(m => ({
        id: m.id, kind: m.author_kind, vis: m.vis, body: c.redacted_at && m.author_kind !== 'system' ? 'Deleted under the retention policy.' : m.body, at: m.created_at,
        by: m.author_kind === 'staff' ? names[m.author_id] || 'Staff' : m.author_kind === 'customer' ? (u?.name || c.contact_name || 'Customer') : 'RentWatch',
        ...(m.outbox_id ? { email: outboxState[m.outbox_id] ? { status: outboxState[m.outbox_id].status, error: outboxState[m.outbox_id].last_error || null } : { status: 'queued' } } : {}),
      })),
      customer: {
        name: u?.name || c.contact_name || 'Customer', kind: c.customer_kind, email: mask(u?.email || (c.contact ? sealer.open(c.contact) : '')), verified: u ? !!u.verified : null,
        landlord: org ? { id: org.id, name: org.name, href: c.customer_kind === 'landlord' ? org.id : null } : null,
        tenancy: tdoc ? { id: ten.id, address: String(tdoc.address || '').split(',')[0], status: ten.status } : null,
        plan: sub ? { state: sub.state, plan: sub.plan } : null,
        record: c.customer_kind === 'landlord' && org ? { kind: 'landlord', id: org.id } : c.customer_kind === 'tenant' && ten ? { kind: 'tenant', id: ten.id } : null,
      },
      cases: cases.map(x => ({ id: x.id, title: x.title, status: x.status, priority: x.priority, team: x.team })),
      others: others.map(o => ({ id: o.id, ref: o.ref, subject: o.subject, status: o.status, createdAt: o.created_at })),
      can: { reply: can(s, 'support.reply'), escalate: can(s, 'support.reply'), assign: can(s, 'support.reply') },
      solveReasons: SOLVE_REASONS, teams: TEAMS, escalateTeams: ESCALATE_TEAMS,
    };
  }

  // The customer's email address for a reply: their account's, or the address a logged email came from.
  const recipientOf = c => {
    if (c.user_id) { const u = db.get('SELECT email, revoked_at FROM users WHERE id = ?', c.user_id); if (u && !u.revoked_at) return u.email; }
    return c.contact ? sealer.open(c.contact) : null;
  };
  async function reply(s, id, { body, rev } = {}) {
    const c = writable(s, id);
    expect(c, rev);
    if (c.redacted_at) throw bad('This conversation’s messages were deleted under the retention policy.');
    const text = clean(body, BODY_MAX);
    if (!text) throw bad('Write the reply first.');
    if (text.length > BODY_MAX) throw bad(`Keep a reply under ${BODY_MAX.toLocaleString('en-GB')} characters.`);
    const t = clock(), to = recipientOf(c), mid = 'msg_' + uid();
    db.tx(() => {
      // Queued once per message (the dedupe key is the message id). Contact pauses never block a reply the customer asked for.
      const oid = to ? outbox.enqueue({ orgId: c.org_id, kind: 'supportReply', channel: 'email', recipient: to, subject: `Re: ${c.subject} [${c.ref}]`,
        body: `RentWatch support replied to your message “${c.subject}” (${c.ref}):\n\n${text}\n\n${c.user_id ? `Read the conversation and reply in RentWatch: ${appUrl}/app#help` : 'Reply to this email and we’ll add it to your conversation.'}`,
        dedupe: `support-reply:${mid}` }) : null;
      db.run('INSERT INTO support_messages (id, conversation_id, author_kind, author_id, vis, body, outbox_id, created_at) VALUES (?,?,?,?,?,?,?,?)', mid, c.id, 'staff', s.id, 'public', text, oid, t);
      bump(c.id, `status = 'waiting_customer', next_reply_due = NULL, first_replied_at = COALESCE(first_replied_at, ?), assignee = COALESCE(assignee, ?), solved_at = NULL, solved_reason = NULL`, [t, s.id]);
    });
    ops.audit(s.id, 'conversation.reply', c.id, `${c.ref} · ${text.length} characters${to ? ' · emailed' : ' · no email address'}`, null, { subjectKind: 'conversation' });
    await hooks.sendNow?.();
    return { ok: true, messageId: mid, emailed: !!to };
  }
  function note(s, id, { body, rev } = {}) {
    const c = writable(s, id);
    expect(c, rev);
    const text = clean(body, NOTE_MAX);
    if (!text) throw bad('Write the note first.');
    if (text.length > NOTE_MAX) throw bad(`Keep a note under ${NOTE_MAX.toLocaleString('en-GB')} characters.`);
    msg(c.id, 'staff', s.id, 'internal', text);
    bump(c.id, '');
    ops.audit(s.id, 'conversation.note', c.id, `${c.ref} · ${text.length} characters`, null, { subjectKind: 'conversation' });
    return { ok: true };
  }
  // Assign to a colleague (or 'me', or nobody), and/or route to another team (support, rent, payments, finance). Moving
  // team clears an assignee who doesn't work the new team.
  function assign(s, id, { to, team, rev, reason } = {}) {
    const c = writable(s, id);
    expect(c, rev);
    if (team !== undefined && team !== c.team) {
      if (!TEAMS.includes(team)) throw bad(`Choose a team: ${TEAMS.join(', ')}.`);
      if (!String(reason || '').trim()) throw bad('Give the reason for moving it to another team.');
      const keep = c.assignee && ops.canSeeTeam({ roles: db.get('SELECT roles FROM staff WHERE id = ?', c.assignee)?.roles || '' }, team);
      bump(c.id, 'team = ?, assignee = ?', [team, keep ? c.assignee : null]);
      msg(c.id, 'system', s.id, 'internal', `Moved from the ${c.team} team to the ${team} team by ${s.name}: ${String(reason).slice(0, 300)}`);
      ops.audit(s.id, 'conversation.team', c.id, `${c.ref} · ${c.team} → ${team} · ${String(reason).slice(0, 200)}`, null, { subjectKind: 'conversation' });
      if (to === undefined) return { ok: true, team };
      c.team = team;
    }
    let target = null;
    if (to === 'me') target = s.id;
    else if (to) {
      const st = db.get('SELECT id, name, roles FROM staff WHERE id = ? AND active = 1', String(to));
      if (!st || !ops.canSeeTeam({ roles: st.roles }, c.team)) throw bad('Choose an active colleague who works this team’s conversations.');
      target = st.id;
    }
    bump(c.id, 'assignee = ?', [target]);
    const n = target ? staffNames()[target] : null;
    msg(c.id, 'system', s.id, 'internal', target ? `Assigned to ${n}${target === s.id ? '' : ` by ${s.name}`}.` : `Unassigned by ${s.name}.`);
    ops.audit(s.id, 'conversation.assign', c.id, `${c.ref} → ${target ? n : 'nobody'}${reason ? ` · ${String(reason).slice(0, 200)}` : ''}`, null, { subjectKind: 'conversation' });
    return { ok: true, assignee: target };
  }
  // Solve (with a reason category), reopen, or mark as waiting on the customer or on us.
  function setStatus(s, id, { status, reason, rev } = {}) {
    const c = writable(s, id);
    expect(c, rev);
    const t = clock();
    if (status === 'solved') {
      if (!SOLVE_REASONS.includes(reason)) throw bad(`Choose why it's solved: ${SOLVE_REASONS.join(', ')}.`);
      if (c.status === 'solved') throw conflict('This conversation is already solved.');
      bump(c.id, `status = 'solved', solved_reason = ?, solved_at = ?, next_reply_due = NULL`, [reason, t]);
      msg(c.id, 'system', s.id, 'internal', `Solved by ${s.name} (${reason.replace('_', ' ')}).`);
    } else if (status === 'reopen') {
      if (!['solved', 'closed'].includes(c.status)) throw conflict('Only a solved conversation can be reopened.');
      if (c.redacted_at) throw bad('This conversation’s messages were deleted under the retention policy.');
      if (!String(reason || '').trim()) throw bad('Give the reason for reopening it.');
      bump(c.id, `status = 'waiting_us', solved_reason = NULL, solved_at = NULL, next_reply_due = ?`, [dueFor(t, c.priority)]);
      msg(c.id, 'system', s.id, 'internal', `Reopened by ${s.name}: ${String(reason).slice(0, 300)}`);
    } else if (status === 'waiting_customer') {
      if (['solved', 'closed'].includes(c.status)) throw conflict('Reopen the conversation first.');
      bump(c.id, `status = 'waiting_customer', next_reply_due = NULL`);
      msg(c.id, 'system', s.id, 'internal', `Marked as waiting on the customer by ${s.name}. The reply clock is paused.`);
    } else if (status === 'waiting_us') {
      if (['solved', 'closed'].includes(c.status)) throw conflict('Reopen the conversation first.');
      bump(c.id, `status = 'waiting_us', next_reply_due = COALESCE(next_reply_due, ?)`, [dueFor(t, c.priority)]);
      msg(c.id, 'system', s.id, 'internal', `Marked as waiting on us by ${s.name}.`);
    } else throw bad('Choose solved, reopen, waiting_customer or waiting_us.');
    ops.audit(s.id, `conversation.${status === 'reopen' ? 'reopen' : status === 'solved' ? 'solve' : 'status'}`, c.id, `${c.ref} · ${status}${reason ? ` · ${String(reason).slice(0, 200)}` : ''}`, null, { subjectKind: 'conversation' });
    return { ok: true };
  }
  // Priority changes recalculate the open reply target from now (or from the start, if that's sooner).
  function setPriority(s, id, { priority, reason, rev } = {}) {
    const c = writable(s, id);
    expect(c, rev);
    if (!SLA_MIN[priority]) throw bad('Priority must be P1, P2 or P3.');
    if (!String(reason || '').trim()) throw bad('Give the reason for changing the priority.');
    const due = ['open', 'waiting_us'].includes(c.status) ? dueFor(c.status === 'open' ? c.created_at : clock(), priority) : c.next_reply_due;
    bump(c.id, 'priority = ?, next_reply_due = ?, first_reply_due = CASE WHEN first_replied_at IS NULL THEN ? ELSE first_reply_due END', [priority, due, c.status === 'open' ? due : c.first_reply_due]);
    msg(c.id, 'system', s.id, 'internal', `Priority ${c.priority} → ${priority} by ${s.name}: ${String(reason).slice(0, 300)}`);
    ops.audit(s.id, 'conversation.priority', c.id, `${c.ref} · ${c.priority} → ${priority} · ${String(reason).slice(0, 200)}`, null, { subjectKind: 'conversation' });
    return { ok: true };
  }
  function setTags(s, id, { add = [], remove = [], rev } = {}) {
    const c = writable(s, id);
    expect(c, rev);
    const norm = x => String(x || '').trim().toLowerCase().replace(/\s+/g, '-');
    const a = [].concat(add).map(norm).filter(Boolean), r = [].concat(remove).map(norm).filter(Boolean);
    for (const x of a) if (!TAG_RE.test(x)) throw bad('Tags are up to 24 letters, numbers or dashes.');
    const have = db.all('SELECT tag FROM support_tags WHERE conversation_id = ?', c.id).map(x => x.tag);
    if (new Set([...have.filter(x => !r.includes(x)), ...a]).size > 8) throw bad('A conversation takes up to 8 tags.');
    db.tx(() => {
      for (const x of r) db.run('DELETE FROM support_tags WHERE conversation_id = ? AND tag = ?', c.id, x);
      for (const x of a) if (!have.includes(x)) db.run('INSERT INTO support_tags (conversation_id, tag) VALUES (?,?)', c.id, x);
      bump(c.id, '');
    });
    ops.audit(s.id, 'conversation.tags', c.id, `${c.ref}${a.length ? ` +${a.join(' +')}` : ''}${r.length ? ` -${r.join(' -')}` : ''}`, null, { subjectKind: 'conversation' });
    return { ok: true, tags: db.all('SELECT tag FROM support_tags WHERE conversation_id = ? ORDER BY tag', c.id).map(x => x.tag) };
  }
  // Escalate to a case on a team (refunds, disputes, rent, safeguarding). The stable key means escalating again while
  // the case is open adds to it instead of opening a second one. Linked both ways: the case's subject is the
  // conversation, and the conversation keeps the case id.
  function escalate(s, id, { team = 'support', priority = 'P2', reason, rev } = {}) {
    const c = writable(s, id);
    expect(c, rev);
    if (!ESCALATE_TEAMS.includes(team)) throw bad(`Choose a team: ${ESCALATE_TEAMS.join(', ')}.`);
    if (!['P0', 'P1', 'P2', 'P3'].includes(priority)) throw bad('Priority must be P0 to P3.');
    if (!String(reason || '').trim()) throw bad('Say what the team needs to do.');
    const k = ops.openCase({ key: `conversation:${c.id}`, type: 'support_conversation', team, priority, title: `${c.ref}: ${c.subject}`.slice(0, 160), reason: String(reason).slice(0, 1000),
      subject: { type: 'conversation', id: c.id }, orgId: c.org_id, tenancyId: c.tenancy_id, actor: s.id });
    if (!k.repeated) ops.event(k.id, s.id, 'system', `From support conversation ${c.ref}. Open it in Support → Inbox.`);
    bump(c.id, 'case_id = ?', [k.id]);
    msg(c.id, 'system', s.id, 'internal', k.repeated ? `Escalated again by ${s.name}; added to the open case.` : `Escalated by ${s.name} to a ${team} case (${priority}).`);
    ops.audit(s.id, 'conversation.escalate', c.id, `${c.ref} → case ${k.id} (${team}, ${priority})${k.repeated ? ', added to the open case' : ''} · ${String(reason).slice(0, 200)}`, null, { subjectKind: 'conversation' });
    return { ok: true, caseId: k.id, repeated: !!k.repeated };
  }
  // Staff log an email a customer sent to support@ (decision D2: inbound email comes later). An exact match on an
  // account's email links the conversation to that landlord or tenant; otherwise it's a visitor.
  function logEmail(s, body = {}) {
    need(ops, s, 'support.log_email');
    const email = String(body.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Enter the exact email address it came from.');
    const subject = clean(body.subject, SUBJECT_MAX);
    if (!subject) throw bad('Give the subject of the email.');
    if (subject.length > SUBJECT_MAX) throw bad(`Keep the subject under ${SUBJECT_MAX} characters.`);
    const text = checkBody(body.message);
    const topic = TOPICS[body.topic] ? body.topic : 'other';
    const u = db.get('SELECT * FROM users WHERE lower(email) = ? AND revoked_at IS NULL ORDER BY created_at LIMIT 1', email);
    const kind = u ? kindOf(u) || 'visitor' : 'visitor';
    const priority = SLA_MIN[body.priority] ? body.priority : undefined;
    const r = open({ channel: 'staff_logged', kind, user: u && kindOf(u) ? u : null, contact: email, contactName: clean(body.name, 120) || null, topic, subject, body: text, priority, actor: s.id });
    msg(r.id, 'system', s.id, 'internal', `Logged by ${s.name} from an email${body.receivedAt ? ` received ${String(body.receivedAt).slice(0, 40)}` : ''}.`);
    return { ...r, matched: kind };
  }

  // Staff start a conversation with a landlord about one of their records (admin Inventory & repairs: a booking). The
  // first message is a staff reply: shown in the landlord's Help and emailed through the outbox. Then it works like any
  // other conversation (waiting on the customer until they answer).
  async function startWith(s, { user, subject, body, topic = 'other', note = '' } = {}) {
    need(ops, s, 'support.reply');
    if (!user || !kindOf(user)) throw bad('This record has no account to write to.');
    const subj = clean(subject, SUBJECT_MAX);
    if (!subj) throw bad('Give the conversation a subject.');
    if (subj.length > SUBJECT_MAX) throw bad(`Keep the subject under ${SUBJECT_MAX} characters.`);
    const text = clean(body, BODY_MAX);
    if (!text) throw bad('Write the message first.');
    if (text.length > BODY_MAX) throw bad(`Keep a message under ${BODY_MAX.toLocaleString('en-GB')} characters.`);
    const t = clock(), id = 'conv_' + uid(), ref = newRef(), mid = 'msg_' + uid(), kind = kindOf(user);
    db.tx(() => {
      db.run(`INSERT INTO support_conversations (id, ref, channel, customer_kind, user_id, org_id, tenancy_id, topic, subject, status, priority, team, assignee, first_replied_at, created_at, updated_at)
        VALUES (?,?, 'email', ?,?,?,?,?,?, 'waiting_customer', 'P3', 'support', ?,?,?,?)`, id, ref, kind, user.id, user.org_id || null, user.tenancy_id || null, TOPICS[topic] ? topic : 'other', subj, s.id, t, t, t);
      const oid = outbox.enqueue({ orgId: user.org_id || null, kind: 'supportReply', channel: 'email', recipient: user.email, subject: `${subj} [${ref}]`,
        body: `RentWatch support wrote to you about “${subj}” (${ref}):\n\n${text}\n\nRead the conversation and reply in RentWatch: ${appUrl}/app#help`, dedupe: `support-reply:${mid}` });
      db.run('INSERT INTO support_messages (id, conversation_id, author_kind, author_id, vis, body, outbox_id, created_at) VALUES (?,?,?,?,?,?,?,?)', mid, id, 'staff', s.id, 'public', text, oid, t);
      if (note) msg(id, 'system', s.id, 'internal', String(note).slice(0, 300));
    });
    ops.audit(s.id, 'conversation.staff_start', id, `${ref} · ${text.length} characters · emailed`, null, { subjectKind: 'conversation' });
    await hooks.sendNow?.();
    return { id, ref };
  }

  // Counts for the dashboard and the needs-attention list (team-scoped like the inbox).
  function attention(s) {
    if (!can(s, 'support.read')) return null;
    const r = rows(s).filter(x => !['solved', 'closed'].includes(x.status));
    return { open: r.length, breached: r.filter(x => x.sla === 'breached').length, items: r.filter(x => x.sla === 'breached' || x.sla === 'due_soon' || (!x.assignee && x.status === 'open')) };
  }
  // A summary for a landlord's or tenant's Support tab.
  const forRecord = (s, { orgId, tenancyId }) => (can(s, 'support.read') ? db.all(`SELECT id, ref, subject, status, priority, team, created_at FROM support_conversations WHERE spam = 0 AND (${orgId ? 'org_id = ?' : 'tenancy_id = ?'}) ORDER BY created_at DESC LIMIT 50`, orgId || tenancyId)
    .filter(c => ops.canSeeTeam(s, c.team)).map(c => ({ id: c.id, ref: c.ref, subject: c.subject, status: c.status, priority: c.priority, createdAt: c.created_at })) : null);

  // Retention (D5): deletes message bodies 2 years after a conversation was solved, keeping the record. Inert until approved.
  function retentionSweep({ force = false } = {}) {
    if (!SUPPORT_RETENTION.approved && !force) return { skipped: 'The support retention period is not approved yet (decision D5, waiting for the CLO and the Founder). Nothing was deleted.' };
    const cut = new Date(clock()); cut.setUTCMonth(cut.getUTCMonth() - SUPPORT_RETENTION.periods.bodiesMonthsAfterSolved);
    const due = db.all(`SELECT id FROM support_conversations WHERE status IN ('solved','closed') AND solved_at IS NOT NULL AND solved_at < ? AND redacted_at IS NULL`, cut.getTime());
    db.tx(() => {
      for (const c of due) {
        db.run(`UPDATE support_messages SET body = '' WHERE conversation_id = ? AND author_kind <> 'system'`, c.id);
        db.run('UPDATE support_conversations SET redacted_at = ?, contact = NULL, contact_name = NULL WHERE id = ?', clock(), c.id);
      }
    });
    if (due.length) ops.audit('system', 'conversation.retention', null, `${due.length} conversation(s): message bodies deleted`);
    return { redacted: due.length };
  }

  const exists = id => !!db.get('SELECT id FROM support_conversations WHERE id = ?', id);
  const byRef = ref => db.get('SELECT id FROM support_conversations WHERE ref = ?', ref);
  return { customerList, customerGet, customerCreate, customerReply, list, detail, reply, note, assign, setStatus, setPriority, setTags, escalate, logEmail, startWith, attention, forRecord, markBreaches, retentionSweep, exists, byRef };
}
