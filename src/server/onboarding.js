// First-time landlord onboarding from the website's Basic and Premium plans (rentwatch.org.uk/#start).
// 1. The landlord's properties and tenancies are saved as a draft (sealed at rest) and a token is returned.
// 2. Checkout: a Stripe subscription Checkout for that plan, one unit per tenancy.
// 3. Payment is confirmed from Stripe itself (the Checkout Session read back, or its webhook), never from the browser.
// 4. The landlord creates the account: the organisation and owner are created, the properties added, each tenancy
//    created as a prefilled draft (the landlord confirms scope, rent, evidence and contact in the app's setup), and
//    the paid Stripe subscription is attached to the organisation.
// The free trial takes the same route without payment, for up to TRIAL_LIMIT tenancies.
// 5. A 6-digit code is emailed; entering it verifies the email address. The landlord then signs in to the app.
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { uid, bad, notFound, HttpError } from './repo.js';
import { now, T0, addMonths, PLANS, TERMS_VERSION, PROPERTY_KINDS, multiUnit, TRIAL_LIMIT, TRIAL_DAYS } from '../shared/domain.js';
import { cleanProperty } from './properties.js';
import { hashPassword } from './auth.js';
import { newTenancyDoc } from './commands.js';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS onboarding_drafts (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, plan TEXT NOT NULL, doc TEXT NOT NULL, tenancies INTEGER NOT NULL,
  status TEXT NOT NULL, session TEXT, customer TEXT, subscription TEXT, email TEXT, period_end TEXT, org_id TEXT,
  user_id TEXT, code_hash TEXT, code_expires INTEGER, code_attempts INTEGER NOT NULL DEFAULT 0, code_sends INTEGER NOT NULL DEFAULT 0, code_sent_at INTEGER, verified_at INTEGER,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
`;
const MAX_TENANCIES = 200, DRAFT_DAYS = 7, CODE_MS = 15 * 60e3, CODE_TRIES = 5, CODE_SENDS = 5, RESEND_GAP = 60e3;
const sha = s => createHash('sha256').update(String(s)).digest('hex');
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const KINDS = PROPERTY_KINDS.map(k => k[0]);

// The draft's content, checked the same way the app checks properties and tenancies.
export function cleanDraft(body) {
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
    const email = str(t.email, 200);
    if (email && !EMAIL.test(email)) throw bad(`Check the email for ${name}.`);
    const rent = Math.round(Number(String(t.rent ?? '').toLowerCase().replace(/pcm|per\s*month|a\s*month|p\/m|\/\s*month|£|,|\s/g, '')) * 100);
    if (!(rent >= 100 && rent <= 10_000_00)) throw bad(`Check the monthly rent for ${name}.`);
    const dueDay = Number(t.dueDay);
    if (!(Number.isInteger(dueDay) && dueDay >= 1 && dueDay <= 28)) throw bad(`Rent due day for ${name} must be between 1 and 28.`);
    const start = str(t.start, 10);
    if (start && !/^\d{4}-\d{2}-\d{2}$/.test(start)) throw bad(`Check the tenancy start date for ${name}.`);
    const unit = str(t.unit, 60);
    if (multiUnit(prop.kind) && !unit) throw bad(`Enter the flat or room for ${name} at ${prop.address}.`);
    return { propertyId: prop.id, name, email, rent, dueDay, start, unit };
  });
  return { plan, properties, tenancies };
}

export function makeOnboarding(db, { repo, auth, stripe, billing, outbox, sealer, siteUrl = 'https://rentwatch.org.uk', appLink = h => `/app#${h}`, clock = now, demo = false }) {
  db.exec(SCHEMA);
  // Email-code columns, for tables made before they existed.
  for (const c of ['user_id TEXT', 'code_hash TEXT', 'code_expires BIGINT', 'code_attempts BIGINT NOT NULL DEFAULT 0', 'code_sends BIGINT NOT NULL DEFAULT 0', 'code_sent_at BIGINT', 'verified_at BIGINT'])
    try { db.exec(`ALTER TABLE onboarding_drafts ADD COLUMN ${c}`); } catch { /* already there */ }
  const live = !!stripe?.enabled;
  const load = (id, token) => {
    const r = db.get('SELECT * FROM onboarding_drafts WHERE id = ?', String(id || ''));
    if (!r || r.token_hash !== sha(token || '')) throw notFound();
    if (r.status !== 'claimed' && r.created_at < clock() - DRAFT_DAYS * 864e5 && r.status !== 'paid') throw new HttpError(410, 'This set-up has expired. Start again from the pricing page.');
    return r;
  };
  const doc = r => JSON.parse(sealer.open(r.doc));
  const view = r => ({ id: r.id, status: r.status, plan: r.plan, tenancies: r.tenancies, email: r.email || null, monthly: r.tenancies * PLANS[r.plan].price, verified: !!r.verified_at });

  function create(body) {
    const d = cleanDraft(body);
    const id = 'onb_' + uid(), token = randomBytes(24).toString('base64url');
    db.run('INSERT INTO onboarding_drafts (id, token_hash, plan, doc, tenancies, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)',
      id, sha(token), d.plan, sealer.seal(JSON.stringify(d)), d.tenancies.length, 'draft', clock(), clock());
    return { id, token, monthly: d.tenancies.length * PLANS[d.plan].price, tenancies: d.tenancies.length };
  }

  // A subscription Checkout for this many tenancies. The success page reads the result back from Stripe.
  async function checkout(id, token, { email } = {}) {
    const r = load(id, token);
    if (r.plan === 'trial') throw bad('The free trial needs no payment. Continue to create your account.');
    if (r.status === 'paid' || r.status === 'claimed') throw bad('This set-up is already paid.');
    const e = str(email, 200);
    if (e && !EMAIL.test(e)) throw bad('Enter a valid email.');
    if (!live) {
      if (!demo) throw new HttpError(503, 'Online payment is not available right now. Start a free trial in the app instead.');
      const session = 'cs_demo_' + uid();
      db.run(`UPDATE onboarding_drafts SET status = 'checkout', session = ?, email = ?, updated_at = ? WHERE id = ?`, session, e || null, clock(), r.id);
      return { url: null, session, demo: true };
    }
    const md = { kind: 'onboarding', draft: r.id };
    const cs = await stripe.call('POST', '/checkout/sessions', {
      mode: 'subscription', customer_email: e || undefined, client_reference_id: r.id,
      line_items: [{ quantity: r.tenancies, price: stripe.priceFor(r.plan) }],
      subscription_data: { metadata: md }, metadata: md,
      success_url: `${siteUrl}/start?d=${r.id}&paid=1`, cancel_url: `${siteUrl}/start?d=${r.id}&cancelled=1`,
    }, { idempotencyKey: `onboarding-checkout:${r.id}:${r.updated_at}` });
    db.run(`UPDATE onboarding_drafts SET status = 'checkout', session = ?, email = COALESCE(?, email), updated_at = ? WHERE id = ?`, cs.id, e || null, clock(), r.id);
    return { url: cs.url, session: cs.id };
  }

  const markPaid = (id, s) => db.run(`UPDATE onboarding_drafts SET status = 'paid', customer = ?, subscription = ?, email = COALESCE(email, ?), period_end = ?, updated_at = ? WHERE id = ? AND status IN ('draft','checkout')`,
    s.customer || null, s.subscription || null, s.customer_details?.email || s.customer_email || null, addMonths(T0(), 1), clock(), id);

  // Payment state, from Stripe: the Checkout Session is read back, so a browser can't claim it paid.
  async function status(id, token) {
    let r = load(id, token);
    if (r.status === 'checkout' && r.session && live) {
      const s = await stripe.call('GET', `/checkout/sessions/${r.session}`);
      if (s.status === 'complete' && ['paid', 'no_payment_required'].includes(s.payment_status)) { markPaid(r.id, s); r = load(id, token); }
    }
    return view(r);
  }
  // Demo only: what Stripe would confirm.
  function demoPay(id, token) {
    if (live || !demo) throw notFound();
    const r = load(id, token);
    if (r.status !== 'checkout') throw bad('Start checkout first.');
    markPaid(r.id, { customer: 'cus_demo', subscription: 'sub_demo_' + uid(), customer_email: r.email });
    return view(load(id, token));
  }
  // checkout.session.completed for an onboarding Checkout (webhook): marks the draft paid. Invoice events for the
  // subscription are ignored until the account exists; after that the subscription carries the organisation.
  function stripeEvent(ev, obj) {
    const draft = obj.metadata?.draft || obj.subscription_details?.metadata?.draft || obj.parent?.subscription_details?.metadata?.draft;
    if (!draft) return { ignored: true };
    const r = db.get('SELECT * FROM onboarding_drafts WHERE id = ?', draft);
    if (!r) return { ignored: true };
    if (ev.type === 'checkout.session.completed' && obj.status === 'complete' && ['paid', 'no_payment_required'].includes(obj.payment_status)) { markPaid(r.id, obj); return { status: 'paid' }; }
    if (r.org_id && billing) return billing.stripeEvent(ev, { ...obj, metadata: { ...(obj.metadata || {}), org: r.org_id } });
    return { ignored: true };
  }

  // Creates the account once Stripe has confirmed payment.
  async function claim(id, token, body) {
    const r = load(id, token);
    if (r.status === 'claimed') throw bad('The account for this set-up already exists. Sign in instead.');
    if (r.plan !== 'trial' && r.status !== 'paid') throw new HttpError(402, 'Payment has not been confirmed yet.');
    const name = str(body?.name, 120), email = str(body?.email, 200).toLowerCase(), pw = String(body?.password || '');
    if (!name) throw bad('Enter your name.');
    if (!EMAIL.test(email)) throw bad('Enter a valid email.');
    if (pw.length < 10) throw bad('Use at least 10 characters for your password.');
    if (pw !== String(body?.confirm || '')) throw bad('The two passwords are different.');
    if (!body?.terms || !body?.privacy) throw bad('Accept the terms and privacy notice to continue.');
    if (db.get('SELECT id FROM users WHERE email = ?', email)) throw new HttpError(409, 'There is already a RentWatch account for this email. Sign in, or use another email.');
    const d = doc(r), hash = await hashPassword(pw);
    const orgId = uid(), userId = uid(), ts = clock();
    const verifyToken = db.tx(() => {
      db.run('INSERT INTO orgs (id, name, owner_id, created_at) VALUES (?,?,?,?)', orgId, str(body.org, 120) || name, userId, ts);
      db.run(`INSERT INTO users (id, org_id, role, name, email, pw_hash, verified, terms_version, privacy_ack_at, created_at) VALUES (?,?, 'owner', ?,?,?,0,?,?,?)`, userId, orgId, name, email, hash, TERMS_VERSION, ts, ts);
      const pidMap = {};
      for (const p of d.properties) {
        const pid = uid(); pidMap[p.id] = pid;
        db.run('INSERT INTO properties (id, org_id, doc, created_at, updated_at) VALUES (?,?,?,?,?)', pid, orgId, JSON.stringify(cleanProperty(p)), ts, ts);
      }
      for (const t of d.tenancies) {
        const p = d.properties.find(x => x.id === t.propertyId);
        const doc = newTenancyDoc({ orgId, actorName: name, propertyId: pidMap[t.propertyId] });
        // Prefilled from onboarding; the landlord still confirms every setup step in the app.
        Object.assign(doc, { unit: t.unit, address: t.unit ? `${t.unit}, ${p.address}` : p.address, postcode: p.postcode, rent: t.rent, dueDay: t.dueDay, start: t.start || doc.start, fromOnboarding: true });
        Object.assign(doc.tenant, { name: t.name, email: t.email });
        repo.create(doc);
      }
      billing.ensure(orgId);
      if (r.plan !== 'trial') billing.adopt(orgId, { plan: r.plan, customer: r.customer, subscription: r.subscription, periodEnd: r.period_end }); // the trial starts by itself
      db.run(`UPDATE onboarding_drafts SET status = 'claimed', org_id = ?, doc = ?, updated_at = ? WHERE id = ?`, orgId, sealer.seal('{}'), ts, r.id);
      return sendCode(r.id, userId, email, { orgId, plan: r.plan, props: d.properties.length, tens: d.tenancies.length }, true);
    });
    // Future invoices for this subscription belong to the new organisation.
    if (live && r.subscription) await stripe.call('POST', `/subscriptions/${r.subscription}`, { metadata: { kind: 'subscription', org: orgId } }).catch(() => {});
    return { ok: true, email, verify: true, properties: d.properties.length, tenancies: d.tenancies.length, demo: demo ? { code: verifyToken } : undefined };
  }

  // A fresh 6-digit code replaces any earlier one. Stored hashed; expires in 15 minutes.
  function sendCode(draftId, userId, email, info = {}, first = false) {
    const code = String(randomInt(0, 1e6)).padStart(6, '0');
    db.run(`UPDATE onboarding_drafts SET user_id = ?, code_hash = ?, code_expires = ?, code_attempts = 0, code_sends = code_sends + 1, code_sent_at = ?, updated_at = ? WHERE id = ?`,
      userId, sha('code:' + draftId + ':' + code), clock() + CODE_MS, clock(), clock(), draftId);
    const intro = first && info.plan === 'trial' ? `Your ${TRIAL_DAYS}-day free trial has started and your ${info.props} propert${info.props === 1 ? 'y' : 'ies'} and ${info.tens} tenanc${info.tens === 1 ? 'y' : 'ies'} are waiting in your account.\n\n` : first && info.plan ? `Your ${PLANS[info.plan].name} plan is active and your ${info.props} propert${info.props === 1 ? 'y' : 'ies'} and ${info.tens} tenanc${info.tens === 1 ? 'y' : 'ies'} are waiting in your account.\n\n` : '';
    outbox.enqueue({ orgId: info.orgId, kind: 'verifyCode', channel: 'email', recipient: email, subject: `${code} is your RentWatch verification code`,
      body: `${intro}Your RentWatch verification code is ${code}.\n\nEnter it on the set-up page to verify your email address. It expires in 15 minutes. If you didn't create a RentWatch account, ignore this email.`,
      dedupe: 'verify-code:' + draftId + ':' + clock() });
    return code;
  }
  async function resend(id, token) {
    const r = load(id, token);
    if (r.status !== 'claimed' || !r.user_id) throw bad('Create your account first.');
    if (r.verified_at) throw bad('Your email is already verified. Sign in to continue.');
    if (r.code_sends >= CODE_SENDS) throw new HttpError(429, 'Too many codes requested. Contact support@rentwatch.org.uk.');
    if (r.code_sent_at && clock() - r.code_sent_at < RESEND_GAP) throw new HttpError(429, 'Wait a minute before asking for another code.');
    const u = db.get('SELECT email, org_id FROM users WHERE id = ?', r.user_id);
    const code = sendCode(r.id, r.user_id, u.email, { orgId: u.org_id });
    return { ok: true, email: u.email, demo: demo ? { code } : undefined };
  }
  function verify(id, token, code) {
    const r = load(id, token);
    if (r.status !== 'claimed' || !r.user_id) throw bad('Create your account first.');
    if (r.verified_at) return { ok: true, verified: true, signin: appLink('signin') };
    if (!r.code_hash || r.code_expires < clock()) throw bad('This code has expired. Ask for a new one.');
    if (r.code_attempts >= CODE_TRIES) throw new HttpError(429, 'Too many wrong codes. Ask for a new one.');
    const c = String(code || '').replace(/\D/g, '');
    if (c.length !== 6 || sha('code:' + r.id + ':' + c) !== r.code_hash) {
      db.run('UPDATE onboarding_drafts SET code_attempts = code_attempts + 1, updated_at = ? WHERE id = ?', clock(), r.id);
      const left = CODE_TRIES - r.code_attempts - 1;
      throw bad(left > 0 ? `That code isn't right. ${left} attempt${left === 1 ? '' : 's'} left.` : 'That code isn\u2019t right. Ask for a new one.');
    }
    db.tx(() => {
      db.run('UPDATE users SET verified = 1 WHERE id = ?', r.user_id);
      db.run('UPDATE onboarding_drafts SET verified_at = ?, code_hash = NULL, updated_at = ? WHERE id = ?', clock(), clock(), r.id);
    });
    return { ok: true, verified: true, signin: appLink('signin') };
  }

  return { create, checkout, status, demoPay, stripeEvent, claim, resend, verify };
}
