// First-time landlord set-up (rentwatch.org.uk/start), in two phases (Founder, 29 Dec 2026).
// Phase 1, the landlord: first and last name, business name, email, phone, password, landlord registration number
// (optional, with Legal's notice when it is empty) and the terms; then the emailed 6-digit code, which creates the
// account. Or "Sign up with Google" (Founder, 29 Dec 2026): with the terms box ticked first, the account is created
// straight from Google (name, email, no password, no emailed code) and the landlord goes on to the plan; business name,
// phone and registration number are added later in Settings.
// Phase 2 (Founder, 29 Dec 2026): plan, properties, tenancies (the tenant's name and email, required, the monthly rent,
// the start date and the rent due day; where tenant verification runs, "Verify this tenant before letting" on by
// default, the deposit and whether a guarantor is needed), review, then payment (a real Stripe Checkout in test mode
// during the pilot, confirmed by the server from Stripe) or the free trial. When the set-up completes, each tenant is
// emailed their invitation. The server is src/server/onboarding.js.
// Then "Rent payments" (Founder, 29 Dec 2026), after the payment (after Review for the free trial), only where the
// server runs rent collection (options.rentPayments): the landlord's own Stripe account for rent, set up on Stripe's
// hosted pages, or "Set up later". It never blocks the set-up: the account is complete before this step.
// In the self-contained website preview nothing leaves the page: the code is shown on screen, and the Google button
// simulates a fictional Google account creating the account and jumping to the plan.
import { useEffect, useRef, useState } from 'react';
import { Option } from '@nokgridcore/ui/option';
import { Select } from '@nokgridcore/ui/select';
import { Button } from '@nokgridcore/ui/button';
import { Input } from '@nokgridcore/ui/input';
import { Icon } from '@nokgridcore/ui/icon';
import { Toast } from '@nokgridcore/ui/toast';
import { PRICE, PREMIUM_PRICE, PROPERTY_KINDS, multiUnit, TRIAL_LIMIT, TRIAL_DAYS, depositCap, T0 } from '../../src/shared/domain.js';
import { cleanLandlord, NAME_MAX, BUSINESS_MAX, PHONE_MAX, REG_MAX } from '../../src/shared/signup.js';
import { gbp, appLink, PREVIEW, APP } from './bits.jsx';
import { REG_NOTICE, showRegNotice } from './registration.js';
import { RegNotice } from './RegNotice.jsx';
import { pwStrength, PW_TIPS } from '../password.js';
import { appOrigin } from '../hosts.js';
import { Logo } from '../brand/logo.jsx';
import { readSheet, excelDate } from './sheet.js';

// Query values come from the page address (/start?plan=…, back from Stripe ?d=…&paid=1) or an old #start?… link.
const query = hash => new URLSearchParams([typeof location !== 'undefined' ? location.search.slice(1) : '', hash.split('?')[1] || ''].filter(Boolean).join('&'));
const ALL_STEPS = ['Your details', 'Verify email', 'Plan', 'Property', 'Tenancies', 'Review', 'Payment', 'Rent payments'];
// Without rent collection on the server the last step isn't there at all.
const stepsFor = rentOn => (rentOn ? ALL_STEPS : ALL_STEPS.slice(0, 7));
const FIRST_PHASE2 = 2, PAY = 6, RENT = 7, DONE = 8; // DONE: the final screen, after the steps
const HOME = () => (PREVIEW ? 'index.html' : '/');
const PREVIEW_CODE = '123456';
const PLANS = { trial: { name: 'Free trial', price: 0, note: `${TRIAL_DAYS} days free, up to ${TRIAL_LIMIT} tenancies, no card` }, basic: { name: 'Basic', price: PRICE, note: 'Rent accounts and payments' }, premium: { name: 'Premium', price: PREMIUM_PRICE, note: 'No processing fee, listings and inventories' } };
const TRIAL_FULL = `The free trial covers up to ${TRIAL_LIMIT} tenancies. Choose Basic or Premium to add more.`;
const KEY = 'rw_onboarding_v2', BIND_KEY = 'rw_google_bind';
const fresh = plan => ({ v: 3, step: 0, plan: PLANS[plan] ? plan : 'basic', me: {}, google: null, server: null, properties: [blankProperty()], tenancies: [] });
// Google sign-up starts on the app's address (where Google sends the landlord back to), with a random bind value this
// page keeps, so only this browser can take the result.
// On rentwatch.org.uk the app goes with the page's own host (staging stays on staging); elsewhere (localhost) the
// configured app address, or this server.
const APP_ORIGIN = (() => {
  const h = typeof location !== 'undefined' ? location.hostname : '';
  if (/(^|\.)rentwatch\.org\.uk$/.test(h)) return appOrigin(h);
  return /^https?:/.test(APP) ? APP.replace(/\/app\/?$/, '') : '';
})();
const randomBind = () => { const a = new Uint8Array(24); crypto.getRandomValues(a); return Array.from(a, b => b.toString(16).padStart(2, '0')).join(''); };
const PRIVACY_URL = 'https://rentwatch.org.uk/#privacy';
// Legal's wording (29 Dec 2026).
const GOOGLE_SIGNUP_NOTE = 'Google tells us your name, email address and Google account ID. We create your account straight away; you can add the rest of your details in Settings.';
// Choosing Sign up with Google is the acceptance (Founder, 29 Dec 2026): the tick box only covers Continue. A Google
// account doesn't prove age (they open from 13 in the UK), so the line under the button says what clicking confirms.
const GOOGLE_ACCEPT_KEY = 'rw_onboard_google_terms';
const EXISTS_MSG = 'You already have a RentWatch account with this email. Sign in instead.';
const GOOGLE_SIGNUP_ERRORS = {
  unverified: 'Google hasn\u2019t verified that email address. Fill in the form instead.',
  expired: 'That Google sign-up expired or was already used. Try again.',
  cancelled: 'Google sign-up was cancelled. You can fill in the form instead.',
  limited: 'Too many attempts. Try again in a minute.',
  off: 'Sign up with Google isn\u2019t available right now. Fill in the form instead.',
  failed: 'Sign up with Google didn\u2019t work. Try again, or fill in the form.',
  terms: 'Choose Sign up with Google again to confirm you\u2019re 18 or over and accept the terms.',
};
const PREVIEW_GOOGLE = { firstName: 'Sam', lastName: 'Newcomer', email: 'sam.newcomer@example.com' }; // FICTIONAL
const uid = () => Math.random().toString(36).slice(2, 9);
const POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i;
const blankTenancy = propertyId => ({ id: uid(), propertyId, unit: '', name: '', email: '', rent: '', dueDay: '1', start: '', verify: true, deposit: '', guarantor: false });
// The deposit's legal cap for a monthly rent typed in pounds (5 weeks' rent, 6 at £50,000 a year or more).
const capFor = rent => { const p = Math.round(rentNum(rent) * 100); return p > 0 ? depositCap(p) : 0; };
const pounds2 = p => '£' + (p / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const capWeeks = rent => (Math.round(rentNum(rent) * 100) * 12 >= 5000000 ? 6 : 5);
// Verification needs a start date after today; a tenant already living there is never verified.
const verifying = (t, on) => !!(on && t.verify !== false && t.start && t.start > T0());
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

// After the set-up is paid for (or the trial started): rent payments where the server runs them, else the end.
const afterPay = options => (options?.rentPayments ? RENT : DONE);

function Progress({ step, trial, rentOn }) {
  // [label, step number]. With rent payments the free trial has no Payment step (it goes from Review to Rent payments);
  // without them it keeps "Payment (free)" as before.
  const steps = stepsFor(rentOn).map((s, n) => [trial && s === 'Payment' ? 'Payment (free)' : s, n]).filter(([, n]) => !(trial && rentOn && n === PAY));
  const at = Math.max(0, steps.findIndex(([, n]) => n >= step));
  const pct = Math.round((at / (steps.length - 1)) * 100);
  return (
    <div className="ob-progress">
      <div className="ob-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`Step ${at + 1} of ${steps.length}: ${steps[at][0]}`}><span style={{ width: pct + '%' }} /></div>
      <ol className={'ob-steps' + (steps.length > 7 ? ' ob-steps-8' : '')}>{steps.map(([s], i) => <li key={s} className={i < at ? 'done' : i === at ? 'on' : ''} aria-current={i === at ? 'step' : undefined}><span>{i < at ? <Icon name="Check" size="xs" aria-hidden="true" /> : i + 1}</span><b className="ob-step-l">{s}</b></li>)}</ol>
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
  const saved = (() => { try { const x = JSON.parse(sessionStorage.getItem(KEY) || 'null'); return x && x.v === 2 && x.step === 7 ? { ...x, v: 3, step: DONE } : x; } catch { return null; } })(); // v2: step 7 was the final screen
  const [d, setD] = useState(() => saved || fresh(initialPlan));
  // Passwords stay in memory only: never in the browser's session storage.
  const [pw, setPw] = useState({ password: '', confirm: '' });
  const [err, setErr] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [gErr, setGErr] = useState('');
  const top = useRef(null);
  useEffect(() => { try { sessionStorage.setItem(KEY, JSON.stringify(d)); } catch { /* private mode */ } }, [d]);
  // A plan button on the website always wins, unless the set-up has already been sent for payment.
  useEffect(() => { if (PLANS[initialPlan]) setD(x => (x.step > 5 ? x : { ...x, plan: initialPlan })); }, [initialPlan]);
  const go = step => { setErr(''); setNote(''); setD(x => ({ ...x, step })); top.current?.scrollIntoView({ block: 'start' }); };
  const plan = PLANS[d.plan];
  const count = d.tenancies.length, monthly = count * plan.price, trial = d.plan === 'trial', trialFull = trial && count >= TRIAL_LIMIT;
  const setMe = (k, v) => setD(x => ({ ...x, me: { ...x.me, [k]: v } }));
  const setProp = (id, k, v) => setD(x => ({ ...x, properties: x.properties.map(p => (p.id === id ? { ...p, [k]: v } : p)) }));
  const setTen = (id, k, v) => setD(x => ({ ...x, tenancies: x.tenancies.map(t => (t.id === id ? { ...t, [k]: v } : t)) }));

  const checkProps = () => {
    const bad = d.properties.find(p => !p.address.trim() || !POSTCODE.test(p.postcode.trim()));
    if (bad) return 'Add an address and a valid UK postcode for every property.';
    return '';
  };
  const verifyOn = !!d.options?.verification;
  const checkTens = () => {
    if (!d.tenancies.length) return 'Add at least one tenancy.';
    if (trial && d.tenancies.length > TRIAL_LIMIT) return TRIAL_FULL;
    for (const t of d.tenancies) {
      if (!t.name.trim()) return 'Every tenancy needs the tenant\u2019s name.';
      if (!String(t.email || '').trim()) return `Enter the email for ${t.name}. Their invitation goes there.`;
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(t.email.trim())) return `Check the email for ${t.name}.`;
      if (!(rentNum(t.rent) > 0)) return `Add the monthly rent for ${t.name} as a number of pounds, for example 950.`;
      const day = Number(t.dueDay); if (!(day >= 1 && day <= 28)) return `Rent due day for ${t.name} must be between 1 and 28.`;
      if (verifyOn && t.verify !== false && !(t.start && t.start > T0())) return `To verify ${t.name}, enter a start date after today. If they already live there, untick "Verify this tenant before letting".`;
      if (verifyOn && String(t.deposit ?? '').trim() !== '' && Math.round(rentNum(t.deposit) * 100) > capFor(t.rent)) return `The deposit for ${t.name} is above the legal cap of ${pounds2(capFor(t.rent))} (${capWeeks(t.rent)} weeks\u2019 rent).`;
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
      setD(x => ({ ...x, properties: r.properties, tenancies: r.tenancies, step: 4 }));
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
      {back && d.step > FIRST_PHASE2 ? <Button variant="tertiary" onClick={() => go(d.step - 1)}>Back</Button> : <span />}
      {onNext && <Button className="ob-primary" onClick={onNext} disabled={busy}>{nextLabel}</Button>}
    </div>
  );
  // Errors stay next to the form; notices ("Email verified…") pop up top right (Founder, 29 Dec 2026).
  const Msg = () => <>{err && <p className="rs-err" role="alert">{err}</p>}</>;
  // Notices that carry something to act on (a code, a payment being confirmed) stay until closed; others fade after 7s.
  useEffect(() => { if (!note || /code|Confirming|hasn\u2019t confirmed/.test(note)) return; const t = setTimeout(() => setNote(''), 7000); return () => clearTimeout(t); }, [note]);

  /* ---------- phase 1 ---------- */

  // Back from Google (#google=HANDLE or #google-error=CODE): the handle is exchanged, with the bind value this page
  // kept and the terms box ticked before leaving, for the account, created from Google's verified profile. Then the plan.
  useEffect(() => {
    const h = typeof location !== 'undefined' ? location.hash : '';
    const handle = (h.match(/^#google=([A-Za-z0-9_-]{16,})$/) || [])[1], code = (h.match(/^#google-error=([a-z]+)$/) || [])[1];
    if (!handle && !code) return;
    try { history.replaceState(null, '', location.pathname + location.search); } catch { /* */ }
    if (code) { setGErr(code); return; }
    let bind = ''; try { bind = sessionStorage.getItem(BIND_KEY) || ''; sessionStorage.removeItem(BIND_KEY); } catch { /* */ }
    (async () => {
      setBusy(true);
      try {
        let accepted = false; try { accepted = sessionStorage.getItem(GOOGLE_ACCEPT_KEY) === '1'; sessionStorage.removeItem(GOOGLE_ACCEPT_KEY); } catch { /* */ }
        if (!accepted) { setGErr('terms'); setBusy(false); return; }
        const g = await api('/google', { handle, bind, plan: d.plan, terms: true });
        setD(x => ({ ...x, step: FIRST_PHASE2, server: { id: g.id, token: g.token }, google: { email: g.email }, email: g.email, name: g.firstName, verified: true, options: g.options || {}, me: { terms: true } }));
        setNote(`Your account is ready. You signed up with Google as ${g.email}. Add your business name, phone and registration number later in Settings.`);
      } catch (x) { setGErr(x.status === 409 ? 'exists' : 'expired'); }
      setBusy(false);
    })();
  }, []);
  // The terms box (above both buttons) must be ticked first: the account is created as soon as Google sends them back.
  const googleStart = e => {
    e.preventDefault();
    setGErr(''); setErr('');
    try { sessionStorage.setItem(GOOGLE_ACCEPT_KEY, '1'); } catch { /* */ }
    if (PREVIEW) { // the preview has no server: a fictional Google account "creates" the account and goes to the plan
      setD(x => ({ ...x, step: FIRST_PHASE2, google: { email: PREVIEW_GOOGLE.email, preview: true }, email: PREVIEW_GOOGLE.email, name: PREVIEW_GOOGLE.firstName, verified: true, options: { verification: true, rentPayments: true } }));
      setNote(`Preview: a fictional Google account (${PREVIEW_GOOGLE.firstName} ${PREVIEW_GOOGLE.lastName}, ${PREVIEW_GOOGLE.email}) signed up, so there was no email code. Nothing was sent to Google and no account was created.`);
      return;
    }
    const bind = randomBind();
    try { sessionStorage.setItem(BIND_KEY, bind); } catch { /* */ }
    location.href = `${APP_ORIGIN}/api/auth/google/start?intent=signup&bind=${bind}`;
  };
  const submitDetails = async e => {
    e.preventDefault(); setErr('');
    let l;
    try { l = cleanLandlord({ ...d.me, ...pw }); } catch (x) { return setErr(x.message); }
    if (PREVIEW) { setD(x => ({ ...x, email: l.email, name: l.firstName, code: '', step: 1, options: { verification: true, rentPayments: true } })); setPw({ password: '', confirm: '' }); return; }
    setBusy(true);
    try {
      const r = await api('/signup', { ...d.me, ...pw, email: l.email, plan: d.plan });
      setPw({ password: '', confirm: '' });
      setD(x => ({ ...x, server: { id: r.id, token: r.token }, email: r.email, name: l.firstName, code: '', step: 1 }));
      if (r.demo?.code) setNote(`Demo server: no email is sent. Your code is ${r.demo.code}.`);
    } catch (x) { if (x.status === 409) setErr(EXISTS_MSG); else setErr(x.message); }
    setBusy(false);
  };
  const verify = async e => {
    e.preventDefault(); setErr(''); setNote('');
    if (!/^\d{6}$/.test(d.code || '')) return setErr('Enter the 6-digit code from the email.');
    if (PREVIEW) { if (d.code === PREVIEW_CODE) { setD(x => ({ ...x, verified: true, step: FIRST_PHASE2 })); setNote('Email verified (preview). In the live set-up your account now exists.'); } else setErr(`That code isn't right. In this preview the code is ${PREVIEW_CODE}.`); return; }
    setBusy(true);
    try { const r = await api(`/${d.server.id}/verify`, { token: d.server.token, code: d.code }); setD(x => ({ ...x, verified: true, options: r.options || {}, step: FIRST_PHASE2 })); setNote('Email verified. Your account is ready.'); }
    catch (x) { setErr(x.status === 409 ? EXISTS_MSG : x.message); }
    setBusy(false);
  };
  const resend = async () => {
    setErr(''); setNote('');
    if (PREVIEW) return setNote(`Preview: no email is sent. Use the code ${PREVIEW_CODE}.`);
    setBusy(true);
    try { const r = await api(`/${d.server.id}/resend`, { token: d.server.token }); setNote(r.demo?.code ? `Demo server: no email is sent. Your new code is ${r.demo.code}.` : `A new code is on its way to ${r.email}. Earlier codes no longer work.`); setD(x => ({ ...x, code: '' })); }
    catch (x) { setErr(x.message); }
    setBusy(false);
  };

  /* ---------- phase 2 (interim): today's steps, on the account ---------- */

  const anyVerify = d.tenancies.some(t => verifying(t, verifyOn));
  const saveSetup = () => api(`/${d.server.id}/setup`, { token: d.server.token, plan: d.plan, properties: d.properties, scope: anyVerify ? !!d.scope : undefined, serviceAddress: anyVerify ? d.serviceAddress || '' : undefined,
    tenancies: d.tenancies.map(t => ({ ...t, rent: String(rentNum(t.rent)), ...(verifyOn ? { verify: verifying(t, verifyOn), deposit: String(t.deposit ?? '').trim() === '' ? '' : String(rentNum(t.deposit)), guarantor: verifying(t, verifyOn) && !!t.guarantor } : { verify: undefined, deposit: undefined, guarantor: undefined }) })) });
  const checkReview = () => (anyVerify && String(d.serviceAddress || '').trim().length < 10 ? 'Enter your address for service: an address in England or Wales where your tenants can send you notices.' : anyVerify && !d.scope ? 'Tick to confirm the tenancies are in scope before you continue.' : '');
  // Free trial: no payment; the properties and tenancies go straight into the account.
  const startTrial = async () => {
    if (busy) return;
    setErr('');
    if (PREVIEW) { setD(x => ({ ...x, step: afterPay(x.options) })); return; }
    setBusy(true);
    try { await saveSetup(); const r = await api(`/${d.server.id}/finish`, { token: d.server.token }); setD(x => ({ ...x, signin: r.signin, invites: r.demo?.invites || null, options: r.options || x.options, step: afterPay(r.options || x.options) })); }
    catch (x) { setErr(x.message); }
    setBusy(false);
  };
  // Live: save the set-up on the server, then open Stripe Checkout for that many tenancies.
  const pay = async () => {
    if (busy) return;
    setErr(''); setBusy(true);
    try {
      await saveSetup();
      const c = await api(`/${d.server.id}/checkout`, { token: d.server.token });
      if (c.url) { location.href = c.url; return; }
      if (c.demo) { const r = await api(`/${d.server.id}/demo-pay`, { token: d.server.token }); setD(x => ({ ...x, signin: r.signin, invites: r.demo?.invites || null, options: r.options || x.options, step: afterPay(r.options || x.options) })); }
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  // Back from Stripe (/start?d=…&paid=1 or &cancelled=1): payment is confirmed by the server, from Stripe, which then
  // attaches the set-up to the account.
  const back = query(hash);
  useEffect(() => {
    const id = back.get('d');
    if (!id || !d.server || d.server.id !== id) return;
    if (back.get('connect')) return; // back from Stripe's account pages: handled below
    if (back.get('cancelled')) { setD(x => ({ ...x, step: 6 })); setNote('Payment was cancelled. Nothing was charged; you can try again.'); return; }
    if (!back.get('paid')) return;
    let stop = false, tries = 0;
    setD(x => ({ ...x, step: 6 })); setNote('Confirming your payment with Stripe…');
    const check = async () => {
      if (stop) return;
      try {
        const r = await api(`/${id}/status`, { token: d.server.token });
        if (r.status === 'claimed') { setNote(''); setD(x => ({ ...x, signin: r.signin, options: r.options || x.options, step: afterPay(r.options || x.options) })); return; }
      } catch (x) { setErr(x.message); return; }
      if (++tries < 20) setTimeout(check, 2000); else setNote('Stripe hasn\u2019t confirmed the payment yet. Refresh this page in a minute; you won\u2019t be charged twice.');
    };
    check();
    return () => { stop = true; };
  }, [hash]);
  /* ---------- rent payments: the landlord's Stripe account for rent (only where the server runs rent collection) ---------- */

  const rentOn = !!d.options?.rentPayments;
  const [pm, setPm] = useState(null); // the server's view: state, last4, methods (never more of the bank account)
  // The demo's bank form stays in memory only, never in the browser's session storage.
  const [bank, setBank] = useState(null);
  const methods = d.methods || pm?.methods || { bank: true, card: true, bacs: false };
  const setMethod = (k, v) => setD(x => ({ ...x, methods: { ...methods, [k]: v } }));
  const checkMethods = () => (methods.bank || methods.card || methods.bacs ? '' : 'Keep at least one payment method on.');
  const payApi = (path, body) => api(`/${d.server.id}/payments${path}`, { token: d.server.token, ...body });
  const saveMethods = () => (PREVIEW ? null : payApi('/methods', methods));
  // On the step: the current state from the server (or, back from Stripe, read back from Stripe).
  useEffect(() => {
    if (d.step !== RENT || PREVIEW || !d.server) return;
    const id = back.get('d'), c = back.get('connect');
    const from = id === d.server.id && c ? c : '';
    (async () => {
      try {
        const r = await payApi('', { refresh: !!from });
        setPm(r);
        if (from === 'refresh' && !r.connected) setNote('The Stripe link expired. Choose Continue to Stripe to carry on.');
        if (from) try { history.replaceState(null, '', location.pathname); } catch { /* */ }
      } catch (x) { if (x.status === 404) setD(y => ({ ...y, step: DONE })); else setErr(x.message); }
    })();
  }, [d.step, hash]);
  // Back from Stripe's account pages (/start?d=…&connect=return|refresh): straight to this step.
  useEffect(() => { const id = back.get('d'); if (id && d.server?.id === id && back.get('connect') && d.step !== RENT) setD(x => ({ ...x, step: RENT })); }, [hash]);
  const connectStripe = async () => {
    if (busy) return;
    const e = checkMethods(); if (e) return setErr(e);
    setErr('');
    if (PREVIEW || pm?.demo) { setBank({ holder: '', sortCode: '', account: '' }); return; }
    setBusy(true);
    try {
      if (!pm) { const cur = await payApi(''); setPm(cur); if (cur.demo) { setBank({ holder: '', sortCode: '', account: '' }); setBusy(false); return; } }
      await saveMethods();
      const r = await payApi('/connect');
      if (r.url) { location.href = r.url; return; }
      setPm(r);
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  // Demo and preview: Stripe's page simulated. Only the last digits are kept.
  const demoConnect = async e => {
    e.preventDefault(); if (busy) return; setErr('');
    const holder = bank.holder.trim(), sort = bank.sortCode.replace(/[-\s]/g, ''), acc = bank.account.replace(/\s/g, '');
    if (!holder) return setErr('Enter the name on the account.');
    if (!/^\d{6}$/.test(sort)) return setErr('Enter the 6-digit sort code.');
    if (!/^\d{8}$/.test(acc)) return setErr('Enter the 8-digit account number.');
    if (PREVIEW) { setPm({ state: 'connected', connected: true, last4: acc.slice(-4), demo: true, methods }); setBank(null); return; }
    setBusy(true);
    try { await saveMethods(); setPm(await payApi('/demo-connect', { holder, sortCode: sort, account: acc })); setBank(null); }
    catch (x) { setErr(x.message); }
    setBusy(false);
  };
  const rentDone = async () => {
    if (busy) return;
    const e = checkMethods(); if (e) return setErr(e);
    setBusy(true); setErr('');
    try { if (!PREVIEW) await saveMethods(); setD(x => ({ ...x, rent: 'connected', step: DONE })); }
    catch (x) { setErr(x.message); }
    setBusy(false);
  };
  const rentLater = async () => {
    if (busy) return;
    setBusy(true); setErr('');
    try { if (!PREVIEW) await payApi('/skip'); } catch { /* never blocks finishing */ }
    setBank(null); setD(x => ({ ...x, rent: 'later', step: DONE })); setBusy(false);
  };

  const restart = () => { try { sessionStorage.removeItem(KEY); } catch { /* */ } setD(fresh(d.plan)); setPw({ password: '', confirm: '' }); setErr(''); setNote(''); };
  const signinHref = PREVIEW ? appLink('signin') : (d.signin || appLink('signin'));
  const phase1 = d.step < FIRST_PHASE2;

  return (
    <div className="ob" ref={top}>
      <div className="ob-toasts" role="status" aria-live="polite">{note && <Toast color={/cancelled|hasn\u2019t/.test(note) ? 'warning' : 'success'} text={note} showTitle={false} showClose onClose={() => setNote('')} />}</div>
      <header className="ob-head">
        <p className="ob-kicker">Getting started · {phase1 ? 'Your details' : `${plan.name} plan`}</p>
        <h1>{phase1 ? 'Create your landlord account' : 'Set up your rent accounts'}</h1>
        <p className="rs-muted">{phase1 ? 'First your details and your email. Then add your properties and tenancies, and choose how to pay.' : d.step === RENT ? 'Your account and tenancies are ready. Last step: how your tenants pay you rent.' : 'Add your properties and tenancies. You only pay once you\u2019ve seen the total for your tenancies.'}</p>
        {PREVIEW && <p className="ob-preview"><Icon name="Info" size="sm" aria-hidden="true" /> Website preview: nothing is charged, no account is created and nothing you type leaves this page.</p>}
      </header>
      {d.step < DONE && <Progress step={d.step} trial={trial} rentOn={rentOn} />}
      <section className="ob-card" aria-labelledby="ob-title">
        {d.step === 0 && <>
          <h2 id="ob-title">Your details</h2>
          {gErr && <div className="rs-err" role="alert">{gErr === 'exists' ? <>{EXISTS_MSG} <a href={appLink('signin')}>Sign in</a></> : GOOGLE_SIGNUP_ERRORS[gErr] || GOOGLE_SIGNUP_ERRORS.failed}</div>}
          <form className="pt-form ob-details" onSubmit={submitDetails} noValidate>
            <div className="ob-pair">
              <Input label="First name" autoComplete="given-name" required maxLength={NAME_MAX} value={d.me.firstName || ''} onChange={e => setMe('firstName', e.target.value)} />
              <Input label="Last name" autoComplete="family-name" required maxLength={NAME_MAX} value={d.me.lastName || ''} onChange={e => setMe('lastName', e.target.value)} />
            </div>
            <Input label="Business name (optional)" autoComplete="organization" maxLength={BUSINESS_MAX} value={d.me.business || ''} onChange={e => setMe('business', e.target.value)} />
            <Input label="Email address" type="email" autoComplete="email" required value={d.me.email || ''} onChange={e => setMe('email', e.target.value)} />
            <Input label="Phone number (optional)" type="tel" autoComplete="tel" inputMode="tel" maxLength={PHONE_MAX} value={d.me.phone || ''} onChange={e => setMe('phone', e.target.value)} />
            <p className="ob-hint">For contacting you about your account. Never for marketing.</p>
            <Input label="Create a password" required type="password" autoComplete="new-password" placeholder="At least 10 characters" value={pw.password} onChange={e => setPw(p => ({ ...p, password: e.target.value }))} />
            {Meter(pw.password)}
            <Input label="Password again" required type="password" autoComplete="new-password" value={pw.confirm} onChange={e => setPw(p => ({ ...p, confirm: e.target.value }))} />
            <div className="ob-reg">
              <Input label={REG_NOTICE.label} maxLength={REG_MAX} disabled={!!d.me.noRegistration} value={d.me.noRegistration ? '' : d.me.registration || ''} onChange={e => setMe('registration', e.target.value)} />
              <p className="ob-hint">{REG_NOTICE.hint}</p>
              <label className="ob-check"><input type="checkbox" checked={!!d.me.noRegistration} onChange={e => setMe('noRegistration', e.target.checked)} /> {REG_NOTICE.notYet}</label>
              {showRegNotice(d.me) && RegNotice()}
            </div>
            {/* The tick box covers Continue (manual sign-up) and enables it (Founder, 29 Dec 2026). */}
            <label className="ob-check ob-terms"><input type="checkbox" checked={!!d.me.terms} onChange={e => { setErr(''); setD(x => ({ ...x, me: { ...x.me, terms: e.target.checked, adult: e.target.checked, privacy: e.target.checked } })); }} /> <span>I'm 18 or over, I accept the <a href={HOME() + '#terms'} target="_blank" rel="noopener">terms</a> and I have read the <a href={HOME() + '#privacy'} target="_blank" rel="noopener">privacy notice</a>.</span></label>
            {Msg()}
            <Button className="ob-primary" type="submit" disabled={busy || !d.me.terms}>{busy ? 'Please wait…' : 'Continue'}</Button>
          </form>
          {/* Sign up with Google sits below Continue and needs the terms box above (Founder, 29 Dec 2026). No form
              field is needed: the account is created from Google and the rest is added in Settings. */}
          <p className="ob-or" aria-hidden="true">or</p>
          <button type="button" className="ob-google" onClick={googleStart} disabled={busy} aria-describedby="ob-gaccept ob-gnote"><GoogleG /><span>Sign up with Google</span></button>
          <p className="ob-google-accept" id="ob-gaccept">By choosing Sign up with Google, you confirm you&rsquo;re 18 or over, accept the <a href={HOME() + '#terms'} target="_blank" rel="noopener">terms</a> and have read the <a href={PRIVACY_URL} target="_blank" rel="noopener">privacy notice</a>.</p>
          <p className="ob-google-note" id="ob-gnote">{GOOGLE_SIGNUP_NOTE} <a href={PRIVACY_URL} target="_blank" rel="noopener">Privacy notice</a>{PREVIEW ? ' Preview: a fictional Google account (FICTIONAL) creates the account; nothing is sent to Google.' : ''}</p>
        </>}

        {d.step === 1 && <>
          <h2 id="ob-title">Verify your email</h2>
          <p>We've sent a 6-digit code to <b>{d.email}</b>. Enter it below to verify your email address and create your account. The code expires in 15 minutes.</p>
          {PREVIEW && <p className="ob-preview"><Icon name="Info" size="sm" aria-hidden="true" /> Preview: no email is sent. Use the code {PREVIEW_CODE}.</p>}
          <form className="pt-form ob-code" onSubmit={verify} noValidate>
            <Input label="Verification code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={d.code || ''} onChange={e => setD(x => ({ ...x, code: e.target.value.replace(/\D/g, '').slice(0, 6) }))} />
            {Msg()}
            <Button className="ob-primary" type="submit" disabled={busy}>{busy ? 'Checking…' : 'Verify email'}</Button>
          </form>
          <p className="rs-muted">Didn't get it? Check your spam folder, or <button type="button" className="ob-link" onClick={resend} disabled={busy}>send a new code</button>. Wrong email? <button type="button" className="ob-link" onClick={restart}>Start again</button>.</p>
        </>}

        {d.step === 2 && <>
          <h2 id="ob-title">Choose your plan</h2>
          <div className="ob-plans">{Object.entries(PLANS).map(([k, p]) => (
            <label key={k} className={'ob-plan' + (d.plan === k ? ' on' : '')}>
              <input type="radio" name="plan" checked={d.plan === k} onChange={() => setD(x => ({ ...x, plan: k }))} />
              <b>{p.name}</b><span className="ob-price">{k === 'trial' ? <>£0<small> for {TRIAL_DAYS} days</small></> : <>{gbp(p.price)}<small> per tenancy a month</small></>}</span><span className="rs-muted">{p.note}</span>
            </label>))}</div>
          {Msg()}{Nav({ onNext: next(), nextLabel: "Add your first property", back: false })}
        </>}

        {d.step === 3 && <>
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

        {d.step === 4 && <>
          <h2 id="ob-title">Your tenancies</h2>
          <p className="rs-muted">One row per tenancy. When your set-up is complete we email each tenant their invitation, so their email is needed. RentWatch is free for tenants.</p>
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
                    <Input label="Tenant email" type="email" required value={t.email} onChange={e => setTen(t.id, 'email', e.target.value)} />
                    <Input label="Monthly rent (£)" inputMode="decimal" value={t.rent} onChange={e => setTen(t.id, 'rent', e.target.value)} onBlur={() => { const n = rentNum(t.rent); if (n > 0 && String(n) !== String(t.rent)) setTen(t.id, 'rent', String(n)); }} />
                    <Input label="Tenancy start date" type="date" value={t.start} onChange={e => setTen(t.id, 'start', e.target.value)} />
                    <Input label="Rent due day (1–28)" inputMode="numeric" value={t.dueDay} onChange={e => setTen(t.id, 'dueDay', e.target.value)} />
                    {verifyOn && <Input label="Deposit (£)" inputMode="decimal" value={t.deposit ?? ''} placeholder={capFor(t.rent) ? String(capFor(t.rent) / 100) : ''} onChange={e => setTen(t.id, 'deposit', e.target.value)} />}
                    {verifyOn && <p className="ob-hint ob-full">{capFor(t.rent) ? `At most ${pounds2(capFor(t.rent))} (${capWeeks(t.rent)} weeks\u2019 rent). Leave it empty to ask for that amount.` : 'At most 5 weeks\u2019 rent (6 if the rent is £50,000 a year or more).'} Your tenant pays it into an approved deposit protection scheme, never to RentWatch.</p>}
                    {verifyOn && <div className="ob-full ob-verify">
                      <label className="ob-check"><input type="checkbox" checked={t.verify !== false} onChange={e => setTen(t.id, 'verify', e.target.checked)} /> <span><b>Verify this tenant before letting</b><br /><small>Your tenant completes their checks, pays the deposit and signs the agreement before the tenancy starts. Untick it for a tenant already living there.</small></span></label>
                      {t.verify !== false && <label className="ob-check"><input type="checkbox" checked={!!t.guarantor} onChange={e => setTen(t.id, 'guarantor', e.target.checked)} /> <span>Ask for a guarantor</span></label>}
                    </div>}
                    <button type="button" className="ob-link" onClick={() => setD(x => ({ ...x, tenancies: x.tenancies.filter(q => q.id !== t.id) }))}>Remove</button>
                  </fieldset>))}
                <Button type="button" className="ob-add" variant="tertiary" size="sm" icon="Plus" iconPosition="left" disabled={trialFull} title={trialFull ? TRIAL_FULL : undefined} onClick={() => setD(x => ({ ...x, tenancies: [...x.tenancies, blankTenancy(p.id)] }))}>Add a tenancy here</Button>
              </div>);
          })}
          {Upload()}
          <p className="ob-total">{count} tenanc{count === 1 ? 'y' : 'ies'} so far · {trial ? `free for ${TRIAL_DAYS} days (up to ${TRIAL_LIMIT})` : `${gbp(monthly)} a month on ${plan.name}`}</p>
          {trialFull && <p className="ob-note">That's the {TRIAL_LIMIT}-tenancy limit for the free trial. <button type="button" className="ob-link" onClick={() => go(2)}>Choose Basic or Premium</button> to add more.</p>}
          {Msg()}{Nav({ onNext: next(checkTens), nextLabel: "Review" })}
        </>}

        {d.step === 5 && <>
          <h2 id="ob-title">Review</h2>
          <table className="ob-table"><thead><tr><th>Property</th><th>Tenant</th><th>Rent</th><th>Start</th><th>Due</th>{verifyOn && <th>Before letting</th>}</tr></thead><tbody>
            {d.tenancies.map(t => { const p = d.properties.find(q => q.id === t.propertyId); const v = verifying(t, verifyOn); const dep = String(t.deposit ?? '').trim() === '' ? capFor(t.rent) : Math.round(rentNum(t.deposit) * 100); return <tr key={t.id}><td>{t.unit ? `${t.unit}, ` : ''}{p?.address}<div className="rs-muted">{p?.postcode}</div></td><td>{t.name}<div className="rs-muted">{t.email}</div></td><td>{gbp(Math.round(rentNum(t.rent) * 100))}</td><td>{t.start || '—'}</td><td>Day {t.dueDay}</td>{verifyOn && <td>{v ? <>Checks, deposit {pounds2(dep)}{t.guarantor ? ', guarantor' : ''}, agreement</> : 'No checks (already living there)'}</td>}</tr>; })}
          </tbody></table>
          {anyVerify && <div className="ob-reg">
            <Input label="Your address for service (England or Wales)" autoComplete="street-address" maxLength={300} value={d.serviceAddress || ''} onChange={e => setD(x => ({ ...x, serviceAddress: e.target.value }))} />
            <p className="ob-hint">Where your tenants can send you notices, including court papers. It appears in the tenancy agreement your tenant signs (section 48 of the Landlord and Tenant Act 1987). It can be a business or agent’s address in England or Wales. You can change it in Settings.</p>
          </div>}
          {anyVerify && <label className="ob-check ob-terms"><input type="checkbox" checked={!!d.scope} onChange={e => setD(x => ({ ...x, scope: e.target.checked }))} /> <span>Each tenancy I&rsquo;m verifying is in England, an assured periodic tenancy with one named adult tenant and rent paid monthly, and I&rsquo;m the landlord or authorised to act for them.</span></label>}
          <p className="rs-muted">When you finish, we email each tenant their invitation code and a link to join.</p>
          <div className="ob-sum">
            <div><span>Properties</span><b>{d.properties.length}</b></div>
            <div><span>Tenancies</span><b>{count}</b></div>
            {trial ? <div><span>Free trial</span><b>£0 for {TRIAL_DAYS} days</b></div> : <div><span>{plan.name}: {gbp(plan.price)} × {count}</span><b>{gbp(monthly)} a month</b></div>}
          </div>
          <p className="rs-muted">{trial ? `No card needed. After ${TRIAL_DAYS} days, choose Basic or Premium in Settings to keep going and add more tenancies.` : 'You can add or remove tenancies later; your bill follows the number of active tenancies. Cancel any time.'}</p>
          {Msg()}{Nav({ onNext: () => { const e = checkReview(); if (e) return setErr(e); return trial ? startTrial() : go(6); }, nextLabel: trial ? (busy ? 'Saving…' : 'Start my free trial') : `Continue to payment · ${gbp(monthly)} a month` })}
        </>}

        {d.step === 6 && <>
          <h2 id="ob-title">Payment</h2>
          <div className="ob-sum"><div><span>{plan.name} · {count} tenanc{count === 1 ? 'y' : 'ies'}</span><b>{gbp(monthly)} a month</b></div></div>
          {PREVIEW ? <>
            <p>Payment is taken by our secure payment provider, Stripe, on the next page. We never see or store your card details.</p>
            <p className="ob-preview"><Icon name="Info" size="sm" aria-hidden="true" /> In this preview there is no checkout: confirming below simulates a successful payment. Nothing is charged.</p>
            {Msg()}{Nav({ onNext: () => go(afterPay(d.options)), nextLabel: "Confirm payment (preview)" })}
          </> : <>
            <p>You pay on Stripe's secure checkout page; your card details never reach RentWatch. The receipt goes to {d.email || 'your account email'}.</p>
            <p className="ob-preview"><Icon name="Info" size="sm" aria-hidden="true" /> Pilot: payments run in Stripe's test mode, so no real money is taken. Use the test card 4242 4242 4242 4242 with any future date and any 3 digits.</p>
            {Msg()}{Nav({ onNext: pay, nextLabel: busy ? 'Opening secure checkout…' : `Pay ${gbp(monthly)} a month with Stripe` })}
          </>}
        </>}

        {d.step === RENT && <>
          <h2 id="ob-title">Rent payments</h2>
          <p className="ob-lead">Your tenants pay their rent in RentWatch, and the money goes straight to your own account through Stripe, our regulated payment provider.<br />You enter your identity and bank details on Stripe&rsquo;s secure pages, never in RentWatch.</p>
          {pm?.connected ? <div className="ob-paystate ok" role="status"><Icon name="CircleCheck" size="md" aria-hidden="true" /><div><b>Connected</b><span>Tenants can pay their rent in RentWatch.{pm.last4 ? ` Paid out to the account ending ${pm.last4}.` : ''}{pm.live && !pm.payoutsEnabled ? ' Stripe needs a few more details before it can pay out to your bank.' : ''}{pm.demo || PREVIEW ? ' (Demo: nothing real was connected.)' : ''}</span></div></div>
            : pm?.state === 'more' || pm?.state === 'pending' ? <div className="ob-paystate wait" role="status"><Icon name="Clock" size="md" aria-hidden="true" /><div><b>{pm.state === 'more' ? 'Stripe needs more information' : 'Not finished on Stripe yet'}</b><span>{pm.requirements ? `Stripe still needs ${pm.requirements} detail${pm.requirements > 1 ? 's' : ''} from you. ` : ''}Tenants can pay in RentWatch once Stripe has switched on payments for your account.</span></div></div> : null}
          {pm?.live && !pm.connected && <p className="ob-preview"><Icon name="Info" size="sm" aria-hidden="true" /> Pilot: Stripe runs in test mode, so no real money moves. On Stripe&rsquo;s pages use its test details, never your real bank account.</p>}
          {!pm?.connected && !bank && <fieldset className="ob-methods">
            <legend>How tenants can pay you</legend>
            <label className="ob-check"><input type="checkbox" checked={!!methods.bank} onChange={e => setMethod('bank', e.target.checked)} /> <span>Pay by bank: tenants approve the payment in their banking app. Arrives fastest, lowest fee.</span></label>
            <label className="ob-check"><input type="checkbox" checked={!!methods.card} onChange={e => setMethod('card', e.target.checked)} /> <span>Debit or credit card, including Apple Pay and Google Pay</span></label>
            <label className="ob-check"><input type="checkbox" checked={!!methods.bacs} onChange={e => setMethod('bacs', e.target.checked)} /> <span>Direct Debit (Bacs): tenants set up a mandate once. Takes about 3 working days to confirm.</span></label>
            <p className="ob-hint">Stripe&rsquo;s fees are yours, never the tenant&rsquo;s. Change these, and your payout schedule, any time in Settings, Rent payments.</p>
          </fieldset>}
          {bank && <form className="pt-form ob-bank" onSubmit={demoConnect} noValidate>
            <p className="ob-preview"><Icon name="Info" size="sm" aria-hidden="true" /> {PREVIEW ? 'Preview' : 'Demo'}: in the live service you do this on Stripe&rsquo;s secure pages, and RentWatch only keeps the last four digits. Use made-up numbers here.</p>
            <Input label="Name on the account" autoComplete="off" maxLength={120} value={bank.holder} onChange={e => setBank(b => ({ ...b, holder: e.target.value }))} />
            <div className="ob-pair">
              <Input label="Sort code" inputMode="numeric" autoComplete="off" placeholder="00-00-00" maxLength={8} value={bank.sortCode} onChange={e => setBank(b => ({ ...b, sortCode: e.target.value }))} />
              <Input label="Account number" inputMode="numeric" autoComplete="off" maxLength={8} value={bank.account} onChange={e => setBank(b => ({ ...b, account: e.target.value }))} />
            </div>
            {Msg()}
            <div className="ob-nav"><Button variant="tertiary" type="button" onClick={() => { setBank(null); setErr(''); }}>Cancel</Button><Button className="ob-primary" type="submit" disabled={busy}>{busy ? 'Connecting…' : 'Connect account'}</Button></div>
          </form>}
          {!bank && <>
            {Msg()}
            <div className="ob-nav">
              {pm?.connected ? <span /> : <Button variant="tertiary" onClick={rentLater} disabled={busy}>Set up later</Button>}
              {pm?.connected ? <Button className="ob-primary" onClick={rentDone} disabled={busy}>Continue</Button>
                : <Button className="ob-primary" {...(pm?.live ? { icon: 'ExternalLink', iconPosition: 'right' } : {})} onClick={connectStripe} disabled={busy}>{busy ? 'Opening Stripe…' : pm?.state === 'more' || pm?.state === 'pending' ? 'Continue to Stripe again' : 'Set up with Stripe'}</Button>}
            </div>
            {!pm?.connected && <p className="ob-hint ob-center">Set up later and your account is ready as it is: tenants can&rsquo;t pay in RentWatch until you connect Stripe in Settings, Rent payments.</p>}
          </>}
        </>}

        {d.step === DONE && <div className="ob-done" role="status">
          <Icon name="CircleCheck" size="lg" aria-hidden="true" />
          <h2 id="ob-title">You're all set{d.name ? `, ${d.name}` : ''}</h2>
          <p>{trial ? `Your ${TRIAL_DAYS}-day free trial has started` : `Your ${plan.name} plan is active`} and your account has {d.properties.length} propert{d.properties.length === 1 ? 'y' : 'ies'} and {count} tenanc{count === 1 ? 'y' : 'ies'}.</p>
          <p>We&rsquo;ve emailed {count === 1 ? 'your tenant their invitation' : 'each tenant their invitation'}, with a code and a link to join.{anyVerify ? ' Tenants you are verifying complete their checks, pay the deposit and sign the agreement; we email you when their report is ready.' : ''}</p>
          {d.rent === 'connected' && <p>Rent payments are set up: your tenants can pay their rent in RentWatch.</p>}
          {d.rent === 'later' && <p>Rent payments aren&rsquo;t set up yet. Connect Stripe any time in Settings, Rent payments.</p>}
          <p className="rs-muted">Now sign in to RentWatch. At your first sign-in you&rsquo;ll set up an authenticator app.{d.tenancies.some(t => !verifying(t, verifyOn)) ? ' Then finish the set-up of any tenancy you aren\u2019t verifying.' : ''}</p>
          {d.invites?.length > 0 && <div className="ob-preview" role="note"><b>Demo server: no email is sent.</b> Invitation codes: {d.invites.map(i => `${i.name} ${i.code} (postcode ${i.postcode})`).join('; ')}.</div>}
          {PREVIEW && <p className="ob-preview">Preview only: no account was created, nothing was charged and no invitation was sent.</p>}
          <div className="ob-nav">{PREVIEW ? <Button variant="tertiary" onClick={restart}>Start again</Button> : <span />}<a className="iv-btn" href={signinHref} onClick={() => { try { sessionStorage.removeItem(KEY); } catch { /* */ } }}>Sign in to RentWatch</a></div>
        </div>}
      </section>
      {d.step >= FIRST_PHASE2 && d.step < RENT && !PREVIEW && <p className="ob-later rs-muted">Your account is ready. If you leave now, sign in to RentWatch any time and add your properties and tenancies there.</p>}
    </div>
  );
}

function Meter(value) {
  const { score, tip, tone } = pwStrength(value);
  if (!value) return null;
  return (
    <div className={'pw-meter ' + tone}>
      <div className="pw-bars" aria-hidden="true">{PW_TIPS.map((_, i) => <span key={i} className={i < score ? 'on' : ''} />)}</div>
      <p className="pw-tip" aria-live="polite">{tone === 'weak' ? 'Too short. ' : tone === 'fair' ? 'Fair. ' : ''}{tip}</p>
    </div>
  );
}
const GoogleG = () => (
  <svg className="ob-google-g" width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
  </svg>
);
