import { createApp } from './app.js';

const env = process.env;
const port = Number(env.PORT || 3000);
const demo = env.DEMO_MODE !== 'false';
if (!demo && (!env.WEBHOOK_SECRET || !env.PAYMENTS_WEBHOOK_SECRET)) {
  console.error('WEBHOOK_SECRET and PAYMENTS_WEBHOOK_SECRET are required when DEMO_MODE=false.');
  process.exit(1);
}
const app = createApp({
  dbFile: env.DB_FILE || 'data/rentwatch.db',
  demo,
  webhookSecret: env.WEBHOOK_SECRET || 'dev-webhook-secret',
  paymentsSecret: env.PAYMENTS_WEBHOOK_SECRET || 'dev-payments-secret',
  secureCookies: env.SECURE_COOKIES === 'true',
  publicUrl: env.PUBLIC_URL || '',
  dispatchDelayMs: Number(env.DISPATCH_DELAY_MS ?? 30000),
  // Stripe processes payments when these are set; see src/server/stripe.js.
  stripe: env.STRIPE_SECRET_KEY ? { secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET, priceId: env.STRIPE_PRICE_ID, premiumPriceId: env.STRIPE_PREMIUM_PRICE_ID, publicUrl: env.PUBLIC_URL || '' } : null,
  log: (level, e) => console.error(new Date().toISOString(), level, e?.stack || e),
});

const { db, repo, outbox } = app.deps;
if (demo && !db.get('SELECT id FROM orgs LIMIT 1')) {
  await app.seed();
  console.log('Seeded the fictional Leeds demo account.');
}

// Background work: dispatch the outbox every few seconds; post due charges and reconcile hourly.
setInterval(() => { try { outbox.process().catch(e => console.error(e)); } catch (e) { console.error(e); } }, 3000).unref();
setInterval(() => { try { repo.syncAll(); app.deps.payments.sendReminders(); app.deps.insurance.sendReminders(); app.deps.alerts.run(); app.deps.payments.retryFeeCovers().catch(() => {}); for (const o of db.all('SELECT org_id FROM subscriptions')) app.deps.billing.syncQuantity(o.org_id).catch(() => {}); } catch (e) { console.error(e); } }, 36e5).unref();

app.server.listen(port, () => console.log(`RentWatch on http://localhost:${port}${demo ? ' (demo mode)' : ''}`));
