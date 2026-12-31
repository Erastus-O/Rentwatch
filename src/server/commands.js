// Tenancy commands. Every handler runs inside repo.mutate (one transaction, revision-checked) and receives
// the loaded aggregate, the request body and a context with the authenticated actor. The server alone
// decides whether a transition is allowed; the browser's disabled buttons are only a convenience.
import {
  EVID, EVID_KEYS, PAUSE_REASONS, pauseLabel, tenancyLimit, INVITE_HOURS,
  T0, now, isISODate, addDays, addMonths, pence, gbp, fD, fT, normPC, bal, curPlan, fresh,
  sendBlocks, supportiveMessage, evStatus, g8, legalBlocks, curDraft, approvedNow, expiry, enfReady, legalStage,
  canFile, enfSteps, enfLive, enfChecksOK, planProgress, INV_TYPES, INV_PRICES, INV_PAY, invLabel, currentInventory, homeAddress, multiUnit,
  REPAIR_CATS, REPAIR_URGENCY, REPAIR_PRICES, REPAIR_WINDOWS, REPAIR_ACCESS, repairLabel, windowLabel, repairVisit,
  POLICY_TYPES, NOTIFY_METHODS, insuranceView, coversLegal,
  NOTICE, contactRestricted, journey, REMINDER_GAP_DAYS, UC_DECISION_LABEL, ucAccess, TRIGGER_MESSAGES, END_ROUTES, END_GROUNDS, END_RULES, earliestEnd, endingNow, DEDUCTIONS, INVENTORY_DEDUCTIONS, DEPOSIT_REPAY_DAYS, depositCanStart, depositSummary, triggerMessage,
} from '../shared/domain.js';
import { randomBytes } from 'node:crypto';
import { uid, sha256, bad, conflict, HttpError } from './repo.js';
import { inviteCode } from './auth.js';
import { notifyOwner } from './settings.js';
import { towards } from './receipts.js';

const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);
// A payment reference for bank transfers, made when the landlord leaves it blank (Founder, 29 Dec 2026: optional):
// the tenant's surname and a short random part, as Get started does.
const refFor = name => (String(name || '').split(/\s+/).pop().replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 8) || 'RENT') + '-' + randomBytes(3).toString('hex').toUpperCase();
const need = (v, msg, max) => { const s = str(v, max); if (!s) throw bad(msg); return s; };
const date = (v, msg) => { const s = str(v, 10); if (!isISODate(s)) throw bad(msg); return s; };
const optDate = (v, msg) => { const s = str(v, 10); if (s && !isISODate(s)) throw bad(msg); return s; };
const money = (v, msg, { min = 1, optional = false } = {}) => {
  if (optional && (v === '' || v == null)) return 0;
  const p = pence(v);
  if (!Number.isFinite(p) || p < min) throw bad(msg);
  return p;
};
const oneOf = (v, list, msg) => { if (!list.includes(v)) throw bad(msg); return v; };
const requireActive = t => { if (t.status !== 'active') throw bad('This tenancy is not active.'); };

export function newTenancyDoc({ orgId, actorName, propertyId = null }) {
  return {
    id: uid(), orgId, propertyId, unit: '', status: 'draft', rev: 1, setupStep: 0, scope: {}, address: '', postcode: '', authority: '', licensing: 'none',
    tenant: { name: '', email: '', phone: '', channel: 'email', format: 'standard', safe: '' },
    start: T0(), firstDue: '', dueDay: 0, shortMonth: 'last', rent: 0, ref: '', deposit: 0, opening: null, lastRecon: null,
    evidence: {}, rec: { state: 'none', msgs: [], allowRepeat: false }, uc: {},
    legal: { drafts: [], reviewer: null, excl: null, benefitUnknown: false }, ret: null, tenantUser: null, createdBy: actorName, inventories: [],
  };
}

/* ---------------- invitations ---------------- */
// The invitation carries the code and a link to the tenant platform. The link opens "Join your rent account" with the
// code filled in; the tenant still confirms the postcode of the home before any details are shown. The code sits after
// the # so it never reaches a server log.
export function inviteMessage(t, code, expires, appUrl = '') {
  const link = `${appUrl || ''}/app#invite=${encodeURIComponent(code)}`;
  // Short (Founder, 30 Dec 2026): who, the link, the code and when it expires. The link fills in the code.
  return `${t.orgName} has invited you to your rent account for ${t.address}.\n\nJoin here:\n${link}\n\nYou'll need the postcode of the home. Your code is ${code}. It works once and expires ${fT(expires)}.`;
}
export function issueInvite(t, ctx) {
  const { db } = ctx;
  if (!ctx.user.verified) throw new HttpError(403, 'Verify your email before you invite a tenant.');
  // A tenancy held for tenant verification (src/server/verification.js) is invited before it starts.
  const verifying = ctx.verificationOn && t.verify?.required && t.verify.stage === 'awaiting_tenant';
  // A tenancy from the landlord set-up (website /start, phase 2) is invited when the set-up completes, before the
  // landlord confirms it in the app (the tenant then waits for the landlord to finish).
  const fromSetup = t.status === 'draft' && t.fromOnboarding && !t.verify?.required;
  if (t.status !== 'active' && !verifying && !fromSetup) throw bad('Invite the tenant once the tenancy is active.');
  if (t.tenantUser) throw bad('The tenant has already joined.');
  db.run('UPDATE invites SET cancelled_at = ? WHERE tenancy_id = ? AND used_at IS NULL AND cancelled_at IS NULL', now(), t.id);
  const code = ctx.fixedCode || inviteCode(), expires = now() + INVITE_HOURS * 36e5;
  db.run('INSERT INTO invites (hash, tenancy_id, channel, expires_at, created_at) VALUES (?,?,?,?,?)', sha256('invite:' + code), t.id, t.tenant.channel, expires, now());
  t.invite = { expires, channel: t.tenant.channel, sentAt: now(), ...(ctx.fromSetup ? { fromSetup: true } : {}) };
  ctx.outbox.enqueue({ orgId: t.orgId, tid: t.id, kind: 'invite', channel: t.tenant.channel, recipient: t.tenant.email || t.tenant.phone || 'post',
    subject: 'Your RentWatch invitation', body: inviteMessage(t, code, expires, ctx.appUrl), dedupe: 'invite:' + sha256(code) });
  ctx.audit(`Invitation sent by ${t.tenant.channel}. Any earlier invitation cancelled. Expires ${fT(expires)}.`);
  return { code, expires };
}

/* ---------------- setup wizard ---------------- */
export function setupStep(t, body, ctx) {
  if (t.status !== 'draft') throw bad('Setup is already complete.');
  // A tenancy prepared in Lettings (demo mode only) is completed and started from Lettings, where its agreement lives.
  if (t.lettings && !ctx.lettingsActivation) throw bad('This tenancy is being prepared in Lettings. Continue it from the Lettings page.');
  // A tenancy held for tenant verification starts only from the verification page, once the initial rent is recorded.
  if (ctx.verificationOn && t.verify?.required && t.verify.stage && t.verify.stage !== 'setup' && !ctx.verificationActivation) throw bad('This tenancy is waiting for tenant verification. Continue it from the Verification page.');
  const s = Number(body.step), d = body.data || {};
  if (!(s >= 0 && s <= 6) || s > (t.setupStep || 0)) throw bad('Complete the earlier steps first.');
  if (s === 0) {
    t.scope = { eng: !!d.eng, type: !!d.type, single: !!d.single, monthly: !!d.monthly, auth: !!d.auth };
    if (!t.scope.auth) throw bad('You must be the landlord or authorised to act for them.');
    if (!t.scope.eng || !t.scope.type || !t.scope.single || !t.scope.monthly) {
      t.status = 'referred';
      ctx.audit('Tenancy outside first-release scope. Referred for specialist handling. No legal calculations.');
      return { referred: true };
    }
  }
  if (s === 1) {
    // A tenant always joins a property the landlord has already added; setup never creates one.
    const pid = str(d.propertyId, 40);
    if (!pid || pid === 'new') throw bad('Choose the property this tenant is joining. Add the property first if it is not listed.');
    const r = ctx.db.get('SELECT * FROM properties WHERE id = ? AND org_id = ?', pid, t.orgId);
    if (!r) throw bad('Choose one of your properties.');
    const p = { ...JSON.parse(r.doc), id: r.id };
    const unit = str(d.unit, 60);
    if (multiUnit(p.kind) && !unit) throw bad('Enter the flat or room within the property, for example "Flat 2".');
    const dup = ctx.db.all(`SELECT doc FROM tenancies WHERE org_id = ? AND status = 'active' AND id <> ?`, t.orgId, t.id)
      .map(r => JSON.parse(r.doc)).some(x => x.propertyId === p.id && String(x.unit || '').toLowerCase() === unit.toLowerCase());
    if (dup) throw bad(unit ? `There is already an active tenancy for ${unit} at this property.` : 'There is already an active tenancy at this property.');
    Object.assign(t, { propertyId: p.id, unit, address: homeAddress(unit, p.address), postcode: p.postcode, authority: p.authority, licensing: p.licensing });
  }
  if (s === 2) {
    const name = need(d.name, 'Enter the tenant name and start date.', 120), start = date(d.start, 'Enter the tenant name and start date.');
    const email = str(d.email, 200);
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Enter a valid tenant email, or leave it blank.');
    Object.assign(t.tenant, { name, email, phone: str(d.phone, 40) });
    t.start = start; t.termsGiven = !!d.termsGiven;
  }
  if (s === 3) {
    const rent = money(d.rent, 'Enter the monthly rent.');
    const first = date(d.firstDue, 'Enter the first rent due date.');
    if (first < t.start) throw bad('The first due date must be on or after the start date.');
    const ref = str(d.ref, 40) || t.ref || refFor(t.tenant?.name);
    const deposit = money(d.deposit, 'Enter a valid deposit amount.', { min: 0, optional: true });
    // Tenant Fees Act 2019: 5 weeks' rent, or 6 where the annual rent is £50,000 or more.
    const cap = Math.floor(rent * 12 / 52 * (rent * 12 >= 5000000 ? 6 : 5));
    if (deposit > cap) throw bad(`The deposit is above the ${rent * 12 >= 5000000 ? 6 : 5}-week cap of ${gbp(cap)}.`);
    const oa = money(d.openingAmount, 'Enter a valid opening arrears amount.', { min: 0, optional: true });
    if (oa > 0 && !str(d.openingSource)) throw bad('Say where the opening arrears figure comes from.');
    const dueDay = Number(first.slice(8, 10));
    const shortMonth = oneOf(d.shortMonth || 'last', ['last', 'next'], 'Choose how short months are handled.');
    if (dueDay > 28 && !d.shortMonth) throw bad('Choose when rent is due in shorter months.');
    Object.assign(t, { rent, firstDue: first, dueDay, ref, deposit, shortMonth, opening: oa > 0 ? { amt: oa, prov: str(d.openingSource, 200) } : null });
  }
  if (s === 4) {
    for (const [k] of EVID) {
      const e = d[k] || {}, prev = t.evidence[k] || { owner: ctx.actor, history: [] };
      const applies = k === 'licence' ? e.applies === true || e.applies === '1' : true;
      const delivered = optDate(e.delivered, 'Enter valid evidence dates.'), review = optDate(e.review, 'Enter valid evidence dates.');
      if (delivered && delivered > T0()) throw bad('A delivery date cannot be in the future.');
      t.evidence[k] = { ...prev, applies, basis: applies ? '' : 'No licensing scheme applies (recorded at setup).', ref: str(e.ref, 80), delivered, review, verifier: str(e.verifier, 120), owner: prev.owner || ctx.actor };
    }
  }
  if (s === 5) {
    Object.assign(t.tenant, {
      channel: oneOf(d.channel, ['email', 'text', 'post'], 'Choose a contact channel.'),
      format: oneOf(d.format, ['standard', 'large print', 'easy read', 'translated'], 'Choose a format.'),
      safe: str(d.safe, 1000),
    });
    if (t.tenant.channel === 'email' && !t.tenant.email) throw bad('Add the tenant email on the Agreement step, or choose another channel.');
    if (t.tenant.channel === 'text' && !t.tenant.phone) throw bad('Add the tenant mobile on the Agreement step, or choose another channel.');
    t.sendInvite = !!d.sendInvite && !!ctx.user.verified;
    // "Verify this tenant before letting" (release area 'verification'): only for a tenancy that hasn't started.
    if (ctx.verificationOn) {
      if (d.verifyTenant) {
        if (!(t.start > T0())) throw bad('Verification is only for a tenancy that has not started yet. Change the start date on the Agreement step, or untick it.');
        // "Ask the tenant to verify their identity with Stripe" (on by default; only where Stripe Identity runs, test
        // mode). The landlord's request, not the tenant's consent: the tenant consents, or not, on their own screen.
        t.verify = { required: true, stage: 'setup', ...(ctx.identityOn ? { stripeIdentity: d.stripeIdentity !== false && d.stripeIdentity !== 'false' } : {}) };
      } else t.verify = null;
    }
  }
  if (s === 6) {
    if (!d.confirm) throw bad('Tick the box to confirm the summary.');
    if (!t.rent || !t.firstDue || !t.address) throw bad('Some steps are incomplete.');
    // Held for tenant verification: the tenant is invited now; the tenancy starts once the landlord approves, records
    // the signed agreement and records the initial rent (src/server/verification.js).
    if (!ctx.verificationOn) t.verify = null;
    if (t.verify?.required && !ctx.verificationActivation) {
      if (!(t.start > T0())) throw bad('Verification is only for a tenancy that has not started yet. Change the start date, or untick verification on the Invitation step.');
      t.verify = { required: true, stage: 'awaiting_tenant', since: now(), ...(t.verify.stripeIdentity ? { stripeIdentity: true } : {}) };
      t.rev++;
      ctx.audit('Setup confirmed. The tenancy waits for tenant verification before it starts; no rent is charged until then.');
      let invite = null;
      if (t.sendInvite && ctx.user.verified) invite = issueInvite(t, ctx);
      return { held: true, invite };
    }
    const active = ctx.db.get(`SELECT COUNT(*) AS n FROM tenancies WHERE org_id = ? AND status = 'active'`, t.orgId).n;
    const lim = tenancyLimit(ctx.plan);
    if (lim && active >= lim) throw bad(`The free trial covers up to ${lim} active tenancies. Choose Basic or Premium in Settings to add more.`);
    // Charge on activation (Founder, 31 Dec 2026): on a paid plan the tenancy starts only with a paid seat
    // (billing.requireSeat). Verification and Lettings start tenancies from the tenant's own payment, so they are left
    // to the quantity sync (docs/billing-seats.md).
    if (ctx.seatGate && !ctx.verificationActivation && !ctx.lettingsActivation) ctx.seatGate(t);
    t.status = 'active'; t.lastRecon = null; t.rev++;
    if (t.opening) ctx.repo.addEntry(t, { type: 'opening', p: t.opening.amt, d: t.start, ref: 'Opening balance', src: t.opening.prov }, ctx.actor);
    ctx.audit('Tenancy confirmed and activated. Monthly charges scheduled from ' + fD(t.firstDue) + '.');
    ctx.repo.sync(t);
    let invite = null;
    // Not again for a tenant who already joined, or whose set-up invitation (website /start) is still valid.
    const setupInvite = t.invite?.fromSetup && t.invite.expires > now();
    if (t.sendInvite && ctx.user.verified && !t.tenantUser && !setupInvite) invite = issueInvite(t, ctx);
    return { activated: true, invite };
  }
  t.setupStep = Math.max(t.setupStep || 0, s + 1);
  return { step: s + 1 };
}

/* ---------------- ledger ---------------- */
// Receipts are never entered by hand: rent is paid in RentWatch and the payment provider confirms it (payments.js).
// Universal Credit paid by the DWP (a managed payment or an arrears deduction) goes into the bank account connected
// to RentWatch, so the provider reports it too, with the DWP's reference (payments.js, receiveDwp).
export const DWP_KINDS = { managed: 'DWP managed payment', deduction: 'DWP arrears deduction' };
export function reverseEntry(t, body, ctx) {
  const e = t.entries.find(x => x.id === body.entryId);
  if (!e || !['charge', 'opening'].includes(e.type)) throw bad(e?.type === 'receipt' ? 'Payments are confirmed by the payment provider and can only be reversed by it.' : 'That entry cannot be corrected.');
  if (t.entries.some(x => x.rev === e.id)) throw conflict('That entry has already been corrected.');
  if (/^pay:/.test(e.sourceEvent || '')) throw conflict('This payment was confirmed by the payment provider. Only the provider can reverse it, for example if the tenant\'s bank disputes it.');
  const why = need(body.reason, 'Give a reason.', 300);
  ctx.repo.addEntry(t, { type: 'reversal', p: -e.p, d: T0(), rev: e.id, src: 'Correction', ref: '', note: why }, ctx.actor);
  t.rev++;
  ctx.audit(`Entry of ${fD(e.d)} for ${gbp(Math.abs(e.p))} corrected: ${why}.`, 'shared');
  ctx.repo.sync(t);
}

/* ---------------- paused contact ---------------- */
// Breathing Space (or other debt protection) or unsafe contact: no message goes to the tenant and no possession
// step can be taken. Queued messages are cancelled at once. Only the landlord resumes contact, with a reason.
export function pauseContact(t, { reason, note, by }, ctx) {
  const r = oneOf(reason, PAUSE_REASONS.map(x => x[0]), 'Choose why contact is paused.');
  const n = str(note, 1000);
  if (t.pause) { Object.assign(t.pause, { reason: r, note: n || t.pause.note }); ctx.audit(`Contact pause updated: ${pauseLabel(r)}.`); return; }
  t.pause = { reason: r, note: n, since: now(), by: by || ctx.actor };
  const q = ctx.outbox.cancelQueued(t, 'Contact paused: ' + pauseLabel(r));
  ctx.audit(`Contact paused: ${pauseLabel(r)}.` + (q ? ` ${q} queued message${q > 1 ? 's' : ''} cancelled.` : '') + (t.legal.filing ? ' URGENT: court matter in progress.' : ''));
}
export function resumeContact(t, body, ctx) {
  if (!t.pause) throw bad('Contact is not paused.');
  const why = need(body.reason, 'Say why contact can resume (for example, the Breathing Space has ended).', 500);
  (t.pauses = t.pauses || []).push({ ...t.pause, ended: now(), endReason: why, endedBy: ctx.actor });
  t.pause = null;
  ctx.audit(`Contact resumed: ${why}`);
}

/* ---------------- recovery ---------------- */
export function confirmShortfall(t, body, ctx) {
  requireActive(t);
  if (t.rec.state !== 'unmatched') throw conflict('There is no unconfirmed shortfall.');
  if (t.pause) throw bad('Contact with the tenant is paused.');
  if (bal(t) <= 0) throw bad('Nothing is owed.');
  t.rec.state = 'confirmed';
  ctx.audit(`Owner confirmed a shortfall of ${gbp(bal(t))}.`);
}
export function queueMessage(t, body, ctx) {
  const blocks = sendBlocks(t);
  if (blocks.length) throw bad('Cannot send now: ' + blocks.join(' '));
  const n = t.rec.msgs.length;
  const job = ctx.outbox.enqueue({ orgId: t.orgId, tid: t.id, kind: 'supportive', channel: t.tenant.channel, recipient: t.tenant.email || t.tenant.phone || 'post',
    subject: 'Your rent account', body: supportiveMessage(t), dedupe: `supportive:${t.id}:${n}` });
  t.rec.msgs.push({ t: now(), status: 'queued', job });
  t.rec.allowRepeat = false;
  ctx.audit('Supportive message queued by ' + t.tenant.channel + '. Checks run again immediately before dispatch.');
  return { job };
}
export function allowRepeat(t, body, ctx) {
  const why = need(body.reason, 'Give a reason.', 300);
  t.rec.allowRepeat = true;
  ctx.audit('Review allowed one further message: ' + why);
}
export function messageStatus(t, body, ctx) {
  const s = oneOf(body.status, ['delivered', 'failed', 'replied'], 'Choose a status.');
  if (!t.rec.msgs.some(m => m.status === 'sent')) throw bad('No message has been sent.');
  t.rec.msgs.push({ t: now(), status: s });
  ctx.audit(s === 'failed' ? 'Message delivery failed. Task created to check contact details.' : 'Message ' + s + '.');
}

/* ---------------- plans ---------------- */
// If the landlord's insurer must approve a repayment plan, the landlord can't propose or agree one until
// that approval is recorded. A tenant can still suggest a plan.
function insurerPlanGate(t, ctx) {
  if (ctx.side !== 'owner') return;
  const v = insuranceView(t);
  if (v.policy?.planApproval && v.state !== 'before_cover' && !v.claim?.approvals?.plan)
    throw conflict(`${v.policy.provider} must approve a repayment plan in writing first. Record their approval on the Insurance tab, then try again.`);
}
export function proposePlan(t, body, ctx) {
  requireActive(t);
  insurerPlanGate(t, ctx);
  const side = ctx.side, cur = curPlan(t);
  const expected = body.expectedVersion == null || body.expectedVersion === '' ? null : Number(body.expectedVersion);
  if ((cur ? cur.v : null) !== expected) throw conflict('The proposal has changed. Review the current version first.');
  if (cur?.status === 'accepted' && t.rec.state !== 'review') throw conflict('A plan is already agreed. Open a review to change it.');
  if (bal(t) <= 0) throw bad('Nothing is owed, so no plan is needed.');
  const extra = money(body.extra, 'Enter a positive amount.');
  const first = date(body.first, 'Enter the first instalment date.'), review = date(body.review, 'Enter a review date.');
  if (first < T0()) throw bad('The first date cannot be in the past.');
  if (review < first) throw bad('The review date must be on or after the first instalment.');
  for (const p of t.plans) if (p.status === 'proposed') p.status = 'superseded';
  const v = t.plans.length + 1;
  t.plans.push({ id: uid(), v, by: side, extra, first, review, status: 'proposed', t: now() });
  t.rec.state = 'negotiating';
  ctx.audit(`${side === 'owner' ? 'Landlord' : 'Tenant'} proposed version ${v}: ${gbp(extra)} a month extra from ${fD(first)}.`, 'shared');
  return { version: v };
}
// Only the counterparty can accept, and only the current version. The schedule is fixed once, at acceptance.
export function acceptPlan(t, body, ctx) {
  insurerPlanGate(t, ctx);
  const p = curPlan(t), v = Number(body.version);
  if (!p || p.v !== v || p.status !== 'proposed') throw conflict('This proposal has changed. Please review the current version.');
  if (p.by === ctx.side) throw new HttpError(403, 'Only the other party can accept.');
  const prev = t.plans.find(x => x.status === 'accepted');
  if (prev) prev.status = 'superseded';
  p.status = 'accepted'; p.acceptedAt = T0(); p.baseline = Math.max(0, bal(t)); p.acceptedBy = ctx.user.id;
  t.rec.state = 'agreed';
  ctx.audit(`Version ${p.v} accepted by the ${ctx.side === 'owner' ? 'landlord' : 'tenant'}. Both parties have a copy.`, 'shared');
}
export function withdrawPlan(t, body, ctx) {
  const p = curPlan(t);
  if (!p || p.status !== 'proposed' || p.v !== Number(body.version)) throw conflict('This proposal has changed.');
  if (p.by !== ctx.side) throw new HttpError(403, 'Only the party who proposed it can withdraw it.');
  p.status = 'withdrawn'; t.rec.state = 'contacted';
  ctx.audit(`Proposal version ${p.v} withdrawn.`, 'shared');
}
export function reviewPlan(t, body, ctx) {
  const p = curPlan(t);
  if (!p || p.status !== 'accepted') throw bad('There is no agreed plan.');
  if (!planProgress(t, p).behind && !body.force) throw bad('The plan is on track.');
  t.rec.state = 'review';
  ctx.audit('Instalment behind. Review opened; revised terms to be offered.', 'shared');
}

/* ---------------- Universal Credit ---------------- */
// Each request to the DWP (managed payment, arrears deduction or both) is kept with its decision, so there is a
// record of what was asked, when, and what the DWP said. The tenancy's summary fields follow the latest request.
const UC_TYPES = ['managed', 'deduction', 'both'], UC_DECISIONS = ['pending', 'approved', 'declined', 'further'];
export function ucRequests(t) {
  const u = t.uc || (t.uc = {});
  if (!u.requests) u.requests = u.submitted || (u.decision && u.decision !== 'none')
    ? [{ id: uid(), type: u.type || 'managed', submitted: u.submitted || '', ref: u.ref || '', further: u.further || '', decision: u.decision === 'none' || !u.decision ? 'pending' : u.decision, decided: '', expected: u.expected || 0, t: now(), by: '', history: [] }]
    : [];
  return u.requests;
}
function ucLatest(u) {
  const r = u.requests.slice().sort((a, b) => (a.submitted < b.submitted ? 1 : a.submitted > b.submitted ? -1 : b.t - a.t))[0];
  if (r) Object.assign(u, { type: r.type, submitted: r.submitted, ref: r.ref, further: r.further, decision: r.decision === 'further' ? 'pending' : r.decision, expected: r.decision === 'approved' ? r.expected : 0 });
  else Object.assign(u, { decision: 'none', submitted: '', ref: '', further: '', expected: 0 });
}
function ucDecision(r, body) {
  const decision = oneOf(body.decision || 'pending', UC_DECISIONS, 'Choose a decision.');
  const decided = decision === 'pending' ? '' : optDate(body.decided, 'Enter a valid decision date.');
  if (decision !== 'pending' && !decided) throw bad('Enter the date of the decision.');
  if (decided && decided > T0()) throw bad('The decision date cannot be in the future.');
  if (decided && r.submitted && decided < r.submitted) throw bad('The decision cannot be before the request was submitted.');
  const expected = decision === 'approved' ? money(body.expected, 'Enter a valid monthly amount.', { min: 0, optional: true }) || 0 : 0;
  return { decision, decided, expected, further: decision === 'further' ? need(body.further, 'Say what evidence the DWP asked for.', 300) : '' };
}
// The tenant says whether they get Universal Credit and whether the landlord may see it and make requests.
// The landlord is told when access is given or taken away.
export function tenantSetUC(t, body, ctx) {
  const has = body.has === true || body.has === '1', shared = has && (body.shared === true || body.shared === '1');
  const was = ucAccess(t);
  t.uc = { ...(t.uc || {}), has, shared, relevant: undefined };
  if (has && !t.uc.type) Object.assign(t.uc, { type: 'managed', decision: t.uc.decision || 'none' });
  const now2 = ucAccess(t);
  if (was === now2) return { access: now2 };
  if (now2 === 'shared') { t.uc.sharedAt = now(); ctx.audit(`${t.tenant.name} gave you access to their Universal Credit, so you can ask the DWP to pay housing costs to you.`, 'shared'); }
  else if (was === 'shared') ctx.audit(`${t.tenant.name} took away your access to their Universal Credit.`, 'shared');
  else ctx.audit(now2 === 'private' ? `${t.tenant.name} gets Universal Credit but hasn't given you access to it.` : `${t.tenant.name} says they don't get Universal Credit.`, 'shared');
  if (now2 === 'shared' || was === 'shared') notifyOwner(ctx.db, ctx.outbox, t.orgId, 'shortfall', { tid: t.id, subject: now2 === 'shared' ? `${t.tenant.name} gave you access to their Universal Credit` : `${t.tenant.name} took away access to their Universal Credit`, body: now2 === 'shared' ? `You can now see their Universal Credit on the Recovery tab for ${t.address} and record requests to the DWP. ${t.tenant.name} is told about each request.` : `You can no longer see their Universal Credit or record requests for ${t.address}.`, dedupe: `ucaccess:${t.id}:${now()}` });
  return { access: now2 };
}
// Each request and decision is shared with the tenant: in their notifications, and by email unless contact is restricted.
function tellTenantUC(t, ctx, title, body) {
  (t.notices = t.notices || []).push({ id: uid(), kind: 'uc', title, body, t: now(), read: false });
  if (t.tenant.email && !contactRestricted(t)) ctx.outbox?.enqueue({ orgId: t.orgId, tid: t.id, kind: 'notice', channel: 'email', recipient: t.tenant.email, subject: title, body, dedupe: `uc:${t.id}:${now()}:${title}` });
}
const ucNeedsAccess = t => { if (ucAccess(t) !== 'shared') throw new HttpError(403, ucAccess(t) === 'private' ? "You do not have access to the tenant's Universal Credit." : 'The tenant does not have Universal Credit.'); };
export function addUCRequest(t, body, ctx) {
  ucNeedsAccess(t);
  const list = ucRequests(t);
  const submitted = optDate(body.submitted, 'Enter a valid submission date.');
  if (!submitted) throw bad('Enter the date the request was submitted.');
  if (submitted > T0()) throw bad('The submission date cannot be in the future.');
  const r = { id: uid(), type: oneOf(body.type, UC_TYPES, 'Choose a request type.'), submitted, ref: str(body.ref, 80), t: now(), by: ctx.actor, history: [] };
  Object.assign(r, ucDecision(r, body));
  if (r.decision !== 'pending') r.history.push({ decision: r.decision, decided: r.decided, further: r.further, at: now(), by: ctx.actor });
  list.push(r); ucLatest(t.uc);
  tellTenantUC(t, ctx, 'Your landlord made a Universal Credit request', `Your landlord has asked the DWP for ${r.type === 'both' ? 'a managed payment of your housing costs and a deduction for arrears' : r.type === 'deduction' ? 'a deduction from your Universal Credit towards rent arrears' : 'your housing costs to be paid to them directly (a managed payment)'}, submitted ${fD(submitted)}${r.ref ? `, DWP reference ${r.ref}` : ''}. Status: ${UC_DECISION_LABEL[r.decision].toLowerCase()}. You can see it in RentWatch, and take away your landlord's access to your Universal Credit at any time.`);
  if (r.decision === 'declined') t.rec.state = 'review';
  ctx.audit(`Universal Credit request recorded (${r.type === 'both' ? 'managed payment and deduction' : r.type === 'deduction' ? 'arrears deduction' : 'managed payment'}, submitted ${fD(submitted)}${r.ref ? ', ref ' + r.ref : ''}): ${UC_DECISION_LABEL[r.decision].toLowerCase()}.`);
  return { request: r.id };
}
export function decideUCRequest(t, body, ctx) {
  ucNeedsAccess(t);
  const r = ucRequests(t).find(x => x.id === body.requestId);
  if (!r) throw bad('That request was not found.');
  const d = ucDecision(r, body);
  if (body.ref !== undefined) r.ref = str(body.ref, 80);
  Object.assign(r, d);
  r.history = r.history || [];
  r.history.push({ decision: d.decision, decided: d.decided, further: d.further, at: now(), by: ctx.actor });
  ucLatest(t.uc);
  if (d.decision === 'declined') t.rec.state = 'review';
  tellTenantUC(t, ctx, `Universal Credit request: ${UC_DECISION_LABEL[d.decision].toLowerCase()}`, `Your landlord has updated the Universal Credit request of ${fD(r.submitted)}: ${UC_DECISION_LABEL[d.decision].toLowerCase()}${d.decided ? ` on ${fD(d.decided)}` : ''}${d.expected ? `, ${gbp(d.expected)} a month to be paid to your landlord` : ''}${d.decision === 'further' ? `. The DWP asked for: ${d.further}` : ''}.`);
  ctx.audit(`Universal Credit request of ${fD(r.submitted)} updated: ${UC_DECISION_LABEL[d.decision].toLowerCase()}${d.decided ? ' on ' + fD(d.decided) : ''}${d.expected ? `, ${gbp(d.expected)} a month` : ''}.`);
}

/* ---------------- evidence ---------------- */
export function updateEvidence(t, body, ctx) {
  const k = oneOf(body.key, EVID_KEYS, 'Unknown evidence item.'), l = EVID.find(x => x[0] === k)[1];
  const e = t.evidence[k] || { owner: ctx.actor, history: [] };
  const applies = body.applies === true || body.applies === '1';
  if (!applies && !str(body.basis)) throw bad('Explain why it does not apply.');
  const delivered = optDate(body.delivered, 'Enter a valid delivery date.'), review = optDate(body.review, 'Enter a valid review date.');
  if (applies && delivered > T0()) throw bad('The delivery date cannot be in the future.');
  if (e.ref && (e.ref !== str(body.ref) || e.review !== review)) (e.history = e.history || []).push({ ref: e.ref, review: e.review, delivered: e.delivered, verifier: e.verifier, t: now() });
  const before = JSON.stringify([e.applies, e.ref, e.delivered, e.review]);
  Object.assign(e, { applies, basis: applies ? '' : str(body.basis, 300), ref: str(body.ref, 80), delivered, review, verifier: str(body.verifier, 120), owner: str(body.owner, 120) || ctx.actor });
  t.evidence[k] = e;
  ctx.audit(`Evidence updated: ${l} (${evStatus(t, k)}).`);
  // The tenant is told whenever the details of one of their documents change: in RentWatch always, by email
  // unless contact is paused or restricted.
  if (t.status === 'active' && before !== JSON.stringify([e.applies, e.ref, e.delivered, e.review])) {
    const title = `${l}: details updated`;
    const body2 = applies
      ? `Your landlord has updated the ${l.toLowerCase()}${e.ref ? `, reference ${e.ref}` : ''}${delivered ? `, given ${fD(delivered)}` : ''}${review ? `, next due ${fD(review)}` : ''}. You can see your documents in RentWatch. Tell your landlord if anything is wrong.`
      : `Your landlord has recorded that the ${l.toLowerCase()} does not apply to your home: ${e.basis}. Tell your landlord if you think it does.`;
    (t.notices = t.notices || []).push({ id: uid(), kind: 'document', title, body: body2, t: now(), read: false });
    if (t.tenant.email && !contactRestricted(t)) ctx.outbox?.enqueue({ orgId: t.orgId, tid: t.id, kind: 'document', channel: 'email', recipient: t.tenant.email, subject: title, body: body2, dedupe: `evid:${t.id}:${k}:${now()}` });
    ctx.audit(`Tenant notified: ${title}.`, 'shared');
  }
}

/* ---------------- legal review ---------------- */
export function setReviewer(t, body, ctx) {
  const name = need(body.name, 'Enter a name.', 120), role = need(body.role, 'Enter a role.', 120);
  // Legal expenses cover usually has to approve a solicitor before costs are incurred.
  const v = insuranceView(t);
  if (v.legalPolicy?.legalApproval && !v.claim?.approvals?.legal && body.withoutCover !== true && body.withoutCover !== '1')
    throw conflict(`Your legal expenses cover with ${v.legalPolicy.provider} needs their approval before you instruct a solicitor. Record the approval on the Insurance tab, or choose to go ahead without cover.`);
  if (v.legalPolicy?.legalApproval && !v.claim?.approvals?.legal) ctx.audit(`Solicitor instructed without recorded approval from ${v.legalPolicy.provider}; legal costs may not be covered.`);
  t.legal.reviewer = { name, role, assigned: now(), accessUntil: now() + 90 * 864e5 };
  ctx.audit(`Reviewer assigned: ${name}, ${role}.`);
}
export function setExclusion(t, body, ctx) {
  const a = money(body.amount, 'Enter a valid amount.', { min: 0, optional: true });
  if (a > 0 && !str(body.evidence)) throw bad('Add the evidence.');
  t.legal.excl = a > 0 ? { amt: a, ev: str(body.evidence, 200) } : null;
  t.rev++;
  ctx.audit(`Benefit-delay exclusion recorded: ${gbp(a)}.`);
}
export function setBenefitUnknown(t, body, ctx) {
  t.legal.benefitUnknown = !!body.unknown;
  t.rev++;
  ctx.audit(body.unknown ? 'Benefit or allocation status marked unknown: manual review.' : 'Benefit and allocation status confirmed.');
}
// Drafts bind to the ledger revision. Creating a draft is never service or filing.
export function createDraft(t, body, ctx) {
  const k = oneOf(body.kind, ['notice', 'claim'], 'Unknown draft.');
  if (k === 'notice' && (legalBlocks(t).length || t.legal.service)) throw bad('The case is not cleared for a notice worksheet.');
  if (k === 'claim' && !canFile(t) && !t.legal.filing) throw bad('The case is not ready for a claim pack.');
  const v = t.legal.drafts.filter(d => d.kind === k).length + 1;
  t.legal.drafts.push({ kind: k, v, rev: t.rev, t: now() });
  ctx.audit(`${k === 'notice' ? 'Notice worksheet' : 'Claim pack'} version ${v} created (draft, not served or filed).`);
  return { version: v };
}
export function approveDraft(t, body, ctx) {
  const d = curDraft(t, 'notice');
  if (!d || d.v !== Number(body.version)) throw conflict('That version is no longer current.');
  if (d.rev !== t.rev) throw conflict('The account changed after this version was created. Create a new version.');
  if (!t.legal.reviewer) throw bad('Assign a qualified reviewer first.');
  if (legalBlocks(t).length) throw bad('The case is no longer cleared.');
  d.approved = { by: t.legal.reviewer.name, t: now(), rev: t.rev };
  ctx.audit(`Notice worksheet version ${d.v} approved by ${t.legal.reviewer.name}.`);
}

/* ---------------- external legal milestones ---------------- */
// Each event names the stage the user saw. If the case moved on meanwhile, the event is refused.
export function legalEvent(t, body, ctx) {
  const L = t.legal, E = (L.enf = L.enf || { route: 'county' }), type = body.type;
  if (body.prior !== undefined && body.prior !== legalStage(t)) throw conflict('The case has moved on. Review the current stage first.');
  const ev = (msg = 'Add the evidence reference.') => need(body.evidence, msg, 200);
  const past = (field, msg) => { const d = date(body[field], msg); if (d > T0()) throw bad(msg.replace('Enter', 'The') + ' cannot be in the future.'); return d; };
  switch (type) {
    case 'service': {
      if (!approvedNow(t, 'notice')) throw bad('A reviewer must approve the current notice worksheet first.');
      if (L.service) throw conflict('Service is already recorded.');
      if (t.pause) throw bad(`Contact is paused (${pauseLabel(t.pause.reason)}): no possession step can be taken.`);
      const d = past('date', 'Enter the service date');
      L.service = { d, method: oneOf(body.method, ['hand delivery', 'first class post', 'email (agreed in writing)'], 'Choose a method.'), recipient: need(body.recipient, 'Who was it served on?', 120), ev: ev('Service needs evidence.') };
      ctx.audit(`Notice served ${fD(d)} by ${L.service.method}. Four-week period ends ${fD(addDays(d, 28))}.`, 'shared');
      break;
    }
    case 'filing': {
      if (!canFile(t)) throw bad(L.service && expiry(t) > T0() ? `Too early: the notice period ends ${fD(expiry(t))}.` : 'The claim cannot be filed now.');
      const cd = curDraft(t, 'claim');
      if (!cd || cd.rev !== t.rev) throw bad('Build the claim pack on the current account first.');
      L.filing = { court: need(body.court, 'Name the court.', 120), ref: need(body.ref, 'Add the court reference.', 60), d: past('date', 'Enter the issue date'), route: oneOf(body.route, ['PCOL', 'N5/N119'], 'Choose a route.'), hc: !!body.hc };
      ctx.audit(`Possession claim issued at ${L.filing.court}, ref ${L.filing.ref}.`, 'shared');
      break;
    }
    case 'hearing': {
      if (!L.filing || L.outcome) throw bad('There is no open claim.');
      L.hearing = { ...(L.hearing || {}), d: date(body.date, 'Pick a date.') };
      ctx.audit('Hearing listed for ' + fD(L.hearing.d) + '.', 'shared');
      break;
    }
    case 'retest': {
      if (!L.filing || L.outcome) throw bad('There is no open claim.');
      const g = g8(t);
      L.hearing = { ...(L.hearing || {}), recheck: { t: now(), q: g.q, ok: g.ok, rev: t.rev } };
      ctx.audit(`Arrears retested before hearing: ${gbp(g.q)} qualifying, ${g.ok ? 'threshold met' : 'below threshold'}.`);
      break;
    }
    case 'outcome': {
      if (!L.filing || L.outcome) throw bad('There is no open claim.');
      const ty = oneOf(body.outcome, ['outright', 'suspended', 'adjourned', 'dismissed', 'withdrawn'], 'Choose an outcome.');
      const d = past('date', 'Enter the outcome date');
      if (ty === 'adjourned') { L.hearing = { d: '' }; ctx.audit('Hearing adjourned. Task: set a new hearing date and follow directions. ' + str(body.terms, 300), 'shared'); break; }
      const leaveBy = ty === 'outright' ? date(body.leaveBy, 'Enter the date the tenant must leave by.') : '';
      L.outcome = { type: ty, d, leaveBy, terms: str(body.terms, 500) };
      ctx.audit(`Court outcome: ${ty}${ty === 'outright' ? ', leave by ' + fD(leaveBy) : ''}.`, 'shared');
      break;
    }
    case 'breach': {
      if (L.outcome?.type !== 'suspended' || L.outcome.breachConfirmed) throw bad('There is no suspended order to breach.');
      L.outcome.breachConfirmed = { ev: ev('Add breach details and evidence.'), by: need(body.reviewer, 'Name the reviewer confirming the fresh review.', 120), t: now() };
      ctx.audit('Breach of suspended order confirmed after fresh review by ' + L.outcome.breachConfirmed.by + '.');
      break;
    }
    case 'close-claim': {
      if (!L.outcome || !['dismissed', 'withdrawn'].includes(L.outcome.type)) throw bad('Only a dismissed or withdrawn claim can be closed.');
      ctx.audit('Claim closed. A new review is needed for any further action.');
      t.legal = { drafts: [], reviewer: L.reviewer, excl: null, benefitUnknown: false, history: [...(L.history || []), { ...L, closed: now() }] };
      break;
    }
    case 'route': {
      if (!enfLive(t)) throw bad('Enforcement is not available.');
      if (enfSteps(E.route).some(([k]) => E[k])) throw conflict('Steps on the current route are already recorded.');
      E.route = oneOf(body.route, ['high', 'county'], 'Choose a route.');
      break;
    }
    case 'check': {
      if (!enfLive(t)) throw bad('Enforcement is not available.');
      const k = oneOf(body.key, ['ck_enf', 'ck_occ', 'ck_nostay'], 'Unknown check.');
      E[k] = !!body.value;
      ctx.audit(`Enforcement check ${body.value ? 'confirmed' : 'unticked'}: ${k.replace('ck_', '')}.`);
      break;
    }
    case 'step': {
      // Authority steps run in order: a writ cannot be recorded without transfer and permission, for example.
      if (!enfLive(t)) throw bad('Enforcement is not available.');
      if (!enfChecksOK(E)) throw bad('Confirm the enforcement checks first.');
      const steps = enfSteps(E.route), i = steps.findIndex(([k]) => k === body.key);
      if (i < 0) throw bad('That step is not on the selected route.');
      if (E[body.key]) throw conflict('That step is already recorded.');
      const missing = steps.slice(0, i).filter(([k]) => !E[k]);
      if (missing.length) throw bad('Record the earlier steps first: ' + missing.map(m => m[1]).join('; ') + '.');
      E[body.key] = ev('Enter the reference.');
      ctx.audit(steps[i][1] + ': ' + E[body.key] + '.');
      break;
    }
    case 'appointment': {
      if (!enfLive(t) || !enfChecksOK(E)) throw bad('Enforcement is not available.');
      if (!enfSteps(E.route).every(([k]) => E[k])) throw bad('Record every authority step first.');
      if (E.appt) throw conflict('An appointment is already recorded.');
      Object.assign(E, { officer: need(body.officer, 'All fields are needed.', 160), appt: date(body.date, 'All fields are needed.'), apptNotice: ev('All fields are needed.') });
      ctx.audit(`Eviction appointment ${fD(E.appt)} with ${E.officer}.`, 'shared');
      break;
    }
    case 'confirm-possession': {
      if (!E.appt || E.stay || E.confirmed) throw bad('There is no live appointment.');
      if (!enfReady(t)) throw bad('Enforcement is not available.');
      if (!body.lastChecks) throw bad('Confirm the last-minute checks.');
      if (t.pause) throw bad(`Contact is paused (${pauseLabel(t.pause.reason)}): no possession step can be taken.`);
      E.confirmed = { d: past('date', 'Enter the possession date'), ev: ev("Add the officer's confirmation reference.") };
      ctx.audit(`Possession confirmed by ${E.officer} on ${fD(E.confirmed.d)}.`, 'shared');
      break;
    }
    case 'stay': {
      if (!enfReady(t) || E.confirmed) throw bad('There is nothing to stay.');
      E.stay = !!body.value;
      ctx.audit(E.stay ? 'Stay recorded. Enforcement frozen.' : 'Stay lifted.');
      break;
    }
    case 'surrender': {
      requireActive(t);
      if (L.surrender || E.confirmed) throw conflict('Possession is already recorded.');
      L.surrender = { d: past('date', 'Enter the date keys were returned'), ev: ev('Add evidence.') };
      ctx.audit('Voluntary surrender recorded.', 'shared');
      break;
    }
    case 'return': {
      requireActive(t);
      if (!(E.confirmed || L.surrender)) throw bad('Possession has not been confirmed.');
      t.ret = { d: past('date', 'Enter the possession date'), keys: str(body.keys, 200), inventory: str(body.inventory, 200), belongings: str(body.belongings, 200), meters: str(body.meters, 200) || 'not recorded', deposit: str(body.deposit, 200), forwarding: str(body.forwarding, 200) };
      t.status = 'returned';
      ctx.outbox.cancelQueued(t, 'Tenancy ended');
      ctx.audit('Return verified. Future charges stopped. Final statement issued. Tenant access limited.', 'shared');
      break;
    }
    case 'archive': {
      if (t.status !== 'returned') throw bad('Only a returned tenancy can be archived.');
      t.status = 'archived';
      ctx.audit('Tenancy archived. Records retained.');
      break;
    }
    default: throw bad('Unknown event.');
  }
}

/* ---------------- ending a tenancy ---------------- */
// Records how and when a tenancy will end; stops rent from the end date; tells the tenant at each step.
function tellTenantEnd(t, ctx, title, body) {
  (t.notices = t.notices || []).push({ id: uid(), kind: 'ending', title, body, t: now(), read: false });
  if (t.tenant.email && !contactRestricted(t)) ctx.outbox?.enqueue({ orgId: t.orgId, tid: t.id, kind: 'notice', channel: 'email', recipient: t.tenant.email, subject: title, body, dedupe: `end:${t.id}:${now()}:${title}` });
}
function scheduleEnding(t, body, ctx, by) {
  requireActive(t);
  if (endingNow(t)) throw conflict(`The tenancy is already due to end on ${fD(t.ending.end)}. Cancel that first to change it.`);
  const route = by === 'tenant' ? 'tenant' : oneOf(body.route, Object.keys(END_ROUTES), 'Choose how the tenancy is ending.');
  const notice = route === 'agreed' ? null : date(body.notice, route === 'tenant' ? 'Enter the date the notice was given.' : 'Enter the date the Form 3A notice was served.');
  if (notice && notice > T0()) throw bad('The notice date cannot be in the future.');
  const end = date(body.end, 'Enter the end date.');
  if (end <= T0() && route !== 'agreed') throw bad('The end date must be in the future.');
  const min = earliestEnd(t, route, notice);
  if (min && end < min) throw bad(route === 'tenant'
    ? `A tenant must give at least ${END_RULES.tenantMonths} months' notice, so the earliest end date is ${fD(min)}.`
    : `With this ground the earliest date is ${fD(min)}: at least ${END_RULES.landlordMonths} months after the Form 3A notice, and not in the first ${END_RULES.protectedMonths} months of the tenancy.`);
  const e = { route, notice, end, by: ctx.actor, t: now(), status: 'scheduled' };
  if (route === 'landlord') Object.assign(e, { ground: oneOf(body.ground, Object.keys(END_GROUNDS), 'Choose the ground.'), method: need(body.method, 'Say how the notice was served.', 120), ev: need(body.evidence, 'Add the proof of service.', 200) });
  if (route === 'agreed') e.ev = need(body.evidence, 'Add the written agreement (for example a signed surrender).', 200);
  if (route === 'tenant') e.ev = str(body.evidence, 200);
  t.ending = e;
  const how = route === 'tenant' ? `${t.tenant.name} gave notice on ${fD(notice)}` : route === 'agreed' ? 'Agreed with the tenant' : `${END_GROUNDS[e.ground]}; Form 3A served ${fD(notice)}`;
  ctx.audit(`Tenancy due to end on ${fD(end)}. ${how}. No rent falls due on or after that date.`, 'shared');
  tellTenantEnd(t, ctx, `Your tenancy ends on ${fD(end)}`, route === 'tenant'
    ? `Your landlord has recorded your notice. Your tenancy ends on ${fD(end)}. Rent is due until then. Your landlord will arrange the check-out inventory, and you'll get a final statement once the keys are back.`
    : route === 'agreed'
      ? `You and your landlord agreed that your tenancy ends on ${fD(end)}. Rent is due until then. Your landlord will arrange the check-out inventory, and you'll get a final statement once the keys are back.`
      : `Your landlord has served a notice that they need your home back (${END_GROUNDS[e.ground].toLowerCase()}), and has asked for it back on ${fD(end)}. You don't have to leave before then, and only a court can make you leave. Get free, independent advice: Shelter 0808 800 4444, Citizens Advice 0800 144 8848.`);
  return { end };
}
export const endTenancy = (t, body, ctx) => scheduleEnding(t, body, ctx, 'owner');
export const tenantGiveNotice = (t, body, ctx) => scheduleEnding(t, { ...body, notice: body.notice || T0() }, ctx, 'tenant');
export function cancelEnding(t, body, ctx) {
  const e = endingNow(t);
  if (!e) throw bad('The tenancy is not due to end.');
  const why = need(body.reason, 'Say why the ending is cancelled (for example, the tenant withdrew their notice and you agreed).', 300);
  Object.assign(e, { status: 'cancelled', cancelled: now(), cancelReason: why });
  ctx.audit(`Ending on ${fD(e.end)} cancelled: ${why}`, 'shared');
  tellTenantEnd(t, ctx, 'Your tenancy is no longer ending', `Your landlord has cancelled the end date of ${fD(e.end)}: ${why} Your tenancy carries on as before.`);
}
// The keys are back: the tenancy is returned, rent stops, the final statement is issued and the tenant is told.
export function completeEnding(t, body, ctx) {
  requireActive(t);
  const e = endingNow(t);
  if (!e) throw bad('Record how the tenancy is ending first.');
  const d = date(body.date, 'Enter the date the keys came back.');
  if (d > T0()) throw bad('The date cannot be in the future.');
  if (e.route === 'landlord' && d < e.end && !(body.early === true || body.early === '1')) throw bad(`The tenant doesn't have to leave before ${fD(e.end)}. Tick that they chose to leave early to record it.`);
  t.ret = { d, keys: need(body.keys, 'Record the keys returned.', 200), inventory: str(body.inventory, 200) || 'see check-out report', belongings: str(body.belongings, 200) || 'none left', meters: str(body.meters, 200) || 'not recorded', deposit: str(body.deposit, 200), forwarding: str(body.forwarding, 200) };
  Object.assign(e, { status: 'completed', completed: now() });
  t.status = 'returned';
  ctx.outbox.cancelQueued(t, 'Tenancy ended');
  ctx.audit(`Tenancy ended. Keys back ${fD(d)}. Future charges stopped. Final statement issued.`, 'shared');
  tellTenantEnd(t, ctx, 'Your tenancy has ended', `Your landlord has recorded the keys back on ${fD(d)}. Your final statement is in RentWatch. ${bal(t) > 0 ? `${gbp(bal(t))} is still owed.` : bal(t) < 0 ? `You are ${gbp(-bal(t))} in credit, which your landlord will return.` : 'Nothing is owed.'} Your deposit is returned through your deposit protection scheme.`);
}

/* ---------------- transfer tenancy agreement ----------------
   The tenant moves to another home of the same landlord. Once everything is agreed in writing, the landlord
   transfers: the current tenancy ends on the move date (no rent from that date) with a final statement, and a new
   tenancy starts on the same date for the new home, with the same tenant, their account login, Universal Credit
   access and any paused contact. The balance can move with them, and the protected deposit can be carried over. */
export function transferTenancy(aid, body, { db, repo, outbox, actor }) {
  const A = repo.load(aid);
  if (!A) throw bad('That tenancy was not found.');
  const loadedRev = A.rev;
  requireActive(A);
  if (endingNow(A)) throw conflict(`This tenancy is already due to end on ${fD(A.ending.end)}. Cancel that ending first, then transfer.`);
  // The new home: one of the landlord's properties, not the current home, and not already let.
  const pr = db.get('SELECT * FROM properties WHERE id = ? AND org_id = ?', str(body.propertyId, 40), A.orgId);
  if (!pr) throw bad('Choose the property the tenant is moving to.');
  const P = { ...JSON.parse(pr.doc), id: pr.id }, unit = str(body.unit, 60);
  if (multiUnit(P.kind) && !unit) throw bad('Enter the flat or room they are moving to, for example "Flat 2".');
  if (P.id === A.propertyId && unit.toLowerCase() === String(A.unit || '').toLowerCase()) throw bad('Choose a different home from the one they live in now.');
  const taken = db.all(`SELECT doc FROM tenancies WHERE org_id = ? AND status IN ('active','draft') AND id <> ?`, A.orgId, A.id)
    .map(r => JSON.parse(r.doc)).some(x => x.propertyId === P.id && String(x.unit || '').toLowerCase() === unit.toLowerCase());
  if (taken) throw bad(unit ? `${unit} at this property already has a tenancy.` : 'This property already has a tenancy.');
  // The move date: the day the tenant moves. Confirm on the day, or up to 14 days after.
  const move = date(body.moveDate, 'Enter the move date.');
  if (move > T0()) throw bad(`Confirm the transfer on the day of the move (${fD(move)}) or after it. Until then, nothing changes.`);
  if (move < addDays(T0(), -14)) throw bad('The move date must be within the last 14 days.');
  if (move <= A.start) throw bad('The move date must be after the current tenancy started.');
  // New terms.
  const rent = money(body.rent, 'Enter the monthly rent for the new home.');
  const firstDue = date(body.firstDue, 'Enter the first rent due date for the new home.');
  if (firstDue < move) throw bad('The first rent due date must be on or after the move date.');
  if (firstDue > addDays(move, 31)) throw bad('The first rent should fall due within a month of the move.');
  const ref = str(body.ref, 40) || A.ref || refFor(A.tenant?.name);
  const depositWay = oneOf(body.deposit, ['carry', 'separate'], 'Choose what happens to the deposit.');
  const deposit = depositWay === 'carry' ? A.deposit : money(body.depositAmount, 'Enter the deposit for the new home, or 0.', { min: 0, optional: true });
  const cap = Math.floor(rent * 12 / 52 * 5);
  if (deposit > cap) throw bad(`The deposit (${gbp(deposit)}) is above the 5-week cap of ${gbp(cap)} for the new rent.`);
  const balanceWay = oneOf(body.balance, ['carry', 'keep'], 'Choose what happens to the balance.');
  // Everything must be agreed in writing before the transfer.
  if (!(body.agreed === true || body.agreed === '1')) throw bad('Confirm the tenant has agreed to the move and the new terms in writing.');
  if (!(body.signed === true || body.signed === '1')) throw bad('Confirm the new tenancy agreement for the new home is signed.');
  if (deposit > 0 && !(body.protected === true || body.protected === '1')) throw bad('Confirm the deposit is protected for the new home (carried over or registered with the scheme).');
  const agreement = need(body.agreementRef, 'Say where the signed agreement is kept, for example "Signed 21 Dec, saved in Documents".', 200);
  const toAddress = homeAddress(unit, P.address);

  // 1. The current tenancy: rent up to the move date, then it ends.
  repo.sync(A);
  for (const e of A.entries.filter(x => x.type === 'charge' && x.d >= move && !A.entries.some(r => r.rev === x.id)))
    repo.addEntry(A, { type: 'reversal', p: -e.p, d: move, rev: e.id, ref: 'No rent after the move', src: 'Transfer: rent stops on the move date', sourceEvent: `transfer-stop:${e.id}` }, actor);
  const balance = bal(A), carry = balanceWay === 'carry' && balance !== 0;
  const B = newTenancyDoc({ orgId: A.orgId, actorName: actor, propertyId: P.id });
  if (carry) repo.addEntry(A, { type: 'reversal', p: -balance, d: move, ref: balance > 0 ? 'Arrears moved' : 'Credit moved', src: `Transfer: balance moved to ${toAddress}`, sourceEvent: `transfer-out:${A.id}` }, actor);
  A.ending = { route: 'transfer', end: move, by: actor, t: now(), status: 'completed', completed: now(), toTid: B.id, toAddress, ev: agreement };
  A.ret = { d: move, keys: str(body.keys, 200) || 'Tenant moved to another of your homes (transfer)', inventory: str(body.inventory, 200) || 'see check-out report, if one was done', belongings: 'moved with the tenant', meters: str(body.meters, 200) || 'not recorded', deposit: depositWay === 'carry' && A.deposit ? `carried over to ${toAddress}` : '', forwarding: toAddress };
  if (depositWay === 'carry' && A.deposit) A.depositMoved = { to: B.id, toAddress, amount: A.deposit, t: now() };
  A.transferTo = { tid: B.id, address: toAddress, date: move };
  A.status = 'returned'; A.rev++;
  outbox.cancelQueued(A, 'Tenancy transferred to another home');
  repo.audit({ orgId: A.orgId, tid: A.id, actor, vis: 'shared', rev: A.rev, text: `Transfer tenancy agreement: ${A.tenant.name} moved to ${toAddress} on ${fD(move)}. No rent after that date. ${carry ? `${balance > 0 ? 'Arrears' : 'Credit'} of ${gbp(Math.abs(balance))} moved to the new tenancy.` : `Balance left here: ${gbp(balance)}.`} ${A.depositMoved ? 'Deposit carried over.' : ''} Agreement: ${agreement}.` });
  repo.save(A, loadedRev);

  // 2. The new tenancy, active from the move date.
  Object.assign(B, { unit, address: toAddress, postcode: P.postcode, authority: P.authority, licensing: P.licensing, status: 'active', setupStep: 7, scope: { ...A.scope },
    tenant: { ...A.tenant }, start: move, firstDue, dueDay: Number(firstDue.slice(8, 10)), shortMonth: 'last', rent, ref, deposit, termsGiven: true,
    uc: JSON.parse(JSON.stringify(A.uc || {})), pause: A.pause ? { ...A.pause } : null, tenantUser: A.tenantUser || null,
    opening: carry && balance > 0 ? { amt: balance, prov: `Moved from ${A.address} (transfer on ${fD(move)})` } : null,
    transferFrom: { tid: A.id, address: A.address, date: move, agreement, deposit: depositWay } });
  // Arrears moved from the old home weren't rent under this agreement, so they don't count towards possession grounds here.
  if (carry && balance > 0) B.legal = { ...B.legal, excl: { amt: balance, ev: `Arrears moved from ${A.address} under the transfer tenancy agreement: not rent under this tenancy.` } };
  const N = repo.create(B), nRev = N.rev;
  if (carry) repo.addEntry(N, { type: 'opening', p: balance, d: move, ref: balance > 0 ? 'Arrears moved' : 'Credit moved', src: `Transfer: balance moved from ${A.address}`, sourceEvent: `transfer-in:${A.id}` }, actor);
  repo.sync(N);
  // The tenant keeps their RentWatch login, now on the new home.
  db.run(`UPDATE users SET tenancy_id = ? WHERE tenancy_id = ? AND role = 'tenant'`, N.id, A.id);
  db.run('UPDATE invites SET cancelled_at = ? WHERE tenancy_id = ? AND used_at IS NULL AND cancelled_at IS NULL', now(), A.id);
  const msg = `Your tenancy has moved to ${toAddress} from ${fD(move)}, as agreed. Your rent is now ${gbp(rent)} a month, first due ${fD(firstDue)}, reference ${ref}.${carry ? ` ${balance > 0 ? `The ${gbp(balance)} owed` : `Your ${gbp(-balance)} credit`} on your old home has moved to your new rent account.` : ''}${A.depositMoved ? ' Your deposit has been carried over and stays protected.' : ''} Your final statement for ${A.address} is kept with your landlord's records.`;
  (N.notices = N.notices || []).push({ id: uid(), kind: 'ending', title: `Your tenancy has moved to ${toAddress}`, body: msg, t: now(), read: false });
  if (N.tenant.email && !contactRestricted(N)) outbox.enqueue({ orgId: N.orgId, tid: N.id, kind: 'notice', channel: 'email', recipient: N.tenant.email, subject: `Your tenancy has moved to ${toAddress}`, body: msg, dedupe: 'transfer:' + A.id });
  N.rev++;
  repo.audit({ orgId: N.orgId, tid: N.id, actor, vis: 'shared', rev: N.rev, text: `Transfer tenancy agreement: started on ${fD(move)}, moved from ${A.address}. Rent ${gbp(rent)} a month, first due ${fD(firstDue)}. Agreement: ${agreement}.` });
  repo.save(N, nRev);
  return { id: N.id, address: toAddress, moved: carry ? balance : 0, left: carry ? 0 : balance };
}

/* ---------------- deposit return ---------------- */
function tellTenantDeposit(t, ctx, title, body) {
  (t.notices = t.notices || []).push({ id: uid(), kind: 'deposit', title, body, t: now(), read: false });
  if (t.tenant.email && !contactRestricted(t)) ctx.outbox?.enqueue({ orgId: t.orgId, tid: t.id, kind: 'notice', channel: 'email', recipient: t.tenant.email, subject: title, body, dedupe: `dep:${t.id}:${now()}:${title}` });
}
const depLines = (t, r) => r.items.length ? r.items.map(i => `${DEDUCTIONS[i.kind]}: ${gbp(i.amount)} (${i.text})`).join('; ') : 'no deductions';
// The landlord proposes the return. Deductions for damage, cleaning or missing items need the completed check-out
// inventory (and the check-in one to compare); unpaid rent can be kept up to what's owed.
export function proposeDepositReturn(t, body, ctx) {
  if (!depositCanStart(t)) throw bad(t.deposit > 0 ? 'Record the end date of the tenancy first.' : 'There is no deposit on this tenancy.');
  const cur = t.depositReturn;
  if (cur && ['agreed', 'repaid'].includes(cur.status)) throw conflict(cur.status === 'repaid' ? 'The deposit has already been repaid.' : 'The tenant has agreed this return. Repay it, or ask them first if something has changed.');
  const raw = Array.isArray(body.items) ? body.items : [];
  if (raw.length > 12) throw bad('Up to 12 deductions.');
  const items = raw.map(x => ({ kind: oneOf(x.kind, Object.keys(DEDUCTIONS), 'Choose the type of each deduction.'), text: need(x.text, 'Say what each deduction is for.', 300), amount: money(x.amount, 'Enter an amount for each deduction.') }));
  const co = currentInventory(t, 'checkout'), ci = currentInventory(t, 'checkin');
  if (items.some(i => INVENTORY_DEDUCTIONS.includes(i.kind)) && (!co || co.status !== 'completed' || !ci || ci.status !== 'completed'))
    throw conflict('Deductions for damage, cleaning or missing items must rest on the check-out inventory compared with the check-in one. Complete the check-out inventory first.');
  const rent = items.filter(i => i.kind === 'rent').reduce((a, i) => a + i.amount, 0);
  if (rent > Math.max(0, bal(t))) throw bad(`Only ${gbp(Math.max(0, bal(t)))} of rent is owed, so no more than that can be kept for unpaid rent.`);
  const kept = items.reduce((a, i) => a + i.amount, 0);
  if (kept > t.deposit) throw bad(`The deductions come to ${gbp(kept)}, more than the ${gbp(t.deposit)} deposit.`);
  const v = (cur?.v || 0) + 1;
  t.depositReturn = { v, items, status: 'proposed', proposedAt: T0(), by: ctx.actor, checkout: co?.status === 'completed' ? { ref: co.reportRef || '', completed: co.completed, differences: co.differences || '' } : null, history: [...(cur?.history || []), ...(cur ? [{ v: cur.v, items: cur.items, status: cur.status, reason: cur.disputeReason || '' }] : [])] };
  const toTenant = t.deposit - kept;
  ctx.audit(`Deposit return proposed (version ${v}): ${gbp(toTenant)} back to the tenant, ${gbp(kept)} kept: ${depLines(t, t.depositReturn)}.`, 'shared');
  tellTenantDeposit(t, ctx, `Your deposit: ${gbp(toTenant)} back to you`, `Your landlord proposes returning ${gbp(toTenant)} of your ${gbp(t.deposit)} deposit${kept ? `, keeping ${gbp(kept)}: ${depLines(t, t.depositReturn)}` : ' in full'}.${co?.status === 'completed' ? ' The deductions are based on the check-out inventory, which you can see in RentWatch.' : ''} Please agree or dispute it in RentWatch. If you dispute it, your deposit protection scheme's free dispute service can decide.`);
  return { toTenant, kept };
}
export function tenantRespondDeposit(t, body, ctx) {
  const r = t.depositReturn;
  if (!r || r.status !== 'proposed' || r.v !== Number(body.version)) throw conflict('This proposal has changed. Please look at the current one.');
  const s = depositSummary(t);
  if (body.answer === 'agree') {
    Object.assign(r, { status: 'agreed', agreedAt: T0() });
    ctx.audit(`${t.tenant.name} agreed the deposit return: ${gbp(s.toTenant)} back.`, 'shared');
    notifyOwner(ctx.db, ctx.outbox, t.orgId, 'shortfall', { tid: t.id, subject: `${t.tenant.name} agreed the deposit return`, body: `Repay ${gbp(s.toTenant)} through the deposit scheme by ${fD(addDays(T0(), DEPOSIT_REPAY_DAYS))} (within ${DEPOSIT_REPAY_DAYS} days), then record it in RentWatch.`, dedupe: `depok:${t.id}:${r.v}` });
    return { status: 'agreed' };
  }
  if (body.answer !== 'dispute') throw bad('Agree or dispute the proposal.');
  Object.assign(r, { status: 'disputed', disputedAt: T0(), disputeReason: need(body.reason, 'Say what you disagree with.', 1000) });
  ctx.audit(`${t.tenant.name} disputed the deposit return: “${r.disputeReason}”`, 'shared');
  notifyOwner(ctx.db, ctx.outbox, t.orgId, 'shortfall', { tid: t.id, subject: `${t.tenant.name} disputed the deposit return`, body: `They wrote: “${r.disputeReason}” You can propose a revised return, or the deposit scheme's free dispute service can decide. Repay any amount that isn't in dispute.`, dedupe: `depno:${t.id}:${r.v}` });
  return { status: 'disputed' };
}
// The repayment is made through the scheme. Any amount kept for unpaid rent goes onto the rent account.
export function recordDepositRepaid(t, body, ctx) {
  const r = t.depositReturn;
  if (!r || !['agreed', 'disputed'].includes(r.status)) throw bad('Agree the return with the tenant first, or record the scheme\'s decision.');
  const s = depositSummary(t);
  const viaScheme = r.status === 'disputed';
  const toTenant = viaScheme ? money(body.toTenant, 'Enter what the scheme decided goes back to the tenant.', { min: 0 }) : s.toTenant;
  if (toTenant > t.deposit) throw bad('That is more than the deposit.');
  const rentKept = viaScheme ? Math.min(money(body.rentKept, 'Enter how much of what you keep is for unpaid rent.', { min: 0, optional: true }) || 0, t.deposit - toTenant, Math.max(0, bal(t))) : r.items.filter(i => i.kind === 'rent').reduce((a, i) => a + i.amount, 0);
  const d = date(body.date, 'Enter the date it was repaid.');
  if (d > T0()) throw bad('The date cannot be in the future.');
  r.repaid = { d, ref: need(body.ref, 'Enter the scheme\'s reference for the repayment.', 80), toTenant, kept: t.deposit - toTenant, rentKept, decidedBy: viaScheme ? 'scheme' : 'agreement' };
  r.status = 'repaid';
  if (rentKept > 0) {
    const e = ctx.repo.addEntry(t, { type: 'receipt', p: -rentKept, d, ref: r.repaid.ref, src: 'Deposit kept for unpaid rent', sourceEvent: 'deposit:' + t.id + ':' + r.v }, ctx.actor);
    if (e) { t.rev++; ctx.receipts?.issue(t, { amount: rentKept, method: 'From your deposit', paidOn: d, entryId: e.id, toward: 'unpaid rent' }, { outbox: ctx.outbox, notice: n => noticeTenant(t, ctx, n.kind, n, n.key, { force: true }) }); }
  }
  ctx.audit(`Deposit repaid through the scheme on ${fD(d)} (ref ${r.repaid.ref}): ${gbp(toTenant)} to the tenant, ${gbp(t.deposit - toTenant)} kept${rentKept ? `, of which ${gbp(rentKept)} for unpaid rent` : ''}.${viaScheme ? ' Decided by the scheme.' : ''}`, 'shared');
  tellTenantDeposit(t, ctx, `Your deposit has been repaid: ${gbp(toTenant)}`, `${gbp(toTenant)} of your deposit was repaid through your deposit protection scheme on ${fD(d)} (reference ${r.repaid.ref}).${rentKept ? ` ${gbp(rentKept)} was put towards unpaid rent, and your statement shows it.` : ''}`);
}

/* ---------------- tenant actions ---------------- */
// The tenant says they've paid, or that something looks wrong. It's kept on the tenancy and the landlord is
// alerted to review it against the payments in RentWatch and reply; nothing is paused.
function tenantQuery(t, ctx, kind, text, what) {
  const q = { id: uid(), kind, text, t: now() };
  (t.queries = t.queries || []).push(q);
  ctx.audit(`${t.tenant.name} ${kind === 'paid' ? 'says they have paid' : 'says something looks wrong'}: “${text}”`, 'shared');
  notifyOwner(ctx.db, ctx.outbox, t.orgId, 'shortfall', { tid: t.id, subject: `${what}: please review`, body: `${t.tenant.name} wrote: “${text}” Check it against Payments, where every payment made in RentWatch is listed, then reply with Trigger message on the Recovery tab for ${t.address}.`, dedupe: `query:${q.id}` });
  noticeTenant(t, ctx, 'checking', NOTICE.checking(t), `checking:${q.id}`, { force: true });
  return { query: q.id };
}
export function tenantReportPayment(t, body, ctx) {
  requireActive(t);
  const a = money(body.amount, 'Enter the amount.'), d = date(body.date, 'Enter the date you paid.');
  const ref = str(body.ref, 80);
  return tenantQuery(t, ctx, 'paid', `Paid ${gbp(a)} on ${fD(d)}${ref ? ', reference ' + ref : ''}.`, `${t.tenant.name} says they paid ${gbp(a)} on ${fD(d)}`);
}
export function tenantDispute(t, body, ctx) {
  requireActive(t);
  return tenantQuery(t, ctx, 'dispute', need(body.text, 'Tell us what looks wrong.', 1000), `${t.tenant.name} says something looks wrong on the rent account`);
}

/* ---------------- tenant notices ----------------
   Messages to the tenant from the recovery flow. Each one is kept in the tenant's Notifications and sent by
   their chosen channel. Restricted contact (paused for Breathing Space or unsafe contact, or "no contact") stops
   them; a notice the tenant asked for (such as "your landlord is checking") still appears in the app. */
// emailBody, if given, is what the email or text says (the in-app notice keeps body), e.g. with a link to pay.
export function noticeTenant(t, ctx, kind, { title, body }, key, { force = false, emailBody = null } = {}) {
  if (!force && contactRestricted(t)) { ctx.audit(`Not sent to the tenant (contact is restricted): ${title}.`); return false; }
  (t.notices = t.notices || []).push({ id: uid(), kind, title, body, t: now(), read: false });
  const to = t.tenant.channel === 'text' ? t.tenant.phone : t.tenant.email;
  if (to && !force) ctx.outbox?.enqueue({ orgId: t.orgId, tid: t.id, kind: 'notice', channel: t.tenant.channel === 'text' ? 'text' : 'email', recipient: to, subject: title, body: emailBody || body, dedupe: 'notice:' + key });
  ctx.audit(`Tenant notified: ${title}.`, 'shared');
  return true;
}
export function tenantReadNotices(t, body, ctx) {
  for (const n of t.notices || []) n.read = true;
}

/* ---------------- recovery flow: the landlord's steps ---------------- */
// After checking the bank: the payment was not found. The tenant is told and offered a plan if one is given.
function tellUnpaid(t, body, ctx) {
  if (t.rec.state === 'unmatched') t.rec.state = 'confirmed';
  let plan = null;
  if (body.extra !== '' && body.extra != null) {
    const cur = curPlan(t);
    proposePlan(t, { extra: body.extra, first: body.first, review: body.review, expectedVersion: cur ? cur.v : null }, ctx);
    plan = curPlan(t);
  }
  const told = noticeTenant(t, ctx, 'notReceived', NOTICE.notReceived(t, plan), `unpaid:${t.id}:${t.entries.length}:${(t.notices || []).length}`);
  if (told && !plan && t.rec.state === 'confirmed') t.rec.state = 'contacted';
  return { told, plan: !!plan };
}
// No reply from the tenant, or they haven't paid: the landlord confirms it is unpaid after checking the bank.
export function confirmUnpaid(t, body, ctx) {
  requireActive(t);
  if (bal(t) <= 0) throw bad('Nothing is owed.');
  if (contactRestricted(t)) throw conflict('Contact with the tenant is paused or restricted.');
  ctx.audit(`Landlord confirmed ${gbp(bal(t))} has not been received in RentWatch.`);
  return tellUnpaid(t, body, ctx);
}
// Further action: a formal reminder, at most once every 14 days, never while contact is paused.
export function sendReminder(t, body, ctx) {
  requireActive(t);
  if (bal(t) <= 0) throw bad('Nothing is owed.');
  if (contactRestricted(t)) throw conflict('Contact with the tenant is paused or restricted.');
  if (t.rec.state === 'unmatched') throw conflict('Check your bank and tell the tenant the payment was not received first.');
  const j = journey(t);
  if (!j.reminderDue) throw conflict(`A reminder was sent recently. The next one can go from ${fD(j.nextReminder)}.`);
  const told = noticeTenant(t, ctx, 'reminder', NOTICE.reminder(t), `reminder:${t.id}:${T0()}`);
  if (!told) throw conflict('Contact with the tenant is restricted, so no reminder can be sent.');
  (t.rec.reminders = t.rec.reminders || []).push({ d: T0(), t: now(), amount: bal(t), by: ctx.actor });
  return { sent: true };
}
// The landlord picks a message and sends it: by email to the tenant, and in their RentWatch notifications.
// Not while contact is paused or restricted, and each kind at most once a day.
export function sendTriggerMessage(t, body, ctx) {
  requireActive(t);
  const kind = oneOf(body.kind, TRIGGER_MESSAGES.map(m => m[0]), 'Choose a message.');
  const m = triggerMessage(t, kind);
  if (m.why) throw conflict(m.why);
  if (!t.tenant.email) throw bad('There is no email address for the tenant. Add one on the Details tab.');
  if (contactRestricted(t)) throw conflict(t.pause ? `Contact with the tenant is paused (${pauseLabel(t.pause.reason)}).` : 'Contact with the tenant is restricted, so no message can be sent.');
  const today = T0(), sent = t.rec.triggers = t.rec.triggers || [];
  if (sent.some(x => x.kind === kind && x.d === today)) throw conflict('This message was already sent today.');
  noticeTenant(t, ctx, kind === 'reminder' ? 'reminder' : 'message', m, `trigger:${kind}:${today}`, { force: true });
  ctx.outbox?.enqueue({ orgId: t.orgId, tid: t.id, kind: 'notice', channel: 'email', recipient: t.tenant.email, subject: m.title, body: m.body, dedupe: `trigger:${t.id}:${kind}:${today}` });
  sent.push({ kind, title: m.title, d: today, t: now(), by: ctx.actor, to: t.tenant.email });
  if (kind === 'reminder') (t.rec.reminders = t.rec.reminders || []).push({ d: today, t: now(), amount: bal(t), by: ctx.actor });
  return { sent: true, to: t.tenant.email };
}
const HELP = { plan: 'I want to agree a repayment plan', uc: 'I get Universal Credit and want rent paid direct', protect: 'I am in Breathing Space or another debt protection', unsafe: 'Please change how you contact me', other: 'Something else' };
export function tenantHelp(t, body, ctx) {
  requireActive(t);
  const k = oneOf(body.kind, Object.keys(HELP), 'Choose what would help.'), msg = str(body.message, 1000);
  if (k === 'protect' || k === 'unsafe') pauseContact(t, { reason: k, note: msg || 'Asked for by the tenant.', by: t.tenant.name }, ctx);
  if (k === 'uc' && ucAccess(t) === 'none') t.uc = { ...(t.uc || {}), has: true, shared: false };
  ctx.audit('Tenant asked for help: ' + HELP[k] + '.' + (msg ? ` "${msg}"` : ''), 'shared');
}
// Settings (tenant platform, 30 Dec 2026): name and phone, with the contact channel and format. Text messages need a
// phone number. The landlord sees the change in the shared activity.
export function tenantDetails(t, body, ctx) {
  const name = str(body.name, 120).replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 80 || !/\p{L}/u.test(name)) throw bad('Enter your full name.');
  const phone = str(body.phone, 40).replace(/\s+/g, ' ');
  if (phone && (!/^\+?[0-9 ()-]{7,20}$/.test(phone) || phone.replace(/\D/g, '').length < 7)) throw bad('Enter a phone number with digits only, for example 07700 900123.');
  const channel = body.channel == null ? t.tenant.channel : oneOf(body.channel, ['email', 'text', 'post'], 'Choose how we contact you.');
  const format = body.format == null ? t.tenant.format : oneOf(body.format, ['standard', 'large print', 'easy read', 'translated'], 'Choose a format.');
  if (channel === 'text' && !phone) throw bad('Add a mobile number to get text messages.');
  const changed = [name !== t.tenant.name && 'name', phone !== (t.tenant.phone || '') && 'phone number', (channel !== t.tenant.channel || format !== t.tenant.format) && 'contact preferences'].filter(Boolean);
  if (!changed.length) return { changed: [] };
  Object.assign(t.tenant, { name, phone, channel, format });
  if (ctx.user?.role === 'tenant') ctx.db.run('UPDATE users SET name = ? WHERE id = ?', name, ctx.user.id);
  ctx.audit(`Tenant updated their ${changed.join(', ').replace(/, ([^,]*)$/, ' and $1')}.`, 'shared');
  return { changed };
}

export function tenantContact(t, body, ctx) {
  t.tenant.channel = oneOf(body.channel, ['email', 'text', 'post'], 'Choose a channel.');
  t.tenant.format = oneOf(body.format, ['standard', 'large print', 'easy read', 'translated'], 'Choose a format.');
  ctx.audit('Tenant updated contact preferences.', 'shared');
}


/* ---------------- inventories ----------------
   Check-in when the tenant moves in, check-out when they leave. The tenant is told about each booking,
   can confirm or ask for another time, and can agree with or comment on the finished report. */
const TIME = v => { const s = str(v, 5); if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s) || s < '07:00' || s > '20:00') throw bad('Choose a time between 07:00 and 20:00.'); return s; };
const findInv = (t, id) => { const i = (t.inventories || []).find(x => x.id === id); if (!i) throw bad('That inventory booking was not found.'); return i; };
const whenText = i => `${fD(i.date)} at ${i.time}`;

function tellTenant(t, ctx, subject, body, key) {
  if (!t.tenant?.email && !t.tenant?.phone) return;
  ctx.outbox?.enqueue({ orgId: t.orgId, tid: t.id, kind: 'inventory', channel: t.tenant.channel === 'text' ? 'text' : 'email',
    recipient: t.tenant.channel === 'text' ? t.tenant.phone : t.tenant.email, subject, body, dedupe: key });
}

export function bookInventory(t, body, ctx) {
  const type = oneOf(body.type, INV_TYPES.map(x => x[0]), 'Choose check-in, mid-tenancy check or check-out.');
  if (type === 'checkin' && !['draft', 'active'].includes(t.status)) throw bad('A check-in can be booked while the tenancy is being set up or is active.');
  if (type !== 'checkin' && t.status !== 'active') throw bad(`A ${invLabel(type).toLowerCase()} can be booked while the tenancy is active.`);
  const cur = currentInventory(t, type);
  // Check-in and check-out happen once; mid-tenancy checks repeat, one booking at a time.
  if (cur && (type !== 'midterm' || cur.status === 'booked')) throw conflict(`A ${invLabel(type).toLowerCase()} is already ${cur.status}. ${cur.status === 'booked' ? 'Change or cancel that booking instead.' : ''}`.trim());
  const d = date(body.date, 'Choose a valid date.');
  if (d < T0()) throw bad('Choose today or a later date.');
  if (type === 'midterm' && d <= T0()) throw bad('Give the tenant at least 24 hours\' notice: choose tomorrow or later.');
  const time = TIME(body.time);
  // Only ever a RentWatch clerk (orderInventory passes the panel clerk's details).
  const conductor = 'clerk';
  const clerk = conductor === 'clerk' ? { name: need(body.clerkName, 'Enter the inventory clerk\'s name.', 120), company: str(body.clerkCompany, 120), contact: str(body.clerkContact, 120) } : null;
  // The tenant is always told about a mid-tenancy check: that is the written notice.
  const inv = { id: uid(), type, status: 'booked', date: d, time, conductor, clerk, tenantInvited: type === 'midterm' || (body.tenantInvited !== false && body.tenantInvited !== '0'),
    notes: str(body.notes, 800), booked: now(), by: ctx.actor, attendance: null, history: [] };
  (t.inventories = t.inventories || []).push(inv);
  ctx.audit(`${invLabel(type)} booked for ${whenText(inv)}${clerk ? ' with ' + clerk.name + (clerk.company ? ' (' + clerk.company + ')' : '') : ', carried out by the landlord'}.`, 'shared');
  if (inv.tenantInvited && t.status === 'active') tellTenant(t, ctx, `${invLabel(type)} booked`, `${invLabel(type)} on ${whenText(inv)}. Please confirm in RentWatch or ask for another time.`, 'inv:' + inv.id);
  return { id: inv.id };
}

// Book an inventory with a clerk from RentWatch's panel and pay for it in one step. The price is set here,
// never by the browser. The payment is simulated in this build (the route only allows it in demo mode).
const PANEL_CLERK = { name: 'Dana Okafor', company: 'Aire Inventories (fictional)', contact: '' };
export function orderInventory(t, body, ctx) {
  const type = oneOf(body.type, INV_TYPES.map(x => x[0]), 'Choose check-in, mid-tenancy check or check-out.');
  const method = oneOf(body.method, INV_PAY.map(x => x[0]), 'Choose how to pay.');
  const amount = INV_PRICES[type];
  const { id } = bookInventory(t, { ...body, type, conductor: 'clerk', clerkName: PANEL_CLERK.name, clerkCompany: PANEL_CLERK.company }, ctx);
  const inv = findInv(t, id);
  const ref = 'INV-' + id.slice(0, 8).toUpperCase();
  // With Stripe the booking waits for payment through Stripe Checkout; Stripe's event marks it paid (paidInventory).
  if (ctx.stripeLive) {
    inv.order = { amount, method, status: 'awaiting_payment', ref, by: ctx.actor, provider: 'stripe' };
    ctx.audit(`Booked the ${invLabel(type).toLowerCase()}; waiting for payment of ${gbp(amount)} (reference ${ref}).`);
    return { id, amount, ref, clerk: PANEL_CLERK.name, pay: true };
  }
  inv.order = { amount, method, status: 'paid', ref, paidAt: now(), by: ctx.actor, simulated: true };
  ctx.audit(`Paid ${gbp(amount)} for the ${invLabel(type).toLowerCase()} (${INV_PAY.find(m => m[0] === method)[1].toLowerCase()}, reference ${ref}).`);
  return { id, amount, ref, clerk: PANEL_CLERK.name };
}
// Stripe confirmed (or gave up on) the payment for a booking.
export function paidInventory(t, { invId, intent, session, outcome }, ctx) {
  const inv = (t.inventories || []).find(i => i.id === invId);
  if (!inv?.order || inv.order.status !== 'awaiting_payment') return { ignored: true };
  if (outcome === 'paid') {
    Object.assign(inv.order, { status: 'paid', paidAt: now(), intent, session });
    ctx.audit(`Paid ${gbp(inv.order.amount)} for the ${invLabel(inv.type).toLowerCase()} through Stripe (reference ${inv.order.ref}).`);
    return { status: 'paid' };
  }
  inv.order.status = 'unpaid'; inv.status = 'cancelled'; inv.cancelled = { t: now(), reason: 'Not paid' };
  ctx.audit(`The ${invLabel(inv.type).toLowerCase()} booking was released because it wasn't paid for.`);
  return { status: 'released' };
}

export function cancelInventory(t, body, ctx) {
  const i = findInv(t, body.invId);
  if (i.status !== 'booked') throw conflict('Only a booked inventory can be cancelled.');
  if (ctx.byStaff && !str(body.reason, 300)) throw bad('Give the reason for cancelling the booking. The landlord is told.');
  i.status = 'cancelled'; i.cancelled = { t: now(), reason: str(body.reason, 300), ...(ctx.byStaff ? { by: 'RentWatch' } : {}) };
  ctx.audit(`${invLabel(i.type)} on ${whenText(i)} cancelled${ctx.byStaff ? ' by RentWatch' : ''}${i.cancelled.reason ? ': ' + i.cancelled.reason : ''}.`, 'shared');
  // RentWatch cancelling: a paid booking is refunded in full whatever the day, once a second staff member approves it.
  if (ctx.byStaff && i.order?.status === 'paid') {
    i.order.status = 'refund_requested'; i.order.closedAt = now(); i.order.refundKey = 'inv-refund:' + i.id;
    ctx.audit(`A full refund of ${gbp(i.order.amount)} was requested for the cancelled ${invLabel(i.type).toLowerCase()}. A second RentWatch staff member checks it before it is sent.`);
    return { refundRequest: { amount: i.order.amount, intent: i.order.intent || null, key: i.order.refundKey, part: 'order' } };
  }
  // A paid booking cancelled before the day is refunded in full; on the day, the clerk's fee is kept.
  if (i.order?.status === 'paid') {
    const refund = i.date > T0();
    i.order.status = refund ? 'refunded' : 'kept'; i.order.closedAt = now();
    ctx.audit(refund ? `${gbp(i.order.amount)} refunded for the cancelled ${invLabel(i.type).toLowerCase()}.` : `The ${gbp(i.order.amount)} fee is kept because the booking was cancelled on the day.`);
    if (refund && i.order.intent) return { refund: { amount: i.order.amount, intent: i.order.intent, key: 'inv-refund:' + i.id } };
  } else if (i.order?.status === 'awaiting_payment') { i.order.status = 'unpaid'; }
}

export function completeInventory(t, body, ctx) {
  const i = findInv(t, body.invId);
  if (i.status !== 'booked') throw conflict('This inventory is not booked.');
  const done = date(body.completed, 'Enter the date it was carried out.');
  if (done > T0()) throw bad('The completion date cannot be in the future.');
  const report = need(body.reportRef, 'Enter the report reference or where the report is kept.', 160);
  const summary = need(body.summary, 'Summarise the condition of the home.', 3000);
  if (summary.length < 15) throw bad('Summarise the condition in a sentence or two.');
  const keys = body.keys === '' || body.keys == null ? null : Number(body.keys);
  if (keys !== null && !(Number.isInteger(keys) && keys >= 0 && keys <= 50)) throw bad('Enter the number of keys as a whole number.');
  const differences = i.type === 'checkout' ? need(body.differences, 'Record the differences from the check-in, or write "None".', 3000) : i.type === 'midterm' ? str(body.differences, 3000) : '';
  Object.assign(i, { status: 'completed', completed: done, reportRef: report, summary, differences,
    meters: { electric: str(body.electric, 30), gas: str(body.gas, 30), water: str(body.water, 30) }, keys, tenantPresent: body.tenantPresent === true || body.tenantPresent === '1', completedBy: ctx.actor, tenantResponse: null });
  ctx.audit(`${invLabel(i.type)} completed on ${fD(done)}. Report: ${report}. The tenant can agree with it or add comments.`, 'shared');
  if (t.status === 'active') tellTenant(t, ctx, `${invLabel(i.type)} report ready`, 'Please read the report summary in RentWatch and agree with it or add your comments.', 'inv:' + i.id + ':done');
}

export function tenantInventoryAttendance(t, body, ctx) {
  const i = findInv(t, body.invId);
  if (i.status !== 'booked') throw conflict('This appointment is no longer booked.');
  const answer = oneOf(body.answer, ['confirmed', 'change'], 'Choose whether you can attend.');
  const note = answer === 'change' ? need(body.note, 'Say which days or times would suit you.', 300) : '';
  i.attendance = { answer, note, t: now() };
  ctx.audit(answer === 'confirmed' ? `Tenant confirmed the ${invLabel(i.type).toLowerCase()} on ${whenText(i)}.` : `Tenant asked to move the ${invLabel(i.type).toLowerCase()}: ${note}`, 'shared');
  notifyOwner(ctx.db, ctx.outbox, t.orgId, 'inventory', { tid: t.id, subject: `Inventory: ${t.tenant.name} ${answer === 'confirmed' ? 'confirmed' : 'asked to move'} the appointment`, body: 'Open RentWatch to see the details.', dedupe: `invatt:${i.id}:${i.attendance.t}` });
}

export function tenantInventoryResponse(t, body, ctx) {
  const i = findInv(t, body.invId);
  if (i.status !== 'completed') throw conflict('The report is not ready yet.');
  if (i.tenantResponse) throw conflict('You have already responded to this report.');
  const answer = oneOf(body.answer, ['agreed', 'comments'], 'Choose whether you agree with the report.');
  const text = answer === 'comments' ? need(body.text, 'Write your comments.', 2000) : '';
  if (answer === 'comments' && text.length < 10) throw bad('Explain what you disagree with or want noted.');
  i.tenantResponse = { answer, text, t: now() };
  ctx.audit(answer === 'agreed' ? `Tenant agreed with the ${invLabel(i.type).toLowerCase()} report.` : `Tenant commented on the ${invLabel(i.type).toLowerCase()} report: ${text}`, 'shared');
  notifyOwner(ctx.db, ctx.outbox, t.orgId, 'inventory', { tid: t.id, subject: `Inventory report: ${t.tenant.name} ${answer === 'agreed' ? 'agreed' : 'added comments'}`, body: 'Open RentWatch to see the response.', dedupe: `invresp:${i.id}` });
}

/* ---------------- repairs ----------------
   Booked with a tradesperson from RentWatch's panel and paid for in RentWatch: a fixed call-out fee first, then
   any quote for further work once the landlord approves it. The tenant is told about every visit, can confirm
   access or ask for another time, and is told when the repair is done. The tenant never sees the costs. */
const PANEL_TRADES = {
  heating: { name: 'Priya Lal', company: 'Northern Heating (fictional)', note: 'Gas Safe registered engineer' },
  electrical: { name: 'Tom Ashworth', company: 'Ashworth Electrical (fictional)', note: 'Registered electrician' },
  default: { name: 'Sam Whitaker', company: 'Whitaker Property Repairs (fictional)', note: 'Insured tradesperson' },
};
const findRep = (t, id) => { const r = (t.repairs || []).find(x => x.id === id); if (!r) throw bad('That repair was not found.'); return r; };
const visitText = v => `${fD(v.date)}, ${windowLabel(v.window).toLowerCase()}`;
// Urgent visits can be today or tomorrow; anything else needs the tenant's 24 hours' notice.
function visitDate(v, urgency) {
  const d = date(v, 'Choose a date for the visit.');
  if (urgency === 'urgent') { if (d < T0() || d > addDays(T0(), 1)) throw bad('An urgent visit is today or tomorrow.'); }
  else if (d <= T0()) throw bad("Give the tenant at least 24 hours' notice: choose tomorrow or later.");
  else if (d > addDays(T0(), 30)) throw bad('Choose a date within the next 30 days.');
  return d;
}
function tellTenantRepair(t, ctx, subject, body, key) {
  (t.notices = t.notices || []).push({ id: uid(), kind: 'repair', title: subject, body, t: now(), read: false });
  if (!contactRestricted(t)) tellTenant(t, ctx, subject, body, key);
}
function payFor(ctx, amount, method, ref) {
  return ctx.stripeLive ? { amount, method, status: 'awaiting_payment', ref, by: ctx.actor, provider: 'stripe' }
    : { amount, method, status: 'paid', ref, paidAt: now(), by: ctx.actor, simulated: true };
}

export function orderRepair(t, body, ctx) {
  if (!['active'].includes(t.status)) throw bad('A repair can be booked while the tenancy is active.');
  const cat = oneOf(body.cat, REPAIR_CATS.map(x => x[0]), 'Choose what needs fixing.');
  const urgency = oneOf(body.urgency, REPAIR_URGENCY.map(x => x[0]), 'Choose how urgent it is.');
  const problem = need(body.problem, 'Describe the problem.', 1500);
  if (problem.length < 15) throw bad('Describe the problem in a sentence or two, so the tradesperson brings the right parts.');
  const d = visitDate(body.date, urgency);
  const window = oneOf(body.window, REPAIR_WINDOWS.map(x => x[0]), 'Choose a time of day.');
  const access = oneOf(body.access, REPAIR_ACCESS.map(x => x[0]), 'Choose how the tradesperson gets in.');
  const method = oneOf(body.method, INV_PAY.map(x => x[0]), 'Choose how to pay.');
  const trade = PANEL_TRADES[cat] || PANEL_TRADES.default;
  // Booking what the tenant reported keeps the same record, so the tenant follows it from report to fix.
  const report = body.reportId ? findRep(t, body.reportId) : null;
  if (report && report.status !== 'reported') throw conflict('This report has already been booked or closed.');
  const id = report?.id || uid(), ref = report?.ref || 'REP-' + id.slice(0, 8).toUpperCase(), amount = REPAIR_PRICES[urgency];
  const r = Object.assign(report || {}, { id, ref, cat, urgency, problem, date: d, window, access, accessNote: str(body.accessNote, 300), notes: str(body.notes, 800),
    status: 'booked', trade, booked: now(), by: ctx.actor, attendance: null, order: payFor(ctx, amount, method, ref), quote: null, visits: [] });
  if (!report) (t.repairs = t.repairs || []).push(r);
  ctx.audit(`Repair booked: ${repairLabel(cat).toLowerCase()} (${urgency}), ${visitText(r)}, with ${trade.name} of ${trade.company}. ${r.order.status === 'paid' ? `Call-out fee ${gbp(amount)} paid` : `Waiting for payment of the ${gbp(amount)} call-out fee`} (reference ${ref}).`, 'shared');
  if (r.order.status === 'paid') announceRepair(t, r, ctx);
  return { id, amount, ref, trade: trade.name, pay: r.order.status === 'awaiting_payment' };
}
function announceRepair(t, r, ctx, again = false) {
  const v = repairVisit(r);
  tellTenantRepair(t, ctx, again ? 'Repair: another visit booked' : 'Repair visit booked',
    `${r.trade.name} (${r.trade.company}) will visit on ${visitText(v)} about: ${repairLabel(r.cat).toLowerCase()}.${r.access === 'tenant' ? ' Please confirm you can let them in, or ask for another time, in RentWatch.' : ' They will collect keys, so you do not need to be in, but you can ask for another time in RentWatch.'}`,
    `rep:${r.id}:${v.date}`);
}
// Stripe confirmed (or gave up on) a repair payment: the call-out fee, or an approved quote.
export function paidRepair(t, { repId, part, intent, session, outcome }, ctx) {
  const r = (t.repairs || []).find(x => x.id === repId);
  const o = part === 'quote' ? r?.quote?.order : r?.order;
  if (!o || o.status !== 'awaiting_payment') return { ignored: true };
  if (outcome === 'paid') {
    Object.assign(o, { status: 'paid', paidAt: now(), intent, session });
    ctx.audit(`Paid ${gbp(o.amount)} for the repair ${part === 'quote' ? 'quote' : 'call-out'} through Stripe (reference ${o.ref}).`);
    announceRepair(t, r, ctx, part === 'quote');
    return { status: 'paid' };
  }
  o.status = 'unpaid';
  if (part === 'quote') { r.status = 'quoted'; r.quote.status = 'pending'; r.quote.visit = null; }
  else { r.status = 'cancelled'; r.cancelled = { t: now(), reason: 'Not paid' }; }
  ctx.audit(`The repair ${part === 'quote' ? 'quote payment' : 'booking'} was released because it wasn't paid for.`);
  return { status: 'released' };
}

// After a visit the landlord records what the tradesperson reported: fixed, or a quote for further work.
export function recordRepairVisit(t, body, ctx) {
  const r = findRep(t, body.repId);
  if (!['booked', 'approved'].includes(r.status)) throw conflict('There is no visit booked for this repair.');
  if ((r.status === 'booked' ? r.order : r.quote.order)?.status === 'awaiting_payment') throw conflict('This visit is not paid for yet.');
  const d = date(body.visited, 'Enter the date of the visit.');
  if (d > T0()) throw bad('The visit date cannot be in the future.');
  const outcome = oneOf(body.outcome, r.status === 'approved' ? ['fixed'] : ['fixed', 'quote'], 'Choose what happened.');
  const work = need(body.work, outcome === 'fixed' ? 'Say what was done.' : 'Say what further work is needed.', 2000);
  if (work.length < 10) throw bad('Describe the work in a sentence or two.');
  r.visits.push({ date: d, outcome, work, reportRef: str(body.reportRef, 160), t: now(), by: ctx.actor });
  if (outcome === 'fixed') {
    r.status = 'completed'; r.completed = d;
    ctx.audit(`Repair fixed on ${fD(d)}: ${work}`, 'shared');
    tellTenantRepair(t, ctx, 'Repair completed', `The repair (${repairLabel(r.cat).toLowerCase()}) was completed on ${fD(d)}: ${work} Tell your landlord in RentWatch if the problem comes back.`, `rep:${r.id}:done`);
    return;
  }
  const amount = money(body.amount, 'Enter the quote for the further work, in pounds.');
  if (amount > 1000000) throw bad('Quotes over £10,000 are arranged with RentWatch directly.');
  r.status = 'quoted'; r.quote = { amount, work, t: now(), status: 'pending', ref: r.ref + '-Q' };
  ctx.audit(`Repair visit on ${fD(d)}: further work needed (${work}). Quote ${gbp(amount)} waiting for the landlord's decision.`);
}

export function decideRepairQuote(t, body, ctx) {
  const r = findRep(t, body.repId);
  if (r.status !== 'quoted') throw conflict('There is no quote waiting for a decision.');
  const decision = oneOf(body.decision, ['approve', 'decline'], 'Choose whether to approve the quote.');
  if (decision === 'decline') {
    r.status = 'closed'; r.quote.status = 'declined'; r.quote.reason = str(body.reason, 300); r.closed = now();
    ctx.audit(`Repair quote of ${gbp(r.quote.amount)} declined${r.quote.reason ? ': ' + r.quote.reason : ''}.`);
    tellTenantRepair(t, ctx, 'Repair update', `Your landlord is arranging the rest of the repair (${repairLabel(r.cat).toLowerCase()}) another way and will be in touch.`, `rep:${r.id}:closed`);
    return;
  }
  const visit = { date: visitDate(body.date, r.urgency), window: oneOf(body.window, REPAIR_WINDOWS.map(x => x[0]), 'Choose a time of day.') };
  const method = oneOf(body.method, INV_PAY.map(x => x[0]), 'Choose how to pay.');
  Object.assign(r.quote, { status: 'approved', visit, approvedAt: now(), order: payFor(ctx, r.quote.amount, method, r.quote.ref) });
  r.status = 'approved';
  ctx.audit(`Repair quote of ${gbp(r.quote.amount)} approved; further work booked for ${visitText(visit)}.`);
  if (r.quote.order.status === 'paid') announceRepair(t, r, ctx, true);
  return { amount: r.quote.amount, ref: r.quote.ref, pay: r.quote.order.status === 'awaiting_payment' };
}

// Cancel a booked visit. Paid and cancelled before the day: refunded in full; on the day, the fee is kept.
export function cancelRepair(t, body, ctx) {
  const r = findRep(t, body.repId);
  if (!['booked', 'approved'].includes(r.status)) throw conflict('Only a booked repair visit can be cancelled.');
  const part = r.status === 'approved' ? 'quote' : 'order';
  const o = r.status === 'approved' ? r.quote.order : r.order, v = repairVisit(r);
  const reason = str(body.reason, 300);
  if (ctx.byStaff && !reason) throw bad('Give the reason for cancelling the visit. The landlord is told.');
  if (r.status === 'approved') { r.status = 'closed'; r.quote.status = 'cancelled'; r.closed = now(); }
  else { r.status = 'cancelled'; r.cancelled = { t: now(), reason, ...(ctx.byStaff ? { by: 'RentWatch' } : {}) }; }
  ctx.audit(`Repair visit on ${visitText(v)} cancelled${ctx.byStaff ? ' by RentWatch' : ''}${reason ? ': ' + reason : ''}.`, 'shared');
  tellTenantRepair(t, ctx, 'Repair visit cancelled', `The repair visit on ${visitText(v)} has been cancelled. Your landlord will be in touch.`, `rep:${r.id}:cancel:${v.date}`);
  // RentWatch cancelling: what was paid for this visit is refunded in full, once a second staff member approves it.
  if (ctx.byStaff && o?.status === 'paid') {
    o.status = 'refund_requested'; o.closedAt = now(); o.refundKey = 'rep-refund:' + r.id + ':' + v.date;
    ctx.audit(`A full refund of ${gbp(o.amount)} was requested for the cancelled repair visit. A second RentWatch staff member checks it before it is sent.`);
    return { refundRequest: { amount: o.amount, intent: o.intent || null, key: o.refundKey, part } };
  }
  if (o?.status === 'paid') {
    const refund = v.date > T0();
    o.status = refund ? 'refunded' : 'kept'; o.closedAt = now();
    ctx.audit(refund ? `${gbp(o.amount)} refunded for the cancelled repair visit.` : `The ${gbp(o.amount)} fee is kept because the visit was cancelled on the day.`);
    if (refund && o.intent) return { refund: { amount: o.amount, intent: o.intent, key: 'rep-refund:' + r.id + ':' + v.date } };
  } else if (o?.status === 'awaiting_payment') o.status = 'unpaid';
}

// The tenant reports something that needs fixing. The landlord is told, and books it or replies.
export function tenantReportRepair(t, body, ctx) {
  if (t.status !== 'active') throw bad('Repairs can be reported while the tenancy is active.');
  const cat = oneOf(body.cat, REPAIR_CATS.map(x => x[0]), 'Choose what needs fixing.');
  const problem = need(body.problem, 'Describe the problem.', 1500);
  if (problem.length < 15) throw bad('Describe the problem in a sentence or two: where it is, what happens and since when.');
  if ((t.repairs || []).filter(r => r.status === 'reported').length >= 10) throw conflict('You have 10 reports waiting for your landlord. Add to one of those instead.');
  const urgent = body.urgent === true || body.urgent === '1';
  const id = uid(), ref = 'REP-' + id.slice(0, 8).toUpperCase();
  const r = { id, ref, cat, urgency: urgent ? 'urgent' : 'standard', problem, status: 'reported', trade: null, order: null, quote: null, visits: [], attendance: null,
    reported: { t: now(), by: t.tenant.name, times: str(body.times, 300) } };
  (t.repairs = t.repairs || []).push(r);
  ctx.audit(`Tenant reported a repair${urgent ? ' (urgent)' : ''}: ${repairLabel(cat).toLowerCase()}. ${problem}`, 'shared');
  notifyOwner(ctx.db, ctx.outbox, t.orgId, 'inventory', { tid: t.id, subject: `${urgent ? 'Urgent repair' : 'Repair'} reported by ${t.tenant.name}: ${repairLabel(cat).toLowerCase()}`,
    body: `${t.address}: ${problem} Open RentWatch to book it or reply.`, dedupe: 'repreport:' + id });
  return { id, ref };
}

// The landlord closes a report without booking through RentWatch, with a message the tenant sees.
export function closeRepairReport(t, body, ctx) {
  const r = findRep(t, body.repId);
  if (r.status !== 'reported') throw conflict('Only a reported repair that has not been booked can be closed this way.');
  const reply = need(body.reply, 'Write a message to the tenant: for example how and when it will be fixed.', 800);
  if (reply.length < 10) throw bad('Tell the tenant how and when it will be dealt with.');
  r.status = 'closed'; r.closed = now(); r.reply = { text: reply, t: now(), by: ctx.actor };
  ctx.audit(`Repair report closed by the landlord: ${reply}`, 'shared');
  tellTenantRepair(t, ctx, 'Reply about your repair', `Your landlord replied about the repair you reported (${repairLabel(r.cat).toLowerCase()}): ${reply}`, `rep:${r.id}:reply`);
}

export function tenantRepairAttendance(t, body, ctx) {
  const r = findRep(t, body.repId);
  if (!['booked', 'approved'].includes(r.status)) throw conflict('This visit is no longer booked.');
  const answer = oneOf(body.answer, ['confirmed', 'change'], 'Choose whether the time suits you.');
  const note = answer === 'change' ? need(body.note, 'Say which days or times would suit you.', 300) : '';
  r.attendance = { answer, note, t: now(), visit: repairVisit(r).date };
  ctx.audit(answer === 'confirmed' ? `Tenant confirmed access for the repair visit on ${visitText(repairVisit(r))}.` : `Tenant asked to move the repair visit: ${note}`, 'shared');
  notifyOwner(ctx.db, ctx.outbox, t.orgId, 'inventory', { tid: t.id, subject: `Repair: ${t.tenant.name} ${answer === 'confirmed' ? 'confirmed access' : 'asked to move the visit'}`, body: 'Open RentWatch to see the details.', dedupe: `repatt:${r.id}:${r.attendance.t}` });
}

/* ---------------- RentWatch staff: confirming, moving and refunding bookings ----------------
   The admin platform's Inventory & repairs section (Founder request, 31 Dec 2026). Staff confirm the slot the landlord
   chose or move it (with a reason); the tenant is told about a move the same way they were told about the booking.
   A refund on a booking RentWatch cancelled is settled here once the two-person approval is decided. */
export function staffScheduleInventory(t, body, ctx) {
  const i = findInv(t, body.invId);
  if (i.status !== 'booked') throw conflict('Only a booked inventory can be scheduled.');
  if (i.order?.status === 'awaiting_payment') throw conflict('This booking is not paid for yet.');
  const d = date(body.date, 'Choose a valid date.'), time = TIME(body.time);
  const moved = d !== i.date || time !== i.time, reason = str(body.reason, 300), before = whenText(i);
  if (moved) {
    if (d < T0()) throw bad('Choose today or a later date.');
    if (i.type === 'midterm' && d <= T0()) throw bad("Give the tenant at least 24 hours' notice: choose tomorrow or later.");
    if (!reason) throw bad('Give the reason for moving the appointment. The landlord and the tenant are told.');
    (i.history = i.history || []).push({ date: i.date, time: i.time, t: now(), by: ctx.actor, reason });
    Object.assign(i, { date: d, time, attendance: null });
  }
  i.confirmed = { t: now(), by: ctx.actor };
  ctx.audit(moved ? `${invLabel(i.type)} moved by RentWatch from ${before} to ${whenText(i)}: ${reason}.` : `${invLabel(i.type)} on ${whenText(i)} confirmed by RentWatch.`, 'shared');
  if (moved && i.tenantInvited && t.status === 'active') tellTenant(t, ctx, `${invLabel(i.type)} moved`, `The ${invLabel(i.type).toLowerCase()} has moved to ${whenText(i)}. Please confirm in RentWatch or ask for another time.`, `inv:${i.id}:${d}:${time}`);
  return { moved, before, when: whenText(i), label: invLabel(i.type), who: i.clerk ? `${i.clerk.name}${i.clerk.company ? ' (' + i.clerk.company + ')' : ''}` : 'the clerk' };
}

export function staffScheduleRepair(t, body, ctx) {
  const r = findRep(t, body.repId);
  if (!['booked', 'approved'].includes(r.status)) throw conflict('There is no visit booked for this repair.');
  if ((r.status === 'approved' ? r.quote.order : r.order)?.status === 'awaiting_payment') throw conflict('This visit is not paid for yet.');
  const v = repairVisit(r), window = oneOf(body.window, REPAIR_WINDOWS.map(x => x[0]), 'Choose a time of day.');
  const reason = str(body.reason, 300), before = visitText(v);
  const moved = String(body.date || '') !== v.date || window !== v.window;
  if (moved) {
    const d = visitDate(body.date, r.urgency);
    if (!reason) throw bad('Give the reason for moving the visit. The landlord and the tenant are told.');
    (r.history = r.history || []).push({ date: v.date, window: v.window, t: now(), by: ctx.actor, reason });
    Object.assign(r.status === 'approved' ? r.quote.visit : r, { date: d, window });
    r.attendance = null;
  }
  r.confirmed = { t: now(), by: ctx.actor };
  const nv = repairVisit(r);
  ctx.audit(moved ? `Repair visit moved by RentWatch from ${before} to ${visitText(nv)}: ${reason}.` : `Repair visit on ${visitText(nv)} confirmed by RentWatch.`, 'shared');
  if (moved) tellTenantRepair(t, ctx, 'Repair visit moved', `The repair visit about ${repairLabel(r.cat).toLowerCase()} has moved to ${visitText(nv)}.${r.access === 'tenant' ? ' Please confirm you can let them in, or ask for another time, in RentWatch.' : ' They will collect keys, so you do not need to be in, but you can ask for another time in RentWatch.'}`, `rep:${r.id}:${nv.date}:${nv.window}`);
  return { moved, before, when: visitText(nv), label: `Repair (${repairLabel(r.cat).toLowerCase()})`, who: r.trade ? `${r.trade.name} (${r.trade.company})` : 'the tradesperson' };
}

// A refund RentWatch owes because its staff cancelled a paid booking (terms B7: always in full, whatever the day). The
// second person checks the request; they can send it back to be corrected, never decline it (Founder, 31 Dec 2026).
// outcome: 'refunded' (sent, or simulated where no real payment was taken), 'approved' (approved but not sent: the
// refunds switch is off, or Stripe did not accept it yet), 'correct' (the second person sent it back to the requester),
// 'resubmitted' (the requester corrected it; it waits for a second person again). 'refund_refused' is an older state
// with the same meaning as 'refund_correcting'.
export const REFUND_OWED = ['refund_requested', 'refund_correcting', 'refund_approved', 'refund_refused'];
const REFUND_FROM = { refunded: ['refund_requested', 'refund_approved'], approved: ['refund_requested'], correct: ['refund_requested'], resubmitted: ['refund_correcting', 'refund_refused'] };
export function settleBookingRefund(t, { kind, itemId, part = 'order', outcome, refundId = null, simulated = false, note = '' }, ctx) {
  const item = kind === 'inventory' ? findInv(t, itemId) : findRep(t, itemId);
  const o = part === 'quote' ? item.quote?.order : item.order;
  if (!REFUND_FROM[outcome]) throw bad('Unknown refund outcome.');
  if (!o || !REFUND_FROM[outcome].includes(o.status)) return { ignored: true };
  const what = kind === 'inventory' ? invLabel(item.type).toLowerCase() : 'repair visit';
  const why = str(note, 500);
  if (outcome === 'refunded') {
    Object.assign(o, { status: 'refunded', closedAt: now(), ...(refundId ? { refund: refundId } : {}), ...(simulated ? { refundSimulated: true } : {}) });
    delete o.correction;
    ctx.audit(`${gbp(o.amount)} refunded for the ${what} RentWatch cancelled${simulated ? ' (demo: no money was taken, so none was sent)' : ''}.`, 'shared');
  } else if (outcome === 'approved') {
    o.status = 'refund_approved'; o.refundApprovedAt = now();
    delete o.correction;
    ctx.audit(`The full refund of ${gbp(o.amount)} for the cancelled ${what} was approved. It is sent once refunds can be sent${why ? ` (${why})` : ''}.`);
  } else if (outcome === 'correct') {
    o.status = 'refund_correcting'; o.correction = { t: now(), reason: why };
    ctx.audit(`The refund of ${gbp(o.amount)} for the cancelled ${what} was sent back to be corrected${why ? ': ' + why : ''}. The landlord is still refunded in full.`);
  } else {
    o.status = 'refund_requested';
    ctx.audit(`The corrected refund of ${gbp(o.amount)} for the cancelled ${what} is waiting for a second RentWatch staff member again${why ? ': ' + why : ''}.`);
  }
  return { status: o.status, amount: o.amount, what };
}

/* ---------------- rent insurance: policies and claims ----------------
   The landlord's own records about their cover. Nothing here is shared with the tenant, and an insurance
   payment is kept apart from the rent account: it never changes what the tenant owes. */
const ins = t => (t.insurance = t.insurance || { policies: [], claims: [] });
const days = (v, label, { optional = true, max = 365 } = {}) => {
  if (optional && (v === '' || v == null)) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > max) throw bad(`Enter ${label} as a number of days from 1 to ${max}.`);
  return n;
};
function cleanPolicy(body, prev = {}) {
  const p = { ...prev };
  p.provider = need(body.provider, 'Enter the insurer or provider.', 120);
  p.number = str(body.number, 60);
  p.type = oneOf(body.type || 'rent', POLICY_TYPES.map(x => x[0]), 'Choose the type of cover.');
  p.start = date(body.start, 'Enter the date cover starts.');
  p.end = optDate(body.end, 'Enter a valid end date, or leave it blank.');
  if (p.end && p.end < p.start) throw bad('The end date must be after the start date.');
  p.notifyDays = days(body.notifyDays, 'the notice period', { optional: false });
  p.lateExcessDays = days(body.lateExcessDays, 'the excess period');
  p.noPayDays = days(body.noPayDays, 'the final cut-off');
  if (p.lateExcessDays && p.lateExcessDays < p.notifyDays) throw bad('The excess period should be the same as or longer than the notice period.');
  if (p.noPayDays && p.noPayDays < (p.lateExcessDays || p.notifyDays)) throw bad('The final cut-off should be later than the other periods.');
  p.contactDays = days(body.contactDays, 'the tenant contact period', { max: 60 });
  p.monthlyLimit = money(body.monthlyLimit, 'Enter a valid monthly limit.', { min: 0, optional: true }) || null;
  p.maxMonths = body.maxMonths === '' || body.maxMonths == null ? null : (Number.isInteger(Number(body.maxMonths)) && Number(body.maxMonths) > 0 && Number(body.maxMonths) <= 36 ? Number(body.maxMonths) : (() => { throw bad('Enter the maximum months as a whole number up to 36.'); })());
  p.excess = money(body.excess, 'Enter a valid excess.', { min: 0, optional: true }) || 0;
  p.planApproval = body.planApproval === true || body.planApproval === '1';
  p.legalApproval = body.legalApproval === true || body.legalApproval === '1';
  p.reportTo = str(body.reportTo, 300);
  p.notes = str(body.notes, 1000);
  return p;
}
export function addPolicy(t, body, ctx) {
  if (!['draft', 'active'].includes(t.status)) throw bad('Add cover while the tenancy is being set up or is active.');
  const p = { id: uid(), ...cleanPolicy(body), added: now(), by: ctx.actor };
  ins(t).policies.push(p);
  ctx.audit(`Insurance recorded: ${p.provider}${p.number ? ' ' + p.number : ''}, from ${fD(p.start)}${p.end ? ' to ' + fD(p.end) : ''}. Notify within ${p.notifyDays} days of the first missed rent.`);
  return { id: p.id };
}
export function updatePolicy(t, body, ctx) {
  const list = ins(t).policies, i = list.findIndex(p => p.id === body.policyId);
  if (i < 0) throw bad('That policy was not found.');
  const { id, added, by } = list[i];
  list[i] = { id, added, by, ...cleanPolicy(body, list[i]) };
  ctx.audit(`Insurance details updated: ${list[i].provider}.`);
}
export function removePolicy(t, body, ctx) {
  const I = ins(t), p = I.policies.find(x => x.id === body.policyId);
  if (!p) throw bad('That policy was not found.');
  if (I.claims.some(c => c.policyId === p.id)) throw conflict('This policy has a claim recorded against it, so it is kept.');
  I.policies = I.policies.filter(x => x.id !== p.id);
  ctx.audit(`Insurance removed: ${p.provider}.`);
}

const findClaim = (t, id) => { const c = ins(t).claims.find(x => x.id === id); if (!c) throw bad('That claim was not found.'); return c; };
const logClaim = (c, ctx, text) => (c.log = c.log || []).push({ t: now(), by: ctx.actor, text });

// Records that the landlord notified the insurer, opening the claim for the current arrears.
export function notifyInsurer(t, body, ctx) {
  requireActive(t);
  const v = insuranceView(t);
  if (!v.first) throw bad('There is no shortfall to report.');
  if (!v.policy) throw bad(v.state === 'before_cover' ? 'The arrears began before this cover started, so it is unlikely to cover them.' : 'No rent cover was in force when the first payment fell short.');
  if (v.claim) throw conflict('The insurer has already been notified about these arrears.');
  const on = date(body.date, 'Enter the date you notified the insurer.');
  if (on > T0()) throw bad('The notification date cannot be in the future.');
  if (on < v.first) throw bad('The notification date cannot be before the first missed rent.');
  const method = oneOf(body.method, NOTIFY_METHODS.map(x => x[0]), 'Choose how you notified them.');
  const ref = need(body.reference, 'Enter the reference or claim number the insurer gave you, or how you can prove they received it.', 120);
  const due = addDays(v.first, v.policy.notifyDays), late = on > due;
  const c = { id: uid(), policyId: v.policy.id, first: v.first, status: 'notified', notified: { date: on, method, ref, note: str(body.note, 500), docId: str(body.docId, 40) || null, late, at: now(), by: ctx.actor },
    approvals: {}, payments: [], excess: 0, contacted: false, log: [] };
  logClaim(c, ctx, `Notified ${v.policy.provider} by ${method} on ${fD(on)} (reference ${ref}).${late ? ` This was after the ${v.policy.notifyDays}-day window that ended ${fD(due)}.` : ''}`);
  ins(t).claims.push(c);
  ctx.audit(`Insurer notified: ${v.policy.provider}, reference ${ref}, on ${fD(on)}${late ? ' (after the notice window)' : ' (within the notice window)'}. First missed rent ${fD(v.first)}.`);
  return { id: c.id, late };
}
export function claimApproval(t, body, ctx) {
  const c = findClaim(t, body.claimId), kind = oneOf(body.kind, ['plan', 'legal'], 'Choose what the insurer approved.');
  if (c.status === 'closed' || c.status === 'declined') throw conflict('This claim is no longer open.');
  const on = date(body.date, 'Enter the date of the approval.');
  if (on > T0()) throw bad('The approval date cannot be in the future.');
  c.approvals[kind] = { date: on, ref: str(body.reference, 120), note: str(body.note, 500), by: ctx.actor };
  logClaim(c, ctx, `Insurer approved ${kind === 'plan' ? 'a repayment plan' : 'instructing a solicitor'} on ${fD(on)}${c.approvals[kind].ref ? ' (' + c.approvals[kind].ref + ')' : ''}.`);
  ctx.audit(`Insurer approval recorded: ${kind === 'plan' ? 'repayment plan' : 'legal costs'}.`);
}
export function claimDecision(t, body, ctx) {
  const c = findClaim(t, body.claimId);
  if (c.status !== 'notified') throw conflict('A decision is already recorded for this claim.');
  const decision = oneOf(body.decision, ['accepted', 'declined'], 'Choose the insurer\'s decision.');
  const on = date(body.date, 'Enter the date of the decision.');
  if (on > T0()) throw bad('The decision date cannot be in the future.');
  c.status = decision; c.decision = { date: on, note: str(body.note, 800), by: ctx.actor };
  c.excess = decision === 'accepted' ? money(body.excess, 'Enter a valid excess.', { min: 0, optional: true }) : 0;
  logClaim(c, ctx, decision === 'accepted' ? `Claim accepted on ${fD(on)}${c.excess ? `, excess ${gbp(c.excess)}` : ''}.` : `Claim declined on ${fD(on)}${c.decision.note ? ': ' + c.decision.note : ''}.`);
  ctx.audit(`Insurance claim ${decision}.`);
}
// An insurer's payment to the landlord. Kept apart from the rent account: the tenant's balance is unchanged,
// because the insurer may have the right to recover it from them.
export function claimPayment(t, body, ctx) {
  const c = findClaim(t, body.claimId);
  if (c.status !== 'accepted') throw conflict('Record the insurer\'s acceptance before recording a payment.');
  const amount = money(body.amount, 'Enter the amount the insurer paid.');
  const on = date(body.date, 'Enter the date the payment arrived.');
  if (on > T0()) throw bad('The payment date cannot be in the future.');
  const ref = str(body.reference, 80);
  if (c.payments.some(x => x.date === on && x.amount === amount && x.ref === ref)) throw conflict('This insurer payment is already recorded.');
  c.payments.push({ id: uid(), date: on, amount, ref, by: ctx.actor, at: now() });
  logClaim(c, ctx, `Insurer paid ${gbp(amount)} on ${fD(on)}${ref ? ' (' + ref + ')' : ''}. The tenant's balance is unchanged.`);
  ctx.audit(`Insurance payment of ${gbp(amount)} recorded separately from rent. The tenant's balance is unchanged.`);
}
export function claimNote(t, body, ctx) {
  const c = findClaim(t, body.claimId), kind = oneOf(body.kind || 'note', ['note', 'contacted', 'insurer_informed'], 'Choose what to record.');
  const text = need(body.text, 'Write what happened.', 800);
  if (kind === 'contacted') c.contacted = true;
  logClaim(c, ctx, (kind === 'contacted' ? 'Tenant contacted: ' : kind === 'insurer_informed' ? 'Insurer informed: ' : '') + text);
}
export function closeClaim(t, body, ctx) {
  const c = findClaim(t, body.claimId);
  if (c.status === 'closed') throw conflict('This claim is already closed.');
  c.status = 'closed'; c.closed = { date: T0(), note: str(body.note, 500), by: ctx.actor };
  logClaim(c, ctx, `Claim closed${c.closed.note ? ': ' + c.closed.note : ''}.`);
  ctx.audit('Insurance claim closed.');
}
