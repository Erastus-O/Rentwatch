// Inventories: book a check-in when a tenant moves in and a check-out when they leave, then record the report.
import { T0, fD, fT, invLabel, currentInventory, inventoryNotes, INV_STATUS } from '../src/shared/domain.js';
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

export function bookDialog(ctx, t, type, existing) {
  const { openDialog, run } = ctx;
  const moving = !!existing;
  openDialog({
    title: moving ? `Move the ${invLabel(type).toLowerCase()}` : `Book a ${invLabel(type).toLowerCase()}`,
    ok: moving ? 'Move booking' : 'Book',
    intro: <>
      <p><b>{t.address}</b>{t.tenant?.name ? ` · ${t.tenant.name}` : ''}</p>
      <Note>{type === 'checkin'
        ? 'Book it for the day the tenant moves in, before they unpack. The tenant is invited to attend and can agree with or comment on the report.'
        : 'Book it for the day the tenant leaves, after they have moved out. The report is compared with the check-in to decide any deposit deductions.'}</Note>
      {moving && existing.attendance?.answer === 'change' && <Note>The tenant asked for: “{existing.attendance.note}”</Note>}
    </>,
    fields: moving ? [
      { name: 'date', label: 'Date', type: 'date', required: true, value: existing.date },
      { name: 'time', label: 'Time', type: 'time', required: true, value: existing.time },
    ] : [
      { name: 'date', label: 'Date', type: 'date', required: true, value: type === 'checkin' && t.start >= T0() ? t.start : '' },
      { name: 'time', label: 'Time', type: 'time', required: true, value: '10:00' },
      { name: 'conductor', label: 'Who carries it out', type: 'select', value: 'clerk', options: [['clerk', 'An independent inventory clerk'], ['self', 'I will do it myself']] },
      { name: 'clerkName', label: "Clerk's name", required: true, when: v => v.conductor === 'clerk' },
      { name: 'clerkCompany', label: 'Company (optional)', when: v => v.conductor === 'clerk' },
      { name: 'clerkContact', label: 'Clerk phone or email (optional)', when: v => v.conductor === 'clerk', help: 'Not shown to the tenant.' },
      { name: 'tenantInvited', label: 'Invite the tenant to attend', type: 'checkbox', value: true },
      { name: 'notes', label: 'Private notes (optional)', type: 'textarea', height: 72, help: 'For example where the keys are. Not shown to the tenant.' },
    ],
    submit: v => run(() => moving
      ? api('PUT', `/api/tenancies/${t.id}/inventories/${existing.id}`, v)
      : api('POST', `/api/tenancies/${t.id}/inventories`, { ...v, type }), moving ? 'Booking moved. The tenant has been asked to confirm.' : `${invLabel(type)} booked`),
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
      ...(i.type === 'checkout' ? [{ name: 'differences', label: 'Differences from the check-in', type: 'textarea', required: true, height: 90, help: 'Damage beyond fair wear and tear, missing items, cleaning. Write "None" if there are none.' }] : []),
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
      <DocumentBlock t={t} kind={i.type} canEdit={['draft', 'active'].includes(t.status)} />
      <KeyVals label="Report" items={[
        ['Carried out', `${fD(i.completed)} by ${i.conductor === 'clerk' ? i.clerk?.name + (i.clerk?.company ? ', ' + i.clerk.company : '') : 'the landlord'}`],
        ['Report', i.reportRef],
        ['Condition', i.summary],
        ...(i.type === 'checkout' ? [['Differences from check-in', i.differences]] : []),
        ['Meters', [['Electricity', i.meters?.electric], ['Gas', i.meters?.gas], ['Water', i.meters?.water]].filter(m => m[1]).map(m => m.join(' ')).join(' · ') || 'Not recorded'],
        ['Keys', i.keys ?? 'Not recorded'],
        ['Tenant present', i.tenantPresent ? 'Yes' : 'No'],
        ['Tenant response', i.tenantResponse ? (i.tenantResponse.answer === 'agreed' ? `Agreed, ${fT(i.tenantResponse.t)}` : `Commented, ${fT(i.tenantResponse.t)}: “${i.tenantResponse.text}”`) : 'Not yet'],
      ]} />
    </div>
  );
}

export function Inventories() {
  const ctx = useApp();
  const { S, go } = ctx;
  const homes = S.tenancies.filter(t => ['draft', 'active'].includes(t.status));
  const all = homes.flatMap(t => (t.inventories || []).map(i => ({ t, i })));
  const upcoming = all.filter(x => x.i.status === 'booked').sort((a, b) => (a.i.date + a.i.time < b.i.date + b.i.time ? -1 : 1));
  const done = all.filter(x => x.i.status === 'completed').sort((a, b) => (a.i.completed < b.i.completed ? 1 : -1));
  const waiting = done.filter(x => !x.i.tenantResponse).length;
  const noCheckin = homes.filter(t => !currentInventory(t, 'checkin')).length;

  const cell = (t, type) => {
    const i = currentInventory(t, type);
    if (!i) {
      const can = type === 'checkin' ? true : t.status === 'active';
      return can ? <Btn kind="secondary" size="xs" icon="CalendarClock" iconPosition="left" onClick={() => bookDialog(ctx, t, type)} aria-label={`Book ${type === 'checkin' ? 'check-in' : 'check-out'} for ${t.address}`}>Book</Btn> : <span className="note-i">After the tenancy starts</span>;
    }
    return <span className="an-stack"><Tag c={INV_STATUS[i.status][1]}>{INV_STATUS[i.status][0]}</Tag><span className="note-i">{i.status === 'booked' ? `${fD(i.date)}, ${i.time}` : fD(i.completed)}</span></span>;
  };

  return (
    <>
      <div className="top"><div><h1>Inventories</h1><Note>Book a check-in inventory when a tenant moves in and a check-out when they leave. Together they are your main evidence if there is a deposit dispute.</Note></div></div>
      <Figs items={[
        [upcoming.length, 'Upcoming bookings'],
        [waiting, 'Reports awaiting the tenant', waiting > 0],
        [noCheckin, 'Homes without a check-in', noCheckin > 0],
      ]} />

      <Panel title="Upcoming">
        <DataTable label="Upcoming inventory bookings" empty="Nothing booked. Use the table below to book a check-in or check-out."
          cols={[{ label: 'When', grow: 1.1 }, { label: 'Home', grow: 1.5 }, { label: 'Type', grow: 1.1 }, { label: 'Carried out by', grow: 1.3 }, { label: 'Tenant', grow: 1.4 }, { label: '', grow: 2 }]}
          rows={upcoming.map(({ t, i }) => ({
            key: i.id,
            cells: [
              <span className="cell2">{fD(i.date)}<small>{i.time}</small></span>,
              <button type="button" className="an-link" onClick={() => go('tenancy', { tid: t.id, tab: 'account', preview: false, step: null })}>{short(t.address)}</button>,
              invLabel(i.type),
              i.conductor === 'clerk' ? <span className="cell2">{i.clerk?.name}<small>{[i.clerk?.company, i.clerk?.contact].filter(Boolean).join(' · ')}</small></span> : 'You',
              <span className="an-stack">{attendanceTag(i)}{i.attendance?.answer === 'change' && <span className="note-i">“{i.attendance.note}”</span>}</span>,
              <Row>
                <Btn kind="primary" size="xs" onClick={() => completeDialog(ctx, t, i)}>Record report</Btn>
                <Btn kind="secondary" size="xs" onClick={() => bookDialog(ctx, t, i.type, i)}>Move</Btn>
                <Btn kind="tertiary" size="xs" onClick={() => cancelDialog(ctx, t, i)}>Cancel</Btn>
              </Row>,
            ],
          }))} />
        {upcoming.some(x => x.i.notes) && <Note>Private notes: {upcoming.filter(x => x.i.notes).map(x => `${short(x.t.address)}: ${x.i.notes}`).join(' · ')}</Note>}
      </Panel>

      <Panel title="Every home">
        <DataTable label="Inventory status by home"
          cols={[{ label: 'Home', grow: 1.5 }, { label: 'Tenant', grow: 1.2 }, { label: 'Move-in', grow: 0.9 }, { label: 'Check-in', grow: 1.3 }, { label: 'Check-out', grow: 1.3 }, { label: 'To note', grow: 2.2 }]}
          rows={homes.map(t => ({
            key: t.id,
            cells: [short(t.address), t.tenant?.name || '—', t.start ? fD(t.start) : '—', cell(t, 'checkin'), cell(t, 'checkout'), inventoryNotes(t).join(' ') || 'Nothing to note.'],
          }))} />
      </Panel>

      <Panel title="Completed reports">
        {done.length ? done.map(({ t, i }) => (
          <Details key={i.id} summary={<span className="inv-sum"><b>{short(t.address)}</b> · {invLabel(i.type)} · {fD(i.completed)} {responseTag(i)}</span>}>
            <Report i={i} t={t} />
          </Details>
        )) : <Note>No reports yet.</Note>}
      </Panel>
    </>
  );
}
