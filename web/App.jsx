// App shell: holds the server state, navigation, dialogs and toasts.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Logo } from './brand/logo.jsx';
import { TopBar } from '@nokgridcore/ui/top-bar';
import { Toast } from '@nokgridcore/ui/toast';
import { setNow, T0, dayDiff, fD } from '../src/shared/domain.js';
import { api, loadUI, saveUI, setUnauthorisedHandler } from './core.js';
import { Btn, Banner, Dialog, Row } from './ui.jsx';
import { Access, AccessSwitch, takeEmailLink } from './access.jsx';
import { Payments } from './wallet.jsx';
import { Portfolio, Setup, Evidence, Guide } from './owner.jsx';
import { Tenancy } from './tenancy.jsx';
import { Analytics } from './analytics.jsx';
import { TenantHome } from './tenant.jsx';
import { SideNav, NavDrawer, PAGES, TENANT_PAGES } from './nav.jsx';
import { Marketplace } from './market.jsx';
import { Inventories } from './inventory.jsx';
import { TenantHomes } from './homes.jsx';
import { Settings } from './settings.jsx';
import { Dashboard } from './dashboard.jsx';
import { Tenants } from './tenants.jsx';
import { TenantLettings } from './lettings.jsx';
import { Bookings } from './bookings.jsx';
import { TenantVerification } from './verification.jsx';

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

// The tenant's Applications page exists only when the server has Lettings on ('full' in demo mode, or 'applications'
// where released); otherwise its hash falls back. The landlord's old #lettings links open Bookings (Founder, 29 Dec 2026),
// on its Applications tab where Lettings runs.
const NAV = [...PAGES, ...TENANT_PAGES, ['applications']];
const OLD_LETTINGS = { view: 'bookings', btab: 'applications', lapp: null };
const ACCESS = ['signin', 'tenant', 'signup', 'invite'];
// An invitation code from a link, waiting to be used (only then is the landlord told the link is for a tenant).
const pendingInvite = () => { try { return !!sessionStorage.getItem('rw_invite_code'); } catch { return false; } };
const DEFAULT_UI = { view: 'dashboard', tid: null, tab: 'account', preview: false, access: 'signin', evf: 'all', step: null };

export function App() {
  const [S, setS] = useState(undefined);          // undefined: loading; null: signed out
  const [ui, setUIState] = useState(() => ({ ...DEFAULT_UI, ...loadUI() }));
  const [dialog, setDialog] = useState(null);
  const [toastMsg, setToastMsg] = useState(null);
  const [demo, setDemo] = useState(false);
  const [lettingsOn, setLettingsOn] = useState(false), [lettingsMode, setLettingsMode] = useState(null), [google, setGoogle] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const toastTimer = useRef(null);
  const mainRef = useRef(null);

  const setUI = useCallback(patch => setUIState(o => { const n = { ...o, ...(typeof patch === 'function' ? patch(o) : patch) }; saveUI(n); return n; }), []);
  const toast = useCallback(msg => {
    setToastMsg(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), 3500);
  }, []);

  const refresh = useCallback(async () => {
    const r = await fetch('/api/state', { credentials: 'same-origin' });
    if (r.status === 401) { setS(null); return null; }
    if (!r.ok) { setLoadError(true); return null; }
    const t0 = Date.now();
    const s = await r.json();
    setNow(() => Date.now() + (s.serverNow - t0));
    setLoadError(false);
    setS(s);
    return s;
  }, []);

  // Runs an API call, then refreshes. Returns an error message (for dialogs) or undefined.
  const run = useCallback(async (fn, done) => {
    try {
      const r = await fn();
      await refresh();
      if (done) toast(typeof done === 'function' ? done(r) : done);
      return undefined;
    } catch (e) {
      if (e.status === 409) await refresh();
      return e.message;
    }
  }, [refresh, toast]);
  const act = useCallback(async (fn, done) => { const err = await run(fn, done); if (err) toast(err); }, [run, toast]);

  const go = useCallback((view, extra = {}) => {
    // Opening a tenancy remembers the page it was opened from, for its Back button.
    setUI(o => ({ view, ...(view === 'tenancy' && o.view !== 'tenancy' && o.view !== 'setup' ? { back: o.view } : {}), ...extra }));
    if (NAV.some(([k]) => k === view) && location.hash !== '#' + view) history.replaceState(null, '', '#' + view);
    scrollTo(0, 0);
    setTimeout(() => mainRef.current?.focus({ preventScroll: true }), 0);
  }, [setUI]);

  const openDialog = useCallback(spec => setDialog(spec), []);

  useEffect(() => {
    setUnauthorisedHandler(() => setS(null));
    (async () => {
      try { const s = await (await fetch('/api/session', { credentials: 'same-origin' })).json(); setDemo(!!s.demo); setLettingsOn(!!s.lettings); setLettingsMode(s.lettingsMode || null); setGoogle(!!s.google); } catch { /* offline */ }
      const v = location.hash.slice(1);
      if (NAV.some(([k]) => k === v)) setUI({ view: v });
      if (v === 'lettings') { setUI(OLD_LETTINGS); history.replaceState(null, '', '#bookings'); }
      // A Lettings invitation (#lettings-invite=…) waits through sign-in and is claimed on the Applications page.
      const inv = (v.match(/^lettings-invite=([\w-]{16,})$/) || [])[1];
      if (inv) { try { sessionStorage.setItem('rw_lettings_invite', inv); } catch { /* private mode */ } setUI({ view: 'applications' }); history.replaceState(null, '', location.pathname); }
      if (v === 'billing') setUI({ view: 'settings', stab: 'subscription' }); // older links
      // "Pay now" links in rent emails (#pay): open the payment form once the tenant is signed in.
      if (v === 'pay') { try { sessionStorage.setItem('rw_pay', '1'); } catch { /* private mode */ } setUI({ access: 'tenant' }); history.replaceState(null, '', location.pathname); }
      // The tenant invitation link (#invite=CODE) opens "Join your rent account" with the code filled in.
      const invCode = (v.match(/^invite=([A-Za-z0-9-]{4,24})$/) || [])[1];
      if (invCode) { try { sessionStorage.setItem('rw_invite_code', invCode.toUpperCase()); } catch { /* private mode */ } setUI({ access: 'invite' }); history.replaceState(null, '', location.pathname); }
      // Links from the website open a given access tab: /app#signup, /app#invite, /app#signin.
      if (ACCESS.includes(v)) { setUI({ access: v }); history.replaceState(null, '', location.pathname); }
      const link = await takeEmailLink(v);
      if (link) { setUI({ access: link.access }); if (link.message) toast(link.message); }
      // From the website's pricing: /app#subscribe-basic or #subscribe-premium. Sign up (or in) first, then pay.
      const plan = (v.match(/^subscribe-(basic|premium)$/) || [])[1];
      if (plan) { try { sessionStorage.setItem('rw_plan', plan); } catch { /* private mode */ } setUI({ access: 'signup', view: 'settings', stab: 'subscription' }); history.replaceState(null, '', location.pathname); }
      await refresh();
    })();
    const onHash = () => {
      const v = location.hash.slice(1);
      if (NAV.some(([k]) => k === v)) setUI({ view: v, preview: false });
      if (v === 'lettings') { setUI({ ...OLD_LETTINGS, preview: false }); history.replaceState(null, '', '#bookings'); }
      if (ACCESS.includes(v)) { setUI({ access: v }); history.replaceState(null, '', location.pathname); }
      const code = (v.match(/^invite=([A-Za-z0-9-]{4,24})$/) || [])[1];
      if (code) { try { sessionStorage.setItem('rw_invite_code', code.toUpperCase()); } catch { /* private mode */ } setUI({ access: 'invite' }); history.replaceState(null, '', location.pathname); }
    };
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);

  // Keep queued-message status and new charges current without interrupting typing or dialogs.
  useEffect(() => {
    const id = setInterval(() => {
      if (!S || dialog || document.hidden) return;
      if (document.activeElement?.matches('input,textarea,select,[aria-haspopup]')) return;
      refresh();
    }, 15000);
    return () => clearInterval(id);
  }, [S, dialog, refresh]);

  const signout = () => act(async () => { await api('POST', '/api/auth/signout'); setS(null); setDrawer(false); setUI({ access: 'signin', preview: false }); });
  // A plan picked on the website's pricing waits through sign-up or sign-in, then opens that plan's checkout.
  useEffect(() => {
    if (S?.user?.role !== 'owner') return;
    let p = null; try { p = sessionStorage.getItem('rw_plan'); } catch { /* private mode */ }
    if (p) setUI({ view: 'settings', stab: 'subscription' });
  }, [S?.user?.id]);
  const ctx = { signout, S, ui, setUI, go, refresh, run, act, toast, openDialog, demo, lettings: lettingsOn || !!S?.lettings, lettingsMode: S?.lettingsMode || lettingsMode, google, me: S?.user, org: S?.org, blocked: !!S?.org?.blocked };


  let body;
  if (S === undefined) body = loadError ? <Banner>RentWatch could not load. Try again in a moment.</Banner> : <p className="loading">Loading RentWatch…</p>;
  else if (!S) body = <Access />;
  // An invitation link opened while signed in as a landlord (Founder, 29 Dec 2026: the link kept opening the landlord
  // pages): say so, and offer to sign out and join as the tenant, rather than ignoring the invitation.
  else if (ui.access === 'invite' && S.user.role !== 'tenant' && pendingInvite()) body = (
    <div className="invite-clash">
      <h1>This invitation is for a tenant</h1>
      <p>You're signed in to RentWatch as {S.user.name || S.user.email}, a landlord account. To join as the tenant, sign out first, or open the invitation link in a private window.</p>
      <Row>
        <Btn kind="primary" size="md" onClick={() => act(async () => { await api('POST', '/api/auth/signout'); setS(null); setDrawer(false); setUI({ access: 'invite', preview: false }); })}>Sign out and join as the tenant</Btn>
        <Btn kind="tertiary" size="md" onClick={() => { try { sessionStorage.removeItem('rw_invite_code'); } catch { /* private mode */ } setUI({ access: null }); }}>Stay signed in</Btn>
      </Row>
    </div>
  );
  // A tenant waiting for verification sees only their checks (the server refuses everything else).
  // Invited when the landlord's set-up finished, before the landlord confirmed the tenancy: nothing to show yet.
  else if (S.user.role === 'tenant' && S.tenancy?.setupWaiting) body = <><div className="top"><div><h1>Your tenancy at {S.tenancy.address}</h1><p className="sub">{S.tenancy.orgName}</p></div></div><Banner tone="info" title="Your landlord is finishing the set-up">Your rent account opens here once your landlord has confirmed the details of your tenancy. We’ll email you. There is nothing you need to do now.</Banner></>;
  else if (S.user.role === 'tenant' && S.tenancy?.locked) body = <TenantVerification />;
  else if (S.user.role === 'tenant') body = ui.view === 'homes' ? <TenantHomes /> : S.lettings && (ui.view === 'applications' || !S.tenancy) ? <TenantLettings /> : S.tenancy ? <TenantHome t={S.tenancy} /> : <p>Your tenancy is not available.</p>;
  else {
    const View = { dashboard: Dashboard, portfolio: Portfolio, tenants: Tenants, analytics: Analytics, marketplace: Marketplace, bookings: Bookings, lettings: Bookings, inventories: Inventories, tenancy: Tenancy, setup: Setup, payments: Payments, evidence: Evidence, billing: Settings, settings: Settings, guide: Guide }[ui.view] || Dashboard;
    body = <><OwnerBanners /><View /></>;
  }
  const signedIn = !!S;

  return (
    <Ctx.Provider value={ctx}>
      <a className="skip" href="#main">Skip to content</a>
      <div className={'layout' + (signedIn ? ' with-nav' : '')}>
        {signedIn && <SideNav />}
        <div className="content">
          {/* Signed out: a plain brand bar. Signed in: shown only on narrow screens, with the menu button. */}
          {/* Signed out, the sign-in card carries the logo, so there is no top bar. */}
          {signedIn && <TopBar className="topbar mobile-only" showSidebarToggle={signedIn} onSidebarToggle={() => setDrawer(true)} sidebarExpanded={drawer}
            showSearch={false} showLogo={false} showProductName={false} showLeading leading={<a href="/app" aria-label="RentWatch home"><Logo height={30} /></a>} showActions={!signedIn && S !== undefined} actions={!signedIn ? <AccessSwitch /> : null} />}
          <main id="main" ref={mainRef} tabIndex={-1} className={signedIn ? '' : 'signed-out'}>{body}</main>
        </div>
      </div>
      {signedIn && <NavDrawer open={drawer} onOpenChange={setDrawer} />}
      {dialog && <Dialog key={dialog.title + (dialog.k || '')} spec={dialog} onClose={() => setDialog(null)} />}
      <div className="toasts" role="status" aria-live="polite">
        {toastMsg && <Toast color="neutral" text={toastMsg} showTitle={false} showClose onClose={() => setToastMsg(null)} />}
      </div>
    </Ctx.Provider>
  );
}

function OwnerBanners() {
  const { S, me, org, blocked, act, openDialog, refresh, toast, go } = useApp();
  const b = org.billing;
  const resend = () => act(async () => {
    const r = await api('POST', '/api/auth/resend-verification');
    if (r.demo?.verifyToken) openDialog({
      title: 'Verification link sent', ok: 'Open link (demo)',
      intro: <p>We sent a new link to {me.email}. Earlier links no longer work.</p>,
      submit: async () => { try { await api('POST', '/api/auth/verify', { token: r.demo.verifyToken }); await refresh(); toast('Email verified'); } catch (e) { return e.message; } },
    });
  });
  return (
    <>
      {!me.verified && <Banner tone="wait">Verify your email to invite tenants. <Btn kind="link" onClick={resend}>Resend link</Btn></Banner>}
      {b.state === 'trial' && b.trialEnds >= T0() && <Banner tone="info">Free trial: {dayDiff(T0(), b.trialEnds)} days left. <Btn kind="link" onClick={() => go('settings', { stab: 'subscription' })}>Choose a plan</Btn></Banner>}
      {b.state === 'past_due' && <Banner>Your last payment failed. Grace period ends {fD(b.graceEnds)}. <Btn kind="link" onClick={() => go('settings', { stab: 'subscription' })}>Update payment</Btn></Banner>}
      {blocked && <Banner>Subscription inactive. New tenancies and invitations are paused. Safety actions, plan responses and export still work.</Banner>}
    </>
  );
}
