// The landlord registration number on phase 1 of the set-up (web/site/Onboard.jsx). Wording from Legal's memo of
// 29 Dec 2026 (company/legal/compliance/2026-12-29-landlord-setup-phase1-registration-and-google-signup.md, section 4),
// kept in this one constant so it is easy to change. Informative, not a warning: shown inline under the field when it
// is empty, and the landlord can carry on. No penalty or fee figures. A blank field is never used for anything else
// (no flags, reports or scoring), and RentWatch never shows a "verified" or "registered" badge.
export const REG_LINKS = {
  register: 'https://www.gov.uk/register-your-rental-property',
  guidance: 'https://www.gov.uk/guidance/register-your-rental-property-service-guidance-for-landlords',
  licence: 'https://www.gov.uk/house-in-multiple-occupation-licence',
};
export const REG_NOTICE = {
  label: 'Landlord registration number (optional)',
  hint: 'From the government\u2019s Register your rental property service. You can add it later.',
  notYet: 'I don\u2019t have a registration number yet',
  title: 'No registration number yet?',
  short: 'Most private landlords in England must register themselves and each rental property on the government\u2019s new Register your rental property service, which is opening region by region from December 2026, with a deadline that depends on where the property is. If you need to register and don\u2019t, the council can fine you and you may not be able to get a possession order. RentWatch can\u2019t give legal advice, so please check what applies to you.',
  check: { text: 'Check if and when you need to register (GOV.UK)', href: REG_LINKS.register },
  more: 'Learn more',
  sections: [
    ['What is landlord registration?', 'The Renters\u2019 Rights Act 2025 created a national database of private landlords and rental homes in England, called Register your rental property. Landlords register themselves and each property, pay a yearly fee for each property, and get a landlord registration number and a number for each property.'],
    ['When do I need to register?', 'The service opened on 15 December 2026 and is being introduced one region at a time. Each region has a three-month window. Your deadline depends on where your property is, not where you live. You can register before your region\u2019s window opens.'],
    ['Who needs to register?', 'Most private landlords who let homes in England on assured or regulated tenancies, including companies and joint owners. There are some exceptions. GOV.UK explains who needs to register.'],
    ['What if I need to register and don\u2019t?', 'Once the deadline for your property has passed, the council can give you a fine, and larger penalties apply to repeated failures or false information. In most cases a court will not make a possession order unless you and the property are registered. Tenants or the council may also be able to apply for a rent repayment order in some cases.'],
    ['Council licences are separate.', 'Your council may also require a licence for your property, for example a house in multiple occupation (HMO) or a home in a selective licensing area. We\u2019ll ask about this when you add your properties.'],
    ['Can RentWatch tell me if I need to register?', 'No. RentWatch can\u2019t give legal advice and doesn\u2019t check your number with the government. Your number is for your own records in RentWatch, and you can add or change it at any time.'],
  ],
  links: [
    { text: 'Register your rental property (GOV.UK)', href: REG_LINKS.register },
    { text: 'Guidance for landlords (GOV.UK)', href: REG_LINKS.guidance },
    { text: 'Find out if you need a licence from your council (GOV.UK)', href: REG_LINKS.licence },
  ],
};
// Shown when the number is empty or "not yet" is ticked; never once a number is entered.
// Shown when the landlord ticks "I don't have a registration number yet" (Founder, 29 Dec 2026).
export const showRegNotice = f => !!f.noRegistration;
