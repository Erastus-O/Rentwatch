// Stripe, the payment provider for every payment in RentWatch.
//
// - Rent: each landlord has their own Stripe account (Connect, Express). Tenants pay through Stripe Checkout as a
//   direct charge on the landlord's account, so the money and Stripe's fees are the landlord's; RentWatch never holds
//   rent. On Premium, RentWatch transfers the fee back for pay by bank and Direct Debit (coverFee), never for cards. The landlord chooses which payment methods tenants can use (a Payment Method Configuration on their
//   account), how often Stripe pays out to their bank, and the text on the tenant's bank statement.
// - Inventory bookings and the RentWatch subscription are paid to RentWatch's own Stripe account.
// - Stripe tells RentWatch what happened through signed webhook events (see verifyEvent); nothing is trusted from
//   the browser's return from Checkout.
//
// Configure with STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET (the Connect endpoint's signing secret, which also
// receives platform events), STRIPE_PRICE_ID (the subscription price) and PUBLIC_URL (for Checkout's return links).
// Without a secret key the in-browser demo and the tests use the simulated provider instead.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpError } from './repo.js';

// RentWatch's method keys and Stripe's payment method types.
export const STRIPE_METHODS = { card: 'card', bank: 'pay_by_bank', bacs: 'bacs_debit' };
export const PAYOUT_INTERVALS = ['daily', 'weekly', 'monthly', 'manual'];
const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];

// Stripe's form encoding: nested objects as a[b][c]=v, arrays as a[0]=v.
export function formEncode(obj, prefix = '', out = []) {
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((x, i) => (x !== null && typeof x === 'object' ? formEncode(x, `${key}[${i}]`, out) : out.push(`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(x)}`)));
    else if (typeof v === 'object') formEncode(v, key, out);
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(v)}`);
  }
  return out.join('&');
}

export function makeStripe({ secretKey, webhookSecret, priceId, premiumPriceId, publicUrl = '', fetchImpl = globalThis.fetch, apiBase = 'https://api.stripe.com/v1', clock = () => Date.now() } = {}) {
  const enabled = !!secretKey;

  async function call(method, path, params, { account, idempotencyKey } = {}) {
    if (!enabled) throw new HttpError(503, 'Stripe is not configured.');
    const headers = { Authorization: `Bearer ${secretKey}`, 'Stripe-Version': '2024-06-20' };
    if (account) headers['Stripe-Account'] = account;
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    let url = apiBase + path, body;
    if (method === 'GET') { const q = formEncode(params); if (q) url += '?' + q; }
    else { headers['Content-Type'] = 'application/x-www-form-urlencoded'; body = formEncode(params); }
    let res;
    try { res = await fetchImpl(url, { method, headers, body }); } catch { throw new HttpError(502, "Stripe couldn't be reached. Try again in a moment."); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new HttpError(res.status >= 500 ? 502 : 400, data?.error?.message || 'Stripe refused the request.');
    return data;
  }

  /* ---------- the landlord's Stripe account (Connect) ---------- */
  const createAccount = ({ email, name }) => call('POST', '/accounts', {
    type: 'express', country: 'GB', email, default_currency: 'gbp',
    business_profile: { name, product_description: 'Residential rent collected through RentWatch', mcc: '6513' },
    capabilities: { card_payments: { requested: true }, transfers: { requested: true }, bacs_debit_payments: { requested: true }, pay_by_bank_payments: { requested: true } },
  });
  // Back to Settings by default; the website set-up (src/server/onboarding.js) passes its own /start addresses.
  const onboardingLink = (acct, { returnUrl, refreshUrl } = {}) => call('POST', '/account_links', { account: acct, type: 'account_onboarding', refresh_url: refreshUrl || `${publicUrl}/app#settings?stripe=refresh`, return_url: returnUrl || `${publicUrl}/app#settings?stripe=return` });
  const dashboardLink = acct => call('POST', `/accounts/${acct}/login_links`, {});
  const getAccount = acct => call('GET', `/accounts/${acct}`);
  // The landlord's configuration: how often Stripe pays out, and the text on the tenant's bank statement.
  function applyAccountSettings(acct, { payout, descriptor }) {
    const schedule = { interval: payout.interval };
    if (payout.interval === 'weekly') schedule.weekly_anchor = WEEKDAYS.includes(payout.weekday) ? payout.weekday : 'monday';
    if (payout.interval === 'monthly') schedule.monthly_anchor = Math.min(28, Math.max(1, Number(payout.monthDay) || 1));
    return call('POST', `/accounts/${acct}`, { settings: { payouts: { schedule }, payments: descriptor ? { statement_descriptor: descriptor } : undefined } });
  }
  // Which payment methods tenants are offered: a Payment Method Configuration on the landlord's account.
  function applyMethods(acct, pmcId, methods) {
    const pref = on => ({ display_preference: { preference: on ? 'on' : 'off' } });
    const params = { name: 'RentWatch rent', card: pref(methods.includes('card')), pay_by_bank: pref(methods.includes('bank')), bacs_debit: pref(methods.includes('bacs')), apple_pay: pref(methods.includes('card')), google_pay: pref(methods.includes('card')) };
    return pmcId ? call('POST', `/payment_method_configurations/${pmcId}`, params, { account: acct }) : call('POST', '/payment_method_configurations', params, { account: acct });
  }

  /* ---------- Checkout ---------- */
  // Rent: a direct charge on the landlord's account, offering the methods they chose.
  const rentCheckout = ({ account, pmcId, paymentId, tenancyId, amount, description, email, reference, method }) => call('POST', '/checkout/sessions', {
    mode: 'payment', customer_email: email || undefined, client_reference_id: paymentId,
    line_items: [{ quantity: 1, price_data: { currency: 'gbp', unit_amount: amount, product_data: { name: description } } }],
    ...(method && STRIPE_METHODS[method] ? { payment_method_types: [STRIPE_METHODS[method]] } : pmcId ? { payment_method_configuration: pmcId } : {}),
    payment_intent_data: { description, metadata: { kind: 'rent', payment: paymentId, tenancy: tenancyId, reference } },
    metadata: { kind: 'rent', payment: paymentId, tenancy: tenancyId },
    success_url: `${publicUrl}/app#home?payment=${paymentId}`, cancel_url: `${publicUrl}/app#home?payment=${paymentId}&cancelled=1`,
  }, { account, idempotencyKey: 'rent-checkout:' + paymentId });
  // An inventory booking, paid by the landlord to RentWatch.
  const platformCheckout = ({ kind, ref, amount, description, email, metadata, back }) => call('POST', '/checkout/sessions', {
    mode: 'payment', customer_email: email || undefined, client_reference_id: ref,
    line_items: [{ quantity: 1, price_data: { currency: 'gbp', unit_amount: amount, product_data: { name: description } } }],
    payment_intent_data: { description, metadata: { kind, ref, ...metadata } }, metadata: { kind, ref, ...metadata },
    success_url: `${publicUrl}/app#${back}?paid=${ref}`, cancel_url: `${publicUrl}/app#${back}?cancelled=${ref}`,
  }, { idempotencyKey: `${kind}-checkout:${ref}` });
  // The RentWatch subscription.
  // One Price per plan, charged per active tenancy (the quantity).
  const priceFor = plan => { const p = plan === 'premium' ? premiumPriceId : priceId; if (!p) throw new HttpError(503, `No Stripe price is set for the ${plan} plan.`); return p; };
  const subscriptionCheckout = ({ orgId, email, plan = 'basic', quantity = 1 }) => call('POST', '/checkout/sessions', {
    mode: 'subscription', customer_email: email || undefined, client_reference_id: orgId,
    line_items: [{ quantity, price: priceFor(plan) }], subscription_data: { metadata: { kind: 'subscription', org: orgId } }, metadata: { kind: 'subscription', org: orgId },
    success_url: `${publicUrl}/app#settings?billing=return`, cancel_url: `${publicUrl}/app#settings?billing=cancelled`,
  });
  const cancelSubscription = (sub, atPeriodEnd = true) => call('POST', `/subscriptions/${sub}`, { cancel_at_period_end: atPeriodEnd });
  // Change the plan or the number of tenancies on the subscription's one item; Stripe prorates the difference as a
  // credit or charge on the next invoice (create_prorations). Paid seats for new tenancies go through buySeats instead.
  async function updateSubscription(sub, { plan, quantity }) {
    const cur = await call('GET', `/subscriptions/${sub}`);
    const item = cur.items?.data?.[0]?.id;
    if (!item) throw new HttpError(502, 'The subscription has no item to update.');
    return call('POST', `/subscriptions/${sub}`, { items: [{ id: item, price: priceFor(plan), quantity }], proration_behavior: 'create_prorations' });
  }
  // The subscription with its saved card (for "your card ending 4242") and its one item (id and quantity).
  const getSubscription = sub => call('GET', `/subscriptions/${sub}`, { expand: ['default_payment_method'] });
  async function cardOf(subObj) {
    const pm = subObj?.default_payment_method;
    if (pm?.card?.last4) return pm.card.last4;
    if (!subObj?.customer) return null;
    const c = await call('GET', `/customers/${subObj.customer}`, { expand: ['invoice_settings.default_payment_method'] }).catch(() => null);
    return c?.invoice_settings?.default_payment_method?.card?.last4 || null;
  }
  // Charge on activation (Founder, 31 Dec 2026): raise the quantity and invoice the prorated difference now, charged to
  // the saved card. pending_if_incomplete: Stripe applies the new quantity only once that invoice is paid, so a declined
  // or unfinished (SCA) payment never adds a seat. One idempotency key per tenancy activation attempt.
  const buySeats = (sub, { item, quantity, key, prorationDate }) => call('POST', `/subscriptions/${sub}`, {
    items: [{ id: item, quantity }], proration_behavior: 'always_invoice', payment_behavior: 'pending_if_incomplete',
    proration_date: prorationDate || undefined, expand: ['latest_invoice.payment_intent'],
  }, { idempotencyKey: key });
  // What that charge would be today: the proration lines of Stripe's upcoming-invoice preview.
  async function previewSeats(sub, { item, quantity, prorationDate }) {
    const inv = await call('GET', '/invoices/upcoming', { subscription: sub, subscription_items: [{ id: item, quantity }], subscription_proration_behavior: 'always_invoice', subscription_proration_date: prorationDate });
    return (inv.lines?.data || []).filter(l => l.proration).reduce((n, l) => n + (l.amount || 0), 0);
  }
  const getInvoice = id => call('GET', `/invoices/${id}`);
  const voidInvoice = id => call('POST', `/invoices/${id}/void`, {});
  // Premium: RentWatch pays a pay-by-bank or Direct Debit rent payment's processing fee back to the landlord's account
  // (never a card fee: FEE_COVER_METHODS in src/shared/domain.js).
  const coverFee = ({ account, amount, paymentId }) => call('POST', '/transfers', { amount, currency: 'gbp', destination: account, description: 'RentWatch Premium: processing fee covered', metadata: { kind: 'fee_cover', payment: paymentId } }, { idempotencyKey: 'fee-cover:' + paymentId });

  /* ---------- money ---------- */
  // What Stripe actually charged the landlord for a payment.
  async function feeFor(account, paymentIntent) {
    const pi = await call('GET', `/payment_intents/${paymentIntent}`, { expand: ['latest_charge.balance_transaction'] }, { account });
    return pi?.latest_charge?.balance_transaction?.fee ?? null;
  }
  const payout = (account, amount, key) => call('POST', '/payouts', { amount, currency: 'gbp', description: 'RentWatch withdrawal' }, { account, idempotencyKey: key });
  const refund = (paymentIntent, amount, { account, key } = {}) => call('POST', '/refunds', { payment_intent: paymentIntent, amount }, { account, idempotencyKey: key });

  /* ---------- webhooks ---------- */
  // Stripe-Signature: "t=<unix seconds>,v1=<hex HMAC-SHA256 of `${t}.${payload}`>", possibly with several v1 values.
  function verifyEvent(raw, header, tolerance = 300) {
    if (!webhookSecret) throw new HttpError(503, 'Stripe webhooks are not configured.');
    const parts = String(header || '').split(','), t = parts.find(p => p.startsWith('t='))?.slice(2), sigs = parts.filter(p => p.startsWith('v1=')).map(p => p.slice(3));
    if (!t || !sigs.length || Math.abs(clock() / 1000 - Number(t)) > tolerance) throw new HttpError(400, 'Invalid signature.');
    const want = Buffer.from(createHmac('sha256', webhookSecret).update(`${t}.${raw}`).digest('hex'));
    if (!sigs.some(s => { const got = Buffer.from(s); return got.length === want.length && timingSafeEqual(got, want); })) throw new HttpError(400, 'Invalid signature.');
    try { return JSON.parse(raw); } catch { throw new HttpError(400, 'Invalid payload.'); }
  }
  const signEvent = (raw, ts = Math.floor(clock() / 1000)) => `t=${ts},v1=${createHmac('sha256', webhookSecret).update(`${ts}.${raw}`).digest('hex')}`;

  return { enabled, call, priceFor, createAccount, onboardingLink, dashboardLink, getAccount, applyAccountSettings, applyMethods, rentCheckout, platformCheckout, subscriptionCheckout, cancelSubscription, updateSubscription, getSubscription, cardOf, buySeats, previewSeats, getInvoice, voidInvoice, coverFee, feeFor, payout, refund, verifyEvent, signEvent };
}
