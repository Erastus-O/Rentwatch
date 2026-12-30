// The tenant platform (Founder, 30 Dec 2026): Dashboard, Rent account and Settings. What the Dashboard shows is worked
// out here, from the tenant's own /api/state, so the browser and the tests agree: the three figures (paid to date, owed
// now, next rent) and the short list of things the tenant has to do, each with one action.
import { bal, received, nextDue, gbp, fD, depositSummary } from './domain.js';
import { TENANT_EDIT } from './verification.js';

// Paid to date: every payment on the account, less any payment that was reversed. Owed now: the balance, never below
// £0 (a credit is shown as credit). Next rent: the next due date and the monthly rent.
export function tenantFigures(t) {
  const b = bal(t), ended = t.status === 'returned' || t.status === 'archived';
  return { paid: received(t), owed: Math.max(0, b), credit: Math.max(0, -b), nextDue: ended ? null : nextDue(t), rent: t.rent };
}

// Checks counted in "x of y done": the required ones, and any optional one the tenant finished. A step the landlord
// asked about again (requested, disputed) is not done.
export function checksProgress(v) {
  const counted = (v?.checks || []).filter(c => c.required || c.state === 'submitted');
  const done = counted.filter(c => c.state === 'submitted' && !['requested', 'disputed'].includes(c.review)).length;
  return { done, total: counted.length };
}
const needsWork = c => (c.required && c.state !== 'submitted') || c.review === 'requested' || c.review === 'disputed';

// Kinds of tenant notification that ask for money; the payment task covers them while rent is owed.
const MONEY_NOTICES = ['shortfall', 'notReceived', 'reminder'];

// What the tenant must do now. Each task: { key, title, detail, action, to, anchor, primary }.
//   to: the page the action opens ('checks', 'rent-account', 'dashboard'); anchor: the section on that page;
//   action 'pay' on the Dashboard opens the payment form.
export function tenantTasks(S) {
  const t = S?.tenancy;
  if (!t || t.setupWaiting) return [];
  const out = [];
  if (t.locked) {
    const v = S.verification;
    if (!v) return [];
    const j = v.journey, p = checksProgress(v), editable = TENANT_EDIT.includes(v.stage);
    const asked = v.stage === 'evidence_requested' || v.checks.some(c => c.review === 'requested' || c.review === 'disputed');
    if (editable && v.checks.some(needsWork)) out.push({ key: 'checks', title: asked ? 'Add what your landlord asked for' : 'Complete your checks', detail: `${p.done} of ${p.total} done`, action: 'Complete checks', to: 'checks' });
    else if (v.canSubmit) out.push({ key: 'send', title: 'Send your checks to your landlord', detail: `${p.done} of ${p.total} done`, action: 'Review and send', to: 'checks' });
    if (j && !j.agreed && (j.canSign || j.agreement?.needsResign)) out.push({ key: 'sign', title: j.agreement?.needsResign ? 'Sign the updated tenancy agreement' : 'Sign your tenancy agreement', detail: 'Read it, then tick to sign', action: 'Read and sign', to: 'checks' });
    if (j && (j.canPayDeposit || j.canPayRent)) {
      const parts = [j.canPayDeposit && `${gbp(j.deposit.amount)} deposit`, j.canPayRent && `${gbp(j.rent.amount)} first month’s rent`].filter(Boolean);
      out.push({ key: 'pay-start', title: j.canPayDeposit && j.canPayRent ? 'Pay your deposit and first month’s rent' : j.canPayDeposit ? 'Pay your deposit' : 'Pay your first month’s rent', detail: parts.join(' and '), action: 'Pay', to: 'checks' });
    }
    if (j && j.rentWaiting) out.push({ key: 'pay-first-wait', title: 'Pay your first month’s rent', detail: `${gbp(j.rent.amount)}. Your landlord is setting up rent payments in RentWatch; you can pay here once they have.`, action: 'See details', to: 'checks' });
    if (j && j.agreed && j.inventory?.document && !(j.inventory.comments || []).length) out.push({ key: 'inventory', title: 'Read your check-in inventory', detail: 'Comment if anything is wrong or missing', action: 'Read it', to: 'checks' });
    if (['declined', 'lapsed', 'conditional'].includes(v.stage) && v.decision && !out.length) out.push({ key: 'decision', title: 'See your landlord’s decision', detail: fD(new Date(v.decision.at).toISOString().slice(0, 10)), action: 'See decision', to: 'checks' });
  } else {
    const ended = t.status === 'returned' || t.status === 'archived';
    const f = tenantFigures(t), pay = t.pay || {};
    if (!ended && f.owed > 0) out.push({ key: 'pay', title: `Pay ${gbp(f.owed)} owed`, detail: 'Our statement shows this outstanding', action: pay.enabled ? 'Pay now' : 'Tell us you’ve paid', to: 'dashboard', pay: true });
    if (!ended && (t.plans || []).some(x => x.status === 'proposed' && x.by !== 'tenant')) out.push({ key: 'plan', title: 'Reply to your landlord’s repayment plan', detail: 'Accept it or suggest another', action: 'See the plan', to: 'rent-account', anchor: 'tplan' });
    const ds = t.deposit > 0 ? depositSummary(t) : null;
    if (ds?.status === 'proposed') out.push({ key: 'deposit', title: 'Reply to your deposit return', detail: `${gbp(ds.toTenant)} back to you`, action: 'See the proposal', to: 'rent-account', anchor: 'dep-h' });
    for (const i of (t.inventories || []).slice().reverse()) {
      if (i.status === 'booked' && i.tenantInvited && !i.attendance) out.push({ key: 'inv-' + i.id, title: 'Confirm the inventory visit', detail: `${fD(i.date)} at ${i.time}`, action: 'Reply', to: 'rent-account', anchor: 'inventory' });
      if (i.status === 'completed' && !i.tenantResponse) out.push({ key: 'inv-' + i.id, title: 'Check your inventory report', detail: 'Agree with it or add comments', action: 'Check it', to: 'rent-account', anchor: 'inventory' });
    }
    for (const r of (t.repairs || []).slice().reverse()) {
      if (['booked', 'approved'].includes(r.status) && r.access === 'tenant' && r.visit && !(r.attendance && r.attendance.visit === r.visit.date)) out.push({ key: 'rep-' + r.id, title: 'Confirm the repair visit', detail: fD(r.visit.date), action: 'Reply', to: 'dashboard', anchor: 'repairs' });
    }
    const unread = (t.notices || []).filter(n => !n.read && !(f.owed > 0 && MONEY_NOTICES.includes(n.kind)));
    if (!ended && unread.length) out.push({ key: 'messages', title: unread.length === 1 ? 'Read your new message' : `Read your ${unread.length} new messages`, detail: unread[unread.length - 1].title, action: 'Read', to: 'rent-account', anchor: 'messages' });
  }
  return out;
}

// What the waiting dashboard says when there is nothing to do (verification: who has it now).
export function waitingLine(S) {
  const v = S?.verification;
  if (!S?.tenancy?.locked || !v) return null;
  if (v.stage === 'submitted') return 'Your landlord is reviewing your checks.';
  if (v.stage === 'approved' || v.stage === 'signed') return 'Your landlord is arranging the tenancy agreement.';
  if (v.stage === 'agreed') return 'Your rent account opens once your payments are confirmed.';
  return null;
}

// The tenant's pages, from the address bar or a saved view. Older links still land: #account (the old rent account)
// opens the Rent account; anything else that isn't a tenant page (a landlord page from the same browser) opens the
// Dashboard.
export const TENANT_VIEWS = ['dashboard', 'rent-account', 'settings', 'checks', 'homes', 'applications'];
export const tenantPage = v => (v === 'account' ? 'rent-account' : TENANT_VIEWS.includes(v) ? v : 'dashboard');
// Return addresses from the payment and identity providers open the page that finishes them.
export const returnPage = hash => (/^(verify-return|(deposit|pay)-(return|cancelled))$/.test(hash) ? 'checks' : /^home\?dd=/.test(hash) ? 'rent-account' : null);
// Where the tenant's checks are, in the tenant's words (the landlord's stage names say "your review").
export const CHECKS_STAGE = {
  awaiting_tenant: 'Not started', in_progress: 'In progress', submitted: 'Sent to your landlord', evidence_requested: 'Your landlord asked for more evidence',
  conditional: 'Your landlord set a condition', declined: 'Declined', lapsed: 'Lapsed', approved: 'Approved', signed: 'Approved', agreed: 'Signed by you and your landlord',
};

// The tenancy's status in one line, in the tenant's words (Settings, Personal details; Founder, 30 Dec 2026).
export function tenancyStatus(S) {
  const t = S?.tenancy;
  if (!t) return '';
  if (t.setupWaiting) return 'Your landlord is finishing the set-up';
  if (t.locked) {
    const v = S.verification, j = v?.journey, st = v?.stage || t.verify?.stage;
    if (['awaiting_tenant', 'in_progress'].includes(st)) return 'Checks in progress';
    if (st === 'evidence_requested') return 'Checks in progress: your landlord asked for more evidence';
    if (st === 'submitted') return 'With your landlord for review';
    if (['approved', 'signed'].includes(st)) return j && !j.agreed && (j.canSign || j.agreement?.needsResign) ? 'Agreement to sign' : 'Approved: your landlord is arranging the agreement';
    if (st === 'agreed') return j && (j.canPayDeposit || j.canPayRent) ? (j.canPayDeposit && j.canPayRent ? 'Deposit and first rent to pay' : j.canPayDeposit ? 'Deposit to pay' : 'First rent to pay') : j?.rentWaiting ? 'First rent: waiting for your landlord to set up payments' : 'Payments being confirmed';
    return CHECKS_STAGE[st] || 'Checks in progress';
  }
  if (t.status === 'returned' || t.status === 'archived') return 'Ended';
  if (t.status === 'draft') return 'Being set up';
  if (t.ending && t.ending.status === 'scheduled') return `Ending on ${fD(t.ending.end)}`;
  return 'Active';
}

// The tenant's document checks and their state: Done, Added (the step still to finish), Needed, Asked for again or
// Optional. Uploads only while the checks can be changed (TENANT_EDIT); afterwards the state only.
export function documentChecks(S) {
  const t = S?.tenancy, v = t?.locked ? S.verification : null;
  const list = v ? v.checks : t?.verified?.checks || [];
  const editable = !!v && TENANT_EDIT.includes(v.stage);
  // The same steps take uploads as on the checks page (web/verification.jsx TenantStep): not Identity on the Stripe
  // route, nor a guarantor's documents in the full journey until there are some.
  const uploads = c => c.evidence && !(c.kind === 'identity' && v?.identity?.route === 'stripe') && !(v?.journey && c.kind === 'guarantor' && !c.docCount);
  return list.filter(c => c.evidence).map(c => ({
    kind: c.kind, label: c.label, docCount: c.docCount || 0,
    status: c.review === 'requested' || c.review === 'disputed' ? 'Asked for again' : c.state === 'submitted' ? 'Done' : c.docCount ? 'Added' : c.required ? 'Needed' : 'Optional',
    canUpload: editable && uploads(c),
  }));
}
