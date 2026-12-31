// Landlords: one row per landlord organisation, with sign-ups in progress from the website set-up (docs/admin/PLAN.md,
// section 2.4). Staff can find a landlord, see their plan, seats and seat payments (charge on activation), arrears and
// rent-collection state, and leave notes. Actions: resend the verification email, end sessions, re-sync seats from
// Stripe, mark as a test account. No staff action edits a ledger, a balance, a rent charge or a plan.
import { bad, notFound, HttpError } from '../repo.js';
import { need, can } from './policy.js';
import { parseList, runList, WINDOWS, within } from './lists.js';
import { mask } from './privacy.js';
import { stateOf, planOf, tenancyStatus, awaitingBuy } from './data.js';

const COLLECTION = { Pending: 'pending', Ready: 'ready', 'Action required': 'action_required', Restricted: 'restricted' };
const norm = s => String(s || '').toLowerCase().replace(/\s+/g, '');
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// The list's allow-list: filters, sorts and search (lists.js).
export const LANDLORD_LIST = {
  filters: {
    plan: { values: ['trial', 'basic', 'premium', 'none'], match: (r, v) => r.plan === v },
    state: { values: ['trialing', 'active', 'past_due', 'cancelling', 'lapsed', 'pending', 'none'], match: (r, v) => r.state === v },
    awaiting: { values: ['yes'], match: r => r.awaitingPayment > 0 },
    arrears: { values: ['yes'], match: r => r.arrears > 0 },
    collection: { values: ['not_set_up', 'pending', 'action_required', 'ready', 'restricted'], match: (r, v) => r.rentCollection === v },
    signed_up: { values: WINDOWS, match: (r, v) => within(r.signedUp, v, r.__now) },
    setup: { values: ['in_progress'], match: r => !!r.setupInProgress },
    test: { values: ['hidden', 'shown', 'only'], match: (r, v) => (v === 'shown' ? true : v === 'only' ? r.test : !r.test) },
  },
  sorts: { signed_up: r => r.signedUp, name: r => r.name, active_tenancies: r => r.activeTenancies, arrears: r => r.arrears, last_active: r => r.lastActive ?? null, awaiting: r => r.awaitingPayment },
  defaultSort: '-signed_up',
  // Organisation name, the owner's exact email, a tenancy's postcode or reference.
  search: (r, q) => r.name.toLowerCase().includes(q) || r.__email === q || r.__postcodes.includes(norm(q)) || r.__refs.includes(q),
};
// Sign-ups in progress (onboarding_drafts that didn't finish). Email only once the code is verified, and masked.
const STEP = { signup: 'details', account: 'verified', draft: 'tenancies', checkout: 'payment_pending', paid: 'paid' };
export const DRAFT_LIST = {
  filters: {
    plan: { values: ['trial', 'basic', 'premium'], match: (r, v) => r.plan === v },
    step: { values: Object.values(STEP), match: (r, v) => r.step === v },
  },
  sorts: { updated: r => r.updatedAt, started: r => r.startedAt, tenancies: r => r.tenancies },
  defaultSort: '-updated',
};

export function makeLandlords(db, { ops, data, privacy, billing, outbox, hooks, demo = false, inbox = null }) {
  const t = () => data.clock();
  const staffNames = () => Object.fromEntries(db.all('SELECT id, name FROM staff').map(x => [x.id, x.name]));

  // Every organisation as a list row (fields for every role; shape() removes what a role may not see).
  function rows({ withSearch = false } = {}) {
    const now = t(), subs = data.subsOf(), bill = data.billingOf(), bal = data.balances(), recv = data.receiving(), last = data.lastSessions();
    const owners = Object.fromEntries(db.all(`SELECT id, org_id, name, email, verified, last_seen_at FROM users WHERE role = 'owner' AND revoked_at IS NULL`).map(u => [u.org_id, u]));
    const byOrg = {};
    for (const x of data.tenancies()) (byOrg[x.orgId] ||= []).push(x);
    const setup = new Set(db.all(`SELECT org_id FROM onboarding_drafts WHERE org_id IS NOT NULL AND status NOT IN ('claimed')`).map(r => r.org_id));
    return db.all('SELECT id, name, owner_id, created_at, is_test FROM orgs').map(o => {
      const list = byOrg[o.id] || [], sub = subs[o.id], refs = bill[o.id] || {}, own = owners[o.id];
      const seat = data.seats(sub, refs, list, now);
      const owing = list.filter(x => x.status === 'active' && (bal[x.id] || 0) > 0);
      return {
        id: o.id, name: o.name, test: !!Number(o.is_test), signedUp: Number(o.created_at),
        owner: own ? { name: own.name, email: mask(own.email), verified: !!own.verified } : null,
        plan: planOf(sub), state: stateOf(sub), activeTenancies: seat.active, tenancies: list.length,
        seatsPaid: seat.seatsPaid, seatsHeld: seat.seatsHeld, awaitingPayment: seat.awaiting, failedSeatPayments: seat.failed,
        arrears: owing.length, arrearsTotal: owing.reduce((a, x) => a + bal[x.id], 0), mrr: data.mrr(sub, seat.seatsPaid),
        rentCollection: COLLECTION[recv[o.id]] || 'not_set_up',
        lastActive: own ? (Math.max(Number(own.last_seen_at) || 0, last[own.id] || 0) || null) : null,
        setupInProgress: setup.has(o.id),
        __now: now, __email: own ? String(own.email).toLowerCase() : '',
        __postcodes: withSearch ? list.map(x => norm(x.postcode)) : [], __refs: withSearch ? list.map(x => String(x.ref).toLowerCase()) : [],
      };
    });
  }
  // Field shaping by role: fields a role can't see are left out, not nulled.
  function shape(s, r) {
    const out = { ...r };
    for (const k of Object.keys(out)) if (k.startsWith('__')) delete out[k];
    if (!can(s, 'landlords.money')) { delete out.arrearsTotal; delete out.mrr; }
    if (!can(s, 'landlords.detail')) { delete out.owner; delete out.lastActive; } // readonly: no personal data
    return out;
  }

  function list(s, query) {
    need(ops, s, 'landlords.list');
    const p = parseList(LANDLORD_LIST, query, { defaults: { test: demo ? 'shown' : 'hidden' } });
    const res = runList(LANDLORD_LIST, rows({ withSearch: !!p.q }), p);
    ops.audit(s.id, 'console.list.landlords', null, `${p.q ? 'search, ' : ''}${Object.entries(p.filters).map(([k, v]) => `${k}=${v}`).join(' ')} sort ${p.sort}: ${res.total} row(s)`);
    return { ...res, items: res.items.map(r => shape(s, r)) };
  }

  function drafts(s, query) {
    need(ops, s, 'onboarding.list');
    const p = parseList(DRAFT_LIST, query);
    const all = db.all(`SELECT id, plan, tenancies, status, email, verified_at, pay_status, created_at, updated_at FROM onboarding_drafts WHERE status <> 'claimed'`).map(r => ({
      id: r.id, plan: r.plan, tenancies: Number(r.tenancies) || 0, step: STEP[r.status] || r.status, startedAt: Number(r.created_at), updatedAt: Number(r.updated_at),
      // No email until the code is verified; masked after that, and never for readonly.
      ...(r.verified_at && r.email && can(s, 'landlords.detail') ? { email: mask(r.email) } : {}),
    }));
    const res = runList(DRAFT_LIST, all, p);
    ops.audit(s.id, 'console.list.signups', null, `${res.total} row(s)`);
    return res;
  }

  const org = id => { const o = db.get('SELECT * FROM orgs WHERE id = ?', id); if (!o) throw notFound(); return o; };
  const ownerOf = id => db.get(`SELECT * FROM users WHERE org_id = ? AND role = 'owner' AND revoked_at IS NULL ORDER BY created_at LIMIT 1`, id);

  // Overview: tiles, facts and the people in the organisation.
  function detail(s, id) {
    need(ops, s, 'landlords.detail');
    const o = org(id), row = rows().find(r => r.id === id);
    const own = ownerOf(id), sub = data.subsOf()[id];
    ops.audit(s.id, 'console.read.landlord', id, null, null, { subjectKind: 'landlord' });
    const people = db.all('SELECT id, role, name, email, verified, created_at, last_seen_at, totp_secret, revoked_at FROM users WHERE org_id = ? AND role = ? ORDER BY created_at', id, 'owner')
      .map(u => ({ id: u.id, role: u.role, name: u.name, email: mask(u.email), verified: !!u.verified, mfa: !!u.totp_secret, joined: Number(u.created_at), lastActive: Number(u.last_seen_at) || null }));
    let google = false;
    try { google = !!(own && db.get('SELECT google_sub FROM users WHERE id = ?', own.id)?.google_sub); } catch { /* column absent */ }
    return {
      ...shape(s, row),
      facts: {
        ownerName: own?.name || null, email: own ? mask(own.email) : null, verified: !!own?.verified, mfa: !!own?.totp_secret, google,
        terms: own?.terms_version || null, trialEnds: sub?.trial_ends || null, periodEnd: sub?.period_end || null, graceEnds: sub?.grace_ends || null,
        accountStatus: 'active', // restrict and suspend arrive in Phase 2 (decision D3, pending the CLO's review)
      },
      people,
      access: privacy.recent('landlord', id, 5),
      can: { contact: can(s, 'landlords.contact'), resendVerification: can(s, 'landlords.resend_verification') && !!own && !own.verified, endSessions: can(s, 'landlords.end_sessions'),
        resyncSeats: can(s, 'landlords.resync_seats') && !!sub && ['active', 'cancelling', 'past_due'].includes(sub.state), markTest: can(s, 'landlords.mark_test'),
        billing: can(s, 'landlords.billing'), notes: can(s, 'notes.read'), addNote: can(s, 'notes.write'), money: can(s, 'landlords.money') },
      createdAt: Number(o.created_at),
    };
  }

  function tenancies(s, id) {
    need(ops, s, 'landlords.detail');
    org(id);
    const now = t(), bal = data.balances(), buys = data.billingOf()[id]?.buys || {};
    const showBal = can(s, 'landlords.money') || can(s, 'tenants.ledger');
    ops.audit(s.id, 'console.read.landlord.tenancies', id, null, null, { subjectKind: 'landlord' });
    return { items: data.tenancies(id).sort((a, b) => b.createdAt - a.createdAt).map(x => ({
      id: x.id, address: x.address, postcode: x.postcode, ref: x.ref, status: tenancyStatus(x.status, buys[x.id], now), tenant: x.tenant?.name || null,
      rent: x.rent, start: x.start, ...(showBal ? { balance: bal[x.id] || 0 } : {}), seatPaymentFailed: buys[x.id]?.state === 'failed' && x.status === 'draft',
    })) };
  }

  // Billing and seats (charge on activation): plan, state, dates; seats paid and held; each seat purchase in flight;
  // invoices; billing events. Amounts only for money roles.
  function billingView(s, id) {
    need(ops, s, 'landlords.billing');
    org(id);
    const now = t(), money = can(s, 'landlords.money');
    const sub = data.subsOf()[id], refs = data.billingOf()[id] || {}, list = data.tenancies(id), seat = data.seats(sub, refs, list, now);
    const byId = Object.fromEntries(list.map(x => [x.id, x]));
    ops.audit(s.id, 'console.read.landlord.billing', id, null, null, { subjectKind: 'landlord' });
    return {
      plan: planOf(sub), state: stateOf(sub), trialEnds: sub?.trial_ends || null, periodEnd: sub?.period_end || null, graceEnds: sub?.grace_ends || null,
      seatsPaid: seat.seatsPaid, seatsHeld: seat.seatsHeld, awaitingPayment: seat.awaiting, failedSeatPayments: seat.failed, activeTenancies: seat.active,
      ...(money ? { mrr: data.mrr(sub, seat.seatsPaid) } : {}),
      stripe: { customer: !!refs.customer, subscription: !!refs.subscription },
      buys: seat.buys.map(([tid, b]) => ({
        tenancyId: tid, address: byId[tid]?.address || 'Tenancy deleted', tenancyStatus: byId[tid] ? tenancyStatus(byId[tid].status, b, now) : 'deleted',
        state: awaitingBuy(b, now) ? 'awaiting' : b.state === 'awaiting' ? 'expired' : b.state, attempt: (b.attempt || 0) + 1, invoice: b.invoice || null,
        expiresAt: b.expiresAt || null, error: b.error || null, at: b.at || null, ...(money ? { amount: b.amount ?? null } : {}),
      })).sort((a, b) => (b.at || 0) - (a.at || 0)),
      invoices: db.all('SELECT id, date, amount, status FROM invoices WHERE org_id = ? ORDER BY date DESC, id DESC LIMIT 50', id).map(i => ({ id: i.id, date: i.date, status: i.status, ...(money ? { amount: i.amount } : {}) })),
      events: db.all('SELECT type, received_at, outcome FROM billing_events WHERE org_id = ? ORDER BY received_at DESC LIMIT 30', id).map(e => ({ type: e.type, at: Number(e.received_at), outcome: e.outcome })),
    };
  }

  // Activity: staff actions on this organisation, its owner and its tenancies, plus the account's own audit trail.
  function activity(s, id) {
    need(ops, s, 'landlords.detail');
    org(id);
    const n = staffNames();
    const ids = [id, ...db.all('SELECT id FROM users WHERE org_id = ?', id).map(r => r.id), ...db.all('SELECT id FROM tenancies WHERE org_id = ?', id).map(r => r.id)];
    const marks = ids.map(() => '?').join(',');
    const staff = db.all(`SELECT at, actor, action, detail, purpose FROM ops_audit WHERE target IN (${marks}) AND action NOT LIKE 'console.%' AND action NOT LIKE 'note.read' ORDER BY at DESC LIMIT 60`, ...ids)
      .map(r => ({ at: Number(r.at), kind: 'staff', by: n[r.actor] || (String(r.actor).startsWith('stf_') ? 'Staff' : 'The landlord'), action: r.action, text: r.detail || '', purpose: r.purpose || null }));
    const own = db.all(`SELECT at, actor, text FROM audit WHERE org_id = ? ORDER BY at DESC LIMIT 60`, id).map(r => ({ at: Number(r.at), kind: 'system', by: null, action: 'account', text: r.text }));
    ops.audit(s.id, 'console.read.landlord.activity', id, null, null, { subjectKind: 'landlord' });
    return { items: [...staff, ...own].sort((a, b) => b.at - a.at).slice(0, 80) };
  }

  // Cases about this organisation or its tenancies that the staff member's teams can see (others are counted only).
  function support(s, id) {
    need(ops, s, 'landlords.detail');
    org(id);
    const rowsC = db.all(`SELECT id, title, status, priority, team, created_at, due_at FROM cases WHERE org_id = ? OR tenancy_id IN (SELECT id FROM tenancies WHERE org_id = ?) ORDER BY created_at DESC LIMIT 100`, id, id);
    const mine = rowsC.filter(c => ops.canSeeTeam(s, c.team));
    return { cases: mine.map(c => ({ id: c.id, title: c.title, status: c.status, priority: c.priority, team: c.team, createdAt: Number(c.created_at), dueAt: Number(c.due_at) })), hidden: rowsC.length - mine.length,
      conversations: inbox?.forRecord(s, { orgId: id }) ?? null };
  }

  // The owner's full email, behind a purpose window.
  function contact(s, id) {
    need(ops, s, 'landlords.contact');
    org(id);
    const w = privacy.requireWindow(s, 'landlord', id);
    const own = ownerOf(id);
    ops.audit(s.id, 'landlord.contact', id, w.label, null, { purpose: w.purpose, subjectKind: 'landlord' });
    return { email: own?.email || null, purpose: w.label, until: w.expires_at };
  }

  /* ---------- actions ---------- */
  // At most three a day per landlord; no reason needed.
  async function resendVerification(s, id) {
    need(ops, s, 'landlords.resend_verification');
    org(id);
    const own = ownerOf(id);
    if (!own) throw bad('This organisation has no owner account.');
    if (own.verified) throw bad('The owner has already verified their email.');
    if (db.get(`SELECT COUNT(*) AS n FROM ops_audit WHERE action = 'landlord.resend_verification' AND target = ? AND at > ?`, id, t() - 864e5).n >= 3)
      throw new HttpError(429, 'Three verification emails were sent in the last 24 hours. Try again tomorrow.');
    await hooks.resendVerification(own);
    ops.audit(s.id, 'landlord.resend_verification', id, 'verification email sent to the owner', null, { subjectKind: 'landlord' });
    return { ok: true };
  }
  // Signs the owner out everywhere. Support needs a case for it; the customer is told by email.
  async function endSessions(s, id, { reason, caseId } = {}) {
    need(ops, s, 'landlords.end_sessions');
    org(id);
    if (!String(reason || '').trim()) throw bad('Give the reason for signing them out.');
    if (!ops.has(s, 'manager') && !db.get('SELECT id FROM cases WHERE id = ?', String(caseId || ''))) throw bad('Support ends sessions only with a case: give the case reference.');
    const own = ownerOf(id);
    if (!own) throw bad('This organisation has no owner account.');
    const ended = Number(db.run('DELETE FROM sessions WHERE user_id = ?', own.id).changes);
    outbox?.enqueue({ orgId: id, kind: 'staffSignOut', channel: 'email', recipient: own.email, subject: 'You were signed out of RentWatch',
      body: `RentWatch support signed you out of RentWatch on every device to protect your account.\n\nSign in again with your password when you're ready. If you didn't expect this, reply to this email or contact support@rentwatch.org.uk.`,
      dedupe: `staff-signout:${own.id}:${t()}` });
    ops.audit(s.id, 'landlord.end_sessions', id, `${String(reason).slice(0, 300)}${caseId ? ` · case ${caseId}` : ''} · ${ended} session(s) ended`, null, { subjectKind: 'landlord' });
    await hooks.sendNow?.();
    return { ok: true, ended };
  }
  // Runs the seat quantity sync for this organisation (idempotent: an unchanged quantity sends nothing to Stripe).
  async function resyncSeats(s, id) {
    need(ops, s, 'landlords.resync_seats');
    org(id);
    const r = await billing.syncQuantity(id);
    ops.audit(s.id, 'landlord.resync_seats', id, r.skipped ? `skipped: ${r.skipped === true ? 'no paid plan' : r.skipped}` : r.unchanged ? `unchanged at ${r.quantity}` : `quantity ${r.from ?? '?'} → ${r.quantity}${r.simulated ? ' (no Stripe)' : ''}`, null, { subjectKind: 'landlord' });
    return r;
  }
  function markTest(s, id, { test = true, reason } = {}) {
    need(ops, s, 'landlords.mark_test');
    org(id);
    if (!String(reason || '').trim()) throw bad('Give the reason.');
    db.run('UPDATE orgs SET is_test = ? WHERE id = ?', test ? 1 : 0, id);
    ops.audit(s.id, test ? 'landlord.mark_test' : 'landlord.unmark_test', id, String(reason).slice(0, 300), null, { subjectKind: 'landlord' });
    return { ok: true, test: !!test };
  }

  // Counts for the dashboard (Session B builds the full dashboard on these).
  function counts() {
    const r = rows().filter(x => !x.test || demo);
    return { landlords: r.length, activeTenancies: r.reduce((a, x) => a + x.activeTenancies, 0), arrears: r.reduce((a, x) => a + x.arrears, 0), awaitingPayment: r.reduce((a, x) => a + x.awaitingPayment, 0) };
  }

  const exists = id => !!db.get('SELECT id FROM orgs WHERE id = ?', id);
  return { list, drafts, detail, tenancies, billing: billingView, activity, support, contact, resendVerification, endSessions, resyncSeats, markTest, counts, exists, rows };
}

export { EMAIL };
