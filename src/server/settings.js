// Landlord settings: profile, business details, rent payment configuration and notifications.
// Stored as one validated document per organisation, except the details the landlord gives at sign-up (phase 1 of the
// set-up, Founder 29 Dec 2026), which are columns: the owner's phone (users.phone), the business name
// (orgs.business_name; orgs.name stays the trading name shown everywhere) and the landlord database registration
// number (orgs.prs_registration). Those columns are the record; the document keeps a copy for older readers.
import { now, T0 } from '../shared/domain.js';
import { bad, HttpError } from './repo.js';
import { cleanPhone, REG_MAX } from '../shared/signup.js';
import { DEFAULT_AVAILABILITY, normaliseAvailability, cleanAvailability } from '../shared/availability.js';

// Added to the users and orgs tables at start (ALTER TABLE in try/catch); written out here for the generated
// Postgres schema.
export const PG_LANDLORD_EXTRA = `ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS business_name TEXT;
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS prs_registration TEXT;`;
export function ensureLandlordColumns(db) {
  for (const [t, c] of [['users', 'phone TEXT'], ['orgs', 'business_name TEXT'], ['orgs', 'prs_registration TEXT']]) { try { db.exec(`ALTER TABLE ${t} ADD COLUMN ${c}`); } catch { /* already there */ } }
}

const str = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const bool = v => v === true || v === '1' || v === 'true';

export const DEFAULT_SETTINGS = {
  profile: { phone: '' },
  business: { noticeAddress: '', companyNumber: '', prsRegistration: '', redressScheme: '', icoNumber: '' },
  // Rent payments go through the landlord's own Stripe account (see stripe.js). The landlord chooses the payment
  // methods tenants are offered, how often Stripe pays out to their bank, and the text on the tenant's statement.
  payments: { payout: null, stripe: null, methods: { bank: true, card: true, bacs: false }, payoutSchedule: { interval: 'daily', weekday: 'monday', monthDay: 1 }, descriptor: '', reminders: { enabled: true, days: 3 }, receipts: true },
  notifications: { paymentReceived: true, paymentFailed: true, shortfall: true, enquiry: true, viewing: true, inventory: true, invitations: true },
  // Viewing availability (Founder, 29 Dec 2026): the days and times renters can book viewings (src/shared/availability.js).
  viewings: DEFAULT_AVAILABILITY,
};

export const PAYOUT_LABEL = { daily: 'Every working day', weekly: 'Once a week', monthly: 'Once a month', manual: 'Only when I withdraw' };
// A statement descriptor: 5 to 22 characters, letters, numbers, spaces and . - only, with at least one letter.
const DESCRIPTOR = /^(?=.*[A-Za-z])[A-Za-z0-9 .\-]{5,22}$/;

export function makeSettings(db, { demo, stripe }) {
  const live = !!stripe?.enabled;
  ensureLandlordColumns(db);
  function get(orgId) {
    const r = db.get('SELECT doc FROM org_settings WHERE org_id = ?', orgId);
    const s = r ? JSON.parse(r.doc) : {}, D = DEFAULT_SETTINGS;
    // The sign-up columns win over the document when they are set.
    const c = db.get('SELECT u.phone, o.prs_registration, o.business_name FROM orgs o LEFT JOIN users u ON u.id = o.owner_id WHERE o.id = ?', orgId) || {};
    const over = (v, fallback) => (v === null || v === undefined ? fallback : v);
    return {
      profile: { ...D.profile, ...s.profile, phone: over(c.phone, s.profile?.phone ?? D.profile.phone) },
      business: { ...D.business, ...s.business, prsRegistration: over(c.prs_registration, s.business?.prsRegistration ?? D.business.prsRegistration), businessName: c.business_name || '' },
      payments: { ...D.payments, ...s.payments, methods: { ...D.payments.methods, ...s.payments?.methods }, payoutSchedule: { ...D.payments.payoutSchedule, ...s.payments?.payoutSchedule }, reminders: { ...D.payments.reminders, ...s.payments?.reminders } },
      notifications: { ...D.notifications, ...s.notifications },
      viewings: normaliseAvailability(s.viewings),
    };
  }
  // "Complete your details" (Founder, 29 Dec 2026): a Google sign-up has only a name and email, so the app prompts for
  // the phone and the landlord registration number until both are filled (or "not yet" is ticked) or it is dismissed.
  function completeDetails(s) {
    if (s.profile?.completeDetails !== true || s.profile?.completeDismissed) return false;
    return !s.profile.phone || !(s.business?.prsRegistration || s.business?.noRegistration);
  }
  function getView(orgId) { const s = get(orgId); return { ...s, completeDetails: completeDetails(s) }; }
  function dismissCompleteDetails(user) {
    const s = get(user.org_id);
    s.profile.completeDismissed = true;
    save(user.org_id, s);
  }
  function save(orgId, s) {
    db.run(`INSERT INTO org_settings (org_id, doc, updated_at) VALUES (?,?,?) ON CONFLICT(org_id) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at`, orgId, JSON.stringify(s), now());
  }

  function updateProfile(user, body) {
    const name = str(body.name, 120);
    if (!name) throw bad('Enter your name.');
    let phone;
    try { phone = cleanPhone(body.phone); } catch (e) { throw bad(e.message); }
    const s = get(user.org_id);
    s.profile.phone = phone;
    db.tx(() => { db.run('UPDATE users SET name = ?, phone = ? WHERE id = ?', name, phone, user.id); save(user.org_id, s); });
  }

  function updateBusiness(user, body) {
    const org = str(body.orgName, 120);
    if (!org) throw bad('Enter your business or trading name. Use your own name if you let as an individual.');
    const b = {
      noticeAddress: str(body.noticeAddress, 300),
      companyNumber: str(body.companyNumber, 8).toUpperCase(),
      prsRegistration: bool(body.noRegistration) ? '' : str(body.prsRegistration, REG_MAX),
      // "I don't have a registration number yet" (it opens the notice in web/site/registration.js). Information only.
      noRegistration: bool(body.noRegistration),
      redressScheme: str(body.redressScheme, 80),
      icoNumber: str(body.icoNumber, 12).toUpperCase(),
    };
    if (!b.noticeAddress) throw bad('Enter an address in England or Wales where tenants can send you notices. Tenants must be given one.');
    if (b.companyNumber && !/^[A-Z0-9]{8}$/.test(b.companyNumber)) throw bad('A company number has 8 characters, for example 01234567 or SC123456.');
    if (b.icoNumber && !/^[A-Z0-9]{6,12}$/.test(b.icoNumber)) throw bad('Enter the ICO registration number as shown on your certificate.');
    const s = get(user.org_id);
    s.business = b;
    db.tx(() => { db.run('UPDATE orgs SET name = ?, business_name = ?, prs_registration = ? WHERE id = ?', org, org, b.prsRegistration, user.org_id); save(user.org_id, s); });
  }

  // The landlord's payment configuration. With Stripe connected it is applied to their Stripe account first, so
  // what RentWatch shows is always what Stripe does.
  async function updatePayments(user, body) {
    const s = get(user.org_id);
    const methods = { bank: bool(body.bank), card: bool(body.card), bacs: bool(body.bacs) };
    if (!methods.bank && !methods.card && !methods.bacs) throw bad('Keep at least one payment method on, or disconnect your Stripe account to stop online payments.');
    const days = Number(body.reminderDays ?? s.payments.reminders.days);
    if (![1, 3, 5, 7].includes(days)) throw bad('Choose when to send rent reminders.');
    const interval = str(body.payoutInterval ?? s.payments.payoutSchedule.interval, 10);
    if (!Object.keys(PAYOUT_LABEL).includes(interval)) throw bad('Choose how often you are paid out.');
    const weekday = str(body.payoutWeekday ?? s.payments.payoutSchedule.weekday, 10);
    if (interval === 'weekly' && !['monday', 'tuesday', 'wednesday', 'thursday', 'friday'].includes(weekday)) throw bad('Choose the day of the week for payouts.');
    const monthDay = Number(body.payoutMonthDay ?? s.payments.payoutSchedule.monthDay);
    if (interval === 'monthly' && !(Number.isInteger(monthDay) && monthDay >= 1 && monthDay <= 28)) throw bad('Choose a day of the month from 1 to 28 for payouts.');
    const descriptor = str(body.descriptor ?? s.payments.descriptor, 22).toUpperCase();
    if (descriptor && !DESCRIPTOR.test(descriptor)) throw bad('The bank statement text must be 5 to 22 letters, numbers or spaces, with at least one letter.');
    const next = { ...s.payments, methods, payoutSchedule: { interval, weekday, monthDay }, descriptor, reminders: { enabled: bool(body.reminders), days }, receipts: true }; // receipts are always sent
    const acct = s.payments.stripe?.account;
    if (live && acct) {
      const pmc = await stripe.applyMethods(acct, s.payments.stripe.pmc, Object.entries(methods).filter(([, on]) => on).map(([k]) => k));
      await stripe.applyAccountSettings(acct, { payout: next.payoutSchedule, descriptor });
      next.stripe = { ...s.payments.stripe, pmc: pmc.id || s.payments.stripe.pmc, appliedAt: now() };
    }
    s.payments = next;
    save(user.org_id, s);
  }

  // Connecting a bank account. With Stripe, the landlord sets up their Stripe account on Stripe's own secure pages
  // (identity checks and bank details never pass through RentWatch); RentWatch learns the result from Stripe's
  // account.updated event. The demo simulates that page and keeps the last digits only.
  async function connectStripe(user, { email, name }) {
    const { acct, stripe: st } = await ensureStripeAccount(user.org_id, { email, name });
    const link = st.detailsSubmitted ? await stripe.dashboardLink(acct) : await stripe.onboardingLink(acct);
    return { url: link.url, account: acct };
  }
  // The organisation's Stripe Connect account: created once, then reused (Settings and the website set-up).
  async function ensureStripeAccount(orgId, { email, name }) {
    if (!live) throw new HttpError(503, 'Stripe is not configured on this server.');
    const s = get(orgId);
    let acct = s.payments.stripe?.account;
    if (!acct) {
      acct = (await stripe.createAccount({ email, name })).id;
      s.payments.stripe = { account: acct, status: 'pending', chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: false, pmc: null, createdAt: now() };
      save(orgId, s);
    }
    return { acct, stripe: s.payments.stripe };
  }
  // Stripe's account.updated event: whether the landlord can take payments and be paid out, and their bank's last digits.
  function stripeAccountUpdated(acct) {
    const row = db.all('SELECT org_id, doc FROM org_settings').find(r => JSON.parse(r.doc).payments?.stripe?.account === acct.id);
    if (!row) return { ignored: true };
    const s = get(row.org_id), bank = acct.external_accounts?.data?.[0];
    const due = acct.requirements?.currently_due || [];
    s.payments.stripe = { ...s.payments.stripe, chargesEnabled: !!acct.charges_enabled, payoutsEnabled: !!acct.payouts_enabled, detailsSubmitted: !!acct.details_submitted, requirements: due, status: acct.charges_enabled && acct.payouts_enabled ? 'active' : acct.details_submitted ? 'restricted' : 'pending' };
    if (bank) s.payments.payout = { holder: bank.account_holder_name || acct.business_profile?.name || '', last4: bank.last4, sortEnd: String(bank.routing_number || '').slice(-2), bankName: bank.bank_name || '', provider: 'stripe', connectedAt: s.payments.payout?.connectedAt || now() };
    save(row.org_id, s);
    return { org: row.org_id, status: s.payments.stripe.status };
  }
  function connectPayout(user, body) {
    if (live) throw bad('Connect your bank account through Stripe.');
    if (!demo) throw new HttpError(503, "Payouts are connected on the payment provider's secure page, which isn't switched on in this build.");
    const holder = str(body.holder, 120), sort = str(body.sortCode, 8).replace(/-/g, ''), acc = str(body.account, 8);
    if (!holder) throw bad('Enter the name on the account.');
    if (!/^\d{6}$/.test(sort)) throw bad('Enter the 6-digit sort code.');
    if (!/^\d{8}$/.test(acc)) throw bad('Enter the 8-digit account number.');
    const s = get(user.org_id);
    s.payments.payout = { holder, last4: acc.slice(-4), sortEnd: sort.slice(-2), provider: 'demo', connectedAt: now() };
    s.payments.stripe = { account: 'acct_demo_' + user.org_id.slice(0, 8), status: 'active', chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, pmc: null, demo: true };
    save(user.org_id, s);
  }
  function disconnectPayout(user) {
    const s = get(user.org_id);
    s.payments.payout = null;
    if (s.payments.stripe?.demo) s.payments.stripe = null;
    else if (s.payments.stripe) s.payments.stripe = { ...s.payments.stripe, chargesEnabled: false, status: 'disconnected' };
    save(user.org_id, s);
  }

  function updateNotifications(user, body) {
    const s = get(user.org_id);
    s.notifications = Object.fromEntries(Object.keys(DEFAULT_SETTINGS.notifications).map(k => [k, bool(body[k])]));
    save(user.org_id, s);
  }

  // Viewing availability: validated here, then used for every advert that has no viewing times of its own.
  function updateViewings(user, body) {
    let v;
    try { v = cleanAvailability(body, T0()); } catch (e) { throw bad(e.message); }
    const s = get(user.org_id);
    s.viewings = { ...v, updatedAt: now() };
    save(user.org_id, s);
    return s.viewings;
  }
  const availabilityOf = orgId => get(orgId).viewings;

  // What a tenant needs to know about paying this landlord.
  function payConfig(orgId) {
    const p = get(orgId).payments;
    const methods = Object.entries(p.methods).filter(([, on]) => on).map(([k]) => k);
    const ready = live ? !!p.stripe?.chargesEnabled : !!p.payout;
    return { enabled: ready && methods.length > 0, methods };
  }

  return { get, getView, dismissCompleteDetails, save, updateProfile, updateBusiness, updatePayments, connectStripe, ensureStripeAccount, stripeAccountUpdated, connectPayout, disconnectPayout, updateNotifications, updateViewings, availabilityOf, payConfig, live };
}

// Emails the landlord about an event, only if their notification setting for it is on.
export function notifyOwner(db, outbox, orgId, pref, { subject, body, dedupe, tid }) {
  if (!outbox) return;
  const r = db.get('SELECT doc FROM org_settings WHERE org_id = ?', orgId);
  const on = (r ? JSON.parse(r.doc).notifications?.[pref] : undefined) ?? DEFAULT_SETTINGS.notifications[pref];
  if (!on) return;
  const owner = db.get('SELECT u.email FROM orgs o JOIN users u ON u.id = o.owner_id WHERE o.id = ?', orgId);
  if (owner) outbox.enqueue({ orgId, tid, kind: 'owner-' + pref, channel: 'email', recipient: owner.email, subject, body, dedupe });
}
