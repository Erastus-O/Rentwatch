// For Investors: what investors can do on RentWatch, in illustration mode. Fictional opportunities (public and
// private) with a "Register interest" step that asks people to sign up or log in to the investor area (/invest),
// plus education with a fictional worked example. No real offer, reservation or payment exists (Founder decision:
// investment stays off until an FCA-authorised partner is in place). Figures come from src/shared/develop.js and
// src/shared/invest-demo.js, the same code the server uses.
import { useState, useEffect } from 'react';
import { Tab } from '@nokgridcore/ui/tab';
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { createPortal } from 'react-dom';
import { Button } from '@nokgridcore/ui/button';
import { Input } from '@nokgridcore/ui/input';
import { Checkbox } from '@nokgridcore/ui/checkbox';
import { Icon } from '@nokgridcore/ui/icon';
import { EXAMPLE, exampleFigures, allocate } from '../../src/shared/develop.js';
import { OPPORTUNITIES, pct } from '../../src/shared/invest-demo.js';
import { Cta, Pill, SectionHead, INVEST, PrivacyLink } from './bits.jsx';
import { Pending, Loading, Text } from '../loading.jsx';

const money = p => (p < 0 ? '−' : '') + '£' + Math.abs(p / 100).toLocaleString('en-GB', { maximumFractionDigits: 0 });
const LABEL = 'Illustration only. No investment is available.';

const HOW = [
  ['Building', 'Pooled ownership', 'Investors buy units in a vehicle that owns or finances a property. The vehicle, not the investor, owns the building.'],
  ['Receipt', 'Income after costs', 'Rent pays for running costs, repairs, insurance and any debt first. What is left may be distributed, but it is not guaranteed.'],
  ['Clock', 'Long and illiquid', 'Money is usually tied up for years. There may be no buyer if you want to sell early, and selling may mean a lower price.'],
  ['ShieldCheck', 'Regulated partners', 'In the UK, promoting and arranging investments is regulated. A real offer must come through an authorised firm, with its own checks and warnings.'],
];

function Banner() {
  return (
    <div className="iv-banner" role="note">
      <Icon name="Info" size="sm" aria-hidden="true" />
      <p><b>{LABEL}</b> RentWatch does not offer investments. The opportunities, portfolio and figures on this page are made up, to show how the investor area will work.</p>
    </div>
  );
}

function Example() {
  const f = exampleFigures();
  const units = f.units, alloc = allocate({ trancheUnits: units, unitPrice: EXAMPLE.tranche.unitPrice, remaining: 20, requested: 25 });
  return (
    <section className="wrap section" id="example" aria-labelledby="ex-title">
      <SectionHead pill="Worked example" id="ex-title" title="A fictional 12-home Build-to-Rent scheme" sub={LABEL + ' Every figure below is invented to show how the numbers fit together.'} />
      <div className="iv-grid">
        <div className="iv-card">
          <h3>1. What it costs to build</h3>
          <table className="iv-table"><tbody>
            {EXAMPLE.costs.map(c => <tr key={c.category}><td>{c.category}</td><td>{money(c.pence)}</td></tr>)}
            <tr><td>Contingency (10% of construction works)</td><td>{money(f.base.contingency)}</td></tr>
            <tr className="tot"><td>Total cost</td><td>{money(f.base.total)}</td></tr>
          </tbody></table>
        </div>
        <div className="iv-card">
          <h3>2. How it is funded</h3>
          <table className="iv-table"><tbody>
            {EXAMPLE.sources.map(s => <tr key={s.name}><td>{s.name}{s.status !== 'committed' ? ' (not counted: indicative only)' : ''}</td><td>{money(s.pence)}</td></tr>)}
            <tr><td>Committed funding counted</td><td>{money(f.base.committed)}</td></tr>
            <tr className="tot"><td>Funding gap</td><td>{money(f.base.gap)}</td></tr>
          </tbody></table>
          <p className="rs-muted">If construction costs rise 10%, the gap grows to {money(f.downside.gap)}.</p>
        </div>
        <div className="iv-card">
          <h3>3. Cash during the build</h3>
          <table className="iv-table"><thead><tr><th>Period</th><th>Costs</th><th>Money in</th><th>Balance</th></tr></thead><tbody>
            {f.cash.periods.map(p => <tr key={p.period}><td>{p.period}</td><td>{money(p.cost)}</td><td>{money(p.inflow)}</td><td>{money(p.closing)}</td></tr>)}
          </tbody></table>
          <p className="rs-muted">The most cash needed at once is {money(f.cash.peakNeed)}, in period {f.cash.peakPeriod}. That is shown next to the {money(f.base.gap)} overall gap; the two are never added together.</p>
        </div>
        <div className="iv-card">
          <h3>4. Once the homes are let</h3>
          <table className="iv-table"><tbody>
            <tr><td>12 homes × {money(EXAMPLE.operation.monthlyRent)} a month × 12</td><td>{money(f.op.gross)}</td></tr>
            <tr><td>At 95% occupancy</td><td>{money(f.op.expected)}</td></tr>
            <tr><td>Operating costs</td><td>−{money(f.op.operatingCosts)}</td></tr>
            <tr className="tot"><td>Net operating income</td><td>{money(f.op.noi)}</td></tr>
          </tbody></table>
          <p className="rs-muted">This is before debt, tax and fees. It is not what investors would receive.</p>
        </div>
        <div className="iv-card iv-wide">
          <h3>5. What a unit means</h3>
          <p>Suppose {money(EXAMPLE.tranche.amount)} were raised at {money(EXAMPLE.tranche.unitPrice)} a unit: that is {units.toLocaleString('en-GB')} units. Buying 25 units would cost {money(25 * EXAMPLE.tranche.unitPrice)} before fees, which are disclosed separately. If only 20 units were left, the whole request would be declined, not partly filled.</p>
          <p className="rs-muted">Owning units does not mean owning a particular home, or a legal share of the building.</p>
        </div>
      </div>
    </section>
  );
}


const STATUS = { open: 'Open', closing: 'Closing soon', funded: 'Fully funded' };

// Asked before anything is recorded: registering interest needs an investor account.
function InterestDialog({ op, onClose }) {
  useEffect(() => { const k = e => e.key === 'Escape' && onClose(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [onClose]);
  return createPortal(
    <div className="iv-modal" role="presentation" onClick={onClose}>
      <div className="iv-dialog" role="dialog" aria-modal="true" aria-labelledby="int-title" onClick={e => e.stopPropagation()}>
        <h3 id="int-title">Register interest in {op.name}</h3>
        <p>To complete this, sign up for a free investor account or log in. We'll record your interest as soon as you're in.</p>
        <p className="rs-muted">{LABEL} Registering interest commits you to nothing, and no money is taken.</p>
        <div className="hero-ctas">
          <Cta href={`${INVEST}#signup?interest=${op.id}`}>Sign up</Cta>
          <Cta kind="tertiary" href={`${INVEST}#signin?interest=${op.id}`}>Log in</Cta>
        </div>
        <Button className="iv-close" variant="tertiary" size="sm" icon="X" iconPosition="only" onClick={onClose} aria-label="Close" />
      </div>
    </div>,
    document.body
  );
}

function Opportunities() {
  const [show, setShow] = useState('all'), [open, setOpen] = useState(null), [ask, setAsk] = useState(null);
  const list = OPPORTUNITIES.filter(o => show === 'all' || o.access === show);
  return (
    <section className="wrap section" id="opportunities" aria-labelledby="op-title">
      <SectionHead pill="Opportunities" id="op-title" title="Fractional investments in rented homes" sub={`${LABEL} Every opportunity below is fictional.`} />
      <div className="iv-filter">{(() => { const F = [['all', 'All'], ['public', 'Public'], ['private', 'Private']]; return <TabGroup appearance="elevated" width="intrinsic" activeIndex={Math.max(0, F.findIndex(([k]) => k === show))} onActiveIndexChange={i => setShow(F[i][0])} role="tablist" aria-label="Show">{F.map(([k, l]) => <Tab key={k} label={l} role="tab" aria-selected={show === k} />)}</TabGroup>; })()}</div>
      <p className="rs-muted iv-note">Public: open to anyone who passes the partner's checks. Private: only for eligible investors, such as certified sophisticated or high-net-worth investors.</p>
      <div className="iv-ops">
        {list.map(o => (
          <article key={o.id} className={'iv-op' + (open === o.id ? ' on' : '')}>
            <div className="iv-op-top"><span className={'iv-tag ' + o.access}><Icon name={o.access === 'private' ? 'Lock' : 'Globe'} size="sm" aria-hidden="true" />{o.access === 'private' ? 'Private' : 'Public'}</span><span className={'iv-tag s-' + o.status}>{STATUS[o.status]}</span></div>
            <h3>{o.name}</h3>
            <p className="rs-muted"><Icon name="MapPin" size="sm" aria-hidden="true" /> {o.place} · {o.type} · {o.homes} homes</p>
            <p>{o.summary}</p>
            <div className="iv-bar" role="img" aria-label={`${pct(o.raisedBp)} of ${money(o.raise)} raised (fictional)`}><span style={{ width: Math.min(o.raisedBp / 100, 100) + '%' }} /></div>
            <p className="rs-muted">{pct(o.raisedBp)} of {money(o.raise)} · {o.status === 'funded' ? 'closed' : 'closes ' + new Date(o.closes + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
            <dl className="iv-facts">
              <div><dt>Minimum</dt><dd>{money(o.minimum)}</dd></div>
              <div><dt>Target yield</dt><dd>{pct(o.targetYieldBp[0])}–{pct(o.targetYieldBp[1])}</dd></div>
              <div><dt>Term</dt><dd>{o.termYears} years</dd></div>
              <div><dt>Stage</dt><dd>{o.stage}</dd></div>
            </dl>
            {open === o.id && <div className="iv-more">
              <p><b>Unit price</b> {money(o.unitPrice)} · <b>Homes</b> {o.homes} · <b>Raise</b> {money(o.raise)}</p>
              <p><b>Main risks</b></p><ul>{o.risks.map(r => <li key={r}>{r}</li>)}</ul>
              <p className="rs-muted">Target yields are not guaranteed. You could get back less than you put in, and you may not be able to sell early.</p>
            </div>}
            <div className="iv-op-act">
              {o.status === 'funded' ? <span className="rs-muted">Fully funded</span> : <Button size="sm" onClick={() => setAsk(o)}>Register interest</Button>}
              <button className="iv-link" aria-expanded={open === o.id} onClick={() => setOpen(open === o.id ? null : o.id)}>{open === o.id ? 'Fewer details' : 'More details'}</button>
            </div>
          </article>
        ))}
      </div>
      {ask && <InterestDialog op={ask} onClose={() => setAsk(null)} />}
    </section>
  );
}

const DASH = [
  ['PieChart', 'Your portfolio', 'Current value, amount invested, change in value and distributions, across every holding.'],
  ['LineChart', 'Performance of each holding', 'Month-by-month valuations, distributions paid and total return, investment by investment.'],
  ['Star', 'Interests in one place', 'See the opportunities you have marked and withdraw interest at any time.'],
];
function Dashboard() {
  return (
    <section className="wrap section" id="dashboard" aria-labelledby="db-title">
      <SectionHead pill="Investor dashboard" id="db-title" title="Follow every investment after you sign in" sub={`A sample portfolio shows how holdings and performance are reported. ${LABEL}`} />
      <div className="grid6 pt-grid">{DASH.map(([ic, t, d]) => <div key={t} className="feat"><span className="feat-ic"><Icon name={ic} size="md" aria-hidden="true" /></span><h3>{t}</h3><p>{d}</p></div>)}</div>
      <div className="hero-ctas iv-ctas"><Cta href={INVEST + '#signup'}>Create an investor account</Cta><Cta kind="tertiary" href={INVEST + '#signin'} icon="ArrowRight">Investor log in</Cta></div>
    </section>
  );
}

function Updates() {
  const [email, setEmail] = useState(''), [consent, setConsent] = useState(false);
  const [err, setErr] = useState(''), [done, setDone] = useState(false), [busy, setBusy] = useState(false);
  const send = async e => {
    e.preventDefault(); setErr('');
    if (!consent) return setErr('Tick the box to agree to receive updates.');
    setBusy(true);
    try {
      if (window.__RW_HOMES__) throw new Error('This is a preview of the website, so nothing is sent. On RentWatch you would get an email to confirm.');
      const r = await fetch('/api/public/investors/updates', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: JSON.stringify({ email, consent }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Something went wrong. Try again.');
      setDone(true);
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <section className="wrap section" id="updates" aria-labelledby="up-title">
      <div className="pt-apply">
        <div className="pt-apply-side">
          <h2 id="up-title">Service updates</h2>
          <p>Hear when we publish new guides or change this service. We won't send deal alerts or offers.</p>
          <p className="rs-muted">We keep your email only for these updates. Unsubscribe from any email in one click. See our <PrivacyLink />.</p>
        </div>
        {done ? (
          <div className="rs-done" role="status"><Icon name="Mail" size="lg" aria-hidden="true" /><p><b>Check your inbox.</b> Confirm your email to start receiving updates.</p></div>
        ) : (
          <form className="pt-form" onSubmit={send} noValidate>
            <Input label="Email" type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required />
            <Checkbox label="I agree to receive occasional service updates from RentWatch by email." checked={consent} onChange={e => setConsent(e.target.checked)} />
            {err && <p className="rs-err" role="alert">{err}</p>}
            <Button type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Sending…">Get updates</Pending></Button>
          </form>
        )}
      </div>
    </section>
  );
}

// The links in the confirmation email land here (#for-investors?confirm=… or ?stop=…).
function UpdatesLanding({ action, token }) {
  const [state, setState] = useState({ busy: true });
  useEffect(() => {
    if (window.__RW_HOMES__) return setState({ error: 'This is a preview of the website, so nothing is stored here.' });
    fetch(`/api/public/investors/updates/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: JSON.stringify({ token }) })
      .then(async r => { const d = await r.json().catch(() => ({})); setState(r.ok ? { ok: true } : { error: d.error || 'This link is not valid.' }); })
      .catch(() => setState({ error: 'Something went wrong. Try the link again.' }));
  }, [action, token]);
  return (
    <section className="wrap section rs-landing" aria-live="polite">
      <div className="rs-card">
        {state.busy ? <Loading label="your subscription"><h1 aria-hidden="true"><Text w="60%" /></h1><p className="rs-muted" aria-hidden="true"><Text w="90%" /><br /><Text w="55%" /></p></Loading> : state.error ? <><h1>That link didn't work</h1><p className="rs-muted">{state.error}</p></>
          : action === 'stop' ? <><h1>Unsubscribed</h1><p className="rs-muted">We won't send you service updates again.</p></>
          : <><h1>You're subscribed</h1><p className="rs-muted">We'll email you when we publish new guides or change this service. Every email has a link to unsubscribe.</p></>}
        <a className="rs-link" href="#for-investors">Back to For investors</a>
      </div>
    </section>
  );
}

export default function Investors() {
  const q = new URLSearchParams((typeof location !== 'undefined' ? location.hash : '').split('?')[1] || '');
  const action = q.has('stop') ? 'stop' : q.has('confirm') ? 'confirm' : null;
  if (action) return <main id="main"><UpdatesLanding action={action} token={q.get(action)} /></main>;
  return (
    <main id="main">
      <section className="wrap" aria-labelledby="iv-title">
        <div className="hero-block pt-hero">
          <div className="hero-in">
            <Pill tone="on-pink">For investors · Illustration</Pill>
            <h1 id="iv-title">Own a share of rented homes, and follow every investment</h1>
            <p>Browse public and private fractional investments in residential property, register interest, and track your portfolio and the performance of each holding in one dashboard.</p>
            <div className="hero-ctas">
              <Cta kind="tertiary" size="lg" className="btn-white" href="#opportunities">Browse opportunities</Cta>
              <Cta kind="tertiary" size="lg" className="btn-ghost" href={INVEST + '#signin'} icon="ArrowRight">Investor log in</Cta>
            </div>
          </div>
          <div className="glow" aria-hidden="true" />
        </div>
        <Banner />
      </section>
      <Opportunities />
      <Dashboard />
      <section className="wrap section" aria-labelledby="how-title">
        <SectionHead pill="The basics" id="how-title" title="What you are buying, and what you are not" />
        <div className="grid6 pt-grid">
          {HOW.map(([ic, t, d]) => <div key={t} className="feat"><span className="feat-ic"><Icon name={ic} size="md" aria-hidden="true" /></span><h3>{t}</h3><p>{d}</p></div>)}
        </div>
      </section>
      <Example />
      <section className="wrap section" id="risks" aria-labelledby="risk-title">
        <SectionHead pill="Risks" id="risk-title" title="Before anyone invests in property" />
        <ul className="iv-risks">{EXAMPLE.risks.map(r => <li key={r}><Icon name="AlertTriangle" size="sm" aria-hidden="true" /><span>{r}</span></li>)}</ul>
      </section>
      <section className="wrap section" aria-labelledby="not-title">
        <SectionHead pill="On this page" id="not-title" title="What you can't do here" sub="There are no live investments on RentWatch yet. You can create an account and register interest, but you can't reserve, commit or pay, and we don't send deal alerts. Real investments will only open through an FCA-authorised partner, with its own checks and warnings." />
      </section>
      <Updates />
    </main>
  );
}
