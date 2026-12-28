// Runs the real RentWatch server inside the page. The client's fetch('/api/...') calls are answered by
// the same routes, commands and database rules as the Node server; only storage and transport differ.
import { Buffer } from 'buffer';
import { loadSqlite } from './shims/sqlite.js';
import { lastHandler } from './shims/node.js';
import { createApp } from '../../src/server/app.js';

let handler = null, cookie = '';

export async function startDemoServer() {
  await loadSqlite();
  const app = createApp({
    dbFile: ':memory:', demo: true, webhookSecret: 'browser-demo-secret', secureCookies: false,
    dispatchDelayMs: 8000, log: (level, e) => console.error(level, e),
    lettings: false, // Lettings (test mode) stays out of the public clickable demo until the Founder decides to show it
    verification: false, // tenant verification (sealed documents) stays out of the public clickable demo
    google: false, // no Google sign-in in the self-contained demo: the page has no server to come back to
  });
  handler = lastHandler;
  await app.seed();
  const { outbox, repo } = app.deps;
  setInterval(() => { try { outbox.process(); } catch (e) { console.error(e); } }, 3000);
  setInterval(() => { try { repo.syncAll(); app.deps.payments.sendReminders(); app.deps.insurance.sendReminders(); } catch (e) { console.error(e); } }, 36e5);

  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (!url.pathname.startsWith('/api/')) return realFetch(input, init);
    return call(init.method || 'GET', url.pathname + url.search, init.headers || {}, init.body);
  };
}

// Builds just enough of Node's request and response objects for app.js's handler.
function call(method, path, headers, body) {
  return new Promise(resolve => {
    const h = {};
    for (const [k, v] of Object.entries(headers)) h[k.toLowerCase()] = String(v);
    if (cookie) h.cookie = cookie;
    const listeners = {};
    const req = {
      method, url: path, headers: h, socket: { remoteAddress: '127.0.0.1' },
      on(ev, fn) { listeners[ev] = fn; return req; }, destroy() {},
    };
    let status = 200; const out = {};
    const res = {
      headersSent: false,
      setHeader(k, v) { out[k.toLowerCase()] = v; },
      writeHead(s, more = {}) { status = s; for (const [k, v] of Object.entries(more)) out[k.toLowerCase()] = v; res.headersSent = true; },
      end(data = '') {
        const sc = out['set-cookie'];
        if (sc) { const m = /rw_session=([^;]*)/.exec(sc); cookie = m && m[1] && !/Max-Age=0/.test(sc) ? 'rw_session=' + m[1] : ''; }
        delete out['set-cookie'];
        resolve(new Response(typeof data === 'string' ? data : new Uint8Array(data), { status, headers: out }));
      },
    };
    handler(req, res);
    setTimeout(() => { if (body) listeners.data?.(Buffer.from(String(body), 'utf8')); listeners.end?.(); }, 0);
  });
}
