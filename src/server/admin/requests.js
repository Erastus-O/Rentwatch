// Inventory & repairs (Founder request, 31 Dec 2026: "an Inventory section where I can receive inventory and repair
// requests, including the landlord contact details"). Every inventory booking and repair request from every landlord,
// in one inbox, with the landlord's contact details and the actions RentWatch needs to fulfil them.
//
// Where the data lives: bookings stay in the tenancy document (t.inventories, t.repairs; src/server/commands.js), as the
// landlord's and tenant's screens read them. This module adds only RentWatch's own handling in `service_requests`
// (acknowledged, assigned, scheduled, started, linked conversation), keyed by the booking. A booking's final states
// (completed, cancelled, closed) and its payment come from the tenancy document, so the two can never disagree.
//
// Today nobody fulfils these bookings: the clerk and tradespeople are FICTIONAL panel names, and the terms (B7) say no
// one visits during the pilot. The section gives staff the tools for when RentWatch does fulfil them; it changes nothing
// about what the landlord is promised.
//
// Rules:
// - inventory.read lists and opens bookings; inventory.manage acts; inventory.contact opens contact details
//   (policy.js). Every read and change writes the staff audit.
// - The landlord's contact details need a purpose window ("inventory or repair booking", prefilled with the booking's
//   reference; one click). The tenant's only where the tenant lets the visitor in, behind the same prompt, and the
//   opening shows in the tenant's audit log ("RentWatch staff: Opened your details (inventory or repair booking)").
// - Moving a slot and cancelling need a reason; the landlord is emailed through the outbox, the tenant as the
//   landlord's own flow does. A refund on a booking RentWatch cancels is a two-person action (`booking_refund`, the
//   approvers of `refund`), sent through the same Stripe refund call the landlord's cancel uses, and only while the
//   `refunds` switch is on in test mode. Without a real payment (demo bookings) the approval records it as refunded.
// - Acknowledge targets (proposed, staffed hours Mon–Fri 09:00–17:30 London as the support inbox): urgent repairs
//   4 staffed hours, everything else 1 staffed day, from when the booking is paid.
import { bad, notFound, conflict } from '../repo.js';
import { now, fD, T0, isISODate, INV_TYPES, invLabel, REPAIR_CATS, repairLabel, windowLabel, repairVisit } from '../../shared/domain.js';
import { need, can } from './policy.js';
import { parseList, runList } from './lists.js';
import { mask, FULFIL_LABEL } from './privacy.js';
import { dueFor } from './support.js';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS service_requests (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('inventory','repair')), item_id TEXT NOT NULL, tenancy_id TEXT NOT NULL, org_id TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'new' CHECK (stage IN ('new','acknowledged','scheduled','in_progress')),
  assignee TEXT, acknowledged_at INTEGER, acknowledged_by TEXT, scheduled_at INTEGER, started_at INTEGER, conversation_id TEXT,
  rev INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS service_requests_tenancy ON service_requests(tenancy_id);
`;

const H = 3600e3;
// The acknowledge target in staffed hours: support's P1 (4 staffed hours) for urgent repairs, P2 (1 staffed day) otherwise.
export const ACK_PRIORITY = { urgent: 'P1', standard: 'P2' };
export const DEFINITION = 'Inventory bookings and repair requests that are paid for and not yet acknowledged. Target: urgent repairs within 4 staffed hours, everything else within 1 staffed day (Mon–Fri 09:00–17:30 London), from when the booking was paid.';
export const STATUSES = ['new', 'acknowledged', 'scheduled', 'in_progress', 'completed', 'cancelled', 'closed', 'awaiting_payment', 'awaiting_landlord'];
const OPEN = new Set(['new', 'acknowledged', 'scheduled', 'in_progress']);
const PAYMENTS = ['paid', 'unpaid', 'refund_pending', 'refunded', 'refund_refused', 'kept', 'none'];
const PAY_OF = { paid: 'paid', awaiting_payment: 'unpaid', unpaid: 'unpaid', refunded: 'refunded', kept: 'kept', refund_requested: 'refund_pending', refund_approved: 'refund_pending', refund_refused: 'refund_refused' };
const TYPES = [...INV_TYPES.map(x => x[0]), ...REPAIR_CATS.map(x => x[0])];
const norm = s => String(s || '').toLowerCase().replace(/\s+/g, '');
const json = s => { try { return JSON.parse(s); } catch { return {}; } };
const checkDate = v => { if (!isISODate(v)) throw bad('Dates are written YYYY-MM-DD.'); return v; };

export const REQUEST_LIST = {
  filters: {
    status: { values: ['open', 'all', ...STATUSES], match: (r, v) => (v === 'all' ? true : v === 'open' ? OPEN.has(r.status) : r.status === v) },
    kind: { values: ['inventory', 'repair'], match: (r, v) => r.kind === v },
    type: { values: TYPES, match: (r, v) => r.type === v },
    urgency: { values: ['urgent', 'standard'], match: (r, v) => r.urgency === v },
    payment: { values: PAYMENTS, match: (r, v) => r.payment.status === v },
    assignee: { values: ['me', 'none'], match: (r, v) => (v === 'me' ? !!r.assignee?.you : !r.assignee) },
    sla: { values: ['late', 'due_soon', 'visit_passed'], match: (r, v) => r.sla === v },
    when: { values: ['overdue', 'today', 'next_7', 'next_30', 'past'], match: (r, v) => {
      const d = r.slot?.date, today = r.__today;
      if (!d) return false;
      if (v === 'today') return d === today;
      if (v === 'past') return d < today;
      if (v === 'overdue') return d < today && OPEN.has(r.status);
      return d >= today && d <= r.__ahead[v];
    } },
    from: { match: (r, v) => !!r.slot?.date && r.slot.date >= checkDate(v) },
    to: { match: (r, v) => !!r.slot?.date && r.slot.date <= checkDate(v) },
    landlord: { match: (r, v) => r.orgId === v },
    test: { values: ['hidden', 'shown', 'only'], match: (r, v) => (v === 'shown' ? true : v === 'only' ? r.test : !r.test) },
  },
  sorts: { visit: r => (r.slot?.date ? `${r.slot.date} ${r.slot.time || (r.slot.window === 'pm' ? '12:00' : '08:00')}` : null), received: r => r.receivedAt, ack_due: r => r.ackDue, landlord: r => r.landlord, status: r => STATUSES.indexOf(r.status) },
  defaultSort: 'visit',
  defaults: { status: 'open' },
  search: (r, q) => r.ref.toLowerCase().includes(q) || r.address.toLowerCase().includes(q) || norm(r.postcode) === norm(q) || r.landlord.toLowerCase().includes(q),
};

export function makeRequests(db, { ops, privacy, repo, commands: C, stripe = null, documents = null, outbox, support = null, viewLog = null, paymentEnv = 'test', demo = false, clock = now, appUrl = '', sendNow = null }) {
  db.exec(SCHEMA);
  // A refund on a booking RentWatch cancelled: decided by the people who decide refunds.
  ops.extend({ actions: { booking_refund: ops.approvers.refund || ['finance', 'reviewer'] } });
  const t0 = () => clock();
  const staffNames = () => Object.fromEntries(db.all('SELECT id, name FROM staff').map(x => [x.id, x.name]));
  const ownerOf = orgId => db.get(`SELECT * FROM users WHERE org_id = ? AND role = 'owner' AND revoked_at IS NULL ORDER BY created_at LIMIT 1`, orgId);
  // The landlord's phone as their Settings show it: the owner's phone column, else the one in their settings document.
  const phoneOf = (orgId, own) => own?.phone || json(db.get('SELECT doc FROM org_settings WHERE org_id = ?', orgId)?.doc || '{}').profile?.phone || null;
  // The tenancy audit and the tenant see "RentWatch", never which member of staff.
  const ctxFor = (t, s, extra = {}) => ({ db, repo, outbox, actor: 'RentWatch', side: 'staff', byStaff: true, staff: s?.id,
    audit: (text, vis = 'internal') => repo.audit({ orgId: t.orgId, tid: t.id, actor: 'RentWatch', text, vis, rev: t.rev }), ...extra });

  /* ---------- rows ---------- */
  const today = () => T0();
  const addDaysIso = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  // The order a booking is on now: a repair's approved quote once there is one.
  const currentOrder = (kind, it) => (kind === 'repair' && it.quote?.order && ['approved', 'closed', 'completed'].includes(it.status) ? it.quote.order : it.order);
  function statusOf(kind, it, stage) {
    if (it.status === 'cancelled') return 'cancelled';
    if (it.status === 'completed') return 'completed';
    if (it.status === 'closed') return 'closed';
    if (kind === 'repair' && (it.status === 'reported' || it.status === 'quoted')) return 'awaiting_landlord';
    if (currentOrder(kind, it)?.status === 'awaiting_payment') return 'awaiting_payment';
    return stage || 'new';
  }
  function rowOf(kind, it, ten, org, st, names, s, now) {
    const id = (kind === 'inventory' ? 'inv_' : 'rep_') + it.id;
    const order = currentOrder(kind, it);
    const status = statusOf(kind, it, st?.stage);
    const urgency = kind === 'repair' ? it.urgency || 'standard' : null;
    const paidAt = order?.paidAt || null;
    const receivedAt = Number(paidAt || it.booked || it.reported?.t || ten.createdAt) || null;
    const ackDue = status === 'new' && receivedAt ? dueFor(receivedAt, ACK_PRIORITY[urgency || 'standard']) : null;
    const v = kind === 'repair' ? repairVisit(it) : { date: it.date || null, time: it.time || null };
    const slot = v.date ? { date: v.date, time: v.time || null, window: v.window || null, label: kind === 'repair' ? `${fD(v.date)}, ${windowLabel(v.window).toLowerCase()}` : `${fD(v.date)} at ${v.time}` } : null;
    const sla = status === 'new' && ackDue ? (ackDue < now ? 'late' : ackDue < now + 2 * H ? 'due_soon' : 'ok')
      : OPEN.has(status) && slot && slot.date < today() ? 'visit_passed' : 'none';
    return {
      id, kind, itemId: it.id, tenancyId: ten.id, orgId: ten.orgId, ref: (kind === 'repair' ? it.ref : it.order?.ref) || (kind === 'inventory' ? 'INV-' : 'REP-') + String(it.id).slice(0, 8).toUpperCase(),
      type: kind === 'inventory' ? it.type : it.cat, typeLabel: kind === 'inventory' ? invLabel(it.type) : repairLabel(it.cat), urgency,
      address: ten.address, postcode: ten.postcode, landlord: org?.name || 'Landlord', test: !!Number(org?.is_test), status, stage: st?.stage || 'new',
      payment: { status: order ? PAY_OF[order.status] || order.status : 'none', amount: order?.amount ?? null, simulated: !!order?.simulated, provider: order ? (order.provider === 'stripe' ? `Stripe (${paymentEnv} mode)` : 'Simulated (no money taken)') : null },
      slot, receivedAt, ackDue, sla, acknowledgedAt: st?.acknowledged_at ? Number(st.acknowledged_at) : null,
      assignee: st?.assignee ? { id: st.assignee, name: names[st.assignee] || 'Staff', you: st.assignee === s?.id } : null,
      tenantReported: !!it.reported, attendance: it.attendance?.answer || null, conversationId: st?.conversation_id || null, rev: st ? Number(st.rev) : 1, // a booking nobody has handled yet is at revision 1 (the row made on first action)
      __today: today(), __ahead: { next_7: addDaysIso(today(), 7), next_30: addDaysIso(today(), 30) },
    };
  }
  // Every booking as a row, plus the raw records for a detail page (one query per table).
  function load(s, { tenancyId = null } = {}) {
    const now = t0(), names = staffNames();
    const orgs = Object.fromEntries(db.all('SELECT * FROM orgs').map(o => [o.id, o]));
    const state = Object.fromEntries(db.all(`SELECT * FROM service_requests${tenancyId ? ' WHERE tenancy_id = ?' : ''}`, ...(tenancyId ? [tenancyId] : [])).map(r => [r.id, r]));
    const out = [];
    for (const r of db.all(`SELECT id, org_id, status, doc, created_at FROM tenancies${tenancyId ? ' WHERE id = ?' : ''}`, ...(tenancyId ? [tenancyId] : []))) {
      const d = json(r.doc);
      if (!(d.inventories?.length || d.repairs?.length)) continue;
      const ten = { id: r.id, orgId: r.org_id, status: r.status, createdAt: Number(r.created_at), address: d.address || '', postcode: d.postcode || '', doc: d };
      for (const it of d.inventories || []) out.push({ row: rowOf('inventory', it, ten, orgs[r.org_id], state['inv_' + it.id], names, s, now), it, ten, org: orgs[r.org_id], st: state['inv_' + it.id] });
      for (const it of d.repairs || []) out.push({ row: rowOf('repair', it, ten, orgs[r.org_id], state['rep_' + it.id], names, s, now), it, ten, org: orgs[r.org_id], st: state['rep_' + it.id] });
    }
    return out;
  }
  const shape = r => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith('__')));
  function find(s, id) {
    const m = /^(inv|rep)_(.+)$/.exec(String(id || ''));
    if (!m) throw notFound();
    const st = db.get('SELECT tenancy_id FROM service_requests WHERE id = ?', id);
    let hit = st ? load(s, { tenancyId: st.tenancy_id }).find(x => x.row.id === id) : null;
    if (!hit) hit = load(s).find(x => x.row.id === id);
    if (!hit) throw notFound();
    return hit;
  }

  /* ---------- list ---------- */
  function list(s, query) {
    need(ops, s, 'inventory.read');
    const p = parseList(REQUEST_LIST, query, { defaults: { test: demo ? 'shown' : 'hidden' } });
    const all = load(s).map(x => x.row);
    const res = runList(REQUEST_LIST, all, p);
    const visible = all.filter(r => p.filters.test === 'shown' || (p.filters.test === 'only' ? r.test : !r.test));
    const summary = { open: visible.filter(r => OPEN.has(r.status)).length, new: visible.filter(r => r.status === 'new').length, late: visible.filter(r => r.sla === 'late').length, visitPassed: visible.filter(r => r.sla === 'visit_passed').length };
    ops.audit(s.id, 'console.list.requests', null, `${p.q ? 'search, ' : ''}${Object.entries(p.filters).map(([k, v]) => `${k}=${v}`).join(' ')} sort ${p.sort}: ${res.total} row(s)`);
    return { ...res, items: res.items.map(shape), summary, definition: DEFINITION };
  }

  /* ---------- detail ---------- */
  const docsFor = (kind, it, tid) => {
    const kinds = kind === 'inventory' ? [it.type] : ['repair-' + it.id, 'repairphoto-' + it.id];
    return db.all(`SELECT id, kind, name, mime, size, status, uploaded_by, created_at FROM documents WHERE tenancy_id = ? AND status = 'current' AND kind IN (${kinds.map(() => '?').join(',')}) ORDER BY created_at`, tid, ...kinds)
      .map(d => ({ id: d.id, kind: d.kind.startsWith('repairphoto-') ? 'photo' : 'report', name: d.name, mime: d.mime, size: Number(d.size), by: d.kind.startsWith('repairphoto-') ? 'The tenant' : d.uploaded_by, at: Number(d.created_at) }));
  };
  // Whether the tenant lets the visitor in (only then is the tenant's contact relevant).
  const tenantGivesAccess = (kind, it) => (kind === 'inventory' ? !!it.tenantInvited : it.access === 'tenant');
  function timeline(kind, it, rowId) {
    const ev = [], add = (at, text, by = null) => { if (at) ev.push({ at: typeof at === 'string' ? Date.parse(at + 'T12:00:00Z') : Number(at), text, by }); };
    const order = it.order;
    if (kind === 'repair' && it.reported) add(it.reported.t, `The tenant reported it${it.reported.times ? `. Good times: ${it.reported.times}` : ''}.`, 'Tenant');
    if (it.booked) add(it.booked, kind === 'inventory' ? `Booked for ${fD(it.date)} at ${it.time}` : 'Booked with a RentWatch tradesperson', 'Landlord');
    if (order?.paidAt) add(order.paidAt, `Paid${order.simulated ? ' (simulated, no money taken)' : ''}, reference ${order.ref}`, 'Landlord');
    for (const h of it.history || []) add(h.t, `Moved from ${fD(h.date)}${h.time ? ' at ' + h.time : h.window ? ', ' + windowLabel(h.window).toLowerCase() : ''}: ${h.reason || 'no reason recorded'}`, 'RentWatch');
    if (it.confirmed) add(it.confirmed.t, 'Slot confirmed to the landlord', 'RentWatch');
    if (it.attendance) add(it.attendance.t, it.attendance.answer === 'confirmed' ? 'The tenant confirmed the appointment' : `The tenant asked to move it: ${it.attendance.note}`, 'Tenant');
    for (const v of it.visits || []) add(v.t, `Visit on ${fD(v.date)}: ${v.outcome === 'fixed' ? 'fixed' : 'further work needed'}. ${v.work}`, v.by === 'RentWatch' ? 'RentWatch' : 'Landlord');
    if (it.quote) add(it.quote.t, `Quote for further work: ${it.quote.status}`, null);
    if (kind === 'inventory' && it.status === 'completed') add(it.completed, `Completed. Report: ${it.reportRef}`, it.completedBy === 'RentWatch' ? 'RentWatch' : 'Landlord');
    if (it.tenantResponse) add(it.tenantResponse.t, it.tenantResponse.answer === 'agreed' ? 'The tenant agreed with the report' : 'The tenant commented on the report', 'Tenant');
    if (it.cancelled) add(it.cancelled.t, `Cancelled${it.cancelled.reason ? ': ' + it.cancelled.reason : ''}`, it.cancelled.by === 'RentWatch' ? 'RentWatch' : 'Landlord');
    if (it.reply) add(it.reply.t, `Closed by the landlord with a reply to the tenant: ${it.reply.text}`, 'Landlord');
    const names = staffNames();
    for (const a of db.all(`SELECT at, actor, action, detail FROM ops_audit WHERE target = ? AND action LIKE 'request.%' ORDER BY at`, rowId))
      ev.push({ at: Number(a.at), text: `${ACTION_WORDS[a.action] || a.action}${a.detail ? ` · ${a.detail}` : ''}`, by: names[a.actor] || 'Staff', staff: true });
    return ev.sort((a, b) => b.at - a.at);
  }
  function detail(s, id) {
    need(ops, s, 'inventory.read');
    const { row, it, ten, org, st } = find(s, id);
    const own = ownerOf(row.orgId), tdoc = ten.doc;
    ops.audit(s.id, 'console.read.request', row.id, row.ref, null, { subjectKind: 'request' });
    const conv = st?.conversation_id ? db.get('SELECT id, ref, subject, status, team FROM support_conversations WHERE id = ?', st.conversation_id) : null;
    const open = OPEN.has(row.status), manage = can(s, 'inventory.manage');
    const order = currentOrder(row.kind, it);
    const paid = !order || ['paid'].includes(order.status);
    return {
      ...shape(row),
      request: row.kind === 'inventory'
        ? { what: invLabel(it.type), when: row.slot?.label || null, notes: it.notes || '', tenantInvited: !!it.tenantInvited, clerk: it.clerk ? { name: it.clerk.name, company: it.clerk.company || '', fictional: /fictional/i.test(it.clerk.company || '') } : null,
          completed: it.status === 'completed' ? { date: it.completed, reportRef: it.reportRef, summary: it.summary, differences: it.differences || '', keys: it.keys ?? null, meters: it.meters || null, tenantPresent: !!it.tenantPresent } : null,
          tenantResponse: it.tenantResponse ? { answer: it.tenantResponse.answer, text: it.tenantResponse.text || '', at: it.tenantResponse.t } : null }
        : { what: repairLabel(it.cat), when: row.slot?.label || null, problem: it.problem, urgency: it.urgency, access: it.access || null, accessNote: it.accessNote || '', notes: it.notes || '',
          trade: it.trade ? { name: it.trade.name, company: it.trade.company, note: it.trade.note || '', fictional: /fictional/i.test(it.trade.company || '') } : null,
          reported: it.reported ? { at: it.reported.t, times: it.reported.times || '' } : null,
          quote: it.quote ? { amount: it.quote.amount, work: it.quote.work, status: it.quote.status } : null,
          visits: (it.visits || []).map(v => ({ date: v.date, outcome: v.outcome, work: v.work, reportRef: v.reportRef || '' })), docStatus: it.status },
      attendanceDetail: it.attendance ? { answer: it.attendance.answer, note: it.attendance.note || '', at: it.attendance.t } : null,
      tenancy: { id: ten.id, address: ten.address, postcode: ten.postcode, status: ten.status, tenant: tdoc.tenant?.name || null },
      landlordSummary: { orgId: row.orgId, name: org?.name || '', owner: own?.name || null, email: own ? mask(own.email) : null, phone: phoneOf(row.orgId, own) ? '•••• ' + String(phoneOf(row.orgId, own)).replace(/\s/g, '').slice(-3) : null, business: org?.business_name || null },
      tenantAccess: tenantGivesAccess(row.kind, it),
      files: docsFor(row.kind, it, ten.id),
      timeline: timeline(row.kind, it, row.id),
      conversation: conv ? { id: conv.id, ref: conv.ref, subject: conv.subject, status: conv.status, visible: ops.canSeeTeam(s, conv.team) } : null,
      conversations: support?.forRecord(s, { orgId: row.orgId })?.slice(0, 5) ?? null,
      fulfilmentNote: (row.kind === 'inventory' ? it.clerk?.company : it.trade?.company)?.match(/fictional/i) ? 'The clerk or tradesperson on this booking is a FICTIONAL panel name. During the pilot nobody visits (terms B7).' : null,
      can: {
        manage, contact: can(s, 'inventory.contact'), notes: can(s, 'notes.read'), addNote: can(s, 'notes.write'),
        acknowledge: manage && row.status === 'new', assign: manage && open, schedule: manage && open && paid && !!row.slot, start: manage && open && row.status !== 'in_progress' && paid,
        complete: manage && open && paid, cancel: manage && (open || row.status === 'awaiting_payment'),
        link: manage && can(s, 'support.read'), converse: manage && can(s, 'support.reply') && !!own,
      },
    };
  }

  /* ---------- contact details (purpose window, prefilled) ---------- */
  function landlordContact(s, id) {
    need(ops, s, 'inventory.contact');
    const { row, org } = find(s, id);
    const w = privacy.requireWindow(s, 'landlord', row.orgId, { fulfilment: { ref: row.ref } });
    const own = ownerOf(row.orgId);
    ops.audit(s.id, 'request.landlord_contact', row.orgId, `${row.ref} · ${w.label}`, null, { purpose: w.purpose, subjectKind: 'landlord' });
    ops.audit(s.id, 'request.landlord_contact', row.id, `${w.label}`, null, { purpose: w.purpose, subjectKind: 'request' });
    return { name: own?.name || null, email: own?.email || null, phone: phoneOf(row.orgId, own), business: org?.business_name || org?.name || null, organisation: org?.name || null, purpose: w.label, until: Number(w.expires_at) };
  }
  function tenantContact(s, id) {
    need(ops, s, 'inventory.contact');
    const { row, it, ten } = find(s, id);
    if (!tenantGivesAccess(row.kind, it)) throw conflict('The tenant does not let the visitor in for this booking (keys or the landlord arrange access), so their contact details are not needed.');
    if (!OPEN.has(row.status)) throw conflict('Only an open booking needs the tenant for access.');
    const w = privacy.requireWindow(s, 'tenant', ten.id, { fulfilment: { ref: row.ref } });
    const u = db.get(`SELECT email FROM users WHERE role = 'tenant' AND tenancy_id = ? AND revoked_at IS NULL ORDER BY created_at LIMIT 1`, ten.id);
    viewLog?.staff(s, ten.id, `Opened your details (${w.label})`);
    ops.audit(s.id, 'request.tenant_contact', ten.id, `${row.ref} · ${w.label}`, null, { purpose: w.purpose, subjectKind: 'tenant' });
    ops.audit(s.id, 'request.tenant_contact', row.id, w.label, null, { purpose: w.purpose, subjectKind: 'request' });
    return { name: ten.doc.tenant?.name || null, email: u?.email || ten.doc.tenant?.email || null, phone: ten.doc.tenant?.phone || null, purpose: w.label, until: Number(w.expires_at) };
  }
  // Whether a fulfilment purpose reference names a booking of this record (privacy.open checks it).
  function fulfilRef(ref, kind, subjectId) {
    const r = String(ref || '').trim().toUpperCase();
    if (!/^(INV|REP)-/.test(r)) return false;
    return load(null).some(x => x.row.ref.toUpperCase() === r && (kind === 'landlord' ? x.row.orgId === subjectId : kind === 'tenant' && x.row.tenancyId === subjectId && tenantGivesAccess(x.row.kind, x.it)));
  }

  // A photo the tenant added, or a report: staff open it for the booking. Recorded; a tenant's photo also shows in the
  // tenant's audit log.
  function file(s, id, docId) {
    need(ops, s, 'inventory.read');
    const { row, it, ten } = find(s, id);
    const f = docsFor(row.kind, it, ten.id).find(d => d.id === docId);
    if (!f) throw notFound();
    const d = db.get('SELECT name, mime, data FROM documents WHERE id = ?', docId);
    if (f.kind === 'photo') viewLog?.staff(s, ten.id, `Opened your repair photo (${FULFIL_LABEL})`);
    ops.audit(s.id, 'request.file', row.id, `${f.kind}: ${f.name}`, null, { subjectKind: 'request' });
    return { name: d.name, mime: d.mime, data: d.data };
  }

  /* ---------- actions ---------- */
  function ensure(row) {
    db.run(`INSERT OR IGNORE INTO service_requests (id, kind, item_id, tenancy_id, org_id, stage, created_at, updated_at) VALUES (?,?,?,?,?, 'new', ?, ?)`, row.id, row.kind, row.itemId, row.tenancyId, row.orgId, t0(), t0());
    return db.get('SELECT * FROM service_requests WHERE id = ?', row.id);
  }
  const expect = (st, rev) => { if (rev !== undefined && rev !== null && rev !== '' && Number(rev) !== Number(st.rev)) throw conflict(`This request changed since you loaded it. Reload and try again.`); };
  const bump = (id, sets, args = []) => db.run(`UPDATE service_requests SET ${sets}${sets ? ', ' : ''}rev = rev + 1, updated_at = ? WHERE id = ?`, ...args, t0(), id);
  function writable(s, id, { rev, statuses = [...OPEN] } = {}) {
    need(ops, s, 'inventory.manage');
    const hit = find(s, id);
    if (!statuses.includes(hit.row.status)) throw conflict(`This request is ${hit.row.status.replace(/_/g, ' ')}, so that can't be done now.`);
    const st = ensure(hit.row);
    expect(st, rev);
    return { ...hit, st };
  }
  // Emails the landlord through the outbox (transactional: their booking; not subject to notification preferences).
  function tellLandlord(row, subject, body, key) {
    const own = ownerOf(row.orgId);
    if (!own?.email) return false;
    outbox.enqueue({ orgId: row.orgId, tid: row.tenancyId, kind: 'serviceRequest', channel: 'email', recipient: own.email, subject: `${subject} (${row.ref})`,
      body: `${body}\n\nSee it in RentWatch: ${appUrl}/app#inventories\n\nQuestions? Reply to this email or write to us from Help in RentWatch.`, dedupe: key });
    return true;
  }
  const done = async r => { await sendNow?.(); return r; };

  function acknowledge(s, id, { rev } = {}) {
    const { row, st } = writable(s, id, { rev, statuses: ['new'] });
    bump(row.id, `stage = 'acknowledged', acknowledged_at = ?, acknowledged_by = ?, assignee = COALESCE(assignee, ?)`, [t0(), s.id, s.id]);
    ops.audit(s.id, 'request.acknowledge', row.id, `${row.ref}${row.ackDue && row.ackDue < t0() ? ' · after its target' : ''}`, null, { subjectKind: 'request' });
    return { ok: true, assignee: st.assignee || s.id };
  }
  function assign(s, id, { to, rev } = {}) {
    const { row } = writable(s, id, { rev });
    const target = to === 'me' ? s.id : to || null;
    if (target) {
      const p = db.get('SELECT id, name, roles, active FROM staff WHERE id = ?', target);
      if (!p || !Number(p.active) || !can({ roles: p.roles }, 'inventory.manage')) throw bad('Assign it to a colleague who handles inventory and repairs.');
    }
    bump(row.id, 'assignee = ?', [target]);
    ops.audit(s.id, 'request.assign', row.id, target ? `to ${staffNames()[target] || target}` : 'unassigned', null, { subjectKind: 'request' });
    return { ok: true, assignee: target };
  }
  async function schedule(s, id, { date, time, window, reason, rev } = {}) {
    const { row } = writable(s, id, { rev });
    const fn = row.kind === 'inventory' ? C.staffScheduleInventory : C.staffScheduleRepair;
    const r = repo.mutate(row.tenancyId, t => fn(t, { [row.kind === 'inventory' ? 'invId' : 'repId']: row.itemId, date, time, window, reason }, ctxFor(t, s)));
    bump(row.id, `stage = 'scheduled', scheduled_at = ?, acknowledged_at = COALESCE(acknowledged_at, ?), acknowledged_by = COALESCE(acknowledged_by, ?), assignee = COALESCE(assignee, ?)`, [t0(), t0(), s.id, s.id]);
    const emailed = r.moved
      ? tellLandlord(row, `${r.label} moved to ${r.when}`, `We've had to move the ${r.label.toLowerCase()} at ${row.address} from ${r.before} to ${r.when}, with ${r.who}.\n\nWhy: ${String(reason).trim()}\n\nThe tenant has been told where they let the visitor in. If the new time doesn't suit, reply to this email.`, `svc-move:${row.id}:${r.when}`)
      : tellLandlord(row, `${r.label} confirmed for ${r.when}`, `Your ${r.label.toLowerCase()} at ${row.address} is confirmed for ${r.when}, with ${r.who}.`, `svc-confirm:${row.id}:${r.when}`);
    ops.audit(s.id, r.moved ? 'request.reschedule' : 'request.confirm', row.id, `${row.ref} · ${r.moved ? `${r.before} → ${r.when} · ${String(reason).trim().slice(0, 200)}` : r.when}${emailed ? ' · landlord emailed' : ''}`, null, { subjectKind: 'request' });
    return done({ ok: true, moved: r.moved, when: r.when, emailed });
  }
  function start(s, id, { rev } = {}) {
    const { row } = writable(s, id, { rev, statuses: ['new', 'acknowledged', 'scheduled'] });
    bump(row.id, `stage = 'in_progress', started_at = ?, acknowledged_at = COALESCE(acknowledged_at, ?), acknowledged_by = COALESCE(acknowledged_by, ?), assignee = COALESCE(assignee, ?)`, [t0(), t0(), s.id, s.id]);
    ops.audit(s.id, 'request.start', row.id, row.ref, null, { subjectKind: 'request' });
    return { ok: true };
  }
  async function complete(s, id, body = {}) {
    const { row } = writable(s, id, { rev: body.rev });
    if (row.payment.status === 'unpaid') throw conflict('This booking is not paid for yet.');
    let attached = null, attachError = null;
    if (row.kind === 'inventory') {
      repo.mutate(row.tenancyId, t => C.completeInventory(t, { ...body, invId: row.itemId }, ctxFor(t, s)));
      if (body.file?.data && documents) {
        try { attached = documents.upload({ name: 'RentWatch' }, row.tenancyId, { kind: row.type, name: body.file.name, data: body.file.data }, { byRentWatch: true }).name; }
        catch (e) { attachError = e.message; }
      }
      tellLandlord(row, `${row.typeLabel} report ready`, `The ${row.typeLabel.toLowerCase()} at ${row.address} was carried out on ${fD(body.completed)}. Read the summary${attached ? ' and the report' : ''} in RentWatch. The tenant can agree with it or add comments.`, `svc-done:${row.id}`);
    } else {
      const outcome = body.outcome === 'quote' ? 'quote' : 'fixed';
      repo.mutate(row.tenancyId, t => C.recordRepairVisit(t, { ...body, outcome, repId: row.itemId }, ctxFor(t, s)));
      tellLandlord(row, outcome === 'fixed' ? 'Repair completed' : 'Repair: further work needs your decision', outcome === 'fixed'
        ? `The repair at ${row.address} (${row.typeLabel.toLowerCase()}) was completed on ${fD(body.visited)}: ${String(body.work || '').trim()} The tenant has been told.`
        : `The tradesperson visited ${row.address} on ${fD(body.visited)} and further work is needed: ${String(body.work || '').trim()} Approve or decline the quote in RentWatch.`, `svc-done:${row.id}:${body.visited}:${outcome}`);
    }
    ops.audit(s.id, 'request.complete', row.id, `${row.ref}${row.kind === 'repair' && body.outcome === 'quote' ? ' · further work quoted' : ''}${attached ? ` · report attached: ${attached}` : ''} · landlord emailed`, null, { subjectKind: 'request' });
    return done({ ok: true, attached, attachError });
  }
  async function cancel(s, id, { reason, rev } = {}) {
    const why = String(reason || '').trim();
    if (!why) throw bad('Give the reason for cancelling. The landlord is told.');
    const { row } = writable(s, id, { rev, statuses: [...OPEN, 'awaiting_payment'] });
    const fn = row.kind === 'inventory' ? C.cancelInventory : C.cancelRepair;
    const r = repo.mutate(row.tenancyId, t => fn(t, { [row.kind === 'inventory' ? 'invId' : 'repId']: row.itemId, reason: why }, ctxFor(t, s)));
    let action = null;
    if (r?.refundRequest) {
      const what = row.kind === 'inventory' ? row.typeLabel.toLowerCase() : `repair visit (${row.typeLabel.toLowerCase()})`;
      action = ops.request(s, 'booking_refund', { requestId: row.id, tenancyId: row.tenancyId, itemId: row.itemId, kind: row.kind, part: r.refundRequest.part, key: r.refundRequest.key,
        amount: r.refundRequest.amount, ref: row.ref, what, address: row.address, landlord: row.landlord, orgId: row.orgId, provider: r.refundRequest.intent ? 'stripe' : 'simulated' }, `Cancelled by RentWatch: ${why}`);
    }
    const money = r?.refundRequest ? `\n\nYou paid £${(r.refundRequest.amount / 100).toFixed(2)} for it. We're refunding it in full; you'll get another email when the refund is sent.` : '';
    const emailed = tellLandlord(row, `${row.kind === 'inventory' ? row.typeLabel : 'Repair visit'} cancelled`, `We've had to cancel the ${row.kind === 'inventory' ? row.typeLabel.toLowerCase() : 'repair visit'} at ${row.address}${row.slot ? ` on ${row.slot.label}` : ''}.\n\nWhy: ${why}${money}`, `svc-cancel:${row.id}`);
    ops.audit(s.id, 'request.cancel', row.id, `${row.ref} · ${why.slice(0, 200)}${action ? ` · refund waiting for approval (${action.id})` : ''}${emailed ? ' · landlord emailed' : ''}`, null, { subjectKind: 'request' });
    return done({ ok: true, refundAction: action?.id || null });
  }
  function link(s, id, { ref, rev } = {}) {
    need(ops, s, 'support.read');
    const { row } = writable(s, id, { rev, statuses: STATUSES });
    const c = db.get('SELECT id, ref, org_id, team FROM support_conversations WHERE ref = ?', String(ref || '').trim().toUpperCase());
    if (!c || !ops.canSeeTeam(s, c.team)) throw bad('No conversation with that reference that you can see.');
    if (c.org_id !== row.orgId) throw bad('That conversation is not with this landlord.');
    bump(row.id, 'conversation_id = ?', [c.id]);
    ops.audit(s.id, 'request.link_conversation', row.id, `${row.ref} · ${c.ref}`, null, { subjectKind: 'request' });
    return { ok: true, conversationId: c.id, ref: c.ref };
  }
  async function converse(s, id, { subject, body, rev } = {}) {
    const { row } = writable(s, id, { rev, statuses: STATUSES });
    const own = ownerOf(row.orgId);
    if (!own) throw bad('This landlord has no owner account to write to.');
    const c = await support.startWith(s, { user: own, subject: subject || `${row.typeLabel} at ${row.address.split(',')[0]} (${row.ref})`, body, note: `Started from ${row.kind === 'inventory' ? 'inventory booking' : 'repair request'} ${row.ref}.` });
    bump(row.id, 'conversation_id = ?', [c.id]);
    ops.audit(s.id, 'request.start_conversation', row.id, `${row.ref} · ${c.ref}`, null, { subjectKind: 'request' });
    return { ok: true, conversationId: c.id, ref: c.ref };
  }

  /* ---------- refunds (two people) ---------- */
  const orderOf = (t, p) => { const list = p.kind === 'inventory' ? t.inventories : t.repairs; const it = (list || []).find(x => x.id === p.itemId); return p.part === 'quote' ? it?.quote?.order : it?.order; };
  const settle = (p, outcome, extra = {}) => repo.mutate(p.tenancyId, t => C.settleBookingRefund(t, { kind: p.kind, itemId: p.itemId, part: p.part, outcome, ...extra }, ctxFor(t, null)));
  ops.onApproved('booking_refund', async (p, { approvedBy }) => {
    const t = repo.load(p.tenancyId), o = t && orderOf(t, p);
    if (!o || o.status !== 'refund_requested') return { state: 'skipped', note: 'The refund is no longer waiting.' };
    let result;
    if (!o.intent) { settle(p, 'refunded', { simulated: true }); result = { state: 'refunded', note: 'No real payment was taken (simulated booking), so nothing was sent to Stripe.' }; }
    else if (!stripe?.enabled || !ops.isOn('refunds') || paymentEnv !== 'test') { settle(p, 'approved'); result = { state: 'approved', note: 'Refund submission is switched off. Approved, not sent.' }; }
    else {
      const re = await stripe.refund(o.intent, o.amount, { key: p.key });
      settle(p, 'refunded', { refundId: re?.id || null });
      result = { state: 'submitted', refund: re?.id || null };
    }
    if (result.state !== 'approved') tellLandlord({ orgId: p.orgId, tenancyId: p.tenancyId, ref: p.ref }, 'Refund sent', `We've refunded £${(p.amount / 100).toFixed(2)} for the cancelled ${p.what} at ${p.address}.${result.state === 'refunded' ? ' This booking was a demo, so no money was taken and none was sent.' : ' It usually reaches you within 5 to 10 working days.'}`, `svc-refund:${p.requestId}`);
    ops.audit(approvedBy, 'request.refund', p.requestId, `${p.ref} · ${result.state}`, null, { subjectKind: 'request' });
    await sendNow?.();
    return result;
  }, {
    precheck: p => { const t = repo.load(p.tenancyId), o = t && orderOf(t, p); if (!o || o.status !== 'refund_requested') throw conflict('This refund is no longer waiting for approval.'); },
    onRejected: (p, { rejectedBy, reason }) => { settle(p, 'refused', { note: reason }); ops.audit(rejectedBy, 'request.refund', p.requestId, `${p.ref} · refused${reason ? ` · ${reason}` : ''}`, null, { subjectKind: 'request' }); },
  });

  /* ---------- dashboard ---------- */
  // Needs attention: new requests (late after their acknowledge target: error), and open bookings whose visit date has
  // passed without being completed. Test accounts follow the dashboard's choice.
  function attention(s, { includeTest = false } = {}) {
    if (!can(s, 'inventory.read')) return null;
    const rows = load(s).map(x => x.row).filter(r => includeTest || !r.test);
    const items = [];
    for (const r of rows) {
      const title = `${r.ref}: ${r.typeLabel} · ${String(r.address).split(',')[0]}`, href = `#inventory/${encodeURIComponent(r.id)}`;
      if (r.status === 'new') items.push({ key: `request:${r.id}`, kind: 'request', tone: r.sla === 'late' ? 'error' : 'warning', at: r.ackDue, atKind: 'due', title,
        why: r.sla === 'late' ? 'Not acknowledged within its target' : r.urgency === 'urgent' ? 'New urgent repair, not acknowledged' : 'New request, not acknowledged', detail: `${r.landlord}${r.urgency === 'urgent' ? ' · urgent' : ''}`, href });
      else if (r.sla === 'visit_passed') items.push({ key: `request:${r.id}`, kind: 'request', tone: 'warning', at: null, title, why: 'Visit date passed, not completed', detail: r.landlord, href });
    }
    return { new: rows.filter(r => r.status === 'new').length, late: rows.filter(r => r.sla === 'late').length, any: rows.length > 0, items };
  }

  const exists = id => { try { find(null, id); return true; } catch { return false; } };
  return { list, detail, landlordContact, tenantContact, fulfilRef, file, acknowledge, assign, schedule, start, complete, cancel, link, converse, attention, exists };
}

const ACTION_WORDS = {
  'request.acknowledge': 'Acknowledged', 'request.assign': 'Assigned', 'request.confirm': 'Slot confirmed to the landlord', 'request.reschedule': 'Moved',
  'request.start': 'Marked in progress', 'request.complete': 'Completed', 'request.cancel': 'Cancelled', 'request.link_conversation': 'Conversation linked',
  'request.start_conversation': 'Conversation started with the landlord', 'request.landlord_contact': "Opened the landlord's contact details",
  'request.tenant_contact': "Opened the tenant's contact details", 'request.file': 'Opened a file', 'request.refund': 'Refund decision',
};

