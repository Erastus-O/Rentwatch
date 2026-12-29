// The tenancy agreement the tenant signs in RentWatch (full tenant journey, Founder 29 Dec 2026).
//
// Template body: Legal's DRAFT assured periodic tenancy agreement and written statement of terms (England), v0.1,
// company/legal/compliance/2026-12-29-assured-periodic-tenancy-agreement-template-DRAFT.md (clauses 1-18, the
// signature table and the tick-box label). DRAFT: STAGING ONLY. A qualified solicitor must review it before any real
// landlord or tenant relies on it. The content required by S.I. 2026/324 was not checked line by line (see the memo).
//
// Rules the renderer enforces (Founder decisions on Legal's memo, 29 Dec 2026):
//   - the landlord's name (and business name) and address for service (s.48 LTA 1987) are in the text the tenant signs;
//     on approval only the landlord's signature line and date are added;
//   - the tenant signs by ticking the box (unticked by default) whose label says the tick is their signature;
//   - what is signed is the exact text shown (SHA-256 of `text`); any change to a filled-in value afterwards needs a new
//     signature. The fingerprint is printed outside the hashed text (it can't contain itself).
// Pure: no I/O. Used by the server (hashing, storing, PDF) and safe to import in the browser.
export const TEMPLATE_VERSION = 'RW-APT-DRAFT-0.1-2026-12-29';
export const TICK_VERSION = 'RW-APT-TICK-0.1-2026-12-29';
export const DRAFT_BANNER = 'DRAFT: staging only. Not for use with real tenants. A qualified solicitor must review this template before any landlord or tenant relies on it. England only.';
// The box the tenant ticks (template, "Signatures"). The tick is the tenant's signature.
export const tickLabel = tenantName => `I have read this tenancy agreement and the documents listed in clause 16. I agree to its terms. I intend ticking this box to be my signature, and I understand that my name, ${tenantName}, will appear on the agreement as my signature.`;
export const TICK_NOTE = 'If your landlord approves and signs, this becomes a binding tenancy agreement. You can withdraw before your landlord signs.';
// The landlord's confirmation on the Approve button (template, "Signatures").
export const LANDLORD_CONFIRM = 'I have reviewed the evidence and recorded my right to rent check for every adult who will live here. I approve this tenant and sign this tenancy agreement. I intend clicking "Approve and sign" to be my signature.';
// Legacy name kept for screens: the label shown with the box.
export const SIGN_LABEL = 'I agree and sign';

// The filled-in values the tenant signs. Changing any of them after the tenant ticked needs a new signature.
export const TERM_KEYS = ['templateVersion', 'documentId', 'landlordName', 'landlordBusiness', 'landlordAddress', 'landlordPrs', 'tenantName', 'propertyAddress', 'postcode', 'included',
  'start', 'dueDay', 'rent', 'firstRentDue', 'deposit', 'depositWeeks', 'schemeName', 'clause16'];

const gbp = p => '\u00a3' + (Number(p || 0) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = iso => { const d = new Date(String(iso || '') + 'T00:00:00Z'); return Number.isNaN(d.getTime()) ? String(iso || '') : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); };
const when = ms => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }) + ' (UK time)';
const ord = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const under1000 = n => { const h = Math.floor(n / 100), r = n % 100; const rest = r < 20 ? ONES[r] : TENS[Math.floor(r / 10)] + (r % 10 ? '-' + ONES[r % 10] : ''); return [h ? ONES[h] + ' hundred' : '', rest].filter(Boolean).join(h && rest ? ' and ' : ''); };
// Pence to words, for example 95050 -> "nine hundred and fifty pounds and fifty pence".
export function poundsInWords(p) {
  const pounds = Math.floor(p / 100), pence = p % 100;
  const th = Math.floor(pounds / 1000), rest = pounds % 1000;
  const w = pounds === 0 ? 'zero' : [th ? under1000(th) + ' thousand' : '', rest ? under1000(rest) : ''].filter(Boolean).join(rest && rest < 100 && th ? ' and ' : ' ');
  return `${w} pound${pounds === 1 ? '' : 's'}${pence ? ` and ${under1000(pence)} pence` : ''}`;
}

// The terms of a tenancy: the tenancy record, the tenant's name as they gave it, the landlord's details, the scheme and
// the clause 16 documents ([{ label, at }], available in RentWatch before signing).
export function termsOf(t, { tenantName, landlord = {}, schemeName = '', clause16 = [] }) {
  const weeks = (t.rent || 0) * 12 >= 5000000 ? 6 : 5;
  return {
    templateVersion: TEMPLATE_VERSION, documentId: `RW-TA-${t.id}`,
    landlordName: String(landlord.name || '').trim(), landlordBusiness: String(landlord.business || '').trim(), landlordAddress: String(landlord.address || '').trim(), landlordPrs: String(landlord.prs || '').trim(),
    tenantName: String(tenantName || t.tenant?.name || '').trim(), propertyAddress: t.address || '', postcode: t.postcode || '',
    included: t.unit ? `${t.unit} (the whole of that home)` : 'The whole of the home at the address above',
    start: t.start || '', dueDay: t.dueDay || 0, rent: t.rent || 0, firstRentDue: t.firstDue || t.start || '', deposit: t.deposit || 0, depositWeeks: weeks, schemeName,
    clause16: clause16.map(d => `${d.label}|${d.at || ''}`),
  };
}
export const canonicalTerms = terms => JSON.stringify(TERM_KEYS.map(k => [k, terms[k] ?? '']));

// The agreement text, clause by clause (Legal's draft v0.1; optional [bracketed] parts left out unless they apply).
function sections(v, sig) {
  const landlordLine = v.landlordBusiness && v.landlordBusiness !== v.landlordName ? `${v.landlordName} trading as ${v.landlordBusiness}` : v.landlordName;
  const docs = v.clause16.map(x => { const [label, at] = x.split('|'); return `- ${label}: ${at ? `available in RentWatch since ${day(at.slice(0, 10))}` : 'not given yet'}`; });
  return [
    ['About this agreement', `This is a tenancy agreement for your home. It is also the written statement of terms that the law requires your landlord to give you before the tenancy starts.
This is an assured periodic tenancy under the Housing Act 1988, as changed by the Renters' Rights Act 2025. That means:
- the tenancy has no fixed end date. It runs from month to month until you end it, or a court orders that it ends;
- you can end it by giving at least two months' notice in writing (clause 11);
- your landlord can end it only by getting a possession order from a court, on one of the legal grounds, after giving you the right notice (clause 12). Your landlord cannot end it just by giving notice.
Nothing in this agreement takes away a right the law gives you. If any part of it conflicts with the law, the law applies.`],
    ['1. The parties and the home', [
      `Landlord: ${landlordLine}`,
      `Landlord's address for notices (clause 15): ${v.landlordAddress}`,
      'Landlord\'s email for notices: none agreed',
      ...(v.landlordPrs ? [`Landlord's registration number on the Private Rented Sector Database: ${v.landlordPrs}`] : []),
      `Tenant: ${v.tenantName}`,
      'Tenant\'s email for notices: none agreed',
      `The home: ${v.propertyAddress}, ${v.postcode}`,
      `What is included: ${v.included}`,
    ].join('\n')],
    ['2. Start date', `The tenancy starts on ${day(v.start)}. It is a monthly periodic tenancy. Each period starts on the ${ord(v.dueDay)} day of the month.`],
    ['3. Rent', `- The rent is ${gbp(v.rent)} a month (${poundsInWords(v.rent)}).
- Rent is due in advance on the ${ord(v.dueDay)} day of each month. The first payment of ${gbp(v.rent)} is due on ${day(v.firstRentDue)}, after this agreement is signed by everyone; RentWatch asks you to pay it once your landlord has signed. [Solicitor to confirm the apportionment of any days between the start date and the first rent day.]
- You pay by card or bank payment in RentWatch, through its payment provider (Stripe), to your landlord's own account. RentWatch does not collect or hold rent.
- Your landlord must not ask for, or accept, rent before this agreement is signed, or more rent in advance than the law allows.
- The rent includes: nothing.
- You pay separately: council tax, gas, electricity, water, broadband and the TV licence.`],
    ['4. Rent increases', `- Your landlord can increase the rent only by using the legal process in section 13 of the Housing Act 1988: by serving the prescribed notice (currently Form 4A) proposing a new rent; no more than once a year, and not in the first year of the tenancy [solicitor to confirm the exact rule for the first increase]; giving you at least two months' notice before the new rent starts.
- If you think the new rent is more than the market rent, you can apply to the First-tier Tribunal (Property Chamber) before the date the new rent starts. The tribunal cannot set a rent higher than the one your landlord proposed.
- The rent can also change if you and your landlord agree it in writing.
- There is no other way to increase the rent. Any clause that tries to set automatic increases has no effect.`],
    ['5. Deposit', v.deposit > 0 ? `- The deposit is ${gbp(v.deposit)}. It is not more than the legal limit (${v.depositWeeks === 6 ? 'six weeks\' rent, because the yearly rent is £50,000 or more' : 'five weeks\' rent, because the yearly rent is under £50,000'}).
- You pay the deposit only after this agreement has been signed by everyone, by the deposit protection scheme's payment route shown to you in RentWatch after your landlord signs.
- Your landlord must protect the deposit in ${v.schemeName}, a government-approved custodial tenancy deposit scheme, within 30 days of receiving it, and within the same 30 days give you (and anyone who paid towards it) the prescribed information about the deposit and the scheme. The scheme holds the money for the whole tenancy. RentWatch never holds it.
- At the end of the tenancy, the deposit is repaid through the scheme. Your landlord may ask to keep part of it only for: unpaid rent or other money you owe under this agreement; damage to the home or the items in the inventory, beyond fair wear and tear, compared with the check-in inventory; missing items from the inventory.
- If you and your landlord cannot agree, either of you can use the scheme's free dispute service.` : 'There is no deposit.'],
    ['6. Your landlord\'s repair and safety duties', `Your landlord must:
- keep in repair the structure and outside of the home (including drains, gutters and outside pipes);
- keep in repair and working order the installations for water, gas, electricity, sanitation, space heating and hot water;
- make sure the home is fit for human habitation at the start of the tenancy and throughout it;
- carry out repairs within a reasonable time after you report them, and make good any damage caused by the work;
- give you a copy of the current gas safety record (if there is a gas appliance) before you move in and each year, the energy performance certificate, and the electrical installation condition report before you move in;
- make sure smoke alarms are fitted on every storey used as living accommodation, and carbon monoxide alarms in rooms with a fixed combustion appliance (except gas cookers), and that they work on the day the tenancy starts.
Your landlord does not have to repair damage you or your visitors cause, or things you are entitled to remove.`],
    ['7. Your duties', `You must:
- pay the rent on time;
- look after the home in a "tenant-like" way: for example, keep it clean, heat and air it reasonably to avoid condensation, do small jobs such as changing light bulbs, and not damage it;
- tell your landlord promptly about any repair needed (you can do this in RentWatch);
- not use the home for anything illegal, and not cause a nuisance or annoyance to neighbours;
- pay the council tax and the bills listed in clause 3, unless the law says otherwise;
- not sublet the whole home, take in a lodger, or assign the tenancy without your landlord's written permission;
- not make alterations or redecorate without your landlord's written permission, which your landlord must not refuse unreasonably [solicitor to confirm whether a reasonableness test applies by law or only by this agreement];
- leave the home and any inventory items in the same condition as at the start (fair wear and tear excepted) when the tenancy ends.`],
    ['8. Access', `- Your landlord, or someone acting for them, may enter to inspect the condition of the home or to carry out repairs or safety checks, at a reasonable time of day and after giving you at least 24 hours' notice in writing.
- In an emergency (for example a gas leak, flood or fire), they may enter without notice.
- Otherwise, your landlord must not enter without your agreement. You have the right to live in the home without interference.`],
    ['9. Pets', `- You must ask your landlord in writing if you want to keep a pet, and describe the pet.
- Your landlord must reply in writing within 28 days (or within the extra time the law allows if they need more information or a superior landlord's consent).
- Your landlord must not refuse unreasonably. If they refuse, they must give a reason. You can complain about an unreasonable refusal.
- Your landlord cannot make you take out pet insurance as a condition of agreeing.`],
    ['10. Other people living in the home', `- Only the tenant named in clause 1 may live in the home as their home.
- Your landlord must check the right to rent of every adult who lives in the home. Tell your landlord before any other adult moves in.`],
    ['11. Ending the tenancy: you', `- You can end the tenancy by giving your landlord at least two months' notice in writing [solicitor to confirm whether the notice must end on a particular day and whether notice can be given in the first months of the tenancy].
- The tenancy ends when your notice ends, unless you and your landlord agree in writing to an earlier date.
- When you leave, return all keys and give a forwarding address for the deposit return.`],
    ['12. Ending the tenancy: your landlord', `- Your landlord can end the tenancy only by getting a possession order from a court. They must: (1) serve a notice seeking possession under section 8 of the Housing Act 1988, in the prescribed form, stating the legal ground(s) they rely on and giving the notice period the law sets for each ground; then (2) apply to the court, and prove the ground.
- The grounds are set out in Schedule 2 to the Housing Act 1988 (as changed by the Renters' Rights Act 2025). They include, for example: the landlord or a close family member needing to move in; the landlord selling; serious rent arrears; breach of this agreement; anti-social behaviour. Some grounds cannot be used in the first year of the tenancy. Some are mandatory and others are discretionary (the court decides whether it is reasonable).
- Your landlord cannot end the tenancy by "section 21" notice (abolished from 1 May 2026), change the locks, cut off services or harass you to make you leave. Doing so can be a criminal offence.`],
    ['13. Joint tenants', 'If there is more than one tenant, each of you is responsible jointly and individually for paying all the rent and keeping all the terms. This means your landlord can ask any one of you for the whole rent if it is not paid.'],
    ['14. Payments you can be asked for', 'Your landlord can ask you only for the payments the Tenant Fees Act 2019 allows: the rent, the deposit, the bills in clause 3, a charge (no more than the law allows) for a lost key or replacing a security device, a charge if you ask to change the tenancy (capped by law), and council tax and utilities. Any other charge is not allowed. RentWatch never charges tenants.'],
    ['15. Notices and addresses', `- Your landlord's address in England and Wales where you can send notices, including notices in court proceedings, is: ${v.landlordAddress}. (This is the address required by section 48 of the Landlord and Tenant Act 1987. Until your landlord gives you this address, rent is treated as not due.)
- RentWatch messages are a convenient way to talk to each other. A RentWatch message is not a legal notice unless it is also sent to the address above.`],
    ['16. Information you have been given', `Before you signed this agreement, your landlord gave you, through RentWatch, the documents below. You can download them at any time from the Evidence section.
- This agreement (the written statement of terms): shown to you in RentWatch before you signed (see the signature record)
${docs.join('\n')}${docs.length ? '\n' : ''}- Information about the deposit scheme (before payment); the prescribed information follows within 30 days of payment`],
    ['17. Your information', 'Your landlord uses your personal information to manage this tenancy, and RentWatch uses it to run the service. How: ask your landlord for their privacy information, and see https://rentwatch.org.uk/#privacy.'],
    ['18. The whole agreement and the law', `- This agreement, the inventory and the documents in clause 16 are the whole agreement. Changes must be agreed in writing by you and your landlord.
- RentWatch provides the software only. RentWatch is not a party to this agreement, is not your landlord's agent, and does not give legal advice.
- This agreement is governed by the law of England and Wales, and the courts of England and Wales deal with any dispute.`],
    ['Signatures', `This agreement is signed electronically. Each person signs by ticking the confirmation box in RentWatch after reading the whole agreement. RentWatch records who signed, when, and the exact version signed (its fingerprint is printed with this document).
Tenant: ${v.tenantName} | ${sig.tenant ? `Signed ${when(sig.tenant.at)}` : 'Not signed yet'} | Ticked the signature box in RentWatch | ${sig.tenant?.id || '-'}
Landlord: ${v.landlordName}${v.landlordBusiness && v.landlordBusiness !== v.landlordName ? ` for ${v.landlordBusiness}` : ''} | ${sig.landlord ? `Signed ${when(sig.landlord.at)}` : 'Not signed yet'} | Clicked "Approve and sign" in RentWatch | ${sig.landlord?.id || '-'}`],
  ];
}

// The text the tenant reads and signs is rendered WITHOUT the signature lines filled in (so their tick doesn't change
// what they signed); the executed version adds the signature lines. tenantSignature / landlordSignature: { at, id }.
export function renderAgreement(terms, { tenantSignature = null, landlordSignature = null } = {}) {
  const secs = sections(terms, { tenant: tenantSignature, landlord: landlordSignature }).map(([heading, body]) => ({ heading, body }));
  const head = `Assured periodic tenancy agreement (England)\n${DRAFT_BANNER}\nTemplate version: ${terms.templateVersion} · Document ID: ${terms.documentId}`;
  const text = `${head}\n\n${secs.map(s => `${s.heading}\n${s.body}`).join('\n\n')}\n`;
  const html = `<article class="ta-doc"><p class="ta-draft">${esc(DRAFT_BANNER)}</p><p class="ta-ver">Template version ${esc(terms.templateVersion)} · Document ID ${esc(terms.documentId)}</p>${secs.map(s => `<section><h3>${esc(s.heading)}</h3>${s.body.split('\n').map(l => `<p>${esc(l)}</p>`).join('')}</section>`).join('')}</article>`;
  return { title: 'Assured periodic tenancy agreement (England)', sections: secs, text, html, tenantSigned: !!tenantSignature, landlordSigned: !!landlordSignature };
}

// The completion certificate added to the executed PDF (the events, without IP addresses).
export function completionCertificate({ documentId, signedTextHash, tenant, landlord, deliveries = [] }) {
  return [
    'Completion certificate',
    `Document ID: ${documentId}`, `Template version: ${TEMPLATE_VERSION}`, `SHA-256 of the text the tenant was shown and signed: ${signedTextHash}`,
    `Tenant: ${tenant.name}, signed ${when(tenant.at)} by ticking the box (label version ${TICK_VERSION}, unticked by default). Record ${tenant.id}.`,
    'Documents shown to the tenant before signing:', ...deliveries.map(d => `- ${d.label}: first shown ${when(d.at)}`),
    `Landlord: ${landlord.name}, approved and signed ${when(landlord.at)} ("Approve and sign"; decision ${landlord.decisionId}, report version ${landlord.reportVersion}). Record ${landlord.id}.`,
    'Produced by RentWatch. RentWatch is not a party to this agreement.',
  ].join('\n');
}
