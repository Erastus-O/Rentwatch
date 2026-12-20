// One tenancy: details, account, recovery, evidence, possession, insurance and activity tabs.
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { Tab } from '@nokgridcore/ui/tab';
import {
  EVID, HOLDS, holdLabel, RECS, T0, addDays, addMonths, gbp, pence, fD, fT, bal, charges, received, nextDue, fresh,
  activeHolds, curPlan, schedule, planProgress, ledgerRows, evStatus, evTag, sendBlocks, supportiveMessage, legalStage,
  nextAction, agreementText, ucWorksheet, UC_DECISION_LABEL, UC_TYPE_LABEL, DISPUTE_HOLDS, journey, JOURNEY, chargeStatuses, CHARGE_STATUS, kindLabel, currentInventory, evBad, payLabel, PAY_STATUS,
} from '../src/shared/domain.js';
import { downloadStatement, api, tPath, newKey } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Panel, Figs, Tag, Gate, Banner, Log, DataTable, Details, Draft, KeyVals } from './ui.jsx';
import { inviteDialog, evidenceDialog } from './owner.jsx';
import { Possession } from './possession.jsx';
import { TenantHome } from './tenant.jsx';
import { DocumentBlock, downloadReceipt } from './documents.jsx';
import { InsuranceTab, InsuranceBanner } from './insurance.jsx';
import { RecoveryJourney, resolveDialog } from './journey.jsx';

const TABS = [['details', 'Details'], ['account', 'Account'], ['recovery', 'Recovery'], ['evidence', 'Evidence'], ['possession', 'Possession'], ['insurance', 'Insurance'], ['activity', 'Activity']];

export function Tenancy() {
  const ctx = useApp();
  const { S, ui, setUI, go, me, blocked, act, toast } = ctx;
  const t = S.tenancies.find(x => x.id === ui.tid);
  if (!t) { setTimeout(() => go('portfolio')); return null; }
  if (t.status === 'draft') { setTimeout(() => setUI({ view: 'setup' })); return null; }
  const togglePreview = () => { setUI({ preview: !ui.preview }); scrollTo(0, 0); };
  if (ui.preview) {
    const pv = { ...t, holdActive: activeHolds(t).length > 0, audit: (t.audit || []).filter(a => a.vis === 'shared') };
    return <>
      <Banner tone="info">Tenant preview: this is roughly what {t.tenant.name} sees. Internal notes, hold reasons and legal drafts are hidden. <Btn kind="link" onClick={togglePreview}>Back to landlord view</Btn></Banner>
      <TenantHome t={pv} preview />
    </>;
  }
  const tab = ui.tab || 'details', b = bal(t), tabIndex = TABS.findIndex(([k]) => k === tab);
  const prop = (S.properties || []).find(p => p.id === t.propertyId);
  const iv = t.inviteStatus || { state: 'none' };
  const invLabel = { joined: 'has joined', invited: 'invited', expired: 'invite expired', none: 'not invited' }[iv.state];
  const invite = () => act(async () => { const r = await api('POST', tPath(t, '/invites')); inviteDialog(ctx, r.demo?.code, r.expires); });
  const Body = { details: TenancyDetails, account: Account, recovery: Recovery, evidence: EvidenceTab, possession: Possession, insurance: InsuranceTab, activity: Activity }[tab];
  return (
    <>
      <div className="top">
        <div>
          <Btn kind="link" icon="ArrowLeft" iconPosition="left" onClick={() => go(ui.back || 'portfolio')}>Back</Btn>
          <h1>{t.address}</h1>
          <p className="sub">{t.tenant.name} · {gbp(t.rent)} a month, due day {t.dueDay} · ref {t.ref} · {t.status} · tenant {invLabel}</p>
        </div>
        <Row className="tight">
          <Btn icon="Eye" iconPosition="left" onClick={togglePreview}>Tenant preview</Btn>
          <Btn kind="link" icon="Download" iconPosition="left" onClick={() => downloadStatement(t).catch(e => toast(e.message))}>Export statement (CSV)</Btn>
          {iv.state !== 'joined' && t.status === 'active' && <Btn kind="tertiary" icon="UserPlus" iconPosition="left" onClick={invite} disabled={!me.verified || blocked}>{iv.state === 'none' ? 'Invite tenant' : 'Reissue invite'}</Btn>}
        </Row>
      </div>
      {activeHolds(t).length > 0 && <Banner title="Hold active">All tenant contact and legal progress is paused: {activeHolds(t).map(x => holdLabel(x.type).toLowerCase()).join('; ')}. <Btn kind="link" onClick={() => setUI({ tab: 'recovery' })}>Review hold</Btn></Banner>}
      <InsuranceBanner t={t} />
      <Figs items={[
        [b < 0 ? gbp(-b) : gbp(b), b < 0 ? 'Credit' : 'Balance owed', b > 0],
        [(Math.max(0, b) / t.rent).toFixed(1), 'Months of rent'],
        [journey(t).stage ? JOURNEY[journey(t).index][1] : 'Up to date', 'Recovery'],
        [legalStage(t), 'Possession'],
      ]} />
      <div className="tabs">
        <TabGroup activeIndex={tabIndex} onActiveIndexChange={i => setUI({ tab: TABS[i][0] })} role="tablist" aria-label="Tenancy sections">
          {TABS.map(([k, l], i) => <Tab key={k} label={l} role="tab" aria-selected={i === tabIndex} />)}
        </TabGroup>
      </div>
      <div role="tabpanel" aria-label={TABS[tabIndex]?.[1]}><Body t={t} /></div>
    </>
  );
}

/* ---------- details: everything about this tenancy in one place ---------- */
const SHORT = { last: 'last day of shorter months', next: '1st of the following month' };
function TenancyDetails({ t }) {
  const { S, setUI } = useApp();
  const p = (S.properties || []).find(x => x.id === t.propertyId);
  const b = bal(t), iv = t.inviteStatus || { state: 'none' };
  const ci = currentInventory(t, 'checkin'), co = currentInventory(t, 'checkout');
  const invText = i => !i ? 'Not booked' : i.status === 'booked' ? `Booked for ${fD(i.date)} at ${i.time}` : `Completed ${fD(i.completed)}${i.tenantResponse ? (i.tenantResponse.answer === 'agreed' ? ', tenant agreed' : ', tenant commented') : ', awaiting tenant'}`;
  const paid = (t.payments || []).filter(x => x.status === 'succeeded');
  const bad = evBad(t);
  return (
    <>
      <div className="grid2 details-grid">
        <Panel title="Home">
          <KeyVals label="Home" items={[
            ['Property', p ? (p.name ? `${p.name}, ${p.address}` : p.address) : 'Not linked'],
            ['Flat or room', t.unit || 'Whole house'],
            ['Full address', `${t.address}, ${t.postcode}`],
            ['Type of property', p ? kindLabel(p.kind) : '—'],
            ['Local council', t.authority || 'Not set'],
            ['Licensing', t.licensing === 'none' ? 'None' : t.licensing],
          ]} />
        </Panel>
        <Panel title="Tenant">
          <KeyVals label="Tenant" items={[
            ['Name', t.tenant.name],
            ['Email', t.tenant.email || 'Not given'],
            ['Phone', t.tenant.phone || 'Not given'],
            ['Contact by', t.tenant.channel === 'text' ? 'Text message' : t.tenant.channel === 'post' ? 'Post' : 'Email'],
            ['Format', t.tenant.format || 'standard'],
            ['Contact restrictions', t.tenant.safe || 'None recorded'],
            ['RentWatch account', { joined: 'Joined', invited: 'Invited', expired: 'Invitation expired', none: 'Not invited' }[iv.state]],
          ]} />
        </Panel>
        <Panel title="Agreement">
          <KeyVals label="Agreement" items={[
            ['Start date', fD(t.start)],
            ['Monthly rent', gbp(t.rent)],
            ['Rent due', `Day ${t.dueDay} of each month${t.dueDay > 28 ? ` (${SHORT[t.shortMonth]})` : ''}`],
            ['First rent due', fD(t.firstDue)],
            ['Next rent due', fD(nextDue(t))],
            ['Payment reference', t.ref],
            ['Deposit', t.deposit ? gbp(t.deposit) : 'None'],
            ['Opening arrears', t.opening ? `${gbp(t.opening.amt)} (${t.opening.prov})` : 'None'],
          ]} />
        </Panel>
        <Panel title="Money">
          <KeyVals label="Money" items={[
            [b < 0 ? 'Credit' : 'Balance owed', <span className={b > 0 ? 'owed' : ''}>{gbp(Math.abs(b))}</span>],
            ['Months of rent owed', (Math.max(0, b) / t.rent).toFixed(1)],
            ['Received to date', gbp(received(t))],
            ['Recovery stage', RECS[t.rec.state] || t.rec.state],
            ['Paid in RentWatch', paid.length ? `${paid.length} payment${paid.length > 1 ? 's' : ''}, last ${fT(paid[0].t)}` : 'None yet'],
            ['Universal Credit', t.uc?.relevant ? 'Relevant' + (t.uc.decision && t.uc.decision !== 'none' ? `, direct payment ${t.uc.decision}` : '') : 'Not relevant'],
          ]} />
          <Btn kind="link" onClick={() => setUI({ tab: 'account' })}>Open the rent account</Btn>
        </Panel>
        <Panel title="Compliance and inventory">
          <KeyVals label="Compliance and inventory" items={[
            ['Evidence', bad.length ? `${bad.length} item${bad.length > 1 ? 's' : ''} overdue or missing` : 'All current'],
            ['Check-in inventory', invText(ci)],
            ['Check-out inventory', invText(co)],
            ['Legal reviewer', t.legal.reviewer ? `${t.legal.reviewer.name}, ${t.legal.reviewer.role}` : 'None assigned'],
            ['Possession', legalStage(t)],
          ]} />
          <Btn kind="link" onClick={() => setUI({ tab: 'evidence' })}>Open evidence</Btn>
        </Panel>
        <Panel title="Payments in RentWatch">
          <DataTable label="Payments in RentWatch" empty="No online payments yet."
            cols={[{ label: 'Date', grow: 1.2 }, { label: 'Amount', num: true }, { label: 'Method' }, { label: 'Status' }]}
            rows={(t.payments || []).slice(0, 8).map(x => ({ key: x.id, cells: [fT(x.t), gbp(x.amount), payLabel(x.method), <Tag c={PAY_STATUS[x.status][1]}>{PAY_STATUS[x.status][0]}</Tag>] }))} />
        </Panel>
      </div>
    </>
  );
}

/* ---------- account ---------- */
const LBL = { charge: 'Rent charge', receipt: 'Receipt', reversal: 'Correction', opening: 'Opening arrears' };
const signed = p => (p < 0 ? '−' + gbp(-p) : gbp(p));

function Account({ t }) {
  const { run, openDialog, toast, go } = useApp();
  // Payments made in RentWatch, as the wallet sees them, keyed by the account entry they created.
  const paid = t.wallet || [];
  const ch = charges(t).reduce((a, e) => a + e.p, 0), rc = received(t), b = bal(t), cs = chargeStatuses(t, paid);
  // One row per rent charge (and opening arrears, and corrections to them). Payments are shown inside each charge.
  const rows = ledgerRows(t).filter(e => e.type !== 'receipt' && !(e.type === 'reversal' && t.entries.find(x => x.id === e.rev)?.type === 'receipt'));
  const rcpt = Object.fromEntries((t.receipts || []).filter(r => r.entryId).map(r => [r.entryId, r]));
  const PSTATE = { available: ['Available', 't-ok'], pending: ['Clearing', 't-info'], disputed: ['Disputed', 't-red'], reversed: ['Dispute lost', 't-mute'], failed: ['Failed', 't-red'] };
  const pnote = p => p.state === 'pending' ? `Available in your wallet ${fD(p.availableOn)}` : p.state === 'disputed' ? "Bank deciding" : p.state === 'reversed' ? 'Returned to the tenant' : p.dispute?.status === 'won' ? 'Dispute won' : 'In your wallet';
  const reverse = e => openDialog({
    title: 'Correct this entry', k: e.id, ok: 'Add correction',
    intro: <><p>{fD(e.d)} · {gbp(Math.abs(e.p))} · {e.src}</p><p>A linked correction reverses it. The original stays visible.</p></>,
    fields: [{ name: 'reason', label: 'Reason', required: true }],
    submit: v => run(() => api('POST', tPath(t, `/entries/${e.id}/reverse`), v), 'Correction added'),
  });
  const reversedIds = new Set(t.entries.filter(x => x.rev).map(x => x.rev));
  const canCorrect = e => (['charge', 'opening'].includes(e.type) || /^DWP /.test(e.src || '')) && !reversedIds.has(e.id);
  const month = per => new Date(per + '-01T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const statusText = st => {
    if (!st) return '';
    const last = st.from[st.from.length - 1], nums = st.from.map(f => rcpt[f.entry.id]?.number).filter(Boolean);
    if (st.key === 'confirmed') return `Paid ${fD(last.entry.d)}${nums.length ? ' · ' + nums.join(', ') : ''}`;
    if (st.key === 'clearing') { const w = st.from.find(f => f.pay?.state === 'pending').pay; return `Paid ${fD(last.entry.d)} · available ${fD(w.availableOn)}`; }
    if (st.key === 'partial') return `${gbp(st.paid)} paid · ${gbp(st.due)} short`;
    if (st.key === 'declined') return st.failed.length ? `Payment of ${gbp(st.failed[0].amount)} on ${fD(st.failed[0].paidOn)} didn't go through · ${gbp(st.due)} short` : `Nothing received · ${gbp(st.due)} short`;
    return 'Due today';
  };
  const statusCell = st => !st ? '' : <span className="an-stack">{st.key && <Tag c={CHARGE_STATUS[st.key][1]}>{CHARGE_STATUS[st.key][0]}</Tag>}<span className="note-i">{statusText(st)}</span></span>;

  // A payment that went towards a charge: where it came from, its references and its receipt.
  const payment = (f, i) => {
    const e = f.entry, w = f.pay, r = rcpt[e.id], dwp = /^DWP /.test(e.src || '');
    const items = [
      ['Paid', fD(e.d)],
      ['Amount', gbp(-e.p) + (f.amount !== -e.p ? ` (${gbp(f.amount)} put towards this rent)` : '')],
      ['Paid by', w ? payLabel(w.method) : dwp ? 'Universal Credit, paid by the DWP' : e.src || '—'],
      ['Reference', e.ref || '—'],
      w && ['Payment ID', <code>{w.id}</code>],
      w && ['Fee', w.fee ? gbp(w.fee) : 'None'],
      w && ['You receive', gbp(w.net)],
      w && ['Wallet', <span className="an-stack"><Tag c={PSTATE[w.state][1]}>{PSTATE[w.state][0]}</Tag><span className="note-i">{pnote(w)}</span></span>],
      w?.dispute && ['Card dispute', `${w.dispute.status === 'open' ? 'Open' : w.dispute.status === 'won' ? 'Won' : 'Lost'} · opened ${fD(w.dispute.opened)}${w.dispute.reason ? ' · ' + w.dispute.reason : ''}`],
      r ? ['Receipt', <span className="an-stack"><b>{r.number}</b><span className="note-i">Put towards: {r.toward}</span></span>]
        : ['Receipt', <span className="note-i">None: recorded at setup, before RentWatch issued receipts</span>],
    ].filter(Boolean);
    return <div key={e.id} className="pay-block">
      <h4>Payment {i + 1}</h4>
      <KeyVals label={`Payment ${i + 1}`} items={items} />
      {(r || (dwp && canCorrect(e))) && <Row>
        {r && <Btn icon="Download" iconPosition="left" onClick={() => downloadReceipt(r).catch(err => toast(err.message))} aria-label={`Download receipt ${r.number}`}>Download receipt {r.number}</Btn>}
        {dwp && canCorrect(e) && <Btn kind="tertiary" onClick={() => reverse(e)}>Correct this DWP payment</Btn>}
      </Row>}
    </div>;
  };

  // Everything about one rent charge: its status, the payments that went towards it with their receipts, and references.
  const view = e => {
    const st = cs[e.id], orig = e.rev && t.entries.find(x => x.id === e.rev), corr = t.entries.find(x => x.rev === e.id);
    const items = [
      ['Entry', LBL[e.type] + (e.reversed ? ' (reversed)' : '')],
      [e.type === 'charge' ? 'Due' : 'Date', fD(e.d)],
      e.period && ['Rent period', month(e.period)],
      ['Amount', signed(e.p)],
      st && ['Paid towards it', gbp(st.paid)],
      st && st.due > 0 && ['Short', gbp(st.due)],
      st && ['Status', statusCell(st)],
      ['Source', e.src || '—'],
      e.ref && ['Reference', e.ref],
      orig && ['Reverses', `${LBL[orig.type]} of ${fD(orig.d)} (${signed(orig.p)})`],
      corr && ['Corrected by', `Correction of ${fD(corr.d)}${corr.note ? ': ' + corr.note : ''}`],
      e.note && ['Note', e.note],
    ].filter(Boolean);
    openDialog({
      title: `${LBL[e.type]} · ${e.period ? month(e.period) : fD(e.d)}`, k: 'view' + e.id, ok: 'Done', cancel: false, submit: () => {},
      intro: <>
        <KeyVals label="Charge details" items={items} />
        {st && <>
          <h3>Payments and receipts</h3>
          {st.from.length ? st.from.map(payment) : <p className="note-i">No payment has gone towards this yet.</p>}
          {st.failed.map(p => <Note key={p.id}>A payment of {gbp(p.amount)} by {payLabel(p.method).toLowerCase()} on {fD(p.paidOn)} didn't go through{p.failure ? ': ' + p.failure : ''}. Payment ID <code>{p.id}</code>. Nothing was taken.</Note>)}
        </>}
      </>,
    });
  };
  const live = t.status === 'active';
  return (
    <Panel title="Account">
      <Figs items={[[gbp(ch), 'Contractual rent charged'], [gbp(rc), 'Received'], [gbp(Math.max(0, -b)), 'Credits'], [gbp(Math.max(0, b)), 'Balance', b > 0]]} />
      <p>Payments are added automatically when the tenant pays in RentWatch, and Universal Credit paid by the DWP is recorded on the Recovery tab. Open View on a rent charge to see the payments and receipts that went towards it. Next action: <b>{nextAction(t)}</b></p>
      <DataTable label="Rent account"
        cols={[{ label: 'Due', grow: 0.8 }, { label: 'Entry' }, { label: 'Source and reference', grow: 1.6 }, { label: 'Amount', num: true, grow: 0.7 }, { label: 'Paid', num: true, grow: 0.7 }, { label: 'Status', grow: 1.5 }, { label: 'Actions', grow: 0.5 }]}
        rows={[
          ...(live ? [{ key: 'sched', cls: 'sched', cells: [fD(nextDue(t)), 'Scheduled rent (not yet charged)', 'From agreement', gbp(t.rent), '', 'Not yet due', ''] }] : []),
          ...rows.map(e => ({
            key: e.id, cls: e.reversed ? 'rev' : '',
            cells: [
              fD(e.d), LBL[e.type] + (e.reversed ? ' (reversed)' : ''),
              <span className="cell2">{e.src}{e.ref ? ' · ' + e.ref : ''}{e.rev ? ' · reverses entry of ' + fD(t.entries.find(x => x.id === e.rev)?.d) : ''}{e.note && <small>{e.note}</small>}</span>,
              signed(e.p), cs[e.id] ? gbp(cs[e.id].paid) : '',
              statusCell(cs[e.id]),
              <Btn kind="link" onClick={() => view(e)} aria-label={`View ${LBL[e.type].toLowerCase()} of ${fD(e.d)}`}>View</Btn>,
            ],
          })),
        ]} />
      {paid.length > 0 && <>
        <h3>Paid in RentWatch</h3>
        <DataTable label="Paid in RentWatch" cols={[{ label: 'Paid', grow: 0.9 }, { label: 'Method', grow: 0.9 }, { label: 'Amount', num: true, grow: 0.8 }, { label: 'Fee', num: true, grow: 0.6 }, { label: 'You receive', num: true, grow: 0.9 }, { label: 'Wallet', grow: 1.4 }]}
          rows={paid.map(p => ({ key: p.id, onOpen: () => go('payments'), label: `${gbp(p.amount)} paid ${fD(p.paidOn)}. Open Payments.`,
            cells: [fD(p.paidOn), payLabel(p.method), gbp(p.amount), p.fee ? '−' + gbp(p.fee) : '—', p.state === 'failed' ? '—' : gbp(p.net),
              <span className="an-stack"><Tag c={PSTATE[p.state][1]}>{PSTATE[p.state][0]}</Tag><span className="note-i">{pnote(p)}</span></span>] }))} />
        <Note>Confirmed by the payment provider and added to the account automatically. <Btn kind="link" onClick={() => go('payments')}>Open Payments</Btn></Note>
      </>}
      <Note>Status of each rent charge: <b>Confirmed</b> paid in full and the money has settled · <b>Clearing</b> paid in full, but the payment is still clearing · <b>Part-payment</b> less than the full rent was paid, so the rest is a shortfall · <b>Declined</b> nothing was received, because a payment didn't go through or none was made, so all of it is a shortfall. Payments count against the oldest rent first. A shortfall alerts you and sends the tenant a notice straight away.</Note>
      <Note>One charge per rental period, created from the agreement. If a DWP payment is wrong, correct it from View on the rent it went towards: the correction is added as a linked entry and the original stays visible. Payments made in RentWatch can only be reversed by the payment provider. Plan instalments are never added to the debt.</Note>
    </Panel>
  );
}

/* ---------- recovery ---------- */
function Recovery({ t }) {
  const ctx = useApp();
  const { act, run, openDialog, me, toast } = ctx;
  const b = bal(t), holds = activeHolds(t), block = sendBlocks(t), sent = t.rec.msgs.some(m => m.status === 'sent' || m.status === 'queued');
  const openHold = () => openDialog({
    title: 'Open a hold', ok: 'Open hold',
    fields: [{ name: 'type', label: 'Reason', type: 'select', options: HOLDS, value: 'dispute' }, { name: 'reason', label: 'Details', type: 'textarea', required: true }],
    submit: v => run(() => api('POST', tPath(t, '/holds'), v), 'Hold opened. Queued contact cancelled.'),
  });
  const clearHold = x => openDialog({
    title: 'Clear this hold', ok: 'Clear hold', k: x.id,
    intro: <p>{holdLabel(x.type)}: {x.reason}</p>,
    fields: [{ name: 'reason', label: 'Reason for clearing', required: true }, { name: 'evidence', label: 'Evidence reference', required: true }, { name: 'reviewer', label: 'Authorised reviewer', value: me.name, required: true }],
    submit: v => run(() => api('POST', tPath(t, `/holds/${x.id}/clear`), v), 'Hold cleared'),
  });
  const allowRepeat = () => openDialog({
    title: 'Allow one more message',
    fields: [{ name: 'reason', label: 'Why another message is appropriate', required: true }],
    submit: v => run(() => api('POST', tPath(t, '/messages/allow-repeat'), v)),
  });
  const status = s => act(() => api('POST', tPath(t, '/messages/status'), { status: s }));
  return (
    <>
      <RecoveryJourney t={t} />
      <Panel collapsible title="Holds" intro="A dispute, a reported payment, unsafe contact or debt protection opens a hold. It cancels anything queued and pauses legal steps. Only an authorised review with a reason and evidence clears it. It never restarts on a timer.">
        <Log empty="No holds." items={t.holds.slice().reverse().map(x => (
          <li key={x.id}><b>{holdLabel(x.type)}</b> · opened {fT(x.opened)} by {x.by}<br />{x.reason}
            {x.cleared ? <><br /><span className="ok">Cleared {fT(x.cleared.t)} by {x.cleared.by}: {x.cleared.reason} (evidence: {x.cleared.ev})</span></>
              : DISPUTE_HOLDS.includes(x.type) ? <> <Btn kind="link" onClick={() => resolveDialog(ctx, t, x)}>Review</Btn></> : <> <Btn kind="link" onClick={() => clearHold(x)}>Review and clear</Btn></>}
          </li>
        ))} />
        <Row><Btn icon="Pause" iconPosition="left" onClick={openHold}>Open a hold</Btn></Row>
      </Panel>
      <Panel collapsible title="Messages to the tenant" intro="Everything RentWatch has sent to the tenant about their account, newest first. The tenant sees the same messages in their notifications.">
        <Log empty="Nothing sent yet." items={(t.notices || []).slice().reverse().map(n => <li key={n.id}><time>{fT(n.t)}</time><b>{n.title}</b>{!n.read && <> <Tag c="t-info">Not read yet</Tag></>}<br /><span className="note-i">{n.body}</span></li>)} />
        {t.rec.msgs.length > 0 && <><h3>Earlier messages</h3><Log items={t.rec.msgs.map((m, i) => <li key={i}><time>{fT(m.t)}</time>Supportive message {m.status}</li>)} /></>}
      </Panel>
      <div id="plan-panel" />
      <Panel collapsible title="Payment plan" intro="Current rent continues, plus a fixed monthly extra off the arrears. Either side can propose. A counteroffer replaces the older version, and only the other party can accept the current one. No interest and no new debt.">
        <PlanPanel t={t} side="owner" />
      </Panel>
      <div id="uc-panel" />
      <Panel collapsible title="Universal Credit" intro="If the tenant can't pay, Universal Credit can cover the rent: the DWP pays housing costs, or a deduction for arrears, straight to you."><UCPanel t={t} /></Panel>
    </>
  );
}

function PlanPreview({ t, base, extra, first }) {
  const s = schedule(base, extra, first);
  if (!s.length) return null;
  const last = s[s.length - 1], full = s.filter(i => i.amt === extra).length, odd = last && last.amt !== extra;
  return <p>Baseline {gbp(base)}: <b>{full} × {gbp(extra)}</b>{odd && <> and <b>one {gbp(last.amt)}</b></>}. Monthly commitment <b>{gbp(t.rent + extra)}</b>{odd && `, then ${gbp(t.rent + last.amt)} in the final month`}, then {gbp(t.rent)}. Completes <b>{fD(last?.d)}</b> if ongoing rent is paid.</p>;
}

export function PlanPanel({ t, side, readOnly = false }) {
  const { act, run, openDialog, toast } = useApp();
  const p = curPlan(t), b = bal(t);
  const propose = () => {
    const base = Math.max(0, b);
    openDialog({
      title: side === 'tenant' ? 'Suggest a repayment plan' : 'Propose a repayment plan', ok: 'Send proposal',
      intro: <p>Arrears today: <b>{gbp(base)}</b>. Ongoing rent of {gbp(t.rent)} continues.</p>,
      fields: [
        { name: 'extra', label: 'Monthly extra towards arrears (£)', type: 'number', required: true, attrs: { min: 1, step: '1' } },
        { name: 'first', label: 'First instalment', type: 'date', value: addDays(T0(), 14), required: true },
        { name: 'review', label: 'Review date', type: 'date', value: addMonths(T0(), 3), required: true },
      ],
      extra: v => { const x = pence(v.extra); return <div className="note" aria-live="polite">{x > 0 && <PlanPreview t={t} base={base} extra={x} first={v.first || T0()} />}</div>; },
      submit: v => run(() => api('POST', tPath(t, '/plans'), { ...v, expectedVersion: p ? p.v : null }), 'Proposal sent'),
    });
  };
  const out = [];
  if (p) {
    const other = p.by !== side;
    out.push(<Gate key="g" tone={['accepted', 'completed'].includes(p.status) ? 'ok' : 'wait'}>Version {p.v}, proposed by the {p.by === 'owner' ? 'landlord' : 'tenant'}: <b>{gbp(p.extra)} a month extra</b> from {fD(p.first)}, review {fD(p.review)}. Status: <b>{p.status}</b>.</Gate>);
    if (p.status === 'proposed') {
      out.push(<PlanPreview key="pv" t={t} base={Math.max(0, b)} extra={p.extra} first={p.first} />);
      if (!readOnly) out.push(
        <Row key="r">
          {other ? <Btn kind="primary" onClick={() => act(() => api('POST', tPath(t, `/plans/${p.v}/accept`)), 'Agreement made')}>Accept version {p.v}</Btn> : <span className="note">Waiting for the other party.</span>}
          <Btn onClick={propose}>{other ? 'Counteroffer' : 'Change my proposal'}</Btn>
          {!other && <Btn kind="tertiary" onClick={() => act(() => api('POST', tPath(t, `/plans/${p.v}/withdraw`)), 'Proposal withdrawn')}>Withdraw</Btn>}
        </Row>);
    }
    if (p.status === 'accepted') {
      const g = planProgress(t, p);
      out.push(<p key="ac">Agreed {fD(p.acceptedAt)} on a baseline of {gbp(p.baseline)}. Paid towards the plan: <b>{gbp(g.toPlan)}</b>. Remaining: <b>{gbp(g.remaining)}</b>. Expected by today: {gbp(g.expected)}.{g.newUnpaid > 0 && <> <span className="bad">New unpaid rent since agreement: {gbp(g.newUnpaid)}. Review the schedule.</span></>}</p>);
      if (g.behind) {
        out.push(<Gate key="bh">An instalment is behind. Open a review and offer revised terms.</Gate>);
        if (side === 'owner' && !readOnly && t.rec.state !== 'review') out.push(<Row key="rv"><Btn kind="primary" onClick={() => act(() => api('POST', tPath(t, '/plans/review')))}>Open review</Btn></Row>);
      }
      out.push(<Details key="at" summary="Agreement text (both parties get a copy)"><Draft label="Agreement text" text={agreementText(t, p)} toast={toast} /></Details>);
    }
    if (p.status === 'completed') out.push(<p key="c" className="ok">Plan completed. Arrears cleared.</p>);
  }
  if (!readOnly && (!p || p.status === 'completed' || (p.status === 'accepted' && t.rec.state === 'review')) && b > 0 && t.status === 'active') {
    out.push(<Row key="np"><Btn kind="primary" onClick={propose}>{p ? 'Propose revised terms' : 'Propose a plan'}</Btn></Row>);
  }
  if (!p && b <= 0) out.push(<Note key="nn">No arrears, so no plan is needed.</Note>);
  const old = t.plans.filter(x => x !== p);
  if (old.length) out.push(
    <Details key="old" summary={`Earlier versions (${old.length})`}>
      <Log items={old.map(x => <li key={x.v}>v{x.v} by {x.by === 'owner' ? 'landlord' : 'tenant'}: {gbp(x.extra)} a month from {fD(x.first)} · {x.status}</li>)} />
    </Details>);
  return <>{out}</>;
}

function UCPanel({ t }) {
  const { act, run, openDialog, toast } = useApp();
  const u = t.uc || {}, b = bal(t), two = b >= t.rent * 2;
  const dwp = -t.entries.filter(e => e.type === 'receipt' && /DWP/i.test(e.src)).reduce((a, e) => a + e.p, 0);
  const set = relevant => act(() => api('PUT', tPath(t, '/uc'), { relevant }));
  // Universal Credit is paid by the DWP straight to the landlord's bank, so it's the one payment recorded by hand.
  const dwpRows = ledgerRows(t).filter(e => e.type === 'receipt' && /^DWP /.test(e.src || ''));
  const dwpPayment = () => { const key = newKey(); openDialog({
    title: 'Record a DWP payment', ok: 'Record payment', k: key,
    intro: <Note>Universal Credit is paid by the DWP straight to your bank, not through RentWatch. Record each payment from the DWP's remittance so it counts on {t.tenant.name}'s account.</Note>,
    fields: [
      { name: 'kind', label: 'Type', type: 'select', value: u.type === 'deduction' ? 'deduction' : 'managed', options: [['managed', 'Managed payment (housing costs)'], ['deduction', 'Deduction for arrears']] },
      { name: 'amount', label: 'Amount (£)', type: 'number', required: true, value: u.expected ? String(u.expected / 100) : '', attrs: { min: 0.01, step: '0.01' } },
      { name: 'date', label: 'Date it arrived', type: 'date', required: true, value: T0() },
      { name: 'ref', label: 'DWP payment reference', required: true, help: 'From the DWP remittance advice.' },
    ],
    submit: v => run(() => api('POST', tPath(t, '/uc/payments'), v, { 'Idempotency-Key': key }), 'DWP payment recorded'),
  }); };
  if (!u.relevant) return <><p>Not marked as relevant. If the tenant claims Universal Credit, DWP can pay housing costs to you (managed payment) and deduct for existing arrears.</p><Row><Btn onClick={() => set(true)}>Mark Universal Credit as relevant</Btn></Row></>;
  // Every request to the DWP and its decision, newest first.
  const reqs = (u.requests || (u.submitted ? [{ id: 'legacy', type: u.type, submitted: u.submitted, ref: u.ref, further: u.further, decision: u.decision === 'none' ? 'pending' : u.decision, decided: '', expected: u.expected }] : []))
    .slice().sort((x, y) => (x.submitted < y.submitted ? 1 : -1));
  const DTAG = { pending: 't-info', approved: 't-ok', declined: 't-red', further: 't-warn' };
  const decisionFields = r => [
    { name: 'decision', label: 'Decision', type: 'select', options: Object.entries(UC_DECISION_LABEL), value: r?.decision || 'pending' },
    { name: 'decided', label: 'Date of the decision', type: 'date', value: r?.decided || '', when: v => v.decision !== 'pending' },
    { name: 'expected', label: 'Monthly amount approved (£)', type: 'number', value: r?.expected ? String(r.expected / 100) : '', attrs: { min: 0, step: '0.01' }, when: v => v.decision === 'approved' },
    { name: 'further', label: 'Evidence the DWP asked for', value: r?.further || '', when: v => v.decision === 'further' },
  ];
  const record = () => openDialog({
    title: 'Record a Universal Credit request', ok: 'Record request',
    fields: [
      { name: 'type', label: 'Request type', type: 'select', options: Object.entries(UC_TYPE_LABEL), value: u.type || 'managed' },
      { name: 'submitted', label: 'Submitted on', type: 'date', required: true, value: T0() },
      { name: 'ref', label: 'DWP reference', value: '' },
      ...decisionFields(null),
    ],
    extra: () => <Note>A request never counts as a payment. Record each DWP payment when it arrives.</Note>,
    submit: v => run(() => api('POST', tPath(t, '/uc/requests'), v), 'Request recorded'),
  });
  const decide = r => openDialog({
    title: 'Update the decision', k: r.id, ok: 'Save decision',
    intro: <p>{UC_TYPE_LABEL[r.type]} · submitted {fD(r.submitted)}{r.ref ? ' · ' + r.ref : ''}</p>,
    fields: [{ name: 'ref', label: 'DWP reference', value: r.ref || '' }, ...decisionFields(r)],
    submit: v => run(() => api('PUT', tPath(t, `/uc/requests/${r.id}`), v), 'Decision saved'),
  });
  return (
    <>
      <p>Managed payments cover ongoing housing costs. Deductions recover existing arrears. They are separate requests. Two months' arrears is one DWP request route. Check the other criteria in current DWP guidance.</p>
      {two ? <Gate tone="ok">Arrears are {gbp(b)}, at least 2 months' rent. The two-month route is available.</Gate>
        : <Gate tone="wait">Arrears are {gbp(Math.max(0, b))}. The two-month route opens at {gbp(t.rent * 2)}.</Gate>}
      <Draft label="DWP worksheet" text={ucWorksheet(t)} height={220} toast={toast} />
      <Row>
        <Btn kind="primary" icon="Plus" iconPosition="left" onClick={dwpPayment} disabled={t.status !== 'active'}>Record a DWP payment</Btn>
        <Btn onClick={record}>Record a request</Btn>
        <Btn kind="tertiary" onClick={() => set(false)}>Not relevant</Btn>
      </Row>
      <h3>Requests and decisions</h3>
      <DataTable label="Universal Credit requests and decisions" empty="No request recorded yet. Record each request you send to the DWP and its decision when it comes."
        cols={[{ label: 'Submitted', grow: 0.8 }, { label: 'Request', grow: 1.5 }, { label: 'DWP reference', grow: 1 }, { label: 'Decision', grow: 1.5 }, { label: 'Decided', grow: 0.8 }, { label: 'Monthly amount', num: true, grow: 0.8 }, { label: 'Actions', grow: 0.6 }]}
        rows={reqs.map(r => ({ key: r.id, cells: [
          fD(r.submitted), UC_TYPE_LABEL[r.type] || r.type, r.ref || '—',
          <span className="an-stack"><Tag c={DTAG[r.decision]}>{UC_DECISION_LABEL[r.decision]}</Tag>{r.decision === 'further' && r.further && <span className="note-i">{r.further}</span>}</span>,
          r.decided ? fD(r.decided) : '—', r.decision === 'approved' && r.expected ? gbp(r.expected) : '—',
          r.id === 'legacy' ? '' : <Btn kind="link" onClick={() => decide(r)} aria-label={`Update the decision on the request of ${fD(r.submitted)}`}>Update</Btn>,
        ] }))} />
      <h3>DWP payments</h3>
      {dwpRows.length > 0 && <DataTable label="DWP payments" cols={[{ label: 'Arrived' }, { label: 'Type', grow: 1.3 }, { label: 'DWP reference', grow: 1.3 }, { label: 'Amount', num: true }]}
        rows={dwpRows.map(e => ({ key: e.id, cls: e.reversed ? 'rev' : '', cells: [fD(e.d), e.src.replace('DWP ', '').replace(/^./, c => c.toUpperCase()), e.ref, gbp(-e.p)] }))} />}
      <p>DWP payments recorded: <b>{gbp(dwp)}</b>.{u.decision === 'approved' && u.expected ? <> Remaining monthly rent shortfall after DWP: <b>{gbp(Math.max(0, t.rent - u.expected))}</b>.</> : null} Never assume the full contractual rent will be covered.</p>
      {u.decision === 'declined' && <Gate>DWP declined. Return to support: talk to the tenant about a plan and independent advice.</Gate>}
    </>
  );
}

/* ---------- evidence ---------- */
function EvidenceTab({ t }) {
  const ctx = useApp();
  const editable = ['draft', 'active'].includes(t.status);
  return (
    <>
    <Panel title="Inventory reports" intro="The tenant can open the current version in RentWatch. Replacing a report keeps the earlier version here for you.">
      <h3 className="doc-h">Check-in report</h3>
      <DocumentBlock t={t} kind="checkin" canEdit={editable} />
      <h3 className="doc-h">Check-out report</h3>
      <DocumentBlock t={t} kind="checkout" canEdit={editable} />
    </Panel>
    <Panel title="Evidence" intro="Every item shows why it applies and who checks it. A missing, overdue or unexplained item blocks possession clearance. Statutory bars stop most possession claims. Statutory duties are product precautions for clearance; missing ones can lead to fines or counterclaims.">
      {EVID.map(([k, l, kind, why]) => {
        const e = t.evidence[k] || {}, st = evStatus(t, k);
        return (
          <Details key={k} summary={<><b>{l}</b> <Tag c={evTag[st][1]}>{evTag[st][0]}</Tag> <Tag c={kind === 'Statutory bar' ? 't-red' : 't-mute'}>{kind}</Tag></>}>
            <Note>{why}</Note>
            <p>{e.applies === false ? 'Not applicable: ' + e.basis : <>Reference: <b>{e.ref || 'none'}</b> · given {fD(e.delivered)} · review {fD(e.review)} · checked by {e.verifier || 'nobody'} · responsible: {e.owner || 'owner'}</>}</p>
            {e.review && e.applies !== false && <Note>Reminders: {[30, 7, 1].map(n => fD(addDays(e.review, -n))).join(', ')}.</Note>}
            {e.history?.length > 0 && <Note>Superseded proof kept: {e.history.map(x => x.ref + ' (review ' + fD(x.review) + ')').join('; ')}</Note>}
            <Row><Btn icon="Pencil" iconPosition="left" onClick={() => evidenceDialog(ctx, t, k)}>Update</Btn></Row>
          </Details>
        );
      })}
    </Panel>
    </>
  );
}

/* ---------- activity ---------- */
function Activity({ t }) {
  const list = (t.audit || []).slice().reverse();
  return (
    <Panel title="Activity" intro="Every action with who did it and when. Internal entries never reach the tenant.">
      <Log empty="No activity." items={list.map((a, i) => (
        <li key={i}><time>{fT(a.t)}</time><b>{a.actor}</b>: {a.text} <Tag c={a.vis === 'shared' ? 't-ok' : 't-mute'}>{a.vis === 'shared' ? 'Shared with tenant' : 'Internal'}</Tag></li>
      ))} />
    </Panel>
  );
}
