// RentWatch for Investors (rentwatch.org.uk/invest), in illustration mode: sign up or sign in (password plus an
// authenticator app), see a sample portfolio and the performance of each holding, browse the fictional catalogue and
// register interest. Nothing here is a real investment: every screen says so, and no money or commitment is taken.
import { useEffect, useState } from 'react';
import { Logo } from '../brand/logo.jsx';
import { Tab } from '@nokgridcore/ui/tab';
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { StaffTable } from '../admin/table.jsx';
import { Button } from '@nokgridcore/ui/button';
import { Input } from '@nokgridcore/ui/input';
import { Checkbox } from '@nokgridcore/ui/checkbox';
import { Icon } from '@nokgridcore/ui/icon';
import { api, when, useLoad, Err, Ok, Tag, LegalNote, More, ShellSkeleton, seenBefore, rememberSeen, Loading, Failed, Text, Bone, Pending, Wait, AdSkTiles, AdSkTable, AdSkSection, AdSkFields } from '../admin/shared.jsx';
import { pct } from '../../src/shared/invest-demo.js';

const money = p => (p < 0 ? '−' : '') + '£' + Math.abs(p / 100).toLocaleString('en-GB', { maximumFractionDigits: 0 });
const signed = p => (p >= 0 ? '+' : '−') + money(Math.abs(p)).replace('−', '');
const month = m => new Date(m + '-01T12:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
const q = () => new URLSearchParams(location.hash.split('?')[1] || '');
const page = () => location.hash.slice(1).split('?')[0] || 'portfolio';
const NAV = [['portfolio', 'Portfolio', 'PieChart'], ['opportunities', 'Opportunities', 'Search'], ['interests', 'My interests', 'Star']];
const STATUS = { open: ['Open', 'success'], closing: ['Closing soon', 'warning'], funded: ['Fully funded', 'neutral'] };

export const Notice = () => (
  <div className="iv-notice" role="note"><Icon name="Info" size="sm" aria-hidden="true" />
    <p><b>Illustration only. No investment is available.</b> Every opportunity, holding and figure here is fictional. You can't invest, reserve or pay, and registering interest commits you to nothing.</p>
  </div>
);
const Brand = () => <div className="ad-brand"><Logo height={30} /><b>for Investors</b></div>;

/* ---------- sign up / sign in ---------- */
function Enrol({ enrol }) {
  if (!enrol) return null;
  return (<div className="ad-enrol">
    <p>Set up two-step sign-in: scan this code with an authenticator app (Google Authenticator, Microsoft Authenticator or 1Password), then enter the 6-digit code it shows.</p>
    <div className="ad-qr" role="img" aria-label="QR code for your authenticator app" dangerouslySetInnerHTML={{ __html: enrol.qr }} />
    <p className="ad-muted">Can't scan it? Type this key: <code>{enrol.secret}</code></p>
  </div>);
}
function Access({ onDone }) {
  const resetToken = location.hash.startsWith('#reset=') ? location.hash.slice(7) : null;
  const [mode, setMode] = useState(resetToken ? 'reset' : page() === 'signup' ? 'signup' : 'signin');
  const [v, setV] = useState({}), [err, setErr] = useState(''), [msg, setMsg] = useState(''), [enrol, setEnrol] = useState(null), [busy, setBusy] = useState(false), [reset, setReset] = useState(null);
  useEffect(() => { if (resetToken) api('POST', '/api/v1/invest/reset/info', { token: resetToken }).then(setReset).catch(e => setErr(e.message)); }, []);
  const go = m => e => { e?.preventDefault(); setMode(m); setErr(''); setMsg(''); };
  const interest = q().get('interest');
  const set = k => e => setV(x => ({ ...x, [k]: e.target.value }));
  const run = fn => async e => { e.preventDefault(); setErr(''); setBusy(true); try { await fn(); } catch (x) { setErr(x.message); } setBusy(false); };
  const after = r => { setEnrol(r.enrol || null); setMode('mfa'); };
  const finish = async () => {
    await api('POST', '/api/v1/invest/mfa', { code: v.code });
    // Coming from "Register interest" on the website: record it now that the person is signed in.
    if (interest) { await api('POST', '/api/v1/invest/interests', { opportunityId: interest }).catch(() => {}); location.hash = 'interests?added=' + interest; }
    else location.hash = 'portfolio';
    onDone();
  };
  return (
    <main className="ad-auth"><div className="ad-auth-card iv-auth">
      <Brand />
      <p className="iv-auth-label"><b>Illustration only. No investment is available.</b></p>
      {interest && mode !== 'mfa' && <p className="iv-pending">To register your interest, {mode === 'signup' ? 'create an account' : 'sign in'} first. We'll record it straight after.</p>}
      {mode === 'signin' && <form className="dv-form" onSubmit={run(async () => after(await api('POST', '/api/v1/invest/signin', { email: v.email, password: v.password })))}>
        <Input label="Email" type="email" autoComplete="username" value={v.email || ''} onChange={set('email')} />
        <Input label="Password" type="password" autoComplete="current-password" value={v.password || ''} onChange={set('password')} />
        <Err>{err}</Err><Ok>{msg}</Ok><Button type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Signing in…">Sign in</Pending></Button>
        <Button type="button" variant="tertiary" size="sm" onClick={go('forgot')}>Forgotten password?</Button>
        <p className="ad-muted">New to RentWatch for Investors? <a href="#" onClick={e => { e.preventDefault(); setMode('signup'); setErr(''); }}>Create an account</a></p>
      </form>}
      {mode === 'signup' && <form className="dv-form" onSubmit={run(async () => {
        if (v.password !== v.confirm) throw new Error('The two passwords are different.');
        after(await api('POST', '/api/v1/invest/signup', { name: v.name, email: v.email, password: v.password, acknowledge: !!v.ack }));
      })}>
        <Input label="Your name" autoComplete="name" value={v.name || ''} onChange={set('name')} />
        <Input label="Email" type="email" autoComplete="email" value={v.email || ''} onChange={set('email')} />
        <Input label="Choose a password (at least 12 characters)" type="password" autoComplete="new-password" value={v.password || ''} onChange={set('password')} />
        <Input label="Password again" type="password" autoComplete="new-password" value={v.confirm || ''} onChange={set('confirm')} />
        <Checkbox label="I understand this is an illustration: no investment is available, and registering interest commits me to nothing." checked={!!v.ack} onChange={e => setV(x => ({ ...x, ack: e.target.checked }))} />
        <LegalNote />
        <Err>{err}</Err><Button type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Creating…">Create account</Pending></Button>
        <p className="ad-muted">Already have an account? <a href="#" onClick={e => { e.preventDefault(); setMode('signin'); setErr(''); }}>Sign in</a></p>
        <p className="ad-muted">We keep your name, email and the opportunities you mark, only for this account. <a href="/#for-investors">Back to For investors</a></p>
      </form>}
      {mode === 'forgot' && <form className="dv-form" onSubmit={run(async () => { await api('POST', '/api/v1/invest/reset/request', { email: v.email }); setMsg("If that email has an account, we've sent a link to reset your password. It works once and expires in 1 hour."); })}>
        <p className="ad-muted">We'll email you a link to choose a new password. You'll also need your authenticator app.</p>
        <Input label="Email" type="email" autoComplete="username" value={v.email || ''} onChange={set('email')} />
        <Err>{err}</Err><Ok>{msg}</Ok>
        <Button type="submit" disabled={busy || !!msg} aria-busy={busy || undefined}><Pending busy={busy} pending="Sending…">Send reset link</Pending></Button>
        <Button type="button" variant="tertiary" size="sm" onClick={go('signin')}>Back to sign in</Button>
      </form>}
      {mode === 'reset' && <form className="dv-form" onSubmit={run(async () => {
        if (v.password !== v.confirm) throw new Error('The two passwords are different.');
        await api('POST', '/api/v1/invest/reset', { token: resetToken, password: v.password, confirm: v.confirm, code: v.code });
        history.replaceState(null, '', location.pathname + '#signin'); setV({}); setMode('signin'); setMsg('Password changed. Sign in with your new password.');
      })}>
        <h2 className="iv-h">Choose a new password</h2>
        {!reset && !err && <AdSkFields n={2} label="your reset link" />}
        {reset && <>
          <Input label="New password (at least 12 characters)" type="password" autoComplete="new-password" value={v.password || ''} onChange={set('password')} />
          <Input label="New password again" type="password" autoComplete="new-password" value={v.confirm || ''} onChange={set('confirm')} />
          {reset.needsCode && <Input label="Code from your authenticator app" inputMode="numeric" autoComplete="one-time-code" value={v.code || ''} onChange={set('code')} />}
          <Button type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Changing…">Change password</Pending></Button>
        </>}
        <Err>{err}</Err>
        {err && <Button type="button" variant="tertiary" size="sm" onClick={() => { history.replaceState(null, '', location.pathname + '#signin'); go('forgot')(); }}>Ask for a new link</Button>}
        <p className="ad-muted">Changing your password signs you out on every device.</p>
      </form>}
      {mode === 'mfa' && <form className="dv-form" onSubmit={run(finish)}>
        <Enrol enrol={enrol} />
        {!enrol && <p className="ad-muted">Enter the current code from your authenticator app.</p>}
        <Input label="6-digit code" inputMode="numeric" autoComplete="one-time-code" value={v.code || ''} onChange={set('code')} />
        <Err>{err}</Err><Button type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Checking…">Verify</Pending></Button>
      </form>}
    </div></main>
  );
}

/* ---------- charts (plain SVG, labelled for screen readers) ---------- */
function Line({ points, height = 180, label }) {
  if (!points.length) return null;
  const w = 640, pad = 28, vals = points.map(p => p.value), min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
  const x = i => pad + (i * (w - pad * 2)) / Math.max(points.length - 1, 1), y = v => height - pad - ((v - min) / span) * (height - pad * 2);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const up = vals[vals.length - 1] >= vals[0];
  return (
    <figure className="iv-chart">
      <svg viewBox={`0 0 ${w} ${height}`} role="img" aria-label={`${label}: from ${money(vals[0])} in ${month(points[0].month)} to ${money(vals[vals.length - 1])} in ${month(points[points.length - 1].month)}`}>
        <line x1={pad} x2={w - pad} y1={height - pad} y2={height - pad} className="iv-axis" />
        <path d={`${d} L${x(points.length - 1)},${height - pad} L${x(0)},${height - pad} Z`} className={'iv-area ' + (up ? 'up' : 'down')} />
        <path d={d} className={'iv-line ' + (up ? 'up' : 'down')} />
        <text x={pad} y={height - 8} className="iv-tick">{month(points[0].month)}</text>
        <text x={w - pad} y={height - 8} textAnchor="end" className="iv-tick">{month(points[points.length - 1].month)}</text>
        <text x={pad} y={16} className="iv-tick">{money(max)}</text>
      </svg>
    </figure>
  );
}
const Change = ({ value, bp }) => <span className={value >= 0 ? 'iv-up' : 'iv-down'}><Icon name={value >= 0 ? 'TrendingUp' : 'TrendingDown'} size="sm" aria-hidden="true" /> {signed(value)}{bp !== undefined && ` (${bp >= 0 ? '+' : ''}${pct(bp)})`}</span>;

/* ---------- pages ---------- */
const HOLDING_COLS = ['Holding', 'Units', 'Invested', 'Value', 'Change', 'Distributions', 'Total return'];
// The sample portfolio while it loads: tiles, the value chart and the holdings table at their size.
const PortfolioSkeleton = () => (<>
  <p className="ad-muted" aria-hidden="true"><Text w="min(380px, 80%)" /></p>
  <AdSkTiles n={5} />
  <AdSkSection title="Portfolio value" intro><Bone className="sk-chart" w="100%" h={220} /></AdSkSection>
  <AdSkSection title="Holdings"><AdSkTable cols={HOLDING_COLS} rows={3} widths={[['70%', '90%'], '30%', '50%', '50%', '40%', '50%', '40%']} /></AdSkSection>
</>);
function Portfolio() {
  const pq = useLoad('/api/v1/invest/portfolio'), { data: p, err } = pq;
  if (!p) return <><Err>{err}</Err><Wait q={pq} label="your sample portfolio"><PortfolioSkeleton /></Wait></>;
  return (<>
    <p className="ad-muted">Sample portfolio · valued {when(p.asOf).split(',')[0]} · {p.label}</p>
    <div className="ad-kpis">
      <div><b>{money(p.value)}</b><span>Current value</span></div>
      <div><b>{money(p.invested)}</b><span>Invested</span></div>
      <div><b><Change value={p.gain} /></b><span>Change in value</span></div>
      <div><b>{money(p.paid)}</b><span>Distributions paid</span></div>
      <div><b className={p.totalReturnBp >= 0 ? 'iv-up' : 'iv-down'}>{p.totalReturnBp >= 0 ? '+' : ''}{pct(p.totalReturnBp)}</b><span>Total return (value change + distributions)</span></div>
    </div>
    <section className="ad-section"><div className="ad-section-head"><div><h2>Portfolio value</h2><p className="ad-muted">Valuations are estimates; you may not be able to sell at this value.</p></div></div>
      <Line points={p.history.filter(x => x.value > 0)} label="Portfolio value" />
    </section>
    <section className="ad-section"><div className="ad-section-head"><div><h2>Holdings</h2></div></div>
      <div className="iv-alloc" aria-label="Allocation by holding">{p.holdings.map((h, i) => <span key={h.opportunityId} className={'c' + i} style={{ flex: h.value }} title={`${h.name}: ${pct(Math.round((h.value / p.value) * 10000))}`} />)}</div>
      <StaffTable cols={HOLDING_COLS} rows={<>
        {p.holdings.map((h, i) => <tr key={h.opportunityId} className="iv-row" onClick={() => { location.hash = 'holding?id=' + h.opportunityId; }}>
          <td><span className={'iv-dot c' + i} aria-hidden="true" /> <a href={'#holding?id=' + h.opportunityId}><b>{h.name}</b></a><div className="ad-muted">{h.place} · {h.stage} · since {month(h.since)}</div></td>
          <td>{h.units}</td><td>{money(h.invested)}</td><td>{money(h.value)}</td><td><Change value={h.gain} /></td><td>{money(h.paid)}</td>
          <td className={h.totalReturnBp >= 0 ? 'iv-up' : 'iv-down'}>{h.totalReturnBp >= 0 ? '+' : ''}{pct(h.totalReturnBp)}</td></tr>)}
      </>} />
    </section>
  </>);
}
function Holding() {
  const pq = useLoad('/api/v1/invest/portfolio'), { data: p, err } = pq;
  if (!p) return <><Err>{err}</Err><Wait q={pq} label="the holding"><a className="ad-muted" aria-hidden="true">← Portfolio</a><h1 aria-hidden="true"><Text w="min(320px, 70%)" /></h1><p className="ad-muted" aria-hidden="true"><Text w="min(380px, 80%)" /></p><AdSkTiles n={4} /></Wait></>;
  const h = p.holdings.find(x => x.opportunityId === q().get('id'));
  if (!h) return <p>That holding isn't in your portfolio. <a href="#portfolio">Back to portfolio</a></p>;
  return (<>
    <a href="#portfolio" className="ad-muted">← Portfolio</a>
    <h1>{h.name}</h1>
    <p className="ad-muted">{h.place} · {h.stage} · {h.units} units since {month(h.since)} · {p.label}</p>
    <div className="ad-kpis">
      <div><b>{money(h.value)}</b><span>Current value</span></div>
      <div><b>{money(h.invested)}</b><span>Invested</span></div>
      <div><b><Change value={h.gain} /></b><span>Change in value</span></div>
      <div><b>{money(h.paid)}</b><span>Distributions paid</span></div>
      <div><b className={h.totalReturnBp >= 0 ? 'iv-up' : 'iv-down'}>{h.totalReturnBp >= 0 ? '+' : ''}{pct(h.totalReturnBp)}</b><span>Total return</span></div>
    </div>
    <section className="ad-section"><div className="ad-section-head"><div><h2>Value over time</h2></div></div><Line points={h.history} label={`${h.name} value`} /></section>
    <section className="ad-section"><div className="ad-section-head"><div><h2>Distributions</h2><p className="ad-muted">{h.distributions.length ? 'Paid from rent after running costs. Past distributions do not guarantee future ones.' : 'None yet: the scheme is still being built, so there is no rent to distribute.'}</p></div></div>
      {h.distributions.length > 0 && <StaffTable cols={['Month', 'Amount', 'Status']} rows={<>{h.distributions.slice().reverse().map(d => <tr key={d.month}><td>{month(d.month)}</td><td>{money(d.amount)}</td><td><Tag tone="success">{d.status}</Tag></td></tr>)}</>} />}
    </section>
    <section className="ad-section"><div className="ad-section-head"><div><h2>Monthly valuations</h2></div></div>
      <StaffTable cols={['Month', 'Value', 'Change on invested']} rows={<>{h.history.slice().reverse().map(x => <tr key={x.month}><td>{month(x.month)}</td><td>{money(x.value)}</td><td><Change value={x.value - h.invested} /></td></tr>)}</>} />
    </section>
  </>);
}
export function OpportunityCard({ o, action }) {
  const [label, tone] = STATUS[o.status];
  return (
    <article className="iv-op">
      <div className="iv-op-top"><Tag tone={o.access === 'private' ? 'info' : 'neutral'}><Icon name={o.access === 'private' ? 'Lock' : 'Globe'} size="sm" aria-hidden="true" /> {o.access === 'private' ? 'Private' : 'Public'}</Tag><Tag tone={tone}>{label}</Tag></div>
      <h3>{o.name}</h3>
      <p className="ad-muted"><Icon name="MapPin" size="sm" aria-hidden="true" /> {o.place} · {o.type} · {o.homes} homes</p>
      <p>{o.summary}</p>
      <div className="iv-bar" role="img" aria-label={`${pct(o.raisedBp)} of ${money(o.raise)} raised (fictional)`}><span style={{ width: Math.min(o.raisedBp / 100, 100) + '%' }} /></div>
      <p className="ad-muted">{pct(o.raisedBp)} of {money(o.raise)} (fictional)</p>
      <dl className="iv-facts">
        <div><dt>Minimum</dt><dd>{money(o.minimum)}</dd></div>
        <div><dt>Target yield</dt><dd>{pct(o.targetYieldBp[0])}–{pct(o.targetYieldBp[1])}</dd></div>
        <div><dt>Term</dt><dd>{o.termYears} years</dd></div>
        <div><dt>Stage</dt><dd>{o.stage}</dd></div>
      </dl>
      <details><summary>Main risks</summary><ul>{o.risks.map(r => <li key={r}>{r}</li>)}</ul></details>
      {action}
    </article>
  );
}
function Opportunities() {
  const [data, setData] = useState(null), [err, setErr] = useState(''), [msg, setMsg] = useState(''), [show, setShow] = useState('all');
  const load = () => { setErr(''); return api('GET', '/api/v1/invest/opportunities').then(setData).catch(e => setErr(e.message)); };
  useEffect(() => { load(); }, []);
  const act = async (o, on) => { setErr(''); setMsg(''); try { const r = await api('POST', on ? '/api/v1/invest/interests' : '/api/v1/invest/interests/withdraw', { opportunityId: o.id }); setMsg(on ? r.message : `Interest in ${o.name} withdrawn.`); load(); } catch (x) { setErr(x.message); } };
  const list = (data?.opportunities || []).filter(o => show === 'all' || o.access === show);
  return (<>
    <div className="iv-filter">{(() => { const F = [['all', 'All'], ['public', 'Public'], ['private', 'Private']]; return <TabGroup appearance="elevated" width="intrinsic" activeIndex={Math.max(0, F.findIndex(([k]) => k === show))} onActiveIndexChange={i => setShow(F[i][0])} role="tablist" aria-label="Show">{F.map(([k, l]) => <Tab key={k} label={l} role="tab" aria-selected={show === k} />)}</TabGroup>; })()}</div>
    <More label="Public and private">Public opportunities would be open to anyone who passes the partner's checks; private ones only to eligible investors (for example certified sophisticated or high-net-worth). In this illustration both are fictional.</More>
    <Err>{err}</Err><Ok>{msg}</Ok>
    {!data && (err ? <Failed onRetry={load} /> : (
      <Loading label="opportunities" className="iv-ops">
        {[0, 1, 2].map(i => <article key={i} className="iv-op sk-inert" aria-hidden="true"><div className="iv-op-top"><Bone className="sk-chip" w={70} h={22} /><Bone className="sk-chip" w={90} h={22} /></div><h3><Text w="70%" /></h3><p className="ad-muted"><Text w="90%" /><br /><Text w="60%" /></p><dl className="ad-facts">{[0, 1, 2, 3].map(j => <div key={j}><dt><Text w="60%" /></dt><dd><Text w="40%" /></dd></div>)}</dl><Bone className="sk-btn sm" w={140} /></article>)}
      </Loading>
    ))}
    <div className="iv-ops">{list.map(o => <OpportunityCard key={o.id} o={o} action={o.status === 'funded' ? <p className="ad-muted">Fully funded.</p> : o.interested
      ? <div className="iv-op-act"><Tag tone="success"><Icon name="Check" size="sm" aria-hidden="true" /> Interest registered</Tag><Button size="sm" variant="tertiary" onClick={() => act(o, false)}>Withdraw</Button></div>
      : <Button size="sm" onClick={() => act(o, true)}>Register interest</Button>} />)}</div>
  </>);
}
function Interests({ me, reload }) {
  const added = q().get('added');
  const withdraw = async id => { await api('POST', '/api/v1/invest/interests/withdraw', { opportunityId: id }); reload(); };
  return (<>
    {added && <Ok>Interest recorded. Nothing has been reserved and no money is taken.</Ok>}
    <p className="ad-muted">Registering interest is not a commitment.</p>
    <StaffTable cols={['Opportunity', 'Registered', '']} rows={<>
      {me.interests.length ? me.interests.map(i => <tr key={i.opportunityId}><td><b>{i.name}</b></td><td>{when(i.at)}</td><td><Button size="sm" variant="tertiary" onClick={() => withdraw(i.opportunityId)}>Withdraw</Button></td></tr>)
        : <tr><td colSpan={3} className="ad-muted">None yet. <a href="#opportunities">Browse opportunities</a></td></tr>}
    </>} />
  </>);
}

export default function Invest() {
  const [me, setMe] = useState(undefined), [, bump] = useState(0);
  const load = () => api('GET', '/api/v1/invest/me').then(setMe).catch(() => setMe(null));
  useEffect(() => { load(); const on = () => bump(x => x + 1); addEventListener('hashchange', on); return () => removeEventListener('hashchange', on); }, []);
  useEffect(() => { if (me !== undefined) rememberSeen('rw_invest_shell', !!me); }, [me]);
  if (me === undefined) return <ShellSkeleton signedIn={!!seenBefore('rw_invest_shell') && !location.hash.startsWith('#reset=')} label="the investor area" brand={<Brand />}
    nav={NAV} page={page()} title={page() === 'holding' ? null : (NAV.find(n => n[0] === page()) || NAV[0])[1]} />;
  // Arriving from the website with an interest while already signed in: record it straight away.
  if (me && q().get('interest') && ['signup', 'signin'].includes(page())) {
    const id = q().get('interest');
    api('POST', '/api/v1/invest/interests', { opportunityId: id }).catch(() => {}).finally(() => { location.hash = 'interests?added=' + id; load(); });
    return <ShellSkeleton signedIn label="your interest" brand={<Brand />} nav={NAV} page="interests" title="My interests" />;
  }
  if (!me || location.hash.startsWith('#reset=')) return <Access onDone={load} />;
  const pg = page(), View = { portfolio: Portfolio, holding: Holding, opportunities: Opportunities, interests: Interests }[pg] || Portfolio;
  const title = pg === 'holding' ? null : (NAV.find(n => n[0] === pg) || NAV[0])[1];
  const signOut = async () => { await api('POST', '/api/v1/invest/signout').catch(() => {}); setMe(null); };
  return (
    <div className="ad-shell">
      <nav className="ad-side" aria-label="Investor area">
        <Brand />
        {NAV.map(([k, l, ic]) => <a key={k} href={'#' + k} className={pg === k || (k === 'portfolio' && pg === 'holding') ? 'on' : ''} aria-current={pg === k ? 'page' : undefined}><Icon name={ic} size="sm" aria-hidden="true" />{l}</a>)}
        <a href="/#for-investors"><Icon name="Info" size="sm" aria-hidden="true" />How it works</a>
        <div className="ad-me"><b>{me.user.name}</b><span className="ad-muted">{me.user.email}</span><Button size="sm" variant="tertiary" onClick={signOut}>Sign out</Button></div>
      </nav>
      <main className="ad-main">
        <Notice />
        {title && <h1>{title}</h1>}
        <View me={me} reload={load} key={location.hash} />
      </main>
    </div>
  );
}
