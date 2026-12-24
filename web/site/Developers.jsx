// For Developers: the private workspace for residential Build-to-Rent developers in England (private pilot).
// Access is by request and verification only: no instant workspace (F01–F03).
import { useState } from 'react';
import { Button } from '@nokgridcore/ui/button';
import { Input } from '@nokgridcore/ui/input';
import { Select } from '@nokgridcore/ui/select';
import { Option } from '@nokgridcore/ui/option';
import { Checkbox } from '@nokgridcore/ui/checkbox';
import { Icon } from '@nokgridcore/ui/icon';
import { Cta, Pill, SectionHead, appLink } from './bits.jsx';

const PRIVACY_VERSION = 'developer-access-2026-12';
const WHAT = [
  ['Calculator', 'Budget and funding gap', 'Enter land, works, fees, finance and contingency. Only verified committed funding reduces the gap, and indicative interest is shown separately.'],
  ['LineChart', 'Cash and scenarios', 'See the monthly cash position and the peak need, next to the overall gap. Compare a base case with a downside.'],
  ['CalendarCheck', 'Milestones and evidence', 'Each milestone has an owner, dates, budget and evidence. Completion needs an independent sign-off and never moves money.'],
  ['Lock', 'Versioned proposal packs', 'Freeze a dated snapshot for a named reviewer, with time-limited access. A material change marks the old pack superseded.'],
  ['KeyRound', 'Private by default', 'Only invited members of a verified organisation can open its work. Every member uses two-step sign-in.'],
  ['Home', 'Handover to rent management', 'When homes complete, hand the unit schedule to the operator in RentWatch, without rekeying and without sharing your financing files.'],
];
const STEPS = [
  ['Request access', 'Tell us about your company and your scheme. It takes a few minutes.'],
  ['Verification', 'We check the company and that you can act for it. We may ask for corrections; your request is kept.'],
  ['Invitation', 'You get a single-use invitation, valid for 48 hours, to set up your account and two-step sign-in.'],
  ['Your workspace', 'Invite a finance editor and a read-only reviewer, then start your first project.'],
];
const STAGES = ['Site identified', 'Pre-application', 'Planning submitted', 'Planning granted', 'Under construction'];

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
              {STAGES.map(s => <Option key={s} value={s}>{s}</Option>)}
            </Select>
            <Checkbox label="I've read how RentWatch uses these details to review my request." checked={v.privacy} onChange={set('privacy')} />
            {err && <p className="rs-err" role="alert">{err}</p>}
            <Button type="submit" disabled={busy}>{busy ? 'Sending…' : 'Request access'}</Button>
          </form>
        )}
      </div>
    </section>
  );
}

export default function Developers() {
  return (
    <main id="main">
      <section className="wrap" aria-labelledby="dv-title">
        <div className="hero-block pt-hero">
          <div className="hero-in">
            <Pill tone="on-pink">For developers · Private pilot</Pill>
            <h1 id="dv-title">Prepare your Build-to-Rent scheme in one private place</h1>
            <p>Budget the scheme, explain the funding gap, track milestones with evidence and send reviewers one consistent, dated pack. When the homes complete, hand them over to rent management in RentWatch.</p>
            <div className="hero-ctas">
              <Cta kind="tertiary" size="lg" className="btn-white" href="#request">Request access</Cta>
              <Cta kind="tertiary" size="lg" className="btn-ghost" href={appLink('signin')} icon="ArrowRight">Member sign in</Cta>
            </div>
          </div>
          <div className="glow" aria-hidden="true" />
        </div>
        <p className="rs-muted iv-note">For residential Build-to-Rent schemes in England. RentWatch doesn't raise money or introduce investors.</p>
      </section>
      <section className="wrap section" aria-labelledby="dw-title">
        <SectionHead pill="The workspace" id="dw-title" title="What you can do" />
        <div className="grid6 pt-grid">
          {WHAT.map(([ic, t, d]) => <div key={t} className="feat"><span className="feat-ic"><Icon name={ic} size="md" aria-hidden="true" /></span><h3>{t}</h3><p>{d}</p></div>)}
        </div>
      </section>
      <section className="wrap section" aria-labelledby="ds-title">
        <SectionHead pill="How to join" id="ds-title" title="From request to workspace" />
        <ol className="pt-steps">
          {STEPS.map(([t, d], i) => <li key={t}><span className="pt-n">{i + 1}</span><div><b>{t}</b><p>{d}</p></div></li>)}
        </ol>
      </section>
      <Request />
    </main>
  );
}
