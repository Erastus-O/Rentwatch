// The recovery journey on a tenancy: where things are after a shortfall, and the one next step.
// Shortfall flagged -> tenant responds -> check and reconcile -> payment plan -> further action -> court.
import { JOURNEY, journey, gbp, fD, fT, bal, oldest, holdLabel, T0, addDays, NOTICE, DISPUTE_HOLDS } from '../src/shared/domain.js';
import { api, tPath } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Gate, Tag } from './ui.jsx';

const planFields = t => [
  { name: 'offer', label: 'Offer a repayment plan', type: 'checkbox', value: true },
  { name: 'extra', label: 'Extra each month towards the arrears (£)', type: 'number', value: String(Math.max(25, Math.round(bal(t) / 100 / 6 / 5) * 5)), help: 'Suggested: enough to clear the arrears in about 6 months.', when: v => v.offer, attrs: { min: 1, step: '1' } },
  { name: 'first', label: 'First extra payment', type: 'date', value: addDays(T0(), 14), when: v => v.offer },
  { name: 'review', label: 'Review the plan on', type: 'date', value: addDays(T0(), 90), when: v => v.offer },
];
const planBody = v => (v.offer ? { extra: v.extra, first: v.first, review: v.review } : {});

export function resolveDialog(ctx, t, h) {
  ctx.openDialog({
    title: 'Check your bank account', ok: 'Save',
    intro: <>
      <p><b>{holdLabel(h.type)}</b> · raised {fT(h.opened)}<br />“{h.reason}”</p>
      <Note>Look for the payment in your bank account, then record what you found. Nothing goes to the tenant until you do.</Note>
    </>,
    fields: [
      { name: 'outcome', label: 'What did you find?', type: 'select', value: 'found', options: [['found', 'I found the payment'], ['not_found', "I couldn't find the payment"]] },
      { name: 'amount', label: 'Amount received (£)', type: 'number', required: true, when: v => v.outcome === 'found', attrs: { min: 1, step: '0.01' } },
      { name: 'date', label: 'Date it arrived', type: 'date', required: true, value: T0(), when: v => v.outcome === 'found' },
      { name: 'ref', label: 'Bank reference (optional)', when: v => v.outcome === 'found' },
      { name: 'evidence', label: 'What you checked', required: true, when: v => v.outcome === 'not_found', help: 'For example "Bank statement 1 to 20 December".' },
      ...planFields(t).map(f => ({ ...f, when: v => v.outcome === 'not_found' && (!f.when || f.when(v)) })),
    ],
    extra: v => v.outcome === 'not_found' ? <Note>The hold ends and {t.tenant.name} is told the payment wasn't received{v.offer ? ', with your plan offer' : ''}.</Note> : <Note>The payment is added to the account, the hold ends and {t.tenant.name} is told.</Note>,
    submit: v => ctx.run(() => api('POST', tPath(t, `/holds/${h.id}/resolve`), { ...v, ...(v.outcome === 'not_found' ? planBody(v) : {}) }),
      r => r.result?.outcome === 'found' ? 'Payment recorded. The hold has ended and the tenant has been told.' : r.result?.told ? 'Hold ended. The tenant has been told the payment was not received.' : 'Hold ended.'),
  });
}

function unpaidDialog(ctx, t) {
  ctx.openDialog({
    title: 'Payment not received', ok: 'Tell the tenant',
    intro: <Note>Check your bank account first. {t.tenant.name} is then told the payment wasn't received, with a plan offer if you make one. The message is neutral and includes free advice services.</Note>,
    fields: [{ name: 'checked', label: `I've checked my bank account and the ${gbp(bal(t))} hasn't arrived`, type: 'checkbox', value: false }, ...planFields(t)],
    submit: v => ctx.run(() => api('POST', tPath(t, '/recovery/unpaid'), { checked: v.checked, ...planBody(v) }), r => r.result?.told ? 'The tenant has been told.' : 'Saved. Contact is restricted, so nothing was sent.'),
  });
}

function reminderDialog(ctx, t) {
  const n = NOTICE.reminder(t);
  ctx.openDialog({
    title: 'Send a formal reminder', ok: 'Send reminder',
    intro: <><Note>Sent to {t.tenant.name} by {t.tenant.channel} and kept in their notifications. You can send one every 14 days.</Note><div className="quote"><b>{n.title}</b><br />{n.body}</div></>,
    submit: () => ctx.run(() => api('POST', tPath(t, '/recovery/reminder')), 'Formal reminder sent'),
  });
}

export function RecoveryJourney({ t }) {
  const ctx = useApp();
  const { setUI } = ctx;
  const j = journey(t);
  if (!j.stage) return (
    <section className="panel journey">
      <h2>Recovery</h2>
      <Gate tone="ok" title="Nothing owed">The rent account is up to date. If a payment falls short after the due date, RentWatch flags it and tells the tenant straight away.</Gate>
    </section>
  );
  const firstNotice = (t.notices || []).find(n => n.kind === 'shortfall');
  const sent = (t.notices || []).slice(-1)[0];
  const tab = k => setUI({ tab: k });
  const steps = {
    flagged: <>
      <p>{gbp(bal(t))} is owed for rent due {fD(oldest(t))}.</p>
      <Note>If it isn't paid by the end of the due date, RentWatch flags it and tells {t.tenant.name} straight away, with ways to pay or say they've paid. Nothing to do yet.</Note>
    </>,
    tenant: <>
      <p>{gbp(bal(t))} is short. {firstNotice ? <>{t.tenant.name} was told on {fT(firstNotice.t)} and can pay, say they've paid or dispute it.</> : <>{t.tenant.name} has not been told because contact is restricted.</>}</p>
      <Note>If you hear nothing, check your bank account. When you're sure it hasn't arrived, tell the tenant and offer a plan.</Note>
      <Row><Btn kind="primary" size="md" onClick={() => unpaidDialog(ctx, t)}>Payment not received</Btn><Btn size="md" onClick={() => tab('account')}>I found a payment</Btn></Row>
    </>,
    check: j.dispute && <>
      <p><b>{holdLabel(j.dispute.type)}.</b> “{j.dispute.reason}” Contact with the tenant is paused.</p>
      <Note>Check your bank account and record what you found. If the payment is there, it's added and the hold ends. If not, the hold ends and the tenant is told, with a plan offer.</Note>
      <Row><Btn kind="primary" size="md" onClick={() => resolveDialog(ctx, t, j.dispute)}>Check and reconcile</Btn></Row>
    </>,
    plan: <>
      <p>{j.plan ? (j.plan.status === 'accepted' ? <>A plan is agreed: {gbp(j.plan.extra)} a month extra{j.onTrack ? ', on track' : ''}.</> : <>A plan is proposed: {gbp(j.plan.extra)} a month extra, waiting for {j.plan.by === 'owner' ? t.tenant.name : 'your reply'}.</>) : <>{t.tenant.name} has been told the payment wasn't received. No plan yet.</>}</p>
      <Note>{j.onTrack ? 'Nothing to do while the plan stays on track.' : 'If nothing changes, send a formal reminder or look at other options.'}</Note>
      <Row>
        {!j.plan && <Btn kind="primary" size="md" onClick={() => document.getElementById('plan-panel')?.scrollIntoView({ behavior: 'smooth' })}>Offer a plan</Btn>}
        {!j.onTrack && <Btn size="md" onClick={() => reminderDialog(ctx, t)} disabled={!j.reminderDue}>Send a formal reminder</Btn>}
      </Row>
    </>,
    further: <>
      <p>{gbp(bal(t))} still owed, {(bal(t) / t.rent).toFixed(1)} months' rent.{(t.rec.reminders || []).length ? ` Last formal reminder ${fD(t.rec.reminders.slice(-1)[0].d)}.` : ''}</p>
      <Note>Options: another formal reminder (every 14 days), Universal Credit paid direct to you, or a claim on your rent insurance. At 3 months' rent owed, possession can be prepared with a solicitor.</Note>
      <Row>
        <Btn kind="primary" size="md" onClick={() => reminderDialog(ctx, t)} disabled={!j.reminderDue}>{j.reminderDue ? 'Send a formal reminder' : `Next reminder from ${fD(j.nextReminder)}`}</Btn>
        <Btn size="md" onClick={() => document.getElementById('uc-panel')?.scrollIntoView({ behavior: 'smooth' })}>Universal Credit</Btn>
        <Btn size="md" onClick={() => tab('insurance')}>Insurance</Btn>
      </Row>
    </>,
    court: <>
      <p>{gbp(bal(t))} owed: {(bal(t) / t.rent).toFixed(1)} months' rent. Ground 8 (3 months' rent) is met.</p>
      <Note>You can prepare a possession case with a qualified reviewer. Possession is a last resort: a plan the tenant keeps to, or a Universal Credit direct payment, may still settle it.</Note>
      <Row>
        <Btn kind="primary" size="md" onClick={() => tab('possession')}>Prepare for court</Btn>
        <Btn size="md" onClick={() => reminderDialog(ctx, t)} disabled={!j.reminderDue}>Send a formal reminder</Btn>
      </Row>
    </>,
  };
  return (
    <section className="panel journey" aria-labelledby="journey-h">
      <h2 id="journey-h">Recovery</h2>
      <ol className="jsteps" aria-label="Recovery steps">
        {JOURNEY.map(([k, l], n) => <li key={k} className={n < j.index ? 'done' : n === j.index ? 'now' : ''} aria-current={n === j.index ? 'step' : undefined}><span>{n + 1}</span>{l}</li>)}
      </ol>
      {j.paused && <Gate tone="block" title={`Paused: ${holdLabel(j.paused.type).toLowerCase()}`}>Nothing goes to the tenant and no legal step can be taken until an authorised reviewer clears this hold below.</Gate>}
      <div className="jbody">{steps[j.stage]}</div>
      {sent && <Note className="note jlast">Last message to the tenant: “{sent.title}”, {fT(sent.t)}.</Note>}
    </section>
  );
}
