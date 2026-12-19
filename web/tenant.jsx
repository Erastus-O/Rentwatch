// The tenant's own view. The landlord's tenant preview renders the same component, read-only.
import { ADVICE, T0, gbp, fD, fT, bal, nextDue, ledgerRows, finalStatement } from '../src/shared/domain.js';
import { api, tPath } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Panel, Figs, Banner, Log, DataTable, Draft } from './ui.jsx';
import { PlanPanel } from './tenancy.jsx';

const TL = { charge: 'Rent due', receipt: 'Payment received', reversal: 'Correction', opening: 'Opening balance' };
const CHANNELS = [['email', 'Email'], ['text', 'Text message'], ['post', 'Post']];
const FORMATS = [['standard', 'Standard'], ['large print', 'Large print'], ['easy read', 'Easy read'], ['translated', 'Translated']];

export function TenantHome({ t, preview = false }) {
  const { run, openDialog, toast } = useApp();
  const b = bal(t), rows = ledgerRows(t), ended = t.status === 'returned' || t.status === 'archived';
  const shared = (t.audit || []).slice().reverse();

  const paid = () => openDialog({
    title: "Tell us you've paid", ok: 'Send',
    fields: [
      { name: 'amount', label: 'Amount (£)', type: 'number', required: true, attrs: { min: 0.01, step: '0.01' } },
      { name: 'date', label: 'Date you paid', type: 'date', value: T0(), required: true },
      { name: 'ref', label: 'Reference you used', value: t.ref },
    ],
    submit: v => run(() => api('POST', tPath(t, '/tenant/report-payment'), v), 'Thanks. Your landlord will check, and reminders are paused.'),
  });
  const dispute = () => openDialog({
    title: 'Something looks wrong', ok: 'Send',
    fields: [{ name: 'text', label: 'What looks wrong?', type: 'textarea', required: true }],
    submit: v => run(() => api('POST', tPath(t, '/tenant/dispute'), v), 'Sent. Reminders are paused while your landlord checks.'),
  });
  const help = () => openDialog({
    title: 'Ask for help', ok: 'Send',
    intro: <p>Free independent advice: StepChange 0800 138 1111, National Debtline 0808 808 4000, Citizens Advice 0800 144 8848.</p>,
    fields: [
      { name: 'kind', label: 'What would help?', type: 'select', value: 'plan', options: [['plan', 'I want to agree a repayment plan'], ['uc', 'I get Universal Credit and want rent paid direct'], ['protect', 'I am in Breathing Space or another debt protection'], ['unsafe', 'Please change how you contact me'], ['other', 'Something else']] },
      { name: 'message', label: 'Message (optional)', type: 'textarea' },
    ],
    submit: v => run(() => api('POST', tPath(t, '/tenant/help'), v), 'Sent'),
  });
  const contact = () => openDialog({
    title: 'Contact preferences',
    fields: [
      { name: 'channel', label: 'Channel', type: 'select', options: CHANNELS, value: t.tenant.channel },
      { name: 'format', label: 'Format', type: 'select', options: FORMATS, value: t.tenant.format },
    ],
    submit: v => run(() => api('PUT', tPath(t, '/tenant/contact'), v), 'Saved'),
  });

  return (
    <>
      <div className="top">
        <div><h1>Your rent account</h1><p className="sub">{t.address} · landlord {t.orgName}</p></div>
        {!preview && <a className="dl" href={tPath(t, '/statement.csv')}>Download statement (CSV)</a>}
      </div>
      {ended && <Banner tone="info">Your tenancy has ended. Your access is limited to your final statement.</Banner>}
      {t.holdActive && <Banner tone="info">Your landlord is checking something you raised. Reminders are paused until it is resolved.</Banner>}
      <Figs items={[
        [b < 0 ? gbp(-b) + ' credit' : gbp(b), b > 0 ? 'Our statement shows outstanding' : 'You are up to date', b > 0],
        [gbp(t.rent), 'Monthly rent'],
        [ended ? 'Ended' : fD(nextDue(t)), 'Next rent due'],
      ]} />
      {!ended && (
        <Row>
          <Btn kind="primary" size="md" icon="Check" iconPosition="left" onClick={paid} disabled={preview}>I've paid</Btn>
          <Btn size="md" onClick={dispute} disabled={preview}>Something looks wrong</Btn>
          <Btn size="md" icon="HelpCircle" iconPosition="left" onClick={help} disabled={preview}>Ask for help</Btn>
        </Row>
      )}
      {ended && t.ret && <Panel title="Final statement"><Draft label="Final statement" text={finalStatement(t)} toast={toast} /></Panel>}
      <Panel title="Statement">
        <DataTable label="Statement" cols={[{ label: 'Date' }, { label: 'Item', grow: 1.6 }, { label: 'Amount', num: true }, { label: 'Balance', num: true }]}
          rows={[
            ...(!ended ? [{ key: 'sched', cls: 'sched', cells: [fD(nextDue(t)), 'Scheduled rent, not yet due', gbp(t.rent), ''] }] : []),
            ...rows.slice(0, 24).map(e => ({ key: e.id, cls: e.reversed ? 'rev' : '', cells: [fD(e.d), TL[e.type], e.p < 0 ? '−' + gbp(-e.p) : gbp(e.p), gbp(e.run)] })),
          ]} />
        {rows.length > 24 && <Note>Showing the latest 24 entries. Download the statement for the full history.</Note>}
      </Panel>
      {!ended && <Panel title="Repayment plan" intro="You can suggest what you can afford alongside your rent. Your landlord sees the same figures."><PlanPanel t={t} side="tenant" readOnly={preview} /></Panel>}
      <Panel title="Free, independent help" intro="These services are free, confidential and not connected to your landlord.">
        <ul className="links">{ADVICE.map(([n, u, ph]) => <li key={n}><a href={u} rel="noopener noreferrer">{n}</a>{ph ? ' · ' + ph : ''}</li>)}</ul>
        <p>If you get Universal Credit, you can ask for your housing costs to be paid to your landlord. If you are in a debt respite scheme such as Breathing Space, tell us and contact will pause.</p>
      </Panel>
      {!ended && <Panel title="How we contact you">
        <p>Channel: <b>{t.tenant.channel}</b> · format: <b>{t.tenant.format}</b></p>
        <Row><Btn onClick={contact} disabled={preview}>Change contact preferences</Btn></Row>
      </Panel>}
      <Panel title="Messages and updates">
        <Log empty="No messages." items={shared.map((a, i) => <li key={i}><time>{fT(a.t)}</time>{a.text}</li>)} />
      </Panel>
    </>
  );
}
