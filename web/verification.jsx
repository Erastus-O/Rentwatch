// Tenant verification before letting (src/shared/verification.js, src/server/verification.js). Standard app style
// inside the app (plum headings and main buttons belong to the access screens only).
//   TenantVerification: what an invited tenant sees while verification is in progress (nothing of the rent account).
//   LandlordVerification: the Verification page of a tenancy held for verification: report, documents, Right to Rent
//   records, reference answers, decision with reasons, agreement and initial rent.
//   The full tenant journey (landlord set-up tenancies, Founder 29 Dec 2026; src/server/verification-journey.js) adds the
//   credit check with consent, the deposit (sandbox custodial scheme), the agreement in an overlay signed by ticking a
//   box, the assessment summary, and Approve, which starts the tenancy.
import { useEffect, useState } from 'react';
import { ProgressStepped } from '@nokgridcore/ui/progress-stepped';
import * as V from '../src/shared/verification.js';
import { gbp, fD, fT, T0 } from '../src/shared/domain.js';
import { api, tPath, saveFile } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Panel, Tag, Gate, Banner, KeyVals, DataTable, Details, Fields, useValues, trim } from './ui.jsx';
import { readFile } from './documents.jsx';
import { inviteDialog } from './owner.jsx';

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
      { name: 'annualGross', label: 'Annual gross income (£, before tax, from all sources)', type: 'number', required: true, value: pounds(a.annualGross), attrs: { min: 0, step: '1' }, when: v => !v.noIncome },
      { name: 'noIncome', type: 'checkbox', label: 'I have no regular income (explain below, for example savings or a guarantor)', value: !!a.noIncome },
      { name: 'note', label: 'Note (optional)', type: 'textarea', value: a.note },
    ];
    case 'guarantor': return [
      ...(guarantorRequired ? [{ node: <Note>Your landlord has asked for a guarantor.</Note> }] : [{ name: 'provide', label: 'Do you have a guarantor?', type: 'select', required: true, full: true, options: [['yes', 'Yes, I’ll add their details'], ['no', 'No']], value: a.provide }]),
      { name: 'name', label: 'Guarantor’s full name', required: true, value: a.name, when: v => guarantorRequired || v.provide === 'yes' },
      { name: 'email', label: 'Their email', type: 'email', required: true, value: a.email, when: v => guarantorRequired || v.provide === 'yes' },
      { name: 'relationship', label: 'How you know them (for example parent, employer)', required: true, value: a.relationship, when: v => guarantorRequired || v.provide === 'yes' },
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
      { name: 'shareCode', label: 'Share code from GOV.UK (9 characters)', value: a.shareCode, when: v => v.route === 'share_code', help: a.shareCodeDeleted ? 'Your landlord has recorded the check, so your share code has been deleted.' : 'Get one at gov.uk/prove-right-to-rent.' },
      { name: 'dob', label: 'Date of birth (for the share code check)', type: 'date', value: a.dob, when: v => v.route === 'share_code' },
      { name: 'otherAdults', label: 'Other adults who will live with you (names, optional)', full: true, value: a.otherAdults, help: 'Your landlord must check every adult the same way.' },
      { name: 'note', label: 'Anything your landlord should know (optional)', type: 'textarea', value: a.note },
    ];
    case 'identity': return [{ name: 'note', label: 'Note (optional)', value: a.note }];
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
      { name: 'provide', label: 'Do you want to add a credit report summary?', type: 'select', required: true, options: [['yes', 'Yes, I’ll upload its summary page'], ['no', 'No']], value: a.provide },
      { name: 'note', label: 'Note (optional)', type: 'textarea', value: a.note },
    ];
    case 'rental_history': return [
      { name: 'firstTime', type: 'checkbox', label: 'I have not rented before', value: !!a.firstTime },
      { name: 'history', label: 'Previous tenancies: address, dates and rent', type: 'textarea', value: a.history, when: v => !v.firstTime },
      { name: 'note', label: 'Anything else (optional; no health details or criminal records)', type: 'textarea', value: a.note },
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
  const sel = shown.find(c => c.kind === ui.tvStep) || shown.find(needsWork) || shown[0];
  const counted = shown.filter(c => c.required || c.state === 'submitted');
  const done = counted.filter(c => c.state === 'submitted' && !['requested', 'disputed'].includes(c.review)).length;
  const editable = V.TENANT_EDIT.includes(v.stage);
  return <TenantVerificationBody v={v} t={t} shown={shown} sel={sel} counted={counted} done={done} editable={editable} setUI={setUI} />;
}
function TenantVerificationBody({ v, t, shown, sel, counted, done, editable, setUI }) {
  useStripeReturn();
  useDepositReturn(!!v.journey);
  const j = v.journey;
  return (
    <>
      <div className="top"><div>
        <h1>{j ? 'Your tenancy' : 'Your checks'} for {t.address}</h1>
        <p className="sub">{v.landlord} · {gbp(t.rent)} a month · starts {fD(t.start)}</p>
      </div></div>
      {j && <JourneyPhases j={j} />}
      <Note>{v.notices.start}</Note>
      {j ? <JourneyStatus v={v} j={j} /> : <TenantStatus v={v} />}
      {j && j.canPay && <DepositPanel j={j} />}
      {j && j.deposit.status === 'protected' && <DepositProtected d={j.deposit} />}
      {j && (j.canSign || j.agreement.signed || j.agreement.needsResign) && <AgreementPanel j={j} />}
      {editable && <>
        <ProgressStepped className="progress" totalSteps={counted.length} currentStep={Math.min(counted.length, done + 1)} showLabel label={`${done} of ${counted.length} steps complete`} showPercentage={false} aria-label="Verification progress" />
        <div className="tv-layout">
          <nav className="tv-steps" aria-label="Verification steps">
            <ol>{shown.map(c => (
              <li key={c.kind} className={c.kind === sel.kind ? 'now' : ''}>
                <Btn kind="tertiary" size="sm" onClick={() => setUI({ tvStep: c.kind })} aria-current={c.kind === sel.kind ? 'step' : undefined}>{c.label}</Btn>
                {c.review === 'requested' ? <Tag c="t-warn">Asked for</Tag> : c.review === 'disputed' ? <Tag c="t-warn">Questioned</Tag> : c.state === 'submitted' ? <Tag c="t-ok">Done</Tag> : c.state === 'draft' ? <Tag c="t-info">Saved</Tag> : c.required ? null : <Tag c="t-mute">Optional</Tag>}
              </li>))}</ol>
          </nav>
          <TenantStep key={sel.kind + ':' + JSON.stringify(sel.answers) + sel.docCount} c={sel} v={v} next={() => { const i = shown.findIndex(c => c.kind === sel.kind); setUI({ tvStep: shown[i + 1]?.kind || 'submit' }); scrollTo(0, 0); }} />
        </div>
        {v.canSubmit && <SubmitPanel v={v} />}
      </>}
      {v.reference && <Panel title="Your previous landlord’s reference">
        <KeyVals items={[['Tenancy', `${fD(v.reference.from)} to ${fD(v.reference.to)}`], ['Rent', money(v.reference.rent)], ['Rent paid on time', v.reference.paidOnTime], ['Arrears at the end', v.reference.arrearsAtEnd === 'yes' ? `Yes, ${money(v.reference.arrearsAmount)}` : 'No'], ['Deposit returned', v.reference.depositReturned], ...(v.reference.note ? [['Note', v.reference.note]] : [])]} />
        <Note>Tell your landlord if anything here is wrong.</Note>
      </Panel>}
      <Messages items={v.messages} send={text => api('POST', '/api/verification/messages', { text })} />
      <Panel title="Who has opened your documents" collapsible>
        {v.access.length ? <Tbl label="Document access" cols={[{ h: 'When' }, { h: 'Who' }, { h: 'What' }]} rows={v.access.map(a => [fT(a.at), a.who, a.action.replace('document.', 'document ').replace('answers.view:', 'answers: ').replace('summary.view', 'summary')])} /> : <p>Nobody else has opened them yet.</p>}
      </Panel>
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
  if (v.stage === 'submitted') return <Gate tone="info" title="With your landlord">Your landlord is reviewing your evidence. You can still correct or add evidence; the report updates.</Gate>;
  if (v.stage === 'in_progress') return <Gate tone="info" title="Save and continue later">Your answers are saved each time you press Save. Complete each step, then send everything to your landlord.</Gate>;
  if (!d) return null;
  const reasons = <ul>{d.reasons.map(r => <li key={r.code}>{r.label}</li>)}</ul>;
  if (v.stage === 'approved' || v.stage === 'signed') return <Gate tone="ok" title="Approved">Your landlord approved your verification. Next, they arrange the tenancy agreement with you and record your first rent. Your rent account opens after that.</Gate>;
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
        <h3>What happens if you use Stripe</h3>
        <ul>{sc.whatHappens.map(x => <li key={x}>{x}</li>)}</ul>
        <Note>{sc.notRightToRent}</Note>
        <p>{sc.changeMind}</p>
        <Fields fields={[{ name: 'ok', type: 'checkbox', label: sc.consent }]} values={{ ok }} set={() => setOk} />
        <Row>
          <Btn kind="primary" disabled={!ok || busy} onClick={start}>{rec?.notCompleted ? 'Try again with Stripe' : sc.continueLabel}</Btn>
          <Btn kind="secondary" onClick={other}>{sc.otherLabel}</Btn>
        </Row>
      </>}
      {idv.canRefresh && <Row><Btn onClick={() => act(() => api('POST', '/api/verification/identity/stripe/refresh'), 'Updated')}>Check again</Btn></Row>}
      <h3>{alt.title}</h3>
      <p>{alt.text}</p>
      {(!idv.canStart || confirmed) && <Row><Btn kind="secondary" onClick={other}>{sc.otherLabel}</Btn></Row>}
      <small className="note">{sc.privacy} · Notice {idv.noticeVersion}</small>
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
    try { await api('PUT', `/api/verification/checks/${c.kind}`, { answers: toAnswers(c.kind, trim(vals), full, gReq), submit }); await run(async () => {}, submit ? 'Step complete' : 'Saved. You can continue later.'); if (submit) next(); }
    catch (e) { setErr(e.message); }
  };
  return (
    <section className="panel tv-step" aria-labelledby="tv-step-h">
      <h2 id="tv-step-h">{c.label}</h2>
      {c.notice && <Note>{c.notice}</Note>}
      {c.kind === 'right_to_rent' && <Gate tone="info">This is not a check by RentWatch. Your landlord makes it and records the result.</Gate>}
      {altIdv && <><p>{altIdv.alternative.text}</p><Note>{altIdv.alternative.cover}</Note>
        {altIdv.canStart && <Row><Btn kind="tertiary" onClick={() => setToStripe(true)}>Use Stripe instead</Btn></Row>}</>}
      {c.reviewNote && ['requested', 'disputed'].includes(c.review) && <Gate tone="wait" title="From your landlord">{c.reviewNote}</Gate>}
      <form onSubmit={e => { e.preventDefault(); save(true); }} noValidate>
        <Fields fields={fields} values={vals} set={set} cols={2} />
        {(c.evidenceTypes || V.EVIDENCE_TYPES[c.kind] || []).length > 0 && (!full || !['income', 'guarantor'].includes(c.kind) || c.documents.length > 0 || c.kind === 'income') && <StepDocuments c={c} />}
        {c.missing.length > 0 && <Note>Still needed: {c.missing.join('; ')}.</Note>}
        <p className="err" role="alert">{err}</p>
        <Row>
          <Btn kind="tertiary" onClick={() => save(false)}>Save and continue later</Btn>
          <Btn kind="primary" type="submit">Save and mark complete</Btn>
        </Row>
      </form>
    </section>
  );
}

// Asks for the emailed code (C2) before the tenant opens one of their own documents.
async function openOwnDocument(ctx, d) {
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

function StepDocuments({ c }) {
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
      <h3>Documents</h3>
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
        { name: 'redacted', type: 'checkbox', label: 'I have covered up details that aren’t needed (account numbers, spending, the type of a benefit, health details)' },
        { name: 'health', type: 'checkbox', label: V.STEP_NOTICES.health },
      ]} />
      <label className="file-btn">
        <input type="file" accept="application/pdf,image/jpeg,image/png" disabled={busy} aria-label="Choose a document" onChange={e => pick(e.target.files[0])} />
        <span>{busy ? 'Uploading…' : 'Choose a file'}</span>
      </label>
      <small className="note">PDF, JPEG or PNG, up to 3 MB. Photo details such as location are removed.</small>
    </div>
  );
}

function SubmitPanel({ v }) {
  const { run } = useApp();
  const [ok, setOk] = useState(false);
  return (
    <Panel title="Send to your landlord">
      <Note>{v.notices.submit}</Note>
      <Fields fields={[{ name: 'ok', type: 'checkbox', label: 'My evidence is genuine and my own' }]} values={{ ok }} set={() => setOk} />
      <Row><Btn kind="primary" disabled={!ok} onClick={() => run(() => api('POST', '/api/verification/submit', { confirm: true }), 'Sent to your landlord')}>Send to my landlord</Btn></Row>
    </Panel>
  );
}

function Messages({ items, send }) {
  const { run } = useApp();
  const [text, setText] = useState('');
  return (
    <Panel title="Messages" collapsible>
      {items.length ? <ul className="tv-msgs">{items.map(m => <li key={m.id}><small>{fT(m.at)} · {m.side === 'tenant' ? 'Tenant' : m.side === 'landlord' ? 'Landlord' : 'RentWatch'}</small><p>{m.text}</p></li>)}</ul> : <p>No messages yet.</p>}
      <Fields fields={[{ name: 'text', label: 'Message', type: 'textarea' }]} values={{ text }} set={() => setText} />
      <Row><Btn onClick={async () => { await run(() => send(text.trim()), 'Sent'); setText(''); }} disabled={!text.trim()}>Send</Btn></Row>
    </Panel>
  );
}

/* ---------------- the full tenant journey (landlord set-up tenancies) ---------------- */
// Where the tenant is: their details (done when they joined), checks, deposit, agreement.
function JourneyPhases({ j }) {
  const now = j.phases.findIndex(p => !p.done);
  return (
    <ol className="tj-phases" aria-label="Your progress">
      {j.phases.map((p, i) => <li key={p.key} className={p.done ? 'done' : i === now ? 'now' : ''} aria-current={i === now ? 'step' : undefined}><span>{p.done ? '✓' : i + 1}</span>{p.label}</li>)}
    </ol>
  );
}
function JourneyStatus({ v, j }) {
  if (v.stage === 'in_progress') return <Gate tone="info" title="Step 2 of 3: your checks">Complete each check below, then send them to your landlord. Your answers are saved each time you press Save. After that you pay the deposit and sign the tenancy agreement.</Gate>;
  if (v.stage === 'submitted') {
    if (j.deposit.status !== 'protected') return <Gate tone="info" title="Checks sent. Next: pay the deposit">Your landlord can see your checks. Now pay the deposit: it goes straight to an approved deposit protection scheme, which holds it until the tenancy ends.</Gate>;
    if (!j.agreement.signed) return <Gate tone="info" title={j.agreement.needsResign ? 'Please sign the agreement again' : 'Next: sign your tenancy agreement'}>{j.agreement.needsResign ? 'Your landlord changed the tenancy agreement after you signed it. Read the new version and sign it again.' : 'Read your tenancy agreement and tick the box to sign it.'}</Gate>;
    return <Gate tone="ok" title="All done: with your landlord">You have sent your checks, paid the deposit and signed the agreement. Your landlord is reviewing your report. You can still correct or add evidence; we tell your landlord.</Gate>;
  }
  return <TenantStatus v={v} />;
}

// The deposit: paid with Stripe in test mode, or a sandbox payment here; it goes to the custodial scheme (simulated).
function DepositPanel({ j }) {
  const { openDialog, run, toast } = useApp();
  const d = j.deposit;
  const pay = async () => {
    try {
      const r = await api('POST', '/api/verification/deposit/pay');
      if (r.url) { location.assign(r.url); return; }
      openDialog({
        title: 'Test payment (sandbox)', ok: `Pay ${gbp(r.amount)} with a test card`,
        intro: <><Note>{d.testNote}</Note><p>This sandbox stands in for the card payment page. No card details are asked for and nothing is charged.</p></>,
        submit: async () => { try { const c = await api('POST', '/api/verification/deposit/confirm', { ref: r.ref }); await run(async () => {}, c.status === 'protected' ? `Deposit paid and protected (${c.schemeRef})` : 'Payment not completed'); } catch (e) { return e.message; } },
      });
    } catch (e) { toast(e.message); }
  };
  return (
    <Panel title="Step 3 of 3: pay your deposit">
      <KeyVals items={[['Deposit', gbp(d.amount)], ['Paid to', d.schemeName], ['Held until', 'The end of your tenancy']]} />
      <p>Your deposit goes to an approved custodial deposit protection scheme, which holds it until the tenancy ends. RentWatch never holds your deposit. The legal limit is {d.capWeeks} weeks’ rent ({gbp(d.cap)}).</p>
      <Note>{d.testNote}</Note>
      <Row><Btn kind="primary" onClick={pay}>Pay {gbp(d.amount)} deposit</Btn></Row>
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
      </> : <p>{d.amount ? `Not paid yet (${gbp(d.amount)}, at most ${gbp(d.cap)}: ${d.capWeeks} weeks’ rent).` : 'No deposit was asked for.'}</p>}
    </Panel>
  );
}
// Back from Stripe's test checkout (/app#deposit-return): the server asks Stripe whether it was paid.
function useDepositReturn(on) {
  const { act } = useApp();
  useEffect(() => {
    if (!on || !/^#deposit-(return|cancelled)$/.test(location.hash)) return;
    const back = location.hash === '#deposit-return';
    history.replaceState(null, '', location.pathname);
    if (back) act(() => api('POST', '/api/verification/deposit/confirm', {}), r => (r?.status === 'protected' ? `Deposit paid and protected (${r.schemeRef})` : 'Waiting for Stripe to confirm the payment'));
  }, []);
}

// The agreement in an overlay (dialog).
export function openAgreement(openDialog, a, title = 'Your tenancy agreement') {
  openDialog({ title, ok: 'Close', cancel: false, size: 'large', className: 'ta-dialog', submit: async () => undefined,
    intro: <div className="ta-wrap" tabIndex={0} aria-label="Tenancy agreement text" dangerouslySetInnerHTML={{ __html: a.html }} /> });
}
function AgreementPanel({ j }) {
  const { openDialog, run, toast } = useApp();
  const a = j.agreement;
  const [opened, setOpened] = useState(false), [busy, setBusy] = useState(false);
  const open = () => { setOpened(true); openAgreement(openDialog, a); };
  const tick = async checked => {
    if (!checked || busy || a.signed) return;
    setBusy(true);
    try { await run(() => api('POST', '/api/verification/agreement/sign', { agree: true, hash: a.hash }), 'Agreement signed'); } catch (e) { toast(e.message); }
    setBusy(false);
  };
  return (
    <Panel title="Review and sign your tenancy agreement">
      {a.needsResign && <Gate tone="wait" title="The agreement has changed">Your landlord changed the agreement after you signed. Read the new version and sign it again.</Gate>}
      <p><Btn kind="link" icon="FileText" iconPosition="left" onClick={open}>Read the tenancy agreement</Btn></p>
      <Note>{a.draft}</Note>
      {a.signed
        ? <Gate tone="ok" title="Signed">Signed by {j.tenantName} on {fT(a.tenantSignedAt)}. Your landlord’s details and signature are added when they approve your checks; the signed agreement then appears in Your documents.</Gate>
        : <>
          <Fields fields={[{ name: 'ok', type: 'checkbox', label: a.signLabel, disabled: !opened || busy || !j.canSign, help: !opened ? 'Open the agreement and read it first.' : 'Ticking the box signs the agreement with your full name, the date and the time.' }]} values={{ ok: false }} set={() => tick} />
        </>}
    </Panel>
  );
}

// The credit risk check: consent first (separate, unticked); not agreeing is recorded and never blocks sending.
function CreditStep({ c, j, next }) {
  const { run, toast } = useApp();
  const cr = j.credit, sc = cr.screen, a = c.answers || {};
  const [ok, setOk] = useState(false);
  const go = async (path, body, msg) => { try { await run(() => api('POST', path, body), msg); next(); } catch (e) { toast(e.message); } };
  return (
    <section className="panel tv-step" aria-labelledby="tv-step-h">
      <h2 id="tv-step-h">{sc.title}</h2>
      {cr.testMode && <Gate tone="info">{sc.testMode}</Gate>}
      {a.result || a.declined ? <Gate tone={a.result ? 'ok' : 'info'} title={a.result ? 'Done' : 'You did not agree to a credit check'}>{cr.line}</Gate> : <>
        <p>{sc.notice}</p>
        <Fields fields={[{ name: 'ok', type: 'checkbox', label: sc.consent }]} values={{ ok }} set={() => setOk} />
        <Row>
          <Btn kind="primary" disabled={!ok || !cr.canRun} onClick={() => go('/api/verification/credit/check', { consent: true }, 'Credit check done')}>Agree and run the check</Btn>
          <Btn kind="secondary" disabled={!cr.canRun} onClick={() => go('/api/verification/credit/decline', {}, 'Recorded')}>{sc.decline}</Btn>
        </Row>
      </>}
      <small className="note">{sc.draft} · Notice {V.CREDIT_NOTICE_VERSION}</small>
    </section>
  );
}

/* ---------------- landlord ---------------- */
export function LandlordVerification({ t }) {
  const ctx = useApp();
  const { go, ui, openDialog, run, act, toast, me, blocked } = ctx;
  const [s, setS] = useState(null), [err, setErr] = useState('');
  useEffect(() => { api('GET', `/api/verification/tenancies/${t.id}`).then(setS, e => setErr(e.message)); }, [t.id, t.rev]);
  const L = p => `/api/verification/tenancies/${t.id}${p}`;
  const reload = async () => setS(await api('GET', L('')));
  const call = (fn, msg) => run(async () => { const r = await fn(); await reload(); return r; }, msg);
  if (err) return <Banner>{err}</Banner>;
  if (!s) return <p className="loading">Loading verification…</p>;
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
  const approve = () => openDialog({
    title: 'Approve and start the tenancy', ok: 'Approve',
    intro: <>{j.blockers.length > 0 && <Gate tone="wait" title="Not yet">{j.blockers.map(b => <p key={b}>{b}</p>)}</Gate>}
      <p>Approving adds your name, address for service and contact details to the tenancy agreement with your signature, stores the signed agreement in your and your tenant’s documents, and starts the tenancy: the rent account opens and the first rent is due on {fD(t.firstDue)}.</p>
      <Note>{s.composerGuidance}</Note></>,
    fields: [
      ...V.APPROVE_REASONS.map(([k, l], i) => ({ name: 'r_' + k, type: 'checkbox', label: l, value: i === 0 })),
      { name: 'explanation', label: 'Note to your tenant', type: 'textarea', required: true, value: 'The checks I needed are complete. Welcome to your new home.' },
      { name: 'landlordAddress', label: 'Your address for service (England or Wales)', required: true, value: j.landlord.address || '', help: 'Where your tenant can send notices. It appears on the agreement.' },
    ],
    submit: v => call(() => api('POST', L('/decision'), { reportVersion: s.report.version, outcome: 'APPROVE', reasons: V.APPROVE_REASONS.map(r => r[0]).filter(k => v['r_' + k]), explanation: v.explanation, landlordAddress: v.landlordAddress }), 'Approved: the tenancy has started'),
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
        </Row>
      </div>
      {j ? <Gate tone="info" title="Verification before letting">Your tenant completes their checks, pays the deposit into an approved deposit protection scheme and signs the tenancy agreement. The tenancy starts when you approve. Until then your tenant sees only their steps and no rent is charged. Right to Rent applies to every adult who will live here.</Gate>
        : <Gate tone="info" title="Verification before letting">The tenancy starts once you approve, record the signed agreement and record the initial rent. Until then the tenant sees only their checks and no rent is charged. Right to Rent applies to every adult who will live here, whether or not you verify.</Gate>}
      {j?.ready && <Banner tone="ok" title={j.readySubject}>{j.tenantName} has completed their checks, paid the deposit and signed the agreement ({fT(j.readyAt)}). Review the report below, record Right to Rent if you haven’t, then approve or record another decision.</Banner>}
      {s.reviewOpen && <Banner tone="wait" title="The tenant asked you to review your decision">Consider what they say (see Messages) and record the outcome. <Btn kind="link" onClick={() => simple('Review outcome', '/review-outcome', [{ name: 'outcome', label: 'Outcome', type: 'select', options: [['reopen', 'Reopen for a new decision'], ['upheld', 'The decision stands']], value: 'reopen' }, { name: 'text', label: 'What you considered and why', type: 'textarea', required: true }], 'Record')}>Record outcome</Btn></Banner>}
      {!s.tenantJoined && <Note>Waiting for {t.tenant.name} to accept the invitation and create their account.</Note>}

      {report ? <Panel title={`Verification report, version ${s.report.version}`} intro={`Prepared ${fT(s.report.createdAt)}. Decisions are recorded against this version; any change makes a new version.`}>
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
          <Btn kind="primary" icon="Check" iconPosition="left" onClick={approve} disabled={j.blockers.length > 0}>Approve</Btn>
          <Btn kind="secondary" onClick={decide}>Request evidence or decline</Btn>
          <Btn kind="tertiary" onClick={changeTerms}>Change terms</Btn>
        </Row> : <Row><Btn kind="primary" onClick={decide}>Record decision</Btn></Row>)}
        {canDecide && j?.blockers.length > 0 && <Note>Approve is available once: {j.blockers.join(' ')}</Note>}
      </Panel> : <Panel title="Progress"><Tbl label="Checks" cols={[{ h: 'Step' }, { h: 'Status' }]} rows={s.checks.map(c => [c.label, statusTag(c.state)])} /><Note>The report appears when the tenant sends their checks.</Note></Panel>}

      {j && <JourneyLandlord j={j} t={t} openDialog={openDialog} />}

      <Panel title="Right to Rent">
        <Note>{s.rtrNotice}</Note>
        {s.identity && <Note>{s.identity.notRightToRent}</Note>}
        {s.rightToRent.length ? <Tbl label="Right to Rent records" cols={[{ h: 'Adult' }, { h: 'Route' }, { h: 'Result' }, { h: 'Checked' }, { h: 'Follow-up (only you see this)' }]} rows={s.rightToRent.map(r => [r.person, V.rtrMethodLabel(r.method), V.rtrResultLabel(r.result), `${fD(r.checkedOn)} by ${r.by}`, r.followUp ? fD(r.followUp) : '—'])} /> : <p>No check recorded yet.</p>}
        {!['released'].includes(s.stage) && <Row><Btn onClick={rtr}>Record a check</Btn></Row>}
      </Panel>

      {s.referencePermission && <Panel title="Previous landlord reference">
        {s.reference ? <KeyVals items={[['Tenancy', `${fD(s.reference.from)} to ${fD(s.reference.to)}`], ['Paid on time', s.reference.paidOnTime], ['Arrears at the end', s.reference.arrearsAtEnd], ['Deposit returned', s.reference.depositReturned]]} /> : <Note>The tenant gave permission to contact their previous landlord. Record their answers here.</Note>}
        <Row><Btn onClick={reference}>{s.reference ? 'Update answers' : 'Record answers'}</Btn></Row>
      </Panel>}

      {s.documents.length > 0 && <Panel title="Documents" intro="Open a document only when you need it. Each opening is logged and the tenant can see it.">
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

      {s.decisions.length > 0 && <Panel title="Decisions" collapsible>
        <Tbl label="Decisions" cols={[{ h: 'When' }, { h: 'Decision' }, { h: 'Report' }, { h: 'Reasons', grow: 2 }]} rows={s.decisions.slice().reverse().map(d => [fT(d.at), (V.OUTCOMES.find(o => o[0] === d.outcome) || [0, 'Lapsed'])[1], d.reportVersion ? `v${d.reportVersion}${d.stale ? ' (earlier version)' : ''}` : '—', `${d.reasons.map(V.reasonLabel).join('; ')}${d.reasons.length ? '. ' : ''}${d.explanation}`])} />
      </Panel>}
      <Messages items={s.messages} send={text => api('POST', L('/messages'), { text }).then(reload)} />
      <Panel title="Access log" collapsible>
        <Tbl label="Access log" cols={[{ h: 'When' }, { h: 'Who' }, { h: 'What' }]} rows={s.access.map(x => [fT(x.at), x.type === 'staff' ? `RentWatch operations (${x.reason})` : x.name, x.action])} empty="Nothing yet." />
      </Panel>
    </>
  );
}

// The landlord's view of the full journey: the assessment summary, the tenant's details, the deposit and the agreement.
function JourneyLandlord({ j, t, openDialog }) {
  const a = j.assessment;
  const list = (items, empty) => (items.length ? <ul>{items.map(x => <li key={x.text}>{x.text} <small className="note">Sources: {x.sources.join(', ')}</small></li>)}</ul> : <p>{empty}</p>);
  return (
    <>
      {a && <Panel title={a.title} intro={a.note}>
        <h3>Missing</h3>{list(a.missing, 'Nothing missing.')}
        <h3>Discrepancies</h3>{list(a.discrepancies, 'None found.')}
        <h3>Affordability</h3><p>{a.affordability.text} <small className="note">Sources: {a.affordability.sources.join(', ')}</small></p>
        {a.notes.length > 0 && <><h3>Other facts</h3>{list(a.notes, '')}</>}
        <small className="note">{a.version} · report version {a.reportVersion} · deterministic summary, no AI service is used</small>
      </Panel>}
      <Panel title="Your tenant">
        <KeyVals items={[['Name', j.tenantName], ...(j.tenantDetails?.phone ? [['Phone', j.tenantDetails.phone]] : []), ['Email', t.tenant.email], ['Guarantor', j.requireGuarantor ? 'You asked for one' : 'Optional']]} />
      </Panel>
      <DepositProtected d={j.deposit} landlord />
      <Panel title="Tenancy agreement">
        {j.agreement.signed ? <Gate tone="ok" title="Signed by your tenant">Signed by {j.tenantName} on {fT(j.agreement.tenantSignedAt)}. Your details and signature are added when you approve.</Gate>
          : j.agreement.needsResign ? <Gate tone="wait" title="Waiting for a new signature">You changed the terms after your tenant signed. They have been asked to sign again.</Gate>
          : <p>Not signed yet. Your tenant signs after sending their checks and paying the deposit.</p>}
        <Row><Btn kind="secondary" icon="FileText" iconPosition="left" onClick={() => openAgreement(openDialog, j.agreement, 'Tenancy agreement (preview)')}>Preview the agreement</Btn></Row>
        <Note>{j.agreement.draft}</Note>
      </Panel>
    </>
  );
}
