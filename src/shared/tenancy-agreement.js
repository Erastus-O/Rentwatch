// The tenancy agreement the tenant signs in RentWatch (full tenant journey, Founder 29 Dec 2026).
//
// ONE FILE TO REPLACE: Legal is drafting the real agreement in parallel. Everything in TEMPLATE below is a clearly marked
// DRAFT placeholder (TODO-LEGAL), not a legal tenancy agreement. Replace TEMPLATE (and bump TEMPLATE_VERSION); the
// placeholders ({{name}}) and the renderer stay the same. Pure: no I/O, used by the server (hashing, storing) and safe
// to import in the browser.
//
// Rules the renderer enforces (Founder):
//   - the landlord's details (name or business, address for service, contact) appear only once the landlord approves the
//     checks: before that the landlord block says they will appear on approval;
//   - the tenant signs by ticking "I have read and agree to this tenancy agreement": their full name and the date and
//     time appear as their signature;
//   - what the tenant signs is the agreement's terms (termsOf): any change to them after signing needs a new signature.
export const TEMPLATE_VERSION = 'RW-TA-DRAFT-0.1-2026-12-29';
export const DRAFT_BANNER = 'DRAFT (TODO-LEGAL): placeholder wording for testing. Not a legal tenancy agreement. Legal is drafting the final text.';
export const SIGN_LABEL = 'I have read and agree to this tenancy agreement';
export const LANDLORD_PENDING = 'Your landlord\u2019s details appear here once your landlord approves your checks.';

// The terms: what the tenant agrees to. Changing any of these after the tenant signed needs a new signature.
export const TERM_KEYS = ['tenantName', 'propertyAddress', 'postcode', 'rent', 'dueDay', 'start', 'deposit', 'schemeName', 'templateVersion'];

// TODO-LEGAL: replace this whole template with Legal's agreement. Sections: [heading, body]. Placeholders in {{ }}.
export const TEMPLATE = [
  ['Draft tenancy agreement', '{{draftBanner}}'],
  ['1. The parties', 'Landlord: {{landlordBlock}}\nTenant: {{tenantName}}'],
  ['2. The property', '{{propertyAddress}}, {{postcode}} (the Property).'],
  ['3. The tenancy', 'An assured periodic tenancy, starting on {{start}} and running from month to month. [TODO-LEGAL: Renters\u2019 Rights Act 2025 periodic tenancy wording, notice periods and grounds.]'],
  ['4. Rent', 'The rent is {{rent}} a month, due on day {{dueDay}} of each month, paid through RentWatch. [TODO-LEGAL: rent increase clause (section 13 procedure only).]'],
  ['5. Deposit', 'The deposit is {{deposit}}. It is held by {{schemeName}}, an approved custodial tenancy deposit scheme, until the tenancy ends. RentWatch never holds it. [TODO-LEGAL: prescribed information reference and return of the deposit.]'],
  ['6. The tenant\u2019s obligations', '[TODO-LEGAL: paying rent, using the Property as the only or main home, reasonable care, reporting repairs, access with notice.]'],
  ['7. The landlord\u2019s obligations', '[TODO-LEGAL: repairs (section 11 Landlord and Tenant Act 1985), safety certificates, quiet enjoyment, Decent Homes Standard.]'],
  ['8. Notices', 'The landlord\u2019s address for service in England and Wales is given in section 1. [TODO-LEGAL: section 48 Landlord and Tenant Act 1987 wording; notices by email.]'],
  ['9. Signatures', 'Tenant: {{tenantSignature}}\nLandlord: {{landlordSignature}}'],
];

const gbp = p => '\u00a3' + (Number(p || 0) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = iso => { const d = new Date(String(iso || '') + 'T00:00:00Z'); return Number.isNaN(d.getTime()) ? String(iso || '') : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); };
const when = ms => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }) + ' (UK time)';
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// The terms of a tenancy, from the tenancy record and the tenant's own name (as they gave it when joining).
export function termsOf(t, { tenantName, schemeName }) {
  return { tenantName: String(tenantName || t.tenant?.name || '').trim(), propertyAddress: t.address || '', postcode: t.postcode || '', rent: t.rent || 0, dueDay: t.dueDay || 0,
    start: t.start || '', deposit: t.deposit || 0, schemeName: schemeName || '', templateVersion: TEMPLATE_VERSION };
}
// A stable string of the terms, for the hash the tenant signs (the server hashes it).
export const canonicalTerms = terms => JSON.stringify(TERM_KEYS.map(k => [k, terms[k] ?? '']));

// landlord: { name, business, address, contact } or null (hidden until the landlord approves).
// tenantSignature: { name, at } or null. landlordSignature: { name, at } or null.
export function renderAgreement(terms, { landlord = null, tenantSignature = null, landlordSignature = null } = {}) {
  const landlordBlock = landlord ? [landlord.business && landlord.business !== landlord.name ? `${landlord.name}, trading as ${landlord.business}` : landlord.name, `Address for service: ${landlord.address}`, `Contact: ${landlord.contact}`].join('\n  ') : LANDLORD_PENDING;
  const values = {
    draftBanner: DRAFT_BANNER, landlordBlock, tenantName: terms.tenantName, propertyAddress: terms.propertyAddress, postcode: terms.postcode,
    rent: gbp(terms.rent), dueDay: String(terms.dueDay), start: day(terms.start), deposit: gbp(terms.deposit), schemeName: terms.schemeName,
    tenantSignature: tenantSignature ? `Signed electronically by ${tenantSignature.name} on ${when(tenantSignature.at)}` : 'Not signed yet',
    landlordSignature: landlordSignature ? `Signed electronically by ${landlordSignature.name} on ${when(landlordSignature.at)}` : landlord ? 'Not signed yet' : 'Not signed yet (after approval)',
  };
  const fill = s => s.replace(/\{\{(\w+)\}\}/g, (_, k) => (k in values ? values[k] : `{{${k}}}`));
  const sections = TEMPLATE.map(([h, b]) => ({ heading: fill(h), body: fill(b) }));
  const text = `${sections.map(s => `${s.heading}\n${s.body}`).join('\n\n')}\n\nTemplate ${TEMPLATE_VERSION}`;
  const html = `<article class="ta-doc"><p class="ta-draft">${esc(DRAFT_BANNER)}</p>${sections.slice(1).map(s => `<section><h3>${esc(s.heading)}</h3>${s.body.split('\n').map(l => `<p>${esc(l)}</p>`).join('')}</section>`).join('')}<p class="ta-ver">Template ${esc(TEMPLATE_VERSION)}</p></article>`;
  return { title: sections[0].heading, sections, text, html, landlordShown: !!landlord, tenantSigned: !!tenantSignature, landlordSigned: !!landlordSignature };
}
