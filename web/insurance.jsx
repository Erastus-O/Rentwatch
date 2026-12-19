// Rent insurance: the landlord's own policy and claim tracker. RentWatch records the cover, starts the
// insurer's clock at the first missed rent and keeps insurer money apart from rent. It does not sell cover
// or make the claim: the landlord notifies the insurer through the insurer's own channel and records it here.
import {
  POLICY_TYPES, policyTypeLabel, NOTIFY_METHODS, CLAIM_STATUS, policyState, insuranceView, notifyDue, dueText,
  coversRent, T0, gbp, fD, fT,
} from '../src/shared/domain.js';
import { api, tPath } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Panel, Figs, Tag, Gate, Banner, Log, DataTable, KeyVals } from './ui.jsx';
import { DocumentBlock } from './documents.jsx';

const pounds = p => (p ? String(p / 100) : '');
const STATE_TEXT = {
  clear: ['No arrears', 't-ok'],
  to_notify: ['Notify the insurer', 't-red'],
  before_cover: ['Arrears began before cover', 't-warn'],
  not_covered: ['No cover on that date', 't-warn'],
  uninsured: ['No rent cover', 't-mute'],
};
const stateTag = s => STATE_TEXT[s] || CLAIM_STATUS[s] || [s, 't-mute'];

// The header banner on the tenancy page while the insurer's notice deadline is open.
export function InsuranceBanner({ t }) {
  const { setUI } = useApp();
  if (!t.insurance) return null;
  const v = insuranceView(t), d = notifyDue(v);
  if (!d) return null;
  return (
    <Banner tone={d.daysLeft <= 7 ? 'block' : 'wait'} title={d.daysLeft < 0 ? 'Insurer notice overdue' : 'Insurer notice due'}>
      Rent first fell short on {fD(v.first)}. {v.policy.provider} needs notice by <b>{fD(d.due)}</b> ({dueText(d)}). <Btn kind="link" onClick={() => setUI({ tab: 'insurance' })}>Open insurance</Btn>
    </Banner>
  );
}

function policyFields(p = {}) {
  return [
    { name: 'provider', label: 'Insurer or provider', value: p.provider || '', required: true },
    { name: 'number', label: 'Policy number', value: p.number || '' },
    { name: 'type', label: 'Type of cover', type: 'select', options: POLICY_TYPES, value: p.type || 'rent_legal' },
    { name: 'start', label: 'Cover starts', type: 'date', value: p.start || T0(), required: true },
    { name: 'end', label: 'Cover ends', type: 'date', value: p.end || '', help: 'Leave blank if it renews without a fixed end.' },
    { name: 'notifyDays', label: 'Notify the insurer within (days of the first missed rent)', type: 'number', value: p.notifyDays ?? '', required: true, help: 'From your policy wording, often 30 to 60 days.' },
    { name: 'lateExcessDays', label: 'Late notice carries an excess after (days)', type: 'number', value: p.lateExcessDays ?? '', help: 'Optional.' },
    { name: 'noPayDays', label: 'Rent claim cannot be paid after (days)', type: 'number', value: p.noPayDays ?? '', help: 'Optional: the final cut-off.' },
    { name: 'contactDays', label: 'Contact the tenant within (days)', type: 'number', value: p.contactDays ?? '', help: 'Optional: some policies expect early contact.' },
    { name: 'monthlyLimit', label: 'Monthly limit (£)', value: pounds(p.monthlyLimit) },
    { name: 'maxMonths', label: 'Maximum months paid', type: 'number', value: p.maxMonths ?? '' },
    { name: 'excess', label: 'Excess (£)', value: pounds(p.excess) },
    { name: 'planApproval', label: 'The insurer must approve any repayment plan', type: 'checkbox', value: !!p.planApproval },
    { name: 'legalApproval', label: 'The insurer must approve a solicitor before legal costs are covered', type: 'checkbox', value: !!p.legalApproval, when: v => ['rent_legal', 'legal'].includes(v.type) },
    { name: 'reportTo', label: 'How to notify them', value: p.reportTo || '', help: 'For example the claims portal, email address or phone line.', full: true },
    { name: 'notes', label: 'Notes', type: 'textarea', value: p.notes || '' },
  ];
}

export function InsuranceTab({ t }) {
  const { run, act, openDialog } = useApp();
  const v = insuranceView(t), { policy, claim } = v;
  const canEdit = ['draft', 'active'].includes(t.status);

  const addPolicy = () => openDialog({
    title: 'Record a policy', ok: 'Save policy', fields: policyFields(),
    intro: <Note>Copy the periods from your policy wording. RentWatch uses them to work out your deadlines.</Note>,
    submit: x => run(() => api('POST', tPath(t, '/policies'), x), 'Policy recorded'),
  });
  const editPolicy = p => openDialog({
    title: 'Edit policy', ok: 'Save changes', k: p.id, fields: policyFields(p),
    submit: x => run(() => api('PUT', tPath(t, `/policies/${p.id}`), x), 'Policy updated'),
  });
  const removePolicy = p => openDialog({
    title: 'Remove this policy?', ok: 'Remove', k: 'rm' + p.id,
    intro: <p>{p.provider}{p.number ? ` ${p.number}` : ''} will be removed from this tenancy. The record of adding it stays in the activity log.</p>,
    submit: () => run(() => api('POST', tPath(t, `/policies/${p.id}/remove`)), 'Policy removed'),
  });
  const notify = () => openDialog({
    title: `Record notice to ${policy.provider}`, ok: 'Save notice',
    intro: <Note>Notify {policy.provider} yourself{policy.reportTo ? ` (${policy.reportTo})` : ''}, then record it here. Upload their acknowledgement below once you have it.</Note>,
    fields: [
      { name: 'date', label: 'Date you notified them', type: 'date', value: T0(), required: true },
      { name: 'method', label: 'How', type: 'select', options: NOTIFY_METHODS, value: 'portal' },
      { name: 'reference', label: 'Claim number or reference', required: true, help: 'The reference they gave you, or how you can prove they received it.' },
      { name: 'note', label: 'Note', type: 'textarea' },
    ],
    submit: x => run(() => api('POST', tPath(t, '/claims'), x), r => (r.result?.late ? 'Notice recorded. It was after the notice window: keep any explanation the insurer asks for.' : 'Notice recorded')),
  });
  const C = p => tPath(t, `/claims/${claim.id}${p}`);
  const approval = () => openDialog({
    title: 'Record insurer approval', ok: 'Save approval',
    fields: [
      { name: 'kind', label: 'What they approved', type: 'select', options: [['plan', 'A repayment plan'], ['legal', 'Instructing a solicitor']], value: policy.planApproval && !claim.approvals?.plan ? 'plan' : 'legal' },
      { name: 'date', label: 'Date of approval', type: 'date', value: T0(), required: true },
      { name: 'reference', label: 'Reference' },
      { name: 'note', label: 'Note', type: 'textarea' },
    ],
    submit: x => run(() => api('POST', C('/approval'), x), 'Approval recorded'),
  });
  const decision = () => openDialog({
    title: 'Record the insurer’s decision', ok: 'Save decision',
    fields: [
      { name: 'decision', label: 'Decision', type: 'select', options: [['accepted', 'Accepted'], ['declined', 'Declined']], value: 'accepted' },
      { name: 'date', label: 'Date', type: 'date', value: T0(), required: true },
      { name: 'excess', label: 'Excess (£)', value: pounds(policy.excess), when: x => x.decision === 'accepted' },
      { name: 'note', label: 'Reason or note', type: 'textarea' },
    ],
    submit: x => run(() => api('POST', C('/decision'), x), 'Decision recorded'),
  });
  const payment = () => openDialog({
    title: 'Record an insurer payment', ok: 'Save payment',
    intro: <Note>This is kept apart from rent. What the tenant owes does not change, because the insurer may recover it from them.</Note>,
    fields: [
      { name: 'amount', label: 'Amount (£)', required: true },
      { name: 'date', label: 'Date it arrived', type: 'date', value: T0(), required: true },
      { name: 'reference', label: 'Payment reference' },
    ],
    submit: x => run(() => api('POST', C('/payments'), x), 'Insurer payment recorded'),
  });
  const note = () => openDialog({
    title: 'Add to the claim record', ok: 'Save',
    fields: [
      { name: 'kind', label: 'What happened', type: 'select', options: [['note', 'Note'], ['contacted', 'Tenant contacted'], ['insurer_informed', 'Insurer informed of a change']], value: 'note' },
      { name: 'text', label: 'Details', type: 'textarea', required: true },
    ],
    submit: x => run(() => api('POST', C('/notes'), x), 'Saved'),
  });
  const close = () => openDialog({
    title: 'Close this claim?', ok: 'Close claim',
    fields: [{ name: 'note', label: 'Why it is closing', type: 'textarea' }],
    submit: x => run(() => api('POST', C('/close'), x), 'Claim closed'),
  });

  const [label, tone] = stateTag(v.state);
  const notice = notifyDue(v);
  return (
    <>
      {v.first && (
        <Panel collapsible title="Current arrears">
          <Row className="tight"><Tag c={tone}>{label}</Tag>{v.policy && <span>{v.policy.provider}{v.policy.number ? ` · ${v.policy.number}` : ''}</span>}</Row>
          <p>Rent first fell short on <b>{fD(v.first)}</b>. {v.state === 'before_cover' ? 'Your cover started after this date, so these arrears are unlikely to be covered. Check with the insurer before relying on it.'
            : v.state === 'not_covered' ? 'No rent cover was in force on that date.'
            : v.state === 'uninsured' ? 'There is no rent cover recorded for this tenancy.' : 'The insurer’s deadlines count from this date.'}</p>
          {v.policy && <>
            <Figs items={[
              [gbp(v.owed), 'Tenant owes'],
              [gbp(v.received), 'Received from insurer'],
              v.excess ? [gbp(v.excess), 'Excess'] : null,
              [gbp(v.cashGap), 'Still short', v.cashGap > 0],
            ]} />
            <DataTable label="Insurer deadlines" cols={[{ label: 'Deadline', grow: 3 }, { label: 'Date' }, { label: 'Status', grow: 1.4 }]}
              rows={v.deadlines.map(d => ({ key: d.key, cells: [d.label, fD(d.due), d.done ? <Tag c="t-ok">{d.kind === 'info' ? 'Avoided' : 'Done'}</Tag> : d.kind === 'info' ? (d.daysLeft < 0 ? 'Passed' : dueText(d)) : <Tag c={d.daysLeft <= 7 ? 't-red' : 't-warn'}>{dueText(d)}</Tag>] }))} />
            {v.conflicts.map(c => <Gate key={c} tone="wait" title="Clash">{c}</Gate>)}
            {!claim && <Row><Btn kind="primary" icon="Send" iconPosition="left" onClick={notify} disabled={t.status !== 'active'}>Record notice to insurer</Btn></Row>}
            {!claim && notice && <Note>RentWatch does not contact the insurer for you. Use their claims channel, then record the notice here.</Note>}
          </>}
        </Panel>
      )}
      {claim && (
        <Panel collapsible title="Claim">
          <KeyVals label="Claim" items={[
            ['Status', <Tag c={CLAIM_STATUS[claim.status][1]}>{CLAIM_STATUS[claim.status][0]}</Tag>],
            ['Notified', `${fD(claim.notified.date)} by ${NOTIFY_METHODS.find(m => m[0] === claim.notified.method)?.[1].toLowerCase()}${claim.notified.late ? ' (after the notice window)' : ''}`],
            ['Reference', claim.notified.ref],
            ['Repayment plan approval', claim.approvals?.plan ? `Approved ${fD(claim.approvals.plan.date)}` : policy.planApproval ? 'Needed before any plan' : 'Not needed'],
            ['Solicitor approval', claim.approvals?.legal ? `Approved ${fD(claim.approvals.legal.date)}` : policy.legalApproval ? 'Needed before legal costs' : 'Not needed'],
            ...(claim.decision ? [['Decision', `${claim.status === 'declined' ? 'Declined' : 'Accepted'} ${fD(claim.decision.date)}`]] : []),
          ]} />
          {claim.payments.length > 0 && (
            <DataTable label="Insurer payments" cols={[{ label: 'Date' }, { label: 'Reference', grow: 2 }, { label: 'Amount', num: true }]}
              rows={claim.payments.map(p => ({ key: p.id, cells: [fD(p.date), p.ref || '—', gbp(p.amount)] }))} />
          )}
          {claim.status !== 'closed' && (
            <Row>
              {claim.status === 'notified' && <Btn onClick={decision}>Record decision</Btn>}
              {claim.status === 'accepted' && <Btn kind="primary" onClick={payment}>Record insurer payment</Btn>}
              {claim.status !== 'declined' && <Btn onClick={approval}>Record approval</Btn>}
              <Btn kind="tertiary" onClick={note}>Add note</Btn>
              <Btn kind="tertiary" onClick={close}>Close claim</Btn>
            </Row>
          )}
          <h3>Insurer’s acknowledgement</h3>
          <DocumentBlock t={t} kind="insurer" canEdit={t.status === 'active'} intro={<Note>Their email, letter or portal screenshot. Only you can see it.</Note>} />
          <h3>Claim history</h3>
          <Log items={(claim.log || []).slice().reverse().map((l, i) => <li key={i}><time>{fT(l.t)}</time>{l.text}</li>)} />
        </Panel>
      )}
      <Panel collapsible title="Policies" intro="Your own rent guarantee or legal expenses cover. Only you can see this: nothing here is shared with the tenant.">
        <DataTable label="Policies" cols={[{ label: 'Provider', grow: 2 }, { label: 'Cover', grow: 2 }, { label: 'Dates', grow: 2 }, { label: 'Notice' }, { label: 'Status' }, { label: '', grow: 1.4 }]}
          empty="No policy recorded."
          rows={v.policies.map(p => {
            const s = policyState(p), ren = v.renewals.find(r => r.p === p);
            return { key: p.id, cells: [
              <span><b>{p.provider}</b>{p.number && <><br /><small>{p.number}</small></>}</span>,
              policyTypeLabel(p.type),
              `${fD(p.start)} – ${p.end ? fD(p.end) : 'ongoing'}`,
              `${p.notifyDays} days`,
              ren ? <Tag c="t-warn">{`Ends in ${ren.days}d`}</Tag> : <Tag c={s === 'active' ? 't-ok' : s === 'upcoming' ? 't-info' : 't-mute'}>{s === 'active' ? 'In force' : s === 'upcoming' ? 'Starts later' : 'Ended'}</Tag>,
              canEdit ? <Row className="tight"><Btn kind="link" onClick={() => editPolicy(p)}>Edit</Btn>{!v.claims.some(c => c.policyId === p.id) && <Btn kind="link" onClick={() => removePolicy(p)}>Remove</Btn>}</Row> : '',
            ] };
          })} />
        {canEdit && <Row><Btn icon="Plus" iconPosition="left" onClick={addPolicy}>Record a policy</Btn></Row>}
        {!v.policies.some(coversRent) && <Note>No rent cover. If you take out a policy now, it will normally not cover arrears that have already started.</Note>}
        <h3>Policy schedule</h3>
        <DocumentBlock t={t} kind="policy" canEdit={canEdit} intro={<Note>Keep the schedule and wording here so the periods above can be checked.</Note>} />
      </Panel>
      {v.claims.filter(c => c.status === 'closed').length > 0 && (
        <Panel collapsible title="Earlier claims">
          <Log items={v.claims.filter(c => c.status === 'closed').map(c => <li key={c.id}><time>{fD(c.first)}</time>Notified {fD(c.notified.date)} (ref {c.notified.ref}), closed {fD(c.closed.date)}. Insurer paid {gbp(c.payments.reduce((a, x) => a + x.amount, 0))}.</li>)} />
        </Panel>
      )}
    </>
  );
}
