// Inventories: book a check-in when a tenant moves in, mid-tenancy checks, and a check-out when they leave; then record the report.
import { Chip } from '@nokgridcore/ui/chip';
import { T0, fD, fT, invLabel, currentInventory, inventoryNotes, INV_STATUS, INV_TYPES } from '../src/shared/domain.js';
import { api } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Tag, Figs, Panel, Note, DataTable, Details, KeyVals } from './ui.jsx';
import { DocumentBlock } from './documents.jsx';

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
const bookingFields = (typeOf, startValue) => [
  { name: 'date', label: 'Date', type: 'date', required: true, value: startValue },
  { name: 'time', label: 'Time', type: 'time', required: true, value: '10:00' },
  { name: 'conductor', label: 'Who carries it out', type: 'select', value: 'clerk', options: [['clerk', 'An independent inventory clerk'], ['self', 'I will do it myself']] },
  { name: 'clerkName', label: "Clerk's name", required: true, when: v => v.conductor === 'clerk' },
  { name: 'clerkCompany', label: 'Company (optional)', when: v => v.conductor === 'clerk' },
  { name: 'clerkContact', label: 'Clerk phone or email (optional)', when: v => v.conductor === 'clerk', help: 'Not shown to the tenant.' },
  { name: 'tenantInvited', label: 'Invite the tenant to attend', type: 'checkbox', value: true, when: v => typeOf(v) !== 'midterm' },
  { name: 'notes', label: 'Private notes (optional)', type: 'textarea', height: 72, help: 'For example where the keys are. Not shown to the tenant.' },
];
const booked = type => `${invLabel(type)} booked${type === 'midterm' ? '. The tenant has been given notice.' : ''}`;

// Book from a home's row (type known) or move an existing booking.
export function bookDialog(ctx, t, type, existing) {
  const { openDialog, run } = ctx;
  const moving = !!existing;
  openDialog({
    title: moving ? `Move the ${invLabel(type).toLowerCase()}` : `Book a ${invLabel(type).toLowerCase()}`,
    ok: moving ? 'Move booking' : 'Book',
    intro: <>
      <p><b>{t.address}</b>{t.tenant?.name ? ` · ${t.tenant.name}` : ''}</p>
      <Note>{TYPE_NOTE[type]}</Note>
      {moving && existing.attendance?.answer === 'change' && <Note>The tenant asked for: “{existing.attendance.note}”</Note>}
    </>,
    fields: moving ? [
      { name: 'date', label: 'Date', type: 'date', required: true, value: existing.date },
      { name: 'time', label: 'Time', type: 'time', required: true, value: existing.time },
    ] : bookingFields(() => type, defaultDate(t, type)),
    submit: v => run(() => moving
      ? api('PUT', `/api/tenancies/${t.id}/inventories/${existing.id}`, v)
      : api('POST', `/api/tenancies/${t.id}/inventories`, { ...v, type }), moving ? 'Booking moved. The tenant has been asked to confirm.' : booked(type)),
  });
}

// The page's "Book an inventory" button: choose the home and the type first.
function bookAnyDialog(ctx, homes, pre = {}) {
  const byId = id => homes.find(t => t.id === id);
  const first = byId(pre.tid) || homes[0];
  const firstType = pre.type || (first && !currentInventory(first, 'checkin') ? 'checkin' : 'midterm');
  ctx.openDialog({
    title: 'Book an inventory', ok: 'Book',
    intro: v => { const t = byId(v.tid); const ty = v.type; return <>
      <Note>{TYPE_NOTE[ty]}</Note>
      {t && ty !== 'checkin' && t.status !== 'active' && <Note>This home's tenancy hasn't started yet, so only a check-in can be booked.</Note>}
    </>; },
    fields: [
      { name: 'tid', label: 'Home', type: 'select', required: true, value: first?.id || '', options: homes.map(t => [t.id, `${short(t.address)}${t.tenant?.name ? ' · ' + t.tenant.name : ''}`]) },
      { name: 'type', label: 'Type', type: 'select', required: true, value: firstType, options: INV_TYPES },
      ...bookingFields(v => v.type, defaultDate(first, firstType)),
    ],
    submit: v => { const { tid, ...rest } = v; return ctx.run(() => api('POST', `/api/tenancies/${tid}/inventories`, rest), booked(v.type)); },
  });
}

function completeDialog(ctx, t, i) {
  ctx.openDialog({
    title: `Record the ${invLabel(i.type).toLowerCase()} report`, ok: 'Save report',
    intro: <><p><b>{t.address}</b> · booked for {fD(i.date)} at {i.time}</p><Note>Keep the full report with photos where you can find it, and note its reference here. The tenant sees this summary and can agree or comment.</Note></>,
    fields: [
      { name: 'completed', label: 'Date carried out', type: 'date', required: true, value: i.date <= T0() ? i.date : T0() },
      { name: 'reportRef', label: 'Report reference or location', required: true, help: 'For example "INV-2026-014, PDF in Google Drive".' },
      { name: 'summary', label: 'Condition summary', type: 'textarea', required: true, height: 110 },
      ...(i.type === 'checkout' ? [{ name: 'differences', label: 'Differences from the check-in', type: 'textarea', required: true, height: 90, help: 'Damage beyond fair wear and tear, missing items, cleaning. Write "None" if there are none.' }]
        : i.type === 'midterm' ? [{ name: 'differences', label: 'Repairs or issues found (optional)', type: 'textarea', height: 90, help: 'For example a leak, damp or a broken appliance, and who will fix it.' }] : []),
      { name: 'electric', label: 'Electricity meter' },
      { name: 'gas', label: 'Gas meter' },
      { name: 'water', label: 'Water meter' },
      { name: 'keys', label: i.type === 'checkin' ? 'Keys handed over' : 'Keys returned', type: 'number' },
      { name: 'tenantPresent', label: 'The tenant was present', type: 'checkbox', value: false },
    ],
    submit: v => ctx.run(() => api('POST', `/api/tenancies/${t.id}/inventories/${i.id}/complete`, v), 'Report saved. The tenant has been asked to review it.'),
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
      {i.type !== 'midterm' && <DocumentBlock t={t} kind={i.type} canEdit={['draft', 'active'].includes(t.status)} />}
      <KeyVals label="Report" items={[
        ['Carried out', `${fD(i.completed)} by ${i.conductor === 'clerk' ? i.clerk?.name + (i.clerk?.company ? ', ' + i.clerk.company : '') : 'the landlord'}`],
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

// Filters for the inventory table. Each item is [key, label, test].
const today = () => T0();
const invState = i => (i.status === 'booked' ? (i.date < today() ? 'overdue' : 'upcoming') : i.status);
const FILTERS = [
  ['all', 'All', () => true],
  ['upcoming', 'Upcoming', i => invState(i) === 'upcoming'],
  ['overdue', 'Overdue', i => invState(i) === 'overdue'],
  ['awaiting', 'Tenant not responded', i => i.status === 'completed' && !i.tenantResponse],
  ['completed', 'Completed', i => i.status === 'completed'],
  ['cancelled', 'Cancelled', i => i.status === 'cancelled'],
];
const TYPES = [['all', 'All types'], ['checkin', 'Check-in'], ['midterm', 'Mid-tenancy'], ['checkout', 'Check-out']];
const STATE_TAG = { upcoming: ['Upcoming', 't-info'], overdue: ['Overdue', 't-red'], completed: ['Completed', 't-ok'], cancelled: ['Cancelled', 't-mute'] };

export function Inventories() {
  const ctx = useApp();
  const { S, go, ui, setUI } = ctx;
  const homes = S.tenancies.filter(t => ['draft', 'active'].includes(t.status));
  const all = homes.flatMap(t => (t.inventories || []).map(i => ({ t, i })));
  const upcoming = all.filter(x => invState(x.i) === 'upcoming');
  const waiting = all.filter(x => x.i.status === 'completed' && !x.i.tenantResponse).length;
  const noCheckin = homes.filter(t => !currentInventory(t, 'checkin')).length;
  const f = FILTERS.some(([k]) => k === ui.invf) ? ui.invf : 'all';
  const ty = TYPES.some(([k]) => k === ui.invt) ? ui.invt : 'all';
  const test = FILTERS.find(([k]) => k === f)[2];
  const ofType = all.filter(x => ty === 'all' || x.i.type === ty);
  const when = i => (i.status === 'completed' ? i.completed : i.date) || '';
  const open = x => invState(x.i) === 'upcoming' || invState(x.i) === 'overdue';
  const rows = ofType.filter(x => test(x.i)).sort((a, b) => (open(a) !== open(b) ? (open(a) ? -1 : 1)
    : open(a) ? (a.i.date + a.i.time < b.i.date + b.i.time ? -1 : 1) : (when(a.i) < when(b.i) ? 1 : -1)));
  const shown = all.find(x => x.i.id === ui.invOpen);
  const home = t => <button type="button" className="an-link" onClick={() => go('tenancy', { tid: t.id, tab: 'details', preview: false, step: null })}>{short(t.address)}</button>;

  const cell = (t, type) => {
    const i = currentInventory(t, type);
    if (!i) {
      const can = type === 'checkin' ? true : t.status === 'active';
      return can ? <Btn kind="secondary" size="xs" icon="CalendarClock" iconPosition="left" onClick={() => bookDialog(ctx, t, type)} aria-label={`Book ${invLabel(type).toLowerCase()} for ${t.address}`}>Book</Btn> : <span className="note-i">After the tenancy starts</span>;
    }
    if (type === 'midterm' && i.status === 'completed' && t.status === 'active')
      return <span className="an-stack"><span className="note-i">Last: {fD(i.completed)}</span><Btn kind="secondary" size="xs" onClick={() => bookDialog(ctx, t, type)} aria-label={`Book another mid-tenancy check for ${t.address}`}>Book next</Btn></span>;
    return <span className="an-stack"><Tag c={INV_STATUS[i.status][1]}>{INV_STATUS[i.status][0]}</Tag><span className="note-i">{i.status === 'booked' ? `${fD(i.date)}, ${i.time}` : fD(i.completed)}</span></span>;
  };

  return (
    <>
      <div className="top">
        <div><h1>Inventories</h1><Note>Book a check-in when a tenant moves in, mid-tenancy checks while they live there, and a check-out when they leave. Together they are your main evidence if there is a deposit dispute.</Note></div>
        <Row><Btn kind="primary" size="md" icon="Plus" iconPosition="left" onClick={() => bookAnyDialog(ctx, homes)} disabled={!homes.length}>Book an inventory</Btn></Row>
      </div>
      <Figs items={[
        [upcoming.length, 'Upcoming bookings'],
        [waiting, 'Reports awaiting the tenant', waiting > 0],
        [noCheckin, 'Homes without a check-in', noCheckin > 0],
      ]} />

      <Panel title="All inventories">
        <div className="inv-filters">
          <div className="chips" role="group" aria-label="Filter by status">
            {FILTERS.map(([k, l, fn]) => <Chip key={k} label={`${l} (${ofType.filter(x => fn(x.i)).length})`} appearance={f === k ? 'selected' : 'outline'} aria-pressed={f === k} onClick={() => setUI({ invf: k })} />)}
          </div>
          <div className="chips" role="group" aria-label="Filter by type">
            {TYPES.map(([k, l]) => <Chip key={k} label={l} appearance={ty === k ? 'selected' : 'outline'} aria-pressed={ty === k} onClick={() => setUI({ invt: k })} />)}
          </div>
        </div>
        <DataTable label="All inventories" empty={all.length ? 'No inventories match this filter.' : 'No inventories yet. Book a check-in from the table below.'}
          cols={[{ label: 'Date', grow: 1.1 }, { label: 'Home', grow: 1.6 }, { label: 'Type', grow: 1.1 }, { label: 'Status', grow: 1.4 }, { label: 'Carried out by', grow: 1.4 }, { label: '', grow: 2 }]}
          rows={rows.map(x => {
            const { t, i } = x, st = invState(i);
            return {
              key: i.id,
              cells: [
                <span className="cell2">{fD(when(i))}<small>{i.status === 'booked' ? i.time : i.status === 'completed' ? 'Report recorded' : 'Was booked'}</small></span>,
                <span className="cell2">{home(t)}<small>{t.tenant?.name || ''}</small></span>,
                invLabel(i.type),
                <span className="an-stack"><Tag c={STATE_TAG[st][1]}>{STATE_TAG[st][0]}</Tag>{i.status === 'completed' ? responseTag(i) : i.status === 'booked' ? attendanceTag(i) : null}</span>,
                i.conductor === 'clerk' ? <span className="cell2">{i.clerk?.name}<small>{i.clerk?.company || ''}</small></span> : 'You',
                open(x) ? <Row className="tight">
                  <Btn kind="primary" size="xs" onClick={() => completeDialog(ctx, t, i)}>Record report</Btn>
                  <Btn kind="secondary" size="xs" onClick={() => bookDialog(ctx, t, i.type, i)}>Move</Btn>
                  <Btn kind="tertiary" size="xs" onClick={() => cancelDialog(ctx, t, i)}>Cancel</Btn>
                </Row> : i.status === 'completed'
                  ? <Btn kind="secondary" size="xs" onClick={() => setUI({ invOpen: ui.invOpen === i.id ? null : i.id })} aria-expanded={ui.invOpen === i.id}>{ui.invOpen === i.id ? 'Hide report' : 'View report'}</Btn>
                  : <span className="note-i">{i.cancelled?.reason || '—'}</span>,
              ],
            };
          })} />
        <p className="note tbl-count">Showing {rows.length} of {all.length} inventor{all.length === 1 ? 'y' : 'ies'}</p>
        {rows.some(x => open(x) && x.i.notes) && <Note>Private notes: {rows.filter(x => open(x) && x.i.notes).map(x => `${short(x.t.address)}: ${x.i.notes}`).join(' · ')}</Note>}
      </Panel>

      {shown && shown.i.status === 'completed' && (
        <Panel title={`${invLabel(shown.i.type)} report: ${short(shown.t.address)}`}>
          <Report i={shown.i} t={shown.t} />
          <Row><Btn kind="tertiary" size="sm" onClick={() => setUI({ invOpen: null })}>Close report</Btn></Row>
        </Panel>
      )}

      <Panel title="Every home">
        <DataTable label="Inventory status by home"
          cols={[{ label: 'Home', grow: 1.5 }, { label: 'Tenant', grow: 1.2 }, { label: 'Move-in', grow: 0.9 }, { label: 'Check-in', grow: 1.3 }, { label: 'Mid-tenancy', grow: 1.3 }, { label: 'Check-out', grow: 1.3 }, { label: 'To note', grow: 2 }]}
          rows={homes.map(t => ({
            key: t.id,
            cells: [short(t.address), t.tenant?.name || '—', t.start ? fD(t.start) : '—', cell(t, 'checkin'), cell(t, 'midterm'), cell(t, 'checkout'), inventoryNotes(t).join(' ') || 'Nothing to note.'],
          }))} />
      </Panel>
    </>
  );
}
