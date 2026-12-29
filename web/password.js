// Password strength advice, shared by the app's forms (web/access.jsx) and the website's set-up page. Only the length
// is required (the server checks it too); the rest is advice.
export const PW_TIPS = [
  [p => p.length >= 10, 'Use at least 10 characters.'],
  [p => /\d/.test(p), 'Add a number.'],
  [p => /[^A-Za-z0-9]/.test(p), 'Add a symbol, such as ! or #.'],
  [p => /[a-z]/.test(p) && /[A-Z]/.test(p), 'Mix capital and small letters.'],
  [p => p.length >= 14, 'Longer is stronger: try 14 characters or more.'],
];
export function pwStrength(p = '') {
  const score = PW_TIPS.filter(([ok]) => ok(p)).length;
  const tone = !p ? 'empty' : p.length < 10 ? 'weak' : score >= 4 ? 'strong' : 'fair';
  const tip = tone === 'strong' ? 'Strong password.' : PW_TIPS.find(([ok]) => !ok(p))?.[1];
  return { score, tip, tone };
}
