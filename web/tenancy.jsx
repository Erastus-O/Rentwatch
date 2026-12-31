// One tenancy: details, account, recovery, evidence, possession, insurance and activity tabs.
import { useEffect } from 'react';
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { Chip } from '@nokgridcore/ui/chip';
import { Tab } from '@nokgridcore/ui/tab';
import {
  EVID, RECS, pauseLabel, T0, addDays, addMonths, gbp, pence, fD, fT, bal, charges, received, nextDue, fresh,
  curPlan, schedule, planProgress, planTable, PLAN_ROW, ledgerRows, evStatus, evTag, sendBlocks, supportiveMessage, legalStage,
  nextAction, agreementText, ucWorksheet, UC_DECISION_LABEL, UC_TYPE_LABEL, ucAccess, endingNow, INSURANCE_ON, journey, JOURNEY, chargeStatuses, CHARGE_STATUS, kindLabel, currentInventory, evBad, payLabel, PAY_STATUS, PAY_FEES,
} from '../src/shared/domain.js';
import { downloadStatement, api, tPath, newKey } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Panel, Figs, Tag, Gate, Banner, Log, DataTable, Details, Draft, KeyVals } from './ui.jsx';
import { inviteDialog, evidenceDialog, DeleteTenancyButton } from './owner.jsx';
import { Possession } from './possession.jsx';
import { DocumentBlock, DocSlot, downloadReceipt } from './documents.jsx';
import { InsuranceTab, InsuranceBanner } from './insurance.jsx';
import { TriggerMessage, pauseDialog, resumeDialog } from './journey.jsx';
import { endTenancyDialog, EndingBanner } from './ending.jsx';
import { DepositPanel } from './deposit.jsx';
import { TransferFlow, TransferBanner } from './transfer.jsx';
import { LandlordVerification } from './verification.jsx';
import { held as verifyHeld } from '../src/shared/verification.js';

const TABS = [['details', 'Details'], ['account', 'Account'], ['recovery', 'Recovery'], ['evidence', 'Evidence'], ['possession', 'Possession'], ...(INSURANCE_ON ? [['insurance', 'Insurance']] : []), ['activity', 'Activity']];

export function Tenancy() {
  const ctx = useApp();
  const { S, ui, setUI, go, me, blocked, act, toast } = ctx;
  const t = S.tenancies.find(x => x.id === ui.tid);
  // Opening the tenancy page goes in the tenant's Audit log (the server counts the same person once in 30 minutes).
  const viewed = t && t.status !== 'draft' ? t.id : null;
  useEffect(() => { if (viewed) api('POST', `/api/tenancies/${encodeURIComponent(viewed)}/viewed`).catch(() => {}); }, [viewed]);
  if (!t) { setTimeout(() => go('portfolio')); return null; }
  // Held for tenant verification: the Verification page until the tenancy starts.
  if (t.status === 'draft' && verifyHeld(t)) return <LandlordVerification t={t} />;
  if (t.status === 'draft') { setTimeout(() => setUI({ view: 'setup' })); return null; }
  const tab = TABS.some(([k]) => k === ui.tab) ? ui.tab : 'details', b = bal(t), tabIndex = TABS.findIndex(([k]) => k === tab);
  const prop = (S.properties || []).find(p => p.id === t.propertyId);
  const iv = t.inviteStatus || { state: 'none' };
  const invite = () => act(async () => { const r = await api('POST', tPath(t, '/invites')); inviteDialog(ctx, r.demo?.code, r.expires); });
  if (ui.transfer === t.id) return <TransferFlow t={t} done={() => { setUI({ transfer: null }); scrollTo(0, 0); }} />;
  const Body = { details: TenancyDetails, account: Account, recovery: Recovery, evidence: EvidenceTab, possession: Possession, insurance: InsuranceTab, activity: Activity }[tab];
  return (
    <>
      <div className="top">
        <div>
          <Btn kind="link" icon="ArrowLeft" iconPosition="left" onClick={() => go(ui.back || 'portfolio')}>Back</Btn>
          <h1>{t.address}</h1>
          <p className="sub">{t.tenant.name} · {gbp(t.rent)} a month · {t.status} · Possession: {legalStage(t)}</p>
        </div>
        <Row className="tight">
          <Btn kind="link" icon="Download" iconPosition="left" onClick={() => downloadStatement(t).catch(e => toast(e.message))}>Export statement (CSV)</Btn>
          {iv.state !== 'joined' && t.status === 'active' && <Btn kind="tertiary" icon="UserPlus" iconPosition="left" onClick={invite} disabled={!me.verified || blocked}>{iv.state === 'none' ? 'Invite tenant' : 'Reissue invite'}</Btn>}
          {t.status === 'active' && !endingNow(t) && <Btn kind="tertiary" icon="Repeat" iconPosition="left" onClick={() => { setUI({ transfer: t.id }); scrollTo(0, 0); }} disabled={blocked}>Transfer tenancy</Btn>}
          {t.status === 'active' && !endingNow(t) && <Btn kind="tertiary" icon="LogOut" iconPosition="left" onClick={() => endTenancyDialog(ctx, t)}>End tenancy</Btn>}
          <DeleteTenancyButton t={t} size="sm" label="Delete tenancy" tip="bottom" after={() => go(ui.back || 'tenants', { tid: null })} />
        </Row>
      </div>
      {t.pause && <Banner title="Contact paused">{pauseLabel(t.pause.reason)}: nothing is sent to the tenant and no possession step can be taken. <Btn kind="link" onClick={() => resumeDialog(ctx, t)}>Resume contact</Btn></Banner>}
      <TransferBanner t={t} />
      <EndingBanner ctx={ctx} t={t} />
      {t.inventoryDue && <Panel title="Add the inventory report" intro="Upload the check-in inventory with its photos, or book a clerk under Inventories.">
        <DocumentBlock t={t} kind="checkin" canEdit />
      </Panel>}
      {INSURANCE_ON && <InsuranceBanner t={t} />}
      <Figs items={[
        [b < 0 ? gbp(-b) : gbp(b), b < 0 ? 'Credit' : 'Balance owed', b > 0],
        [(Math.max(0, b) / t.rent).toFixed(1), 'Months of rent'],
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
  const ctx = useApp();
  const { S, setUI } = ctx;
  const p = (S.properties || []).find(x => x.id === t.propertyId);
  const b = bal(t), iv = t.inviteStatus || { state: 'none' };
  const ci = currentInventory(t, 'checkin'), co = currentInventory(t, 'checkout');
  const invText = i => !i ? 'Not booked' : i.status === 'booked' ? `Booked for ${fD(i.date)} at ${i.time}` : `Completed ${fD(i.completed)}${i.tenantResponse ? (i.tenantResponse.answer === 'agreed' ? ', tenant agreed' : ', tenant commented') : ', awaiting tenant'}`;
  const paid = (t.payments || []).filter(x => x.status === 'succeeded');
  const bad = evBad(t);
  return (
    <>
      <DepositPanel t={t} />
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
            ['Contact paused', t.pause ? `Yes: ${pauseLabel(t.pause.reason)}, since ${fT(t.pause.since)}` : 'No'],
            ['RentWatch account', { joined: 'Joined', invited: 'Invited', expired: 'Invitation expired', none: 'Not invited' }[iv.state]],
          ]} />
          {t.status === 'active' && <Btn kind="link" onClick={() => (t.pause ? resumeDialog : pauseDialog)(ctx, t)}>{t.pause ? 'Resume contact' : 'Pause contact'}</Btn>}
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
            ['Universal Credit', { none: 'Tenant does not have Universal Credit', private: "You do not have access to the tenant's Universal Credit", shared: 'You have access' + (t.uc.decision && t.uc.decision !== 'none' ? `; request ${UC_DECISION_LABEL[t.uc.decision === 'pending' ? 'pending' : t.uc.decision]?.toLowerCase() || t.uc.decision}` : '') }[ucAccess(t)]],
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
const RECENT = 12; // rent account rows shown before "Earlier entries"
const LBL = { charge: 'Rent charge', receipt: 'Receipt', reversal: 'Correction', opening: 'Opening arrears' };
const signed = p => (p < 0 ? '−' + gbp(-p) : gbp(p));

function Account({ t }) {
  const { run, openDialog, toast, go } = useApp();
  // Payments made in RentWatch, as the wallet sees them, keyed by the account entry they created.
  const paid = t.wallet || [];
  const feeText = `pay by bank ${gbp(PAY_FEES.bank.fixed)}; card ${PAY_FEES.card.pct}% + ${gbp(PAY_FEES.card.fixed)}; Direct Debit ${PAY_FEES.bacs.pct}% + ${gbp(PAY_FEES.bacs.fixed)}, at most ${gbp(PAY_FEES.bacs.cap)}`;
  const ch = charges(t).reduce((a, e) => a + e.p, 0), rc = received(t), b = bal(t), cs = chargeStatuses(t, paid);
  // One row per rent charge (and opening arrears, and corrections to them). Payments are shown inside each charge.
  // One row per rent charge, plus Universal Credit from the DWP. Payments made in RentWatch are shown inside each charge.
  const isDwp = e => e?.type === 'receipt' && /^DWP /.test(e.src || '');
  const rows = ledgerRows(t).filter(e => isDwp(e) || (e.type !== 'receipt' && !(e.type === 'reversal' && t.entries.find(x => x.id === e.rev)?.type === 'receipt' && !isDwp(t.entries.find(x => x.id === e.rev)))));
  const entryLabel = e => isDwp(e) ? 'Universal Credit (DWP)' : LBL[e.type];
  // Which rent a payment went towards (payments count against the oldest rent first).
  const towardsOf = e => Object.entries(cs).flatMap(([cid, st]) => st.from.filter(f => f.entry.id === e.id).map(f => ({ c: t.entries.find(x => x.id === cid), amount: f.amount })));
  const towardsText = e => towardsOf(e).map(x => `${x.c.period ? month(x.c.period) : fD(x.c.d)}${x.amount < -e.p ? ` (${gbp(x.amount)})` : ''}`).join(', ');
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
  const canCorrect = e => ['charge', 'opening'].includes(e.type) && !reversedIds.has(e.id);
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
  const payment = (f, i, heading = true) => {
    const e = f.entry, w = f.pay, r = rcpt[e.id], dwp = /^DWP /.test(e.src || '');
    const items = [
      ['Paid', fD(e.d)],
      ['Amount', gbp(-e.p) + (f.amount !== -e.p ? ` (${gbp(f.amount)} put towards this rent)` : '')],
      ['Paid by', w ? payLabel(w.method) : dwp ? 'Universal Credit, paid by the DWP' : e.src || '—'],
      ['Reference', e.ref || '—'],
      w && ['Payment ID', <code>{w.id}</code>],
      w && ['Provider fee', w.fee ? `${gbp(w.fee)} (charged by the payment provider to process it)` : 'None'],
      w && ['You receive', gbp(w.net)],
      w && ['Wallet', <span className="an-stack"><Tag c={PSTATE[w.state][1]}>{PSTATE[w.state][0]}</Tag><span className="note-i">{pnote(w)}</span></span>],
      w?.dispute && ['Card dispute', `${w.dispute.status === 'open' ? 'Open' : w.dispute.status === 'won' ? 'Won' : 'Lost'} · opened ${fD(w.dispute.opened)}${w.dispute.reason ? ' · ' + w.dispute.reason : ''}`],
      r ? ['Receipt', <span className="an-stack"><b>{r.number}</b><span className="note-i">Put towards: {r.toward}</span></span>]
        : ['Receipt', <span className="note-i">None: recorded at setup, before RentWatch issued receipts</span>],
    ].filter(Boolean);
    return <div key={e.id} className="pay-block">
      {heading && <h4>Payment {i + 1}</h4>}
      <KeyVals label={`Payment ${i + 1}`} items={items} />
      {r && <Row>
        {r && <Btn icon="Download" iconPosition="left" onClick={() => downloadReceipt(r).catch(err => toast(err.message))} aria-label={`Download receipt ${r.number}`}>Download receipt {r.number}</Btn>}
      </Row>}
    </div>;
  };

  // Everything about one rent charge: its status, the payments that went towards it with their receipts, and references.
  const viewDwp = e => {
    const tw = towardsOf(e);
    openDialog({
      title: `Universal Credit · ${fD(e.d)}`, k: 'view' + e.id, ok: 'Done', cancel: false, submit: () => {},
      intro: <>
        {payment({ entry: e, amount: -e.p, pay: null }, 0, false)}
        <h3>Put towards</h3>
        {tw.length ? <KeyVals label="Put towards" items={tw.map(x => [`${LBL[x.c.type]} · ${x.c.period ? month(x.c.period) : fD(x.c.d)}`, gbp(x.amount)])} /> : <p className="note-i">Nothing owed when it arrived, so it's held as credit towards future rent.</p>}
        <Note>Paid by the DWP into the bank account connected to your RentWatch account, and added automatically. Only the payment provider can reverse it.</Note>
      </>,
    });
  };
  const view = e => {
    if (isDwp(e)) return viewDwp(e);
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
  const acctCols = [{ label: 'Date', grow: 0.8 }, { label: 'Entry' }, { label: 'Source and reference', grow: 1.6 }, { label: 'Amount', num: true, grow: 0.7 }, { label: 'Paid', num: true, grow: 0.7 }, { label: 'Status', grow: 1.5 }, { label: 'Actions', grow: 0.5 }];
  const acctRow = e => ({
    key: e.id, cls: e.reversed ? 'rev' : '',
    cells: [
      fD(e.d), entryLabel(e) + (e.reversed ? ' (reversed)' : ''),
      <span className="cell2">{e.src}{e.ref ? ' · ' + e.ref : ''}{e.rev ? ' · reverses entry of ' + fD(t.entries.find(x => x.id === e.rev)?.d) : ''}{e.note && <small>{e.note}</small>}</span>,
      signed(e.p), cs[e.id] ? gbp(cs[e.id].paid) : '',
      isDwp(e) ? <span className="an-stack"><Tag c={e.reversed ? 't-mute' : 't-ok'}>{e.reversed ? 'Reversed' : 'Received from DWP'}</Tag>{!e.reversed && towardsText(e) && <span className="note-i">Put towards {towardsText(e)}</span>}</span> : statusCell(cs[e.id]),
      <Btn kind="link" onClick={() => view(e)} aria-label={`View ${entryLabel(e).toLowerCase()} of ${fD(e.d)}`}>View</Btn>,
    ],
  });
  return (
    <Panel title="Account">
      <Figs items={[[gbp(ch), 'Contractual rent charged'], [gbp(rc), 'Received'], [gbp(Math.max(0, -b)), 'Credits'], [gbp(Math.max(0, b)), 'Balance', b > 0]]} />
      {/* The latest year of entries; earlier ones one click away (Founder, 30 Dec 2026: only what the landlord needs now). */}
      <DataTable label="Rent account" cols={acctCols}
        rows={[
          ...(live && !(endingNow(t) && nextDue(t) >= t.ending.end) ? [{ key: 'sched', cls: 'sched', cells: [fD(nextDue(t)), 'Scheduled rent (not yet charged)', 'From agreement', gbp(t.rent), '', 'Not yet due', ''] }] : []),
          ...rows.slice(0, RECENT).map(acctRow),
        ]} />
      {rows.length > RECENT && <Details summary={`Earlier entries (${rows.length - RECENT})`}>
        <DataTable label="Rent account, earlier entries" cols={acctCols} rows={rows.slice(RECENT).map(acctRow)} />
      </Details>}
      {paid.length > 0 && <>
        <h3>Paid in RentWatch</h3>
        <DataTable label="Paid in RentWatch" cols={[{ label: 'Paid', grow: 0.9 }, { label: 'Method', grow: 0.9 }, { label: 'Amount', num: true, grow: 0.8 }, { label: 'Provider fee', num: true, grow: 0.7 }, { label: 'You receive', num: true, grow: 0.9 }, { label: 'Wallet', grow: 1.4 }]}
          rows={paid.map(p => ({ key: p.id, onOpen: () => go('payments'), label: `${gbp(p.amount)} paid ${fD(p.paidOn)}. Open Payments.`,
            cells: [fD(p.paidOn), payLabel(p.method), gbp(p.amount), p.fee ? '−' + gbp(p.fee) : '—', p.state === 'failed' ? '—' : gbp(p.net),
              <span className="an-stack"><Tag c={PSTATE[p.state][1]}>{PSTATE[p.state][0]}</Tag><span className="note-i">{pnote(p)}</span></span>] }))} />
        <Row><Btn kind="link" onClick={() => go('payments')}>Open Payments</Btn></Row>
      </>}
      {/* How the account works, wording unchanged, one click away (Founder, 30 Dec 2026). */}
      <Details summary="How the account works">
        {paid.length > 0 && <Note>Confirmed by the payment provider and added to the account automatically. The provider fee is only what the payment provider charges to process each payment ({feeText}). RentWatch adds no fee of its own, and the tenant is never charged.</Note>}
        <Note>Status of each rent charge: <b>Confirmed</b> paid in full and the money has settled · <b>Clearing</b> paid in full, but the payment is still clearing · <b>Part-payment</b> less than the full rent was paid, so the rest is a shortfall · <b>Declined</b> nothing was received, because a payment didn't go through or none was made, so all of it is a shortfall. Payments count against the oldest rent first. A shortfall alerts you and sends the tenant a notice straight away.</Note>
        <Note>One charge per rental period, created from the agreement. Payments made in RentWatch and Universal Credit from the DWP are both confirmed by the payment provider, and only it can reverse them. Plan instalments are never added to the debt.</Note>
      </Details>
    </Panel>
  );
}

/* ---------- recovery ---------- */
function Recovery({ t }) {
  return (
    <>
      <TriggerMessage t={t} />
      <div id="plan-panel" />
      <Panel collapsible title="Payment plan" intro="A fixed monthly amount towards the arrears, paid with the rent.">
        <Details summary="How plans work">Either side can propose; the tenant has to agree to a landlord's proposal. Until it is agreed the tenant pays the normal rent. No interest and no new debt.</Details>
        <PlanPanel t={t} side="owner" />
      </Panel>
      <div id="uc-panel" />
      <Panel collapsible title="Universal Credit" intro="With the tenant's access, ask the DWP to pay housing costs or an arrears deduction straight to you. The tenant is told about every request."><UCPanel t={t} /></Panel>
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
    const other = p.by !== side, you = side === 'tenant';
    const who = p.by === 'owner' ? 'landlord' : 'tenant', waitingFor = p.by === 'owner' ? (you ? 'you' : t.tenant.name) : (you ? 'your landlord' : 'you');
    const rows = planTable(t, p);
    const msg = p.status === 'proposed'
      ? <>Version {p.v}, proposed by the {who}: <b>{gbp(p.extra)} a month</b> towards the arrears on top of the rent, from {fD(p.first)}. Waiting for {waitingFor} to agree. Until it is agreed, {you ? 'you pay' : 'the tenant pays'} the normal rent of {gbp(t.rent)}.</>
      : p.status === 'accepted' ? <>Agreed {fD(p.acceptedAt)} (version {p.v}): <b>{gbp(p.extra)} a month</b> on top of the rent, from {fD(p.first)}. Each month's instalment is included in the rent payment {you ? 'you are' : 'the tenant is'} asked for. Review {fD(p.review)}.</>
      : <>Version {p.v}: {p.status}.</>;
    out.push(<Gate key="g" tone={['accepted', 'completed'].includes(p.status) ? 'ok' : 'wait'} title={p.status === 'proposed' ? 'Proposed' : p.status === 'accepted' ? 'Agreed' : p.status === 'completed' ? 'Completed' : undefined}>{msg}</Gate>);
    // The tenant sees the totals first and each instalment one click away (Founder, 30 Dec 2026); the landlord's view is unchanged.
    const schedule = rows.length ? <DataTable key="tbl" label="Payment plan schedule"
        cols={[{ label: 'Due', grow: 0.9 }, { label: 'Rent', num: true, grow: 0.8 }, { label: 'Plan instalment', num: true, grow: 0.9 }, { label: 'Total to pay', num: true, grow: 0.9 }, { label: 'Status', grow: 0.9 }]}
        rows={rows.map((r, i) => ({ key: r.d + i, cells: [fD(r.d), gbp(r.rent), gbp(r.instalment), <b>{gbp(r.total)}</b>, <Tag c={PLAN_ROW[r.key][1]}>{PLAN_ROW[r.key][0]}</Tag>] }))} /> : null;
    if (rows.length && ['proposed', 'accepted'].includes(p.status)) out.push(
      ...(side === 'tenant' ? [] : [schedule]),
      <Note key="tn">{rows.length} instalment{rows.length > 1 ? 's' : ''} clear {gbp(rows.reduce((a, r) => a + r.instalment, 0))} of arrears by {fD(rows[rows.length - 1].d)}, if the rent is also paid. After that, the rent of {gbp(t.rent)} only.</Note>,
      ...(side === 'tenant' ? [<Details key="tbl" summary={`See each instalment (${rows.length})`}>{schedule}</Details>] : []));
    if (p.status === 'proposed') {
      if (!readOnly) out.push(
        <Row key="r">
          {other ? <Btn kind="primary" onClick={() => act(() => api('POST', tPath(t, `/plans/${p.v}/accept`)), you ? 'Plan agreed' : 'Agreement made')}>{you ? 'Agree to this plan' : "Accept the tenant's plan"}</Btn> : <span className="note">Waiting for {waitingFor} to agree.</span>}
          <Btn onClick={propose}>{other ? 'Counteroffer' : 'Change my proposal'}</Btn>
          {!other && <Btn kind="tertiary" onClick={() => act(() => api('POST', tPath(t, `/plans/${p.v}/withdraw`)), 'Proposal withdrawn')}>Withdraw</Btn>}
        </Row>);
    }
    if (p.status === 'accepted') {
      const g = planProgress(t, p);
      out.push(<p key="ac">Arrears when agreed: {gbp(p.baseline)}. Paid towards the plan: <b>{gbp(g.toPlan)}</b>. Remaining: <b>{gbp(g.remaining)}</b>. Expected by today: {gbp(g.expected)}.{g.newUnpaid > 0 && <> <span className="bad">New unpaid rent since agreement: {gbp(g.newUnpaid)}. Review the schedule.</span></>}</p>);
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
  const { act, run, openDialog, toast, S, go, demo } = useApp();
  const u = t.uc || {}, b = bal(t), two = b >= t.rent * 2;
  // The DWP pays into the bank account the landlord gives on the request: it should be the one connected to RentWatch.
  const payout = S?.settings?.payments?.payout;
  const accountNote = payout
    ? <Gate tone="info"><b>Use your RentWatch bank account on the request.</b> When you place a request, give the DWP the bank account connected to your RentWatch account: <b>{payout.holder}</b>, sort code ending {payout.sortEnd}, account ending {payout.last4}. Enter the full details of this account on the DWP form so their payments arrive where RentWatch expects them. <Btn kind="link" onClick={() => go('settings', { stab: 'payments' })}>View in Settings</Btn></Gate>
    : <Gate tone="wait"><b>Connect your bank account first.</b> When you place a request, the DWP needs the bank account connected to your RentWatch account. You haven't connected one yet. <Btn kind="link" onClick={() => go('settings', { stab: 'payments' })}>Connect it in Settings</Btn></Gate>;
  const dwp = -t.entries.filter(e => e.type === 'receipt' && /DWP/i.test(e.src)).reduce((a, e) => a + e.p, 0);
  // The DWP pays into the bank account connected to RentWatch, so its payments arrive on their own, like rent paid in RentWatch.
  const dwpRows = ledgerRows(t).filter(e => e.type === 'receipt' && /^DWP /.test(e.src || ''));
  const access = ucAccess(t);
  if (access === 'none') return <Gate tone="info" title="Tenant does not have Universal Credit">{t.tenant.name} hasn't said they get Universal Credit. If they do, they can add it in RentWatch and give you access.</Gate>;
  if (access === 'private') return <Gate tone="wait" title="You do not have access to the tenant's Universal Credit">{t.tenant.name} gets Universal Credit but hasn't given you access to it. Only they can give access, from their RentWatch account.</Gate>;
  const simulate = kind => act(() => api('POST', tPath(t, '/uc/demo-dwp-payment'), { kind }), 'DWP payment received');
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
    intro: accountNote,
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
      <Details summary="About DWP requests">Managed payments cover ongoing housing costs. Deductions recover existing arrears. They are separate requests. Two months' arrears is one DWP request route. Check the other criteria in current DWP guidance.</Details>
      {two ? <Gate tone="ok">Arrears are {gbp(b)}, at least 2 months' rent. The two-month route is available.</Gate>
        : <Gate tone="wait">Arrears are {gbp(Math.max(0, b))}. The two-month route opens at {gbp(t.rent * 2)}.</Gate>}
      {accountNote}
      <Draft label="DWP worksheet" text={ucWorksheet(t, payout)} height={220} toast={toast} />
      <Row>
        <Btn kind="primary" onClick={record} disabled={t.status !== 'active'}>Record a request</Btn>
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
      <Note>The DWP pays into the bank account connected to your RentWatch account, so each payment is added to the rent account automatically, and {t.tenant.name} gets a receipt.</Note>
      {demo && t.status === 'active' && <Row><span className="note-i">Demo:</span><Btn size="sm" onClick={() => simulate('managed')}>DWP pays a managed payment</Btn><Btn size="sm" onClick={() => simulate('deduction')}>DWP pays an arrears deduction</Btn></Row>}
      <p>DWP payments received: <b>{gbp(dwp)}</b>.{u.decision === 'approved' && u.expected ? <> Remaining monthly rent shortfall after DWP: <b>{gbp(Math.max(0, t.rent - u.expected))}</b>.</> : null} Never assume the full contractual rent will be covered.</p>
      {u.decision === 'declined' && <Gate>DWP declined. Return to support: talk to the tenant about a plan and independent advice.</Gate>}
    </>
  );
}

/* ---------- evidence ---------- */
// Filters for a tenancy's evidence: by status, and by whether a document is attached.
const EV_FILTERS = [['all', 'All'], ['attention', 'Needs attention'], ['upcoming', 'Review soon'], ['verified', 'Verified'], ['n/a', 'Not applicable']];
const EV_DOCS = [['any', 'Any'], ['with', 'With a document'], ['without', 'No document']];
const evMatch = (f, st) => f === 'all' || (f === 'attention' ? st === 'missing' || st === 'overdue' : f === st);
function EvidenceTab({ t }) {
  const ctx = useApp();
  const { ui, setUI } = ctx;
  const editable = ['draft', 'active'].includes(t.status);
  const f = ui.evtf || 'all', df = ui.evtd || 'any';
  const hasDoc = k => (t.documents || []).some(d => d.kind === k && d.status === 'current');
  const shown = EVID.filter(([k]) => evMatch(f, evStatus(t, k)) && (df === 'any' || (df === 'with') === hasDoc(k)));
  return (
    <>
    <Panel title="Evidence" intro="Each item with its document. A missing or overdue item blocks possession clearance.">
      {/* The full explanation, wording unchanged, one click away (Founder, 30 Dec 2026). */}
      <Details summary="Why this matters">The tenant can open every document and is told each time one is added or replaced, or its reference or dates change: in RentWatch, and by email unless contact is paused. Every item shows why it applies and who checks it. A missing, overdue or unexplained item blocks possession clearance. Statutory bars stop most possession claims. Statutory duties are product precautions for clearance; missing ones can lead to fines or counterclaims.</Details>
      <div className="ev-filters" role="group" aria-label="Filter evidence">
        <div className="chips" role="group" aria-label="Status">
          {EV_FILTERS.map(([k, l]) => <Chip key={k} label={`${l} (${EVID.filter(([x]) => evMatch(k, evStatus(t, x))).length})`} appearance={f === k ? 'selected' : 'outline'} aria-pressed={f === k} onClick={() => setUI({ evtf: k })} />)}
        </div>
        <div className="chips" role="group" aria-label="Document">
          <span className="note-i">Document:</span>
          {EV_DOCS.map(([k, l]) => <Chip key={k} label={l} appearance={df === k ? 'selected' : 'outline'} aria-pressed={df === k} onClick={() => setUI({ evtd: k })} />)}
        </div>
      </div>
      {!shown.length && <Note>Nothing matches these filters. <Btn kind="link" onClick={() => setUI({ evtf: 'all', evtd: 'any' })}>Show all</Btn></Note>}
      {shown.map(([k, l, kind, why]) => {
        const e = t.evidence[k] || {}, st = evStatus(t, k);
        return (
          <Details key={k} summary={<><b>{l}</b> <Tag c={evTag[st][1]}>{evTag[st][0]}</Tag> <Tag c={kind === 'Statutory bar' ? 't-red' : 't-mute'}>{kind}</Tag>{(t.documents || []).some(d => d.kind === k && d.status === 'current') && <> <Tag c="t-info">Document</Tag></>}</>}>
            <Note>{why}</Note>
            <p>{e.applies === false ? 'Not applicable: ' + e.basis : <>Reference: <b>{e.ref || 'none'}</b> · given {fD(e.delivered)} · review {fD(e.review)} · checked by {e.verifier || 'nobody'} · responsible: {e.owner || 'owner'}</>}</p>
            {e.review && e.applies !== false && <Note>Reminders: {[30, 7, 1].map(n => fD(addDays(e.review, -n))).join(', ')}.</Note>}
            {e.history?.length > 0 && <Note>Superseded proof kept: {e.history.map(x => x.ref + ' (review ' + fD(x.review) + ')').join('; ')}</Note>}
            {e.applies !== false && <><h4 className="doc-h4">Document</h4><DocSlot t={t} kind={k} canEdit={editable} /></>}
            <Row><Btn icon="Pencil" iconPosition="left" onClick={() => evidenceDialog(ctx, t, k)}>Update details</Btn></Row>
          </Details>
        );
      })}
    </Panel>
    <Panel title="Inventory reports" intro="Your tenant can open the current report. Replacing one keeps the earlier version.">
      <h3 className="doc-h">Check-in report</h3>
      <DocSlot t={t} kind="checkin" canEdit={editable} />
      <h3 className="doc-h">Mid-tenancy check report</h3>
      <DocSlot t={t} kind="midterm" canEdit={editable} />
      <h3 className="doc-h">Check-out report</h3>
      <DocSlot t={t} kind="checkout" canEdit={editable} />
    </Panel>
    </>
  );
}

/* ---------- activity ---------- */
function Activity({ t }) {
  const list = (t.audit || []).slice().reverse();
  return (
    <Panel title="Activity" intro="Internal entries never reach the tenant.">
      <Log empty="No activity." items={list.map((a, i) => (
        <li key={i}><time>{fT(a.t)}</time><b>{a.actor}</b>: {a.text} <Tag c={a.vis === 'shared' ? 't-ok' : 't-mute'}>{a.vis === 'shared' ? 'Shared with tenant' : 'Internal'}</Tag></li>
      ))} />
    </Panel>
  );
}
