// Network plumbing and small helpers shared by every screen.
export class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

let onUnauthorised = () => {};
export const setUnauthorisedHandler = fn => { onUnauthorised = fn; };

// Every write carries the X-RentWatch header; the server refuses writes without it.
export async function api(method, path, body, headers = {}) {
  const r = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/api/auth/signin') onUnauthorised();
  if (!r.ok) throw new ApiError(r.status, data.error || 'Something went wrong.');
  return data;
}

export const tPath = (t, p = '') => `/api/tenancies/${encodeURIComponent(t.id)}${p}`;
export const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now());

export const UI_KEY = 'rentwatch.ui';
export const loadUI = () => {
  try { return JSON.parse(sessionStorage.getItem(UI_KEY) || '{}'); } catch { return {}; }
};
export const saveUI = ui => { try { sessionStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch { /* storage unavailable */ } };
// True in the self-contained browser demo, where the server runs inside the page.
export const BROWSER_DEMO = typeof __RW_BROWSER_DEMO__ !== 'undefined';

// Saves a file for the user. Inside the hosted demo the page has no download permission of its own, so it
// asks the viewer through its downloads capability; everywhere else it is an ordinary browser download.
// Resolves false only when the user declined.
export async function saveFile(filename, blob) {
  const host = BROWSER_DEMO && typeof window !== 'undefined' && window.claude?.use ? await window.claude.use('downloads').catch(() => null) : null;
  if (host) {
    try { await host.save({ filename, data: blob }); return true; }
    catch (e) { if (e?.code === 'declined') return false; throw new Error(e?.code === 'host_unavailable' ? 'Saving files is not available in this app. Open the demo in a browser to download.' : 'The file could not be saved here.'); }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return true;
}
// Fetches the rent statement CSV through the same request path as everything else, then saves it.
export async function downloadStatement(t) {
  const r = await fetch(tPath(t, '/statement.csv'), { credentials: 'same-origin' });
  if (!r.ok) throw new Error('The statement could not be downloaded.');
  return saveFile(`rent-statement-${(t.address || 'tenancy').split(',')[0].replace(/[^\w -]/g, '').trim().replace(/\s+/g, '-').toLowerCase()}.csv`, new Blob([await r.text()], { type: 'text/csv' }));
}
