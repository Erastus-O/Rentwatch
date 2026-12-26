// For Developers: the private workspace for residential Build-to-Rent developers in England (private pilot).
// Access is by request and verification only: no instant workspace (F01–F03).
import { useState, useEffect } from 'react';
import { Tab } from '@nokgridcore/ui/tab';
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { Button } from '@nokgridcore/ui/button';
import { Input } from '@nokgridcore/ui/input';
import { Select } from '@nokgridcore/ui/select';
import { Option } from '@nokgridcore/ui/option';
import { Checkbox } from '@nokgridcore/ui/checkbox';
import { Icon } from '@nokgridcore/ui/icon';
import { Cta, Pill, SectionHead, Tick, DEVELOP, PrivacyLink } from './bits.jsx';
import { EXAMPLE, exampleFigures } from '../../src/shared/develop.js';

const PRIVACY_VERSION = 'developer-access-2026-12';
const WHAT = [
  ['Calculator', 'Budget and funding gap', 'Enter land, works, fees, finance and contingency. Only verified committed funding reduces the gap, and indicative interest is shown separately.'],
  ['LineChart', 'Cash and scenarios', 'See the monthly cash position and the peak need, next to the overall gap. Compare a base case with a downside.'],
  ['CalendarCheck', 'Milestones and evidence', 'Each milestone has an owner, dates, budget and evidence. Completion needs an independent sign-off and never moves money.'],
  ['Lock', 'Versioned proposal packs', 'Freeze a dated snapshot for a named reviewer, with time-limited access. A material change marks the old pack superseded.'],
  ['KeyRound', 'Private by default', 'Only invited members of a verified organisation can open its work. Every member uses two-step sign-in.'],
  ['Users', 'Roles for your team', 'Administrator, finance editor, delivery lead and reviewer. Each person sees and changes only what their role allows.'],
];
const STEPS = [
  ['Request access', 'Tell us about your company and your scheme. It takes a few minutes.'],
  ['Verification', 'We check the company and that you can act for it. We may ask for corrections; your request is kept.'],
  ['Invitation', 'You get a single-use invitation, valid for 48 hours, to set up your account and two-step sign-in.'],
  ['Your workspace', 'Invite a finance editor and a read-only reviewer, then start your first project.'],
];
const STAGES = ['Site identified', 'Pre-application', 'Planning submitted', 'Planning granted', 'Under construction'];


const gbp = p => '£' + Math.round(p / 100).toLocaleString('en-GB');

// A tour of the six project screens, with figures from the same fictional scheme used across the site.
function Tour() {
  const f = exampleFigures();
  const TABS = [
    ['Summary', 'Set out the site, planning decision, team, units and dates step by step. Save a draft with gaps; anything missing is listed before review.',
      <ul className="dv-mock-list"><li><Icon name="Check" size="sm" aria-hidden="true" /> Site and legal entity</li><li><Icon name="Check" size="sm" aria-hidden="true" /> Planning: granted, no open conditions</li><li><Icon name="Check" size="sm" aria-hidden="true" /> 12 units with rent assumptions</li><li className="miss"><Icon name="AlertTriangle" size="sm" aria-hidden="true" /> Site control evidence missing</li></ul>],
    ['Budget', 'Cost lines by category with non-recoverable tax, contingency on eligible lines only, and funding sources. Only committed sources with evidence reduce the gap.',
      <div className="dv-mock-kpis"><div><b>{gbp(f.base.total)}</b><span>Total cost</span></div><div><b>{gbp(f.base.committed)}</b><span>Committed</span></div><div><b className="neg">{gbp(f.base.gap)}</b><span>Funding gap</span></div></div>],
    ['Forecast', 'Base and downside cases side by side, the monthly cash position with the peak need, and stabilised income, with every total explained in words.',
      <div className="dv-mock-kpis"><div><b>{gbp(f.cash.peakNeed)}</b><span>Peak need (period {f.cash.peakPeriod})</span></div><div><b>{gbp(f.downside.gap)}</b><span>Downside gap (works +10%)</span></div><div><b>{gbp(f.op.noi)}</b><span>Net operating income</span></div></div>],
    ['Timeline', 'Every milestone on a list or a calendar, filtered by owner or evidence state, with the original baseline kept when dates move.',
      <ul className="dv-mock-list"><li><Icon name="Calendar" size="sm" aria-hidden="true" /> Groundworks · Jan–Apr</li><li><Icon name="Calendar" size="sm" aria-hidden="true" /> Frame · May–Nov (after groundworks)</li><li><Icon name="Calendar" size="sm" aria-hidden="true" /> Fit-out · Dec–May</li></ul>],
    ['Milestones', 'Owners, budgets, evidence criteria and dependencies that cannot loop. Evidence is accepted by an independent reviewer, and accepting it never moves money.',
      <ul className="dv-mock-list"><li><Icon name="Check" size="sm" aria-hidden="true" /> Groundworks: accepted by reviewer</li><li><Icon name="Clock" size="sm" aria-hidden="true" /> Frame: evidence submitted</li><li><Icon name="Lock" size="sm" aria-hidden="true" /> Fit-out: blocked by Frame</li></ul>],
    ['Proposal', 'Freeze a dated snapshot of one revision, have it approved by someone other than its author, and share it with a named person for a set time. Exports are watermarked.',
      <ul className="dv-mock-list"><li><Icon name="FileText" size="sm" aria-hidden="true" /> Snapshot r12 · approved</li><li><Icon name="Share2" size="sm" aria-hidden="true" /> Shared with reviewer until Fri</li><li><Icon name="AlertTriangle" size="sm" aria-hidden="true" /> r9 superseded by a budget change</li></ul>],
  ];
  const [tab, setTab] = useState(0);
  return (
    <section className="wrap section" id="tour" aria-labelledby="tour-title">
      <SectionHead pill="Inside a project" id="tour-title" title="Six screens, one consistent set of numbers" sub="Figures below come from a fictional 12-home scheme. The workspace calculates them the same way, to the penny." />
      <div className="dv-tour">
        <div className="dv-tabs"><TabGroup activeIndex={tab} onActiveIndexChange={setTab} role="tablist" aria-label="Project screens">{TABS.map(([t], i) => <Tab key={t} label={t} role="tab" id={'tt-' + i} aria-selected={tab === i} aria-controls={'tp-' + i} />)}</TabGroup></div>
        <div className="dv-panel" role="tabpanel" id={'tp-' + tab} aria-labelledby={'tt-' + tab}>
          <div><h3>{TABS[tab][0]}</h3><p>{TABS[tab][1]}</p></div>
          <div className="dv-mock" aria-label="Example">{TABS[tab][2]}</div>
        </div>
      </div>
    </section>
  );
}

const ROLES = [
  ['Administrator', 'Invites and removes members, manages billing, and can do everything a finance editor and delivery lead can.'],
  ['Finance editor', 'Owns the budget, funding sources and forecast scenarios.'],
  ['Delivery lead', 'Owns the programme: milestones, dates, dependencies and evidence.'],
  ['Reviewer', 'Reads everything and independently reviews projects, milestones and snapshots. Can never approve their own work.'],
];
const TRUST = [
  ['ShieldCheck', 'Verified organisations', 'We check the company and the applicant\u2019s authority before anyone is invited. A registry match alone never approves.'],
  ['KeyRound', 'Two-step sign-in for everyone', 'Every member uses a password and an authenticator app. Invitations work once and expire after 48 hours.'],
  ['ClipboardCheck', 'Independent review', 'The person who last edited a project, or prepared a snapshot, can\u2019t review it.'],
  ['FileText', 'Full audit trail', 'Sign-ins, changes, reviews and every snapshot opened are recorded. RentWatch staff open a project only with temporary access approved by a second person.'],
];
const FAQ = [
  ['Who is it for?', 'Residential Build-to-Rent developers in England, from site identified to construction, during our private pilot.'],
  ['Does RentWatch raise money or introduce investors?', 'No. The workspace helps you prepare and present your scheme. It doesn\u2019t raise funds, promote your scheme to investors, or move money.'],
  ['How long does access take?', 'A person reviews every request and emails you the outcome. If something needs correcting, we email you a link to fix just that part.'],
  ['What files can I upload?', 'PDF, Excel, JPEG and PNG, checked by their content, up to 3 MB each during the pilot. Replacing a file keeps the earlier version.'],
  ['Can I leave and take my work?', 'Yes. You can export approved snapshots at any time, and your work stays readable if your plan ends.'],
  ['What does it cost?', 'The pilot is free for 30 days, then \u00a3100 a month per organisation, with unlimited projects and members.'],
];
function Roles() {
  return (
    <section className="wrap section" aria-labelledby="rl-title">
      <SectionHead pill="Your team" id="rl-title" title="The right access for each person" />
      <div className="dv-roles">{ROLES.map(([t, d]) => <div key={t}><h3>{t}</h3><p>{d}</p></div>)}</div>
    </section>
  );
}
function Trust() {
  return (
    <section className="wrap section" aria-labelledby="tr-title">
      <SectionHead pill="Security" id="tr-title" title="Private by design" />
      <div className="grid6 pt-grid dv-grid4">{TRUST.map(([ic, t, d]) => <div key={t} className="feat"><span className="feat-ic"><Icon name={ic} size="md" aria-hidden="true" /></span><h3>{t}</h3><p>{d}</p></div>)}</div>
    </section>
  );
}
function Pricing() {
  return (
    <section className="wrap section" id="pricing" aria-labelledby="pr-title">
      <SectionHead pill="Pricing" id="pr-title" title="One simple pilot plan" />
      <div className="dv-price">
        <div className="dv-price-card">
          <h3>Developer pilot</h3>
          <p className="dv-amount"><b>£100</b> a month per organisation</p>
          <p className="rs-muted">Free for the first 30 days. Cancel any time; your work stays readable.</p>
          <ul className="ticks">
            <Tick>Unlimited projects and team members</Tick>
            <Tick>Budget, forecast, timeline and milestones</Tick>
            <Tick>Versioned, watermarked proposal snapshots</Tick>
            <Tick>Two-step sign-in and a full audit trail</Tick>
            <Tick>Email support from our team</Tick>
          </ul>
          <Cta href="#request">Request access</Cta>
        </div>
      </div>
    </section>
  );
}
function Faq() {
  return (
    <section className="wrap section" aria-labelledby="fq-title">
      <SectionHead pill="Questions" id="fq-title" title="Frequently asked" />
      <div className="dv-faq">{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
    </section>
  );
}

function Request() {
  const [v, setV] = useState({ name: '', email: '', role: '', company: '', companyNumber: '', stage: '', privacy: false });
  const [err, setErr] = useState(''), [done, setDone] = useState(false), [busy, setBusy] = useState(false);
  const set = k => e => setV(o => ({ ...o, [k]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e }));
  const send = async e => {
    e.preventDefault(); setErr('');
    const missing = [['name', 'your name'], ['email', 'your work email'], ['role', 'your role'], ['company', 'the company'], ['stage', 'the project stage']].filter(([k]) => !String(v[k]).trim());
    if (missing.length) return setErr('Add ' + missing.map(m => m[1]).join(', ') + '.');
    if (!v.privacy) return setErr('Read and acknowledge how we use your details.');
    setBusy(true);
    try {
      if (window.__RW_HOMES__) throw new Error('This is a preview of the website, so nothing is sent. On RentWatch your request goes to our verification team.');
      const r = await fetch('/api/v1/access-requests', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: JSON.stringify({ ...v, privacy: PRIVACY_VERSION }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Something went wrong. Try again.');
      setDone(true);
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <section className="wrap section" id="request" aria-labelledby="rq-title">
      <div className="pt-apply">
        <div className="pt-apply-side">
          <h2 id="rq-title">Request access</h2>
          <p>The workspace is in a private pilot with a small number of teams. We review every request by hand and reply by email.</p>
          <p className="rs-muted">We use these details only to assess your request and contact you about it.</p>
        </div>
        {done ? (
          <div className="rs-done" role="status"><Icon name="CircleCheck" size="lg" aria-hidden="true" /><p><b>Thank you.</b> If your request is new, we'll email you after we've reviewed it.</p></div>
        ) : (
          <form className="pt-form" onSubmit={send} noValidate>
            <Input label="Your name" autoComplete="name" value={v.name} onChange={set('name')} required />
            <Input label="Work email" type="email" autoComplete="email" value={v.email} onChange={set('email')} required />
            <Input label="Your role" value={v.role} onChange={set('role')} placeholder="For example, director" required />
            <Input label="Company" autoComplete="organization" value={v.company} onChange={set('company')} required />
            <Input label="Company number (optional)" value={v.companyNumber} onChange={set('companyNumber')} />
            <Select label="Project stage" value={v.stage} onValueChange={set('stage')} placeholder="Choose a stage">
              {STAGES.map(s => <Option key={s} value={s} label={s}>{s}</Option>)}
            </Select>
            <p className="rs-muted">Our <PrivacyLink /> explains how RentWatch uses these details to review your request.</p>
            <Checkbox label="I've read how RentWatch uses these details to review my request." checked={v.privacy} onChange={set('privacy')} />
            {err && <p className="rs-err" role="alert">{err}</p>}
            <Button type="submit" disabled={busy}>{busy ? 'Sending…' : 'Request access'}</Button>
          </form>
        )}
      </div>
    </section>
  );
}

// The private workspace is at rentwatch.org.uk/develop. Members are invited; there is no self sign-up.

// A correction request emailed to the applicant lands here (#for-developers?correct=…). Only that link can answer it.
function Correction({ token }) {
  const [info, setInfo] = useState(null), [v, setV] = useState({}), [err, setErr] = useState(''), [done, setDone] = useState(false), [busy, setBusy] = useState(false);
  const preview = typeof window !== 'undefined' && window.__RW_HOMES__;
  useEffect(() => {
    if (preview) return setErr('This is a preview of the website, so nothing is stored here.');
    fetch('/api/v1/access-requests/correction/info', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: JSON.stringify({ token }) })
      .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'This link is not valid.'); setInfo(d); setV({ role: d.role, companyNumber: d.companyNumber, company: d.company }); })
      .catch(e => setErr(e.message));
  }, [token]);
  const send = async e => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const r = await fetch('/api/v1/access-requests/correction', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: JSON.stringify({ token, ...v }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Something went wrong. Try again.');
      setDone(true);
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <section className="wrap section rs-landing" aria-live="polite">
      <div className="rs-card">
        {done ? <><h1>Thank you</h1><p className="rs-muted">We've received your correction and will continue reviewing your request. We'll reply by email.</p></>
          : !info ? <><h1>{err ? "That link didn't work" : 'One moment…'}</h1>{err && <p className="rs-muted">{err} If you still need to correct your request, reply to our email.</p>}</>
          : <form className="pt-form" onSubmit={send} noValidate>
            <h1>Correct your request</h1>
            {info.asked && <p><b>What we asked:</b> {info.asked}</p>}
            <Input label="Company name" value={v.company || ''} onChange={e => setV(x => ({ ...x, company: e.target.value }))} />
            <Input label="Company registration number" value={v.companyNumber || ''} onChange={e => setV(x => ({ ...x, companyNumber: e.target.value }))} />
            <Input label="Your role" value={v.role || ''} onChange={e => setV(x => ({ ...x, role: e.target.value }))} />
            <Input label="What you corrected" value={v.message || ''} onChange={e => setV(x => ({ ...x, message: e.target.value }))} />
            {err && <p className="rs-err" role="alert">{err}</p>}
            <Button type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send correction'}</Button>
          </form>}
      </div>
    </section>
  );
}

export default function Developers() {
  const correct = typeof location !== 'undefined' ? new URLSearchParams(location.hash.split('?')[1] || '').get('correct') : null;
  if (correct) return <main id="main"><Correction token={correct} /></main>;
  return (
    <main id="main">
      <section className="wrap" aria-labelledby="dv-title">
        <div className="hero-block pt-hero">
          <div className="hero-in">
            <Pill tone="on-pink">For developers · Private pilot</Pill>
            <h1 id="dv-title">Prepare your Build-to-Rent scheme in one private place</h1>
            <p>Budget the scheme, explain the funding gap, forecast cash, track milestones with evidence and send reviewers one consistent, dated pack, with your whole team working from the same numbers.</p>
            <div className="hero-ctas">
              <Cta kind="tertiary" size="lg" className="btn-white" href="#request">Request access</Cta>
              <Cta kind="tertiary" size="lg" className="btn-ghost" href={DEVELOP} icon="ArrowRight">Developer sign in</Cta>
            </div>
          </div>
          <div className="glow" aria-hidden="true" />
        </div>
        <p className="rs-muted iv-note">For residential Build-to-Rent schemes in England. RentWatch doesn't raise money or introduce investors. <a href="#pricing">£100 a month after a 30-day free trial.</a></p>
      </section>
      <section className="wrap section" aria-labelledby="dw-title">
        <SectionHead pill="The workspace" id="dw-title" title="What you can do" />
        <div className="grid6 pt-grid">
          {WHAT.map(([ic, t, d]) => <div key={t} className="feat"><span className="feat-ic"><Icon name={ic} size="md" aria-hidden="true" /></span><h3>{t}</h3><p>{d}</p></div>)}
        </div>
      </section>
      <Tour />
      <Roles />
      <Trust />
      <section className="wrap section" aria-labelledby="ds-title">
        <SectionHead pill="How to join" id="ds-title" title="From request to workspace" />
        <ol className="pt-steps">
          {STEPS.map(([t, d], i) => <li key={t}><span className="pt-n">{i + 1}</span><div><b>{t}</b><p>{d}</p></div></li>)}
        </ol>
      </section>
      <Pricing />
      <Faq />
      <Request />
    </main>
  );
}
