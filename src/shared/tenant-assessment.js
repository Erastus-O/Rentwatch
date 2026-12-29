// The internal assessment summary for a tenant's checks (full tenant journey; the Founder calls it "our internal AI
// agent"). Built the same way as the Lettings advisory stub (ADR-L007): deterministic, from the report's own facts, no
// external model and no network. It lists missing items, discrepancies, the affordability ratio and the sources it used.
// It NEVER approves, declines, ranks, scores or recommends a decision (Legal's rule): the landlord decides, with reasons.
// ASSESSMENT_SETTINGS.mode is the switch: 'deterministic' (the default and the only mode built). An AI mode would need
// a contract, a DPIA update and the Founder's approval first; externalAi is frozen false.
export const ASSESSMENT_SETTINGS = Object.freeze({ mode: 'deterministic', externalAi: false });
export const ASSESSMENT_VERSION = 'RW-TV-ASSESS-2026-12-29';
export const ASSESSMENT_TITLE = 'Assessment summary';
export const ASSESSMENT_NOTE = 'Prepared automatically from your tenant\u2019s answers, documents and the checks recorded so far. It lists facts and gaps only. It does not make or suggest a decision: you decide, and give your reasons.';
// Words the summary must never contain (a decision, a ranking or a recommendation). Checked on every summary built.
export const FORBIDDEN = /\b(approv\w*|declin\w*|reject\w*|recommend\w*|advis(e|es|ed|able)|should (let|rent|accept|refuse)|accept(ed)? (the|this) (tenant|applicant)|refus(e|ed|al) (the|this) (tenant|applicant)|suitab\w*|unsuitab\w*|pass(ed|es)?|fail(ed|s|ure)?|scor(e|es|ed|ing)|rank(s|ed|ing)?|rating|low[- ]risk|high[- ]risk|good tenant|bad tenant|proceed)\b/i;

const gbp = p => '\u00a3' + (Number(p || 0) / 100).toLocaleString('en-GB', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

// report: the verification report content (src/shared/verification.js buildReport, full journey).
// extra: { identity (landlord view), deposit { status, amount, cap }, agreement { signed }, tenantName, invitedName, guarantorRequired }
export function buildAssessment(report, extra = {}) {
  if (ASSESSMENT_SETTINGS.mode !== 'deterministic') throw new Error('Only the deterministic assessment is built.');
  const missing = [], discrepancies = [], notes = [];
  const src = kind => [`check:${kind}`, ...((report.checks.find(c => c.kind === kind)?.sources || []).filter(s => s.type === 'document').map(s => `document:${s.id}`))];
  for (const c of report.checks) {
    if (c.status === 'missing') missing.push({ text: `${c.label}: not completed yet.`, sources: [`check:${c.kind}`] });
    if (c.status === 'disputed') missing.push({ text: `${c.label}: you questioned the evidence and it has not been corrected yet.`, sources: src(c.kind) });
  }
  if (report.rightToRent && report.rightToRent.status !== 'rtr_recorded') missing.push({ text: `Right to Rent: ${report.rightToRent.recorded || 0} of ${report.rightToRent.expected || 1} adults have a check recorded by you. RentWatch does not check Right to Rent.`, sources: ['check:right_to_rent'] });
  if (extra.deposit && extra.deposit.status !== 'protected') missing.push({ text: 'Deposit: not yet paid into the deposit protection scheme.', sources: ['deposit'] });
  if (extra.agreement && !extra.agreement.signed) missing.push({ text: 'Tenancy agreement: not signed by your tenant yet.', sources: ['agreement'] });
  // Discrepancies: facts that don't agree with each other. Facts only, for the landlord to ask about.
  if (extra.identity?.confirmed && extra.identity.nameMatch === false) discrepancies.push({ text: 'The name on the identity document differs from the name in the invitation. Married names, spelling and translated names often differ: ask your tenant.', sources: ['check:identity'] });
  if (extra.tenantName && extra.invitedName && extra.tenantName.trim().toLowerCase() !== extra.invitedName.trim().toLowerCase()) discrepancies.push({ text: `Your tenant gave their name as ${extra.tenantName}; the invitation was for ${extra.invitedName}.`, sources: ['invitation', 'tenant-details'] });
  const a = report.affordability || {};
  if (a.verifiedGrossPence && a.declaredGrossPence && Math.abs(a.verifiedGrossPence - a.declaredGrossPence) > a.declaredGrossPence * 0.1) discrepancies.push({ text: `The income you recorded as reviewed (${gbp(a.verifiedGrossPence)} a year) differs from what your tenant declared (${gbp(a.declaredGrossPence)} a year) by more than 10%.`, sources: src('income') });
  if (extra.deposit?.cap && extra.deposit.amount > extra.deposit.cap) discrepancies.push({ text: `The deposit (${gbp(extra.deposit.amount)}) is above the legal cap of ${gbp(extra.deposit.cap)}.`, sources: ['deposit'] });
  const credit = report.checks.find(c => c.kind === 'credit');
  if (credit?.creditLine) notes.push({ text: credit.creditLine, sources: ['check:credit'] });
  const g = report.checks.find(c => c.kind === 'guarantor');
  if (extra.guarantorRequired && g && g.status === 'missing') missing.push({ text: 'Guarantor: you asked for one and none has been added yet.', sources: ['check:guarantor'] });
  // Affordability: the ratio only (annual rent as a share of annual gross income), never a threshold verdict.
  const income = a.verifiedGrossPence || a.declaredGrossPence || 0;
  const affordability = income ? { annualRentPence: a.annualRentPence, incomePence: income, basis: a.verifiedGrossPence ? 'reviewed by you' : 'declared by your tenant', percent: a.verifiedGrossPence ? a.percent : a.declaredPercent,
    text: `Annual rent of ${gbp(a.annualRentPence)} is ${a.verifiedGrossPence ? a.percent : a.declaredPercent} of the annual gross income ${a.verifiedGrossPence ? 'you reviewed' : 'your tenant declared'} (${gbp(income)}).`, sources: src('income') }
    : { annualRentPence: a.annualRentPence, incomePence: 0, basis: 'none', percent: null, text: 'No income figure yet, so no ratio can be shown.', sources: ['check:income'] };
  if (a.guarantorGrossPence) notes.push({ text: `A guarantor with a declared annual income of ${gbp(a.guarantorGrossPence)} was added.`, sources: src('guarantor') });
  const out = { version: ASSESSMENT_VERSION, mode: ASSESSMENT_SETTINGS.mode, reportVersion: extra.reportVersion ?? null, title: ASSESSMENT_TITLE, note: ASSESSMENT_NOTE, missing, discrepancies, affordability, notes,
    sources: [...new Set([...missing, ...discrepancies, ...notes, affordability].flatMap(x => x.sources))] };
  assertAdvisory(out);
  return out;
}
// Refuses a summary that contains decision, ranking or recommendation words.
export function assertAdvisory(summary) {
  const words = JSON.stringify({ ...summary, sources: undefined });
  const m = words.match(FORBIDDEN);
  if (m) throw new Error(`The assessment summary must not contain decision words (found "${m[0]}").`);
  return true;
}
