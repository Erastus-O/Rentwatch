// Vercel entry for the RentWatch server. One codebase, three Vercel projects, chosen by RW_SURFACE:
//   site  → the public website: static pages, plus only its public form API (SITE_API below)
//   app   → app.rentwatch.org.uk, the landlord and tenant app
//   admin → admin.rentwatch.org.uk, the staff platform (ADMIN_HOST makes the server serve only the console there)
// The server keeps its synchronous database interface; on Vercel it talks to Supabase Postgres (DATABASE_URL) through
// the worker in src/server/pg.js. Deploy functions in Dublin (dub1), next to the Supabase project in eu-west-1.
import pg from 'pg'; // traced into the bundle for the database worker
import { waitUntil } from '@vercel/functions';
import { createApp } from '../src/server/app.js';
import { heldBack, heldArea } from '../src/shared/release.js';

void pg;
const env = process.env;
let app, lastJobs = 0, seeding = null;
// A private demo deployment (DEMO_MODE=true with RW_DB=pglite, preview only): an in-memory database loaded with the
// fictional demo data. createApp refuses to seed a real Postgres database, so this can't touch Supabase.
const DEMO_DB = env.DEMO_MODE === 'true' && env.RW_DB === 'pglite';
// Areas not yet released on this deployment (src/shared/release.js). Production: developers,investors.
const HELD = heldBack(env.RW_HOLD_BACK);
// Stripe's webhooks arrive here too, because the app is behind Vercel's sign-in until launch.
// The developer workspace and the investor area (illustration mode) are served here too (its page, bundle and /api/v1/dev/*), so pilot developers can use it
// while the landlord app stays closed. Nothing else of the app.
const SITE_DEV = /^\/((develop|invest)(\?|$)|build\/(develop|invest)\.(js|css)(\?|$)|api\/v1\/(dev|invest)\/)/;
const SITE_API = /^\/api\/(public\/(homes|alerts|partners|investors)(\/|\?|$)|v1\/onboarding(\/|\?|$)|v1\/access-requests(\/correction(\/info)?)?(\?|$)|v1\/webhooks\/stripe\/(platform|connect)(\?|$))/;

// Internal webhook secrets default to values derived from one APP_SECRET, so a deploy needs only that one.
const derived = name => (env.APP_SECRET ? `${env.APP_SECRET}:${name}` : null);

function make() {
  return createApp({
    database: env.RW_DB === 'pglite' ? { driver: 'pglite' } : { driver: 'pg', url: env.DATABASE_URL }, // pglite: local smoke tests only
    demo: env.DEMO_MODE === 'true', // off unless explicitly on: never a demo by accident in production
    webhookSecret: env.WEBHOOK_SECRET || derived('billing'),
    paymentsSecret: env.PAYMENTS_WEBHOOK_SECRET || derived('payments'),
    secureCookies: true,
    publicUrl: env.PUBLIC_URL || '',
    dispatchDelayMs: Number(env.DISPATCH_DELAY_MS ?? 30000),
    adminHost: env.ADMIN_HOST || 'admin.rentwatch.org.uk', // staff API only on the admin host, whichever project serves it
    paymentEnv: env.PAYMENT_ENV || 'test',
    stripe: env.STRIPE_SECRET_KEY ? { secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET, priceId: env.STRIPE_PRICE_ID, premiumPriceId: env.STRIPE_PREMIUM_PRICE_ID, publicUrl: env.PUBLIC_URL || '' } : null,
    log: (level, e) => console.error(new Date().toISOString(), level, e?.stack || e),
  });
}

// Light background work after a request, at most once a minute per instance (the daily cron does the rest).
// Vercel pauses a function once it has answered, so background work is registered with waitUntil: queued emails
// (form confirmations, receipts) and Stripe events are sent before the instance sleeps. At most every 10 seconds.
function jobs() {
  if (Date.now() - lastJobs < 10e3) return;
  lastJobs = Date.now();
  waitUntil((async () => {
    try { await app.deps.outbox.process(); } catch (e) { console.error('outbox', e); }
    if (env.RW_SURFACE !== 'admin') { try { await app.deps.collections.processInbox(); } catch (e) { console.error('stripe inbox', e); } }
  })());
}

export default async function handler(req, res) {
  if (!['app', 'admin', 'site'].includes(env.RW_SURFACE)) { res.statusCode = 404; return res.end('Not found'); }
  if (!env.DATABASE_URL || !(env.WEBHOOK_SECRET || env.APP_SECRET)) {
    res.statusCode = 503; res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.end('RentWatch is being set up. The database connection or application secret is not configured yet.');
  }
  // vercel.json rewrites every path to this function and passes the original path as __p.
  const u = new URL(req.url, 'http://local');
  const p = u.searchParams.get('__p');
  if (p !== null) { u.searchParams.delete('__p'); req.url = (p.startsWith('/') ? p : '/' + p) + (u.search || ''); }
  if (heldArea(req.url, HELD)) { res.statusCode = 404; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); return res.end('Not found'); }
  if (env.RW_SURFACE === 'app' && (req.url === '/' || req.url.startsWith('/?'))) req.url = '/app' + req.url.slice(1); // the app's home is the app, not the website
  // The website serves static pages; this function answers only its public forms (home listings, enquiries and
  // viewings, alerts, partner applications, investor updates, developer access requests). Nothing else of the app.
  if (env.RW_SURFACE === 'site' && !SITE_API.test(req.url) && !SITE_DEV.test(req.url)) { res.statusCode = 404; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); return res.end('Not found'); }
  if (!app) {
    try { app = make(); } catch (e) {
      // Don't keep a broken app: the next request tries again (after the setting is fixed and redeployed).
      console.error('RentWatch could not start:', e.code || '', e.message);
      res.statusCode = 503; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.setHeader('Retry-After', '60');
      const why = e.code === '28P01' ? 'The database refused the password in DATABASE_URL.'
        : /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT/.test(e.code || e.message) ? 'The database address in DATABASE_URL could not be reached.'
        : 'The database connection failed.';
      return res.end(`RentWatch is being set up. ${why}`);
    }
  }
  res.on('finish', jobs);
  if (DEMO_DB) {
    seeding ||= app.seed().catch(e => { console.error('demo seed', e); seeding = null; });
    await seeding;
  }
  app.server.emit('request', req, res);
}
