// Inventories: book a check-in when a tenant moves in, mid-tenancy checks, and a check-out when they leave; then record the report.
import { useEffect, useRef, useState } from 'react';
import { Chip } from '@nokgridcore/ui/chip';
import { Popover } from '@nokgridcore/ui/popover';
import { SearchInput } from '@nokgridcore/ui/search-input';
import { isPremium, T0, fD, fT, gbp, invLabel, currentInventory, INV_TYPES, INV_PRICES, INV_DESC, INV_PAY } from '../src/shared/domain.js';
import { api } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Tag, Gate, Figs, Panel, Note, DataTable, KeyVals, Field, PremiumGate, StepProgress } from './ui.jsx';
import { DocumentBlock, FilePick, readFile, MAX_DOC } from './documents.jsx';
import { RepairList, RepairFlow, RepairDetail } from './repairs.jsx';
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { Tab } from '@nokgridcore/ui/tab';

const short = a => (a || 'New tenancy').split(',').slice(0, 2).join(',').replace(/, Leeds$/, '');
const ATT = { confirmed: ['Tenant confirmed', 't-ok'], change: ['Tenant asked to move it', 't-warn'] };

export function attendanceTag(i) {
  if (!i.tenantInvited) return <Tag c="t-mute">Tenant not invited</Tag>;
  if (!i.attendance) return <Tag c="t-info">Awaiting tenant</Tag>;
  return <Tag c={ATT[i.attendance.answer][1]}>{ATT[i.attendance.answer][0]}</Tag>;
}
export function responseTag(i) {
  if (!i.tenantResponse) return <Tag c="t-warn">Tenant not responded</Tag>;
  return i.tenantResponse.answer === 'agreed' ? <Tag c="t-ok">Tenant agreed</Tag> : <Tag c="t-red">Tenant commented</Tag>;
}

const TYPE_NOTE = {
  checkin: 'Book it for the day the tenant moves in, before they unpack. The tenant is invited to attend and can agree with or comment on the report.',
  midterm: 'A routine look at the condition of the home during the tenancy. The tenant is told straight away; that is their written notice, so book at least 24 hours ahead.',
  checkout: 'Book it for the day the tenant leaves, after they have moved out. The report is compared with the check-in to decide any deposit deductions.',
};
const tomorrow = () => { const d = new Date(T0() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const defaultDate = (t, type) => (type === 'checkin' ? (t && t.start >= T0() ? t.start : '') : type === 'midterm' ? tomorrow() : '');
function completeDialog(ctx, t, i) {
  // The report document can be attached here; it uploads once the report is saved (the tenant is told about it).
  let file = null;
  const docKind = ['checkin', 'midterm', 'checkout'].includes(i.type) ? i.type : null;
  ctx.openDialog({
    title: `Record the ${invLabel(i.type).toLowerCase()} report`, ok: 'Save report',
    intro: <><p><b>{t.address}</b> · booked for {fD(i.date)} at {i.time}</p><Note>Attach the full report with its photos, or note where it's kept. The tenant sees this summary and the report, and can agree or comment.</Note></>,
    fields: [
      ...(docKind ? [{ node: <FilePick label="Report document" onPick={f => { file = f; }} /> }] : []),
      { name: 'completed', label: 'Date carried out', type: 'date', required: true, value: i.date <= T0() ? i.date : T0() },
      { name: 'reportRef', label: 'Report reference', help: 'Leave empty to use the attached file\'s name.' },
      { name: 'summary', label: 'Condition summary', type: 'textarea', required: true, height: 110 },
      ...(i.type === 'checkout' ? [{ name: 'differences', label: 'Differences from the check-in', type: 'textarea', required: true, height: 90, help: 'Damage beyond fair wear and tear, missing items, cleaning. Write "None" if there are none.' }]
        : i.type === 'midterm' ? [{ name: 'differences', label: 'Repairs or issues found (optional)', type: 'textarea', height: 90, help: 'For example a leak, damp or a broken appliance, and who will fix it.' }] : []),
      { name: 'electric', label: 'Electricity meter' },
      { name: 'gas', label: 'Gas meter' },
      { name: 'water', label: 'Water meter' },
      { name: 'keys', label: i.type === 'checkin' ? 'Keys handed over' : 'Keys returned', type: 'number' },
      { name: 'tenantPresent', label: 'The tenant was present', type: 'checkbox', value: false },
    ],
    submit: async v => {
      if (file && file.size > MAX_DOC) return 'The file is larger than 5 MB. Save it as a smaller PDF, or upload the key pages.';
      if (!file && !v.reportRef) return 'Attach the report document, or enter its reference.';
      const data = file ? await readFile(file).catch(() => null) : null;
      if (file && !data) return 'That file could not be read.';
      return ctx.run(async () => {
        await api('POST', `/api/tenancies/${t.id}/inventories/${i.id}/complete`, { ...v, reportRef: v.reportRef || file.name });
        if (data) await api('POST', `/api/tenancies/${t.id}/documents`, { kind: docKind, name: file.name, data });
      }, file ? 'Report and document saved. The tenant has been asked to review them.' : 'Report saved. The tenant has been asked to review it.');
    },
  });
}

function cancelDialog(ctx, t, i) {
  ctx.openDialog({
    title: `Cancel the ${invLabel(i.type).toLowerCase()}?`, ok: 'Cancel booking',
    intro: <p>{t.address}, {fD(i.date)} at {i.time}. The tenant sees that it was cancelled.</p>,
    fields: [{ name: 'reason', label: 'Reason (optional)' }],
    submit: v => ctx.run(() => api('POST', `/api/tenancies/${t.id}/inventories/${i.id}/cancel`, v), 'Booking cancelled'),
  });
}

function Report({ i, t }) {
  return (
    <div className="inv-report">
      <DocumentBlock t={t} kind={i.type} canEdit={['draft', 'active'].includes(t.status)} />
      <KeyVals label="Report" items={[
        ['Carried out', `${fD(i.completed)} by ${i.clerk?.name || 'a RentWatch clerk'}${i.clerk?.company ? ', ' + i.clerk.company : ''} (RentWatch clerk)`],
        ['Report', i.reportRef],
        ['Condition', i.summary],
        ...(i.type === 'checkout' ? [['Differences from check-in', i.differences]] : i.type === 'midterm' ? [['Repairs or issues found', i.differences || 'None recorded']] : []),
        ['Meters', [['Electricity', i.meters?.electric], ['Gas', i.meters?.gas], ['Water', i.meters?.water]].filter(m => m[1]).map(m => m.join(' ')).join(' · ') || 'Not recorded'],
        ['Keys', i.keys ?? 'Not recorded'],
        ['Tenant present', i.tenantPresent ? 'Yes' : 'No'],
        ['Tenant response', i.tenantResponse ? (i.tenantResponse.answer === 'agreed' ? `Agreed, ${fT(i.tenantResponse.t)}` : `Commented, ${fT(i.tenantResponse.t)}: “${i.tenantResponse.text}”`) : 'Not yet'],
      ]} />
    </div>
  );
}

/* ---------- the table and its filters ---------- */
const today = () => T0();
const invState = i => (i.status === 'booked' ? (i.date < today() ? 'overdue' : 'upcoming') : i.status);
const STATUSES = [['upcoming', 'Upcoming'], ['overdue', 'Overdue'], ['awaiting', 'Report awaiting the tenant'], ['completed', 'Completed'], ['cancelled', 'Cancelled']];
const statusTest = { upcoming: i => invState(i) === 'upcoming', overdue: i => invState(i) === 'overdue', awaiting: i => i.status === 'completed' && !i.tenantResponse, completed: i => i.status === 'completed', cancelled: i => i.status === 'cancelled' };
const TYPES = INV_TYPES.map(([k, l]) => [k, l.replace(' inventory', '')]);
const PAYS = [['paid', 'Paid to RentWatch'], ['refunded', 'Refunded'], ['kept', 'Fee kept (cancelled on the day)']];
const payState = i => i.order?.status || 'none';
const SORTS = [['soon', 'Upcoming first, then newest'], ['newest', 'Newest date first'], ['oldest', 'Oldest date first'], ['home', 'Home, A to Z']];
const EMPTY = { status: [], type: [], props: [], pay: [], from: '', to: '', sort: 'soon' };
const STATE_TAG = { upcoming: ['Upcoming', 't-info'], overdue: ['Overdue', 't-red'], completed: ['Completed', 't-ok'], cancelled: ['Cancelled', 't-mute'] };
const PAY_TAG = { paid: ['Paid', 't-ok'], refunded: ['Refunded', 't-info'], kept: ['Fee kept', 't-mute'], refund_requested: ['Refund on its way', 't-info'], refund_correcting: ['Refund on its way', 't-info'], refund_approved: ['Refund approved', 't-info'], refund_refused: ['Refund on its way', 't-info'], awaiting_payment: ['Awaiting payment', 't-info'], unpaid: ['Not paid', 't-mute'] };
const toggle = (list, k) => (list.includes(k) ? list.filter(x => x !== k) : [...list, k]);
const when = i => (i.status === 'completed' ? i.completed : i.date) || '';

function FilterPanel({ f, set, props, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.querySelector('input,button')?.focus();
    const onKey = e => { if (e.key === 'Escape') onClose(true); };
    const onDown = e => { if (!ref.current?.contains(e.target) && !e.target.closest?.('.tf-trigger') && !e.target.closest?.('[role=listbox]')) onClose(false); };
    document.addEventListener('keydown', onKey); document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, []);
  const group = (title, key, items) => (
    <fieldset className="tf-group">
      <legend>{title}</legend>
      {items.map(([k, l]) => <Field key={k} f={{ name: key + k, label: l, type: 'checkbox' }} value={f[key].includes(k)} onChange={() => set({ ...f, [key]: toggle(f[key], k) })} />)}
    </fieldset>
  );
  return (
    <div className="tf-pop" ref={ref} id="inv-filter" role="dialog" aria-label="Filter inventories">
      <Popover trigger="click" width="large" content={
        <div className="tf-body">
          <div className="tf-cols">
            <div>{group('Status', 'status', STATUSES)}{group('Type', 'type', TYPES)}</div>
            <div>{group('Property', 'props', props.map(p => [p.id, p.name || short(p.address)]))}</div>
            <div>
              {group('Payment', 'pay', PAYS)}
              <fieldset className="tf-group">
                <legend>Date</legend>
                <Field f={{ name: 'from', label: 'From', type: 'date' }} value={f.from} onChange={v => set({ ...f, from: v })} />
                <Field f={{ name: 'to', label: 'To', type: 'date' }} value={f.to} onChange={v => set({ ...f, to: v })} />
              </fieldset>
            </div>
          </div>
          <div className="tf-foot">
            <div className="tf-sort"><Field f={{ name: 'sort', label: 'Sort by', type: 'select', options: SORTS }} value={f.sort} onChange={v => set({ ...f, sort: v })} /></div>
            <Row>
              <Btn kind="tertiary" size="sm" onClick={() => set({ ...EMPTY, sort: f.sort })}>Clear filters</Btn>
              <Btn kind="primary" size="sm" onClick={() => onClose(true)}>Done</Btn>
            </Row>
          </div>
        </div>
      } />
    </div>
  );
}

/* ---------- booking: its own step-by-step flow ---------- */
const STEPS = ['Type', 'Details', 'Payment', 'Booked'];
function BookFlow({ homes, done, pre }) {
  const ctx = useApp();
  const { toast, refresh } = ctx;
  const [b, setB] = useState({ step: pre?.type && pre?.tid ? 1 : 0, type: pre?.type || '', tid: pre?.tid || '', date: '', time: '10:00', invite: true, notes: '', method: 'card', outcome: 'succeeded' });
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [result, setResult] = useState(null);
  const up = p => { setErr(''); setB(o => ({ ...o, ...p })); };
  const t = homes.find(x => x.id === b.tid);
  const can = ty => homes.filter(h => ty === 'checkin' ? !currentInventory(h, 'checkin') || currentInventory(h, 'checkin').status === 'cancelled' : h.status === 'active');
  const price = b.type ? INV_PRICES[b.type] : 0; // inventories are always carried out, and paid for, through a RentWatch clerk
  const top = useRef(null);
  useEffect(() => { top.current?.scrollIntoView?.({ block: 'start' }); top.current?.querySelector('h2')?.focus(); }, [b.step]);

  const pickType = ty => { const list = can(ty); up({ type: ty, tid: list.some(h => h.id === b.tid) ? b.tid : list[0]?.id || '', date: defaultDate(list[0], ty), step: 1 }); };
  const details = () => {
    if (!t) return setErr('Choose the home.');
    if (!b.date) return setErr('Choose a date.');
    if (b.date < T0() || (b.type === 'midterm' && b.date <= T0())) return setErr(b.type === 'midterm' ? 'Give the tenant at least 24 hours\' notice: choose tomorrow or later.' : 'Choose today or a later date.');
    if (!b.time) return setErr('Choose a time.');
    return up({ step: 2 });
  };
  const book = async () => {
    setBusy(true); setErr('');
    const common = { type: b.type, date: b.date, time: b.time, tenantInvited: b.invite, notes: b.notes };
    try {
      // Demo only: the payment provider's page is simulated, including a declined payment.
      if (b.outcome === 'failed') throw new Error('The payment was declined (simulated). Nothing was taken and nothing was booked. Try another way to pay.');
      const r = (await api('POST', `/api/tenancies/${t.id}/inventories/order`, { ...common, method: b.method })).result;
      if (r.checkout?.url) { location.href = r.checkout.url; return; } // Live: pay on Stripe's Checkout page
      await refresh();
      setResult(r); up({ step: 3 });
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const stepNames = STEPS, at = b.step;

  return (
    <div ref={top}>
      <div className="top">
        <div>
          <Btn kind="link" icon="ArrowLeft" iconPosition="left" onClick={done}>Back</Btn>
          <h1>Book an inventory</h1>
        </div>
      </div>
      <StepProgress steps={stepNames} at={at} label="Booking progress" />

      {b.step === 0 && (
        <Panel title="What type of inventory?">
          <div className="ib-types">
            {INV_TYPES.map(([k, l]) => {
              const n = can(k).length;
              return <button key={k} type="button" className={'ib-type' + (b.type === k ? ' on' : '')} disabled={!n} onClick={() => pickType(k)}>
                <b>{l}</b><span>{INV_DESC[k]}</span>
                <em>{gbp(INV_PRICES[k])} with a RentWatch clerk</em>
                {!n && <small>{k === 'checkin' ? 'Every home already has a check-in.' : 'No tenancy has started yet.'}</small>}
              </button>;
            })}
          </div>
          <Note>Prices include VAT. Every inventory is carried out by an independent RentWatch clerk, so the report stands up if the deposit is disputed.</Note>
        </Panel>
      )}

      {b.step === 1 && (
        <Panel title={`${invLabel(b.type)}: details`}>
          <div className="grid2">
            <Field f={{ name: 'tid', label: 'Home', type: 'select', required: true, options: can(b.type).map(h => [h.id, `${short(h.address)}${h.tenant?.name ? ' · ' + h.tenant.name : ''}`]) }} value={b.tid} onChange={v => up({ tid: v, date: b.date || defaultDate(homes.find(h => h.id === v), b.type) })} />
            <div />
            <Field f={{ name: 'date', label: 'Date', type: 'date', required: true, attrs: { min: b.type === 'midterm' ? tomorrow() : T0() } }} value={b.date} onChange={v => up({ date: v })} />
            <Field f={{ name: 'time', label: 'Time', type: 'time', required: true }} value={b.time} onChange={v => up({ time: v })} />
          </div>
          <Note>{TYPE_NOTE[b.type]}</Note>
          <Note>Carried out by a RentWatch inventory clerk: <b>{gbp(price)}</b>, with a full photo report.</Note>
          {b.type !== 'midterm'
            ? <Field f={{ name: 'invite', label: 'Invite the tenant to attend', type: 'checkbox' }} value={b.invite} onChange={v => up({ invite: v })} />
            : <Note>The tenant is told about the visit straight away. That is their written notice.</Note>}
          <Field f={{ name: 'notes', label: 'Private notes (optional)', type: 'textarea', height: 72, help: 'Not shown to the tenant.' }} value={b.notes} onChange={v => up({ notes: v })} />
          <p className="err" role="alert">{err}</p>
          <Row>
            <Btn kind="tertiary" size="md" onClick={() => up({ step: 0 })}>Back</Btn>
            <Btn kind="primary" size="md" onClick={details} disabled={busy}>Continue to payment</Btn>
          </Row>
        </Panel>
      )}

      {b.step === 2 && t && (
        <div className="ib-pay">
          <Panel title="Payment">
            <KeyVals label="Your booking" items={[
              ['Inventory', invLabel(b.type)],
              ['Home', `${t.address}${t.tenant?.name ? ' · ' + t.tenant.name : ''}`],
              ['When', `${fD(b.date)} at ${b.time}`],
              ['Clerk', 'A RentWatch panel clerk, confirmed by email'],
            ]} />
            <div className="checkout"><span>Total to pay</span><b>{gbp(price)}</b><span>including VAT</span></div>
            <Field f={{ name: 'method', label: 'How you want to pay', type: 'select', options: INV_PAY }} value={b.method} onChange={v => up({ method: v })} />
            {ctx.demo && <Field f={{ name: 'outcome', label: 'Demo: what should happen', type: 'select', options: [['succeeded', 'The payment goes through'], ['failed', 'The bank declines it']] }} value={b.outcome} onChange={v => up({ outcome: v })} />}
            <Note>Demo: in the live service this is the payment provider's secure page; RentWatch never sees card or bank details. Cancel before the day for a full refund. On the day, the clerk's fee is kept.</Note>
            <p className="err" role="alert">{err}</p>
            <Row>
              <Btn kind="tertiary" size="md" onClick={() => up({ step: 1 })} disabled={busy}>Back</Btn>
              <Btn kind="primary" size="md" icon="Lock" iconPosition="left" onClick={book} disabled={busy}>{busy ? 'Paying…' : `Pay ${gbp(price)} and book`}</Btn>
            </Row>
          </Panel>
        </div>
      )}

      {b.step === 3 && t && (
        <Panel title="Booked">
          <Gate tone="ok" title={`${invLabel(b.type)} booked for ${fD(b.date)} at ${b.time}`}>
            {short(t.address)}{`. Paid ${gbp(result?.amount || price)}, reference ${result?.ref}. Your clerk is ${result?.clerk}.`} {b.type === 'midterm' || b.invite ? 'The tenant has been told.' : ''}
          </Gate>
          <Row>
            <Btn kind="primary" size="md" onClick={done}>Back to inventories</Btn>
            <Btn kind="secondary" size="md" onClick={() => { setResult(null); setB(o => ({ ...o, step: 0, type: '', date: '', notes: '' })); }}>Book another</Btn>
          </Row>
        </Panel>
      )}
    </div>
  );
}

// Inventories and repairs: both are carried out through RentWatch's panel, so they share this section.
const SECTIONS = [['inventories', 'Inventories'], ['repairs', 'Repairs']];
export function Inventories() {
  const ctx = useApp();
  const { S, go, ui, setUI } = ctx;
  const homes = S.tenancies.filter(t => ['draft', 'active'].includes(t.status)), premium = isPremium(ctx.org.billing);
  if (ui.invBook) return <BookFlow homes={homes} pre={ui.invPre} done={() => { setUI({ invBook: false, invPre: null }); scrollTo(0, 0); }} />;
  if (ui.repBook) return <RepairFlow homes={homes} pre={ui.repPre} done={() => { setUI({ repBook: false, repPre: null, invSec: 'repairs' }); scrollTo(0, 0); }} />;
  const open = ui.invOpen && homes.flatMap(t => (t.inventories || []).map(i => ({ t, i }))).find(x => x.i.id === ui.invOpen);
  if (open) return <InventoryDetail ctx={ctx} t={open.t} i={open.i} back={() => { setUI({ invOpen: null }); scrollTo(0, 0); }} />;
  const rep = ui.repOpen && homes.flatMap(t => (t.repairs || []).map(r => ({ t, r }))).find(x => x.r.id === ui.repOpen);
  if (rep) return <RepairDetail ctx={ctx} t={rep.t} r={rep.r} back={() => { setUI({ repOpen: null }); scrollTo(0, 0); }} />;
  const sec = ui.invSec === 'repairs' ? 1 : 0;
  // The Premium notice sits above the title; the Book buttons sit on the filter row (Founder, 29 Dec 2026).
  const bookInv = <Btn kind="primary" size="md" icon="Plus" iconPosition="left" className="tf-add" onClick={() => { setUI({ invBook: true }); scrollTo(0, 0); }} disabled={!premium || !homes.length}>Book an inventory</Btn>;
  const bookRep = <Btn kind="primary" size="md" icon="Plus" iconPosition="left" className="tf-add" onClick={() => { setUI({ repBook: true }); scrollTo(0, 0); }} disabled={!premium || !homes.some(h => h.status === 'active')}>Book a repair</Btn>;
  return (
    <>
      {!premium && <PremiumGate what={sec ? 'Booking repairs' : 'Booking inventories'} go={go} />}
      <div className="top">
        <div><h1>Inventories and repairs</h1><Note>{sec ? 'Repairs booked with tradespeople from the RentWatch panel.' : 'Check-ins, mid-tenancy checks and check-outs: your main evidence in a deposit dispute.'}</Note></div>
      </div>
      <div className="tabs">
        <TabGroup activeIndex={sec} onActiveIndexChange={n => setUI({ invSec: SECTIONS[n][0] })} role="tablist" aria-label="Inventories and repairs">
          {SECTIONS.map(([k, l], n) => <Tab key={k} label={l} role="tab" aria-selected={n === sec} />)}
        </TabGroup>
      </div>
      <div role="tabpanel" aria-label={SECTIONS[sec][1]}>
        {sec ? <RepairList ctx={ctx} homes={homes} add={bookRep} onOpen={r => { setUI({ repOpen: r.id }); scrollTo(0, 0); }} /> : <InventoryList ctx={ctx} homes={homes} add={bookInv} />}
      </div>
    </>
  );
}

function InventoryList({ ctx, homes, add }) {
  const { S, go, ui, setUI } = ctx;
  const props = S.properties || [];
  const all = homes.flatMap(t => (t.inventories || []).map(i => ({ t, i })));
  const upcoming = all.filter(x => invState(x.i) === 'upcoming');
  const waiting = all.filter(x => x.i.status === 'completed' && !x.i.tenantResponse).length;
  const noCheckin = homes.filter(t => !currentInventory(t, 'checkin')).length;
  const f = { ...EMPTY, ...(ui.invF || {}) };
  f.props = f.props.filter(id => props.some(p => p.id === id));
  const set = next => setUI({ invF: next });
  const q = (ui.invQ || '').trim().toLowerCase();
  const [open, setOpen] = useState(false);
  const btn = useRef(null);
  const isOpen = x => invState(x.i) === 'upcoming' || invState(x.i) === 'overdue';
  const rows = all.filter(({ t, i }) =>
    (!f.status.length || f.status.some(k => statusTest[k](i))) &&
    (!f.type.length || f.type.includes(i.type)) &&
    (!f.props.length || f.props.includes(t.propertyId)) &&
    (!f.pay.length || f.pay.includes(payState(i))) &&
    (!f.from || when(i) >= f.from) && (!f.to || when(i) <= f.to) &&
    (!q || [t.address, t.tenant?.name, i.clerk?.name, i.clerk?.company, i.reportRef, i.order?.ref, invLabel(i.type)].join(' ').toLowerCase().includes(q)),
  ).sort({
    soon: (a, b) => (isOpen(a) !== isOpen(b) ? (isOpen(a) ? -1 : 1) : isOpen(a) ? (a.i.date + a.i.time < b.i.date + b.i.time ? -1 : 1) : (when(a.i) < when(b.i) ? 1 : -1)),
    newest: (a, b) => (when(a.i) < when(b.i) ? 1 : -1),
    oldest: (a, b) => (when(a.i) < when(b.i) ? -1 : 1),
    home: (a, b) => a.t.address.localeCompare(b.t.address) || (when(a.i) < when(b.i) ? -1 : 1),
  }[f.sort] || (() => 0));
  const label = (list, k) => (list.find(x => x[0] === k) || [k, k])[1];
  const chips = [
    ...f.status.map(k => [label(STATUSES, k), () => set({ ...f, status: f.status.filter(x => x !== k) })]),
    ...f.type.map(k => [label(TYPES, k), () => set({ ...f, type: f.type.filter(x => x !== k) })]),
    ...f.props.map(id => [`Property: ${(props.find(p => p.id === id) || {}).name || short((props.find(p => p.id === id) || {}).address)}`, () => set({ ...f, props: f.props.filter(x => x !== id) })]),
    ...f.pay.map(k => [label(PAYS, k), () => set({ ...f, pay: f.pay.filter(x => x !== k) })]),
    ...(f.from ? [[`From ${fD(f.from)}`, () => set({ ...f, from: '' })]] : []),
    ...(f.to ? [[`To ${fD(f.to)}`, () => set({ ...f, to: '' })]] : []),
  ];
  const close = refocus => { setOpen(false); if (refocus) btn.current?.querySelector('button')?.focus(); };
  const openInv = i => { setUI({ invOpen: i.id }); scrollTo(0, 0); };
  const home = t => <button type="button" className="an-link" onClick={() => go('tenancy', { tid: t.id, tab: 'details', preview: false, step: null })}>{short(t.address)}</button>;

  return (
    <>
      {!all.length && !noCheckin ? <Note>Booking and report figures appear once you book an inventory.</Note> : <Figs items={[
        [upcoming.length, 'Upcoming bookings'],
        [waiting, 'Reports awaiting the tenant', waiting > 0],
        [noCheckin, 'Homes without a check-in', noCheckin > 0],
      ]} />}

      <div className="tf-bar tf-bar-add">
        <div className="tf-search">
          <SearchInput size="md" value={ui.invQ || ''} placeholder="Search by home, tenant, clerk or reference" aria-label="Search inventories"
            onChange={e => setUI({ invQ: e.target.value })} showClear={!!ui.invQ} onClear={() => setUI({ invQ: '' })} />
        </div>
        <div className="tf-wrap" ref={btn}>
          <span className="tf-trigger">
            <Btn kind={chips.length ? 'secondary' : 'tertiary'} size="md" icon="SlidersHorizontal" iconPosition="left" aria-expanded={open} aria-controls="inv-filter"
              onClick={() => setOpen(o => !o)}>{chips.length ? `Filter (${chips.length})` : 'Filter'}</Btn>
          </span>
          {open && <FilterPanel f={f} set={set} props={props} onClose={close} />}
        </div>
        {add}
      </div>
      {chips.length > 0 && (
        <div className="chips" role="group" aria-label="Active filters">
          {chips.map(([l, remove]) => <Chip key={l} label={l} appearance="selected" removable onRemove={remove} onClick={remove} aria-label={`Remove filter: ${l}`} />)}
          <Btn kind="link" onClick={() => set({ ...EMPTY, sort: f.sort })}>Clear all</Btn>
        </div>
      )}

      <Panel>
        <DataTable label="All inventories" empty={all.length ? 'No inventories match. Clear a filter or change the search.' : 'No inventories yet. Use "Book an inventory" to book the first one.'}
          cols={[{ label: 'Date', grow: 1 }, { label: 'Home', grow: 1.5 }, { label: 'Type', grow: 1.1 }, { label: 'Status', grow: 1.4 }, { label: 'Carried out by', grow: 1.3 }, { label: 'Fee', grow: 0.9 }, { label: '', grow: 2 }]}
          rows={rows.map(x => {
            const { t, i } = x, st = invState(i), o = i.order;
            return {
              key: i.id,
              cells: [
                <span className="cell2">{fD(when(i))}<small>{i.status === 'booked' ? i.time : i.status === 'completed' ? 'Report recorded' : 'Was booked'}</small></span>,
                <span className="cell2">{home(t)}<small>{t.tenant?.name || ''}</small></span>,
                invLabel(i.type),
                <span className="an-stack"><Tag c={STATE_TAG[st][1]}>{STATE_TAG[st][0]}</Tag>{i.status === 'completed' ? responseTag(i) : i.status === 'booked' ? attendanceTag(i) : null}</span>,
                <span className="cell2">{i.clerk?.name || 'RentWatch clerk'}<small>RentWatch clerk</small></span>,
                o ? <span className="an-stack">{gbp(o.amount)}<Tag c={(PAY_TAG[o.status] || ['', 't-info'])[1]}>{(PAY_TAG[o.status] || [o.status === 'awaiting_payment' ? 'Awaiting payment' : o.status])[0]}</Tag></span> : <span className="note-i">—</span>,
                <Row className="tight">
                  {isOpen(x) && <Btn kind="primary" size="xs" onClick={() => completeDialog(ctx, t, i)}>Record report</Btn>}
                  <Btn kind="secondary" size="xs" icon="ChevronRight" iconPosition="right" onClick={() => openInv(i)} aria-label={`View details: ${invLabel(i.type)}, ${short(t.address)}, ${fD(when(i))}`}>View</Btn>
                </Row>,
              ],
              onOpen: () => openInv(i), label: `${invLabel(i.type)}, ${short(t.address)}, ${fD(when(i))}. Open details.`,
            };
          })} />
        <p className="note tbl-count">Showing {rows.length} of {all.length} inventor{all.length === 1 ? 'y' : 'ies'}</p>
        {rows.some(x => isOpen(x) && x.i.notes) && <Note>Private notes: {rows.filter(x => isOpen(x) && x.i.notes).map(x => `${short(x.t.address)}: ${x.i.notes}`).join(' · ')}</Note>}
      </Panel>
    </>
  );
}

/* ---------- one inventory: every detail, its payment and its report ---------- */
const PAY_TEXT = { paid: 'Paid', refunded: 'Refunded in full', kept: 'Fee kept (cancelled on the day)', refund_requested: 'RentWatch cancelled it: a full refund is on its way', refund_correcting: 'RentWatch cancelled it: a full refund is on its way', refund_approved: 'RentWatch cancelled it: the full refund is approved and will be sent; we’ll email you when it is', refund_refused: 'RentWatch cancelled it: a full refund is on its way', awaiting_payment: 'Waiting for payment', unpaid: 'Not paid' };
function InventoryDetail({ ctx, t, i, back }) {
  const { go } = ctx;
  const st = invState(i), o = i.order, open = st === 'upcoming' || st === 'overdue';
  const who = `${i.clerk?.name || 'A RentWatch clerk'}${i.clerk?.company ? ', ' + i.clerk.company : ''} (RentWatch clerk)`;
  const att = !i.tenantInvited ? 'Not invited' : !i.attendance ? 'Invited, no answer yet' : i.attendance.answer === 'confirmed' ? `Confirmed ${fT(i.attendance.t)}` : `Asked for another time ${fT(i.attendance.t)}: “${i.attendance.note}”`;
  return (
    <>
      <div className="top">
        <div>
          <Btn kind="link" icon="ArrowLeft" iconPosition="left" onClick={back}>Back</Btn>
          <h1>{invLabel(i.type)}</h1>
          <p className="sub">{t.address} · {fD(when(i))}{i.status === 'booked' ? ` at ${i.time}` : ''}</p>
          <Row className="tight inv-tags"><Tag c={STATE_TAG[st][1]}>{STATE_TAG[st][0]}</Tag>{i.status === 'completed' ? responseTag(i) : i.status === 'booked' ? attendanceTag(i) : null}{o && <Tag c={(PAY_TAG[o.status] || ['', 't-info'])[1]}>{`${(PAY_TAG[o.status] || [o.status])[0]} ${gbp(o.amount)}`}</Tag>}</Row>
        </div>
        {open && <Row>
          <Btn kind="primary" size="md" onClick={() => completeDialog(ctx, t, i)}>Record report</Btn>
          <Btn kind="tertiary" size="md" onClick={() => cancelDialog(ctx, t, i)}>Cancel booking</Btn>
        </Row>}
      </div>
      {st === 'overdue' && <Gate tone="wait" title="The date has passed">Record the report once it is done, or cancel the booking if it didn't happen.</Gate>}
      {i.attendance?.answer === 'change' && i.status === 'booked' && <Gate tone="info" title="The tenant asked for another time">“{i.attendance.note}” The date can't be changed once set: cancel this booking and book a new one if you agree.</Gate>}

      <div className="grid2 details-grid">
        <Panel title="Booking">
          <KeyVals label="Booking" items={[
            ['Type', invLabel(i.type)],
            ['Home', <button type="button" className="an-link" onClick={() => go('tenancy', { tid: t.id, tab: 'details', preview: false, step: null })}>{t.address}, {t.postcode}</button>],
            ['Tenant', t.tenant?.name || '—'],
            ['Date', `${fD(i.date)} at ${i.time}`],
            ['Carried out by', who],
            ...(i.clerk?.contact ? [['Clerk contact', i.clerk.contact]] : []),
            ['Tenant attendance', att],
            ['Booked', `${fT(i.booked)}${i.by ? ' by ' + i.by : ''}`],
            ...(i.history?.length ? [['Earlier dates', i.history.map(h => `${fD(h.date)} ${h.time}`).join(', ')]] : []),
            ...(i.notes ? [['Private notes', i.notes]] : []),
            ...(i.cancelled ? [['Cancelled', `${fT(i.cancelled.t)}${i.cancelled.reason ? ': ' + i.cancelled.reason : ''}`]] : []),
          ]} />
        </Panel>
        <Panel title="Payment">
          {o ? <KeyVals label="Payment" items={[
            ['Amount', `${gbp(o.amount)} including VAT`],
            ['Paid with', (INV_PAY.find(m => m[0] === o.method) || [, o.method])[1]],
            ['Reference', o.ref],
            ['Paid', fT(o.paidAt)],
            ['Status', (PAY_TEXT[o.status] || o.status) + (o.closedAt ? `, ${fT(o.closedAt)}` : '')],
          ]} /> : <Note>Booked before payments were taken in RentWatch.</Note>}
          {o?.simulated && <Note>Demo payment: no money was taken.</Note>}
        </Panel>
      </div>

      <Panel title="Report">
        {i.status === 'completed' ? <Report i={i} t={t} />
          : i.status === 'cancelled' ? <Note>This booking was cancelled, so there is no report.</Note>
          : <><Note>No report yet. Once the {invLabel(i.type).toLowerCase()} is done, record it here. The tenant can then agree with it or add comments.</Note>
            <Row><Btn kind="primary" size="sm" onClick={() => completeDialog(ctx, t, i)}>Record report</Btn></Row></>}
      </Panel>
    </>
  );
}
