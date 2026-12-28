// Tenant verification before letting (Founder request and decisions, 28 Dec 2026; CLO DPIA 28 Dec 2026, conditions
// C1-C15). Pure rules shared by the server and the screens. No I/O here.
//
// Who: only when the landlord ticks "Verify this tenant before letting" while adding a tenancy that has not started.
// Existing tenancies and tenants already living there are never asked. Invited tenants start at Personal information.
// How: the tenant answers questions and uploads evidence per check; the landlord reviews each check, records each
// adult's Right to Rent check and records a decision with reasons against the current report version. No outside
// provider is called (LIVE below is frozen; the adapters are interfaces only).
// Access: while verification is in progress the tenant sees only their verification; the rent account opens once the
// landlord approves, records the agreement as signed and records the initial rent.
//
// Reuses the Lettings rules (src/shared/lettings.js, pure functions only): annualising income and the rent x 30
// reference. Lettings itself does not need to be on.
import { annualise, affordability as lettingsAffordability, POLICIES, PROHIBITED_TERMS as LETTINGS_PROHIBITED } from './lettings.js';

/* ---------------- flags (C15) ----------------
   Provider adapters (identity, Open Banking, credit) exist as interfaces only and are never registered. These stay
   false until contracts, permissions and data handling are agreed and approved by the Founder. */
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
// Identity is asked only when the Right to Rent route doesn't identify the person (C3); credit is optional (D6).
export const CHECKS = [
  ['personal', 'Personal information', () => true],
  ['right_to_rent', 'Right to Rent', () => true],
  ['identity', 'Identity document', a => a.right_to_rent?.route === 'help'],
  ['address', 'Address', () => true],
  ['employment', 'Work', () => true],
  ['income', 'Income', () => true],
  ['credit', 'Credit report (optional)', () => false],
  ['rental_history', 'Rental history', () => true],
  ['reference', 'Previous landlord', () => true],
  ['guarantor', 'Guarantor', (a, cond) => cond?.type === 'guarantor'],
];
export const CHECK_KINDS = CHECKS.map(c => c[0]);
export const checkLabel = k => (CHECKS.find(c => c[0] === k) || [])[1] || k;
export const isRequired = (kind, answers = {}, condition = null) => !!(CHECKS.find(c => c[0] === kind)?.[2](answers, condition));
// Whether a check is offered to the tenant at all (identity only when needed; guarantor once asked or offered).
export const isShown = (kind, answers = {}, condition = null) => kind === 'identity' ? isRequired(kind, answers, condition) : true;

// Checks that need at least one uploaded document.
const DOCS_NEEDED = { identity: 'always', address: a => a.evidence === 'document', income: a => (a.sources || []).length > 0, credit: a => a.provide === 'yes', guarantor: 'always' };
export const needsDocs = (kind, answers = {}) => { const r = DOCS_NEEDED[kind]; return r === 'always' || (typeof r === 'function' && !!r(answers)); };
export const MAX_DOCS_PER_CHECK = 6;
// Vercel caps a request body at 4.5 MB and uploads travel as base64 (4/3 larger), so 3 MB is the largest file that
// reliably arrives. The Founder's brief suggested "for example 5 MB".
export const MAX_TV_BYTES = 3 * 1024 * 1024;
// Kinds of evidence a document can be (C3: bank statements only under "other evidence", redacted, up to 3 months).
export const EVIDENCE_TYPES = {
  right_to_rent: [['rtr_copy', 'Copy of my document, for my landlord to compare with the original']],
  identity: [['passport', 'Passport'], ['driving_licence', 'Photocard driving licence'], ['national_id', 'National identity card'], ['other_photo_id', 'Other photo identity document']],
  address: [['council_tax', 'Council tax bill'], ['utility_bill', 'Utility bill'], ['tenancy_agreement', 'Tenancy agreement'], ['other', 'Other document (cover up anything not needed)']],
  employment: [['contract', 'Contract or offer letter'], ['employer_letter', 'Letter from my employer']],
  income: [['payslip', 'Payslip (up to 3 recent)'], ['p60', 'P60'], ['tax_return', 'Tax return or tax calculation (SA302)'], ['accounts', 'Accounts'], ['pension', 'Pension statement'], ['benefit_letter', 'Benefit or award letter'], ['student_finance', 'Student finance letter'], ['bank_statement', 'Other evidence: bank statement (redacted, up to 3 months)']],
  credit: [['credit_summary', 'Credit report summary page']],
  rental_history: [['rent_statement', 'Rent statement or receipts']],
  guarantor: [['guarantor_id', 'Guarantor identity document'], ['guarantor_income', 'Guarantor income evidence']],
};
export const evidenceLabel = (check, type) => ((EVIDENCE_TYPES[check] || []).find(e => e[0] === type) || [])[1] || 'Document';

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

// The report shows each check as one of these. Right to Rent has its own words (section 6.2: never "verified").
export const REPORT_STATUS = {
  verified: ['Reviewed by the landlord', 't-ok'], pending: ['Waiting for review', 't-info'], missing: ['Missing', 't-warn'], disputed: ['Questioned', 't-warn'], not_requested: ['Not needed', 't-mute'],
  rtr_recorded: ['Check recorded by the landlord', 't-info'], rtr_not_recorded: ['No check recorded yet', 't-warn'], rtr_awaiting: ['Waiting for the Landlord Checking Service', 't-warn'], rtr_not_established: ['Right to rent not established', 't-warn'],
};

/* ---------------- answers ---------------- */
export const RTR_ROUTES = [['share_code', 'Home Office share code (my landlord checks it on GOV.UK)'], ['documents', 'Documents my landlord checks in person'], ['help', 'I can’t show documents (my landlord uses the Home Office Landlord Checking Service)']];
export const EMPLOYMENT = [['employed', 'Employed'], ['self_employed', 'Self-employed'], ['retired', 'Retired'], ['student', 'Student'], ['not_working', 'Not working at the moment'], ['other', 'Other']];
export const PERIODS = [['weekly', 'Weekly'], ['four_weekly', 'Every 4 weeks'], ['monthly', 'Monthly'], ['annual', 'Yearly'], ['irregular', 'Irregular (reviewed separately)']];
// Benefits: amount, how often and who pays only; the tenant need not name the benefit (C3).
export const INCOME_SOURCE_KINDS = [['employment', 'Employment'], ['self_employment', 'Self-employment'], ['pension', 'Pension'], ['benefits', 'Benefit or other regular payment (you don’t need to say which)'], ['student_finance', 'Student finance'], ['other', 'Other regular income']];
export const RIGHT_TO_RENT_LANDLORD_NOTICE = 'RentWatch does not check Right to Rent. You must check every adult who will live here as their only or main home, in the same way, whatever their nationality, through a prescribed route (the Home Office online service with their share code, a manual check of the original document in their presence, or the Home Office Landlord Checking Service), before the tenancy starts. Then record the route, the result and the date here. An uploaded copy, or viewing it here, is not a Right to Rent check. A valid time-limited right must be treated no less favourably.';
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
    case 'identity': return { note: str(a.note, 300) };
    case 'address': return { evidence: oneOf(a.evidence, [['document'], ['explain']]), explanation: str(a.explanation, 800) };
    case 'employment': return { status: oneOf(a.status, EMPLOYMENT), employer: str(a.employer, 120), jobTitle: str(a.jobTitle, 120), since: isDate(a.since) ? a.since : '', note: str(a.note, 500) };
    case 'income': return {
      sources: (Array.isArray(a.sources) ? a.sources : []).slice(0, 6).map(s => ({
        who: s?.who === 'joint' ? 'joint' : 'me', jointName: str(s?.jointName, 120), jointConsent: !!s?.jointConsent,
        kind: oneOf(s?.kind, INCOME_SOURCE_KINDS) || 'other', payer: str(s?.payer, 120), amount: toPence(s?.amount) ?? 0, period: oneOf(s?.period, PERIODS) || 'monthly', basis: s?.basis === 'net' ? 'net' : 'gross',
      })).filter(s => s.amount > 0),
      noIncome: !!a.noIncome, note: str(a.note, 800),
    };
    case 'credit': return { provide: a.provide === 'yes' ? 'yes' : a.provide === 'no' ? 'no' : '', note: str(a.note, 800) };
    case 'rental_history': return { firstTime: !!a.firstTime, history: str(a.history, 1500), note: str(a.note, 800) };
    case 'reference': return { available: a.available === 'yes' ? 'yes' : a.available === 'no' ? 'no' : '', refName: str(a.refName, 120), refContact: str(a.refContact, 200), refRelationship: str(a.refRelationship, 120), permission: !!a.permission, reason: str(a.reason, 800) };
    case 'guarantor': return { name: str(a.name, 120), contact: str(a.contact, 200), relationship: str(a.relationship, 120), amount: toPence(a.amount) ?? 0, period: oneOf(a.period, PERIODS) || 'annual', consent: !!a.consent };
    default: return {};
  }
}

// What is still needed before a check can be submitted: a plain-English list (empty when complete).
export function missingFor(kind, a = {}, docCount = 0) {
  const m = [];
  const need = (ok, msg) => { if (!ok) m.push(msg); };
  switch (kind) {
    case 'personal': need(a.legalName, 'Your full legal name'); need(a.currentAddress, 'Your current address'); need(a.currentSince, 'When you moved to your current address'); break;
    case 'right_to_rent':
      need(a.route, 'How your right to rent can be checked');
      if (a.route === 'share_code') { need(/^[A-Z0-9]{9}$/.test(a.shareCode || '') || a.shareCodeDeleted, 'A 9-character share code from GOV.UK'); need(a.dob || a.shareCodeDeleted, 'Your date of birth (for the share code check)'); }
      break;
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
export function buildReport({ rent, tenantName, rows, docs, rtr, adultCount = 0, condition, reference = null }) {
  const answers = Object.fromEntries(Object.entries(rows).map(([k, r]) => [k, r.answers || {}]));
  const checks = CHECKS.filter(([kind]) => isShown(kind, answers, condition) || rows[kind]?.state === 'submitted').map(([kind, label]) => {
    const row = rows[kind], required = isRequired(kind, answers, condition);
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
    if (kind === 'reference' && reference) sources.push({ type: 'reference', text: 'Reference answers recorded by the landlord', at: reference.at });
    return out;
  });
  const inc = incomeFacts(rows.income, rows.guarantor);
  const aff = affordability(rent, inc.facts.filter(f => f.status === 'verified'), inc.guarantorGross);
  const declared = affordability(rent, inc.facts.map(f => ({ ...f, status: 'verified' })));
  const notes = [];
  if (inc.irregular.length) notes.push('Some income is irregular: review it over a documented period rather than projecting it across a year.');
  if (inc.excluded.length) notes.push('Income from a joint tenant who has not agreed to it being counted is left out.');
  if (rows.credit?.answers?.provide !== 'yes') notes.push('No credit report: it is optional, and a missing UK credit history is not a reason to refuse.');
  if (rows.rental_history?.answers?.firstTime) notes.push('First-time renter: offer alternative evidence rather than treating it as negative.');
  if (rows.reference?.answers?.available === 'no') notes.push('No previous landlord reference: treat it as a gap to explore.');
  const rtrCheck = checks.find(c => c.kind === 'right_to_rent');
  return {
    rent, policy: POLICY_VERSION, checks,
    affordability: { ...aff, declaredGrossPence: declared.verifiedGrossPence, declaredPercent: declared.percent, guarantorGrossPence: inc.guarantorGross, guarantorReviewed: inc.guarantorVerified, note: AFFORDABILITY_NOTE },
    reference: reference ? { ...reference } : null,
    missing: checks.filter(c => c.status === 'missing').map(c => c.label),
    questioned: checks.filter(c => c.status === 'disputed').map(c => c.label),
    pending: checks.filter(c => c.status === 'pending').map(c => c.label),
    rightToRent: rtrCheck ? { status: rtrCheck.status, recorded: rtrCheck.recorded, expected: rtrCheck.expected } : null,
    notes, condition: condition || null, rightToRentNotice: RIGHT_TO_RENT_LANDLORD_NOTICE,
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
export function approvalBlockers(report) {
  const r = report.rightToRent;
  return r?.status === 'rtr_recorded' ? [] : [`Record a Right to Rent check for every adult who will live here (${r?.recorded || 0} of ${r?.expected || 1} recorded with a right to rent).`];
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
