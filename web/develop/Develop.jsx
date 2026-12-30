// RentWatch for Developers: the private development workspace (PRD "Private workspace", product specification
// routes /develop and /develop/projects/:id). The active organisation and role are shown on every screen.
import { useEffect, useState } from 'react';
import { Logo } from '../brand/logo.jsx';
import { StaffTable } from '../admin/table.jsx';
import { Button } from '@nokgridcore/ui/button';
import { Input } from '@nokgridcore/ui/input';
import { Select } from '@nokgridcore/ui/select';
import { Option } from '@nokgridcore/ui/option';
import { Icon } from '@nokgridcore/ui/icon';
import { api, when, date, useLoad, Err, Ok, Tag, ReasonForm, LegalNote, More, Tiles, Facts, ShellSkeleton, seenBefore, rememberSeen, Wait, AdSkTiles, AdSkTable, AdSkSection, AdSkFields, Text, Bone, Pending } from '../admin/shared.jsx';
import { ProjectView } from './project.jsx';

export const money = p => (p === null || p === undefined ? '—' : '£' + (p / 100).toLocaleString('en-GB', { maximumFractionDigits: 0 }));
const STATUS = { draft: ['Draft', 'neutral'], review: ['In review', 'info'], changes: ['Changes requested', 'warning'], reviewed: ['Reviewed', 'success'], construction: ['Construction', 'info'], archived: ['Archived', 'neutral'] };
export const ProjectStatus = ({ s }) => <Tag tone={(STATUS[s] || STATUS.draft)[1]}>{(STATUS[s] || STATUS.draft)[0]}</Tag>;
export const Section = ({ title, intro, more, children, actions }) => (
  <section className="ad-section">
    <div className="ad-section-head"><div><h2>{title}</h2>{intro && <p className="ad-muted">{intro}</p>}{more && <More>{more}</More>}</div>{actions}</div>
    {children}
  </section>
);
export const Table = ({ cols, rows, empty = 'Nothing yet.' }) => <StaffTable cols={cols} rows={rows} empty={empty} />;
const hashParam = k => new URLSearchParams(location.hash.split('?')[1] || location.hash.slice(1)).get(k);

/* ---------- sign-in, invitation and reset ---------- */
function Enrol({ enrol }) {
  if (!enrol) return null;
  return (<div className="ad-enrol">
    <p>Set up two-step sign-in: scan this code with an authenticator app (Google Authenticator, Microsoft Authenticator or 1Password), then enter the 6-digit code it shows.</p>
    <div className="ad-qr" role="img" aria-label="QR code for your authenticator app" dangerouslySetInnerHTML={{ __html: enrol.qr }} />
    <p className="ad-muted">Can't scan it? Type this key: <code>{enrol.secret}</code></p>
  </div>);
}
function Access({ onDone }) {
  const invite = hashParam('invite'), reset = hashParam('reset');
  const [mode, setMode] = useState(invite ? 'invite' : reset ? 'reset' : 'signin');
  const [v, setV] = useState({}), [err, setErr] = useState(''), [msg, setMsg] = useState(''), [info, setInfo] = useState(null), [enrol, setEnrol] = useState(null), [busy, setBusy] = useState(false), [resetOk, setResetOk] = useState(null);
  useEffect(() => { if (reset) api('POST', '/api/v1/dev/reset/info', { token: reset }).then(setResetOk).catch(e => setErr(e.message)); }, []);
  useEffect(() => { if (invite) api('POST', '/api/v1/dev/invites/info', { token: invite }).then(i => { setInfo(i); setV(x => ({ ...x, email: i.email })); }).catch(e => setErr(e.message)); }, []);
  const set = k => e => setV(x => ({ ...x, [k]: e.target.value }));
  const run = fn => async e => { e.preventDefault(); setErr(''); setMsg(''); setBusy(true); try { await fn(); } catch (x) { setErr(x.message); } setBusy(false); };
  const afterPassword = r => { setEnrol(r.enrol || null); setMode('mfa'); history.replaceState(null, '', location.pathname); };
  return (
    <main className="ad-auth">
      <div className="ad-auth-card">
        <div className="ad-brand"><Logo height={30} /><b>for Developers</b></div>
        {mode === 'signin' && <form onSubmit={run(async () => afterPassword(await api('POST', '/api/v1/dev/signin', { email: v.email, password: v.password })))} className="dv-form">
          <Input label="Work email" type="email" autoComplete="username" value={v.email || ''} onChange={set('email')} />
          <Input label="Password" type="password" autoComplete="current-password" value={v.password || ''} onChange={set('password')} />
          <Err>{err}</Err><Button type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Checking…">Continue</Pending></Button>
          <Button type="button" variant="tertiary" size="sm" onClick={() => { setMode('forgot'); setErr(''); }}>Forgotten password?</Button>
          <p className="ad-muted">New here? <a href="/#for-developers">Request access</a>. Only approved organisations are invited.</p>
        </form>}
        {mode === 'invite' && <form onSubmit={run(async () => afterPassword(await api('POST', '/api/v1/dev/invites/accept', { token: invite, ...v })))} className="dv-form">
          {info ? <p>You've been invited to <b>{info.org}</b> as <b>{info.role.toLowerCase()}</b>.</p> : !err && <AdSkFields n={3} label="your invitation" />}
          {info && <>
            <Input label="Your work email (as invited)" type="email" value={v.email || ''} onChange={set('email')} />
            {!info.hasAccount && <Input label="Your name" value={v.name || ''} onChange={set('name')} />}
            <Input label={info.hasAccount ? 'Your existing password' : 'Choose a password (at least 12 characters)'} type="password" autoComplete={info.hasAccount ? 'current-password' : 'new-password'} value={v.password || ''} onChange={set('password')} />
            {!info.hasAccount && <Input label="Password again" type="password" autoComplete="new-password" value={v.confirm || ''} onChange={set('confirm')} />}
            <LegalNote />
            <Button type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Accepting…">Accept invitation</Pending></Button>
          </>}
          <Err>{err}</Err>
          {err && <p className="ad-muted">Invitations work once and expire after 48 hours. Ask your organisation's administrator, or RentWatch support for a first invitation, to send a new one.</p>}
        </form>}
        {mode === 'mfa' && <form onSubmit={run(async () => { await api('POST', '/api/v1/dev/mfa', { code: v.code }); onDone(); })} className="dv-form">
          <Enrol enrol={enrol} />
          {!enrol && <p className="ad-muted">Enter the current code from your authenticator app.</p>}
          <Input label="6-digit code" inputMode="numeric" autoComplete="one-time-code" value={v.code || ''} onChange={set('code')} />
          <Err>{err}</Err><Button type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Checking…">Verify</Pending></Button>
        </form>}
        {mode === 'forgot' && <form onSubmit={run(async () => { await api('POST', '/api/v1/dev/reset/request', { email: v.email }); setMsg("If that email has an account, we've sent a link to reset your password. It works once and expires in 1 hour."); })} className="dv-form">
          <p className="ad-muted">Enter your work email. We'll send you a link to choose a new password. You'll also need your authenticator app.</p>
          <Input label="Work email" type="email" autoComplete="username" value={v.email || ''} onChange={set('email')} />
          <Err>{err}</Err><Ok>{msg}</Ok><Button type="submit" disabled={busy || !!msg} aria-busy={busy || undefined}><Pending busy={busy} pending="Sending…">Send reset link</Pending></Button>
          <Button type="button" variant="tertiary" size="sm" onClick={() => setMode('signin')}>Back to sign in</Button>
        </form>}
        {mode === 'reset' && <form onSubmit={run(async () => {
          if (v.password !== v.confirm) throw new Error('The two passwords are different.');
          await api('POST', '/api/v1/dev/reset', { token: reset, ...v }); history.replaceState(null, '', location.pathname); setV({}); setMode('signin'); setMsg('Password changed. Sign in with your new password.');
        })} className="dv-form">
          <h2 className="dv-h">Choose a new password</h2>
          {!resetOk && !err && <AdSkFields n={2} label="your reset link" />}
          {resetOk && <>
            <Input label="New password (at least 12 characters)" type="password" autoComplete="new-password" value={v.password || ''} onChange={set('password')} />
            <Input label="New password again" type="password" autoComplete="new-password" value={v.confirm || ''} onChange={set('confirm')} />
            {resetOk.needsCode && <Input label="Code from your authenticator app" inputMode="numeric" autoComplete="one-time-code" value={v.code || ''} onChange={set('code')} />}
            <Button type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Changing…">Change password</Pending></Button>
          </>}
          <Err>{err}</Err>
          {err && <Button type="button" variant="tertiary" size="sm" onClick={() => { history.replaceState(null, '', location.pathname); setErr(''); setMode('forgot'); }}>Ask for a new link</Button>}
          <p className="ad-muted">Changing your password signs you out on every device.</p>
        </form>}
        {mode === 'signin' && <Ok>{msg}</Ok>}
      </div>
    </main>
  );
}

/* ---------- pages ---------- */
function Entitlement({ me }) {
  const e = me.entitlement;
  if (!e) return null;
  if (!e.active) return <div className="dv-banner dv-bad" role="status">Your subscription has ended. You can still read and export your work. {me.can.billing ? <a href="#billing">Renew under Billing</a> : 'Ask your administrator to renew.'}</div>;
  if (e.state === 'trial') return <div className="dv-banner" role="status">Pilot trial until {date(e.trialEnds)}. {me.can.billing && <a href="#billing">Choose a plan</a>}</div>;
  if (e.state === 'pending') return <div className="dv-banner" role="status">Payment pending: access updates once the provider confirms it.</div>;
  if (e.state === 'past_due') return <div className="dv-banner dv-bad" role="status">The last payment failed. {me.can.billing && <a href="#billing">Update payment</a>}</div>;
  return null;
}
const PROJECT_COLS = ['Project', 'Status', 'Open items', 'Next action', 'Updated'];
function Overview({ me }) {
  const q = useLoad('/api/v1/dev/projects'), { data, err } = q;
  return (<>
    <Err>{err}</Err>
    <Wait q={q} label="your projects"><AdSkTiles n={4} /><AdSkSection title="Projects and next actions"><AdSkTable cols={PROJECT_COLS} rows={3} widths={[['70%', '50%'], '5em', '40%', '70%', '60%']} /></AdSkSection></Wait>
    {data && !data.length && <div className="dv-empty"><h2>No projects yet</h2><p className="ad-muted">Save a draft with gaps and come back any time.</p>{me.can.details && <a className="dv-btn" href="#projects?new=1">Create project</a>}</div>}
    {data?.length > 0 && <>
      <div className="ad-kpis"><div><b>{data.length}</b><span>Active projects</span></div><div><b>{data.filter(p => p.status === 'review').length}</b><span>Waiting for review</span></div><div><b className={data.some(p => p.missingEvidence) ? 'ad-late' : ''}>{data.reduce((a, p) => a + p.missingEvidence, 0)}</b><span>Missing evidence</span></div><div><b>{data.filter(p => p.status === 'reviewed').length}</b><span>Reviewed</span></div></div>
      <Section title="Projects and next actions">
        <Table cols={PROJECT_COLS} rows={data.map(p => <tr key={p.id} onClick={() => { location.hash = 'project?id=' + p.id; }} tabIndex={0} onKeyDown={e => e.key === 'Enter' && (location.hash = 'project?id=' + p.id)}>
          <td><b>{p.name}</b><div className="ad-muted">{p.site || 'No site yet'}</div></td><td><ProjectStatus s={p.status} /></td><td>{p.blockers ? `${p.blockers}${p.missingEvidence ? ` (${p.missingEvidence} evidence)` : ''}` : 'None'}</td><td>{p.next}</td><td>{when(p.updatedAt)}</td></tr>)} />
      </Section>
    </>}
  </>);
}
function Projects({ me }) {
  const q = useLoad('/api/v1/dev/projects'), { data, err, load } = q;
  const [creating, setCreating] = useState(hashParam('new') === '1');
  return (<>
    {me.can.details && <div className="ad-actions ad-gap"><Button size="sm" onClick={() => setCreating(true)}>Create project</Button></div>}
    {creating && <ReasonForm label="Project name" submitLabel="Create" onCancel={() => setCreating(false)} onSubmit={async v => { const p = await api('POST', '/api/v1/dev/projects', { name: v.reason }); location.hash = 'project?id=' + p.id; load(); }} />}
    <Err>{err}</Err>
    <Wait q={q} label="projects"><AdSkTable cols={['Project', 'Status', 'Open items', 'Revision', 'Updated']} rows={3} widths={[['70%', '50%'], '5em', '30%', '30%', '60%']} /></Wait>
    {data && <Table cols={['Project', 'Status', 'Open items', 'Revision', 'Updated']} empty="No projects yet." rows={data.map(p => <tr key={p.id} onClick={() => { location.hash = 'project?id=' + p.id; }} tabIndex={0}>
      <td><b>{p.name}</b><div className="ad-muted">{p.site || 'No site yet'}</div></td><td><ProjectStatus s={p.status} /></td><td>{p.blockers || 'None'}</td><td>r{p.rev}</td><td>{when(p.updatedAt)}</td></tr>)} />}
  </>);
}
function Documents() {
  const q = useLoad('/api/v1/dev/files'), { data, err } = q;
  return (<>
    <p className="ad-muted">Upload from inside a project. PDF, XLSX, JPEG or PNG, up to 3 MB; every version is kept. Virus scanning is not connected yet.</p>
    <Err>{err}</Err>
    <Wait q={q} label="documents"><AdSkTable cols={['Document', 'Project', 'Type', 'Version', 'Expires', 'Uploaded', '']} rows={3} widths={[['70%', '50%'], '60%', '60%', '30%', '50%', '70%', '']} /></Wait>
    {data && <Table cols={['Document', 'Project', 'Type', 'Version', 'Expires', 'Uploaded', '']} empty="No documents yet." rows={data.map(f => <tr key={f.id} className={f.status === 'superseded' ? 'ad-rev' : ''}>
      <td><b>{f.name}</b><div className="ad-muted">{(f.size / 1024).toFixed(0)} KB · {f.digest}</div></td><td>{f.project}</td><td>{f.kindLabel}</td><td>v{f.version}{f.status === 'superseded' ? ' (superseded)' : ''}</td>
      <td className={f.expired ? 'ad-late' : ''}>{f.expiresOn ? date(f.expiresOn) + (f.expired ? ' · expired' : '') : '—'}</td><td>{when(f.at)} · {f.by}</td><td><a href={`/api/v1/dev/files/${f.id}/download`}>Download</a></td></tr>)} />}
  </>);
}
function Reports() {
  const q = useLoad('/api/v1/dev/packs'), { data, err } = q;
  return (<>
    <p className="ad-muted">An approved snapshot never changes; a material edit supersedes it and revokes its sharing.</p>
    <Err>{err}</Err>
    <Wait q={q} label="reports"><AdSkTable cols={['Project', 'Snapshot', 'Status', 'Prepared', 'Reviewed', '']} rows={3} /></Wait>
    {data && <Table cols={['Project', 'Snapshot', 'Status', 'Prepared', 'Reviewed', '']} empty="No snapshots yet. Prepare one from a project's Proposal tab." rows={data.map(k => <tr key={k.id}>
      <td>{k.project}</td><td>r{k.rev} · {k.digest}{k.draft ? ' · draft' : ''}</td><td><Tag tone={k.status === 'approved' ? 'success' : k.status === 'superseded' ? 'neutral' : k.status === 'returned' ? 'warning' : 'info'}>{k.status}</Tag>{k.supersededReason && <div className="ad-muted">{k.supersededReason}</div>}</td>
      <td>{when(k.at)} · {k.by}</td><td>{k.reviewer ? `${k.reviewer}, ${when(k.reviewedAt)}` : '—'}</td><td><a href={`#project?id=${k.projectId}&tab=proposal`}>Open</a></td></tr>)} />}
  </>);
}
function Team({ me }) {
  const q = useLoad('/api/v1/dev/team'), { data, err, load } = q;
  const [form, setForm] = useState(false), [msg, setMsg] = useState(''), [e2, setE2] = useState('');
  const ROLES = [['admin', 'Developer admin'], ['finance', 'Finance editor'], ['delivery', 'Delivery lead'], ['reviewer', 'Reviewer']];
  const act = async (id, body, text) => { setMsg(''); setE2(''); try { await api('POST', `/api/v1/dev/team/${id}`, body); setMsg(text); load(); } catch (x) { setE2(x.message); } };
  return (<>
    <More label="What each role can do">Developer admin: members, billing, projects and sharing. Finance editor: costs, funding and forecasts. Delivery lead: programme, evidence and submissions. Reviewer: reads assigned snapshots and records reviews, without editing. An organisation always keeps one administrator.</More>
    <Err>{err || e2}</Err><Ok>{msg}</Ok>
    {me.can.members && (form ? <ReasonForm label="" fields={[{ name: 'email', label: 'Work email', type: 'email' }, { name: 'role', label: 'Role', value: 'finance', options: ROLES }]} submitLabel="Send invitation" onCancel={() => setForm(false)}
      onSubmit={async v => { await api('POST', '/api/v1/dev/team/invite', { email: v.email, role: v.role || 'finance' }); setForm(false); setMsg(`Invitation sent to ${v.email}. It works once and expires in 48 hours.`); load(); }} />
      : <div className="ad-actions ad-gap"><Button size="sm" onClick={() => setForm(true)}>Invite a member</Button></div>)}
    <Wait q={q} label="your team"><AdSkTable cols={['Member', 'Role', 'Status', '']} rows={3} widths={[['60%', '80%'], '70%', '40%', '']} /></Wait>
    {data && <Table cols={['Member', 'Role', 'Status', '']} rows={data.members.map(m => <tr key={m.id} className={m.status === 'suspended' ? 'ad-rev' : ''}><td><b>{m.name}</b>{m.you && ' (you)'}<div className="ad-muted">{m.email}</div></td>
      <td>{me.can.members && !m.you ? <Select label="" aria-label={`Role for ${m.name}`} value={m.role} onValueChange={r => act(m.id, { role: r }, 'Role changed.')}>{ROLES.map(([k, l]) => <Option key={k} value={k} label={l}>{l}</Option>)}</Select> : m.roleLabel}</td>
      <td>{m.status}</td><td>{me.can.members && !m.you && <Button size="sm" variant="tertiary" onClick={() => act(m.id, { status: m.status === 'suspended' ? 'active' : 'suspended' }, m.status === 'suspended' ? 'Reactivated.' : 'Suspended. Their next request is refused.')}>{m.status === 'suspended' ? 'Reactivate' : 'Suspend'}</Button>}</td></tr>)} />}
    {data?.invites?.length > 0 && <Section title="Open invitations"><Table cols={['Email', 'Role', 'Expires']} rows={data.invites.map(i => <tr key={i.email}><td>{i.email}</td><td>{i.role}</td><td>{when(i.expires)}</td></tr>)} /></Section>}
  </>);
}
function Billing({ me, reload }) {
  const e = me.entitlement, [err, setErr] = useState(''), [msg, setMsg] = useState(hashParam('checkout') === 'done' ? 'Thank you. Your plan activates as soon as the provider confirms the payment.' : '');
  const go = async () => { setErr(''); try { const r = await api('POST', '/api/v1/dev/billing/checkout'); if (r.url) location.href = r.url; else { setMsg(r.note || 'Payment pending.'); reload(); } } catch (x) { setErr(x.message); } };
  return (<>
    {/* Figures in the tiles; the plan, its status and access go in the facts list (Founder, 30 Dec 2026). */}
    <Tiles items={[[money(e.plan.pence), 'A month per organisation', false, `${e.plan.name} plan`], [e.paidThrough ? date(e.paidThrough) : e.trialEnds ? date(e.trialEnds) : '—', e.paidThrough ? 'Paid through' : 'Trial ends', false, e.paidThrough || e.trialEnds ? '' : 'No paid period or trial yet']]} />
    <Facts items={[['Plan status', e.state[0].toUpperCase() + e.state.slice(1).replace('_', ' ')], ['Access', e.active ? 'Full' : 'Read-only']]} />
    <p className="ad-muted">Cancelling takes effect at the end of the paid period; afterwards you keep read and export access to your work.</p>
    <More label="About payment">Payment is taken on the provider's secure page. Your plan shows as pending until the provider confirms it. RentWatch for Developers never affects landlord or tenant accounts.</More>
    <Err>{err}</Err><Ok>{msg}</Ok>
    {me.can.billing ? (e.state !== 'active' || !e.active) && <Button onClick={go}>Subscribe for {money(e.plan.pence)} a month</Button> : <p className="ad-muted">Only an administrator can manage billing.</p>}
  </>);
}

/* ---------- shell ---------- */
const NAV = [['overview', 'Overview', 'LayoutDashboard'], ['projects', 'Projects', 'Building2'], ['documents', 'Documents', 'FileText'], ['reports', 'Reports', 'BarChart3'], ['team', 'Team', 'Users'], ['billing', 'Billing', 'Wallet']];
export default function Develop() {
  const [me, setMe] = useState(undefined), [, bump] = useState(0);
  const load = () => api('GET', '/api/v1/dev/me').then(setMe).catch(() => setMe(null));
  useEffect(() => { load(); const on = () => bump(x => x + 1); addEventListener('hashchange', on); return () => removeEventListener('hashchange', on); }, []);
  useEffect(() => { if (me !== undefined) rememberSeen('rw_dev_shell', !!me?.member); }, [me]);
  if (me === undefined) {
    const pg = location.hash.slice(1).split('?')[0] || 'overview';
    return <ShellSkeleton signedIn={!!seenBefore('rw_dev_shell') && !hashParam('invite') && !hashParam('reset')} label="the developer workspace" brand={<div className="ad-brand"><Logo height={30} /><b>for Developers</b></div>}
      nav={NAV} page={pg} title={pg === 'project' ? null : (NAV.find(n => n[0] === pg) || NAV[0])[1]} />;
  }
  if (!me || hashParam('invite') || hashParam('reset')) return <Access onDone={load} />;
  const page = location.hash.slice(1).split('?')[0] || 'overview';
  const signOut = async () => { await api('POST', '/api/v1/dev/signout').catch(() => {}); setMe(null); };
  const switchTo = async orgId => { await api('POST', '/api/v1/dev/context', { orgId }); location.hash = 'overview'; load(); };
  const available = me.memberships.filter(m => m.available);
  if (!me.member) return (
    <main className="ad-auth"><div className="ad-auth-card">
      <div className="ad-brand"><Logo height={30} /><b>for Developers</b></div>
      {me.suspended && <p className="ad-err">Your access to this organisation is suspended. Contact RentWatch support at support@rentwatch.org.uk.</p>}
      {available.length ? <><p>Choose an organisation:</p>{available.map(m => <Button key={m.orgId} variant="secondary" onClick={() => switchTo(m.orgId)}>{m.name} · {m.roleLabel}</Button>)}</> : !me.suspended && <p className="ad-muted">You have no active membership. Ask your organisation's administrator for an invitation.</p>}
      <Button variant="tertiary" size="sm" onClick={signOut}>Sign out</Button>
    </div></main>
  );
  const View = { overview: Overview, projects: Projects, project: ProjectView, documents: Documents, reports: Reports, team: Team, billing: Billing }[page] || Overview;
  const title = page === 'project' ? null : (NAV.find(n => n[0] === page) || NAV[0])[1];
  return (
    <div className="ad-shell">
      <nav className="ad-side" aria-label="Developer workspace">
        <div className="ad-brand"><Logo height={30} /><b>for Developers</b></div>
        {NAV.map(([k, l, ic]) => <a key={k} href={'#' + k} className={page === k || (k === 'projects' && page === 'project') ? 'on' : ''} aria-current={page === k ? 'page' : undefined}><Icon name={ic} size="sm" aria-hidden="true" />{l}</a>)}
        <div className="ad-me"><b>{me.user.name}</b><span className="ad-muted">{me.user.email}</span><Button size="sm" variant="tertiary" onClick={signOut}>Sign out</Button></div>
      </nav>
      <main className="ad-main">
        <div className="dv-context" role="status">
          <span><Icon name="Building2" size="sm" aria-hidden="true" /> <b>{me.member.orgName}</b> · {me.member.roleLabel}</span>
          {available.length > 1 && <Select label="" aria-label="Switch organisation" value={me.member.orgId} onValueChange={switchTo}>{available.map(m => <Option key={m.orgId} value={m.orgId} label={m.name}>{m.name}</Option>)}</Select>}
        </div>
        <Entitlement me={me} />
        {title && <h1>{title}</h1>}
        <View me={me} reload={load} key={location.hash} />
      </main>
    </div>
  );
}
