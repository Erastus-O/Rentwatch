// The admin platform's sections (docs/admin/PLAN.md; Founder approval "Approve and build", 31 Dec 2026). Phase 1,
// Session A: the list contract (lists.js), the capability matrix (policy.js), purpose windows and masking
// (privacy.js), Landlords, Tenants and staff notes. Session B adds the Dashboard, the Support inbox and System health
// as further modules mounted here in the same way.
//
// Every route is staff-only and served on the admin host only (STAFF_API in app.js). Every read of a person-level
// record and every change writes the staff audit (ops_audit), with the purpose where one applies.
import { makeData } from './data.js';
import { makePrivacy, PURPOSES } from './privacy.js';
import { makeNotes } from './notes.js';
import { makeLandlords } from './landlords.js';
import { makeTenants } from './tenants.js';
import { need, capabilities } from './policy.js';
export { SCHEMA as PRIVACY_SCHEMA } from './privacy.js';
export { SCHEMA as NOTES_SCHEMA } from './notes.js';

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
    ws.has('developments') && 'developers',
    ws.has('investors') && 'investors',
    lettings && 'lettings',
    ws.has('finance') && 'finance',
    ws.has('controls') && 'system',
  ].filter(Boolean);
}

export function makeAdmin(db, { ops, con, billing, outbox, viewLog, paymentEnv = 'test', demo = false, clock, hooks = {} }) {
  const data = makeData(db, { env: paymentEnv, clock });
  let landlords, tenants;
  const exists = (kind, id) => (kind === 'landlord' ? landlords.exists(id) : kind === 'tenant' ? tenants.exists(id) : false);
  const privacy = makePrivacy(db, { ops, exists, clock });
  const notes = makeNotes(db, { ops, exists, clock });
  landlords = makeLandlords(db, { ops, data, privacy, billing, outbox, hooks, demo });
  tenants = makeTenants(db, { ops, data, privacy, con, hooks: { ...hooks, viewLog }, outbox });

  function openAccess(s, body) {
    need(ops, s, 'access.open');
    // Opening a window needs the capability that the window unlocks for that kind of record.
    if (body?.subjectKind === 'tenant') need(ops, s, 'tenants.detail');
    if (body?.subjectKind === 'landlord') need(ops, s, 'landlords.detail');
    return privacy.open(s, body || {});
  }
  return { data, privacy, notes, landlords, tenants, openAccess, purposes: PURPOSES };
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
}

// The new write routes (the audit walk in test/admin-routes.test.js calls each and expects an ops_audit row).
export const WRITE_ROUTES = [
  'POST /api/v1/ops/landlords/:id/resend-verification', 'POST /api/v1/ops/landlords/:id/end-sessions', 'POST /api/v1/ops/landlords/:id/resync-seats',
  'POST /api/v1/ops/landlords/:id/mark-test', 'POST /api/v1/ops/tenants/:id/resend-invitation', 'POST /api/v1/ops/tenants/:id/end-sessions',
  'POST /api/v1/ops/access', 'POST /api/v1/ops/notes', 'POST /api/v1/ops/notes/:id/delete',
];
