// The recovery journey on a tenancy: where things are after a shortfall, and the one next step.
// Shortfall flagged -> tenant responds -> review the dispute -> payment plan -> further action -> court.
import { JOURNEY, journey, gbp, fD, fT, bal, oldest, holdLabel, T0, addDays, NOTICE, DISPUTE_HOLDS, TRIGGER_MESSAGES, triggerMessage, activeHolds, contactRestricted } from '../src/shared/domain.js';
import { Chip } from '@nokgridcore/ui/chip';
import { api, tPath } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Gate, Tag } from './ui.jsx';

// Clearing a safety or debt-protection hold needs an authorised reviewer, a reason and evidence.
export const clearHoldDialog = (ctx, t, x) => ctx.openDialog({
  title: 'Clear this hold', ok: 'Clear hold', k: x.id,
  intro: <p>{holdLabel(x.type)}: {x.reason}</p>,
  fields: [{ name: 'reason', label: 'Reason for clearing', required: true }, { name: 'evidence', label: 'Evidence reference', required: true }, { name: 'reviewer', label: 'Authorised reviewer', value: ctx.me?.name || '', required: true }],
  submit: v => ctx.run(() => api('POST', tPath(t, `/holds/${x.id}/clear`), v), 'Hold cleared'),
});

const planFields = t => [
  { name: 'offer', label: 'Offer a repayment plan', type: 'checkbox', value: true },
  { name: 'extra', label: 'Extra each month towards the arrears (£)', type: 'number', value: String(Math.max(25, Math.round(bal(t) / 100 / 6 / 5) * 5)), help: 'Suggested: enough to clear the arrears in about 6 months.', when: v => v.offer, attrs: { min: 1, step: '1' } },
  { name: 'first', label: 'First extra payment', type: 'date', value: addDays(T0(), 14), when: v => v.offer },
  { name: 'review', label: 'Review the plan on', type: 'date', value: addDays(T0(), 90), when: v => v.offer },
];
const planBody = v => (v.offer ? { extra: v.extra, first: v.first, review: v.review } : {});

export function resolveDialog(ctx, t, h) {
  const own = (t.wallet || []).filter(p => p.state !== 'failed').slice(0, 3);
  ctx.openDialog({
    title: 'Review what the tenant raised', ok: 'Save',
    intro: <>
      <p><b>{holdLabel(h.type)}</b> · raised {fT(h.opened)}<br />“{h.reason}”</p>
      <Note>Every rent payment is made in RentWatch, so any payment from {t.tenant.name} is already on the account. {own.length ? `Their latest: ${own.map(p => `${gbp(p.amount)} on ${fD(p.paidOn)}`).join(', ')}.` : 'They have not paid in RentWatch yet.'}</Note>
    </>,
    fields: [
      { name: 'outcome', label: 'Outcome', type: 'select', value: 'not_received', options: [['not_received', 'No such payment was received'], ['upheld', 'The tenant is right']] },
      ...planFields(t).map(f => ({ ...f, when: v => v.outcome === 'not_received' && (!f.when || f.when(v)) })),
      { name: 'note', label: 'What will change (optional)', type: 'textarea', when: v => v.outcome === 'upheld', help: 'For example "December was charged twice; I am removing the extra charge."' },
    ],
    extra: v => v.outcome === 'upheld' ? <Note>The hold ends and {t.tenant.name} is told you agree. If a charge is wrong, correct it on the Account tab.</Note> : <Note>The hold ends and {t.tenant.name} is told no payment was received{v.offer ? ', with your plan offer' : ''}.</Note>,
    submit: v => ctx.run(() => api('POST', tPath(t, `/holds/${h.id}/resolve`), { outcome: v.outcome, note: v.note, ...(v.outcome === 'not_received' ? planBody(v) : {}) }),
      r => r.result?.outcome === 'upheld' ? 'Hold ended. The tenant has been told you agree.' : r.result?.told ? 'Hold ended. The tenant has been told no payment was received.' : 'Hold ended.'),
  });
}

function unpaidDialog(ctx, t) {
  ctx.openDialog({
    title: 'Payment not received', ok: 'Tell the tenant',
    intro: <Note>{t.tenant.name} hasn't paid the {gbp(bal(t))} in RentWatch. They are told the payment wasn't received, with a plan offer if you make one. The message is neutral and includes free advice services.</Note>,
    fields: planFields(t),
    submit: v => ctx.run(() => api('POST', tPath(t, '/recovery/unpaid'), planBody(v)), r => r.result?.told ? 'The tenant has been told.' : 'Saved. Contact is restricted, so nothing was sent.'),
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
      <Note>If they pay in RentWatch, it's added automatically and this ends. If you hear nothing, tell them the payment wasn't received and offer a plan.</Note>
      <Row><Btn kind="primary" size="md" onClick={() => unpaidDialog(ctx, t)}>Payment not received</Btn></Row>
    </>,
    check: j.dispute && <>
      <p><b>{holdLabel(j.dispute.type)}.</b> “{j.dispute.reason}” Contact with the tenant is paused.</p>
      <Note>Any payment made in RentWatch is already on the account, so review what they raised: if no payment was received, the tenant is told and offered a plan. If they're right, say so and correct the charge.</Note>
      <Row><Btn kind="primary" size="md" onClick={() => resolveDialog(ctx, t, j.dispute)}>Review</Btn></Row>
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
      {j.paused && <Gate tone="block" title={`Paused: ${holdLabel(j.paused.type).toLowerCase()}`}>
        Nothing goes to the tenant and no legal step can be taken until an authorised reviewer clears this hold.
        <Row><Btn size="md" onClick={() => clearHoldDialog(ctx, t, j.paused)}>Review and clear</Btn></Row>
      </Gate>}
      <div className="jbody">{steps[j.stage]}</div>
      {sent && <Note className="note jlast">Last message to the tenant: “{sent.title}”, {fT(sent.t)}.</Note>}
    </section>
  );
}

// Trigger message: the landlord picks a message, reads the default text, and sends it to the tenant's email
// (it also appears in their RentWatch notifications). Disputes and paused contact are shown first.
export function TriggerMessage({ t }) {
  const ctx = useApp();
  const { ui, setUI, act } = ctx;
  const avail = TRIGGER_MESSAGES.map(([k, l]) => [k, l, triggerMessage(t, k)]);
  const first = avail.find(([, , m]) => !m.why)?.[0] || 'upcoming';
  const kind = avail.some(([k]) => k === ui.tmsg) ? ui.tmsg : first;
  const m = triggerMessage(t, kind), label = TRIGGER_MESSAGES.find(x => x[0] === kind)[1];
  const holds = activeHolds(t), disp = holds.find(h => DISPUTE_HOLDS.includes(h.type)), other = holds.find(h => !DISPUTE_HOLDS.includes(h.type));
  const sentToday = (t.rec.triggers || []).some(x => x.kind === kind && x.d === T0());
  const block = t.status !== 'active' ? 'The tenancy is not active.' : !t.tenant.email ? 'There is no email address for the tenant. Add one on the Details tab.'
    : holds.length ? 'Contact with the tenant is paused while a hold is open.' : contactRestricted(t) ? 'Contact with the tenant is restricted.'
    : m.why || (sentToday ? 'This message was already sent today.' : '');
  const history = (t.rec.triggers || []).slice().reverse().slice(0, 5);
  const send = () => act(() => api('POST', tPath(t, '/messages/trigger'), { kind }), `${label} sent to ${t.tenant.email}`);
  return (
    <section className="panel journey trigger" aria-labelledby="trigger-h">
      <h2 id="trigger-h">Trigger message</h2>
      <p className="intro">Choose a message, check the default text, then send it to {t.tenant.name}'s email. It also appears in their RentWatch notifications.</p>
      {disp && <Gate tone="wait" title={`${holdLabel(disp.type)}`}>“{disp.reason}” Messages are paused until you review it.<Row><Btn size="md" onClick={() => resolveDialog(ctx, t, disp)}>Review</Btn></Row></Gate>}
      {other && <Gate tone="block" title={`Paused: ${holdLabel(other.type).toLowerCase()}`}>Nothing goes to the tenant and no legal step can be taken until an authorised reviewer clears this hold.<Row><Btn size="md" onClick={() => clearHoldDialog(ctx, t, other)}>Review and clear</Btn></Row></Gate>}
      <div className="chips" role="radiogroup" aria-label="Type of message">
        {avail.map(([k, l, x]) => <Chip key={k} label={l} appearance={k === kind ? 'selected' : 'outline'} role="radio" aria-checked={k === kind} onClick={() => setUI({ tmsg: k })} />)}
      </div>
      <div className="msg-preview" aria-label="Default message">
        <div className="msg-head"><span>To</span><b>{t.tenant.email || 'No email address'}</b><span>Subject</span><b>{m.title}</b></div>
        <p className="msg-body">{m.body}</p>
      </div>
      <Row>
        <Btn kind="primary" size="md" icon="Send" iconPosition="left" onClick={send} disabled={!!block}>Send {label.toLowerCase()}</Btn>
        {block && <span className="note-i">{block}</span>}
      </Row>
      {history.length > 0 && <><h3>Sent from here</h3>
        <ul className="msg-sent">{history.map((x, i) => <li key={i}><time>{fT(x.t)}</time> <b>{x.title}</b> <span className="note-i">to {x.to} by {x.by}</span></li>)}</ul></>}
    </section>
  );
}
