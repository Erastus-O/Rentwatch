// Daily background work on Vercel (vercel.json "crons"): post due rent charges, send reminders, run search alerts,
// process Stripe events, reconcile collections and keep each subscription's quantity in step with its tenancies. Vercel calls it with "Authorization: Bearer $CRON_SECRET".
import pg from 'pg';
import { createApp } from '../src/server/app.js';

void pg;
let app;
export default async function handler(req, res) {
  const env = process.env;
  if (env.RW_SURFACE !== 'app') { res.statusCode = 404; return res.end('Not found'); }
  if (!env.CRON_SECRET || req.headers.authorization !== `Bearer ${env.CRON_SECRET}`) { res.statusCode = 401; return res.end('Unauthorized'); }
  if (!env.DATABASE_URL) { res.statusCode = 503; return res.end('Not configured'); }
  app ||= createApp({ database: { driver: 'pg', url: env.DATABASE_URL }, demo: false, webhookSecret: env.WEBHOOK_SECRET || `${env.APP_SECRET}:billing`, paymentsSecret: env.PAYMENTS_WEBHOOK_SECRET || `${env.APP_SECRET}:payments`, publicUrl: env.PUBLIC_URL || '', paymentEnv: env.PAYMENT_ENV || 'test',
    // Stripe, as api/server.js configures it: without it the subscription sync below couldn't reach Stripe.
    stripe: env.STRIPE_SECRET_KEY ? { secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET, priceId: env.STRIPE_PRICE_ID, premiumPriceId: env.STRIPE_PREMIUM_PRICE_ID, publicUrl: env.PUBLIC_URL || '' } : null });
  const d = app.deps, done = [];
  const step = async (name, fn) => { try { await fn(); done.push(name); } catch (e) { console.error(name, e); done.push(name + ' (failed)'); } };
  await step('sync', () => d.repo.syncAll());
  await step('reminders', () => d.payments.sendReminders());
  await step('insurance', () => d.insurance.sendReminders());
  await step('alerts', () => d.alerts.run());
  await step('outbox', () => d.outbox.process());
  await step('stripe inbox', () => d.collections.processInbox());
  await step('reconcile', () => d.collections.reconcile());
  // Safety net for charge on activation: each live subscription's quantity follows the seats held (active tenancies
  // plus seats paid for tenancies still being confirmed). Decreases are a credit on the next invoice (billing.js).
  await step('subscription quantity', () => d.billing.syncAllQuantities());
  // Set-up records (Get started): deleted 30 days after last use (privacy notice v0.5, s.8).
  await step('set-up retention', () => d.onboarding.sweep());
  // Lettings applicant-data retention (CLO DPIA section 7): does nothing until the periods are approved (R.APPLICANT_RETENTION).
  if (d.lettings) await step('lettings retention', () => d.lettings.retentionSweep());
  // Tenant verification (only where released and VERIFY_DOC_KEY is set): Right to Rent follow-up reminders to the
  // landlord, and the deletion job, which does nothing until the periods are approved (TV_RETENTION).
  if (d.verification) await step('verification follow-ups', () => d.verification.remindFollowUps());
  if (d.verification) await step('verification retention', () => d.verification.retentionSweep());
  // Stripe Identity (test mode only, where the adapter runs): ask Stripe to redact sessions per IDENTITY_SETTINGS.redaction.
  if (d.verification?.identityOn) await step('identity redaction', () => d.verification.redactionSweep());
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ ok: true, done }));
}
