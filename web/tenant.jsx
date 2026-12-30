// The tenant's own view. The landlord's tenant preview renders the same component, read-only.
import { useEffect } from 'react';
import { ADVICE, T0, gbp, fD, fT, bal, nextDue, ledgerRows, finalStatement, invLabel, repairLabel, windowLabel, REPAIR_CATS, REPAIR_EMERGENCY, PAY_METHODS, PAY_STATUS, payLabel, suggestedPayment, maxPayment, planDue, UC_TYPE_LABEL, UC_DECISION_LABEL, END_RULES, addMonths } from '../src/shared/domain.js';
import { downloadStatement, api, tPath, newKey } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Panel, Figs, Banner, Log, DataTable, Draft, Gate, Tag, KeyVals, Details } from './ui.jsx';
import { PlanPanel } from './tenancy.jsx';
import { DocumentBlock, downloadReceipt, viewDocument, DOC_KINDS } from './documents.jsx';
import { TenantDeposit } from './deposit.jsx';
import { TenantDirectDebit } from './tenant-pay.jsx';
import { PhotoPick, RepairPhotos, uploadRepairPhotos, repairPhotos, MAX_PHOTOS } from './repairs.jsx';

const TL = { charge: 'Rent due', receipt: 'Payment received', reversal: 'Correction', opening: 'Opening balance' };
const CHANNELS = [['email', 'Email'], ['text', 'Text message'], ['post', 'Post']];
const FORMATS = [['standard', 'Standard'], ['large print', 'Large print'], ['easy read', 'Easy read'], ['translated', 'Translated']];

export function TenantHome({ t, preview = false }) {
  const ctx = useApp();
  const { run, openDialog, toast, refresh } = ctx;
  const b = bal(t), rows = ledgerRows(t), ended = t.status === 'returned' || t.status === 'archived';
  const shared = (t.audit || []).slice().reverse();
  // Notifications from the recovery flow. Opening the account marks them as read.
  const notices = (t.notices || []).slice().reverse(), unread = notices.filter(n => !n.read).length;
  useEffect(() => { if (unread && !preview) api('POST', tPath(t, '/tenant/notices/read')).catch(() => {}); }, [unread, preview]);
  // Arrived from a "Pay now" link in an email (#pay): open the payment form, or show the notice if paying in the app is off.
  useEffect(() => {
    let go = false; try { go = sessionStorage.getItem('rw_pay') === '1'; if (go) sessionStorage.removeItem('rw_pay'); } catch { /* private mode */ }
    if (!go || preview || ended) return;
    if ((t.pay || {}).enabled) setTimeout(payRent, 0);
    else setTimeout(() => document.getElementById('notices-h')?.scrollIntoView({ behavior: 'smooth' }), 0);
  }, []);
  const latest = notices[0];
  const stRow = e => ({ key: e.id, cls: e.reversed ? 'rev' : '', cells: [fD(e.d), TL[e.type], e.p < 0 ? '−' + gbp(-e.p) : gbp(e.p), gbp(e.run)] });
  const actionable = latest && b > 0 && !t.contactPaused && ['shortfall', 'notReceived', 'reminder'].includes(latest.kind);

  const paid = () => openDialog({
    title: "Tell us you've paid", ok: 'Send',
    fields: [
      { name: 'amount', label: 'Amount (£)', type: 'number', required: true, attrs: { min: 0.01, step: '0.01' } },
      { name: 'date', label: 'Date you paid', type: 'date', value: T0(), required: true },
      { name: 'ref', label: 'Reference you used', value: t.ref },
    ],
    submit: v => run(() => api('POST', tPath(t, '/tenant/report-payment'), v), r => r.review ? "Thanks. We'll check it against the money received and pause reminders meanwhile. Your landlord has been told." : "Thanks. We've told your landlord, and they'll reply."),
  });
  // Paying in RentWatch: choose the amount and method, then the provider's checkout (simulated in the demo).
  const pay = t.pay || { enabled: false, methods: [] };
  const payRent = () => {
    const suggest = suggestedPayment(t), pd = planDue(t);
    openDialog({
      title: 'Pay rent', ok: 'Continue to payment',
      intro: <>
        <p>Your payment goes straight to {t.orgName} through a regulated payment provider. There is no fee for you.</p>
        {pd ? <Note>Under your repayment plan: {pd.rent > 0 && <>rent {gbp(pd.rent)} + </>}instalment {gbp(pd.instalment)} = <b>{gbp(pd.total)}</b>, due {fD(pd.due)}.</Note>
          : suggest > 0 && <Note>{b > 0 ? `Our statement shows ${gbp(b)} outstanding.` : `Your next rent of ${gbp(t.rent)} is due ${fD(nextDue(t))}.`}</Note>}
      </>,
      fields: [
        { name: 'amount', label: 'Amount (£)', type: 'number', required: true, value: suggest ? (suggest / 100).toFixed(2) : '', attrs: { min: 1, step: '0.01', max: (maxPayment(t) / 100).toFixed(2) } },
        { name: 'method', label: 'How you want to pay', type: 'select', value: pay.methods[0], options: PAY_METHODS.filter(([k]) => pay.methods.includes(k)) },
      ],
      submit: async v => {
        try {
          const r = await api('POST', tPath(t, '/payments'), v, { 'Idempotency-Key': newKey() });
          // Live: Stripe's own Checkout page. Demo: a stand-in for it.
          if (r.payment.checkout?.url) { location.href = r.payment.checkout.url; return; }
          setTimeout(() => checkout(r.payment), 0);
        } catch (e) { return e.message; }
      },
    });
  };
  const checkout = p => {
    let done = false;
    openDialog({
      title: 'Secure checkout', ok: `Pay ${gbp(p.amount)}`,
      intro: <>
        <div className="checkout"><span>{payLabel(p.method)}</span><b>{gbp(p.amount)}</b><span>to {t.orgName}</span></div>
        <Note>Demo: in the live service this step is the payment provider's own secure page. RentWatch never sees your bank or card details.</Note>
      </>,
      fields: [{ name: 'outcome', label: 'Demo: what should happen', type: 'select', value: 'succeeded', options: [['succeeded', 'The payment goes through'], ['failed', 'The bank declines it']] }],
      onDismiss: () => { if (!done) api('POST', `/api/payments/${p.id}/cancel`).catch(() => {}).finally(refresh); },
      submit: async v => {
        const err = await run(() => api('POST', `/api/payments/${p.id}/demo-complete`, { outcome: v.outcome }), r => r.status === 'succeeded' ? `Payment of ${gbp(p.amount)} received. Thank you.` : 'The payment did not go through. Nothing was taken.');
        if (!err) done = true;
        return err;
      },
    });
  };
  const dispute = () => openDialog({
    title: 'Something looks wrong', ok: 'Send',
    fields: [{ name: 'text', label: 'What looks wrong?', type: 'textarea', required: true }],
    submit: v => run(() => api('POST', tPath(t, '/tenant/dispute'), v), "Sent. We've told your landlord, and they'll reply."),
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
  // Universal Credit is the tenant's: they say whether they get it and whether their landlord may see it.
  const uc = t.uc || {};
  const ucSetup = () => openDialog({
    title: 'Universal Credit', ok: 'Save',
    intro: <Note>If you get Universal Credit, your landlord can ask the DWP to pay your housing costs straight to them (a managed payment), or to take a small amount towards rent arrears (a deduction). They can only do this if you give them access. You're told about every request they make, and you can take access away at any time.</Note>,
    fields: [
      { name: 'has', label: 'Do you get Universal Credit?', type: 'select', options: [['1', 'Yes, I get Universal Credit'], ['0', 'No']], value: uc.has ? '1' : '0' },
      { name: 'shared', label: 'Let my landlord see my Universal Credit and make requests to the DWP for me', type: 'checkbox', value: !!uc.shared, when: v => v.has === '1' },
    ],
    submit: v => run(() => api('PUT', tPath(t, '/tenant/uc'), { has: v.has === '1', shared: v.has === '1' && !!v.shared }), 'Saved'),
  });
  // The tenant can end their tenancy by giving at least two months' notice.
  const ending = t.ending && t.ending.status === 'scheduled' ? t.ending : null;
  const giveNotice = () => openDialog({
    title: 'Give notice to end your tenancy', ok: 'Give notice',
    intro: <Note>You need to give at least {END_RULES.tenantMonths} months' notice. Rent is due until your tenancy ends. Your landlord is told straight away and will arrange the check-out inventory.</Note>,
    fields: [{ name: 'end', label: 'The date you want your tenancy to end', type: 'date', required: true, value: addMonths(T0(), END_RULES.tenantMonths), attrs: { min: addMonths(T0(), END_RULES.tenantMonths) } }],
    submit: v => run(() => api('POST', tPath(t, '/tenant/notice'), v), 'Notice given. Your landlord has been told.'),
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
        {!preview && <Btn kind="link" icon="Download" iconPosition="left" onClick={() => downloadStatement(t).catch(e => toast(e.message))}>Download statement (CSV)</Btn>}
      </div>
      {ended && <Banner tone="info">Your tenancy has ended. Your access is limited to your final statement.</Banner>}
      {latest && !ended && (
        <section className={'panel notices' + (actionable ? ' needs' : '')} aria-labelledby="notices-h">
          <h2 id="notices-h">Notifications{unread ? <> <Tag c="t-red">{`${unread} new`}</Tag></> : null}</h2>
          <div className="notice-top">
            <p className="notice-when">{fT(latest.t)}</p>
            <h3>{latest.title}</h3>
            <p>{latest.body}</p>
            {actionable && <Row>
              {pay.enabled && <Btn kind="primary" size="md" icon="CreditCard" iconPosition="left" onClick={payRent} disabled={preview}>Pay now</Btn>}
              <Btn kind={pay.enabled ? 'secondary' : 'primary'} size="md" icon="Check" iconPosition="left" onClick={paid} disabled={preview}>I've already paid</Btn>
              <Btn size="md" onClick={dispute} disabled={preview}>Something looks wrong</Btn>
              <Btn size="md" onClick={() => document.getElementById('tplan')?.scrollIntoView({ behavior: 'smooth' })}>Suggest a plan</Btn>
            </Row>}
          </div>
          {notices.length > 1 && <details className="docold"><summary>Earlier notifications ({notices.length - 1})</summary>
            <Log items={notices.slice(1).map(n => <li key={n.id}><time>{fT(n.t)}</time><b>{n.title}</b><br /><span className="note-i">{n.body}</span></li>)} />
          </details>}
        </section>
      )}
      <Figs items={[
        [b < 0 ? gbp(-b) + ' credit' : gbp(b), b > 0 ? 'Our statement shows outstanding' : 'You are up to date', b > 0],
        [gbp(t.rent), 'Monthly rent'],
        [ended ? 'Ended' : fD(nextDue(t)), 'Next rent due'],
      ]} />
      {/* The same actions sit on an actionable notification; show them once (Founder, 30 Dec 2026). */}
      {!ended && !actionable && (
        <Row>
          {pay.enabled && <Btn kind="primary" size="md" icon="CreditCard" iconPosition="left" onClick={payRent} disabled={preview}>Pay rent</Btn>}
          <Btn kind={pay.enabled ? 'secondary' : 'primary'} size="md" icon="Check" iconPosition="left" onClick={paid} disabled={preview}>{pay.enabled ? 'I paid another way' : "I've paid"}</Btn>
          <Btn size="md" onClick={dispute} disabled={preview}>Something looks wrong</Btn>
          <Btn size="md" icon="HelpCircle" iconPosition="left" onClick={help} disabled={preview}>Ask for help</Btn>
        </Row>
      )}
      {!ended && actionable && <Row><Btn size="md" icon="HelpCircle" iconPosition="left" onClick={help} disabled={preview}>Ask for help</Btn></Row>}
      <TenantDirectDebit t={t} preview={preview} />
      <TenantDeposit t={t} preview={preview} />
      {ended && t.ret && <Panel title="Final statement"><Draft label="Final statement" text={finalStatement(t)} toast={toast} /></Panel>}
      <Panel title="Statement">
        <DataTable label="Statement" cols={[{ label: 'Date' }, { label: 'Item', grow: 1.6 }, { label: 'Amount', num: true }, { label: 'Balance', num: true }]}
          rows={[
            ...(!ended ? [{ key: 'sched', cls: 'sched', cells: [fD(nextDue(t)), 'Scheduled rent, not yet due', gbp(t.rent), ''] }] : []),
            ...rows.slice(0, 6).map(stRow),
          ]} />
        {/* The latest entries first; earlier ones one click away (Founder, 30 Dec 2026). */}
        {rows.length > 6 && <Details summary="Earlier entries"><DataTable label="Earlier statement entries" cols={[{ label: 'Date' }, { label: 'Item', grow: 1.6 }, { label: 'Amount', num: true }, { label: 'Balance', num: true }]} rows={rows.slice(6, 24).map(stRow)} />
          {rows.length > 24 && <Note>Download the statement for the full history.</Note>}</Details>}
      </Panel>
      {((t.receipts || []).length > 0 || (t.payments || []).some(x => x.status !== 'succeeded')) && <Panel title="Your payments and receipts">
        {(t.receipts || []).length > 0 && <DataTable label="Your receipts" cols={[{ label: 'Paid', grow: 0.9 }, { label: 'Receipt', grow: 1.1 }, { label: 'Amount', num: true, grow: 0.8 }, { label: 'Paid by', grow: 1.4 }, { label: 'Put towards', grow: 1.6 }, { label: '', grow: 0.9 }]}
          rows={t.receipts.map(r => ({ key: r.id, cells: [fD(r.paidOn), r.number, gbp(r.amount), r.method, r.toward,
            <Btn kind="secondary" size="xs" icon="Download" iconPosition="left" onClick={() => downloadReceipt(r).catch(e => toast(e.message))} disabled={preview} aria-label={`Download receipt ${r.number}`}>Receipt</Btn>] }))} />}
        {(t.payments || []).some(x => x.status !== 'succeeded') && <><h3>Payments that didn't complete</h3>
          <DataTable label="Unfinished payments" cols={[{ label: 'Date', grow: 1.2 }, { label: 'Amount', num: true }, { label: 'Method' }, { label: 'Status' }]}
            rows={t.payments.filter(x => x.status !== 'succeeded').slice(0, 8).map(x => ({ key: x.id, cells: [fT(x.t), gbp(x.amount), payLabel(x.method), <Tag c={PAY_STATUS[x.status][1]}>{PAY_STATUS[x.status][0]}</Tag>] }))} /></>}
      </Panel>}
      {(t.documents || []).some(d => DOC_KINDS[d.kind]) && <Panel title="Your documents">
        <DataTable label="Your documents" cols={[{ label: 'Document', grow: 1.8 }, { label: 'File', grow: 1.5 }, { label: 'Updated', grow: 1 }, { label: '', grow: 0.6 }]}
          rows={(t.documents || []).filter(d => d.status === 'current' && DOC_KINDS[d.kind]).map(d => ({ key: d.id, cells: [<b>{DOC_KINDS[d.kind]}</b>, d.name, fT(d.t),
            <Btn kind="link" onClick={() => viewDocument(ctx, t, d, { landlord: false }).catch(e => toast(e.message))} aria-label={`View ${DOC_KINDS[d.kind].toLowerCase()}`} disabled={preview}>View</Btn>] }))} />
      </Panel>}
      {(t.inventories || []).length > 0 && <Panel title="Inventory">
        <TenantInventory t={t} preview={preview} />
      </Panel>}
      {(t.status === 'active' || (t.repairs || []).length > 0) && <Panel title="Repairs">
        <TenantRepairs t={t} preview={preview} />
      </Panel>}
      <div id="tplan" />
      {!ended && <Panel title="Repayment plan" intro="Suggest what you can afford alongside your rent." collapsible closed={b <= 0}><PlanPanel t={t} side="tenant" readOnly={preview} /></Panel>}
      <Panel title="Free, independent help" intro="These services are free, confidential and not connected to your landlord." collapsible closed>
        <ul className="links">{ADVICE.map(([n, u, ph]) => <li key={n}><a href={u} rel="noopener noreferrer">{n}</a>{ph ? ' · ' + ph : ''}</li>)}</ul>
        <p>If you get Universal Credit, you can let your landlord ask for your housing costs to be paid to them: see Universal Credit below. If you are in a debt respite scheme such as Breathing Space, tell us and contact will pause.</p>
      </Panel>
      {!ended && <Panel title="Universal Credit" collapsible closed={!uc.has}>
        <p>{!uc.has ? "You haven't said you get Universal Credit." : uc.shared ? 'You get Universal Credit and your landlord has access to it.' : "You get Universal Credit. Your landlord doesn't have access to it."}</p>
        {uc.shared && (uc.requests || []).length > 0 && <DataTable label="Universal Credit requests" cols={[{ label: 'Submitted', grow: 0.9 }, { label: 'Request', grow: 1.6 }, { label: 'DWP reference', grow: 1 }, { label: 'Decision', grow: 1.4 }]}
          rows={uc.requests.slice().sort((a, b) => (a.submitted < b.submitted ? 1 : -1)).map(r => ({ key: r.id, cells: [fD(r.submitted), UC_TYPE_LABEL[r.type], r.ref || '—', <span className="an-stack"><span>{UC_DECISION_LABEL[r.decision]}{r.decision === 'approved' && r.expected ? `: ${gbp(r.expected)} a month` : ''}</span>{r.decision === 'further' && r.further && <span className="note-i">{r.further}</span>}</span>] }))} />}
        <Row><Btn onClick={ucSetup} disabled={preview}>{!uc.has ? 'I get Universal Credit' : uc.shared ? 'Change or take away access' : 'Give my landlord access'}</Btn></Row>
      </Panel>}
      {!ended && <Panel title="Your tenancy" collapsible closed={!ending}>
        {ending ? <Gate tone="info" title={`Your tenancy ends on ${fD(ending.end)}`}>{ending.route === 'tenant' ? `You gave notice on ${fD(ending.notice)}.` : ending.route === 'agreed' ? 'You and your landlord agreed this date.' : "Your landlord has served notice that they need your home back. You don't have to leave before this date, and only a court can make you leave. Free advice: Shelter 0808 800 4444."} Rent is due until then.</Gate>
          : <><p>You can end your tenancy by giving your landlord at least {END_RULES.tenantMonths} months' notice.</p><Row><Btn onClick={giveNotice} disabled={preview}>Give notice</Btn></Row></>}
      </Panel>}
      {!ended && <Panel title="How we contact you" collapsible closed>
        <p>Channel: <b>{t.tenant.channel}</b> · format: <b>{t.tenant.format}</b></p>
        <Row><Btn onClick={contact} disabled={preview}>Change contact preferences</Btn></Row>
      </Panel>}
      <Panel title="Messages and updates" collapsible closed>
        <Log empty="No messages." items={shared.map((a, i) => <li key={i}><time>{fT(a.t)}</time>{a.text}</li>)} />
      </Panel>
    </>
  );
}

// Repair visits, as the tenant sees them: what, when and who, and what was done. Never the costs.
const REP_TENANT = { reported: ['Reported, waiting for your landlord', 't-warn'], booked: ['Visit booked', 't-info'], approved: ['Another visit booked', 't-info'], quoted: ['More work being arranged', 't-warn'], completed: ['Fixed', 't-ok'], closed: ['Being arranged by your landlord', 't-mute'] };
function TenantRepairs({ t, preview }) {
  const { run, openDialog } = useApp();
  let picked = [];
  const path = r => `/api/tenancies/${t.id}/tenant/repairs/${r.id}/attendance`;
  const when = v => `${fD(v.date)}, ${windowLabel(v.window).toLowerCase()}`;
  const changeTime = r => openDialog({
    title: 'Ask for another time', ok: 'Send',
    intro: <p>{repairLabel(r.cat)} on {when(r.visit)}.</p>,
    fields: [{ name: 'note', label: 'Which days or times would suit you?', required: true }],
    submit: v => run(() => api('POST', path(r), { answer: 'change', note: v.note }), 'Sent. Your landlord will see your message and may book a new time.'),
  });
  const report = () => openDialog({
    title: 'Report a repair', ok: 'Send to my landlord',
    intro: <Gate tone="wait"><b>In an emergency.</b> {REPAIR_EMERGENCY}</Gate>,
    fields: [
      { name: 'cat', label: 'What needs fixing?', type: 'select', required: true, options: REPAIR_CATS },
      { name: 'problem', label: 'Describe the problem', type: 'textarea', required: true, height: 110, help: 'Where it is, what happens and since when. For example "The bathroom extractor fan stopped working last week and mould is growing on the ceiling".' },
      { name: 'times', label: 'When could someone come in? (optional)', help: 'For example "Weekdays after 4pm" or "Any time, I work from home".' },
      { name: 'urgent', label: 'It is urgent: no heating or hot water, a serious leak, unsafe electrics, or the home can’t be locked', type: 'checkbox', value: false },
      { node: <PhotoPick onPick={f => { picked = f; }} /> },
    ],
    submit: v => {
      if (picked.some(f => f.size > 5 * 1024 * 1024)) return 'Each photo must be 5 MB or smaller.';
      const files = picked;
      return run(async () => {
        const r = (await api('POST', `/api/tenancies/${t.id}/tenant/repairs`, v)).result;
        if (files.length) await uploadRepairPhotos(t, r.id, files);
      }, files.length ? `Sent with ${files.length} photo${files.length === 1 ? '' : 's'}. Your landlord has been told.` : 'Sent. Your landlord has been told and you can follow the repair here.');
    },
  });
  const addPhotos = r => {
    const room = MAX_PHOTOS - repairPhotos(t, r.id).length;
    let files = [];
    openDialog({
      title: 'Add photos', ok: 'Add photos',
      intro: <p>{repairLabel(r.cat)}: {r.problem}</p>,
      fields: [{ node: <PhotoPick max={room} label={`Photos (up to ${room} more)`} onPick={f => { files = f; }} /> }],
      submit: () => (!files.length ? 'Choose at least one photo.' : run(() => uploadRepairPhotos(t, r.id, files), 'Photos added. Your landlord has been told.')),
    });
  };
  const list = (t.repairs || []).slice().reverse();
  return <>
    {t.status === 'active' && !preview && <Row><Btn kind="primary" icon="Plus" iconPosition="left" onClick={report}>Report a repair</Btn></Row>}
    {!list.length && <Note>Nothing reported yet. If something stops working or gets damaged, report it here so there's a record.</Note>}
    {list.map(r => {
    const open = ['booked', 'approved'].includes(r.status), answered = r.attendance && r.attendance.visit === r.visit.date;
    return (
      <div key={r.id} className="tinv">
        <h3>{repairLabel(r.cat)} <Tag c={REP_TENANT[r.status][1]}>{REP_TENANT[r.status][0]}</Tag></h3>
        <p className="note">{r.problem}</p>
        <RepairPhotos t={t} repId={r.id} landlord={false} />
        {r.reported && ['reported', 'booked', 'approved', 'quoted'].includes(r.status) && !preview && repairPhotos(t, r.id).length < MAX_PHOTOS &&
          <Row><Btn kind="link" icon="Camera" iconPosition="left" onClick={() => addPhotos(r)}>{repairPhotos(t, r.id).length ? 'Add more photos' : 'Add photos'}</Btn></Row>}
        {open ? (
          <>
            <p><b>{when(r.visit)}</b>: {r.trade.name}, {r.trade.company}.</p>
            {r.access === 'keys' ? <Note>They will collect keys, so you don't need to be in.</Note> : null}
            {answered && r.attendance.answer === 'confirmed' ? <Gate tone="ok" title="You confirmed access">Thanks. If anything changes, tell your landlord.</Gate>
              : answered && r.attendance.answer === 'change' ? <Gate tone="wait" title="You asked for another time">“{r.attendance.note}” If your landlord agrees, they will book a new time.</Gate>
              : !preview && <Row>{r.access === 'tenant' && <Btn kind="primary" onClick={() => run(() => api('POST', path(r), { answer: 'confirmed' }), "Thanks. You're confirmed.")}>I can let them in</Btn>}<Btn kind="secondary" onClick={() => changeTime(r)}>Ask for another time</Btn></Row>}
          </>
        ) : r.status === 'completed' ? (
          <KeyVals label="What was done" items={[['Fixed', fD(r.completed)], ['Work done', r.work]]} />
        ) : r.status === 'reported' ? <Note>You reported this {fT(r.reported.t)}{r.urgency === 'urgent' ? ' as urgent' : ''}. Your landlord has been told{r.reported.times ? `; you said ${r.reported.times.charAt(0).toLowerCase() + r.reported.times.slice(1)} suits you` : ''}. You'll be told when a visit is booked.</Note>
          : r.status === 'quoted' ? <Note>The tradesperson found more work is needed. Your landlord is arranging it and you'll be told when the next visit is.</Note>
          : r.reply ? <Gate tone="info" title={`Your landlord replied, ${fT(r.reply.t)}`}>{r.reply.text}</Gate>
          : <Note>Your landlord is arranging the rest of this repair and will be in touch.</Note>}
      </div>
    );
  })}
  </>;
}

// Inventory appointments and reports, as the tenant sees them.
function TenantInventory({ t, preview }) {
  const { run, openDialog } = useApp();
  const path = (i, what) => `/api/tenancies/${t.id}/tenant/inventories/${i.id}/${what}`;
  const changeTime = i => openDialog({
    title: 'Ask for another time', ok: 'Send',
    intro: <p>{invLabel(i.type)} on {fD(i.date)} at {i.time}.</p>,
    fields: [{ name: 'note', label: 'Which days or times would suit you?', required: true }],
    submit: v => run(() => api('POST', path(i, 'attendance'), { answer: 'change', note: v.note }), 'Sent. Your landlord will see your message and may book a new time.'),
  });
  const comment = i => openDialog({
    title: 'Comment on the report', ok: 'Send comments',
    intro: <Note>Say what you disagree with or want recorded, for example damage that was there before you moved in. Your comments are kept with the report.</Note>,
    fields: [{ name: 'text', label: 'Your comments', type: 'textarea', required: true, height: 120 }],
    submit: v => run(() => api('POST', path(i, 'response'), { answer: 'comments', text: v.text }), 'Comments sent to your landlord'),
  });
  return (t.inventories || []).slice().reverse().map(i => (
    <div key={i.id} className="tinv">
      <h3>{invLabel(i.type)} <Tag c={i.status === 'completed' ? 't-ok' : 't-info'}>{i.status === 'completed' ? 'Completed' : 'Booked'}</Tag></h3>
      {i.status === 'booked' ? (
        <>
          <p><b>{fD(i.date)} at {i.time}</b>, carried out by {i.clerk?.name || 'a RentWatch clerk'}{i.clerk?.company ? ', ' + i.clerk.company : ''}, a RentWatch inventory clerk.</p>
          {!i.tenantInvited ? <Note>You haven't been asked to attend, but you can ask your landlord if you'd like to.</Note>
            : i.attendance?.answer === 'confirmed' ? <Gate tone="ok" title="You confirmed you'll be there">Being there lets you point out anything you want recorded.</Gate>
            : i.attendance?.answer === 'change' ? <Gate tone="wait" title="You asked for another time">“{i.attendance.note}” If your landlord agrees, they will cancel this one and book a new time.</Gate>
            : !preview && <><p>You're invited to attend. Being there lets you point out anything you want recorded.</p>
              <Row><Btn kind="primary" onClick={() => run(() => api('POST', path(i, 'attendance'), { answer: 'confirmed' }), "Thanks. You're confirmed.")}>I can attend</Btn><Btn kind="secondary" onClick={() => changeTime(i)}>Ask for another time</Btn></Row></>}
        </>
      ) : (
        <>
          <KeyVals label="Report summary" items={[
            ['Carried out', `${fD(i.completed)}${i.clerk ? ' by ' + i.clerk.name : ''}`],
            ['Condition', i.summary],
            ...(i.type === 'checkout' ? [['Differences from move-in', i.differences]] : i.type === 'midterm' && i.differences ? [['Repairs or issues found', i.differences]] : []),
            ['Meters', [['Electricity', i.meters?.electric], ['Gas', i.meters?.gas], ['Water', i.meters?.water]].filter(m => m[1]).map(m => m.join(' ')).join(' · ') || 'Not recorded'],
            ['Keys', i.keys ?? 'Not recorded'],
            ['Full report', i.reportRef + ((t.documents || []).some(d => d.kind === i.type && d.status === 'current') ? ' (download it above)' : ' (ask your landlord for a copy)')],
          ]} />
          {i.tenantResponse ? (i.tenantResponse.answer === 'agreed'
            ? <Gate tone="ok" title="You agreed with this report">{fT(i.tenantResponse.t)}</Gate>
            : <Gate tone="info" title="You commented on this report">“{i.tenantResponse.text}”</Gate>)
            : !preview && <><p>Please check the summary. If something is wrong or missing, say so now.</p>
              <Row><Btn kind="primary" onClick={() => run(() => api('POST', path(i, 'response'), { answer: 'agreed' }), 'Thanks. Your agreement is recorded.')}>I agree with the report</Btn><Btn kind="secondary" onClick={() => comment(i)}>Add comments</Btn></Row></>}
        </>
      )}
    </div>
  ));
}
