// RentWatch Admin: the staff platform (operations console), separate from the landlord and tenant app.
// Served on its own host (admin.rentwatch.org.uk) with its own sign-in and two-step verification. It only talks to the
// staff API (/api/v1/ops/*, /api/v1/cases/*), which the server refuses on the app's host.
import { useEffect, useState } from 'react';
import { Logo } from '../brand/logo.jsx';
import { StaffTable } from './table.jsx';
import { Button } from '@nokgridcore/ui/button';
import { Input } from '@nokgridcore/ui/input';
import { Icon } from '@nokgridcore/ui/icon';
import { Drawer } from '@nokgridcore/ui/drawer';
import { Tab } from '@nokgridcore/ui/tab';
import { TabGroup } from '@nokgridcore/ui/tab-group';

import { api, when, label, Wait, AdSkTable, Loading, Pending, Text, Bone, ShellSkeleton, seenBefore, rememberSeen, AdSkFields, route, href } from './shared.jsx';
import { Today, Queues, Partners, Developments, Investors, Finance, Controls, TodaySkeleton } from './workspaces.jsx';
import { Landlords, Signups } from './sections/landlords.jsx';
import { Tenants } from './sections/tenants.jsx';
import { Lettings } from './lettings.jsx';

// Navigation (admin platform plan, section 2.1): one item per job, each shown only to the roles that may use it (the
// server sends `sections` and enforces the same rule). Analytics arrives in Phase 2 and stays hidden until then.
const NAV = [
  ['dashboard', 'Dashboard', 'LayoutDashboard'], ['support', 'Support', 'Inbox'], ['landlords', 'Landlords', 'Building2'], ['tenants', 'Tenants', 'Users'],
  ['developers', 'Developers', 'Building'], ['investors', 'Investors', 'TrendingUp'], ['lettings', 'Lettings', 'ClipboardList'], ['finance', 'Finance', 'Wallet'], ['system', 'System', 'SlidersHorizontal'],
];
const OPEN_TO_ALL = ['dashboard'];
// Older links (bookmarks, emails, case pages) still land in the right place.
function legacy() {
  const [path, qs = ''] = location.hash.slice(1).split('?'), p = new URLSearchParams(qs);
  const to = { today: '#dashboard', queue: '#support', approvals: '#support/approvals', people: '#landlords', developments: '#developers',
    controls: `#system${p.get('tab') ? '?tab=' + p.get('tab') : ''}`, rent: p.get('t') ? href('tenants', p.get('t'), 'tenancy') : '#tenants' }[path];
  if (to) history.replaceState(null, '', to);
}
// Which nav item a page belongs to (Sign-ups in progress sits under Landlords).
const navOf = page => (page === 'signups' ? 'landlords' : page);

/* ---------- sign-in ---------- */
function SignIn({ onDone, mfaOnly, notice, onForgot }) {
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
        <div className="ad-brand"><Logo height={30} /><b>Admin</b></div>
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
        {notice && <p className="ad-ok" role="status">{notice}</p>}
        <Button type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Checking…">{step === 'password' ? 'Continue' : 'Verify'}</Pending></Button>
        {step === 'password' && <Button type="button" variant="tertiary" size="sm" onClick={onForgot}>Forgotten password?</Button>}
      </form>
    </main>
  );
}

// Forgotten password: ask for a link, then (from the emailed link, #reset=…) choose a new password with the
// authenticator code. Links work once and expire after 30 minutes.
function Forgot({ onBack }) {
  const [email, setEmail] = useState(''), [err, setErr] = useState(''), [sent, setSent] = useState(false), [busy, setBusy] = useState(false);
  const submit = async e => { e.preventDefault(); setErr(''); setBusy(true); try { await api('POST', '/api/v1/ops/reset/request', { email }); setSent(true); } catch (x) { setErr(x.message); } setBusy(false); };
  return (
    <main className="ad-auth">
      <form className="ad-auth-card" onSubmit={submit} noValidate>
        <div className="ad-brand"><Logo height={30} /><b>Admin</b></div>
        <h2 className="ad-h">Reset your password</h2>
        <p className="ad-muted">The link works once and expires in 30 minutes. You'll also need your authenticator app.</p>
        <Input label="Staff email" type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required />
        {err && <p className="ad-err" role="alert">{err}</p>}
        {sent && <p className="ad-ok" role="status">If that email belongs to a staff account, we've sent a reset link. Check your inbox.</p>}
        <Button type="submit" disabled={busy || sent} aria-busy={busy || undefined}><Pending busy={busy} pending="Sending…">Send reset link</Pending></Button>
        <Button type="button" variant="tertiary" size="sm" onClick={onBack}>Back to sign in</Button>
      </form>
    </main>
  );
}
function Reset({ token, onDone }) {
  const [info, setInfo] = useState(null), [v, setV] = useState({}), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { api('POST', '/api/v1/ops/reset/info', { token }).then(setInfo).catch(x => setErr(x.message)); }, [token]);
  const set = k => e => setV(x => ({ ...x, [k]: e.target.value }));
  const submit = async e => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      if (v.password !== v.confirm) throw new Error('The two passwords are different.');
      await api('POST', '/api/v1/ops/reset', { token, ...v });
      onDone('Password changed and every session signed out. Sign in with your new password.');
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <main className="ad-auth">
      <form className="ad-auth-card" onSubmit={submit} noValidate>
        <div className="ad-brand"><Logo height={30} /><b>Admin</b></div>
        <h2 className="ad-h">Choose a new password</h2>
        {!info && !err && <AdSkFields n={2} label="your reset link" />}
        {info && <>
          <Input label="New password (at least 12 characters)" type="password" autoComplete="new-password" value={v.password || ''} onChange={set('password')} required />
          <Input label="New password again" type="password" autoComplete="new-password" value={v.confirm || ''} onChange={set('confirm')} required />
          {info.needsCode && <Input label="Six-digit code from your authenticator" inputMode="numeric" autoComplete="one-time-code" value={v.code || ''} onChange={set('code')} required />}
          <Button type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Changing…">Change password</Pending></Button>
        </>}
        {err && <p className="ad-err" role="alert">{err}</p>}
        {err && !info && <Button type="button" variant="tertiary" size="sm" onClick={() => onDone(null, true)}>Ask for a new link</Button>}
        <p className="ad-muted">Changing your password signs you out everywhere and is recorded in the audit log.</p>
      </form>
    </main>
  );
}

function Approvals({ me }) {
  const [list, setList] = useState(null), [err, setErr] = useState('');
  const load = () => { setErr(''); return api('GET', '/api/v1/ops/actions').then(d => setList(d.actions)).catch(x => setErr(x.message)); };
  useEffect(() => { load(); }, []);
  const decide = async (id, decision) => { setErr(''); try { await api('POST', `/api/v1/ops/actions/${id}/decide`, { decision }); load(); } catch (x) { setErr(x.message); } };
  return (
    <section>
      <p className="ad-muted">Actions that need a second authorised person. You can't approve your own request.</p>
      {err && <p className="ad-err" role="alert">{err}</p>}
      <Wait q={{ data: list, err, load }} label="approvals"><AdSkTable cols={['Action', 'Reason', 'Requested', '']} rows={2} widths={[['50%', '80%'], '70%', '60%', '']} /></Wait>
      {list && <StaffTable cols={['Action', 'Reason', 'Requested', '']} rows={<>
        {list.map(a => <tr key={a.id}><td><b>{label('status', a.kind)}</b><div className="ad-muted">{JSON.stringify(a.payload)}</div></td><td>{a.reason}</td><td>{when(a.created_at)}{a.requested_by === me.id ? ' · you' : ''}</td>
          <td className="ad-row-actions">{a.requested_by !== me.id && <><Button size="sm" onClick={() => decide(a.id, 'approved')}>Approve</Button><Button size="sm" variant="tertiary" onClick={() => decide(a.id, 'rejected')}>Reject</Button></>}</td></tr>)}
        {!list.length && <tr><td colSpan={4} className="ad-muted">Nothing waiting.</td></tr>}
      </>} />}
    </section>
  );
}

/* ---------- Support (Cases, Approvals, Partner applications; the inbox arrives in Session B) ---------- */
function SupportSection({ me }) {
  const r = route();
  const tabs = [['cases', 'Cases'], ['approvals', 'Approvals'], ...(me.roles.some(x => ['support', 'reviewer', 'owner'].includes(x)) ? [['partners', 'Partner applications']] : [])];
  const tab = tabs.some(([k]) => k === r.id) ? r.id : 'cases';
  return (<>
    <div className="ad-tabs"><TabGroup activeIndex={tabs.findIndex(([k]) => k === tab)} onActiveIndexChange={i => { location.hash = i ? href('support', tabs[i][0]) : '#support'; }} role="tablist" aria-label="Support">{tabs.map(([k, l]) => <Tab key={k} label={l} role="tab" aria-selected={tab === k} />)}</TabGroup></div>
    {tab === 'cases' && <Queues me={me} canOpen={me.roles.some(x => ['support', 'reviewer', 'owner'].includes(x))} />}
    {tab === 'approvals' && <Approvals me={me} />}
    {tab === 'partners' && <Partners />}
  </>);
}

/* ---------- account ---------- */
function Account() {
  const [v, setV] = useState({ current: '', password: '', confirm: '' }), [msg, setMsg] = useState(null), [busy, setBusy] = useState(false);
  // (the Change password button below keeps its width while it waits)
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
      <p className="ad-muted">Changing it signs you out everywhere else.</p>
      <Input label="Current password" type="password" autoComplete="current-password" value={v.current} onChange={set('current')} required />
      <Input label="New password (at least 12 characters)" type="password" autoComplete="new-password" value={v.password} onChange={set('password')} required />
      <Input label="New password again" type="password" autoComplete="new-password" value={v.confirm} onChange={set('confirm')} required />
      {msg && <p className={msg.err ? 'ad-err' : 'ad-ok'} role={msg.err ? 'alert' : 'status'}>{msg.text}</p>}
      <Button type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Changing…">Change password</Pending></Button>
    </form>
  );
}

// The menu: the same links in the sidebar (wide screens) and in the drawer (below 900px).
function Menu({ nav, page, me, signOut, onNavigate }) {
  const cur = navOf(page);
  return (<>
    {nav.map(([k, l, ic]) => <a key={k} href={'#' + k} onClick={onNavigate} className={cur === k ? 'on' : ''} aria-current={cur === k ? 'page' : undefined}><Icon name={ic} size="sm" aria-hidden="true" />{l}</a>)}
    <div className="ad-me"><b>{me.name}</b><span className="ad-muted">{me.roles.map(r => label('role', r)).join(', ')}</span><a href="#account" onClick={onNavigate} className={page === 'account' ? 'on' : ''}><Icon name="KeyRound" size="sm" aria-hidden="true" />Change password</a><Button size="sm" variant="tertiary" onClick={signOut}>Sign out</Button></div>
  </>);
}

export default function Admin() {
  const [me, setMe] = useState(undefined), [mfa, setMfa] = useState(false), [notice, setNotice] = useState(''), [forgot, setForgot] = useState(false), [drawer, setDrawer] = useState(false);
  legacy();
  const [page, setPage] = useState(() => route().page), [, bump] = useState(0);
  const load = () => api('GET', '/api/v1/ops/me').then(m => { setMe(m); setMfa(false); }).catch(x => { setMe(null); setMfa(x.status === 403); });
  useEffect(() => { load(); const on = () => { legacy(); setPage(route().page); bump(x => x + 1); }; addEventListener('hashchange', on); return () => removeEventListener('hashchange', on); }, []);
  // Starting up (Founder, 30 Dec 2026): the console's shell, or the sign-in card, at its size.
  const menuOf = m => NAV.filter(([k]) => OPEN_TO_ALL.includes(k) || (m.sections || []).includes(k));
  useEffect(() => { if (me !== undefined) rememberSeen('rw_staff_shell', me ? menuOf(me).map(([k]) => k).join(',') : false); }, [me]);
  if (me === undefined) {
    const last = seenBefore('rw_staff_shell'), keys = last.split(',');
    return (
      <ShellSkeleton signedIn={!!last} label="RentWatch Admin" brand={<div className="ad-brand"><Logo height={30} /><b>Admin</b></div>} account="Change password"
        nav={NAV.filter(([k]) => keys.includes(k)).length ? NAV.filter(([k]) => keys.includes(k)) : NAV.filter(([k]) => OPEN_TO_ALL.includes(k))} page={navOf(page)} title={(NAV.find(p => p[0] === navOf(page)) || [])[1]}>{page === 'dashboard' ? <TodaySkeleton /> : null}</ShellSkeleton>
    );
  }
  const resetToken = location.hash.startsWith('#reset=') ? location.hash.slice(7) : null;
  const leave = (msg, again) => { history.replaceState(null, '', location.pathname); setNotice(msg || ''); setForgot(!!again); load(); };
  if (resetToken) return <Reset token={resetToken} onDone={leave} />;
  if (!me && forgot) return <Forgot onBack={() => setForgot(false)} />;
  if (!me) return <SignIn mfaOnly={mfa} onDone={load} notice={notice} onForgot={() => { setNotice(''); setForgot(true); }} />;
  const signOut = async () => { await api('POST', '/api/v1/ops/signout').catch(() => {}); setDrawer(false); setMe(null); };
  const nav = menuOf(me);
  const allowed = page === 'account' || nav.some(([k]) => k === navOf(page));
  const title = page === 'account' ? 'Change password' : page === 'signups' ? 'Landlords' : (NAV.find(p => p[0] === page) || NAV[0])[1];
  const views = { dashboard: Today, support: SupportSection, landlords: Landlords, signups: Signups, tenants: Tenants, developers: Developments, investors: Investors, lettings: Lettings, finance: Finance, system: Controls };
  const View = page === 'account' ? Account : allowed ? views[page] || Today : null;
  const held = me.held?.length && ['developers', 'investors', 'lettings'].includes(page) && me.held.includes(page);
  return (
    <div className="ad-shell">
      <nav className="ad-side" aria-label="Admin">
        <div className="ad-brand"><Logo height={30} /><b>Admin</b></div>
        <Menu nav={nav} page={page} me={me} signOut={signOut} />
      </nav>
      {/* Phones and narrow windows: a top bar with the menu button; the menu opens in a drawer from the left. */}
      <header className="ad-top">
        <Button variant="tertiary" size="sm" icon="Menu" iconPosition="only" aria-label="Open the menu" aria-expanded={drawer} onClick={() => setDrawer(true)} />
        <div className="ad-brand"><Logo height={26} /><b>Admin</b></div>
      </header>
      <Drawer open={drawer} onOpenChange={setDrawer} side="start" width="288px" aria-label="Admin menu" className="ad-drawer-nav">
        <nav className="ad-side ad-side-drawer" aria-label="Admin">
          <div className="ad-drawer-top"><div className="ad-brand"><Logo height={30} /><b>Admin</b></div><Button variant="tertiary" size="sm" icon="X" iconPosition="only" aria-label="Close the menu" onClick={() => setDrawer(false)} /></div>
          <Menu nav={nav} page={page} me={me} signOut={signOut} onNavigate={() => setDrawer(false)} />
        </nav>
      </Drawer>
      <main className="ad-main">
        <h1>{title}</h1>
        {held ? <p className="ad-test" role="note"><b>Held back on production.</b> Customers can't use this area yet; staff see records only.</p> : null}
        {View ? <View me={me} key={page === 'landlords' || page === 'tenants' ? `${page}/${route().id || ''}` : location.hash} /> : <p className="ad-err">Your role doesn't include this section.</p>}
      </main>
    </div>
  );
}
