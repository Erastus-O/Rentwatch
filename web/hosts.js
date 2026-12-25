// Which website goes with the address this page is on, so links never cross environments:
//   app. / admin.rentwatch.org.uk          → https://rentwatch.org.uk          (production)
//   staging-app. / staging-admin.…         → https://staging.rentwatch.org.uk  (staging)
//   the website itself, localhost, previews → '' (same address)
export function siteOrigin(host = typeof location !== 'undefined' ? location.hostname : '') {
  if (/^staging-(app|admin)\.rentwatch\.org\.uk$/.test(host)) return 'https://staging.rentwatch.org.uk';
  if (/^(app|admin)\.rentwatch\.org\.uk$/.test(host)) return 'https://rentwatch.org.uk';
  return '';
}
// The app that goes with the website this page is on (for the website preview build's sign-in link).
export function appOrigin(host = typeof location !== 'undefined' ? location.hostname : '') {
  if (host === 'staging.rentwatch.org.uk' || /^staging-(app|admin)\./.test(host)) return 'https://staging-app.rentwatch.org.uk';
  return 'https://app.rentwatch.org.uk';
}
