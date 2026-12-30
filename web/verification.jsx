// Tenant verification before letting (src/shared/verification.js, src/server/verification.js). Standard app style
// inside the app (plum headings and main buttons belong to the access screens only).
//   TenantVerification: what an invited tenant sees while verification is in progress (nothing of the rent account).
//   LandlordVerification: the Verification page of a tenancy held for verification: report, documents, Right to Rent
//   records, reference answers, decision with reasons, agreement and initial rent.
//   The full tenant journey (landlord set-up tenancies, Founder 29 Dec 2026; src/server/verification-journey.js) adds the
//   credit check with consent, the deposit (sandbox custodial scheme), the agreement in an overlay signed by ticking a
//   box, the assessment summary, and Approve, which starts the tenancy.
import { useEffect, useState } from 'react';
import * as V from '../src/shared/verification.js';
import { gbp, fD, fT, T0 } from '../src/shared/domain.js';
import { api, tPath, saveFile } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Panel, Tag, Gate, Banner, KeyVals, DataTable, Details, Fields, useValues, trim, Loading, Failed, Text, Pending } from './ui.jsx';
import { ChecksBody } from './skeletons.jsx';
import { readFile, DocumentBlock } from './documents.jsx';
import { inviteDialog, deleteTenancyDialog } from './owner.jsx';
import { siteOrigin } from './hosts.js';

// The privacy notice on the website, opened in a new tab so nothing typed is lost.
export const PrivacyLink = () => <a href={`${siteOrigin()}/#privacy`} target="_blank" rel="noopener noreferrer">How we use your information</a>;

const statusTag = s => { const [l, c] = V.REPORT_STATUS[s] || [s === 'submitted' ? 'Complete' : s === 'not_started' ? 'Not started' : s, s === 'submitted' ? 't-info' : 't-mute']; return <Tag c={c}>{l}</Tag>; };
const stageTag = s => { const [l, c] = V.STAGES[s] || [s, 't-mute']; return <Tag c={c}>{l}</Tag>; };
const kb = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
const money = p => (p == null ? '—' : gbp(p));
async function saveDoc(r) {
  const bin = atob(r.data), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return saveFile(r.name, new Blob([bytes], { type: r.mime }));
}
// DataTable takes { label } columns and { cells } rows.
const Tbl = ({ cols, rows, ...p }) => <DataTable cols={cols.map(c => ({ label: c.h, grow: c.grow }))} rows={rows.map(r => ({ cells: r }))} {...p} />;
const pounds = p => (p ? String(p / 100) : '');
const yes = [['yes', 'Yes'], ['no', 'No']];

/* ---------------- tenant ---------------- */
// Field specs for each step. Values come back flat; toAnswers turns them into the answers the server cleans again.
function stepFields(kind, a = {}, full = false, guarantorRequired = false) {
  if (full) switch (kind) {
    case 'address': return [
      { name: 'currentAddress', label: 'Your current address', required: true, full: true, value: a.currentAddress },
      { name: 'evidence', label: 'How will you show it?', type: 'select', required: true, full: true, options: [['document', 'Upload a utility bill, council tax bill or bank statement'], ['explain', 'I can’t: I’ll explain']], value: a.evidence || 'document' },
      { name: 'explanation', label: 'Explanation', type: 'textarea', value: a.explanation, when: v => v.evidence === 'explain' },
    ];
    case 'income': return [
      { name: 'annualGross', label: 'Yearly income before tax (£)', type: 'number', required: true, value: pounds(a.annualGross), attrs: { min: 0, step: '1' }, when: v => !v.noIncome },
      { name: 'noIncome', type: 'checkbox', label: 'I have no regular income', value: !!a.noIncome },
      { name: 'note', label: a.noIncome ? 'How you will pay the rent (for example savings or a guarantor)' : 'Note (optional)', type: 'textarea', value: a.note },
    ];
    case 'guarantor': return [
      ...(guarantorRequired ? [{ node: <Note>Your landlord has asked for a guarantor.</Note> }] : [{ name: 'provide', label: 'Do you have a guarantor?', type: 'select', required: true, full: true, options: [['yes', 'Yes, I’ll add their details'], ['no', 'No']], value: a.provide }]),
      { name: 'name', label: 'Guarantor’s full name', required: true, value: a.name, when: v => guarantorRequired || v.provide === 'yes' },
      { name: 'email', label: 'Their email', type: 'email', required: true, value: a.email, when: v => guarantorRequired || v.provide === 'yes' },
      { name: 'relationship', label: 'How you know them', required: true, value: a.relationship, when: v => guarantorRequired || v.provide === 'yes' },
      { name: 'consent', type: 'checkbox', label: 'They agree to be my guarantor and to my landlord contacting them', value: !!a.consent, when: v => guarantorRequired || v.provide === 'yes' },
    ];
    default: break;
  }
  switch (kind) {
    case 'personal': return [
      { name: 'legalName', label: 'Full legal name', required: true, value: a.legalName }, { name: 'otherNames', label: 'Other names you have used (optional)', value: a.otherNames },
      { name: 'phone', label: 'Mobile (optional)', type: 'tel', value: a.phone },
      { name: 'currentAddress', label: 'Current address', required: true, full: true, value: a.currentAddress }, { name: 'currentSince', label: 'Living there since', type: 'date', required: true, value: a.currentSince },
      { name: 'previousAddresses', label: 'Previous addresses in the last 3 years (optional)', type: 'textarea', value: a.previousAddresses },
    ];
    case 'right_to_rent': return [
      { name: 'route', label: 'How can your landlord check your right to rent?', type: 'select', required: true, full: true, options: V.RTR_ROUTES, value: a.route },
      { name: 'shareCode', label: 'Share code from GOV.UK (9 characters)', value: a.shareCode, when: v => v.route === 'share_code', help: a.shareCodeDeleted ? 'Deleted after your landlord recorded the check.' : 'Get one at gov.uk/prove-right-to-rent.' },
      { name: 'dob', label: 'Date of birth', type: 'date', value: a.dob, when: v => v.route === 'share_code' },
      { name: 'otherAdults', label: 'Other adults who will live with you (optional)', full: true, value: a.otherAdults },
      { name: 'note', label: 'Anything your landlord should know (optional)', type: 'textarea', value: a.note },
    ];
    case 'identity': return [];
    case 'address': return [
      { name: 'evidence', label: 'How will you show your current address?', type: 'select', required: true, full: true, options: [['document', 'Upload one recent document'], ['explain', 'I can’t: I’ll explain']], value: a.evidence },
      { name: 'explanation', label: 'Explanation', type: 'textarea', value: a.explanation, when: v => v.evidence === 'explain' },
    ];
    case 'employment': return [
      { name: 'status', label: 'Work status', type: 'select', required: true, options: V.EMPLOYMENT, value: a.status },
      { name: 'employer', label: 'Employer or business name', value: a.employer, when: v => ['employed', 'self_employed'].includes(v.status) },
      { name: 'jobTitle', label: 'Job title (optional)', value: a.jobTitle, when: v => ['employed', 'self_employed'].includes(v.status) },
      { name: 'since', label: 'Since (optional)', type: 'date', value: a.since, when: v => ['employed', 'self_employed'].includes(v.status) },
      { name: 'note', label: 'Anything else (optional)', type: 'textarea', value: a.note },
    ];
    case 'income': {
      const s = a.sources || [];
      return [0, 1, 2].flatMap(i => [
        { node: <h4 className="tv-sub">Income {i + 1}{i ? ' (optional)' : ''}</h4> },
        { name: `s${i}_kind`, label: 'Kind', type: 'select', options: V.INCOME_SOURCE_KINDS, value: s[i]?.kind || 'employment' },
        { name: `s${i}_payer`, label: 'Who pays it (optional)', value: s[i]?.payer },
        { name: `s${i}_amount`, label: 'Amount (£)', type: 'number', value: pounds(s[i]?.amount), attrs: { min: 0, step: '0.01' } },
        { name: `s${i}_period`, label: 'How often', type: 'select', options: V.PERIODS, value: s[i]?.period || 'monthly' },
        { name: `s${i}_basis`, label: 'Before or after tax', type: 'select', options: [['gross', 'Before tax (gross)'], ['net', 'After tax (net)']], value: s[i]?.basis || 'gross' },
        { name: `s${i}_who`, label: 'Whose income', type: 'select', options: [['me', 'Mine'], ['joint', 'A joint tenant’s']], value: s[i]?.who || 'me' },
        { name: `s${i}_jointName`, label: 'Joint tenant’s name', value: s[i]?.jointName, when: v => v[`s${i}_who`] === 'joint' },
        { name: `s${i}_jointConsent`, type: 'checkbox', label: 'They agree to their income being counted', value: !!s[i]?.jointConsent, when: v => v[`s${i}_who`] === 'joint' },
      ]).concat([
        { name: 'noIncome', type: 'checkbox', label: 'I have no regular income (explain below, for example savings or a guarantor)', value: !!a.noIncome },
        { name: 'note', label: 'Note (optional)', type: 'textarea', value: a.note },
      ]);
    }
    case 'credit': return [
      { name: 'provide', label: 'Add a credit report summary?', type: 'select', required: true, options: [['yes', 'Yes, I’ll upload its summary page'], ['no', 'No']], value: a.provide },
      { name: 'note', label: 'Note (optional)', type: 'textarea', value: a.note },
    ];
    case 'rental_history': return [
      { name: 'firstTime', type: 'checkbox', label: 'I have not rented before', value: !!a.firstTime },
      { name: 'history', label: 'Previous tenancies: address, dates and rent', type: 'textarea', value: a.history, when: v => !v.firstTime },
      { name: 'note', label: 'Anything else (optional)', type: 'textarea', value: a.note },
    ];
    case 'reference': return [
      { name: 'available', label: 'Can a previous landlord give a reference?', type: 'select', required: true, options: yes, value: a.available },
      { name: 'refName', label: 'Their name', value: a.refName, when: v => v.available === 'yes' }, { name: 'refContact', label: 'Their email or phone', value: a.refContact, when: v => v.available === 'yes' },
      { name: 'refRelationship', label: 'Which tenancy (address)', value: a.refRelationship, when: v => v.available === 'yes' },
      { name: 'permission', type: 'checkbox', label: 'I give permission for my landlord to ask them factual questions about my tenancy', value: !!a.permission, when: v => v.available === 'yes' },
      { name: 'reason', label: 'Why not? (optional)', type: 'textarea', value: a.reason, when: v => v.available === 'no' },
    ];
    case 'guarantor': return [
      { name: 'name', label: 'Guarantor’s name', required: true, value: a.name }, { name: 'contact', label: 'Their email or phone', required: true, value: a.contact },
      { name: 'relationship', label: 'How you know them', value: a.relationship },
      { name: 'amount', label: 'Their gross income (£)', type: 'number', value: pounds(a.amount), attrs: { min: 0, step: '0.01' } },
      { name: 'period', label: 'How often', type: 'select', options: V.PERIODS.filter(p => p[0] !== 'irregular'), value: a.period || 'annual' },
      { name: 'consent', type: 'checkbox', label: 'They agree to be checked by my landlord', value: !!a.consent },
    ];
    default: return [];
  }
}
function toAnswers(kind, v, full = false, guarantorRequired = false) {
  if (full && kind === 'guarantor' && guarantorRequired) return { ...v, provide: 'yes' };
  if (full || kind !== 'income') return v;
  return { noIncome: v.noIncome, note: v.note, sources: [0, 1, 2].map(i => ({ kind: v[`s${i}_kind`], payer: v[`s${i}_payer`], amount: v[`s${i}_amount`], period: v[`s${i}_period`], basis: v[`s${i}_basis`], who: v[`s${i}_who`], jointName: v[`s${i}_jointName`], jointConsent: v[`s${i}_jointConsent`] })).filter(s => Number(s.amount) > 0) };
}

export function TenantVerification() {
  const ctx = useApp();
  const { S, ui, setUI } = ctx;
  const v = S.verification, t = S.tenancy;
  if (!v) return <Banner tone="wait" title="Verification">Your landlord asked you to complete some checks before your tenancy starts. Verification isn’t available right now; please try again later or contact your landlord.</Banner>;
  const shown = v.checks;
  const needsWork = c => (c.required && c.state !== 'submitted') || c.review === 'requested' || c.review === 'disputed';
  const counted = shown.filter(c => c.required || c.state === 'submitted');
  const done = counted.filter(c => c.state === 'submitted' && !['requested', 'disputed'].includes(c.review)).length;
  const editable = V.TENANT_EDIT.includes(v.stage);
  // A step opens when it needs work or the tenant picks it. Every step done: the next thing is to send (or, once sent,
  // nothing to do), so no finished step is reopened unasked (Founder, 30 Dec 2026).
  const sel = shown.find(c => c.kind === ui.tvStep) || shown.find(needsWork) || (done === counted.length ? null : shown[0]);
  return <TenantVerificationBody v={v} t={t} shown={shown} sel={sel} counted={counted} done={done} editable={editable} setUI={setUI} />;
}
function TenantVerificationBody({ v, t, shown, sel, counted, done, editable, setUI }) {
  useStripeReturn();
  useDepositReturn(!!v.journey);
  const { openDialog } = useApp();
  const j = v.journey;
  return (
    <>
      <div className="top"><div>
        <h1>{j ? 'Your tenancy' : 'Your checks'} for {t.address}</h1>
        <p className="sub">{v.landlord} · {gbp(t.rent)} a month · starts {fD(t.start)}</p>
      </div></div>
      {j && <JourneyPhases j={j} />}
      {/* Only what the tenant needs to move forward (Founder, 30 Dec 2026): one line, with the start notice (CLO DPIA
          7C, unchanged and versioned) one click away. */}
      {v.stage === 'in_progress' && <p className="tv-lead">Complete each step, then send them to your landlord.</p>}
      <Details summary="How this works"><p>{v.notices.start}</p><p><PrivacyLink /></p></Details>
      {j ? <JourneyStatus v={v} j={j} /> : <TenantStatus v={v} />}
      {j && j.agreed && <PayPanel j={j} />}
      {j && j.agreed && j.deposit.status === 'protected' && <DepositProtected d={j.deposit} />}
      {j && j.agreed && <TenantInventory inv={j.inventory} />}
      {j && j.agreed && <Panel title="Your tenancy agreement"><Gate tone="ok" title="Signed by you and your landlord">Your landlord signed on {fT(j.agreement.landlordSignedAt)}. The signed agreement and its completion certificate go into Your documents when your rent account opens.</Gate><Row><Btn kind="link" icon="FileText" iconPosition="left" onClick={() => openAgreement(openDialog, j.agreement)}>Read the signed agreement</Btn></Row></Panel>}
      {j && !j.agreed && (j.canSign || j.agreement.signed || j.agreement.needsResign || j.agreement.withdrawn) && <AgreementPanel j={j} />}
      {j && j.summary && <SummaryPanel a={j.summary} tenant />}
      {editable && <>
        {/* The Get started bar (Founder, 30 Dec 2026): one pink bar filling as steps are done; the step list beside it
            shows each step's state, so there is no "8 of 8" line (screen readers still hear it). */}
        <div className="sp tv-sp"><div className="sp-bar" role="progressbar" aria-valuemin={0} aria-valuemax={counted.length} aria-valuenow={done} aria-label={`Your checks: ${done} of ${counted.length} steps complete`}><span style={{ width: (counted.length ? Math.round(done / counted.length * 100) : 0) + '%' }} /></div></div>
        <div className="tv-layout">
          <nav className="tv-steps" aria-label="Verification steps">
            <ol>{shown.map(c => (
              <li key={c.kind} className={c.kind === sel?.kind ? 'now' : ''}>
                <Btn kind="tertiary" size="sm" onClick={() => setUI({ tvStep: c.kind })} aria-current={c.kind === sel?.kind ? 'step' : undefined}>{c.label}</Btn>
                {c.review === 'requested' ? <Tag c="t-warn">Asked for</Tag> : c.review === 'disputed' ? <Tag c="t-warn">Questioned</Tag> : c.state === 'submitted' ? <Tag c="t-ok">Done</Tag> : c.state === 'draft' ? <Tag c="t-info">Saved</Tag> : c.required ? null : <Tag c="t-mute">Optional</Tag>}
              </li>))}</ol>
          </nav>
          {sel ? <TenantStep key={sel.kind + ':' + JSON.stringify(sel.answers) + sel.docCount} c={sel} v={v} next={() => { const i = shown.findIndex(c => c.kind === sel.kind); setUI({ tvStep: shown[i + 1]?.kind || 'submit' }); scrollTo(0, 0); }} />
            : v.canSubmit ? <SubmitPanel v={v} /> : <p className="tv-pick">To correct something or add evidence, choose the step.</p>}
        </div>
        {/* Send to your landlord: in the step column once every step is done; under a reopened step, in line with the
            step box (Founder, 30 Dec 2026). Never shown before the steps are done, so it is never a dead end. */}
        {sel && v.canSubmit && done === counted.length && <div className="tv-under"><SubmitPanel v={v} /></div>}
      </>}
      {v.reference && <Panel title="Your previous landlord’s reference">
        <KeyVals items={[['Tenancy', `${fD(v.reference.from)} to ${fD(v.reference.to)}`], ['Rent', money(v.reference.rent)], ['Rent paid on time', v.reference.paidOnTime], ['Arrears at the end', v.reference.arrearsAtEnd === 'yes' ? `Yes, ${money(v.reference.arrearsAmount)}` : 'No'], ['Deposit returned', v.reference.depositReturned], ...(v.reference.note ? [['Note', v.reference.note]] : [])]} />
        <Note>Tell your landlord if anything here is wrong.</Note>
      </Panel>}
      {/* Who has opened your documents: in the Rent account, under What your landlord can see (Founder, 30 Dec 2026). */}
    </>
  );
}

function TenantStatus({ v }) {
  const { openDialog, run } = useApp();
  const d = v.decision;
  const ask = () => openDialog({
    title: 'Ask your landlord to review the decision', ok: 'Send',
    intro: <p>{V.REVIEW_ROUTE}</p>,
    fields: [{ name: 'text', label: 'What do you think is wrong?', type: 'textarea', required: true }],
    submit: x => run(() => api('POST', '/api/verification/review-request', x), 'Sent to your landlord'),
  });
  if (v.stage === 'submitted') return <Gate tone="info" title="With your landlord">Your landlord is reviewing your evidence. You can still correct or add to it.</Gate>;
  if (v.stage === 'in_progress') return null;
  if (!d) return null;
  const reasons = <ul>{d.reasons.map(r => <li key={r.code}>{r.label}</li>)}</ul>;
  if (v.stage === 'approved' || v.stage === 'signed') return <Gate tone="ok" title="Approved">Next, your landlord arranges the tenancy agreement and records your first rent. Your rent account opens after that.</Gate>;
  if (v.stage === 'evidence_requested') return <Gate tone="wait" title="Your landlord asked for more evidence">{reasons}<p>{d.explanation}</p>{v.deadline && <p>Please add it by {fD(v.deadline)}, then send your checks again.</p>}</Gate>;
  if (v.stage === 'lapsed') return <Gate tone="wait" title="Lapsed">The evidence your landlord asked for didn’t arrive by the date given. This is not a decision against you. Contact your landlord if you still want to go ahead.</Gate>;
  return (
    <Gate tone="wait" title={v.stage === 'conditional' ? 'Your landlord has set a condition' : 'Your landlord’s decision'}>
      {reasons}<p>{d.explanation}</p>
      {v.stage === 'conditional' && v.condition && <p>Condition: {v.condition.label}{v.deadline ? `, by ${fD(v.deadline)}` : ''}.</p>}
      {d.reviewRoute && <Details summary="If you think this is wrong"><p>{d.reviewRoute}</p></Details>}
      {v.reviewOpen ? <p>Your review request is with your landlord.</p> : d.canAskReview && <Btn kind="secondary" onClick={ask}>Ask for a review</Btn>}
    </Gate>
  );
}

/* Stripe Identity (test mode only; CLO DPIA addendum 1, wording 7A and 7B). The consent tick is separate and unticked;
   "Use another way" is offered at every point with equal standing. */
function StripeIdentityStep({ v, back }) {
  const { act, toast } = useApp();
  const idv = v.identity, rec = idv.record, sc = idv.screen, alt = idv.alternative;
  const [ok, setOk] = useState(false), [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    try { const r = await api('POST', '/api/verification/identity/stripe/start', { consent: true }); location.assign(r.url); }
    catch (e) { toast(e.message); setBusy(false); }
  };
  const confirmed = rec?.status === 'verified' && !rec.withdrawnAt;
  const other = back || (() => act(() => api('POST', '/api/verification/identity/another-way'), 'You can upload a document instead'));
  return (
    <section className="panel tv-step" aria-labelledby="tv-step-h">
      <h2 id="tv-step-h">{sc.title}</h2>
      {idv.testMode && <Gate tone="info">{idv.testNote}</Gate>}
      {confirmed && <Gate tone="ok" title="Identity confirmed with Stripe">Confirmed {fT(rec.verifiedAt)}{rec.documentType ? ` using your ${rec.documentType}` : ''}. {sc.changeMind}</Gate>}
      {rec?.status === 'processing' && !rec.withdrawnAt && <Gate tone="info" title="Stripe is checking">This usually takes a few minutes. Press Check again to see the result.</Gate>}
      {rec?.notCompleted && <Gate tone="wait">{rec.notCompleted}</Gate>}
      {idv.canStart && !confirmed && <>
        <p>{sc.intro}</p>
        {/* Collapsible (Founder, 30 Dec 2026): Legal's 7A and 7B wording, unchanged, one click away beside the decision.
            The consent tick (separate, unticked) stays in view. */}
        <Details summary="What happens if you use Stripe">
          <ul>{sc.whatHappens.map(x => <li key={x}>{x}</li>)}</ul>
          <p>{sc.notRightToRent}</p>
          <p>{sc.changeMind}</p>
          <h3>{alt.title}</h3><p>{alt.text}</p>
          <p><PrivacyLink /></p>
        </Details>
        <Fields fields={[{ name: 'ok', type: 'checkbox', label: sc.consent }]} values={{ ok }} set={() => setOk} />
        <Row>
          <Btn kind="primary" disabled={!ok || busy} onClick={start}>{rec?.notCompleted ? 'Try again with Stripe' : sc.continueLabel}</Btn>
          <Btn kind="secondary" onClick={other}>{sc.otherLabel}</Btn>
        </Row>
      </>}
      {idv.canRefresh && <Row><Btn onClick={() => act(() => api('POST', '/api/verification/identity/stripe/refresh'), 'Updated')}>Check again</Btn></Row>}
      {(!idv.canStart || confirmed) && <><Details summary={alt.title}><p>{alt.text}</p><p><PrivacyLink /></p></Details>
        <Row><Btn kind="tertiary" onClick={other}>{sc.otherLabel}</Btn></Row></>}
    </section>
  );
}
// Back from Stripe's hosted page (/app#verify-return): fetch the result from Stripe (works without any webhook).
function useStripeReturn() {
  const { act, setUI } = useApp();
  useEffect(() => {
    if (location.hash !== '#verify-return') return;
    history.replaceState(null, '', location.pathname);
    setUI({ tvStep: 'identity' });
    act(() => api('POST', '/api/verification/identity/stripe/refresh'), r => (r?.identity?.record?.status === 'verified' ? 'Identity confirmed with Stripe' : 'Back from Stripe'));
  }, []);
}

function TenantStep({ c, v, next }) {
  const { run, toast, openDialog } = useApp();
  const full = !!v.journey, gReq = !!v.journey?.requireGuarantor;
  const fields = stepFields(c.kind, c.answers, full, gReq);
  const [vals, set] = useValues(fields);
  const [err, setErr] = useState('');
  const [toStripe, setToStripe] = useState(false);
  if (c.kind === 'identity' && (v.identity?.route === 'stripe' || toStripe)) return <StripeIdentityStep v={v} back={v.identity?.route === 'upload' ? () => setToStripe(false) : null} />;
  if (full && c.kind === 'credit') return <CreditStep c={c} j={v.journey} next={next} />;
  const altIdv = c.kind === 'identity' && v.identity?.route === 'upload' ? v.identity : null;
  const save = async submit => {
    setErr('');
    try { await api('PUT', `/api/verification/checks/${c.kind}`, { answers: toAnswers(c.kind, trim(vals), full, gReq), submit }); await run(async () => {}, submit ? 'Step complete' : 'Saved. You can finish later.'); if (submit) next(); }
    catch (e) { setErr(e.message); }
  };
  return (
    <section className="panel tv-step" aria-labelledby="tv-step-h">
      {/* A landlord's request is the one notice shown above the title (design system: notices above titles). */}
      {c.reviewNote && ['requested', 'disputed'].includes(c.review) && <Gate tone="wait" title="From your landlord">{c.reviewNote}</Gate>}
      <h2 id="tv-step-h">{c.label}</h2>
      {V.STEP_LEADS[c.kind] && <p>{V.STEP_LEADS[c.kind]}</p>}
      {/* The step's short notice (CLO DPIA 7C; Legal's memo 29 Dec 2026, 5.7), unchanged and versioned, one click away
          above the form and the upload (Founder, 30 Dec 2026). */}
      {(c.notice || altIdv || c.kind === 'right_to_rent') && <Details summary="Why we ask and who sees it">
        {altIdv && <><p>{altIdv.alternative.text}</p><p>{altIdv.alternative.cover}</p></>}
        {c.notice && <p>{c.notice}</p>}
        {c.kind === 'right_to_rent' && <p>This is not a check by RentWatch. Your landlord makes it and records the result.</p>}
        <p><PrivacyLink /></p>
      </Details>}
      <form onSubmit={e => { e.preventDefault(); save(true); }} noValidate>
        <Fields fields={fields} values={vals} set={set} cols={2} />
        {(c.evidenceTypes || V.EVIDENCE_TYPES[c.kind] || []).length > 0 && (!full || !['income', 'guarantor'].includes(c.kind) || c.documents.length > 0 || c.kind === 'income') && <StepDocuments c={c} />}
        {/* What is still missing, once the tenant has saved the step (not before they start). */}
        {c.missing.length > 0 && c.state === 'draft' && <Note>Still needed: {c.missing.join('; ')}.</Note>}
        <p className="err" role="alert">{err}</p>
        <Row>
          <Btn kind="primary" type="submit">Save and continue</Btn>
          <Btn kind="tertiary" onClick={() => save(false)}>Finish later</Btn>
        </Row>
        {altIdv?.canStart && <Row><Btn kind="link" onClick={() => setToStripe(true)}>Use Stripe instead</Btn></Row>}
      </form>
    </section>
  );
}

// Asks for the emailed code (C2) before the tenant opens one of their own documents.
export async function openOwnDocument(ctx, d) {
  const { openDialog, toast } = ctx;
  try { return await saveDoc(await api('GET', `/api/verification/documents/${d.id}`)); }
  catch (e) {
    if (e.status !== 403) return toast(e.message);
    const s = await api('POST', '/api/verification/step-up');
    openDialog({
      title: 'Enter the code we emailed you', ok: 'Open document',
      intro: <><p>To keep your documents safe, we’ve emailed you a 6-digit code.</p>{s.demo && <Note>Demo: the code is <b>{s.demo.code}</b>.</Note>}</>,
      fields: [{ name: 'code', label: 'Code', required: true, attrs: { inputMode: 'numeric', autoComplete: 'one-time-code' } }],
      submit: async x => { try { await api('POST', '/api/verification/step-up/confirm', { pending: s.pending, code: x.code }); await saveDoc(await api('GET', `/api/verification/documents/${d.id}`)); } catch (er) { return er.message; } },
    });
  }
}

export function StepDocuments({ c }) {
  const ctx = useApp();
  const { run, toast } = ctx;
  const types = c.evidenceTypes?.length ? c.evidenceTypes : V.EVIDENCE_TYPES[c.kind];
  const [type, setType] = useState(types[0][0]), [redacted, setRedacted] = useState(false), [health, setHealth] = useState(false), [busy, setBusy] = useState(false);
  const pick = async file => {
    if (!file) return;
    if (file.size > V.MAX_TV_BYTES) return toast(`${file.name} is larger than 3 MB.`);
    setBusy(true);
    await run(async () => api('POST', `/api/verification/checks/${c.kind}/documents`, { name: file.name, type, redacted, health, data: await readFile(file) }), 'Document added');
    setBusy(false);
  };
  return (
    <div className="tv-docs">
      <h3>{c.documents.length ? 'Your documents' : 'Upload a document'}</h3>
      {c.documents.map(d => (
        <div className="docrow" key={d.id}>
          <span className="doc-meta"><b>{d.name}</b><small>{d.evidence} · {kb(d.size)} · added {fT(d.at)}{d.redacted ? ' · redacted' : ''}</small></span>
          <Row>
            <Btn size="sm" onClick={() => openOwnDocument(ctx, d)} aria-label={`Open ${d.name}`}>Open</Btn>
            <Btn kind="tertiary" size="sm" onClick={() => run(() => api('POST', `/api/verification/documents/${d.id}/remove`), 'Removed')} aria-label={`Remove ${d.name}`}>Remove</Btn>
          </Row>
        </div>))}
      <Fields cols={2} values={{ type, redacted, health }} set={k => x => (k === 'type' ? setType(x) : k === 'redacted' ? setRedacted(x) : setHealth(x))} fields={[
        { name: 'type', label: 'What is it?', type: 'select', options: types, full: true },
        { name: 'redacted', type: 'checkbox', label: 'I have covered up information that isn’t needed' },
        { name: 'health', type: 'checkbox', label: V.STEP_NOTICES.health },
      ]} />
      <label className="file-btn">
        <input type="file" accept="application/pdf,image/jpeg,image/png" disabled={busy} aria-label="Choose a document" onChange={e => pick(e.target.files[0])} />
        <span><Pending busy={busy} pending="Uploading…">Choose a file</Pending></span>
      </label>
      <small className="note">PDF, JPEG or PNG, up to 3 MB.</small>
    </div>
  );
}

function SubmitPanel({ v }) {
  const { run } = useApp();
  const [ok, setOk] = useState(false);
  return (
    <Panel title="Send to your landlord">
      <Details summary="What happens next"><p>{v.notices.submit}</p></Details>
      <Fields fields={[{ name: 'ok', type: 'checkbox', label: 'My evidence is genuine and my own' }]} values={{ ok }} set={() => setOk} />
      <Row><Btn kind="primary" disabled={!ok} onClick={() => run(() => api('POST', '/api/verification/submit', { confirm: true }), 'Sent to your landlord')}>Send to my landlord</Btn></Row>
    </Panel>
  );
}


/* ---------------- the full tenant journey (landlord set-up tenancies) ---------------- */
// Where the tenant is: details (done when they joined), checks, signing, the landlord's signature, deposit and rent.
function JourneyPhases({ j }) {
  const now = j.phases.findIndex(p => !p.done);
  // On phones only the current stage shows, as one line (the full list takes three rows there).
  return (
    <>
      <ol className="tj-phases" aria-label="Your progress">
        {j.phases.map((p, i) => <li key={p.key} className={p.done ? 'done' : i === now ? 'now' : ''} aria-current={i === now ? 'step' : undefined}><span>{p.done ? '✓' : i + 1}</span>{p.label}</li>)}
      </ol>
      {now >= 0 && <p className="tj-phase-now">Stage {now + 1} of {j.phases.length}: <b>{j.phases[now].label}</b></p>}
    </>
  );
}
function JourneyStatus({ v, j }) {
  if (v.stage === 'in_progress') return null;
  if (v.stage === 'agreed') return <Gate tone="ok" title="Your landlord approved and signed">Next, pay {j.deposit.amount ? 'the deposit and ' : ''}your first month’s rent. Your rent account opens once {j.deposit.amount ? 'both are' : 'it is'} paid.</Gate>;
  if (v.stage === 'submitted') {
    // The agreement panel below says what to do; its own notice covers a changed agreement.
    if (!j.agreement.signed) return null;
    return <Gate tone="ok" title="With your landlord">Your landlord is reviewing your checks. You pay nothing until they approve and sign. You can still correct or add evidence.</Gate>;
  }
  return <TenantStatus v={v} />;
}

// The agreement in an overlay (dialog). Opening it from the tenant's screen is logged (shown before signing).
export function openAgreement(openDialog, a, title = 'Your tenancy agreement') {
  openDialog({ title, ok: 'Close', cancel: false, size: 'large', className: 'ta-dialog', submit: async () => undefined,
    intro: <><div className="ta-wrap" tabIndex={0} aria-label="Tenancy agreement text" dangerouslySetInnerHTML={{ __html: a.html }} />
      <small className="note">Document fingerprint (SHA-256): {a.signedTextHash || a.hash}{a.finalHash ? ` · executed copy ${a.finalHash}` : ''}</small></> });
}
function AgreementPanel({ j }) {
  const ctx = useApp();
  const { openDialog, run, toast } = ctx;
  const a = j.agreement;
  const [busy, setBusy] = useState(false);
  const open = async () => { try { await api('POST', '/api/verification/agreement/shown', { item: 'agreement', hash: a.hash }); await run(async () => {}); } catch (e) { return toast(e.message); } openAgreement(openDialog, a); };
  const viewDoc = d => api('POST', '/api/verification/agreement/shown', { item: d.id }).then(r => saveDoc(r.document), e => toast(e.message));
  const tick = async checked => {
    if (!checked || busy || a.signed) return;
    setBusy(true);
    try { await run(() => api('POST', '/api/verification/agreement/sign', { agree: true, hash: a.hash }), 'Agreement signed'); } catch (e) { toast(e.message); }
    setBusy(false);
  };
  return (
    <Panel title="Read and sign your tenancy agreement">
      {a.needsResign && <Gate tone="wait" title="The agreement has changed">It changed after you signed. Read the new version and sign it again.</Gate>}
      {a.landlordAddressMissing && <Gate tone="wait" title="Not ready to sign">Your landlord hasn’t given an address for notices yet. We’ve asked them for it.</Gate>}
      <p><Btn kind="link" icon="FileText" iconPosition="left" onClick={open}>Read the tenancy agreement</Btn></p>
      {j.preContract.length > 0 && <><p>Also read (clause 16):</p><ul>{j.preContract.map(d => <li key={d.label}>{d.label} {d.id && <Btn kind="link" size="xs" onClick={() => viewDoc(d)}>Open</Btn>}</li>)}</ul></>}
      <Note>{a.draft}</Note>
      {a.signed
        ? <><Gate tone="ok" title="Signed">You signed on {fT(a.tenantSignedAt)}. It becomes binding once your landlord approves and signs.</Gate>
          {j.canWithdraw && <Row><Btn kind="tertiary" onClick={() => run(() => api('POST', '/api/verification/agreement/withdraw'), 'Signature withdrawn')}>Withdraw my signature</Btn></Row>}</>
        : <>
          <Fields fields={[{ name: 'ok', type: 'checkbox', label: a.tickLabel, disabled: !a.shown || busy || !j.canSign, help: !a.shown ? 'Open the agreement and read it first.' : a.tickNote }]} values={{ ok: false }} set={() => tick} />
        </>}
    </Panel>
  );
}
function SummaryPanel({ a, tenant = false }) {
  if (!a) return null;
  return (
    <Panel title={tenant ? a.tenantTitle : a.title} intro={tenant ? a.tenantNote : null} collapsible={tenant} closed={tenant}>
      <SummaryBody a={a} tenant={tenant} />
    </Panel>
  );
}
// The summary's content; the tenant's Rent account shows it too, under What your landlord can see.
export function SummaryBody({ a, tenant = false }) {
  const list = (items, empty) => (items.length ? <ul>{items.map(x => <li key={x.text}>{x.text} <small className="note">From: {x.sources.join(', ')}</small></li>)}</ul> : <p>{empty}</p>);
  return (
    <>
      {/* The landlord's notice, wording unchanged, one click away (Founder, 30 Dec 2026). */}
      {!tenant && <Details summary="About this summary">{a.note}</Details>}
      <h3>Not provided yet</h3>{list(a.missing, 'Nothing missing.')}
      <h3>Things that don’t match</h3>{list(a.discrepancies, 'None found.')}
      <h3>Affordability reference</h3><p>{a.affordability.text} <small className="note">From: {a.affordability.sources.join(', ')}</small></p>
      {a.notes.length > 0 && <><h3>Other facts</h3>{list(a.notes, '')}</>}
      {!tenant && <small className="note">{a.name} · rules version {a.version} · report version {a.reportVersion}</small>}
    </>
  );
}

// After both signatures: the deposit (to the custodial scheme, simulated) and the first month's rent (to the landlord).
function PayPanel({ j }) {
  const { openDialog, run, toast } = useApp();
  const d = j.deposit, r = j.rent;
  const payDeposit = async () => {
    try {
      const p = await api('POST', '/api/verification/deposit/pay');
      if (p.url) { location.assign(p.url); return; }
      openDialog({ title: 'Deposit payment (simulated)', ok: `Pay ${gbp(p.amount)} (simulated)`,
        intro: <><Note>{d.testNote}</Note><p>This stands in for the deposit protection scheme’s payment page. No card details are asked for and nothing is charged.</p></>,
        submit: async () => { try { const c = await api('POST', '/api/verification/deposit/confirm', { ref: p.ref }); await run(async () => {}, c.status === 'protected' ? `Deposit protected (${c.schemeRef})` : 'Payment not completed'); } catch (e) { return e.message; } } });
    } catch (e) { toast(e.message); }
  };
  const payRent = async () => {
    try {
      const p = (await api('POST', '/api/verification/rent/pay', { method: r.methods[0] })).payment;
      if (p.checkout?.url) { location.assign(p.checkout.url); return; }
      openDialog({ title: 'First month’s rent (test payment)', ok: `Pay ${gbp(r.amount)} (test)`,
        intro: <><Note>Test mode: the simulated payment provider stands in for Stripe. Nothing is charged.</Note><p>{r.toLandlord}</p></>,
        submit: async () => { try { await api('POST', `/api/payments/${p.id}/demo-complete`, {}); await run(async () => {}, 'First month’s rent paid'); } catch (e) { return e.message; } } });
    } catch (e) { toast(e.message); }
  };
  return (
    <Panel title="Pay your deposit and first month’s rent">
      <KeyVals items={[
        ...(d.amount ? [['Deposit', `${gbp(d.amount)} · ${d.status === 'protected' ? `protected (${d.schemeRef})` : 'not paid yet'}`], ['Deposit goes to', d.schemeName]] : []),
        ['First month’s rent', `${gbp(r.amount)} · ${r.paid ? 'paid' : 'not paid yet'}`], ['Rent goes to', 'Your landlord’s own account'],
      ]} />
      {!r.enabled && !r.paid && <Gate tone="wait">Your landlord hasn’t switched on rent payments in RentWatch yet. We’ve told them.</Gate>}
      <Row>
        {j.canPayDeposit && <Btn kind="primary" onClick={payDeposit}>Pay {gbp(d.amount)} deposit</Btn>}
        {j.canPayRent && <Btn kind={j.canPayDeposit ? 'secondary' : 'primary'} onClick={payRent}>Pay {gbp(r.amount)} first month’s rent</Btn>}
      </Row>
      <Details summary="Where your money goes">
        {d.amount > 0 && <p>{d.notRentWatch} The scheme holds it until the tenancy ends. The legal limit is {d.capWeeks} weeks’ rent ({gbp(d.cap)}).</p>}
        <p>{r.toLandlord}</p>
      </Details>
      <Note>{d.testNote}</Note>
    </Panel>
  );
}
function DepositProtected({ d, landlord = false }) {
  return (
    <Panel title="Deposit" collapsible={!landlord}>
      {d.status === 'protected' ? <>
        <Gate tone="ok" title="Paid and protected">{gbp(d.amount)} paid {fT(d.paidAt)} and protected with {d.schemeName}, reference <b>{d.schemeRef}</b>. RentWatch does not hold it.</Gate>
        <KeyVals items={[['Protected', fT(d.protectedAt)], ['Protect and give prescribed information by', `${fD(d.protectBy)}${d.daysLeft != null ? ` (${d.daysLeft} day${d.daysLeft === 1 ? '' : 's'} from today)` : ''}`],
          ['Protection certificate', d.certificate?.text || '—'], ['Prescribed information', d.prescribedInformation?.text || '—']]} />
        <Note>{d.testNote}</Note>
      </> : <p>{d.amount ? `Not paid yet (${gbp(d.amount)}, at most ${gbp(d.cap)}: ${d.capWeeks} weeks’ rent). It is paid after you both sign.` : 'No deposit was asked for.'}</p>}
    </Panel>
  );
}
// The check-in inventory, before or at move-in: the tenant reads it and can comment.
function TenantInventory({ inv }) {
  const { openDialog, run, toast } = useApp();
  if (!inv) return null;
  const comment = () => openDialog({ title: 'Comment on the check-in inventory', ok: 'Send', intro: <Note>Say what you disagree with or want recorded, for example damage that was there before you moved in. Your landlord sees it.</Note>,
    fields: [{ name: 'text', label: 'Your comments', type: 'textarea', required: true }], submit: v => run(() => api('POST', '/api/verification/inventory/comment', v), 'Comment sent to your landlord') });
  return (
    <Panel title="Check-in inventory">
      {inv.document ? <><p>Your landlord added the check-in inventory ({inv.document.name}, {fT(inv.document.at)}).</p>
        <Row><Btn onClick={() => api('GET', '/api/verification/inventory').then(saveDoc, e => toast(e.message))}>Open</Btn><Btn kind="secondary" onClick={comment}>Add a comment</Btn></Row>
        {inv.comments.map(c => <Note key={c.at}>You commented {fT(c.at)}: “{c.text}”</Note>)}</>
        : <p>Your landlord adds the check-in inventory before or when you move in ({fD(inv.byDate)}). You’ll be able to read it here and comment.</p>}
    </Panel>
  );
}
// Back from Stripe's checkout for the first rent: the payment provider's webhook confirms it; just refresh.
function useDepositReturn(on) {
  const { act } = useApp();
  useEffect(() => {
    if (!on || !/^#(deposit|pay)-(return|cancelled)$/.test(location.hash)) return;
    history.replaceState(null, '', location.pathname);
    act(async () => ({}), 'Checking your payment');
  }, []);
}

// The credit check: consent first (separate, unticked); a soft search; the tenant sees the facts first, can explain and
// shares; not agreeing is recorded and never blocks sending.
function CreditStep({ c, j, next }) {
  const { run, toast } = useApp();
  const cr = j.credit, sc = cr.screen, a = c.answers || {};
  const [ok, setOk] = useState(false), [why, setWhy] = useState('');
  const go = async (path, body, msg, then = false) => { try { await run(() => api('POST', path, body), msg); if (then) next(); } catch (e) { toast(e.message); } };
  return (
    <section className="panel tv-step" aria-labelledby="tv-step-h">
      <h2 id="tv-step-h">{sc.title}</h2>
      {cr.testMode && <Gate tone="info">{sc.simulated}</Gate>}
      {a.declined ? <Gate tone="info" title="You chose not to have a credit check">{cr.line}</Gate>
        : a.result ? <>
          <h3>Your result</h3>
          <ul>{cr.facts.map(f => <li key={f}>{f}</li>)}</ul>
          {a.sharedAt ? <Gate tone="ok" title="Shared with your landlord">{a.explanation ? `With your explanation: “${a.explanation}”` : 'Without an explanation.'}</Gate> : <>
            <p>Only you can see this. Your landlord sees it when you share it.</p>
            <Fields fields={[{ name: 'why', label: sc.explainLabel, type: 'textarea' }]} values={{ why }} set={() => setWhy} />
            <Row><Btn kind="primary" disabled={!cr.canShare} onClick={() => go('/api/verification/credit/share', { explanation: why }, 'Shared with your landlord', true)}>{sc.share}</Btn></Row>
          </>}
        </> : <>
          <p>{sc.intro}</p>
          {/* Legal's wording (memo 29 Dec 2026, 5.2), unchanged, one click away beside the consent tick (Founder, 30 Dec 2026). */}
          <Details summary="What happens if you agree"><ul>{sc.points.map(x => <li key={x}>{x}</li>)}</ul><p><PrivacyLink /></p></Details>
          <Fields fields={[{ name: 'ok', type: 'checkbox', label: sc.consent }]} values={{ ok }} set={() => setOk} />
          <Row>
            <Btn kind="primary" disabled={!ok || !cr.canRun} onClick={() => go('/api/verification/credit/check', { consent: true }, 'Soft search done: check your result')}>{sc.agree}</Btn>
            <Btn kind="secondary" disabled={!cr.canRun} onClick={() => go('/api/verification/credit/decline', {}, 'Recorded', true)}>{sc.decline}</Btn>
          </Row>
        </>}
    </section>
  );
}

/* ---------------- landlord ---------------- */
export function LandlordVerification({ t }) {
  const ctx = useApp();
  const { go, ui, openDialog, run, act, toast, me, blocked } = ctx;
  const [s, setS] = useState(null), [err, setErr] = useState('');
  const first = () => api('GET', `/api/verification/tenancies/${t.id}`).then(r => { setS(r); setErr(''); }, e => setErr(e.message));
  useEffect(() => { first(); }, [t.id, t.rev]);
  const L = p => `/api/verification/tenancies/${t.id}${p}`;
  const reload = async () => setS(await api('GET', L('')));
  const call = (fn, msg) => run(async () => { const r = await fn(); await reload(); return r; }, msg);
  // The address and the way back are known before the report: only the report waits (Founder, 30 Dec 2026).
  if (!s) return (
    <>
      <div className="top"><div>
        <Btn kind="link" icon="ArrowLeft" iconPosition="left" onClick={() => go(ui.back || 'portfolio')}>Back</Btn>
        <h1>{t.address}</h1>
        <p className="sub">{t.tenant?.name} · {gbp(t.rent)} a month · starts {fD(t.start)} · <Text w="96px" /></p>
      </div></div>
      {err ? <Failed onRetry={first}><Banner>{err}</Banner></Failed> : <Loading label="the verification report"><ChecksBody /></Loading>}
    </>
  );
  const report = s.report?.content, a = report?.affordability;
  const iv = t.inviteStatus || { state: 'none' };
  const invite = () => act(async () => { const r = await api('POST', tPath(t, '/invites')); inviteDialog(ctx, r.demo?.code, r.expires); });
  const openDoc = d => api('GET', L(`/documents/${d.id}`)).then(saveDoc).then(reload, e => toast(e.message));
  const answers = c => api('GET', L(`/checks/${c.kind}`)).then(r => openDialog({
    title: c.label, ok: 'Close', cancel: false, submit: async () => undefined,
    intro: <><Note>Opening answers is logged and the tenant can see it.</Note><KeyVals items={Object.entries(r.answers).filter(([, x]) => x !== '' && x != null && !(Array.isArray(x) && !x.length)).map(([k, x]) => [k, Array.isArray(x) ? x.map(o => `${o.who === 'joint' ? `${o.jointName} (joint${o.jointConsent ? ', agreed' : ', not agreed'})` : 'Tenant'}: ${gbp(o.amount)} ${o.period}, ${o.basis}${o.payer ? `, paid by ${o.payer}` : ''}`).join('; ') : typeof x === 'boolean' ? (x ? 'Yes' : 'No') : String(x)])} /></>,
  }), e => toast(e.message));
  const review = c => openDialog({
    title: `Review: ${c.label}`, ok: 'Save',
    intro: <Note>Satisfactory means you have looked at the evidence and are content with it. It is not a check by RentWatch.</Note>,
    fields: [
      { name: 'review', label: 'Your review', type: 'select', required: true, options: [['verified', 'Satisfactory'], ['disputed', 'Question it (the tenant can correct it)']], value: 'verified' },
      ...(c.kind === 'income' ? [{ name: 'verifiedGross', label: 'Verified gross yearly income (£, optional)', type: 'number', help: 'Leave blank to use the tenant’s figures.', when: v => v.review === 'verified' }] : []),
      { name: 'note', label: 'Note (the tenant sees it if you question the evidence)', type: 'textarea' },
    ],
    submit: v => call(() => api('POST', L(`/checks/${c.kind}/review`), v), 'Saved'),
  });
  const rtr = () => openDialog({
    title: 'Record a Right to Rent check', ok: 'Record',
    intro: <><Note>{s.rtrNotice}</Note></>,
    fields: [
      { name: 'person', label: 'Adult checked', required: true, value: t.tenant.name },
      { name: 'method', label: 'Route you used', type: 'select', required: true, options: V.RTR_METHODS, value: 'home_office_online' },
      { name: 'originalSeen', type: 'checkbox', label: 'I checked the original document in the holder’s presence on the date below, and any copy is of that document', when: v => v.method === 'manual_original' },
      { name: 'result', label: 'Result', type: 'select', required: true, options: V.RTR_RESULTS, value: 'unlimited' },
      { name: 'checkedOn', label: 'Date of the check', type: 'date', required: true, value: T0() },
      { name: 'permissionEnds', label: 'Permission ends on', type: 'date', when: v => v.result === 'time_limited', help: 'Only you see the follow-up date. RentWatch reminds you 28 and 7 days before.' },
      { name: 'adultCount', label: 'How many adults will live here?', type: 'number', value: String(s.adultCount || 1), attrs: { min: 1, max: 10 } },
    ],
    submit: v => call(() => api('POST', L('/right-to-rent'), v), 'Check recorded'),
  });
  const reference = () => openDialog({
    title: 'Previous landlord’s answers', ok: 'Save',
    intro: <Note>Ask only these factual questions. The tenant can see the answers. Don’t record opinions, conduct or allegations.</Note>,
    fields: [
      { name: 'from', label: 'Tenancy from', type: 'date', required: true }, { name: 'to', label: 'Tenancy to', type: 'date', required: true },
      { name: 'rent', label: 'Rent (£ a month)', type: 'number' },
      { name: 'paidOnTime', label: 'Was rent paid on time?', type: 'select', required: true, options: [['yes', 'Yes'], ['mostly', 'Mostly'], ['no', 'No']] },
      { name: 'arrearsAtEnd', label: 'Arrears outstanding at the end?', type: 'select', required: true, options: yes },
      { name: 'arrearsAmount', label: 'Amount (£)', type: 'number', when: v => v.arrearsAtEnd === 'yes' },
      { name: 'depositReturned', label: 'Deposit returned', type: 'select', required: true, options: [['full', 'In full'], ['partly', 'Partly'], ['no', 'No']] },
      { name: 'note', label: 'Optional note (no health, criminal or personal opinions)', type: 'textarea' },
    ],
    submit: v => call(() => api('POST', L('/reference'), v), 'Saved'),
  });
  const decide = () => openDialog({
    title: `Decision on report version ${s.report.version}`, ok: 'Record decision',
    intro: <><Note>{s.composerGuidance}</Note>{!s.journey && V.approvalBlockers(report).length > 0 && <Gate tone="wait">{V.approvalBlockers(report)[0]}</Gate>}</>,
    fields: [
      { name: 'outcome', label: 'Decision', type: 'select', required: true, options: s.journey ? V.OUTCOMES.filter(o => o[0] !== 'APPROVE') : V.OUTCOMES, value: s.journey ? 'REQUEST_EVIDENCE' : 'APPROVE' },
      ...V.APPROVE_REASONS.map(([k, l]) => ({ name: 'r_' + k, type: 'checkbox', label: l, when: v => v.outcome === 'APPROVE' })),
      ...V.REQUEST_REASONS.map(([k, l]) => ({ name: 'r_' + k, type: 'checkbox', label: l, when: v => v.outcome === 'REQUEST_EVIDENCE' })),
      { name: 'condition', label: 'Condition', type: 'select', options: V.CONDITIONS, value: 'guarantor', when: v => v.outcome === 'CONDITIONAL' },
      ...V.DECLINE_REASONS.map(([k, l]) => ({ name: 'r_' + k, type: 'checkbox', label: `${k}: ${l}`, when: v => v.outcome === 'DECLINE' })),
      ...report.checks.filter(c => c.kind !== 'right_to_rent').map(c => ({ name: 'c_' + c.kind, type: 'checkbox', label: `Needs more: ${c.label}`, when: v => v.outcome === 'REQUEST_EVIDENCE' || (v.outcome === 'CONDITIONAL' && v.condition === 'evidence_by_date') })),
      { name: 'deadline', label: 'Reply by', type: 'date', value: '', when: v => ['REQUEST_EVIDENCE', 'CONDITIONAL'].includes(v.outcome), help: 'Leave blank for 14 days.' },
      { name: 'explanation', label: 'Explanation to the tenant', type: 'textarea', required: true },
      { name: 'alternatives', label: 'Alternatives you considered (needed for D1, D2 and D4)', type: 'textarea', when: v => v.outcome === 'DECLINE' },
    ],
    submit: v => {
      const reasons = v.outcome === 'CONDITIONAL' ? [v.condition] : Object.keys(v).filter(k => k.startsWith('r_') && v[k] && V.reasonsFor(v.outcome).some(r => 'r_' + r[0] === k)).map(k => k.slice(2));
      const checks = Object.keys(v).filter(k => k.startsWith('c_') && v[k]).map(k => k.slice(2));
      return call(() => api('POST', L('/decision'), { reportVersion: s.report.version, outcome: v.outcome, reasons, checks, deadline: v.deadline, explanation: v.explanation, alternatives: v.alternatives }), 'Decision recorded');
    },
  });
  const simple = (title, path, fields, ok, intro) => openDialog({ title, ok, intro, fields, submit: v => call(() => api('POST', L(path), v), 'Saved') });
  const canDecide = s.stage === 'submitted' && report;
  const j = s.journey;
  // Full journey: Approve fills in your details on the agreement, stores it and starts the tenancy.
  // Full journey: "Approve and sign" adds your signature line and date to the agreement your tenant signed; your tenant
  // then pays the deposit and the first month's rent. No bulk or one-click approval; nothing ticked by default.
  const approve = () => openDialog({
    title: 'Approve and sign', ok: 'Approve and sign',
    intro: <>{j.blockers.length > 0 && <Gate tone="wait" title="Not yet">{j.blockers.map(b => <p key={b}>{b}</p>)}</Gate>}
      <p>Approving adds your signature and the date to the tenancy agreement your tenant signed (nothing else in it changes). Your tenant then pays the deposit (to {j.deposit.schemeName}) and the first month’s rent (to your own account). The rent account opens once both are paid; the tenancy starts on {fD(t.start)}.</p>
      <Note>{s.composerGuidance}</Note></>,
    fields: [
      ...V.APPROVE_REASONS.map(([k, l]) => ({ name: 'r_' + k, type: 'checkbox', label: l, value: false })),
      { name: 'explanation', label: 'Note to your tenant', type: 'textarea', required: true },
      { name: 'confirm', type: 'checkbox', label: j.agreement.landlordConfirm, value: false },
    ],
    submit: v => call(() => api('POST', L('/decision'), { reportVersion: s.report.version, outcome: 'APPROVE', reasons: V.APPROVE_REASONS.map(r => r[0]).filter(k => v['r_' + k]), explanation: v.explanation, confirm: !!v.confirm }), 'Approved and signed'),
  });
  const changeTerms = () => openDialog({
    title: 'Change the tenancy terms', ok: 'Save',
    intro: <Note>{j.agreement.signed ? 'Your tenant has signed the agreement. Changing a term means they must read and sign it again.' : 'The agreement your tenant signs shows these terms.'} The deposit can be at most {gbp(j.deposit.cap)} ({j.deposit.capWeeks} weeks’ rent){j.deposit.status === 'protected' ? ' and, now it is paid and protected, can’t change here' : ''}.</Note>,
    fields: [
      { name: 'rent', label: 'Monthly rent (£)', type: 'number', value: String(j.terms.rent / 100) },
      { name: 'deposit', label: 'Deposit (£)', type: 'number', value: String(j.terms.deposit / 100) },
      { name: 'start', label: 'Tenancy start date', type: 'date', value: j.terms.start },
      { name: 'dueDay', label: 'Rent due day (1–28)', type: 'number', value: String(j.terms.dueDay), attrs: { min: 1, max: 28 } },
    ],
    submit: v => call(() => api('POST', L('/terms'), v), 'Terms saved'),
  });
  return (
    <>
      <div className="top">
        <div>
          <Btn kind="link" icon="ArrowLeft" iconPosition="left" onClick={() => go(ui.back || 'portfolio')}>Back</Btn>
          <h1>{t.address}</h1>
          <p className="sub">{t.tenant.name} · {gbp(t.rent)} a month · starts {fD(t.start)} · {stageTag(s.stage)}</p>
        </div>
        <Row className="tight">
          {!s.tenantJoined && <Btn kind="tertiary" icon="UserPlus" iconPosition="left" onClick={invite} disabled={!me.verified || blocked}>{iv.state === 'none' ? 'Invite tenant' : 'Reissue invite'}</Btn>}
          {t.deletable?.ok && <Btn kind="tertiary" className="btn-danger" icon="Trash2" iconPosition="left" onClick={() => deleteTenancyDialog(ctx, t, () => go(ui.back || 'portfolio', { tid: null }))}>Delete tenancy</Btn>}
        </Row>
      </div>
      {/* How verification works, wording unchanged, folded so the next step is the one notice in view (Founder, 30 Dec 2026). */}
      {j ? <Details summary="How verification before letting works">Your tenant completes their checks and signs the tenancy agreement. You review the evidence and decide. If you approve and sign, your tenant pays the deposit (to the custodial deposit scheme) and the first month’s rent (to your account), and the rent account opens. The tenancy starts on its start date. Right to Rent applies to every adult who will live here.</Details>
        : <Details summary="How verification before letting works">The tenancy starts once you approve, record the signed agreement and record the initial rent. Until then the tenant sees only their checks and no rent is charged. Right to Rent applies to every adult who will live here, whether or not you verify.</Details>}
      {j?.ready && <Banner tone="ok" title={j.readySubject}>{j.tenantName} has completed their checks and signed the tenancy agreement ({fT(j.readyAt)}). Review the evidence and the {j.summaryName} below, record Right to Rent if you haven’t, then decide.</Banner>}
      {j?.agreed && <Banner tone="ok" title="Signed by you and your tenant">Next, your tenant pays {j.deposit.amount ? `the deposit (${j.deposit.status === 'protected' ? 'protected' : 'not paid yet'}) and ` : ''}the first month’s rent ({j.rent.paid ? 'paid' : 'not paid yet'}). The rent account opens once both are paid.{!j.rent.enabled && !j.rent.paid ? ' Switch on rent payments in Settings, Payments, so your tenant can pay you.' : ''}</Banner>}
      {s.reviewOpen && <Banner tone="wait" title="The tenant asked you to review your decision">{(() => { const rq = s.messages.filter(m => m.kind === 'review').slice(-1)[0]; return rq ? <><q>{rq.text}</q> </> : null; })()}Consider what they say and record the outcome. <Btn kind="link" onClick={() => simple('Review outcome', '/review-outcome', [{ name: 'outcome', label: 'Outcome', type: 'select', options: [['reopen', 'Reopen for a new decision'], ['upheld', 'The decision stands']], value: 'reopen' }, { name: 'text', label: 'What you considered and why', type: 'textarea', required: true }], 'Record')}>Record outcome</Btn></Banner>}
      {!s.tenantJoined && <Note>Waiting for {t.tenant.name} to accept the invitation and create their account.</Note>}

      {report ? <Panel title={`Verification report, version ${s.report.version}`} intro={`Prepared ${fT(s.report.createdAt)}. Any change makes a new version.`}>
        <Tbl label="Checks" cols={[{ h: 'Check', grow: 1.2 }, { h: 'Status' }, { h: 'Sources', grow: 2 }, { h: '' }]} rows={report.checks.map(c => [
          <b>{c.label}</b>, statusTag(c.status),
          c.kind === 'right_to_rent' ? `${c.recorded} of ${c.expected} adults recorded${c.tenantRoute ? ` · tenant chose: ${(V.RTR_ROUTES.find(r => r[0] === c.tenantRoute) || [])[1]}` : ''}` : c.sources.filter(x => x.type !== 'declared').map(x => x.type === 'document' ? `${x.evidence} (${fD(new Date(x.at).toISOString().slice(0, 10))})` : x.type === 'landlord' ? `Your review${x.text ? ': ' + x.text : ''}` : x.text).join(' · ') || (c.status === 'not_requested' ? '' : 'Answers only'),
          <Row className="tight">{c.status !== 'not_requested' && <Btn size="xs" kind="tertiary" onClick={() => answers(c)}>Answers</Btn>}{c.kind !== 'right_to_rent' && c.status !== 'missing' && c.status !== 'not_requested' && !['approved', 'signed', 'released', 'declined', 'lapsed'].includes(s.stage) && <Btn size="xs" onClick={() => review(c)}>Review</Btn>}</Row>,
        ])} />
        {s.identity && <Note>{s.identity.line}.{s.identity.testNote ? ` ${s.identity.testNote}` : ''}</Note>}
        {report.missing.length > 0 && <Note>Missing: {report.missing.join(', ')}.</Note>}
        {report.questioned.length > 0 && <Note>Questioned: {report.questioned.join(', ')}.</Note>}
        <h3>Affordability</h3>
        <KeyVals label="Affordability" items={[
          ['Rent', `${gbp(a.monthlyRentPence)} a month (${gbp(a.annualRentPence)} a year)`],
          ['Reference income (rent × 30)', gbp(a.referenceIncomePence)],
          ['Verified gross yearly income', a.verifiedGrossPence ? gbp(a.verifiedGrossPence) : 'None reviewed yet'],
          ['Rent as a share of verified income', a.percent || '—'],
          ['Declared by the tenant', a.declaredGrossPence ? `${gbp(a.declaredGrossPence)} (${a.declaredPercent})` : '—'],
          ...(a.guarantorGrossPence ? [['Guarantor income (separate)', `${gbp(a.guarantorGrossPence)}${a.withGuarantorPercent ? `; with it, ${a.withGuarantorPercent}` : ''}`]] : []),
        ]} />
        <Note>{a.note} Policy: {a.policy}.</Note>
        {report.notes.map(n => <Note key={n}>{n}</Note>)}
        {canDecide && (j ? <Row>
          <Btn kind="primary" icon="Check" iconPosition="left" onClick={approve} disabled={j.blockers.length > 0}>Approve and sign</Btn>
          <Btn kind="secondary" onClick={decide}>Request evidence or decline</Btn>
          <Btn kind="tertiary" onClick={changeTerms}>Change terms</Btn>
        </Row> : <Row><Btn kind="primary" onClick={decide}>Record decision</Btn></Row>)}
        {canDecide && j?.blockers.length > 0 && <Note>Approve and sign is available once: {j.blockers.join(' ')}</Note>}
      </Panel> : <Panel title="Progress"><Tbl label="Checks" cols={[{ h: 'Step' }, { h: 'Status' }]} rows={s.checks.map(c => [c.label, statusTag(c.state)])} /><Note>The report appears when the tenant sends their checks.</Note></Panel>}

      {j && <JourneyLandlord j={j} t={t} openDialog={openDialog} />}

      <Panel title="Right to Rent">
        {/* The explanation folds up (Founder, 29 Dec 2026); the wording is unchanged (Legal). */}
        <Details summary="About Right to Rent checks"><Note>{s.rtrNotice}</Note>{s.identity && <Note>{s.identity.notRightToRent}</Note>}</Details>
        {s.rightToRent.length ? <Tbl label="Right to Rent records" cols={[{ h: 'Adult' }, { h: 'Route' }, { h: 'Result' }, { h: 'Checked' }, { h: 'Follow-up (only you see this)' }]} rows={s.rightToRent.map(r => [r.person, V.rtrMethodLabel(r.method), V.rtrResultLabel(r.result), `${fD(r.checkedOn)} by ${r.by}`, r.followUp ? fD(r.followUp) : '—'])} /> : <p>No check recorded yet.</p>}
        {!['released'].includes(s.stage) && <Row><Btn onClick={rtr}>Record a check</Btn></Row>}
      </Panel>

      {s.referencePermission && <Panel title="Previous landlord reference">
        {s.reference ? <KeyVals items={[['Tenancy', `${fD(s.reference.from)} to ${fD(s.reference.to)}`], ['Paid on time', s.reference.paidOnTime], ['Arrears at the end', s.reference.arrearsAtEnd], ['Deposit returned', s.reference.depositReturned]]} /> : <Note>The tenant gave permission to contact their previous landlord. Record their answers here.</Note>}
        <Row><Btn onClick={reference}>{s.reference ? 'Update answers' : 'Record answers'}</Btn></Row>
      </Panel>}

      {s.documents.length > 0 && <Panel title="Documents" intro="Each opening is logged and the tenant can see it.">
        {s.documents.map(d => <div className="docrow" key={d.id}><span className="doc-meta"><b>{d.evidence}</b><small>{V.checkLabel(d.check)} · {d.name} · {kb(d.size)}{d.redacted ? ' · redacted by the tenant' : ''}{d.health ? ' · may contain health information' : ''}</small></span><Btn size="sm" onClick={() => openDoc(d)} aria-label={`Open ${d.name}`}>Open</Btn></div>)}
      </Panel>}

      {s.stage === 'approved' && <Panel title="Tenancy agreement"><p>Record the agreement once you and the tenant have signed the same version (outside RentWatch).</p>
        <Btn kind="primary" onClick={() => simple('Agreement signed', '/agreement', [{ name: 'signedOn', label: 'Signed on', type: 'date', required: true, value: T0() }, { name: 'where', label: 'Where the signed agreement is kept', required: true }, { name: 'confirm', type: 'checkbox', label: 'We both signed the same version of the agreement' }], 'Record')}>Record signed agreement</Btn></Panel>}
      {s.stage === 'signed' && <Panel title="Initial rent"><p>Record the first rent once it has reached you. The tenancy then starts and the tenant’s rent account opens.</p>
        <Btn kind="primary" onClick={() => simple('Initial rent received', '/initial-rent', [{ name: 'amount', label: 'Amount (£)', type: 'number', required: true, value: String(t.rent / 100) }, { name: 'receivedOn', label: 'Received on', type: 'date', required: true, value: T0() }, { name: 'confirm', type: 'checkbox', label: 'The money has reached me' }], 'Start tenancy')}>Record initial rent</Btn></Panel>}
      {['evidence_requested', 'conditional'].includes(s.stage) && <Row>
        {s.deadline && s.deadline < T0() && <Btn onClick={() => simple('Record as lapsed', '/lapse', [{ name: 'explanation', label: 'What was asked for and when', type: 'textarea', required: true }], 'Record', <Note>Lapsed is not a decline. The tenant is told they can still contact you.</Note>)}>Record as lapsed</Btn>}
        <Btn kind="tertiary" onClick={() => simple('Reopen for a decision', '/reopen', [{ name: 'reason', label: 'Reason', type: 'textarea', required: true }], 'Reopen')}>Reopen for a decision</Btn>
      </Row>}
      {['declined', 'lapsed'].includes(s.stage) && !s.reviewOpen && <Row><Btn kind="tertiary" onClick={() => simple('Reopen for a decision', '/reopen', [{ name: 'reason', label: 'Reason', type: 'textarea', required: true }], 'Reopen')}>Reopen</Btn></Row>}

      {s.decisions.length > 0 && <Panel title="Decisions" collapsible closed>
        <Tbl label="Decisions" cols={[{ h: 'When' }, { h: 'Decision' }, { h: 'Report' }, { h: 'Reasons', grow: 2 }]} rows={s.decisions.slice().reverse().map(d => [fT(d.at), (V.OUTCOMES.find(o => o[0] === d.outcome) || [0, 'Lapsed'])[1], d.reportVersion ? `v${d.reportVersion}${d.stale ? ' (earlier version)' : ''}` : '—', `${d.reasons.map(V.reasonLabel).join('; ')}${d.reasons.length ? '. ' : ''}${d.explanation}`])} />
      </Panel>}
      {/* No Messages panel (Founder, 29 Dec 2026). What the landlord must still see from it: the tenant's comments on the
          check-in inventory. The review request's text is in the review notice above. */}
      {s.messages.some(m => m.kind === 'inventory') && <Panel title="Your tenant's comments on the check-in inventory">
        <ul className="tv-msgs">{s.messages.filter(m => m.kind === 'inventory').map(m => <li key={m.id}><small>{fT(m.at)}</small><p>{m.text.replace(/^Comment on the check-in inventory: /, '')}</p></li>)}</ul>
      </Panel>}
      <Panel title="Access log" collapsible closed>
        <Tbl label="Access log" cols={[{ h: 'When' }, { h: 'Who' }, { h: 'What' }]} rows={s.access.map(x => [fT(x.at), x.type === 'staff' ? `RentWatch operations (${x.reason})` : x.name, x.action])} empty="Nothing yet." />
      </Panel>
    </>
  );
}

// The landlord's view of the full journey: the RentWatch summary, the tenant's details, the agreement, the money and the
// check-in inventory.
function JourneyLandlord({ j, t, openDialog }) {
  return (
    <>
      <SummaryPanel a={j.summary} />
      <Panel title="Your tenant">
        <KeyVals items={[['Name', j.tenantName], ...(j.tenantDetails?.phone ? [['Phone', j.tenantDetails.phone]] : []), ['Email', t.tenant.email], ['Guarantor', j.requireGuarantor ? 'You asked for one' : 'Optional']]} />
      </Panel>
      <Panel title="Tenancy agreement">
        {j.agreement.final ? <Gate tone="ok" title="Signed by you and your tenant">Your tenant signed on {fT(j.agreement.tenantSignedAt)}; you signed on {fT(j.agreement.landlordSignedAt)}. The executed agreement with its completion certificate is in the tenancy’s documents.</Gate>
          : j.agreement.signed ? <Gate tone="ok" title="Signed by your tenant">Signed on {fT(j.agreement.tenantSignedAt)}. "Approve and sign" adds your signature and the date.</Gate>
          : j.agreement.needsResign ? <Gate tone="wait" title="Waiting for a new signature">The terms or your details changed after your tenant signed. They have been asked to sign again.</Gate>
          : <p>Not signed yet. Your tenant signs after sending their checks.</p>}
        <KeyVals items={[['Your name in the agreement', j.landlord.business && j.landlord.business !== j.landlord.name ? `${j.landlord.name} trading as ${j.landlord.business}` : j.landlord.name], ['Your address for notices', j.landlord.address || 'Not given: add it in Settings, Business details']]} />
        <Row><Btn kind="secondary" icon="FileText" iconPosition="left" onClick={() => openAgreement(openDialog, j.agreement, 'Tenancy agreement')}>{j.agreement.final ? 'Open the signed agreement' : 'Preview the agreement'}</Btn></Row>
        <Note>{j.agreement.draft}</Note>
      </Panel>
      {j.agreed && <>
        <DepositProtected d={j.deposit} landlord />
        <Panel title="First month’s rent"><p>{gbp(j.rent.amount)}: {j.rent.paid ? 'paid to your account' : 'not paid yet'}. It is paid through RentWatch’s payment provider to your own account.</p></Panel>
        <Panel title="Check-in inventory" intro={`Add the check-in inventory before or at move-in (${fD(j.inventory.byDate)}), so your tenant can see the condition of the home. Your tenant can read it and comment.`}>
          {j.inventory.due && <Gate tone="wait" title="Add the check-in inventory">Upload it here, or book an inventory clerk under Inventories.</Gate>}
          <DocumentBlock t={t} kind="checkin" canEdit />
          {j.inventory.comments.map(c => <Note key={c.at}>Your tenant commented {fT(c.at)}: “{c.text}”</Note>)}
        </Panel>
      </>}
    </>
  );
}
