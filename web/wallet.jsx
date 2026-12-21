// Payments: the landlord's wallet. Rent tenants paid in RentWatch is held by the payment provider for the
// landlord: each payment clears first, then can be withdrawn to the landlord's bank account.
import { useEffect, useState, useCallback } from 'react';
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { Tab } from '@nokgridcore/ui/tab';
import { Chip } from '@nokgridcore/ui/chip';
import { SearchInput } from '@nokgridcore/ui/search-input';
import { gbp, fD, payLabel, PAY_FEES, CLEAR_DAYS, DISPUTE_FEE } from '../src/shared/domain.js';
import { api, newKey } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Panel, Figs, Tag, Gate, DataTable } from './ui.jsx';

const short = a => (a || '').split(',').slice(0, 2).join(',').replace(/, Leeds$/, '');
const STATE = { available: ['Available', 't-ok'], pending: ['Clearing', 't-info'], failed: ['Failed', 't-red'], disputed: ['Disputed', 't-red'], reversed: ['Dispute lost', 't-mute'] };
const WD = { on_its_way: ['On its way', 't-info'], paid: ['Paid in', 't-ok'], failed: ['Failed', 't-red'] };
const FILTERS = [['all', 'All'], ['available', 'Available'], ['pending', 'Clearing'], ['disputed', 'Disputed'], ['failed', 'Failed']];
const statusNote = p => p.state === 'pending' ? `Available ${fD(p.availableOn)}` : p.state === 'failed' ? p.failure || 'Nothing was taken'
  : p.state === 'disputed' ? "Taken back while the tenant's bank decides" : p.state === 'reversed' ? `Returned to the tenant · ${gbp(p.dispute.fee)} fee`
  : p.dispute?.status === 'won' ? 'Dispute won' : `Since ${fD(p.availableOn)}`;

export function Payments() {
  const ctx = useApp();
  const { ui, setUI, go, openDialog, toast, S } = ctx;
  const [w, setW] = useState(null), [err, setErr] = useState('');
  const load = useCallback(() => api('GET', '/api/wallet').then(setW).catch(e => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  if (err) return <Gate title="Payments could not load">{err}</Gate>;
  if (!w) return <p className="loading">Loading payments…</p>;

  const tab = ui.wtab === 'withdrawals' ? 1 : ui.wtab === 'uc' ? 2 : 0;
  // Universal Credit: the DWP pays into the bank account connected to RentWatch, and each payment is added automatically.
  const dwp = S.tenancies.flatMap(t => (t.entries || []).filter(e => e.type === 'receipt' && /^DWP /.test(e.src || '') && !t.entries.some(x => x.rev === e.id)).map(e => ({ ...e, t })))
    .sort((a, b) => (a.d < b.d ? 1 : -1));
  const f = FILTERS.some(([k]) => k === ui.wf) ? ui.wf : 'all';
  const q = (ui.wq || '').trim().toLowerCase();
  const list = w.payments.filter(p => (f === 'all' || p.state === f) && (!q || [p.address, p.tenant, payLabel(p.method)].join(' ').toLowerCase().includes(q)));
  const open = p => go('tenancy', { tid: p.tenancyId, tab: 'account', preview: false, step: null });

  // Demo only: stand-ins for the tenant's bank disputing a card payment, and its decision.
  const sim = (p, status, msg) => api('POST', `/api/payments/${p.id}/demo-dispute`, { status }).then(() => Promise.all([load(), ctx.refresh()])).then(() => toast(msg)).catch(e => toast(e.message));
  const demoActions = p => p.method !== 'card' || p.state === 'failed' ? <span className="note-i">—</span>
    : p.state === 'disputed' ? <Row className="tight"><Btn kind="tertiary" size="xs" onClick={() => sim(p, 'won', 'Dispute won: the payment is back.')}>Bank: landlord wins</Btn><Btn kind="tertiary" size="xs" onClick={() => sim(p, 'lost', 'Dispute lost: the payment stays off the rent account.')}>Bank: tenant wins</Btn></Row>
    : p.dispute ? <span className="note-i">Decided</span>
    : <Btn kind="tertiary" size="xs" onClick={() => sim(p, 'opened', 'Dispute opened: the payment was taken back while the bank decides.')}>Simulate a dispute</Btn>;

  const withdraw = () => openDialog({
    title: 'Withdraw to your bank', ok: 'Withdraw', k: 'wd',
    intro: <>
      <div className="checkout"><span>Available to withdraw</span><b>{gbp(w.available)}</b><span>to {w.payout.holder} ••••{w.payout.last4}</span></div>
      <Note>It should arrive by {fD(w.nextArrival)}. {w.pending ? `${gbp(w.pending)} still clearing can be withdrawn once it's available.` : ''}</Note>
    </>,
    fields: [{ name: 'amount', label: 'Amount (£)', type: 'number', required: true, value: (w.available / 100).toFixed(2), attrs: { min: 1, step: '0.01', max: (w.available / 100).toFixed(2) } }],
    submit: async v => {
      try {
        const r = await api('POST', '/api/wallet/withdrawals', v, { 'Idempotency-Key': newKey() });
        await load(); setUI({ wtab: 'withdrawals' });
        toast(`${gbp(r.withdrawal.amount)} is on its way. It should arrive by ${fD(r.withdrawal.arrives)}.`);
      } catch (e) { return e.message; }
    },
  });

  return (
    <>
      <div className="top">
        <div><h1>Payments</h1><Note>Rent your tenants pay in RentWatch, and the money you move to your bank account.</Note></div>
        <Btn kind="primary" size="md" icon="Banknote" iconPosition="left" onClick={withdraw} disabled={!w.payout || w.available < 100 || (w.stripe && w.schedule?.interval !== 'manual')}>Withdraw</Btn>
      </div>
      <Figs items={[
        [gbp(w.available), 'Available to withdraw'],
        [gbp(w.pending), 'Clearing'],
        [gbp(w.receivedThisMonth), 'Received this month'],
        [gbp(w.withdrawn), 'Withdrawn to date'],
        w.disputed ? [gbp(w.disputed), 'Under dispute', true] : null,
      ]} />
      {w.owed > 0 && <Gate tone="block" title={`You owe ${gbp(w.owed)} back`}>Disputed money had already been withdrawn. It will be taken from your next payments before anything is available to withdraw.</Gate>}
      {w.payout
        ? w.stripe && w.schedule?.interval !== 'manual' ? <Note className="note wallet-to">Stripe pays out to <b>{w.payout.holder} ••••{w.payout.last4}</b> automatically ({w.schedule.interval === 'daily' ? 'every working day' : w.schedule.interval === 'weekly' ? 'once a week' : 'once a month'}). <Btn kind="link" onClick={() => go('settings', { stab: 'payments' })}>Change in Settings</Btn></Note>
        : <Note className="note wallet-to">Withdrawals go to <b>{w.payout.holder} ••••{w.payout.last4}</b>. <Btn kind="link" onClick={() => go('settings', { stab: 'payments' })}>Change in Settings</Btn></Note>
        : <Gate tone="wait" title="No bank account connected">Connect one in Settings, Rent payments, to let tenants pay in RentWatch and to withdraw. <Btn kind="link" onClick={() => go('settings', { stab: 'payments' })}>Open Settings</Btn></Gate>}

      <div className="tabs">
        <TabGroup activeIndex={tab} onActiveIndexChange={i => setUI({ wtab: ['payments', 'withdrawals', 'uc'][i] })} role="tablist" aria-label="Payments sections">
          <Tab label={`Payments received (${w.payments.length})`} role="tab" aria-selected={tab === 0} />
          <Tab label={`Withdrawals (${w.withdrawals.length})`} role="tab" aria-selected={tab === 1} />
          <Tab label={`Universal Credit (${dwp.length})`} role="tab" aria-selected={tab === 2} />
        </TabGroup>
      </div>

      {tab === 2 ? <>
        <Panel>
          <DataTable label="Universal Credit payments" empty="No Universal Credit received yet. Tenants who get it can give you access from their RentWatch account."
            cols={[{ label: 'Arrived', grow: 0.9 }, { label: 'Home', grow: 1.6 }, { label: 'Type', grow: 1.3 }, { label: 'DWP reference', grow: 1.3 }, { label: 'Amount', num: true, grow: 0.8 }]}
            rows={dwp.map(e => ({ key: e.id, onOpen: () => go('tenancy', { tid: e.t.id, tab: 'recovery', preview: false, step: null }), label: `${gbp(-e.p)} from the DWP for ${e.t.address}. Open the tenancy.`,
              cells: [fD(e.d), <span className="cell2"><button type="button" className="an-link" onClick={() => go('tenancy', { tid: e.t.id, tab: 'recovery', preview: false, step: null })}>{short(e.t.address)}</button><small>{e.t.tenant?.name}</small></span>,
                e.src === 'DWP managed payment' ? 'Managed payment' : 'Arrears deduction', e.ref, gbp(-e.p)] }))} />
        </Panel>
        <Note>Universal Credit is paid by the DWP into the bank account connected to your RentWatch account, not into this wallet. Each payment is added to the tenant's rent account automatically, and the tenant gets a receipt.</Note>
      </> : tab === 0 ? <>
        <div className="tf-bar">
          <div className="tf-search"><SearchInput size="md" value={ui.wq || ''} placeholder="Search by home, tenant or method" aria-label="Search payments" onChange={e => setUI({ wq: e.target.value })} showClear={!!ui.wq} onClear={() => setUI({ wq: '' })} /></div>
          <div className="chips" role="group" aria-label="Filter by status">
            {FILTERS.map(([k, l]) => <Chip key={k} label={`${l} (${k === 'all' ? w.payments.length : w.payments.filter(p => p.state === k).length})`} appearance={f === k ? 'selected' : 'outline'} aria-pressed={f === k} onClick={() => setUI({ wf: k })} />)}
          </div>
        </div>
        <Panel>
          <DataTable label="Payments received" empty={w.payments.length ? 'No payments match.' : 'No rent has been paid in RentWatch yet.'}
            cols={[{ label: 'Paid', grow: 0.9 }, { label: 'Home', grow: 1.6 }, { label: 'Method', grow: 0.9 }, { label: 'Amount', num: true, grow: 0.8 }, { label: 'Provider fee', num: true, grow: 0.7 }, { label: 'You receive', num: true, grow: 0.9 }, { label: 'Status', grow: 1.4 }, ...(ctx.demo ? [{ label: 'Demo', grow: 1.1 }] : [])]}
            rows={list.map(p => ({
              key: p.id, onOpen: () => open(p), label: `${gbp(p.amount)} from ${p.tenant}, ${fD(p.paidOn)}. Open the rent account.`,
              cells: [
                fD(p.paidOn),
                <span className="cell2"><button type="button" className="an-link" onClick={() => open(p)}>{short(p.address)}</button><small>{p.tenant}</small></span>,
                payLabel(p.method),
                gbp(p.amount), p.fee ? '−' + gbp(p.fee) : '—', <b className={p.state === 'disputed' || p.state === 'reversed' ? 'struck' : ''}>{p.state === 'failed' ? '—' : gbp(p.net)}</b>,
                <span className="an-stack"><Tag c={STATE[p.state][1]}>{STATE[p.state][0]}</Tag><span className="note-i">{statusNote(p)}</span></span>,
                ...(ctx.demo ? [demoActions(p)] : []),
              ],
            }))} />
          <p className="note tbl-count">Showing {list.length} of {w.payments.length} payments</p>
        </Panel>
        <Note>Payments clear before you can withdraw them: pay by bank in {CLEAR_DAYS.bank} day, cards in {CLEAR_DAYS.card} days. The provider fee is only what the payment provider charges to process each payment, and RentWatch adds nothing. It is charged to you, never the tenant: {gbp(PAY_FEES.bank.fixed)} for pay by bank; {PAY_FEES.card.pct}% plus {gbp(PAY_FEES.card.fixed)} for cards. Each payment is already on the tenant's rent account.</Note>
        <Note>Disputes: if a tenant's bank disputes a card payment, the money is taken back while the bank decides. The payment comes off the rent account until then. If the bank decides for you, it comes back. If not, it stays off and a {gbp(DISPUTE_FEE)} fee is charged. You may be asked for evidence such as the tenancy agreement and rent statement.</Note>
      </> : (
        <Panel>
          <DataTable label="Withdrawals" empty="No withdrawals yet."
            cols={[{ label: 'Requested', grow: 1 }, { label: 'Amount', num: true, grow: 0.8 }, { label: 'To', grow: 1.6 }, { label: 'Status', grow: 1.3 }, { label: 'By', grow: 1 }]}
            rows={w.withdrawals.map(x => ({ key: x.id, cells: [fD(new Date(x.t).toISOString().slice(0, 10)), gbp(x.amount), x.bank,
              <span className="an-stack"><Tag c={WD[x.status][1]}>{WD[x.status][0]}</Tag><span className="note-i">{x.status === 'paid' ? `Arrived ${fD(x.arrives)}` : `Arrives by ${fD(x.arrives)}`}</span></span>, x.by || '—'] }))} />
        </Panel>
      )}
      <Note className="note foot-note">The money is held by the regulated payment provider on your behalf, not by RentWatch.{ctx.demo ? ' Demo: payments and withdrawals are simulated; no money moves.' : ''}</Note>
    </>
  );
}
