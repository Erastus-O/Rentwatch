// Inventory & repairs (Founder request, 31 Dec 2026): every inventory booking and repair request from every landlord,
// with the landlord's contact details and the actions RentWatch needs to fulfil them (/api/v1/ops/requests*). The
// server scopes it by role (inventory.read, inventory.manage, inventory.contact) and records every read and change.
import { useState } from 'react';
import { Button } from '@nokgridcore/ui/button';
import { Input } from '@nokgridcore/ui/input';
import { Select } from '@nokgridcore/ui/select';
import { Option } from '@nokgridcore/ui/option';
import { TextArea } from '@nokgridcore/ui/textarea';
import { Icon } from '@nokgridcore/ui/icon';
import { api, when, date, gbp, label, Tag, Err, Ok, Text, Bone, Tiles, useLoad, ListView, RecordHead, ReasonForm, PurposePrompt, Notes, Pending, Failed, Loading, href, route } from '../shared.jsx';

export const REQ_STATUS = { new: 'New', acknowledged: 'Acknowledged', scheduled: 'Scheduled', in_progress: 'In progress', completed: 'Completed', cancelled: 'Cancelled', closed: 'Closed by landlord', awaiting_payment: 'Awaiting payment', awaiting_landlord: 'With the landlord' };
const STATUS_TONE = { new: 'info', acknowledged: 'neutral', scheduled: 'info', in_progress: 'warning', completed: 'success', cancelled: 'neutral', closed: 'neutral', awaiting_payment: 'warning', awaiting_landlord: 'neutral' };
// A refund RentWatch owes after cancelling is never refused: it waits for a second person, goes back to be corrected,
// or is approved and waits to be sent.
const PAY = { paid: 'Paid', unpaid: 'Unpaid', refund_pending: 'Refund waiting for approval', refund_correcting: 'Refund needs correcting', refund_approved: 'Refund approved, not sent', refunded: 'Refunded', kept: 'Fee kept', none: 'No payment' };
const PAY_TONE = { paid: 'success', unpaid: 'warning', refund_pending: 'warning', refund_correcting: 'error', refund_approved: 'warning', refunded: 'info', kept: 'neutral', none: 'neutral' };
const INV_TYPES = [['checkin', 'Check-in inventory'], ['midterm', 'Mid-tenancy check'], ['checkout', 'Check-out inventory']];
const REPAIR_CATS = [['plumbing', 'Plumbing and leaks'], ['heating', 'Heating and hot water'], ['electrical', 'Electrics'], ['damp', 'Damp and mould'], ['appliance', 'Appliances'], ['doors', 'Doors, windows and locks'], ['outside', 'Roof, gutters and outside'], ['other', 'Something else']];
const WINDOWS = [['am', 'Morning, 8am to 12pm'], ['pm', 'Afternoon, 12pm to 5pm']];
const ReqStatus = ({ v }) => <Tag tone={STATUS_TONE[v] || 'neutral'}>{REQ_STATUS[v] || label('status', v)}</Tag>;
const PayTag = ({ p }) => <Tag tone={PAY_TONE[p.status] || 'neutral'}>{PAY[p.status] || p.status}</Tag>;
const can = (me, cap) => (me.can || []).includes(cap);
// "3 h ago", "2 days ago"; "in 2 h" for a future target.
const ago = ms => {
  if (!ms) return '';
  const d = Date.now() - ms, a = Math.abs(d), h = a / 36e5;
  const s = h < 1 ? `${Math.max(1, Math.round(a / 6e4))} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`;
  return d >= 0 ? `${s} ago` : `in ${s}`;
};
const open = id => { location.hash = href('inventory', id); };

export function Inventory({ me }) {
  const r = route();
  if (r.id) return <Request key={r.id} id={r.id} me={me} />;
  return <Inbox me={me} />;
}

/* ---------- inbox ---------- */
const COLS = [{ label: 'Request', grow: 3 }, { label: 'Landlord', grow: 1.4, sort: 'landlord' }, { label: 'Visit', grow: 1.4, sort: 'visit' }, { label: 'Status', grow: 1.2 }, { label: 'Payment', grow: 1.2 }, { label: 'Received', grow: 1.2, sort: 'received' }];
const WIDTHS = [['70%', '55%'], '70%', '60%', '6em', '6em', '60%'];
const FILTERS = [
  { name: 'status', label: 'Status', noAny: true, options: [['open', 'Open (to do)'], ['new', 'New'], ['acknowledged', 'Acknowledged'], ['scheduled', 'Scheduled'], ['in_progress', 'In progress'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['awaiting_payment', 'Awaiting payment'], ['awaiting_landlord', 'With the landlord'], ['closed', 'Closed by landlord'], ['all', 'Every status']] },
  { name: 'kind', label: 'Kind', options: [['inventory', 'Inventories'], ['repair', 'Repairs']] },
  { name: 'type', label: 'Type', options: [...INV_TYPES, ...REPAIR_CATS] },
  { name: 'urgency', label: 'Urgency', options: [['urgent', 'Urgent repairs'], ['standard', 'Standard']] },
  { name: 'when', label: 'Visit date', options: [['overdue', 'Passed, not done'], ['today', 'Today'], ['next_7', 'Next 7 days'], ['next_30', 'Next 30 days'], ['past', 'In the past']] },
  { name: 'payment', label: 'Payment', options: Object.entries(PAY) },
  { name: 'assignee', label: 'Assigned to', any: 'Anyone', options: [['me', 'Me'], ['none', 'Nobody']] },
  { name: 'test', label: 'Test accounts', noAny: true, options: [['hidden', 'Hide test accounts'], ['shown', 'Include test accounts'], ['only', 'Only test accounts']] },
];
const VIEWS = [['', 'Open'], ['f.status=new', 'New'], ['f.sla=late', 'Past target'], ['f.assignee=me', 'Mine'], ['f.assignee=none', 'Unassigned'], ['f.sla=visit_passed', 'Visit passed'], ['f.status=all', 'All']];

function Summary() {
  const q = useLoad(`/api/v1/ops/requests?limit=1&${route().query.get('f.test') ? 'f.test=' + route().query.get('f.test') : ''}`);
  if (!q.data) return q.err ? null : <Loading label="the figures"><div className="ad-kpis" aria-hidden="true">{[0, 1, 2, 3].map(i => <div key={i}><b><Text w="2ch" /></b><span><Text w="70%" /></span></div>)}</div></Loading>;
  const s = q.data.summary;
  return <Tiles items={[[s.open, 'Open requests'], [s.new, 'New, not acknowledged', s.new > 0], [s.late, 'Past acknowledge target', s.late > 0], [s.visitPassed, 'Visit date passed, not done', s.visitPassed > 0]]} />;
}

function Inbox({ me }) {
  const cur = route().query.toString();
  return (<>
    <p className="ad-muted ad-intro">Inventory bookings and repair requests from every landlord. Open one to see the landlord's contact details, the visit and what to do next.</p>
    <Summary />
    <div className="ad-inbox-head"><nav className="ad-views" aria-label="Request views">{VIEWS.map(([q, l]) => <a key={l} href={href('inventory', null, null, q)} aria-current={cur === q ? 'page' : undefined}>{l}</a>)}</nav></div>
    <ListView path="/api/v1/ops/requests" label="inventory and repair requests" searchLabel="Reference, address, postcode or landlord" filters={FILTERS} defaultSort="visit"
      cols={COLS} widths={WIDTHS}
      empty="No open inventory or repair requests. Bookings landlords make in RentWatch, and repairs they book from a tenant's report, appear here."
      row={x => (
        <tr key={x.id} onClick={() => open(x.id)} tabIndex={0} onKeyDown={e => e.key === 'Enter' && open(x.id)}>
          <td><a href={href('inventory', x.id)} onClick={e => e.stopPropagation()}><b className="ad-wrap">{x.typeLabel}</b></a>
            <div className="ad-muted ad-clip">{x.ref} · {x.address}</div>
            {(x.urgency === 'urgent' || x.tenantReported || x.attendance === 'change' || x.test) && <div className="ad-tags">{x.urgency === 'urgent' && <Tag tone="error">Urgent</Tag>}{x.tenantReported && <Tag>Reported by tenant</Tag>}{x.attendance === 'change' && <Tag tone="warning">Tenant asked to move</Tag>}{x.test && <Tag>Test account</Tag>}</div>}</td>
          <td><span className="ad-wrap">{x.landlord}</span></td>
          <td className={x.sla === 'visit_passed' ? 'ad-warn' : ''}>{x.slot ? x.slot.label : <span className="ad-muted">Not booked</span>}</td>
          <td><ReqStatus v={x.status} />{x.assignee && <div className="ad-muted">{x.assignee.you ? 'You' : x.assignee.name}</div>}</td>
          <td><PayTag p={x.payment} />{x.payment.amount != null && <div className="ad-muted ad-num">{gbp(x.payment.amount)}</div>}</td>
          <td className={x.sla === 'late' ? 'ad-late' : x.sla === 'due_soon' ? 'ad-warn' : ''}>{x.receivedAt ? ago(x.receivedAt) : '—'}
            {x.status === 'new' && x.ackDue && <div className="ad-muted">{x.sla === 'late' ? 'Past target' : `Acknowledge ${ago(x.ackDue)}`}</div>}</td>
        </tr>
      )} />
  </>);
}

/* ---------- one request ---------- */
const ReqSkeleton = () => (
  <Loading label="the request">
    <header className="ad-rec-head" aria-hidden="true"><span className="ad-back"><Text w="8em" /></span><div className="ad-rec-title"><h2><Text w="16em" /></h2></div><p className="ad-muted"><Text w="22em" /></p></header>
    <div className="ad-conv" aria-hidden="true">
      <div><dl className="ad-facts ad-facts-wide">{[0, 1, 2, 3, 4].map(i => <div key={i}><dt><Text w="70%" /></dt><dd><Text w="80%" /></dd></div>)}</dl><Bone className="sk-input" w="100%" h={120} /></div>
      <aside className="ad-panel"><h3 className="ad-h3"><Text w="8em" /></h3><dl className="ad-facts">{[0, 1, 2, 3].map(i => <div key={i}><dt><Text w="70%" /></dt><dd><Text w="60%" /></dd></div>)}</dl></aside>
    </div>
  </Loading>
);

function Request({ id, me }) {
  const q = useLoad(`/api/v1/ops/requests/${encodeURIComponent(id)}`), { data: r, err, load } = q;
  const [form, setForm] = useState(null), [msg, setMsg] = useState(''), [e2, setE2] = useState(''), [people, setPeople] = useState(null);
  if (!r) return (<><Err>{err}</Err>{err ? <><a className="ad-back" href={href('inventory')}><Icon name="ArrowLeft" size="sm" aria-hidden="true" /> Inventory & repairs</a><Failed onRetry={load} /></> : <ReqSkeleton />}</>);
  const post = async (path, body, done) => {
    setE2(''); setMsg('');
    try { const res = await api('POST', `/api/v1/ops/requests/${encodeURIComponent(id)}/${path}`, { rev: r.rev, ...body }); setForm(null); if (done) setMsg(typeof done === 'function' ? done(res) : done); await load(); return res; }
    catch (x) { if (x.status === 409) load(); throw x; }
  };
  const safe = p => p.catch(x => setE2(x.message));
  const loadPeople = () => { if (!people) api('GET', '/api/v1/ops/colleagues').then(setPeople).catch(() => setPeople([])); };
  const q2 = r.request, inv = r.kind === 'inventory';
  const facts = [
    ['What', <span key="w">{q2.what}{r.urgency === 'urgent' && <> <Tag tone="error">Urgent</Tag></>}</span>],
    ['Where', <span key="a">{r.tenancy.address}{r.tenancy.postcode ? `, ${r.tenancy.postcode}` : ''}</span>],
    ['When', r.slot ? r.slot.label : 'Not booked yet'],
    ...(inv ? [['Clerk', q2.clerk ? `${q2.clerk.name}${q2.clerk.company ? ` (${q2.clerk.company})` : ''}` : '—'], ['Tenant invited', q2.tenantInvited ? 'Yes: the tenant lets the clerk in or attends' : 'No']]
      : [['Problem', <span key="p" className="ad-wrap">{q2.problem}</span>], ['Access', q2.access === 'tenant' ? 'The tenant lets them in' : q2.access === 'keys' ? 'Keys from the landlord or their agent' : '—'],
        ...(q2.accessNote ? [['Access notes', q2.accessNote]] : []), ['Tradesperson', q2.trade ? `${q2.trade.name} (${q2.trade.company})${q2.trade.note ? ` · ${q2.trade.note}` : ''}` : 'Not booked']]),
    ...(q2.notes ? [["Landlord's notes", <span key="n" className="ad-wrap">{q2.notes}</span>]] : []),
    ...(!inv && q2.reported ? [['Reported by the tenant', `${when(q2.reported.at)}${q2.reported.times ? ` · good times: ${q2.reported.times}` : ''}`]] : []),
    ...(r.attendanceDetail ? [['Tenant', r.attendanceDetail.answer === 'confirmed' ? `Confirmed the appointment (${when(r.attendanceDetail.at)})` : `Asked to move it: “${r.attendanceDetail.note}” (${when(r.attendanceDetail.at)})`]] : []),
    ['Payment', <span key="pay" className="ad-inline"><PayTag p={r.payment} />{r.payment.amount != null ? <span className="ad-num">{gbp(r.payment.amount)}</span> : null}{r.payment.provider ? <span className="ad-muted">{r.payment.provider}</span> : null}</span>],
    ...(!inv && q2.quote ? [['Quote', `${gbp(q2.quote.amount)} · ${q2.quote.status} · ${q2.quote.work}`]] : []),
  ];
  const done = inv && q2.completed;
  return (<>
    <RecordHead back={[href('inventory'), 'Inventory & repairs']} title={`${q2.what} · ${String(r.tenancy.address).split(',')[0]}`} badges={<><ReqStatus v={r.status} />{r.urgency === 'urgent' && <Tag tone="error">Urgent</Tag>}{r.test && <Tag>Test account</Tag>}</>}
      sub={`${r.ref} · ${r.landlord} · received ${when(r.receivedAt)}`} />
    {r.fulfilmentNote && <p className="ad-note" role="note"><Icon name="Info" size="sm" aria-hidden="true" /> {r.fulfilmentNote}</p>}
    <Ok>{msg}</Ok><Err>{e2}</Err>
    <div className="ad-conv ad-req">
      <div className="ad-conv-main">
        {r.status === 'new' && r.ackDue && <p className={r.sla === 'late' ? 'ad-next ad-next-late' : r.sla === 'due_soon' ? 'ad-next ad-next-warn' : 'ad-next'}><Icon name={r.sla === 'late' ? 'AlertTriangle' : 'Clock'} size="sm" aria-hidden="true" /> {r.sla === 'late' ? `Not acknowledged: the target was ${when(r.ackDue)}.` : `Acknowledge by ${when(r.ackDue)} (${ago(r.ackDue)}).`}</p>}
        {r.sla === 'visit_passed' && <p className="ad-next ad-next-warn"><Icon name="AlertTriangle" size="sm" aria-hidden="true" /> The visit date has passed and the request isn't completed.</p>}
        <section className="ad-req-sec">
          <h3 className="ad-h3">Request</h3>
          <dl className="ad-facts ad-facts-wide">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </section>
        {done && <section className="ad-req-sec"><h3 className="ad-h3">Report</h3>
          <dl className="ad-facts ad-facts-wide">
            <div><dt>Carried out</dt><dd>{date(done.date)}</dd></div><div><dt>Report</dt><dd>{done.reportRef}</dd></div>
            <div><dt>Condition</dt><dd className="ad-wrap">{done.summary}</dd></div>{done.differences && <div><dt>Differences</dt><dd className="ad-wrap">{done.differences}</dd></div>}
            {q2.tenantResponse && <div><dt>Tenant's response</dt><dd>{q2.tenantResponse.answer === 'agreed' ? 'Agreed' : `Comments: ${q2.tenantResponse.text}`}</dd></div>}
          </dl></section>}
        {!inv && q2.visits.length > 0 && <section className="ad-req-sec"><h3 className="ad-h3">Visits</h3><ul className="ad-plain">{q2.visits.map((v, i) => <li key={i}>{date(v.date)} · {v.outcome === 'fixed' ? 'Fixed' : 'Further work needed'}: {v.work}{v.reportRef ? ` (${v.reportRef})` : ''}</li>)}</ul></section>}
        <Files r={r} />
        <section className="ad-req-sec">
          <h3 className="ad-h3">History</h3>
          {r.timeline.length ? <ol className="ad-timeline">{r.timeline.map((e, i) => <li key={i} className={e.staff ? 'k-staff' : ''}><span className="ad-muted">{when(e.at)}{e.by ? ` · ${e.by}` : ''}</span><p>{e.text}</p></li>)}</ol> : <p className="ad-muted">Nothing yet.</p>}
        </section>
        {r.can.notes && <section className="ad-req-sec"><h3 className="ad-h3">Staff notes</h3><Notes subject={`request:${r.id}`} /></section>}
      </div>
      <aside className="ad-panel" aria-label="Landlord, handling and actions">
        <LandlordContact r={r} />
        {r.tenantAccess && <TenantContact r={r} />}
        <section>
          <h3 className="ad-h3">Handling</h3>
          <dl className="ad-facts">
            <div><dt>Assigned</dt><dd>{r.assignee ? (r.assignee.you ? 'You' : r.assignee.name) : 'Nobody'}</dd></div>
            <div><dt>Acknowledged</dt><dd>{r.acknowledgedAt ? when(r.acknowledgedAt) : r.status === 'new' ? 'Not yet' : '—'}</dd></div>
          </dl>
          {r.can.manage && <div className="ad-actions ad-panel-actions">
            {r.can.acknowledge && <Button size="sm" variant="secondary" onClick={() => safe(post('acknowledge', {}, 'Acknowledged and assigned to you if nobody had it.'))}>Acknowledge</Button>}
            {r.can.assign && !r.assignee?.you && <Button size="sm" variant="tertiary" onClick={() => safe(post('assign', { to: 'me' }, 'Assigned to you.'))}>Assign to me</Button>}
            {r.can.assign && <Button size="sm" variant="tertiary" onClick={() => { loadPeople(); setForm(form === 'assign' ? null : 'assign'); }}>Assign</Button>}
          </div>}
          {form === 'assign' && <ReasonForm label="" submitLabel="Save" onCancel={() => setForm(null)}
            fields={[{ name: 'to', label: 'Assign to', value: r.assignee?.id || '', options: [['', 'Nobody'], ...(people || []).filter(p => p.roles.some(x => ['support', 'rent', 'manager', 'owner'].includes(x))).map(p => [p.id, p.you ? `${p.name} (you)` : p.name])] }]}
            onSubmit={v => post('assign', { to: v.to ?? r.assignee?.id ?? null }, 'Saved.')} />}
        </section>
        {r.can.manage && (r.can.schedule || r.can.start || r.can.complete || r.can.cancel) && <section>
          <h3 className="ad-h3">Next step</h3>
          <div className="ad-actions ad-panel-actions">
            {r.can.schedule && <Button size="sm" variant={r.status === 'new' ? 'tertiary' : 'secondary'} onClick={() => setForm(form === 'schedule' ? null : 'schedule')}>Confirm or move the visit</Button>}
            {r.can.start && <Button size="sm" variant="tertiary" onClick={() => safe(post('start', {}, 'Marked in progress.'))}>Mark in progress</Button>}
            {r.can.complete && <Button size="sm" variant="tertiary" onClick={() => setForm(form === 'complete' ? null : 'complete')}>Mark completed</Button>}
            {r.can.cancel && <Button size="sm" variant="tertiary" onClick={() => setForm(form === 'cancel' ? null : 'cancel')}>Cancel booking</Button>}
          </div>
          {form === 'schedule' && <ScheduleForm r={r} post={post} onCancel={() => setForm(null)} />}
          {form === 'complete' && <CompleteForm r={r} post={post} onCancel={() => setForm(null)} />}
          {form === 'cancel' && <ReasonForm label="Why cancel? (the landlord is told)" submitLabel="Cancel booking" onCancel={() => setForm(null)}
            onSubmit={v => post('cancel', { reason: v.reason }, res => (res.refundAction ? 'Cancelled. The landlord was emailed, and the full refund waits for a second person under Support → Approvals.' : 'Cancelled. The landlord was emailed.'))} />}
          {r.can.cancel && r.payment.status === 'paid' && <p className="ad-muted">Cancelling refunds the landlord in full once a second person (finance or reviewer) approves it.</p>}
        </section>}
        {r.refund && <Refund r={r} post={post} safe={safe} form={form} setForm={setForm} />}
        <section>
          <h3 className="ad-h3">Conversation</h3>
          {r.conversation ? <p className="ad-inline ad-case-link">{r.conversation.visible ? <a href={href('support', 'inbox', r.conversation.id)}>{r.conversation.ref}: {r.conversation.subject}</a> : `${r.conversation.ref}: ${r.conversation.subject}`}</p>
            : <p className="ad-muted">No conversation linked.</p>}
          {(r.can.link || r.can.converse) && <div className="ad-actions ad-panel-actions">
            {r.can.converse && <Button size="sm" variant="tertiary" onClick={() => setForm(form === 'converse' ? null : 'converse')}>Write to the landlord</Button>}
            {r.can.link && <Button size="sm" variant="tertiary" onClick={() => setForm(form === 'link' ? null : 'link')}>Link a conversation</Button>}
          </div>}
          {form === 'link' && <ReasonForm label="" submitLabel="Link" onCancel={() => setForm(null)} fields={[{ name: 'ref', label: 'Conversation reference (S-…)' }]}
            onSubmit={v => post('link-conversation', { ref: v.ref }, res => `Linked ${res.ref}.`)} />}
          {form === 'converse' && <Converse r={r} post={post} onCancel={() => setForm(null)} />}
          {r.conversations?.length > 0 && <><p className="ad-muted">This landlord's recent conversations</p><ul className="ad-plain">{r.conversations.map(c => <li key={c.id}><a href={href('support', 'inbox', c.id)}>{c.subject}</a> <span className="ad-muted">· {c.ref}</span></li>)}</ul></>}
        </section>
      </aside>
    </div>
  </>);
}

// A refund RentWatch owes on a booking it cancelled: always in full (terms B7). Sent back by the second person: the
// requester corrects it and asks again. Approved while it couldn't be sent: send it once refunds can be sent.
function Refund({ r, post, safe, form, setForm }) {
  const f = r.refund;
  return (<section>
    <h3 className="ad-h3">Refund</h3>
    <dl className="ad-facts">
      <div><dt>Amount</dt><dd className="ad-num">{gbp(f.amount)} (in full)</dd></div>
      <div><dt>State</dt><dd><PayTag p={{ status: f.state }} /></dd></div>
      {f.requestedBy && <div><dt>Asked for by</dt><dd>{f.requestedBy}</dd></div>}
      {f.correction && <div><dt>Sent back</dt><dd>{f.correction.by ? `${f.correction.by} · ` : ''}{f.correction.at ? when(f.correction.at) : ''}{f.correction.reason ? <div className="ad-wrap">Reason: {f.correction.reason}</div> : null}</dd></div>}
      {f.approvedAt && <div><dt>Approved</dt><dd>{when(f.approvedAt)}</dd></div>}
    </dl>
    {f.state === 'refund_pending' && <p className="ad-muted">Waiting for a second person under Support → Approvals.</p>}
    {f.state === 'refund_correcting' && <p className="ad-muted">The landlord is still refunded in full. {r.can.correctRefund ? 'Check or correct it, then ask again.' : 'The person who asked for it (or a manager) corrects it and asks again.'}</p>}
    {f.state === 'refund_approved' && <p className="ad-muted">{f.submittable ? 'Approved, not sent yet. The landlord was told it will be sent.' : 'Approved, not sent: refunds can’t be sent now (the refunds switch is off). The landlord was told it will be sent; it stays in Needs attention and Finance until it is.'}</p>}
    {(r.can.correctRefund || r.can.sendRefund) && <div className="ad-actions ad-panel-actions">
      {r.can.correctRefund && <Button size="sm" variant="secondary" onClick={() => setForm(form === 'refund' ? null : 'refund')}>Correct and ask again</Button>}
      {r.can.sendRefund && <Button size="sm" variant="secondary" onClick={() => safe(post('refund/send', {}, 'Refund sent. The landlord was emailed.'))}>Send the refund</Button>}
    </div>}
    {form === 'refund' && <ReasonForm label="What did you check or correct? (the second person sees this)" submitLabel="Ask again" onCancel={() => setForm(null)}
      onSubmit={v => post('refund/correct', { note: v.reason }, 'Asked again. A second person approves it under Support → Approvals.')} />}
  </section>);
}

// The landlord's contact details: masked until a purpose window is open (prefilled: one click), then shown and recorded.
function LandlordContact({ r }) {
  const [c, setC] = useState(null), [ask, setAsk] = useState(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const show = async () => { setErr(''); setBusy(true); try { setC(await api('GET', `/api/v1/ops/requests/${encodeURIComponent(r.id)}/landlord-contact`)); setAsk(null); } catch (x) { if (x.status === 428) setAsk(x.data); else setErr(x.message); } setBusy(false); };
  const L = r.landlordSummary;
  return (<section>
    <h3 className="ad-h3">Landlord</h3>
    <dl className="ad-facts">
      <div><dt>Name</dt><dd>{c?.name || L.owner || '—'}</dd></div>
      <div><dt>Business</dt><dd>{c?.business || L.business || L.name}</dd></div>
      <div><dt>Email</dt><dd>{c ? (c.email ? <a href={`mailto:${c.email}`}>{c.email}</a> : '—') : L.email || '—'}</dd></div>
      <div><dt>Phone</dt><dd>{c ? (c.phone ? <a href={`tel:${String(c.phone).replace(/\s/g, '')}`}>{c.phone}</a> : 'Not given') : L.phone || 'Not given'}</dd></div>
    </dl>
    {c && <p className="ad-muted">Shown for {c.purpose} until {when(c.until).split(', ')[1]}. Recorded in the staff audit.</p>}
    {!c && !ask && r.can.contact && <div className="ad-actions ad-panel-actions"><Button size="sm" variant="secondary" onClick={show} disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Opening…">Show contact details</Pending></Button></div>}
    {!r.can.contact && <p className="ad-muted">Your role doesn't include contact details for bookings.</p>}
    {ask && <PurposePrompt subjectKind="landlord" subjectId={L.orgId} what="the landlord's contact details" purposes={ask.purposes} suggested={ask.suggested} onDone={show} onCancel={() => setAsk(null)} />}
    <Err>{err}</Err>
  </section>);
}
// The tenant's contact: only where the tenant lets the visitor in, behind the purpose prompt; shown in their audit log.
function TenantContact({ r }) {
  const [c, setC] = useState(null), [ask, setAsk] = useState(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const show = async () => { setErr(''); setBusy(true); try { setC(await api('GET', `/api/v1/ops/requests/${encodeURIComponent(r.id)}/tenant-contact`)); setAsk(null); } catch (x) { if (x.status === 428) setAsk(x.data); else setErr(x.message); } setBusy(false); };
  const openReq = ['new', 'acknowledged', 'scheduled', 'in_progress'].includes(r.status);
  return (<section>
    <h3 className="ad-h3">Tenant (for access)</h3>
    <dl className="ad-facts">
      <div><dt>Name</dt><dd>{c?.name || r.tenancy.tenant || '—'}</dd></div>
      {c && <><div><dt>Email</dt><dd>{c.email ? <a href={`mailto:${c.email}`}>{c.email}</a> : '—'}</dd></div><div><dt>Phone</dt><dd>{c.phone ? <a href={`tel:${String(c.phone).replace(/\s/g, '')}`}>{c.phone}</a> : 'Not given'}</dd></div></>}
    </dl>
    {c ? <p className="ad-muted">Shown until {when(c.until).split(', ')[1]}. The tenant's audit log says RentWatch staff opened their details ({c.purpose}).</p>
      : !openReq ? <p className="ad-muted">Only needed while the booking is open.</p>
        : r.can.contact && !ask ? <><p className="ad-muted">Only if you need to arrange access with the tenant. The tenant sees that RentWatch staff opened their details, and why.</p><div className="ad-actions ad-panel-actions"><Button size="sm" variant="tertiary" onClick={show} disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Opening…">Show tenant's contact</Pending></Button></div></> : null}
    {ask && <PurposePrompt subjectKind="tenant" subjectId={r.tenancy.id} what="the tenant's contact details" purposes={ask.purposes} suggested={ask.suggested} onDone={show} onCancel={() => setAsk(null)} />}
    <Err>{err}</Err>
  </section>);
}

function Files({ r }) {
  const [err, setErr] = useState(''), [view, setView] = useState(null);
  const openFile = async f => {
    setErr('');
    try { const d = await api('GET', `/api/v1/ops/requests/${encodeURIComponent(r.id)}/files/${encodeURIComponent(f.id)}`); setView({ ...f, src: `data:${d.mime};base64,${d.data}` }); }
    catch (x) { setErr(x.message); }
  };
  return (<section className="ad-req-sec">
    <h3 className="ad-h3">{r.kind === 'inventory' ? 'Report file' : 'Photos and reports'}</h3>
    {r.files.length ? <ul className="ad-plain ad-files">{r.files.map(f => <li key={f.id}>{r.can.openFiles ? <Button size="sm" variant="tertiary" onClick={() => openFile(f)}><Icon name={f.mime.startsWith('image/') ? 'Image' : 'FileText'} size="sm" aria-hidden="true" /> {f.name}</Button> : <span>{f.name}</span>} <span className="ad-muted">{f.kind === 'photo' ? 'Photo from the tenant' : `Report · ${f.by}`} · {when(f.at)}</span></li>)}</ul>
      : <p className="ad-muted">{r.kind === 'inventory' ? 'No report attached yet. Attach it when you mark the inventory completed.' : 'No photos. Tenants can add photos to a repair they reported.'}</p>}
    {r.files.length > 0 && !r.can.openFiles && <p className="ad-muted">Your role doesn't include opening tenants' photos and reports. The people who arrange bookings open them.</p>}
    <Err>{err}</Err>
    {view && <figure className="ad-file-view">{view.mime.startsWith('image/') ? <img src={view.src} alt={`${view.name}, from the ${r.kind === 'repair' ? 'repair' : 'inventory'}`} /> : <a href={view.src} download={view.name}>Download {view.name}</a>}
      <figcaption className="ad-muted">{view.name} · opening it was recorded{view.kind === 'photo' || r.kind === 'inventory' ? ", and shows in the tenant's audit log" : ''}. <Button size="sm" variant="tertiary" onClick={() => setView(null)}>Close</Button></figcaption></figure>}
  </section>);
}

function ScheduleForm({ r, post, onCancel }) {
  const inv = r.kind === 'inventory';
  const [v, setV] = useState({ date: r.slot?.date || '', time: r.slot?.time || '10:00', window: r.slot?.window || 'am', reason: '' }), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const moved = v.date !== r.slot?.date || (inv ? v.time !== r.slot?.time : v.window !== r.slot?.window);
  const submit = async e => {
    e.preventDefault(); setErr('');
    if (moved && !v.reason.trim()) return setErr('Give the reason for moving it. The landlord and the tenant are told.');
    setBusy(true);
    try { await post('schedule', { date: v.date, ...(inv ? { time: v.time } : { window: v.window }), reason: v.reason }, res => (res.moved ? `Moved to ${res.when}. The landlord was emailed and the tenant told.` : `Confirmed for ${res.when}. The landlord was emailed.`)); }
    catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <form className="ad-form" onSubmit={submit} noValidate>
      <p className="ad-muted">{inv ? 'Keep the landlord’s slot to confirm it, or change it to move it.' : 'Keep the slot to confirm it, or change it to move it. Urgent visits are today or tomorrow; others need 24 hours’ notice.'}</p>
      <Input label="Date" type="date" value={v.date} onChange={e => setV(x => ({ ...x, date: e.target.value }))} />
      {inv ? <Input label="Time (07:00 to 20:00)" type="time" value={v.time} onChange={e => setV(x => ({ ...x, time: e.target.value }))} />
        : <Select label="Time of day" value={v.window} onValueChange={x => setV(s => ({ ...s, window: x }))}>{WINDOWS.map(([k, l]) => <Option key={k} value={k} label={l}>{l}</Option>)}</Select>}
      {moved && <Input label="Why move it? (the landlord and the tenant are told)" value={v.reason} onChange={e => setV(x => ({ ...x, reason: e.target.value }))} />}
      <Err>{err}</Err>
      <div className="ad-actions"><Button size="sm" type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Saving…">{moved ? 'Move and tell them' : 'Confirm to the landlord'}</Pending></Button><Button size="sm" variant="tertiary" type="button" onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}

const readFile = f => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = () => rej(new Error('The file could not be read.')); fr.readAsDataURL(f); });
function CompleteForm({ r, post, onCancel }) {
  const inv = r.kind === 'inventory', today = new Date().toISOString().slice(0, 10);
  const [v, setV] = useState({ completed: today, visited: today, reportRef: '', summary: '', differences: '', keys: '', electric: '', gas: '', water: '', tenantPresent: '0', outcome: 'fixed', work: '', amount: '' });
  const [file, setFile] = useState(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const set = k => e => setV(x => ({ ...x, [k]: e.target.value }));
  const submit = async e => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const body = inv ? { completed: v.completed, reportRef: v.reportRef, summary: v.summary, differences: v.differences, keys: v.keys, electric: v.electric, gas: v.gas, water: v.water, tenantPresent: v.tenantPresent,
        ...(file ? { file: { name: file.name, data: await readFile(file) } } : {}) }
        : { visited: v.visited, outcome: v.outcome, work: v.work, amount: v.amount, reportRef: v.reportRef };
      await post('complete', body, res => (res.attachError ? `Completed, but the report file wasn't attached: ${res.attachError}` : inv ? `Completed${res.attached ? ' with the report attached' : ''}. The landlord was emailed; the tenant can agree or comment.` : v.outcome === 'fixed' ? 'Completed. The landlord was emailed and the tenant told.' : 'Visit recorded with a quote. The landlord decides on it in RentWatch.'));
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <form className="ad-form" onSubmit={submit} noValidate>
      {inv ? (<>
        <Input label="Carried out on" type="date" value={v.completed} onChange={set('completed')} />
        <Input label="Report reference or where it's kept" value={v.reportRef} onChange={set('reportRef')} />
        <TextArea leadingLabel="Condition of the home (the tenant sees this)" value={v.summary} onChange={set('summary')} rows={4} maxLength={3000} />
        {r.type !== 'checkin' && <TextArea leadingLabel={r.type === 'checkout' ? 'Differences from the check-in (or “None”)' : 'Differences (optional)'} value={v.differences} onChange={set('differences')} rows={3} maxLength={3000} />}
        <div className="ad-grid2"><Input label="Keys" inputMode="numeric" value={v.keys} onChange={set('keys')} /><Select label="Tenant present" value={v.tenantPresent} onValueChange={x => setV(s => ({ ...s, tenantPresent: x }))}><Option value="1" label="Yes">Yes</Option><Option value="0" label="No">No</Option></Select></div>
        <div className="ad-grid2"><Input label="Electricity meter" value={v.electric} onChange={set('electric')} /><Input label="Gas meter" value={v.gas} onChange={set('gas')} /></div>
        <label className="ad-file"><span>Report file (PDF or photo, up to 5 MB, optional)</span><input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={e => setFile(e.target.files?.[0] || null)} /></label>
      </>) : (<>
        <Input label="Visited on" type="date" value={v.visited} onChange={set('visited')} />
        <Select label="What happened" value={v.outcome} onValueChange={x => setV(s => ({ ...s, outcome: x }))}><Option value="fixed" label="Fixed">Fixed</Option>{r.request.docStatus !== 'approved' && <Option value="quote" label="Further work needed (quote)">Further work needed (quote)</Option>}</Select>
        <TextArea leadingLabel={v.outcome === 'fixed' ? 'What was done (the tenant sees this)' : 'What further work is needed'} value={v.work} onChange={set('work')} rows={3} maxLength={2000} />
        {v.outcome === 'quote' && <Input label="Quote for the further work (£)" inputMode="decimal" value={v.amount} onChange={set('amount')} />}
        <Input label="Report reference (optional)" value={v.reportRef} onChange={set('reportRef')} />
      </>)}
      <Err>{err}</Err>
      <div className="ad-actions"><Button size="sm" type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Saving…">{inv || v.outcome === 'fixed' ? 'Mark completed' : 'Record the quote'}</Pending></Button><Button size="sm" variant="tertiary" type="button" onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}

function Converse({ r, post, onCancel }) {
  const [v, setV] = useState({ subject: `${r.request.what} at ${String(r.tenancy.address).split(',')[0]} (${r.ref})`, body: '' }), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const submit = async e => {
    e.preventDefault(); setErr('');
    if (!v.body.trim()) return setErr('Write the message first.');
    setBusy(true);
    try { await post('conversation', v, res => `Sent as ${res.ref}. The landlord sees it in Help and by email; replies come to the Support inbox.`); } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <form className="ad-form" onSubmit={submit} noValidate>
      <Input label="Subject" value={v.subject} onChange={e => setV(x => ({ ...x, subject: e.target.value }))} maxLength={120} />
      <TextArea leadingLabel="Message to the landlord (in the app and by email)" value={v.body} onChange={e => setV(x => ({ ...x, body: e.target.value }))} rows={4} maxLength={5000} />
      <Err>{err}</Err>
      <div className="ad-actions"><Button size="sm" type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Sending…">Send</Pending></Button><Button size="sm" variant="tertiary" type="button" onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}
