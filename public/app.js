// RentWatch browser client. It renders what the server sends and calls the API for every change.
// The domain module is shared with the server, which re-checks every rule before saving.
import {
  EVID, HOLDS, holdLabel, RECS, ADVICE, LIMIT, HC, CC, setNow, now, T0, hourNow, addDays, addMonths, dayDiff, parse,
  gbp, pence, fD, fT, bal, charges, received, oldest, nextDue, fresh, activeHolds, curPlan, schedule, planProgress, ledgerRows,
  evStatus, evBad, evTag, sendBlocks, supportiveMessage, g8, legalBlocks, curDraft, approvedNow, expiry, enfReady, legalStage, canFile,
  enfSteps, enfLive, enfChecksOK, urgency, tags, nextAction, agreementText, ucWorksheet, noticeText, claimText, enfText, finalStatement,
} from '/shared/domain.js';

/* =============== helpers =============== */
const $ = id => document.getElementById(id);
const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fld = (id, label, type = 'text', v = '', extra = '') => type === 'select'
  ? `<label>${label}<select id="${id}" ${extra}>${v}</select></label>`
  : type === 'textarea' ? `<label>${label}<textarea id="${id}" ${extra} style="min-height:90px;font-family:inherit;font-size:16px">${h(v)}</textarea></label>`
  : `<label>${label}<input id="${id}" type="${type}" value="${h(v)}" ${extra}></label>`;
const opts = (list, sel) => list.map(([v, l]) => `<option value="${h(v)}" ${v === sel ? 'selected' : ''}>${h(l)}</option>`).join('');
const val = id => $(id)?.value?.trim() ?? '';
const chk = id => !!$(id)?.checked;
const amount = id => { const v = val(id); return v === '' ? '' : v; };
function toast(s) { const e = $('toast'); e.textContent = s; e.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => e.style.display = 'none', 3200); $('live').textContent = s; }
const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now());

/* =============== state =============== */
let S = null;            // what the server sent for the signed-in user
let A_ = {};             // access-screen working data (never persisted)
const UI_KEY = 'rentwatch.ui';
const ui = Object.assign({ view: 'portfolio', tid: null, tab: 'account', preview: false, access: 'signin', evf: 'all', step: null }, JSON.parse(sessionStorage.getItem(UI_KEY) || '{}'));
const saveUI = () => sessionStorage.setItem(UI_KEY, JSON.stringify(ui));
const me = () => S?.user;
const org = () => S?.org;
const tOf = id => S?.tenancies?.find(t => t.id === id);
const cur = () => me()?.role === 'tenant' ? S.tenancy : tOf(ui.tid);
const blocked = () => !!org()?.blocked;

class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
async function api(method, path, body, headers = {}) {
  const r = await fetch(path, { method, headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1', ...headers }, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin' });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/api/auth/signin') { S = null; render(); }
  if (!r.ok) throw new ApiError(r.status, data.error || 'Something went wrong.');
  return data;
}
async function refresh() {
  const r = await fetch('/api/state', { credentials: 'same-origin' });
  if (r.status === 401) { S = null; render(); return; }
  if (!r.ok) { $('app').innerHTML = '<div class="banner">RentWatch could not load. Try again in a moment.</div>'; return; }
  const t0 = Date.now();
  S = await r.json();
  const offset = S.serverNow - t0;
  setNow(() => Date.now() + offset);
  render();
}
// Runs an API call; on success refreshes and optionally toasts. Returns an error message for dialogs.
async function run(fn, done) {
  try { const r = await fn(); await refresh(); if (done) toast(typeof done === 'function' ? done(r) : done); return undefined; }
  catch (e) { if (e.status === 409) await refresh(); return e.message; }
}
async function act(fn, done) { const err = await run(fn, done); if (err) toast(err); }
const tPath = (t, p = '') => `/api/tenancies/${encodeURIComponent(t.id)}${p}`;

/* =============== navigation =============== */
function go(view, extra = {}) { Object.assign(ui, { view }, extra); saveUI(); render(); scrollTo(0, 0); $('app').focus({ preventScroll: true }); }

/* =============== shell =============== */
function render() {
  saveUI();
  const u = me();
  if (!u) { renderAccess(); return; }
  if (u.role === 'tenant') { renderTenantShell(u); return; }
  const o = org(), v = ui.view;
  const items = [['portfolio', 'Portfolio'], ['evidence', 'Evidence'], ['billing', 'Billing'], ['guide', 'Landlord guide']];
  $('nav').innerHTML = items.map(([k, l]) => `<a href="#${k}" data-go="${k}" ${v === k || (k === 'portfolio' && (v === 'tenancy' || v === 'setup')) ? 'aria-current="page"' : ''}>${l}</a>`).join('');
  $('who').innerHTML = `<span>${h(u.name)} · ${h(o.name)}</span><button class="ghost" data-act="signout">Sign out</button>`;
  let banner = '';
  if (!u.verified) banner += `<div class="banner">Verify your email to invite tenants. <button class="link" data-act="resend">Resend link</button></div>`;
  const b = o.billing;
  if (b.state === 'trial' && b.trialEnds >= T0()) banner += `<div class="banner info">Free trial: ${dayDiff(T0(), b.trialEnds)} days left. <button class="link" data-go="billing">Choose a plan</button></div>`;
  if (b.state === 'past_due') banner += `<div class="banner">Your last payment failed. Grace period ends ${fD(b.graceEnds)}. <button class="link" data-go="billing">Update payment</button></div>`;
  if (blocked()) banner += `<div class="banner">Subscription inactive. New tenancies and invitations are paused. Safety actions, plan responses and export still work.</div>`;
  const view = { portfolio: vPortfolio, tenancy: vTenancy, setup: vSetup, evidence: vEvidence, billing: vBilling, guide: vGuide }[v] || vPortfolio;
  $('app').innerHTML = banner + view();
  labelStacks();
}
// Narrow-screen tables show each cell's column heading.
function labelStacks() {
  for (const c of document.querySelectorAll('.stack td:not([data-l])')) {
    let i = 0, p = c; while ((p = p.previousElementSibling)) i += p.colSpan;
    c.dataset.l = c.closest('table').rows[0].cells[i]?.textContent || '';
  }
}

/* =============== access =============== */
function renderAccess() {
  $('nav').innerHTML = ''; $('who').innerHTML = '';
  const a = ui.access || 'signin', demo = A_.demo;
  const tabs = [['signin', 'Sign in'], ['signup', 'Create landlord account'], ['invite', 'I have a tenant invite']];
  let form = '';
  if (a === 'signin') form = `<form data-form="signin"><h2>Sign in</h2>${demo ? '<p class="note">Demo landlord: demo@rentwatch.example / leeds-demo-2026. Demo tenant: jordan.ellis@example.com / tenant-demo-2026.</p>' : ''}
   ${fld('si-email', 'Email', 'email', '', 'autocomplete="username" required')}${fld('si-pw', 'Password', 'password', '', 'autocomplete="current-password" required')}
   <div class="row"><button class="pri" type="submit">Sign in</button><button type="button" class="link" data-access="recover">Forgotten password?</button></div></form>`;
  if (a === 'mfa') form = `<form data-form="mfa"><h2>Enter your sign-in code</h2><p>Landlord accounts use two-step sign-in. We have emailed you a 6-digit code. It expires in 5 minutes.</p>${A_.mfaCode ? `<p class="note">Demo code: <b>${h(A_.mfaCode)}</b></p>` : ''}${fld('mfa-code', '6-digit code', 'text', '', 'inputmode="numeric" autocomplete="one-time-code" required')}<div class="row"><button class="pri" type="submit">Continue</button><button type="button" class="link" data-access="signin">Back</button></div></form>`;
  if (a === 'signup') form = `<form data-form="signup"><h2>Create your landlord account</h2><p class="note">14-day free trial, then £15 a month for up to 5 tenancies. Tenants never pay.</p>
   ${fld('su-name', 'Your name', 'text', '', 'autocomplete="name" required')}${fld('su-org', 'Business or trading name (optional)')}${fld('su-email', 'Email', 'email', '', 'autocomplete="email" required')}${fld('su-pw', 'Password (at least 10 characters)', 'password', '', 'autocomplete="new-password" minlength="10" required')}
   <label class="cb"><input type="checkbox" id="su-terms" required> I accept the RentWatch terms (v0.1, 18 December 2026).</label>
   <label class="cb"><input type="checkbox" id="su-priv" required> I have read how RentWatch uses personal information.</label>
   <div class="row"><button class="pri" type="submit">Create account</button></div></form>`;
  if (a === 'verify') form = `<h2>Check your email</h2><p>If this is a new account, we have sent a verification link to <b>${h(A_.email || '')}</b>. It expires in 24 hours and works once.</p>${A_.verifyToken ? `<p class="note">Demo: no email is really sent. Use the button to open the link.</p><div class="row"><button class="pri" data-act="openverify">Open verification link</button></div>` : ''}<div class="row"><button class="link" data-access="signin">Go to sign in</button></div>`;
  if (a === 'recover') form = `<form data-form="recover"><h2>Reset your password</h2>${fld('rc-email', 'Email', 'email', '', 'required')}<div class="row"><button class="pri" type="submit">Send reset link</button><button type="button" class="link" data-access="signin">Back</button></div></form>`;
  if (a === 'recover-sent') form = `<h2>Check your email</h2><p>If an account exists for that address, we have sent a reset link. It expires in 1 hour.</p>${A_.resetToken ? `<p class="note">Demo: open the link here.</p><div class="row"><button class="pri" data-access="reset">Open reset link</button></div>` : ''}<div class="row"><button class="link" data-access="signin">Back</button></div>`;
  if (a === 'reset') form = `<form data-form="reset"><h2>Choose a new password</h2><p class="note">This signs you out on every device.</p>${fld('rs-pw', 'New password (at least 10 characters)', 'password', '', 'minlength="10" required autocomplete="new-password"')}<div class="row"><button class="pri" type="submit">Save password</button></div></form>`;
  if (a === 'invite') form = `<form data-form="invite"><h2>Accept your tenant invitation</h2><p>Enter the code from your landlord's email or text. We check your address before showing any details.</p>${fld('iv-code', 'Invitation code', 'text', '', 'required autocomplete="off" placeholder="ABCD-1234"')}${fld('iv-pc', 'Postcode of the home you rent', 'text', '', 'required autocomplete="postal-code"')}<div class="row"><button class="pri" type="submit">Check invitation</button></div>${demo ? '<p class="note">Demo: code MRGN-4567 for Morgan Reid, postcode LS3 1HS. If it has expired, the landlord can reissue it from the tenancy page.</p>' : ''}</form>`;
  if (a === 'invite-confirm') {
    const iv = A_.invite;
    if (!iv) { ui.access = 'invite'; return renderAccess(); }
    form = `<h2>Is this you?</h2><p><b>${h(iv.name)}</b><br>${h(iv.address)}, ${h(iv.postcode)}</p><p>Rent ${gbp(iv.rent)} a month. Landlord: ${h(iv.landlord)}.</p>
     <form data-form="tenant-create">${fld('tc-email', 'Your email', 'email', iv.email || '', 'required autocomplete="email"')}${fld('tc-pw', 'Create a password (at least 10 characters)', 'password', '', 'minlength="10" required autocomplete="new-password"')}
     <label class="cb"><input type="checkbox" id="tc-terms" required> I accept the tenant terms. RentWatch is free for tenants.</label>
     <div class="row"><button class="pri" type="submit">This is me, create my account</button><button type="button" class="ghost" data-act="invreject">This isn't me</button></div></form>`;
  }
  const on = k => a === k || (k === 'signin' && ['mfa', 'recover', 'recover-sent', 'reset'].includes(a)) || (k === 'invite' && a === 'invite-confirm') || (k === 'signup' && a === 'verify');
  $('app').innerHTML = `<div class="access"><div class="hero"><h1>Know if rent has arrived, what you agreed, and what to do next.</h1>
   <p style="max-width:58ch">RentWatch keeps one rent account that you and your tenant both see. It spots a shortfall the day after rent is due, helps you agree an affordable plan, prepares a Universal Credit request, keeps your compliance evidence current and, if it comes to it, prepares Section 8, court and enforcement working notes for a solicitor to review. England only.</p>
   <ol><li>Create your account and add a tenancy</li><li>Invite your tenant</li><li>Reconcile rent each month</li><li>Act early on any shortfall</li></ol>
   ${demo ? '<div class="row"><button class="ghost" data-act="resetdemo">Reset demo</button></div><p class="note">Demo server: fictional data only. Do not enter real records.</p>' : ''}</div>
   <div class="box"><div class="seg" role="group" aria-label="Access">${tabs.map(([k, l]) => `<button type="button" data-access="${k}" aria-pressed="${on(k)}">${l}</button>`).join('')}</div>${form}</div></div>`;
}

/* =============== portfolio =============== */
function vPortfolio() {
  const list = S.tenancies.slice().sort((a, b) => urgency(a) - urgency(b));
  const act = list.filter(t => t.status === 'active');
  const owed = act.reduce((a, t) => a + Math.max(0, bal(t)), 0);
  const iv = list.filter(t => t.inviteStatus?.state === 'invited');
  return `<div class="top"><div><h1>Portfolio</h1><p class="note">Sorted by urgent holds, then reviews due, unmatched money and overdue evidence.</p></div>
   <div class="row" style="margin:0"><button class="pri" data-act="newtenancy" ${blocked() || act.length >= LIMIT ? 'disabled' : ''}>Add tenancy</button></div></div>
   <div class="figs"><div class="fig"><b>${act.length}/${LIMIT}</b><span>Active tenancies on your plan</span></div><div class="fig ${owed ? 'alert' : ''}"><b>${gbp(owed)}</b><span>Rent outstanding across all homes</span></div><div class="fig"><b>${list.reduce((a, t) => a + activeHolds(t).length, 0)}</b><span>Active holds</span></div></div>
   ${iv.map(t => `<div class="banner info">Invitation pending for ${h(t.tenant.name)}, sent by ${h(t.inviteStatus.channel)}, expires ${fT(t.inviteStatus.expires)}.</div>`).join('')}
   ${list.length ? `<div class="cards">${list.map(t => `<button class="card" data-open="${t.id}"><strong>${h(t.address || 'New tenancy')}</strong><small>${h(t.tenant.name || 'Tenant not added')}${t.rent ? ' · ' + gbp(t.rent) + ' a month' : ''}</small>
     ${t.status === 'active' ? `<span class="bal ${bal(t) > 0 ? 't-red' : ''}">${bal(t) < 0 ? gbp(-bal(t)) + ' credit' : gbp(bal(t)) + ' owed'}</span>` : ''}
     ${tags(t).map(([s, c]) => `<span class="tag ${c}">${h(s)}</span>`).join('')}
     <small style="margin-top:8px">${t.status === 'draft' ? 'Step ' + (t.setupStep + 1) + ' of 7. Open to resume.' : h(nextAction(t))}</small></button>`).join('')}</div>`
    : `<div class="panel"><h2>Add your first tenancy</h2><p>It takes about ten minutes: scope, property, agreement, rent, evidence and an invitation for your tenant.</p><button class="pri" data-act="newtenancy" ${blocked() ? 'disabled' : ''}>Add tenancy</button></div>`}
   ${S.demo && org().name === 'Patel Homes, Leeds' ? '<p class="note" style="margin-top:18px">Fictional Leeds account for the demo. Names, addresses and references are made up.</p>' : ''}`;
}

/* =============== setup wizard =============== */
const STEPS = ['Scope', 'Property', 'Agreement', 'Rent', 'Evidence', 'Invitation'];
function vSetup() {
  const t = tOf(ui.tid), u = me();
  if (!t) return vPortfolio();
  const s = Math.min(ui.step ?? t.setupStep ?? 0, t.setupStep ?? 0);
  const stepBar = `<div class="steps" aria-label="Progress">${[...STEPS, 'Confirm'].map((n, i) => `<span class="${i < s ? 'done' : i === s ? 'now' : ''}" ${i === s ? 'aria-current="step"' : ''}>${n}</span>`).join('')}</div>`;
  let body = '';
  if (s === 0) body = `<h2>Is this tenancy in scope?</h2><p>The first release supports one type of tenancy. Anything else goes to specialist handling without legal calculations.</p>
   <label class="cb"><input type="checkbox" id="sc-eng" ${t.scope.eng ? 'checked' : ''}> The property is in England.</label>
   <label class="cb"><input type="checkbox" id="sc-type" ${t.scope.type ? 'checked' : ''}> It is a private assured periodic tenancy (not social housing, a lodger or a company let).</label>
   <label class="cb"><input type="checkbox" id="sc-single" ${t.scope.single ? 'checked' : ''}> There is one named adult tenant.</label>
   <label class="cb"><input type="checkbox" id="sc-monthly" ${t.scope.monthly ? 'checked' : ''}> Rent is a fixed monthly amount, and no court proceedings are already under way.</label>
   <label class="cb"><input type="checkbox" id="sc-auth" ${t.scope.auth ? 'checked' : ''}> I am the landlord, or authorised to act for the landlord.</label>`;
  if (s === 1) body = `<h2>Property</h2><div class="grid2">${fld('pr-addr', 'Address', 'text', t.address, 'required')}${fld('pr-pc', 'Postcode', 'text', t.postcode, 'required autocomplete="postal-code"')}${fld('pr-auth', 'Local council', 'text', t.authority || '')}${fld('pr-lic', 'Licensing scheme for this property', 'select', opts([['none', 'None'], ['selective', 'Selective licensing'], ['additional', 'Additional HMO licensing'], ['mandatory', 'Mandatory HMO licence']], t.licensing))}</div>`;
  if (s === 2) body = `<h2>Agreement and tenant</h2><div class="grid2">${fld('ag-name', 'Tenant full name', 'text', t.tenant.name, 'required')}${fld('ag-start', 'Tenancy start date', 'date', t.start, 'required')}${fld('ag-email', 'Tenant email', 'email', t.tenant.email)}${fld('ag-phone', 'Tenant mobile', 'tel', t.tenant.phone)}</div>
   <label class="cb"><input type="checkbox" id="ag-terms" ${t.termsGiven ? 'checked' : ''}> I have given, or will give before move-in, the written statement of terms.</label>`;
  if (s === 3) body = `<h2>Rent</h2><div class="grid2">${fld('rt-rent', 'Monthly rent (£)', 'number', t.rent ? t.rent / 100 : '', 'min="1" step="0.01" required')}${fld('rt-first', 'First rent due date', 'date', t.firstDue || t.start, 'required')}${fld('rt-ref', 'Payment reference', 'text', t.ref || '', 'required')}${fld('rt-dep', 'Deposit (£)', 'number', t.deposit ? t.deposit / 100 : '', 'min="0" step="0.01"')}
   ${fld('rt-short', 'If the due day is the 29th to 31st, in shorter months rent is due on', 'select', opts([['last', 'the last day of that month'], ['next', 'the 1st of the next month']], t.shortMonth))}</div>
   <details><summary>Opening arrears carried over (optional)</summary><div class="grid2">${fld('rt-oa', 'Opening arrears (£)', 'number', t.opening?.amt ? t.opening.amt / 100 : '', 'min="0" step="0.01"')}${fld('rt-op', 'Where this figure comes from', 'text', t.opening?.prov || '', 'placeholder="For example, previous agent statement 30 Nov"')}</div></details>
   <p class="note">Rent in advance can no longer be demanded. The deposit cap is 5 weeks' rent. Rent is never charged while setup is incomplete.</p>`;
  if (s === 4) body = `<h2>Compliance evidence</h2><p>Record what you already hold. Anything missing becomes a task with a named person, and you are reminded 30, 7 and 1 day before each review date. You can finish this later on the Evidence tab.</p>
   ${EVID.map(([k, l, kind, why]) => { const e = t.evidence[k] || {}; const app = k === 'licence' ? (e.applies ?? t.licensing !== 'none') : true; return `<details ${k === 'deposit' ? 'open' : ''}><summary><b>${h(l)}</b><span class="tag ${kind === 'Statutory bar' ? 't-red' : 't-mute'}">${kind}</span></summary><p class="note">${h(why)}</p>
     <div class="grid2">${k === 'licence' ? fld('ev-licence-app', 'Applies', 'select', opts([['1', 'Yes'], ['0', 'No']], app ? '1' : '0')) : ''}${fld('ev-' + k + '-ref', 'Certificate or reference', 'text', e.ref || '')}${fld('ev-' + k + '-del', 'Given to tenant on', 'date', e.delivered || '')}${fld('ev-' + k + '-rev', 'Next review or expiry', 'date', e.review || '')}${fld('ev-' + k + '-ver', 'Checked by', 'text', e.verifier || '')}</div></details>`; }).join('')}`;
  if (s === 5) body = `<h2>Invite the tenant</h2><p>Your tenant gets free access to their statement and can report a payment, ask for help or propose a plan. The invitation is single-use and expires after 48 hours.</p>
   <div class="grid2">${fld('in-ch', 'Safe contact channel', 'select', opts([['email', 'Email'], ['text', 'Text message'], ['post', 'Post (paper onboarding)']], t.tenant.channel))}${fld('in-fmt', 'Preferred format', 'select', opts([['standard', 'Standard'], ['large print', 'Large print'], ['easy read', 'Easy read'], ['translated', 'Translated']], t.tenant.format))}</div>
   ${fld('in-safe', 'Contact restrictions or safety notes (internal)', 'textarea', t.tenant.safe || '')}
   ${!u.verified ? '<div class="gate">Verify your email before you can invite a tenant. You can still finish setup.</div>' : ''}
   <label class="cb"><input type="checkbox" id="in-send" ${u.verified ? 'checked' : 'disabled'}> Send the invitation when I confirm.</label>`;
  if (s === 6) body = `<h2>Check and confirm</h2><div class="scroll"><table class="stack"><tbody>
   ${[['Property', t.address + ', ' + t.postcode], ['Council and licensing', (t.authority || 'not set') + ', ' + t.licensing], ['Tenant', t.tenant.name + ' (' + (t.tenant.email || t.tenant.phone || 'no contact') + ')'], ['Start', fD(t.start)],
      ['Rent', gbp(t.rent) + ' a month, first due ' + fD(t.firstDue) + ', then day ' + t.dueDay + (t.dueDay > 28 ? ' (short months: ' + (t.shortMonth === 'next' ? '1st of next month' : 'last day') + ')' : '')], ['Payment reference', t.ref], ['Deposit', gbp(t.deposit)],
      ['Opening arrears', t.opening?.amt ? gbp(t.opening.amt) + ' from ' + t.opening.prov : 'none'], ['Evidence', EVID.filter(([k]) => ['verified', 'upcoming', 'n/a'].includes(evStatus(t, k))).length + ' of ' + EVID.length + ' complete'],
      ['Invitation', t.sendInvite ? 'Send by ' + t.tenant.channel : 'Not sending yet']].map(([a, b]) => `<tr><th scope="row" style="width:34%">${h(a)}</th><td>${h(b)}</td></tr>`).join('')}</tbody></table></div>
   <label class="cb" style="margin-top:14px"><input type="checkbox" id="cf-ok"> I confirm these details are correct. Rent charges start from the first due date.</label>`;
  return `<div class="top"><div><h1>${t.address ? h(t.address) : 'New tenancy'}</h1><p class="note">Your progress is saved after each step.</p></div><button class="ghost" data-go="portfolio">Save and exit</button></div>${stepBar}
   <form class="panel" data-form="setup" data-step="${s}">${body}<p class="note" id="setup-err" role="alert" style="color:var(--red)"></p><div class="row">${s > 0 ? '<button type="button" class="ghost" data-act="setupback">Back</button>' : ''}<button class="pri" type="submit">${s === 6 ? 'Confirm tenancy' : 'Save and continue'}</button></div></form>`;
}
function setupData(s) {
  if (s === 0) return { eng: chk('sc-eng'), type: chk('sc-type'), single: chk('sc-single'), monthly: chk('sc-monthly'), auth: chk('sc-auth') };
  if (s === 1) return { address: val('pr-addr'), postcode: val('pr-pc'), authority: val('pr-auth'), licensing: val('pr-lic') };
  if (s === 2) return { name: val('ag-name'), start: val('ag-start'), email: val('ag-email'), phone: val('ag-phone'), termsGiven: chk('ag-terms') };
  if (s === 3) return { rent: amount('rt-rent'), firstDue: val('rt-first'), ref: val('rt-ref'), deposit: amount('rt-dep'), shortMonth: val('rt-short'), openingAmount: amount('rt-oa'), openingSource: val('rt-op') };
  if (s === 4) return Object.fromEntries(EVID.map(([k]) => [k, { applies: k === 'licence' ? val('ev-licence-app') === '1' : true, ref: val(`ev-${k}-ref`), delivered: val(`ev-${k}-del`), review: val(`ev-${k}-rev`), verifier: val(`ev-${k}-ver`) }]));
  if (s === 5) return { channel: val('in-ch'), format: val('in-fmt'), safe: val('in-safe'), sendInvite: chk('in-send') };
  return { confirm: chk('cf-ok') };
}
async function setupSave(form) {
  const t = tOf(ui.tid), s = Number(form.dataset.step);
  try {
    const r = await api('PUT', tPath(t, '/setup'), { step: s, data: setupData(s) });
    const res = r.result || {};
    if (res.referred) { ui.step = null; await refresh(); go('portfolio'); toast('Referred for specialist handling'); return; }
    if (res.activated) {
      ui.step = null; await refresh(); go('tenancy', { tid: t.id, tab: 'account' });
      if (res.invite) inviteDialog(res.invite.code, res.invite.expires); else toast('Tenancy active');
      return;
    }
    ui.step = res.step; await refresh(); scrollTo(0, 0);
  } catch (e) { $('setup-err').textContent = e.message; $('setup-err').focus?.(); }
}

/* =============== tenancy =============== */
function vTenancy() {
  const t = tOf(ui.tid);
  if (!t) return vPortfolio();
  if (t.status === 'draft') { ui.view = 'setup'; return vSetup(); }
  if (ui.preview) return `<div class="banner info">Tenant preview: this is roughly what ${h(t.tenant.name)} sees. Internal notes, hold reasons and legal drafts are hidden. <button class="link" data-act="preview">Back to landlord view</button></div>` + vTenantHome(previewOf(t), true);
  const tab = ui.tab || 'account', b = bal(t);
  const tabs = [['account', 'Account'], ['recovery', 'Recovery'], ['evidence', 'Evidence'], ['possession', 'Possession'], ['activity', 'Activity']];
  const body = { account: tAccount, recovery: tRecovery, evidence: tEvidence, possession: tPossession, activity: tActivity }[tab](t);
  const iv = t.inviteStatus || { state: 'none' };
  const invLabel = { joined: 'has joined', invited: 'invited', expired: 'invite expired', none: 'not invited' }[iv.state];
  return `<div class="top"><div><p class="note" style="margin:0"><button class="link" data-go="portfolio">← Portfolio</button></p><h1>${h(t.address)}</h1><p class="note" style="font-size:15px">${h(t.tenant.name)} · ${gbp(t.rent)} a month, due day ${t.dueDay} · ref ${h(t.ref)} · ${h(t.status)} · tenant ${invLabel}</p></div>
   <div class="row" style="margin:0"><button data-act="preview">Tenant preview</button><a href="${tPath(t, '/statement.csv')}" class="note" style="align-self:center">Export statement (CSV)</a>${iv.state !== 'joined' && t.status === 'active' ? `<button class="ghost" data-act="invite" ${!me().verified || blocked() ? 'disabled' : ''}>${iv.state === 'none' ? 'Invite tenant' : 'Reissue invite'}</button>` : ''}</div></div>
   ${activeHolds(t).length ? `<div class="banner"><b>Hold active.</b> All tenant contact and legal progress is paused: ${activeHolds(t).map(x => h(holdLabel(x.type).toLowerCase())).join('; ')}. <button class="link" data-tab="recovery">Review hold</button></div>` : ''}
   <div class="figs"><div class="fig ${b > 0 ? 'alert' : ''}"><b>${b < 0 ? gbp(-b) : gbp(b)}</b><span>${b < 0 ? 'Credit' : 'Balance owed'}</span></div><div class="fig"><b>${(Math.max(0, b) / t.rent).toFixed(1)}</b><span>Months of rent</span></div><div class="fig"><b>${RECS[t.rec.state] || t.rec.state}</b><span>Recovery</span></div><div class="fig"><b>${h(legalStage(t))}</b><span>Possession</span></div></div>
   <div class="tabs" role="tablist" aria-label="Tenancy sections">${tabs.map(([k, l]) => `<button role="tab" data-tab="${k}" aria-selected="${tab === k}">${l}</button>`).join('')}</div><div role="tabpanel">${body}</div>`;
}
const previewOf = t => ({ ...t, holdActive: activeHolds(t).length > 0, audit: (t.audit || []).filter(a => a.vis === 'shared') });
const LBL = { charge: 'Rent charge', receipt: 'Receipt', reversal: 'Correction', opening: 'Opening arrears' };
function tAccount(t) {
  const rows = ledgerRows(t), ch = charges(t).reduce((a, e) => a + e.p, 0), rc = received(t), b = bal(t);
  return `<div class="panel"><h2>Account</h2>
   <div class="figs"><div class="fig"><b>${gbp(ch)}</b><span>Contractual rent charged</span></div><div class="fig"><b>${gbp(rc)}</b><span>Received</span></div><div class="fig"><b>${gbp(Math.max(0, -b))}</b><span>Credits</span></div><div class="fig ${b > 0 ? 'alert' : ''}"><b>${gbp(Math.max(0, b))}</b><span>Balance</span></div></div>
   <p>Last reconciliation: <b>${fT(t.lastRecon)}</b>${fresh(t) ? '' : ' <span class="tag t-warn">Stale: tenant contact is disabled until you reconcile</span>'}. Next action: <b>${h(nextAction(t))}</b></p>
   <div class="row"><button class="pri" data-act="receipt" ${t.status !== 'active' ? 'disabled' : ''}>Record receipt</button><button data-act="reconcile" ${t.status !== 'active' ? 'disabled' : ''}>Mark reconciled with bank statement</button></div>
   <div class="scroll" style="margin-top:16px"><table class="stack"><thead><tr><th>Date</th><th>Entry</th><th>Source and reference</th><th class="num">Amount</th><th class="num">Balance</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>
   ${t.status === 'active' ? `<tr class="sched"><td>${fD(nextDue(t))}</td><td>Scheduled rent (not yet charged)</td><td>From agreement</td><td class="num">${gbp(t.rent)}</td><td class="num"></td><td></td></tr>` : ''}
   ${rows.map(e => `<tr class="${e.reversed ? 'rev' : ''}"><td>${fD(e.d)}</td><td>${LBL[e.type]}${e.reversed ? ' (reversed)' : ''}</td><td>${h(e.src)}${e.ref ? ' · ' + h(e.ref) : ''}${e.rev ? ' · reverses entry of ' + fD(t.entries.find(x => x.id === e.rev)?.d) : ''}${e.note ? '<br><span class="note">' + h(e.note) + '</span>' : ''}</td><td class="num">${e.p < 0 ? '−' + gbp(-e.p) : gbp(e.p)}</td><td class="num">${gbp(e.run)}</td><td>${['receipt', 'charge', 'opening'].includes(e.type) && !e.reversed ? `<button class="link" data-act="reverse" data-id="${e.id}">Correct</button>` : ''}</td></tr>`).join('')}
   </tbody></table></div><p class="note">One charge per rental period, created from the agreement. Corrections are added as linked entries and the original stays visible. Plan instalments are never added to the debt.</p></div>`;
}
function tRecovery(t) {
  const b = bal(t), holds = activeHolds(t), block = sendBlocks(t), sent = t.rec.msgs.some(m => m.status === 'sent' || m.status === 'queued');
  return `
  <div class="panel"><h2>Holds</h2><p>A dispute, a reported payment, unsafe contact or debt protection opens a hold. It cancels anything queued and pauses legal steps. Only an authorised review with a reason and evidence clears it. It never restarts on a timer.</p>
   ${t.holds.length ? `<ul class="log">${t.holds.slice().reverse().map(x => `<li><b>${h(holdLabel(x.type))}</b> · opened ${fT(x.opened)} by ${h(x.by)}<br>${h(x.reason)}${x.cleared ? `<br><span class="t-ok">Cleared ${fT(x.cleared.t)} by ${h(x.cleared.by)}: ${h(x.cleared.reason)} (evidence: ${h(x.cleared.ev)})</span>` : ` <button class="link" data-act="clearhold" data-id="${x.id}">Review and clear</button>`}</li>`).join('')}</ul>` : '<p class="note">No holds.</p>'}
   <button data-act="hold">Open a hold</button></div>
  <div class="panel"><h2>Shortfall and first contact</h2>
   <p>Status: <b>${RECS[t.rec.state] || t.rec.state}</b>. ${t.rec.state === 'unmatched' ? 'RentWatch has alerted you. Nothing has been sent to the tenant.' : ''}</p>
   ${t.rec.state === 'unmatched' ? `<div class="gate wait">Check your bank for pending or unmatched transfers, record any receipts, then confirm. A missing bank entry alone must never lead to an accusation.</div><button class="pri" data-act="confirmshort" ${!fresh(t) || holds.length ? 'disabled' : ''}>Confirm shortfall of ${gbp(b)}</button>${!fresh(t) ? '<p class="note">Reconcile on the Account tab first.</p>' : ''}${holds.length ? '<p class="note">Clear the hold first.</p>' : ''}` : ''}
   ${b > 0 && t.rec.state !== 'unmatched' ? `<h3 style="margin-top:14px">Supportive message</h3><textarea id="d-msg" aria-label="Message draft" readonly style="min-height:150px">${h(supportiveMessage(t))}</textarea>
    ${block.length ? `<div class="gate"><b>Cannot send now:</b><ul>${block.map(x => '<li>' + h(x) + '</li>').join('')}</ul></div>` : '<div class="gate ok">Checks passed: reconciled, no holds, safe hours, contact allowed. They run again immediately before dispatch.</div>'}
    <div class="row"><button class="pri" data-act="sendmsg" ${block.length ? 'disabled' : ''}>Send by ${h(t.tenant.channel)}</button><button data-act="copy" data-src="d-msg">Copy</button>${sent && !t.rec.allowRepeat ? '<button class="ghost" data-act="allowrepeat">Record review to allow one more</button>' : ''}</div>
    <p class="note">Messages wait briefly in a queue. Opening a hold, a payment that clears the balance or leaving safe hours cancels a queued message. Sent, delivered, failed and replied are recorded separately.</p>` : ''}
   ${t.rec.msgs.length ? `<ul class="log">${t.rec.msgs.map(m => `<li><time>${fT(m.t)}</time>${h(m.status)}</li>`).join('')}</ul>${t.rec.msgs.some(m => m.status === 'sent') ? '<div class="row"><button class="ghost" data-act="msgstatus" data-s="delivered">Record delivered</button><button class="ghost" data-act="msgstatus" data-s="failed">Record failed</button><button class="ghost" data-act="msgstatus" data-s="replied">Record reply</button></div>' : ''}` : ''}
  </div>
  <div class="panel"><h2>Payment plan</h2><p>Current rent continues, plus a fixed monthly extra off the arrears. Either side can propose. A counteroffer replaces the older version, and only the other party can accept the current one. No interest and no new debt.</p>${planPanel(t, 'owner')}</div>
  <div class="panel"><h2>Universal Credit</h2>${ucPanel(t)}</div>`;
}
function planPreview(t, base, extra, first) {
  const s = schedule(base, extra, first), last = s[s.length - 1], full = s.filter(i => i.amt === extra).length, odd = last && last.amt !== extra;
  if (!s.length) return '';
  return `<p>Baseline ${gbp(base)}: <b>${full} × ${gbp(extra)}</b>${odd ? ` and <b>one ${gbp(last.amt)}</b>` : ''}. Monthly commitment <b>${gbp(t.rent + extra)}</b>${odd ? `, then ${gbp(t.rent + last.amt)} in the final month` : ''}, then ${gbp(t.rent)}. Completes <b>${fD(last?.d)}</b> if ongoing rent is paid.</p>`;
}
function planPanel(t, side, readOnly = false) {
  const p = curPlan(t), b = bal(t);
  let out = '';
  if (p) {
    const other = p.by !== side;
    out += `<div class="gate ${['accepted', 'completed'].includes(p.status) ? 'ok' : 'wait'}">Version ${p.v}, proposed by the ${p.by === 'owner' ? 'landlord' : 'tenant'}: <b>${gbp(p.extra)} a month extra</b> from ${fD(p.first)}, review ${fD(p.review)}. Status: <b>${p.status}</b>.</div>`;
    if (p.status === 'proposed') {
      out += planPreview(t, Math.max(0, b), p.extra, p.first);
      if (!readOnly) out += `<div class="row">${other ? `<button class="pri" data-act="planaccept" data-v="${p.v}">Accept version ${p.v}</button>` : '<span class="note">Waiting for the other party.</span>'}<button data-act="planpropose" data-side="${side}">${other ? 'Counteroffer' : 'Change my proposal'}</button>${!other ? `<button class="ghost" data-act="planwithdraw" data-v="${p.v}">Withdraw</button>` : ''}</div>`;
    }
    if (p.status === 'accepted') {
      const g = planProgress(t, p);
      out += `<p>Agreed ${fD(p.acceptedAt)} on a baseline of ${gbp(p.baseline)}. Paid towards the plan: <b>${gbp(g.toPlan)}</b>. Remaining: <b>${gbp(g.remaining)}</b>. Expected by today: ${gbp(g.expected)}.${g.newUnpaid ? ` <span class="t-red">New unpaid rent since agreement: ${gbp(g.newUnpaid)}. Review the schedule.</span>` : ''}</p>
       ${g.behind ? `<div class="gate">An instalment is behind. Open a review and offer revised terms.</div>${side === 'owner' && !readOnly && t.rec.state !== 'review' ? '<button class="pri" data-act="planreview">Open review</button>' : ''}` : ''}
       <details><summary>Agreement text (both parties get a copy)</summary><textarea id="d-agree-${side}" readonly>${h(agreementText(t, p))}</textarea><button data-act="copy" data-src="d-agree-${side}">Copy</button></details>`;
    }
    if (p.status === 'completed') out += '<p class="t-ok">Plan completed. Arrears cleared.</p>';
  }
  if (!readOnly && (!p || p.status === 'completed' || (p.status === 'accepted' && t.rec.state === 'review')) && b > 0 && t.status === 'active') out += `<div class="row"><button class="pri" data-act="planpropose" data-side="${side}">${p ? 'Propose revised terms' : 'Propose a plan'}</button></div>`;
  if (!p && b <= 0) out += '<p class="note">No arrears, so no plan is needed.</p>';
  const old = t.plans.filter(x => x !== p);
  if (old.length) out += `<details><summary>Earlier versions (${old.length})</summary><ul class="log">${old.map(x => `<li>v${x.v} by ${x.by === 'owner' ? 'landlord' : 'tenant'}: ${gbp(x.extra)} a month from ${fD(x.first)} · ${x.status}</li>`).join('')}</ul></details>`;
  return out;
}
function ucPanel(t) {
  const u = t.uc || {}, b = bal(t), two = b >= t.rent * 2, dwp = -t.entries.filter(e => e.type === 'receipt' && /DWP/i.test(e.src)).reduce((a, e) => a + e.p, 0);
  if (!u.relevant) return `<p>Not marked as relevant. If the tenant claims Universal Credit, DWP can pay housing costs to you (managed payment) and deduct for existing arrears.</p><button data-act="ucon">Mark Universal Credit as relevant</button>`;
  return `<p>Managed payments cover ongoing housing costs. Deductions recover existing arrears. They are separate requests. Two months' arrears is one DWP request route. Check the other criteria in current DWP guidance.</p>
   ${two ? `<div class="gate ok">Arrears are ${gbp(b)}, at least 2 months' rent. The two-month route is available.</div>` : `<div class="gate wait">Arrears are ${gbp(Math.max(0, b))}. The two-month route opens at ${gbp(t.rent * 2)}.</div>`}
   <textarea id="d-uc" aria-label="DWP worksheet" readonly style="min-height:200px">${h(ucWorksheet(t))}</textarea>
   <div class="row"><button data-act="copy" data-src="d-uc">Copy</button><button class="pri" data-act="ucrecord">Record request and decision</button><button class="ghost" data-act="ucoff">Not relevant</button></div>
   <p>Submitted: <b>${fD(u.submitted)}</b>${u.ref ? ' · ref ' + h(u.ref) : ''} · Decision: <b>${h(u.decision || 'none')}</b>${u.expected ? ' · expected ' + gbp(u.expected) + ' a month' : ''}</p>
   <p>Actual DWP receipts recorded: <b>${gbp(dwp)}</b>.${u.decision === 'approved' && u.expected ? ` Remaining monthly rent shortfall after DWP: <b>${gbp(Math.max(0, t.rent - u.expected))}</b>.` : ''} Never assume the full contractual rent will be covered.</p>
   ${u.decision === 'declined' ? '<div class="gate">DWP declined. Return to support: talk to the tenant about a plan and independent advice.</div>' : ''}`;
}
function tEvidence(t) {
  return `<div class="panel"><h2>Evidence</h2><p>Every item shows why it applies and who checks it. A missing, overdue or unexplained item blocks possession clearance. Statutory bars stop most possession claims. Statutory duties are product precautions for clearance; missing ones can lead to fines or counterclaims.</p>
   ${EVID.map(([k, l, kind, why]) => { const e = t.evidence[k] || {}, st = evStatus(t, k); return `<details><summary><b>${h(l)}</b><span class="tag ${evTag[st][1]}">${evTag[st][0]}</span><span class="tag ${kind === 'Statutory bar' ? 't-red' : 't-mute'}">${kind}</span></summary>
    <p class="note">${h(why)}</p><p>${e.applies === false ? 'Not applicable: ' + h(e.basis) : `Reference: <b>${h(e.ref || 'none')}</b> · given ${fD(e.delivered)} · review ${fD(e.review)} · checked by ${h(e.verifier || 'nobody')} · responsible: ${h(e.owner || 'owner')}`}</p>
    ${e.review && e.applies !== false ? `<p class="note">Reminders: ${[30, 7, 1].map(n => fD(addDays(e.review, -n))).join(', ')}.</p>` : ''}
    ${e.history?.length ? `<p class="note">Superseded proof kept: ${e.history.map(x => h(x.ref) + ' (review ' + fD(x.review) + ')').join('; ')}</p>` : ''}
    <button data-act="evedit" data-k="${k}">Update</button></details>`; }).join('')}</div>`;
}
function tActivity(t) {
  const list = (t.audit || []).slice().reverse();
  return `<div class="panel"><h2>Activity</h2><p class="note">Every action with who did it and when. Internal entries never reach the tenant.</p><ul class="log">${list.map(a => `<li><time>${fT(a.t)}</time><b>${h(a.actor)}</b>: ${h(a.text)} <span class="tag ${a.vis === 'shared' ? 't-ok' : 't-mute'}">${a.vis === 'shared' ? 'Shared with tenant' : 'Internal'}</span></li>`).join('') || '<li>No activity.</li>'}</ul></div>`;
}

/* =============== possession =============== */
function tPossession(t) {
  const L = t.legal, g = g8(t), blocks = legalBlocks(t), nd = curDraft(t, 'notice'), cd = curDraft(t, 'claim'), exp = expiry(t), o = L.outcome, E = L.enf || {};
  const sec = (on, html) => `<div class="panel ${on ? '' : 'off'}">${html}</div>`;
  let out = `<div class="banner info" style="margin-top:16px">Possession is a last resort and runs only through authorised people. RentWatch prepares working notes and records dated external evidence. It never serves notices, files claims or carries out evictions, and there is no bulk action. A tenant can settle or surrender at any stage.</div>`;
  out += sec(true, `<h2>1. Ground 8 review</h2><p>Ground 8 needs at least 3 months' rent unpaid both when the notice is served and at the hearing. Rent unpaid only because of a qualifying delay in a benefit payment is excluded. Fees never count.</p>
   <div class="scroll"><table><tbody><tr><td>Contractual balance</td><td class="num">${gbp(g.b)}</td></tr><tr><td>Less confirmed benefit-delay exclusion${L.excl?.ev ? ' (' + h(L.excl.ev) + ')' : ''}</td><td class="num">−${gbp(g.ex)}</td></tr><tr><td><b>Qualifying unpaid rent</b></td><td class="num"><b>${gbp(g.q)}</b></td></tr><tr><td>Three months' rent</td><td class="num">${gbp(g.thr)}</td></tr></tbody></table></div>
   <p>Reviewer: <b>${L.reviewer ? h(L.reviewer.name) + ', ' + h(L.reviewer.role) : 'not assigned'}</b>${L.reviewer?.accessUntil ? ` <span class="note">(case access until ${fT(L.reviewer.accessUntil)})</span>` : ''}</p>
   <div class="row"><button data-act="reviewer">${L.reviewer ? 'Change reviewer' : 'Assign reviewer'}</button><button class="ghost" data-act="excl">Record benefit exclusion</button><label class="cb" style="margin:0"><input type="checkbox" data-act="benunk" ${L.benefitUnknown ? 'checked' : ''}> Benefit or allocation status unknown</label></div>
   ${blocks.length ? `<div class="gate"><b>Not cleared. Blocking reasons:</b><ul>${blocks.map(([r, w]) => `<li>${h(r)} <span class="note">Responsible: ${h(w)}</span></li>`).join('')}</ul></div>` : '<div class="gate ok">Cleared for a notice worksheet. This is reassessed on every change.</div>'}`);
  out += sec(!blocks.length || nd, `<h2>2. Notice worksheet (Form 3A)</h2><p>Each version is bound to the ledger revision. Approval is for one version only and lapses if the account changes.</p>
   ${nd ? `<p>Version ${nd.v}, created ${fT(nd.t)}, ledger revision ${nd.rev}${nd.rev !== t.rev ? ' <span class="t-red">(stale: the account has changed)</span>' : ''}. ${nd.approved ? `Approved by ${h(nd.approved.by)} ${fT(nd.approved.t)}${nd.rev !== t.rev ? ' <span class="t-red">(approval revoked)</span>' : ''}.` : 'Not approved.'}</p><textarea id="d-notice" readonly aria-label="Notice worksheet">${h(noticeText(t, nd))}</textarea><div class="row"><button data-act="copy" data-src="d-notice">Copy</button></div>` : ''}
   <div class="row"><button class="pri" data-act="draft" data-k="notice" ${blocks.length || L.service ? 'disabled' : ''}>${nd ? 'Create new version' : 'Create worksheet'}</button>${nd && !approvedNow(t, 'notice') && nd.rev === t.rev && !L.service ? `<button data-act="approve" data-v="${nd.v}" ${!L.reviewer || blocks.length ? 'disabled' : ''}>Reviewer approves version ${nd.v}</button>` : ''}</div>`);
  out += sec(approvedNow(t, 'notice') || L.service, `<h2>3. Service</h2><p>Record how the authorised person served the notice. Creating a draft is never service.</p>
   ${L.service ? `<div class="gate ok">Served ${fD(L.service.d)} by ${h(L.service.method)} on ${h(L.service.recipient)}. Evidence: ${h(L.service.ev)}. Four-week period ends <b>${fD(exp)}</b>.</div>` : ''}
   <button data-act="ev-service" ${!approvedNow(t, 'notice') || L.service || activeHolds(t).length ? 'disabled' : ''}>Record service</button>`);
  const fileOK = canFile(t);
  out += sec(L.service, `<h2>4. Claim pack and filing</h2><p>Standard possession claim: form N5 with N119 particulars, or Possession Claim Online if suitable. Ask for a money judgment and, for speed, permission to transfer enforcement to the High Court. An authorised person files and signs the statement of truth.</p>
   ${L.service && exp > T0() ? `<div class="gate wait">Too early: the notice period ends ${fD(exp)}.</div>` : ''}${L.service && !g.ok && !L.filing ? '<div class="gate">Qualifying arrears are below 3 months. Clearance withdrawn: refer to your reviewer. Grounds are never switched automatically.</div>' : ''}
   ${cd ? `<p>Claim pack version ${cd.v}, ledger revision ${cd.rev}${cd.rev !== t.rev ? ' <span class="t-red">(stale: rebuild)</span>' : ''}.</p><textarea id="d-claim" readonly aria-label="Claim pack">${h(claimText(t, t.audit))}</textarea><div class="row"><button data-act="copy" data-src="d-claim">Copy</button></div>` : ''}
   ${L.filing ? `<div class="gate ok">Filed ${fD(L.filing.d)} at ${h(L.filing.court)}, claim ${h(L.filing.ref)} (${h(L.filing.route)}). Transfer to the High Court requested: ${L.filing.hc ? 'yes' : 'no'}.</div>` : ''}
   <div class="row"><button data-act="draft" data-k="claim" ${!fileOK && !L.filing ? 'disabled' : ''}>${cd ? 'Rebuild claim pack' : 'Build claim pack'}</button><button class="pri" data-act="ev-filing" ${!fileOK || !cd || cd.rev !== t.rev ? 'disabled' : ''}>Record filing</button></div>`);
  out += sec(L.filing, `<h2>5. Hearing and order</h2>
   ${L.filing ? `<p>Hearing: <b>${fD(L.hearing?.d)}</b>${L.hearing?.recheck ? ` · retested ${fT(L.hearing.recheck.t)}: ${gbp(L.hearing.recheck.q)} qualifying, ${L.hearing.recheck.ok ? '<span class="t-ok">threshold met</span>' : '<span class="t-red">below threshold</span>'}${L.hearing.recheck.rev !== t.rev ? ' <span class="t-red">(account changed since: retest)</span>' : ''}` : ''}</p>` : ''}
   ${o ? `<div class="gate ${o.type === 'outright' ? 'ok' : 'wait'}">Outcome: <b>${h(o.type)}</b> on ${fD(o.d)}${o.leaveBy ? ', tenant to leave by ' + fD(o.leaveBy) : ''}${o.terms ? '. Terms: ' + h(o.terms) : ''}${o.type === 'suspended' ? (o.breachConfirmed ? '. Breach confirmed by reviewer.' : '. Terms maintained, so enforcement is not available.') : ''}</div>` : ''}
   <div class="row"><button data-act="ev-hearing" ${!L.filing || o ? 'disabled' : ''}>Set hearing date</button><button data-act="ev-retest" ${!L.filing || o ? 'disabled' : ''}>Retest arrears before hearing</button><button class="pri" data-act="ev-outcome" ${!L.filing || o ? 'disabled' : ''}>Record outcome</button>${o?.type === 'suspended' && !o.breachConfirmed ? '<button class="ghost" data-act="ev-breach">Record breach after fresh review</button>' : ''}${o && ['dismissed', 'withdrawn'].includes(o.type) ? '<button class="ghost" data-act="ev-close">Close claim and start fresh review</button>' : ''}</div>`);
  const route = E.route || 'county', steps = enfSteps(route), stepsDone = steps.every(([k]) => E[k]), ckOK = enfChecksOK(E), live = enfLive(t);
  const nextStep = steps.findIndex(([k]) => !E[k]);
  out += sec(enfReady(t) || E.confirmed, `<h2>6. Enforcement</h2>
   <p>Before enforcement, confirm the order is enforceable, the deadline has passed, the tenant is still in occupation, and nothing stays or appeals it. The County Court bailiff is the default route. A High Court Enforcement Officer is usually faster, but needs a documented transfer, permission and a writ.</p>
   ${o?.type === 'suspended' && !o.breachConfirmed ? '<div class="gate">A suspended order with maintained terms cannot reach enforcement.</div>' : ''}
   ${o?.type === 'outright' && o.leaveBy >= T0() ? `<div class="gate wait">The tenant has until ${fD(o.leaveBy)} to leave.</div>` : ''}
   ${E.stay ? '<div class="gate"><b>Stay recorded.</b> Everything is frozen until the stay is lifted.</div>' : ''}
   <div class="seg" role="group" aria-label="Route" style="max-width:520px"><button type="button" data-act="route" data-r="county" aria-pressed="${route === 'county'}" ${!live ? 'disabled' : ''}>County Court bailiff</button><button type="button" data-act="route" data-r="high" aria-pressed="${route === 'high'}" ${!live ? 'disabled' : ''}>High Court officer (faster)</button></div>
   ${[['ck_enf', 'Order is enforceable and the deadline has passed'], ['ck_occ', 'Tenant is still in occupation'], ['ck_nostay', 'No stay or appeal affects enforcement']].map(([k, l]) => `<label class="cb"><input type="checkbox" data-act="enfck" data-k="${k}" ${E[k] ? 'checked' : ''} ${!live ? 'disabled' : ''}> ${l}</label>`).join('')}
   <ul class="log">${steps.map(([k, l, f], i) => `<li>${E[k] ? '<span class="t-ok">Done</span>' : '<span class="t-mute">To do</span>'} · ${h(l)}${E[k] ? ' · ' + h(E[k]) : ''} ${!E[k] ? `<button class="link" data-act="enfstep" data-k="${k}" data-l="${h(l)}" data-f="${h(f)}" ${!live || !ckOK || i !== nextStep ? 'disabled' : ''}>Record</button>` : ''}</li>`).join('')}</ul>
   ${E.appt ? `<p>${route === 'high' ? 'Officer' : 'Bailiff'}: <b>${h(E.officer)}</b> · appointment <b>${fD(E.appt)}</b> · notice evidence ${h(E.apptNotice)}</p>` : ''}
   <div class="row"><button data-act="ev-appt" ${!live || !stepsDone || !ckOK || E.appt ? 'disabled' : ''}>Record officer and appointment</button><button class="pri" data-act="ev-confirm" ${!E.appt || E.stay || E.confirmed ? 'disabled' : ''}>Record officer's confirmation of possession</button><button class="ghost" data-act="stay" ${!enfReady(t) || E.confirmed ? 'disabled' : ''}>${E.stay ? 'Lift stay' : 'Record a stay'}</button></div>
   ${E.confirmed ? `<div class="gate ok">Possession confirmed by ${h(E.officer)} on ${fD(E.confirmed.d)}. Evidence ${h(E.confirmed.ev)}.</div>` : ''}
   ${E.officer || E.transfer || E.warrant ? `<details><summary>Enforcement record</summary><textarea id="d-enf" readonly aria-label="Enforcement record">${h(enfText(t))}</textarea><button data-act="copy" data-src="d-enf">Copy</button></details>` : ''}`);
  out += sec(true, `<h2>7. Return and closure</h2><p>A tenant can surrender voluntarily at any time. An order alone never closes a tenancy: only a verified return does.</p>
   ${L.surrender ? `<div class="gate ok">Voluntary surrender recorded ${fD(L.surrender.d)} (${h(L.surrender.ev)}).</div>` : ''}
   ${t.ret ? `<div class="gate ok">Return verified ${fD(t.ret.d)}. Charges stopped. Final balance ${gbp(bal(t))}.</div><textarea id="d-final" readonly aria-label="Final statement">${h(finalStatement(t))}</textarea><div class="row"><button data-act="copy" data-src="d-final">Copy final statement</button>${t.status !== 'archived' ? '<button data-act="ev-archive">Archive tenancy</button>' : ''}</div>`
    : `<div class="row"><button class="ghost" data-act="ev-surrender" ${L.surrender || E.confirmed || t.status !== 'active' ? 'disabled' : ''}>Record voluntary surrender</button><button class="pri" data-act="ev-return" ${!(E.confirmed || L.surrender) ? 'disabled' : ''}>Verify return</button></div>`}`);
  return out;
}

/* =============== tenant =============== */
function renderTenantShell(u) {
  $('nav').innerHTML = '';
  $('who').innerHTML = `<span>${h(u.name)} · tenant</span><button class="ghost" data-act="signout">Sign out</button>`;
  $('app').innerHTML = S.tenancy ? vTenantHome(S.tenancy) : '<p>Your tenancy is not available.</p>';
  labelStacks();
}
function vTenantHome(t, preview = false) {
  const b = bal(t), rows = ledgerRows(t), ended = t.status === 'returned' || t.status === 'archived';
  const shared = (t.audit || []).slice().reverse();
  const TL = { charge: 'Rent due', receipt: 'Payment received', reversal: 'Correction', opening: 'Opening balance' };
  const dis = preview ? 'disabled' : '';
  return `<div class="top"><div><h1>Your rent account</h1><p class="note" style="font-size:15px">${h(t.address)} · landlord ${h(t.orgName)}</p></div>${!preview ? `<a href="${tPath(t, '/statement.csv')}">Download statement (CSV)</a>` : ''}</div>
   ${ended ? `<div class="banner info">Your tenancy has ended. Your access is limited to your final statement.</div>` : ''}
   ${t.holdActive ? `<div class="banner info">Your landlord is checking something you raised. Reminders are paused until it is resolved.</div>` : ''}
   <div class="figs"><div class="fig ${b > 0 ? 'alert' : ''}"><b>${b < 0 ? gbp(-b) + ' credit' : gbp(b)}</b><span>${b > 0 ? 'Our statement shows outstanding' : 'You are up to date'}</span></div><div class="fig"><b>${gbp(t.rent)}</b><span>Monthly rent</span></div><div class="fig"><b>${ended ? 'Ended' : fD(nextDue(t))}</b><span>Next rent due</span></div></div>
   ${!ended ? `<div class="row"><button class="pri" data-act="t-paid" ${dis}>I've paid</button><button data-act="t-dispute" ${dis}>Something looks wrong</button><button data-act="t-help" ${dis}>Ask for help</button></div>` : ''}
   ${ended && t.ret ? `<div class="panel"><h2>Final statement</h2><textarea id="d-tfinal" readonly aria-label="Final statement">${h(finalStatement(t))}</textarea></div>` : ''}
   <div class="panel"><h2>Statement</h2><div class="scroll"><table class="stack"><thead><tr><th>Date</th><th>Item</th><th class="num">Amount</th><th class="num">Balance</th></tr></thead><tbody>
   ${!ended ? `<tr class="sched"><td>${fD(nextDue(t))}</td><td>Scheduled rent, not yet due</td><td class="num">${gbp(t.rent)}</td><td></td></tr>` : ''}
   ${rows.slice(0, 24).map(e => `<tr class="${e.reversed ? 'rev' : ''}"><td>${fD(e.d)}</td><td>${TL[e.type]}</td><td class="num">${e.p < 0 ? '−' + gbp(-e.p) : gbp(e.p)}</td><td class="num">${gbp(e.run)}</td></tr>`).join('')}</tbody></table></div>${rows.length > 24 ? '<p class="note">Showing the latest 24 entries. Download the statement for the full history.</p>' : ''}</div>
   ${!ended ? `<div class="panel"><h2>Repayment plan</h2><p>You can suggest what you can afford alongside your rent. Your landlord sees the same figures.</p>${planPanel(t, 'tenant', preview)}</div>` : ''}
   <div class="panel"><h2>Free, independent help</h2><p>These services are free, confidential and not connected to your landlord.</p><ul>${ADVICE.map(([n, u, ph]) => `<li><a href="${u}" rel="noopener noreferrer">${n}</a>${ph ? ' · ' + ph : ''}</li>`).join('')}</ul><p>If you get Universal Credit, you can ask for your housing costs to be paid to your landlord. If you are in a debt respite scheme such as Breathing Space, tell us and contact will pause.</p></div>
   ${!ended ? `<div class="panel"><h2>How we contact you</h2><p>Channel: <b>${h(t.tenant.channel)}</b> · format: <b>${h(t.tenant.format)}</b></p><button data-act="t-contact" ${dis}>Change contact preferences</button></div>` : ''}
   <div class="panel"><h2>Messages and updates</h2><ul class="log">${shared.map(a => `<li><time>${fT(a.t)}</time>${h(a.text)}</li>`).join('') || '<li>No messages.</li>'}</ul></div>`;
}

/* =============== evidence overview =============== */
function vEvidence() {
  const list = S.tenancies.filter(t => t.status === 'active'), f = ui.evf || 'all', rows = [];
  list.forEach(t => EVID.forEach(([k, l, kind]) => { const st = evStatus(t, k); if (f === 'all' || f === st) rows.push({ t, k, l, kind, st, e: t.evidence[k] || {} }); }));
  const ord = { overdue: 0, missing: 1, upcoming: 2, verified: 3, 'n/a': 4 };
  rows.sort((a, b) => ord[a.st] - ord[b.st]);
  return `<div class="top"><div><h1>Evidence</h1><p class="note">Every compliance item across your active tenancies, with who is responsible and who checks it.</p></div></div>
   <div class="seg" role="group" aria-label="Filter" style="margin-top:16px;max-width:640px">${[['all', 'All'], ['missing', 'Missing'], ['overdue', 'Overdue'], ['upcoming', 'Upcoming'], ['verified', 'Verified']].map(([k, l]) => `<button type="button" data-act="evf" data-f="${k}" aria-pressed="${f === k}">${l}</button>`).join('')}</div>
   <div class="scroll"><table class="stack"><thead><tr><th>Property</th><th>Item</th><th>Status</th><th>Review</th><th>Responsible</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>
   ${rows.map(r => `<tr><td>${h(r.t.address)}</td><td>${h(r.l)}<br><span class="note">${r.kind}</span></td><td><span class="tag ${evTag[r.st][1]}">${evTag[r.st][0]}</span></td><td>${r.e.applies === false ? '' : fD(r.e.review)}</td><td>${h(r.e.owner || 'Owner')}${r.e.verifier ? '<br><span class="note">Checked by ' + h(r.e.verifier) + '</span>' : ''}</td><td><button class="link" data-act="evedit" data-k="${r.k}" data-tid="${r.t.id}">Update</button></td></tr>`).join('') || '<tr><td colspan="6">Nothing matches this filter.</td></tr>'}</tbody></table></div>`;
}

/* =============== billing =============== */
function vBilling() {
  const b = org().billing, act = S.tenancies.filter(t => t.status === 'active').length;
  const label = { trial: b.trialEnds < T0() ? 'Trial ended' : 'Free trial', pending: 'Payment pending', active: 'Active', past_due: 'Payment failed', grace_over: 'Inactive', cancelling: 'Cancels at period end', cancelled: 'Cancelled' }[b.state];
  const sim = S.demo;
  return `<div class="top"><div><h1>Billing</h1><p class="note">Your subscription is separate from rent. Tenants never pay. Ending a subscription never ends a tenancy or erases an order.</p></div></div>
   <div class="figs"><div class="fig"><b>£15</b><span>a month, up to ${LIMIT} active tenancies</span></div><div class="fig"><b>${act}/${LIMIT}</b><span>Active tenancies</span></div><div class="fig ${['past_due', 'grace_over'].includes(b.state) ? 'alert' : ''}"><b>${label}</b><span>${b.state === 'trial' ? 'Trial ends ' + fD(b.trialEnds) : b.state === 'past_due' ? 'Grace period ends ' + fD(b.graceEnds) : b.periodEnd ? 'Period ends ' + fD(b.periodEnd) : ''}</span></div></div>
   <div class="panel"><h2>Plan</h2><p>14-day free trial, then £15 a month. Renews monthly until you cancel. Cancel any time, effective at the end of the paid month. No percentage of arrears, late fees or eviction referral fees. Legal and court costs are quoted separately.</p>
   <div class="row">
    ${['trial', 'cancelled', 'grace_over'].includes(b.state) ? '<button class="pri" data-act="checkout">Start subscription</button>' : ''}
    ${b.state === 'pending' ? `<span class="tag t-warn">Pending: waiting for confirmation from the payment provider</span>${sim ? '<button data-act="provider" data-e="paid">Simulate provider confirmation</button>' : ''}` : ''}
    ${b.state === 'active' ? `<button data-act="bcancel">Cancel at period end</button>${sim ? '<button class="ghost" data-act="provider" data-e="failed">Simulate failed renewal</button>' : ''}` : ''}
    ${b.state === 'cancelling' ? '<button class="pri" data-act="breact">Reactivate</button>' : ''}
    ${b.state === 'past_due' && sim ? '<button class="pri" data-act="provider" data-e="paid">Update payment and retry</button><button class="ghost" data-act="provider" data-e="graceover">Simulate grace period ending</button>' : ''}
   </div><p class="note">${sim ? 'Demo server: checkout and payment provider events are simulated, signed and checked like real ones. ' : ''}RentWatch never stores card details.</p></div>
   <div class="panel"><h2>Invoices</h2><ul class="log">${b.invoices.slice().reverse().map(i => `<li><time>${fD(i.d)}</time>${gbp(i.amt)} · ${h(i.status)} · ${h(i.id)}</li>`).join('') || '<li>No invoices yet.</li>'}</ul></div>
   <div class="panel"><h2>Account security</h2><p>Signed in as ${h(me().email)}. Two-step sign-in is on.</p><button data-act="signoutall">Sign out on all devices</button></div>`;
}

/* =============== guide =============== */
function vGuide() {
  const bars = [['Arrears reach 3 months', 13, '3 months', 1], ['Section 8 notice period', 4.3, '4 weeks'], ['Claim to possession order', 11, '2 to 3 months'], ['County Court bailiff wait', 26, '4 to 8 months', 1], ['High Court officer instead', 4, 'about 1 month']];
  const risks = [['Wrong balance or harassment', 'Reconciliation, contact limits, immediate suppression and human review', 'Operations'], ['Outdated forms or unlawful eviction', 'Versioned legal rules, professional sign-off, no automatic service', 'Legal'], ['Tenant exclusion or coercion', 'Accessible alternatives, independent advice, no benefit-based scoring', 'Product'], ['Sensitive data exposure', 'Minimal collection, scoped permissions, deletion schedule and incident drill', 'Security'], ['Low retention or high support costs', 'Measure second-cycle usage and support minutes by cohort', 'Founder'], ['Regulated activity', 'Advice on debt collection, repayment arrangements, litigation, data protection and billing before launch', 'Founder and counsel']];
  const src = [['Housing Act 1988, Schedule 2, Ground 8', 'https://www.legislation.gov.uk/ukpga/1988/50/schedule/2'], ['Form 3A legal wording for possession grounds', 'https://assets.publishing.service.gov.uk/media/69eb2006606c20d412163365/Form_3A_Legal_wording_for_possession_grounds.pdf'], ['Form 3A guidance for landlords', 'https://assets.publishing.service.gov.uk/media/69eb1f6b606c20d412163363/Form_3A_Guidance_for_landlords.pdf'], ['Rent arrears guidance', 'https://www.gov.uk/private-renting/rent-arrears'], ['DWP: Universal Credit and rented housing, guide for landlords', 'https://www.gov.uk/government/publications/universal-credit-and-landlords/universal-credit-and-rented-housing-guide-for-landlords'], ['DWP: landlord request for a managed payment or arrears deduction', 'https://www.gov.uk/government/publications/universal-credit-landlord-request-for-a-managed-payment-or-rent-arrears-deduction'], ['Written information for your tenant', 'https://www.gov.uk/guidance/tenancy-agreements-written-information-for-your-tenant'], ['The Renters’ Rights Act information sheet 2026', 'https://www.gov.uk/government/publications/the-renters-rights-act-information-sheet-2026'], ['Tenancy deposit protection', 'https://www.gov.uk/tenancy-deposit-protection'], ['Standard possession orders', 'https://www.gov.uk/evicting-tenants/standard-possession-orders'], ['If tenants do not follow a possession order', 'https://www.gov.uk/evicting-tenants/if-tenants-do-not-follow-a-possession-order']];
  return `<div class="guide"><section><h1>Steps a landlord can take today</h1>
   <div class="bars">${bars.map(b => `<div class="bar ${b[3] ? 'red' : ''}"><span>${b[0]}</span><div><span style="width:${(b[1] / 30 * 100).toFixed(1)}%">${b[2]}</span></div></div>`).join('')}</div>
   <p class="note">Indicative times when every step is done right. Check current court and enforcement timings with your adviser.</p>
   <ol><li><b>Assemble the record.</b> The agreement, rent schedule, statements, credits and payment references. Reconcile every disputed entry and separate fees from rent.</li>
   <li><b>Check safety first.</b> Check safe contact arrangements and any debt protections. If contact is permitted, send one private balance enquiry with a statement and free independent advice.</li>
   <li><b>Agree what is affordable.</b> Ask what the tenant can sustain alongside rent. Write down dates, amounts, review points and how either side can ask for changes. Give both parties a copy.</li>
   <li><b>Universal Credit.</b> If relevant, review the official managed payment criteria with the tenant. Track applications and actual receipts separately.</li>
   <li><b>Fix the paperwork.</b> Written information, deposit records, certificates, licensing and delivery proofs. Arrange missing checks with competent professionals. Never backdate evidence.</li>
   <li><b>For serious arrears, get housing advice</b> on the current ground, benefit delays, notice and court route. Keep proof of service, keep the account up to date, and never change the locks to force someone out.</li></ol></section>
   <section><h2>Main risks and who owns them</h2><div class="scroll"><table class="stack"><thead><tr><th>Risk</th><th>Control</th><th>Owner</th></tr></thead><tbody>${risks.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
   <p>The weakest assumption is that landlords reconcile promptly. A missing bank entry alone can produce a damaging false accusation, which is why RentWatch never contacts a tenant before the landlord confirms the shortfall.</p></section>
   ${S.demo ? `<section><h2>Try the possession example</h2><p>Open 12 Hawthorn Grove (£950 a month, £2,850 owed). On its Evidence tab, record future review dates for the six overdue checks. Then open Possession, assign a reviewer, and walk through worksheet, approval, service, filing, order, enforcement and return using fictional references. To get past the notice period today, record a service date at least 28 days ago.</p></section>` : ''}
   <section><h2>Sources</h2><ul>${src.map(([l, u]) => `<li><a href="${u}" rel="noopener noreferrer">${l}</a></li>`).join('')}</ul>
   <p class="note">Sources reviewed for the December 2026 design. Check current versions before use. Safeguards and prices are product proposals.</p></section></div>`;
}

/* =============== dialog =============== */
let onSave = null, lastFocus = null;
function modal(title, body, fn, ok = 'Save') {
  lastFocus = document.activeElement;
  $('dlg-h').textContent = title; $('dlg-body').innerHTML = body; $('dlg-body').oninput = null; $('dlg-err').textContent = ''; $('dlg-ok').textContent = ok; $('dlg-ok').disabled = false;
  onSave = fn; $('dlg').showModal();
  setTimeout(() => $('dlg-body').querySelector('input:not([type=checkbox]),select,textarea')?.focus(), 30);
}
function inviteDialog(code, expires) {
  modal('Invitation sent', `<p>Your tenant has been sent a single-use code. It expires ${fT(expires)}.</p>${S?.demo ? `<p class="note">Demo: no message is really sent. The code is <b>${h(code)}</b>. Sign out and choose “I have a tenant invite” to try it.</p>` : ''}`, async () => undefined, 'Done');
}
$('dlg-cancel').addEventListener('click', () => $('dlg').close());
$('dlg').addEventListener('close', () => lastFocus?.focus?.());
$('dlg-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (!onSave) return;
  $('dlg-ok').disabled = true;
  const r = await onSave();
  $('dlg-ok').disabled = false;
  if (typeof r === 'string') { $('dlg-err').textContent = r; return; }
  $('dlg').close();
});

/* =============== actions =============== */
const A = {};
A.signout = () => act(async () => { await api('POST', '/api/auth/signout'); S = null; ui.access = 'signin'; ui.preview = false; });
A.signoutall = () => act(async () => { await api('POST', '/api/auth/signout-all'); S = null; ui.access = 'signin'; }, 'Signed out on all devices');
A.resetdemo = () => modal('Reset the demo?', '<p>This deletes everything on this demo server and restores the fictional Leeds account.</p>', async () => {
  try { await api('POST', '/api/demo/reset'); S = null; ui.access = 'signin'; ui.view = 'portfolio'; render(); toast('Demo reset'); } catch (e) { return e.message; }
}, 'Reset');
A.resend = () => act(async () => {
  const r = await api('POST', '/api/auth/resend-verification');
  if (r.demo?.verifyToken) modal('Verification link sent', `<p>We sent a new link to ${h(me().email)}. Earlier links no longer work.</p>`, async () => {
    try { await api('POST', '/api/auth/verify', { token: r.demo.verifyToken }); await refresh(); toast('Email verified'); } catch (e) { return e.message; }
  }, 'Open link (demo)');
});
A.openverify = () => act(async () => { await api('POST', '/api/auth/verify', { token: A_.verifyToken }); A_.verifyToken = null; ui.access = 'signin'; render(); }, 'Email verified. Sign in to continue.');
A.invreject = () => act(async () => { await api('POST', '/api/invites/reject', { code: A_.code, postcode: A_.postcode }); A_.invite = null; ui.access = 'invite'; render(); }, 'Thanks. The invitation is cancelled and the landlord has been told.');
A.invite = () => act(async () => { const t = cur(); const r = await api('POST', tPath(t, '/invites')); await refresh(); inviteDialog(r.demo?.code, r.expires); });
A.newtenancy = () => act(async () => { const r = await api('POST', '/api/tenancies'); await refresh(); ui.step = 0; go('setup', { tid: r.id }); });
A.setupback = () => { const t = cur(); ui.step = Math.max(0, (ui.step ?? t.setupStep) - 1); render(); };
A.preview = () => { ui.preview = !ui.preview; render(); scrollTo(0, 0); };
A.receipt = () => {
  const t = cur(), key = newKey();
  modal('Record a receipt', `${fld('r-amt', 'Amount (£)', 'number', '', 'min="0.01" step="0.01" required')}${fld('r-d', 'Date cleared', 'date', T0(), 'required')}${fld('r-ref', 'Bank reference', 'text', t.ref)}${fld('r-src', 'Source', 'select', opts([['Owner-confirmed bank statement', 'Owner-confirmed bank statement'], ['DWP managed payment', 'DWP managed payment'], ['DWP arrears deduction', 'DWP arrears deduction'], ['Cash with receipt', 'Cash with receipt']], ''))}<p class="note">Match by tenancy, amount, reference and date. If you are not sure a payment belongs to this tenancy, do not record it here.</p>`,
    () => run(() => api('POST', tPath(t, '/entries'), { amount: val('r-amt'), date: val('r-d'), ref: val('r-ref'), source: val('r-src') }, { 'Idempotency-Key': key }), 'Receipt recorded'));
};
A.reconcile = () => act(() => api('POST', tPath(cur(), '/reconcile')), 'Reconciled');
A.reverse = b => {
  const t = cur(), e = t.entries.find(x => x.id === b.dataset.id);
  modal('Correct this entry', `<p>${fD(e.d)} · ${gbp(Math.abs(e.p))} · ${h(e.src)}</p><p>A linked correction reverses it. The original stays visible.</p>${fld('rv-why', 'Reason', 'text', '', 'required')}`,
    () => run(() => api('POST', tPath(t, `/entries/${e.id}/reverse`), { reason: val('rv-why') }), 'Correction added'));
};
A.hold = () => { const t = cur(); modal('Open a hold', `${fld('h-type', 'Reason', 'select', opts(HOLDS, 'dispute'))}${fld('h-why', 'Details', 'textarea', '', 'required')}`, () => run(() => api('POST', tPath(t, '/holds'), { type: val('h-type'), reason: val('h-why') }), 'Hold opened. Queued contact cancelled.')); };
A.clearhold = b => {
  const t = cur(), x = t.holds.find(y => y.id === b.dataset.id);
  modal('Clear this hold', `<p>${h(holdLabel(x.type))}: ${h(x.reason)}</p>${fld('ch-why', 'Reason for clearing', 'text', '', 'required')}${fld('ch-ev', 'Evidence reference', 'text', '', 'required')}${fld('ch-by', 'Authorised reviewer', 'text', me().name, 'required')}`,
    () => run(() => api('POST', tPath(t, `/holds/${x.id}/clear`), { reason: val('ch-why'), evidence: val('ch-ev'), reviewer: val('ch-by') }), 'Hold cleared'), 'Clear hold');
};
A.confirmshort = () => act(() => api('POST', tPath(cur(), '/shortfall/confirm')));
A.sendmsg = () => act(() => api('POST', tPath(cur(), '/messages')), 'Message queued. It is checked again before it goes.');
A.allowrepeat = () => { const t = cur(); modal('Allow one more message', fld('ar-why', 'Why another message is appropriate', 'text', '', 'required'), () => run(() => api('POST', tPath(t, '/messages/allow-repeat'), { reason: val('ar-why') }))); };
A.msgstatus = b => act(() => api('POST', tPath(cur(), '/messages/status'), { status: b.dataset.s }));
A.planpropose = b => {
  const t = cur(), side = b.dataset.side, base = Math.max(0, bal(t)), p = curPlan(t);
  modal(side === 'tenant' ? 'Suggest a repayment plan' : 'Propose a repayment plan', `<p>Arrears today: <b>${gbp(base)}</b>. Ongoing rent of ${gbp(t.rent)} continues.</p>${fld('pl-x', 'Monthly extra towards arrears (£)', 'number', '', 'min="1" step="1" required')}${fld('pl-f', 'First instalment', 'date', addDays(T0(), 14), 'required')}${fld('pl-r', 'Review date', 'date', addMonths(T0(), 3), 'required')}<div id="pl-prev" class="note" aria-live="polite"></div>`,
    () => run(() => api('POST', tPath(t, '/plans'), { extra: val('pl-x'), first: val('pl-f'), review: val('pl-r'), expectedVersion: p ? p.v : null }), 'Proposal sent'), 'Send proposal');
  $('dlg-body').oninput = () => { const x = pence(val('pl-x')); $('pl-prev').innerHTML = x > 0 ? planPreview(t, base, x, val('pl-f') || T0()) : ''; };
};
A.planaccept = b => act(() => api('POST', tPath(cur(), `/plans/${b.dataset.v}/accept`)), 'Agreement made');
A.planwithdraw = b => act(() => api('POST', tPath(cur(), `/plans/${b.dataset.v}/withdraw`)), 'Proposal withdrawn');
A.planreview = () => act(() => api('POST', tPath(cur(), '/plans/review')));
A.ucon = () => act(() => api('PUT', tPath(cur(), '/uc'), { relevant: true }));
A.ucoff = () => act(() => api('PUT', tPath(cur(), '/uc'), { relevant: false }));
A.ucrecord = () => {
  const t = cur(), u = t.uc;
  modal('Universal Credit request', `${fld('uc-type', 'Request type', 'select', opts([['managed', 'Managed payment of housing costs'], ['deduction', 'Deduction for existing arrears'], ['both', 'Both']], u.type))}${fld('uc-sub', 'Submitted on', 'date', u.submitted || '')}${fld('uc-ref', 'DWP reference', 'text', u.ref || '')}${fld('uc-fur', 'Further evidence requested', 'text', u.further || '')}${fld('uc-dec', 'Decision', 'select', opts([['none', 'Not submitted'], ['pending', 'Pending'], ['approved', 'Approved'], ['declined', 'Declined']], u.decision))}${fld('uc-exp', 'Expected monthly amount (£)', 'number', u.expected ? u.expected / 100 : '', 'min="0" step="0.01"')}<p class="note">Record actual DWP money as receipts on the Account tab. A request never counts as a payment.</p>`,
    () => run(() => api('PUT', tPath(t, '/uc'), { relevant: true, record: true, type: val('uc-type'), submitted: val('uc-sub'), ref: val('uc-ref'), further: val('uc-fur'), decision: val('uc-dec'), expected: amount('uc-exp') })));
};
A.evedit = b => {
  const t = b.dataset.tid ? tOf(b.dataset.tid) : cur(), k = b.dataset.k, [, l, kind, why] = EVID.find(x => x[0] === k), e = t.evidence[k] || { owner: me().name };
  modal('Update: ' + l, `<p class="note">${h(why)} (${kind})</p>${fld('e-app', 'Applies to this tenancy', 'select', opts([['1', 'Yes'], ['0', 'No']], e.applies === false ? '0' : '1'))}${fld('e-basis', 'If not applicable, why', 'text', e.basis || '')}${fld('e-ref', 'Certificate or reference', 'text', e.ref || '')}${fld('e-del', 'Given to tenant on', 'date', e.delivered || '')}${fld('e-rev', 'Next review or expiry', 'date', e.review || '')}${fld('e-ver', 'Independently checked by', 'text', e.verifier || '')}${fld('e-own', 'Responsible person', 'text', e.owner || me().name)}<p class="note">Never backdate evidence. The previous proof is kept.</p>`,
    () => run(() => api('PUT', tPath(t, `/evidence/${k}`), { applies: val('e-app') === '1', basis: val('e-basis'), ref: val('e-ref'), delivered: val('e-del'), review: val('e-rev'), verifier: val('e-ver'), owner: val('e-own') }), 'Evidence updated'));
};
A.evf = b => { ui.evf = b.dataset.f; render(); };
A.reviewer = () => { const t = cur(); modal('Assign a qualified reviewer', `${fld('rv-n', 'Name', 'text', t.legal.reviewer?.name || '', 'required')}${fld('rv-r', 'Role', 'text', t.legal.reviewer?.role || 'Housing solicitor', 'required')}<p class="note">Only a qualified reviewer can clear drafts for external use. Access is time-limited to this case.</p>`, () => run(() => api('PUT', tPath(t, '/legal/reviewer'), { name: val('rv-n'), role: val('rv-r') }))); };
A.excl = () => { const t = cur(); modal('Benefit delay exclusion', `<p>Rent unpaid only because of a qualifying delay in a benefit payment does not count towards Ground 8.</p>${fld('ex-a', 'Amount confirmed as attributable (£)', 'number', t.legal.excl?.amt ? t.legal.excl.amt / 100 : '', 'min="0" step="0.01"')}${fld('ex-e', 'Evidence', 'text', t.legal.excl?.ev || '')}`, () => run(() => api('PUT', tPath(t, '/legal/exclusion'), { amount: amount('ex-a'), evidence: val('ex-e') }))); };
A.benunk = b => act(() => api('PUT', tPath(cur(), '/legal/benefit-unknown'), { unknown: b.checked }));
A.draft = b => act(() => api('POST', tPath(cur(), '/drafts'), { kind: b.dataset.k }));
A.approve = b => act(() => api('POST', tPath(cur(), `/drafts/notice/${b.dataset.v}/approve`)), 'Approved');
// Legal milestones carry the stage the user was looking at, so a stale screen cannot move the case.
const legal = (t, type, data = {}) => api('POST', tPath(t, '/events'), { type, prior: legalStage(t), ...data });
const evModal = (title, body, type, collect, ok) => { const t = cur(); modal(title, body, () => run(() => legal(t, type, collect()), ok)); };
A['ev-service'] = () => { const t = cur(); evModal('Record service', `${fld('sv-d', 'Date served', 'date', T0(), 'required')}${fld('sv-m', 'Method', 'select', opts([['hand delivery', 'Hand delivery'], ['first class post', 'First class post'], ['email (agreed in writing)', 'Email (agreed in writing)']], ''))}${fld('sv-r', 'Served on', 'text', t.tenant.name, 'required')}${fld('sv-e', 'Evidence (for example N215 reference, photo)', 'text', '', 'required')}`, 'service', () => ({ date: val('sv-d'), method: val('sv-m'), recipient: val('sv-r'), evidence: val('sv-e') })); };
A['ev-filing'] = () => evModal('Record filing', `${fld('fl-c', 'Court', 'text', 'Leeds County Court', 'required')}${fld('fl-r', 'Claim reference', 'text', '', 'required')}${fld('fl-d', 'Date issued', 'date', T0(), 'required')}${fld('fl-rt', 'Route', 'select', opts([['PCOL', 'Possession Claim Online'], ['N5/N119', 'Paper N5 and N119']], 'PCOL'))}<label class="cb"><input type="checkbox" id="fl-hc" checked> Transfer to the High Court for enforcement requested in the claim</label>`, 'filing', () => ({ court: val('fl-c'), ref: val('fl-r'), date: val('fl-d'), route: val('fl-rt'), hc: chk('fl-hc') }));
A['ev-hearing'] = () => { const t = cur(); evModal('Hearing date', fld('hr-d', 'Hearing date', 'date', t.legal.hearing?.d || '', 'required'), 'hearing', () => ({ date: val('hr-d') })); };
A['ev-retest'] = () => act(() => legal(cur(), 'retest'), 'Arrears retested');
A['ev-outcome'] = () => evModal('Record the court outcome', `${fld('oc-t', 'Outcome', 'select', opts([['outright', 'Outright possession order'], ['suspended', 'Suspended possession order'], ['adjourned', 'Adjourned'], ['dismissed', 'Dismissed'], ['withdrawn', 'Withdrawn or settled']], 'outright'))}${fld('oc-d', 'Date', 'date', T0(), 'required')}${fld('oc-l', 'Tenant to leave by (outright order)', 'date', '')}${fld('oc-terms', 'Terms or directions', 'text', '')}${S.demo ? '<p class="note">Demo: to try enforcement today, give a leave-by date in the past.</p>' : ''}`, 'outcome', () => ({ outcome: val('oc-t'), date: val('oc-d'), leaveBy: val('oc-l'), terms: val('oc-terms') }));
A['ev-breach'] = () => { const t = cur(); evModal('Breach of suspended order', `${fld('br-e', 'Breach details and evidence', 'text', '', 'required')}${fld('br-r', 'Reviewer confirming the fresh review', 'text', t.legal.reviewer?.name || '', 'required')}`, 'breach', () => ({ evidence: val('br-e'), reviewer: val('br-r') })); };
A['ev-close'] = () => act(() => legal(cur(), 'close-claim'));
A.route = b => act(() => legal(cur(), 'route', { route: b.dataset.r }));
A.enfck = b => act(() => legal(cur(), 'check', { key: b.dataset.k, value: b.checked }));
A.enfstep = b => evModal(b.dataset.l, fld('es-v', b.dataset.f, 'text', '', 'required'), 'step', () => ({ key: b.dataset.k, evidence: val('es-v') }));
A['ev-appt'] = () => { const t = cur(); evModal('Officer and appointment', `${fld('ap-o', t.legal.enf?.route !== 'high' ? 'Bailiff or court' : 'High Court Enforcement Officer and firm', 'text', '', 'required')}${fld('ap-d', 'Appointment date', 'date', '', 'required')}${fld('ap-n', 'Evidence that the required notice was given', 'text', '', 'required')}`, 'appointment', () => ({ officer: val('ap-o'), date: val('ap-d'), evidence: val('ap-n') })); };
A['ev-confirm'] = () => { const t = cur(); evModal("Officer's confirmation", `<p>Last-minute checks: no stay, no appeal, no new hold.</p><label class="cb"><input type="checkbox" id="ec-ck"> Last-minute checks done</label>${fld('ec-d', 'Date possession taken', 'date', t.legal.enf?.appt && t.legal.enf.appt <= T0() ? t.legal.enf.appt : T0(), 'required')}${fld('ec-e', "Officer's confirmation reference", 'text', '', 'required')}`, 'confirm-possession', () => ({ lastChecks: chk('ec-ck'), date: val('ec-d'), evidence: val('ec-e') })); };
A.stay = () => act(() => legal(cur(), 'stay', { value: !cur().legal.enf?.stay }));
A['ev-surrender'] = () => evModal('Voluntary surrender', `${fld('vs-d', 'Date keys returned', 'date', T0(), 'required')}${fld('vs-e', 'Evidence (signed surrender, key receipt)', 'text', '', 'required')}`, 'surrender', () => ({ date: val('vs-d'), evidence: val('vs-e') }));
A['ev-return'] = () => { const t = cur(); evModal('Verify return of the property', `${fld('rt-d', 'Possession date', 'date', t.legal.enf?.confirmed?.d || t.legal.surrender?.d || T0(), 'required')}${fld('rt-k', 'Keys', 'text', 'All keys returned')}${fld('rt-i', 'Inventory', 'text', 'Check-out inventory completed')}${fld('rt-b', 'Belongings', 'text', 'None left')}${fld('rt-m', 'Meter readings', 'text', '')}${fld('rt-dep', 'Deposit scheme process', 'text', 'Claim raised with the scheme')}${fld('rt-f', 'Forwarding preference', 'text', 'Email')}`, 'return', () => ({ date: val('rt-d'), keys: val('rt-k'), inventory: val('rt-i'), belongings: val('rt-b'), meters: val('rt-m'), deposit: val('rt-dep'), forwarding: val('rt-f') }), 'Return verified'); };
A['ev-archive'] = () => act(() => legal(cur(), 'archive'), 'Archived');
A.copy = b => { const el = $(b.dataset.src), v = el.value; const fb = () => { el.select(); toast('Press Ctrl+C or Cmd+C to copy'); }; try { navigator.clipboard.writeText(v).then(() => toast('Copied'), fb); } catch { fb(); } };
A.checkout = () => modal('Start your subscription', '<p><b>£15 a month</b> for up to 5 active tenancies. Renews monthly. Cancel any time, effective at the end of the paid month. You will continue to a secure checkout run by our payment provider.</p>',
  () => run(async () => { const r = await api('POST', '/api/billing/checkout'); if (r.url) location.href = r.url; }, 'Checkout started. Waiting for the payment provider.'), 'Continue to checkout');
A.provider = b => act(async () => { const r = await api('POST', '/api/demo/billing-event', { type: b.dataset.e }); return r; }, r => r.duplicate ? 'Duplicate provider event ignored' : 'Provider event received');
A.bcancel = () => act(() => api('POST', '/api/billing/cancel'), () => 'Cancels on ' + fD(org().billing.periodEnd));
A.breact = () => act(() => api('POST', '/api/billing/reactivate'), 'Reactivated');
A['t-paid'] = () => { const t = cur(); modal("Tell us you've paid", `${fld('tp-a', 'Amount (£)', 'number', '', 'min="0.01" step="0.01" required')}${fld('tp-d', 'Date you paid', 'date', T0(), 'required')}${fld('tp-r', 'Reference you used', 'text', t.ref)}`, () => run(() => api('POST', tPath(t, '/tenant/report-payment'), { amount: val('tp-a'), date: val('tp-d'), ref: val('tp-r') }), 'Thanks. Your landlord will check, and reminders are paused.'), 'Send'); };
A['t-dispute'] = () => { const t = cur(); modal('Something looks wrong', fld('td-w', 'What looks wrong?', 'textarea', '', 'required'), () => run(() => api('POST', tPath(t, '/tenant/dispute'), { text: val('td-w') }), 'Sent. Reminders are paused while your landlord checks.'), 'Send'); };
A['t-help'] = () => { const t = cur(); modal('Ask for help', `<p>Free independent advice: StepChange 0800 138 1111, National Debtline 0808 808 4000, Citizens Advice 0800 144 8848.</p>${fld('th-k', 'What would help?', 'select', opts([['plan', 'I want to agree a repayment plan'], ['uc', 'I get Universal Credit and want rent paid direct'], ['protect', 'I am in Breathing Space or another debt protection'], ['unsafe', 'Please change how you contact me'], ['other', 'Something else']], 'plan'))}${fld('th-m', 'Message (optional)', 'textarea', '')}`, () => run(() => api('POST', tPath(t, '/tenant/help'), { kind: val('th-k'), message: val('th-m') }), 'Sent'), 'Send'); };
A['t-contact'] = () => { const t = cur(); modal('Contact preferences', `${fld('tc-ch', 'Channel', 'select', opts([['email', 'Email'], ['text', 'Text message'], ['post', 'Post']], t.tenant.channel))}${fld('tc-f', 'Format', 'select', opts([['standard', 'Standard'], ['large print', 'Large print'], ['easy read', 'Easy read'], ['translated', 'Translated']], t.tenant.format))}`, () => run(() => api('PUT', tPath(t, '/tenant/contact'), { channel: val('tc-ch'), format: val('tc-f') }), 'Saved')); };

/* =============== forms =============== */
const F = {};
const accessErr = e => toast(e.message);
F.signin = async () => {
  try {
    const r = await api('POST', '/api/auth/signin', { email: val('si-email'), password: $('si-pw').value });
    if (r.mfa) { A_.pending = r.pending; A_.mfaCode = r.demo?.code || null; ui.access = 'mfa'; render(); return; }
    ui.view = 'portfolio'; ui.preview = false; await refresh();
  } catch (e) { accessErr(e); }
};
F.mfa = async () => {
  try { await api('POST', '/api/auth/mfa', { pending: A_.pending, code: val('mfa-code') }); A_.pending = A_.mfaCode = null; ui.view = 'portfolio'; ui.preview = false; await refresh(); }
  catch (e) { accessErr(e); }
};
F.signup = async () => {
  try {
    const r = await api('POST', '/api/auth/signup', { name: val('su-name'), org: val('su-org'), email: val('su-email'), password: $('su-pw').value, terms: chk('su-terms'), privacy: chk('su-priv') });
    A_.email = r.email; A_.verifyToken = r.demo?.verifyToken || null; ui.access = 'verify'; render();
  } catch (e) { accessErr(e); }
};
F.recover = async () => {
  try { const r = await api('POST', '/api/auth/recover', { email: val('rc-email') }); A_.resetToken = r.demo?.resetToken || null; ui.access = 'recover-sent'; render(); }
  catch (e) { accessErr(e); }
};
F.reset = async () => {
  try { await api('POST', '/api/auth/reset', { token: A_.resetToken, password: $('rs-pw').value }); A_.resetToken = null; ui.access = 'signin'; render(); toast('Password changed. All sessions signed out.'); }
  catch (e) { accessErr(e); }
};
F.invite = async () => {
  try {
    const r = await api('POST', '/api/invites/check', { code: val('iv-code'), postcode: val('iv-pc') });
    A_.invite = r.invite; A_.code = val('iv-code'); A_.postcode = val('iv-pc'); ui.access = 'invite-confirm'; render();
  } catch (e) { accessErr(e); }
};
F['tenant-create'] = async () => {
  try { await api('POST', '/api/invites/accept', { code: A_.code, postcode: A_.postcode, email: val('tc-email'), password: $('tc-pw').value, terms: chk('tc-terms') }); A_ = { demo: A_.demo }; await refresh(); }
  catch (e) { accessErr(e); if (/valid|expired/.test(e.message)) { ui.access = 'invite'; render(); } }
};
F.setup = setupSave;

/* =============== events =============== */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act],[data-go],[data-open],[data-tab],[data-access]');
  if (!b || b.disabled) return;
  if (b.dataset.go) { e.preventDefault(); if (location.hash !== '#' + b.dataset.go) history.replaceState(null, '', '#' + b.dataset.go); go(b.dataset.go, { preview: false }); return; }
  if (b.dataset.open) { ui.step = null; go('tenancy', { tid: b.dataset.open, tab: 'account', preview: false }); return; }
  if (b.dataset.tab) { ui.tab = b.dataset.tab; render(); return; }
  if (b.dataset.access) { ui.access = b.dataset.access; render(); return; }
  if (b.type === 'checkbox') return;
  A[b.dataset.act]?.(b);
});
document.addEventListener('change', e => { const b = e.target; if (b.type === 'checkbox' && b.dataset.act && A[b.dataset.act]) A[b.dataset.act](b); });
document.addEventListener('submit', async e => { const f = e.target.closest('[data-form]'); if (!f) return; e.preventDefault(); await F[f.dataset.form]?.(f); });
addEventListener('hashchange', () => { const v = location.hash.slice(1); if (me() && ['portfolio', 'evidence', 'billing', 'guide'].includes(v) && ui.view !== v) go(v, { preview: false }); });
// Keep queued-message status and new charges current without interrupting typing or dialogs.
setInterval(() => {
  if (!S || $('dlg').open || document.hidden) return;
  if (document.activeElement?.matches('input,textarea,select')) return;
  refresh();
}, 15000);

/* =============== boot =============== */
(async function boot() {
  try { const s = await (await fetch('/api/session', { credentials: 'same-origin' })).json(); A_.demo = !!s.demo; } catch { /* offline */ }
  const v = location.hash.slice(1);
  if (['portfolio', 'evidence', 'billing', 'guide'].includes(v)) ui.view = v;
  await refresh();
})();
