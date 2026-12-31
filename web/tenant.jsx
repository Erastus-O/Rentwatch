// The tenant platform (Founder, 30 Dec 2026): three pages in the navigation.
//   Dashboard: headed by the home; the next payment and what is owed now; the things to do, each with one action (the
//     checks journey and its move-in steps while verification is in progress), with "Can't pay it all?" beside a debt;
//     the tenancy in brief; repairs, help with rent and moving out folded (critique of 30 Dec 2026, F1 to F22).
//   Rent account: paid to date, the statement, receipts, documents, messages and what the landlord can see.
//   Settings: the tenant's own details, password and how their information is used.
// Only what the tenant needs to act is in view; legal notices stay word for word, folded beside the decision.
import { useEffect } from 'react';
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { Tab } from '@nokgridcore/ui/tab';
import { ADVICE, T0, gbp, fDL, fT, bal, ledgerRows, finalStatement, invLabel, repairLabel, windowLabel, REPAIR_CATS, REPAIR_EMERGENCY, PAY_METHODS, PAY_STATUS, payLabel, suggestedPayment, maxPayment, planDue, nextDue, UC_TYPE_LABEL, UC_DECISION_LABEL, END_RULES, addMonths } from '../src/shared/domain.js';
import { tenantFigures, tenantTasks, tenantPage, waitingLine, CHECKS_STAGE, tenancyStatus, documentChecks, dashFigures, howToPay, checkPaymentReport, showHomes, showMarket, moveInStep, MOVE_IN_STEPS, checksSent } from '../src/shared/tenant-platform.js';
import { downloadStatement, api, tPath, newKey } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Panel, Figs, Banner, Log, DataTable, Draft, Gate, Tag, KeyVals, Details, StepProgress } from './ui.jsx';
import { PlanPanel } from './tenancy.jsx';
import { downloadReceipt, viewDocument, DOC_KINDS } from './documents.jsx';
import { TenantDeposit } from './deposit.jsx';
import { TenantDirectDebit } from './tenant-pay.jsx';
import { PhotoPick, RepairPhotos, uploadRepairPhotos, repairPhotos, MAX_PHOTOS } from './repairs.jsx';
import { TenantHomes } from './homes.jsx';
import { TenantMarket } from './tenant-market.jsx';
import { TenantLettings } from './lettings.jsx';
import { TenantVerification, SummaryBody, PrivacyLink, openOwnDocument, StepDocuments } from './verification.jsx';
import { SettingsForm, Security } from './settings.jsx';

const TL = { charge: 'Rent due', receipt: 'Payment received', reversal: 'Correction', opening: 'Opening balance' };
const CHANNELS = [['email', 'Email'], ['text', 'Text message'], ['post', 'Post']];
const FORMATS = [['standard', 'Standard'], ['large print', 'Large print'], ['easy read', 'Easy read'], ['translated', 'Translated']];
const label = (list, k) => (list.find(x => x[0] === k) || [k, k])[1];
const ordinal = n => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
const isEnded = t => t.status === 'returned' || t.status === 'archived';
// A helpline number the tenant can tap to call (F10).
const Tel = ({ n }) => <a className="tel" href={'tel:' + n.replace(/\s/g, '')}>{n}</a>;
const ADVICE_TEL = Object.fromEntries(ADVICE.map(([n, , ph]) => [n, ph]));
const STATEMENT_COLS = [{ label: 'Date' }, { label: 'Item', grow: 1.6 }, { label: 'Amount', num: true }, { label: 'Balance', num: true }];
// Scroll to a section of the page and open it if it is folded.
const reveal = id => setTimeout(() => {
  const el = document.getElementById(id);
  if (!el) return;
  const d = el.matches('details') ? el : el.querySelector('details');
  if (d && !d.open) d.open = true;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}, 60);

// The tenant's pages. Old links still land: #account opens the Rent account, #homes and #applications their pages.
export function TenantApp() {
  return <div className="tp"><TenantPages /></div>;
}
function TenantPages() {
  const { S, ui } = useApp();
  const t = S.tenancy, view = tenantPage(ui.view);
  // The Marketplace: the tenant's own landlord's homes. Old #homes links open it once the tenant has moved in.
  if ((view === 'marketplace' || view === 'homes') && showMarket(t)) return <TenantMarket />;
  if (view === 'homes') return <TenantHomes />;
  if (S.lettings && (view === 'applications' || !t)) return <TenantLettings />;
  if (!t) return <p>Your tenancy is not available.</p>;
  if (view === 'checks' && t.locked) return <><BackToDashboard /><TenantVerification /></>;
  // Opened from a Dashboard task: a way back (F11).
  const back = ui.from === 'dashboard' ? <BackToDashboard /> : null;
  if (view === 'rent-account') return <>{back}{t.locked ? <LockedRentAccount /> : <RentAccount t={t} />}</>;
  if (view === 'settings') return <TenantSettings />;
  return <TenantDashboard />;
}
function BackToDashboard() {
  const { go } = useApp();
  return <p className="back-link"><Btn kind="link" icon="ArrowLeft" iconPosition="left" onClick={() => go('dashboard', { from: null })}>Back to dashboard</Btn></p>;
}

/* ---------------- the tenant's actions (dialogs) ---------------- */
function useTenantActions(t) {
  const { run, openDialog, refresh } = useApp();
  const pay = t.pay || { enabled: false, methods: [] };
  // How to pay comes first when paying in RentWatch is off (F4); no future date, and a warning above the balance (F16).
  const paid = () => openDialog({
    title: "Tell us you've paid", ok: 'Send',
    intro: !pay.enabled ? <p>{howToPay(t)}</p> : null,
    fields: [
      { name: 'amount', label: 'Amount (£)', type: 'number', required: true, attrs: { min: 0.01, step: '0.01' } },
      { name: 'date', label: 'Date you paid', type: 'date', value: T0(), required: true, attrs: { max: T0() } },
      { name: 'ref', label: 'Reference you used', value: t.ref },
    ],
    extra: v => { const w = checkPaymentReport(v, t).warn; return w ? <Note role="status">{w}</Note> : null; },
    submit: v => checkPaymentReport(v, t).error || run(() => api('POST', tPath(t, '/tenant/report-payment'), v), r => r.review ? "Thanks. We'll check it against the money received and pause reminders meanwhile. Your landlord has been told." : "Thanks. We've told your landlord, and they'll reply."),
  });
  // Paying in RentWatch: choose the amount and method, then the provider's checkout (simulated in the demo).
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
  const payRent = () => {
    const suggest = suggestedPayment(t), pd = planDue(t), b = bal(t);
    // Paying part is fine (F2); the landlord's proposed plan is named, so the whole sum isn't the only route.
    const prop = (t.plans || []).filter(p => p.status === 'proposed' && p.by !== 'tenant').slice(-1)[0];
    openDialog({
      title: 'Pay rent', ok: 'Continue to payment',
      intro: <>
        <p>Your payment goes straight to {t.orgName} through a regulated payment provider. There is no fee for you.</p>
        {pd ? <Note>Under your repayment plan: {pd.rent > 0 && <>rent {gbp(pd.rent)} + </>}instalment {gbp(pd.instalment)} = <b>{gbp(pd.total)}</b>, due {fDL(pd.due)}.</Note>
          : b > 0 ? <Note>Our statement shows {gbp(b)} outstanding. <b>You can pay part of this.</b>{prop && <> Your landlord has proposed a plan of {gbp(prop.extra)} a month on top of your rent; you can reply to it in your rent account.</>}</Note>
          : suggest > 0 && <Note>Your next rent of {gbp(t.rent)} is due {fDL(nextDue(t))}.</Note>}
      </>,
      fields: [
        { name: 'amount', label: 'Amount (£)', type: 'number', required: true, value: suggest && !(prop && !pd) ? (suggest / 100).toFixed(2) : '', attrs: { min: 1, step: '0.01', max: (maxPayment(t) / 100).toFixed(2) } },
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
  const dispute = () => openDialog({
    title: 'Something looks wrong', ok: 'Send',
    fields: [{ name: 'text', label: 'What looks wrong?', type: 'textarea', required: true }],
    submit: v => run(() => api('POST', tPath(t, '/tenant/dispute'), v), "Sent. We've told your landlord, and they'll reply."),
  });
  const help = () => openDialog({
    title: 'Ask for help', ok: 'Send',
    intro: <p>Free independent advice: StepChange <Tel n={ADVICE_TEL['StepChange Debt Charity']} />, National Debtline <Tel n={ADVICE_TEL['National Debtline']} />, Citizens Advice <Tel n={ADVICE_TEL['Citizens Advice']} />.</p>,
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
  // The tenant can end their tenancy by giving at least two months' notice. Two steps (F3): choose the date, then a
  // review that says what it means, with a tick before the (destructive) Give notice.
  const giveNotice = () => {
    const min = addMonths(T0(), END_RULES.tenantMonths);
    openDialog({
      title: 'Give notice to end your tenancy', ok: 'Continue', k: 'notice-date',
      intro: <Note>You need to give at least {END_RULES.tenantMonths} months' notice. Rent is due until your tenancy ends. Your landlord is told straight away and will arrange the check-out inventory.</Note>,
      fields: [{ name: 'end', label: 'The date you want your tenancy to end', type: 'date', required: true, value: min, attrs: { min } }],
      submit: v => {
        if (!v.end || v.end < min) return `Choose a date on or after ${fDL(min)}.`;
        setTimeout(() => confirmNotice(v.end), 0);
      },
    });
  };
  const confirmNotice = end => openDialog({
    title: 'Check before you give notice', ok: 'Give notice', danger: true, k: 'notice-review', className: 'dlg-notice',
    intro: <KeyVals label="Your notice" items={[
      ['Your tenancy ends', fDL(end)],
      ['Rent', `Due until ${fDL(end)}`],
      ['Afterwards', "You can't withdraw your notice in RentWatch. If you change your mind, ask your landlord."],
    ]} />,
    fields: [{ name: 'sure', type: 'checkbox', label: `I want to end my tenancy on ${fDL(end)}` }],
    okDisabled: v => !v.sure,
    submit: () => run(() => api('POST', tPath(t, '/tenant/notice'), { end }), 'Notice given. Your landlord has been told.'),
  });
  return { pay, paid, payRent, dispute, help, ucSetup, giveNotice };
}

/* ---------------- Dashboard ---------------- */
function TenantDashboard() {
  const { S, go } = useApp();
  const t = S.tenancy, ended = isEnded(t), locked = !!t.locked;
  const A = useTenantActions(t);
  const report = useReportRepair(t);
  const tasks = tenantTasks(S);
  // Arrived from a "Pay now" link in an email (#pay): open the payment form, or "Tell us you've paid" (which says how to
  // pay) if paying in the app is off.
  useEffect(() => {
    let p = false; try { p = sessionStorage.getItem('rw_pay') === '1'; if (p) sessionStorage.removeItem('rw_pay'); } catch { /* private mode */ }
    if (!p || locked || ended) return;
    setTimeout(A.pay.enabled ? A.payRent : A.paid, 0);
  }, []);
  // Pages opened from a task remember it, for their "Back to dashboard" link (F11).
  const open = (to, anchor) => { if (to !== 'dashboard') go(to, { from: 'dashboard' }); if (anchor) reveal(anchor); };
  const act = k => (k.pay ? (A.pay.enabled ? A.payRent() : A.paid()) : open(k.to, k.anchor));
  const figs = locked ? null : dashFigures(t);
  const owes = !locked && !ended && bal(t) > 0;
  const hasPlan = (t.plans || []).some(p => ['proposed', 'accepted'].includes(p.status));
  const step = moveInStep(S), waiting = waitingLine(S);
  const scheduled = !!(t.ending && t.ending.status === 'scheduled');
  const repairs = t.repairs || [], inProgress = repairs.filter(r => r.status !== 'completed').length;
  const pc = t.postcode && !String(t.address || '').includes(t.postcode) ? t.postcode : '';
  // "Can't pay it all?" sits under the payment task (F1): help, a plan and one helpline, without opening a fold.
  const cantPay = <li key="cant-pay" className="task-help">
    <span className="task-text"><b>Can’t pay it all?</b><small>Free, confidential advice, not connected to your landlord: StepChange <Tel n={ADVICE_TEL['StepChange Debt Charity']} /></small></span>
    <span className="task-acts">
      <Btn kind="tertiary" size="sm" icon="HelpCircle" iconPosition="left" onClick={A.help}>Ask for help</Btn>
      {!hasPlan && <Btn kind="tertiary" size="sm" onClick={() => open('rent-account', 'tplan')}>Suggest a repayment plan</Btn>}
    </span>
  </li>;
  return (
    <>
      {/* The heading is the home, with the landlord below (F14). */}
      <div className="top"><div><h1>{t.address || 'Your home'}</h1><p className="sub">{[pc, t.orgName && `Landlord: ${t.orgName}`].filter(Boolean).join(' · ')}</p></div></div>
      {ended && <Banner tone="info">{t.ret?.d ? `Your tenancy ended on ${fDL(t.ret.d)}.` : 'Your tenancy has ended.'} Your final statement is in your rent account.</Banner>}
      {figs && <div className="tenant-figs"><Figs items={figs.map(f => [f.value, f.label, f.alert])} /></div>}
      <section className="panel" aria-labelledby="tasks-h">
        <div className="panel-head">
          <h2 id="tasks-h">To do</h2>
          {!locked && t.status === 'active' && <Row className="panel-acts">
            {/* Paying ahead when nothing is owed (paying what is owed is a task). */}
            {!ended && !owes && A.pay.enabled && <Btn kind="tertiary" size="sm" icon="CreditCard" iconPosition="left" onClick={A.payRent}>Pay rent</Btn>}
            <Btn kind="tertiary" size="sm" icon="Plus" iconPosition="left" onClick={report}>Report a repair</Btn>
          </Row>}
        </div>
        {step != null && <StepProgress steps={MOVE_IN_STEPS} at={step} label="Moving in" />}
        {tasks.length ? <ul className="tasks">{tasks.flatMap((k, i) => [
          <li key={k.key}>
            <span className="task-text"><b>{k.title}</b>{k.detail && <small>{k.detail}{k.statement && <> · <a className="inline-link" href="#rent-account" onClick={e => { e.preventDefault(); open('rent-account', 'statement'); }}>See statement</a></>}</small>}
              {k.pay && !A.pay.enabled && <small>{howToPay(t)}</small>}
            </span>
            <Btn kind={i === 0 ? 'primary' : 'tertiary'} size="sm" onClick={() => act(k)}>{k.action}</Btn>
          </li>,
          ...(k.pay ? [cantPay] : [])])}</ul>
          : <p>Nothing to do right now.{waiting ? ' ' + waiting : ''}</p>}
        {locked && checksSent(S) && <p className="task-more"><a className="inline-link" href="#checks" onClick={e => { e.preventDefault(); open('checks'); }}>See what you sent</a></p>}
      </section>
      <YourTenancy brief />
      {!locked && (t.status === 'active' || repairs.length > 0) && <div id="repairs"><Panel title={inProgress ? `Repairs (${inProgress} in progress)` : 'Repairs'} collapsible closed={!tasks.some(k => k.anchor === 'repairs')}>
        <TenantRepairs t={t} />
      </Panel></div>}
      {!locked && !ended && <Panel title="Help with rent" collapsible closed>
        <p>Free, confidential and not connected to your landlord:</p>
        <ul className="links">{ADVICE.map(([n, u, ph]) => <li key={n}><a href={u} rel="noopener noreferrer">{n}</a>{ph && <> · <Tel n={ph} /></>}</li>)}</ul>
        <p>If you are in a debt respite scheme such as Breathing Space, tell us and contact will pause.</p>
        <Row><Btn kind="tertiary" icon="HelpCircle" iconPosition="left" onClick={A.help}>Ask for help</Btn></Row>
      </Panel>}
      {/* Ending the tenancy is apart from help (F3); homes to rent only once it is ending (F13). */}
      {!locked && !ended && <div id="moving-out"><Panel title="Moving out" collapsible closed>
        {!scheduled ? <>
          <p>You can end your tenancy by giving your landlord at least {END_RULES.tenantMonths} months' notice.</p>
          <Row><Btn kind="destructive" onClick={A.giveNotice}>Give notice</Btn></Row>
        </> : <p>Your tenancy ends on {fDL(t.ending.end)}.</p>}
        {showHomes(t) && <Row><Btn kind="tertiary" icon="Store" iconPosition="left" onClick={() => go('marketplace', { home: null })}>See your landlord’s homes in the Marketplace</Btn></Row>}
      </Panel></div>}
    </>
  );
}

// The tenancy in brief: address, landlord, rent and due day, dates, deposit. Nothing else.
// brief (the Dashboard): the address and landlord are in the page heading, so they aren't repeated (F14).
function YourTenancy({ status = null, collapsible = false, brief = false } = {}) {
  const { S } = useApp();
  const t = S.tenancy, j = t.locked ? S.verification?.journey : null;
  const ending = t.ending && t.ending.status === 'scheduled' ? t.ending : null;
  const day = t.dueDay || (t.firstDue ? Number(t.firstDue.slice(8, 10)) : 0);
  const dep = t.locked ? j?.deposit : t.verified?.deposit ? { ...t.verified.deposit, status: 'protected' } : null;
  const dp = t.depositProtection;
  const before = t.locked || t.start > T0();
  const deposit = !(t.deposit > 0) ? 'No deposit'
    : dep?.status === 'protected' ? `${gbp(t.deposit)}, protected with ${dep.schemeName} (reference ${dep.schemeRef})`
    : before && !dp?.recorded ? `${gbp(t.deposit)}, due before you move in`
    : dp?.recorded ? `${gbp(t.deposit)}, protected (scheme reference ${dp.ref})${dp.infoGiven ? `. Information given ${fDL(dp.infoGiven)}` : ''}`
    : `${gbp(t.deposit)}, protection not recorded yet`;
  const notRecorded = t.deposit > 0 && !before && dep?.status !== 'protected' && dp && !dp.recorded;
  return (
    <Panel title="Your tenancy" collapsible={collapsible}>
      <KeyVals label="Your tenancy" items={[
        ...(brief ? [] : [['Address', [t.address, t.postcode && !t.address.includes(t.postcode) ? t.postcode : ''].filter(Boolean).join(', ')],
          ['Landlord', t.orgName]]),
        ['Rent', `${gbp(t.rent)} a month${day ? `, due on the ${ordinal(day)}` : ''}`],
        [t.start > T0() ? 'Starts' : 'Started', fDL(t.start)],
        ...(ending ? [['Ends', fDL(ending.end)]] : []),
        ['Deposit', deposit],
        ...(status ? [['Status', status]] : []),
      ]} />
      {ending && <Gate tone="info" title={`Your tenancy ends on ${fDL(ending.end)}`}>{ending.route === 'tenant' ? `You gave notice on ${fDL(ending.notice)}.` : ending.route === 'agreed' ? 'You and your landlord agreed this date.' : "Your landlord has served notice that they need your home back. You don't have to leave before this date, and only a court can make you leave. Free advice: Shelter "}{ending.route !== 'tenant' && ending.route !== 'agreed' && <><Tel n={ADVICE_TEL['Shelter England'] || '0808 800 4444'} />.</>} Rent is due until then.</Gate>}
      {dep?.status === 'protected' && dep.testNote && <Note>{dep.testNote}</Note>}
      {notRecorded && <Note>Your landlord must protect your deposit in a government-approved scheme within 30 days of receiving it, and give you the scheme's details. Ask them if you haven't had these.</Note>}
    </Panel>
  );
}

/* ---------------- Rent account ---------------- */
function RentAccount({ t }) {
  const ctx = useApp();
  const { toast } = ctx;
  const A = useTenantActions(t);
  const b = bal(t), rows = ledgerRows(t), ended = isEnded(t);
  const notices = (t.notices || []).slice().reverse(), unread = notices.filter(n => !n.read).length;
  // Opening the rent account marks notifications as read (they are listed under Messages).
  useEffect(() => { if (unread) api('POST', tPath(t, '/tenant/notices/read')).catch(() => {}); }, [unread]);
  const stRow = e => ({ key: e.id, cls: e.reversed ? 'rev' : '', cells: [fDL(e.d), TL[e.type], e.p < 0 ? '−' + gbp(-e.p) : gbp(e.p), gbp(e.run)] });
  const docs = (t.documents || []).filter(d => d.status === 'current' && DOC_KINDS[d.kind]);
  const planOpen = (t.plans || []).some(p => p.status === 'proposed' && p.by !== 'tenant');
  const hasPlan = (t.plans || []).some(p => ['proposed', 'accepted'].includes(p.status));
  return (
    <>
      <div className="top">
        <div><h1>Rent account</h1><p className="sub">{t.address}</p></div>
        <Btn kind="link" icon="Download" iconPosition="left" onClick={() => downloadStatement(t).catch(e => toast(e.message))}>Download statement (CSV)</Btn>
      </div>
      {ended && <Banner tone="info">Your tenancy has ended. Your access is limited to your final statement.</Banner>}
      {ended && t.ret && <Panel title="Final statement"><Draft label="Final statement" text={finalStatement(t)} toast={toast} /></Panel>}
      <div id="statement"><Panel title="Statement">
        {/* Paid to date lives here, beside the statement it sums (F5). */}
        <KeyVals label="Your rent account" items={[['Paid to date', gbp(tenantFigures(t).paid)], [b < 0 ? 'In credit' : 'Owed now', gbp(Math.abs(b))]]} />
        <DataTable label="Statement" cols={STATEMENT_COLS} rows={[
          ...(!ended ? [{ key: 'sched', cls: 'sched', cells: [fDL(nextDue(t)), 'Scheduled rent, not yet due', gbp(t.rent), ''] }] : []),
          ...rows.slice(0, 12).map(stRow),
        ]} />
        {rows.length > 12 && <Details summary={`Earlier entries (${rows.length - 12})`}><DataTable label="Earlier statement entries" cols={STATEMENT_COLS} rows={rows.slice(12).map(stRow)} /></Details>}
        {!ended && <Row>
          <Btn icon="Check" iconPosition="left" onClick={A.paid}>{A.pay.enabled ? 'I paid another way' : "I've paid"}</Btn>
          <Btn kind="tertiary" onClick={A.dispute}>Something looks wrong</Btn>
        </Row>}
      </Panel></div>
      {((t.receipts || []).length > 0 || (t.payments || []).some(x => x.status !== 'succeeded')) && <Panel title="Receipts">
        {(t.receipts || []).length > 0 && <DataTable label="Your receipts" cols={[{ label: 'Paid', grow: 0.9 }, { label: 'Receipt', grow: 1.1 }, { label: 'Amount', num: true, grow: 0.8 }, { label: 'Paid by', grow: 1.4 }, { label: 'Put towards', grow: 1.6 }, { label: '', grow: 0.9 }]}
          rows={t.receipts.map(r => ({ key: r.id, cells: [fDL(r.paidOn), r.number, gbp(r.amount), r.method, r.toward,
            <Btn kind="secondary" size="xs" icon="Download" iconPosition="left" onClick={() => downloadReceipt(r).catch(e => toast(e.message))} aria-label={`Download receipt ${r.number}`}>Receipt</Btn>] }))} />}
        {(t.payments || []).some(x => x.status !== 'succeeded') && <Details summary="Payments that didn't complete">
          <DataTable label="Unfinished payments" cols={[{ label: 'Date', grow: 1.2 }, { label: 'Amount', num: true }, { label: 'Method' }, { label: 'Status' }]}
            rows={t.payments.filter(x => x.status !== 'succeeded').slice(0, 8).map(x => ({ key: x.id, cells: [fT(x.t), gbp(x.amount), payLabel(x.method), <Tag c={PAY_STATUS[x.status][1]}>{PAY_STATUS[x.status][0]}</Tag>] }))} /></Details>}
      </Panel>}
      <TenantDirectDebit t={t} />
      {!ended && (b > 0 || hasPlan) && <div id="tplan"><Panel title="Repayment plan" intro="Suggest what you can afford alongside your rent." collapsible closed={!planOpen}><PlanPanel t={t} side="tenant" /></Panel></div>}
      <TenantDeposit t={t} />
      <Panel title="Documents">
        {docs.length > 0 ? <DataTable label="Your documents" cols={[{ label: 'Document', grow: 1.8 }, { label: 'File', grow: 1.5 }, { label: 'Updated', grow: 1 }, { label: '', grow: 0.6 }]}
          rows={docs.map(d => ({ key: d.id, cells: [<b>{DOC_KINDS[d.kind]}</b>, d.name, fT(d.t),
            <Btn kind="link" onClick={() => viewDocument(ctx, t, d, { landlord: false }).catch(e => toast(e.message))} aria-label={`View ${DOC_KINDS[d.kind].toLowerCase()}`}>View</Btn>] }))} />
          : <p>Your landlord hasn’t shared any documents yet.</p>}
        {(t.inventories || []).length > 0 && <div id="inventory"><TenantInventory t={t} /></div>}
      </Panel>
      <div id="messages"><Panel title="Messages" collapsible closed={!unread}>
        {notices.length ? <Log items={notices.map(n => <li key={n.id}><time>{fT(n.t)}</time><b>{n.title}</b><br /><span className="note-i">{n.body}</span></li>)} /> : <p>No messages.</p>}
        {(t.audit || []).length > 0 && <Details summary="Account activity"><Log items={t.audit.slice().reverse().map((a, i) => <li key={i}><time>{fT(a.t)}</time>{a.text}</li>)} /></Details>}
      </Panel></div>
      <LandlordSees t={t} A={A} />
    </>
  );
}

// Before the tenancy starts (verification in progress): there is no rent account yet.
function LockedRentAccount() {
  const { S } = useApp();
  const t = S.tenancy;
  return (
    <>
      <div className="top"><div><h1>Rent account</h1><p className="sub">{t.address}</p></div></div>
      <p>Your rent account opens when your tenancy starts. Your statement, receipts and documents will be here.</p>
      <LandlordSees t={t} />
    </>
  );
}

// What the landlord holds about the tenant: the details, the tenancy, Universal Credit access, and after (or during)
// verification, the summary they see and who opened the tenant's documents.
function LandlordSees({ t, A }) {
  const { S } = useApp();
  const v = t.locked ? S.verification : null;
  const rec = t.locked ? (v ? { access: v.access, summary: v.journey?.summary || null } : null) : t.verified;
  const tn = t.tenant || {}, uc = t.uc || {};
  return (
    <Panel title="What your landlord can see about you" collapsible closed={!t.locked}>
      <KeyVals label="Your details" items={[
        ['Name', tn.name || S.user.name],
        ['Email', tn.email || S.user.email],
        ...(!t.locked ? [['Phone', tn.phone || 'Not given'], ['How we contact you', `${label(CHANNELS, tn.channel)}, ${label(FORMATS, tn.format).toLowerCase()} format`]] : []),
        ['Tenancy', `${t.address}, ${gbp(t.rent)} a month from ${fDL(t.start)}`],
        ...(v && CHECKS_STAGE[v.stage] ? [['Your checks', CHECKS_STAGE[v.stage]]] : []),
        ...(!t.locked && !isEnded(t) ? [['Universal Credit', !uc.has ? 'You haven’t said you get it' : uc.shared ? 'Your landlord has access' : 'Your landlord doesn’t have access']] : []),
      ]} />
      {!t.locked && !isEnded(t) && A && <>
        {uc.shared && (uc.requests || []).length > 0 && <Details summary="Universal Credit requests"><DataTable label="Universal Credit requests" cols={[{ label: 'Submitted', grow: 0.9 }, { label: 'Request', grow: 1.6 }, { label: 'DWP reference', grow: 1 }, { label: 'Decision', grow: 1.4 }]}
          rows={uc.requests.slice().sort((a, b) => (a.submitted < b.submitted ? 1 : -1)).map(r => ({ key: r.id, cells: [fDL(r.submitted), UC_TYPE_LABEL[r.type], r.ref || '—', <span className="an-stack"><span>{UC_DECISION_LABEL[r.decision]}{r.decision === 'approved' && r.expected ? `: ${gbp(r.expected)} a month` : ''}</span>{r.decision === 'further' && r.further && <span className="note-i">{r.further}</span>}</span>] }))} /></Details>}
        <Row><Btn onClick={A.ucSetup}>{!uc.has ? 'I get Universal Credit' : uc.shared ? 'Change Universal Credit access' : 'Give my landlord access'}</Btn></Row>
      </>}
      {rec?.summary && <Details summary={rec.summary.tenantTitle}><SummaryBody a={rec.summary} tenant /></Details>}
      {/* Who has opened your documents: Settings, Audit log (Founder, 30 Dec 2026). */}
    </Panel>
  );
}

/* ---------------- Settings ---------------- */
// Settings in tabs (Founder, 30 Dec 2026): Personal details, Audit log (who viewed the tenant's details), Security.
const T_TABS = [['details', 'Personal details'], ['audit', 'Audit log'], ['security', 'Security']];
function TenantSettings() {
  const { S, me, ui, setUI } = useApp();
  const t = S.tenancy, tn = t.tenant || {};
  const i = Math.max(0, T_TABS.findIndex(([k]) => k === ui.tstab));
  // Every time the landlord or RentWatch staff opened the tenant's details, documents or statement (server-side log,
  // merged with the verification access log; Founder, 30 Dec 2026: "Record all views").
  const views = t.views || [];
  const body = i === 1 ? (
    <Panel title="Who has viewed your details">
      {views.length ? <DataTable label="Who has viewed your details" cols={[{ label: 'When', grow: 0.8 }, { label: 'Who', grow: 0.8 }, { label: 'What', grow: 2 }]}
        rows={views.map((a, n) => ({ key: n, cells: [fT(a.at), a.who, a.what] }))} />
        : <p>Nobody has opened your details yet.</p>}
    </Panel>
  ) : i === 2 ? <Security /> : <PersonalDetails t={t} tn={tn} me={me} />;
  return (
    <>
      <div className="top"><div><h1>Settings</h1></div></div>
      <div className="tabs">
        <TabGroup activeIndex={i} onActiveIndexChange={n => setUI({ tstab: T_TABS[n][0] })} role="tablist" aria-label="Settings sections">
          {T_TABS.map(([k, l], n) => <Tab key={k} label={l} role="tab" aria-selected={n === i} />)}
        </TabGroup>
      </div>
      <div role="tabpanel" aria-label={T_TABS[i][1]}>{body}</div>
    </>
  );
}

// Personal details (Founder, 30 Dec 2026): the tenant's details (phone, contact and format editable at any stage; the
// name once the tenancy starts), their tenancy with its status, and their document checks with an upload where the
// checks can still be changed. Uploads go through the checks' own step (StepDocuments) and its server rules.
// The one button a step needs: Upload where something is needed; otherwise a quiet Replace or add (or Upload for an
// optional step); nothing for a finished step with no document (answered another way).
const uploadBtn = c => !c.canUpload ? null : ['Needed', 'Asked for again'].includes(c.status) ? ['secondary', 'Upload'] : c.docCount ? ['tertiary', 'Replace or add'] : c.status === 'Optional' ? ['tertiary', 'Upload'] : null;
const DOC_TAG = { Done: 't-ok', 'Asked for again': 't-warn', Added: 't-info', Needed: 't-warn', Optional: 't-mute' };
function PersonalDetails({ t, tn, me }) {
  const { S } = useApp();
  const contact = [
    { name: 'phone', label: 'Phone (optional)', type: 'tel', value: tn.phone, attrs: { autoComplete: 'tel' } },
    { name: 'channel', label: 'How we contact you', type: 'select', options: CHANNELS, value: tn.channel || 'email' },
    { name: 'format', label: 'Format', type: 'select', options: FORMATS, value: tn.format || 'standard' },
  ];
  return (
    <>
      <Panel title="Your details">
        {t.locked || t.setupWaiting ? <>
          <KeyVals label="Your details" items={[['Name', tn.name || me.name], ['Email', me.email]]} />
          <Note>Your name can be changed once your tenancy starts. Until then, ask your landlord.</Note>
          <SettingsForm key={'c:' + tn.phone + tn.channel + tn.format} done="Details saved" fields={contact}
            save={v => api('PUT', '/api/account/contact', { phone: v.phone, channel: v.channel, format: v.format })} />
        </> : <SettingsForm key={t.rev + ':' + tn.name + tn.phone + tn.channel + tn.format} done="Details saved"
          fields={[
            { name: 'name', label: 'Full name', required: true, value: tn.name || me.name, attrs: { autoComplete: 'name' } },
            { name: 'email', label: 'Email', value: me.email, disabled: true, help: 'You sign in with this email.' },
            ...contact,
          ]}
          save={v => api('PUT', tPath(t, '/tenant/details'), { name: v.name, phone: v.phone, channel: v.channel, format: v.format })} />}
        <p className="note"><PrivacyLink />, including your right to see, correct or delete it.</p>
      </Panel>
      <YourTenancy status={tenancyStatus(S)} collapsible />
      <DocumentChecks />
    </>
  );
}
function DocumentChecks() {
  const ctx = useApp();
  const { S, ui, setUI, go } = ctx;
  const list = documentChecks(S);
  if (!list.length) return null;
  const open = list.find(c => c.kind === ui.docCheck && c.canUpload);
  const full = open && S.verification.checks.find(c => c.kind === open.kind);
  return (
    <Panel title="Your documents" collapsible>
      {/* Collapsible; the status sits beside the name and each uploaded file can be opened (Founder, 30 Dec 2026). */}
      <div className="dc-list">
        {list.map(c => {
          const files = S.verification?.checks?.find(x => x.kind === c.kind)?.documents || [];
          return (
            <div className="dc-item" key={c.kind}>
              <div className="dc-head">
                <span className="dc-name"><b>{c.label}</b><Tag c={DOC_TAG[c.status]}>{c.status}</Tag></span>
                {c.kind === open?.kind ? <Btn kind="tertiary" size="sm" onClick={() => setUI({ docCheck: null })} aria-expanded="true">Close</Btn>
                  : (b => b && <Btn kind={b[0]} size="sm" onClick={() => setUI({ docCheck: c.kind })} aria-label={`${b[1]}: ${c.label}`}>{b[1]}</Btn>)(uploadBtn(c))}
              </div>
              {files.length > 0 && c.kind !== open?.kind && <ul className="dc-files">{files.map(d => (
                <li key={d.id}><span>{d.name}</span><Btn kind="link" onClick={() => openOwnDocument(ctx, d)} aria-label={`View ${d.name}`}>View</Btn></li>))}</ul>}
              {c.kind === open?.kind && full && <StepDocuments c={full} />}
            </div>);
        })}
      </div>
      {S.tenancy.locked && list.some(c => c.status === 'Added') && <Note>Then finish the step in <Btn kind="link" onClick={() => go('checks', { tvStep: list.find(c => c.status === 'Added').kind })}>your checks</Btn>.</Note>}
    </Panel>
  );
}

// Repair visits, as the tenant sees them: what, when and who, and what was done. Never the costs.
const REP_TENANT = { reported: ['Reported, waiting for your landlord', 't-warn'], booked: ['Visit booked', 't-info'], approved: ['Another visit booked', 't-info'], quoted: ['More work being arranged', 't-warn'], completed: ['Fixed', 't-ok'], closed: ['Being arranged by your landlord', 't-mute'] };
// Report a repair: opened from beside To do on the Dashboard, without opening the Repairs fold (F9).
function useReportRepair(t) {
  const { run, openDialog } = useApp();
  let picked = [];
  return () => openDialog({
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
      }, files.length ? `Sent with ${files.length} photo${files.length === 1 ? '' : 's'}. Your landlord has been told.` : 'Sent. Your landlord has been told and you can follow the repair under Repairs.');
    },
  });
}
function TenantRepairs({ t, preview }) {
  const { run, openDialog } = useApp();
  const path = r => `/api/tenancies/${t.id}/tenant/repairs/${r.id}/attendance`;
  const when = v => `${fDL(v.date)}, ${windowLabel(v.window).toLowerCase()}`;
  const changeTime = r => openDialog({
    title: 'Ask for another time', ok: 'Send',
    intro: <p>{repairLabel(r.cat)} on {when(r.visit)}.</p>,
    fields: [{ name: 'note', label: 'Which days or times would suit you?', required: true }],
    submit: v => run(() => api('POST', path(r), { answer: 'change', note: v.note }), 'Sent. Your landlord will see your message and may book a new time.'),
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
    {!list.length && <Note>Nothing reported yet. If something stops working or gets damaged, use Report a repair beside To do, so there's a record.</Note>}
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
              : !preview && <Row>{r.access === 'tenant' && <Btn kind="primary" onClick={() => run(() => api('POST', path(r), { answer: 'confirmed' }), "Thanks. You're confirmed.")}>I can let them in</Btn>}<Btn kind="tertiary" onClick={() => changeTime(r)}>Ask for another time</Btn></Row>}
          </>
        ) : r.status === 'completed' ? (
          <KeyVals label="What was done" items={[['Fixed', fDL(r.completed)], ['Work done', r.work]]} />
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
    intro: <p>{invLabel(i.type)} on {fDL(i.date)} at {i.time}.</p>,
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
          <p><b>{fDL(i.date)} at {i.time}</b>, carried out by {i.clerk?.name || 'a RentWatch clerk'}{i.clerk?.company ? ', ' + i.clerk.company : ''}, a RentWatch inventory clerk.</p>
          {!i.tenantInvited ? <Note>You haven't been asked to attend, but you can ask your landlord if you'd like to.</Note>
            : i.attendance?.answer === 'confirmed' ? <Gate tone="ok" title="You confirmed you'll be there">Being there lets you point out anything you want recorded.</Gate>
            : i.attendance?.answer === 'change' ? <Gate tone="wait" title="You asked for another time">“{i.attendance.note}” If your landlord agrees, they will cancel this one and book a new time.</Gate>
            : !preview && <><p>You're invited to attend. Being there lets you point out anything you want recorded.</p>
              <Row><Btn kind="primary" onClick={() => run(() => api('POST', path(i, 'attendance'), { answer: 'confirmed' }), "Thanks. You're confirmed.")}>I can attend</Btn><Btn kind="secondary" onClick={() => changeTime(i)}>Ask for another time</Btn></Row></>}
        </>
      ) : (
        <>
          <KeyVals label="Report summary" items={[
            ['Carried out', `${fDL(i.completed)}${i.clerk ? ' by ' + i.clerk.name : ''}`],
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
