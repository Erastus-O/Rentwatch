// Landlord details for phase 1 of the set-up (website /start; Founder, 29 Dec 2026). Shared by the set-up page and the
// server (src/server/onboarding.js), so both check the same way. The server's check is the one that counts.
export const NAME_MAX = 60, BUSINESS_MAX = 120, EMAIL_MAX = 200, PHONE_MAX = 30, REG_MAX = 40, PASSWORD_MIN = 10;
export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const str = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// UK phone numbers, loosely: digits and spaces, starting 0 (10 or 11 digits) or +44 (then 9 or 10 digits). Empty is fine.
export function cleanPhone(v) {
  const p = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (!p) return '';
  const digits = p.replace(/\D/g, '');
  const ok = /^\+?[\d ]+$/.test(p) && p.length <= PHONE_MAX
    && ((/^\+44/.test(p) && (digits.length === 11 || digits.length === 12)) || (/^0/.test(p) && (digits.length === 10 || digits.length === 11)));
  if (!ok) throw new Error('Enter a UK phone number, for example 07700 900123 or +44 7700 900123, or leave it blank.');
  return p;
}

// The details as typed to the details as stored. Throws an Error with the words to show. google: the email comes from
// Google (verified there) and the password is optional.
export function cleanLandlord(body = {}, { google = false } = {}) {
  const firstName = str(body.firstName, NAME_MAX), lastName = str(body.lastName, NAME_MAX);
  if (!firstName) throw new Error('Enter your first name.');
  if (!lastName) throw new Error('Enter your last name.');
  const business = str(body.business, BUSINESS_MAX);
  const email = String(body.email ?? '').trim().toLowerCase();
  if (!google && (!EMAIL_RE.test(email) || email.length > EMAIL_MAX)) throw new Error('Enter a valid email address.');
  const phone = cleanPhone(body.phone);
  const registration = body.noRegistration ? '' : str(body.registration, REG_MAX);
  if (String(body.registration ?? '').trim().length > REG_MAX && !body.noRegistration) throw new Error(`The registration number can be at most ${REG_MAX} characters.`);
  const password = String(body.password ?? '');
  if (!google || password) {
    if (password.length < PASSWORD_MIN) throw new Error(`Use at least ${PASSWORD_MIN} characters for your password.`);
    if (password !== String(body.confirm ?? '')) throw new Error('The two passwords are different.');
  }
  // One unticked box (Legal, 29 Dec 2026): "I'm 18 or over, I accept the terms and I have read the privacy notice".
  if (!body.adult || !body.terms || !body.privacy) throw new Error('Confirm you are 18 or over, accept the terms and read the privacy notice to continue.');
  return { firstName, lastName, name: `${firstName} ${lastName}`, business, email, phone, registration, password };
}
