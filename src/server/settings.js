// Landlord settings: profile, business details, rent payment configuration and notifications.
// Stored as one validated document per organisation.
import { now } from '../shared/domain.js';
import { bad, HttpError } from './repo.js';

const str = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const bool = v => v === true || v === '1' || v === 'true';

export const DEFAULT_SETTINGS = {
  profile: { phone: '' },
  business: { noticeAddress: '', companyNumber: '', prsRegistration: '', redressScheme: '', icoNumber: '' },
  payments: { payout: null, methods: { bank: true, card: true }, reminders: { enabled: true, days: 3 }, receipts: true },
  notifications: { paymentReceived: true, paymentFailed: true, shortfall: true, enquiry: true, inventory: true },
};

export function makeSettings(db, { demo }) {
  function get(orgId) {
    const r = db.get('SELECT doc FROM org_settings WHERE org_id = ?', orgId);
    const s = r ? JSON.parse(r.doc) : {}, D = DEFAULT_SETTINGS;
    return {
      profile: { ...D.profile, ...s.profile },
      business: { ...D.business, ...s.business },
      payments: { ...D.payments, ...s.payments, methods: { ...D.payments.methods, ...s.payments?.methods }, reminders: { ...D.payments.reminders, ...s.payments?.reminders } },
      notifications: { ...D.notifications, ...s.notifications },
    };
  }
  function save(orgId, s) {
    db.run(`INSERT INTO org_settings (org_id, doc, updated_at) VALUES (?,?,?) ON CONFLICT(org_id) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at`, orgId, JSON.stringify(s), now());
  }

  function updateProfile(user, body) {
    const name = str(body.name, 120);
    if (!name) throw bad('Enter your name.');
    const phone = str(body.phone, 30);
    if (phone && !/^[+\d][\d\s()-]{6,}$/.test(phone)) throw bad('Enter a valid phone number, or leave it blank.');
    const s = get(user.org_id);
    s.profile.phone = phone;
    db.tx(() => { db.run('UPDATE users SET name = ? WHERE id = ?', name, user.id); save(user.org_id, s); });
  }

  function updateBusiness(user, body) {
    const org = str(body.orgName, 120);
    if (!org) throw bad('Enter your business or trading name. Use your own name if you let as an individual.');
    const b = {
      noticeAddress: str(body.noticeAddress, 300),
      companyNumber: str(body.companyNumber, 8).toUpperCase(),
      prsRegistration: str(body.prsRegistration, 40),
      redressScheme: str(body.redressScheme, 80),
      icoNumber: str(body.icoNumber, 12).toUpperCase(),
    };
    if (!b.noticeAddress) throw bad('Enter an address in England or Wales where tenants can send you notices. Tenants must be given one.');
    if (b.companyNumber && !/^[A-Z0-9]{8}$/.test(b.companyNumber)) throw bad('A company number has 8 characters, for example 01234567 or SC123456.');
    if (b.icoNumber && !/^[A-Z0-9]{6,12}$/.test(b.icoNumber)) throw bad('Enter the ICO registration number as shown on your certificate.');
    const s = get(user.org_id);
    s.business = b;
    db.tx(() => { db.run('UPDATE orgs SET name = ? WHERE id = ?', org, user.org_id); save(user.org_id, s); });
  }

  function updatePayments(user, body) {
    const s = get(user.org_id);
    const methods = { bank: bool(body.bank), card: bool(body.card) };
    if (!methods.bank && !methods.card) throw bad('Keep at least one payment method on, or disconnect your payout account to stop online payments.');
    const days = Number(body.reminderDays ?? s.payments.reminders.days);
    if (![1, 3, 5, 7].includes(days)) throw bad('Choose when to send rent reminders.');
    s.payments = { ...s.payments, methods, reminders: { enabled: bool(body.reminders), days }, receipts: true }; // receipts are always sent
    save(user.org_id, s);
  }

  // In production the landlord connects their bank account on the payment provider's own secure page,
  // and RentWatch only learns the result. The demo simulates that page and keeps the last digits only.
  function connectPayout(user, body) {
    if (!demo) throw new HttpError(503, "Payouts are connected on the payment provider's secure page, which isn't switched on in this build.");
    const holder = str(body.holder, 120), sort = str(body.sortCode, 8).replace(/-/g, ''), acc = str(body.account, 8);
    if (!holder) throw bad('Enter the name on the account.');
    if (!/^\d{6}$/.test(sort)) throw bad('Enter the 6-digit sort code.');
    if (!/^\d{8}$/.test(acc)) throw bad('Enter the 8-digit account number.');
    const s = get(user.org_id);
    s.payments.payout = { holder, last4: acc.slice(-4), sortEnd: sort.slice(-2), provider: 'demo', connectedAt: now() };
    save(user.org_id, s);
  }
  function disconnectPayout(user) {
    const s = get(user.org_id);
    s.payments.payout = null;
    save(user.org_id, s);
  }

  function updateNotifications(user, body) {
    const s = get(user.org_id);
    s.notifications = Object.fromEntries(Object.keys(DEFAULT_SETTINGS.notifications).map(k => [k, bool(body[k])]));
    save(user.org_id, s);
  }

  // What a tenant needs to know about paying this landlord.
  function payConfig(orgId) {
    const p = get(orgId).payments;
    const methods = Object.entries(p.methods).filter(([, on]) => on).map(([k]) => k);
    return { enabled: !!p.payout && methods.length > 0, methods };
  }

  return { get, save, updateProfile, updateBusiness, updatePayments, connectPayout, disconnectPayout, updateNotifications, payConfig };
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
