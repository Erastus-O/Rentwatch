// The staff console's workspaces (Rent Watch backend and operations, section 01): Today, People and organisations,
// Properties and rent, Developments, Investors, Finance, Support and Controls. Each read is scoped by staff role,
// shows masked personal data unless the search was exact, and is written to the audit log. Changes go through the
// operations module (cases, holds, two-person approvals) so every decision keeps its reason and actor.
import { randomBytes } from 'node:crypto';
import { uid, bad, notFound, HttpError } from './repo.js';
import { now, bal, ledgerRows } from '../shared/domain.js';
import { STAFF_ROLES } from './ops.js';

// Who works in which workspace. Managers see workload summaries and staff access, not customer records, by default.
export const WORKSPACES = {
  today: STAFF_ROLES,
  people: ['support', 'rent', 'verification', 'finance', 'reviewer', 'compliance'],
  rent: ['rent', 'support', 'reviewer'],
  developments: ['verification', 'reviewer'],
  investors: ['compliance', 'support'],
  finance: ['finance', 'reviewer'],
  support: ['support', 'reviewer'],
  controls: ['manager', 'engineering', 'compliance'],
};
export const DECISION_CODES = ['matched', 'evidence_requested', 'corrected', 'approved', 'declined', 'changes_requested', 'refund_proposed', 'no_action', 'duplicate', 'escalated'];
const DAY = 864e5;

export const mask = email => {
  const [u, d] = String(email || '').split('@');
  return d ? `${u.slice(0, 1)}•••@${d}` : '';
};

export function makeConsole(db, { ops, repo, collections, investments, outbox, viewLog = null, clock = now }) {
  const roles = s => (Array.isArray(s.roles) ? s.roles : String(s.roles).split(','));
  // `owner` works in every workspace (D1); `readonly` is listed only where it belongs (Today).
  const can = (s, ws) => roles(s).includes('owner') || WORKSPACES[ws].some(r => roles(s).includes(r));
  const need = (s, ws) => { ops.requireStaff(s); if (!can(s, ws)) throw new HttpError(403, `Your role does not include ${ws}.`); };
  const canRent = s => ops.has(s, 'rent', 'reviewer');
  const names = () => Object.fromEntries(db.all('SELECT id, name FROM staff').map(x => [x.id, x.name]));
  const day = ms => (ms ? new Date(ms).toISOString().slice(0, 10) : null);

  // Holds that only the payment flow may clear (a tenant payment report waits for matched funds).
  ops.onApproved('hold_release', ({ holdId }, { approvedBy }) => {
    const h = db.get('SELECT * FROM holds WHERE id = ?', holdId);
    if (!h || h.cleared) return { already: true };
    db.run('UPDATE holds SET cleared = ? WHERE id = ?', `Released (approved by ${approvedBy}) ${day(clock())}`, holdId);
    return { released: holdId };
  });

  const workspaces = s => Object.keys(WORKSPACES).filter(w => can(s, w));
  // Colleagues for a handoff: names only.
  const colleagues = s => { ops.requireStaff(s); return db.all('SELECT id, name, roles FROM staff WHERE active = 1 ORDER BY name').map(x => ({ id: x.id, name: x.name, roles: String(x.roles).split(','), you: x.id === s.id })); };

  /* ---------- Today ---------- */
  // Today (moving to the Dashboard): figures, one de-duplicated "Needs attention" list and service health. A figure
  // with no source rows in its window is null ("No data"), never 0 (admin plan, critique items 8 and 9).
  function today(s, { counts = null } = {}) {
    ops.requireStaff(s);
    let q = null;
    try { q = ops.queue(s, {}); } catch { q = null; }
    const open = q?.cases || [];
    const t = clock();
    const n = (sql, ...a) => Number(db.get(sql, ...a).n);
    const health = ops.has(s, 'manager', 'engineering', 'compliance') ? (() => {
      const anyMail = n(`SELECT COUNT(*) AS n FROM outbox WHERE created_at > ?`, t - 7 * DAY) > 0, anyStripe = n('SELECT COUNT(*) AS n FROM stripe_inbox') > 0;
      return {
        failedMessages: anyMail ? n(`SELECT COUNT(*) AS n FROM outbox WHERE status = 'failed' AND updated_at > ?`, t - 7 * DAY) : null,
        stuckMessages: anyMail ? n(`SELECT COUNT(*) AS n FROM outbox WHERE status = 'queued' AND available_at < ?`, t - 15 * 60e3) : null,
        failedStripeEvents: anyStripe ? n(`SELECT COUNT(*) AS n FROM stripe_inbox WHERE state IN ('failed','quarantined')`) : null,
        waitingStripeEvents: anyStripe ? n(`SELECT COUNT(*) AS n FROM stripe_inbox WHERE state = 'received'`) : null,
      };
    })() : null;
    const mine = open.filter(c => c.owner === s.id);
    // One list: urgent and unassigned, past target, then the oldest open; each case once, with why it is listed.
    const seen = new Set(mine.map(c => c.id)), attention = [];
    const push = (c, why) => { if (seen.has(c.id)) return; seen.add(c.id); attention.push({ ...c, why }); };
    open.filter(c => !c.owner && ['P0', 'P1'].includes(c.priority)).forEach(c => push(c, 'urgent'));
    open.filter(c => c.breached).forEach(c => push(c, 'late'));
    open.slice().sort((a, b) => a.createdAt - b.createdAt).slice(0, 5).forEach(c => push(c, 'oldest'));
    return {
      queue: !!q?.cases, // false: this role has no case queue (readonly, or a manager without a team)
      mine,
      unassignedUrgent: open.filter(c => !c.owner && ['P0', 'P1'].includes(c.priority)),
      breached: open.filter(c => c.breached),
      ageing: open.slice().sort((a, b) => a.createdAt - b.createdAt).slice(0, 5),
      attention: attention.slice(0, 10),
      holdsToReview: canRent(s) ? db.all('SELECT id, tenancy_id, type, reason, opened_at FROM holds WHERE cleared IS NULL AND opened_at < ? ORDER BY opened_at LIMIT 20', t - 7 * DAY).map(h => ({ id: h.id, tenancyId: h.tenancy_id, type: h.type, reason: h.reason, openedAt: h.opened_at })) : [],
      summary: q?.summary || null,
      health,
      counts,
      pendingApprovals: s.roles.includes('readonly') && s.roles.length === 1 ? null : n(`SELECT COUNT(*) AS n FROM ops_actions WHERE status = 'pending'`),
    };
  }
  // Claim the most urgent unassigned case the staff member may work.
  function claimNext(s) {
    const q = ops.queue(s, { owner: 'none', status: 'new' });
    const next = (q.cases || [])[0];
    if (!next) throw bad('Nothing unassigned in your queues.');
    return ops.claim(s, next.id);
  }

  /* ---------- People and organisations ---------- */
  // Exact reference, verified email, company or property. Never merges by email: each record is listed separately.
  function search(s, raw) {
    need(s, 'people');
    const q = String(raw || '').trim();
    if (q.length < 3) throw bad('Search with at least 3 characters: an exact email or reference, a company or an address.');
    const lc = q.toLowerCase(), exactEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(q);
    const out = [];
    if (exactEmail) {
      for (const u of db.all('SELECT u.id, u.role, u.name, u.email, u.verified, u.tenancy_id, u.org_id, o.name AS org FROM users u JOIN orgs o ON o.id = u.org_id WHERE lower(u.email) = ?', lc))
        out.push({ kind: u.role === 'owner' ? 'landlord' : 'tenant', id: u.id, title: u.name, detail: u.org, email: u.email, badges: [u.role === 'owner' ? 'Landlord' : 'Tenant', u.verified ? 'Email verified' : 'Email not verified'], tenancyId: u.tenancy_id || null, orgId: u.org_id });
      for (const d of db.all('SELECT id, name, company, email, status FROM developer_requests WHERE lower(email) = ?', lc))
        out.push({ kind: 'developer', id: d.id, title: d.name, detail: d.company, email: d.email, badges: ['Developer applicant', d.status] });
      for (const p of db.all('SELECT id, contact, company, email, status FROM partner_applications WHERE lower(email) = ?', lc))
        out.push({ kind: 'partner', id: p.id, title: p.contact, detail: p.company, email: p.email, badges: ['Partner applicant', p.status] });
      const iu = db.get('SELECT status FROM investor_updates WHERE lower(email) = ?', lc);
      if (iu) out.push({ kind: 'investor-updates', id: lc, title: 'Investor updates subscriber', detail: '', email: q, badges: ['Updates: ' + iu.status] });
    } else {
      const like = `%${lc}%`;
      for (const o of db.all('SELECT o.id, o.name, (SELECT COUNT(*) FROM tenancies t WHERE t.org_id = o.id) AS n FROM orgs o WHERE lower(o.name) LIKE ? LIMIT 20', like))
        out.push({ kind: 'organisation', id: o.id, title: o.name, detail: `${o.n} tenanc${o.n === 1 ? 'y' : 'ies'}`, badges: ['Landlord organisation'] });
      for (const d of db.all('SELECT id, name, company, email, status FROM developer_requests WHERE lower(company) LIKE ? LIMIT 20', like))
        out.push({ kind: 'developer', id: d.id, title: d.company, detail: d.name, email: mask(d.email), badges: ['Developer applicant', d.status] });
      for (const p of db.all('SELECT id, contact, company, email, status FROM partner_applications WHERE lower(company) LIKE ? LIMIT 20', like))
        out.push({ kind: 'partner', id: p.id, title: p.company, detail: p.contact, email: mask(p.email), badges: ['Partner applicant', p.status] });
      for (const r of db.all('SELECT id, org_id, status, doc FROM tenancies')) {
        const d = JSON.parse(r.doc);
        if (String(d.ref || '').toLowerCase() === lc || String(d.address || '').toLowerCase().includes(lc) || String(d.postcode || '').toLowerCase().replace(/\s/g, '') === lc.replace(/\s/g, ''))
          out.push({ kind: 'tenancy', id: r.id, title: d.address, detail: `${d.postcode || ''} · ref ${d.ref || '—'} · ${r.status}`, badges: ['Tenancy'], tenancyId: r.id });
      }
    }
    ops.audit(s.id, 'console.search', null, `${exactEmail ? 'email' : 'text'} search, ${out.length} result(s)`);
    return { results: out.slice(0, 40), exact: exactEmail };
  }
  function organisation(s, id) {
    need(s, 'people');
    const o = db.get('SELECT * FROM orgs WHERE id = ?', id);
    if (!o) throw notFound();
    ops.audit(s.id, 'console.read.org', id);
    const sub = db.get('SELECT state, plan, period_end FROM subscriptions WHERE org_id = ?', id);
    return {
      id: o.id, name: o.name, createdAt: o.created_at,
      people: db.all('SELECT id, role, name, email, verified FROM users WHERE org_id = ? AND revoked_at IS NULL', id).map(u => ({ id: u.id, role: u.role, name: u.name, email: mask(u.email), verified: !!u.verified })),
      tenancies: db.all('SELECT id, status, doc FROM tenancies WHERE org_id = ?', id).map(r => { const d = JSON.parse(r.doc); return { id: r.id, status: r.status, address: d.address, ref: d.ref }; }),
      subscription: sub ? { state: sub.state, plan: sub.plan, periodEnd: sub.period_end } : null,
      receiving: collections.current(id) ? { state: collections.current(id).state } : null,
    };
  }

  /* ---------- Properties and rent ---------- */
  // The rent account. Callers check access first and pass the purpose window (src/server/admin/privacy.js): the tenant
  // sees "RentWatch staff: Opened your details (<purpose>)" in their view log, never who; the staff member and the
  // purpose are in the staff audit.
  function tenancy(s, id, { purpose, label, checked = false } = {}) {
    if (!checked) need(s, 'rent');
    const t = repo.load(id);
    if (!t) throw notFound();
    ops.audit(s.id, 'console.read.tenancy', id, label || null, null, { purpose: purpose || null, subjectKind: 'tenant' });
    viewLog?.staff(s, id, label ? `Opened your details (${label})` : 'Opened your tenancy details');
    const n = names();
    const rows = ledgerRows(t);
    return {
      id: t.id, address: t.address, postcode: t.postcode, ref: t.ref, status: t.status, rent: t.rent, landlord: t.orgName, orgId: t.orgId,
      tenant: t.tenant ? { name: t.tenant.name, email: mask(t.tenant.email), channel: t.tenant.channel, contactPaused: !!t.pause } : null,
      balance: bal(t),
      ledger: rows.slice(0, 60).map(e => ({ id: e.id, date: e.d, type: e.type, amount: e.p, running: e.run, ref: e.ref, source: e.src, reversed: !!e.reversed })),
      plans: (t.plans || []).map(p => ({ version: p.v, by: p.by, extra: p.extra, first: p.first, review: p.review, status: p.status })),
      holds: db.all('SELECT * FROM holds WHERE tenancy_id = ? ORDER BY opened_at DESC', id).map(h => ({ id: h.id, type: h.type, reason: h.reason, openedAt: h.opened_at, by: n[h.opened_by] || (h.opened_by?.startsWith('stf_') ? 'Staff' : 'Customer'), cleared: h.cleared })),
      reports: db.all('SELECT id, amount, paid_on, reference, state, case_id FROM payment_reports WHERE tenancy_id = ? ORDER BY created_at DESC', id).map(r => ({ id: r.id, amount: r.amount, paidOn: r.paid_on, reference: r.reference ? 'given' : null, state: r.state, caseId: r.case_id })),
      // Delivery history: what was sent, by which channel, and what happened. Never message bodies.
      deliveries: db.all('SELECT kind, channel, status, last_error, created_at, updated_at FROM outbox WHERE tenancy_id = ? ORDER BY created_at DESC LIMIT 40', id).map(m => ({ kind: m.kind, channel: m.channel, status: m.status, error: m.last_error, at: m.created_at })),
      cases: db.all(`SELECT id, title, status, priority, team FROM cases WHERE tenancy_id = ? ORDER BY created_at DESC LIMIT 20`, id),
      canAct: canRent(s),
    };
  }
  function applyHold(s, tid, reason) {
    need(s, 'rent'); if (!canRent(s)) throw new HttpError(403, 'Only rent specialists or reviewers apply holds.');
    if (!repo.load(tid)) throw notFound();
    if (!String(reason || '').trim()) throw bad('Give the reason for the hold.');
    const id = 'hold_' + uid();
    db.run('INSERT INTO holds (id, tenancy_id, type, reason, opened_at, opened_by) VALUES (?,?,?,?,?,?)', id, tid, 'staff_review', String(reason).slice(0, 300), clock(), s.id);
    ops.audit(s.id, 'hold.apply', id, tid);
    return { id };
  }
  // Protective holds are released by a second authorised person. A payment-report hold clears only by matching funds.
  function releaseHold(s, holdId, reason) {
    need(s, 'rent'); if (!canRent(s)) throw new HttpError(403, 'Only rent specialists or reviewers can ask to release a hold.');
    const h = db.get('SELECT * FROM holds WHERE id = ?', holdId);
    if (!h) throw notFound();
    if (h.cleared) throw bad('This hold is already released.');
    if (h.type === 'payment_report') throw bad('A payment-report hold is released by matching the payment (Finance → Payment reports), not here.');
    return ops.request(s, 'hold_release', { holdId, tenancyId: h.tenancy_id }, reason);
  }
  function requestReview(s, tid, { title, reason, priority = 'P2' }) {
    need(s, 'rent');
    const t = repo.load(tid); if (!t) throw notFound();
    if (!title || !reason) throw bad('Give a title and the reason for the review.');
    return ops.openCase({ key: `staff-review:${tid}:${uid()}`, type: 'rent_review', team: 'rent', priority, title, reason, tenancyId: tid, orgId: t.orgId, actor: s.id });
  }

  /* ---------- Developments ---------- */
  function developerRequests(s) {
    need(s, 'developments');
    ops.audit(s.id, 'console.read.developers', null);
    return db.all('SELECT * FROM developer_requests ORDER BY created_at DESC LIMIT 100').map(d => ({ id: d.id, name: d.name, role: d.role, company: d.company, companyNumber: d.company_number, stage: d.stage, email: mask(d.email), status: d.status, caseId: d.case_id, createdAt: d.created_at }));
  }
  // Approve, decline or ask for a correction without reopening the whole application. The developer workspace is not
  // launched yet, so approval records the decision; the bound invitation is issued when it launches.
  const hooks = {};
  const setHooks = h => Object.assign(hooks, h);
  function decideDeveloper(s, id, { decision, note, source, checkedOn }) {
    need(s, 'developments');
    const d = db.get('SELECT * FROM developer_requests WHERE id = ?', id);
    if (!d) throw notFound();
    const status = { approve: 'approved', decline: 'declined', changes: 'corrections' }[decision];
    if (!status) throw bad('Choose approve, decline or request changes.');
    if (!String(note || '').trim()) throw bad('Record the reason for the decision.');
    if (['approved', 'declined'].includes(d.status)) throw bad(`This request was already ${d.status}.`);
    // F02: record the evidence source and date; a registry match alone cannot approve.
    if (status === 'approved' && (!String(source || '').trim() || !checkedOn)) throw bad('Record the verification evidence (source and date checked) before approving.');
    db.run('UPDATE developer_requests SET status = ? WHERE id = ?', status, id);
    const evidence = source ? ` Evidence: ${source} (checked ${checkedOn || 'date not given'}).` : '';
    let extra = {};
    if (status === 'approved' && hooks.devApproved) extra = hooks.devApproved(d, s.id) || {};
    if (status === 'corrections' && hooks.devCorrections) extra = hooks.devCorrections(d, note, s.id) || {};
    if (d.case_id) ops.event(d.case_id, s.id, 'decision', `${status}: ${note}.${evidence}${status === 'approved' ? ' Organisation created; a single-use 48-hour invitation was sent to the applicant.' : status === 'corrections' ? ' The applicant was sent a correction link only they can use.' : ''}`);
    ops.audit(s.id, 'developer.decide', id, status);
    return { id, status, ...extra };
  }
  function partnerApplications(s) {
    need(s, 'support');
    return db.all('SELECT id, company, contact, email, status, created_at FROM partner_applications ORDER BY created_at DESC LIMIT 100').map(p => ({ id: p.id, company: p.company, contact: p.contact, email: mask(p.email), status: p.status, createdAt: p.created_at }));
  }
  function decidePartner(s, id, status) {
    need(s, 'support');
    if (!['reviewing', 'approved', 'declined'].includes(status)) throw bad('Choose reviewing, approved or declined.');
    const r = db.run('UPDATE partner_applications SET status = ? WHERE id = ?', status, id);
    if (!Number(r.changes)) throw notFound();
    ops.audit(s.id, 'partner.decide', id, status);
    return { id, status };
  }

  /* ---------- Investors ---------- */
  function investorsView(s) {
    need(s, 'investors');
    const counts = Object.fromEntries(db.all('SELECT status, COUNT(*) AS n FROM investor_updates GROUP BY status').map(r => [r.status, r.n]));
    return {
      subscribers: { pending: counts.pending || 0, confirmed: counts.confirmed || 0, unsubscribed: counts.unsubscribed || 0 },
      recent: db.all('SELECT email, status, created_at FROM investor_updates ORDER BY created_at DESC LIMIT 25').map(r => ({ email: mask(r.email), status: r.status, createdAt: r.created_at })),
      switches: ops.switches().filter(x => ['investor_education', 'investor_updates', 'partner_sharing', 'live_offers', 'commitments', 'holdings', 'distributions'].includes(x.key)),
      content: 'Public pages show only the fictional worked example, labelled "Illustration only. No investment is available."',
    };
  }
  function unsubscribeInvestor(s, email) {
    need(s, 'investors');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email || ''))) throw bad('Enter the exact email address to unsubscribe.');
    investments.stopUpdates(null, { byEmail: String(email).trim().toLowerCase(), staff: s });
    ops.audit(s.id, 'investor.unsubscribe', null, mask(email));
    return { ok: true };
  }

  /* ---------- Finance ---------- */
  function finance(s) {
    need(s, 'finance');
    ops.audit(s.id, 'console.read.finance', null);
    const orgName = Object.fromEntries(db.all('SELECT id, name FROM orgs').map(o => [o.id, o.name]));
    return {
      subscriptions: db.all('SELECT org_id, state, plan, trial_ends, period_end, grace_ends FROM subscriptions ORDER BY org_id LIMIT 200').map(x => ({ org: orgName[x.org_id] || x.org_id, state: x.state, plan: x.plan, trialEnds: x.trial_ends, periodEnd: x.period_end, graceEnds: x.grace_ends })),
      invoices: db.all('SELECT org_id, date, amount, status FROM invoices ORDER BY date DESC LIMIT 50').map(i => ({ org: orgName[i.org_id] || i.org_id, date: i.date, amount: i.amount, status: i.status })),
      reports: db.all(`SELECT id, tenancy_id, amount, paid_on, state, case_id, created_at FROM payment_reports WHERE state = 'open' ORDER BY created_at`).map(r => ({ id: r.id, tenancyId: r.tenancy_id, amount: r.amount, paidOn: r.paid_on, caseId: r.case_id, createdAt: r.created_at })),
      refunds: db.all('SELECT id, attempt_id, amount, reason, state, requested_by, approved_by, created_at FROM refund_requests ORDER BY created_at DESC LIMIT 50'),
      exceptions: db.all(`SELECT id, scope, type, state, error, attempts, received_at FROM stripe_inbox WHERE state IN ('failed','quarantined') ORDER BY received_at DESC LIMIT 50`),
      adjustments: db.all('SELECT kind, amount, state, reason, created_at FROM stripe_adjustments ORDER BY created_at DESC LIMIT 50'),
      note: 'Company revenue (subscriptions) is shown separately from client money (rent). Rent never counts as RentWatch income.',
    };
  }

  /* ---------- Support ---------- */
  function openSupportCase(s, { title, reason, priority = 'P3', team = 'support', tenancyId }) {
    need(s, 'support');
    if (!title || !reason) throw bad('Give a title and what the customer needs.');
    if (!['support', 'rent', 'finance', 'developers', 'investors'].includes(team)) throw bad('Choose a team.');
    if (tenancyId && !repo.load(tenancyId)) throw bad('That tenancy was not found.');
    return ops.openCase({ key: `support:${uid()}`, type: 'support', team, priority, title, reason, tenancyId: tenancyId || null, actor: s.id });
  }

  /* ---------- Controls ---------- */
  function staffList(s) {
    need(s, 'controls');
    const last = Object.fromEntries(db.all(`SELECT actor, MAX(at) AS at FROM ops_audit WHERE action = 'staff.signin' GROUP BY actor`).map(r => [r.actor, r.at]));
    return db.all('SELECT id, name, email, roles, active, totp_secret, created_at FROM staff ORDER BY active DESC, name').map(x => ({ id: x.id, name: x.name, email: x.email, roles: String(x.roles).split(','), active: !!x.active, mfa: !!x.totp_secret, lastSignIn: last[x.id] || null, createdAt: x.created_at, you: x.id === s.id }));
  }
  const manager = s => { ops.requireStaff(s); if (!ops.has(s, 'manager')) throw new HttpError(403, 'Only a manager can change staff access.'); };
  const isOwner = s => roles(s).includes('owner');
  async function addStaff(s, { name, email, roles: rs }) {
    manager(s);
    if (!String(name || '').trim() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email || ''))) throw bad('Give a name and a valid email.');
    if (db.get('SELECT id FROM staff WHERE lower(email) = ?', String(email).toLowerCase())) throw bad('A staff account with that email already exists.');
    const password = randomBytes(12).toString('base64url');
    // Only an owner gives the owner role (a manager can't make anyone, themselves included, an owner).
    if ((rs || []).includes('owner') && !isOwner(s)) throw new HttpError(403, 'Only an owner can give the owner role.');
    const r = await ops.addStaff({ name: String(name).trim(), email: String(email).trim(), password, roles: rs || [] }, s.id);
    return { ...r, oneTimePassword: password, note: 'Shown once. Give it to them securely; they set up their authenticator at first sign-in and should change the password.' };
  }
  function setStaff(s, id, { active, roles: rs }) {
    manager(s);
    if (id === s.id && active === false) throw bad('You can not deactivate your own account.');
    const st = db.get('SELECT * FROM staff WHERE id = ?', id); if (!st) throw notFound();
    if (rs) {
      const clean = [...new Set(rs)].filter(r => STAFF_ROLES.includes(r));
      if (!clean.length) throw bad('Keep at least one role.');
      if (id === s.id && !clean.includes('manager') && !clean.includes('owner')) throw bad('You can not remove your own manager role.');
      const had = String(st.roles).split(',').includes('owner');
      if (had !== clean.includes('owner') && !isOwner(s)) throw new HttpError(403, 'Only an owner can give or take away the owner role.');
      if (id === s.id && had && !clean.includes('owner')) throw bad('Ask another owner to remove your owner role.');
      if (clean.includes('readonly') && clean.length > 1) throw bad('Read-only is a role on its own: remove the other roles or read-only.');
      db.run('UPDATE staff SET roles = ? WHERE id = ?', clean.join(','), id);
      ops.audit(s.id, 'staff.roles', id, clean.join(','));
    }
    if (active !== undefined) {
      db.run('UPDATE staff SET active = ? WHERE id = ?', active ? 1 : 0, id);
      if (!active) db.run('DELETE FROM staff_sessions WHERE staff_id = ?', id); // revocation is immediate
      ops.audit(s.id, active ? 'staff.activate' : 'staff.deactivate', id);
    }
    return { ok: true };
  }
  // Resets a lost authenticator: the person sets it up again at their next sign-in.
  function resetMfa(s, id) {
    manager(s);
    if (id === s.id) throw bad('Ask another manager to reset your own two-step sign-in.');
    const r = db.run('UPDATE staff SET totp_secret = NULL, totp_pending = NULL, totp_step = NULL WHERE id = ?', id);
    if (!Number(r.changes)) throw notFound();
    db.run('DELETE FROM staff_sessions WHERE staff_id = ?', id);
    ops.audit(s.id, 'staff.mfa_reset', id);
    return { ok: true };
  }
  function auditLog(s, { actor, action } = {}) {
    ops.requireStaff(s);
    if (!ops.has(s, 'manager', 'compliance')) throw new HttpError(403, 'The audit log is for managers and compliance.');
    const n = names();
    let rows = db.all('SELECT * FROM ops_audit ORDER BY at DESC LIMIT 300');
    if (actor) rows = rows.filter(r => r.actor === actor);
    if (action) rows = rows.filter(r => r.action.startsWith(action));
    return rows.map(r => ({ at: r.at, actor: n[r.actor] || r.actor, action: r.action, target: r.target, detail: r.detail, purpose: r.purpose || null }));
  }
  function failedJobs(s) {
    ops.requireStaff(s);
    if (!ops.has(s, 'engineering', 'manager')) throw new HttpError(403, 'Failed jobs are for engineering and managers.');
    return {
      messages: db.all(`SELECT id, kind, channel, status, last_error, attempts, created_at FROM outbox WHERE status = 'failed' OR (status = 'queued' AND available_at < ?) ORDER BY created_at DESC LIMIT 50`, clock() - 15 * 60e3)
        .map(m => ({ id: m.id, kind: m.kind, channel: m.channel, status: m.status, error: m.last_error, attempts: m.attempts, createdAt: m.created_at })),
      stripe: db.all(`SELECT id, scope, type, state, error, attempts, received_at FROM stripe_inbox WHERE state IN ('failed','quarantined') ORDER BY received_at DESC LIMIT 50`),
    };
  }
  // Retry only safe jobs: a failed message goes back in the queue once; a failed Stripe event is processed again.
  function retryJob(s, kind, id) {
    ops.requireStaff(s);
    if (!ops.has(s, 'engineering', 'manager')) throw new HttpError(403, 'Retrying jobs is for engineering and managers.');
    if (kind === 'message') {
      const r = db.run(`UPDATE outbox SET status = 'queued', available_at = ?, attempts = 0, last_error = NULL, updated_at = ? WHERE id = ? AND status = 'failed' AND kind NOT IN ('mfa','verify','reset')`, clock(), clock(), id);
      if (!Number(r.changes)) throw bad('Only a failed message can be retried, and sign-in codes and links never are (they would be stale).');
    } else if (kind === 'stripe') {
      const r = db.run(`UPDATE stripe_inbox SET state = 'received', attempts = 0, error = NULL WHERE id = ? AND state = 'failed'`, id);
      if (!Number(r.changes)) throw bad('Only a failed event can be retried. A quarantined event needs investigation, not a retry.');
    } else throw bad('Unknown job type.');
    ops.audit(s.id, 'job.retry', id, kind);
    return { ok: true };
  }

  return { setHooks, workspaces, colleagues, today, claimNext, search, organisation, tenancy, applyHold, releaseHold, requestReview, developerRequests, decideDeveloper,
    partnerApplications, decidePartner, investorsView, unsubscribeInvestor, finance, openSupportCase, staffList, addStaff, setStaff, resetMfa, auditLog, failedJobs, retryJob };
}
