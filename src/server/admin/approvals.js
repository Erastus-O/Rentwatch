// Readable approvals (docs/admin/PLAN.md, section 2.8 and critique item 2): every two-person action is shown to the
// second person as a plain sentence with the facts they need to judge it: who asked and when, what changes, the
// records it touches (with links), the reason, and how long it stays open. Never the raw payload.
//
// The rules don't change: the requester can't approve their own request, the approver needs one of the kind's roles
// (src/server/ops.js), and refusing now needs a reason, recorded with the decision.
import { HttpError, bad } from '../repo.js';
import { now } from '../../shared/domain.js';

const gbp = p => (p < 0 ? '−' : '') + '£' + (Math.abs(Number(p) || 0) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const KIND = {
  manual_adjustment: 'Manual adjustment', hold_release: 'Release a hold', live_publication: 'Live publication', switch_on: 'Switch a service on', refund: 'Refund',
  support_access: 'Developer support access', verification_access: 'Verification document access', lettings_refund_replacement: 'Replacement refund',
  lettings_refund_alternate: 'Refund by bank transfer', lettings_retention: 'Keep a holding deposit', booking_refund: 'Refund a cancelled booking',
};
const humanKey = k => String(k).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
const J = s => { try { return JSON.parse(s); } catch { return {}; } };

export function makeApprovals(db, { ops, clock = now }) {
  const tryGet = (sql, ...a) => { try { return db.get(sql, ...a); } catch { return null; } };
  const staffName = id => (String(id || '').startsWith('stf_') ? tryGet('SELECT name FROM staff WHERE id = ?', id)?.name || 'A staff member'
    : String(id || '').startsWith('landlord:') ? 'The landlord (from the app)' : String(id || '').startsWith('system') ? 'RentWatch (automatic)' : 'Someone outside the staff platform');
  const tenancy = id => { const r = tryGet('SELECT id, org_id, doc FROM tenancies WHERE id = ?', id); if (!r) return null; const d = J(r.doc); return { id: r.id, orgId: r.org_id, address: d.address || 'a tenancy', ref: d.ref || '' }; };
  const tenancyRecord = t => (t ? { label: `${String(t.address).split(',')[0]}${t.ref ? ` (ref ${t.ref})` : ''}`, href: `#tenants/${encodeURIComponent(t.id)}/overview` } : null);
  const orgName = id => tryGet('SELECT name FROM orgs WHERE id = ?', id)?.name || null;

  // What each kind of action does, from its stored payload, in the approver's words.
  function describe(a) {
    const p = typeof a.payload === 'string' ? J(a.payload) : a.payload || {};
    const facts = [], records = [];
    let sentence;
    switch (a.kind) {
      case 'switch_on': {
        const sw = ops.switches().find(x => x.key === p.key);
        sentence = `Switch on “${sw?.label || humanKey(p.key)}”.`;
        facts.push(['What changes', `${sw?.label || humanKey(p.key)} starts working for customers as soon as you approve. Pausing it again is immediate.`], ['Now', sw?.enabled ? 'Already on' : 'Off']);
        records.push({ label: 'System → Switches', href: '#system?tab=switches' });
        break;
      }
      case 'hold_release': {
        const h = tryGet('SELECT * FROM holds WHERE id = ?', p.holdId), t = tenancy(p.tenancyId || h?.tenancy_id);
        sentence = `Release the ${humanKey(h?.type || 'protective').toLowerCase()} hold on ${t ? String(t.address).split(',')[0] : 'a tenancy'}.`;
        facts.push(['What changes', 'The hold is lifted: the account goes back to normal handling (reminders and collection rules apply again).'], ['Hold reason', h?.reason || 'Not recorded'], ['Held since', h?.opened_at ? new Date(Number(h.opened_at)).toISOString().slice(0, 10) : '—']);
        if (h?.cleared) facts.push(['Note', `Already released: ${h.cleared}`]);
        if (t) records.push(tenancyRecord(t));
        break;
      }
      case 'refund': {
        const r = tryGet('SELECT * FROM refund_requests WHERE id = ?', p.refundRequest);
        sentence = `Refund ${r ? gbp(r.amount) : 'a payment'} to the payer through Stripe.`;
        facts.push(['What changes', 'Money goes back to the payer once the refunds switch is on. It can’t be undone after Stripe accepts it.'], ['Amount', r ? gbp(r.amount) : '—'], ['Refund reason', r?.reason || '—'], ['Evidence', r?.evidence || 'None given']);
        records.push({ label: 'Finance → Refund requests', href: '#finance' });
        break;
      }
      case 'booking_refund': {
        sentence = `Refund ${gbp(p.amount)} to ${p.landlord || 'the landlord'} for the ${p.what || 'booking'} RentWatch cancelled at ${String(p.address || 'a tenancy').split(',')[0]}.`;
        facts.push(['What changes', p.provider === 'stripe' ? 'The full amount goes back to the landlord’s card or bank through Stripe (test mode) once the refunds switch is on; until then it is recorded as approved, not sent. It can’t be undone after Stripe accepts it.' : 'This booking was simulated (no money was taken), so approving records it as refunded and nothing is sent.'],
          ['Amount', gbp(p.amount)], ['Booking', p.ref || '—'], ['Paid through', p.provider === 'stripe' ? 'Stripe, test mode' : 'Simulated (demo)'],
          ['If something is wrong', 'Send it back to the requester to correct (for example the wrong booking or a duplicate), with the reason. When RentWatch cancels, the landlord is always refunded in full (terms B7), so this refund can’t be declined.']);
        records.push({ label: `${p.ref || 'Booking'} in Inventory & repairs`, href: `#inventory/${encodeURIComponent(p.requestId || '')}` });
        break;
      }
      case 'support_access': {
        const o = tryGet('SELECT name FROM dev_orgs WHERE id = ?', p.orgId);
        sentence = `Give support ${p.scope === 'read' || !p.scope ? 'read-only' : p.scope} access to ${o?.name || 'a developer organisation'}${p.projectId ? '’s project' : ''} for ${p.hours || 24} hours.`;
        facts.push(['What changes', `The requester can open the organisation’s projects for ${p.hours || 24} hours after approval. Every view is recorded.`], ['Scope', p.scope === 'read' || !p.scope ? 'Read only' : humanKey(p.scope)]);
        records.push({ label: o?.name || 'Developers', href: '#developers' });
        break;
      }
      case 'verification_access': {
        const t = tenancy(p.tenancyId);
        sentence = `Let ${staffName(p.staffId)} open the verification documents for ${t ? String(t.address).split(',')[0] : 'a tenancy'} for ${p.hours || 1} hour${Number(p.hours) === 1 ? '' : 's'}.`;
        facts.push(['What changes', 'Time-limited access to identity and Right to Rent documents. The tenant sees that RentWatch staff opened them.']);
        if (t) records.push(tenancyRecord(t));
        break;
      }
      case 'lettings_refund_replacement':
      case 'lettings_refund_alternate':
      case 'lettings_retention': {
        const rs = tryGet('SELECT * FROM lettings_resolutions WHERE id = ?', p.resolutionId);
        const amount = rs ? gbp(rs.amount_pence) : 'a holding deposit';
        sentence = a.kind === 'lettings_retention' ? `Keep ${amount} of a holding deposit instead of refunding it.`
          : a.kind === 'lettings_refund_alternate' ? `Refund ${amount} by bank transfer to the applicant’s verified account.` : `Send a replacement refund of ${amount}.`;
        facts.push(['What changes', a.kind === 'lettings_retention' ? 'The holding deposit is kept under the stated rule; the applicant is told why.' : 'A new refund is made; the earlier one is recorded as failed or returned.'], ['Due', rs?.due_date || '—']);
        records.push({ label: 'Lettings', href: '#lettings' });
        break;
      }
      case 'manual_adjustment': {
        const t = tenancy(p.tenancyId);
        sentence = `Make a manual adjustment of ${p.amount != null ? gbp(p.amount) : 'an amount'}${t ? ` on ${String(t.address).split(',')[0]}` : ''}.`;
        facts.push(['What changes', 'A correcting entry is added to the ledger with this reason. Balances are never edited directly.']);
        if (t) records.push(tenancyRecord(t));
        break;
      }
      case 'live_publication':
        sentence = 'Publish content live to customers.';
        facts.push(['What changes', 'The item becomes visible on the public site or in the app.']);
        break;
      default:
        sentence = `${KIND[a.kind] || humanKey(a.kind)}.`;
    }
    // Anything in the payload not already said, as labelled facts (ids shortened; never a JSON dump).
    const said = new Set(['key', 'holdId', 'tenancyId', 'refundRequest', 'orgId', 'projectId', 'scope', 'hours', 'staffId', 'resolutionId', 'payeeId', 'actionId', 'amount', 'reason']);
    if (a.kind === 'booking_refund') for (const k of ['requestId', 'itemId', 'kind', 'part', 'ref', 'what', 'address', 'landlord', 'provider']) said.add(k);
    for (const [k, v] of Object.entries(p)) if (!said.has(k) && v !== null && v !== undefined && typeof v !== 'object') facts.push([humanKey(k), String(v).slice(0, 120)]);
    if (p.orgId && a.kind !== 'support_access') { const n = orgName(p.orgId); if (n) records.push({ label: n, href: `#landlords/${encodeURIComponent(p.orgId)}/overview` }); }
    return {
      id: a.id, kind: a.kind, kindLabel: KIND[a.kind] || humanKey(a.kind), sentence, reason: a.reason, facts, records: records.filter(Boolean),
      requestedBy: staffName(a.requested_by), requestedAt: Number(a.created_at), status: a.status,
      expiry: a.kind === 'support_access' ? `Stays waiting until someone decides. Once approved, access ends ${p.hours || 24} hours later.`
        : a.kind === 'verification_access' ? `Stays waiting until someone decides. Once approved, access ends ${p.hours || 1} hour${Number(p.hours) === 1 ? '' : 's'} later.`
          : 'Stays waiting until a second person approves or refuses it. It doesn’t expire.',
      approvedBy: a.approved_by ? staffName(a.approved_by) : null, decidedAt: a.decided_at ? Number(a.decided_at) : null,
      decisionNote: a.status === 'rejected' ? (J(a.result)?.reason || null) : null,
      // A staff-cancellation refund is never refused: the second person sends it back to be corrected.
      ...(a.kind === 'booking_refund' ? { refuseLabel: 'Send back to correct', refusePrompt: 'What needs correcting? (the requester sees this; the landlord is still refunded in full)', refusedLabel: 'Sent back to correct' } : {}),
    };
  }

  // The list for Support → Approvals: what the person may decide, what they asked for themselves, and recent decisions.
  function list(s, { status = 'pending' } = {}) {
    ops.requireStaff(s);
    if (!['pending', 'decided'].includes(status)) throw bad('Show pending or decided approvals.');
    const rows = status === 'pending' ? db.all(`SELECT * FROM ops_actions WHERE status = 'pending' ORDER BY created_at`)
      : db.all(`SELECT * FROM ops_actions WHERE status <> 'pending' ORDER BY decided_at DESC LIMIT 50`);
    const roles = ops.approvers || {}, seen = new Map();
    return { items: rows.map(a => {
      const d = describe(a), mine = a.requested_by === s.id, who = roles[a.kind] || [];
      // The same change asked for twice while both wait: say so, so nobody approves it twice by mistake.
      const same = `${a.kind}:${a.payload}`;
      if (status === 'pending' && seen.has(same)) d.facts.push(['Duplicate', `The same change was asked for at ${new Date(seen.get(same)).toISOString().slice(11, 16)} UTC and is also waiting. Approve one and refuse the other.`]);
      else seen.set(same, Number(a.created_at));
      return { ...d, mine, canDecide: status === 'pending' && !mine && ops.has(s, ...who), whoCanApprove: who };
    }) };
  }
  // Approve or refuse. Refusing needs a reason; it is kept with the decision and in the staff audit.
  async function decide(s, id, { decision, reason } = {}) {
    ops.requireStaff(s);
    if (!['approved', 'rejected'].includes(decision)) throw bad('Approve or refuse.');
    const note = String(reason || '').trim().slice(0, 500);
    if (decision === 'rejected' && !note) throw bad('Give the reason for refusing. The requester sees it.');
    const r = await ops.approve(s, id, decision, note);
    if (r && !r.id) throw new HttpError(500, 'The decision was not recorded.');
    return r;
  }
  return { describe, list, decide };
}
