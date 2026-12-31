// Landlords (docs/admin/PLAN.md 2.4): one row per landlord organisation, sign-ups in progress, and the landlord's
// record with tabs. Every figure and action comes from /api/v1/ops/landlords*; the server shapes each answer by role
// (money only for finance and managers; contact details only inside a purpose window).
import { useState } from 'react';
import { Button } from '@nokgridcore/ui/button';
import { StaffTable } from '../table.jsx';
import { api, when, date, gbp, num, label, State, Tag, Pri, Tiles, Facts, Err, Ok, Wait, AdSkTiles, AdSkTable, AdSkSection, Text, useLoad, ListView, RecordTabs, RecordHead, PurposePrompt, Notes, ReasonForm, CaseView, href, route, LABELS, STATUS } from '../shared.jsx';

const opts = kind => Object.entries(LABELS[kind]);
export const LANDLORD_COLS = [
  { label: 'Landlord', grow: 2.6, sort: 'name' }, { label: 'Plan', grow: 1.3 }, { label: 'Tenancies', grow: 0.8, sort: 'active_tenancies' }, { label: 'Seats', grow: 0.8 },
  { label: 'Awaiting payment', grow: 0.9, sort: 'awaiting' }, { label: 'Arrears', grow: 0.9, sort: 'arrears' }, { label: 'Rent collection', grow: 1.1 }, { label: 'Signed up', grow: 1, sort: 'signed_up' }, { label: 'Last active', grow: 1, sort: 'last_active' },
];
const WIDTHS = [['70%', '50%'], '60%', '2em', '2em', '2em', '2em', '60%', '70%', '70%'];
const FILTERS = [
  { name: 'plan', label: 'Plan', options: opts('plan') },
  { name: 'state', label: 'Subscription', options: [['trialing', 'Trialing'], ['active', 'Active'], ['past_due', 'Past due'], ['cancelling', 'Cancelling'], ['lapsed', 'Lapsed'], ['pending', 'Payment pending'], ['none', 'No subscription']] },
  { name: 'awaiting', label: 'Seat payment', options: [['yes', 'Awaiting payment']] },
  { name: 'arrears', label: 'Arrears', options: [['yes', 'Has tenancies in arrears']] },
  { name: 'collection', label: 'Rent collection', options: opts('collection') },
  { name: 'signed_up', label: 'Signed up', any: 'Any time', options: [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days']] },
  { name: 'test', label: 'Test accounts', options: [['hidden', 'Hidden'], ['shown', 'Shown'], ['only', 'Only test accounts']] },
];
const open = id => { location.hash = href('landlords', id, 'overview'); };
const SubTabs = ({ on }) => (
  <nav className="ad-subnav" aria-label="Landlords">
    <a href="#landlords" aria-current={on === 'list' ? 'page' : undefined}>All landlords</a>
    <a href="#signups" aria-current={on === 'signups' ? 'page' : undefined}>Sign-ups in progress</a>
  </nav>
);

export function Landlords({ me }) {
  const r = route();
  if (r.id) return <Landlord key={r.id} id={r.id} tab={r.tab || 'overview'} me={me} />;
  return (<>
    <SubTabs on="list" />
    <ListView path="/api/v1/ops/landlords" label="landlords" searchLabel="Organisation, exact owner email, postcode or tenancy reference" filters={FILTERS} defaultSort="-signed_up"
      cols={LANDLORD_COLS} widths={WIDTHS} empty="No landlords have signed up yet. New sign-ups from the website's set-up page appear here."
      row={l => (
        <tr key={l.id} onClick={() => open(l.id)} tabIndex={0} onKeyDown={e => e.key === 'Enter' && open(l.id)}>
          <td><a href={href('landlords', l.id, 'overview')} onClick={e => e.stopPropagation()}><b className="ad-wrap">{l.name}</b></a>
            {l.owner && <div className="ad-muted ad-clip">{l.owner.email || l.owner.name}</div>}
            {(l.test || l.setupInProgress) && <div className="ad-tags">{l.test && <Tag>Test account</Tag>}{l.setupInProgress && <Tag tone="info">Set-up in progress</Tag>}</div>}</td>
          <td><div className="ad-tags"><State kind="plan" v={l.plan} />{l.state !== 'none' && l.state !== 'trialing' && <State kind="state" v={l.state} />}</div></td>
          <td className="ad-num">{num(l.activeTenancies)}</td>
          <td className="ad-num">{l.seatsPaid == null ? <span className="ad-muted">—</span> : <>{num(l.seatsPaid)}{l.seatsHeld !== l.seatsPaid && <div className="ad-muted">{num(l.seatsHeld)} held</div>}</>}</td>
          <td className={'ad-num' + (l.awaitingPayment ? ' ad-warn' : '')}>{num(l.awaitingPayment)}{l.failedSeatPayments > 0 && <div className="ad-late">{l.failedSeatPayments} failed</div>}</td>
          <td className={'ad-num' + (l.arrears ? ' ad-late' : '')}>{num(l.arrears)}{l.arrearsTotal > 0 && <div className="ad-muted">{gbp(l.arrearsTotal)}</div>}</td>
          <td>{label('collection', l.rentCollection)}</td>
          <td>{date(l.signedUp)}</td>
          <td>{l.lastActive ? date(l.lastActive) : <span className="ad-muted">—</span>}</td>
        </tr>
      )} />
  </>);
}

export function Signups() {
  return (<>
    <SubTabs on="signups" />
    <p className="ad-muted">People part-way through the website's set-up. There's no email until they verify the code, and it's masked after that. Unfinished set-ups are deleted 30 days after they were last used.</p>
    <ListView path="/api/v1/ops/onboarding-drafts" label="sign-ups in progress" searchLabel="Search (not available here)" defaultSort="-updated"
      filters={[{ name: 'plan', label: 'Plan', options: [['trial', 'Trial'], ['basic', 'Basic'], ['premium', 'Premium']] }, { name: 'step', label: 'Step reached', options: opts('step') }]}
      cols={[{ label: 'Plan', grow: 0.8 }, { label: 'Email', grow: 1.6 }, { label: 'Tenancies typed', grow: 0.8, sort: 'tenancies' }, { label: 'Step reached', grow: 1.2 }, { label: 'Started', grow: 1, sort: 'started' }, { label: 'Last updated', grow: 1.2, sort: 'updated' }]}
      widths={['3em', '70%', '2em', '60%', '70%', '70%']} empty="Nobody is part-way through the set-up right now."
      row={d => <tr key={d.id}><td><State kind="plan" v={d.plan} /></td><td>{d.email || <span className="ad-muted">Not verified yet</span>}</td><td className="ad-num">{num(d.tenancies)}</td><td>{label('step', d.step)}</td><td>{date(d.startedAt)}</td><td>{when(d.updatedAt)}</td></tr>} />
  </>);
}

/* ---------- the landlord's record ---------- */
const TABS = [['overview', 'Overview'], ['tenancies', 'Tenancies'], ['billing', 'Billing and seats'], ['activity', 'Activity'], ['support', 'Support'], ['notes', 'Notes']];
const HeadSkeleton = () => (
  <Wait q={{}} label="the landlord">
    <header className="ad-rec-head" aria-hidden="true"><span className="ad-back"><Text w="6em" /></span><div className="ad-rec-title"><h2><Text w="14em" /></h2></div><p className="ad-muted"><Text w="20em" /></p></header>
    <AdSkTiles n={4} />
  </Wait>
);
function Landlord({ id, tab, me }) {
  const q = useLoad(`/api/v1/ops/landlords/${id}`), { data: l, err, load } = q;
  const [form, setForm] = useState(null), [msg, setMsg] = useState(''), [e2, setE2] = useState('');
  if (!l) return (<><Err>{err}</Err>{err ? <Wait q={q} label="the landlord" /> : <HeadSkeleton />}</>);
  const tabs = TABS.filter(([k]) => (k !== 'billing' || l.can.billing) && (k !== 'notes' || l.can.notes));
  const run = async (fn, text) => { setE2(''); setMsg(''); try { const r = await fn(); setForm(null); setMsg(typeof text === 'function' ? text(r) : text); load(); } catch (x) { setE2(x.message); } };
  const P = `/api/v1/ops/landlords/${id}`;
  return (<>
    <RecordHead back={['#landlords', 'Landlords']} title={l.name}
      badges={<><State kind="plan" v={l.plan} />{l.state !== 'none' && <State kind="state" v={l.state} />}{l.test && <Tag>Test account</Tag>}{l.setupInProgress && <Tag tone="info">Set-up in progress</Tag>}</>}
      sub={`Signed up ${date(l.signedUp)}${l.facts.ownerName ? ` · owner ${l.facts.ownerName}` : ''}`}
      actions={<>
        {l.can.resendVerification && <Button size="sm" variant="secondary" onClick={() => run(() => api('POST', `${P}/resend-verification`), 'Verification email sent to the owner.')}>Resend verification email</Button>}
        {l.can.resyncSeats && <Button size="sm" variant="tertiary" onClick={() => run(() => api('POST', `${P}/resync-seats`), r => r.skipped ? `Not changed: ${r.skipped === true ? 'no paid plan' : r.skipped}.` : r.unchanged ? `Seats already match: ${r.quantity}.` : `Seats set to ${r.quantity}.`)}>Re-sync seats</Button>}
        {l.can.endSessions && <Button size="sm" variant="tertiary" onClick={() => setForm('end')}>End all sessions</Button>}
        {l.can.markTest && <Button size="sm" variant="tertiary" onClick={() => setForm('test')}>{l.test ? 'Not a test account' : 'Mark as test account'}</Button>}
      </>} />
    {form === 'end' && <ReasonForm label="Why sign them out everywhere?" fields={me.roles.some(r => ['manager', 'owner'].includes(r)) ? [] : [{ name: 'caseId', label: 'Case reference (support needs one)' }]} submitLabel="End all sessions" onCancel={() => setForm(null)}
      onSubmit={v => run(() => api('POST', `${P}/end-sessions`, { reason: v.reason, caseId: v.caseId }), r => `Signed out of ${r.ended} session${r.ended === 1 ? '' : 's'}. The owner was emailed.`)} />}
    {form === 'test' && <ReasonForm label={l.test ? 'Why is this a real customer?' : 'Why is this a test account?'} submitLabel={l.test ? 'Mark as real' : 'Mark as test'} onCancel={() => setForm(null)}
      onSubmit={v => run(() => api('POST', `${P}/mark-test`, { test: !l.test, reason: v.reason }), l.test ? 'Counted as a real customer.' : 'Marked as a test account: left out of analytics.')} />}
    <Ok>{msg}</Ok><Err>{e2}</Err>
    <Tiles items={[
      [num(l.activeTenancies), 'Active tenancies', false, l.tenancies > l.activeTenancies ? `${num(l.tenancies - l.activeTenancies)} more not active` : undefined],
      [l.seatsPaid == null ? null : num(l.seatsPaid), 'Seats paid', false, l.seatsPaid == null ? (l.plan === 'trial' ? 'Trial: no seats' : 'No paid plan') : `${num(l.seatsHeld)} held`],
      [num(l.awaitingPayment), 'Awaiting payment', l.awaitingPayment > 0, l.failedSeatPayments ? `${l.failedSeatPayments} failed` : undefined],
      'arrearsTotal' in l ? [gbp(l.arrearsTotal), 'Arrears (client money)', l.arrearsTotal > 0, `${num(l.arrears)} tenanc${l.arrears === 1 ? 'y' : 'ies'}`] : [num(l.arrears), 'Tenancies in arrears', l.arrears > 0],
    ]} />
    <RecordTabs tabs={tabs} tab={tab} page="landlords" id={id} label={`${l.name} sections`} />
    {tab === 'overview' && <Overview l={l} />}
    {tab === 'tenancies' && <TenanciesTab id={id} />}
    {tab === 'billing' && l.can.billing && <BillingTab id={id} money={l.can.money} />}
    {tab === 'activity' && <ActivityTab id={id} />}
    {tab === 'support' && <SupportTab path={`${P}/support`} me={me} />}
    {tab === 'notes' && l.can.notes && <Notes subject={`landlord:${id}`} />}
  </>);
}

function Overview({ l }) {
  const [contact, setContact] = useState(null), [ask, setAsk] = useState(null), [err, setErr] = useState('');
  const show = async () => { setErr(''); try { setContact(await api('GET', `/api/v1/ops/landlords/${l.id}/contact`)); setAsk(null); } catch (x) { if (x.status === 428) setAsk(x.data); else setErr(x.message); } };
  const f = l.facts;
  return (<>
    <section className="ad-section">
      <h3 className="ad-h3">Facts</h3>
      <Facts items={[
        ['Owner', f.ownerName || '—'],
        ['Email', <span key="e" className="ad-inline">{contact ? <>{contact.email} <span className="ad-muted">(shown for {contact.purpose} until {when(contact.until).split(', ')[1]})</span></> : f.email || '—'}{!contact && f.email && l.can.contact && <Button size="sm" variant="tertiary" onClick={show}>Show</Button>}</span>],
        ['Email verified', f.verified ? 'Yes' : 'No'], ['Authenticator', f.mfa ? 'Set up' : 'Not set up'], ['Google sign-in', f.google ? 'Linked' : 'Not linked'],
        ['Terms accepted', f.terms ? `Version ${f.terms}` : '—'], ['Trial ends', date(f.trialEnds)], ['Period ends', date(f.periodEnd)], ['Last active', l.lastActive ? when(l.lastActive) : '—'],
        ['Account', 'Active'], ['Rent collection', label('collection', l.rentCollection)],
      ]} />
      <Err>{err}</Err>
      {ask && <PurposePrompt subjectKind="landlord" subjectId={l.id} what="the owner's contact details" purposes={ask.purposes} onDone={show} onCancel={() => setAsk(null)} />}
    </section>
    <section className="ad-section">
      <h3 className="ad-h3">People</h3>
      <StaffTable label="People" cols={[{ label: 'Name', grow: 1.4 }, 'Role', { label: 'Email', grow: 1.4 }, 'Authenticator', 'Joined']} empty="No owner account yet."
        rows={l.people.map(p => <tr key={p.id}><td>{p.name}</td><td>Owner</td><td>{p.email}{p.verified ? '' : <div className="ad-muted">Not verified</div>}</td><td>{p.mfa ? 'Set up' : 'Not set up'}</td><td>{date(p.joined)}</td></tr>)} />
    </section>
    {l.access.length > 0 && <section className="ad-section"><h3 className="ad-h3">Recent staff access with a purpose</h3>
      <StaffTable label="Staff access" cols={['When', 'Who', 'Purpose', 'Reference']} rows={l.access.map((a, i) => <tr key={i}><td>{when(a.at)}</td><td>{a.by}</td><td>{a.label}</td><td className="ad-muted">{a.ref || '—'}</td></tr>)} /></section>}
  </>);
}

function TenanciesTab({ id }) {
  const q = useLoad(`/api/v1/ops/landlords/${id}/tenancies`), { data, err } = q;
  const cols = [{ label: 'Address', grow: 2.2 }, 'Reference', { label: 'Status', grow: 1.1 }, { label: 'Tenant', grow: 1.2 }, 'Rent', ...(data?.items?.some(x => 'balance' in x) ? ['Balance'] : []), 'Starts'];
  return (<>
    <Err>{err}</Err>
    <Wait q={q} label="tenancies"><AdSkTable cols={['Address', 'Reference', 'Status', 'Tenant', 'Rent', 'Starts']} rows={4} /></Wait>
    {data && <StaffTable label="Tenancies" cols={cols} empty="No tenancies yet."
      rows={data.items.map(t => <tr key={t.id} onClick={() => t.tenant && (location.hash = href('tenants', t.id, 'overview'))} tabIndex={t.tenant ? 0 : -1} onKeyDown={e => e.key === 'Enter' && t.tenant && (location.hash = href('tenants', t.id, 'overview'))}>
        <td><b className="ad-wrap">{t.address}</b><div className="ad-muted">{t.postcode}</div></td><td>{t.ref || '—'}</td>
        <td><State kind="tenancy" v={t.status} />{t.seatPaymentFailed && <div className="ad-late">Seat payment failed</div>}</td><td>{t.tenant || <span className="ad-muted">No tenant yet</span>}</td>
        <td>{t.rent == null ? '—' : gbp(t.rent)}</td>{'balance' in t && <td className={t.balance > 0 ? 'ad-late' : ''}>{gbp(t.balance)}</td>}<td>{date(t.start)}</td></tr>)} />}
  </>);
}

function BillingTab({ id, money }) {
  const q = useLoad(`/api/v1/ops/landlords/${id}/billing`), { data: b, err } = q;
  return (<>
    <Err>{err}</Err>
    <Wait q={q} label="billing and seats"><AdSkSection title="Seat payments"><AdSkTable cols={['Tenancy', 'State', 'Attempt', 'Amount', 'Started']} rows={2} /></AdSkSection></Wait>
    {b && <>
      <section className="ad-section">
        <h3 className="ad-h3">Subscription</h3>
        <Facts items={[['Plan', label('plan', b.plan)], ['State', label('state', b.state)], ['Trial ends', date(b.trialEnds)], ['Period ends', date(b.periodEnd)], ['Grace ends', date(b.graceEnds)],
          ['Seats paid', b.seatsPaid == null ? '—' : num(b.seatsPaid)], ['Seats held', b.seatsHeld == null ? '—' : `${num(b.seatsHeld)} (${num(b.activeTenancies)} active tenancies)`],
          ...(money ? [['MRR from seats', `${gbp(b.mrr)} (estimate; Stripe invoices are the record)`]] : []), ['Stripe', b.stripe.subscription ? 'Subscription linked (test mode)' : 'No Stripe subscription']]} />
        <p className="ad-muted">Each tenancy that starts on a paid plan needs a paid seat (charge on activation). A seat payment that waits for the bank keeps the tenancy in set-up until it's paid.</p>
      </section>
      <section className="ad-section">
        <h3 className="ad-h3">Seat payments</h3>
        <StaffTable label="Seat payments" cols={[{ label: 'Tenancy', grow: 2 }, { label: 'State', grow: 1.2 }, { label: 'Attempt', grow: 0.6 }, ...(money ? ['Amount'] : []), 'Started', { label: 'Details', grow: 1.6 }]} empty="No seat payments in progress."
          rows={b.buys.map(x => <tr key={x.tenancyId}><td><b className="ad-wrap">{x.address}</b><div className="ad-muted">{label('tenancy', x.tenancyStatus)}</div></td><td><State kind="buy" v={x.state} /></td><td className="ad-num">{x.attempt}</td>
            {money && <td>{x.amount == null ? '—' : gbp(x.amount)}</td>}<td>{when(x.at)}</td><td className="ad-muted">{x.error || (x.state === 'awaiting' && x.expiresAt ? `Waits for the landlord until ${when(x.expiresAt)}` : x.invoice ? `Invoice ${x.invoice}` : '—')}</td></tr>)} />
      </section>
      <section className="ad-section">
        <h3 className="ad-h3">Invoices</h3>
        <StaffTable label="Invoices" cols={['Invoice', 'Date', ...(money ? ['Amount'] : []), 'Status']} empty="No invoices yet."
          rows={b.invoices.map(i => <tr key={i.id}><td>{i.id}</td><td>{date(i.date)}</td>{money && <td>{gbp(i.amount)}</td>}<td><State kind="status" v={i.status} /></td></tr>)} />
      </section>
      {b.events.length > 0 && <section className="ad-section"><h3 className="ad-h3">Billing events</h3>
        <StaffTable label="Billing events" cols={['Received', { label: 'Event', grow: 1.6 }, 'Outcome']} rows={b.events.map((e, i) => <tr key={i}><td>{when(e.at)}</td><td>{e.type}</td><td>{label('status', e.outcome)}</td></tr>)} /></section>}
    </>}
  </>);
}

const ACTION_WORDS = { 'note.add': 'Added a note', 'note.delete': 'Deleted a note', 'access.open': 'Opened with a purpose', 'landlord.contact': 'Viewed contact details', 'landlord.resend_verification': 'Resent the verification email',
  'landlord.end_sessions': 'Ended all sessions', 'landlord.resync_seats': 'Re-synced seats', 'landlord.mark_test': 'Marked as a test account', 'landlord.unmark_test': 'Marked as a real customer', 'tenant.contact': "Viewed a tenant's contact details",
  'tenant.resend_invitation': 'Resent an invitation', 'tenant.end_sessions': "Ended a tenant's sessions", 'hold.apply': 'Applied a hold', 'case.open': 'Opened a case' };
export function ActivityTab({ id }) {
  const q = useLoad(`/api/v1/ops/landlords/${id}/activity`), { data, err } = q;
  return (<>
    <Err>{err}</Err>
    <p className="ad-muted">Staff actions and the account's own trail, newest first. Message contents are never shown here.</p>
    <Wait q={q} label="activity"><ul className="ad-timeline" aria-hidden="true">{[0, 1, 2].map(i => <li key={i}><Text w="30%" /><p><Text w="80%" /></p></li>)}</ul></Wait>
    {data && (data.items.length ? <ol className="ad-timeline">{data.items.map((a, i) => <li key={i} className={a.kind === 'staff' ? 'k-staff' : ''}>
      <span className="ad-muted">{when(a.at)} · {a.kind === 'staff' ? a.by : 'Account'}</span>
      <p>{a.kind === 'staff' ? (ACTION_WORDS[a.action] || label('status', a.action)) + (a.text ? `: ${a.text}` : '') : a.text}</p></li>)}</ol> : <p className="ad-muted ad-empty">No activity recorded yet.</p>)}
  </>);
}

const CONV_WORD = { open: 'New', waiting_us: 'Waiting on us', waiting_customer: 'Waiting on customer', solved: 'Solved', closed: 'Closed' };
export function SupportTab({ path, me }) {
  const q = useLoad(path), { data, err, load } = q;
  const [open, setOpen] = useState(null);
  return (<>
    <Err>{err}</Err>
    <Wait q={q} label="cases"><AdSkTable cols={['', 'Case', 'Team', 'Status', 'Opened']} rows={2} /></Wait>
    {data && <>
      <StaffTable label="Cases" cols={[{ label: 'Priority', grow: 0.5 }, { label: 'Case', grow: 3 }, 'Team', 'Status', 'Opened']} empty="No cases you can see."
        rows={data.cases.map(c => <tr key={c.id} onClick={() => setOpen(c.id)} tabIndex={0} onKeyDown={e => e.key === 'Enter' && setOpen(c.id)}><td><Pri p={c.priority} /></td><td>{c.title}</td><td>{label('team', c.team)}</td><td>{STATUS[c.status]}</td><td>{date(c.createdAt)}</td></tr>)} />
      {data.hidden > 0 && <p className="ad-muted">{data.hidden} more case{data.hidden === 1 ? '' : 's'} in other teams' queues.</p>}
      {data.conversations && <>
        <h3 className="ad-h3 ad-gap">Conversations</h3>
        <StaffTable label="Conversations" cols={[{ label: 'Priority', grow: 0.5 }, { label: 'Conversation', grow: 3 }, 'Status', 'Opened']} empty="No support conversations."
          rows={data.conversations.map(c => <tr key={c.id} onClick={() => { location.hash = href('support', 'inbox', c.id); }} tabIndex={0} onKeyDown={e => e.key === 'Enter' && (location.hash = href('support', 'inbox', c.id))}>
            <td><Pri p={c.priority} /></td><td><a href={href('support', 'inbox', c.id)} onClick={e => e.stopPropagation()}>{c.subject}</a><div className="ad-muted">{c.ref}</div></td><td>{CONV_WORD[c.status] || label('status', c.status)}</td><td>{date(c.createdAt)}</td></tr>)} />
      </>}
    </>}
    {open && <CaseView id={open} me={me} onClose={() => setOpen(null)} onChanged={load} />}
  </>);
}
