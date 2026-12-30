// Tenant verification before letting (Founder request and decisions, 28 Dec 2026; CLO DPIA 28 Dec 2026, conditions
// C1-C15). Pure rules shared by the server and the screens. No I/O here.
//
// Who: only when the landlord ticks "Verify this tenant before letting" while adding a tenancy that has not started.
// Existing tenancies and tenants already living there are never asked. Invited tenants start at Personal information.
// How: the tenant answers questions and uploads evidence per check; the landlord reviews each check, records each
// adult's Right to Rent check and records a decision with reasons against the current report version. No outside
// provider is called (LIVE below is frozen; the adapters are interfaces only), except Stripe Identity in TEST MODE for
// the Identity step when the landlord asks for it (Founder decision 28 Dec 2026; src/server/identity-stripe.js).
// Access: while verification is in progress the tenant sees only their verification; the rent account opens once the
// landlord approves, records the agreement as signed and records the initial rent.
//
// Reuses the Lettings rules (src/shared/lettings.js, pure functions only): annualising income and the rent x 30
// reference. Lettings itself does not need to be on.
import { annualise, affordability as lettingsAffordability, POLICIES, PROHIBITED_TERMS as LETTINGS_PROHIBITED } from './lettings.js';

/* ---------------- flags (C15) ----------------
   Live provider adapters (identity, Open Banking, credit) exist as interfaces only and are never registered. Stripe
   Identity runs in TEST MODE only (a live Stripe key is refused). These stay false until contracts, permissions and data handling are agreed and approved by the Founder. */
export const LIVE = Object.freeze({ identity_provider_live: false, open_banking_live: false, credit_provider_live: false });

// Versions of what the tenant is shown (C14): recorded with every step they save.
export const NOTICE_VERSION = 'RW-TV-NOTICE-2026-12-28';
export const POLICY_VERSION = 'RW-TV-AFFORD-2026-12-28 (illustrative, not approved)';

// Stages of one tenancy's verification (kept on the tenancy record as t.verify.stage).
export const STAGES = {
  setup: ['Ticked during setup', 't-mute'],
  awaiting_tenant: ['Waiting for the tenant to join', 't-info'],
  in_progress: ['Tenant completing checks', 't-info'],
  submitted: ['Ready for your review', 't-warn'],
  evidence_requested: ['More evidence requested', 't-warn'],
  conditional: ['Conditional: waiting for the tenant', 't-warn'],
  declined: ['Declined', 't-mute'],
  lapsed: ['Lapsed (no reply to a request)', 't-mute'],
  approved: ['Approved: record the signed agreement', 't-info'],
  // Full journey: both have signed; the tenant pays the deposit (to the scheme) and the first rent (to the landlord).
  agreed: ['Signed by both: waiting for the deposit and first rent', 't-info'],
  signed: ['Agreement signed: record the initial rent', 't-info'],
  released: ['Tenancy started', 't-ok'],
};
// The tenant may change answers and evidence in these stages.
export const TENANT_EDIT = ['in_progress', 'submitted', 'evidence_requested', 'conditional'];
// The rent account stays closed to the tenant until the last gate.
export const locked = t => !!(t?.verify?.required && t.verify.stage && t.verify.stage !== 'setup' && t.verify.stage !== 'released');
// Verification is held (setup confirmed, tenancy waiting for verification before it starts).
export const held = t => !!(t?.verify?.required && t.verify.stage && t.verify.stage !== 'setup');

// The checks, in the order the tenant completes them. required(answersByKind, condition): needed before sending.
// Identity is asked only when the Right to Rent route doesn't identify the person (C3), or when the landlord asked for
// a Stripe Identity check and it runs on this server (opts.stripeIdentity; test mode only, see IDENTITY_PROVIDER below);
// credit is optional (D6). opts: { stripeIdentity }.
//
// The full tenant journey (Founder, 29 Dec 2026; opts.flow === 'full'): tenancies created by the landlord set-up
// (website /start, phase 2). The tenant's personal details come from accepting the invitation (first and last name,
// phone, the invitation's email), so 'personal' is filled in by the server and not shown; then Identity (Stripe
// Identity in test mode, or an upload), Right to Rent, Address verification, Current employment, Annual gross income,
// the Credit risk check (consent, then a simulated provider in test mode) and the Guarantor (optional unless the
// landlord asks for one). Rental history and the previous landlord reference are not part of it. After sending the
// checks the tenant pays the deposit (to an approved custodial scheme, sandbox only) and signs the tenancy agreement.
export const FLOW_FULL = 'full';
export const isFull = o => o?.flow === FLOW_FULL;
export const FULL_KINDS = ['identity', 'right_to_rent', 'address', 'employment', 'income', 'credit', 'guarantor'];
// Short step names (Founder, 30 Dec 2026: only what the tenant needs to move forward).
const FULL_LABELS = { identity: 'Identity', right_to_rent: 'Right to Rent', address: 'Address', employment: 'Work', income: 'Income', credit: 'Credit check', guarantor: 'Guarantor' };
export const CHECKS = [
  ['personal', 'Your details', (a, cond, o) => !isFull(o)],
  ['right_to_rent', 'Right to Rent', () => true],
  ['identity', 'Identity', (a, cond, o) => isFull(o) || a.right_to_rent?.route === 'help' || !!o?.stripeIdentity],
  ['address', 'Address', () => true],
  ['employment', 'Work', () => true],
  ['income', 'Income', () => true],
  // Full journey: an answer is needed (consent and the check, or "I don't agree"); not consenting never blocks sending.
  ['credit', 'Credit report', (a, cond, o) => isFull(o)],
  ['rental_history', 'Rental history', (a, cond, o) => !isFull(o)],
  ['reference', 'Previous landlord', (a, cond, o) => !isFull(o)],
  // Full journey: always answered (add one, or say there is none); a guarantor is needed when the landlord asks.
  ['guarantor', 'Guarantor', (a, cond, o) => cond?.type === 'guarantor' || isFull(o)],
];
export const CHECK_KINDS = CHECKS.map(c => c[0]);
// The order the tenant sees the checks in (the full journey: Identity first, as the Founder listed them).
export const orderedChecks = o => (isFull(o) ? FULL_KINDS.map(k => CHECKS.find(c => c[0] === k)) : CHECKS);
export const checkLabel = (k, o) => (isFull(o) && FULL_LABELS[k]) || (CHECKS.find(c => c[0] === k) || [])[1] || k;
export const isRequired = (kind, answers = {}, condition = null, opts = {}) => !!(CHECKS.find(c => c[0] === kind)?.[2](answers, condition, opts));
// Whether a check is offered to the tenant at all (identity only when needed; guarantor once asked or offered).
export const isShown = (kind, answers = {}, condition = null, opts = {}) => isFull(opts) ? FULL_KINDS.includes(kind) : kind === 'identity' ? isRequired(kind, answers, condition, opts) : true;
// Full journey: the landlord asked for a guarantor (set-up), or set it as a condition.
export const guarantorNeeded = (condition, opts) => condition?.type === 'guarantor' || !!opts?.requireGuarantor;

// Checks that need at least one uploaded document.
// Identity: a document unless the tenant's identity was checked by Stripe Identity (method 'stripe', set by the server).
const DOCS_NEEDED = { identity: a => a.method !== 'stripe', address: a => a.evidence === 'document', income: a => (a.sources || []).length > 0, credit: a => a.provide === 'yes', guarantor: 'always' };
// Full journey: a Right to Rent document upload when that is the route; income evidence and a guarantor's documents are
// optional (the guarantor's own check stays the limited version); the credit check has no upload.
const DOCS_NEEDED_FULL = { identity: a => a.method !== 'stripe', right_to_rent: a => a.route === 'documents', address: a => a.evidence === 'document' };
export const needsDocs = (kind, answers = {}, opts = {}) => { const r = (isFull(opts) ? DOCS_NEEDED_FULL : DOCS_NEEDED)[kind]; return r === 'always' || (typeof r === 'function' && !!r(answers)); };
export const MAX_DOCS_PER_CHECK = 6;
// Vercel caps a request body at 4.5 MB and uploads travel as base64 (4/3 larger), so 3 MB is the largest file that
// reliably arrives. The Founder's brief suggested "for example 5 MB".
export const MAX_TV_BYTES = 3 * 1024 * 1024;
// Kinds of evidence a document can be (C3: bank statements only under "other evidence", redacted, up to 3 months).
export const EVIDENCE_TYPES = {
  right_to_rent: [['rtr_copy', 'Copy of my document, for my landlord to compare with the original']],
  identity: [['passport', 'Passport'], ['driving_licence', 'Photocard driving licence'], ['national_id', 'National identity card'], ['other_photo_id', 'Other photo identity document']],
  address: [['council_tax', 'Council tax bill'], ['utility_bill', 'Utility bill'], ['tenancy_agreement', 'Tenancy agreement'], ['other', 'Other document (cover up anything not needed)'], ['address_bank_statement', 'Bank statement (cover up the transactions and account numbers)']],
  employment: [['contract', 'Contract or offer letter'], ['employer_letter', 'Letter from my employer']],
  income: [['payslip', 'Payslip (up to 3 recent)'], ['p60', 'P60'], ['tax_return', 'Tax return or tax calculation (SA302)'], ['accounts', 'Accounts'], ['pension', 'Pension statement'], ['benefit_letter', 'Benefit or award letter'], ['student_finance', 'Student finance letter'], ['bank_statement', 'Other evidence: bank statement (redacted, up to 3 months)']],
  credit: [['credit_summary', 'Credit report summary page']],
  rental_history: [['rent_statement', 'Rent statement or receipts']],
  guarantor: [['guarantor_id', 'Guarantor identity document'], ['guarantor_income', 'Guarantor income evidence']],
};
export const evidenceLabel = (check, type) => ((EVIDENCE_TYPES[check] || []).find(e => e[0] === type) || [])[1] || 'Document';
// What the tenant can choose from in the full journey (Founder 29 Dec 2026; Legal: a choice that includes a bank
// statement, never a bank statement by default). Address: a utility bill, council tax bill or bank statement.
const FULL_EVIDENCE = { address: ['utility_bill', 'council_tax', 'address_bank_statement'], credit: [] };
export const evidenceTypes = (check, opts) => { const all = EVIDENCE_TYPES[check] || []; const only = isFull(opts) && FULL_EVIDENCE[check]; return only ? all.filter(([k]) => only.includes(k)) : all; };

// Short notices shown above each step (CLO DPIA 7C). Their version is recorded with each step (C14).
export const STEP_NOTICES = {
  start: 'Your landlord has asked you to complete some checks. Your landlord sees what you upload and our report, and decides whether to let to you. RentWatch does not decide, does not run credit checks and never charges you. If you do not move in, we delete your documents 6 months after the decision.',
  right_to_rent: 'Your landlord must check the right to rent of every adult who will live in the home, in the same way. Choose how you will show yours. If you use a share code, your landlord checks it on GOV.UK. If you upload documents, your landlord must also see the originals. Only your landlord sees this. We do not ask your nationality.',
  identity: 'We need one identity document because your right to rent check does not show who you are. Only your landlord sees it.',
  address: 'Upload one recent document showing your current address. Cover up anything else, such as account numbers or what you spent.',
  income: 'Show your income: payslips, a P60, tax returns, a pension statement or a benefit letter. We count all legitimate income. You do not need to upload full bank statements. You can cover up account numbers, spending, the type of a benefit or health details, as long as the amount, who paid it and the date can be seen.',
  health: 'This document may show information about my health or disability. I choose to share it with my landlord for this application. (You can replace it with a redacted copy or a different document instead.)',
  credit: 'Optional. You can get your credit report free from a credit reference agency and upload its summary page. Your landlord cannot require it, and not having a UK credit history is not a reason to refuse you. We delete it 30 days after the decision.',
  rental_history: 'Tell us where you have rented before. If you have not rented before, say so: it is not a reason to refuse you. Do not include health details or criminal records.',
  reference: 'Only if you agree: your landlord will ask them a few questions about the facts of your tenancy (dates, rent, payments). Their answer is shown to you here. Please let them know first.',
  guarantor: 'Only add someone who has agreed. Your landlord checks your guarantor’s identity and income. Only your landlord sees their documents.',
  submit: 'Check your evidence is genuine and your own. After you submit, our report goes to your landlord. You can add or correct evidence later, and the report will be updated.',
};
// The full journey's notices where they differ (Founder 29 Dec 2026). Legal reviews the wording before release.
export const STEP_NOTICES_FULL = {
  ...STEP_NOTICES,
  start: 'Your landlord has asked you to complete some checks before your tenancy starts. Your landlord sees what you upload and the RentWatch summary, and decides whether to go ahead. RentWatch does not decide and never charges you. After your checks you read and sign the tenancy agreement. Once your landlord approves and signs too, you pay the deposit (it goes to an approved deposit protection scheme) and your first month\u2019s rent (it goes to your landlord).',
  identity: 'Confirm who you are: with Stripe, our identity check provider, or by uploading an identity document for your landlord to look at. Both are free and treated the same.',
  right_to_rent: 'Your landlord must check the right to rent of every adult who will live in the home, in the same way. Give your share code, or upload your document for your landlord to compare with the original. RentWatch does not check Right to Rent: your landlord makes the Home Office check and records it. We do not ask your nationality.',
  // Legal's short notices (memo 29 Dec 2026, section 5.7).
  address: 'Upload one recent document showing your name and current address: a utility bill, a council tax bill or a bank statement, dated in the last 3 months. If you use a bank statement, cover up the transactions and account numbers. We only need your name, address, the bank\u2019s name and the date. Only your landlord sees it. We delete it 6 months after the decision if you do not move in, or 60 days after your first rent is recorded if you do.',
  employment: 'Tell us about your work. Your employer, your job and how long you have worked there, or that you are self-employed, retired, studying or not working. You can upload a contract, an offer letter or a recent payslip. We will not contact your employer unless you agree. Only your landlord sees this.',
  income: 'Your yearly income before tax. Include all regular income: wages, self-employment, pensions, benefits, student finance and any other support. You do not need to say what type of benefit you get: the amount, who pays it and how often are enough. We compare your income with the rent to give your landlord a reference figure. It is not a pass or fail, and your landlord must consider your circumstances.',
  guarantor: 'A guarantor agrees to pay the rent if you cannot. Only add someone who has agreed. Your landlord may contact them. Only your landlord sees their details.',
  submit: 'Check your evidence is genuine and your own. After you send it, you read and sign the tenancy agreement. You can still add or correct evidence until your landlord decides.',
};
export const notices = o => (isFull(o) ? STEP_NOTICES_FULL : STEP_NOTICES);
// One line above the form where the fields alone don't say what to do (Founder, 30 Dec 2026). The full notice above
// stays one click away on the step ("Why we ask and who sees it"), unchanged and versioned (C14).
export const STEP_LEADS = {
  identity: 'Upload one identity document, such as a passport or photo driving licence.',
  address: 'Upload one recent document showing your name and current address.',
};

/* ---------------- credit risk check (full journey; Founder 29 Dec 2026; Legal memo 29 Dec 2026, section 5) ----------------
   Optional, consent first (a separate, unticked box with Legal's wording), a SOFT search only. Then the credit provider
   adapter (src/server/credit-check.js). In test mode the provider is SIMULATED: no search is made and nothing is sent to
   a credit reference agency (LIVE.credit_provider_live stays false). The tenant sees the result first and can add an
   explanation; the landlord sees it only once the tenant shares it, and then only facts: name linked to the current
   address, public records in the last 6 years (type, date, amount, satisfied or not), limited UK credit history. Never a
   score, band, colour, risk level, pass or fail. Not agreeing is recorded neutrally and never blocks sending. */
export const CREDIT_NOTICE_VERSION = 'RW-TV-CREDIT-2026-12-29-v0.1';
export const CREDIT_AGENCY = 'the credit reference agency (simulated in test mode)';
export const CREDIT_CHECK = Object.freeze({
  title: 'Credit check (optional)',
  intro: `Your landlord would like a credit check. If you agree, RentWatch will ask ${CREDIT_AGENCY} to search your credit file using your name, date of birth and your addresses for the last 3 years.`,
  points: [
    'It is a soft search. It leaves a record on your credit file that only you can see. It does not affect your credit score, and lenders cannot see it.',
    'What we look at: whether your name is linked to your addresses, and public records in the last 6 years, such as county court judgments, bankruptcy, debt relief orders and individual voluntary arrangements.',
    'What your landlord sees: a short list of those facts. Not a credit score, and not a pass or fail.',
    'You see it first. You can add an explanation before your landlord sees it. If something is wrong, you can ask the agency to correct it, free of charge.',
    'You do not have to agree. You can upload your own credit report instead, offer a guarantor, or simply say no. RentWatch\u2019s terms require your landlord to consider your application either way. Not having a UK credit history is not a reason to refuse you.',
    'We keep the result for 30 days after your landlord\u2019s decision. The agency keeps a record of the search: see its privacy notice. How we use your information: rentwatch.org.uk/#privacy',
  ],
  consent: `I agree to RentWatch carrying out a soft credit search with ${CREDIT_AGENCY} for this application. I can withdraw before the search is made.`,
  agree: 'Agree and continue', decline: 'No thanks, show me the other options',
  simulated: 'Simulated check: no search was made and no information was sent to a credit reference agency.',
  share: 'Share with my landlord', explainLabel: 'Your explanation (optional)',
});
const money = p => '\u00a3' + (Number(p || 0) / 100).toLocaleString('en-GB', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
// The facts from a result (the only thing shown). result: { nameLinked, records: [{ type, date, amount, satisfied }], limitedHistory, simulated }.
export function creditFacts(result) {
  if (!result) return [];
  const f = [`Name linked to current address: ${result.nameLinked ? 'yes' : 'not found'}`];
  f.push(result.records?.length ? `Public records in the last 6 years: ${result.records.map(r => `${r.type}, ${r.date}, ${money(r.amount)}, ${r.satisfied ? 'satisfied' : 'not satisfied'}`).join('; ')}` : 'Public records in the last 6 years: none found');
  if (result.limitedHistory) f.push('Limited UK credit history. This is not a reason to refuse.');
  return f;
}
// What the landlord sees: nothing until the tenant shares; the facts with the tenant's explanation; or a neutral decline.
export function creditLandlordLine(a) {
  if (a?.declined) return 'Credit check: your tenant chose not to have a credit check.';
  if (a?.result && a.sharedAt) return `Credit check (soft search${a.result.simulated ? ', simulated in test mode' : ''}, ${new Date(a.result.checkedAt).toISOString().slice(0, 10)}): ${creditFacts(a.result).join('. ')}.${a.explanation ? ` Your tenant\u2019s explanation: ${a.explanation}` : ''}`;
  return 'Credit check: not shared yet.';
}
// Kept for older callers: outcome keys of the sandbox.
export const CREDIT_OUTCOMES = Object.freeze({ no_records: 'none found', records_found: 'records found', no_file: 'limited history' });

// The report shows each check as one of these. Right to Rent has its own words (section 6.2: never "verified").
export const REPORT_STATUS = {
  verified: ['Reviewed by the landlord', 't-ok'], pending: ['Waiting for review', 't-info'], missing: ['Missing', 't-warn'], disputed: ['Questioned', 't-warn'], not_requested: ['Not needed', 't-mute'],
  provider_verified: ['Confirmed with Stripe', 't-info'],
  rtr_recorded: ['Check recorded by the landlord', 't-info'], rtr_not_recorded: ['No check recorded yet', 't-warn'], rtr_awaiting: ['Waiting for the Landlord Checking Service', 't-warn'], rtr_not_established: ['Right to rent not established', 't-warn'],
};

/* ---------------- identity by Stripe Identity (Founder decision 28 Dec 2026; TEST MODE ONLY) ----------------
   CLO DPIA addendum 1 (28 Dec 2026), sections 5 to 7. The landlord may ask for it ("Ask the tenant to verify their
   identity with Stripe", on by default per letting) when the adapter runs on the server (src/server/identity-stripe.js).
   The landlord's switch is a request, not consent: the tenant's own separate, unticked tick is the consent, and the
   alternative route (upload and landlord review) has equal standing, no fee and no penalty. A decline, an unfinished or
   a failed check never blocks the application and never reaches the landlord as a negative. Never a Right to Rent check.
   RentWatch keeps: status, last error code (tenant only), document type (never shown to the landlord), verified-at,
   Stripe's session id, the consent record and name / date-of-birth match booleans. Never the issuing country (D16). */
export const IDENTITY_PROVIDER = Object.freeze({ key: 'stripe', name: 'Stripe Identity' });
// Founder decisions the addendum leaves open, kept configurable here (D15, D16, D18).
export const IDENTITY_SETTINGS = Object.freeze({
  storeNameMatch: true, storeDobMatch: true, // D15 (CLO recommendation: yes, as booleans; landlord sees the name result only)
  storeIssuingCountry: false, // D16: not stored (a nationality proxy). There is no column for it.
  redaction: Object.freeze({ finalDays: 30, unfinishedDays: 7, onWithdrawal: true }), // D18
});
// The wording the tenant saw (main DPIA C14). Addendum 1 section 7, v0.1 (awaiting Founder approval).
export const IDENTITY_NOTICE_VERSION = 'RW-TV-IDV-7A-2026-12-28-v0.1';
const PRIVACY_LINK = 'rentwatch.org.uk/#privacy';
// 7A: the consent screen, shown before Stripe's flow opens. [D15] text included because D15 is on.
export const IDENTITY_CONSENT_SCREEN = {
  title: 'Confirm your identity with Stripe',
  intro: 'Your landlord has asked you to confirm your identity. You can do it with Stripe, our identity check provider, or another way (see below). Both are free, and your landlord treats them the same.',
  whatHappens: [
    'On Stripe’s secure pages, you photograph an identity document (such as a passport or photo driving licence) and take a short live selfie.',
    'Stripe checks the document is genuine and compares your selfie with the photo on it, to confirm you are the person the document belongs to. Comparing your face this way uses biometric data, which is a special category of personal information. We need your explicit consent to do it.',
    'Stripe tells us the result. We keep only: whether the check was completed, the reason if it was not, the type of document, the date, Stripe’s reference for the check, and whether the name and date of birth on your document match the details you gave us. We never receive or keep your photos, your selfie or your document number.',
    'Your landlord sees only that your identity was confirmed, and when, and whether your name matches your invitation. They do not see your photos, your document or the reason a check did not work.',
    'Stripe stores the photos and check data in the United States. We ask Stripe to delete them 30 days after your check ends. Stripe deletes the biometric data it creates within one year, and may keep other check data for its own fraud prevention and legal duties under its own privacy notice (stripe.com/privacy).',
    'Stripe may separately ask whether it can use your data to improve its technology. That is optional and is Stripe’s request, not ours. Saying no does not affect your check.',
  ],
  notRightToRent: 'This is not a right to rent check. Your landlord will still check your right to rent separately.',
  changeMind: 'You can change your mind at any time before or after the check, by choosing "Use another way" in RentWatch or emailing support@rentwatch.org.uk with "Privacy" in the subject line. We will cancel the Stripe check and ask Stripe to delete it.',
  consent: 'I agree to Stripe checking my identity document and comparing my live selfie with the photo on it, to confirm my identity for this application. I understand this uses biometric data.',
  continueLabel: 'Continue to Stripe', otherLabel: 'Use another way', privacy: `How we use your information: ${PRIVACY_LINK}`,
};
// 7B: the alternative route, and the tenant-only message after a check that did not complete.
export const IDENTITY_ALTERNATIVE = {
  title: 'Use another way',
  text: 'If you would rather not use Stripe, or it does not work for you (for example you have no smartphone or camera, your document is not accepted, or the check did not succeed), you can upload a copy of one identity document instead. Your landlord looks at it and may ask to see the original when they meet you or check your right to rent. There is no charge, and choosing this way does not count against you.',
  // [CTO and CLO to confirm what may be covered]: kept general until confirmed.
  cover: 'Cover up anything not needed to show who you are. Only your landlord sees the copy. We delete it on the same timetable as your other verification documents (see our privacy notice).',
  uploadLabel: 'Upload a document',
};
export const identityNotCompleted = reason => `Your identity check with Stripe did not complete: ${reason}. You can try again, or use another way instead. This does not count against you, and your landlord is not told the reason.`;
// 7D: landlord-facing wording. Beside the switch, on the landlord's view, and neutral result lines only.
export const IDENTITY_LANDLORD_SWITCH = 'Identity check with Stripe is not a Right to Rent check. It does not give you a statutory excuse against a civil penalty. You must still check the right to rent of every adult who will live in the home, in the same way, by a route the Home Office allows, before the tenancy starts. Your tenant can choose Stripe or upload a document for you to review instead; treat both the same.';
export const IDENTITY_NOT_RTR = 'A Stripe check is not a Right to Rent check and gives no statutory excuse.';
export const IDENTITY_TEST_MODE = 'Test mode: Stripe Identity runs with Stripe’s test data here. Use only Stripe’s test documents and outcomes, never a real document or a real person’s face.';
// Stripe's last_error codes in plain English, for the TENANT only (the landlord is never told the reason).
const ID_ERRORS = {
  consent_declined: 'you chose not to continue at Stripe', document_expired: 'the document has expired', document_unverified_other: 'the document could not be checked',
  document_type_not_supported: 'that type of document is not accepted', selfie_face_mismatch: 'the selfie and the document photo could not be matched', selfie_unverified_other: 'the selfie could not be checked',
  selfie_manipulated: 'the selfie could not be used', selfie_document_missing_photo: 'the document has no photo to compare', under_supported_age: 'Stripe could not complete the check for your age group', abandoned: 'the check was not finished',
  device_not_supported: 'your device could not take a live photo', country_not_supported: 'that document is not supported',
};
export const identityError = code => ID_ERRORS[code] || 'the check was not finished';
const DOC_TYPES = { passport: 'passport', driving_license: 'driving licence', id_card: 'identity card' };
export const docTypeLabel = k => DOC_TYPES[k] || k || '';
const dayLabel = ms => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' });
// The landlord's neutral line (7D). No error code, document type, issuing country, score or "failed".
export function identityLandlordLine(rec, { declined = false } = {}) {
  if (declined) return 'Identity: your tenant chose to upload a document for you to review';
  if (rec?.status === 'verified') {
    const name = rec.nameMatch === true ? ' · Name matches the invitation' : rec.nameMatch === false ? ' · Name differs from the invitation: ask your tenant (married names, spelling and translated names often differ)' : '';
    return `Identity: confirmed with Stripe${rec.verifiedAt ? ` on ${dayLabel(rec.verifiedAt)}` : ''}${name}`;
  }
  return 'Identity: not yet completed';
}
// The landlord's view of a record (what the report holds): nothing beyond the neutral outcome and the name result.
export const identityLandlordView = (rec, { declined = false } = {}) => ({ provider: IDENTITY_PROVIDER.name, confirmed: !declined && rec?.status === 'verified', verifiedOn: !declined && rec?.status === 'verified' && rec.verifiedAt ? new Date(rec.verifiedAt).toISOString().slice(0, 10) : null,
  nameMatch: !declined && rec?.status === 'verified' ? rec.nameMatch ?? null : null, chosenRoute: declined ? 'upload' : 'stripe', line: identityLandlordLine(rec, { declined }) });
// The tenant's view of their own record (the reason in plain words, the document type).
export const identityTenantRecord = rec => (rec ? { status: rec.status, verifiedAt: rec.verifiedAt || null, documentType: docTypeLabel(rec.documentType), nameMatch: rec.nameMatch ?? null, dobMatch: rec.dobMatch ?? null,
  notCompleted: ['requires_input', 'canceled'].includes(rec.status) && !rec.withdrawnAt ? identityNotCompleted(identityError(rec.lastError || (rec.status === 'canceled' ? 'abandoned' : ''))) : null,
  consentAt: rec.consentAt || null, withdrawnAt: rec.withdrawnAt || null, redactionRequestedAt: rec.redactionRequestedAt || null } : null);

/* ---------------- answers ---------------- */
export const RTR_ROUTES = [['share_code', 'Home Office share code (my landlord checks it on GOV.UK)'], ['documents', 'Documents my landlord checks in person'], ['help', 'I can’t show documents (my landlord uses the Home Office Landlord Checking Service)']];
export const EMPLOYMENT = [['employed', 'Employed'], ['self_employed', 'Self-employed'], ['retired', 'Retired'], ['student', 'Student'], ['not_working', 'Not working at the moment'], ['other', 'Other']];
export const PERIODS = [['weekly', 'Weekly'], ['four_weekly', 'Every 4 weeks'], ['monthly', 'Monthly'], ['annual', 'Yearly'], ['irregular', 'Irregular (reviewed separately)']];
// Benefits: amount, how often and who pays only; the tenant need not name the benefit (C3).
export const INCOME_SOURCE_KINDS = [['employment', 'Employment'], ['self_employment', 'Self-employment'], ['pension', 'Pension'], ['benefits', 'Benefit or other regular payment (you don’t need to say which)'], ['student_finance', 'Student finance'], ['other', 'Other regular income']];
// Shortened at the Founder's request (29 Dec 2026); Legal's fuller wording is in its tenant-verification DPIA memo.
export const RIGHT_TO_RENT_LANDLORD_NOTICE = 'RentWatch does not check Right to Rent. Before the tenancy starts, check every adult who will live here the same way, whatever their nationality, using a Home Office route: online with their share code, the original document in person, or the Landlord Checking Service. Then record the result here. An uploaded copy is not a Right to Rent check.';
export const RTR_METHODS = [['home_office_online', 'Home Office online check (share code)'], ['manual_original', 'Manual check of the original document in the holder’s presence'], ['idsp', 'Certified identity service provider (British or Irish passport)'], ['landlord_checking_service', 'Home Office Landlord Checking Service']];
export const RTR_RESULTS = [['unlimited', 'Has a right to rent, with no time limit'], ['time_limited', 'Has a time-limited right to rent'], ['awaiting_lcs', 'Waiting for the Landlord Checking Service'], ['not_established', 'Right to rent not established']];
export const rtrMethodLabel = k => (RTR_METHODS.find(m => m[0] === k) || [])[1] || k;
export const rtrResultLabel = k => (RTR_RESULTS.find(m => m[0] === k) || [])[1] || k;

const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));
const oneOf = (v, list) => (list.some(([k]) => k === v) ? v : '');
// Pounds (a string or number) to integer pence; '' or invalid gives null.
export const toPence = v => { const s = String(v ?? '').replace(/[£,\s]/g, ''); if (!/^\d+(\.\d{1,2})?$/.test(s)) return null; return Math.round(Number(s) * 100); };
export const addMonthsISO = (d, n) => { const x = new Date(d + 'T00:00:00Z'); const day = x.getUTCDate(); x.setUTCDate(1); x.setUTCMonth(x.getUTCMonth() + n); const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate(); x.setUTCDate(Math.min(day, last)); return x.toISOString().slice(0, 10); };

// Cleans what the tenant sends for one check. Unknown keys are dropped; nothing is trusted from the browser. Nothing
// here asks for nationality, convictions, health, children or the name of a benefit.
export function cleanAnswers(kind, a = {}) {
  switch (kind) {
    case 'personal': return { legalName: str(a.legalName, 120), otherNames: str(a.otherNames, 200), dob: isDate(a.dob) ? a.dob : '', phone: str(a.phone, 40), currentAddress: str(a.currentAddress, 300), currentSince: isDate(a.currentSince) ? a.currentSince : '', previousAddresses: str(a.previousAddresses, 1000) };
    case 'right_to_rent': return { route: oneOf(a.route, RTR_ROUTES), shareCode: str(a.shareCode, 20).toUpperCase().replace(/[^A-Z0-9]/g, ''), dob: isDate(a.dob) ? a.dob : '', otherAdults: str(a.otherAdults, 300), note: str(a.note, 500) };
    // The tenant can only choose the upload route here; method 'stripe' is set by the server from Stripe's result.
    case 'identity': return { method: a.method === 'upload' ? 'upload' : '', declinedStripe: !!a.declinedStripe, note: str(a.note, 300) };
    case 'address': return { evidence: oneOf(a.evidence, [['document'], ['explain']]), explanation: str(a.explanation, 800), currentAddress: str(a.currentAddress, 300) };
    case 'employment': return { status: oneOf(a.status, EMPLOYMENT), employer: str(a.employer, 120), jobTitle: str(a.jobTitle, 120), since: isDate(a.since) ? a.since : '', note: str(a.note, 500) };
    case 'income': return {
      sources: (Array.isArray(a.sources) ? a.sources : []).slice(0, 6).map(s => ({
        who: s?.who === 'joint' ? 'joint' : 'me', jointName: str(s?.jointName, 120), jointConsent: !!s?.jointConsent,
        kind: oneOf(s?.kind, INCOME_SOURCE_KINDS) || 'other', payer: str(s?.payer, 120), amount: toPence(s?.amount) ?? 0, period: oneOf(s?.period, PERIODS) || 'monthly', basis: s?.basis === 'net' ? 'net' : 'gross',
      })).filter(s => s.amount > 0),
      noIncome: !!a.noIncome, note: str(a.note, 800),
      // Full journey: one figure, the annual gross income from all sources.
      annualGross: toPence(a.annualGross) ?? 0,
    };
    case 'credit': return { provide: a.provide === 'yes' ? 'yes' : a.provide === 'no' ? 'no' : '', note: str(a.note, 800) };
    case 'rental_history': return { firstTime: !!a.firstTime, history: str(a.history, 1500), note: str(a.note, 800) };
    case 'reference': return { available: a.available === 'yes' ? 'yes' : a.available === 'no' ? 'no' : '', refName: str(a.refName, 120), refContact: str(a.refContact, 200), refRelationship: str(a.refRelationship, 120), permission: !!a.permission, reason: str(a.reason, 800) };
    case 'guarantor': return { provide: a.provide === 'yes' ? 'yes' : a.provide === 'no' ? 'no' : '', name: str(a.name, 120), email: str(a.email, 200).toLowerCase(), contact: str(a.contact || a.email, 200), relationship: str(a.relationship, 120), amount: toPence(a.amount) ?? 0, period: oneOf(a.period, PERIODS) || 'annual', consent: !!a.consent };
    default: return {};
  }
}

// What is still needed before a check can be submitted: a plain-English list (empty when complete).
const EMAIL_OK = v => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(v || ''));
export function missingFor(kind, a = {}, docCount = 0, opts = {}) {
  const m = [];
  const need = (ok, msg) => { if (!ok) m.push(msg); };
  if (isFull(opts)) {
    switch (kind) {
      case 'address': need(a.currentAddress, 'Your current address'); need(a.evidence, 'How you will show your address'); if (a.evidence === 'explain') need(a.explanation, 'An explanation'); break;
      case 'income': need(a.annualGross > 0 || a.noIncome, 'Your annual gross income, or tick that you have no regular income'); if (a.noIncome) need(a.note, 'A short note (for example savings or a guarantor)'); break;
      case 'credit': need(a.declined || (a.consentAt && a.result && a.sharedAt), a.result ? 'Share the result with your landlord (you can add an explanation first)' : 'Your answer about the credit check'); break;
      case 'guarantor':
        if (!guarantorNeeded(opts.condition, opts)) need(a.provide, 'Whether you have a guarantor');
        if (a.provide === 'yes' || guarantorNeeded(opts.condition, opts)) { need(a.name, 'The guarantor\u2019s name'); need(EMAIL_OK(a.email), 'The guarantor\u2019s email'); need(a.relationship, 'How you know them'); need(a.consent, 'Confirmation that the guarantor agrees'); }
        break;
      case 'right_to_rent':
        need(a.route, 'How your right to rent can be checked');
        if (a.route === 'share_code') { need(/^[A-Z0-9]{9}$/.test(a.shareCode || '') || a.shareCodeDeleted, 'A 9-character share code from GOV.UK'); need(a.dob || a.shareCodeDeleted, 'Your date of birth (for the share code check)'); }
        break;
      default: return missingFor(kind, a, docCount);
    }
    if (needsDocs(kind, a, opts) && docCount < 1) m.push('At least one document');
    return m;
  }
  switch (kind) {
    case 'personal': need(a.legalName, 'Your full legal name'); need(a.currentAddress, 'Your current address'); need(a.currentSince, 'When you moved to your current address'); break;
    case 'right_to_rent':
      need(a.route, 'How your right to rent can be checked');
      if (a.route === 'share_code') { need(/^[A-Z0-9]{9}$/.test(a.shareCode || '') || a.shareCodeDeleted, 'A 9-character share code from GOV.UK'); need(a.dob || a.shareCodeDeleted, 'Your date of birth (for the share code check)'); }
      break;
    case 'identity': if (a.method === 'stripe') need(a.stripeVerified, 'Your identity check with Stripe'); break;
    case 'address': need(a.evidence, 'How you will show your address'); if (a.evidence === 'explain') need(a.explanation, 'An explanation'); break;
    case 'employment': need(a.status, 'Your work status'); if (['employed', 'self_employed'].includes(a.status)) need(a.employer, a.status === 'employed' ? 'Your employer' : 'Your business name'); break;
    case 'income':
      need((a.sources || []).length || a.noIncome, 'At least one income source, or tick that you have no income');
      for (const s of a.sources || []) if (s.who === 'joint') need(s.jointName && s.jointConsent, 'The joint tenant’s name and their agreement to count their income');
      if (a.noIncome) need(a.note, 'A short note (for example savings or a guarantor)');
      break;
    case 'credit': need(a.provide, 'Whether you want to add a credit report summary'); break;
    case 'rental_history': need(a.firstTime || a.history, 'Your previous tenancies, or tick that you have not rented before'); break;
    case 'reference':
      need(a.available, 'Whether a previous landlord can give a reference');
      if (a.available === 'yes') { need(a.refName && a.refContact, 'The referee’s name and email or phone'); need(a.permission, 'Your permission for your landlord to contact them'); }
      break;
    case 'guarantor': need(a.name && a.contact, 'The guarantor’s name and contact details'); need(a.consent, 'Confirmation that the guarantor agrees to be checked'); need(a.amount > 0, 'The guarantor’s gross income'); break;
    default: break;
  }
  if (needsDocs(kind, a) && docCount < 1) m.push('At least one document');
  return m;
}

/* ---------------- report ---------------- */
// One check's report status. row: { state, review } or undefined; required: whether the check is needed now.
export function checkStatus(row, required = true) {
  if (!row || row.state !== 'submitted') return required ? 'missing' : 'not_requested';
  if (row.review === 'verified') return 'verified';
  if (row.review === 'disputed') return 'disputed';
  if (row.review === 'requested') return 'missing';
  return 'pending';
}

// Adults who need a Right to Rent check: the tenant, any other adults the tenant named, anyone the landlord recorded,
// and at least as many as the landlord says will live there (C6).
export function adultsOf(tenantName, rtrAnswers = {}, records = []) {
  const names = [tenantName, ...String(rtrAnswers.otherAdults || '').split(/[,;\n]/).map(s => s.trim()).filter(Boolean).slice(0, 6), ...records.map(r => r.person)];
  const seen = new Set(), out = [];
  for (const n of names) if (n && !seen.has(n.toLowerCase())) { seen.add(n.toLowerCase()); out.push(n); }
  return out;
}
const RTR_OK = ['unlimited', 'time_limited'];
// Right to Rent comes only from the landlord's records (route, result, date) for every adult, never from identity.
export function rightToRentStatus(adults, records = [], adultCount = 0) {
  const latest = name => records.filter(r => r.person.toLowerCase() === name.toLowerCase()).sort((a, b) => b.at - a.at)[0];
  const rows = adults.map(name => { const r = latest(name); return { name, record: r || null, status: !r ? 'rtr_not_recorded' : RTR_OK.includes(r.result) ? 'rtr_recorded' : r.result === 'not_established' ? 'rtr_not_established' : 'rtr_awaiting' }; });
  const recorded = rows.filter(r => r.status === 'rtr_recorded').length;
  const enough = recorded >= Math.max(adultCount || 0, rows.length);
  const status = enough ? 'rtr_recorded' : rows.some(r => r.status === 'rtr_not_established') ? 'rtr_not_established' : rows.some(r => r.status === 'rtr_awaiting') ? 'rtr_awaiting' : 'rtr_not_recorded';
  return { status, adults: rows, recorded, expected: Math.max(adultCount || 0, rows.length) };
}
// Follow-up for a time-limited right: the later of the end of permission and 12 months after the check (DPIA 6.1,
// to be re-verified against the 1 October 2026 guide). Landlord view only.
export const followUpDate = (checkedOn, permissionEnds) => { const y = addMonthsISO(checkedOn, 12); return permissionEnds && permissionEnds > y ? permissionEnds : y; };

// Income facts from the income check, in the shape the Lettings rules use. Only a check the landlord reviewed counts;
// a joint tenant's income counts only with their recorded agreement; irregular income is reviewed separately. Benefits
// count like any other income (C7).
export function incomeFacts(incomeRow, guarantorRow) {
  const facts = [], irregular = [], excluded = [];
  const verified = incomeRow?.state === 'submitted' && incomeRow.review === 'verified';
  if (incomeRow && verified && incomeRow.verifiedGross != null) facts.push({ id: 'inc-landlord', role: 'lead', status: 'verified', grossAnnual: incomeRow.verifiedGross, netAnnual: null });
  else if (!(incomeRow?.answers?.sources || []).length && incomeRow?.answers?.annualGross > 0) facts.push({ id: 'inc-annual', role: 'lead', status: verified ? 'verified' : 'declared', grossAnnual: incomeRow.answers.annualGross, netAnnual: null });
  else for (const [i, s] of (incomeRow?.answers?.sources || []).entries()) {
    const yearly = annualise(s.amount, s.period);
    if (yearly == null) { irregular.push(i); continue; }
    if (s.who === 'joint' && !s.jointConsent) { excluded.push(i); continue; }
    facts.push({ id: `inc-${i + 1}`, role: s.who === 'joint' ? 'joint' : 'lead', status: verified ? 'verified' : 'declared', grossAnnual: s.basis === 'gross' ? yearly : null, netAnnual: s.basis === 'net' ? yearly : null });
  }
  const g = guarantorRow?.state === 'submitted' ? annualise(guarantorRow.answers?.amount || 0, guarantorRow.answers?.period) : null;
  return { facts, irregular, excluded, guarantorGross: g, guarantorVerified: guarantorRow?.state === 'submitted' && guarantorRow.review === 'verified' };
}

const pct = r => (r == null ? null : (Math.round(r * 10000) / 100).toFixed(2) + '%');
// Affordability (C7): annual rent / verified annual gross income, and the reference of monthly rent x 30. Only the
// figures: no pass or fail word, colour, score or rank. The landlord considers all income and alternatives.
export function affordability(monthlyRentPence, facts, guarantorGrossPence = null) {
  const a = lettingsAffordability(monthlyRentPence, facts, POLICIES['ENG-PILOT-1']);
  const withG = guarantorGrossPence ? lettingsAffordability(monthlyRentPence, [...facts, { id: 'guarantor', role: 'lead', status: 'verified', grossAnnual: guarantorGrossPence }], POLICIES['ENG-PILOT-1']) : null;
  return {
    monthlyRentPence, annualRentPence: a.annualRentPence, referenceIncomePence: a.requiredGrossPence, verifiedGrossPence: a.verifiedGrossPence,
    ratio: a.rentShareGross, percent: pct(a.rentShareGross), withGuarantorPercent: withG ? pct(withG.rentShareGross) : null, policy: POLICY_VERSION,
  };
}
export const AFFORDABILITY_NOTE = 'Illustrative reference, not a threshold: monthly rent × 30 as a reference annual gross income. Consider all income (including benefits and any guarantor) and alternatives. It is never a reason on its own to refuse.';

// Builds the report content from frozen inputs. Pure: the same inputs give the same content (and hash).
// rows: { [kind]: { state, review, reviewNote, reviewBy, reviewAt, verifiedGross, answers, updatedAt } }
// docs: [{ id, check, name, type, at }]; rtr: records; condition: t.verify.condition; reference: landlord's record
// identity: the landlord's neutral view of the Stripe Identity record (identityLandlordView) or null; stripeIdentity: the
// landlord asked for it and it runs here.
export function buildReport({ rent, tenantName, rows, docs, rtr, adultCount = 0, condition, reference = null, identity = null, stripeIdentity = false, flow = null, requireGuarantor = false }) {
  const answers = Object.fromEntries(Object.entries(rows).map(([k, r]) => [k, r.answers || {}]));
  const opts = { stripeIdentity, ...(flow ? { flow, requireGuarantor: !!requireGuarantor } : {}) };
  const checks = orderedChecks(opts).filter(([kind]) => isShown(kind, answers, condition, opts) || (!isFull(opts) && rows[kind]?.state === 'submitted')).map(([kind]) => {
    const label = checkLabel(kind, opts);
    const row = rows[kind], required = isRequired(kind, answers, condition, opts);
    let status = checkStatus(row, required);
    const sources = docs.filter(d => d.check === kind).map(d => ({ type: 'document', id: d.id, name: d.name, evidence: evidenceLabel(kind, d.type), at: d.at }));
    if (row?.state === 'submitted') sources.unshift({ type: 'declared', text: 'Answers from the tenant', at: row.updatedAt });
    if (row?.review) sources.push({ type: 'landlord', text: row.reviewNote || '', by: row.reviewBy, at: row.reviewAt, review: row.review });
    const out = { kind, label, required, status, sources };
    if (kind === 'right_to_rent') {
      const r = rightToRentStatus(adultsOf(rows.personal?.answers?.legalName || tenantName, row?.answers, rtr), rtr, adultCount);
      out.status = r.status; out.recorded = r.recorded; out.expected = r.expected;
      out.adults = r.adults.map(a => ({ name: a.name, status: a.status, method: a.record?.method || null, result: a.record?.result || null, checkedOn: a.record?.checkedOn || null, by: a.record?.by || null }));
      out.tenantRoute = row?.answers?.route || null;
    }
    if (kind === 'identity' && identity) {
      sources.push({ type: 'provider', provider: identity.provider, text: identity.line, at: null });
      out.identity = { ...identity };
      if (identity.confirmed && row?.answers?.method === 'stripe' && row.state === 'submitted' && !row.review) out.status = 'provider_verified';
      out.notRightToRent = IDENTITY_NOT_RTR;
    }
    if (kind === 'reference' && reference) sources.push({ type: 'reference', text: 'Reference answers recorded by the landlord', at: reference.at });
    if (kind === 'credit' && isFull(opts) && row) { sources.push({ type: 'provider', provider: 'Credit check', text: creditLandlordLine(row.answers), at: null }); out.creditLine = creditLandlordLine(row.answers); }
    if (kind === 'guarantor' && isFull(opts) && row?.answers?.provide === 'no' && !guarantorNeeded(condition, opts)) { out.required = false; if (out.status === 'missing') out.status = 'not_requested'; }
    return out;
  });
  const inc = incomeFacts(rows.income, rows.guarantor);
  const aff = affordability(rent, inc.facts.filter(f => f.status === 'verified'), inc.guarantorGross);
  const declared = affordability(rent, inc.facts.map(f => ({ ...f, status: 'verified' })));
  const notes = [];
  if (inc.irregular.length) notes.push('Some income is irregular: review it over a documented period rather than projecting it across a year.');
  if (inc.excluded.length) notes.push('Income from a joint tenant who has not agreed to it being counted is left out.');
  if (isFull(opts)) { if (rows.credit?.answers?.declined) notes.push('The tenant did not agree to a credit check. Not agreeing is not a reason on its own to refuse.'); }
  else {
    if (rows.credit?.answers?.provide !== 'yes') notes.push('No credit report: it is optional, and a missing UK credit history is not a reason to refuse.');
    if (rows.rental_history?.answers?.firstTime) notes.push('First-time renter: offer alternative evidence rather than treating it as negative.');
    if (rows.reference?.answers?.available === 'no') notes.push('No previous landlord reference: treat it as a gap to explore.');
  }
  if (identity) notes.push(IDENTITY_NOT_RTR);
  const rtrCheck = checks.find(c => c.kind === 'right_to_rent');
  return {
    rent, policy: POLICY_VERSION, checks,
    affordability: { ...aff, declaredGrossPence: declared.verifiedGrossPence, declaredPercent: declared.percent, guarantorGrossPence: inc.guarantorGross, guarantorReviewed: inc.guarantorVerified, note: AFFORDABILITY_NOTE },
    reference: reference ? { ...reference } : null,
    missing: checks.filter(c => c.status === 'missing').map(c => c.label),
    questioned: checks.filter(c => c.status === 'disputed').map(c => c.label),
    pending: checks.filter(c => c.status === 'pending').map(c => c.label),
    rightToRent: rtrCheck ? { status: rtrCheck.status, recorded: rtrCheck.recorded, expected: rtrCheck.expected } : null,
    notes, condition: condition || null, rightToRentNotice: RIGHT_TO_RENT_LANDLORD_NOTICE, ...(isFull(opts) ? { flow: FLOW_FULL } : {}),
  };
}

/* ---------------- decisions (CLO DPIA 7D, C8) ---------------- */
export const OUTCOMES = [['APPROVE', 'Approve'], ['REQUEST_EVIDENCE', 'Request evidence'], ['CONDITIONAL', 'Conditional'], ['DECLINE', 'Decline']];
export const APPROVE_REASONS = [['AP1', 'The checks you needed are complete'], ['AP2', 'Alternative evidence was considered and accepted']];
export const REQUEST_REASONS = [['RE1', 'More evidence of income'], ['RE2', 'A document is unclear or does not show what is needed'], ['RE3', 'Details in the evidence do not match'], ['RE4', 'Right to rent evidence, or the original document'], ['RE5', 'A guarantor or other support to be considered']];
// Conditional: allowed conditions only. Advance rent, a higher deposit and fees are never conditions.
export const CONDITIONS = [['guarantor', 'A guarantor who completes verification'], ['evidence_by_date', 'A specific piece of evidence by a date'], ['rtr_other_adult', 'A right to rent check for another adult occupier']];
export const DECLINE_REASONS = [
  ['D1', 'Affordability, after considering all verified income and alternatives', true],
  ['D2', 'Right to rent not established through the Home Office process', true],
  ['D3', 'Evidence could not be relied on, after asking the tenant about it', false],
  ['D4', 'Unresolved rent arrears confirmed by a previous landlord', true],
  ['D5', 'A condition was not met by its date', false],
  ['D6', 'The home is no longer available (not a decision about the tenant)', false],
];
export const reasonsFor = outcome => ({ APPROVE: APPROVE_REASONS, REQUEST_EVIDENCE: REQUEST_REASONS, CONDITIONAL: CONDITIONS, DECLINE: DECLINE_REASONS }[outcome] || []);
export const reasonLabel = c => ([...APPROVE_REASONS, ...REQUEST_REASONS, ...CONDITIONS, ...DECLINE_REASONS].find(r => r[0] === c) || [])[1] || c;
// D1, D2 and D4 also need "alternatives considered".
export const needsAlternatives = codes => codes.some(c => DECLINE_REASONS.find(r => r[0] === c)?.[2]);
// Words that must never be the basis of a decision or appear in its explanation: the Lettings list (batch 2 M7)
// extended by the verification DPIA (C8). A word filter is a prompt, not a control; the landlord terms carry the duty.
export const PROHIBITED_TERMS = new RegExp(`${LETTINGS_PROHIBITED.source}|\\b(dla|disability living allowance|pregnant|families|family|foreign(er)?s?|visa expir\\w*|time[- ]limited (right|permission|visa)|wheelchair|nationalit\\w*|asylum|refugee)\\b`, 'i');
export const COMPOSER_GUIDANCE = 'Write to the tenant. Explain the facts you relied on and what you considered. Do not rely on, or mention, nationality, race, religion, disability, age, sex, sexual orientation, pregnancy, marital status, gender reassignment, children or receiving benefits. A missing credit history, no previous landlord, or a time-limited right to rent are not reasons on their own.';
// Shown with every decline and every condition (DPIA 7D).
export const REVIEW_ROUTE = 'If you think this decision is wrong, you can ask your landlord to review it in RentWatch within 28 days. Say what you think is wrong and add any evidence. Your landlord must consider it and tell you the outcome. RentWatch will check that a reason was given and that the right process was followed, but RentWatch does not make the letting decision. If you think you were treated unfairly because you receive benefits or have children, you can tell your local council. If you think you were discriminated against because of a protected characteristic, you can get free advice from the Equality Advisory and Support Service (equalityadvisoryservice.com). Citizens Advice and Shelter also give free advice. To correct information about you, or complain about how we used it, see our privacy notice.';
export const REVIEW_DAYS = 28;

// Legal blocker a decision to approve can't override (C6): a Right to Rent record with a right to rent for every adult.
// Full journey (Founder 29 Dec 2026): also the tenant's signature on the current agreement and the deposit paid into the
// custodial scheme. extra: { flow, signed, depositPaid }.
export function approvalBlockers(report, extra = {}) {
  const r = report.rightToRent, out = [];
  if (r?.status !== 'rtr_recorded') out.push(`Record a Right to Rent check for every adult who will live here (${r?.recorded || 0} of ${r?.expected || 1} recorded with a right to rent).`);
  if (isFull(extra) || report.flow === FLOW_FULL) {
    if (!extra.signed) out.push('Your tenant has not signed the current tenancy agreement yet.');
    if (!extra.depositPaid) out.push('Your tenant has not paid the deposit into the deposit protection scheme yet.');
  }
  return out;
}

/* ---------------- retention (C12, DPIA section 8) ----------------
   ONE config block. The periods are the CLO's recommendation, PENDING the Founder's decision (D4) and a solicitor's
   review: until `approved` is true the scheduled job does nothing (retentionSweep can still be run by hand, for
   example in tests, with force). A legal hold (an open review) pauses every period. The share code is deleted when
   the landlord records the check, whatever this says. */
export const TV_RETENTION = Object.freeze({
  approved: false, status: 'proposed_pending_founder_approval', owner: 'CLO',
  note: 'Retention periods for tenant verification are the CLO’s recommendation (DPIA 28 Dec 2026, section 8), waiting for the Founder’s approval and a solicitor’s review. Nothing is deleted automatically until they are approved.',
  periods: Object.freeze({
    evidenceDaysAfterInitialRent: 60, // identity, address, income, employment and guarantor evidence once the tenant moves in
    notLetMonthsAfterDecision: 6, // everything (documents, answers, Right to Rent copies) after a decline or lapse
    creditReportDaysAfterDecision: 30, // credit report summary, whatever the outcome
    abandonedMonths: 6, // never submitted, after the last activity
  }),
});
