// First-time landlord set-up on the website (rentwatch.org.uk/start), in two phases (Founder, 29 Dec 2026).
// Phase 1, the landlord: first and last name, business name, email, phone, password, landlord registration number
//   (optional) and the terms (18 or over). A 6-digit code is emailed (hashed, 15 minutes, 5 tries, 5 sends, a minute
//   apart); the account (organisation, owner, terms, verified email, the free trial) is only created once the code is
//   entered. Or "Sign up with Google" (src/server/google.js; Founder, 29 Dec 2026): with the terms box ticked first,
//   the account is created straight from Google's verified profile (name, email, Google account linked, no password,
//   no emailed code for any Google address) and the landlord goes on to the plan; the rest is added in Settings.
// Phase 2 (Founder, 29 Dec 2026): plan, property, tenancy (the tenant's name and email, required, the monthly rent,
//   the start date and the rent due day 1-28; where tenant verification runs, also "Verify this tenant before letting",
//   on by default, the deposit, at most 5 weeks' rent or 6 where the annual rent is £50,000 or more, and whether a
//   guarantor is needed), review, then a Stripe subscription Checkout for that plan, one unit per tenancy (none for the
//   free trial). Payment is confirmed from Stripe itself (the Checkout Session read back, or its webhook), never from
//   the browser, and as soon as it is, the properties, the tenancies and the paid plan are attached to the account and
//   each tenant is emailed their invitation (code and link, the existing invitation email). A tenancy with verification
//   is held for the tenant's checks, deposit and signature (src/server/verification-journey.js); one without (a tenant
//   already living there) is a prefilled draft the landlord confirms in the app, as before.
// The set-up is one row in onboarding_drafts, reached with its id and a random token the set-up page keeps.
// Statuses: signup (code sent) → account (account exists) → draft (properties saved) → checkout → paid → claimed;
//           a Google sign-up starts at account. (Rows in status google, from before 29 Dec 2026, simply expire.)
// Legacy rows from the one-phase flow (account made after payment, status claimed, email not yet verified) can still
// verify and resend their code.
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { uid, bad, notFound, HttpError } from './repo.js';
import { now, T0, addMonths, PLANS, TERMS_VERSION, PROPERTY_KINDS, multiUnit, TRIAL_LIMIT, depositCap, gbp } from '../shared/domain.js';
import { cleanLandlord } from '../shared/signup.js';
import { cleanProperty } from './properties.js';
import { hashPassword } from './auth.js';
import { newTenancyDoc, issueInvite } from './commands.js';
import { firstDueFor } from './verification-journey.js';
import { ensureGoogleSchema, takeGoogleSignup } from './google.js';
import { ensureLandlordColumns } from './settings.js';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS onboarding_drafts (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, plan TEXT NOT NULL, doc TEXT NOT NULL, tenancies INTEGER NOT NULL,
  status TEXT NOT NULL, session TEXT, customer TEXT, subscription TEXT, email TEXT, period_end TEXT, org_id TEXT,
  user_id TEXT, code_hash TEXT, code_expires INTEGER, code_attempts INTEGER NOT NULL DEFAULT 0, code_sends INTEGER NOT NULL DEFAULT 0, code_sent_at INTEGER, verified_at INTEGER,
  pay_status TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
`;
const MAX_TENANCIES = 200, DRAFT_DAYS = 7, GOOGLE_MS = 30 * 60e3, CODE_MS = 15 * 60e3, CODE_TRIES = 5, CODE_SENDS = 5, RESEND_GAP = 60e3, SIGNUPS_PER_EMAIL_HOUR = 5;
// Google sign-ups without a password: a marker no password can match (verifyPassword wants scrypt$…). They sign in
// with Google, or set a password with "Forgot password".
export const NO_PASSWORD = '!google';
// Legal's wording (29 Dec 2026) when the email already has an account: nothing is created or linked.
export const EXISTS = 'You already have a RentWatch account with this email. Sign in instead.';
const sha = s => createHash('sha256').update(String(s)).digest('hex');
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const KINDS = PROPERTY_KINDS.map(k => k[0]);

// The draft's content, checked the same way the app checks properties and tenancies. opts.verification: tenant
// verification runs (the tenancy step then has the verification, deposit and guarantor choices).
export function cleanDraft(body, { verification = false } = {}) {
  const plan = body?.plan;
  if (!PLANS[plan]) throw bad('Choose the free trial, Basic or Premium.');
  const props = Array.isArray(body.properties) ? body.properties : [], tens = Array.isArray(body.tenancies) ? body.tenancies : [];
  if (!props.length) throw bad('Add at least one property.');
  if (!tens.length) throw bad('Add at least one tenancy.');
  if (tens.length > MAX_TENANCIES) throw bad(`Onboarding covers up to ${MAX_TENANCIES} tenancies. Contact us for more.`);
  if (plan === 'trial' && tens.length > TRIAL_LIMIT) throw bad(`The free trial covers up to ${TRIAL_LIMIT} tenancies. Choose Basic or Premium to add more.`);
  const ids = new Set(), properties = props.slice(0, MAX_TENANCIES).map(p => {
    const kind = KINDS.includes(p.kind) ? p.kind : 'house';
    const c = cleanProperty({ address: p.address, postcode: p.postcode, kind });
    const id = str(p.id, 40) || uid(); ids.add(id);
    return { id, address: c.address, postcode: c.postcode, kind: c.kind };
  });
  const keys = new Set();
  for (const p of properties) { const k = (p.address + '|' + p.postcode).toLowerCase(); if (keys.has(k)) throw bad(`${p.address} is listed twice.`); keys.add(k); }
  const tenancies = tens.map(t => {
    const prop = properties.find(p => p.id === str(t.propertyId, 40));
    const name = str(t.name, 120);
    if (!prop) throw bad(`Choose the property for ${name || 'each tenancy'}.`);
    if (!name) throw bad('Every tenancy needs the tenant\u2019s name.');
    // Required (phase 2): the tenant's invitation goes there when the set-up completes.
    const email = str(t.email, 200).toLowerCase();
    if (!email) throw bad(`Enter the email for ${name}. Their invitation goes there.`);
    if (!EMAIL.test(email)) throw bad(`Check the email for ${name}.`);
    const rent = Math.round(Number(String(t.rent ?? '').toLowerCase().replace(/pcm|per\s*month|a\s*month|p\/m|\/\s*month|£|,|\s/g, '')) * 100);
    if (!(rent >= 100 && rent <= 10_000_00)) throw bad(`Check the monthly rent for ${name}.`);
    const dueDay = Number(t.dueDay);
    if (!(Number.isInteger(dueDay) && dueDay >= 1 && dueDay <= 28)) throw bad(`Rent due day for ${name} must be between 1 and 28.`);
    const start = str(t.start, 10);
    if (start && !/^\d{4}-\d{2}-\d{2}$/.test(start)) throw bad(`Check the tenancy start date for ${name}.`);
    const unit = str(t.unit, 60);
    if (multiUnit(prop.kind) && !unit) throw bad(`Enter the flat or room for ${name} at ${prop.address}.`);
    // The deposit (Tenant Fees Act 2019): at most 5 weeks' rent, or 6 where the annual rent is £50,000 or more.
    const cap = depositCap(rent), weeks = rent * 12 >= 5000000 ? 6 : 5;
    let deposit = 0;
    if (String(t.deposit ?? '').trim() !== '') {
      deposit = Math.round(Number(String(t.deposit).replace(/[£,\s]/g, '')) * 100);
      if (!(deposit >= 0)) throw bad(`Check the deposit for ${name}.`);
    }
    // "Verify this tenant before letting": on by default (unset means on for a tenancy that hasn't started yet). A tenant
    // already living there is never verified: the landlord unticks it, and a past start date can't be verified.
    let verify = false, guarantor = false;
    if (verification) {
      const future = !!start && start > T0();
      verify = t.verify === undefined || t.verify === null || t.verify === '' ? future : t.verify === true || t.verify === 'true';
      if (verify && !future) throw bad(`Verification is only for a tenancy that hasn\u2019t started. For ${name}, change the start date to a future date, or untick "Verify this tenant before letting" if they already live there.`);
      if (verify && String(t.deposit ?? '').trim() === '') deposit = cap;
      guarantor = verify && (t.guarantor === true || t.guarantor === 'true');
    }
    if (deposit > cap) throw bad(`The deposit for ${name} is above the legal cap of ${gbp(cap)} (${weeks} weeks\u2019 rent).`);
    return { propertyId: prop.id, name, email, rent, dueDay, start, unit, deposit, verify, guarantor };
  });
  // The scope the app's first setup step asks (England, assured periodic, one named tenant, monthly rent, the landlord
  // or authorised): confirmed once at Review for the tenancies that skip the app's setup (verification).
  if (tenancies.some(t => t.verify) && body.scope !== true) throw bad('Confirm at Review that each tenancy is in England, an assured periodic tenancy with one named adult tenant and monthly rent, and that you are the landlord or authorised to act for them.');
  // The landlord's address for service (s.48 Landlord and Tenant Act 1987): in the agreement the tenant signs, so it is
  // needed before the invitation goes (Founder decision on Legal's point J2). Kept in Settings, Business details.
  const serviceAddress = str(String(body.serviceAddress ?? '').replace(/\s+/g, ' '), 300);
  if (tenancies.some(t => t.verify) && serviceAddress.length < 10) throw bad('Enter your address for service: an address in England or Wales where your tenants can send you notices. It appears in the tenancy agreement.');
  return { plan, properties, tenancies, scope: tenancies.some(t => t.verify), serviceAddress };
}
// A payment reference the tenant can use: the tenant's surname and a short random part.
const refFor = name => (String(name).split(/\s+/).pop().replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 8) || 'RENT') + '-' + randomBytes(3).toString('hex').toUpperCase();

export function makeOnboarding(db, { repo, auth, stripe, billing, outbox, sealer, settings = null, rentPayments = () => false, siteUrl = 'https://rentwatch.org.uk', appLink = h => `/app#${h}`, appUrl = '', clock = now, demo = false, audit = () => {}, verification = false, identity = false }) {
  db.exec(SCHEMA);
  // Email-code columns, for tables made before they existed.
  for (const c of ['user_id TEXT', 'code_hash TEXT', 'code_expires BIGINT', 'code_attempts BIGINT NOT NULL DEFAULT 0', 'code_sends BIGINT NOT NULL DEFAULT 0', 'code_sent_at BIGINT', 'verified_at BIGINT', 'pay_status TEXT'])
    try { db.exec(`ALTER TABLE onboarding_drafts ADD COLUMN ${c}`); } catch { /* already there */ }
  ensureGoogleSchema(db); // sign-up handles from Google, and users.google_sub
  ensureLandlordColumns(db); // users.phone, orgs.business_name, orgs.prs_registration
  const live = !!stripe?.enabled;
  const signin = appLink('signin');
  const load = (id, token) => {
    const r = db.get('SELECT * FROM onboarding_drafts WHERE id = ?', String(id || ''));
    if (!r || r.token_hash !== sha(token || '')) throw notFound();
    if (r.status === 'google' && r.created_at < clock() - GOOGLE_MS) throw new HttpError(410, 'This Google sign-up has expired. Choose Sign up with Google again.');
    if (r.status !== 'claimed' && r.status !== 'paid' && r.created_at < clock() - DRAFT_DAYS * 864e5)
      throw new HttpError(410, r.user_id ? 'This set-up link has expired, but your account is ready. Sign in to RentWatch to add your properties and tenancies.' : 'This set-up has expired. Start again.');
    return r;
  };
  const doc = r => JSON.parse(sealer.open(r.doc));
  // What the set-up page may offer in phase 2. rentPayments: the "Rent payments" step, only where rent collection is
  // switched on for this server (see app.js); read on every call, so pausing the switch hides the step at once.
  const rentOn = () => !!settings && !!rentPayments();
  const opts = () => ({ verification: !!verification, rentPayments: rentOn() });
  const view = r => ({ id: r.id, status: r.status, plan: r.plan, tenancies: r.tenancies, email: r.email || null, monthly: r.tenancies * PLANS[r.plan].price, verified: !!r.verified_at, account: !!r.user_id, options: opts() });
  const newRow = (status, plan, d, email) => {
    const id = 'onb_' + uid(), token = randomBytes(24).toString('base64url');
    db.run('INSERT INTO onboarding_drafts (id, token_hash, plan, doc, tenancies, status, email, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
      id, sha(token), PLANS[plan] ? plan : 'trial', sealer.seal(JSON.stringify(d)), 0, status, email || null, clock(), clock());
    return { id, token };
  };
  const taken = email => !!db.get('SELECT id FROM users WHERE email = ?', email);
  const subTaken = sub => !!(sub && db.get('SELECT id FROM users WHERE google_sub = ?', sub));
  const details = (l, extra = {}) => ({ firstName: l.firstName, lastName: l.lastName, business: l.business, email: l.email, phone: l.phone, registration: l.registration, terms: TERMS_VERSION, acceptedAt: clock(), ...extra });

  /* ---------- phase 1: the landlord ---------- */

  // The details are checked and kept sealed with the password's hash; nothing exists until the code is entered.
  async function signup(body, { ip = '' } = {}) {
    auth.checkRate('onboarding-signup:' + ip);
    let l; try { l = cleanLandlord(body); } catch (e) { throw bad(e.message); }
    // As today, the set-up says when an email already has an account (and offers sign-in). Repeated tries from one
    // address count towards a lock, so it can't be used to test many emails.
    if (taken(l.email)) { auth.recordFail('onboarding-signup:' + ip); throw new HttpError(409, EXISTS); }
    return startCode(body.plan, details(l, { pwHash: await hashPassword(l.password) }));
  }
  function startCode(plan, d) {
    const recent = db.get(`SELECT COUNT(*) AS n FROM onboarding_drafts WHERE email = ? AND status = 'signup' AND created_at > ?`, d.email, clock() - 36e5).n;
    if (recent >= SIGNUPS_PER_EMAIL_HOUR) throw new HttpError(429, 'Too many codes requested for this email. Try again in an hour, or contact support@rentwatch.org.uk.');
    const { id, token } = newRow('signup', plan, { signup: d }, d.email);
    const code = sendCode(id, d.email);
    return { ok: true, id, token, email: d.email, verify: true, demo: demo ? { code } : undefined };
  }

  // The account: organisation, owner (terms recorded, email verified), the details from phase 1 and the free trial
  // (a paid plan replaces it in phase 2). The Google account id only now, once the account exists.
  function createAccount(d) {
    const orgId = uid(), userId = uid(), ts = clock(), name = `${d.firstName} ${d.lastName}`.trim();
    db.run('INSERT INTO orgs (id, name, owner_id, created_at, business_name, prs_registration) VALUES (?,?,?,?,?,?)', orgId, d.business || name, userId, ts, d.business || null, d.registration || null);
    db.run(`INSERT INTO users (id, org_id, role, name, email, pw_hash, verified, terms_version, privacy_ack_at, created_at, phone, google_sub) VALUES (?,?, 'owner', ?,?,?,1,?,?,?,?,?)`,
      userId, orgId, name, d.email, d.pwHash || NO_PASSWORD, d.terms || TERMS_VERSION, d.acceptedAt || ts, ts, d.phone || null, d.googleSub || null);
    // Settings shows these too (src/server/settings.js reads the columns first).
    db.run(`INSERT INTO org_settings (org_id, doc, updated_at) VALUES (?,?,?) ON CONFLICT(org_id) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at`, orgId, JSON.stringify({ profile: { phone: d.phone || '', ...(d.googleSub ? { completeDetails: true } : {}) }, business: { prsRegistration: d.registration || '' } }), ts);
    billing.ensure(orgId);
    return { orgId, userId, name };
  }

  // "Sign up with Google" (Founder, 29 Dec 2026): Google has verified the email (src/server/google.js), and the set-up
  // page exchanges its handle and bind value for the account, created at once from Google's profile: first and last
  // name (editable later in Settings), Google's email, the Google account linked, no password (they sign in with
  // Google, or set one with "Forgot password") and no emailed code for any Google address, since Google's verification
  // serves. The terms box sits above both buttons and must be ticked before the Google button works; it is checked
  // again here and recorded (terms_version, privacy_ack_at) as for every account. Business name, phone and the
  // registration number are added later in Settings ("Complete your details").
  function google(body) {
    if (body?.terms !== true) throw bad('Tick \u201cI\u2019m 18 or over, I accept the terms and I have read the privacy notice\u201d first.');
    const p = takeGoogleSignup(db, { sealer, clock }, { handle: body?.handle, bind: body?.bind });
    if (!p) throw bad('This Google sign-up has expired. Choose Sign up with Google again.');
    if (taken(p.email) || subTaken(p.sub)) throw new HttpError(409, EXISTS);
    const firstName = str(p.firstName, 60) || str(p.email.split('@')[0], 60), lastName = str(p.lastName, 60);
    const d = { firstName, lastName, business: '', email: p.email, phone: '', registration: '', terms: TERMS_VERSION, acceptedAt: clock(), googleSub: p.sub };
    const r = db.tx(() => {
      const row = newRow('account', body.plan, {}, p.email);
      const acc = createAccount(d);
      db.run('UPDATE onboarding_drafts SET user_id = ?, org_id = ?, verified_at = ?, updated_at = ? WHERE id = ?', acc.userId, acc.orgId, clock(), clock(), row.id);
      return { ...row, ...acc };
    });
    audit(r.userId, 'user.google_signup', r.userId, 'landlord account created from the set-up page with Sign up with Google; email verified by Google (no emailed code), Google account linked, terms accepted');
    return { ok: true, id: r.id, token: r.token, email: p.email, firstName, lastName, name: r.name, verified: true, account: true, google: true, signin, options: opts() };
  }

  /* ---------- phase 2 (interim): properties, tenancies and the plan, on the account ---------- */

  // Saves (or replaces) the properties and tenancies. Changes are refused once payment is confirmed.
  async function setup(id, token, body) {
    let r = load(id, token);
    if (!r.user_id || ['signup', 'google', 'cancelled'].includes(r.status)) throw bad('Verify your email first.');
    if (r.status === 'checkout') { await status(id, token); r = load(id, token); }
    if (r.status === 'paid' || r.status === 'claimed') throw bad('This set-up is already finished. Sign in to RentWatch to make changes.');
    const d = cleanDraft(body, { verification });
    db.run(`UPDATE onboarding_drafts SET plan = ?, doc = ?, tenancies = ?, status = 'draft', updated_at = ? WHERE id = ?`, d.plan, sealer.seal(JSON.stringify(d)), d.tenancies.length, clock(), r.id);
    return { ok: true, id: r.id, monthly: d.tenancies.length * PLANS[d.plan].price, tenancies: d.tenancies.length, verifying: d.tenancies.filter(t => t.verify).length };
  }

  // A subscription Checkout for this many tenancies. The success page reads the result back from Stripe.
  async function checkout(id, token, { email } = {}) {
    const r = load(id, token);
    if (r.status === 'paid' || r.status === 'claimed') throw bad('This set-up is already paid.');
    if (!['draft', 'checkout'].includes(r.status)) throw bad('Add your properties and tenancies first.');
    if (r.plan === 'trial') throw bad('The free trial needs no payment.');
    const e = str(email, 200) || r.email || '';
    if (e && !EMAIL.test(e)) throw bad('Enter a valid email.');
    if (!live) {
      if (!demo) throw new HttpError(503, 'Online payment is not available right now. Choose the free trial instead.');
      const session = 'cs_demo_' + uid();
      db.run(`UPDATE onboarding_drafts SET status = 'checkout', session = ?, updated_at = ? WHERE id = ?`, session, clock(), r.id);
      return { url: null, session, demo: true };
    }
    const md = { kind: 'onboarding', draft: r.id };
    const cs = await stripe.call('POST', '/checkout/sessions', {
      mode: 'subscription', customer_email: e || undefined, client_reference_id: r.id,
      line_items: [{ quantity: r.tenancies, price: stripe.priceFor(r.plan) }],
      subscription_data: { metadata: md }, metadata: md,
      success_url: `${siteUrl}/start?d=${r.id}&paid=1`, cancel_url: `${siteUrl}/start?d=${r.id}&cancelled=1`,
    }, { idempotencyKey: `onboarding-checkout:${r.id}:${r.updated_at}` });
    db.run(`UPDATE onboarding_drafts SET status = 'checkout', session = ?, updated_at = ? WHERE id = ?`, cs.id, clock(), r.id);
    return { url: cs.url, session: cs.id };
  }

  // Payment confirmed by Stripe: marked paid, then attached to the account straight away (whoever confirmed it).
  const markPaid = (id, s) => {
    db.run(`UPDATE onboarding_drafts SET status = 'paid', customer = ?, subscription = ?, email = COALESCE(email, ?), period_end = ?, updated_at = ? WHERE id = ? AND status IN ('draft','checkout')`,
      s.customer || null, s.subscription || null, s.customer_details?.email || s.customer_email || null, addMonths(T0(), 1), clock(), id);
    attach(id);
  };

  // Payment state, from Stripe: the Checkout Session is read back, so a browser can't claim it paid.
  async function status(id, token) {
    let r = load(id, token);
    if (r.status === 'checkout' && r.session && live) {
      const s = await stripe.call('GET', `/checkout/sessions/${r.session}`);
      if (s.status === 'complete' && ['paid', 'no_payment_required'].includes(s.payment_status)) { markPaid(r.id, s); r = load(id, token); }
    }
    if (r.status === 'paid') { attach(r.id); r = load(id, token); }
    return { ...view(r), ...(r.status === 'claimed' && r.user_id ? { signin, ...invitedView(r) } : {}) };
  }
  // Demo only: what Stripe would confirm.
  function demoPay(id, token) {
    if (live || !demo) throw notFound();
    const r = load(id, token);
    if (r.status !== 'checkout') throw bad('Start checkout first.');
    markPaid(r.id, { customer: 'cus_demo', subscription: 'sub_demo_' + uid(), customer_email: r.email });
    return { ...view(load(id, token)), signin, ...invitedView(r) };
  }
  // checkout.session.completed for an onboarding Checkout (webhook): marks the draft paid (and attaches it). Invoice
  // events for the subscription are ignored until it is attached; after that the subscription carries the organisation.
  function stripeEvent(ev, obj) {
    const draft = obj.metadata?.draft || obj.subscription_details?.metadata?.draft || obj.parent?.subscription_details?.metadata?.draft;
    if (!draft) return { ignored: true };
    const r = db.get('SELECT * FROM onboarding_drafts WHERE id = ?', draft);
    if (!r) return { ignored: true };
    if (ev.type === 'checkout.session.completed' && obj.status === 'complete' && ['paid', 'no_payment_required'].includes(obj.payment_status)) { markPaid(r.id, obj); return { status: 'paid' }; }
    if (r.status === 'claimed' && r.org_id && billing) return billing.stripeEvent(ev, { ...obj, metadata: { ...(obj.metadata || {}), org: r.org_id } });
    return { ignored: true };
  }

  // The free trial: no payment, attached at once. (A paid set-up is attached when Stripe confirms it.)
  function finish(id, token) {
    const r = load(id, token);
    if (r.status === 'claimed') return { ...view(r), signin, ...invitedView(r) };
    if (!r.user_id || !['draft', 'checkout', 'paid'].includes(r.status)) throw bad('Add your properties and tenancies first.');
    if (r.plan !== 'trial' && r.status !== 'paid') throw new HttpError(402, 'Payment has not been confirmed yet.');
    attach(r.id);
    return { ...view(load(id, token)), signin, ...invitedView(r) };
  }

  // One invitation per new tenancy, issued as the landlord (their email is verified: phase 1). Demo servers keep the codes
  // for the final screen (no email is sent there).
  const demoCodes = new Map();
  function inviteAll(r) {
    const user = db.get('SELECT * FROM users WHERE id = ?', r.user_id);
    if (!user?.verified) return;
    const codes = [];
    for (const tid of r.created) {
      try {
        repo.mutate(tid, t => {
          const res = issueInvite(t, { db, outbox, user, appUrl, verificationOn: true, fromSetup: true,
            audit: text => repo.audit({ orgId: t.orgId, tid: t.id, actor: user.name, text: `${text} (sent when the set-up was completed)` }) });
          t.rev++;
          codes.push({ name: t.tenant.name, email: t.tenant.email, address: t.address, postcode: t.postcode, code: res.code });
        });
      } catch (e) { audit(user.id, 'onboarding.invite_failed', tid, String(e.message || e).slice(0, 200)); }
    }
    if (demo) demoCodes.set(r.id, codes);
  }
  const invitedView = r => ({ invited: true, ...(demo && demoCodes.has(r.id) ? { demo: { invites: demoCodes.get(r.id) } } : {}) });

  // The properties and prefilled draft tenancies go into the account (the landlord confirms each tenancy's set-up in
  // the app), and a paid plan replaces the trial. Once only.
  function attach(id) {
    let out = null;
    db.tx(() => {
      const r = db.get('SELECT * FROM onboarding_drafts WHERE id = ?', id);
      if (!r || !r.user_id || !r.org_id || !(r.status === 'paid' || (r.status === 'draft' && r.plan === 'trial'))) return;
      const d = doc(r), orgId = r.org_id, ts = clock();
      if (!d.properties) return;
      const actor = db.get('SELECT name FROM users WHERE id = ?', r.user_id)?.name || 'Landlord';
      const pidMap = {}, created = [];
      for (const p of d.properties) {
        const pid = uid(); pidMap[p.id] = pid;
        db.run('INSERT INTO properties (id, org_id, doc, created_at, updated_at) VALUES (?,?,?,?,?)', pid, orgId, JSON.stringify(cleanProperty(p)), ts, ts);
      }
      for (const t of d.tenancies) {
        const p = d.properties.find(x => x.id === t.propertyId);
        const tdoc = newTenancyDoc({ orgId, actorName: actor, propertyId: pidMap[t.propertyId] });
        // Prefilled from onboarding; without verification the landlord still confirms every setup step in the app.
        Object.assign(tdoc, { unit: t.unit, address: t.unit ? `${t.unit}, ${p.address}` : p.address, postcode: p.postcode, rent: t.rent, dueDay: t.dueDay, start: t.start || tdoc.start, fromOnboarding: true, deposit: t.deposit || 0 });
        Object.assign(tdoc.tenant, { name: t.name, email: t.email, channel: 'email' });
        // "Verify this tenant before letting": held for the tenant's checks, deposit and signature (the full journey). The
        // tenancy starts when the landlord approves (src/server/verification-journey.js), so the setup the app would ask is
        // filled here: the scope confirmed at Review, the first due date and a payment reference.
        if (t.verify && verification) {
          Object.assign(tdoc, { setupStep: 6, scope: { eng: true, type: true, single: true, monthly: true, auth: true }, firstDue: firstDueFor(tdoc.start, t.dueDay), ref: refFor(t.name), shortMonth: 'last' });
          tdoc.verify = { required: true, stage: 'awaiting_tenant', since: ts, flow: 'full', adultCount: 1, stripeIdentity: true, ...(t.guarantor ? { requireGuarantor: true } : {}) };
        }
        repo.create(tdoc);
        created.push(tdoc.id);
      }
      // The address for service goes into Settings before any invitation is sent (it is in the agreement).
      if (d.serviceAddress) {
        const sr = db.get('SELECT doc FROM org_settings WHERE org_id = ?', orgId), sd = sr ? JSON.parse(sr.doc) : {};
        db.run(`INSERT INTO org_settings (org_id, doc, updated_at) VALUES (?,?,?) ON CONFLICT(org_id) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at`, orgId, JSON.stringify({ ...sd, business: { ...(sd.business || {}), noticeAddress: d.serviceAddress } }), ts);
      }
      billing.ensure(orgId);
      if (r.plan !== 'trial') billing.adopt(orgId, { plan: r.plan, customer: r.customer, subscription: r.subscription, periodEnd: r.period_end, seats: Number(r.tenancies) || 1 }); // Checkout paid for these tenancies: confirming them charges nothing more // the trial started with the account
      db.run(`UPDATE onboarding_drafts SET status = 'claimed', doc = ?, updated_at = ? WHERE id = ?`, sealer.seal('{}'), ts, r.id);
      out = { ...r, created, actor };
    });
    // Set-up complete: each tenant is emailed their invitation (code and link), the existing invitation email.
    if (out) inviteAll(out);
    // Future invoices for this subscription belong to the organisation.
    if (out && live && out.subscription) Promise.resolve().then(() => stripe.call('POST', `/subscriptions/${out.subscription}`, { metadata: { kind: 'subscription', org: out.org_id } })).catch(() => {});
    return !!out;
  }

  /* ---------- rent payments (Founder, 29 Dec 2026) ---------- */
  // The last set-up step: how the landlord gets paid rent. The landlord's own Stripe Connect account, set up on Stripe's
  // hosted pages (identity and bank details never pass through RentWatch); the same account and configuration as
  // Settings, Rent payments (src/server/settings.js). Only where rent collection runs (rentOn); never required to
  // finish. Reached with the set-up's id and token, which name the account: the organisation comes from the set-up row,
  // never from the request. Open for DRAFT_DAYS from the start of the set-up; after that, Settings.
  const payRow = (id, token) => {
    if (!rentOn()) throw notFound();
    const r = load(id, token);
    if (!r.user_id || !r.org_id || !r.verified_at) throw bad('Verify your email first.');
    if (r.created_at < clock() - DRAFT_DAYS * 864e5) throw new HttpError(410, 'Set up rent payments in RentWatch: Settings, Rent payments.');
    const user = db.get('SELECT id, org_id, email, role FROM users WHERE id = ? AND org_id = ?', r.user_id, r.org_id);
    if (!user || user.role !== 'owner') throw notFound();
    return { r, user };
  };
  // What the page shows: never more of the bank account than its last digits.
  const payView = (r, orgId) => {
    const p = settings.get(orgId).payments, st = p.stripe;
    const connected = live ? !!st?.chargesEnabled : !!p.payout;
    const state = connected ? 'connected' : st?.account ? (st.detailsSubmitted ? 'more' : 'pending') : 'none';
    return { ok: true, state, connected, payoutsEnabled: live ? !!st?.payoutsEnabled : !!p.payout, requirements: (st?.requirements || []).length,
      last4: p.payout?.last4 || null, methods: p.methods, live, demo: !live && demo, outcome: r.pay_status || null };
  };
  const recordPay = (r, outcome, detail) => {
    if (r.pay_status === outcome) return;
    db.run('UPDATE onboarding_drafts SET pay_status = ?, updated_at = ? WHERE id = ?', outcome, clock(), r.id);
    audit(r.user_id, `onboarding.rent_payments_${outcome}`, r.org_id, detail);
  };
  // The state, read back from Stripe when the landlord returns from Stripe's pages (the account.updated event may
  // not have arrived yet). Connected is recorded (and audited) once.
  async function payments(id, token, { refresh = false } = {}) {
    const { r } = payRow(id, token);
    const acct = settings.get(r.org_id).payments.stripe?.account;
    if (refresh && live && acct) settings.stripeAccountUpdated(await stripe.getAccount(acct));
    const v = payView(r, r.org_id);
    if (v.connected) recordPay(r, 'connected', live ? 'Stripe account connected from the set-up page (charges enabled)' : 'demo payout account connected from the set-up page');
    return v;
  }
  // The payment methods tenants are offered: the same choice and check as Settings (at least one on); the rest of the
  // configuration keeps its current values.
  async function payMethods(id, token, body) {
    const { r, user } = payRow(id, token);
    const p = settings.get(r.org_id).payments;
    await settings.updatePayments(user, { bank: body?.bank, card: body?.card, bacs: body?.bacs, reminders: p.reminders.enabled, reminderDays: p.reminders.days,
      payoutInterval: p.payoutSchedule.interval, payoutWeekday: p.payoutSchedule.weekday, payoutMonthDay: p.payoutSchedule.monthDay, descriptor: p.descriptor });
    return payView(r, r.org_id);
  }
  // "Set up with Stripe": creates the organisation's Connect account (or reuses it) and returns Stripe's hosted
  // onboarding link, which comes back to /start?d=ID&connect=return (or refresh, when the link has expired).
  async function payConnect(id, token) {
    const { r, user } = payRow(id, token);
    if (!live) throw demo ? bad('Use the demo form.') : new HttpError(503, 'Stripe is not configured on this server.');
    if (payView(r, r.org_id).connected) return payView(r, r.org_id);
    const org = db.get('SELECT name FROM orgs WHERE id = ?', r.org_id);
    const { acct } = await settings.ensureStripeAccount(r.org_id, { email: user.email, name: org?.name });
    const back = `${siteUrl}/start?d=${encodeURIComponent(r.id)}&connect=`;
    const link = await stripe.onboardingLink(acct, { returnUrl: back + 'return', refreshUrl: back + 'refresh' });
    audit(r.user_id, 'onboarding.rent_payments_started', r.org_id, 'sent to Stripe’s hosted onboarding from the set-up page');
    return { ...payView(r, r.org_id), url: link.url };
  }
  // Demo servers only: Stripe's page simulated (name, sort code, account number checked; only the last digits kept).
  function payDemo(id, token, body) {
    if (live || !demo) throw notFound();
    const { r, user } = payRow(id, token);
    settings.connectPayout(user, body || {});
    recordPay(r, 'connected', 'demo payout account connected from the set-up page');
    return payView(load(id, token), r.org_id);
  }
  // "Set up later": nothing changes; the app shows its not-set-up prompts (dashboard, Settings).
  function paySkip(id, token) {
    const { r } = payRow(id, token);
    if (!payView(r, r.org_id).connected) recordPay(r, 'skipped', 'rent payments left for later from the set-up page');
    return payView(load(id, token), r.org_id);
  }

  /* ---------- the email code ---------- */

  // A fresh 6-digit code replaces any earlier one. Stored hashed; expires in 15 minutes.
  function sendCode(draftId, email, orgId) {
    const code = String(randomInt(0, 1e6)).padStart(6, '0');
    db.run(`UPDATE onboarding_drafts SET code_hash = ?, code_expires = ?, code_attempts = 0, code_sends = code_sends + 1, code_sent_at = ?, updated_at = ? WHERE id = ?`,
      sha('code:' + draftId + ':' + code), clock() + CODE_MS, clock(), clock(), draftId);
    outbox.enqueue({ orgId, kind: 'verifyCode', channel: 'email', recipient: email, subject: `${code} is your RentWatch verification code`,
      body: `Your RentWatch verification code is ${code}.\n\nEnter it on the set-up page to create your landlord account. It expires in 15 minutes. If you didn't start setting up RentWatch, ignore this email.`,
      dedupe: 'verify-code:' + draftId + ':' + clock() });
    return code;
  }
  const awaitingCode = r => r.status === 'signup' || (r.status === 'claimed' && r.user_id && !r.verified_at); // the second: legacy rows
  async function resend(id, token) {
    const r = load(id, token);
    if (r.verified_at) throw bad('Your email is already verified.');
    if (!awaitingCode(r)) throw bad('Enter your details first.');
    if (r.code_sends >= CODE_SENDS) throw new HttpError(429, 'Too many codes requested. Contact support@rentwatch.org.uk.');
    if (r.code_sent_at && clock() - r.code_sent_at < RESEND_GAP) throw new HttpError(429, 'Wait a minute before asking for another code.');
    const u = r.user_id ? db.get('SELECT email, org_id FROM users WHERE id = ?', r.user_id) : { email: r.email };
    const code = sendCode(r.id, u.email, u.org_id);
    return { ok: true, email: u.email, demo: demo ? { code } : undefined };
  }
  function verify(id, token, code) {
    const r = load(id, token);
    if (r.verified_at) return { ok: true, verified: true, account: true, signin, options: opts() };
    if (!awaitingCode(r)) throw bad('Enter your details first.');
    if (!r.code_hash || r.code_expires < clock()) throw bad('This code has expired. Ask for a new one.');
    if (r.code_attempts >= CODE_TRIES) throw new HttpError(429, 'Too many wrong codes. Ask for a new one.');
    const c = String(code || '').replace(/\D/g, '');
    if (c.length !== 6 || sha('code:' + r.id + ':' + c) !== r.code_hash) {
      db.run('UPDATE onboarding_drafts SET code_attempts = code_attempts + 1, updated_at = ? WHERE id = ?', clock(), r.id);
      const left = CODE_TRIES - r.code_attempts - 1;
      throw bad(left > 0 ? `That code isn't right. ${left} attempt${left === 1 ? '' : 's'} left.` : 'That code isn\u2019t right. Ask for a new one.');
    }
    if (r.status === 'claimed') { // legacy: the account already exists
      db.tx(() => {
        db.run('UPDATE users SET verified = 1 WHERE id = ?', r.user_id);
        db.run('UPDATE onboarding_drafts SET verified_at = ?, code_hash = NULL, updated_at = ? WHERE id = ?', clock(), clock(), r.id);
      });
      return { ok: true, verified: true, account: true, signin };
    }
    const d = doc(r).signup;
    if (taken(d.email) || subTaken(d.googleSub)) { db.run('UPDATE onboarding_drafts SET code_hash = NULL, updated_at = ? WHERE id = ?', clock(), r.id); throw new HttpError(409, EXISTS); }
    const a = db.tx(() => {
      const acc = createAccount(d);
      db.run(`UPDATE onboarding_drafts SET status = 'account', user_id = ?, org_id = ?, verified_at = ?, code_hash = NULL, doc = ?, updated_at = ? WHERE id = ?`, acc.userId, acc.orgId, clock(), sealer.seal('{}'), clock(), r.id);
      return acc;
    });
    audit(a.userId, d.googleSub ? 'user.google_signup' : 'user.signup', a.userId, d.googleSub ? 'landlord account created from the set-up page; email verified with the emailed code, Google account linked' : 'landlord account created from the set-up page; email verified with the emailed code');
    return { ok: true, verified: true, account: true, name: a.name, email: d.email, signin, options: opts() };
  }

  // Retention (privacy notice v0.5, s.8; Founder approved 30 Dec 2026): set-up records are deleted 30 days after they
  // were last used. The account and tenancies made from one are not touched; only the set-up row (its sealed details,
  // codes and checkout link) goes. Run daily by api/cron.js.
  const DRAFT_DAYS = 30;
  function sweep() {
    const before = clock() - DRAFT_DAYS * 864e5;
    const n = db.get('SELECT COUNT(*) AS n FROM onboarding_drafts WHERE updated_at < ?', before).n;
    if (n) db.run('DELETE FROM onboarding_drafts WHERE updated_at < ?', before);
    return { deleted: n };
  }
  return { signup, google, setup, checkout, status, demoPay, stripeEvent, finish, resend, verify, payments, payMethods, payConnect, payDemo, paySkip, sweep, DRAFT_DAYS };
}
