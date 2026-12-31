// Daily background work on Vercel (vercel.json "crons"): post due rent charges, send reminders, run search alerts,
// process Stripe events, reconcile collections and keep each subscription's quantity in step with its tenancies. Vercel
// calls it with "Authorization: Bearer $CRON_SECRET". The steps live in src/server/schedule.js; each one writes a
// job_runs row (start, finish, outcome, counts), which System → Health in the admin reads.
import pg from 'pg';
import { createApp } from '../src/server/app.js';
import { runCron } from '../src/server/schedule.js';

void pg;
let app;
export default async function handler(req, res) {
  const env = process.env;
  if (env.RW_SURFACE !== 'app') { res.statusCode = 404; return res.end('Not found'); }
  if (!env.CRON_SECRET || req.headers.authorization !== `Bearer ${env.CRON_SECRET}`) { res.statusCode = 401; return res.end('Unauthorized'); }
  if (!env.DATABASE_URL) { res.statusCode = 503; return res.end('Not configured'); }
  app ||= createApp({ database: { driver: 'pg', url: env.DATABASE_URL }, demo: false, webhookSecret: env.WEBHOOK_SECRET || `${env.APP_SECRET}:billing`, paymentsSecret: env.PAYMENTS_WEBHOOK_SECRET || `${env.APP_SECRET}:payments`, publicUrl: env.PUBLIC_URL || '', paymentEnv: env.PAYMENT_ENV || 'test',
    log: (level, e) => console.error(level, e),
    // Stripe, as api/server.js configures it: without it the subscription sync below couldn't reach Stripe.
    stripe: env.STRIPE_SECRET_KEY ? { secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET, priceId: env.STRIPE_PRICE_ID, premiumPriceId: env.STRIPE_PREMIUM_PRICE_ID, publicUrl: env.PUBLIC_URL || '' } : null });
  const { done } = await runCron(app.deps);
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ ok: true, done }));
}
