// Tenants: one row per tenancy's tenant, joined or not (docs/admin/PLAN.md, section 2.5). The list and the overview
// are masked; the rent account (Tenancy tab) and contact details open only inside a purpose window (privacy.js), and
// each opening is shown to the tenant in their view log as "RentWatch staff: Opened your details (<purpose>)".
import { bad, notFound } from '../repo.js';
import { need, can } from './policy.js';
import { parseList, runList, WINDOWS, within } from './lists.js';
import { mask, initials } from './privacy.js';
import { tenancyStatus } from './data.js';

const norm = s => String(s || '').toLowerCase().replace(/\s+/g, '');
const district = pc => String(pc || '').trim().split(/\s+/)[0].toUpperCase();
export const ACCOUNT = ['joined', 'invited', 'invite_expired', 'not_invited', 'closed'];

export const TENANT_LIST = {
  filters: {
    account: { values: ACCOUNT, match: (r, v) => r.account === v },
    status: { values: ['draft', 'awaiting_payment', 'active', 'referred', 'returned', 'ended'], match: (r, v) => r.tenancyStatus === v },
    arrears: { values: ['yes'], match: r => r.inArrears },
    contact: { values: ['paused'], match: r => r.contact === 'paused' },
    report: { values: ['open'], match: r => r.reportOpen },
    joined: { values: WINDOWS, match: (r, v) => within(r.joined, v, r.__now) },
  },
  sorts: { name: r => r.__name, landlord: r => r.landlord, joined: r => r.joined ?? null, balance: r => r.__balance, started: r => r.__created },
  defaultSort: 'name',
  // A name, the exact email, the tenancy reference or postcode.
  search: (r, q) => r.__name.toLowerCase().includes(q) || r.__emails.includes(q) || r.__ref === q || norm(r.__postcode) === norm(q),
};

export function makeTenants(db, { ops, data, privacy, con, hooks, outbox, inbox = null }) {
  const t = () => data.clock();

  function rows() {
    const now = t(), bal = data.balances(), bill = data.billingOf();
    const orgs = Object.fromEntries(db.all('SELECT id, name FROM orgs').map(o => [o.id, o.name]));
    const users = Object.fromEntries(db.all(`SELECT id, tenancy_id, email, created_at, revoked_at, last_seen_at, totp_secret FROM users WHERE role = 'tenant' AND tenancy_id IS NOT NULL`).map(u => [u.tenancy_id, u]));
    const invites = {};
    for (const i of db.all('SELECT tenancy_id, channel, expires_at, used_at, cancelled_at, created_at FROM invites ORDER BY created_at')) invites[i.tenancy_id] = i; // latest wins
    const reports = new Set(db.all(`SELECT DISTINCT tenancy_id FROM payment_reports WHERE state = 'open'`).map(r => r.tenancy_id));
    return data.tenancies().filter(x => x.tenant && (x.tenant.name || x.tenant.email)).map(x => {
      const u = users[x.id], inv = invites[x.id], b = bal[x.id] || 0;
      const account = u ? (u.revoked_at ? 'closed' : 'joined') : !inv || inv.cancelled_at ? 'not_invited' : inv.used_at ? 'joined' : Number(inv.expires_at) < now ? 'invite_expired' : 'invited';
      return {
        id: x.id, userId: u?.id || null, name: x.tenant.name || 'Name not given', email: mask(u?.email || x.tenant.email), landlord: orgs[x.orgId] || '', orgId: x.orgId,
        address: String(x.address).split(',')[0], postcode: x.postcode, tenancyStatus: tenancyStatus(x.status, bill[x.orgId]?.buys?.[x.id], now),
        account, balance: b, inArrears: x.status === 'active' && b > 0, contact: x.pause ? 'paused' : 'normal', reportOpen: reports.has(x.id),
        joined: u ? Number(u.created_at) : null,
        __now: now, __name: x.tenant.name || '', __balance: b, __created: x.createdAt, __ref: String(x.ref).toLowerCase(), __postcode: x.postcode,
        __emails: [u?.email, x.tenant.email].filter(Boolean).map(e => String(e).toLowerCase()),
      };
    });
  }
  // Readonly: initials, the postcode district and flags only. Without the rent-account capability: no balance.
  function shape(s, r) {
    const out = { ...r };
    for (const k of Object.keys(out)) if (k.startsWith('__')) delete out[k];
    if (!can(s, 'tenants.ledger')) delete out.balance;
    if (!can(s, 'tenants.detail')) { out.name = initials(r.name); delete out.email; delete out.address; out.postcode = district(r.postcode); delete out.userId; }
    return out;
  }

  function list(s, query) {
    need(ops, s, 'tenants.list');
    const p = parseList(TENANT_LIST, query, { allow: (kind, name) => !(kind === 'sort' && name === 'balance') || can(s, 'tenants.ledger') });
    const res = runList(TENANT_LIST, rows(), p);
    ops.audit(s.id, 'console.list.tenants', null, `${p.q ? 'search, ' : ''}${Object.entries(p.filters).map(([k, v]) => `${k}=${v}`).join(' ')} sort ${p.sort}: ${res.total} row(s)`);
    return { ...res, items: res.items.map(r => shape(s, r)) };
  }

  const tenancyRow = id => { const r = db.get('SELECT id, org_id, status, doc FROM tenancies WHERE id = ?', id); if (!r) throw notFound(); const d = JSON.parse(r.doc); if (!d.tenant) throw notFound(); return { r, d }; };
  const userOf = id => db.get(`SELECT * FROM users WHERE role = 'tenant' AND tenancy_id = ? ORDER BY created_at DESC LIMIT 1`, id);

  // Overview: masked facts. Never the reason for paused contact (that stays between the landlord and the tenant).
  function detail(s, id) {
    need(ops, s, 'tenants.detail');
    const { r, d } = tenancyRow(id);
    const row = rows().find(x => x.id === id), u = userOf(id);
    const org = db.get('SELECT name FROM orgs WHERE id = ?', r.org_id);
    ops.audit(s.id, 'console.read.tenant', id, null, null, { subjectKind: 'tenant' });
    const pausedBy = d.pause ? (String(d.pause.by || '').startsWith('stf_') ? 'RentWatch staff' : d.pause.by === u?.id ? 'The tenant' : 'The landlord') : null;
    return {
      ...shape(s, row),
      facts: {
        channel: d.tenant.channel || null, phone: d.tenant.phone ? '•••• ' + String(d.tenant.phone).replace(/\D/g, '').slice(-3) : null,
        lastActive: u ? Number(u.last_seen_at) || null : null, mfa: !!u?.totp_secret,
        paused: d.pause ? { since: d.pause.since || null, by: pausedBy } : null,
      },
      tenancy: { id, address: d.address, postcode: d.postcode, ref: d.ref || null, landlord: org?.name || '', orgId: r.org_id, status: row.tenancyStatus, rent: d.rent ?? null, start: d.start || null },
      access: privacy.recent('tenant', id, 5),
      window: (() => { const w = privacy.live(s, 'tenant', id); return w ? { purpose: w.purpose, until: Number(w.expires_at) } : null; })(),
      can: { ledger: can(s, 'tenants.ledger'), contact: can(s, 'tenants.contact'), resendInvitation: can(s, 'tenants.resend_invitation') && !u && ['active', 'draft'].includes(r.status),
        endSessions: can(s, 'tenants.end_sessions') && !!u && !u.revoked_at, notes: can(s, 'notes.read'), addNote: can(s, 'notes.write') },
    };
  }

  // The rent account (today's tenancy view), behind the purpose window. Writes the tenant's view log once per window.
  function tenancy(s, id) {
    need(ops, s, 'tenants.ledger');
    tenancyRow(id);
    const w = privacy.requireWindow(s, 'tenant', id);
    return { ...con.tenancy(s, id, { purpose: w.purpose, label: w.label, checked: true }), purpose: w.label, until: Number(w.expires_at) };
  }

  function invitations(s, id) {
    need(ops, s, 'tenants.detail');
    tenancyRow(id);
    const now = t();
    ops.audit(s.id, 'console.read.tenant.invitations', id, null, null, { subjectKind: 'tenant' });
    return { items: db.all('SELECT channel, expires_at, used_at, cancelled_at, created_at FROM invites WHERE tenancy_id = ? ORDER BY created_at DESC LIMIT 30', id).map(i => ({
      sent: Number(i.created_at), channel: i.channel || null, expires: Number(i.expires_at),
      state: i.used_at ? 'used' : i.cancelled_at ? 'cancelled' : Number(i.expires_at) < now ? 'expired' : 'open', usedAt: Number(i.used_at) || null,
    })) };
  }

  function support(s, id) {
    need(ops, s, 'tenants.detail');
    tenancyRow(id);
    const all = db.all('SELECT id, title, status, priority, team, created_at, due_at FROM cases WHERE tenancy_id = ? ORDER BY created_at DESC LIMIT 100', id);
    const mine = all.filter(c => ops.canSeeTeam(s, c.team));
    return { cases: mine.map(c => ({ id: c.id, title: c.title, status: c.status, priority: c.priority, team: c.team, createdAt: Number(c.created_at), dueAt: Number(c.due_at) })), hidden: all.length - mine.length,
      conversations: inbox?.forRecord(s, { tenancyId: id }) ?? null };
  }

  function contact(s, id) {
    need(ops, s, 'tenants.contact');
    const { d } = tenancyRow(id);
    const w = privacy.requireWindow(s, 'tenant', id);
    const u = userOf(id);
    hooks.viewLog?.staff(s, id, `Opened your details (${w.label})`);
    ops.audit(s.id, 'tenant.contact', id, w.label, null, { purpose: w.purpose, subjectKind: 'tenant' });
    return { email: u?.email || d.tenant.email || null, phone: d.tenant.phone || null, purpose: w.label, until: Number(w.expires_at) };
  }

  /* ---------- actions ---------- */
  // Goes through the landlord's own invitation rules (commands.issueInvite): earlier invitations stop working.
  async function resendInvitation(s, id) {
    need(ops, s, 'tenants.resend_invitation');
    tenancyRow(id);
    if (userOf(id)) throw bad('The tenant has already joined.');
    const r = await hooks.resendInvite(id);
    ops.audit(s.id, 'tenant.resend_invitation', id, `sent by ${r?.channel || 'their channel'}`, null, { subjectKind: 'tenant' });
    await hooks.sendNow?.();
    return { ok: true, expires: r?.expires || null };
  }
  async function endSessions(s, id, { reason, caseId } = {}) {
    need(ops, s, 'tenants.end_sessions');
    tenancyRow(id);
    if (!String(reason || '').trim()) throw bad('Give the reason for signing them out.');
    if (!ops.has(s, 'manager') && !db.get('SELECT id FROM cases WHERE id = ?', String(caseId || ''))) throw bad('Support ends sessions only with a case: give the case reference.');
    const u = userOf(id);
    if (!u) throw bad('The tenant has no account yet.');
    const ended = Number(db.run('DELETE FROM sessions WHERE user_id = ?', u.id).changes);
    outbox?.enqueue({ orgId: u.org_id, tid: id, kind: 'staffSignOut', channel: 'email', recipient: u.email, subject: 'You were signed out of RentWatch',
      body: `RentWatch support signed you out of RentWatch on every device to protect your account.\n\nSign in again when you're ready. If you didn't expect this, contact support@rentwatch.org.uk.`,
      dedupe: `staff-signout:${u.id}:${t()}` });
    ops.audit(s.id, 'tenant.end_sessions', id, `${String(reason).slice(0, 300)}${caseId ? ` · case ${caseId}` : ''} · ${ended} session(s) ended`, null, { subjectKind: 'tenant' });
    await hooks.sendNow?.();
    return { ok: true, ended };
  }

  const exists = id => { const r = db.get('SELECT doc FROM tenancies WHERE id = ?', id); return !!(r && JSON.parse(r.doc).tenant); };
  return { list, detail, tenancy, invitations, support, contact, resendInvitation, endSessions, exists };
}
