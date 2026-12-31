// RentWatch Lettings screens (docs/lettings/PLAN.md): the tenant's Applications page and the landlord's Lettings page.
// Shown only when the server has Lettings on. Two modes, from the server (L.mode):
//   'full' (demo mode): every payment, check and signature is a sandbox simulation and every screen says so;
//   'applications' (release batch 2): viewings and applications only. No holding deposit, payment, check, signature or
//   tenancy step is shown; the screens say plainly that the next steps happen outside RentWatch.
// The server checks everything; buttons are only a convenience.
import { useCallback, useEffect, useState } from 'react';
import { Radio } from '@nokgridcore/ui/radio';
import { Checkbox } from '@nokgridcore/ui/checkbox';
import { useApp } from './App.jsx';
import { api, newKey } from './core.js';
import { Btn, Row, Tag, Gate, Banner, Figs, Panel, Note, Log, Details, DataTable, KeyVals, Draft, Fields, useValues, Loading, Failed, SkTop, SkPanel, SkFigs, SkTable } from './ui.jsx';
import { gbp, fD, fT, T0, pence } from '../src/shared/domain.js';
import * as R from '../src/shared/lettings.js';

const label = (map, k) => (map[k] || [k, 't-mute']);
const StatusTag = ({ map, k }) => <Tag c={label(map, k)[1]}>{label(map, k)[0]}</Tag>;
const CAT = { identity: 'Identity', right_to_rent: 'Right to rent', income: 'Income', credit: 'Credit check', rental_history: 'Rental history' };
const ROLE = Object.fromEntries(R.PARTICIPANT_ROLES);
const DOC_STATUS = { missing: ['Missing', 't-warn'], recorded: ['Recorded', 't-info'], delivered: ['Given to tenant', 't-ok'], acknowledged: ['Receipt acknowledged', 't-ok'] };
const money = v => { const p = pence(v); return Number.isFinite(p) ? p : NaN; };

export function TestMode({ who = 'tenant', L }) {
  if (L?.mode === 'applications') return <Banner tone="info" title="Viewings and applications only">{L.notice}</Banner>;
  return <Banner tone="info" title="Test mode">{R.TEST_MODE_NOTICE.replace(/^Test mode: /, '')} {who === 'landlord' ? 'Provider results, payments and signatures are sandbox simulations you can drive with the buttons marked "Sandbox".' : 'Payments and signatures are sandbox simulations.'}</Banner>;
}

// Lettings state is loaded separately from the main state and reloaded after every action.
function useLettings() {
  const { toast, openDialog } = useApp();
  const [L, setL] = useState(null), [err, setErr] = useState('');
  const load = useCallback(async () => { try { setL(await api('GET', '/api/lettings/state')); setErr(''); } catch (e) { setErr(e.message); } }, []);
  useEffect(() => { load(); }, [load]);
  const act = async (fn, msg) => { try { const r = await fn(); await load(); if (msg) toast(typeof msg === 'function' ? msg(r) : msg); return r; } catch (e) { toast(e.message); await load(); return null; } };
  const dialog = (spec, msg) => openDialog({ ...spec, submit: async (v, raw) => { try { const r = await spec.submit(v, raw); await load(); if (msg) toast(typeof msg === 'function' ? msg(r) : msg); return undefined; } catch (e) { return e.message; } } });
  return { L, err, load, act, dialog };
}
const Timeline = ({ events }) => (
  <Details summary={`Timeline (${events.length})`}>
    <Log items={events.slice().reverse().map((e, i) => <li key={i}><b>{fT(e.at)}</b> · {e.actor}: {e.text}</li>)} empty="Nothing yet." />
  </Details>
);
// D-0008: if the refund to the original payment cannot go through, the lead tenant adds a UK bank account in their own
// name here (signed in, password entered again). Only the last four digits are ever shown back.
function RefundRoute({ rr, name, dialog }) {
  const p = rr.payee, open = p && ['submitted', 'verified'].includes(p.status);
  return (<>
    {rr.replacementRequested && <Note>Your refund did not go through. A replacement has been requested and is waiting for approval by our finance team.</Note>}
    {p?.status === 'submitted' && <Note>Bank details ending {p.accountEnding} added. A RentWatch finance team member will contact you on the contact details we already held to confirm them. We will never ask you to change them by email or phone.</Note>}
    {p?.status === 'verified' && <Note>Bank details ending {p.accountEnding} confirmed. The transfer needs a second approval before it is sent (sandbox).</Note>}
    {p?.status === 'rejected' && <Note>We could not confirm the bank details you added, so nothing was sent to them. Add your details again, or contact support.</Note>}
    {!open && <Row><Btn kind="secondary" onClick={() => dialog({ title: 'Bank details for your refund (sandbox)', ok: 'Add bank details',
      intro: <Note>Only if the refund to your original payment can't go through. The account must be a UK bank account in your own name ({name}). Never enter details someone sent you. Test mode: use fictional details only.</Note>,
      fields: [{ name: 'accountName', label: 'Name on the account', required: true, value: name || '' }, { name: 'sortCode', label: 'Sort code (6 digits)', required: true }, { name: 'accountNumber', label: 'Account number (8 digits)', required: true },
        { name: 'ukAccountInOwnName', label: 'This is a UK bank account in my own name', type: 'checkbox' }, { name: 'password', label: 'Your RentWatch password (to confirm it is you)', type: 'password', required: true }],
      submit: v => api('POST', `/api/lettings/resolutions/${rr.resolutionId}/payee`, { ...v, ukAccountInOwnName: !!v.ukAccountInOwnName }) }, r => `Bank details ending ${r.accountEnding} added. We will contact you to confirm them.`)}>Add bank details for the refund</Btn></Row>}
  </>);
}
// Sandbox checkout: the browser never confirms a payment; these buttons ask the sandbox provider to send its events.
function SandboxPay({ attempt, act }) {
  if (!attempt || !['pending', 'processing', 'unknown', 'created'].includes(attempt.status)) return null;
  const sim = s => act(() => api('POST', `/api/lettings/sandbox/attempts/${attempt.id}`, { scenario: s }), 'Sandbox provider event delivered');
  return (
    <Gate tone="wait" title="Sandbox checkout">
      <p>No real payment page exists in test mode. Choose what the provider reports; RentWatch only records money when the provider's signed event is verified.</p>
      <Row>
        <Btn kind="primary" onClick={() => sim('succeeded')}>Sandbox: payment succeeds</Btn>
        <Btn onClick={() => sim('processing')}>Sandbox: processing</Btn>
        <Btn onClick={() => sim('failed')}>Sandbox: payment fails</Btn>
        <Btn kind="tertiary" onClick={() => sim('expired')}>Sandbox: checkout expires</Btn>
      </Row>
    </Gate>
  );
}

/* =================================== tenant =================================== */
const SECTION_FIELDS = {
  personal: [
    { name: 'legalName', label: 'Full legal name', required: true }, { name: 'phone', label: 'Phone (optional)', type: 'tel' },
    { name: 'currentAddress', label: 'Current address', required: true, full: true }, { name: 'addressSince', label: 'Living there since', type: 'date' },
    { name: 'intendedStart', label: 'When you would like to move in', type: 'date' }, { name: 'householdAdults', label: 'Adults who will live there', type: 'number' },
  ],
  identity: [
    { name: 'idRoute', label: 'How you will show your right to rent', type: 'select', options: R.ID_ROUTES, required: true, help: 'Every route counts the same. A time-limited right to rent is treated exactly like an unlimited one.' },
    { name: 'shareCodeGiven', label: 'I have a Home Office share code ready (if this applies to me)', type: 'checkbox' },
    { name: 'assistedRoute', label: 'I would like help from RentWatch support with this step', type: 'checkbox' },
  ],
  income: [
    { name: 's1kind', label: 'Main income', type: 'select', options: R.INCOME_KINDS, required: true }, { name: 's1amount', label: 'Amount (£)', help: 'Before tax if you know it.' },
    { name: 's1period', label: 'How often', type: 'select', options: [['monthly', 'Monthly'], ['weekly', 'Weekly'], ['four_weekly', 'Every 4 weeks'], ['annual', 'Yearly'], ['irregular', 'Irregular']] },
    { name: 's1basis', label: 'Before or after tax', type: 'select', options: [['gross', 'Before tax (gross)'], ['net', 'After tax (net)']] },
    { name: 's2kind', label: 'Other income (optional)', type: 'select', options: [['', 'None'], ...R.INCOME_KINDS.filter(k => k[0] !== 'none')] }, { name: 's2amount', label: 'Amount (£)', when: v => !!v.s2kind },
    { name: 's2period', label: 'How often', type: 'select', options: [['monthly', 'Monthly'], ['weekly', 'Weekly'], ['annual', 'Yearly']], when: v => !!v.s2kind },
    { node: <Note>Upload a payslip, a benefit letter, accounts or a bank statement later, or connect a bank where offered: every route is treated the same, and no bank connection is ever required.</Note>, mode: 'full' },
    { node: <Note>Uploads are not available. If the landlord needs evidence of income, they arrange it with you directly; every kind of evidence counts the same.</Note>, mode: 'applications' },
  ],
  history: [
    { name: 'hasPriorTenancy', label: 'Have you rented before?', type: 'select', options: [['yes', 'Yes'], ['no', 'No (this is not held against you)']], required: true },
    { name: 'referee', label: 'Previous landlord or agent we may ask for a reference', when: v => v.hasPriorTenancy === 'yes', mode: 'full' },
    { name: 'referee', label: R.REFEREE_LABEL_APPLICATIONS, when: v => v.hasPriorTenancy === 'yes', mode: 'applications' },
    { name: 'alternativeEvidence', label: 'Other evidence of paying housing costs (optional)', type: 'textarea', when: v => v.hasPriorTenancy === 'yes', help: R.FREE_TEXT_HINT },
  ],
  declarations: [
    { node: <Note>The landlord sees a necessary summary of verified results, never your documents, bank transactions or identity images. You can correct anything that is wrong and challenge a decision.</Note>, mode: 'full' },
    { node: <Note>The landlord of this home sees your answers, marked as declared by you and not checked by RentWatch. Other people on this application see your name, role and progress, never your answers. You can challenge a decision you think is wrong.</Note>, mode: 'applications' },
    { name: 'truthful', label: 'The information I give is true to the best of my knowledge', type: 'checkbox' },
    { name: 'sharingNotice', label: 'I have read what is shared with the landlord and why', type: 'checkbox' },
  ],
};
const toForm = (section, v = {}) => {
  if (section !== 'income') return { ...v };
  const [a = {}, b = {}] = v.sources || [];
  return { s1kind: a.kind || '', s1amount: a.amount ? String(a.amount / 100) : '', s1period: a.period || 'monthly', s1basis: a.basis || 'gross', s2kind: b.kind || '', s2amount: b.amount ? String(b.amount / 100) : '', s2period: b.period || 'monthly' };
};
const fromForm = (section, v) => {
  if (section === 'income') {
    const src = [];
    if (v.s1kind) src.push({ kind: v.s1kind, amount: v.s1kind === 'none' ? 0 : money(v.s1amount), period: v.s1period || 'monthly', basis: v.s1basis || 'gross' });
    if (v.s2kind) src.push({ kind: v.s2kind, amount: money(v.s2amount), period: v.s2period || 'monthly', basis: 'gross' });
    for (const s of src) if (s.kind !== 'none' && !(s.amount > 0)) throw new Error('Enter each amount in pounds, for example 2,450.');
    return { sources: src };
  }
  if (section === 'personal') return { ...v, householdAdults: v.householdAdults === '' ? '' : Number(v.householdAdults) };
  return v;
};
function SectionForm({ pid, section, saved, act, mode }) {
  const fields = SECTION_FIELDS[section].filter(f => !f.mode || f.mode === mode).map(f => (f.name ? { ...f, value: toForm(section, saved.values)[f.name] ?? (f.type === 'checkbox' ? false : f.name === 's1period' || f.name === 's2period' ? 'monthly' : f.name === 's1basis' ? 'gross' : '') } : f));
  const [v, set] = useValues(fields);
  const save = submit => act(() => api('POST', `/api/lettings/participants/${pid}/sections/${section}`, { values: fromForm(section, v), rev: saved.rev, submit }), submit ? 'Section submitted' : 'Draft saved');
  return (
    <div className="lt-section">
      <Fields fields={fields} values={v} set={set} cols={2} />
      <Row><Btn onClick={() => save(false)}>Save draft</Btn><Btn kind="primary" onClick={() => save(true)}>Submit this section</Btn>{saved.savedAt && <Note>Last saved {fT(saved.savedAt)}</Note>}</Row>
    </div>
  );
}
const SEC_TAG = { not_started: ['Not started', 't-mute'], draft: ['Draft saved', 't-info'], submitted: ['Submitted', 't-ok'] };

const HOME_COLS = [{ label: 'Home', grow: 3 }, { label: 'Area', grow: 2 }, { label: 'Rent', num: true }, { label: '' }];
const APP_COLS = [{ label: 'Home', grow: 3 }, { label: 'Lead applicant', grow: 2 }, { label: 'Status', grow: 2 }, { label: 'Updated' }];
export function TenantLettings() {
  const { toast } = useApp();
  const { L, err, load, act, dialog } = useLettings();
  const [homes, setHomes] = useState([]);
  useEffect(() => { fetch('/api/public/homes', { credentials: 'same-origin' }).then(r => r.json()).then(d => setHomes(d.homes || [])).catch(() => {}); }, []);
  // An invitation link (#lettings-invite=…) is kept through sign-in and claimed here.
  useEffect(() => {
    let t = null; try { t = sessionStorage.getItem('rw_lettings_invite'); } catch { /* private mode */ }
    if (!t) return;
    try { sessionStorage.removeItem('rw_lettings_invite'); } catch { /* private mode */ }
    api('POST', '/api/lettings/invites/claim', { token: t }).then(() => { toast('You joined the application.'); load(); }).catch(e => toast(e.message));
  }, []);
  if (!L) return (
    <>
      <SkTop title="Applications" />
      {err ? <Failed onRetry={load}><Banner>{err}</Banner></Failed>
        : <Loading label="your applications"><SkPanel title="Find a home" intro><SkTable cols={HOME_COLS} rows={5} widths={['70%', '60%', '50%', '']} /></SkPanel></Loading>}
    </>
  );
  const apply = async h => {
    const info = await api('GET', `/api/lettings/listings/${h.id}`).catch(e => { toast(e.message); return null; });
    if (!info) return;
    if (info.existing) return toast('You already have an application for this home.');
    dialog({
      title: 'Apply for ' + h.title, ok: 'Start application',
      intro: <><KeyVals items={[['Rent', gbp(info.rentPence) + ' a month (fixed; offers above it are not allowed)'], ['Deposit', info.depositPence ? gbp(info.depositPence) + (apps ? ' (agreed and paid directly with the landlord, never through RentWatch)' : '') : 'None stated'], ...(apps ? [] : [['Holding deposit', info.holdingPence ? gbp(info.holdingPence) + ' if the landlord asks for one (refundable, optional)' : 'Not stated']]), ['Fees', info.fees]]} />
        {apps && <Note>No fees or holding deposits are taken through RentWatch. Applying sends your application to the landlord; they decide and, if they approve, contact you about the next steps.</Note>}
        {info.attendedViewing ? <Gate tone="ok">You attended a viewing of this home.</Gate> : <Gate tone="info">You haven't attended a viewing here. You can apply after a virtual viewing, with an accessible alternative, or by choosing to apply without viewing.</Gate>}</>,
      fields: [
        ...(info.attendedViewing ? [] : [{ name: 'reason', label: 'Why you are applying without an in-person viewing', type: 'select', options: R.WAIVER_REASONS, required: true }, { name: 'ack', label: 'I understand I am applying without an in-person viewing', type: 'checkbox' }]),
        { name: 'intendedStart', label: 'When you would like to move in', type: 'date' }, { name: 'adults', label: 'Adults who will live there', type: 'number', value: '1' },
      ],
      submit: v => api('POST', '/api/lettings/applications', { listingId: h.id, intendedStart: v.intendedStart || undefined, householdAdults: Number(v.adults) || 1, ...(info.attendedViewing ? {} : { waiver: { reason: v.reason, acknowledged: !!v.ack } }) }),
    }, 'Application started. No fee is charged.');
  };
  const apps = L.mode === 'applications';
  const resend = () => act(async () => { const r = await api('POST', '/api/lettings/resend-verification'); if (r.demo?.verifyToken) await api('POST', '/api/auth/verify', { token: r.demo.verifyToken }); return r; }, r => (r?.demo ? 'Email verified (demo link)' : 'Verification link sent'));
  return (
    <>
      <div className="top"><div><h1>Applications</h1><Note>{apps ? 'Apply for a home after a viewing, complete your part and follow the landlord’s decision. If the landlord approves, the next steps are arranged with them directly.' : 'Apply for a home, complete your part, follow the landlord\'s decision and move in. One login from viewing to your rent account.'}</Note></div></div>
      <TestMode L={L} />
      {!L.verified && <Banner tone="wait">Verify your email before you apply. <Btn kind="link" onClick={resend}>Send the link again</Btn></Banner>}
      {L.applications.map(a => <TenantApp key={a.id} a={a} act={act} dialog={dialog} mode={L.mode} nextSteps={L.nextSteps} />)}
      <Panel title="Find a home" intro="Live adverts on RentWatch. Every advert shows one fixed rent; there are no application, referencing or viewing fees.">
        <DataTable label="Homes to apply for" cols={HOME_COLS} empty="No homes are advertised right now."
          rows={homes.slice(0, 12).map(h => ({ key: h.id, cells: [<b>{h.title}</b>, h.area, gbp(h.rent) + ' pcm', <Btn size="xs" onClick={() => apply(h)} disabled={!L.verified}>Apply</Btn>] }))} />
      </Panel>
    </>
  );
}

function TenantApp({ a, act, dialog, mode, nextSteps }) {
  const lead = a.me.role === 'lead', apps = mode === 'applications';
  const res = a.reservation, ten = a.tenancy, cur = a.decisions.find(d => d.current);
  const next = apps ? nextForApplicant(a) : nextForTenant(a);
  const k = () => ({ 'Idempotency-Key': newKey() });
  return (
    <Panel title={`${a.title} · ${a.area}`}>
      <Row className="tight"><StatusTag map={R.APP_STATUS} k={a.status} />{ten && <StatusTag map={R.TENANCY_STAGE} k={ten.stage} />}<Note>{gbp(a.rentPence)} a month · you are the {ROLE[a.me.role].toLowerCase()}</Note></Row>
      {next && <Gate tone="info" title="Next step">{next}</Gate>}
      <h3>People on this application</h3>
      <DataTable label="People" cols={[{ label: 'Name', grow: 2 }, { label: 'Role' }, { label: 'Progress' }]}
        rows={a.people.map(p => ({ key: p.id, cells: [p.name + (p.you ? ' (you)' : ''), ROLE[p.role], p.status === 'invited' ? 'Invited' : `${p.progress.done} of ${p.progress.total} sections`] }))} />
      {lead && ['initiated', 'reservation_pending', 'assessment_in_progress', 'info_required'].includes(a.status) && <Row>
        <Btn icon="UserPlus" iconPosition="left" onClick={() => dialog({ title: 'Add someone to the application', intro: <Note>{apps ? 'Add every adult who will live there, and any guarantor. Each person completes and sees only their own part.' : 'Every adult who will live there is checked. Each person completes and sees only their own information.'}</Note>, ok: 'Send invitation',
          fields: [{ name: 'role', label: 'Role', type: 'select', options: R.PARTICIPANT_ROLES.filter(r => r[0] !== 'lead'), required: true }, { name: 'name', label: 'Their name', required: true }, { name: 'email', label: 'Their email', type: 'email', required: true }],
          submit: v => api('POST', `/api/lettings/applications/${a.id}/participants`, v) }, r => (r?.demo?.token ? 'Invitation sent (demo link: #lettings-invite=' + r.demo.token + ')' : 'Invitation sent'))}>Add a person</Btn>
      </Row>}

      {res && (lead || a.me.role === 'joint') && <>
        <h3>Holding deposit</h3>
        {res.status === 'waived' ? <Note>No holding deposit: the landlord waived it.</Note> : <>
          <Row className="tight"><StatusTag map={R.RESERVATION_STATUS} k={res.status} /><Note>{gbp(res.amountPence)} (at most one week's rent: {gbp(res.capPence)})</Note></Row>
          {res.terms && res.status === 'offered' && <Note>{res.terms.text}</Note>}
          {res.status === 'offered' && lead && <Row><Btn kind="primary" onClick={() => act(() => api('POST', `/api/lettings/reservations/${res.id}/checkout`, { quoteRev: res.quoteRev }, k()), r => (r.status === 'UNKNOWN' ? r.message : 'Sandbox checkout opened'))}>Pay holding deposit (sandbox)</Btn><Note>Offer open until {fT(res.expiresAt)}.</Note></Row>}
          {lead && <SandboxPay attempt={res.attempt} act={act} />}
          {res.deadline && <KeyVals items={[['Received', fD(res.receivedDate)], ['Deadline to enter the agreement', fD(res.deadline) + ' (changes only if both sides agree in writing)']]} />}
          {res.changes.filter(c => c.status === 'proposed').map(c => <Gate key={c.id} tone="wait">{c.side === 'landlord' ? 'The landlord proposes' : 'You proposed'} moving the deadline to {fD(c.agreed)}.{c.side === 'landlord' && lead && <> <Btn kind="link" onClick={() => act(() => api('POST', `/api/lettings/deadline-agreements/${c.id}/accept`), 'Deadline change agreed in writing')}>Agree in writing</Btn></>}</Gate>)}
          {res.resolutions.filter(x => x.status !== 'superseded').map(x => <Note key={x.id}>{x.type === 'REFUND' ? 'Refund' : x.type.startsWith('CREDIT') ? 'Credited by agreement' : 'Kept after review'} of {gbp(x.amountPence)}: {x.status === 'completed' ? 'done' : x.status}{x.type === 'REFUND' && x.status !== 'completed' ? ` (due by ${fD(x.due)})` : ''}.</Note>)}
          {res.refunds.map(f => <Note key={f.id}>Refund {gbp(f.amountPence)}{f.route === 'bank_transfer' ? ` by bank transfer${f.accountEnding ? ` to your account ending ${f.accountEnding}` : ''}` : ''}: {f.status === 'succeeded' ? (f.route === 'bank_transfer' ? 'returned (confirmed on the bank statement)' : 'returned (confirmed by the provider)') : f.status === 'failed' ? 'did not go through, support is following it up' : f.status === 'over_cap' ? 'being checked by support' : f.status === 'unknown' ? 'sent, waiting for the provider to confirm' : 'on its way, not yet confirmed'}.</Note>)}
          {lead && res.refundRoute && <RefundRoute rr={res.refundRoute} name={a.people.find(p => p.you)?.name} dialog={dialog} />}
        </>}
      </>}

      <h3>Your part</h3>
      {apps && <Gate tone="info" title={R.APPLICATION_NOTICE.title}>{R.APPLICATION_NOTICE.paragraphs.map((t, i) => <p key={i}>{t}</p>)}<Note>{R.APPLICATION_NOTICE.more}</Note></Gate>}
      {Object.entries(a.me.sections).map(([s, saved]) => (
        <Details key={s} summary={<span>{R.SECTIONS[s].label} <Tag c={label(SEC_TAG, saved.status)[1]}>{label(SEC_TAG, saved.status)[0]}</Tag></span>}>
          {['initiated', 'reservation_pending', 'assessment_in_progress', 'info_required'].includes(a.status) ? <SectionForm pid={a.me.participantId} section={s} saved={saved} act={act} mode={mode} /> : <Note>{apps ? 'Submitted. If the landlord asks for more information, you can update it then.' : 'Submitted. Ask the landlord if something needs correcting, or dispute a result below.'}</Note>}
        </Details>
      ))}
      {a.me.checks.length > 0 && <>
        <h4>Your checks</h4>
        <DataTable label="Your checks" cols={[{ label: 'Check', grow: 2 }, { label: 'Status', grow: 2 }, { label: '' }]}
          rows={a.me.checks.map(c => ({ key: c.id, cells: [CAT[c.category], <StatusTag map={R.CHECK_STATUS} k={c.status} />, ['verified', 'action_required', 'unavailable'].includes(c.status) ? <Btn size="xs" kind="tertiary" onClick={() => dialog({ title: 'Something is wrong with this result', ok: 'Send', fields: [{ name: 'reason', label: 'What is wrong', type: 'textarea', required: true, help: R.FREE_TEXT_HINT }], submit: v => api('POST', `/api/lettings/checks/${c.id}/dispute`, v) }, 'Sent. The result is not treated as confirmed while it is reviewed.')}>Dispute</Btn> : ''] }))} />
      </>}
      {lead && ['assessment_in_progress', 'info_required'].includes(a.status) && <Row><Btn kind="primary" onClick={() => act(() => api('POST', `/api/lettings/applications/${a.id}/submit`, { rev: a.rev }), 'Application submitted')}>Submit application</Btn><Note>Everyone must have submitted their sections.</Note></Row>}

      {a.decisions.length > 0 && <>
        <h3>Decision</h3>
        {a.decisions.slice().reverse().map(d => (
          <Gate key={d.id} tone={d.outcome === 'DECLINE' ? 'block' : d.outcome.startsWith('APPROVE') ? 'ok' : 'info'} title={`${d.label}${d.current ? '' : ' (replaced)'}`}>
            <p>{d.explanation}</p><Note>Reasons: {d.reasons.join('; ')}. Decided by {d.by}, {fT(d.at)}.{d.condition ? ' Condition: ' + d.condition : ''}</Note>
            {d.challenge && <Note>Your challenge: {d.challenge.status.replace('_', ' ')}{d.challenge.note ? ` — ${d.challenge.note}` : ''}</Note>}
            {d.current && !d.challenge && d.outcome !== 'APPROVE' && <Btn kind="link" onClick={() => dialog({ title: 'Challenge this decision', intro: <Note>{apps ? 'An independent reviewer at RentWatch looks at it. If they uphold it, the landlord must look at your application again.' : 'An independent reviewer at RentWatch looks at it. Any holding deposit is handled separately and its deadlines don\'t change.'}</Note>, ok: 'Send challenge',
              fields: [{ name: 'text', label: 'What you think is wrong', type: 'textarea', required: true, help: R.FREE_TEXT_HINT }], submit: v => api('POST', `/api/lettings/applications/${a.id}/challenges`, { decisionId: d.id, text: v.text }) }, 'Challenge sent')}>Challenge this decision</Btn>}
          </Gate>
        ))}
      </>}
      {cur && cur.outcome === 'APPROVE' && !ten && (apps ? <Gate tone="ok" title="What happens next">{nextSteps}</Gate> : <Note>Your tenancy is being prepared.</Note>)}
      {ten && <TenantTenancy a={a} ten={ten} res={res} act={act} dialog={dialog} lead={lead} />}
      {lead && !['withdrawn', 'declined', 'expired', 'tenancy_linked'].includes(a.status) && <Row><Btn kind="tertiary" onClick={() => dialog({ title: 'Withdraw your application?', intro: <Note>{apps ? 'The landlord is told and stops considering your application.' : 'Checks stop. Any holding deposit is resolved separately under the law.'}</Note>, ok: 'Withdraw', fields: [{ name: 'confirm', label: 'Yes, withdraw my application', type: 'checkbox' }], submit: v => api('POST', `/api/lettings/applications/${a.id}/withdraw`, { confirm: !!v.confirm }) }, 'Application withdrawn')}>Withdraw</Btn></Row>}
      <Timeline events={a.events} />
    </Panel>
  );
}
function TenantTenancy({ a, ten, res, act, dialog, lead }) {
  const me = ten.envelope?.signers.find(s => s.you);
  const k = () => ({ 'Idempotency-Key': newKey() });
  return (<>
    <h3>Agreement and move-in</h3>
    <KeyVals items={[['Home', ten.terms.address], ['Rent', gbp(ten.terms.rentPence) + ' a month, periodic (no fixed end date)'], ['Start', fD(ten.terms.startDate)], ['Deposit', gbp(ten.terms.depositPence)], ['Tenants', ten.terms.parties.map(p => p.name).join(', ')]]} />
    <Details summary="Preview of the agreement (illustration only)"><Draft label="Agreement preview" text={ten.agreementPreview} height={200} /></Details>
    <h4>Documents</h4>
    <DataTable label="Documents" cols={[{ label: 'Document', grow: 3 }, { label: 'Status', grow: 2 }, { label: '' }]}
      rows={ten.documents.filter(d => d.applicability !== 'NOT_REQUIRED').map(d => ({ key: d.item, cells: [d.label, d.deliveredOn ? `Given ${fD(d.deliveredOn)}` + (d.ackAt ? ', acknowledged' : '') : <StatusTag map={DOC_STATUS} k={d.status} />, d.status === 'delivered' ? <Btn size="xs" onClick={() => act(() => api('POST', `/api/lettings/tenancies/${ten.tenancyId}/documents/${d.item}/ack`), 'Receipt acknowledged')}>I have received it</Btn> : ''] }))} />
    {ten.envelope && <><h4>Signatures (sandbox)</h4>
      <Note>{ten.envelope.signers.map(s => `${s.name}: ${s.signed ? 'signed' : 'not yet signed'}`).join(' · ')}. Nothing is binding until everyone has signed the same version.</Note>
      {me && !me.signed && ['sent', 'partially_signed'].includes(ten.envelope.status) && <Row><Btn kind="primary" onClick={() => act(() => api('POST', `/api/lettings/tenancies/${ten.tenancyId}/sign`, {}), 'Signed in the sandbox')}>Sign (sandbox)</Btn></Row>}</>}
    {['executed', 'commenced'].includes(ten.stage) && <>
      <h4>Move-in payments</h4>
      <DataTable label="Move-in payments" cols={[{ label: 'Item', grow: 2 }, { label: 'Amount', num: true }, { label: 'Covered', num: true }, { label: 'To pay', num: true }]}
        rows={ten.money.lines.map(l => ({ key: l.id, cells: [l.kind === 'INITIAL_RENT' ? 'First month’s rent' : 'Tenancy deposit', gbp(l.amount), gbp(l.covered), gbp(l.due)] }))} />
      {res && ['received', 'resolution_due'].includes(res.status) && lead && <Row><Btn onClick={() => dialog({ title: 'Use your holding deposit?', intro: <Note>With your agreement, your holding deposit of {gbp(res.amountPence)} counts towards one payment. Otherwise it is refunded within 7 days of signing.</Note>, ok: 'Agree',
        fields: [{ name: 'destination', label: 'Count it towards', type: 'select', options: [['deposit', 'The tenancy deposit'], ['rent', 'The first month’s rent']], required: true }, { name: 'agree', label: 'I agree in writing', type: 'checkbox' }],
        submit: v => api('POST', `/api/lettings/reservations/${res.id}/credit-consents`, { destination: v.destination, agree: !!v.agree }) }, 'Holding deposit credited by agreement')}>Use my holding deposit</Btn></Row>}
      {lead && ten.money.total > 0 && <Row><Btn kind="primary" onClick={() => act(() => api('POST', `/api/lettings/tenancies/${ten.tenancyId}/move-in-checkout`, {}, k()), 'Sandbox checkout opened')}>Pay {gbp(ten.money.total)} (sandbox)</Btn><Note>No fees. Rent can't be asked for before everyone signs.</Note></Row>}
      {lead && <SandboxPay attempt={ten.money.attempt} act={act} />}
      {ten.protection && <Note>Deposit protection: {ten.protection.status.replace(/_/g, ' ')}{ten.protection.due ? `, due by ${fD(ten.protection.due)}` : ''}{ten.protection.scheme ? ` with ${ten.protection.scheme}` : ''}.</Note>}
      {ten.moveIn && <>
        <h4>Moving in</h4>
        <KeyVals items={[['Tenancy start (legal)', fD(ten.moveIn.legalStart)], ['Appointment', ten.moveIn.scheduledAt ? ten.moveIn.scheduledAt.replace('T', ' at ') : 'Not arranged yet'], ['Keys', ten.moveIn.keysConfirmed ? 'Received' : ten.moveIn.keysOffered ? 'The landlord says they handed them over' : 'Not yet']]} />
        <Row>
          {ten.moveIn.keysOffered && !ten.moveIn.keysConfirmed && <Btn kind="primary" onClick={() => act(() => api('POST', `/api/lettings/tenancies/${ten.tenancyId}/move-in`, { action: 'confirm_keys' }), 'Keys confirmed')}>I have the keys</Btn>}
          <Btn kind="tertiary" onClick={() => dialog({ title: 'Report a move-in problem', intro: <Note>RentWatch support contacts you and the landlord. Nothing is cancelled or locked automatically.</Note>, ok: 'Report', fields: [{ name: 'issue', label: 'What is wrong', type: 'textarea', required: true }], submit: v => api('POST', `/api/lettings/tenancies/${ten.tenancyId}/move-in`, { action: 'problem', issue: v.issue }) }, 'Reported to support')}>Report a problem</Btn>
        </Row>
      </>}
    </>}
    {ten.stage === 'commenced' && <Gate tone="ok">Your tenancy has started. Your rent account is under Rent account, with the same login.</Gate>}
  </>);
}
// Applications mode: no holding deposit, checks, agreement or move-in in RentWatch.
function nextForApplicant(a) {
  const lead = a.me.role === 'lead', mine = a.me.progress.done < a.me.progress.total;
  if (a.status === 'assessment_in_progress') return mine ? 'Complete and submit your part.' : lead ? 'When everyone has submitted their part, submit the application to the landlord.' : 'Waiting for the others to finish.';
  if (a.status === 'info_required') return 'The landlord asked for more information (see the decision below). Update your answers, then submit again.';
  if (['submitted', 'reviewing'].includes(a.status)) return 'The landlord is reviewing your application. Nothing is decided automatically.';
  if (a.status === 'declined') return 'The landlord did not approve this application. Their reasons are below. If you think the decision is wrong, you can ask for an independent review.';
  return null;
}
function nextForTenant(a) {
  const lead = a.me.role === 'lead', res = a.reservation, ten = a.tenancy;
  const mine = a.me.progress.done < a.me.progress.total;
  if (a.status === 'initiated') return 'The landlord is reviewing your interest and will say whether a holding deposit is needed. You can start your sections now.';
  if (a.status === 'reservation_pending' && res?.status === 'checkout_locked') return 'Waiting for the payment provider to confirm. Nothing is taken twice.';
  if (a.status === 'reservation_pending' && res?.status === 'offered') return lead ? 'Read the holding deposit terms and pay it (sandbox), or contact the landlord.' : 'The lead applicant pays the holding deposit.';
  if (a.status === 'assessment_in_progress') return mine ? 'Complete and submit your sections.' : lead ? 'When everyone has submitted, submit the application.' : 'Waiting for the others to finish.';
  if (a.status === 'info_required') return 'The landlord asked for more information. Update your sections, then submit again.';
  if (['submitted', 'reviewing'].includes(a.status)) return 'Checks are running and the landlord is reviewing. Nothing is decided automatically.';
  if (a.status === 'conditional') return 'Approved subject to a condition. The landlord will confirm when it is met.';
  if (ten?.stage === 'draft') return 'The landlord is preparing the agreement and the documents you must receive first.';
  if (ten?.stage === 'issued') return 'Read the agreement and sign it (sandbox).';
  if (ten?.stage === 'executed') return 'Pay the move-in amount and arrange the key handover.';
  return null;
}

/* =================================== landlord =================================== */
// embedded: shown as the Applications tab of Bookings, which gives the page its title and the mode notice.
export function LandlordLettings({ embedded = false } = {}) {
  const { ui, setUI } = useApp();
  const { L, err, load, act, dialog } = useLettings();
  if (!L) return err ? <Failed onRetry={load}><Banner>{err}</Banner></Failed> : (
    <Loading label="applications">
      {!embedded && <SkTop title="Lettings" />}
      <SkFigs n={4} sub={0} />
      <SkPanel title="Applications"><SkTable cols={APP_COLS} rows={4} widths={['75%', '60%', '55%', '60%']} /></SkPanel>
    </Loading>
  );
  const sel = ui.lapp && L.applications.find(a => a.id === ui.lapp);
  if (sel) return L.mode === 'applications' ? <LandlordApplication a={sel} L={L} act={act} back={() => setUI({ lapp: null })} /> : <LandlordApp a={sel} L={L} act={act} dialog={dialog} back={() => setUI({ lapp: null })} />;
  const A = L.applications;
  if (L.mode === 'applications') return (
    <>
      {/* The mode notice sits above the title (Founder, 29 Dec 2026). */}
      {!embedded && <TestMode who="landlord" L={L} />}
      {!embedded && <div className="top"><div><h1>Lettings</h1><Note>Applications for your live adverts. You decide each one, with written reasons.</Note></div></div>}
      {!A.length ? <Note>Application figures appear once a renter applies to one of your live adverts.</Note> : <Figs items={[[A.filter(a => ['initiated', 'assessment_in_progress'].includes(a.status)).length, 'Being completed'], [A.filter(a => a.status === 'reviewing').length, 'To review', A.some(a => a.status === 'reviewing')], [A.filter(a => a.status === 'info_required').length, 'Information requested'], [A.filter(a => a.status === 'approved').length, 'Approved']]} />}
      <Panel title="Applications">
        <DataTable label="Applications" cols={APP_COLS} empty="No applications yet. Renters apply from your live adverts after a viewing."
          rows={A.map(a => ({ key: a.id, label: 'Open application for ' + a.title, onOpen: () => setUI({ lapp: a.id }), cells: [<b>{a.title}</b>, a.people.find(p => p.role === 'lead')?.name, <StatusTag map={R.APP_STATUS} k={a.status} />, fT(a.updatedAt)] }))} />
      </Panel>
    </>
  );
  return (
    <>
      {!embedded && <div className="top"><div><h1>Lettings</h1><Note>Applications for your live adverts: reservation, checks, the assessment report, your decision, the agreement and move-in. You decide; nothing is decided automatically.</Note></div></div>}
      {!embedded && <TestMode who="landlord" L={L} />}
      {!A.length ? <Note>Application figures appear once a renter applies to one of your live adverts.</Note> : <Figs items={[[A.filter(a => ['initiated', 'reservation_pending'].includes(a.status)).length, 'New interest'], [A.filter(a => ['submitted', 'reviewing', 'info_required', 'conditional'].includes(a.status)).length, 'To review', A.some(a => a.status === 'reviewing')], [A.filter(a => a.tenancy && !['commenced', 'cancelled'].includes(a.tenancy.stage)).length, 'Agreements in progress'], [A.filter(a => a.tenancy?.stage === 'commenced').length, 'Started']]} />}
      <Panel title="Applications">
        <DataTable label="Applications" cols={APP_COLS} empty="No applications yet. Applicants apply from your live adverts."
          rows={A.map(a => ({ key: a.id, label: 'Open application for ' + a.title, onOpen: () => setUI({ lapp: a.id }), cells: [<b>{a.title}</b>, a.people.find(p => p.role === 'lead')?.name, <StatusTag map={R.APP_STATUS} k={a.status} />, fT(a.updatedAt)] }))} />
      </Panel>
    </>
  );
}

function LandlordApp({ a, L, act, dialog, back }) {
  const res = a.reservation, rep = a.report?.content, ten = a.tenancy;
  const cap = R.holdingCapPence(a.rentPence);
  const decidable = ['reviewing', 'info_required', 'conditional'].includes(a.status);
  return (
    <>
      <div className="top"><div><Btn kind="link" icon="ArrowLeft" iconPosition="left" onClick={back}>All applications</Btn><h1>{a.title}</h1><Note>{a.area} · {gbp(a.rentPence)} a month · viewing: {a.viewing}</Note></div><StatusTag map={R.APP_STATUS} k={a.status} /></div>
      <TestMode who="landlord" />
      <Panel title="People">
        <DataTable label="People" cols={[{ label: 'Name', grow: 2 }, { label: 'Role' }, { label: 'Progress' }]}
          rows={a.people.map(p => ({ key: p.id, cells: [p.name, ROLE[p.role], p.status === 'invited' ? 'Invited' : `${p.progress.done} of ${p.progress.total} sections`] }))} />
        <Note>You see names, roles and progress. Applicants' documents, bank data and identity images are never shown to you.</Note>
      </Panel>

      <Panel title="Reservation and holding deposit">
        {!res && a.status === 'initiated' && <>
          <Note>Optional. At most one week's rent ({gbp(cap)}). Only one applicant can hold a reservation at a time. No fees.</Note>
          <Row>
            <Btn kind="primary" onClick={() => dialog({ title: 'Offer a reservation', ok: 'Offer', fields: [{ name: 'amount', label: `Holding deposit (£, at most ${gbp(cap)})`, value: (cap / 100).toFixed(2), required: true }], submit: v => api('POST', `/api/lettings/applications/${a.id}/reservation`, { amount: money(v.amount), rev: a.rev }) }, 'Reservation offered')}>Ask for a holding deposit</Btn>
            <Btn onClick={() => act(() => api('POST', `/api/lettings/applications/${a.id}/reservation`, { waive: true, reason: 'No holding deposit', rev: a.rev }), 'No holding deposit: the applicant can complete the application')}>No holding deposit</Btn>
          </Row>
        </>}
        {res && <>
          <Row className="tight"><StatusTag map={R.RESERVATION_STATUS} k={res.status} />{res.status !== 'waived' && <Note>{gbp(res.amountPence)}{res.deadline ? ` · received ${fD(res.receivedDate)} · agreement deadline ${fD(res.deadline)}` : ''}</Note>}</Row>
          {res.status === 'offered' && <Row><Btn kind="tertiary" onClick={() => act(() => api('POST', `/api/lettings/reservations/${res.id}/renew`), 'Offer renewed for 30 minutes')}>Renew offer</Btn></Row>}
          {res.status === 'received' && <Row><Btn kind="tertiary" onClick={() => dialog({ title: 'Propose a new deadline', intro: <Note>The deadline moves only if the applicant agrees in writing. The current date is kept on record.</Note>, ok: 'Propose', fields: [{ name: 'date', label: 'New deadline', type: 'date', required: true }, { name: 'inWriting', label: 'This is being agreed in writing', type: 'checkbox' }, { name: 'note', label: 'Note (optional)' }], submit: v => api('POST', `/api/lettings/reservations/${res.id}/deadline-agreements`, { date: v.date, inWriting: !!v.inWriting, note: v.note }) }, 'Proposed. Waiting for the applicant to agree.')}>Propose a new deadline</Btn></Row>}
          {res.changes.filter(c => c.status === 'proposed' && c.side === 'tenant').map(c => <Gate key={c.id} tone="wait">The applicant proposes moving the deadline to {fD(c.agreed)}. <Btn kind="link" onClick={() => act(() => api('POST', `/api/lettings/deadline-agreements/${c.id}/accept`), 'Agreed in writing')}>Agree in writing</Btn></Gate>)}
          {res.resolutions.filter(x => !['superseded'].includes(x.status)).map(x => (
            <Gate key={x.id} tone={x.status === 'completed' ? 'ok' : 'wait'} title={`${x.type === 'REFUND' ? 'Refund' : x.type.startsWith('CREDIT') ? 'Credited by agreement' : 'Kept after review'}: ${gbp(x.amountPence)}`}>
              <p>{x.status === 'completed' ? 'Done.' : `Due by ${fD(x.due)} (statutory date; trigger: ${x.trigger.replace(/_/g, ' ')}).`} {x.status === 'proposed' ? 'Retention review requested: RentWatch reviewers decide, with two people, before the refund date.' : ''}</p>
              {['due', 'failed'].includes(x.status) && <Row>
                <Btn kind="primary" onClick={() => act(() => api('POST', `/api/lettings/resolutions/${x.id}/refund`), r => (r.status === 'AWAITING_APPROVAL' ? r.message : 'Refund started (sandbox)'))}>{x.status === 'failed' ? 'Request a replacement refund' : 'Refund (sandbox)'}</Btn>
                {x.status === 'due' && x.trigger !== 'late_payment' && <Btn kind="tertiary" onClick={() => dialog({ title: 'Ask to keep the holding deposit', intro: <Note>Only in the limited cases the law allows, with written reasons the applicant receives. Affordability, changing your mind or a provider delay are never reasons. Two RentWatch reviewers must approve before the refund date, otherwise it is refunded.</Note>, ok: 'Ask for review',
                  fields: [{ name: 'ground', label: 'Lawful ground', type: 'select', options: R.RETENTION_GROUNDS, required: true }, { name: 'reasons', label: 'Written reasons for the applicant', type: 'textarea', required: true }, { name: 'evidence', label: 'Evidence reference' }],
                  submit: v => api('POST', `/api/lettings/resolutions/${x.id}/retention`, v) }, 'Review requested')}>Ask to keep it (legal review)</Btn>}
              </Row>}
            </Gate>))}
          {res.refunds.map(f => <Row key={f.id} className="tight"><Note>Refund {gbp(f.amountPence)}{f.route === 'bank_transfer' ? ' (bank transfer to the tenant)' : ''}: {f.status === 'succeeded' ? 'returned (provider confirmed)' : f.status === 'unknown' ? 'outcome unknown, being checked with the provider' : f.status === 'over_cap' ? 'held: would exceed the amount received' : f.status}.</Note>{f.status === 'pending' && f.route !== 'bank_transfer' && <><Btn size="xs" onClick={() => act(() => api('POST', `/api/lettings/sandbox/refunds/${f.id}`, { outcome: 'succeeded' }), 'Sandbox: refund confirmed')}>Sandbox: refund succeeds</Btn><Btn size="xs" kind="tertiary" onClick={() => act(() => api('POST', `/api/lettings/sandbox/refunds/${f.id}`, { outcome: 'failed' }), 'Sandbox: refund failed')}>Sandbox: refund fails</Btn></>}</Row>)}
        </>}
      </Panel>

      {a.checks.length > 0 && <Panel title="Checks" intro="Results come from the (sandbox) provider or RentWatch's verification team. You record the Right to Rent check yourself, by a prescribed method. Unavailable is never adverse.">
        <DataTable label="Checks" cols={[{ label: 'Check', grow: 2 }, { label: 'Person' }, { label: 'Status', grow: 2 }, { label: '', grow: 3 }]}
          rows={a.checks.map(c => ({ key: c.id, cells: [CAT[c.category], ROLE[c.role], <StatusTag map={R.CHECK_STATUS} k={c.status} />, <CheckActions c={c} act={act} dialog={dialog} />] }))} />
      </Panel>}

      {rep && <Panel title={`Assessment report, version ${a.report.version}`} intro={`${R.POLICIES[rep.policyVersion]?.label || rep.policyVersion}. Facts and figures only: no score, ranking or prediction.`}>
        <Figs items={[rep.verifiedGrossPence ? [gbp(rep.verifiedGrossPence), 'Verified gross income a year'] : ['—', 'Verified gross income a year', false, 'Not verified yet'], [gbp(rep.requiredGrossPence), 'Policy figure (30 × rent)'], [rep.grossRatio ? rep.grossRatio.toFixed(2) + '×' : '—', 'Income to annual rent', false, rep.grossRatio ? '' : 'Needs verified income'], [rep.rentShareGross ? (rep.rentShareGross * 100).toFixed(1) + '%' : '—', 'Rent as a share of income', false, rep.rentShareGross ? '' : 'Needs verified income'], [rep.marginPence != null ? gbp(rep.marginPence) : '—', 'Above or below the figure', rep.marginPence < 0, rep.marginPence != null ? '' : 'Needs verified income']]} />
        <KeyVals items={[['Affordability', rep.affordability.replace(/_/g, ' ').toLowerCase()], ['Identity', rep.identity.toLowerCase()], ['Right to rent', rep.rightToRent.toLowerCase()], ['Credit', rep.credit.replace(/_/g, ' ').toLowerCase()], ['Rental history', rep.rentalHistory.toLowerCase() + (rep.rentalHistory === 'UNAVAILABLE' ? ' (not adverse)' : '')], ['Completeness', rep.completeness.toLowerCase()],
          ['Missing', rep.missingFacts.length ? rep.missingFacts.join(', ').replace(/_/g, ' ') : 'nothing'], ['Alternatives to consider', rep.alternatives.length ? rep.alternatives.join(', ').replace(/_/g, ' ').toLowerCase() : 'none']]} />
        {L.aiSwitch && <Advice a={a} act={act} />}
      </Panel>}

      {decidable && rep && <DecisionPanel a={a} L={L} act={act} />}
      {a.status === 'conditional' && <Row><Btn kind="primary" onClick={() => dialog({ title: 'Condition met', ok: 'Confirm', fields: [{ name: 'note', label: 'How the condition was met', type: 'textarea', required: true }], submit: v => api('POST', `/api/lettings/applications/${a.id}/condition`, { note: v.note, rev: a.rev }) }, 'Approved: draft tenancy prepared')}>Condition met</Btn></Row>}
      {a.decisions.length > 0 && <Panel title="Decisions">
        {a.decisions.slice().reverse().map(d => <Gate key={d.id} tone={d.current ? 'info' : 'wait'} title={`${d.label}${d.current ? '' : ' (replaced)'} · ${fT(d.at)}`}><p>{d.explanation}</p><Note>Reasons: {d.reasons.join('; ')}.{d.challenge ? ` Challenge: ${d.challenge.status.replace('_', ' ')}.` : ''}</Note></Gate>)}
      </Panel>}
      {ten && <LandlordTenancy ten={ten} act={act} dialog={dialog} />}
      <Timeline events={a.events} />
    </>
  );
}
// Applications mode (release batch 2): the application, the people and their summaries, the decision, then plain
// next steps outside RentWatch. No reservation, checks, report, property link or tenancy.
function LandlordApplication({ a, L, act, back }) {
  const cur = a.decisions.find(d => d.current);
  return (
    <>
      <div className="top"><div><Btn kind="link" icon="ArrowLeft" iconPosition="left" onClick={back}>All applications</Btn><h1>{a.title}</h1><Note>{a.area} · {gbp(a.rentPence)} a month · viewing: {a.viewing}{a.intendedStart ? ` · would like to move in from ${fD(a.intendedStart)}` : ''} · adults: {a.householdAdults}</Note></div><StatusTag map={R.APP_STATUS} k={a.status} /></div>
      <TestMode who="landlord" L={L} />
      <Panel title="People">
        <DataTable label="People" cols={[{ label: 'Name', grow: 2 }, { label: 'Role' }, { label: 'Progress' }]}
          rows={a.people.map(p => ({ key: p.id, cells: [p.name, ROLE[p.role], p.status === 'invited' ? 'Invited' : `${p.progress.done} of ${p.progress.total} sections`] }))} />
        <Note>No fees or holding deposits are taken through RentWatch. Answers appear below once the application is submitted.</Note>
      </Panel>
      {a.people.some(p => p.declared) && <Panel title="Answers" intro={`${R.DECLARED_LABEL}. RentWatch gives no pass or fail result: you review the answers against the rent of ${gbp(a.rentPence)} a month and ask for any evidence you need directly. Treat every applicant the same way.`}>
        {a.people.filter(p => p.declared).map(p => <DeclaredAnswers key={p.id} p={p} />)}
      </Panel>}
      {a.status === 'reviewing' && <ApplicationDecision a={a} act={act} />}
      {a.decisions.length > 0 && <Panel title="Decisions">
        {a.decisions.slice().reverse().map(d => <Gate key={d.id} tone={d.current ? 'info' : 'wait'} title={`${d.label}${d.current ? '' : ' (replaced)'} · ${fT(d.at)}`}><p>{d.explanation}</p><Note>Reasons: {d.reasons.join('; ')}.{d.challenge ? ` Challenge: ${d.challenge.status.replace('_', ' ')}.` : ''}</Note></Gate>)}
      </Panel>}
      {a.status === 'approved' && cur?.outcome === 'APPROVE' && <Panel title="Next steps, outside RentWatch">
        <Gate tone="ok">{L.nextSteps}</Gate>
        <KeyVals items={a.people.filter(p => p.email).map(p => [`${p.declared?.personal?.legalName || p.name} (${ROLE[p.role].toLowerCase()})`, p.email])} />
        <Note>Use these details only to arrange this tenancy.</Note>
      </Panel>}
      <Timeline events={a.events} />
    </>
  );
}
const PERIOD = { monthly: 'a month', weekly: 'a week', four_weekly: 'every 4 weeks', annual: 'a year', irregular: '(irregular)' };
function DeclaredAnswers({ p }) {
  const d = p.declared;
  const items = [['Legal name', d.personal.legalName || '—'], ['Phone', d.personal.phone || '—'], ['Current address', d.personal.currentAddress || '—'], ['Living there since', d.personal.addressSince ? fD(d.personal.addressSince) : '—'], ['Would like to move in', d.personal.intendedStart ? fD(d.personal.intendedStart) : '—'], ['Adults who will live there', String(d.personal.householdAdults || '—')]];
  if (d.identity) items.push(['Right to rent: how they will show it', d.identity.route || '—'], ['Share code ready', d.identity.shareCodeGiven ? 'Yes' : 'No'], ['Asked for help with this step', d.identity.assistedRoute ? 'Yes' : 'No']);
  if (d.income) items.push(['Income (type not shown)', d.income.length ? d.income.map(x => (x.amountPence ? `${gbp(x.amountPence)} ${PERIOD[x.period] || ''} ${x.basis === 'net' ? 'after tax' : 'before tax'}` : 'None declared')).join('; ') : '—']);
  if (d.history) items.push(['Rented before', d.history.rentedBefore === 'yes' ? 'Yes' : d.history.rentedBefore === 'no' ? 'No (never held against anyone)' : '—'], ['Referee named', d.history.referee || '—'], ['Other evidence', d.history.alternativeEvidence || '—']);
  items.push(['Declarations', d.declarations ? 'Confirmed' : 'Not confirmed']);
  return <Details summary={`${p.name} · ${ROLE[p.role]}`}><Note>{d.label}.</Note><KeyVals items={items} /></Details>;
}
function ApplicationDecision({ a, act }) {
  const [outcome, setOutcome] = useState('');
  const [codes, setCodes] = useState([]);
  const [v, set] = useValues([{ name: 'explanation' }, { name: 'alternatives' }]);
  const reasons = R.APPLICATION_REASONS.filter(r => r[2] === outcome);
  const submit = () => act(() => api('POST', `/api/lettings/applications/${a.id}/decisions`, { outcome, reasonCodes: codes, explanation: v.explanation, consideredAlternatives: v.alternatives }, { 'If-Match': `"${a.rev}"`, 'Idempotency-Key': newKey() }), 'Decision recorded. The applicant has been told.');
  return (
    <Panel title="Your decision" intro="Decide on this application alone, from what it contains.">
      {/* The rules for deciding, wording unchanged, beside the decision (Founder, 30 Dec 2026). */}
      <Details summary="Rules for deciding">Write to the applicants. Do not describe one person's income, history or circumstances in a way that another person on the application would not already know. Decisions must not rest on a protected characteristic, children or receiving benefits.</Details>
      <div className="lt-choices" role="radiogroup" aria-label="Decision">
        {R.APPLICATION_OUTCOMES.map(([k, l]) => <Radio key={k} className="lt-choice" label={l} name={'out' + a.id} checked={outcome === k} onChange={() => { setOutcome(k); setCodes([]); }} />)}
      </div>
      {outcome && <><h4>Reasons</h4>
        <div className="lt-choices">
          {reasons.map(([k, l]) => <Checkbox key={k} className="lt-choice" label={l} checked={codes.includes(k)} onChange={e => setCodes(c => (e.target.checked ? [...c, k] : c.filter(x => x !== k)))} />)}
        </div></>}
      <Fields values={v} set={set} fields={[
        { name: 'explanation', label: outcome === 'REQUEST_INFO' ? 'What you need, for the applicant' : 'Explanation for the applicant (your own words)', type: 'textarea', required: true },
        ...(outcome === 'DECLINE' ? [{ name: 'alternatives', label: 'Alternatives you considered before declining', type: 'textarea', required: true }] : []),
      ]} />
      {outcome === 'APPROVE' && <Note>After you approve, the next steps (right to rent check, references, deposit, agreement, move-in) happen directly between you and the applicant, outside RentWatch.</Note>}
      <Row><Btn kind="primary" onClick={submit} disabled={!outcome || !codes.length}>Record decision</Btn></Row>
    </Panel>
  );
}
function CheckActions({ c, act, dialog }) {
  if (['verified', 'not_applicable', 'superseded'].includes(c.status) || (c.status === 'unavailable' && c.category !== 'right_to_rent')) return '';
  if (c.category === 'right_to_rent') return <Btn size="xs" onClick={() => dialog({ title: 'Record your right to rent check', intro: <Note>Use a prescribed method (Home Office share code, documents checked in the person's presence, or an identity service where permitted). A time-limited right counts exactly the same as an unlimited one.</Note>, ok: 'Record',
    fields: [{ name: 'result', label: 'Result', type: 'select', options: [['verified', 'Right to rent confirmed'], ['action_required', 'Not yet confirmed: further steps needed']], required: true }, { name: 'checkedOn', label: 'Date of the check', type: 'date', value: T0(), required: true }, { name: 'prescribed', label: 'I used a prescribed method', type: 'checkbox' }, { name: 'followUpDate', label: 'Follow-up check date, if the right is time-limited (kept restricted)', type: 'date' }],
    submit: v => api('POST', `/api/lettings/checks/${c.id}/right-to-rent`, { ...v, prescribed: !!v.prescribed }) }, 'Right to rent check recorded')}>Record check</Btn>;
  const sim = (outcome, facts) => act(() => api('POST', `/api/lettings/sandbox/checks/${c.id}`, { outcome, facts }), 'Sandbox provider result delivered');
  return (
    <Row className="tight">
      {c.category === 'income'
        ? <Btn size="xs" onClick={() => dialog({ title: 'Sandbox: income verified', ok: 'Send', fields: [{ name: 'amount', label: 'Verified gross annual income (£, fictional)', value: '42000', required: true }], submit: v => api('POST', `/api/lettings/sandbox/checks/${c.id}`, { outcome: 'verified', facts: { income: [{ amount: money(v.amount), period: 'annual', dedupeGroup: 'salary' }] } }) }, 'Sandbox provider result delivered')}>Sandbox: verified</Btn>
        : <Btn size="xs" onClick={() => sim('verified')}>Sandbox: verified</Btn>}
      <Btn size="xs" kind="tertiary" onClick={() => sim('unavailable')}>Sandbox: unavailable</Btn>
      <Btn size="xs" kind="tertiary" onClick={() => sim('mismatch')}>Sandbox: needs action</Btn>
    </Row>
  );
}
function Advice({ a, act }) {
  const v = a.advice;
  return (
    <div className="lt-advice">
      <h3>Advisory interpretation (test mode, stub)</h3>
      <Note>Optional and advisory. It explains the report above; it never decides, ranks or scores, and it is hidden if it fails RentWatch's checks. You decide either way.</Note>
      {v?.state === 'generated' && <Gate tone="info" title={v.advice.recommendation.replace(/_/g, ' ').toLowerCase()}>
        <p>{v.advice.summary}</p>
        <ul>{[...v.advice.supportingFacts, ...v.advice.materialConcerns, ...v.advice.missingOrDisputed].map((p, i) => <li key={i}>{p.text}</li>)}</ul>
        <Note>Prompt {v.promptVersion}, model {v.modelVersion}. A person must review.</Note>
      </Gate>}
      {v && v.state !== 'generated' && <Gate tone="wait">{v.message}</Gate>}
      <Row><Btn onClick={() => act(() => api('POST', `/api/lettings/applications/${a.id}/advice`, {}), 'Advisory interpretation updated')}>{v ? 'Refresh interpretation' : 'Ask for an interpretation'}</Btn></Row>
    </div>
  );
}
function DecisionPanel({ a, L, act }) {
  const [outcome, setOutcome] = useState('');
  const [codes, setCodes] = useState([]);
  const fields = [
    ...(a.propertyId ? [] : [{ node: <Gate tone="wait">Link the property for the tenancy before approving.</Gate> }]),
    { name: 'explanation', label: 'Explanation for the applicant (your own words, from the verified evidence)', type: 'textarea', required: true },
    { name: 'alternatives', label: 'Alternatives you considered', type: 'textarea' },
    ...(outcome === 'APPROVE_WITH_CONDITION' ? [{ name: 'condition', label: 'The lawful condition', required: true }] : []),
  ];
  const [v, set] = useValues([{ name: 'explanation' }, { name: 'alternatives' }, { name: 'condition' }]);
  const [prop, setProp] = useState({ propertyId: a.propertyId || '', unit: a.unit || '' });
  const submit = () => act(() => api('POST', `/api/lettings/applications/${a.id}/decisions`, { reportId: a.report.id, outcome, reasonCodes: codes, explanation: v.explanation, consideredAlternatives: v.alternatives, condition: v.condition }, { 'If-Match': `"${a.rev}"`, 'Idempotency-Key': newKey() }), r => (r?.draftTenancy ? 'Decision recorded: draft tenancy prepared' : 'Decision recorded'));
  return (
    <Panel title="Your decision" intro={`On report version ${a.report.version}. Choose, give reasons and explain. If the report changes, review the new one before deciding. No bulk decisions.`}>
      <h3>Property for the tenancy</h3>
      <Fields cols={2} values={prop} set={k => x => setProp(p => ({ ...p, [k]: x }))} fields={[{ name: 'propertyId', label: 'Property', type: 'select', options: L.properties.map(p => [p.id, p.address]) }, { name: 'unit', label: 'Flat or room (if any)' }]} />
      <Row><Btn onClick={() => act(() => api('POST', `/api/lettings/applications/${a.id}/property`, { ...prop, rev: a.rev }), 'Property linked')} disabled={!prop.propertyId}>Link property</Btn></Row>
      <h3>Decision</h3>
      <div className="lt-choices" role="radiogroup" aria-label="Decision">
        {R.DECISION_OUTCOMES.map(([k, l]) => <Radio key={k} className="lt-choice" label={l} name={'out' + a.id} checked={outcome === k} onChange={() => setOutcome(k)} />)}
      </div>
      <h4>Reasons</h4>
      <div className="lt-choices">
        {R.REASON_CODES.map(([k, l]) => <Checkbox key={k} className="lt-choice" label={l} checked={codes.includes(k)} onChange={e => setCodes(c => (e.target.checked ? [...c, k] : c.filter(x => x !== k)))} />)}
      </div>
      <Fields fields={fields} values={v} set={set} />
      <Row><Btn kind="primary" onClick={submit} disabled={!outcome}>Record decision</Btn></Row>
    </Panel>
  );
}
function LandlordTenancy({ ten, act, dialog }) {
  const tid = ten.tenancyId, me = ten.envelope?.signers.find(s => s.you);
  return (
    <Panel title="Tenancy agreement and move-in" intro="A draft until everyone signs the same version. Rent and the deposit can only be asked for after that. Legal start and key handover are recorded separately.">
      <Row className="tight"><StatusTag map={R.TENANCY_STAGE} k={ten.stage} /><Note>Terms version {ten.termsVersion}</Note></Row>
      <KeyVals items={[['Home', ten.terms.address], ['Rent', gbp(ten.terms.rentPence) + ' a month, periodic'], ['Start', fD(ten.terms.startDate)], ['Deposit', gbp(ten.terms.depositPence) + ` (cap ${gbp(R.depositCapPence(ten.terms.rentPence) || 0)})`], ['Tenants', ten.terms.parties.map(p => p.name).join(', ')]]} />
      {['draft', 'issued'].includes(ten.stage) && <Row><Btn kind="tertiary" onClick={() => dialog({ title: 'Change the terms', intro: <Note>Makes a new version. An unsigned agreement on the old version is withdrawn; if anyone has signed, a legal reviewer handles the change.</Note>, ok: 'Save new version',
        fields: [{ name: 'startDate', label: 'Start date', type: 'date', value: ten.terms.startDate }, { name: 'deposit', label: 'Deposit (£)', value: (ten.terms.depositPence / 100).toFixed(2) }],
        submit: v => api('PATCH', `/api/lettings/tenancies/${tid}/draft-terms`, { startDate: v.startDate, depositPence: money(v.deposit), rev: ten.rev }) }, 'New terms version saved')}>Change terms</Btn></Row>}
      <Details summary="Agreement preview (illustration only, not a legal document)"><Draft label="Agreement preview" text={ten.agreementPreview} height={200} /></Details>
      <h3>Documents</h3>
      <DataTable label="Documents" cols={[{ label: 'Document', grow: 3 }, { label: 'Applies' }, { label: 'Status', grow: 2 }, { label: '' }]}
        rows={ten.documents.map(d => ({ key: d.item, cells: [d.label + (d.stage === 'pre' ? ' · before the agreement' : ''), d.applicability === 'REQUIRED' ? 'Yes' : d.applicability === 'NOT_REQUIRED' ? 'No' : 'Say whether', d.deliveredOn ? `Given ${fD(d.deliveredOn)}${d.ackAt ? ', acknowledged' : ''}` : d.applicability === 'NOT_REQUIRED' ? <Tag c="t-mute">Not needed</Tag> : <StatusTag map={DOC_STATUS} k={d.status} />,
          d.item === 'deposit' ? '' : <Btn size="xs" onClick={() => dialog({ title: d.label, ok: 'Save', fields: [{ name: 'applicability', label: 'Does it apply?', type: 'select', value: d.applicability === 'UNKNOWN' ? '' : d.applicability, options: [['REQUIRED', 'Yes'], ['NOT_REQUIRED', 'No']], required: true }, { name: 'reason', label: 'Why not (if it does not apply)', value: d.reason }, { name: 'ref', label: 'Reference', value: d.ref }, { name: 'deliveredOn', label: 'Given to the tenant on', type: 'date', value: d.deliveredOn }, { name: 'validUntil', label: 'Valid until', type: 'date', value: d.validUntil }],
            submit: v => api('POST', `/api/lettings/tenancies/${tid}/documents/${d.item}`, v) }, 'Document recorded')}>Record</Btn>] }))} />
      {ten.stage === 'draft' && (ten.blockers.length ? <Gate tone="wait" title="Before you can issue the agreement">{ten.blockers.map((b, i) => <p key={i}>{b}</p>)}</Gate>
        : <Row><Btn kind="primary" onClick={() => act(() => api('POST', `/api/lettings/tenancies/${tid}/signature-envelopes`, { termsVersion: ten.termsVersion, rev: ten.rev }), 'Agreement sent for signature (sandbox)')}>Issue the agreement for signature (sandbox)</Btn></Row>)}
      {ten.envelope && <><h3>Signatures (sandbox)</h3>
        <Note>{ten.envelope.signers.map(s => `${s.name}: ${s.signed ? 'signed' : 'not yet'}`).join(' · ')} · envelope {ten.envelope.status.replace('_', ' ')}</Note>
        {me && !me.signed && ['sent', 'partially_signed'].includes(ten.envelope.status) && <Row><Btn kind="primary" onClick={() => act(() => api('POST', `/api/lettings/tenancies/${tid}/sign`, {}), 'Signed in the sandbox')}>Sign as landlord (sandbox)</Btn></Row>}</>}
      {['executed', 'commenced'].includes(ten.stage) && <>
        <h3>Money (sandbox)</h3>
        <DataTable label="Move-in money" cols={[{ label: 'Item', grow: 2 }, { label: 'Amount', num: true }, { label: 'Covered', num: true }, { label: 'Outstanding', num: true }]}
          rows={ten.money.lines.map(l => ({ key: l.id, cells: [l.kind === 'INITIAL_RENT' ? 'First month’s rent' : 'Tenancy deposit', gbp(l.amount), gbp(l.covered), gbp(l.due)] }))} />
        {ten.protection && ten.protection.status !== 'not_required' && <>
          <h3>Deposit protection</h3>
          <KeyVals items={[['Status', ten.protection.status.replace(/_/g, ' ')], ['Deposit received', ten.protection.receiptDate ? fD(ten.protection.receiptDate) : 'not yet'], ['Protect and give prescribed information by', ten.protection.due ? fD(ten.protection.due) : 'starts when the deposit is received']]} />
          <Row>
            {ten.protection.status === 'pending' && <Btn onClick={() => dialog({ title: 'Deposit protected', intro: <Note>Confirmed only with the scheme, its reference, the date and the certificate reference. The deadline doesn't move if move-in is delayed.</Note>, ok: 'Record', fields: [{ name: 'scheme', label: 'Scheme', required: true }, { name: 'schemeRef', label: 'Scheme reference', required: true }, { name: 'protectedOn', label: 'Protected on', type: 'date', required: true }, { name: 'proofRef', label: 'Certificate reference', required: true }], submit: v => api('POST', `/api/lettings/tenancies/${tid}/deposit-protection`, { step: 'registered', ...v }) }, 'Protection recorded')}>Record protection</Btn>}
            {ten.protection.status === 'registered' && <Btn onClick={() => dialog({ title: 'Prescribed information given', ok: 'Record', fields: [{ name: 'deliveredOn', label: 'Given on', type: 'date', required: true }, { name: 'proofRef', label: 'Proof of delivery', required: true }], submit: v => api('POST', `/api/lettings/tenancies/${tid}/deposit-protection`, { step: 'information', ...v }) }, 'Prescribed information recorded')}>Record prescribed information</Btn>}
          </Row>
        </>}
        {ten.moveIn && <>
          <h3>Move-in</h3>
          <KeyVals items={[['Legal start', fD(ten.moveIn.legalStart)], ['Appointment', ten.moveIn.scheduledAt ? ten.moveIn.scheduledAt.replace('T', ' at ') : 'not arranged'], ['Keys', ten.moveIn.keysConfirmed ? 'handed over (tenant confirmed)' : ten.moveIn.keysOffered ? 'you recorded the handover; waiting for the tenant' : 'not yet'], ['Problems reported', String(ten.moveIn.problems)]]} />
          <Row>
            <Btn onClick={() => dialog({ title: 'Arrange the move-in', ok: 'Save', fields: [{ name: 'date', label: 'Date', type: 'date', required: true, value: ten.terms.startDate }, { name: 'time', label: 'Time', type: 'time', value: '10:00' }], submit: v => api('POST', `/api/lettings/tenancies/${tid}/move-in`, { action: 'schedule', at: `${v.date}T${v.time || '10:00'}` }) }, 'Appointment saved')}>Arrange appointment</Btn>
            {!ten.moveIn.keysOffered && <Btn onClick={() => act(() => api('POST', `/api/lettings/tenancies/${tid}/move-in`, { action: 'keys' }), 'Handover recorded; waiting for the tenant to confirm')}>Record key handover</Btn>}
          </Row>
        </>}
        {ten.stage === 'executed' && <Row><Btn kind="primary" onClick={() => act(() => api('POST', `/api/lettings/tenancies/${tid}/activate`), r => (r?.referred ? 'Referred: joint tenancies are outside the rent account scope for now' : 'Tenancy started in the rent account'))}>Start the tenancy in RentWatch</Btn><Note>From the start date. Key handover is tracked separately and never blocks or ends a tenancy.</Note></Row>}
      </>}
      {ten.stage === 'commenced' && <Gate tone="ok">The tenancy has started. It is in your Portfolio with its rent account; the initial rent is recorded once.</Gate>}
    </Panel>
  );
}
