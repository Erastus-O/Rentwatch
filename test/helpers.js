import { createApp } from '../src/server/app.js';
import { setNow } from '../src/shared/domain.js';
import { DEMO } from '../src/server/seed.js';

// Fixed clock: 18 December 2026, midday in London (inside safe contact hours).
export const NOON = Date.parse('2026-12-18T12:00:00Z');
let clock = NOON;
export const setClock = ms => { clock = ms; };
export const advance = ms => { clock += ms; };
setNow(() => clock);

export async function start(opts = {}) {
  clock = NOON;
  const app = createApp({ dispatchDelayMs: 60e3, ...opts });
  await app.seed();
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  return { app, base, client: () => client(base), close: () => app.close() };
}

export function client(base) {
  let cookie = '';
  async function req(method, path, body, headers = {}) {
    const r = await fetch(base + path, {
      method, headers: { 'Content-Type': 'application/json', 'X-RentWatch': '1', ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0].endsWith('=') ? '' : sc.split(';')[0];
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data, headers: r.headers };
  }
  return {
    req,
    cookie: () => cookie,
    get: p => req('GET', p),
    post: (p, b, h) => req('POST', p, b ?? {}, h),
    put: (p, b) => req('PUT', p, b ?? {}),
    async owner() {
      const r = await req('POST', '/api/auth/signin', DEMO.owner);
      const m = await req('POST', '/api/auth/mfa', { pending: r.data.pending, code: r.data.demo.code });
      if (m.status !== 200) throw new Error('owner sign-in failed');
      return this;
    },
    async tenant() {
      const r = await req('POST', '/api/auth/signin', DEMO.tenant);
      if (r.status !== 200) throw new Error('tenant sign-in failed');
      return this;
    },
  };
}

export async function tenancyByAddress(c, prefix) {
  const s = await c.get('/api/state');
  return s.data.tenancies.find(t => t.address.startsWith(prefix));
}

// Put the demo landlord on a plan: 'trial' (no invoices yet), or an active 'basic' or 'premium' subscription.
export function onPlan(env, plan) {
  const db = env.app.deps.db;
  if (plan === 'trial') {
    db.run(`UPDATE subscriptions SET state = 'trial', plan = NULL, pending_plan = NULL, period_end = NULL, last_event_at = NULL, trial_ends = ?`, new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10));
    db.run('DELETE FROM invoices');
  } else db.run(`UPDATE subscriptions SET state = 'active', plan = ?`, plan);
}
