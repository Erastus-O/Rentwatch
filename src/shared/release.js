// Release batches. Areas named in RW_HOLD_BACK (comma-separated) are held back: the website hides them and every
// server answers their pages and APIs with 404. Production sets RW_HOLD_BACK; staging and localhost leave it unset,
// so they show everything. Release an area by removing it from RW_HOLD_BACK in Vercel (Production) and redeploying.
export const AREAS = {
  // For Developers: the website section, the workspace at /develop and its API, and developer access requests.
  developers: /^\/(develop(\/|\?|$)|build\/develop\.(js|css)(\?|$)|api\/v1\/dev\/|api\/v1\/access-requests(\/|\?|$))/,
  // For Investors: the website section, the investor area at /invest and its API, and investor update sign-ups.
  investors: /^\/(invest(\/|\?|$)|build\/invest\.(js|css)(\?|$)|api\/v1\/invest\/|api\/public\/investors(\/|\?|$))/,
  // Lettings (batch 2, viewings and applications only): the renter sign-up, applications and decisions API, and the staff
  // Lettings API. Its screens live inside the app and admin bundles and appear only when the server runs Lettings.
  // Viewing booking on the website is not part of it (released in batch 1). Held back on production until the Founder
  // switches it on; the server also refuses to run Lettings while it is held back (lettingsMode in src/server/lettings.js).
  lettings: /^\/api\/(lettings\/|v1\/ops\/lettings(\/|\?|$))/,
};

export function heldBack(value = '') {
  return new Set(String(value).split(',').map(s => s.trim().toLowerCase()).filter(a => a in AREAS));
}

// The held-back area a request path belongs to, or null.
export function heldArea(path, held) {
  for (const a of held) if (AREAS[a].test(path)) return a;
  return null;
}
