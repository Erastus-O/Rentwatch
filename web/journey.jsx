// The Recovery tab's messages to the tenant, and pausing contact.
// Trigger message: the landlord picks a message and sends it to the tenant's email.
// Contact paused: Breathing Space or unsafe contact stops every message and possession step until the landlord resumes it.
import { gbp, fD, fT, T0, TRIGGER_MESSAGES, triggerMessage, contactRestricted, PAUSE_REASONS, pauseLabel, QUERY_LABEL } from '../src/shared/domain.js';
import { Chip } from '@nokgridcore/ui/chip';
import { api, tPath } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Gate } from './ui.jsx';

export const pauseDialog = (ctx, t) => ctx.openDialog({
  title: t.pause ? 'Update paused contact' : 'Pause contact with the tenant', ok: t.pause ? 'Save' : 'Pause contact',
  intro: <Note>While contact is paused, nothing is sent to {t.tenant.name} and no possession step can be taken. Use it for Breathing Space (or other debt protection), or when contact is unsafe.</Note>,
  fields: [
    { name: 'reason', label: 'Why', type: 'select', options: PAUSE_REASONS, value: t.pause?.reason || 'protect' },
    { name: 'note', label: 'Details (optional)', type: 'textarea', value: t.pause?.note || '', help: 'For example the Breathing Space reference and its end date.' },
  ],
  submit: v => ctx.run(() => api('POST', tPath(t, '/pause'), v), 'Contact paused'),
});
export const resumeDialog = (ctx, t) => ctx.openDialog({
  title: 'Resume contact', ok: 'Resume contact',
  intro: <p>Paused: {pauseLabel(t.pause.reason)}{t.pause.note ? ` · ${t.pause.note}` : ''}</p>,
  fields: [{ name: 'reason', label: 'Why contact can resume', required: true, help: 'For example "Breathing Space ended on 3 Feb 2027".' }],
  submit: v => ctx.run(() => api('POST', tPath(t, '/resume'), v), 'Contact resumed'),
});

// Trigger message: the landlord picks a message, reads the default text, and sends it to the tenant's email
// (it also appears in their RentWatch notifications). Paused contact and what the tenant raised are shown first.
export function TriggerMessage({ t }) {
  const ctx = useApp();
  const { ui, setUI, act } = ctx;
  const avail = TRIGGER_MESSAGES.map(([k, l]) => [k, l, triggerMessage(t, k)]);
  const first = avail.find(([, , m]) => !m.why)?.[0] || 'upcoming';
  const kind = avail.some(([k]) => k === ui.tmsg) ? ui.tmsg : first;
  const m = triggerMessage(t, kind), label = TRIGGER_MESSAGES.find(x => x[0] === kind)[1];
  const recent = (t.queries || []).filter(q => q.t > Date.now() - 30 * 864e5).slice(-2).reverse();
  const sentToday = (t.rec.triggers || []).some(x => x.kind === kind && x.d === T0());
  const block = t.status !== 'active' ? 'The tenancy is not active.' : !t.tenant.email ? 'There is no email address for the tenant. Add one on the Details tab.'
    : t.pause ? 'Contact with the tenant is paused.' : contactRestricted(t) ? 'Contact with the tenant is restricted.'
    : m.why || (sentToday ? 'This message was already sent today.' : '');
  const history = (t.rec.triggers || []).slice().reverse().slice(0, 5);
  const send = () => act(() => api('POST', tPath(t, '/messages/trigger'), { kind }), `${label} sent to ${t.tenant.email}`);
  return (
    <section className="panel journey trigger" aria-labelledby="trigger-h">
      <h2 id="trigger-h">Trigger message</h2>
      <p className="intro">Choose a message, check the default text, then send it to {t.tenant.name}'s email. It also appears in their RentWatch notifications.</p>
      {t.pause && <Gate tone="block" title={`Contact paused: ${pauseLabel(t.pause.reason)}`}>Nothing goes to the tenant and no possession step can be taken.{t.pause.note ? ` ${t.pause.note}` : ''}<Row><Btn size="md" onClick={() => resumeDialog(ctx, t)}>Resume contact</Btn></Row></Gate>}
      {recent.map(q => <Gate key={q.id} tone="info" title={`${t.tenant.name} ${QUERY_LABEL[q.kind].toLowerCase()}`}>“{q.text}” {fT(q.t)}. Check it against the payments in RentWatch, then reply with a message below.</Gate>)}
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
