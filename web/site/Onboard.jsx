// First-time landlord onboarding from the pricing plans (#start?plan=basic|premium): choose the plan, add the
// properties and tenancies (typed in, or filled from an Excel or CSV sheet), review the monthly price for that many
// tenancies, pay, then create the account. A progress bar shows where the landlord is.
// In the website preview nothing is charged and no account is created; each step says so.
import { useEffect, useRef, useState } from 'react';
import { Button } from '@nokgridcore/ui/button';
import { Input } from '@nokgridcore/ui/input';
import { Icon } from '@nokgridcore/ui/icon';
import { PRICE, PREMIUM_PRICE } from '../../src/shared/domain.js';
import { gbp, appLink, PREVIEW } from './bits.jsx';
import { readSheet, excelDate } from './sheet.js';

const STEPS = ['Plan', 'Property', 'Tenancies', 'Review', 'Payment', 'Account'];
const PLANS = { basic: { name: 'Basic', price: PRICE, note: 'Rent accounts and payments' }, premium: { name: 'Premium', price: PREMIUM_PRICE, note: 'No processing fee, listings and inventories' } };
const KEY = 'rw_onboarding';
const uid = () => Math.random().toString(36).slice(2, 9);
const POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i;
const blankTenancy = propertyId => ({ id: uid(), propertyId, name: '', email: '', rent: '', dueDay: '1', start: '' });

// Column names a landlord's sheet might use, matched loosely.
const COLS = {
  address: /address|property|street/i, postcode: /post\s*code|postcode|zip/i, type: /type|kind/i,
  name: /tenant|name/i, email: /e-?mail/i, rent: /rent|amount|£/i, dueDay: /due|day/i, start: /start|from|begin/i,
};
export const TEMPLATE = 'Property address,Postcode,Property type,Tenant name,Tenant email,Monthly rent (£),Rent due day,Tenancy start (YYYY-MM-DD)\n' +
  '1 Example Street Leeds,LS1 1AA,Flat,Alex Example,alex@example.com,850,1,2027-01-01\n';

// Rows from a sheet to properties and tenancies. Each distinct address and postcode becomes one property.
export function fromRows(rows) {
  if (rows.length < 2) throw new Error('The sheet needs a header row and at least one tenancy.');
  const head = rows[0].map(h => String(h || ''));
  const at = {};
  for (const [k, re] of Object.entries(COLS)) {
    const i = head.findIndex((h, j) => re.test(h) && !Object.values(at).includes(j) && !(k === 'name' && /e-?mail|property/i.test(h)) && !(k === 'address' && /e-?mail/i.test(h)));
    if (i >= 0) at[k] = i;
  }
  if (at.address === undefined || at.name === undefined) throw new Error('The sheet needs at least a "Property address" and a "Tenant name" column. Download the template to see the layout.');
  const properties = [], tenancies = [], byKey = {};
  for (const r of rows.slice(1)) {
    const get = k => (at[k] === undefined ? '' : String(r[at[k]] ?? '').trim());
    const address = get('address');
    if (!address && !get('name')) continue;
    const key = (address + '|' + get('postcode')).toLowerCase();
    if (!byKey[key]) { byKey[key] = { id: uid(), address, postcode: get('postcode').toUpperCase(), type: get('type') || 'House' }; properties.push(byKey[key]); }
    if (get('name')) tenancies.push({ id: uid(), propertyId: byKey[key].id, name: get('name'), email: get('email'), rent: get('rent').replace(/[£,\s]/g, ''), dueDay: get('dueDay').replace(/\D/g, '') || '1', start: excelDate(get('start')) });
  }
  if (!tenancies.length) throw new Error('No tenancies found in the sheet.');
  return { properties, tenancies };
}

function Progress({ step }) {
  const pct = Math.round((step / (STEPS.length - 1)) * 100);
  return (
    <div className="ob-progress">
      <div className="ob-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`}><span style={{ width: pct + '%' }} /></div>
      <ol className="ob-steps">{STEPS.map((s, i) => <li key={s} className={i < step ? 'done' : i === step ? 'on' : ''} aria-current={i === step ? 'step' : undefined}><span>{i < step ? <Icon name="Check" size="xs" aria-hidden="true" /> : i + 1}</span>{s}</li>)}</ol>
      <p className="ob-count">Step {step + 1} of {STEPS.length} · {pct}% done</p>
    </div>
  );
}

export default function Onboard({ hash }) {
  const initialPlan = new URLSearchParams(hash.split('?')[1] || '').get('plan');
  const saved = (() => { try { return JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { return null; } })();
  const [d, setD] = useState(() => saved || { step: 0, plan: PLANS[initialPlan] ? initialPlan : 'basic', properties: [{ id: uid(), address: '', postcode: '', type: 'House' }], tenancies: [], account: {} });
  const [err, setErr] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false);
  const top = useRef(null);
  useEffect(() => { try { sessionStorage.setItem(KEY, JSON.stringify(d)); } catch { /* private mode */ } }, [d]);
  useEffect(() => { if (PLANS[initialPlan] && !saved) setD(x => ({ ...x, plan: initialPlan })); }, [initialPlan]);
  const go = step => { setErr(''); setNote(''); setD(x => ({ ...x, step })); top.current?.scrollIntoView({ block: 'start' }); };
  const plan = PLANS[d.plan];
  const count = d.tenancies.length, monthly = count * plan.price;
  const setProp = (id, k, v) => setD(x => ({ ...x, properties: x.properties.map(p => (p.id === id ? { ...p, [k]: v } : p)) }));
  const setTen = (id, k, v) => setD(x => ({ ...x, tenancies: x.tenancies.map(t => (t.id === id ? { ...t, [k]: v } : t)) }));

  const checkProps = () => {
    const bad = d.properties.find(p => !p.address.trim() || !POSTCODE.test(p.postcode.trim()));
    if (bad) return 'Add an address and a valid UK postcode for every property.';
    return '';
  };
  const checkTens = () => {
    if (!d.tenancies.length) return 'Add at least one tenancy.';
    for (const t of d.tenancies) {
      if (!t.name.trim()) return 'Every tenancy needs the tenant\u2019s name.';
      if (t.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(t.email)) return `Check the email for ${t.name}.`;
      if (!(Number(t.rent) > 0)) return `Add the monthly rent for ${t.name}.`;
      const day = Number(t.dueDay); if (!(day >= 1 && day <= 28)) return `Rent due day for ${t.name} must be between 1 and 28.`;
      if (!d.properties.some(p => p.id === t.propertyId)) return `Choose the property for ${t.name}.`;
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
  const Nav = ({ onNext, nextLabel = 'Continue', back = true }) => (
    <div className="ob-nav">
      {back && d.step > 0 ? <Button variant="tertiary" onClick={() => go(d.step - 1)}>Back</Button> : <span />}
      {onNext && <Button onClick={onNext}>{nextLabel}</Button>}
    </div>
  );
  const Msg = () => <>{err && <p className="rs-err" role="alert">{err}</p>}{note && <p className="ob-note" role="status">{note}</p>}</>;
  const restart = () => { try { sessionStorage.removeItem(KEY); } catch { /* */ } setD({ step: 0, plan: d.plan, properties: [{ id: uid(), address: '', postcode: '', type: 'House' }], tenancies: [], account: {} }); setErr(''); setNote(''); };

  return (
    <div className="wrap section ob" ref={top}>
      <header className="ob-head">
        <p className="ob-kicker">Getting started · {plan.name} plan</p>
        <h1>Set up your rent accounts</h1>
        <p className="rs-muted">Add your properties and tenancies first. You only pay once you've seen the total for your tenancies, then you create your account.</p>
        {PREVIEW && <p className="ob-preview"><Icon name="Info" size="sm" aria-hidden="true" /> Website preview: nothing is charged, no account is created and nothing you type leaves this page.</p>}
      </header>
      <Progress step={d.step} />
      <section className="ob-card" aria-labelledby="ob-title">
        {d.step === 0 && <>
          <h2 id="ob-title">Choose your plan</h2>
          <div className="ob-plans">{Object.entries(PLANS).map(([k, p]) => (
            <label key={k} className={'ob-plan' + (d.plan === k ? ' on' : '')}>
              <input type="radio" name="plan" checked={d.plan === k} onChange={() => setD(x => ({ ...x, plan: k }))} />
              <b>{p.name}</b><span className="ob-price">{gbp(p.price)}<small> per tenancy a month</small></span><span className="rs-muted">{p.note}</span>
            </label>))}</div>
          <Upload />
          <Msg /><Nav onNext={next()} nextLabel="Add your first property" back={false} />
        </>}

        {d.step === 1 && <>
          <h2 id="ob-title">Your properties</h2>
          <p className="rs-muted">Add each home you let. A building with several flats can be one property.</p>
          {d.properties.map((p, i) => (
            <fieldset key={p.id} className="ob-row">
              <legend>Property {i + 1}</legend>
              <Input label="Address" value={p.address} onChange={e => setProp(p.id, 'address', e.target.value)} />
              <Input label="Postcode" value={p.postcode} onChange={e => setProp(p.id, 'postcode', e.target.value.toUpperCase())} />
              <label className="ob-select">Type<select value={p.type} onChange={e => setProp(p.id, 'type', e.target.value)}>{['House', 'Flat', 'HMO', 'Building with flats', 'Other'].map(t => <option key={t}>{t}</option>)}</select></label>
              {d.properties.length > 1 && <button type="button" className="ob-link" onClick={() => setD(x => ({ ...x, properties: x.properties.filter(q => q.id !== p.id), tenancies: x.tenancies.filter(t => t.propertyId !== p.id) }))}>Remove</button>}
            </fieldset>))}
          <button type="button" className="ob-add" onClick={() => setD(x => ({ ...x, properties: [...x.properties, { id: uid(), address: '', postcode: '', type: 'House' }] }))}><Icon name="Plus" size="sm" aria-hidden="true" /> Add another property</button>
          <Upload />
          <Msg /><Nav onNext={next(checkProps)} nextLabel="Add tenancies" />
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
                    <Input label="Tenant name" value={t.name} onChange={e => setTen(t.id, 'name', e.target.value)} />
                    <Input label="Tenant email (optional)" type="email" value={t.email} onChange={e => setTen(t.id, 'email', e.target.value)} />
                    <Input label="Monthly rent (£)" inputMode="decimal" value={t.rent} onChange={e => setTen(t.id, 'rent', e.target.value)} />
                    <Input label="Rent due day (1–28)" inputMode="numeric" value={t.dueDay} onChange={e => setTen(t.id, 'dueDay', e.target.value)} />
                    <Input label="Tenancy start" type="date" value={t.start} onChange={e => setTen(t.id, 'start', e.target.value)} />
                    <button type="button" className="ob-link" onClick={() => setD(x => ({ ...x, tenancies: x.tenancies.filter(q => q.id !== t.id) }))}>Remove</button>
                  </fieldset>))}
                <button type="button" className="ob-add" onClick={() => setD(x => ({ ...x, tenancies: [...x.tenancies, blankTenancy(p.id)] }))}><Icon name="Plus" size="sm" aria-hidden="true" /> Add a tenancy here</button>
              </div>);
          })}
          <Upload />
          <p className="ob-total">{count} tenanc{count === 1 ? 'y' : 'ies'} so far · {gbp(monthly)} a month on {plan.name}</p>
          <Msg /><Nav onNext={next(checkTens)} nextLabel="Review" />
        </>}

        {d.step === 3 && <>
          <h2 id="ob-title">Review</h2>
          <table className="ob-table"><thead><tr><th>Property</th><th>Tenant</th><th>Rent</th><th>Due</th></tr></thead><tbody>
            {d.tenancies.map(t => { const p = d.properties.find(q => q.id === t.propertyId); return <tr key={t.id}><td>{p?.address}<div className="rs-muted">{p?.postcode}</div></td><td>{t.name}{t.email && <div className="rs-muted">{t.email}</div>}</td><td>{gbp(Math.round(Number(t.rent) * 100))}</td><td>Day {t.dueDay}</td></tr>; })}
          </tbody></table>
          <div className="ob-sum">
            <div><span>Properties</span><b>{d.properties.length}</b></div>
            <div><span>Tenancies</span><b>{count}</b></div>
            <div><span>{plan.name}: {gbp(plan.price)} × {count}</span><b>{gbp(monthly)} a month</b></div>
          </div>
          <p className="rs-muted">You can add or remove tenancies later; your bill follows the number of active tenancies. Cancel any time.</p>
          <Msg /><Nav onNext={() => go(4)} nextLabel={`Continue to payment · ${gbp(monthly)} a month`} />
        </>}

        {d.step === 4 && <>
          <h2 id="ob-title">Payment</h2>
          <div className="ob-sum"><div><span>{plan.name} · {count} tenanc{count === 1 ? 'y' : 'ies'}</span><b>{gbp(monthly)} a month</b></div></div>
          {PREVIEW ? <>
            <p>Payment is taken by our secure payment provider, Stripe, on the next page. We never see or store your card details.</p>
            <p className="ob-preview"><Icon name="Info" size="sm" aria-hidden="true" /> In this preview there is no checkout: confirming below simulates a successful payment. Nothing is charged.</p>
            <Msg /><Nav onNext={() => { setD(x => ({ ...x, paid: true })); go(5); }} nextLabel="Confirm payment (preview)" />
          </> : <>
            <p>Online checkout for this set-up is being connected. For now, start your account in the app and add these tenancies there; your plan starts when you subscribe.</p>
            <Msg /><div className="ob-nav"><Button variant="tertiary" onClick={() => go(3)}>Back</Button><a className="iv-btn" href={appLink('signup')}>Continue in the app</a></div>
          </>}
        </>}

        {d.step === 5 && (d.account.done ? <div className="ob-done" role="status">
          <Icon name="CircleCheck" size="lg" aria-hidden="true" />
          <h2 id="ob-title">You're all set{d.account.name ? `, ${d.account.name.split(' ')[0]}` : ''}</h2>
          <p>Your account would now open with {d.properties.length} propert{d.properties.length === 1 ? 'y' : 'ies'} and {count} tenanc{count === 1 ? 'y' : 'ies'} on {plan.name}, and your tenants would be invited by email.</p>
          {PREVIEW && <p className="ob-preview">Preview only: no account was created and nothing was charged.</p>}
          <div className="ob-nav"><Button variant="tertiary" onClick={restart}>Start again</Button><a className="iv-btn" href="#top">Back to the website</a></div>
        </div> : <>
          <h2 id="ob-title">Create your account</h2>
          <p className="ob-note" role="status"><Icon name="CircleCheck" size="sm" aria-hidden="true" /> Payment confirmed{PREVIEW ? ' (preview)' : ''}. Last step: your sign-in details.</p>
          <form className="pt-form" onSubmit={e => {
            e.preventDefault(); setErr('');
            const a = d.account;
            if (!a.name?.trim()) return setErr('Enter your name.');
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a.email || '')) return setErr('Enter a valid email.');
            if ((a.password || '').length < 10) return setErr('Use at least 10 characters for your password.');
            if (a.password !== a.confirm) return setErr('The two passwords are different.');
            if (!a.terms) return setErr('Accept the terms and privacy notice to continue.');
            setD(x => ({ ...x, account: { name: a.name, email: a.email, done: true } }));
          }} noValidate>
            <Input label="Your name" autoComplete="name" value={d.account.name || ''} onChange={e => setD(x => ({ ...x, account: { ...x.account, name: e.target.value } }))} />
            <Input label="Email" type="email" autoComplete="email" value={d.account.email || ''} onChange={e => setD(x => ({ ...x, account: { ...x.account, email: e.target.value } }))} />
            <Input label="Password (at least 10 characters)" type="password" autoComplete="new-password" value={d.account.password || ''} onChange={e => setD(x => ({ ...x, account: { ...x.account, password: e.target.value } }))} />
            <Input label="Password again" type="password" autoComplete="new-password" value={d.account.confirm || ''} onChange={e => setD(x => ({ ...x, account: { ...x.account, confirm: e.target.value } }))} />
            <label className="ob-check"><input type="checkbox" checked={!!d.account.terms} onChange={e => setD(x => ({ ...x, account: { ...x.account, terms: e.target.checked } }))} /> I accept the <a href="#terms" target="_blank" rel="noopener">terms</a> and have read the <a href="#privacy" target="_blank" rel="noopener">privacy notice</a>.</label>
            <Msg />
            <Button type="submit">Create account</Button>
          </form>
        </>)}
      </section>
    </div>
  );
}
