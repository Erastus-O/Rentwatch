// Sign in, sign up, recovery and tenant invitation screens: one short, centred form at a time, with the
// way to the other screens in the top bar and under the form.
import { useState } from 'react';
import { pwStrength, PW_TIPS } from './password.js';
import { Icon } from '@nokgridcore/ui/icon';
import { Logo } from './brand/logo.jsx';
import { siteOrigin } from './hosts.js';
import { gbp, PRICE, PREMIUM_PRICE, TRIAL_DAYS, TRIAL_LIMIT } from '../src/shared/domain.js';
import { api, BROWSER_DEMO } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Fields, useValues, trim } from './ui.jsx';

// New landlord accounts are created through the website's onboarding (properties, tenancies, payment or free trial,
// account, email code). The in-app form stays for the demo only.
export const onboardingUrl = (plan = 'trial') => `${siteOrigin()}/start?plan=${plan}`;
const GROUP = { mfa: 'signin', recover: 'signin', 'recover-sent': 'signin', reset: 'signin', verify: 'signup', 'invite-confirm': 'invite' };

// Working data for the access flow lives in memory only, never in storage.
const A_ = {};

// The published terms and privacy notice on the website (version 0.3, 30 December 2026). They open in a new tab so the
// form keeps what has been typed.
const LEGAL = () => `${siteOrigin()}/`;
const LegalLink = ({ to, children }) => <a href={LEGAL() + '#' + to} target="_blank" rel="noopener noreferrer">{children}</a>;

// Links in RentWatch emails: /app#verify=TOKEN confirms the email address; /app#reset=TOKEN opens the new-password form.
// The token is taken out of the address bar straight away.
export async function takeEmailLink(v) {
  const g = await takeGoogleReturn(v);
  if (g) return g;
  const m = v.match(/^(verify|reset)=([A-Za-z0-9_-]{16,})$/);
  if (!m) return null;
  history.replaceState(null, '', location.pathname);
  if (m[1] === 'reset') { A_.resetToken = m[2]; return { access: 'reset' }; }
  try { await api('POST', '/api/auth/verify', { token: m[2] }); return { access: 'signin', message: 'Email verified. Sign in to continue.' }; }
  catch (e) { return { access: 'signin', message: e.message }; }
}

// Back from Google (src/server/google.js): /app#google=HANDLE finishes the sign-in (a single-use, two-minute handle that
// only works with this browser's login cookie); /app#google-error=CODE says why it didn't work.
const GOOGLE_MESSAGES = {
  unknown: 'There is no RentWatch account for that Google email. Landlords create an account with Start free trial; tenants join with the invitation from their landlord.',
  unverified: 'Google has not verified that email address. Sign in with your email and password instead.',
  unconfirmed: 'Verify your RentWatch email address first, then you can sign in using Google. Sign in with your email and password for now.',
  mismatch: 'That Google account is not the one linked to this RentWatch account. Sign in with your email and password.',
  expired: 'That Google sign-in expired or was already used. Try again.',
  cancelled: 'Google sign-in was cancelled.',
  limited: 'Too many attempts. Try again in a minute.',
  failed: 'Google sign-in did not work. Try again, or sign in with your email and password.',
};
async function takeGoogleReturn(v) {
  const err = (v.match(/^google-error=([a-z]+)$/) || [])[1];
  if (err) { history.replaceState(null, '', location.pathname); return { access: 'signin', message: GOOGLE_MESSAGES[err] || GOOGLE_MESSAGES.failed }; }
  const handle = (v.match(/^google=([A-Za-z0-9_-]{16,})$/) || [])[1];
  if (!handle) return null;
  history.replaceState(null, '', location.pathname);
  try {
    const r = await api('POST', '/api/auth/google/finish', { handle });
    if (r.mfa) { A_.pending = r.pending; A_.mfaCode = r.demo?.code || null; A_.method = r.method || 'email'; A_.enrol = r.enrol || null; return { access: 'mfa' }; }
    return { access: 'signin' }; // tenants are signed in; the app loads their account
  } catch (e) { return { access: 'signin', message: e.message }; }
}

// Password strength (web/password.js, shared with the website's set-up page).
export { pwStrength };
function Meter({ value }) {
  const { score, tip, tone } = pwStrength(value);
  if (!value) return null;
  return (
    <div className={'pw-meter ' + tone}>
      <div className="pw-bars" aria-hidden="true">{PW_TIPS.map((_, i) => <span key={i} className={i < score ? 'on' : ''} />)}</div>
      <p className="pw-tip" aria-live="polite">{tone === 'weak' ? 'Too short. ' : tone === 'fair' ? 'Fair. ' : ''}{tip}</p>
    </div>
  );
}

function Form({ title, intro, fields, submitLabel, onSubmit, children, after, terms, beforeSubmit }) {
  const [v, set] = useValues(fields);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [tried, setTried] = useState(false);
  // A form with a "confirm" field checks it against "password": live once the second entry is as long
  // as the first, and always after a submit attempt.
  const hasConfirm = fields.some(f => f.name === 'confirm');
  const mismatch = hasConfirm && v.confirm !== v.password && (tried || (v.confirm && v.confirm.length >= v.password.length));
  const shown = (hasConfirm ? fields.map(f => f.name !== 'confirm' ? f
    : { ...f, error: mismatch ? (v.confirm ? 'The passwords do not match.' : 'Enter the password again.') : '', help: v.confirm && v.confirm === v.password ? 'Passwords match.' : '' }) : fields)
    .flatMap(f => (f.meter ? [f, { node: <Meter value={v[f.name]} /> }] : [f]));
  const submit = async e => {
    e.preventDefault(); setTried(true); setErr('');
    if (hasConfirm && v.password.length < 10) { setErr('Use at least 10 characters for your password.'); return; }
    if (hasConfirm && v.confirm !== v.password) { setErr('The passwords do not match. Enter the same password in both boxes.'); return; }
    setBusy(true);
    try { await onSubmit(trim(v), v); } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <form onSubmit={submit} noValidate className="access-form">
      <h1>{title}</h1>
      {intro}
      <Fields fields={shown} values={v} set={name => x => { setErr(''); set(name)(x); }} />
      {beforeSubmit}
      <p className="err" role="alert">{err}</p>
      {terms && <p className="auth-terms">{terms}</p>}
      <Btn kind="primary" size="md" type="submit" disabled={busy} className="auth-submit">{busy ? 'Please wait…' : submitLabel}</Btn>
      {children && <div className="auth-links">{children}</div>}
      {after}
    </form>
  );
}

// First sign-in: scan the QR code with an authenticator app (or type the key), then enter the code it shows.
export function EnrolAuthenticator({ enrol }) {
  if (!enrol) return <p>Sign in again to set up your authenticator app.</p>;
  return (
    <div className="enrol">
      <p>Landlord accounts use two-step sign-in. Scan this code with an authenticator app such as Google Authenticator, Microsoft Authenticator or 1Password, then enter the 6-digit code it shows.</p>
      <div className="enrol-qr" role="img" aria-label="QR code for your authenticator app" dangerouslySetInnerHTML={{ __html: enrol.qr }} />
      <p className="enrol-key">Can't scan it? Add an account in the app and type this key: <code>{enrol.secret}</code></p>
      <p className="enrol-note">Keep the app on your phone. If you lose it, contact RentWatch support to reset two-step sign-in.</p>
    </div>
  );
}

// Google's standard "G" mark for sign-in buttons (Google sign-in branding guidelines), inline so nothing loads from Google.
const GoogleG = () => (
  <svg className="auth-google-g" width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
  </svg>
);

// "This invitation isn't for me": asks first (Founder, 30 Dec 2026), because cancelling can't be undone and a landlord
// testing the link could cancel the real tenant's invitation. Shown on Is this you? and Your details.
function RejectInvite({ label = "This invitation isn't for me" }) {
  const { openDialog, toast, setUI } = useApp();
  return <Btn kind="tertiary" onClick={() => openDialog({
    title: 'Cancel this invitation?', ok: 'Yes, cancel the invitation', cancel: 'No, go back', danger: true, k: 'reject-invite', fields: [],
    intro: <p>Only do this if the invitation isn't meant for you. The code stops working straight away and the landlord is told, so they can check the details and send a new one. If you're the tenant, go back and create your account instead.</p>,
    submit: async () => {
      try { await api('POST', '/api/invites/reject', { code: A_.code, postcode: A_.postcode }); A_.invite = null; setUI({ access: 'invite' }); toast('Thanks. The invitation is cancelled and the landlord has been told.'); } catch (e) { toast(e.message); }
    },
  })}>{label}</Btn>;
}

export function Access() {
  const { ui, setUI, refresh, toast, demo, openDialog, lettings, lettingsMode, google } = useApp();
  // Lettings: a renter account to apply for homes. In the demo ('full') the same account later holds the rent account;
  // where released ('applications') it is for viewings and applications only.
  const tm = lettingsMode !== 'applications';
  const renterSignup = () => openDialog({
    title: tm ? 'Create a renter account (test mode)' : 'Create a renter account', ok: 'Create account',
    intro: <Note>{tm ? 'For applying to homes advertised on RentWatch. Test mode: fictional details only. No fees are ever charged to apply.' : 'For applying to homes advertised on RentWatch. No fees are ever charged to apply, and RentWatch never takes a payment from you for a home.'}</Note>,
    fields: [{ name: 'name', label: 'Your name', required: true }, { name: 'email', label: 'Email', type: 'email', required: true }, { name: 'password', label: 'Password (at least 10 characters)', type: 'password', required: true }, { name: 'terms', label: 'I accept the terms and have read the privacy notice', type: 'checkbox' }],
    submit: async (v, raw) => {
      try {
        const r = await api('POST', '/api/lettings/signup', { name: v.name, email: v.email, password: raw.password, terms: !!v.terms, privacy: !!v.terms });
        if (r.demo?.verifyToken) await api('POST', '/api/auth/verify', { token: r.demo.verifyToken });
        await api('POST', '/api/auth/signin', { email: v.email, password: raw.password });
        setUI({ view: 'applications', preview: false }); await refresh(); toast(r.demo ? 'Account created and email verified (demo)' : 'Account created. Check your email to verify it.');
      } catch (e) { return e.message; }
    },
  });
  const a = ui.access || 'signin';
  const to = access => setUI({ access });
  const group = GROUP[a] || a;
  let form;

  // Landlords sign in on 'signin'; tenants on 'tenant' (the tenancy-account strip). Same account check on the server.
  if (a === 'signin' || a === 'tenant') form = (
    <Form key={a} title={a === 'tenant' ? 'Sign in to your tenancy account' : 'Welcome back'} submitLabel="Sign in"
      intro={<p className="auth-sub">{a === 'tenant' ? 'For tenants invited by their landlord' : 'Sign in to your RentWatch account'}</p>}
      beforeSubmit={<Btn kind="link" size="xs" className="auth-forgot" onClick={() => to('recover')}>Forgot password?</Btn>}
      fields={[{ name: 'email', label: 'Email', type: 'email', required: true, attrs: { autoComplete: 'username', placeholder: 'you@example.com' } }, { name: 'password', label: 'Password', type: 'password', required: true, attrs: { autoComplete: 'current-password' } }]}
      onSubmit={async (v, raw) => {
        const r = await api('POST', '/api/auth/signin', { email: v.email, password: raw.password });
        if (r.mfa) { A_.pending = r.pending; A_.mfaCode = r.demo?.code || null; A_.method = r.method || 'email'; A_.enrol = r.enrol || null; to('mfa'); return; }
        setUI({ view: 'dashboard', preview: false }); await refresh();
      }}>
    </Form>
  );
  if (a === 'mfa') form = (
    <Form key="mfa" title={A_.method === 'enrol' ? 'Set up two-step sign-in' : 'Enter your sign-in code'} submitLabel={A_.method === 'enrol' ? 'Turn on and sign in' : 'Continue'}
      intro={A_.method === 'enrol' ? <EnrolAuthenticator enrol={A_.enrol} />
        : A_.method === 'totp' ? <p>Open your authenticator app and enter the 6-digit code shown for RentWatch.</p>
        : <><p>Landlord accounts use two-step sign-in. We have emailed you a 6-digit code. It expires in 5 minutes.</p>{A_.mfaCode && <Note>Demo code: <b>{A_.mfaCode}</b></Note>}</>}
      fields={[{ name: 'code', label: '6-digit code', required: true, attrs: { inputMode: 'numeric', autoComplete: 'one-time-code' } }]}
      onSubmit={async v => {
        await api('POST', '/api/auth/mfa', { pending: A_.pending, code: v.code });
        A_.pending = A_.mfaCode = A_.enrol = null; setUI({ view: 'dashboard', preview: false }); await refresh();
      }}>
      <Btn kind="secondary" size="md" className="auth-alt" onClick={() => to('signin')}>Back</Btn>
    </Form>
  );
  if (a === 'signup' && !demo) form = (
    <div className="access-form">
      <h1>Create your landlord account</h1>
      <p className="auth-sub">New accounts are set up in a few guided steps: add your properties and tenancies (or upload a spreadsheet), choose the free trial, Basic or Premium, then create your account and verify your email.</p>
      <p className="auth-sub">{TRIAL_DAYS}-day free trial for up to {TRIAL_LIMIT} tenancies. Tenants never pay.</p>
      <a className="auth-cta" href={onboardingUrl('trial')}>Start your free trial</a>
      <p className="auth-sub">Prefer a paid plan straight away? <a href={onboardingUrl('basic')}>Basic</a> or <a href={onboardingUrl('premium')}>Premium</a>.</p>
    </div>
  );
  else if (a === 'signup') form = (
    <Form key="signup" title="Create your landlord account" submitLabel="Create free account"
      intro={<p className="auth-sub">{TRIAL_DAYS}-day free trial for up to {TRIAL_LIMIT} tenancies, then Basic at {gbp(PRICE)} or Premium at {gbp(PREMIUM_PRICE)} per tenancy a month. Tenants never pay.</p>}
      fields={[
        { name: 'email', label: 'Email', type: 'email', required: true, attrs: { autoComplete: 'email', placeholder: 'you@example.com' } },
        { name: 'name', label: 'Full name', required: true, attrs: { autoComplete: 'name', placeholder: 'Sam Patel' } },
        { name: 'password', label: 'Password', type: 'password', required: true, meter: true, attrs: { autoComplete: 'new-password', placeholder: 'At least 10 characters' } },
        { name: 'confirm', label: 'Confirm password', type: 'password', required: true, attrs: { autoComplete: 'new-password' } },
      ]}
      terms={<>By creating an account, you accept the <LegalLink to="terms">RentWatch terms of use</LegalLink> (version 0.3, 30 December 2026) and how RentWatch uses personal information, as set out in the <LegalLink to="privacy">privacy notice</LegalLink>.</>}
      onSubmit={async (v, raw) => {
        // Pressing the button is the acceptance described under it.
        const r = await api('POST', '/api/auth/signup', { name: v.name, email: v.email, password: raw.password, confirm: raw.confirm, terms: true, privacy: true });
        A_.email = r.email; A_.verifyToken = r.demo?.verifyToken || null; A_.emailOff = !!r.emailOff; to('verify');
      }} />
  );
  if (a === 'verify') form = (
    <div className="access-form">
      <h2>{A_.emailOff ? 'Account created' : 'Check your email'}</h2>
      {A_.emailOff
        ? <p>Your account is ready: sign in now and set up two-step sign-in. RentWatch isn't sending email yet, so confirming <b>{A_.email || ''}</b> happens later; until then you can add properties and tenancies but not invite tenants.</p>
        : <p>If this is a new account, we have sent a verification link to <b>{A_.email || ''}</b>. It expires in 24 hours and works once.</p>}
      {A_.verifyToken && <><Note>Demo: no email is really sent. Use the button to open the link.</Note>
        <Row><Btn kind="primary" onClick={async () => {
          try { await api('POST', '/api/auth/verify', { token: A_.verifyToken }); A_.verifyToken = null; to('signin'); toast('Email verified. Sign in to continue.'); } catch (e) { toast(e.message); }
        }}>Open verification link</Btn></Row></>}
      <Row><Btn kind="link" onClick={() => to('signin')}>Go to sign in</Btn></Row>
    </div>
  );
  if (a === 'recover') form = (
    <Form key="recover" title="Reset your password" submitLabel="Send reset link"
      fields={[{ name: 'email', label: 'Email', type: 'email', required: true }]}
      onSubmit={async v => { const r = await api('POST', '/api/auth/recover', { email: v.email }); A_.resetToken = r.demo?.resetToken || null; to('recover-sent'); }}>
      <Btn kind="secondary" size="md" className="auth-alt" onClick={() => to('signin')}>Back</Btn>
    </Form>
  );
  if (a === 'recover-sent') form = (
    <div className="access-form">
      <h2>Check your email</h2>
      <p>If an account exists for that address, we have sent a reset link. It expires in 1 hour.</p>
      {A_.resetToken && <><Note>Demo: open the link here.</Note><Row><Btn kind="primary" onClick={() => to('reset')}>Open reset link</Btn></Row></>}
      <Row><Btn kind="link" onClick={() => to('signin')}>Back</Btn></Row>
    </div>
  );
  if (a === 'reset') form = (
    <Form key="reset" title="Choose a new password" submitLabel="Save password"
      intro={<Note>This signs you out on every device.</Note>}
      fields={[{ name: 'password', label: 'New password', type: 'password', required: true, meter: true, attrs: { autoComplete: 'new-password', placeholder: 'At least 10 characters' } },
        { name: 'confirm', label: 'Confirm new password', type: 'password', required: true, attrs: { autoComplete: 'new-password' } }]}
      onSubmit={async (v, raw) => { await api('POST', '/api/auth/reset', { token: A_.resetToken, password: raw.password, confirm: raw.confirm }); A_.resetToken = null; to('signin'); toast('Password changed. All sessions signed out.'); }} />
  );
  if (a === 'invite') form = (
    <Form key="invite" title="Join your rent account" submitLabel="Check invitation"
      intro={<p className="auth-sub">Enter the code from your landlord's email or text. We check your address before showing any details.</p>}
      fields={[{ name: 'code', label: 'Invitation code', required: true, value: (() => { try { return sessionStorage.getItem('rw_invite_code') || ''; } catch { return ''; } })(), attrs: { autoComplete: 'off', placeholder: 'ABCD-1234' } }, { name: 'postcode', label: 'Postcode of the home you rent', required: true, attrs: { autoComplete: 'postal-code' } }]}
      onSubmit={async v => { const r = await api('POST', '/api/invites/check', { code: v.code, postcode: v.postcode }); Object.assign(A_, { invite: r.invite, code: v.code, postcode: v.postcode }); to('invite-confirm'); }}
      after={demo && <Note>Demo: code MRGN-4567 for Morgan Reid, postcode LS3 1HS. If it has expired, the landlord can reissue it from the tenancy page.</Note>} />
  );
  if (a === 'invite-confirm' && A_.invite?.journey === 'full') {
    // The full tenant journey (landlord set-up tenancies), phase 1 of 3: your details. The email comes from the
    // invitation and can't be changed here; the account is created, then the checks follow.
    const iv = A_.invite;
    form = (
      <Form key="tj" title="Your details" submitLabel="Create my account and continue"
        intro={<><p className="auth-sub">Step 1 of 3: your details. Then your checks, then the deposit and your tenancy agreement.</p>
          <div className="whois"><p><b>{iv.address}, {iv.postcode}</b></p><p>Rent {gbp(iv.rent)} a month. Landlord: {iv.landlord}.</p></div></>}
        fields={[
          { name: 'firstName', label: 'First name', required: true, attrs: { autoComplete: 'given-name', maxLength: 60 } },
          { name: 'lastName', label: 'Last name', required: true, attrs: { autoComplete: 'family-name', maxLength: 60 } },
          { name: 'email', label: 'Email address', type: 'email', value: iv.email || '', help: 'From your invitation. Ask your landlord if it is wrong.', attrs: { readOnly: true, 'aria-readonly': true, autoComplete: 'email' } },
          { name: 'phone', label: 'Phone number (optional)', type: 'tel', help: 'A UK number, for your landlord to contact you about the tenancy.', attrs: { autoComplete: 'tel', inputMode: 'tel', maxLength: 30 } },
          { name: 'password', label: 'Create a password', type: 'password', required: true, meter: true, attrs: { autoComplete: 'new-password', placeholder: 'At least 10 characters' } },
          { name: 'confirm', label: 'Password again', type: 'password', required: true, attrs: { autoComplete: 'new-password' } },
          { name: 'terms', type: 'checkbox', label: 'I\u2019m 18 or over, I accept the terms and I have read the privacy notice' },
        ]}
        terms={<>Read the <LegalLink to="terms">RentWatch terms of use</LegalLink> (including Part C for tenants) and the <LegalLink to="privacy">privacy notice</LegalLink>. RentWatch is free for tenants.</>}
        onSubmit={async (v, raw) => {
          if (!v.terms) throw new Error('Tick to confirm you are 18 or over, you accept the terms and you have read the privacy notice.');
          try {
            await api('POST', '/api/invites/accept', { code: A_.code, postcode: A_.postcode, firstName: v.firstName, lastName: v.lastName, phone: v.phone, password: raw.password, confirm: raw.confirm, terms: true });
            try { sessionStorage.removeItem('rw_invite_code'); } catch { /* private mode */ }
            for (const k of Object.keys(A_)) delete A_[k];
            setUI({ access: 'tenant' }); await refresh();
          } catch (e) { if (/valid|expired/.test(e.message) && !/email/i.test(e.message)) { to('invite'); toast(e.message); return; } throw e; }
        }}>
        <RejectInvite />
      </Form>
    );
  } else if (a === 'invite-confirm') {
    const iv = A_.invite;
    if (!iv) { setTimeout(() => to('invite')); return null; }
    form = (
      <Form key="tc" title="Is this you?" submitLabel="This is me, create my account"
        intro={<div className="whois"><p><b>{iv.name}</b><br />{iv.address}, {iv.postcode}</p><p>Rent {gbp(iv.rent)} a month. Landlord: {iv.landlord}.</p></div>}
        fields={[
          { name: 'email', label: 'Email', type: 'email', value: iv.email || '', required: true, attrs: { autoComplete: 'email' } },
          { name: 'password', label: 'Create a password', type: 'password', required: true, meter: true, attrs: { autoComplete: 'new-password', placeholder: 'At least 10 characters' } },
          { name: 'confirm', label: 'Confirm password', type: 'password', required: true, attrs: { autoComplete: 'new-password' } },
        ]}
        terms={<>By creating your account, you accept the <LegalLink to="terms">RentWatch terms of use</LegalLink> (version 0.3, 30 December 2026, including Part C for tenants) and the <LegalLink to="privacy">privacy notice</LegalLink>. RentWatch is free for tenants.</>}
        onSubmit={async (v, raw) => {
          try {
            await api('POST', '/api/invites/accept', { code: A_.code, postcode: A_.postcode, email: v.email, password: raw.password, confirm: raw.confirm, terms: true }); try { sessionStorage.removeItem('rw_invite_code'); } catch { /* private mode */ }
            for (const k of Object.keys(A_)) delete A_[k];
            setUI({ access: 'tenant' }); await refresh();
          } catch (e) { if (/valid|expired/.test(e.message)) { to('invite'); toast(e.message); return; } throw e; }
        }}>
        <RejectInvite label="This isn't me" />
      </Form>
    );
  }

  const resetDemo = () => openDialog({
    title: 'Reset the demo?', ok: 'Reset',
    intro: <p>This deletes everything on this demo server and restores the fictional Leeds account.</p>,
    submit: async () => { try { await api('POST', '/api/demo/reset'); setUI({ access: 'signin', view: 'dashboard' }); toast('Demo reset'); } catch (e) { return e.message; } },
  });

  // The other way in, under an "or" divider: what the social sign-in buttons are in other products.
  const ALT = {
    signup: ['I\'m a tenant with an invite', 'invite', 'Ticket'],
  }[group];
  const showAlt = ALT && ['signin', 'signup', 'invite'].includes(a);

  // Sign-in design (Founder, 28 Dec 2026): a photo beside a card with the logo, the form, an optional Google
  // sign-in (shown only when the server has it configured) and, on the sign-in screen, the tenancy-account strip.
  return (
    <div className="auth-page">
      <div className="auth-col">
    <div className="auth auth-card is-signin">
      <Logo height={52} className="auth-logo" />
      {form}
      {google && (a === 'signin' || a === 'tenant') && <>
        <div className="auth-or" role="separator"><span>or</span></div>
        <a className="auth-google" href="/api/auth/google/start"><GoogleG /><span>Sign in using Google</span></a>
        <p className="auth-google-note">Google tells us your email address and Google account ID. Your account must already exist. <LegalLink to="privacy">Privacy notice</LegalLink></p>
      </>}
      {showAlt && <>
        <div className="auth-or" role="separator"><span>or</span></div>
        <Btn kind="secondary" size="md" icon={ALT[2]} iconPosition="left" className="auth-alt" onClick={() => to(ALT[1])}>{ALT[0]}</Btn>
      </>}
      {a === 'tenant' && <>
        <div className="auth-or" role="separator"><span>first time here?</span></div>
        <Btn kind="secondary" size="md" icon="Ticket" iconPosition="left" className="auth-alt" onClick={() => to('invite')}>Use your invitation code</Btn>
      </>}
      {lettings && a === 'tenant' && <Btn kind="tertiary" size="md" icon="Home" iconPosition="left" className="auth-alt" onClick={renterSignup}>{tm ? 'Renting? Apply for a home (test mode)' : 'Renting? Apply for a home'}</Btn>}
      {demo && a === 'signin' && <div className="auth-creds"><p><b>Demo landlord</b> demo@rentwatch.example · leeds-demo-2026</p></div>}
      {demo && a === 'tenant' && <div className="auth-creds"><p><b>Demo tenant</b> jordan.ellis@example.com · tenant-demo-2026</p></div>}
      {demo && <div className="auth-demo">
        <Note>{BROWSER_DEMO ? 'This demo runs entirely in your browser with fictional data. Reloading the page starts it again.' : 'Demo server: fictional data only. Do not enter real records.'}</Note>
        <Btn kind="link" icon="RotateCcw" iconPosition="left" onClick={resetDemo}>Reset demo</Btn>
      </div>}
      {a !== 'tenant' && <div className="auth-card-switch"><AccessSwitch /></div>}
    </div>
    {a === 'signin' && <button type="button" className="auth-tenancy" onClick={() => to('tenant')}>
      <span><b>Sign in to your tenancy account</b><small>Only tenants invited by the landlord can sign in</small></span>
      <Icon name="ChevronRight" size="md" aria-hidden="true" />
    </button>}
    {group === 'invite' && <button type="button" className="auth-tenancy" onClick={() => to('tenant')}>
      <span><b>Already joined?</b><small>Sign in to your tenancy account</small></span>
      <Icon name="ChevronRight" size="md" aria-hidden="true" />
    </button>}
    {a === 'tenant' && <button type="button" className="auth-tenancy" onClick={() => to('signin')}>
      <span><b>Are you a landlord?</b><small>Sign in to your landlord account</small></span>
      <Icon name="ChevronRight" size="md" aria-hidden="true" />
    </button>}
      </div>
    </div>
  );
}

// The link on the right of the top bar while signed out: the way to the other main screen.
export function AccessSwitch() {
  const { ui, setUI } = useApp();
  const group = GROUP[ui.access || 'signin'] || ui.access || 'signin';
  const { demo } = useApp();
  const [q, label, to] = group === 'signin' ? ['New to RentWatch?', 'Create account', 'signup'] : group === 'invite' ? ['Are you a landlord?', 'Sign in', 'signin'] : ['Already have an account?', 'Sign in', 'signin'];
  // Outside the demo, creating an account always goes to the website's onboarding.
  if (to === 'signup' && !demo) return <p className="auth-switch"><span>{q}</span> <a className="auth-switch-link" href={onboardingUrl('trial')}>{label}</a></p>;
  return <p className="auth-switch"><span>{q}</span> <Btn kind="link" onClick={() => setUI({ access: to })}>{label}</Btn></p>;
}
