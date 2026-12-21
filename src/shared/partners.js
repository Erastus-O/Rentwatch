// Inventory companies that want to join RentWatch's clerk panel. Shared by the website form and the server.
export const PARTNER_SERVICES = [['checkin', 'Check-in inventories'], ['midterm', 'Mid-tenancy inspections'], ['checkout', 'Check-out reports'], ['repairs', 'Repairs']];
export const REPAIRS_DESC = 'Fixing what an inspection finds or a tenant reports, such as leaks, damp, broken appliances, doors and fittings, with photos before and after.';
export const PARTNER_SIZES = [['1', 'Just me'], ['2-5', '2 to 5 clerks'], ['6-20', '6 to 20 clerks'], ['21+', 'More than 20 clerks']];
export const PARTNER_BODIES = [['aiic', 'AIIC'], ['abic', 'ABIC'], ['other', 'Another body'], ['none', 'Not a member']];

// Check an application. Returns { error } or { value } with only the fields we keep.
export function checkPartner(b = {}) {
  const s = (v, n) => String(v ?? '').trim().slice(0, n);
  const v = {
    company: s(b.company, 120), contact: s(b.contact, 120), email: s(b.email, 200).toLowerCase(), phone: s(b.phone, 30),
    areas: s(b.areas, 300).toUpperCase().split(/[\s,;]+/).filter(Boolean).slice(0, 60),
    services: (Array.isArray(b.services) ? b.services : []).filter(x => PARTNER_SERVICES.some(p => p[0] === x)),
    size: PARTNER_SIZES.some(p => p[0] === b.size) ? b.size : '',
    body: PARTNER_BODIES.some(p => p[0] === b.body) ? b.body : '',
    insured: !!b.insured, website: s(b.website, 200), note: s(b.note, 1500),
  };
  if (!v.company) return { error: "Enter your company's name." };
  if (!v.contact) return { error: 'Enter a contact name.' };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email)) return { error: 'Enter a valid email.' };
  if (!v.areas.length) return { error: 'Enter the postcode areas or districts you cover, such as LS, PE1 or YO10.' };
  if (v.areas.some(a => !/^[A-Z]{1,2}(\d[A-Z\d]?)?$/.test(a))) return { error: 'Write areas as postcode areas or districts, such as LS, PE1 or YO10, separated by commas.' };
  if (!v.services.length) return { error: 'Choose at least one service you offer.' };
  if (!v.size) return { error: 'Say how many clerks you have.' };
  if (!v.insured) return { error: 'Clerks on the panel need professional indemnity and public liability insurance.' };
  if (!b.consent) return { error: 'Agree to RentWatch contacting you about your application.' };
  return { value: v };
}
