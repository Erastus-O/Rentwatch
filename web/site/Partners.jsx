// For inventory companies: join RentWatch's clerk panel. Landlords on RentWatch can only book inventories through
// the panel, so partners receive paid check-in, mid-tenancy, check-out and repair jobs in the areas they cover.
import { useState } from 'react';
import { Button } from '@nokgridcore/ui/button';
import { Select } from '@nokgridcore/ui/select';
import { Option } from '@nokgridcore/ui/option';
import { Input } from '@nokgridcore/ui/input';
import { Checkbox } from '@nokgridcore/ui/checkbox';
import { TextArea as Textarea } from '@nokgridcore/ui/textarea';
import { Icon } from '@nokgridcore/ui/icon';
import { INV_DESC } from '../../src/shared/domain.js';
import { PARTNER_SERVICES, PARTNER_SIZES, PARTNER_BODIES, REPAIRS_DESC, checkPartner } from '../../src/shared/partners.js';
import { Cta, Pill, SectionHead, Tick, PrivacyLink } from './bits.jsx';
import { Pending } from '../loading.jsx';

const WHY = [
  ['ClipboardList', 'Booked jobs, already paid for', 'Landlords book and pay RentWatch when they order. You get a confirmed job with the date, time, address and tenant contact, not an enquiry to chase.'],
  ['MapPin', 'Only in the areas you cover', 'Tell us the postcode areas and districts you work in. Jobs are offered to panel clerks who cover that home.'],
  ['Upload', 'Reports straight onto the record', "Your report is added to the tenancy's evidence, the tenant is asked to agree it, and it's there for the deposit at the end."],
  ['Wallet', 'Paid on completion', 'You are paid a fixed fee for each job once the report is in, agreed with you when you join. No invoices to chase.'],
];
const STEPS = [
  ['Apply', 'Tell us about your company, the areas you cover and your insurance. It takes about five minutes.'],
  ['A short call and checks', 'We check your insurance, sample reports and references, and agree your fees and areas.'],
  ['Receive jobs', 'Jobs in your areas arrive with everything you need. Accept them, and the landlord and tenant are told who is coming.'],
  ['Carry out and upload', 'Do the inventory as you normally would and upload the report. The tenant is asked to agree it.'],
  ['Get paid', 'Payment for each completed job goes to your bank account.'],
];
const NEED = [
  'Professional indemnity and public liability insurance',
  'Reports with dated photographs, meter readings and a schedule of condition',
  'Check-outs compared against the check-in, with fair wear and tear allowed for',
  'Independence: no link to the landlord or the tenant of a home you inspect',
  'For repairs: qualified, insured tradespeople, and Gas Safe registration for any gas work',
  'Membership of a professional body such as AIIC or ABIC is welcome but not required',
];

export default function Partners() {
  return (
    <>
      <section className="wrap" aria-labelledby="pt-title">
        <div className="hero-block pt-hero">
          <div className="hero-in">
            <Pill tone="on-pink">For inventory companies and independent clerks</Pill>
            <h1 id="pt-title">Join the RentWatch inventory clerk panel</h1>
            <p>Landlords on RentWatch book every check-in, mid-tenancy inspection and check-out through our panel. Partner with us to receive paid inventory and repair jobs in the areas you cover.</p>
            <div className="hero-ctas">
              <Cta kind="tertiary" size="lg" className="btn-white" href="#apply">Apply to join</Cta>
              <Cta kind="tertiary" size="lg" className="btn-ghost" href="#pt-how" icon="ArrowRight">How it works</Cta>
            </div>
          </div>
          <div className="glow" aria-hidden="true" />
        </div>
      </section>

      <section className="wrap section" aria-labelledby="pt-why">
        <SectionHead id="pt-why" title="Why partner with RentWatch" sub="Small landlords need independent reports they can rely on at the end of a tenancy. You do the inspection; we bring the work and handle the payment." />
        <div className="grid6 pt-grid">
          {WHY.map(([ic, t, d]) => (
            <div key={t} className="feat"><span className="feat-ic"><Icon name={ic} size="md" aria-hidden="true" /></span><h3>{t}</h3><p>{d}</p></div>
          ))}
        </div>
      </section>

      <section className="wrap section" aria-labelledby="pt-jobs">
        <SectionHead id="pt-jobs" pill="The work" title="Four kinds of job" />
        <div className="pt-jobs">
          {PARTNER_SERVICES.map(([k, l]) => (
            <div key={k} className="pt-job"><b>{l}</b><p>{k === 'repairs' ? REPAIRS_DESC : INV_DESC[k]}</p></div>
          ))}
        </div>
      </section>

      <section className="wrap section" id="pt-how" aria-labelledby="pt-how-title">
        <SectionHead id="pt-how-title" pill="How it works" title="From application to your first job" />
        <ol className="pt-steps">
          {STEPS.map(([t, d], i) => <li key={t}><span className="pt-n">{i + 1}</span><div><b>{t}</b><p>{d}</p></div></li>)}
        </ol>
      </section>

      <section className="wrap section" aria-labelledby="pt-need">
        <div className="pt-need">
          <div>
            <h2 id="pt-need">What we ask of panel clerks</h2>
            <p>Reports from the panel are evidence in deposit disputes, so they need to be thorough and independent.</p>
          </div>
          <ul className="ticks">{NEED.map(x => <Tick key={x}>{x}</Tick>)}</ul>
        </div>
      </section>

      <Apply />
    </>
  );
}

function Apply() {
  const [v, setV] = useState({ company: '', contact: '', email: '', phone: '', website: '', areas: '', services: [], size: '', body: '', insured: false, note: '', consent: false });
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState(false);
  const set = k => e => setV(o => ({ ...o, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const send = async e => {
    e.preventDefault(); setErr('');
    const c = checkPartner(v);
    if (c.error) return setErr(c.error);
    setBusy(true);
    try {
      if (window.__RW_HOMES__) throw new Error('This is a preview of the website, so nothing is sent. On RentWatch your application comes straight to our partnerships team.');
      const r = await fetch('/api/public/partners', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: JSON.stringify(v) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Something went wrong. Try again.');
      setDone(true);
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <section className="wrap section" id="apply" aria-labelledby="apply-title">
      <div className="pt-apply">
        <div className="pt-apply-side">
          <h2 id="apply-title">Apply to join the panel</h2>
          <p>We review every application and reply within five working days. There is no fee to join.</p>
          <p className="rs-muted">We use these details only to assess your application and contact you about it.</p>
        </div>
        {done ? (
          <div className="rs-done" role="status">
            <Icon name="CircleCheck" size="lg" aria-hidden="true" />
            <p><b>Thank you, {v.contact.split(' ')[0]}.</b> We've received the application from {v.company} and will email {v.email} within five working days.</p>
          </div>
        ) : (
          <form className="pt-form" onSubmit={send} noValidate>
            <div className="rs-pair">
              <Input label="Company name" size="md" required value={v.company} onChange={set('company')} autoComplete="organization" />
              <Input label="Website (optional)" size="md" value={v.website} onChange={set('website')} placeholder="https://" />
            </div>
            <div className="rs-pair">
              <Input label="Contact name" size="md" required value={v.contact} onChange={set('contact')} autoComplete="name" />
              <Input label="Phone (optional)" size="md" type="tel" value={v.phone} onChange={set('phone')} autoComplete="tel" />
            </div>
            <Input label="Email" size="md" type="email" required value={v.email} onChange={set('email')} autoComplete="email" />
            <Input label="Areas you cover" size="md" required value={v.areas} onChange={set('areas')} placeholder="LS, PE1, PE2, YO10" helperText="Postcode areas or districts, separated by commas." belowSlot="helperText" />
            <fieldset className="rs-must">
              <legend>Services you offer</legend>
              {PARTNER_SERVICES.map(([k, l]) => (
                <Checkbox key={k} label={l} checked={v.services.includes(k)} onChange={e => setV(o => ({ ...o, services: e.target.checked ? [...o.services, k] : o.services.filter(x => x !== k) }))} />
              ))}
            </fieldset>
            <div className="rs-pair">
              <Select label="Number of clerks" size="md" value={v.size} placeholder="Choose" onValueChange={x => setV(o => ({ ...o, size: x }))}>
                {PARTNER_SIZES.map(([k, l]) => <Option key={k} value={k} label={l} size="md" />)}
              </Select>
              <Select label="Professional body (optional)" size="md" value={v.body} placeholder="Choose" onValueChange={x => setV(o => ({ ...o, body: x }))}>
                {PARTNER_BODIES.map(([k, l]) => <Option key={k} value={k} label={l} size="md" />)}
              </Select>
            </div>
            <Textarea leadingLabel="Anything else (optional)" value={v.note} onChange={set('note')} rows={3} placeholder="For example, how long you've been carrying out inventories, or the software you use." />
            <Checkbox label="We hold professional indemnity and public liability insurance" checked={v.insured} onChange={set('insured')} />
            <Checkbox label="RentWatch can contact us about this application" checked={v.consent} onChange={set('consent')} />
            <p className="rs-muted">Our <PrivacyLink /> explains how we use the details in your application.</p>
            {err && <p className="rs-err" role="alert">{err}</p>}
            <div><Button type="submit" variant="primary" size="lg" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Sending…">Send application</Pending></Button></div>
          </form>
        )}
      </div>
    </section>
  );
}
