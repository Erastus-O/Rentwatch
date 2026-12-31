// Tenants (docs/admin/PLAN.md 2.5): one row per tenancy's tenant, and the tenant's record. The rent account (Tenancy
// tab) and contact details open only with a purpose; the tenant then sees "RentWatch staff: Opened your details
// (<purpose>)" in their Audit log, never who.
import { useState } from 'react';
import { Button } from '@nokgridcore/ui/button';
import { StaffTable } from '../table.jsx';
import { api, when, date, gbp, label, State, Tag, Facts, Err, Ok, Wait, AdSkTiles, AdSkTable, AdSkSection, Text, useLoad, ListView, RecordTabs, RecordHead, PurposePrompt, usePurposeLoad, Notes, ReasonForm, href, route, LABELS } from '../shared.jsx';
import { SupportTab } from './landlords.jsx';
import { TenancyView } from '../workspaces.jsx';

const opts = kind => Object.entries(LABELS[kind]);
const open = id => { location.hash = href('tenants', id, 'overview'); };

// Tenants and All tenancies (every landlord's tenancies on one list; admin plan 3.3) share the section.
const SubTabs = ({ on, me }) => ((me.can || []).includes('tenancies.list') ? (
  <nav className="ad-subnav" aria-label="Tenants">
    <a href="#tenants" aria-current={on === 'tenants' ? 'page' : undefined}>Tenants</a>
    <a href="#tenancies" aria-current={on === 'tenancies' ? 'page' : undefined}>All tenancies</a>
  </nav>) : null);

export function Tenancies({ me }) {
  const ledger = (me.can || []).includes('tenants.ledger');
  const go = t => { location.hash = t.hasTenant && (me.can || []).includes('tenants.detail') ? href('tenants', t.id, 'overview') : href('landlords', t.orgId, 'tenancies'); };
  return (<>
    <SubTabs on="tenancies" me={me} />
    <ListView path="/api/v1/ops/tenancies" label="tenancies" searchLabel="Address, landlord, tenancy reference or postcode" defaultSort="-started"
      filters={[
        { name: 'status', label: 'Status', options: [['active', 'Active'], ['draft', 'Draft'], ['awaiting_payment', 'Awaiting payment'], ['referred', 'Referred'], ['returned', 'Returned'], ['ended', 'Ended']] },
        { name: 'arrears', label: 'Arrears', options: [['yes', 'In arrears']] },
        { name: 'seat_failed', label: 'Seat payment', options: [['yes', 'Failed']] },
        { name: 'test', label: 'Test accounts', options: [['hidden', 'Hidden'], ['shown', 'Shown'], ['only', 'Only test accounts']] },
      ]}
      cols={[{ label: 'Tenancy', grow: 2.4, sort: 'address' }, { label: 'Landlord', grow: 1.6, sort: 'landlord' }, { label: 'Tenant', grow: 1.4 }, { label: 'Status', grow: 1.2 }, { label: 'Rent', grow: 0.9, sort: 'rent' },
        { label: ledger ? 'Balance' : 'Arrears', grow: 0.9, ...(ledger ? { sort: 'balance' } : {}) }, { label: 'Added', grow: 1, sort: 'started' }]}
      widths={[['70%', '40%'], '70%', '60%', '60%', '50%', '50%', '60%']}
      empty="No tenancies yet. They appear here as landlords add them."
      row={t => (
        <tr key={t.id} onClick={() => go(t)} tabIndex={0} onKeyDown={e => e.key === 'Enter' && go(t)}>
          <td><b className="ad-wrap">{t.address}</b><div className="ad-muted">{t.postcode}{t.ref ? ` · ref ${t.ref}` : ''}</div>{t.test && <div className="ad-tags"><Tag>Test account</Tag></div>}</td>
          <td className="ad-wrap">{t.landlord}</td>
          <td>{t.tenant || <span className="ad-muted">No tenant yet</span>}</td>
          <td><State kind="tenancy" v={t.status} />{t.seatPaymentFailed && <div className="ad-late">Seat payment failed</div>}</td>
          <td className="ad-num">{t.rent != null ? gbp(t.rent) : '—'}</td>
          <td className={t.inArrears ? 'ad-late' : ''}>{'balance' in t ? gbp(t.balance) : t.inArrears ? 'In arrears' : 'No'}</td>
          <td>{date(t.createdAt)}</td>
        </tr>
      )} />
  </>);
}

export function Tenants({ me }) {
  const r = route();
  if (r.id) return <Tenant key={r.id} id={r.id} tab={r.tab || 'overview'} me={me} />;
  const ledger = (me.can || []).includes('tenants.ledger');
  return (<>
    <SubTabs on="tenants" me={me} />
    <ListView path="/api/v1/ops/tenants" label="tenants" searchLabel="Name, exact email, tenancy reference or postcode" defaultSort="name"
      filters={[
        { name: 'account', label: 'Account', options: opts('account') },
        { name: 'status', label: 'Tenancy', options: [['active', 'Active'], ['draft', 'Draft'], ['awaiting_payment', 'Awaiting payment'], ['referred', 'Referred'], ['returned', 'Returned'], ['ended', 'Ended']] },
        { name: 'arrears', label: 'Arrears', options: [['yes', 'In arrears']] },
        { name: 'contact', label: 'Contact', options: [['paused', 'Paused']] },
        { name: 'report', label: 'Payment report', options: [['open', 'Open report']] },
      ]}
      cols={[{ label: 'Tenant', grow: 2, sort: 'name' }, { label: 'Landlord', grow: 1.5, sort: 'landlord' }, { label: 'Tenancy', grow: 2 }, { label: 'Status', grow: 1.1 }, { label: 'Account', grow: 1.1 },
        { label: ledger ? 'Balance' : 'Arrears', grow: 0.9, ...(ledger ? { sort: 'balance' } : {}) }, { label: 'Contact', grow: 0.8 }, { label: 'Joined', grow: 1, sort: 'joined' }]}
      widths={[['70%', '60%'], '70%', ['80%', '40%'], '60%', '60%', '50%', '50%', '70%']}
      empty="No tenants yet. A tenant appears here once a landlord adds a tenancy with their details."
      row={t => (
        <tr key={t.id} onClick={() => open(t.id)} tabIndex={0} onKeyDown={e => e.key === 'Enter' && open(t.id)}>
          <td><a href={href('tenants', t.id, 'overview')} onClick={e => e.stopPropagation()}><b className="ad-wrap">{t.name}</b></a>{t.email && <div className="ad-muted ad-clip">{t.email}</div>}</td>
          <td className="ad-wrap">{t.landlord}</td>
          <td><span className="ad-wrap">{t.address || t.postcode}</span>{t.address && <div className="ad-muted">{t.postcode}</div>}</td>
          <td><State kind="tenancy" v={t.tenancyStatus} /></td>
          <td>{label('account', t.account)}</td>
          <td className={t.inArrears ? 'ad-late' : ''}>{'balance' in t ? gbp(t.balance) : t.inArrears ? 'In arrears' : 'No'}</td>
          <td>{t.contact === 'paused' ? <State kind="contact" v="paused" /> : 'Normal'}</td>
          <td>{t.joined ? date(t.joined) : <span className="ad-muted">—</span>}</td>
        </tr>
      )} />
  </>);
}

const TABS = [['overview', 'Overview'], ['tenancy', 'Tenancy'], ['invitations', 'Invitations'], ['support', 'Support'], ['notes', 'Notes']];
function Tenant({ id, tab, me }) {
  const q = useLoad(`/api/v1/ops/tenants/${id}`), { data: t, err, load } = q;
  const [form, setForm] = useState(null), [msg, setMsg] = useState(''), [e2, setE2] = useState('');
  if (!t) return (<><Err>{err}</Err><Wait q={q} label="the tenant">
    <header className="ad-rec-head" aria-hidden="true"><span className="ad-back"><Text w="5em" /></span><div className="ad-rec-title"><h2><Text w="10em" /></h2></div><p className="ad-muted"><Text w="22em" /></p></header>
    <dl className="ad-facts ad-facts-wide" aria-hidden="true">{[0, 1, 2, 3].map(i => <div key={i}><dt><Text w="60%" /></dt><dd><Text w="40%" /></dd></div>)}</dl>
  </Wait></>);
  const tabs = TABS.filter(([k]) => (k !== 'tenancy' || t.can.ledger) && (k !== 'notes' || t.can.notes));
  const run = async (fn, text) => { setE2(''); setMsg(''); try { const r = await fn(); setForm(null); setMsg(typeof text === 'function' ? text(r) : text); load(); } catch (x) { setE2(x.message); } };
  const P = `/api/v1/ops/tenants/${id}`;
  return (<>
    <RecordHead back={['#tenants', 'Tenants']} title={t.name}
      badges={<><State kind="account" v={t.account} /><State kind="tenancy" v={t.tenancyStatus} />{t.contact === 'paused' && <State kind="contact" v="paused" />}</>}
      sub={<>Tenant of <a href={href('landlords', t.orgId, 'overview')}>{t.landlord}</a> · {t.tenancy.address}</>}
      actions={<>
        {t.can.resendInvitation && <Button size="sm" variant="secondary" onClick={() => run(() => api('POST', `${P}/resend-invitation`), r => `Invitation sent. It expires ${when(r.expires)}; earlier invitations no longer work.`)}>Resend invitation</Button>}
        {t.can.endSessions && <Button size="sm" variant="tertiary" onClick={() => setForm('end')}>End all sessions</Button>}
      </>} />
    {form === 'end' && <ReasonForm label="Why sign them out everywhere?" fields={me.roles.some(r => ['manager', 'owner'].includes(r)) ? [] : [{ name: 'caseId', label: 'Case reference (support needs one)' }]} submitLabel="End all sessions" onCancel={() => setForm(null)}
      onSubmit={v => run(() => api('POST', `${P}/end-sessions`, { reason: v.reason, caseId: v.caseId }), r => `Signed out of ${r.ended} session${r.ended === 1 ? '' : 's'}. The tenant was emailed.`)} />}
    <Ok>{msg}</Ok><Err>{e2}</Err>
    <RecordTabs tabs={tabs} tab={tab} page="tenants" id={id} label={`${t.name} sections`} />
    {tab === 'overview' && <Overview t={t} />}
    {tab === 'tenancy' && t.can.ledger && <TenancyTab id={id} name={t.name} me={me} />}
    {tab === 'invitations' && <InvitationsTab id={id} />}
    {tab === 'support' && <SupportTab path={`${P}/support`} me={me} />}
    {tab === 'notes' && t.can.notes && <Notes subject={`tenant:${id}`} />}
  </>);
}

function Overview({ t }) {
  const [contact, setContact] = useState(null), [ask, setAsk] = useState(null), [err, setErr] = useState('');
  const show = async () => { setErr(''); try { setContact(await api('GET', `/api/v1/ops/tenants/${t.id}/contact`)); setAsk(null); } catch (x) { if (x.status === 428) setAsk(x.data); else setErr(x.message); } };
  const f = t.facts;
  return (<>
    <section className="ad-section">
      <h3 className="ad-h3">Facts</h3>
      <Facts items={[
        ['Email', <span key="e" className="ad-inline">{contact ? <>{contact.email || '—'} <span className="ad-muted">(shown for {contact.purpose})</span></> : t.email || '—'}{!contact && t.can.contact && <Button size="sm" variant="tertiary" onClick={show}>Show</Button>}</span>],
        ['Phone', contact ? contact.phone || '—' : f.phone || '—'],
        ['Preferred channel', label('status', f.channel)], ['Account', label('account', t.account)], ['Joined', t.joined ? date(t.joined) : '—'], ['Last active', f.lastActive ? when(f.lastActive) : '—'],
        ['Authenticator', f.mfa ? 'Set up' : 'Not set up'],
        ['Contact', f.paused ? `Paused${f.paused.since ? ` since ${date(f.paused.since)}` : ''} by ${f.paused.by.toLowerCase()} (the reason stays between the landlord and the tenant)` : 'Normal'],
        ['Tenancy', <span key="t">{t.tenancy.address}, {t.tenancy.postcode}{t.tenancy.ref ? ` · ref ${t.tenancy.ref}` : ''}</span>],
        ['Rent', t.tenancy.rent == null ? '—' : `${gbp(t.tenancy.rent)} a month`], ['Starts', date(t.tenancy.start)], ['In arrears', t.inArrears ? 'Yes' : 'No'],
      ]} />
      <Err>{err}</Err>
      {ask && <PurposePrompt subjectKind="tenant" subjectId={t.id} what={`${t.name}'s contact details`} purposes={ask.purposes} onDone={show} onCancel={() => setAsk(null)} />}
    </section>
    {t.access.length > 0 && <section className="ad-section"><h3 className="ad-h3">Recent staff access with a purpose</h3>
      <p className="ad-muted">The tenant sees each of these as "RentWatch staff opened your details (purpose)".</p>
      <StaffTable label="Staff access" cols={['When', 'Who', 'Purpose', 'Reference']} rows={t.access.map((a, i) => <tr key={i}><td>{when(a.at)}</td><td>{a.by}</td><td>{label('status', a.label)}</td><td className="ad-muted">{a.ref || '—'}</td></tr>)} /></section>}
  </>);
}

function TenancyTab({ id, name, me }) {
  const P = usePurposeLoad(`/api/v1/ops/tenants/${id}/tenancy`);
  if (P.purpose) return <PurposePrompt subjectKind="tenant" subjectId={id} what={`${name}'s rent account`} purposes={P.purpose.purposes} onDone={P.load} />;
  if (!P.data) return (<><Err>{P.err}</Err><Wait q={P} label="the rent account">
    <AdSkSection intro><AdSkTiles n={2} /></AdSkSection>
    <AdSkSection title="Holds" intro><AdSkTable cols={['Type', 'Reason', 'Opened', 'State', '']} rows={1} /></AdSkSection>
    <AdSkSection title="Ledger" intro><AdSkTable cols={['Date', 'Item', 'Source', 'Amount', 'Balance']} rows={6} /></AdSkSection>
  </Wait></>);
  return (<>
    <p className="ad-note"><b>Open for {P.data.purpose}</b> until {when(P.data.until).split(', ')[1]}. The tenant sees that RentWatch staff opened their details and why.</p>
    <TenancyView t={P.data} load={P.load} me={me} />
  </>);
}

function InvitationsTab({ id }) {
  const q = useLoad(`/api/v1/ops/tenants/${id}/invitations`), { data, err } = q;
  return (<>
    <Err>{err}</Err>
    <p className="ad-muted">Invitation codes are never shown to staff. Resending sends a new code by the tenant's channel and stops the earlier ones working.</p>
    <Wait q={q} label="invitations"><AdSkTable cols={['Sent', 'Channel', 'Expires', 'State']} rows={2} /></Wait>
    {data && <StaffTable label="Invitations" cols={['Sent', 'Channel', 'Expires', 'State']} empty="No invitation sent yet."
      rows={data.items.map((i, n) => <tr key={n}><td>{when(i.sent)}</td><td>{label('status', i.channel)}</td><td>{when(i.expires)}</td><td><State kind="invite" v={i.state} />{i.usedAt && <div className="ad-muted">{when(i.usedAt)}</div>}</td></tr>)} />}
  </>);
}

