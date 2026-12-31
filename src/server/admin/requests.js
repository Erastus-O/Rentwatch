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
// - Opening a tenant's repair photo or inventory report from a booking needs inventory.manage (not finance's read
//   access) and writes the tenant's audit log ("Opened your repair photo (inventory or repair booking)", "Opened your
//   check-in report: <file> (inventory or repair booking)") as well as the staff audit.
// - Moving a slot and cancelling need a reason; the landlord is emailed through the outbox, the tenant as the
//   landlord's own flow does. A refund on a booking RentWatch cancels is always made in full (terms B7; Founder,
//   31 Dec 2026). It is a two-person action (`booking_refund`, the approvers of `refund`) that guards the amount and the
//   payment: the second person approves it or sends it back to the requester to correct ("refund needs correcting",
//   with their reason); nothing declines it. It is sent through the same Stripe refund call the landlord's cancel uses,
//   and only while the `refunds` switch is on in test mode; otherwise it is "approved, not sent", the landlord is told it
//   is approved and will be sent, and it stays in Needs attention and Finance until someone with inventory.refund sends
//   it (the landlord is emailed again). Without a real payment (demo bookings) the approval records it as refunded.
// - Acknowledge targets (proposed, staffed hours Mon–Fri 09:00–17:30 London as the support inbox): urgent repairs
//   4 staffed hours, everything else 1 staffed day, from when the booking is paid.
import { bad, notFound, conflict, HttpError } from '../repo.js';
import { now, fD, T0, isISODate, INV_TYPES, invLabel, REPAIR_CATS, repairLabel, windowLabel, repairVisit } from '../../shared/domain.js';
import { need, can } from './policy.js';
import { parseList, runList } from './lists.js';
import { mask, FULFIL_LABEL } from './privacy.js';
import { TENANT_KINDS, docLabel } from '../documents.js';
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
// Payment states shown to staff. A staff-cancellation refund is never refused: refund_pending (waiting for a second
// person), refund_correcting (sent back to the requester; older 'refund_refused' records mean the same), refund_approved
// (approved, not sent yet), refunded.
const PAYMENTS = ['paid', 'unpaid', 'refund_pending', 'refund_correcting', 'refund_approved', 'refunded', 'kept', 'none'];
const PAY_OF = { paid: 'paid', awaiting_payment: 'unpaid', unpaid: 'unpaid', refunded: 'refunded', kept: 'kept', refund_requested: 'refund_pending', refund_correcting: 'refund_correcting', refund_refused: 'refund_correcting', refund_approved: 'refund_approved' };
const OWED = new Set(['refund_pending', 'refund_correcting', 'refund_approved']);
const lowerFirst = x => String(x).charAt(0).toLowerCase() + String(x).slice(1);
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
      payment: { status: order ? PAY_OF[order.status] || order.status : 'none', amount: order?.amount ?? null, simulated: !!order?.simulated, provider: order ? (order.provider === 'stripe' ? `Stripe (${paymentEnv} mode)` : 'Simulated (no money taken)') : null,
        ...(order && ['refund_correcting', 'refund_refused'].includes(order.status) ? { correction: order.correction?.reason || order.refundNote || null } : {}) },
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
    const refund = refundOf(s, row, order);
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
      refund,
      timeline: timeline(row.kind, it, row.id),
      conversation: conv ? { id: conv.id, ref: conv.ref, subject: conv.subject, status: conv.status, visible: ops.canSeeTeam(s, conv.team) } : null,
      conversations: support?.forRecord(s, { orgId: row.orgId })?.slice(0, 5) ?? null,
      fulfilmentNote: (row.kind === 'inventory' ? it.clerk?.company : it.trade?.company)?.match(/fictional/i) ? 'The clerk or tradesperson on this booking is a FICTIONAL panel name. During the pilot nobody visits (terms B7).' : null,
      can: {
        manage, contact: can(s, 'inventory.contact'), notes: can(s, 'notes.read'), addNote: can(s, 'notes.write'),
        acknowledge: manage && row.status === 'new', assign: manage && open, schedule: manage && open && paid && !!row.slot, start: manage && open && row.status !== 'in_progress' && paid,
        complete: manage && open && paid, cancel: manage && (open || row.status === 'awaiting_payment'),
        link: manage && can(s, 'support.read'), converse: manage && can(s, 'support.reply') && !!own,
        openFiles: manage, // a tenant's photos and reports: the people who arrange the booking, not finance
        correctRefund: !!refund?.canCorrect, sendRefund: !!refund?.canSend,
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

  // A photo the tenant added, or a report: staff who arrange the booking open it (inventory.manage; finance reads the
  // booking but not the tenant's files). Recorded in the staff audit; a tenant's document (their repair photo, or an
  // inventory report the tenant can see) also shows in the tenant's audit log, as privacy notice s.6 says.
  const tenantLine = (d, name) => (d.kind.startsWith('repairphoto-') ? `Opened your repair photo (${FULFIL_LABEL})`
    : TENANT_KINDS.includes(d.kind) ? `Opened your ${lowerFirst(docLabel(d.kind))}: ${name} (${FULFIL_LABEL})` : null);
  function file(s, id, docId) {
    need(ops, s, 'inventory.manage');
    const { row, it, ten } = find(s, id);
    const f = docsFor(row.kind, it, ten.id).find(d => d.id === docId);
    if (!f) throw notFound();
    const d = db.get('SELECT kind, name, mime, data FROM documents WHERE id = ?', docId);
    const line = tenantLine(d, d.name);
    if (line) {
      viewLog?.staff(s, ten.id, line);
      ops.audit(s.id, 'request.file', ten.id, `${row.ref} · ${f.kind}: ${f.name} · ${FULFIL_LABEL}`, null, { subjectKind: 'tenant' });
    }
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
    if (r?.refundRequest) action = ops.request(s, 'booking_refund', refundPayload(row, r.refundRequest), `Cancelled by RentWatch: ${why}`);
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

  /* ---------- refunds (two people; never declined) ---------- */
  const whatOf = row => (row.kind === 'inventory' ? row.typeLabel.toLowerCase() : `repair visit (${row.typeLabel.toLowerCase()})`);
  // The action's payload. The amount is always the full amount of the order (terms B7); nobody types it.
  const refundPayload = (row, rr) => ({ requestId: row.id, tenancyId: row.tenancyId, itemId: row.itemId, kind: row.kind, part: rr.part, key: rr.key,
    amount: rr.amount, ref: row.ref, what: whatOf(row), address: row.address, landlord: row.landlord, orgId: row.orgId, provider: rr.intent ? 'stripe' : 'simulated' });
  const orderOf = (t, p) => { const list = p.kind === 'inventory' ? t.inventories : t.repairs; const it = (list || []).find(x => x.id === p.itemId); return p.part === 'quote' ? it?.quote?.order : it?.order; };
  const partOf = (row, it, o) => (row.kind === 'repair' && it.quote?.order && o === it.quote.order ? 'quote' : 'order');
  const settle = (p, outcome, extra = {}, s = null) => repo.mutate(p.tenancyId, t => C.settleBookingRefund(t, { kind: p.kind, itemId: p.itemId, part: p.part, outcome, ...extra }, ctxFor(t, s)));
  const lastAction = rid => db.get(`SELECT * FROM ops_actions WHERE kind = 'booking_refund' AND payload LIKE ? ORDER BY created_at DESC LIMIT 1`, `%"requestId":"${rid}"%`);
  // Whether an approved refund can go to Stripe now (the refunds switch, Stripe set up, test mode only).
  const canSubmit = () => !!stripe?.enabled && ops.isOn('refunds') && paymentEnv === 'test';
  const money = p => `£${(p / 100).toFixed(2)}`;
  const tellApproved = p => tellLandlord({ orgId: p.orgId, tenancyId: p.tenancyId, ref: p.ref }, 'Refund approved',
    `We've approved the full refund of ${money(p.amount)} for the cancelled ${p.what} at ${p.address}. It hasn't been sent yet: we'll send it to the card or account you paid with, and email you again when it has been sent.`, `svc-refund-approved:${p.requestId}`);
  const tellSent = (p, simulated) => tellLandlord({ orgId: p.orgId, tenancyId: p.tenancyId, ref: p.ref }, 'Refund sent',
    `We've refunded ${money(p.amount)} for the cancelled ${p.what} at ${p.address}.${simulated ? ' This booking was a demo, so no money was taken and none was sent.' : ' It usually reaches you within 5 to 10 working days.'}`, `svc-refund:${p.requestId}`);
  // Stripe refunds with the booking's own idempotency key, so a retry never refunds twice.
  async function submit(p, o) {
    const re = await stripe.refund(o.intent, o.amount, { key: p.key || o.refundKey });
    settle(p, 'refunded', { refundId: re?.id || null });
    return re?.id || null;
  }

  // What the booking page shows about a refund RentWatch owes, and who may act on it.
  function refundOf(s, row, o) {
    if (!o || !OWED.has(PAY_OF[o.status])) return null;
    const a = lastAction(row.id), names = staffNames();
    const state = PAY_OF[o.status];
    const mine = !!a && a.requested_by === s?.id;
    return {
      state, amount: o.amount,
      correction: state === 'refund_correcting' ? { reason: o.correction?.reason || o.refundNote || null, at: o.correction?.t || (a?.decided_at ? Number(a.decided_at) : null), by: a?.approved_by ? names[a.approved_by] || 'Staff' : null } : null,
      requestedBy: a ? (mine ? 'You' : names[a.requested_by] || 'Staff') : null, actionId: a?.id || null,
      approvedAt: state === 'refund_approved' ? o.refundApprovedAt || (a?.decided_at ? Number(a.decided_at) : null) : null,
      submittable: state === 'refund_approved' ? (!o.intent || canSubmit()) : null,
      canCorrect: state === 'refund_correcting' && can(s, 'inventory.manage') && (mine || !a || ops.has(s, 'manager')),
      canSend: state === 'refund_approved' && can(s, 'inventory.refund') && (!o.intent || canSubmit()),
    };
  }

  // The requester (or a manager) corrects a refund the second person sent back, and asks again. The amount stays the
  // full amount of the order.
  async function correctRefund(s, id, { note } = {}) {
    need(ops, s, 'inventory.manage');
    const why = String(note || '').trim().slice(0, 500);
    if (!why) throw bad('Say what you checked or corrected. The second person sees it.');
    const { row, it } = find(s, id);
    const o = currentOrder(row.kind, it);
    if (!o || !['refund_correcting', 'refund_refused'].includes(o.status)) throw conflict('This refund is not waiting to be corrected.');
    const a = lastAction(row.id);
    if (a && a.requested_by !== s.id && !ops.has(s, 'manager')) throw new HttpError(403, 'The person who asked for this refund corrects it, or a manager.');
    const part = partOf(row, it, o), key = o.refundKey || (a ? JSON.parse(a.payload).key : null) || `${row.kind === 'inventory' ? 'inv' : 'rep'}-refund:${row.itemId}`;
    const p = refundPayload(row, { part, key, amount: o.amount, intent: o.intent || null });
    settle(p, 'resubmitted', { note: why }, s);
    const action = ops.request(s, 'booking_refund', p, `Corrected and asked again: ${why}`);
    ops.audit(s.id, 'request.refund', row.id, `${row.ref} · corrected and asked again (${action.id}) · ${why.slice(0, 200)}`, null, { subjectKind: 'request' });
    return { ok: true, refundAction: action.id };
  }

  // Send a refund that was approved while it couldn't be sent (the refunds switch was off, or Stripe didn't accept it).
  async function sendRefund(s, id) {
    need(ops, s, 'inventory.refund');
    const { row, it } = find(s, id);
    const o = currentOrder(row.kind, it);
    if (!o || o.status !== 'refund_approved') throw conflict('Only an approved refund that has not been sent yet can be sent.');
    const a = lastAction(row.id);
    const p = { ...(a ? JSON.parse(a.payload) : {}), ...refundPayload(row, { part: partOf(row, it, o), key: o.refundKey || (a ? JSON.parse(a.payload).key : null), amount: o.amount, intent: o.intent || null }) };
    let state;
    if (!o.intent) { settle(p, 'refunded', { simulated: true }, s); state = 'refunded'; }
    else {
      if (!canSubmit()) throw conflict('Refunds can’t be sent now: the refunds switch is off, or this server is not in Stripe test mode. It stays approved, not sent.');
      try { await submit(p, o); state = 'submitted'; }
      catch (e) { ops.audit(s.id, 'request.refund', row.id, `${row.ref} · send failed · ${String(e.message).slice(0, 200)}`, null, { subjectKind: 'request' }); throw new HttpError(502, `Stripe didn’t accept the refund: ${e.message}. It stays approved, not sent.`); }
    }
    tellSent(p, state === 'refunded');
    ops.audit(s.id, 'request.refund', row.id, `${row.ref} · ${state === 'refunded' ? 'recorded refunded (no real payment)' : 'sent'}`, null, { subjectKind: 'request' });
    return done({ ok: true, state });
  }

  ops.onApproved('booking_refund', async (p, { approvedBy }) => {
    const t = repo.load(p.tenancyId), o = t && orderOf(t, p);
    if (!o || o.status !== 'refund_requested') return { state: 'skipped', note: 'The refund is no longer waiting.' };
    let result;
    if (!o.intent) { settle(p, 'refunded', { simulated: true }); result = { state: 'refunded', note: 'No real payment was taken (simulated booking), so nothing was sent to Stripe.' }; }
    else if (!canSubmit()) { settle(p, 'approved'); result = { state: 'approved', note: 'Refund submission is switched off. Approved, not sent: it stays in Needs attention and Finance until it is sent.' }; }
    else {
      // Stripe not accepting it doesn't undo the approval: it stays approved, not sent, and can be sent again.
      try { result = { state: 'submitted', refund: await submit(p, o) }; }
      catch (e) { settle(p, 'approved', { note: `Stripe didn't accept it: ${String(e.message).slice(0, 200)}` }); result = { state: 'approved', note: `Stripe didn't accept the refund (${e.message}). Approved, not sent.` }; }
    }
    if (result.state === 'approved') tellApproved(p); else tellSent(p, result.state === 'refunded');
    ops.audit(approvedBy, 'request.refund', p.requestId, `${p.ref} · ${result.state}`, null, { subjectKind: 'request' });
    await sendNow?.();
    return result;
  }, {
    precheck: p => { const t = repo.load(p.tenancyId), o = t && orderOf(t, p); if (!o || o.status !== 'refund_requested') throw conflict('This refund is no longer waiting for approval.'); },
    // Refusing never declines the refund: it goes back to the requester to correct, with the reason.
    onRejected: (p, { rejectedBy, reason }) => { settle(p, 'correct', { note: reason }); ops.audit(rejectedBy, 'request.refund', p.requestId, `${p.ref} · sent back to be corrected${reason ? ` · ${reason}` : ''}`, null, { subjectKind: 'request' }); },
  });

  // Every refund RentWatch still owes on a booking (Finance): waiting, sent back, approved not sent.
  function refundsOwed() {
    return load(null).map(x => x.row).filter(r => OWED.has(r.payment.status))
      .map(r => ({ id: r.id, ref: r.ref, what: r.typeLabel, address: String(r.address).split(',')[0], landlord: r.landlord, amount: r.payment.amount, state: r.payment.status, correction: r.payment.correction || null, test: r.test, href: `#inventory/${encodeURIComponent(r.id)}` }));
  }

  // With the tenancy (inside tenancy-delete's transaction): RentWatch's handling rows for its bookings and the staff
  // notes on those bookings (privacy notice s.8: deleted with the tenancy's records).
  function purgeTenancy(t) {
    const ids = new Set(db.all('SELECT id FROM service_requests WHERE tenancy_id = ?', t.id).map(r => r.id));
    for (const i of t.inventories || []) ids.add('inv_' + i.id);
    for (const r of t.repairs || []) ids.add('rep_' + r.id);
    let notes = 0;
    for (const rid of ids) notes += Number(db.run(`DELETE FROM staff_notes WHERE subject_kind = 'request' AND subject_id = ?`, rid).changes);
    const rows = Number(db.run('DELETE FROM service_requests WHERE tenancy_id = ?', t.id).changes);
    return { rows, notes };
  }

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
      // A refund RentWatch owes stays here until it is sent.
      if (r.payment.status === 'refund_correcting') items.push({ key: `refund:${r.id}`, kind: 'request', tone: 'error', at: null, title, why: 'Refund sent back to be corrected', detail: `${r.landlord}${r.payment.correction ? ` · ${r.payment.correction}` : ''}`, href });
      else if (r.payment.status === 'refund_approved') items.push({ key: `refund:${r.id}`, kind: 'request', tone: 'warning', at: null, title, why: 'Refund approved, not sent yet', detail: r.landlord, href });
    }
    return { new: rows.filter(r => r.status === 'new').length, late: rows.filter(r => r.sla === 'late').length, any: rows.length > 0, items };
  }

  const exists = id => { try { find(null, id); return true; } catch { return false; } };
  return { list, detail, landlordContact, tenantContact, fulfilRef, file, acknowledge, assign, schedule, start, complete, cancel, link, converse, correctRefund, sendRefund, refundsOwed, purgeTenancy, attention, exists };
}

const ACTION_WORDS = {
  'request.acknowledge': 'Acknowledged', 'request.assign': 'Assigned', 'request.confirm': 'Slot confirmed to the landlord', 'request.reschedule': 'Moved',
  'request.start': 'Marked in progress', 'request.complete': 'Completed', 'request.cancel': 'Cancelled', 'request.link_conversation': 'Conversation linked',
  'request.start_conversation': 'Conversation started with the landlord', 'request.landlord_contact': "Opened the landlord's contact details",
  'request.tenant_contact': "Opened the tenant's contact details", 'request.file': 'Opened a file', 'request.refund': 'Refund',
};

