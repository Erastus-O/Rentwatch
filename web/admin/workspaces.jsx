// The console's workspaces, per Rent Watch backend and operations, section 01. Each page only loads what the
// signed-in staff member's role allows; the server enforces the same.
import { useState } from 'react';
import { Checkbox } from '@nokgridcore/ui/checkbox';
import { Tab } from '@nokgridcore/ui/tab';
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { StaffTable } from './table.jsx';
import { Button } from '@nokgridcore/ui/button';
import { Input } from '@nokgridcore/ui/input';
import { Select } from '@nokgridcore/ui/select';
import { Option } from '@nokgridcore/ui/option';
import { Icon } from '@nokgridcore/ui/icon';
import { api, when, date, gbp, STATUS, TEAMS, go, useLoad, Err, Ok, Pri, Tag, ReasonForm, CaseList, CaseView, More, Tiles, Facts, Wait, AdSkTiles, AdSkTable, AdSkSection, Text, Bone, Pending } from './shared.jsx';

const Section = ({ title, intro, more, children, actions }) => (
  <section className="ad-section">
    <div className="ad-section-head"><div><h2>{title}</h2>{intro && <p className="ad-muted">{intro}</p>}{more && <More>{more}</More>}</div>{actions}</div>
    {children}
  </section>
);
const Table = ({ cols, rows, empty = 'Nothing to show.' }) => <StaffTable cols={cols} rows={rows} empty={empty} />;
const param = k => new URLSearchParams(location.hash.split('?')[1] || '').get(k);

/* ---------- Today ---------- */
const TODAY_COLS = [{ label: '', grow: 0.35 }, { label: 'Case', grow: 3 }, 'Team', 'Status', 'Due'];
const TODAY_WIDTHS = ['2.4em', ['70%', '90%'], '60%', '60%', '70%'];
// Today while it loads (and while the console starts): tiles, Claim next case, service health and the first case lists.
export const TodaySkeleton = () => (<>
  <AdSkTiles n={4} />
  <div className="ad-actions ad-gap" aria-hidden="true"><Bone className="sk-btn" w={168} /></div>
  <AdSkSection title="Service health" intro><AdSkTiles n={4} /></AdSkSection>
  <AdSkSection title="My cases"><AdSkTable cols={TODAY_COLS} rows={1} widths={TODAY_WIDTHS} /></AdSkSection>
  <AdSkSection title="Urgent and unassigned"><AdSkTable cols={TODAY_COLS} rows={2} widths={TODAY_WIDTHS} /></AdSkSection>
</>);
export function Today({ me }) {
  const q = useLoad('/api/v1/ops/today'), { data: t, err, load } = q;
  const [open, setOpen] = useState(null), [msg, setMsg] = useState(''), [e2, setE2] = useState('');
  const claimNext = async () => { setMsg(''); setE2(''); try { const c = await api('POST', '/api/v1/ops/claim-next'); setMsg(`Claimed: ${c.title}`); setOpen(c.id); load(); } catch (x) { setE2(x.message); } };
  const list = (rows, empty) => <Table cols={TODAY_COLS} empty={empty}
    rows={rows.map(c => <tr key={c.id} onClick={() => setOpen(c.id)} tabIndex={0} onKeyDown={e => e.key === 'Enter' && setOpen(c.id)}><td><Pri p={c.priority} /></td><td><b>{c.title}</b><div className="ad-muted ad-clip">{c.reason}</div></td><td>{c.team}</td><td>{STATUS[c.status]}</td><td className={c.breached ? 'ad-late' : ''}>{when(c.dueAt)}</td></tr>)} />;
  return (<>
    <Err>{err}</Err>
    <Wait q={q} label="today's work"><TodaySkeleton /></Wait>
    {t && <>
      <Tiles items={[[t.unassignedUrgent.length, 'Urgent, unassigned', t.unassignedUrgent.length > 0], [t.breached.length, 'Past their target', t.breached.length > 0], [t.mine.length, 'My open cases'], [t.pendingApprovals, 'Waiting for a second person']]} />
      <div className="ad-actions ad-gap"><Button onClick={claimNext}><Icon name="Inbox" size="sm" aria-hidden="true" /> Claim next case</Button></div>
      <Ok>{msg}</Ok><Err>{e2}</Err>
      {t.health && <Section title="Service health" intro="Details under Controls → Failed jobs.">
        <Tiles items={[[t.health.failedMessages, 'Failed messages (7 days)', t.health.failedMessages > 0], [t.health.stuckMessages, 'Messages waiting over 15 min', t.health.stuckMessages > 0], [t.health.failedStripeEvents, 'Stripe events failed or quarantined', t.health.failedStripeEvents > 0], [t.health.waitingStripeEvents, 'Stripe events not yet processed']]} />
      </Section>}
      <Section title="My cases">{list(t.mine, 'No cases assigned to you.')}</Section>
      <Section title="Urgent and unassigned">{list(t.unassignedUrgent, 'None. Good.')}</Section>
      {t.breached.length > 0 && <Section title="Past their target">{list(t.breached, '')}</Section>}
      <Section title="Oldest open cases">{list(t.ageing, 'Nothing open.')}</Section>
      {t.holdsToReview.length > 0 && <Section title="Holds open more than 7 days" intro="Release needs a second person.">
        <Table cols={['Type', 'Reason', 'Opened', '']} rows={t.holdsToReview.map(h => <tr key={h.id}><td><Tag tone="warning">{h.type.replace('_', ' ')}</Tag></td><td>{h.reason}</td><td>{when(h.openedAt)}</td><td><a href={`#rent?t=${h.tenancyId}`}>Open tenancy</a></td></tr>)} />
      </Section>}
      {t.summary && <Section title="Workload by team"><Table cols={['Team', 'Priority', 'Open']} rows={t.summary.map(r => <tr key={r.team + r.priority}><td>{r.team}</td><td><Pri p={r.priority} /></td><td>{r.n}</td></tr>)} /></Section>}
    </>}
    {open && <CaseView id={open} me={me} onClose={() => setOpen(null)} onChanged={load} />}
  </>);
}

/* ---------- Queues ---------- */
export function Queues({ me }) {
  const [f, setF] = useState({ team: '', priority: '', owner: '' });
  return (<>
    <div className="ad-filters">
      <Select label="Team" placeholder="All my teams" value={f.team} onValueChange={v => setF(x => ({ ...x, team: v }))}>{[['', 'All my teams'], ...TEAMS.map(t => [t, t])].map(([v, l]) => <Option key={v || 'all'} value={v} label={l}>{l}</Option>)}</Select>
      <Select label="Priority" placeholder="Any" value={f.priority} onValueChange={v => setF(x => ({ ...x, priority: v }))}>{['', 'P0', 'P1', 'P2', 'P3'].map(p => <Option key={p || 'any'} value={p} label={p || 'Any'}>{p || 'Any'}</Option>)}</Select>
      <Select label="Owner" placeholder="Anyone" value={f.owner} onValueChange={v => setF(x => ({ ...x, owner: v }))}>{[['', 'Anyone'], ['me', 'Me'], ['none', 'Unassigned']].map(([v, l]) => <Option key={v || 'any'} value={v} label={l}>{l}</Option>)}</Select>
    </div>
    <CaseList me={me} filters={f} />
  </>);
}

/* ---------- People and organisations ---------- */
export function People() {
  const [q, setQ] = useState(''), [res, setRes] = useState(null), [err, setErr] = useState(''), [org, setOrg] = useState(null), [busy, setBusy] = useState(false);
  const search = async e => { e?.preventDefault(); if (busy) return; setErr(''); setOrg(null); setBusy(true); try { setRes(await api('GET', '/api/v1/ops/search?q=' + encodeURIComponent(q))); } catch (x) { setErr(x.message); } setBusy(false); };
  const openOrg = async id => { setErr(''); try { setOrg(await api('GET', `/api/v1/ops/orgs/${id}`)); } catch (x) { setErr(x.message); } };
  return (<>
    <form className="ad-search" onSubmit={search}>
      <Input label="Exact email or reference, company, or address" value={q} onChange={e => setQ(e.target.value)} />
      <Button type="submit" disabled={busy} aria-busy={busy || undefined}><Icon name="Search" size="sm" aria-hidden="true" /> <Pending busy={busy} pending="Searching…">Search</Pending></Button>
    </form>
    <p className="ad-muted">Verify the person's identity before discussing any record.</p>
    <More>Emails are masked unless you searched for the exact address. Records are never merged by email.</More>
    <Err>{err}</Err>
    {res && <Table cols={['Record', 'Details', 'Roles', '']} empty="No match within your access."
      rows={res.results.map(r => <tr key={r.kind + r.id}><td><b>{r.title}</b>{r.email && <div className="ad-muted">{r.email}</div>}</td><td>{r.detail}</td><td>{r.badges.map(b => <Tag key={b}>{b}</Tag>)}</td>
        <td className="ad-row-actions">{r.kind === 'organisation' && <Button size="sm" variant="tertiary" onClick={() => openOrg(r.id)}>Open</Button>}
          {r.orgId && <Button size="sm" variant="tertiary" onClick={() => openOrg(r.orgId)}>Organisation</Button>}
          {r.tenancyId && <Button size="sm" variant="tertiary" onClick={() => go(`rent?t=${r.tenancyId}`)}>Tenancy</Button>}</td></tr>)} />}
    {org && <Section title={org.name} intro={`Organisation since ${date(org.createdAt)}`}>
      <Tiles items={[[org.tenancies.length, 'Tenancies'], [org.people.length, 'People']]} />
      <Facts items={[['Subscription', org.subscription ? `${org.subscription.state}${org.subscription.plan ? ' · ' + org.subscription.plan : ''}` : 'None'], ['Rent collection', org.receiving?.state || 'Not set up']]} />
      <h3>People</h3>
      <Table cols={['Name', 'Role', 'Email']} rows={org.people.map(p => <tr key={p.id}><td>{p.name}</td><td><Tag>{p.role === 'owner' ? 'Landlord' : 'Tenant'}</Tag></td><td>{p.email}{p.verified ? '' : ' (not verified)'}</td></tr>)} />
      <h3>Tenancies</h3>
      <Table cols={['Address', 'Reference', 'Status', '']} rows={org.tenancies.map(t => <tr key={t.id}><td>{t.address}</td><td>{t.ref}</td><td>{t.status}</td><td><a href={`#rent?t=${t.id}`}>Open</a></td></tr>)} />
    </Section>}
  </>);
}

/* ---------- Properties and rent ---------- */
export function Rent({ me }) {
  const tid = param('t');
  const [q, setQ] = useState(''), [res, setRes] = useState(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const search = async e => { e?.preventDefault(); if (busy) return; setErr(''); setBusy(true); try { const r = await api('GET', '/api/v1/ops/search?q=' + encodeURIComponent(q)); setRes(r.results.filter(x => x.tenancyId)); } catch (x) { setErr(x.message); } setBusy(false); };
  return (<>
    <form className="ad-search" onSubmit={search}>
      <Input label="Tenancy reference, address or postcode" value={q} onChange={e => setQ(e.target.value)} />
      <Button type="submit" disabled={busy} aria-busy={busy || undefined}><Icon name="Search" size="sm" aria-hidden="true" /> <Pending busy={busy} pending="Finding…">Find</Pending></Button>
    </form>
    <Err>{err}</Err>
    {res && !tid && <Table cols={['Tenancy', 'Details', '']} empty="No tenancy found." rows={res.map(r => <tr key={r.kind + r.id}><td><b>{r.title}</b></td><td>{r.detail}</td><td><a href={`#rent?t=${r.tenancyId}`}>Open</a></td></tr>)} />}
    {tid && <TenancyView key={tid} id={tid} me={me} />}
  </>);
}
function TenancyView({ id, me }) {
  const q = useLoad(`/api/v1/ops/tenancies/${id}`), { data: t, err, load } = q;
  const [form, setForm] = useState(null), [msg, setMsg] = useState(''), [open, setOpen] = useState(null);
  if (!t) return (<>
    <Err>{err}</Err>
    <Wait q={q} label="the tenancy">
      <AdSkSection intro><AdSkTiles n={2} /><dl className="ad-facts ad-facts-wide" aria-hidden="true">{[0, 1].map(i => <div key={i}><dt><Text w="60%" /></dt><dd><Text w="40%" /></dd></div>)}</dl></AdSkSection>
      <AdSkSection title="Holds" intro><AdSkTable cols={['Type', 'Reason', 'Opened', 'State', '']} rows={1} /></AdSkSection>
      <AdSkSection title="Ledger" intro><AdSkTable cols={['Date', 'Item', 'Source', 'Amount', 'Balance']} rows={6} /></AdSkSection>
    </Wait>
  </>);
  const done = text => { setForm(null); setMsg(text); load(); };
  return (<>
    <Section title={t.address} intro={`${t.postcode || ''} · ref ${t.ref || '—'} · landlord ${t.landlord} · ${t.status}`}
      actions={t.canAct && <div className="ad-actions"><Button size="sm" variant="secondary" onClick={() => setForm('hold')}>Apply hold</Button><Button size="sm" variant="tertiary" onClick={() => setForm('review')}>Request review</Button><a className="ad-link" href={`/api/tenancies/${t.id}/statement.csv`} onClick={e => { e.preventDefault(); setMsg('Statements are generated from the landlord or tenant account; staff export comes later.'); }}>Statement</a></div>}>
      <Tiles items={[[gbp(t.balance), t.balance > 0 ? 'Outstanding' : 'Balance', t.balance > 0], [gbp(t.rent), 'Monthly rent']]} />
      <Facts items={[['Tenant', t.tenant ? `${t.tenant.name}${t.tenant.email ? ' · ' + t.tenant.email : ''}` : 'No tenant recorded'], ['Contact', t.tenant?.contactPaused ? 'Paused' : 'Normal']]} />
      {form === 'hold' && <ReasonForm label="Why this account needs a hold" submitLabel="Apply hold" onCancel={() => setForm(null)} onSubmit={async v => { await api('POST', `/api/v1/ops/tenancies/${t.id}/holds`, { reason: v.reason }); done('Hold applied.'); }} />}
      {form === 'review' && <ReasonForm label="What needs reviewing" fields={[{ name: 'title', label: 'Title' }, { name: 'priority', label: 'Priority', value: 'P2', options: [['P1', 'P1'], ['P2', 'P2'], ['P3', 'P3']] }]} submitLabel="Open review case" onCancel={() => setForm(null)}
        onSubmit={async v => { const c = await api('POST', `/api/v1/ops/tenancies/${t.id}/review`, { title: v.title, reason: v.reason, priority: v.priority || 'P2' }); done(`Review case opened.`); setOpen(c.id); }} />}
      <Ok>{msg}</Ok>
    </Section>
    <Section title="Holds" intro="Lifting a protected hold needs a second person." more="Only the assigned specialist asks to lift a protected hold; a second person approves. A payment-report hold clears only when the payment is matched.">
      <Table cols={['Type', 'Reason', 'Opened', 'State', '']} empty="No holds."
        rows={t.holds.map(h => <tr key={h.id}><td><Tag tone={h.cleared ? 'neutral' : 'warning'}>{h.type.replace('_', ' ')}</Tag></td><td>{h.reason}</td><td>{when(h.openedAt)} · {h.by}</td><td>{h.cleared || 'Active'}</td>
          <td>{!h.cleared && t.canAct && (h.type === 'payment_report' ? <span className="ad-why">Released by matching the payment (Finance)</span> : form === 'release:' + h.id
            ? <ReasonForm label="Why the hold can be released" submitLabel="Ask for approval" onCancel={() => setForm(null)} onSubmit={async v => { await api('POST', `/api/v1/ops/holds/${h.id}/release`, { reason: v.reason }); done('Release requested. A second person approves it under Approvals.'); }} />
            : <Button size="sm" variant="tertiary" onClick={() => setForm('release:' + h.id)}>Request release</Button>)}</td></tr>)} />
    </Section>
    {t.reports.length > 0 && <Section title="Payments the tenant reported"><Table cols={['Amount', 'Paid on', 'Reference', 'State']} rows={t.reports.map(r => <tr key={r.id}><td>{gbp(r.amount)}</td><td>{date(r.paidOn)}</td><td>{r.reference || '—'}</td><td>{r.state}</td></tr>)} /></Section>}
    <Section title="Ledger" intro="Balances are never edited directly: corrections reverse an entry with a reason.">
      <Table cols={['Date', 'Item', 'Source', 'Amount', 'Balance']} rows={t.ledger.slice(0, form === 'ledger' ? 60 : 12).map(e => <tr key={e.id} className={e.reversed ? 'ad-rev' : ''}><td>{date(e.date)}</td><td>{e.type}{e.ref ? ` · ${e.ref}` : ''}</td><td className="ad-muted">{e.source}</td><td>{gbp(e.amount)}</td><td>{gbp(e.running)}</td></tr>)} />
      {t.ledger.length > 12 && form !== 'ledger' && <div className="ad-gap"><Button size="sm" variant="tertiary" onClick={() => setForm('ledger')}>Show all {t.ledger.length} entries</Button></div>}
    </Section>
    {t.plans.length > 0 && <Section title="Repayment plans"><Table cols={['Version', 'By', 'Extra a month', 'First', 'Review', 'Status']} rows={t.plans.map(p => <tr key={p.version}><td>v{p.version}</td><td>{p.by}</td><td>{gbp(p.extra)}</td><td>{date(p.first)}</td><td>{date(p.review)}</td><td>{p.status}</td></tr>)} /></Section>}
    <Section title="Delivery history" intro="What was sent and what happened. Message contents are not shown.">
      <Table cols={['When', 'Message', 'Channel', 'Result']} empty="Nothing sent yet." rows={t.deliveries.map((m, i) => <tr key={i}><td>{when(m.at)}</td><td>{m.kind}</td><td>{m.channel || '—'}</td><td>{m.status}{m.error ? <div className="ad-muted">{m.error}</div> : null}</td></tr>)} />
    </Section>
    {t.cases.length > 0 && <Section title="Cases for this tenancy"><Table cols={['', 'Case', 'Team', 'Status']} rows={t.cases.map(c => <tr key={c.id} onClick={() => setOpen(c.id)} tabIndex={0}><td><Pri p={c.priority} /></td><td>{c.title}</td><td>{c.team}</td><td>{STATUS[c.status]}</td></tr>)} /></Section>}
    {open && <CaseView id={open} me={me} onClose={() => setOpen(null)} onChanged={load} />}
  </>);
}

/* ---------- Developments ---------- */
export function Developments() {
  const reqs = useLoad('/api/v1/ops/developer-requests'), { data, err, load } = reqs;
  const orgs = useLoad('/api/v1/ops/dev-orgs');
  const [form, setForm] = useState(null), [msg, setMsg] = useState(''), [e2, setE2] = useState(''), [support, setSupport] = useState(null);
  const label = { approve: 'Approve', changes: 'Request changes', decline: 'Decline' };
  const done = text => { setForm(null); setMsg(text); load(); orgs.load(); };
  const orgAct = async (fn, text) => { setMsg(''); setE2(''); try { await fn(); done(text); } catch (x) { setE2(x.message); } };
  return (<>
    <p className="ad-muted">Verify incorporation and the applicant's authority; a registry match alone can't approve.</p>
    <More>Approving creates the organisation and sends a single-use invitation that expires in 48 hours. A correction request goes only to the applicant and keeps the application.</More>
    <Err>{err || e2}</Err><Ok>{msg}</Ok>
    <Section title="Access requests">
      <Wait q={reqs} label="access requests"><AdSkTable cols={['Company', 'Applicant', 'Stage', 'Received', 'Status', '']} rows={2} widths={[['70%', '50%'], ['80%', '60%'], '50%', '60%', '4em', '']} /></Wait>
      {data && <Table cols={['Company', 'Applicant', 'Stage', 'Received', 'Status', '']} empty="No applications."
        rows={data.map(d => <tr key={d.id}><td><b>{d.company}</b>{d.companyNumber && <div className="ad-muted">Company no. {d.companyNumber}</div>}</td><td>{d.name} · {d.role}<div className="ad-muted">{d.email}</div></td><td>{d.stage}</td><td>{when(d.createdAt)}</td>
          <td><Tag tone={d.status === 'approved' ? 'success' : d.status === 'declined' ? 'error' : d.status === 'corrections' ? 'warning' : 'info'}>{d.status}</Tag></td>
          <td>{['pending', 'corrections'].includes(d.status) && (form?.id === d.id
            ? <ReasonForm label={form.decision === 'changes' ? 'What the applicant must correct (sent to them)' : 'Reason (recorded with the decision)'} fields={form.decision === 'approve' ? [{ name: 'source', label: 'Verification evidence (for example Companies House officer record)' }, { name: 'checkedOn', label: 'Date checked', type: 'date' }] : []}
              submitLabel={label[form.decision]} onCancel={() => setForm(null)}
              onSubmit={async v => { await api('POST', `/api/v1/ops/developer-requests/${d.id}/decide`, { decision: form.decision, note: v.reason, source: v.source, checkedOn: v.checkedOn }); done(`${d.company}: ${form.decision === 'approve' ? 'approved; organisation created and invitation sent' : form.decision === 'changes' ? 'correction request sent to the applicant' : 'declined'}.`); }} />
            : <div className="ad-row-actions">{Object.entries(label).map(([k, l]) => <Button key={k} size="sm" variant={k === 'approve' ? 'secondary' : 'tertiary'} onClick={() => setForm({ id: d.id, decision: k })}>{l}</Button>)}</div>)}</td></tr>)} />}
    </Section>
    <Section title="Developer organisations" intro="Support access needs a reason, a scope, an expiry and a second person's approval." more="Suspending an organisation stops developer access only; nothing else the people hold is touched. Verification staff see no project financials.">
      <Err>{orgs.err}</Err>
      <Wait q={orgs} label="developer organisations"><AdSkTable cols={['Organisation', 'Status', 'Plan', 'Members', 'Projects', '']} rows={2} /></Wait>
      {orgs.data && <Table cols={['Organisation', 'Status', 'Plan', 'Members', 'Projects', '']} empty="No organisations yet."
        rows={orgs.data.map(o => <tr key={o.id}><td><b>{o.name}</b>{o.companyNumber && <div className="ad-muted">Company no. {o.companyNumber}</div>}{o.pendingInvite && <div className="ad-muted">Invitation not yet accepted</div>}</td>
          <td><Tag tone={o.status === 'active' ? 'success' : 'error'}>{o.status}</Tag></td><td>{o.plan}{o.paidThrough ? ` · to ${date(o.paidThrough)}` : o.trialEnds ? ` · trial to ${date(o.trialEnds)}` : ''}</td><td>{o.members}</td><td>{o.projects}</td>
          <td>{form?.org === o.id ? <ReasonForm label={form.kind === 'support' ? 'Why support needs access' : 'Reason'} fields={form.kind === 'support' ? [{ name: 'hours', label: 'For how long', value: '4', options: [['4', '4 hours'], ['24', '24 hours'], ['72', '72 hours']] }] : []}
              submitLabel={form.kind === 'support' ? 'Ask for approval' : o.status === 'active' ? 'Suspend' : 'Reactivate'} onCancel={() => setForm(null)}
              onSubmit={async v => { if (form.kind === 'support') { await api('POST', `/api/v1/ops/dev-orgs/${o.id}/support`, { reason: v.reason, hours: Number(v.hours || 4) }); done('Support access requested. A second person approves it under Approvals.'); } else { await api('POST', `/api/v1/ops/dev-orgs/${o.id}/status`, { status: o.status === 'active' ? 'suspended' : 'active', reason: v.reason }); done(o.status === 'active' ? 'Suspended. Members are refused on their next request.' : 'Reactivated.'); } }} />
            : <div className="ad-row-actions">
              <Button size="sm" variant="tertiary" onClick={() => setForm({ org: o.id, kind: 'status' })}>{o.status === 'active' ? 'Suspend' : 'Reactivate'}</Button>
              {o.pendingInvite || o.members === 0 ? <Button size="sm" variant="tertiary" onClick={() => orgAct(() => api('POST', `/api/v1/ops/dev-orgs/${o.id}/reissue`), 'A new invitation was sent; the old one no longer works.')}>Reissue invitation</Button> : null}
              <Button size="sm" variant="tertiary" onClick={() => setForm({ org: o.id, kind: 'support' })}>Support access</Button>
              <Button size="sm" variant="tertiary" onClick={async () => { setE2(''); try { setSupport({ org: o, ...(await api('GET', `/api/v1/ops/dev-orgs/${o.id}`)) }); } catch (x) { setE2(x.message); } }}>Projects</Button>
            </div>}</td></tr>)} />}
    </Section>
    {support && <Section title={`${support.org.name}: projects`} intro="Opening a project needs approved, time-limited support access. Every view is recorded." actions={<Button size="sm" variant="tertiary" onClick={() => setSupport(null)}>Close</Button>}>
      <Table cols={['Project', 'Status', 'Updated', '']} empty="No projects." rows={support.projects.map(pr => <tr key={pr.id}><td>{pr.name}</td><td>{pr.status}</td><td>{when(pr.updated_at)}</td>
        <td><Button size="sm" variant="tertiary" onClick={async () => { setE2(''); try { const v = await api('GET', `/api/v1/ops/dev-projects/${pr.id}`); setSupport(s => ({ ...s, view: v })); } catch (x) { setE2(x.message); } }}>Open (needs support access)</Button></td></tr>)} />
      {support.view && <><h3>{support.view.name} · revision {support.view.rev} · access until {when(support.view.accessUntil)}</h3>
        <Table cols={['Field', 'Value']} rows={[['Site', support.view.details.site], ['Planning reference', support.view.planning.reference], ['Planning status', support.view.planning.status], ['Milestones', support.view.milestones.map(m => `${m.name} (${m.status})`).join(', ') || '—']].map(([a, b]) => <tr key={a}><td>{a}</td><td>{b}</td></tr>)} /></>}
      <h3>Recent activity</h3>
      <Table cols={['When', 'Action', 'Detail']} rows={support.audit.map((a, i) => <tr key={i}><td>{when(a.at)}</td><td>{a.action}</td><td className="ad-muted">{a.detail || ''}</td></tr>)} />
    </Section>}
  </>);
}

/* ---------- Investors ---------- */
export function Investors() {
  const q = useLoad('/api/v1/ops/investors'), { data, err, load } = q;
  const [email, setEmail] = useState(''), [msg, setMsg] = useState(''), [e2, setE2] = useState('');
  const unsub = async e => { e.preventDefault(); setMsg(''); setE2(''); try { await api('POST', '/api/v1/ops/investors/unsubscribe', { email }); setMsg('Unsubscribed. No investor profile was created.'); setEmail(''); load(); } catch (x) { setE2(x.message); } };
  return (<>
    <Err>{err}</Err>
    <Wait q={q} label="investor figures">
      <p className="ad-muted" aria-hidden="true"><Text w="90%" /><br /><Text w="50%" /></p>
      <AdSkTiles n={3} />
      <AdSkSection title="Unsubscribe a visitor" intro><Bone className="sk-input" w="min(640px, 100%)" /></AdSkSection>
      <AdSkSection title="Investment switches" intro><AdSkTable cols={['Service', 'State']} rows={5} widths={['60%', '3em']} /></AdSkSection>
    </Wait>
    {data && <>
      <p className="ad-muted">{data.content} Live offers, commitments, holdings and distributions stay off; they need a documented release decision.</p>
      <Tiles items={[[data.subscribers.confirmed, 'Confirmed subscribers'], [data.subscribers.pending, 'Awaiting confirmation'], [data.subscribers.unsubscribed, 'Unsubscribed']]} />
      <Section title="Unsubscribe a visitor" intro="Use the exact email they wrote from. Consent is stored apart from any account.">
        <form className="ad-search" onSubmit={unsub}><Input label="Email" type="email" value={email} onChange={e => setEmail(e.target.value)} /><Button type="submit" variant="secondary">Unsubscribe</Button></form>
        <Ok>{msg}</Ok><Err>{e2}</Err>
      </Section>
      <Section title="Investment switches" intro="Changed only under Controls, with a second person's approval.">
        <Table cols={['Service', 'State']} rows={data.switches.map(s => <tr key={s.key}><td>{s.label}</td><td><Tag tone={s.enabled ? 'success' : 'neutral'}>{s.enabled ? 'On' : 'Off'}</Tag></td></tr>)} />
      </Section>
      <Section title="Recent sign-ups"><Table cols={['Email', 'Status', 'When']} rows={data.recent.map((r, i) => <tr key={i}><td>{r.email}</td><td>{r.status}</td><td>{when(r.createdAt)}</td></tr>)} /></Section>
    </>}
  </>);
}

/* ---------- Finance ---------- */
export function Finance() {
  const q = useLoad('/api/v1/ops/finance'), { data: f, err, load } = q;
  const [form, setForm] = useState(null), [msg, setMsg] = useState('');
  return (<>
    <Err>{err}</Err><Ok>{msg}</Ok>
    <Wait q={q} label="finance">
      <p className="ad-muted" aria-hidden="true"><Text w="80%" /></p>
      <AdSkSection title="Payment reports to match" intro><AdSkTable cols={['Amount', 'Paid on', 'Reported', '']} rows={2} /></AdSkSection>
      <AdSkSection title="Refund requests" intro><AdSkTable cols={['Amount', 'Reason', 'State', 'Requested']} rows={2} /></AdSkSection>
      <AdSkSection title="Provider exceptions" intro><AdSkTable cols={['Event', 'Scope', 'State', 'Error', 'Received']} rows={2} /></AdSkSection>
    </Wait>
    {f && <>
      <p className="ad-muted">{f.note}</p>
      <Section title="Payment reports to match" intro="A tenant says they paid. Match it against independently verified funds (bank feed line or statement reference) before anything is credited.">
        <Table cols={['Amount', 'Paid on', 'Reported', '']} empty="Nothing waiting."
          rows={f.reports.map(r => <tr key={r.id}><td>{gbp(r.amount)}</td><td>{date(r.paidOn)}</td><td>{when(r.createdAt)} · <a href={`#rent?t=${r.tenancyId}`}>tenancy</a></td>
            <td>{form === r.id ? <ReasonForm label="Evidence (bank line or statement reference)" fields={[{ name: 'matched', label: 'Outcome', value: 'yes', options: [['yes', 'Funds found: credit once'], ['no', 'Not found: ask for evidence']] }]} submitLabel="Record" onCancel={() => setForm(null)}
              onSubmit={async v => { await api('POST', `/api/v1/ops/payment-reports/${r.id}/match`, { evidence: v.reason, matched: (v.matched || 'yes') === 'yes' }); setForm(null); setMsg('Recorded.'); load(); }} />
              : <Button size="sm" variant="secondary" onClick={() => setForm(r.id)}>Match</Button>}</td></tr>)} />
      </Section>
      <Section title="Refund requests" intro="A refund needs a requester and a different approver (Approvals).">
        <Table cols={['Amount', 'Reason', 'State', 'Requested']} empty="No refunds." rows={f.refunds.map(r => <tr key={r.id}><td>{gbp(r.amount)}</td><td>{r.reason}</td><td>{r.state}</td><td>{when(r.created_at)}</td></tr>)} />
      </Section>
      <Section title="Provider exceptions" intro="Stripe events that failed or were quarantined. Retry failed ones under Controls → Failed jobs; quarantined ones need investigation.">
        <Table cols={['Event', 'Scope', 'State', 'Error', 'Received']} empty="None." rows={f.exceptions.map(x => <tr key={x.id}><td>{x.type}</td><td>{x.scope}</td><td>{x.state}</td><td className="ad-muted">{x.error}</td><td>{when(x.received_at)}</td></tr>)} />
      </Section>
      <Section title="Subscriptions (company revenue)">
        <Table cols={['Organisation', 'State', 'Plan', 'Trial ends', 'Period end']} empty="No subscriptions." rows={f.subscriptions.map((s, i) => <tr key={i}><td>{s.org}</td><td>{s.state}</td><td>{s.plan || '—'}</td><td>{s.trialEnds || '—'}</td><td>{s.periodEnd || '—'}</td></tr>)} />
      </Section>
      <Section title="Invoices"><Table cols={['Organisation', 'Date', 'Amount', 'Status']} empty="No invoices yet." rows={f.invoices.map((x, i) => <tr key={i}><td>{x.org}</td><td>{date(x.date)}</td><td>{gbp(x.amount)}</td><td>{x.status}</td></tr>)} /></Section>
      {f.adjustments.length > 0 && <Section title="Refunds and disputes recorded"><Table cols={['Kind', 'Amount', 'State', 'Reason']} rows={f.adjustments.map((a, i) => <tr key={i}><td>{a.kind}</td><td>{gbp(a.amount)}</td><td>{a.state}</td><td>{a.reason}</td></tr>)} /></Section>}
    </>}
  </>);
}

/* ---------- Support ---------- */
export function Support({ me }) {
  const partners = useLoad('/api/v1/ops/partner-applications');
  const [form, setForm] = useState(false), [msg, setMsg] = useState(''), [open, setOpen] = useState(null), [k, setK] = useState(0);
  return (<>
    <Section title="Support cases" intro="A customer reply reopens a case." more="Messages, complaints, accessibility requests and privacy cases. Give each a response deadline by priority."
      actions={<Button size="sm" onClick={() => setForm(true)}>New case</Button>}>
      {form && <ReasonForm label="What the customer needs" fields={[{ name: 'title', label: 'Title' }, { name: 'team', label: 'Team', value: 'support', options: [['support', 'Support'], ['rent', 'Rent'], ['finance', 'Finance'], ['developers', 'Developers'], ['investors', 'Investors']] }, { name: 'priority', label: 'Priority', value: 'P3', options: [['P1', 'P1 · 4 staffed hours'], ['P2', 'P2 · 1 business day'], ['P3', 'P3 · 2 business days']] }]}
        submitLabel="Open case" onCancel={() => setForm(false)} onSubmit={async v => { const c = await api('POST', '/api/v1/ops/cases', { title: v.title, reason: v.reason, team: v.team || 'support', priority: v.priority || 'P3' }); setForm(false); setMsg('Case opened.'); setK(x => x + 1); setOpen(c.id); }} />}
      <Ok>{msg}</Ok>
      <CaseList key={k} me={me} filters={{ team: 'support' }} empty="No open support cases." onOpen={setOpen} />
    </Section>
    <Section title="Partner applications">
      <Err>{partners.err}</Err>
      <Wait q={partners} label="partner applications"><AdSkTable cols={['Company', 'Contact', 'Received', 'Status']} rows={2} /></Wait>
      {partners.data && <Table cols={['Company', 'Contact', 'Received', 'Status']} empty="No applications."
        rows={partners.data.map(p => <tr key={p.id}><td><b>{p.company}</b></td><td>{p.contact}<div className="ad-muted">{p.email}</div></td><td>{when(p.createdAt)}</td>
          <td><Select label="" aria-label={`Status for ${p.company}`} value={p.status} onValueChange={async v => { await api('POST', `/api/v1/ops/partner-applications/${p.id}/status`, { status: v }).catch(() => {}); partners.load(); }}>{['new', 'reviewing', 'approved', 'declined'].map(s => <Option key={s} value={s} disabled={s === 'new'} label={s}>{s}</Option>)}</Select></td></tr>)} />}
    </Section>
    {open && <CaseView id={open} me={me} onClose={() => setOpen(null)} onChanged={() => setK(x => x + 1)} />}
  </>);
}

/* ---------- Controls ---------- */
const CONTROL_TABS = [['switches', 'Service switches'], ['staff', 'Staff access'], ['audit', 'Audit log'], ['jobs', 'Failed jobs']];
export function Controls({ me }) {
  const [tab, setTab] = useState(param('tab') || 'switches');
  return (<>
    <div className="ad-tabs"><TabGroup activeIndex={Math.max(0, CONTROL_TABS.findIndex(([k]) => k === tab))} onActiveIndexChange={i => setTab(CONTROL_TABS[i][0])} role="tablist" aria-label="Controls">{CONTROL_TABS.map(([k, l]) => <Tab key={k} label={l} role="tab" aria-selected={tab === k} />)}</TabGroup></div>
    {tab === 'switches' ? <Switches /> : tab === 'staff' ? <Staff me={me} /> : tab === 'audit' ? <Audit /> : <Jobs />}
  </>);
}
function Switches() {
  const q = useLoad('/api/v1/ops/switches'), { data, err, load } = q;
  const [form, setForm] = useState(null), [msg, setMsg] = useState('');
  return (<>
    <p className="ad-muted">Pausing takes effect at once. Switching something on needs a second authorised person.</p>
    <Err>{err}</Err><Ok>{msg}</Ok>
    <Wait q={q} label="service switches"><AdSkTable cols={['Service', 'State', '']} rows={8} widths={[['60%', '40%'], '3em', '8em']} /></Wait>
    {data && <Table cols={['Service', 'State', '']} rows={data.switches.map(s => <tr key={s.key}><td><b>{s.label}</b><div className="ad-muted">{s.key}</div></td><td><Tag tone={s.enabled ? 'success' : 'neutral'}>{s.enabled ? 'On' : 'Off'}</Tag></td>
      <td>{form?.key === s.key ? <ReasonForm label={s.enabled ? 'Why pause it?' : 'Why switch it on?'} submitLabel={s.enabled ? 'Pause now' : 'Request switch on'} onCancel={() => setForm(null)}
        onSubmit={async v => { await api('POST', `/api/v1/ops/switches/${s.key}/${s.enabled ? 'pause' : 'enable'}`, { reason: v.reason }); setForm(null); setMsg(s.enabled ? 'Paused.' : 'Request sent. A second authorised person approves it under Approvals.'); load(); }} />
        : <Button size="sm" variant="tertiary" onClick={() => setForm({ key: s.key })}>{s.enabled ? 'Pause' : 'Request switch on'}</Button>}</td></tr>)} />}
  </>);
}
const ROLES = ['support', 'rent', 'verification', 'finance', 'reviewer', 'engineering', 'manager', 'compliance'];
function Staff({ me }) {
  const q = useLoad('/api/v1/ops/staff'), { data, err, load } = q;
  const [form, setForm] = useState(null), [msg, setMsg] = useState(''), [e2, setE2] = useState(''), [created, setCreated] = useState(null);
  const isManager = me.roles.includes('manager');
  const call = async (fn, text) => { setMsg(''); setE2(''); try { await fn(); setMsg(text); setForm(null); load(); } catch (x) { setE2(x.message); } };
  return (<>
    <p className="ad-muted">Nobody approves their own restricted action. Deactivating someone signs them out at once.{!isManager && ' Only a manager can change access.'}</p>
    <Err>{err || e2}</Err><Ok>{msg}</Ok>
    {created && <div className="ad-form"><b>{created.name}'s one-time password: <code>{created.oneTimePassword}</code></b><span className="ad-muted">{created.note}</span><Button size="sm" variant="tertiary" onClick={() => setCreated(null)}>I've passed it on securely</Button></div>}
    {isManager && (form === 'add' ? <StaffForm onCancel={() => setForm(null)} onSubmit={async v => { const r = await api('POST', '/api/v1/ops/staff', v); setCreated(r); setForm(null); load(); }} />
      : <div className="ad-actions ad-gap"><Button size="sm" onClick={() => setForm('add')}>Add staff member</Button></div>)}
    <Wait q={q} label="staff access"><AdSkTable cols={['Name', 'Roles', 'Two-step', 'Last sign-in', '']} rows={3} widths={[['60%', '80%'], '70%', '50%', '60%', '']} /></Wait>
    {data && <Table cols={['Name', 'Roles', 'Two-step', 'Last sign-in', '']} rows={data.map(s => <tr key={s.id} className={s.active ? '' : 'ad-rev'}><td><b>{s.name}</b>{s.you && ' (you)'}<div className="ad-muted">{s.email}</div></td><td>{s.roles.join(', ')}</td><td>{s.mfa ? 'Set up' : 'Not yet'}</td><td>{when(s.lastSignIn)}</td>
      <td>{isManager && !s.you && (form === 'roles:' + s.id ? <StaffForm roles={s.roles} rolesOnly onCancel={() => setForm(null)} onSubmit={v => call(() => api('POST', `/api/v1/ops/staff/${s.id}`, { roles: v.roles }), 'Roles updated.')} />
        : <div className="ad-row-actions"><Button size="sm" variant="tertiary" onClick={() => setForm('roles:' + s.id)}>Roles</Button>
          <Button size="sm" variant="tertiary" onClick={() => call(() => api('POST', `/api/v1/ops/staff/${s.id}`, { active: !s.active }), s.active ? 'Deactivated and signed out.' : 'Reactivated.')}>{s.active ? 'Deactivate' : 'Reactivate'}</Button>
          {s.active && <Button size="sm" variant="tertiary" onClick={() => call(() => api('POST', `/api/v1/ops/staff/${s.id}/reset-mfa`), 'Two-step sign-in reset; they set it up again at next sign-in.')}>Reset two-step</Button>}</div>)}</td></tr>)} />}
  </>);
}
function StaffForm({ roles: start = [], rolesOnly, onSubmit, onCancel }) {
  const [v, setV] = useState({ name: '', email: '', roles: start }), [err, setErr] = useState('');
  const toggle = r => setV(x => ({ ...x, roles: x.roles.includes(r) ? x.roles.filter(y => y !== r) : [...x.roles, r] }));
  return (
    <form className="ad-form" onSubmit={async e => { e.preventDefault(); setErr(''); try { await onSubmit(v); } catch (x) { setErr(x.message); } }}>
      {!rolesOnly && <><Input label="Name" value={v.name} onChange={e => setV(x => ({ ...x, name: e.target.value }))} /><Input label="Work email" type="email" value={v.email} onChange={e => setV(x => ({ ...x, email: e.target.value }))} /></>}
      <fieldset className="ad-roles"><legend>Roles</legend>{ROLES.map(r => <Checkbox key={r} label={r} checked={v.roles.includes(r)} onChange={() => toggle(r)} />)}</fieldset>
      <Err>{err}</Err>
      <div className="ad-actions"><Button size="sm" type="submit">{rolesOnly ? 'Save roles' : 'Create account'}</Button><Button size="sm" variant="tertiary" type="button" onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}
function Audit() {
  const [action, setAction] = useState('');
  const q = useLoad('/api/v1/ops/audit' + (action ? '?action=' + encodeURIComponent(action) : '')), { data, err } = q;
  return (<>
    <div className="ad-filters"><Select label="Show" placeholder="Everything" value={action} onValueChange={setAction}>{[['', 'Everything'], ['staff.', 'Staff access and sign-ins'], ['case.', 'Cases'], ['action.', 'Approvals'], ['switch', 'Switches'], ['console.', 'Record views and searches'], ['hold.', 'Holds'], ['job.', 'Job retries']].map(([k, l]) => <Option key={k || 'all'} value={k} label={l}>{l}</Option>)}</Select></div>
    <Err>{err}</Err>
    <Wait q={q} label="the audit log"><AdSkTable cols={['When', 'Who', 'Action', 'Record', 'Detail']} rows={10} /></Wait>
    {data && <Table cols={['When', 'Who', 'Action', 'Record', 'Detail']} rows={data.map((a, i) => <tr key={i}><td>{when(a.at)}</td><td>{a.actor}</td><td>{a.action}</td><td className="ad-muted">{a.target || ''}</td><td>{a.detail || ''}</td></tr>)} />}
  </>);
}
function Jobs() {
  const q = useLoad('/api/v1/ops/jobs'), { data, err, load } = q;
  const [msg, setMsg] = useState(''), [e2, setE2] = useState('');
  const retry = async (kind, id) => { setMsg(''); setE2(''); try { await api('POST', `/api/v1/ops/jobs/${kind}/${id}/retry`); setMsg('Queued again.'); load(); } catch (x) { setE2(x.message); } };
  return (<>
    <p className="ad-muted">Retry only safe jobs. Sign-in codes and links are never resent (they would be stale); quarantined provider events need investigation, not a retry.</p>
    <Err>{err || e2}</Err><Ok>{msg}</Ok>
    <Wait q={q} label="failed jobs">
      <AdSkSection title="Messages"><AdSkTable cols={['Message', 'Channel', 'State', 'Error', 'Created', '']} rows={2} /></AdSkSection>
      <AdSkSection title="Stripe events"><AdSkTable cols={['Event', 'Scope', 'State', 'Error', 'Received', '']} rows={2} /></AdSkSection>
    </Wait>
    {data && <>
      <Section title="Messages"><Table cols={['Message', 'Channel', 'State', 'Error', 'Created', '']} empty="No failed or stuck messages."
        rows={data.messages.map(m => <tr key={m.id}><td>{m.kind}</td><td>{m.channel || '—'}</td><td>{m.status}</td><td className="ad-muted">{m.error}</td><td>{when(m.createdAt)}</td><td>{m.status === 'failed' && <Button size="sm" variant="tertiary" onClick={() => retry('message', m.id)}>Retry</Button>}</td></tr>)} /></Section>
      <Section title="Stripe events"><Table cols={['Event', 'Scope', 'State', 'Error', 'Received', '']} empty="No failed provider events."
        rows={data.stripe.map(x => <tr key={x.id}><td>{x.type}</td><td>{x.scope}</td><td>{x.state}</td><td className="ad-muted">{x.error}</td><td>{when(x.received_at)}</td><td>{x.state === 'failed' && <Button size="sm" variant="tertiary" onClick={() => retry('stripe', x.id)}>Retry</Button>}</td></tr>)} /></Section>
    </>}
  </>);
}
