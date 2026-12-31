// The admin platform's sections (docs/admin/PLAN.md; Founder approval "Approve and build", 31 Dec 2026). Phase 1,
// Session A: the list contract (lists.js), the capability matrix (policy.js), purpose windows and masking
// (privacy.js), Landlords, Tenants and staff notes. Session B: the Dashboard (dashboard.js), the Support inbox
// (support.js, with the customer's Help routes on the app host), readable approvals (approvals.js), job runs and System
// health (health.js), the cross-landlord tenancies list (tenancies.js) and the global search (search.js).
//
// Every route is staff-only and served on the admin host only (STAFF_API in app.js). Every read of a person-level
// record and every change writes the staff audit (ops_audit), with the purpose where one applies.
import { makeData } from './data.js';
import { makePrivacy, PURPOSES } from './privacy.js';
import { makeNotes } from './notes.js';
import { makeLandlords } from './landlords.js';
import { makeTenants } from './tenants.js';
import { makeSupport } from './support.js';
import { makeHealth, makeJobs } from './health.js';
import { makeApprovals } from './approvals.js';
import { makeDashboard } from './dashboard.js';
import { makeTenancies } from './tenancies.js';
import { makeSearch } from './search.js';
import { makeRequests } from './requests.js';
import { FULFIL } from './privacy.js';
import { need, capabilities } from './policy.js';
export { SCHEMA as PRIVACY_SCHEMA } from './privacy.js';
export { SCHEMA as NOTES_SCHEMA } from './notes.js';
export { SCHEMA as SUPPORT_SCHEMA } from './support.js';
export { SCHEMA as JOBS_SCHEMA, makeJobs } from './health.js';
export { SCHEMA as REQUESTS_SCHEMA } from './requests.js';

// Sections of the console's navigation and who sees each (the server checks again on every route).
export function sections(s, { workspaces = [], lettings = false } = {}) {
  const caps = new Set(capabilities(s)), ws = new Set(workspaces);
  const roles = Array.isArray(s.roles) ? s.roles : String(s.roles).split(',');
  const onlyReadonly = roles.every(r => r === 'readonly');
  return [
    'dashboard',
    !onlyReadonly && 'support',
    caps.has('landlords.list') && 'landlords',
    caps.has('tenants.list') && 'tenants',
    caps.has('inventory.read') && 'inventory',
    ws.has('developments') && 'developers',
    ws.has('investors') && 'investors',
    lettings && 'lettings',
    ws.has('finance') && 'finance',
    (ws.has('controls') || caps.has('system.health')) && 'system',
  ].filter(Boolean);
}

export function makeAdmin(db, { ops, con, billing, outbox, viewLog, paymentEnv = 'test', demo = false, clock, hooks = {}, sealer, appUrl = '', jobs = null, log = () => {}, repo = null, commands = null, stripe = null, documents = null }) {
  const data = makeData(db, { env: paymentEnv, clock });
  let landlords, tenants, requests = null;
  const exists = (kind, id) => (kind === 'landlord' ? landlords.exists(id) : kind === 'tenant' ? tenants.exists(id) : kind === 'request' ? !!requests?.exists(id) : false);
  const privacy = makePrivacy(db, { ops, exists, clock, fulfilRef: (...a) => !!requests?.fulfilRef(...a) });
  const notes = makeNotes(db, { ops, exists, clock });
  const support = makeSupport(db, { ops, outbox, sealer, appUrl, clock, hooks });
  landlords = makeLandlords(db, { ops, data, privacy, billing, outbox, hooks, demo, inbox: support });
  tenants = makeTenants(db, { ops, data, privacy, con, hooks: { ...hooks, viewLog }, outbox, inbox: support });
  const J = jobs || makeJobs(db, { clock, log });
  const health = makeHealth(db, { ops, jobs: J, mailer: outbox?.mailer, clock });
  const approvals = makeApprovals(db, { ops, clock });
  const dashboard = makeDashboard(db, { ops, data, support, health, approvals, demo, clock, requests: () => requests });
  const tenancies = makeTenancies(db, { ops, data, demo });
  const search = makeSearch(db, { ops, data, support });
  // Inventory & repairs (needs the tenancy store and the landlord's own commands, which the app passes in).
  if (repo && commands) requests = makeRequests(db, { ops, privacy, repo, commands, stripe, documents, outbox, support, viewLog, paymentEnv, demo, clock, appUrl, sendNow: hooks.sendNow });

  function openAccess(s, body) {
    // Fulfilling a booking: the inventory.contact holders, with the booking's reference (privacy.open checks it).
    if (body?.purpose === FULFIL) { need(ops, s, 'inventory.contact'); return privacy.open(s, body); }
    need(ops, s, 'access.open');
    // Opening a window needs the capability that the window unlocks for that kind of record.
    if (body?.subjectKind === 'tenant') need(ops, s, 'tenants.detail');
    if (body?.subjectKind === 'landlord') need(ops, s, 'landlords.detail');
    return privacy.open(s, body || {});
  }
  return { data, privacy, notes, landlords, tenants, support, health, jobs: J, approvals, dashboard, tenancies, search, requests, openAccess, purposes: PURPOSES };
}

// Routes. `sroute` is app.js's staff route helper (admin host only, staff session attached).
export function mountAdmin({ sroute, A }) {
  const L = A.landlords, T = A.tenants;
  sroute('GET', '/api/v1/ops/landlords', ({ staff: s, url }) => L.list(s, url.searchParams));
  sroute('GET', '/api/v1/ops/onboarding-drafts', ({ staff: s, url }) => L.drafts(s, url.searchParams));
  sroute('GET', '/api/v1/ops/landlords/:id', ({ staff: s, params }) => L.detail(s, params.id));
  sroute('GET', '/api/v1/ops/landlords/:id/tenancies', ({ staff: s, params }) => L.tenancies(s, params.id));
  sroute('GET', '/api/v1/ops/landlords/:id/billing', ({ staff: s, params }) => L.billing(s, params.id));
  sroute('GET', '/api/v1/ops/landlords/:id/activity', ({ staff: s, params }) => L.activity(s, params.id));
  sroute('GET', '/api/v1/ops/landlords/:id/support', ({ staff: s, params }) => L.support(s, params.id));
  sroute('GET', '/api/v1/ops/landlords/:id/contact', ({ staff: s, params }) => L.contact(s, params.id));
  sroute('POST', '/api/v1/ops/landlords/:id/resend-verification', ({ staff: s, params }) => L.resendVerification(s, params.id));
  sroute('POST', '/api/v1/ops/landlords/:id/end-sessions', ({ staff: s, params, body }) => L.endSessions(s, params.id, body));
  sroute('POST', '/api/v1/ops/landlords/:id/resync-seats', ({ staff: s, params }) => L.resyncSeats(s, params.id));
  sroute('POST', '/api/v1/ops/landlords/:id/mark-test', ({ staff: s, params, body }) => L.markTest(s, params.id, body));
  sroute('GET', '/api/v1/ops/tenants', ({ staff: s, url }) => T.list(s, url.searchParams));
  sroute('GET', '/api/v1/ops/tenants/:id', ({ staff: s, params }) => T.detail(s, params.id));
  sroute('GET', '/api/v1/ops/tenants/:id/tenancy', ({ staff: s, params }) => T.tenancy(s, params.id));
  sroute('GET', '/api/v1/ops/tenants/:id/invitations', ({ staff: s, params }) => T.invitations(s, params.id));
  sroute('GET', '/api/v1/ops/tenants/:id/support', ({ staff: s, params }) => T.support(s, params.id));
  sroute('GET', '/api/v1/ops/tenants/:id/contact', ({ staff: s, params }) => T.contact(s, params.id));
  sroute('POST', '/api/v1/ops/tenants/:id/resend-invitation', ({ staff: s, params }) => T.resendInvitation(s, params.id));
  sroute('POST', '/api/v1/ops/tenants/:id/end-sessions', ({ staff: s, params, body }) => T.endSessions(s, params.id, body));
  sroute('POST', '/api/v1/ops/access', ({ staff: s, body }) => A.openAccess(s, body));
  sroute('GET', '/api/v1/ops/notes', ({ staff: s, url }) => A.notes.list(s, url.searchParams.get('subject')));
  sroute('POST', '/api/v1/ops/notes', ({ staff: s, body }) => A.notes.add(s, body));
  sroute('POST', '/api/v1/ops/notes/:id/delete', ({ staff: s, params, body }) => A.notes.remove(s, params.id, body));
  // Session B: Dashboard, Support inbox, readable approvals, health, tenancies, search.
  sroute('GET', '/api/v1/ops/dashboard', ({ staff: s, url }) => A.dashboard.view(s, Object.fromEntries(url.searchParams)));
  const SP = A.support;
  sroute('GET', '/api/v1/ops/conversations', ({ staff: s, url }) => SP.list(s, url.searchParams));
  sroute('POST', '/api/v1/ops/conversations', ({ staff: s, body }) => SP.logEmail(s, body), { bodyLimit: 16 * 1024 });
  sroute('GET', '/api/v1/ops/conversations/:id', ({ staff: s, params }) => SP.detail(s, params.id));
  sroute('POST', '/api/v1/ops/conversations/:id/reply', ({ staff: s, params, body }) => SP.reply(s, params.id, body), { bodyLimit: 16 * 1024 });
  sroute('POST', '/api/v1/ops/conversations/:id/note', ({ staff: s, params, body }) => SP.note(s, params.id, body), { bodyLimit: 16 * 1024 });
  sroute('POST', '/api/v1/ops/conversations/:id/assign', ({ staff: s, params, body }) => SP.assign(s, params.id, body));
  sroute('POST', '/api/v1/ops/conversations/:id/status', ({ staff: s, params, body }) => SP.setStatus(s, params.id, body));
  sroute('POST', '/api/v1/ops/conversations/:id/priority', ({ staff: s, params, body }) => SP.setPriority(s, params.id, body));
  sroute('POST', '/api/v1/ops/conversations/:id/tags', ({ staff: s, params, body }) => SP.setTags(s, params.id, body));
  sroute('POST', '/api/v1/ops/conversations/:id/escalate', ({ staff: s, params, body }) => SP.escalate(s, params.id, body));
  sroute('GET', '/api/v1/ops/approvals', ({ staff: s, url }) => A.approvals.list(s, { status: url.searchParams.get('status') || 'pending' }));
  sroute('POST', '/api/v1/ops/approvals/:id/decide', ({ staff: s, params, body }) => A.approvals.decide(s, params.id, body));
  sroute('GET', '/api/v1/ops/health', ({ staff: s }) => A.health.view(s));
  sroute('GET', '/api/v1/ops/tenancies', ({ staff: s, url }) => A.tenancies.list(s, url.searchParams));
  sroute('GET', '/api/v1/ops/find', ({ staff: s, url }) => A.search.find(s, url.searchParams.get('q')));
  // Inventory & repairs (Founder request, 31 Dec 2026).
  const R = A.requests;
  if (!R) return;
  sroute('GET', '/api/v1/ops/requests', ({ staff: s, url }) => R.list(s, url.searchParams));
  sroute('GET', '/api/v1/ops/requests/:id', ({ staff: s, params }) => R.detail(s, params.id));
  sroute('GET', '/api/v1/ops/requests/:id/landlord-contact', ({ staff: s, params }) => R.landlordContact(s, params.id));
  sroute('GET', '/api/v1/ops/requests/:id/tenant-contact', ({ staff: s, params }) => R.tenantContact(s, params.id));
  sroute('GET', '/api/v1/ops/requests/:id/files/:doc', ({ staff: s, params }) => R.file(s, params.id, params.doc));
  sroute('POST', '/api/v1/ops/requests/:id/acknowledge', ({ staff: s, params, body }) => R.acknowledge(s, params.id, body));
  sroute('POST', '/api/v1/ops/requests/:id/assign', ({ staff: s, params, body }) => R.assign(s, params.id, body));
  sroute('POST', '/api/v1/ops/requests/:id/schedule', ({ staff: s, params, body }) => R.schedule(s, params.id, body));
  sroute('POST', '/api/v1/ops/requests/:id/start', ({ staff: s, params, body }) => R.start(s, params.id, body));
  sroute('POST', '/api/v1/ops/requests/:id/complete', ({ staff: s, params, body }) => R.complete(s, params.id, body), { bodyLimit: 7 * 1024 * 1024 });
  sroute('POST', '/api/v1/ops/requests/:id/cancel', ({ staff: s, params, body }) => R.cancel(s, params.id, body));
  sroute('POST', '/api/v1/ops/requests/:id/link-conversation', ({ staff: s, params, body }) => R.link(s, params.id, body));
  sroute('POST', '/api/v1/ops/requests/:id/conversation', ({ staff: s, params, body }) => R.converse(s, params.id, body), { bodyLimit: 16 * 1024 });
  sroute('POST', '/api/v1/ops/requests/:id/refund/correct', ({ staff: s, params, body }) => R.correctRefund(s, params.id, body));
  sroute('POST', '/api/v1/ops/requests/:id/refund/send', ({ staff: s, params }) => R.sendRefund(s, params.id));
}

// The customer's side of support, on the app host (landlord and tenant sessions): Help → Contact RentWatch.
export function mountSupportCustomer({ route, A }) {
  const SP = A.support;
  route('GET', '/api/support/conversations', ({ user }) => SP.customerList(user));
  route('GET', '/api/support/conversations/:id', ({ user, params }) => SP.customerGet(user, params.id));
  route('POST', '/api/support/conversations', ({ user, body }) => SP.customerCreate(user, body), { bodyLimit: 12 * 1024 });
  route('POST', '/api/support/conversations/:id/reply', ({ user, params, body }) => SP.customerReply(user, params.id, body), { bodyLimit: 12 * 1024 });
}

// The new write routes (the audit walk in test/admin-routes.test.js calls each and expects an ops_audit row).
export const WRITE_ROUTES = [
  'POST /api/v1/ops/landlords/:id/resend-verification', 'POST /api/v1/ops/landlords/:id/end-sessions', 'POST /api/v1/ops/landlords/:id/resync-seats',
  'POST /api/v1/ops/landlords/:id/mark-test', 'POST /api/v1/ops/tenants/:id/resend-invitation', 'POST /api/v1/ops/tenants/:id/end-sessions',
  'POST /api/v1/ops/access', 'POST /api/v1/ops/notes', 'POST /api/v1/ops/notes/:id/delete',
  'POST /api/v1/ops/conversations', 'POST /api/v1/ops/conversations/:id/reply', 'POST /api/v1/ops/conversations/:id/note', 'POST /api/v1/ops/conversations/:id/assign',
  'POST /api/v1/ops/conversations/:id/status', 'POST /api/v1/ops/conversations/:id/priority', 'POST /api/v1/ops/conversations/:id/tags', 'POST /api/v1/ops/conversations/:id/escalate',
  'POST /api/v1/ops/approvals/:id/decide',
  'POST /api/v1/ops/requests/:id/acknowledge', 'POST /api/v1/ops/requests/:id/assign', 'POST /api/v1/ops/requests/:id/schedule', 'POST /api/v1/ops/requests/:id/start',
  'POST /api/v1/ops/requests/:id/complete', 'POST /api/v1/ops/requests/:id/cancel', 'POST /api/v1/ops/requests/:id/link-conversation', 'POST /api/v1/ops/requests/:id/conversation',
  'POST /api/v1/ops/requests/:id/refund/correct', 'POST /api/v1/ops/requests/:id/refund/send',
];
