// Stripe Identity for the tenant's Identity step (Founder decision, 28 Dec 2026): TEST MODE ONLY (staging, localhost).
// Built to the CLO's DPIA addendum 1 (company/legal/compliance/2026-12-28-tenant-verification-stripe-identity-dpia-addendum.md,
// sections 5 to 7).
//
// Runs only where ALL of these hold (identityConfig below):
//   - the verification area runs on this server (released and a document key set; src/server/verification.js),
//   - VERIFY_IDENTITY_PROVIDER=stripe,
//   - the Stripe key is a TEST key (sk_test_ or rk_test_). A live key is refused outright: LIVE.identity_provider_live
//     stays frozen false (src/shared/verification.js) until the addendum's go/no-go conditions G1 to G12 are met,
//   - this is not the website project (RW_SURFACE=site never runs it).
// Otherwise the Identity step falls back to today's upload flow.
//
// Data minimisation (addendum section 5): RentWatch keeps ONLY the session id, its status, the last error code (shown
// to the tenant only), the document type (never shown to the landlord), the verified-at time, the consent record and two
// true/false values: whether the name and the date of birth on the document match what the tenant gave us (D15). The
// issuing country is NOT stored (D16: a nationality proxy). The images and selfie are never downloaded.
//
// The matches (D15): the session is retrieved with verified_outputs expanded; the name (and, only where the tenant gave
// a date of birth, the date of birth: a "sensitive" field Stripe returns only to a key with that permission) are
// compared in memory and dropped at once. They are never stored, logged or returned. If Stripe refuses the date of birth
// expansion, the session is fetched again without it and the date-of-birth match stays empty.
//
// Uses the existing Stripe HTTP client (src/server/stripe.js, makeStripe().call); no new dependency.
import { makeStripe } from './stripe.js';
import { HttpError } from './repo.js';

export const TEST_KEY = /^(sk|rk)_test_[A-Za-z0-9]/;
export const LIVE_KEY = /^(sk|rk)_live_/;
export const SESSION_STATUSES = ['requires_input', 'processing', 'verified', 'canceled'];
export const IDENTITY_EVENTS = ['identity.verification_session.verified', 'identity.verification_session.requires_input', 'identity.verification_session.canceled', 'identity.verification_session.processing', 'identity.verification_session.redacted'];
export const isIdentityEvent = type => /^identity\.verification_session\./.test(String(type || ''));

// Whether the Stripe Identity adapter may run here, and why not.
export function identityConfig({ provider, secretKey, surface } = {}) {
  if (String(provider || '').toLowerCase() !== 'stripe') return { on: false, reason: 'VERIFY_IDENTITY_PROVIDER is not "stripe"' };
  if (surface === 'site') return { on: false, reason: 'the website project never runs identity checks' };
  if (!secretKey) return { on: false, reason: 'no Stripe key' };
  if (LIVE_KEY.test(secretKey)) return { on: false, reason: 'live Stripe keys are refused: Stripe Identity runs in test mode only', refusedLive: true };
  if (!TEST_KEY.test(secretKey)) return { on: false, reason: 'the Stripe key is not a test key' };
  return { on: true, reason: 'test mode' };
}

// Only these fields of a session ever leave this module, except `outputs`, which is transient: the caller compares it
// and drops it. It is never stored, logged or sent to a browser.
export function pickSession(s) {
  const report = s?.last_verification_report && typeof s.last_verification_report === 'object' ? s.last_verification_report : null;
  const vo = s?.verified_outputs && typeof s.verified_outputs === 'object' ? s.verified_outputs : null;
  const dob = vo?.dob && vo.dob.year ? `${vo.dob.year}-${String(vo.dob.month).padStart(2, '0')}-${String(vo.dob.day).padStart(2, '0')}` : null;
  return {
    sessionId: String(s?.id || ''),
    status: SESSION_STATUSES.includes(s?.status) ? s.status : 'requires_input',
    lastError: s?.last_error?.code ? String(s.last_error.code).slice(0, 60) : null,
    documentType: report?.document?.type ? String(report.document.type).slice(0, 30) : null,
    verifiedAt: s?.status === 'verified' ? (Number(report?.created) ? Number(report.created) * 1000 : null) : null,
    metadata: { tenancy: s?.metadata?.tenancy || null, verification: s?.metadata?.verification || null },
    livemode: !!s?.livemode,
    redacted: !!s?.redaction && s.redaction.status === 'redacted',
    outputs: vo ? { first: String(vo.first_name || ''), last: String(vo.last_name || ''), dob } : null,
  };
}

// The name on the document against the legal name the tenant typed: case, accents, punctuation and extra spaces are
// ignored; every word of the document's first and last names must appear in the legal name. null when there is
// nothing to compare.
const norm = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['-]/g, ' ').replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
export function nameMatches(legalName, outputs) {
  if (!outputs || !legalName) return null;
  const legal = new Set(norm(legalName)), first = norm(outputs.first), last = norm(outputs.last);
  if (!legal.size || !last.length) return null;
  return last.every(w => legal.has(w)) && first.every(w => legal.has(w));
}
// Only where the tenant has given a date of birth (D15); otherwise null.
export const dobMatches = (given, outputs) => (given && outputs?.dob ? given === outputs.dob : null);

export function makeStripeIdentity({ secretKey, fetchImpl, apiBase, returnUrl, dobMatch = true }) {
  if (!TEST_KEY.test(String(secretKey || ''))) throw new Error('Stripe Identity runs in test mode only: a test key (sk_test_ or rk_test_) is required.');
  const stripe = makeStripe({ secretKey, fetchImpl, ...(apiBase ? { apiBase } : {}) });
  // Defence in depth: refuse anything Stripe says is live, whatever the key looked like.
  const guard = s => { if (s?.livemode) throw new HttpError(502, 'Stripe returned a live-mode identity session. Live identity checks are not enabled.'); return s; };
  const path = id => `/identity/verification_sessions/${encodeURIComponent(id)}`;
  return {
    provider: 'stripe', testMode: true,
    // A document check with a live selfie. Metadata: the tenancy id and our record id only, never names or emails.
    createSession: async ({ tenancyId, recordId }) => guard(await stripe.call('POST', '/identity/verification_sessions', {
      type: 'document',
      options: { document: { require_matching_selfie: true, require_live_capture: true, allowed_types: ['passport', 'driving_license', 'id_card'] } },
      metadata: { tenancy: tenancyId, verification: recordId },
      return_url: returnUrl,
    }, { idempotencyKey: 'tv-identity:' + recordId })),
    // The session with what the matches and the document type need. withDob only where the tenant gave a date of birth.
    async retrieve(id, { withDob = false } = {}) {
      const base = ['last_verification_report', 'verified_outputs'];
      if (withDob && dobMatch) {
        try { return guard(await stripe.call('GET', path(id), { expand: [...base, 'verified_outputs.dob'] })); }
        catch (e) { if (e.status !== 400) throw e; } // the key may lack the sensitive-results permission
      }
      return guard(await stripe.call('GET', path(id), { expand: base }));
    },
    cancel: id => stripe.call('POST', `${path(id)}/cancel`, {}),
    // Stripe redacts the session, its reports, events and request logs (can take up to 7 days; then sends
    // identity.verification_session.redacted).
    redact: id => stripe.call('POST', `${path(id)}/redact`, {}, { idempotencyKey: 'tv-identity-redact:' + id }),
  };
}
