// First-time landlord onboarding from the pricing plans (#start?plan=basic|premium): choose the plan, add the
// properties and tenancies (typed in, or filled from an Excel or CSV sheet), review the monthly price for that many
// tenancies, pay, then create the account. A progress bar shows where the landlord is.
// On the live site, payment is a real Stripe Checkout (test mode during the pilot) for that many tenancies, confirmed by
// the server from Stripe before the account can be created (src/server/onboarding.js). In the self-contained website
// preview nothing is charged and no account is created; each step says so.
import { useEffect, useRef, useState } from 'react';
import { Option } from '@nokgridcore/ui/option';
import { Select } from '@nokgridcore/ui/select';
import { Button } from '@nokgridcore/ui/button';
import { Input } from '@nokgridcore/ui/input';
import { Icon } from '@nokgridcore/ui/icon';
import { PRICE, PREMIUM_PRICE, PROPERTY_KINDS, multiUnit, TRIAL_LIMIT, TRIAL_DAYS } from '../../src/shared/domain.js';
import { gbp, appLink, PREVIEW } from './bits.jsx';
import { Logo } from '../brand/logo.jsx';
import SIGNIN_PHOTO from '../brand/signin-photo.jpg';
import { readSheet, excelDate } from './sheet.js';

// Query values come from the page address (/start?plan=…, back from Stripe ?d=…&paid=1) or an old #start?… link.
const query = hash => new URLSearchParams([typeof location !== 'undefined' ? location.search.slice(1) : '', hash.split('?')[1] || ''].filter(Boolean).join('&'));
const STEPS = ['Plan', 'Property', 'Tenancies', 'Review', 'Payment', 'Account', 'Verify email'];
const HOME = () => (PREVIEW ? 'index.html' : '/');
const PREVIEW_CODE = '123456';
const PLANS = { trial: { name: 'Free trial', price: 0, note: `${TRIAL_DAYS} days free, up to ${TRIAL_LIMIT} tenancies, no card` }, basic: { name: 'Basic', price: PRICE, note: 'Rent accounts and payments' }, premium: { name: 'Premium', price: PREMIUM_PRICE, note: 'No processing fee, listings and inventories' } };
const TRIAL_FULL = `The free trial covers up to ${TRIAL_LIMIT} tenancies. Choose Basic or Premium to add more.`;
const KEY = 'rw_onboarding';
const uid = () => Math.random().toString(36).slice(2, 9);
const POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i;
const blankTenancy = propertyId => ({ id: uid(), propertyId, unit: '', name: '', email: '', rent: '', dueDay: '1', start: '' });
// Rent as people type it: "£1,200", "950.50", "850 pcm" or "£850 per month".
const rentNum = v => Number(String(v ?? '').toLowerCase().replace(/pcm|per\s*month|a\s*month|p\/m|\/\s*month|£|,|\s/g, ''));
const blankProperty = () => ({ id: uid(), address: '', postcode: '', kind: 'house' });
// A sheet's "property type" text to the app's property kinds.
const kindOf = v => (/hmo|multiple occupation|shared/i.test(v) ? 'hmo' : /conver/i.test(v) ? 'conversion' : /block|building|flats\b/i.test(v) ? 'flats' : 'house');
const api = async (path, body) => {
  const r = await fetch('/api/v1/onboarding' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1' }, body: JSON.stringify(body || {}) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Try again.'), { status: r.status });
  return data;
};

// Column names a landlord's sheet might use, matched loosely.
const COLS = {
  address: /address|property|street/i, postcode: /post\s*code|postcode|zip/i, type: /type|kind/i, unit: /flat|room|unit/i,
  name: /tenant|name/i, email: /e-?mail/i, rent: /rent|amount|£/i, dueDay: /due|day/i, start: /start|from|begin/i,
};
export const TEMPLATE = 'Property address,Postcode,Property type (House / Building of flats / Converted house / HMO),Flat or room,Tenant name,Tenant email,Monthly rent (£),Rent due day,Tenancy start (YYYY-MM-DD)\n' +
  '12 Example Road Leeds,LS6 2AB,House,,Alex Example,alex@example.com,950,1,2027-01-01\n' +
  '4 Mill Street Leeds,LS1 4DY,Building of flats,Flat 1,Sam Example,sam@example.com,725,15,2027-01-15\n';

// Rows from a sheet to properties and tenancies. Each distinct address and postcode becomes one property.
export function fromRows(rows) {
  if (rows.length < 2) throw new Error('The sheet needs a header row and at least one tenancy.');
  const head = rows[0].map(h => String(h || ''));
  const at = {};
  for (const [k, re] of Object.entries(COLS)) {
    const i = head.findIndex((h, j) => re.test(h) && !Object.values(at).includes(j) && !(k === 'name' && /e-?mail|property/i.test(h)) && !(k === 'address' && /e-?mail/i.test(h)) && !(k === 'type' && /flat or room/i.test(h)) && !(k === 'unit' && /type|address/i.test(h)));
    if (i >= 0) at[k] = i;
  }
  if (at.address === undefined || at.name === undefined) throw new Error('The sheet needs at least a "Property address" and a "Tenant name" column. Download the template to see the layout.');
  const properties = [], tenancies = [], byKey = {};
  for (const r of rows.slice(1)) {
    const get = k => (at[k] === undefined ? '' : String(r[at[k]] ?? '').trim());
    const address = get('address');
    if (!address && !get('name')) continue;
    const key = (address + '|' + get('postcode')).toLowerCase();
    if (!byKey[key]) { byKey[key] = { id: uid(), address, postcode: get('postcode').toUpperCase(), kind: kindOf(get('type')) }; properties.push(byKey[key]); }
    if (get('unit') && byKey[key].kind === 'house') byKey[key].kind = 'flats';
    if (get('name')) tenancies.push({ id: uid(), propertyId: byKey[key].id, unit: get('unit'), name: get('name'), email: get('email'), rent: get('rent').replace(/[£,\s]/g, ''), dueDay: get('dueDay').replace(/\D/g, '') || '1', start: excelDate(get('start')) });
  }
  if (!tenancies.length) throw new Error('No tenancies found in the sheet.');
  return { properties, tenancies };
}

function Progress({ step, trial }) {
  const pct = Math.round((step / (STEPS.length - 1)) * 100);
  return (
    <div className="ob-progress">
      <div className="ob-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`}><span style={{ width: pct + '%' }} /></div>
      <ol className="ob-steps">{STEPS.map((s, i) => <li key={s} className={i < step ? 'done' : i === step ? 'on' : ''} aria-current={i === step ? 'step' : undefined}><span>{i < step ? <Icon name="Check" size="xs" aria-hidden="true" /> : i + 1}</span>{trial && s === 'Payment' ? 'Payment (free)' : s}</li>)}</ol>
      <p className="ob-count">Step {step + 1} of {STEPS.length} · {pct}% done</p>
    </div>
  );
}

// The onboarding's own page (rentwatch.org.uk/start): a slim header with the logo, help and a way out, the set-up,
// and a minimal footer. No marketing navigation, so the landlord can concentrate on the steps.
export function OnboardPage({ hash = '' }) {
  useEffect(() => { document.title = 'Set up your rent accounts · RentWatch'; }, []);
  const home = PREVIEW ? 'index.html' : '/';
  return (
    // Same template as the app's sign-in (Founder, 28 Dec 2026): a photo beside a card with the logo, on a blush page,
    // with a strip under the card leading to sign-in.
    <div className="obp">
      <a className="skip" href="#ob-main">Skip to content</a>
      <div className="obp-page">
        <div className="obp-photo" aria-hidden="true"><img src={SIGNIN_PHOTO} alt="" /></div>
        <div className="obp-col">
          <main id="ob-main" tabIndex={-1} className="obp-card">
            <div className="obp-card-top">
              <a className="obp-logo" href={home} aria-label="RentWatch home"><Logo height={44} /></a>
              <div className="obp-top-act">
                <a href="mailto:support@rentwatch.org.uk" className="obp-help"><Icon name="HelpCircle" size="sm" aria-hidden="true" /> Help</a>
                <a href={home} className="obp-exit">Exit set-up</a>
              </div>
            </div>
            <Onboard hash={hash} />
          </main>
          <a className="obp-strip" href={appLink('signin')}>
            <span><b>Already have an account?</b><small>Sign in to your landlord account</small></span>
            <Icon name="ChevronRight" size="md" aria-hidden="true" />
          </a>
        </div>
      </div>
      <footer className="obp-foot">
        <span>RentWatch · Pilot, England only</span>
        <nav aria-label="Legal"><a href={home + '#terms'}>Terms</a><a href={home + '#privacy'}>Privacy</a><a href={home + '#cookies'}>Cookies</a></nav>
      </footer>
    </div>
  );
}

export default function Onboard({ hash }) {
  const initialPlan = query(hash).get('plan');
  const saved = (() => { try { return JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { return null; } })();
  const [d, setD] = useState(() => saved || { step: 0, plan: PLANS[initialPlan] ? initialPlan : 'basic', properties: [blankProperty()], tenancies: [], account: {} });
  const [err, setErr] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false);
  const top = useRef(null);
  useEffect(() => { try { sessionStorage.setItem(KEY, JSON.stringify(d)); } catch { /* private mode */ } }, [d]);
  // A plan button on the website always wins, unless this set-up has already gone to the server.
  useEffect(() => { if (PLANS[initialPlan]) setD(x => (x.server ? x : { ...x, plan: initialPlan })); }, [initialPlan]);
  const go = step => { setErr(''); setNote(''); setD(x => ({ ...x, step })); top.current?.scrollIntoView({ block: 'start' }); };
  const plan = PLANS[d.plan];
  const count = d.tenancies.length, monthly = count * plan.price, trial = d.plan === 'trial', trialFull = trial && count >= TRIAL_LIMIT;
  const setProp = (id, k, v) => setD(x => ({ ...x, properties: x.properties.map(p => (p.id === id ? { ...p, [k]: v } : p)) }));
  const setTen = (id, k, v) => setD(x => ({ ...x, tenancies: x.tenancies.map(t => (t.id === id ? { ...t, [k]: v } : t)) }));

  const checkProps = () => {
    const bad = d.properties.find(p => !p.address.trim() || !POSTCODE.test(p.postcode.trim()));
    if (bad) return 'Add an address and a valid UK postcode for every property.';
    return '';
  };
  const checkTens = () => {
    if (!d.tenancies.length) return 'Add at least one tenancy.';
    if (trial && d.tenancies.length > TRIAL_LIMIT) return TRIAL_FULL;
    for (const t of d.tenancies) {
      if (!t.name.trim()) return 'Every tenancy needs the tenant\u2019s name.';
      if (t.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(t.email)) return `Check the email for ${t.name}.`;
      if (!(rentNum(t.rent) > 0)) return `Add the monthly rent for ${t.name} as a number of pounds, for example 950.`;
      const day = Number(t.dueDay); if (!(day >= 1 && day <= 28)) return `Rent due day for ${t.name} must be between 1 and 28.`;
      const prop = d.properties.find(p => p.id === t.propertyId);
      if (!prop) return `Choose the property for ${t.name}.`;
      if (multiUnit(prop.kind) && !String(t.unit || '').trim()) return `Enter the flat or room for ${t.name} at ${prop.address}.`;
    }
    return '';
  };
  const next = check => () => { const e = check ? check() : ''; if (e) return setErr(e); go(d.step + 1); };

  const upload = async e => {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file) return;
    setErr(''); setNote(''); setBusy(true);
    try {
      const r = fromRows(await readSheet(file));
      if (trial && r.tenancies.length > TRIAL_LIMIT) throw new Error(`Your sheet has ${r.tenancies.length} tenancies. ${TRIAL_FULL}`);
      setD(x => ({ ...x, properties: r.properties, tenancies: r.tenancies, step: 2 }));
      setNote(`Filled from ${file.name}: ${r.properties.length} propert${r.properties.length === 1 ? 'y' : 'ies'} and ${r.tenancies.length} tenanc${r.tenancies.length === 1 ? 'y' : 'ies'}. Check them below.`);
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  const template = () => {
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([TEMPLATE], { type: 'text/csv' })), download: 'rentwatch-tenancies-template.csv' });
    a.click();
  };
  const Upload = () => (
    <div className="ob-upload">
      <div><b><Icon name="FileSpreadsheet" size="sm" aria-hidden="true" /> Have a spreadsheet?</b><p>Upload an Excel (.xlsx) or CSV file with one row per tenancy and we fill in the properties and tenancies for you.</p></div>
      <div className="ob-upload-act">
        <label className="ob-file"><input type="file" accept=".xlsx,.csv" onChange={upload} disabled={busy} />{busy ? 'Reading…' : 'Upload sheet'}</label>
        <button type="button" className="ob-link" onClick={template}>Download template</button>
      </div>
    </div>
  );
  // Upload, Nav and Msg are called as functions (Nav({...})), not used as <Nav/>: a component defined inside this one
  // would be a new component on every render, so React would rebuild its buttons and a click could be lost.
  const Nav = ({ onNext, nextLabel = 'Continue', back = true }) => (
    <div className="ob-nav">
      {back && d.step > 0 ? <Button variant="tertiary" onClick={() => go(d.step - 1)}>Back</Button> : <span />}
      {onNext && <Button className="ob-primary" onClick={onNext}>{nextLabel}</Button>}
    </div>
  );
  const Msg = () => <>{err && <p className="rs-err" role="alert">{err}</p>}{note && <p className="ob-note" role="status">{note}</p>}</>;
  // Free trial: no payment. The set-up is saved and the landlord goes straight to creating the account.
  const startTrial = async () => {
    if (busy) return;
    setErr('');
    if (PREVIEW) { setD(x => ({ ...x, paid: true, step: 5 })); return; }
    setBusy(true);
    try {
      const draft = await api('', { plan: 'trial', properties: d.properties, tenancies: d.tenancies.map(t => ({ ...t, rent: String(rentNum(t.rent)) })) });
      setD(x => ({ ...x, server: { id: draft.id, token: draft.token }, paid: true, step: 5 }));
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  // Live: save the set-up on the server, then open Stripe Checkout for that many tenancies.
  const pay = async () => {
    if (busy) return;
    setErr(''); setBusy(true);
    try {
      if (d.account.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.account.email)) throw new Error('Enter a valid email, or leave it blank.');
      const draft = await api('', { plan: d.plan, properties: d.properties, tenancies: d.tenancies.map(t => ({ ...t, rent: String(rentNum(t.rent)) })) });
      const server = { id: draft.id, token: draft.token };
      setD(x => ({ ...x, server }));
      try { sessionStorage.setItem(KEY, JSON.stringify({ ...d, server })); } catch { /* */ }
      const c = await api(`/${server.id}/checkout`, { token: server.token, email: d.account.email || '' });
      if (c.url) { location.href = c.url; return; }
      if (c.demo) { await api(`/${server.id}/demo-pay`, { token: server.token }); setD(x => ({ ...x, server, paid: true, step: 5 })); }
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  // Back from Stripe (#start?d=…&paid=1 or &cancelled=1): payment is confirmed by the server, from Stripe.
  const back = query(hash);
  useEffect(() => {
    const id = back.get('d');
    if (!id || !d.server || d.server.id !== id) return;
    if (back.get('cancelled')) { setD(x => ({ ...x, step: 4 })); setNote('Payment was cancelled. Nothing was charged; you can try again.'); return; }
    if (!back.get('paid')) return;
    let stop = false, tries = 0;
    setD(x => ({ ...x, step: 4 })); setNote('Confirming your payment with Stripe…');
    const check = async () => {
      if (stop) return;
      try {
        const r = await api(`/${id}/status`, { token: d.server.token });
        if (r.status === 'paid') { setNote(''); setD(x => ({ ...x, paid: true, step: 5 })); return; }
        if (r.status === 'claimed') { setNote(''); setD(x => ({ ...x, paid: true, step: 6, verified: !!r.verified, account: { ...x.account, created: true } })); return; }
      } catch (x) { setErr(x.message); return; }
      if (++tries < 20) setTimeout(check, 2000); else setNote('Stripe hasn\u2019t confirmed the payment yet. Refresh this page in a minute; you won\u2019t be charged twice.');
    };
    check();
    return () => { stop = true; };
  }, [hash]);
  const claim = async a => {
    setBusy(true);
    try {
      const r = await api(`/${d.server.id}/account`, { token: d.server.token, name: a.name, email: a.email, password: a.password, confirm: a.confirm, terms: true, privacy: true });
      setD(x => ({ ...x, account: { name: a.name, email: r.email || a.email, created: true }, code: '', step: 6 }));
      setNote('Account created. Check your inbox for the code.');
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  const verify = async e => {
    e.preventDefault(); setErr(''); setNote('');
    if (!/^\d{6}$/.test(d.code || '')) return setErr('Enter the 6-digit code from the email.');
    if (PREVIEW) { if (d.code === PREVIEW_CODE) setD(x => ({ ...x, verified: true })); else setErr(`That code isn't right. In this preview the code is ${PREVIEW_CODE}.`); return; }
    setBusy(true);
    try { const r = await api(`/${d.server.id}/verify`, { token: d.server.token, code: d.code }); setD(x => ({ ...x, verified: true, signin: r.signin })); }
    catch (x) { setErr(x.message); }
    setBusy(false);
  };
  const resend = async () => {
    setErr(''); setNote('');
    if (PREVIEW) return setNote(`Preview: no email is sent. Use the code ${PREVIEW_CODE}.`);
    setBusy(true);
    try { const r = await api(`/${d.server.id}/resend`, { token: d.server.token }); setNote(`A new code is on its way to ${r.email}. Earlier codes no longer work.`); setD(x => ({ ...x, code: '' })); }
    catch (x) { setErr(x.message); }
    setBusy(false);
  };
  const restart = () => { try { sessionStorage.removeItem(KEY); } catch { /* */ } setD({ step: 0, plan: d.plan, properties: [blankProperty()], tenancies: [], account: {} }); setErr(''); setNote(''); };

  return (
    <div className="ob" ref={top}>
      <header className="ob-head">
        <p className="ob-kicker">Getting started · {plan.name} plan</p>
        <h1>Set up your rent accounts</h1>
        <p className="rs-muted">Add your properties and tenancies first. You only pay once you've seen the total for your tenancies, then you create your account.</p>
        {PREVIEW && <p className="ob-preview"><Icon name="Info" size="sm" aria-hidden="true" /> Website preview: nothing is charged, no account is created and nothing you type leaves this page.</p>}
      </header>
      <Progress step={d.step} trial={trial} />
      <section className="ob-card" aria-labelledby="ob-title">
        {d.step === 0 && <>
          <h2 id="ob-title">Choose your plan</h2>
          <div className="ob-plans">{Object.entries(PLANS).map(([k, p]) => (
            <label key={k} className={'ob-plan' + (d.plan === k ? ' on' : '')}>
              <input type="radio" name="plan" checked={d.plan === k} onChange={() => setD(x => ({ ...x, plan: k }))} />
              <b>{p.name}</b><span className="ob-price">{k === 'trial' ? <>£0<small> for {TRIAL_DAYS} days</small></> : <>{gbp(p.price)}<small> per tenancy a month</small></>}</span><span className="rs-muted">{p.note}</span>
            </label>))}</div>
          {Upload()}
          {Msg()}{Nav({ onNext: next(), nextLabel: "Add your first property", back: false })}
        </>}

        {d.step === 1 && <>
          <h2 id="ob-title">Your properties</h2>
          <p className="rs-muted">Add each home you let. A building with several flats can be one property.</p>
          {d.properties.map((p, i) => (
            <fieldset key={p.id} className="ob-row">
              <legend>Property {i + 1}</legend>
              <Input label="Address" value={p.address} onChange={e => setProp(p.id, 'address', e.target.value)} />
              <Input label="Postcode" value={p.postcode} onChange={e => setProp(p.id, 'postcode', e.target.value.toUpperCase())} />
              <Select label="Type" value={p.kind} onValueChange={v => setProp(p.id, 'kind', v)}>{PROPERTY_KINDS.map(([k, l]) => <Option key={k} value={k} label={l}>{l}</Option>)}</Select>
              {d.properties.length > 1 && <button type="button" className="ob-link" onClick={() => setD(x => ({ ...x, properties: x.properties.filter(q => q.id !== p.id), tenancies: x.tenancies.filter(t => t.propertyId !== p.id) }))}>Remove</button>}
            </fieldset>))}
          <Button type="button" className="ob-add" variant="tertiary" size="sm" icon="Plus" iconPosition="left" onClick={() => setD(x => ({ ...x, properties: [...x.properties, blankProperty()] }))}>Add another property</Button>
          {Upload()}
          {Msg()}{Nav({ onNext: next(checkProps), nextLabel: "Add tenancies" })}
        </>}

        {d.step === 2 && <>
          <h2 id="ob-title">Your tenancies</h2>
          <p className="rs-muted">One row per tenancy. Tenants are only invited after your account is set up, and RentWatch is free for them.</p>
          {d.properties.map(p => {
            const list = d.tenancies.filter(t => t.propertyId === p.id);
            return (
              <div key={p.id} className="ob-prop">
                <h3><Icon name="Home" size="sm" aria-hidden="true" /> {p.address || 'Property'} <span className="rs-muted">{p.postcode}</span></h3>
                {list.map(t => (
                  <fieldset key={t.id} className="ob-row ob-ten">
                    <legend className="sr-only">Tenancy for {t.name || 'new tenant'}</legend>
                    {multiUnit(p.kind) && <Input label="Flat or room" value={t.unit || ''} onChange={e => setTen(t.id, 'unit', e.target.value)} />}
                    <Input label="Tenant name" value={t.name} onChange={e => setTen(t.id, 'name', e.target.value)} />
                    <Input label="Tenant email (optional)" type="email" value={t.email} onChange={e => setTen(t.id, 'email', e.target.value)} />
                    <Input label="Monthly rent (£)" inputMode="decimal" value={t.rent} onChange={e => setTen(t.id, 'rent', e.target.value)} onBlur={() => { const n = rentNum(t.rent); if (n > 0 && String(n) !== String(t.rent)) setTen(t.id, 'rent', String(n)); }} />
                    <Input label="Rent due day (1–28)" inputMode="numeric" value={t.dueDay} onChange={e => setTen(t.id, 'dueDay', e.target.value)} />
                    <Input label="Tenancy start" type="date" value={t.start} onChange={e => setTen(t.id, 'start', e.target.value)} />
                    <button type="button" className="ob-link" onClick={() => setD(x => ({ ...x, tenancies: x.tenancies.filter(q => q.id !== t.id) }))}>Remove</button>
                  </fieldset>))}
                <Button type="button" className="ob-add" variant="tertiary" size="sm" icon="Plus" iconPosition="left" disabled={trialFull} title={trialFull ? TRIAL_FULL : undefined} onClick={() => setD(x => ({ ...x, tenancies: [...x.tenancies, blankTenancy(p.id)] }))}>Add a tenancy here</Button>
              </div>);
          })}
          {Upload()}
          <p className="ob-total">{count} tenanc{count === 1 ? 'y' : 'ies'} so far · {trial ? `free for ${TRIAL_DAYS} days (up to ${TRIAL_LIMIT})` : `${gbp(monthly)} a month on ${plan.name}`}</p>
          {trialFull && <p className="ob-note">That's the {TRIAL_LIMIT}-tenancy limit for the free trial. <button type="button" className="ob-link" onClick={() => go(0)}>Choose Basic or Premium</button> to add more.</p>}
          {Msg()}{Nav({ onNext: next(checkTens), nextLabel: "Review" })}
        </>}

        {d.step === 3 && <>
          <h2 id="ob-title">Review</h2>
          <table className="ob-table"><thead><tr><th>Property</th><th>Tenant</th><th>Rent</th><th>Due</th></tr></thead><tbody>
            {d.tenancies.map(t => { const p = d.properties.find(q => q.id === t.propertyId); return <tr key={t.id}><td>{t.unit ? `${t.unit}, ` : ''}{p?.address}<div className="rs-muted">{p?.postcode}</div></td><td>{t.name}{t.email && <div className="rs-muted">{t.email}</div>}</td><td>{gbp(Math.round(rentNum(t.rent) * 100))}</td><td>Day {t.dueDay}</td></tr>; })}
          </tbody></table>
          <div className="ob-sum">
            <div><span>Properties</span><b>{d.properties.length}</b></div>
            <div><span>Tenancies</span><b>{count}</b></div>
            {trial ? <div><span>Free trial</span><b>£0 for {TRIAL_DAYS} days</b></div> : <div><span>{plan.name}: {gbp(plan.price)} × {count}</span><b>{gbp(monthly)} a month</b></div>}
          </div>
          <p className="rs-muted">{trial ? `No card needed. After ${TRIAL_DAYS} days, choose Basic or Premium in Settings to keep going and add more tenancies.` : 'You can add or remove tenancies later; your bill follows the number of active tenancies. Cancel any time.'}</p>
          {Msg()}{Nav({ onNext: trial ? startTrial : () => go(4), nextLabel: trial ? (busy ? 'Saving…' : 'Continue: no payment needed') : `Continue to payment · ${gbp(monthly)} a month` })}
        </>}

        {d.step === 4 && <>
          <h2 id="ob-title">Payment</h2>
          <div className="ob-sum"><div><span>{plan.name} · {count} tenanc{count === 1 ? 'y' : 'ies'}</span><b>{gbp(monthly)} a month</b></div></div>
          {PREVIEW ? <>
            <p>Payment is taken by our secure payment provider, Stripe, on the next page. We never see or store your card details.</p>
            <p className="ob-preview"><Icon name="Info" size="sm" aria-hidden="true" /> In this preview there is no checkout: confirming below simulates a successful payment. Nothing is charged.</p>
            {Msg()}{Nav({ onNext: () => { setD(x => ({ ...x, paid: true })); go(5); }, nextLabel: "Confirm payment (preview)" })}
          </> : <>
            <p>You pay on Stripe's secure checkout page; your card details never reach RentWatch. You'll come back here to create your account.</p>
            <p className="ob-preview"><Icon name="Info" size="sm" aria-hidden="true" /> Pilot: payments run in Stripe's test mode, so no real money is taken. Use the test card 4242 4242 4242 4242 with any future date and any 3 digits.</p>
            <Input label="Email for your receipt" type="email" autoComplete="email" value={d.account.email || ''} onChange={e => setD(x => ({ ...x, account: { ...x.account, email: e.target.value } }))} />
            {Msg()}{Nav({ onNext: pay, nextLabel: busy ? 'Opening secure checkout…' : `Pay ${gbp(monthly)} a month with Stripe` })}
          </>}
        </>}

        {d.step === 5 && <>
          <h2 id="ob-title">Create your account</h2>
          <p className="ob-note" role="status"><Icon name="CircleCheck" size="sm" aria-hidden="true" /> {trial ? `Free trial: no payment needed.` : `Payment confirmed${PREVIEW ? ' (preview)' : ' by Stripe'}.`} Now your sign-in details.</p>
          <form className="pt-form" onSubmit={e => {
            e.preventDefault(); setErr('');
            const a = d.account;
            if (!a.name?.trim()) return setErr('Enter your name.');
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a.email || '')) return setErr('Enter a valid email.');
            if ((a.password || '').length < 10) return setErr('Use at least 10 characters for your password.');
            if (a.password !== a.confirm) return setErr('The two passwords are different.');
            if (!a.terms) return setErr('Accept the terms and privacy notice to continue.');
            if (PREVIEW) { setD(x => ({ ...x, account: { name: a.name, email: a.email, created: true } })); go(6); }
            else claim(a);
          }} noValidate>
            <Input label="Your name" autoComplete="name" value={d.account.name || ''} onChange={e => setD(x => ({ ...x, account: { ...x.account, name: e.target.value } }))} />
            <Input label="Email" type="email" autoComplete="email" value={d.account.email || ''} onChange={e => setD(x => ({ ...x, account: { ...x.account, email: e.target.value } }))} />
            <Input label="Password (at least 10 characters)" type="password" autoComplete="new-password" value={d.account.password || ''} onChange={e => setD(x => ({ ...x, account: { ...x.account, password: e.target.value } }))} />
            <Input label="Password again" type="password" autoComplete="new-password" value={d.account.confirm || ''} onChange={e => setD(x => ({ ...x, account: { ...x.account, confirm: e.target.value } }))} />
            <label className="ob-check"><input type="checkbox" checked={!!d.account.terms} onChange={e => setD(x => ({ ...x, account: { ...x.account, terms: e.target.checked } }))} /> I accept the <a href={HOME() + '#terms'} target="_blank" rel="noopener">terms</a> and have read the <a href={HOME() + '#privacy'} target="_blank" rel="noopener">privacy notice</a>.</label>
            {Msg()}
            <Button className="ob-primary" type="submit" disabled={busy}>{busy ? 'Creating your account…' : 'Create account'}</Button>
          </form>
        </>}

        {d.step === 6 && (d.verified ? <div className="ob-done" role="status">
          <Icon name="CircleCheck" size="lg" aria-hidden="true" />
          <h2 id="ob-title">Email verified{d.account.name ? `, ${d.account.name.split(' ')[0]}` : ''}</h2>
          <p>{trial ? `Your ${TRIAL_DAYS}-day free trial has started` : `Your ${plan.name} plan is active`} and your account has {d.properties.length} propert{d.properties.length === 1 ? 'y' : 'ies'} and {count} tenanc{count === 1 ? 'y' : 'ies'}.</p>
          <p className="rs-muted">Now sign in to RentWatch. At your first sign-in you'll set up an authenticator app, then finish each tenancy's set-up and invite your tenants.</p>
          {PREVIEW && <p className="ob-preview">Preview only: no account was created and nothing was charged.</p>}
          <div className="ob-nav">{PREVIEW ? <Button variant="tertiary" onClick={restart}>Start again</Button> : <span />}<a className="iv-btn" href={PREVIEW ? appLink('signin') : (d.signin || appLink('signin'))} onClick={() => { try { sessionStorage.removeItem(KEY); } catch { /* */ } }}>Sign in to RentWatch</a></div>
        </div> : <>
          <h2 id="ob-title">Verify your email</h2>
          <p>We've sent a 6-digit code to <b>{d.account.email}</b>. Enter it below to verify your email address. The code expires in 15 minutes.</p>
          {PREVIEW && <p className="ob-preview"><Icon name="Info" size="sm" aria-hidden="true" /> Preview: no email is sent. Use the code {PREVIEW_CODE}.</p>}
          <form className="pt-form ob-code" onSubmit={verify} noValidate>
            <Input label="Verification code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={d.code || ''} onChange={e => setD(x => ({ ...x, code: e.target.value.replace(/\D/g, '').slice(0, 6) }))} />
            {Msg()}
            <Button className="ob-primary" type="submit" disabled={busy}>{busy ? 'Checking…' : 'Verify email'}</Button>
          </form>
          <p className="rs-muted">Didn't get it? Check your spam folder, or <button type="button" className="ob-link" onClick={resend} disabled={busy}>send a new code</button>.</p>
        </>)}
      </section>
    </div>
  );
}
