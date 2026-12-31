// Staff capabilities: one matrix, checked first in every admin handler (docs/admin/PLAN.md, section 3.3; Founder
// decision D1, 31 Dec 2026). The eight working roles stay as they are (cases, queues and two-person rules depend on
// them) and two are added:
//   - owner: every capability. They still can't approve their own two-person request (src/server/ops.js approve).
//   - readonly: counts and masked lists only. No detail pages, no personal contact data, no money, no actions.
// Least privilege: a capability lists only the roles whose work needs it. Responses are shaped by role too: a field a
// role can't see is left out, never sent as null.
import { HttpError } from '../repo.js';

const DETAIL = ['support', 'rent', 'finance', 'reviewer', 'compliance', 'manager'];
export const CAN = {
  // Landlords (organisations)
  'landlords.list': [...DETAIL, 'readonly'],
  'landlords.detail': DETAIL,
  'landlords.money': ['finance', 'manager'], // MRR, arrears amounts, invoice and seat-payment amounts
  'landlords.billing': ['support', 'rent', 'finance', 'reviewer', 'manager'], // seats and seat payments (amounts need .money)
  'landlords.contact': ['support', 'rent', 'finance'], // unmask the owner's email (with a purpose)
  'landlords.resend_verification': ['support'],
  'landlords.end_sessions': ['support', 'manager'], // support only with a case
  'landlords.resync_seats': ['finance'],
  'landlords.mark_test': ['manager'],
  // Sign-ups in progress (website /start drafts)
  'onboarding.list': ['support', 'manager', 'finance', 'readonly'],
  // Tenants (one row per tenancy's tenant)
  'tenants.list': [...DETAIL, 'readonly'],
  'tenants.detail': DETAIL,
  'tenants.ledger': ['rent', 'support', 'reviewer', 'finance'], // the Tenancy tab and balances, behind a purpose
  'tenants.contact': ['rent', 'support'], // unmask the tenant's email (with a purpose)
  'tenants.resend_invitation': ['support'],
  'tenants.end_sessions': ['support', 'manager'], // support only with a case
  // Purpose windows, notes
  'access.open': ['support', 'rent', 'finance', 'reviewer', 'compliance'],
  'notes.read': DETAIL,
  'notes.write': ['support', 'rent', 'finance', 'manager'],
  'notes.delete_any': ['manager'],
  // Dashboard: everyone signed in sees it; each tile and needs-attention source also needs its own capability.
  'dashboard.read': ['support', 'rent', 'verification', 'finance', 'reviewer', 'engineering', 'manager', 'compliance', 'readonly'],
  // Support inbox (Session B). Reading is also scoped by team like cases (support → support; rent → rent; finance →
  // finance; payments → rent and finance; reviewers see every team). Reviewers read, they don't reply.
  'support.read': ['support', 'rent', 'finance', 'reviewer'],
  'support.reply': ['support', 'rent', 'finance'], // reply, note, assign, tag, priority, solve, reopen, escalate
  'support.log_email': ['support'],
  // Cross-landlord tenancies list (masked; balances need tenants.ledger).
  'tenancies.list': DETAIL,
  // System → Health and jobs. Retrying a job stays engineering and manager (console.retryJob).
  'system.health': ['engineering', 'manager', 'compliance'],
  // Global search (the same masking rules as Landlords and Tenants).
  'search.global': DETAIL,
  // Inventory and repairs (Founder request, 31 Dec 2026): bookings and repair requests from every landlord, worked by
  // the operations roles. D1 maps the Founder's "ops" to rent + support, so those two read, act and see the landlord's
  // contact details (behind a purpose window prefilled with "an inventory or repair booking"); managers too, because the
  // Founder named them. Finance reads the list for payment states and refund approvals but sees no contact details and
  // changes nothing. Readonly, verification, engineering, compliance and reviewers have no reason to see bookings.
  'inventory.read': ['support', 'rent', 'finance', 'manager'],
  'inventory.manage': ['support', 'rent', 'manager'], // acknowledge, assign, schedule, start, complete, cancel, link a conversation
  'inventory.contact': ['support', 'rent', 'manager'], // the landlord's contact details; the tenant's only when the tenant gives access
  // Opening a tenant's repair photos and inventory reports from a booking is part of inventory.manage (CLO C4, 31 Dec
  // 2026: finance reads bookings for payment states, not tenants' files).
  // Sending a staff-cancellation refund that two people already approved but that couldn't be sent then (the refunds
  // switch was off): the people who decide refunds.
  'inventory.refund': ['finance', 'manager'],
};

const rolesOf = s => (Array.isArray(s?.roles) ? s.roles : String(s?.roles || '').split(',')).filter(Boolean);
export function can(s, cap) {
  if (!CAN[cap]) throw new Error(`Unknown capability ${cap}`);
  const rs = rolesOf(s);
  return rs.includes('owner') || CAN[cap].some(r => rs.includes(r));
}
// Every capability the person holds (for the console's menus and buttons; the server checks again on each call).
export const capabilities = s => Object.keys(CAN).filter(c => can(s, c));
const WHAT = {
  'landlords.list': 'Landlords', 'landlords.detail': 'landlord records', 'landlords.money': 'money figures', 'landlords.billing': 'billing and seats',
  'landlords.contact': 'contact details', 'landlords.resend_verification': 'resending verification emails', 'landlords.end_sessions': 'ending sessions',
  'landlords.resync_seats': 'seat re-syncs', 'landlords.mark_test': 'marking test accounts', 'onboarding.list': 'sign-ups in progress',
  'tenants.list': 'Tenants', 'tenants.detail': 'tenant records', 'tenants.ledger': 'rent accounts', 'tenants.contact': 'contact details',
  'tenants.resend_invitation': 'resending invitations', 'tenants.end_sessions': 'ending sessions', 'access.open': 'opening personal records',
  'notes.read': 'staff notes', 'notes.write': 'adding notes', 'notes.delete_any': "deleting colleagues' notes", 'dashboard.read': 'the dashboard',
  'support.read': 'support conversations', 'support.reply': 'replying to customers', 'support.log_email': 'logging emails', 'tenancies.list': 'the tenancies list',
  'system.health': 'service health', 'search.global': 'search',
  'inventory.read': 'inventory and repair requests', 'inventory.manage': 'handling inventory and repair requests', 'inventory.contact': 'contact details for bookings', 'inventory.refund': 'sending approved booking refunds',
};
// Throws 401/403 like ops.requireStaff, then 403 when the role lacks the capability.
export function need(ops, s, cap) {
  ops.requireStaff(s);
  if (!can(s, cap)) throw new HttpError(403, `Your role doesn't include ${WHAT[cap] || cap}.`);
  return s;
}
