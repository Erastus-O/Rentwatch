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
