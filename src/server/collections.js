// Rent collection through Stripe, built from "Rent Watch | Stripe payment integration" (24 December 2026).
//
// Money model (pilot, Stripe test mode only):
//   - Each landlord's receiving entity has a Stripe connected account (Connect, hosted onboarding).
//   - A tenant authorises Bacs Direct Debit once, through a Stripe-hosted Checkout in setup mode. RentWatch never sees
//     or stores bank details.
//   - Each rent period becomes an obligation. At the submission window RentWatch reserves the amount, records a durable
//     collection attempt, and creates a PaymentIntent on the platform account as a destination charge to the
//     landlord's connected account (transfer_data.destination; no on_behalf_of). Stripe's processing fee falls on the
//     platform, so the application fee passes it on (A-0003, 30 Dec 2026): on the free trial and Basic the landlord
//     pays it (application_fee_amount = the estimated fee, PAY_FEES); on Premium RentWatch covers it for Direct Debit
//     and pay by bank (no application fee) but not for cards. The method, fee and split are fixed at reservation and
//     stored on the attempt, so idempotent retries send the same request and reconciliation can check it.
//   - Stripe's signed events go into an inbox first and are processed by a worker. Only a verified, re-fetched and
//     validated success posts a receipt, exactly once (the ledger's unique source event). Processing suppresses recovery.
//   - A payout failure, refund or dispute never creates tenant debt. Refunds need a requester and a different approver.
//
// Switches (all off by default): rent_collection, recovery_send, refunds (ops switches); and PAYMENT_ENV must be 'test'
// unless production is explicitly approved. A live key outside production is refused.
// Excluded: investor funds, deposits, insurance and distributions have no route here.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { uid, bad, conflict, notFound, HttpError } from './repo.js';
import { now, T0, bal, gbp, rentFee } from '../shared/domain.js';
import { STRIPE_METHODS } from './stripe.js';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS receiving_accounts (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, env TEXT NOT NULL, stripe_account TEXT NOT NULL, state TEXT NOT NULL,
  capabilities TEXT, requirements TEXT, effective_from INTEGER NOT NULL, effective_to INTEGER, last_verified INTEGER,
  UNIQUE (env, stripe_account)
);
CREATE UNIQUE INDEX IF NOT EXISTS receiving_one_current ON receiving_accounts(org_id, env) WHERE effective_to IS NULL;
CREATE TABLE IF NOT EXISTS payer_bindings (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, tenant_id TEXT NOT NULL, receiving_id TEXT NOT NULL, customer TEXT NOT NULL,
  schedule_version INTEGER NOT NULL, amount INTEGER NOT NULL, terms_version TEXT NOT NULL, consent_at INTEGER NOT NULL,
  state TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS mandates (
  id TEXT PRIMARY KEY, binding_id TEXT NOT NULL, session TEXT, setup_intent TEXT, payment_method TEXT, mandate TEXT,
  state TEXT NOT NULL CHECK (state IN ('setup','active','inactive','cancelled','failed')), replaced_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS obligations (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, period TEXT NOT NULL, type TEXT NOT NULL, due_date TEXT NOT NULL,
  amount INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, UNIQUE (tenancy_id, period, type)
);
CREATE TABLE IF NOT EXISTS collection_attempts (
  id TEXT PRIMARY KEY, obligation_id TEXT NOT NULL, tenancy_id TEXT NOT NULL, source TEXT NOT NULL, binding_id TEXT,
  destination TEXT NOT NULL, customer TEXT, amount INTEGER NOT NULL, seq INTEGER NOT NULL, idem_key TEXT NOT NULL UNIQUE,
  session TEXT, intent TEXT, charge TEXT, state TEXT NOT NULL, reason TEXT, reservation_expires INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  method TEXT, fee INTEGER, app_fee INTEGER, fee_covered INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS attempts_one_active ON collection_attempts(obligation_id) WHERE state IN ('reserved','submitted','processing','requires_action','unknown');
CREATE TABLE IF NOT EXISTS stripe_inbox (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, env TEXT NOT NULL, event_id TEXT NOT NULL, account TEXT, type TEXT NOT NULL, object_id TEXT,
  payload TEXT NOT NULL, state TEXT NOT NULL, error TEXT, attempts INTEGER NOT NULL DEFAULT 0, received_at INTEGER NOT NULL, processed_at INTEGER,
  UNIQUE (scope, env, event_id)
);
CREATE TABLE IF NOT EXISTS stripe_adjustments (
  id TEXT PRIMARY KEY, attempt_id TEXT, provider_ref TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, amount INTEGER NOT NULL, state TEXT NOT NULL, reason TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stripe_settlements (
  id TEXT PRIMARY KEY, attempt_id TEXT, payout TEXT, account TEXT, amount INTEGER, state TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (payout, account)
);
CREATE TABLE IF NOT EXISTS payment_reports (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, user_id TEXT NOT NULL, amount INTEGER NOT NULL, paid_on TEXT NOT NULL, reference TEXT,
  hold_id TEXT NOT NULL, case_id TEXT, state TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS refund_requests (
  id TEXT PRIMARY KEY, attempt_id TEXT NOT NULL, amount INTEGER NOT NULL, reason TEXT NOT NULL, evidence TEXT, action_id TEXT,
  requested_by TEXT NOT NULL, approved_by TEXT, refund TEXT, state TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
`;
// Columns added to collection_attempts after the table first shipped (the processing-fee split, A-0003).
const ATTEMPT_FEE_COLUMNS = ['method TEXT', 'fee INTEGER', 'app_fee INTEGER', 'fee_covered INTEGER'];
// Pay now: the methods a tenant can choose in Checkout (Direct Debit is the scheduler's).
const PAY_NOW_METHODS = ['card', 'bank'];
// The same columns for a Postgres database made before they existed (scripts/pg-schema.mjs).
export const PG_ATTEMPTS_EXTRA = ATTEMPT_FEE_COLUMNS.map(c => `ALTER TABLE collection_attempts ADD COLUMN IF NOT EXISTS ${c.replace('INTEGER', 'BIGINT')};`).join('\n');
const ACTIVE = ['reserved', 'submitted', 'processing', 'requires_action', 'unknown'];
export const TERMS_VERSION = 'dd-terms-2026-12';
const DAY = 86400e3;

/* ---------- Stripe adapters ---------- */
// The real adapter on top of the existing Stripe client (src/server/stripe.js). Platform-account calls only: no
// Stripe-Account header except for connected-account reads.
// Each endpoint has its own signing secret (platform, connect). Stripe-Signature: t=<unix>,v1=<hex HMAC-SHA256>.
const IDENTITY_EVENT = /^identity\.verification_session\./;
export function verifyStripeSignature(raw, header, secret, tolerance = 300, clock = Date.now) {
  if (!secret) throw new HttpError(503, 'This Stripe webhook endpoint is not configured.');
  const parts = String(header || '').split(','), t = parts.find(p => p.startsWith('t='))?.slice(2), sigs = parts.filter(p => p.startsWith('v1=')).map(p => p.slice(3));
  if (!t || !sigs.length || Math.abs(clock() / 1000 - Number(t)) > tolerance) throw new HttpError(400, 'Invalid signature.');
  const want = Buffer.from(createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex'));
  if (!sigs.some(x => { const got = Buffer.from(x); return got.length === want.length && timingSafeEqual(got, want); })) throw new HttpError(400, 'Invalid signature.');
  try { return JSON.parse(raw); } catch { throw new HttpError(400, 'Invalid payload.'); }
}

export function realAdapter(stripe, { publicUrl, secrets = {} }) {
  const c = (m, p, params, opt) => stripe.call(m, p, params, opt);
  return {
    live: stripe.enabled,
    createAccount: ({ email, name }) => c('POST', '/accounts', { type: 'express', country: 'GB', email, default_currency: 'gbp', business_profile: { name, mcc: '6513' }, capabilities: { transfers: { requested: true } } }),
    onboardingLink: acct => c('POST', '/account_links', { account: acct, type: 'account_onboarding', refresh_url: `${publicUrl}/app#settings?connect=refresh`, return_url: `${publicUrl}/app#settings?connect=return` }),
    getAccount: acct => c('GET', `/accounts/${acct}`),
    createCustomer: ({ email, ref }) => c('POST', '/customers', { email, metadata: { binding: ref } }, { idempotencyKey: 'cust:' + ref }),
    setupSession: ({ customer, binding, version }) => c('POST', '/checkout/sessions', { mode: 'setup', currency: 'gbp', customer, payment_method_types: ['bacs_debit'], setup_intent_data: { metadata: { binding_id: binding } }, success_url: `${publicUrl}/app#home?dd=done`, cancel_url: `${publicUrl}/app#home?dd=cancelled` }, { idempotencyKey: `setup:${binding}:${version}` }),
    getSetupIntent: id => c('GET', `/setup_intents/${id}`, { expand: ['mandate'] }),
    createIntent: (p, key) => c('POST', '/payment_intents', { amount: p.amount, currency: 'gbp', customer: p.customer, payment_method: p.paymentMethod, payment_method_types: ['bacs_debit'], off_session: true, confirm: true, application_fee_amount: p.applicationFee || undefined, transfer_data: { destination: p.destination }, metadata: { attempt_id: p.attempt, flow: 'rent' } }, { idempotencyKey: key }),
    payNowSession: (p, key) => c('POST', '/checkout/sessions', { mode: 'payment', customer: p.customer, payment_method_types: [STRIPE_METHODS[p.method] || 'card'], line_items: [{ quantity: 1, price_data: { currency: 'gbp', unit_amount: p.amount, product_data: { name: p.description } } }], payment_intent_data: { application_fee_amount: p.applicationFee || undefined, transfer_data: { destination: p.destination }, metadata: { attempt_id: p.attempt, flow: 'rent' } }, success_url: `${publicUrl}/app#home?paid=${p.attempt}`, cancel_url: `${publicUrl}/app#home?cancelled=${p.attempt}` }, { idempotencyKey: key }),
    getIntent: id => c('GET', `/payment_intents/${id}`, { expand: ['latest_charge'] }),
    findIntent: attempt => c('GET', '/payment_intents/search', { query: `metadata['attempt_id']:'${attempt}'` }).then(r => r.data?.[0] || null),
    refund: (p, key) => c('POST', '/refunds', { payment_intent: p.intent, amount: p.amount, reverse_transfer: p.reverseTransfer ? 'true' : undefined, metadata: { refund_request: p.ref } }, { idempotencyKey: key }),
    verify: (raw, sig, scope) => verifyStripeSignature(raw, sig, secrets[scope]),
  };
}

// A deterministic stand-in for Stripe, for local runs and the acceptance tests. It keeps provider-side state so tests
// can deliver events late, twice or out of order, and simulate timeouts after the provider created an object.
export function fakeAdapter() {
  const s = { accounts: {}, customers: {}, setups: {}, intents: {}, refunds: {}, seq: 0, timeoutNext: false, secret: 'fake_whsec' };
  const id = p => `${p}_${++s.seq}`;
  const a = {
    live: false, state: s,
    createAccount: () => { const acct = id('acct'); s.accounts[acct] = { id: acct, capabilities: { transfers: 'inactive' }, payouts_enabled: false, requirements: { currently_due: ['business_profile'] } }; return acct && s.accounts[acct]; },
    onboardingLink: acct => ({ url: `https://connect.stripe.test/onboard/${acct}?once=${++s.seq}` }),
    getAccount: acct => { const x = s.accounts[acct]; if (!x) throw new HttpError(404, 'No such account'); return structuredClone(x); },
    completeAccount: acct => Object.assign(s.accounts[acct], { capabilities: { transfers: 'active' }, payouts_enabled: true, requirements: { currently_due: [] } }),
    createCustomer: ({ ref }) => { const k = 'cust:' + ref; if (!s.customers[k]) s.customers[k] = { id: id('cus') }; return s.customers[k]; },
    setupSession: ({ customer, binding }) => { const si = id('seti'); s.setups[si] = { id: si, customer, status: 'requires_payment_method', metadata: { binding_id: binding } }; return { id: id('cs'), url: 'https://checkout.stripe.test/' + si, setup_intent: si }; },
    succeedSetup: si => Object.assign(s.setups[si], { status: 'succeeded', payment_method: id('pm'), mandate: { id: id('mandate'), status: 'active' } }),
    getSetupIntent: si => structuredClone(s.setups[si]),
    createIntent: (p, key) => {
      const existing = Object.values(s.intents).find(i => i.key === key);
      if (existing) return structuredClone(existing); // Stripe's idempotency: the same key returns the same object
      const pi = { id: id('pi'), key, amount: p.amount, amount_received: 0, currency: 'gbp', customer: p.customer, status: 'processing', application_fee_amount: p.applicationFee || null, payment_method_types: [p.method ? STRIPE_METHODS[p.method] : 'bacs_debit'], transfer_data: { destination: p.destination }, metadata: { attempt_id: p.attempt, flow: 'rent' }, latest_charge: null };
      s.intents[pi.id] = pi;
      if (s.timeoutNext) { s.timeoutNext = false; throw new HttpError(502, "Stripe couldn't be reached. Try again in a moment."); }
      return structuredClone(pi);
    },
    payNowSession: (p, key) => { const pi = a.createIntent({ ...p, paymentMethod: null }, key); s.intents[pi.id].status = 'requires_payment_method'; return { id: id('cs'), url: 'https://checkout.stripe.test/' + pi.id, payment_intent: pi.id }; },
    getIntent: pid => { const x = s.intents[pid]; if (!x) throw new HttpError(404, 'No such payment_intent'); return structuredClone(x); },
    findIntent: attempt => structuredClone(Object.values(s.intents).find(i => i.metadata.attempt_id === attempt) || null),
    settle: (pid, status) => { const x = s.intents[pid]; x.status = status; if (status === 'succeeded') { x.amount_received = x.amount; x.latest_charge = { id: id('ch'), amount: x.amount }; } return structuredClone(x); },
    refund: (p, key) => { const r = Object.values(s.refunds).find(x => x.key === key) || (s.refunds[key] = { id: id('re'), key, amount: p.amount, status: 'pending', payment_intent: p.intent }); return structuredClone(r); },
    verify: (raw, sig) => { if (sig !== 'fake:' + s.secret) throw new HttpError(400, 'Invalid signature.'); return JSON.parse(raw); },
    sign: () => 'fake:' + s.secret,
  };
  return a;
}

// feeCovered(orgId): whether the organisation's plan covers processing fees (Premium; see FEE_COVER_METHODS).
export function makeCollections(db, repo, { adapter, ops, outbox, env = 'test', clock = now, liveKey = false, feeCovered = () => false } = {}) {
  db.exec(SCHEMA);
  for (const c of ATTEMPT_FEE_COLUMNS) try { db.exec(`ALTER TABLE collection_attempts ADD COLUMN ${c}`); } catch { /* already there */ }
  outbox.setHandler('collect', job => dispatch(job.body));
  outbox.setBlocker(tid => recoveryBlocks(tid));
  // Fail closed: never a live key outside production, and never live payments in this pilot.
  if (liveKey && env !== 'production') throw new Error('A live Stripe key is configured outside production. Refusing to start.');
  const on = key => ops.isOn(key);
  const audit = (tid, orgId, text, vis = 'internal') => repo.audit({ orgId, tid, actor: 'RentWatch', text, vis });

  /* ---------- RW-01 landlord onboarding ---------- */
  const current = orgId => db.get('SELECT * FROM receiving_accounts WHERE org_id = ? AND env = ? AND effective_to IS NULL', orgId, env);
  function stateOf(acct) {
    const due = acct.requirements?.currently_due || [];
    if (acct.requirements?.disabled_reason) return 'Restricted';
    if (acct.capabilities?.transfers === 'active' && acct.payouts_enabled && !due.length) return 'Ready';
    return due.length ? 'Action required' : 'Pending';
  }
  // The landlord's organisation owner starts or resumes onboarding. One account per receiving entity per environment;
  // repeated returns reuse it. The link is single-use and made server-side.
  async function onboard(user) {
    if (user.role !== 'owner') throw new HttpError(403, 'Only the landlord account owner can set up rent collection.');
    let ra = current(user.org_id);
    if (!ra) {
      const acct = await adapter.createAccount({ email: user.email, name: user.name });
      db.tx(() => {
        if (current(user.org_id)) return; // a concurrent request won
        db.run('INSERT INTO receiving_accounts (id, org_id, env, stripe_account, state, effective_from) VALUES (?,?,?,?,?,?)', 'ra_' + uid(), user.org_id, env, acct.id, 'Pending', clock());
      });
      ra = current(user.org_id);
    }
    const link = await adapter.onboardingLink(ra.stripe_account);
    return { state: ra.state, url: link.url };
  }
  // The return URL alone never marks an account ready: retrieve it and check capabilities and requirements.
  async function refreshAccount(orgId) {
    const ra = current(orgId);
    if (!ra) throw notFound();
    const acct = await adapter.getAccount(ra.stripe_account);
    const st = stateOf(acct);
    db.run('UPDATE receiving_accounts SET state = ?, capabilities = ?, requirements = ?, last_verified = ? WHERE id = ?', st, JSON.stringify(acct.capabilities || {}), JSON.stringify(acct.requirements || {}), clock(), ra.id);
    return { state: st, next: st === 'Ready' ? null : st === 'Action required' ? 'Finish the details Stripe asks for.' : st === 'Restricted' ? 'Stripe has restricted the account. Contact support.' : 'Stripe is reviewing your details.' };
  }
  // Changing the receiving account ends the old mapping; bindings against it stop working until reviewed.
  function changeReceiving(orgId, newAccountId) {
    return db.tx(() => {
      const old = current(orgId);
      if (old) db.run('UPDATE receiving_accounts SET effective_to = ? WHERE id = ?', clock(), old.id);
      db.run('INSERT INTO receiving_accounts (id, org_id, env, stripe_account, state, effective_from) VALUES (?,?,?,?,?,?)', 'ra_' + uid(), orgId, env, newAccountId, 'Pending', clock());
      if (old) db.run(`UPDATE payer_bindings SET state = 'review' WHERE receiving_id = ? AND state = 'active'`, old.id);
      return current(orgId);
    });
  }

  /* ---------- RW-02 tenant Direct Debit set-up ---------- */
  const scheduleVersion = t => Number(t.scheduleVersion || 1);
  async function startMandate(user, tid, { accept } = {}) {
    if (user.role !== 'tenant' || user.tenancy_id !== tid) throw notFound();
    const t = repo.load(tid);
    if (!t || t.status !== 'active') throw bad('Direct Debit can only be set up on an active tenancy.');
    const ra = current(t.orgId);
    if (!ra || ra.state !== 'Ready') throw conflict("Your landlord hasn't finished setting up rent collection yet.");
    if (accept !== TERMS_VERSION) throw bad('Review and accept the Direct Debit terms first.');
    let b = db.get(`SELECT * FROM payer_bindings WHERE tenancy_id = ? AND tenant_id = ? AND state IN ('setup','active')`, tid, user.id);
    if (!b) {
      const bid = 'pb_' + uid();
      const cus = await adapter.createCustomer({ email: user.email, ref: bid });
      db.run(`INSERT INTO payer_bindings (id, tenancy_id, tenant_id, receiving_id, customer, schedule_version, amount, terms_version, consent_at, state, created_at) VALUES (?,?,?,?,?,?,?,?,?, 'setup', ?)`,
        bid, tid, user.id, ra.id, cus.id, scheduleVersion(t), t.rent, TERMS_VERSION, clock(), clock());
      b = db.get('SELECT * FROM payer_bindings WHERE id = ?', bid);
    }
    const cs = await adapter.setupSession({ customer: b.customer, binding: b.id, version: b.version });
    db.run(`INSERT INTO mandates (id, binding_id, session, setup_intent, state, created_at, updated_at) VALUES (?,?,?,?, 'setup', ?, ?)`, 'md_' + uid(), b.id, cs.id, cs.setup_intent || null, clock(), clock());
    return {
      url: cs.url,
      // Shown before the tenant leaves for Stripe.
      shown: { collectingEntity: 'RentWatch, collecting for ' + (t.landlordName || 'your landlord'), property: t.address, amount: t.rent, frequency: 'monthly', timing: 'on or after the rent due date; Stripe sends advance notice by email',
        cancel: 'Cancel any time with your bank or in RentWatch', alternative: 'You can still pay another way and report it in RentWatch' },
    };
  }
  // After verified set-up: retrieve the SetupIntent and mandate, validate them, then mark the binding active.
  async function confirmSetup(setupIntentId) {
    const si = await adapter.getSetupIntent(setupIntentId);
    const m = db.get('SELECT * FROM mandates WHERE setup_intent = ?', setupIntentId);
    if (!m) return { quarantine: 'Unknown set-up' };
    const b = db.get('SELECT * FROM payer_bindings WHERE id = ?', m.binding_id);
    if (si.metadata?.binding_id !== b.id || si.customer !== b.customer) return { quarantine: 'Set-up does not match its binding' };
    if (si.status !== 'succeeded' || si.mandate?.status !== 'active') { db.run(`UPDATE mandates SET state = 'failed', updated_at = ? WHERE id = ?`, clock(), m.id); return { state: 'failed' }; }
    db.tx(() => {
      db.run(`UPDATE mandates SET state = 'inactive', replaced_by = ?, updated_at = ? WHERE binding_id = ? AND state = 'active' AND id != ?`, m.id, clock(), b.id, m.id);
      db.run(`UPDATE mandates SET state = 'active', payment_method = ?, mandate = ?, updated_at = ? WHERE id = ?`, si.payment_method, si.mandate.id, clock(), m.id);
      db.run(`UPDATE payer_bindings SET state = 'active' WHERE id = ?`, b.id);
    });
    return { state: 'active' }; // a completed set-up collects no rent
  }
  function cancelMandate(user, tid) {
    const b = db.get(`SELECT * FROM payer_bindings WHERE tenancy_id = ? AND state = 'active'`, tid);
    if (!b || (user.role === 'tenant' && user.id !== b.tenant_id) || (user.role === 'owner' && user.org_id !== repo.load(tid)?.orgId)) throw notFound();
    db.tx(() => {
      db.run(`UPDATE mandates SET state = 'cancelled', updated_at = ? WHERE binding_id = ? AND state = 'active'`, clock(), b.id);
      db.run(`UPDATE payer_bindings SET state = 'cancelled' WHERE id = ?`, b.id);
    });
    const sent = db.get(`SELECT id FROM collection_attempts WHERE binding_id = ? AND state IN ('submitted','processing','unknown')`, b.id);
    return { ok: true, note: sent ? 'A debit was already sent. It will be reconciled; if it collects, it is still credited.' : 'No further debits will be taken.' };
  }

  /* ---------- RW-03 recurring collection ---------- */
  // One obligation per rent period, from the ledger's scheduled charges.
  function ensureObligations(tid) {
    const t = repo.load(tid);
    for (const e of t.entries.filter(e => e.type === 'charge' && e.period)) {
      db.run('INSERT OR IGNORE INTO obligations (id, tenancy_id, period, type, due_date, amount, created_at) VALUES (?,?,?,?,?,?,?)', 'ob_' + uid(), tid, e.period, 'rent', e.d, e.p, clock());
    }
    return db.all('SELECT * FROM obligations WHERE tenancy_id = ? ORDER BY due_date', tid);
  }
  // What is still owed on the tenancy after confirmed receipts and amounts already reserved by active attempts.
  function outstanding(tid) {
    const t = repo.load(tid);
    const reserved = db.all(`SELECT amount FROM collection_attempts WHERE tenancy_id = ? AND state IN (${ACTIVE.map(() => '?').join(',')})`, tid, ...ACTIVE).reduce((s, r) => s + r.amount, 0);
    const owed = Math.max(0, bal(t));
    return { owed, pending: reserved, available: Math.max(0, owed - reserved) };
  }
  const openHolds = tid => db.all(`SELECT * FROM holds WHERE tenancy_id = ? AND cleared IS NULL`, tid);
  // Every reason a new collection must not be submitted now. Empty means it may proceed.
  function collectBlocks(t, { binding, ra, amount }) {
    const b = [];
    if (!on('rent_collection')) b.push('Rent collection is switched off.');
    if (env !== 'test' && env !== 'production') b.push('Unknown payment environment.');
    if (t.status !== 'active') b.push('The tenancy is not active.');
    if (!ra || ra.state !== 'Ready') b.push("The landlord's receiving account is not ready.");
    if (binding) {
      if (binding.state !== 'active') b.push('The Direct Debit authority is not active.');
      if (ra && binding.receiving_id !== ra.id) b.push('The landlord or receiving account changed since the tenant authorised. A new authority is needed.');
      if (binding.schedule_version !== scheduleVersion(t)) b.push('The rent schedule changed since the tenant authorised. A fresh schedule and authority check are needed.');
      if (amount > binding.amount) b.push('The amount is above what the tenant authorised.');
      const m = db.get(`SELECT * FROM mandates WHERE binding_id = ? AND state = 'active'`, binding.id);
      if (!m) b.push('No active mandate.');
    }
    if (openHolds(t.id).some(h => ['payment_report', 'dispute', 'collection'].includes(h.type))) b.push('A payment report or dispute is open on this tenancy.');
    if (amount <= 0) b.push('Nothing is available to collect.');
    return b;
  }
  // Step 1–2: lock the obligation, recalculate, validate, reserve and write the attempt in one transaction. Only one
  // active attempt per obligation (the unique index), whatever the source (scheduler or Pay now).
  function reserve(tid, obligationId, source, payMethod) {
    return db.tx(() => {
      const t = repo.load(tid);
      const ob = db.get('SELECT * FROM obligations WHERE id = ? AND tenancy_id = ?', obligationId, tid);
      if (!ob) throw notFound();
      if (db.get(`SELECT id FROM collection_attempts WHERE obligation_id = ? AND state IN (${ACTIVE.map(() => '?').join(',')})`, ob.id, ...ACTIVE)) throw conflict('A collection for this rent is already in progress.');
      const ra = current(t.orgId);
      const binding = source === 'scheduler' ? db.get(`SELECT * FROM payer_bindings WHERE tenancy_id = ? AND state IN ('active','review','cancelled') ORDER BY created_at DESC LIMIT 1`, tid) : null;
      if (source === 'scheduler' && !binding) throw conflict('No Direct Debit authority.');
      const amount = Math.min(ob.amount, outstanding(tid).available);
      const blocks = collectBlocks(t, { binding, ra, amount });
      if (blocks.length) throw conflict(blocks.join(' '));
      const seq = db.get('SELECT COUNT(*) AS n FROM collection_attempts WHERE obligation_id = ?', ob.id).n + 1;
      const id = 'ca_' + uid();
      // Who pays the processing fee, fixed now so every retry sends the same application fee.
      const method = source === 'scheduler' ? 'bacs' : PAY_NOW_METHODS.includes(payMethod) ? payMethod : 'card';
      const split = rentFee({ planCovers: feeCovered(t.orgId), method, amount });
      db.run(`INSERT INTO collection_attempts (id, obligation_id, tenancy_id, source, binding_id, destination, customer, amount, seq, idem_key, state, reservation_expires, created_at, updated_at, method, fee, app_fee, fee_covered)
        VALUES (?,?,?,?,?,?,?,?,?,?, 'reserved', ?, ?, ?, ?, ?, ?, ?)`, id, ob.id, tid, source, binding?.id || null, ra.stripe_account, binding?.customer || null, amount, seq, 'rent:' + id, clock() + 3 * DAY, clock(), clock(), method, split.fee, split.landlord, split.covered ? 1 : 0);
      outbox.enqueue({ orgId: t.orgId, tid, kind: 'collect', dedupe: 'collect:' + id, body: id });
      return db.get('SELECT * FROM collection_attempts WHERE id = ?', id);
    });
  }
  // Step 3–4: dispatch. Revalidate first (no database lock is held across the network call). Identical transport
  // retries reuse the same idempotency key. A timeout keeps the reservation and marks the outcome unknown.
  async function dispatch(attemptId) {
    const a = db.get('SELECT * FROM collection_attempts WHERE id = ?', attemptId);
    if (!a || a.state !== 'reserved') return { skipped: a?.state || 'missing' };
    const t = repo.load(a.tenancy_id);
    const binding = a.binding_id && db.get('SELECT * FROM payer_bindings WHERE id = ?', a.binding_id);
    const blocks = collectBlocks(t, { binding, ra: current(t.orgId), amount: a.amount });
    if (current(t.orgId)?.stripe_account !== a.destination) blocks.push('The destination changed after reservation.');
    if (blocks.length) { db.run(`UPDATE collection_attempts SET state = 'cancelled', reason = ?, updated_at = ? WHERE id = ?`, blocks.join(' '), clock(), a.id); return { cancelled: blocks }; }
    const m = binding && db.get(`SELECT * FROM mandates WHERE binding_id = ? AND state = 'active'`, binding.id);
    db.run(`UPDATE collection_attempts SET state = 'submitted', updated_at = ? WHERE id = ?`, clock(), a.id);
    try {
      const pi = await adapter.createIntent({ amount: a.amount, customer: a.customer, paymentMethod: m?.payment_method, destination: a.destination, attempt: a.id, applicationFee: a.app_fee || 0 }, a.idem_key);
      db.run('UPDATE collection_attempts SET intent = ?, state = ?, updated_at = ? WHERE id = ?', pi.id, pi.status === 'processing' ? 'processing' : 'submitted', clock(), a.id);
      return { intent: pi.id, state: pi.status };
    } catch (e) {
      db.run(`UPDATE collection_attempts SET state = 'unknown', reason = ?, updated_at = ? WHERE id = ?`, String(e.message).slice(0, 200), clock(), a.id);
      ops.openCase({ key: 'collect-unknown:' + a.id, type: 'unknown_outcome', team: 'payments', priority: 'P1', title: 'Collection outcome unknown', reason: 'The request timed out after it may have reached Stripe. Reconcile before any new submission.', subject: { type: 'collection_attempt', id: a.id }, tenancyId: a.tenancy_id, orgId: t.orgId, providerPending: true });
      return { unknown: true };
    }
  }

  /* ---------- RW-04 Pay now and reported payments ---------- */
  async function payNow(user, tid, obligationId, { method } = {}) {
    if (user.role !== 'tenant' || user.tenancy_id !== tid) throw notFound();
    if (method !== undefined && !PAY_NOW_METHODS.includes(method)) throw bad('Choose card or pay by bank.');
    ensureObligations(tid);
    const a = reserve(tid, obligationId, 'paynow', method);
    const t = repo.load(tid);
    db.run(`UPDATE collection_attempts SET state = 'submitted', updated_at = ? WHERE id = ?`, clock(), a.id);
    const cs = await adapter.payNowSession({ amount: a.amount, customer: null, destination: a.destination, attempt: a.id, description: `Rent for ${t.address}`, method: a.method, applicationFee: a.app_fee || 0 }, a.idem_key);
    db.run('UPDATE collection_attempts SET session = ?, intent = ?, updated_at = ? WHERE id = ?', cs.id, cs.payment_intent || null, clock(), a.id);
    return { url: cs.url, amount: a.amount };
  }
  // A report alone never credits rent: it opens a hold and a reconciliation case atomically, and cancels queued
  // reminders. The amount stays visible as "under review".
  function reportPayment(user, tid, { amount, paidOn, reference }) {
    if (user.role !== 'tenant' || user.tenancy_id !== tid) throw notFound();
    const p = Number(amount);
    if (!Number.isInteger(p) || p <= 0) throw bad('Enter the amount you paid.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn || '')) throw bad('Enter the date you paid.');
    return repo.mutate(tid, t => {
      const hid = 'hold_' + uid(), rid = 'rp_' + uid();
      db.run('INSERT INTO holds (id, tenancy_id, type, reason, opened_at, opened_by) VALUES (?,?,?,?,?,?)', hid, tid, 'payment_report', `Tenant reports paying ${gbp(p)} on ${paidOn}`, clock(), user.id);
      const exposed = db.all(`SELECT id FROM outbox WHERE tenancy_id = ? AND kind = 'supportive' AND status = 'sent' AND updated_at > ?`, tid, clock() - DAY).length;
      outbox.cancelQueued(t, 'Tenant reported a payment');
      const c = ops.openCase({ key: 'payment-report:' + rid, type: 'payment_report', team: 'rent', priority: 'P1', title: 'Tenant reports a payment', reason: `Reported ${gbp(p)} paid on ${paidOn}${reference ? ' (reference given)' : ''}. Match independently verified funds before any credit.${exposed ? ` A reminder already left in the last day: exposure recorded.` : ''}`, tenancyId: tid, orgId: t.orgId });
      db.run(`INSERT INTO payment_reports (id, tenancy_id, user_id, amount, paid_on, reference, hold_id, case_id, state, created_at) VALUES (?,?,?,?,?,?,?,?, 'open', ?)`, rid, tid, user.id, p, paidOn, reference || null, hid, c.id, clock());
      audit(tid, t.orgId, `Payment of ${gbp(p)} reported by the tenant. Reminders paused while it is checked.`, 'shared');
      return { id: rid, underReview: p, caseId: c.id, exposure: exposed };
    });
  }
  // Rent specialist matches verified funds: credits once (the ledger's unique source event) and releases only this hold.
  function matchReport(staff, reportId, { evidence, matched }) {
    ops.requireStaff(staff, 'rent', 'finance');
    const r = db.get('SELECT * FROM payment_reports WHERE id = ?', reportId);
    if (!r || r.state !== 'open') throw conflict('This report is not open.');
    if (!evidence) throw bad('Record the independent evidence (bank feed line, statement reference).');
    return repo.mutate(r.tenancy_id, t => {
      if (matched) {
        repo.addEntry(t, { type: 'receipt', p: -r.amount, d: r.paid_on, ref: t.ref, src: 'External payment, verified', sourceEvent: 'report:' + r.id }, staff.name);
        t.rev++;
      }
      db.run('UPDATE holds SET cleared = ? WHERE id = ?', `${matched ? 'Matched' : 'Not matched'} by ${staff.name}: ${evidence}`, r.hold_id);
      db.run('UPDATE payment_reports SET state = ? WHERE id = ?', matched ? 'matched' : 'unmatched', r.id);
      audit(t.id, t.orgId, matched ? `Reported payment of ${gbp(r.amount)} verified and credited.` : `Reported payment of ${gbp(r.amount)} could not be matched. The tenant is asked for evidence.`, 'shared');
      return { state: matched ? 'matched' : 'unmatched', balance: bal(t) };
    });
  }

  /* ---------- recovery gate ---------- */
  // Extra reasons, on top of the domain's sendBlocks, not to contact a tenant about arrears right now.
  // includeSwitch: also honour the recovery_send switch (for real delivery once a message provider is connected).
  function recoveryBlocks(tid, { includeSwitch = false } = {}) {
    const b = [];
    if (includeSwitch && !on('recovery_send')) b.push('Recovery messages are switched off.');
    const pend = db.get(`SELECT COUNT(*) AS n FROM collection_attempts WHERE tenancy_id = ? AND state IN (${ACTIVE.map(() => '?').join(',')})`, tid, ...ACTIVE).n;
    if (pend) b.push('A payment is processing or its outcome is unknown.');
    if (openHolds(tid).some(h => ['payment_report', 'dispute', 'collection'].includes(h.type))) b.push('A payment report or dispute is open.');
    return b;
  }

  /* ---------- webhooks: inbox then worker ---------- */
  // Verify the raw bytes, persist, then acknowledge. Storage failure returns a retryable error (Stripe retries).
  function receive(scope, raw, sig) {
    if (!['platform', 'connect'].includes(scope)) throw notFound();
    const ev = adapter.verify(raw, sig, scope);
    if (!ev?.id || !ev.type) throw bad('Invalid event.');
    if ((ev.livemode ? 'production' : 'test') !== env) throw bad('Event from the wrong environment.');
    // Stripe Identity events are stored minimised (CLO DPIA addendum 1, G7): the handler re-fetches the session anyway.
    const payload = IDENTITY_EVENT.test(ev.type) ? JSON.stringify({ id: ev.id, type: ev.type, livemode: !!ev.livemode, data: { object: { id: ev.data?.object?.id || null, object: 'identity.verification_session' } } }) : raw;
    try {
      db.run(`INSERT OR IGNORE INTO stripe_inbox (id, scope, env, event_id, account, type, object_id, payload, state, received_at) VALUES (?,?,?,?,?,?,?,?, 'received', ?)`,
        'ev_' + uid(), scope, env, ev.id, ev.account || null, ev.type, ev.data?.object?.id || null, payload, clock());
    } catch { throw new HttpError(503, 'Could not store the event. Retry.'); }
    return { received: true };
  }
  // Stripe Identity events go to the verification module, and only on a server that runs the adapter (the website
  // project receives the webhook but leaves those events in the inbox for the app).
  let identityHandler = null;
  const setIdentityHandler = fn => { identityHandler = fn; };
  async function processInbox(limit = 50) {
    const rows = db.all(`SELECT * FROM stripe_inbox WHERE state IN ('received','failed') AND attempts < 8 AND (type NOT LIKE 'identity.%' OR ? = 1) ORDER BY received_at LIMIT ?`, identityHandler ? 1 : 0, limit);
    const out = [];
    for (const r of rows) {
      try {
        const res = await handle(r.scope, JSON.parse(r.payload));
        db.run('UPDATE stripe_inbox SET state = ?, error = ?, attempts = attempts + 1, processed_at = ? WHERE id = ?', res?.quarantine ? 'quarantined' : 'processed', res?.quarantine || null, clock(), r.id);
        if (res?.quarantine) ops.openCase({ key: 'quarantine:' + r.event_id, type: 'quarantined_event', team: 'payments', priority: 'P1', title: 'Payment event quarantined', reason: res.quarantine, subject: { type: 'stripe_event', id: r.event_id } });
        out.push({ event: r.event_id, ...res });
      } catch (e) {
        db.run(`UPDATE stripe_inbox SET state = 'failed', error = ?, attempts = attempts + 1 WHERE id = ?`, String(e.message).slice(0, 300), r.id);
        if (r.attempts + 1 >= 8) ops.openCase({ key: 'inbox-exhausted:' + r.event_id, type: 'failed_job', team: 'controls', priority: 'P1', title: 'Payment event could not be processed', reason: e.message, subject: { type: 'stripe_event', id: r.event_id } });
      }
    }
    return out;
  }
  async function handle(scope, ev) {
    const o = ev.data?.object || {};
    if (IDENTITY_EVENT.test(ev.type)) return scope === 'platform' && identityHandler ? identityHandler(ev) : { ignored: 'identity event' };
    switch (ev.type) {
      case 'account.updated': { const ra = db.get('SELECT * FROM receiving_accounts WHERE stripe_account = ? AND env = ?', o.id, env); if (!ra) return { quarantine: 'Unmapped account' }; await refreshAccount(ra.org_id); return { ok: true }; }
      case 'setup_intent.succeeded': case 'setup_intent.setup_failed': return confirmSetup(o.id);
      case 'mandate.updated': { if (o.status !== 'active') db.run(`UPDATE mandates SET state = 'inactive', updated_at = ? WHERE mandate = ?`, clock(), o.id); return { ok: true }; }
      case 'payment_intent.processing': case 'payment_intent.succeeded': case 'payment_intent.payment_failed': case 'payment_intent.canceled':
        if (o.metadata?.flow !== 'rent') return { ignored: 'not rent' }; // subscriptions are billing's, never rent
        return applyIntent(o.id);
      case 'payout.failed': {
        if (scope !== 'connect') return { ignored: 'platform payout' };
        db.run(`INSERT OR IGNORE INTO stripe_settlements (id, payout, account, amount, state, created_at) VALUES (?,?,?,?, 'payout_failed', ?)`, 'st_' + uid(), o.id, ev.account, o.amount, clock());
        const ra = db.get('SELECT * FROM receiving_accounts WHERE stripe_account = ?', ev.account);
        ops.openCase({ key: 'payout-failed:' + o.id, type: 'payout_failed', team: 'finance', priority: 'P1', title: 'Landlord payout failed', reason: 'Stripe could not pay the landlord. Tenant rent stays paid; contact the landlord about their bank details.', subject: { type: 'payout', id: o.id }, orgId: ra?.org_id });
        return { ok: true, tenantChange: false };
      }
      case 'charge.refunded': case 'refund.updated': return applyRefund(o);
      case 'charge.dispute.created': case 'charge.dispute.updated': case 'charge.dispute.closed': return applyDispute(ev.type, o);
      case 'invoice.paid': case 'invoice.payment_failed': case 'customer.subscription.updated': case 'customer.subscription.deleted':
        return { ignored: 'software billing (handled by billing, never posts rent)' };
      default: return { ignored: ev.type };
    }
  }
  // Fetch the canonical intent, validate it against the attempt, then finalise once. Never assume delivery order.
  async function applyIntent(intentId) {
    const pi = await adapter.getIntent(intentId);
    const a = db.get('SELECT * FROM collection_attempts WHERE id = ?', pi.metadata?.attempt_id);
    if (!a) return { quarantine: 'Payment does not match any collection attempt' };
    const mismatch = [];
    if (pi.currency !== 'gbp') mismatch.push('currency');
    if (pi.amount !== a.amount) mismatch.push('amount');
    if (pi.transfer_data?.destination !== a.destination) mismatch.push('destination');
    if (a.customer && pi.customer !== a.customer) mismatch.push('customer');
    if (a.intent && a.intent !== pi.id) mismatch.push('intent');
    // The application fee passes Stripe's fee on to the landlord; attempts made before it was recorded have none to check.
    if (a.app_fee !== null && a.app_fee !== undefined && (pi.application_fee_amount || 0) !== a.app_fee) mismatch.push('application fee');
    if (mismatch.length) return { quarantine: 'Payment does not match its attempt: ' + mismatch.join(', ') };
    if (pi.status === 'processing') {
      if (['reserved', 'submitted', 'unknown'].includes(a.state)) db.run(`UPDATE collection_attempts SET state = 'processing', intent = ?, updated_at = ? WHERE id = ?`, pi.id, clock(), a.id);
      return { state: 'processing' }; // a late 'processing' after success never regresses the state
    }
    if (pi.status === 'succeeded') {
      if (pi.amount_received !== a.amount) return { quarantine: 'Amount received differs' };
      return repo.mutate(a.tenancy_id, t => {
        const e = repo.addEntry(t, { type: 'receipt', p: -pi.amount_received, d: T0(), ref: t.ref, src: 'Direct Debit through RentWatch', sourceEvent: 'stripe:pi:' + pi.id }, 'RentWatch');
        db.run(`UPDATE collection_attempts SET state = 'succeeded', intent = ?, charge = ?, reservation_expires = NULL, updated_at = ? WHERE id = ?`, pi.id, pi.latest_charge?.id || null, clock(), a.id);
        if (!e) return { state: 'succeeded', duplicate: true };
        t.rev++;
        audit(t.id, t.orgId, `Rent of ${gbp(pi.amount_received)} collected by Direct Debit. Balance now ${gbp(Math.max(0, bal(t)))}.`, 'shared');
        // The landlord's side only: the processing fee and what reaches their Stripe account.
        if (Number.isInteger(a.fee)) audit(t.id, t.orgId, a.fee_covered ? `Processing fee of about ${gbp(a.fee)} covered by RentWatch (Premium). You receive ${gbp(pi.amount_received)}.` : `Processing fee of ${gbp(a.app_fee || 0)} taken from this payment. You receive ${gbp(pi.amount_received - (a.app_fee || 0))}.`);
        outbox.enqueue({ orgId: t.orgId, tid: t.id, kind: 'receipt', channel: 'email', recipient: t.tenant?.email || null, dedupe: 'receipt:' + pi.id, subject: 'Rent received', body: `${gbp(pi.amount_received)} received for ${t.address}. Thank you. Your statement in RentWatch shows the updated balance.` });
        const ucase = db.get(`SELECT id FROM cases WHERE key = ? AND status NOT IN ('resolved','closed')`, 'collect-unknown:' + a.id);
        if (ucase) ops.setProviderPending(ucase.id, false);
        return { state: 'succeeded', credited: pi.amount_received };
      });
    }
    if (['requires_payment_method', 'canceled'].includes(pi.status) && ACTIVE.includes(a.state)) {
      const failed = pi.last_payment_error || pi.status === 'canceled';
      if (!failed && a.source === 'paynow') return { state: 'awaiting_customer' };
      db.run(`UPDATE collection_attempts SET state = ?, reason = ?, reservation_expires = NULL, updated_at = ? WHERE id = ?`, pi.status === 'canceled' ? 'cancelled' : 'failed', pi.last_payment_error?.message || pi.status, clock(), a.id);
      // A failure is never enough to declare arrears: open a review instead of contacting the tenant.
      ops.openCase({ key: 'collect-failed:' + a.obligation_id, type: 'collection_failed', team: 'rent', priority: 'P2', title: 'Rent collection failed', reason: 'Review the shortfall before any contact. No automatic retry in the pilot.', subject: { type: 'obligation', id: a.obligation_id }, tenancyId: a.tenancy_id });
      return { state: 'failed' };
    }
    return { state: pi.status };
  }
  // Refunds and disputes are tracked separately and pause affected recovery; they never create new rent debt.
  function applyRefund(o) {
    const intent = o.payment_intent;
    const a = intent && db.get('SELECT * FROM collection_attempts WHERE intent = ?', intent);
    db.run(`INSERT OR IGNORE INTO stripe_adjustments (id, attempt_id, provider_ref, kind, amount, state, created_at) VALUES (?,?,?, 'refund', ?, ?, ?)`, 'adj_' + uid(), a?.id || null, o.id, o.amount || o.amount_refunded || 0, o.status || 'succeeded', clock());
    db.run('UPDATE stripe_adjustments SET state = ? WHERE provider_ref = ?', o.status || 'succeeded', o.id);
    if (a) ops.openCase({ key: 'adjustment:' + a.id, type: 'refund_review', team: 'finance', priority: 'P2', title: 'Refund recorded', reason: 'Reconcile before deciding any change to the rent account. No new debt is created automatically.', subject: { type: 'collection_attempt', id: a.id }, tenancyId: a.tenancy_id });
    return { ok: true, ledgerChange: false };
  }
  function applyDispute(type, o) {
    const a = db.get('SELECT * FROM collection_attempts WHERE charge = ? OR intent = ?', o.charge, o.payment_intent || '');
    db.run(`INSERT OR IGNORE INTO stripe_adjustments (id, attempt_id, provider_ref, kind, amount, state, created_at) VALUES (?,?,?, 'dispute', ?, ?, ?)`, 'adj_' + uid(), a?.id || null, o.id, o.amount || 0, o.status || 'open', clock());
    db.run('UPDATE stripe_adjustments SET state = ? WHERE provider_ref = ?', o.status || 'open', o.id);
    if (a && type === 'charge.dispute.created' && !openHolds(a.tenancy_id).some(h => h.type === 'dispute' && h.reason.includes(o.id))) {
      db.run('INSERT INTO holds (id, tenancy_id, type, reason, opened_at, opened_by) VALUES (?,?,?,?,?,?)', 'hold_' + uid(), a.tenancy_id, 'dispute', `Payment dispute ${o.id}`, clock(), 'RentWatch');
    }
    const prior = a ? db.all(`SELECT provider_ref FROM stripe_adjustments WHERE attempt_id = ? AND kind = 'refund'`, a.id).map(r => r.provider_ref) : [];
    ops.openCase({ key: 'dispute:' + o.id, type: 'dispute', team: 'finance', priority: 'P1', title: 'Payment dispute', reason: `Specialist review. Earlier refunds on this payment: ${prior.length ? prior.join(', ') : 'none'}. Do not compensate twice.`, subject: { type: 'dispute', id: o.id }, tenancyId: a?.tenancy_id, providerPending: type !== 'charge.dispute.closed' });
    return { ok: true, ledgerChange: false };
  }

  /* ---------- reconciliation ---------- */
  // Catches missed events: re-reads provider state for every attempt not yet final and applies it through the same
  // handler (so it is idempotent). An unknown outcome is resolved by finding the original intent, never by resubmitting.
  async function reconcile() {
    const open = db.all(`SELECT * FROM collection_attempts WHERE state IN ('submitted','processing','unknown')`);
    const out = [];
    for (const a of open) {
      const pi = a.intent ? await adapter.getIntent(a.intent) : await adapter.findIntent(a.id);
      if (!pi) { out.push({ attempt: a.id, state: 'not found at Stripe' }); continue; }
      if (!a.intent) db.run('UPDATE collection_attempts SET intent = ? WHERE id = ?', pi.id, a.id);
      out.push({ attempt: a.id, ...(await applyIntent(pi.id)) });
    }
    return out;
  }

  /* ---------- refunds: requester and approver are different people ---------- */
  function requestRefund(staff, attemptId, { amount, reason, evidence }) {
    ops.requireStaff(staff, 'finance', 'rent');
    const a = db.get('SELECT * FROM collection_attempts WHERE id = ?', attemptId);
    if (!a || a.state !== 'succeeded') throw conflict('Only a collected payment can be refunded.');
    const amt = Number(amount);
    const prior = db.all(`SELECT amount FROM refund_requests WHERE attempt_id = ? AND state IN ('requested','approved','submitted','succeeded')`, a.id).reduce((s, r) => s + r.amount, 0);
    if (!Number.isInteger(amt) || amt <= 0 || amt + prior > a.amount) throw bad('The refund can not exceed what was collected, less earlier refunds.');
    if (db.get(`SELECT id FROM stripe_adjustments WHERE attempt_id = ? AND kind = 'dispute' AND state NOT IN ('won','lost','closed')`, a.id)) throw conflict('An open dispute exists on this payment. Resolve it first, so the tenant is not compensated twice.');
    if (!reason || !evidence) throw bad('Give the reason and evidence.');
    const id = 'rr_' + uid();
    const act = ops.request(staff, 'refund', { refundRequest: id }, reason);
    db.run(`INSERT INTO refund_requests (id, attempt_id, amount, reason, evidence, action_id, requested_by, state, created_at, updated_at) VALUES (?,?,?,?,?,?,?, 'requested', ?, ?)`, id, a.id, amt, reason, evidence, act.id, staff.id, clock(), clock());
    return { id, action: act.id, state: 'requested' };
  }
  ops.onApproved('refund', async ({ refundRequest }, { approvedBy }) => {
    const r = db.get('SELECT * FROM refund_requests WHERE id = ?', refundRequest);
    db.run(`UPDATE refund_requests SET state = 'approved', approved_by = ?, updated_at = ? WHERE id = ?`, approvedBy, clock(), r.id);
    if (!on('refunds') || env !== 'test') return { state: 'approved', note: 'Refund submission is switched off. Approved, not sent.' };
    const a = db.get('SELECT * FROM collection_attempts WHERE id = ?', r.attempt_id);
    const re = await adapter.refund({ intent: a.intent, amount: r.amount, reverseTransfer: true, ref: r.id }, 'refund:' + r.id);
    db.run(`UPDATE refund_requests SET state = 'submitted', refund = ?, updated_at = ? WHERE id = ?`, re.id, clock(), r.id);
    return { state: 'submitted', refund: re.id };
  });

  /* ---------- statements ---------- */
  function statement(user, tid) {
    const t = repo.load(tid);
    if (!t || (user.role === 'tenant' && user.tenancy_id !== tid) || (user.role === 'owner' && user.org_id !== t.orgId)) throw notFound();
    const o = outstanding(tid);
    const review = db.all(`SELECT amount FROM payment_reports WHERE tenancy_id = ? AND state = 'open'`, tid).reduce((s, r) => s + r.amount, 0);
    const ra = current(t.orgId);
    const b = db.get(`SELECT * FROM payer_bindings WHERE tenancy_id = ? AND state IN ('setup','active') ORDER BY created_at DESC LIMIT 1`, tid);
    const m = b && db.get(`SELECT state FROM mandates WHERE binding_id = ? ORDER BY created_at DESC LIMIT 1`, b.id);
    // Direct Debit as the tenant sees it: not offered (landlord not ready), none, setting up, or active.
    const dd = b?.state === 'active' ? 'active' : b && m?.state === 'setup' ? 'setup' : ra?.state === 'Ready' ? 'none' : 'unavailable';
    return {
      owed: o.owed, pending: o.pending, availableToCollect: o.available, underReview: review, credit: Math.max(0, -bal(t)),
      directDebit: { state: dd, amount: b?.amount ?? t.rent, since: b?.state === 'active' ? b.consent_at : null, collecting: on('rent_collection'), terms: TERMS_VERSION },
      reports: db.all(`SELECT amount, paid_on, state FROM payment_reports WHERE tenancy_id = ? ORDER BY created_at DESC LIMIT 5`, tid).map(r => ({ amount: r.amount, paidOn: r.paid_on, state: r.state })),
      // The landlord only: each collected payment with its processing fee, who paid it and what reached their account.
      ...(user.role === 'tenant' ? {} : { collected: db.all(`SELECT amount, method, fee, app_fee, fee_covered, updated_at FROM collection_attempts WHERE tenancy_id = ? AND state = 'succeeded' ORDER BY updated_at DESC LIMIT 12`, tid)
        .map(r => ({ amount: r.amount, method: r.method || 'bacs', fee: r.fee ?? null, covered: r.fee_covered ? r.fee ?? 0 : 0, landlordFee: r.app_fee ?? 0, net: r.amount - (r.app_fee ?? 0), t: r.updated_at })) }),
    };
  }
  // Whether this tenancy pays through RentWatch collection (an active Direct Debit), so a reported payment must be
  // checked against verified funds before any credit.
  const collectsHere = tid => !!db.get(`SELECT id FROM payer_bindings WHERE tenancy_id = ? AND state = 'active'`, tid);

  return { onboard, refreshAccount, changeReceiving, startMandate, confirmSetup, cancelMandate, ensureObligations, outstanding, reserve, dispatch, payNow, reportPayment, matchReport,
    recoveryBlocks, receive, processInbox, setIdentityHandler, reconcile, requestRefund, statement, current, collectsHere };
}
