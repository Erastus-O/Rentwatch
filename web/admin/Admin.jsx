// RentWatch Admin: the staff platform (operations console), separate from the landlord and tenant app.
// Served on its own host (admin.rentwatch.org.uk) with its own sign-in and two-step verification. It only talks to the
// staff API (/api/v1/ops/*, /api/v1/cases/*), which the server refuses on the app's host.
import { useEffect, useState, useCallback } from 'react';
import { Button } from '@nokgridcore/ui/button';
import { Input } from '@nokgridcore/ui/input';
import { Select } from '@nokgridcore/ui/select';
import { Option } from '@nokgridcore/ui/option';
import { Badge } from '@nokgridcore/ui/badge';
import { Icon } from '@nokgridcore/ui/icon';

async function api(method, path, body) {
  const r = await fetch(path, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || 'Something went wrong.'); e.status = r.status; throw e; }
  return data;
}
const when = ms => (ms ? new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const PRI = { P0: 'error', P1: 'warning', P2: 'info', P3: 'neutral' };
const STATUS = { new: 'New', assigned: 'Assigned', in_review: 'In review', waiting: 'Waiting', resolved: 'Resolved', closed: 'Closed' };
const TEAMS = ['support', 'rent', 'payments', 'finance', 'developers', 'investors', 'controls'];

/* ---------- sign-in ---------- */
function SignIn({ onDone, mfaOnly }) {
  const [step, setStep] = useState(mfaOnly ? 'mfa' : 'password');
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [code, setCode] = useState('');
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [enrol, setEnrol] = useState(null);
  const submit = async e => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      if (step === 'password') { const r = await api('POST', '/api/v1/ops/signin', { email, password }); setEnrol(r.enrol || null); setStep('mfa'); }
      else { await api('POST', '/api/v1/ops/mfa', { code }); onDone(); }
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <main className="ad-auth">
      <form className="ad-auth-card" onSubmit={submit} noValidate>
        <div className="ad-brand"><span className="ad-mark"><Icon name="ShieldCheck" size="sm" color="white" /></span><b>RentWatch Admin</b></div>
        <p className="ad-muted">Staff only. Every sign-in and action is recorded.</p>
        {step === 'password' ? (<>
          <Input label="Staff email" type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required />
          <Input label="Password" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required />
        </>) : (<>
          {enrol && <div className="ad-enrol">
            <p>First sign-in: scan this code with your authenticator app (Google Authenticator, Microsoft Authenticator or 1Password), then enter the 6-digit code it shows.</p>
            <div className="ad-qr" role="img" aria-label="QR code for your authenticator app" dangerouslySetInnerHTML={{ __html: enrol.qr }} />
            <p className="ad-muted">Can't scan it? Type this key: <code>{enrol.secret}</code></p>
          </div>}
          {mfaOnly && !enrol && <p className="ad-muted">Enter the code from your authenticator app. If you haven't set it up yet, sign out and sign in again.</p>}
          <Input label="Six-digit code from your authenticator" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={e => setCode(e.target.value)} required />
        </>)}
        {err && <p className="ad-err" role="alert">{err}</p>}
        <Button type="submit" disabled={busy}>{step === 'password' ? 'Continue' : 'Verify'}</Button>
      </form>
    </main>
  );
}

/* ---------- case detail ---------- */
function CaseView({ id, me, onClose, onChanged }) {
  const [c, setC] = useState(null), [err, setErr] = useState(''), [form, setForm] = useState(null);
  const load = useCallback(() => api('GET', `/api/v1/cases/${id}`).then(setC).catch(x => setErr(x.message)), [id]);
  useEffect(() => { load(); }, [load]);
  const act = async (path, body = {}) => {
    setErr('');
    try { await api('POST', `/api/v1/cases/${id}/${path}`, { rev: c.rev, ...body }); setForm(null); await load(); onChanged(); }
    catch (x) { setErr(x.message); if (x.status === 409) load(); }
  };
  if (!c) return <aside className="ad-drawer"><p>{err || 'Loading…'}</p></aside>;
  const mine = c.owner === me.id;
  const field = (k, label, type = 'text') => <Input label={label} type={type} value={form?.[k] || ''} onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))} />;
  return (
    <aside className="ad-drawer" aria-label="Case">
      <header className="ad-drawer-head">
        <div><Badge variant={PRI[c.priority]} appearance="tinted" size="small" label={c.priority} /> <span className="ad-muted">{c.team} · {STATUS[c.status]}</span><h2>{c.title}</h2></div>
        <Button variant="tertiary" size="sm" onClick={onClose} aria-label="Close"><Icon name="X" size="sm" /></Button>
      </header>
      <dl className="ad-facts">
        <div><dt>Why</dt><dd>{c.reason}</dd></div>
        <div><dt>Owner</dt><dd>{c.owner ? (mine ? 'You' : c.ownerName || 'A colleague') : 'Unassigned'}{c.pendingOwner ? ' (handoff pending)' : ''}</dd></div>
        <div><dt>Due</dt><dd className={c.breached ? 'ad-late' : ''}>{when(c.dueAt)}{c.breached ? ' · target missed' : ''}</dd></div>
        {c.dependency && <div><dt>Waiting for</dt><dd>{c.dependency} (follow up {when(c.followUp)})</dd></div>}
        {c.providerPending && <div><dt>Provider</dt><dd>Waiting for the provider's response. The case stays open until it arrives.</dd></div>}
        {c.decision && <div><dt>Decision</dt><dd>{c.decision.code}: {c.decision.reason}. Result: {c.decision.result}</dd></div>}
      </dl>
      <div className="ad-actions">
        {!c.owner && <Button size="sm" onClick={() => act('claim')}>Claim</Button>}
        {c.pendingOwner === me.id && <Button size="sm" onClick={() => act('accept')}>Accept handoff</Button>}
        {mine && ['assigned', 'waiting'].includes(c.status) && <Button size="sm" variant="secondary" onClick={() => act('review')}>Start review</Button>}
        {mine && !['resolved', 'closed'].includes(c.status) && <>
          <Button size="sm" variant="tertiary" onClick={() => setForm({ kind: 'wait' })}>Wait</Button>
          <Button size="sm" variant="tertiary" onClick={() => setForm({ kind: 'resolve' })}>Resolve</Button>
        </>}
        {mine && c.status === 'resolved' && <Button size="sm" variant="tertiary" onClick={() => act('close')}>Close</Button>}
        <Button size="sm" variant="tertiary" onClick={() => setForm({ kind: 'note', vis: 'internal' })}>Add note</Button>
      </div>
      {form?.kind === 'wait' && <div className="ad-form">{field('dependency', 'Waiting for (person, team or provider)')}{field('date', 'Follow up on', 'date')}<Button size="sm" onClick={() => act('wait', { dependency: form.dependency, followUp: form.date ? Date.parse(form.date + 'T09:00:00Z') : null })}>Save</Button></div>}
      {form?.kind === 'resolve' && <div className="ad-form">{field('code', 'Decision code')}{field('reason', 'Reason')}{field('result', 'Confirmed result')}{field('evidence', 'Evidence (reference)')}<Button size="sm" onClick={() => act('resolve', form)}>Resolve</Button></div>}
      {form?.kind === 'note' && <div className="ad-form">{field('text', 'Note')}
        <Select label="Visible to" value={form.vis} onValueChange={v => setForm(f => ({ ...f, vis: v }))}><Option value="internal">Staff only</Option><Option value="customer">Customer-facing reply (draft)</Option></Select>
        <Button size="sm" onClick={() => act('notes', { text: form.text, vis: form.vis })}>Add</Button></div>}
      {err && <p className="ad-err" role="alert">{err}</p>}
      <h3>History</h3>
      <ol className="ad-timeline">{c.events.map((e, i) => <li key={i} className={'k-' + e.kind}><span className="ad-muted">{when(e.at)} · {e.actor}</span><p>{e.text}</p></li>)}</ol>
    </aside>
  );
}

/* ---------- pages ---------- */
function Queue({ me, mineOnly }) {
  const [filters, setFilters] = useState({ team: '', priority: '', owner: mineOnly ? 'me' : '' });
  const [data, setData] = useState(null), [open, setOpen] = useState(null), [err, setErr] = useState('');
  const load = useCallback(() => {
    const q = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
    api('GET', '/api/v1/ops/queue' + (q ? '?' + q : '')).then(setData).catch(x => setErr(x.message));
  }, [filters]);
  useEffect(() => { load(); }, [load]);
  return (
    <section>
      <div className="ad-filters">
        <Select label="Team" value={filters.team} onValueChange={v => setFilters(f => ({ ...f, team: v }))} placeholder="All my teams">{[['', 'All my teams'], ...TEAMS.map(t => [t, t])].map(([v, l]) => <Option key={v || 'all'} value={v}>{l}</Option>)}</Select>
        <Select label="Priority" value={filters.priority} onValueChange={v => setFilters(f => ({ ...f, priority: v }))} placeholder="Any">{['', 'P0', 'P1', 'P2', 'P3'].map(p => <Option key={p || 'any'} value={p}>{p || 'Any'}</Option>)}</Select>
        <Select label="Owner" value={filters.owner} onValueChange={v => setFilters(f => ({ ...f, owner: v }))} placeholder="Anyone">{[['', 'Anyone'], ['me', 'Me'], ['none', 'Unassigned']].map(([v, l]) => <Option key={v || 'any'} value={v}>{l}</Option>)}</Select>
      </div>
      {err && <p className="ad-err">{err}</p>}
      {data?.summary && <p className="ad-muted">Workload: {data.summary.map(s => `${s.team} ${s.priority}: ${s.n}`).join(' · ') || 'nothing open'}</p>}
      <table className="ad-table">
        <thead><tr><th>Priority</th><th>Case</th><th>Team</th><th>Status</th><th>Owner</th><th>Due</th></tr></thead>
        <tbody>
          {data?.cases.map(c => (
            <tr key={c.id} onClick={() => setOpen(c.id)} tabIndex={0} onKeyDown={e => e.key === 'Enter' && setOpen(c.id)} className={open === c.id ? 'on' : ''}>
              <td><Badge variant={PRI[c.priority]} appearance="tinted" size="small" label={c.priority} /></td>
              <td><b>{c.title}</b><div className="ad-muted ad-clip">{c.reason}</div></td>
              <td>{c.team}</td><td>{STATUS[c.status]}</td>
              <td>{c.owner ? (c.owner === me.id ? 'You' : 'Assigned') : <span className="ad-muted">Unassigned</span>}</td>
              <td className={c.breached ? 'ad-late' : ''}>{when(c.dueAt)}</td>
            </tr>
          ))}
          {data && !data.cases.length && <tr><td colSpan={6} className="ad-muted">Nothing here. Good.</td></tr>}
        </tbody>
      </table>
      {open && <CaseView id={open} me={me} onClose={() => setOpen(null)} onChanged={load} />}
    </section>
  );
}

function Today({ me }) {
  const [s, setS] = useState(null);
  useEffect(() => { api('GET', '/api/v1/ops/scorecard').then(setS).catch(() => {}); }, []);
  return (<>
    {s && <div className="ad-kpis">
      <div><b>{s.unassignedUrgent}</b><span>Urgent, unassigned</span></div>
      <div><b className={s.breached ? 'ad-late' : ''}>{s.breached}</b><span>Past their target</span></div>
      <div><b>{s.overdueFollowUps}</b><span>Overdue follow-ups</span></div>
      <div><b>{s.pendingApprovals}</b><span>Waiting for a second person</span></div>
    </div>}
    <h2 className="ad-h2">My cases</h2>
    <Queue me={me} mineOnly />
  </>);
}

function Approvals({ me }) {
  const [list, setList] = useState([]), [err, setErr] = useState('');
  const load = () => api('GET', '/api/v1/ops/actions').then(d => setList(d.actions)).catch(x => setErr(x.message));
  useEffect(() => { load(); }, []);
  const decide = async (id, decision) => { setErr(''); try { await api('POST', `/api/v1/ops/actions/${id}/decide`, { decision }); load(); } catch (x) { setErr(x.message); } };
  return (
    <section>
      <p className="ad-muted">Actions that need a second authorised person. You can't approve your own request.</p>
      {err && <p className="ad-err" role="alert">{err}</p>}
      <table className="ad-table"><thead><tr><th>Action</th><th>Reason</th><th>Requested</th><th></th></tr></thead><tbody>
        {list.map(a => <tr key={a.id}><td><b>{a.kind.replace('_', ' ')}</b><div className="ad-muted">{JSON.stringify(a.payload)}</div></td><td>{a.reason}</td><td>{when(a.created_at)}{a.requested_by === me.id ? ' · you' : ''}</td>
          <td className="ad-row-actions">{a.requested_by !== me.id && <><Button size="sm" onClick={() => decide(a.id, 'approved')}>Approve</Button><Button size="sm" variant="tertiary" onClick={() => decide(a.id, 'rejected')}>Reject</Button></>}</td></tr>)}
        {!list.length && <tr><td colSpan={4} className="ad-muted">Nothing waiting.</td></tr>}
      </tbody></table>
    </section>
  );
}

function Controls() {
  const [list, setList] = useState([]), [err, setErr] = useState(''), [note, setNote] = useState('');
  const load = () => api('GET', '/api/v1/ops/switches').then(d => setList(d.switches)).catch(x => setErr(x.message));
  useEffect(() => { load(); }, []);
  const go = async (key, what) => {
    const reason = prompt(what === 'pause' ? 'Why are you pausing this?' : 'Why should this be switched on? A second person must approve.');
    if (!reason) return;
    setErr(''); setNote('');
    try { await api('POST', `/api/v1/ops/switches/${key}/${what}`, { reason }); if (what === 'enable') setNote('Request sent. A second authorised person must approve it under Approvals.'); load(); }
    catch (x) { setErr(x.message); }
  };
  return (
    <section>
      <p className="ad-muted">Pausing takes effect at once. Switching something on needs a second authorised person.</p>
      {err && <p className="ad-err" role="alert">{err}</p>}{note && <p className="ad-ok" role="status">{note}</p>}
      <table className="ad-table"><thead><tr><th>Service</th><th>State</th><th></th></tr></thead><tbody>
        {list.map(s => <tr key={s.key}><td><b>{s.label}</b><div className="ad-muted">{s.key}</div></td><td><Badge variant={s.enabled ? 'success' : 'neutral'} appearance="tinted" size="small" label={s.enabled ? 'On' : 'Off'} /></td>
          <td className="ad-row-actions">{s.enabled ? <Button size="sm" variant="tertiary" onClick={() => go(s.key, 'pause')}>Pause</Button> : <Button size="sm" variant="tertiary" onClick={() => go(s.key, 'enable')}>Request switch on</Button>}</td></tr>)}
      </tbody></table>
    </section>
  );
}

const PAGES = [['today', 'Today', 'LayoutDashboard'], ['queue', 'Queues', 'Inbox'], ['approvals', 'Approvals', 'UserCheck'], ['controls', 'Controls', 'SlidersHorizontal']];

/* ---------- account ---------- */
function Account() {
  const [v, setV] = useState({ current: '', password: '', confirm: '' }), [msg, setMsg] = useState(null), [busy, setBusy] = useState(false);
  const set = k => e => setV({ ...v, [k]: e.target.value });
  const submit = async e => {
    e.preventDefault(); setMsg(null);
    if (v.password.length < 12) return setMsg({ err: true, text: 'Use at least 12 characters for the new password.' });
    if (v.password !== v.confirm) return setMsg({ err: true, text: 'The new passwords do not match.' });
    setBusy(true);
    try {
      const r = await api('POST', '/api/v1/ops/password', { current: v.current, password: v.password });
      setV({ current: '', password: '', confirm: '' });
      setMsg({ text: 'Password changed.' + (r.signedOut ? ` ${r.signedOut} other sign-in${r.signedOut > 1 ? 's were' : ' was'} ended.` : '') });
    } catch (x) { setMsg({ err: true, text: x.message }); }
    setBusy(false);
  };
  return (
    <form className="ad-card ad-account" onSubmit={submit} noValidate>
      <p className="ad-muted">Use at least 12 characters; a password manager can make one. Changing it signs you out everywhere else.</p>
      <Input label="Current password" type="password" autoComplete="current-password" value={v.current} onChange={set('current')} required />
      <Input label="New password" type="password" autoComplete="new-password" value={v.password} onChange={set('password')} required />
      <Input label="New password again" type="password" autoComplete="new-password" value={v.confirm} onChange={set('confirm')} required />
      {msg && <p className={msg.err ? 'ad-err' : 'ad-ok'} role={msg.err ? 'alert' : 'status'}>{msg.text}</p>}
      <Button type="submit" disabled={busy}>Change password</Button>
    </form>
  );
}

export default function Admin() {
  const [me, setMe] = useState(undefined), [mfa, setMfa] = useState(false);
  const [page, setPage] = useState(() => (location.hash.slice(1) || 'today'));
  const load = () => api('GET', '/api/v1/ops/me').then(m => { setMe(m); setMfa(false); }).catch(x => { setMe(null); setMfa(x.status === 403); });
  useEffect(() => { load(); const on = () => setPage(location.hash.slice(1) || 'today'); addEventListener('hashchange', on); return () => removeEventListener('hashchange', on); }, []);
  if (me === undefined) return <p className="ad-muted" style={{ padding: 24 }}>Loading…</p>;
  if (!me) return <SignIn mfaOnly={mfa} onDone={load} />;
  const signOut = async () => { await api('POST', '/api/v1/ops/signout').catch(() => {}); setMe(null); };
  return (
    <div className="ad-shell">
      <nav className="ad-side" aria-label="Admin">
        <div className="ad-brand"><span className="ad-mark"><Icon name="ShieldCheck" size="sm" color="white" /></span><b>RentWatch Admin</b></div>
        {PAGES.map(([k, l, ic]) => <a key={k} href={'#' + k} className={page === k ? 'on' : ''} aria-current={page === k ? 'page' : undefined}><Icon name={ic} size="sm" aria-hidden="true" />{l}</a>)}
        <div className="ad-me"><b>{me.name}</b><span className="ad-muted">{me.roles.join(', ')}</span><a href="#account" className={page === 'account' ? 'on' : ''}><Icon name="KeyRound" size="sm" aria-hidden="true" />Change password</a><Button size="sm" variant="tertiary" onClick={signOut}>Sign out</Button></div>
      </nav>
      <main className="ad-main">
        <h1>{page === 'account' ? 'Change password' : PAGES.find(p => p[0] === page)?.[1] || 'Today'}</h1>
        {page === 'account' ? <Account /> : page === 'queue' ? <Queue me={me} /> : page === 'approvals' ? <Approvals me={me} /> : page === 'controls' ? <Controls /> : <Today me={me} />}
      </main>
    </div>
  );
}
