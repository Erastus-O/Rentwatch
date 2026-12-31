// Payments: the landlord's wallet. Rent tenants paid in RentWatch is held by the payment provider for the
// landlord: each payment clears first, then can be withdrawn to the landlord's bank account.
import { useEffect, useState, useCallback } from 'react';
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { Tab } from '@nokgridcore/ui/tab';
import { Chip } from '@nokgridcore/ui/chip';
import { SearchInput } from '@nokgridcore/ui/search-input';
import { gbp, fD, payLabel } from '../src/shared/domain.js';
import { api, newKey } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Panel, Figs, Tag, Gate, DataTable, Loading, Failed, SkTop } from './ui.jsx';
import { PaymentsBody } from './skeletons.jsx';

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
  const load = useCallback(() => api('GET', '/api/wallet').then(r => { setW(r); setErr(''); }).catch(e => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  // The title and the Withdraw button's place are known before the figures (Founder, 30 Dec 2026: loading states).
  if (!w) return (
    <>
      <SkTop title="Payments" note="Rent paid in RentWatch and your withdrawals." actions={err ? [] : [138]} />
      {err ? <Failed onRetry={load}><Gate title="Payments could not load">{err}</Gate></Failed> : <Loading label="payments"><PaymentsBody /></Loading>}
    </>
  );

  const tab = ui.wtab === 'withdrawals' ? 1 : ui.wtab === 'uc' ? 2 : 0;
  // Universal Credit: the DWP pays into the bank account connected to RentWatch, and each payment is added automatically.
  const dwp = S.tenancies.flatMap(t => (t.entries || []).filter(e => e.type === 'receipt' && /^DWP /.test(e.src || '') && !t.entries.some(x => x.rev === e.id)).map(e => ({ ...e, t })))
    .sort((a, b) => (a.d < b.d ? 1 : -1));
  const f = FILTERS.some(([k]) => k === ui.wf) ? ui.wf : 'all';
  const q = (ui.wq || '').trim().toLowerCase();
  const list = w.payments.filter(p => (f === 'all' || p.state === f) && (!q || [p.address, p.tenant, payLabel(p.method)].join(' ').toLowerCase().includes(q)));
  const open = p => go('tenancy', { tid: p.tenancyId, tab: 'account', preview: false, step: null });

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
        <div><h1>Payments</h1><Note>Rent paid in RentWatch and your withdrawals.</Note></div>
        <Btn kind="primary" size="md" icon="Banknote" iconPosition="left" onClick={withdraw} disabled={!w.payout || w.available < 100 || (w.stripe && w.schedule?.interval !== 'manual')}>Withdraw</Btn>
      </div>
      {!w.payments.length && !w.withdrawals.length && !w.available && !w.pending && !w.withdrawn ? <Note>Payment figures appear once a tenant pays rent in RentWatch.</Note> : <Figs items={[
        [gbp(w.available), 'Available to withdraw'],
        [gbp(w.pending), 'Clearing'],
        [gbp(w.receivedThisMonth), 'Received this month'],
        [gbp(w.withdrawn), 'Withdrawn to date'],
        w.disputed ? [gbp(w.disputed), 'Under dispute', true] : null,
      ]} />}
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
        <Note>Paid by the DWP into your connected bank account, not this wallet, and added to the rent account automatically.</Note>
      </> : tab === 0 ? <>
        <div className="tf-bar">
          <div className="tf-search"><SearchInput size="md" value={ui.wq || ''} placeholder="Search by home, tenant or method" aria-label="Search payments" onChange={e => setUI({ wq: e.target.value })} showClear={!!ui.wq} onClear={() => setUI({ wq: '' })} /></div>
          <div className="chips" role="group" aria-label="Filter by status">
            {FILTERS.map(([k, l]) => <Chip key={k} label={`${l} (${k === 'all' ? w.payments.length : w.payments.filter(p => p.state === k).length})`} appearance={f === k ? 'selected' : 'outline'} aria-pressed={f === k} onClick={() => setUI({ wf: k })} />)}
          </div>
        </div>
        <Panel>
          <DataTable label="Payments received" empty={w.payments.length ? 'No payments match.' : 'No rent has been paid in RentWatch yet.'}
            cols={[{ label: 'Paid', grow: 0.9 }, { label: 'Home', grow: 1.6 }, { label: 'Method', grow: 0.9 }, { label: 'Amount', num: true, grow: 0.8 }, { label: 'Provider fee', num: true, grow: 0.7 }, { label: 'You receive', num: true, grow: 0.9 }, { label: 'Status', grow: 1.4 }]}
            rows={list.map(p => ({
              key: p.id, onOpen: () => open(p), label: `${gbp(p.amount)} from ${p.tenant}, ${fD(p.paidOn)}. Open the rent account.`,
              cells: [
                fD(p.paidOn),
                <span className="cell2"><button type="button" className="an-link" onClick={() => open(p)}>{short(p.address)}</button><small>{p.tenant}</small></span>,
                payLabel(p.method),
                gbp(p.amount), p.covered ? <span className="cell2">£0<small>Covered by RentWatch</small></span> : p.fee ? '−' + gbp(p.fee) : '—', <b className={p.state === 'disputed' || p.state === 'reversed' ? 'struck' : ''}>{p.state === 'failed' ? '—' : gbp(p.net)}</b>,
                <span className="an-stack"><Tag c={STATE[p.state][1]}>{STATE[p.state][0]}</Tag><span className="note-i">{statusNote(p)}</span></span>,
              ],
            }))} />
          <p className="note tbl-count">Showing {list.length} of {w.payments.length} payments</p>
        </Panel>
      </> : (
        <Panel>
          <DataTable label="Withdrawals" empty="No withdrawals yet."
            cols={[{ label: 'Requested', grow: 1 }, { label: 'Amount', num: true, grow: 0.8 }, { label: 'To', grow: 1.6 }, { label: 'Status', grow: 1.3 }, { label: 'By', grow: 1 }]}
            rows={w.withdrawals.map(x => ({ key: x.id, cells: [fD(new Date(x.t).toISOString().slice(0, 10)), gbp(x.amount), x.bank,
              <span className="an-stack"><Tag c={WD[x.status][1]}>{WD[x.status][0]}</Tag><span className="note-i">{x.status === 'paid' ? `Arrived ${fD(x.arrives)}` : `Arrives by ${fD(x.arrives)}`}</span></span>, x.by || '—'] }))} />
        </Panel>
      )}
      {/* Fee, clearing, dispute and "held by the provider" notes removed (Founder, 29 Dec 2026). */}
      {ctx.demo && <Note className="note foot-note">Demo: payments and withdrawals are simulated; no money moves.</Note>}
    </>
  );
}
