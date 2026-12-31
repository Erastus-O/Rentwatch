import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, dirname, extname } from 'node:path';
import { openDb, wipe } from './db.js';
import { makeRepo, uid, sha256, bad, notFound, HttpError } from './repo.js';
import { makeAuth, hashPassword, verifyPassword, normCode } from './auth.js';
import { makeOutbox } from './outbox.js';
import { makeConsole, DECISION_CODES } from './console.js';
import { makeDevspace } from './devspace.js';
import { makeInvestorPortal } from './investor-portal.js';
import { makeOnboarding } from './onboarding.js';
import { makeLettings, mountLettings, lettingsMode } from './lettings.js';
import { heldBack } from '../shared/release.js';
import { makeVerification, mountVerification, DEMO_DOC_KEY } from './verification.js';
import { identityConfig, makeStripeIdentity } from './identity-stripe.js';
import { locked as verifyLocked, STAGES as VERIFY_STAGES } from '../shared/verification.js';
import { renderPack } from './devpack.js';
import { makeMailer, makeSealer } from './mailer.js';
import * as totp from './totp.js';
import { makeMarket } from './market.js';
import { makeProperties } from './properties.js';
import { makeSettings, notifyOwner } from './settings.js';
import { makeStripe } from './stripe.js';
import { makePayments } from './payments.js';
import { makeOps } from './ops.js';
import { makeAdmin, mountAdmin, mountSupportCustomer, makeJobs, sections as adminSections } from './admin/index.js';
import { capabilities as staffCapabilities, can as staffCan } from './admin/policy.js';
import { makeInvestments } from './investments.js';
import { makeCollections, realAdapter, fakeAdapter } from './collections.js';
import { makeWallet } from './wallet.js';
import { makeReceipts } from './receipts.js';
import { makeDocuments, MAX_DOC_BYTES, TENANT_KINDS, isRepairPhoto, docLabel } from './documents.js';
import { makeInsurance } from './insurance.js';
import { makeBilling } from './billing.js';
import { makeAlerts } from './alerts.js';
import { makeTenancyDelete } from './tenancy-delete.js';
import { makeViewLog, docWhat } from './views.js';
import { makeDashboard } from './dashboard.js';
import * as C from './commands.js';
import { seed, DEMO } from './seed.js';
import { makeGoogle, googleConfig, GOOGLE_ERRORS } from './google.js';
import { checkPartner } from '../shared/partners.js';
import { cleanLandlord } from '../shared/signup.js';
import { now, T0, normPC, tenancyLimit, isPremium, feeCovered, ucAccess, TERMS_VERSION, gbp, fD, ledgerRows, NOTICE, repairVisit, PLANS } from '../shared/domain.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const STATIC = {
  '/': ['public/site.html', 'text/html; charset=utf-8'],
  '/index.html': ['public/site.html', 'text/html; charset=utf-8'],
  '/start': ['public/site.html', 'text/html; charset=utf-8'],
  '/app': ['public/index.html', 'text/html; charset=utf-8'],
  '/images/hero.jpg': ['public/images/hero.jpg', 'image/jpeg'],
  '/build/site.js': ['public/build/site.js', 'text/javascript; charset=utf-8'],
  '/build/site.css': ['public/build/site.css', 'text/css; charset=utf-8'],
  '/build/app.js': ['public/build/app.js', 'text/javascript; charset=utf-8'],
  '/build/app.css': ['public/build/app.css', 'text/css; charset=utf-8'],
  '/admin': ['public/admin.html', 'text/html; charset=utf-8'],
  '/develop': ['public/develop.html', 'text/html; charset=utf-8'],
  '/build/develop.js': ['public/build/develop.js', 'text/javascript; charset=utf-8'],
  '/build/develop.css': ['public/build/develop.css', 'text/css; charset=utf-8'],
  '/invest': ['public/invest.html', 'text/html; charset=utf-8'],
  '/build/invest.js': ['public/build/invest.js', 'text/javascript; charset=utf-8'],
  '/build/invest.css': ['public/build/invest.css', 'text/css; charset=utf-8'],
  '/build/admin.js': ['public/build/admin.js', 'text/javascript; charset=utf-8'],
  '/build/admin.css': ['public/build/admin.css', 'text/css; charset=utf-8'],
};
// The admin platform (staff console) is separate from the app: on its own host it serves only the console and the
// staff API; every other host refuses the staff API.
const STAFF_API = /^\/api\/v1\/(ops|cases)(\/|$)/;
const ADMIN_FILES = new Set(['/admin', '/build/admin.js', '/build/admin.css']);
const WEBHOOKS = ['/api/billing/webhook', '/api/payments/webhook', '/api/stripe/webhook', '/api/v1/webhooks/stripe/platform', '/api/v1/webhooks/stripe/connect', '/api/lettings/webhooks/sandbox'];
// (Full journey: finishing or cancelling the tenant's own first-rent payment, which they start under /api/verification/.)
// Help → Contact RentWatch stays open too: someone waiting can always reach support.
const TENANT_WHILE_VERIFYING = /^\/api\/(state|session|auth\/|account\/(password|contact)$|verification\/|support\/|payments\/[^/]+\/(cancel|demo-complete)$)/;
// A tenant invited when the landlord's set-up finished (website /start, phase 2), whose tenancy the landlord hasn't
// confirmed yet (no verification): they see only that their landlord is finishing the set-up.
const setupWaiting = t => !!(t && t.status === 'draft' && t.fromOnboarding && !t.lettings && !t.verify?.required);
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

// When a client sends the repeated password, it must match. (Older clients that omit it are still accepted.)
function checkConfirm(body, pw) {
  if (body.confirm !== undefined && String(body.confirm) !== pw) throw bad('The passwords do not match.');
}

export function createApp({ database = process.env.DATABASE_URL ? { driver: 'pg', url: process.env.DATABASE_URL } : process.env.RW_DB === 'pglite' ? { driver: 'pglite' } : {}, dbFile = ':memory:', demo = true, webhookSecret = 'dev-webhook-secret', paymentsSecret = webhookSecret + ':payments', secureCookies = false, dispatchDelayMs = 30e3, log = () => {}, stripe: stripeOpts = null, publicUrl = '', collectionsAdapter = null, paymentEnv = process.env.PAYMENT_ENV || 'test', stripeWebhookSecrets = { platform: process.env.STRIPE_PLATFORM_WEBHOOK_SECRET, connect: process.env.STRIPE_CONNECT_WEBHOOK_SECRET }, adminHost = process.env.ADMIN_HOST || null, mailer = null, sealSecret = process.env.APP_SECRET || webhookSecret, lettings: lettingsOpt, google: googleOpt, verification: verificationOpt, verifyDocKey = process.env.VERIFY_DOC_KEY, identity: identityOpt = {}, verificationJourney = null } = {}) {
  const db = openDb(dbFile, database);
  const repo = makeRepo(db);
  const auth = makeAuth(db);
  const outbox = makeOutbox(db, repo, { delayMs: dispatchDelayMs, sealSecret, log, leaveForSender: database.driver === 'pg' && !mailer, mailer: mailer || makeMailer({
    apiKey: process.env.BREVO_API_KEY, from: process.env.EMAIL_FROM || undefined, fromName: process.env.EMAIL_FROM_NAME || undefined,
    replyTo: process.env.EMAIL_REPLY_TO, mode: process.env.EMAIL_MODE, allowlist: process.env.EMAIL_ALLOWLIST, demo }) });
  const sealer = makeSealer(sealSecret); // authenticator secrets are sealed at rest
  const appLink = hash => `${publicUrl || ''}/app#${hash}`;
  const sendNow = () => outbox.process().catch(e => log('error', e)); // codes and links should not wait for the worker
  // Stripe processes every payment once configured; without a secret key the simulated provider stands in.
  const stripe = makeStripe(stripeOpts || {});
  const billing = makeBilling(db, { secret: webhookSecret, stripe });
  const settings = makeSettings(db, { demo, stripe });
  const market = makeMarket(db, { outbox, availabilityOf: settings.availabilityOf });
  const properties = makeProperties(db, repo);
  const receipts = makeReceipts(db);
  const payments = makePayments(db, repo, { demo, secret: paymentsSecret, outbox, settings, receipts, stripe });
  const wallet = makeWallet(db, repo, { demo, settings, outbox, stripe });
  const documents = makeDocuments(db, repo, { outbox });
  // Who opened the tenant's details (Founder, 30 Dec 2026: "Record all views"; src/server/views.js).
  const viewLog = makeViewLog(db);
  const insurance = makeInsurance(db, repo, { outbox });
  const alerts = makeAlerts(db, { outbox, market, publicUrl, secret: webhookSecret + ':alerts' });
  // Operations console and the Stripe rent collection from the 24 December 2026 brief (switches off by default).
  const ops = makeOps(db, { demo, sealer, outbox, adminUrl: adminHost ? `https://${adminHost}/` : `${publicUrl || ''}/admin` });
  const collections = makeCollections(db, repo, { adapter: collectionsAdapter || (stripe.enabled ? realAdapter(stripe, { publicUrl, secrets: stripeWebhookSecrets }) : fakeAdapter()), ops, outbox, env: paymentEnv, liveKey: /^(sk|rk)_live_/.test(stripeOpts?.secretKey || ''), feeCovered: orgId => feeCovered(billing.get(orgId)) });
  const investments = makeInvestments(db, { ops, outbox, publicUrl });
  const con = makeConsole(db, { ops, repo, collections, investments, outbox, viewLog });
  // Admin platform sections (docs/admin/PLAN.md): Landlords, Tenants, notes and purpose windows. The hooks run the
  // landlord's own rules (a verification email, a tenant invitation) for a staff action.
  // Each scheduled step writes job_runs (src/server/schedule.js, src/server/admin/health.js).
  const jobs = makeJobs(db, { clock: now, log });
  const admin = makeAdmin(db, { ops, con, billing, outbox, viewLog, paymentEnv, demo, clock: now, sealer, jobs, log, repo, commands: C, stripe, documents,
    // Customers read staff replies in the app: the app's address (the website project's own address is not the app).
    appUrl: process.env.APP_PUBLIC_URL || (/\/\/(app\.)?rentwatch\.org\.uk/.test(publicUrl) ? 'https://app.rentwatch.org.uk' : publicUrl || ''), hooks: {
    sendNow: () => sendNow(),
    resendVerification: user => {
      const token = auth.issueToken('verify', user.id, 864e5);
      outbox.enqueue({ orgId: user.org_id, kind: 'verify', channel: 'email', recipient: user.email, subject: 'Verify your RentWatch email', body: `RentWatch support sent you a new verification link:\n${appLink('verify=' + token)}\n\nEarlier links no longer work. This one expires in 24 hours.`, dedupe: 'verify:' + sha256(token) });
      return sendNow();
    },
    resendInvite: tid => {
      const t0 = repo.load(tid), owner = t0 && db.get(`SELECT * FROM users WHERE org_id = ? AND role = 'owner' AND revoked_at IS NULL ORDER BY created_at LIMIT 1`, t0.orgId);
      if (!owner) throw bad('This landlord has no owner account to send the invitation from.');
      if (billing.blocked(t0.orgId)) throw new HttpError(402, "The landlord's subscription is inactive, so new invitations are paused.");
      return repo.mutate(tid, t => { const r = C.issueInvite(t, ctxFor(owner, t, { audit: text => repo.audit({ orgId: t.orgId, tid: t.id, actor: 'RentWatch support', text, vis: 'internal', rev: t.rev }) })); return { expires: r.expires, channel: t.tenant.channel }; });
    },
  } });
  const dev = makeDevspace(db, { ops, outbox, stripe, sealer, publicUrl, demo, log });
  const inv = makeInvestorPortal(db, { sealer, outbox, publicUrl, demo });
  // Website onboarding runs on rentwatch.org.uk; its links back to the app use the app's own address.
  const appUrl = process.env.APP_PUBLIC_URL || (/\/\/(app\.)?rentwatch\.org\.uk/.test(publicUrl) ? 'https://app.rentwatch.org.uk' : publicUrl || '');
  // The website that goes with this app (the set-up page /start lives there): SITE_URL, else the app's address without
  // its app. (or staging-app.) prefix; '' locally, where one server serves both.
  const siteUrl = process.env.SITE_URL || (publicUrl ? publicUrl.replace('//staging-app.', '//staging.').replace('//app.', '//') : '');
  // RentWatch Lettings (docs/lettings/PLAN.md). 'full' (everything simulated) only in demo mode; 'applications' (release
  // batch 2: viewings and applications only) where RW_LETTINGS=applications and the area 'lettings' is not held back.
  // The lettings option (tests, the browser demo) can only narrow: false/'off' turns it off, 'applications' asks for the
  // applications mode (still refused while held back), true or unset follows the environment.
  const lettingsOn = lettingsOpt === false || lettingsOpt === 'off' ? 'off'
    : lettingsOpt === 'applications' ? (heldBack(process.env.RW_HOLD_BACK).has('lettings') ? 'off' : 'applications')
    : lettingsOpt === 'full' ? (demo ? 'full' : 'off')
    : lettingsMode({ demo });
  const lettings = lettingsOn === 'off' ? null : makeLettings(db, { repo, ops, outbox, auth, billing, sealer, demo, mode: lettingsOn, publicUrl, secret: webhookSecret + ':lettings', log });
  // Sign in using Google (src/server/google.js): Google when GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set, a sandbox
  // in demo mode, off in the self-contained browser demo (google: false).
  const google = makeGoogle(db, { config: googleConfig({ option: googleOpt, demo }), sealer, auth, audit: ops.audit, accounts: [
    { name: 'Demo Landlord', note: 'fictional', email: DEMO.owner.email, sub: 'sandbox-landlord-1' },
    { name: 'Jordan Ellis', note: 'fictional tenant', email: DEMO.tenant.email, sub: 'sandbox-tenant-1' },
    { name: 'Sam Newcomer', note: 'fictional, no RentWatch account', email: 'sam.newcomer@example.com', sub: 'sandbox-unknown-1' },
  ] });
  // Tenant verification before letting (src/server/verification.js): only where the release area 'verification' is not
  // held back and a document key of its own is set (VERIFY_DOC_KEY; demo mode has a local stand-in). Otherwise nothing
  // of it exists. The verification option (tests, the browser demo) can only turn it off.
  const verifyKey = verifyDocKey || (demo ? DEMO_DOC_KEY : null);
  // Stripe Identity for the Identity step (src/server/identity-stripe.js): TEST MODE ONLY, where verification runs here,
  // VERIFY_IDENTITY_PROVIDER=stripe and the Stripe key is a test key (a live key is refused); never on the website
  // project. The identity option (tests) can set the provider, key, fetch and settings.
  const verifyOn = verificationOpt !== false && !heldBack(process.env.RW_HOLD_BACK).has('verification') && !!verifyKey;
  const idCfg = identityConfig({ provider: identityOpt.provider ?? process.env.VERIFY_IDENTITY_PROVIDER, secretKey: identityOpt.secretKey ?? stripeOpts?.secretKey ?? process.env.STRIPE_SECRET_KEY, surface: identityOpt.surface ?? process.env.RW_SURFACE });
  if (verifyOn && idCfg.refusedLive) log('warn', 'Stripe Identity is off: ' + idCfg.reason);
  const identity = verifyOn && idCfg.on ? makeStripeIdentity({ secretKey: identityOpt.secretKey ?? stripeOpts?.secretKey ?? process.env.STRIPE_SECRET_KEY, fetchImpl: identityOpt.fetchImpl, apiBase: identityOpt.apiBase, returnUrl: `${appUrl}/app#verify-return` }) : null;
  const verification = verifyOn
    ? makeVerification(db, { repo, ops, outbox, auth, billing, docKey: verifyKey, demo, appLink: hash => `${appUrl}/app#${hash}`, ctxFor: (u, t) => ctxFor(u, t), identity, ...(identityOpt.settings ? { identitySettings: identityOpt.settings } : {}),
      payments, settings, journeyAdapters: verificationJourney || {} }) : null;
  // Deleting a tenancy that isn't active and has no payment record (src/server/tenancy-delete.js).
  const tenancyDelete = makeTenancyDelete({ db, repo, outbox, auth, ops, verification, viewLog, requests: () => admin.requests });
  // The landlord dashboard (src/server/dashboard.js). inventoryDue is defined with the views below.
  const dashboard = makeDashboard({ db, repo, wallet, settings, tenancyDelete, inventoryDue: t => inventoryDue(t, documents.list(t.id)) });
  // The first month's rent of a full-journey tenancy goes through the existing rent payment, before the account opens.
  if (verification) payments.setHooks({ firstRentAllowed: t => verification.journey.firstRentAllowed(t), firstRentPaid: t => verification.journey.onRentPaid(t) });
  // Landlord set-up (website /start). Phase 2 offers "Verify this tenant before letting" (on by default) where the
  // verification area runs: here, or on the website project when the area isn't held back (the website has no document
  // key; the app that serves the tenant does).
  const setupVerification = verificationOpt !== false && !heldBack(process.env.RW_HOLD_BACK).has('verification') && (!!verification || process.env.RW_SURFACE === 'site');
  // The set-up's "Rent payments" step (Founder, 29 Dec 2026) only where rent collection runs: with Stripe (a test key;
  // never a live one) and the operations switch rent_collection on, or simulated on a demo server without Stripe. The
  // switch is off by default and on production, so production's set-up is unchanged.
  const stripeLiveKey = /^(sk|rk)_live_/.test(stripeOpts?.secretKey || '');
  const setupRentPayments = () => (stripe.enabled ? !stripeLiveKey && ops.isOn('rent_collection') : !!demo);
  const onboarding = makeOnboarding(db, { repo, auth, stripe, billing, outbox, sealer, settings, rentPayments: setupRentPayments, demo, siteUrl, audit: (...a) => ops.audit(...a), appLink: hash => `${appUrl}/app#${hash}`, appUrl, verification: setupVerification, identity: !!verification?.identityOn });
  // Stripe Identity events come through the signed platform webhook and the Stripe inbox; only a server running the
  // adapter processes them (others leave them in the inbox).
  if (verification?.identityOn) collections.setIdentityHandler(ev => verification.identityEvent(ev));
  ops.onApproved('support_access', (payload, who) => dev.supportGrant(payload, who));
  con.setHooks({ devApproved: (request, staffId) => dev.approveRequest(request, staffId), devCorrections: (request, note, staffId) => dev.requestCorrections(request, note, staffId) });
  // Charge on activation: the receipt for a seat (also when Stripe doesn't send its own), and the tenancy started
  // once Stripe confirms a payment the landlord completed on Stripe's page.
  function seatReceipt(orgId, tid, { amount, invoice, card }) {
    const owner = db.get('SELECT u.email FROM orgs o JOIN users u ON u.id = o.owner_id WHERE o.id = ?', orgId), t = repo.load(tid), b = billing.get(orgId);
    if (!owner?.email || !t || !b.plan) return;
    outbox.enqueue({ orgId, tid, kind: 'owner-billing', channel: 'email', recipient: owner.email, subject: 'Receipt: tenancy added to your plan',
      body: `${gbp(amount || 0)} was charged${card ? ` to your card ending ${card}` : ''} for ${t.address}, for the rest of this billing period.\n\nYour ${PLANS[b.plan].name} plan is now ${gbp(b.monthly)} a month for ${b.active} active tenanc${b.active === 1 ? 'y' : 'ies'}.${invoice ? `\n\nInvoice reference: ${invoice}` : ''}`,
      dedupe: 'seat-receipt:' + (invoice || tid) });
  }
  billing.onSeatPaid((orgId, tid, paid) => {
    const user = (paid.by && db.get('SELECT * FROM users WHERE id = ? AND org_id = ?', paid.by, orgId)) || db.get('SELECT u.* FROM orgs o JOIN users u ON u.id = o.owner_id WHERE o.id = ?', orgId);
    if (!user) return;
    const res = repo.mutate(tid, t => C.setupStep(t, { step: 6, data: { confirm: true } }, ctxFor(user, t)));
    if (res?.activated) { billing.seatUsed(orgId, tid); seatReceipt(orgId, tid, paid); }
  });
  const deps = { db, repo, auth, outbox, alerts, billing, market, properties, settings, payments, documents, insurance, wallet, receipts, stripe, ops, collections, investments, lettings, verification, viewLog, onboarding, admin, jobs };
  // Stripe events that aren't rent: payouts, inventory bookings and the subscription.
  payments.setHooks({
    payout: (ev, po) => wallet.payoutEvent(ev, po),
    feeCovered: orgId => feeCovered(billing.get(orgId)),
    subscription: (ev, obj) => (dev.ownsSubscription(obj.subscription || obj.id) ? dev.stripeEvent(ev, obj) : billing.stripeEvent(ev, obj)),
    dev_subscription: (ev, obj) => dev.stripeEvent(ev, obj),
    onboarding: (ev, obj) => onboarding.stripeEvent(ev, obj),
    repair: (ev, obj) => {
      const md = obj.metadata || {};
      if (!md.tenancy || !md.repair) return { ignored: true };
      const outcome = ev.type === 'checkout.session.expired' ? 'expired' : obj.payment_status === 'paid' ? 'paid' : null;
      if (!outcome) return { status: 'processing' };
      return repo.mutate(md.tenancy, t => C.paidRepair(t, { repId: md.repair, part: md.part, intent: obj.payment_intent, session: obj.id, outcome }, { outbox, audit: (text, vis = 'internal') => repo.audit({ orgId: t.orgId, tid: t.id, actor: 'RentWatch', text, vis, rev: t.rev }) }));
    },
    inventory: (ev, obj) => {
      const md = obj.metadata || {};
      if (!md.tenancy || !md.inventory) return { ignored: true };
      const outcome = ev.type === 'checkout.session.expired' ? 'expired' : obj.payment_status === 'paid' ? 'paid' : null;
      if (!outcome) return { status: 'processing' };
      return repo.mutate(md.tenancy, t => C.paidInventory(t, { invId: md.inventory, intent: obj.payment_intent, session: obj.id, outcome }, { audit: (text, vis = 'internal') => repo.audit({ orgId: t.orgId, tid: t.id, actor: 'RentWatch', text, vis, rev: t.rev }) }));
    },
  });
  properties.migrate();
  repo.hooks.onShortfall = (t, amount) => {
    notifyOwner(db, outbox, t.orgId, 'shortfall', { tid: t.id, subject: 'Rent has fallen short', body: `${gbp(amount)} is outstanding at ${t.address}. The tenant has been sent a neutral notice with ways to pay, say they've paid or dispute it. Open RentWatch to follow it up.`, dedupe: `shortfall:${t.id}:${T0()}` });
    // The tenant is told at once, in neutral words, unless contact is restricted.
    const ctx = { outbox, audit: (text, vis = 'internal') => repo.audit({ orgId: t.orgId, tid: t.id, actor: 'RentWatch', text, vis, rev: t.rev }) };
    // The email adds a link that opens the payment form in the app (after sign-in if needed).
    const n = NOTICE.shortfall(t);
    C.noticeTenant(t, ctx, 'shortfall', n, `shortfall:${t.id}:${T0()}`, appUrl ? { emailBody: `${n.body}\n\nPay now in RentWatch: ${appUrl}/app#pay` } : {});
    insurance.onShortfall(t);
  };

  /* ---------- views ---------- */
  function inviteStatus(t) {
    if (t.tenantUser) return { state: 'joined' };
    const r = db.get('SELECT * FROM invites WHERE tenancy_id = ? AND used_at IS NULL AND cancelled_at IS NULL ORDER BY created_at DESC LIMIT 1', t.id);
    if (!r) return { state: 'none' };
    return { state: r.expires_at > now() ? 'invited' : 'expired', expires: r.expires_at, channel: r.channel };
  }
  // The landlord only sees the tenant's Universal Credit while the tenant gives them access.
  const ucForOwner = t => ucAccess(t) === 'shared' ? { ...t.uc, access: 'shared' } : { access: ucAccess(t) };
  // Full journey: from "Approve and sign", before or at move-in (the start date), until a check-in report is there.
  const inventoryDue = (t, docs) => !!(t.inventoryPrompt && !docs.some(d => d.kind === 'checkin' && d.status === 'current') && !(t.inventories || []).some(i => i.type === 'checkin' && i.status === 'completed'));
  const ownerView = t => { const docs = documents.list(t.id); return { ...t, seat: t.status === 'draft' ? billing.seatView(t.orgId, t.id) : null, uc: ucForOwner(t), audit: repo.auditFor(t.id), inviteStatus: inviteStatus(t), payments: payments.forTenancy(t.id), wallet: wallet.forTenancy(t.id), receipts: receipts.forTenancy(t.id), documents: docs, inventoryDue: inventoryDue(t, docs), deletable: tenancyDelete.preview(t) }; };
  // The tenant's Audit log: who opened their details, documents and statement, merged with the verification access log.
  const viewsFor = t => viewLog.forTenant(t.id, verification?.viewsOf(t.id) || []);
  // Tenants never receive internal notes, contact restrictions, why contact is paused, legal drafts or the internal audit.
  const tenantView = t => ({
    id: t.id, address: t.address, unit: t.unit, postcode: t.postcode, status: t.status, start: t.start, rent: t.rent, dueDay: t.dueDay, firstDue: t.firstDue,
    shortMonth: t.shortMonth, ref: t.ref, deposit: t.deposit, orgName: t.orgName,
    // Deposit protection as the landlord recorded it (Founder, 30 Dec 2026: tenants see whether it is protected). Only the
    // scheme reference and when the prescribed information was given; never who checked it or private notes.
    depositProtection: t.deposit > 0 ? { recorded: !!t.evidence?.deposit?.ref, ref: t.evidence?.deposit?.ref || '', infoGiven: t.evidence?.deposit?.delivered || '' } : null,
    // The tenant's own contact details, as their landlord holds them (Settings, and "What your landlord can see").
    tenant: { name: t.tenant.name, email: t.tenant.email || '', phone: t.tenant.phone || '', channel: t.tenant.channel, format: t.tenant.format },
    // After verification: what the tenant already saw while it was in progress (who opened their documents, the
    // summary their landlord sees, the deposit protection), so it stays in their rent account.
    verified: verification && t.verify?.required ? verification.tenantRecord(t) : null,
    views: viewsFor(t),
    entries: t.entries.map(e => ({ id: e.id, type: e.type, p: e.p, d: e.d, rev: e.rev })),
    plans: t.plans.map(p => ({ id: p.id, v: p.v, by: p.by, extra: p.extra, first: p.first, review: p.review, status: p.status, acceptedAt: p.acceptedAt, baseline: p.baseline })),
    uc: { has: ucAccess(t) !== 'none', shared: ucAccess(t) === 'shared', requests: ucAccess(t) === 'shared' ? (t.uc.requests || []).map(r => ({ id: r.id, type: r.type, submitted: r.submitted, ref: r.ref, decision: r.decision, decided: r.decided, expected: r.expected, further: r.further })) : [] },
    contactPaused: !!t.pause, pause: null, pauses: [], queries: [], rec: { state: t.rec.state, msgs: [] },
    ret: t.ret, ending: t.ending ? { route: t.ending.route, notice: t.ending.notice, end: t.ending.end, status: t.ending.status, ground: t.ending.ground } : null, depositReturn: t.depositReturn ? { ...t.depositReturn, history: [] } : null, audit: repo.auditFor(t.id, { sharedOnly: true }),
    payments: payments.forTenancy(t.id), pay: settings.payConfig(t.orgId), documents: documents.list(t.id, { tenant: true }),
    notices: (t.notices || []).slice(-30), receipts: receipts.forTenancy(t.id),
    inventories: (t.inventories || []).filter(i => i.status !== 'cancelled').map(({ notes, history, by, completedBy, clerk, order, ...i }) => ({ ...i, clerk: clerk ? { name: clerk.name, company: clerk.company } : null })),
    // Repairs: what, when and who, and what was done. Never the costs, quotes or the landlord's private notes.
    repairs: (t.repairs || []).filter(r => r.status !== 'cancelled' && !(r.order?.status === 'awaiting_payment' && r.status === 'booked' && !r.reported)).map(r => (r.order?.status === 'awaiting_payment' && r.status === 'booked' ? { ...r, status: 'reported', date: null, window: null, trade: null } : r)).map(r => ({
      id: r.id, cat: r.cat, urgency: r.urgency, problem: r.problem, status: r.status, visit: repairVisit(r), access: r.access,
      trade: r.trade ? { name: r.trade.name, company: r.trade.company } : null, attendance: r.attendance, completed: r.completed || null,
      work: r.status === 'completed' ? r.visits.at(-1)?.work : null, booked: r.booked || null,
      reported: r.reported ? { t: r.reported.t, times: r.reported.times } : null, reply: r.reply ? { text: r.reply.text, t: r.reply.t } : null })),
  });

  // A tenant waiting for verification: where they are renting and the stage, nothing of the rent account.
  // The Dashboard's "Your tenancy" needs the rent, due day, start and deposit amount (Founder, 30 Dec 2026); still no
  // ledger, documents or anything else of the rent account.
  const lockedView = t => ({ id: t.id, address: t.address, postcode: t.postcode, orgName: t.orgName, rent: t.rent, start: t.start, status: t.status, locked: true,
    dueDay: t.dueDay, firstDue: t.firstDue, deposit: t.deposit || 0, views: viewsFor(t),
    // The tenant's own contact details, which they can change at any stage (Settings, Personal details).
    tenant: { name: t.tenant.name, phone: t.tenant.phone || '', channel: t.tenant.channel || 'email', format: t.tenant.format || 'standard' }, verify: t.verify ? { stage: t.verify.stage, label: (VERIFY_STAGES[t.verify.stage] || [])[0] || '' } : null });

  /* ---------- access ---------- */
  // Authorisation comes from the server-side membership, never from a role the browser selects.
  function access(user, id, roles = ['owner']) {
    const r = db.get('SELECT org_id FROM tenancies WHERE id = ?', id);
    if (!r || !roles.includes(user.role)) throw notFound();
    if (user.role === 'owner' && r.org_id !== user.org_id) throw notFound();
    if (user.role === 'tenant' && user.tenancy_id !== id) throw notFound();
  }
  function ctxFor(user, t, extra = {}) {
    return {
      db, repo, outbox, receipts, user, plan: t?.orgId ? billing.get(t.orgId) : null, actor: user.role === 'tenant' ? (t?.tenant?.name || user.name) : user.name, side: user.role,
      audit: (text, vis = 'internal') => repo.audit({ orgId: t.orgId, tid: t.id, actor: user.role === 'tenant' ? t.tenant.name : user.name, text, vis, rev: t.rev }),
      appUrl, verificationOn: !!verification, identityOn: !!verification?.identityOn,
      seatGate: x => billing.requireSeat(x.orgId, x.id),
      ...extra,
    };
  }
  const tcmd = (fn, roles = ['owner']) => ({ user, params, body, idem }) => {
    access(user, params.id, roles);
    const result = repo.mutate(params.id, t => fn(t, body, ctxFor(user, t, { idempotencyKey: idem })));
    return { ok: true, result: result ?? null };
  };
  const ownerOnly = user => { if (user.role !== 'owner') throw notFound(); };
  // Listing homes and booking inventories and repairs come with Premium.
  const premiumOnly = (user, what) => {
    if (user.role === 'owner' && !isPremium(billing.get(user.org_id))) throw new HttpError(402, `${what} is part of Premium. Choose Premium in Settings, Subscription to use it.`);
  };

  /* ---------- routes ---------- */
  const routes = [];
  const route = (method, path, handler, opts = {}) => {
    const keys = [];
    const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    routes.push({ method, re, keys, handler, auth: opts.auth !== false, idempotent: !!opts.idempotent, async: !!opts.async, bodyLimit: opts.bodyLimit });
  };

  // Session
  route('GET', '/api/state', ({ user }) => {
    if (user.role === 'tenant') {
      repo.syncAll(user.org_id);
      const t = repo.load(user.tenancy_id);
      // While verification is in progress the tenant sees only their verification steps and status.
      if (t && verifyLocked(t)) return { serverNow: now(), user: publicUser(user), tenancy: lockedView(t), verification: verification ? verification.tenantState(t, user) : null };
      if (t && setupWaiting(t)) return { serverNow: now(), user: publicUser(user), tenancy: { ...lockedView(t), verify: null, setupWaiting: true } };
      return { serverNow: now(), user: publicUser(user), tenancy: t ? tenantView(t) : null, market: market.market(user), enquiries: market.enquiriesOf(user), ...(lettings ? { lettings: true, lettingsMode: lettings.mode } : {}) };
    }
    repo.syncAll(user.org_id);
    const org = db.get('SELECT * FROM orgs WHERE id = ?', user.org_id);
    const ids = db.all('SELECT id FROM tenancies WHERE org_id = ? ORDER BY created_at', user.org_id).map(r => r.id);
    return {
      serverNow: now(), demo, stripe: stripe.enabled, user: publicUser(user), ...(lettings ? { lettings: true, lettingsMode: lettings.mode } : {}), ...(verification ? { verification: true, ...(verification.identityOn ? { verifyIdentity: 'stripe' } : {}) } : {}),
      org: { id: org.id, name: org.name, billing: billing.get(org.id), blocked: billing.blocked(org.id), limit: tenancyLimit(billing.get(org.id)) },
      tenancies: ids.map(id => ownerView(repo.load(id))),
      properties: properties.list(user.org_id),
      settings: settings.getView(user.org_id),
      listings: market.forOwner(user),
    };
  });
  route('GET', '/api/session', ({ user }) => ({ user: user ? publicUser(user) : null, demo, google: google.enabled, ...(lettings ? { lettings: true, lettingsMode: lettings.mode } : {}), ...(verification ? { verification: true } : {}) }), { auth: false });
  // Live adverts for the public website: no sign-in needed. Enquiring needs a tenant account.
  route('GET', '/api/public/homes', () => ({ homes: market.publicHomes() }), { auth: false });
  // Viewings: free slots for a live advert, and booking one (from the website, or the tenant app when signed in).
  route('GET', '/api/public/homes/:id/slots', ({ params }) => ({ slots: market.freeSlots(params.id) }), { auth: false });
  route('POST', '/api/public/homes/:id/bookings', ({ user, params, body }) => ({ ok: true, booking: market.bookViewing(params.id, body, user) }), { auth: false, bodyLimit: 8 * 1024 });
  route('POST', '/api/public/homes/:id/enquiries', ({ params, body }) => market.enquireGuest(params.id, body), { auth: false, bodyLimit: 8 * 1024 });
  // The tenant's Marketplace (Founder, 30 Dec 2026): their own landlord's live adverts, their viewings on them, and
  // booking a viewing with their account's details. Anyone else, and any other landlord's or non-live advert: 404.
  route('GET', '/api/tenant/market', ({ user }) => market.tenantMarket(user));
  route('GET', '/api/tenant/market/:id/slots', ({ user, params }) => ({ slots: market.tenantSlots(user, params.id) }));
  route('POST', '/api/tenant/market/:id/viewings', ({ user, params, body }) => ({ ok: true, booking: market.tenantBook(user, params.id, body) }), { bodyLimit: 4096 });
  route('POST', '/api/tenant/viewings/:id/cancel', ({ user, params, body }) => ({ ok: true, ...market.tenantCancel(user, params.id, body) }), { bodyLimit: 2048 });
  // Email alerts for new homes: create (sends a confirmation email), confirm, and stop.
  route('POST', '/api/public/alerts', ({ body }) => alerts.create(body), { auth: false, bodyLimit: 4 * 1024 });
  route('POST', '/api/public/alerts/confirm', ({ body }) => alerts.confirm(body.token), { auth: false, bodyLimit: 1024 });
  route('POST', '/api/public/alerts/stop', ({ body }) => alerts.stop(body.token), { auth: false, bodyLimit: 1024 });
  // Inventory companies applying to join the clerk panel, from the website. One open application per email; a repeat
  // gets the same answer, so whether an email has applied is not revealed.
  route('POST', '/api/public/partners', ({ body }) => {
    const r = checkPartner(body);
    if (r.error) throw bad(r.error);
    const { company, contact, email, phone, ...doc } = r.value;
    if (!db.get(`SELECT id FROM partner_applications WHERE email = ? AND status IN ('new','reviewing')`, email))
      db.run(`INSERT INTO partner_applications (id, company, contact, email, phone, doc, status, created_at) VALUES (?,?,?,?,?,?, 'new', ?)`, uid(), company, contact, email, phone, JSON.stringify(doc), now());
    return { ok: true };
  }, { auth: false, bodyLimit: 8 * 1024 });

  // Accounts
  route('POST', '/api/auth/signup', async ({ body }) => {
    const name = String(body.name || '').trim().slice(0, 120), email = String(body.email || '').trim().toLowerCase().slice(0, 200), pw = String(body.password || '');
    if (!name) throw bad('Enter your name.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Enter a valid email.');
    if (pw.length < 10) throw bad('Use at least 10 characters.');
    checkConfirm(body, pw);
    if (!body.terms || !body.privacy) throw bad('Accept the terms and privacy information.');
    // The same response is given whether or not the email exists, so membership is not revealed.
    if (db.get('SELECT id FROM users WHERE email = ?', email)) return { ok: true, email };
    const hash = await hashPassword(pw);
    const r = db.tx(() => {
      const orgId = uid(), userId = uid();
      db.run('INSERT INTO orgs (id, name, owner_id, created_at) VALUES (?,?,?,?)', orgId, String(body.org || '').trim().slice(0, 120) || name, userId, now());
      db.run(`INSERT INTO users (id, org_id, role, name, email, pw_hash, verified, terms_version, privacy_ack_at, created_at) VALUES (?,?, 'owner', ?,?,?,0,?,?,?)`, userId, orgId, name, email, hash, TERMS_VERSION, now(), now());
      billing.ensure(orgId);
      const token = auth.issueToken('verify', userId, 864e5);
      outbox.enqueue({ orgId, kind: 'verify', channel: 'email', recipient: email, subject: 'Verify your RentWatch email', body: `Confirm your email address to finish setting up RentWatch:\n${appLink('verify=' + token)}\n\nThe link works once and expires in 24 hours. If you didn't sign up, ignore this email.`, dedupe: 'verify:' + sha256(token) });
      return token;
    });
    await sendNow();
    return { ok: true, email, emailOff: outbox.mailer.mode === 'off', demo: demo ? { verifyToken: r } : undefined };
  }, { auth: false });
  route('POST', '/api/auth/verify', ({ body }) => {
    const userId = auth.consumeToken('verify', String(body.token || ''));
    if (!userId) throw bad('This link has expired or has already been used.');
    db.run('UPDATE users SET verified = 1 WHERE id = ?', userId);
    return { ok: true };
  }, { auth: false });
  route('POST', '/api/auth/resend-verification', async ({ user }) => {
    ownerOnly(user);
    if (user.verified) return { ok: true };
    const token = auth.issueToken('verify', user.id, 864e5);
    outbox.enqueue({ orgId: user.org_id, kind: 'verify', channel: 'email', recipient: user.email, subject: 'Verify your RentWatch email', body: `Your new verification link:\n${appLink('verify=' + token)}\n\nEarlier links no longer work. This one expires in 24 hours.`, dedupe: 'verify:' + sha256(token) });
    await sendNow();
    return { ok: true, demo: demo ? { verifyToken: token } : undefined };
  });
  route('POST', '/api/auth/signin', async ({ body, res }) => {
    const email = String(body.email || '').trim().toLowerCase();
    auth.checkRate('signin:' + email);
    const u = db.get('SELECT * FROM users WHERE email = ? AND revoked_at IS NULL', email);
    const ok = await verifyPassword(String(body.password || ''), u?.pw_hash);
    if (!u || !ok) { auth.recordFail('signin:' + email); throw new HttpError(401, 'Email or password is incorrect.'); }
    auth.clearFails('signin:' + email);
    return afterFirstStep(u, res);
  }, { auth: false });
  // After the password (or Google): tenants are signed in; landlords go on to the second step.
  async function afterFirstStep(u, res) {
    if (u.role === 'tenant') { setCookie(res, auth.createSession(u.id)); return { ok: true }; }
    // Landlords confirm with an authenticator app. The first sign-in sets it up (scan the QR code, enter a code).
    // The demo keeps the emailed code, which it shows on screen.
    if (u.totp_secret || !demo) {
      const pending = auth.issuePending(u.id);
      if (u.totp_secret) return { ok: true, mfa: true, method: 'totp', pending };
      const secret = totp.newSecret();
      db.run('UPDATE users SET totp_pending = ? WHERE id = ?', sealer.seal(secret), u.id);
      return { ok: true, mfa: true, method: 'enrol', pending, enrol: await totp.enrolment(secret, u.email) };
    }
    const { pending, code } = auth.issueMfa(u.id);
    outbox.enqueue({ orgId: u.org_id, kind: 'mfa', channel: 'email', recipient: u.email, subject: 'Your RentWatch sign-in code', body: `Your RentWatch sign-in code is ${code}.\n\nIt expires in 5 minutes. If you didn't try to sign in, change your password.`, dedupe: 'mfa:' + pending });
    await sendNow();
    return { ok: true, mfa: true, pending, demo: demo ? { code } : undefined };
  }

  // Sign in using Google (src/server/google.js). Sign-in only; the landlord's authenticator step still follows.
  // The browser carries the login in an HttpOnly cookie (SameSite=Lax, so it comes back on Google's redirect); the
  // redirect targets are fixed paths on this host, never taken from the request.
  const googleCookie = (res, bid) => addCookie(res, `rw_g=${bid || ''}; HttpOnly; SameSite=Lax; Path=/api/auth/google; Max-Age=${bid ? 600 : 0}${secureCookies ? '; Secure' : ''}`);
  const googleRedirectUri = req => `${appUrl || `${secureCookies ? 'https' : 'http'}://${String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim()}`}/api/auth/google/callback`;
  const googleBack = code => ({ __redirect: '/app#google-error=' + (GOOGLE_ERRORS.includes(code) ? code : 'failed') });
  // Sign-up from the landlord set-up page (/start, phase 1): ?intent=signup&bind=… Results go back to that page, never
  // to the app, and a sign-up login never signs anyone in (src/server/google.js).
  const signupBack = (code, handle) => ({ __redirect: `${siteUrl}/start#` + (handle ? 'google=' + handle : 'google-error=' + (GOOGLE_ERRORS.includes(code) ? code : 'failed')) });
  route('GET', '/api/auth/google/start', ({ req, res, ip, url }) => {
    const signup = url.searchParams.get('intent') === 'signup';
    if (!google.enabled) { if (signup) return signupBack('off'); throw notFound(); }
    try { auth.checkRate('google:' + ip); } catch { return signup ? signupBack('limited') : googleBack('limited'); }
    let begun;
    try { begun = google.begin(googleRedirectUri(req), signup ? { intent: 'signup', bind: url.searchParams.get('bind') } : {}); }
    catch (e) { if (!e.googleCode) throw e; return signup ? signupBack(e.googleCode) : googleBack(e.googleCode); }
    googleCookie(res, begun.bid);
    return { __redirect: begun.url };
  }, { auth: false });
  route('GET', '/api/auth/google/callback', async ({ req, res, url, ip }) => {
    if (!google.enabled) throw notFound();
    const bid = cookies(req).rw_g, intent = google.intentFor(bid);
    try {
      auth.checkRate('google:' + ip);
      const r = await google.callback({ bid, query: Object.fromEntries(url.searchParams) });
      auth.clearFails('google:' + ip);
      if (r.signup) { googleCookie(res, null); ops.audit('google', 'user.google_signup_verified', null, 'email verified by Google; account not created until set-up is completed'); return signupBack(null, r.handle); }
      const u = r.user;
      ops.audit(u.id, 'user.google_signin', u.id, u.role === 'tenant' ? 'tenant' : 'landlord, authenticator step next');
      return { __redirect: '/app#google=' + r.handle };
    } catch (e) {
      googleCookie(res, null);
      const back = intent === 'signup' ? signupBack : googleBack;
      if (e instanceof HttpError) return back('limited');
      if (!e.googleCode) log('error', e);
      if (e.googleCode !== 'cancelled') auth.recordFail('google:' + ip);
      ops.audit('google', intent === 'signup' ? 'user.google_signup_failed' : 'user.google_failed', null, e.detail || 'error');
      return back(e.googleCode || 'failed');
    }
  }, { auth: false });
  route('POST', '/api/auth/google/finish', async ({ req, res, body }) => {
    if (!google.enabled) throw notFound();
    const u = google.finish({ bid: cookies(req).rw_g, handle: body.handle });
    if (!u) throw bad('This Google sign-in has expired. Sign in again.');
    const out = await afterFirstStep(u, res);
    googleCookie(res, null);
    return out;
  }, { auth: false, bodyLimit: 1024 });
  route('GET', '/api/auth/google/sandbox', ({ req, url }) => {
    if (!google.sandboxPage) throw notFound();
    const html = google.sandboxPage(Object.fromEntries(url.searchParams), googleRedirectUri(req));
    if (!html) throw bad('The sandbox refused this request.');
    return { raw: html, type: 'text/html; charset=utf-8' };
  }, { auth: false });
  route('POST', '/api/auth/mfa', ({ body, res }) => {
    const pending = String(body.pending || '');
    const u = db.get('SELECT id, totp_secret, totp_pending, totp_step FROM users WHERE id = ?', auth.pendingUser(pending));
    let userId;
    if (u.totp_secret || u.totp_pending) {
      const secret = sealer.open(u.totp_secret || u.totp_pending);
      const step = totp.check(secret, body.code, { lastStep: u.totp_step ?? -1, now: now() });
      userId = auth.finishPending(pending, step !== null);
      if (u.totp_secret) db.run('UPDATE users SET totp_step = ? WHERE id = ?', step, u.id);
      else db.run('UPDATE users SET totp_secret = totp_pending, totp_pending = NULL, totp_step = ? WHERE id = ?', step, u.id);
    } else userId = auth.consumeMfa(pending, body.code);
    setCookie(res, auth.createSession(userId));
    return { ok: true };
  }, { auth: false });
  route('POST', '/api/auth/recover', async ({ body }) => {
    const email = String(body.email || '').trim().toLowerCase();
    const u = db.get('SELECT * FROM users WHERE email = ?', email);
    let token;
    if (u) {
      token = auth.issueToken('reset', u.id, 36e5);
      outbox.enqueue({ orgId: u.org_id, kind: 'reset', channel: 'email', recipient: email, subject: 'Reset your RentWatch password', body: `Reset your password with this link:\n${appLink('reset=' + token)}\n\nIt works once and expires in 1 hour. If you didn't ask for this, ignore this email; your password stays the same.`, dedupe: 'reset:' + sha256(token) });
    }
    await sendNow();
    return { ok: true, demo: demo && token ? { resetToken: token } : undefined };
  }, { auth: false });
  route('POST', '/api/auth/reset', async ({ body }) => {
    const pw = String(body.password || '');
    if (pw.length < 10) throw bad('Use at least 10 characters.');
    checkConfirm(body, pw);
    const hash = await hashPassword(pw);
    const userId = auth.consumeToken('reset', String(body.token || ''));
    if (!userId) throw bad('This link has expired or has already been used.');
    db.run('UPDATE users SET pw_hash = ? WHERE id = ?', hash, userId);
    auth.endAllSessions(userId);
    return { ok: true };
  }, { auth: false });
  route('POST', '/api/auth/signout', ({ req, res }) => { auth.endSession(cookies(req).rw_session); clearCookie(res); return { ok: true }; }, { auth: false });
  route('POST', '/api/auth/signout-all', ({ user, res }) => { auth.endAllSessions(user.id); clearCookie(res); return { ok: true }; });

  // Tenant invitations
  function findInvite(code, postcode) {
    const r = db.get('SELECT * FROM invites WHERE hash = ?', sha256('invite:' + normCode(code)));
    if (!r || r.used_at || r.cancelled_at) throw bad("This invitation isn't valid. Ask your landlord to send a new one.");
    if (r.expires_at < now()) throw bad('This invitation has expired. Ask your landlord to reissue it.');
    const t = repo.load(r.tenancy_id);
    if (!t || normPC(postcode) !== normPC(t.postcode)) throw bad("Those details don't match. Check the code and postcode.");
    return { r, t };
  }
  route('POST', '/api/invites/check', ({ body, ip }) => {
    auth.checkRate('invite:' + ip);
    try {
      const { t } = findInvite(body.code, body.postcode);
      const verifying = !!(verification && t.verify?.required && t.verify.stage === 'awaiting_tenant');
      // The full journey (landlord set-up tenancies): personal details first, with the invitation's email read-only.
      return { ok: true, invite: { name: t.tenant.name, address: t.address, postcode: t.postcode, rent: t.rent, landlord: t.orgName, email: t.tenant.email, verification: verifying, ...(verifying && t.verify.flow === 'full' ? { journey: 'full', start: t.start } : {}) } };
    } catch (e) { auth.recordFail('invite:' + ip); throw e; }
  }, { auth: false });
  route('POST', '/api/invites/accept', async ({ body, req, res, ip }) => {
    auth.checkRate('invite:' + ip);
    const pw = String(body.password || '');
    // Full journey (landlord set-up tenancies, verification running here): phase 1 is the tenant's personal details,
    // with the email taken from the invitation (read-only). Otherwise exactly as before.
    const pre = findInvite(body.code, body.postcode).t;
    const full = !!(verification && pre.verify?.required && pre.verify.stage === 'awaiting_tenant' && pre.verify.flow === 'full');
    let email = String(body.email || '').trim().toLowerCase(), details = null;
    if (full) {
      const invited = String(pre.tenant.email || '').trim().toLowerCase();
      if (!invited) throw bad('This invitation has no email address. Ask your landlord to add yours and send a new invitation.');
      if (email && email !== invited) throw bad('Your email comes from your invitation and can\u2019t be changed here. Ask your landlord if it is wrong.');
      email = invited;
      try {
        const l = cleanLandlord({ firstName: body.firstName, lastName: body.lastName, email, phone: body.phone, password: pw, confirm: body.confirm, adult: body.terms, terms: body.terms, privacy: body.terms });
        details = { firstName: l.firstName, lastName: l.lastName, phone: l.phone };
      } catch (e) { throw bad(e.message.replace('Confirm you are 18 or over, accept the terms and read the privacy notice to continue.', 'Tick to confirm you are 18 or over, you accept the terms and you have read the privacy notice.')); }
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Enter a valid email.');
    if (pw.length < 10) throw bad('Use at least 10 characters.');
    checkConfirm(body, pw);
    if (!body.terms) throw bad('Accept the tenant terms.');
    const hash = await hashPassword(pw);
    const userId = db.tx(() => {
      const { r, t } = findInvite(body.code, body.postcode);
      if (db.get('SELECT id FROM users WHERE email = ?', email)) throw bad(full ? 'There is already a RentWatch account with your email. Sign in, or ask your landlord for help.' : 'Use a different email, or sign in to link this tenancy.');
      const id = uid(), name = details ? `${details.firstName} ${details.lastName}` : t.tenant.name;
      db.run(`INSERT INTO users (id, org_id, role, name, email, pw_hash, verified, tenancy_id, terms_version, created_at) VALUES (?,?, 'tenant', ?,?,?,1,?,?,?)`, id, t.orgId, name, email, hash, t.id, TERMS_VERSION, now());
      if (details) db.run('UPDATE users SET phone = ?, privacy_ack_at = ? WHERE id = ?', details.phone || null, now(), id);
      db.run('UPDATE invites SET used_at = ? WHERE hash = ?', now(), r.hash);
      repo.mutate(t.id, tt => {
        tt.tenantUser = id; repo.audit({ orgId: tt.orgId, tid: tt.id, actor: tt.tenant.name, text: 'Tenant accepted the invitation and created an account.', vis: 'shared' });
        // The landlord hears by email, not by a banner in the app (Founder, 29 Dec 2026).
        notifyOwner(db, outbox, tt.orgId, 'invitations', { tid: tt.id, subject: `${name} has accepted your invitation`, body: `${name} accepted your invitation for ${tt.unit ? tt.unit + ', ' : ''}${tt.address} and created their RentWatch account.${tt.verify?.required ? ' They can now complete their checks; we\u2019ll email you when their report is ready.' : ''}`, dedupe: 'invite-accepted:' + tt.id + ':' + id });
        // The landlord asked for verification: the tenant goes straight on to it, starting at Personal information.
        if (verification && tt.verify?.required && tt.verify.stage === 'awaiting_tenant') {
          tt.verify.stage = 'in_progress'; tt.verify.joinedAt = now();
          if (details && tt.verify.flow === 'full') verification.onJoined(tt, details);
          repo.audit({ orgId: tt.orgId, tid: tt.id, actor: tt.tenant.name, text: 'Tenant started verification.' });
        }
      });
      return id;
    });
    // Opened in a browser signed in as someone else (e.g. the landlord testing the link): end that session too.
    auth.endSession(cookies(req).rw_session);
    setCookie(res, auth.createSession(userId));
    return { ok: true };
  }, { auth: false });
  route('POST', '/api/invites/reject', ({ body, ip }) => {
    auth.checkRate('invite:' + ip);
    const { r, t } = findInvite(body.code, body.postcode);
    db.run('UPDATE invites SET cancelled_at = ? WHERE hash = ?', now(), r.hash);
    repo.audit({ orgId: t.orgId, tid: t.id, actor: 'Invite recipient', text: 'Invitation rejected by the recipient as the wrong person. Invitation cancelled. Check the contact details and reissue.' });
    return { ok: true };
  }, { auth: false });

  // Tenancies (owner)
  route('POST', '/api/tenancies', ({ user, body }) => {
    ownerOnly(user);
    if (billing.blocked(user.org_id)) throw new HttpError(402, 'Your subscription is inactive. New tenancies are paused.');
    const active = db.get(`SELECT COUNT(*) AS n FROM tenancies WHERE org_id = ? AND status = 'active'`, user.org_id).n;
    const lim = tenancyLimit(billing.get(user.org_id));
    if (lim && active >= lim) throw bad(`The free trial covers up to ${lim} active tenancies. Choose Basic or Premium in Settings to add more.`);
    const t = db.tx(() => {
      const pid = String(body?.propertyId || '');
      if (!pid || !properties.get(user.org_id, pid)) throw bad('Add the property first, then add the tenant to it.');
      const created = repo.create(C.newTenancyDoc({ orgId: user.org_id, actorName: user.name, propertyId: pid }));
      repo.audit({ orgId: user.org_id, tid: created.id, actor: user.name, text: 'Setup started.' });
      return created;
    });
    return { ok: true, id: t.id };
  });
  route('GET', '/api/tenancies/:id', ({ user, params }) => {
    access(user, params.id, ['owner', 'tenant']);
    const t = repo.load(params.id);
    return user.role === 'owner' ? ownerView(t) : tenantView(t);
  });
  // The landlord's tenancy page tells the server once when it opens (the portfolio and dashboard never do). The same
  // person within 30 minutes counts once. Owner organisation only; nothing for anyone else.
  route('POST', '/api/tenancies/:id/viewed', ({ user, params }) => {
    ownerOnly(user);
    access(user, params.id);
    return { ok: true, recorded: viewLog.landlord(user, params.id, 'Opened your tenancy details') };
  }, { bodyLimit: 1024 });
  // Delete a tenancy that isn't active and has no payment record (owner only; the expected revision guards against a
  // race; the landlord's reason is required). Checked again here, whatever the browser shows. Stripe is asked to redact
  // any identity session once the deletion is committed.
  route('DELETE', '/api/tenancies/:id', async ({ user, params, body }) => {
    ownerOnly(user);
    access(user, params.id);
    const out = db.tx(() => tenancyDelete.remove(user, params.id, body || {}));
    if (out.pendingRedaction.length && verification) await verification.redactDeleted(out.pendingRedaction).catch(e => log('error', e));
    await billing.releaseSeat(user.org_id, params.id).catch(e => log('error', e));
    await billing.syncQuantity(user.org_id).catch(e => log('error', e));
    await sendNow();
    return { ok: true, ...out.result };
  }, { idempotent: true, async: true, bodyLimit: 4096 });
  // The landlord's Activity log (Settings): their organisation's activity entries, newest first.
  route('GET', '/api/dashboard', ({ user }) => { ownerOnly(user); return dashboard.get(user); });
  route('GET', '/api/activity', ({ user, url }) => { ownerOnly(user); return tenancyDelete.activity(user, { offset: url.searchParams.get('offset'), limit: url.searchParams.get('limit') }); });
  route('GET', '/api/tenancies/:id/statement.csv', ({ user, params, res }) => {
    access(user, params.id, ['owner', 'tenant']);
    const t = repo.load(params.id);
    const LBL = { charge: 'Rent due', receipt: 'Payment received', reversal: 'Correction', opening: 'Opening balance' };
    const q = s => '"' + String(s).replace(/"/g, '""') + '"';
    const lines = [['Date', 'Item', 'Amount', 'Balance'].join(',')].concat(ledgerRows(t).reverse().map(e => [e.d, LBL[e.type], (e.p / 100).toFixed(2), (e.run / 100).toFixed(2)].map(q).join(',')));
    res.setHeader('Content-Disposition', `attachment; filename="rent-statement-${t.id}.csv"`);
    viewLog.landlord(user, t.id, 'Downloaded your rent statement');
    return { raw: lines.join('\n') + '\n', type: 'text/csv; charset=utf-8' };
  });
  // Set-up; its last step starts the tenancy. Charge on activation (Founder, 31 Dec 2026): on Basic or Premium the
  // tenancy needs a paid seat first. The landlord confirms the prorated charge (data.pay, after GET .../activation);
  // the seat is bought outside the tenancy's transaction, then the tenancy starts. If the bank asks the landlord to
  // confirm (SCA), the tenancy waits as "Awaiting payment" and starts from Stripe's invoice.paid.
  const willActivate = t => !!t && t.status === 'draft' && (t.setupStep || 0) >= 6 && !t.lettings && !(verification && t.verify?.required) && !!(t.rent && t.firstDue && t.address);
  route('PUT', '/api/tenancies/:id/setup', async ({ user, params, body, idem }) => {
    access(user, params.id);
    const d = body?.data || {};
    let charged = null;
    if (Number(body?.step) === 6 && d.confirm && willActivate(repo.load(params.id))) {
      const seat = await billing.buySeat(user.org_id, params.id, { pay: d.pay === true, by: user.id, prorationDate: d.prorationDate, sim: demo && !billing.live ? d.simulate : undefined });
      if (seat.awaiting) return { ok: true, result: { awaiting: true, url: seat.url, amount: seat.amount } };
      charged = seat.charged || null;
    }
    const result = repo.mutate(params.id, t => C.setupStep(t, body, ctxFor(user, t, { idempotencyKey: idem })));
    if (result?.activated) { billing.seatUsed(user.org_id, params.id); if (charged) { seatReceipt(user.org_id, params.id, charged); await sendNow(); } }
    return { ok: true, result: result ? { ...result, ...(charged ? { charged } : {}) } : null };
  });
  // What confirming this tenancy costs today (Stripe's upcoming-invoice preview), or that it costs nothing more.
  route('GET', '/api/tenancies/:id/activation', async ({ user, params }) => {
    access(user, params.id);
    if (!willActivate(repo.load(params.id))) return { charge: false };
    return billing.seatQuote(user.org_id, params.id);
  });
  // Demo only: the bank confirmation the landlord would complete on Stripe's payment page.
  route('POST', '/api/tenancies/:id/activation/demo-paid', async ({ user, params }) => {
    if (!demo || billing.live) throw notFound();
    access(user, params.id);
    billing.simulateSeatPaid(user.org_id, params.id);
    await sendNow();
    return { ok: true, status: repo.load(params.id).status };
  });
  route('POST', '/api/tenancies/:id/invites', ({ user, params }) => {
    access(user, params.id);
    if (billing.blocked(user.org_id)) throw new HttpError(402, 'Your subscription is inactive. New invitations are paused.');
    const r = repo.mutate(params.id, t => C.issueInvite(t, ctxFor(user, t)));
    return { ok: true, expires: r.expires, demo: demo ? { code: r.code } : undefined };
  });
  // No manual receipts or bank reconciliation: rent is paid in RentWatch and confirmed by the payment provider.
  route('POST', '/api/tenancies/:id/entries/:eid/reverse', ({ user, params, body }) => tcmd(C.reverseEntry)({ user, params, body: { ...body, entryId: params.eid } }));
  route('POST', '/api/tenancies/:id/pause', tcmd(C.pauseContact));
  route('POST', '/api/tenancies/:id/resume', tcmd(C.resumeContact));
  route('POST', '/api/tenancies/:id/shortfall/confirm', tcmd(C.confirmShortfall));
  route('POST', '/api/tenancies/:id/messages', tcmd(C.queueMessage));
  route('POST', '/api/tenancies/:id/messages/allow-repeat', tcmd(C.allowRepeat));
  route('POST', '/api/tenancies/:id/messages/status', tcmd(C.messageStatus));
  route('POST', '/api/tenancies/:id/plans', tcmd(C.proposePlan, ['owner', 'tenant']));
  route('POST', '/api/tenancies/:id/plans/:v/accept', ({ user, params, body }) => tcmd(C.acceptPlan, ['owner', 'tenant'])({ user, params, body: { ...body, version: params.v } }));
  route('POST', '/api/tenancies/:id/plans/:v/withdraw', ({ user, params, body }) => tcmd(C.withdrawPlan, ['owner', 'tenant'])({ user, params, body: { ...body, version: params.v } }));
  route('POST', '/api/tenancies/:id/plans/review', tcmd(C.reviewPlan));
  route('PUT', '/api/tenancies/:id/tenant/uc', tcmd(C.tenantSetUC, ['tenant']));
  route('POST', '/api/tenancies/:id/ending', tcmd(C.endTenancy));
  route('POST', '/api/tenancies/:id/ending/cancel', tcmd(C.cancelEnding));
  // The tenancy has ended: its seat comes off the subscription (a credit on the next invoice).
  route('POST', '/api/tenancies/:id/ending/complete', async args => { const r = tcmd(C.completeEnding)(args); await billing.syncQuantity(args.user.org_id).catch(e => log('error', e)); return r; });
  // Transfer tenancy agreement: the tenant moves to another of the landlord's homes.
  route('POST', '/api/tenancies/:id/transfer', ({ user, params, body }) => {
    access(user, params.id);
    if (billing.blocked(user.org_id)) throw new HttpError(402, 'Your subscription is inactive. New tenancies are paused.');
    return { ok: true, result: db.tx(() => C.transferTenancy(params.id, body, { db, repo, outbox, actor: user.name })) };
  });
  route('POST', '/api/tenancies/:id/tenant/notice', tcmd(C.tenantGiveNotice, ['tenant']));
  route('POST', '/api/tenancies/:id/deposit/proposal', tcmd(C.proposeDepositReturn));
  route('POST', '/api/tenancies/:id/deposit/repaid', tcmd(C.recordDepositRepaid));
  route('POST', '/api/tenancies/:id/tenant/deposit', tcmd(C.tenantRespondDeposit, ['tenant']));
  route('POST', '/api/tenancies/:id/uc/demo-dwp-payment', ({ user, params, body }) => ({ ok: true, ...payments.demoDwp(user, params.id, body.kind) }));
  route('POST', '/api/tenancies/:id/messages/trigger', tcmd(C.sendTriggerMessage));
  route('POST', '/api/tenancies/:id/uc/requests', tcmd(C.addUCRequest));
  route('PUT', '/api/tenancies/:id/uc/requests/:rid', ({ user, params, body }) => tcmd(C.decideUCRequest)({ user, params, body: { ...body, requestId: params.rid } }));
  route('PUT', '/api/tenancies/:id/evidence/:key', ({ user, params, body }) => tcmd(C.updateEvidence)({ user, params, body: { ...body, key: params.key } }));
  route('PUT', '/api/tenancies/:id/legal/reviewer', tcmd(C.setReviewer));
  route('PUT', '/api/tenancies/:id/legal/exclusion', tcmd(C.setExclusion));
  route('PUT', '/api/tenancies/:id/legal/benefit-unknown', tcmd(C.setBenefitUnknown));
  route('POST', '/api/tenancies/:id/drafts', tcmd(C.createDraft));
  route('POST', '/api/tenancies/:id/drafts/notice/:v/approve', ({ user, params, body }) => tcmd(C.approveDraft)({ user, params, body: { ...body, version: params.v } }));
  route('POST', '/api/tenancies/:id/events', tcmd(C.legalEvent));

  // Tenancies (tenant)
  // The landlord is told either way. When rent is collected through RentWatch (an active Direct Debit), the report
  // also opens a hold and a case for the rent team: nothing is credited until verified funds are matched.
  route('POST', '/api/tenancies/:id/tenant/report-payment', args => {
    const r = tcmd(C.tenantReportPayment, ['tenant'])(args);
    if (collections.collectsHere(args.params.id)) {
      const pence = Math.round(Number(args.body.amount) * 100);
      r.review = collections.reportPayment(args.user, args.params.id, { amount: pence, paidOn: args.body.date, reference: args.body.ref }) && true;
    }
    return r;
  });
  route('POST', '/api/tenancies/:id/tenant/dispute', tcmd(C.tenantDispute, ['tenant']));
  route('POST', '/api/tenancies/:id/tenant/notices/read', tcmd(C.tenantReadNotices, ['tenant']));
  // The recovery flow: the landlord's steps after a shortfall.
  route('POST', '/api/tenancies/:id/recovery/unpaid', tcmd(C.confirmUnpaid));
  route('POST', '/api/tenancies/:id/recovery/reminder', tcmd(C.sendReminder));
  route('POST', '/api/tenancies/:id/tenant/help', tcmd(C.tenantHelp, ['tenant']));
  route('PUT', '/api/tenancies/:id/tenant/contact', tcmd(C.tenantContact, ['tenant']));
  // Settings: the tenant's name, phone and how they want to be contacted. The sign-in name follows the name.
  route('PUT', '/api/tenancies/:id/tenant/details', tcmd(C.tenantDetails, ['tenant']));
  // Phone, how we contact them and the format: the tenant can change these at any stage, including while their checks
  // are in progress (the one route of the tenant's details let through the verification lock). The name stays as it is:
  // while checks are in progress it is the name being verified.
  route('PUT', '/api/account/contact', ({ user, body }) => {
    if (user.role !== 'tenant' || !user.tenancy_id) throw notFound();
    access(user, user.tenancy_id, ['tenant']);
    const result = repo.mutate(user.tenancy_id, t => C.tenantDetails(t, { name: t.tenant.name, phone: body?.phone ?? '', channel: body?.channel, format: body?.format }, ctxFor(user, t)));
    return { ok: true, result };
  }, { bodyLimit: 2048 });

  // Properties
  route('POST', '/api/properties', ({ user, body }) => ({ ok: true, ...properties.create(user, body) }));
  route('PUT', '/api/properties/:id', ({ user, params, body }) => properties.update(user, params.id, body));

  // Rent payments
  route('POST', '/api/tenancies/:id/payments', async ({ user, params, body }) => ({ ok: true, payment: await payments.create(user, params.id, body) }), { idempotent: true, async: true });
  // The landlord's wallet: rent paid in RentWatch, and withdrawals to their bank account.
  route('GET', '/api/wallet', ({ user }) => wallet.get(user));
  route('GET', '/api/receipts/:id', ({ user, params }) => {
    const out = receipts.pdf(user, params.id);
    if (user.role === 'owner') { const r = db.get('SELECT tenancy_id, number FROM receipts WHERE id = ?', params.id); if (r) viewLog.landlord(user, r.tenancy_id, `Downloaded your receipt ${r.number}`); }
    return out;
  });
  route('POST', '/api/wallet/withdrawals', async ({ user, body, idem }) => ({ ok: true, withdrawal: await wallet.withdraw(user, body, idem) }), { idempotent: true, async: true });
  route('POST', '/api/payments/:id/cancel', ({ user, params }) => payments.cancel(user, params.id));
  route('POST', '/api/payments/:id/demo-dispute', ({ user, params, body }) => ({ ok: true, ...payments.demoDispute(user, params.id, ['opened', 'won', 'lost'].includes(body.status) ? body.status : 'opened') }));
  route('POST', '/api/payments/:id/demo-complete', ({ user, params, body }) => ({ ok: true, ...payments.demoComplete(user, params.id, body.outcome) }));
  route('POST', '/api/payments/webhook', ({ rawBody, req }) => ({ ok: true, ...payments.webhook(rawBody, req.headers['rentwatch-signature']) }), { auth: false });

  // Landlord settings
  route('PUT', '/api/settings/profile', ({ user, body }) => { ownerOnly(user); settings.updateProfile(user, body); return { ok: true }; });
  route('PUT', '/api/settings/business', ({ user, body }) => { ownerOnly(user); settings.updateBusiness(user, body); verification?.journey.landlordDetailsChanged(user.org_id); return { ok: true }; });
  // "Complete your details" prompt for Google sign-ups: dismissed for good.
  route('POST', '/api/settings/complete-details/dismiss', ({ user }) => { ownerOnly(user); settings.dismissCompleteDetails(user); return { ok: true }; });
  route('PUT', '/api/settings/payments', async ({ user, body }) => { ownerOnly(user); await settings.updatePayments(user, body); return { ok: true }; });
  // Opens Stripe's onboarding (or, once set up, the landlord's Stripe dashboard) in Stripe's own pages.
  route('POST', '/api/settings/payments/stripe', async ({ user }) => { ownerOnly(user); const org = db.get('SELECT name FROM orgs WHERE id = ?', user.org_id); return { ok: true, ...(await settings.connectStripe(user, { email: user.email, name: org?.name })) }; });
  // Every Stripe event (the landlords' Connect accounts and RentWatch's own account) arrives here, signed.
  /* ---------- For Investors and For Developers (public) ---------- */
  route('GET', '/api/public/investors/example', () => investments.example(), { auth: false });
  route('POST', '/api/public/investors/updates', ({ body }) => investments.subscribe(body), { auth: false, bodyLimit: 2 * 1024 });
  route('POST', '/api/public/investors/updates/confirm', ({ body }) => investments.confirmUpdates(body.token), { auth: false, bodyLimit: 1024 });
  route('POST', '/api/public/investors/updates/stop', ({ body }) => investments.stopUpdates(body.token), { auth: false, bodyLimit: 1024 });
  route('POST', '/api/v1/access-requests', ({ body }) => investments.requestAccess(body), { auth: false, bodyLimit: 4 * 1024 });

  /* ---------- v1: rent collection (Stripe brief) and operations ---------- */
  // ops and collections are created above with the other modules.
  const tenOnly = (user, id) => { if (user.role !== 'tenant' || user.tenancy_id !== id) throw notFound(); };
  route('POST', '/api/v1/landlords/me/connect-link', ({ user }) => collections.onboard(user), { async: true });
  route('POST', '/api/v1/landlords/me/connect-refresh', ({ user }) => { if (user.role !== 'owner') throw notFound(); return collections.refreshAccount(user.org_id); }, { async: true });
  route('POST', '/api/v1/tenancies/:id/mandate-session', ({ user, params, body }) => collections.startMandate(user, params.id, body), { async: true });
  route('POST', '/api/v1/tenancies/:id/mandate/cancel', ({ user, params }) => collections.cancelMandate(user, params.id));
  route('GET', '/api/v1/tenancies/:id/statement', ({ user, params }) => collections.statement(user, params.id));
  route('POST', '/api/v1/obligations/:id/checkout', async ({ user, params, body }) => {
    const ob = db.get('SELECT * FROM obligations WHERE id = ?', params.id);
    if (!ob) throw notFound(); tenOnly(user, ob.tenancy_id);
    return collections.payNow(user, ob.tenancy_id, ob.id, { method: body?.method });
  }, { idempotent: true, async: true });
  route('POST', '/api/v1/tenancies/:id/payment-reports', ({ user, params, body }) => collections.reportPayment(user, params.id, body), { idempotent: true });
  // Stripe: separate endpoints and signing secrets for platform and connected-account events. Verified, stored, acknowledged.
  // Stripe sends every event to one of two endpoints (platform account, connected accounts). The signature is checked
  // with that endpoint's own secret; the event is stored for the collections worker and, when Stripe is configured,
  // also given to the card/subscription/inventory handlers. Each acts only on payments it knows (and skips repeats).
  async function stripeHook(scope, rawBody, sig) {
    let r;
    // A failed signature check is recorded for System → Health (at most one row a minute per endpoint).
    try { r = collections.receive(scope, rawBody, sig); } catch (e) { if (e instanceof HttpError && [400, 401].includes(e.status)) jobs.webhookFailure(scope, e.message); throw e; }
    if (stripe.enabled) await payments.stripeEvent(JSON.parse(rawBody)); // a failure answers 500 so Stripe retries
    return r;
  }
  route('POST', '/api/v1/webhooks/stripe/platform', ({ rawBody, req }) => stripeHook('platform', rawBody, req.headers['stripe-signature']), { auth: false });
  route('POST', '/api/v1/webhooks/stripe/connect', ({ rawBody, req }) => stripeHook('connect', rawBody, req.headers['stripe-signature']), { auth: false });
  // For Developers: the private workspace API. Members sign in separately (rw_dev cookie) with an authenticator app;
  // the organisation comes from the verified membership, never from the request.
  const devCookie = (res, token) => res.setHeader('Set-Cookie', `rw_dev=${token || ''}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${token ? 12 * 3600 : 0}${secureCookies ? '; Secure' : ''}`);
  const droute = (m, p, fn, opts = {}) => route(m, p, args => fn({ ...args, ctx: dev.context(cookies(args.req).rw_dev) }), { auth: false, ...opts });
  // Website set-up for first-time landlords (src/server/onboarding.js). Phase 1: the landlord's details and the emailed
  // code (or Google), which creates the account. Phase 2: properties and tenancies, Stripe Checkout, attached to it.
  route('POST', '/api/v1/onboarding/signup', async ({ body, ip }) => { const r = await onboarding.signup(body, { ip }); await sendNow(); return r; }, { auth: false, bodyLimit: 8192 });
  route('POST', '/api/v1/onboarding/google', ({ body }) => onboarding.google(body), { auth: false, bodyLimit: 2048 });
  route('POST', '/api/v1/onboarding/:id/verify', ({ params, body }) => onboarding.verify(params.id, body.token, body.code), { auth: false, bodyLimit: 2048 });
  route('POST', '/api/v1/onboarding/:id/resend', async ({ params, body }) => { const r = await onboarding.resend(params.id, body.token); await sendNow(); return r; }, { auth: false, bodyLimit: 2048 });
  route('POST', '/api/v1/onboarding/:id/setup', ({ params, body }) => onboarding.setup(params.id, body.token, body), { auth: false, bodyLimit: 400_000 });
  route('POST', '/api/v1/onboarding/:id/checkout', ({ params, body }) => onboarding.checkout(params.id, body.token, body), { auth: false, bodyLimit: 4096 });
  route('POST', '/api/v1/onboarding/:id/status', ({ params, body }) => onboarding.status(params.id, body.token), { auth: false, bodyLimit: 4096 });
  route('POST', '/api/v1/onboarding/:id/demo-pay', ({ params, body }) => onboarding.demoPay(params.id, body.token), { auth: false, bodyLimit: 4096 });
  route('POST', '/api/v1/onboarding/:id/finish', ({ params, body }) => onboarding.finish(params.id, body.token), { auth: false, bodyLimit: 4096 });
  // The "Rent payments" step: the landlord's Stripe account for rent (only where rent collection runs; 404 otherwise).
  route('POST', '/api/v1/onboarding/:id/payments', ({ params, body }) => onboarding.payments(params.id, body.token, { refresh: body.refresh === true }), { auth: false, bodyLimit: 2048 });
  route('POST', '/api/v1/onboarding/:id/payments/methods', ({ params, body }) => onboarding.payMethods(params.id, body.token, body), { auth: false, bodyLimit: 2048 });
  route('POST', '/api/v1/onboarding/:id/payments/connect', ({ params, body }) => onboarding.payConnect(params.id, body.token), { auth: false, bodyLimit: 2048 });
  route('POST', '/api/v1/onboarding/:id/payments/demo-connect', ({ params, body }) => onboarding.payDemo(params.id, body.token, body), { auth: false, bodyLimit: 2048 });
  route('POST', '/api/v1/onboarding/:id/payments/skip', ({ params, body }) => onboarding.paySkip(params.id, body.token), { auth: false, bodyLimit: 2048 });
  // Investor area (illustration mode): accounts, the fictional catalogue, interest and a sample portfolio.
  const invCookie = (res, token) => res.setHeader('Set-Cookie', `rw_inv=${token || ''}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${token ? 12 * 3600 : 0}${secureCookies ? '; Secure' : ''}`);
  const iroute = (m, p, fn, opts = {}) => route(m, p, args => fn({ ...args, u: inv.context(cookies(args.req).rw_inv) }), { auth: false, bodyLimit: 8192, ...opts });
  iroute('POST', '/api/v1/invest/signup', async ({ body, res }) => { const r = await inv.signUp(body); invCookie(res, r.token); return { mfa: r.mfa, enrol: r.enrol }; });
  iroute('POST', '/api/v1/invest/signin', async ({ body, res }) => { const r = await inv.signIn(body.email, body.password); invCookie(res, r.token); return { mfa: r.mfa, enrol: r.enrol }; });
  iroute('POST', '/api/v1/invest/mfa', ({ req, body }) => inv.confirmMfa(cookies(req).rw_inv, body.code));
  iroute('POST', '/api/v1/invest/signout', ({ req, res }) => { inv.signOut(cookies(req).rw_inv); invCookie(res, null); return { ok: true }; });
  iroute('POST', '/api/v1/invest/reset/request', async ({ body }) => { const r = inv.requestReset(body.email); await sendNow(); return r; });
  iroute('POST', '/api/v1/invest/reset/info', ({ body }) => inv.resetInfo(body.token));
  iroute('POST', '/api/v1/invest/reset', ({ body }) => inv.resetPassword(body.token, body));
  iroute('GET', '/api/v1/invest/me', ({ u }) => inv.me(u));
  iroute('GET', '/api/v1/invest/opportunities', ({ u }) => inv.opportunities(u));
  iroute('POST', '/api/v1/invest/interests', ({ u, body }) => inv.registerInterest(u, body.opportunityId));
  iroute('POST', '/api/v1/invest/interests/withdraw', ({ u, body }) => inv.withdrawInterest(u, body.opportunityId));
  iroute('GET', '/api/v1/invest/portfolio', ({ u }) => inv.portfolio(u));
  route('POST', '/api/v1/access-requests/correction/info', ({ body }) => dev.correctionInfo(body.token), { auth: false, bodyLimit: 2048 });
  route('POST', '/api/v1/access-requests/correction', ({ body }) => dev.answerCorrection(body.token, body), { auth: false, bodyLimit: 8192 });
  droute('POST', '/api/v1/dev/invites/info', ({ body }) => dev.inviteInfo(body.token));
  droute('POST', '/api/v1/dev/invites/accept', async ({ body, res }) => { const r = await dev.acceptInvite(body.token, body); devCookie(res, r.token); return { mfa: r.mfa, enrol: r.enrol }; });
  droute('POST', '/api/v1/dev/signin', async ({ body, res }) => { const r = await dev.signIn(body.email, body.password); devCookie(res, r.token); return { mfa: r.mfa, enrol: r.enrol }; });
  droute('POST', '/api/v1/dev/mfa', ({ req, body }) => dev.confirmMfa(cookies(req).rw_dev, body.code));
  droute('POST', '/api/v1/dev/signout', ({ req, res }) => { dev.signOut(cookies(req).rw_dev); devCookie(res, null); return { ok: true }; });
  droute('POST', '/api/v1/dev/reset/request', async ({ body }) => { const r = dev.requestReset(body.email); await sendNow(); return r; });
  droute('POST', '/api/v1/dev/reset/info', ({ body }) => dev.resetInfo(body.token));
  droute('POST', '/api/v1/dev/reset', ({ body }) => dev.resetPassword(body.token, body));
  droute('GET', '/api/v1/dev/me', ({ ctx }) => dev.me(ctx));
  droute('POST', '/api/v1/dev/context', ({ ctx, body }) => dev.switchOrg(ctx, body.orgId));
  droute('GET', '/api/v1/dev/team', ({ ctx }) => dev.team(ctx));
  droute('POST', '/api/v1/dev/team/invite', ({ ctx, body }) => dev.inviteMember(ctx, body));
  droute('POST', '/api/v1/dev/team/:id', ({ ctx, params, body }) => dev.setMember(ctx, params.id, body));
  droute('POST', '/api/v1/dev/billing/checkout', ({ ctx }) => dev.checkout(ctx), { async: true });
  droute('POST', '/api/v1/dev/billing/demo-confirm', ({ ctx }) => dev.demoConfirm(ctx));
  droute('GET', '/api/v1/dev/projects', ({ ctx }) => dev.projects(ctx));
  droute('POST', '/api/v1/dev/projects', ({ ctx, body, req }) => dev.createProject(ctx, body, req.headers['idempotency-key']));
  droute('GET', '/api/v1/dev/projects/:id', ({ ctx, params }) => dev.project(ctx, params.id));
  droute('POST', '/api/v1/dev/projects/:id/save', ({ ctx, params, body }) => dev.patchProject(ctx, params.id, body), { bodyLimit: 1e6 });
  droute('POST', '/api/v1/dev/projects/:id/submit', ({ ctx, params }) => dev.submitForReview(ctx, params.id));
  droute('POST', '/api/v1/dev/projects/:id/review', ({ ctx, params, body }) => dev.reviewProject(ctx, params.id, body));
  droute('POST', '/api/v1/dev/projects/:id/construction', ({ ctx, params }) => dev.startConstruction(ctx, params.id));
  droute('POST', '/api/v1/dev/projects/:id/milestones/:mid/evidence', ({ ctx, params, body }) => dev.submitEvidence(ctx, params.id, params.mid, body));
  droute('POST', '/api/v1/dev/projects/:id/milestones/:mid/review', ({ ctx, params, body }) => dev.reviewMilestone(ctx, params.id, params.mid, body));
  droute('POST', '/api/v1/dev/projects/:id/milestones/:mid/reopen', ({ ctx, params, body }) => dev.reopenMilestone(ctx, params.id, params.mid, body));
  droute('GET', '/api/v1/dev/files', ({ ctx, url }) => dev.files(ctx, url.searchParams.get('project')));
  droute('POST', '/api/v1/dev/projects/:id/files', ({ ctx, params, body }) => dev.upload(ctx, params.id, body), { bodyLimit: 4.4e6 });
  droute('GET', '/api/v1/dev/files/:id/download', ({ ctx, params, res }) => {
    const f = dev.download(ctx, params.id);
    res.setHeader('Content-Disposition', `attachment; filename="${f.name.replace(/[^\w. -]/g, '_')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return { raw: f.data, type: f.mime === 'application/pdf' || f.mime.startsWith('image/') ? f.mime : 'application/octet-stream' };
  });
  droute('POST', '/api/v1/dev/projects/:id/packs', ({ ctx, params }) => dev.createPack(ctx, params.id));
  droute('GET', '/api/v1/dev/packs', ({ ctx, url }) => dev.packs(ctx, url.searchParams.get('project')));
  droute('GET', '/api/v1/dev/packs/:id', ({ ctx, params }) => dev.openPack(ctx, params.id, 'view'));
  droute('GET', '/api/v1/dev/packs/:id/export', ({ ctx, params, res }) => {
    const k = dev.openPack(ctx, params.id, 'export');
    res.setHeader('Content-Disposition', `attachment; filename="proposal-pack-r${k.rev}.html"`);
    return { raw: renderPack(k), type: 'text/html; charset=utf-8' };
  });
  droute('POST', '/api/v1/dev/packs/:id/review', ({ ctx, params, body }) => dev.reviewPack(ctx, params.id, body));
  droute('POST', '/api/v1/dev/packs/:id/grants', ({ ctx, params, body }) => dev.grant(ctx, params.id, body));
  droute('POST', '/api/v1/dev/grants/:id/revoke', ({ ctx, params }) => dev.revokeGrant(ctx, params.id));

  // Staff console API. Staff sign in separately (rw_staff cookie) and must confirm MFA.
  const staff = req => ops.session(cookies(req).rw_staff);
  const S = (fn, opts = {}) => [args => fn({ ...args, staff: staff(args.req) }), { auth: false, ...opts }];
  const sroute = (m, p, fn, opts) => route(m, p, ...S(fn, opts));
  sroute('POST', '/api/v1/ops/signin', async ({ body, res }) => { const r = await ops.signIn(body.email, body.password); res.setHeader('Set-Cookie', `rw_staff=${r.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${8 * 3600}${secureCookies ? '; Secure' : ''}`); return { mfaRequired: true, method: r.method, enrol: r.enrol }; });
  sroute('POST', '/api/v1/ops/reset/request', async ({ body }) => { const r = ops.requestReset(body.email); await sendNow(); return r; }, { bodyLimit: 2048 });
  sroute('POST', '/api/v1/ops/reset/info', ({ body }) => ops.resetInfo(body.token), { bodyLimit: 2048 });
  sroute('POST', '/api/v1/ops/reset', async ({ body }) => { const r = await ops.resetPassword(body.token, body); await sendNow(); return r; }, { bodyLimit: 4096 });
  sroute('POST', '/api/v1/ops/mfa', ({ req, body }) => ops.confirmMfa(cookies(req).rw_staff, body.code));
  sroute('POST', '/api/v1/ops/signout', ({ req, res }) => { ops.signOut(cookies(req).rw_staff); res.setHeader('Set-Cookie', `rw_staff=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureCookies ? '; Secure' : ''}`); return { ok: true }; });
  sroute('POST', '/api/v1/ops/password', ({ req, staff: s, body }) => ops.changePassword(s, cookies(req).rw_staff, body.current, body.password));
  sroute('GET', '/api/v1/ops/me', ({ staff: s }) => {
    ops.requireStaff(s);
    const lettingsSeen = !!(lettings && ops.canSeeTeam(s, 'lettings'));
    return { id: s.id, name: s.name, roles: s.roles, workspaces: [...con.workspaces(s), ...(lettingsSeen ? ['lettings'] : [])], decisionCodes: DECISION_CODES,
      // The admin platform's navigation, the person's capabilities and the areas held back on this server (RW_HOLD_BACK).
      sections: adminSections(s, { workspaces: con.workspaces(s), lettings: lettingsSeen }), can: staffCapabilities(s),
      held: [...heldBack(process.env.RW_HOLD_BACK)], purposes: admin.purposes };
  });
  // Console workspaces (see console.js). Every route is staff-only, on the admin host only.
  sroute('GET', '/api/v1/ops/today', ({ staff: s }) => { ops.requireStaff(s); return con.today(s, { counts: staffCan(s, 'landlords.list') ? admin.landlords.counts() : null }); });
  sroute('GET', '/api/v1/ops/colleagues', ({ staff: s }) => con.colleagues(s));
  sroute('POST', '/api/v1/ops/claim-next', ({ staff: s }) => con.claimNext(s));
  sroute('GET', '/api/v1/ops/search', ({ staff: s, url }) => con.search(s, url.searchParams.get('q')));
  const devStaff = s => { ops.requireStaff(s); if (!ops.has(s, 'verification', 'reviewer')) throw new HttpError(403, 'Developer organisations are for verification staff and reviewers.'); return s; };
  sroute('GET', '/api/v1/ops/dev-orgs', ({ staff: s }) => { devStaff(s); return dev.staffOrgs(); });
  sroute('GET', '/api/v1/ops/dev-orgs/:id', ({ staff: s, params }) => { devStaff(s); return { projects: dev.projectsOf(params.id), audit: dev.orgAudit(params.id).slice(0, 50) }; });
  sroute('POST', '/api/v1/ops/dev-orgs/:id/status', ({ staff: s, params, body }) => { devStaff(s); return dev.setOrgStatus(s.id, params.id, body.status, body.reason); });
  sroute('POST', '/api/v1/ops/dev-orgs/:id/reissue', ({ staff: s, params }) => { devStaff(s); return dev.reissueFounding(s.id, params.id); });
  sroute('POST', '/api/v1/ops/dev-orgs/:id/support', ({ staff: s, params, body }) => { devStaff(s); return ops.request(s, 'support_access', { orgId: params.id, projectId: body.projectId || null, reason: body.reason, scope: 'read', hours: Number(body.hours) || 24 }, body.reason); });
  sroute('GET', '/api/v1/ops/dev-projects/:id', ({ staff: s, params }) => { devStaff(s); return dev.supportView(s.id, params.id); });
  sroute('GET', '/api/v1/ops/orgs/:id', ({ staff: s, params }) => con.organisation(s, params.id));
  // The rent account needs a purpose window (admin plan 3.7), on this older route as on Tenants → Tenancy.
  sroute('GET', '/api/v1/ops/tenancies/:id', ({ staff: s, params }) => {
    ops.requireStaff(s);
    if (!con.workspaces(s).includes('rent')) throw new HttpError(403, 'Your role does not include rent.');
    const w = admin.privacy.requireWindow(s, 'tenant', params.id);
    return con.tenancy(s, params.id, { purpose: w.purpose, label: w.label });
  });
  sroute('POST', '/api/v1/ops/tenancies/:id/holds', ({ staff: s, params, body }) => con.applyHold(s, params.id, body.reason));
  sroute('POST', '/api/v1/ops/tenancies/:id/review', ({ staff: s, params, body }) => con.requestReview(s, params.id, body));
  sroute('POST', '/api/v1/ops/holds/:id/release', ({ staff: s, params, body }) => con.releaseHold(s, params.id, body.reason));
  sroute('GET', '/api/v1/ops/developer-requests', ({ staff: s }) => con.developerRequests(s));
  sroute('POST', '/api/v1/ops/developer-requests/:id/decide', ({ staff: s, params, body }) => con.decideDeveloper(s, params.id, body));
  sroute('GET', '/api/v1/ops/partner-applications', ({ staff: s }) => con.partnerApplications(s));
  sroute('POST', '/api/v1/ops/partner-applications/:id/status', ({ staff: s, params, body }) => con.decidePartner(s, params.id, body.status));
  sroute('GET', '/api/v1/ops/investors', ({ staff: s }) => con.investorsView(s));
  sroute('POST', '/api/v1/ops/investors/unsubscribe', ({ staff: s, body }) => con.unsubscribeInvestor(s, body.email));
  // Finance also lists every refund RentWatch still owes on a booking it cancelled, until it is sent (Inventory & repairs).
  sroute('GET', '/api/v1/ops/finance', ({ staff: s }) => ({ ...con.finance(s), bookingRefunds: admin.requests?.refundsOwed() ?? [] }));
  sroute('POST', '/api/v1/ops/cases', ({ staff: s, body }) => con.openSupportCase(s, body));
  sroute('GET', '/api/v1/ops/staff', ({ staff: s }) => con.staffList(s));
  sroute('POST', '/api/v1/ops/staff', ({ staff: s, body }) => con.addStaff(s, body));
  sroute('POST', '/api/v1/ops/staff/:id', ({ staff: s, params, body }) => con.setStaff(s, params.id, body));
  sroute('POST', '/api/v1/ops/staff/:id/reset-mfa', ({ staff: s, params }) => con.resetMfa(s, params.id));
  sroute('GET', '/api/v1/ops/audit', ({ staff: s, url }) => con.auditLog(s, Object.fromEntries(url.searchParams)));
  sroute('GET', '/api/v1/ops/jobs', ({ staff: s }) => con.failedJobs(s));
  sroute('POST', '/api/v1/ops/jobs/:kind/:id/retry', ({ staff: s, params }) => con.retryJob(s, params.kind, params.id));
  sroute('GET', '/api/v1/ops/queue', ({ staff: s, url }) => ops.queue(s, Object.fromEntries(url.searchParams)));
  sroute('GET', '/api/v1/ops/scorecard', ({ staff: s }) => ops.scorecard(s));
  sroute('GET', '/api/v1/cases/:id', ({ staff: s, params }) => {
    const c = ops.viewCase(s, params.id);
    // Active holds and the related record sit above the evidence; nothing sensitive is copied into the case.
    if (c.tenancyId) {
      const t = repo.load(c.tenancyId);
      if (t) viewLog.staff(s, t.id, 'Opened a case about your tenancy');
      c.related = t ? { kind: 'tenancy', id: t.id, title: t.address, detail: `ref ${t.ref || '—'} · ${t.status} · landlord ${t.orgName}` } : null;
      c.holds = db.all('SELECT id, type, reason, opened_at FROM holds WHERE tenancy_id = ? AND cleared IS NULL', c.tenancyId).map(h => ({ id: h.id, type: h.type, reason: h.reason, openedAt: h.opened_at }));
    } else c.holds = [];
    // A case escalated from a support conversation links back to it (Support → Inbox).
    if (c.subject?.type === 'conversation') { const v = db.get('SELECT id, ref, subject FROM support_conversations WHERE id = ?', c.subject.id); c.conversation = v ? { id: v.id, ref: v.ref, subject: v.subject } : null; }
    return c;
  });
  sroute('POST', '/api/v1/cases/:id/claim', ({ staff: s, params }) => ops.claim(s, params.id));
  sroute('POST', '/api/v1/cases/:id/review', ({ staff: s, params, body }) => ops.review(s, params.id, body.rev));
  sroute('POST', '/api/v1/cases/:id/handoff', ({ staff: s, params, body }) => ops.handoff(s, params.id, body.to, body.reason, body.rev));
  sroute('POST', '/api/v1/cases/:id/accept', ({ staff: s, params }) => ops.acceptHandoff(s, params.id));
  sroute('POST', '/api/v1/cases/:id/wait', ({ staff: s, params, body }) => ops.wait(s, params.id, body, body.rev));
  sroute('POST', '/api/v1/cases/:id/notes', ({ staff: s, params, body }) => ops.note(s, params.id, body.text, body.vis));
  sroute('POST', '/api/v1/cases/:id/resolve', ({ staff: s, params, body }) => ops.resolve(s, params.id, body, body.rev));
  sroute('POST', '/api/v1/cases/:id/close', ({ staff: s, params, body }) => ops.close(s, params.id, body.rev));
  sroute('GET', '/api/v1/ops/switches', ({ staff: s }) => { ops.requireStaff(s); return { switches: ops.switches() }; });
  sroute('POST', '/api/v1/ops/switches/:key/pause', ({ staff: s, params, body }) => ops.pause(s, params.key, body.reason));
  sroute('POST', '/api/v1/ops/switches/:key/enable', ({ staff: s, params, body }) => ops.request(s, 'switch_on', { key: params.key }, body.reason));
  sroute('GET', '/api/v1/ops/actions', ({ staff: s, url }) => ({ actions: ops.actions(s, { status: url.searchParams.get('status') || 'pending' }) }));
  sroute('POST', '/api/v1/ops/actions/:id/decide', ({ staff: s, params, body }) => ops.approve(s, params.id, body.decision, body.reason));
  sroute('POST', '/api/v1/ops/refunds', ({ staff: s, body }) => collections.requestRefund(s, body.attemptId, body));
  sroute('POST', '/api/v1/ops/payment-reports/:id/match', ({ staff: s, params, body }) => collections.matchReport(s, params.id, body));

  mountAdmin({ sroute, A: admin });
  mountSupportCustomer({ route, A: admin });
  if (lettings) mountLettings({ route, sroute, L: lettings, ops, demo, sendNow, mode: lettings.mode });
  if (verification) mountVerification({ route, sroute, Vf: verification, sendNow, viewLog });

  route('POST', '/api/stripe/webhook', async ({ rawBody, req }) => ({ ok: true, ...(await payments.stripeEvent(stripe.verifyEvent(rawBody, req.headers['stripe-signature']))) }), { auth: false });
  route('POST', '/api/settings/payments/connect', ({ user, body }) => { ownerOnly(user); settings.connectPayout(user, body); return { ok: true }; });
  route('POST', '/api/settings/payments/disconnect', ({ user }) => { ownerOnly(user); settings.disconnectPayout(user); return { ok: true }; });
  route('PUT', '/api/settings/notifications', ({ user, body }) => { ownerOnly(user); settings.updateNotifications(user, body); return { ok: true }; });
  // Viewing availability (Settings): the days and times renters can book viewings of adverts without times of their own.
  route('PUT', '/api/settings/viewings', ({ user, body }) => { ownerOnly(user); return { ok: true, viewings: settings.updateViewings(user, body) }; });
  // Changing the password signs out every other device; this one gets a fresh session.
  route('POST', '/api/account/password', async ({ user, body, res }) => {
    const u = db.get('SELECT pw_hash FROM users WHERE id = ?', user.id);
    auth.checkRate('pw:' + user.id);
    if (!(await verifyPassword(String(body.current || ''), u.pw_hash))) { auth.recordFail('pw:' + user.id); throw bad('Your current password is incorrect.'); }
    const pw = String(body.password || '');
    if (pw.length < 10) throw bad('Use at least 10 characters.');
    checkConfirm(body, pw);
    if (pw === String(body.current)) throw bad('Choose a password different from your current one.');
    const hash = await hashPassword(pw);
    db.run('UPDATE users SET pw_hash = ? WHERE id = ?', hash, user.id);
    auth.endAllSessions(user.id);
    setCookie(res, auth.createSession(user.id));
    return { ok: true };
  });

  // Documents (check-in and check-out reports)
  route('POST', '/api/tenancies/:id/documents', ({ user, params, body }) => { access(user, params.id); const document = documents.upload(user, params.id, body); if (body.kind === 'checkin' && verification) verification.journey.onInventoryUploaded(repo.load(params.id)); return { ok: true, document }; },
    { bodyLimit: Math.ceil(MAX_DOC_BYTES * 4 / 3) + 4096 });
  route('POST', '/api/tenancies/:id/tenant/repairs/:rid/photos', ({ user, params, body }) => { access(user, params.id, ['tenant']); return { ok: true, document: documents.addRepairPhoto(user, params.id, params.rid, body) }; },
    { bodyLimit: Math.ceil(MAX_DOC_BYTES * 4 / 3) + 4096 });
  route('GET', '/api/tenancies/:id/documents/:doc', ({ user, params }) => {
    access(user, params.id, ['owner', 'tenant']);
    const d = documents.get(user, params.id, params.doc);
    // The tenant's documents (not the landlord's own insurance papers or repair reports) go in the tenant's Audit log.
    if (user.role === 'owner' && (TENANT_KINDS.includes(d.kind) || isRepairPhoto(d.kind))) viewLog.landlord(user, params.id, docWhat(docLabel(d.kind), d.name, { repairPhoto: isRepairPhoto(d.kind) }));
    return d;
  });
  route('POST', '/api/tenancies/:id/documents/:doc/remove', ({ user, params }) => { access(user, params.id); return documents.remove(user, params.id, params.doc); });

  // Rent insurance: the landlord's own policies and claims (never shown to the tenant)
  route('POST', '/api/tenancies/:id/policies', tcmd(C.addPolicy));
  route('PUT', '/api/tenancies/:id/policies/:pid', ({ user, params, body }) => tcmd(C.updatePolicy)({ user, params, body: { ...body, policyId: params.pid } }));
  route('POST', '/api/tenancies/:id/policies/:pid/remove', ({ user, params, body }) => tcmd(C.removePolicy)({ user, params, body: { ...body, policyId: params.pid } }));
  route('POST', '/api/tenancies/:id/claims', tcmd(C.notifyInsurer));
  route('POST', '/api/tenancies/:id/claims/:cid/approval', ({ user, params, body }) => tcmd(C.claimApproval)({ user, params, body: { ...body, claimId: params.cid } }));
  route('POST', '/api/tenancies/:id/claims/:cid/decision', ({ user, params, body }) => tcmd(C.claimDecision)({ user, params, body: { ...body, claimId: params.cid } }));
  route('POST', '/api/tenancies/:id/claims/:cid/payments', ({ user, params, body }) => tcmd(C.claimPayment)({ user, params, body: { ...body, claimId: params.cid } }));
  route('POST', '/api/tenancies/:id/claims/:cid/notes', ({ user, params, body }) => tcmd(C.claimNote)({ user, params, body: { ...body, claimId: params.cid } }));
  route('POST', '/api/tenancies/:id/claims/:cid/close', ({ user, params, body }) => tcmd(C.closeClaim)({ user, params, body: { ...body, claimId: params.cid } }));

  // Inventories
  // Inventories are carried out only by RentWatch clerks: they're ordered and paid for (below), never booked as the landlord's own.
  route('POST', '/api/tenancies/:id/inventories/order', async args => {
    premiumOnly(args.user, 'Booking inventories');
    if (!stripe.enabled && !demo) throw new HttpError(503, "Paying for inventories in RentWatch isn't switched on in this build yet.");
    const r = tcmd((t, b, ctx) => C.orderInventory(t, b, { ...ctx, stripeLive: stripe.enabled }))(args);
    if (!r.result?.pay) return r;
    // Stripe: the landlord pays RentWatch for the clerk's visit through Checkout; the booking is held until then.
    const { id, amount, ref } = r.result, t = repo.load(args.params.id);
    const cs = await stripe.platformCheckout({ kind: 'inventory', ref, amount, description: `Inventory at ${t.address} (${ref})`, email: args.user.email, metadata: { tenancy: t.id, inventory: id }, back: 'inventories' });
    return { ok: true, result: { ...r.result, checkout: { url: cs.url } } };
  });
  // No route to move a booking: once set, the date stays. Cancel and book again instead.
  route('POST', '/api/tenancies/:id/inventories/:iid/cancel', async ({ user, params, body }) => {
    const r = tcmd(C.cancelInventory)({ user, params, body: { ...body, invId: params.iid } });
    // A booking paid through Stripe and cancelled before the day is refunded through Stripe.
    if (r.result?.refund && stripe.enabled) await stripe.refund(r.result.refund.intent, r.result.refund.amount, { key: r.result.refund.key });
    return r;
  });
  route('POST', '/api/tenancies/:id/inventories/:iid/complete', ({ user, params, body }) => tcmd(C.completeInventory)({ user, params, body: { ...body, invId: params.iid } }));
  route('POST', '/api/tenancies/:id/tenant/inventories/:iid/attendance', ({ user, params, body }) => tcmd(C.tenantInventoryAttendance, ['tenant'])({ user, params, body: { ...body, invId: params.iid } }));
  route('POST', '/api/tenancies/:id/tenant/inventories/:iid/response', ({ user, params, body }) => tcmd(C.tenantInventoryResponse, ['tenant'])({ user, params, body: { ...body, invId: params.iid } }));

  // Repairs: booked with a RentWatch tradesperson and paid for here (call-out fee, then any approved quote).
  const repairCheckout = async (args, r, part) => {
    if (!r.result?.pay) return r;
    const t = repo.load(args.params.id), rep = t.repairs.find(x => x.id === (r.result.id || args.params.rid));
    const cs = await stripe.platformCheckout({ kind: 'repair', ref: r.result.ref, amount: r.result.amount, description: `Repair at ${t.address} (${r.result.ref})`, email: args.user.email,
      metadata: { tenancy: t.id, repair: rep.id, part }, back: 'inventories' });
    return { ok: true, result: { ...r.result, checkout: { url: cs.url } } };
  };
  route('POST', '/api/tenancies/:id/repairs', async args => {
    premiumOnly(args.user, 'Booking repairs');
    if (!stripe.enabled && !demo) throw new HttpError(503, "Paying for repairs in RentWatch isn't switched on in this build yet.");
    return repairCheckout(args, tcmd((t, b, ctx) => C.orderRepair(t, b, { ...ctx, stripeLive: stripe.enabled }))(args), 'callout');
  });
  route('POST', '/api/tenancies/:id/repairs/:rid/visit', ({ user, params, body }) => tcmd(C.recordRepairVisit)({ user, params, body: { ...body, repId: params.rid } }));
  route('POST', '/api/tenancies/:id/repairs/:rid/quote', async args => {
    const a2 = { ...args, body: { ...args.body, repId: args.params.rid } };
    return repairCheckout(args, tcmd((t, b, ctx) => C.decideRepairQuote(t, b, { ...ctx, stripeLive: stripe.enabled }))(a2), 'quote');
  });
  route('POST', '/api/tenancies/:id/repairs/:rid/cancel', async ({ user, params, body }) => {
    const r = tcmd(C.cancelRepair)({ user, params, body: { ...body, repId: params.rid } });
    if (r.result?.refund && stripe.enabled) await stripe.refund(r.result.refund.intent, r.result.refund.amount, { key: r.result.refund.key });
    return r;
  });
  route('POST', '/api/tenancies/:id/tenant/repairs', ({ user, params, body }) => tcmd(C.tenantReportRepair, ['tenant'])({ user, params, body }));
  route('POST', '/api/tenancies/:id/repairs/:rid/close', ({ user, params, body }) => tcmd(C.closeRepairReport)({ user, params, body: { ...body, repId: params.rid } }));
  route('POST', '/api/tenancies/:id/tenant/repairs/:rid/attendance', ({ user, params, body }) => tcmd(C.tenantRepairAttendance, ['tenant'])({ user, params, body: { ...body, repId: params.rid } }));

  // Marketplace
  route('POST', '/api/listings', ({ user, body }) => { premiumOnly(user, 'Listing homes'); return { ok: true, ...market.create(user, body) }; });
  route('PUT', '/api/listings/:id', ({ user, params, body }) => market.update(user, params.id, body));
  route('PUT', '/api/listings/:id/photo', ({ user, params, body }) => market.setPhoto(user, params.id, body), { bodyLimit: 1.2e6 });
  route('GET', '/api/listings/:id/photo', ({ user, params }) => market.photo(user, params.id));
  route('POST', '/api/listings/:id/photos', ({ user, params, body }) => market.addPhoto(user, params.id, body), { bodyLimit: 1.2e6 });
  route('GET', '/api/listings/:id/photos/:pid', ({ user, params }) => market.photoById(user, params.id, params.pid));
  route('POST', '/api/listings/:id/photos/:pid/remove', ({ user, params }) => market.removePhoto(user, params.id, params.pid));
  route('POST', '/api/listings/:id/photos/:pid/move', ({ user, params, body }) => market.movePhoto(user, params.id, params.pid, body));
  route('POST', '/api/listings/:id/status', ({ user, params, body }) => {
    if (body.status === 'live') premiumOnly(user, 'Listing homes');
    const r = market.setStatus(user, params.id, body, { blocked: user.role === 'owner' && billing.blocked(user.org_id) });
    if (body.status === 'live') alerts.run({ only: 'instant' }); // people who asked to hear straight away
    return r;
  });
  route('POST', '/api/listings/:id/enquiries', ({ user, params, body }) => ({ ok: true, ...market.enquire(user, params.id, body) }));
  route('PUT', '/api/enquiries/:id', ({ user, params, body }) => market.reply(user, params.id, body));
  route('POST', '/api/listings/:id/availability', ({ user, params, body }) => ({ ok: true, ...market.addAvailability(user, params.id, body) }));
  route('POST', '/api/listings/:id/availability/:bid/remove', ({ user, params }) => market.removeAvailability(user, params.id, params.bid));
  route('PUT', '/api/viewings/:id', ({ user, params, body }) => market.updateBooking(user, params.id, body));
  // Bookings page (Founder, 29 Dec 2026): every viewing across the landlord's adverts. Owner only (tenants 404). Built on the
  // marketplace viewings, not the Lettings module, so it runs wherever the app runs.
  route('GET', '/api/bookings', ({ user }) => market.listBookings(user));
  route('GET', '/api/bookings/:id/slots', ({ user, params }) => market.rescheduleSlots(user, params.id));
  route('POST', '/api/bookings/:id/reschedule', ({ user, params, body }) => ({ ok: true, booking: market.reschedule(user, params.id, body) }), { bodyLimit: 2048 });
  route('POST', '/api/bookings/:id/cancel', ({ user, params, body }) => market.cancelBooking(user, params.id, body), { bodyLimit: 4096 });

  // Billing
  route('POST', '/api/billing/checkout', async ({ user, body }) => { ownerOnly(user); return { ok: true, ...(await billing.checkout(user.org_id, user.email, body?.plan || 'basic')) }; });
  route('POST', '/api/billing/plan', async ({ user, body }) => { ownerOnly(user); return { ok: true, ...(await billing.changePlan(user.org_id, body?.plan)) }; });
  route('POST', '/api/billing/cancel', async ({ user }) => { ownerOnly(user); await billing.cancel(user.org_id); return { ok: true }; });
  route('POST', '/api/billing/reactivate', async ({ user }) => { ownerOnly(user); await billing.reactivate(user.org_id); return { ok: true }; });
  route('POST', '/api/billing/webhook', ({ rawBody, req }) => ({ ok: true, ...billing.webhook(rawBody, req.headers['rentwatch-signature']) }), { auth: false });

  // Demo-only helpers
  route('POST', '/api/demo/billing-event', ({ user, body }) => { if (!demo) throw notFound(); ownerOnly(user); return { ok: true, ...billing.simulate(user.org_id, body.type) }; });
  route('POST', '/api/demo/reset', async ({ res }) => {
    if (!demo) throw notFound();
    db.tx(() => { verification?.wipe(); wipe(db); });
    await seed(deps);
    properties.migrate();
    if (verification) await verification.seed(deps);
    clearCookie(res);
    return { ok: true };
  }, { auth: false });
  route('GET', '/api/demo/outbox', ({ user }) => {
    if (!demo) throw notFound();
    ownerOnly(user);
    return db.all(`SELECT kind, channel, recipient, subject, body, status, last_error, created_at FROM outbox WHERE org_id = ? ORDER BY created_at DESC LIMIT 30`, user.org_id);
  });

  /* ---------- HTTP plumbing ---------- */
  async function handle(req, res) {
    const url = new URL(req.url, 'http://local');
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    // Host separation. With ADMIN_HOST set (production: admin.rentwatch.org.uk), the admin host serves only the
    // console and the staff API, and no other host serves the staff API. Without it (local runs, tests) both work.
    if (adminHost) {
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(':')[0].toLowerCase();
      const onAdmin = host === adminHost;
      if (onAdmin) {
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        if (req.method === 'GET' && url.pathname === '/') url.pathname = '/admin';
        if (!ADMIN_FILES.has(url.pathname) && !STAFF_API.test(url.pathname)) return send(res, 404, { error: 'Not found.' });
      } else if (STAFF_API.test(url.pathname) || ADMIN_FILES.has(url.pathname)) return send(res, 404, { error: 'Not found.' });
    }
    if (req.method === 'GET' && STATIC[url.pathname]) {
      const [file, type] = STATIC[url.pathname];
      let data;
      try { data = await readFile(join(ROOT, file)); }
      catch { res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('The client has not been built. Run npm run build.'); }
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
      return res.end(data);
    }
    if (!url.pathname.startsWith('/api/')) return send(res, 404, { error: 'Not found.' });
    const r = routes.find(x => x.method === req.method && x.re.test(url.pathname));
    if (!r) return send(res, 404, { error: 'Not found.' });
    try {
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(url.pathname.match(r.re)[i + 1])]));
      const rawBody = req.method === 'GET' ? '' : await readBody(req, r.bodyLimit);
      // Cross-site request guard: browsers cannot add this header to a cross-origin request without CORS approval.
      if (req.method !== 'GET' && !WEBHOOKS.includes(url.pathname) && req.headers['x-rentwatch'] !== '1') throw new HttpError(403, 'Missing request header.');
      let body = {};
      if (rawBody && !WEBHOOKS.includes(url.pathname)) { try { body = JSON.parse(rawBody); } catch { throw bad('Invalid JSON.'); } }
      const user = auth.userForSession(cookies(req).rw_session);
      if (r.auth && !user) throw new HttpError(401, 'Please sign in.');
      // A tenant waiting for verification can use only their verification, the state and their account (fail closed,
      // whether or not the verification area is running on this server).
      if (user?.role === 'tenant' && user.tenancy_id && !TENANT_WHILE_VERIFYING.test(url.pathname)) {
        const tr = db.get('SELECT doc, status FROM tenancies WHERE id = ?', user.tenancy_id);
        if (tr && verifyLocked(JSON.parse(tr.doc))) throw new HttpError(403, 'Your rent account opens once your landlord has approved your verification and the tenancy has started.');
        if (tr && setupWaiting({ ...JSON.parse(tr.doc), status: tr.status })) throw new HttpError(403, 'Your rent account opens once your landlord has finished setting up your tenancy.');
      }
      const ip = req.socket.remoteAddress || '';
      const args = { req, res, url, params, body, rawBody, user, ip };
      let out;
      if (r.idempotent) {
        const key = String(req.headers['idempotency-key'] || '').slice(0, 100);
        if (!key) throw bad('An Idempotency-Key header is required.');
        args.idem = key;
        const seen = () => {
          const prev = db.get('SELECT * FROM idempotency WHERE user_id = ? AND key = ?', user.id, key);
          if (!prev) return null;
          if (prev.route !== req.method + ' ' + url.pathname) throw new HttpError(422, 'This idempotency key was used for a different request.');
          return { __replay: true, status: prev.status, body: JSON.parse(prev.body) };
        };
        // A handler that waits on the payment provider can't run inside one database transaction: it records its
        // result afterwards, and the provider's own idempotency key stops a repeated request charging twice.
        if (r.async) out = seen() || await (async () => {
          const result = await r.handler(args);
          try { db.run('INSERT INTO idempotency (user_id, key, route, status, body, created_at) VALUES (?,?,?,?,?,?)', user.id, key, req.method + ' ' + url.pathname, 200, JSON.stringify(result), now()); }
          catch (e) { if (!/UNIQUE/.test(e.message)) throw e; return seen(); }
          return result;
        })();
        else out = await db.tx(() => {
          const prev = db.get('SELECT * FROM idempotency WHERE user_id = ? AND key = ?', user.id, key);
          if (prev) {
            if (prev.route !== req.method + ' ' + url.pathname) throw new HttpError(422, 'This idempotency key was used for a different request.');
            return { __replay: true, status: prev.status, body: JSON.parse(prev.body) };
          }
          const result = r.handler(args);
          db.run('INSERT INTO idempotency (user_id, key, route, status, body, created_at) VALUES (?,?,?,?,?,?)', user.id, key, req.method + ' ' + url.pathname, 200, JSON.stringify(result), now());
          return result;
        });
        if (out?.__replay) { res.setHeader('Idempotent-Replay', 'true'); return send(res, out.status, out.body); }
      } else {
        out = await r.handler(args);
      }
      if (out && out.__status) return send(res, out.__status, out.body); // e.g. 202 for a request awaiting approval
      if (out && out.__redirect) { res.writeHead(302, { Location: out.__redirect, 'Cache-Control': 'no-store' }); return res.end(); }
      if (out && out.raw !== undefined) { res.writeHead(200, { 'Content-Type': out.type }); return res.end(out.raw); }
      return send(res, 200, out ?? { ok: true });
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: e.message, ...(e.extra || {}) });
      log('error', e);
      return send(res, 500, { error: 'Something went wrong. Nothing was saved.' });
    }
  }

  // Several cookies can be set on one response (the session and the Google login cookie).
  function addCookie(res, c) {
    const prev = res.getHeader?.('Set-Cookie');
    res.setHeader('Set-Cookie', prev ? [].concat(prev, c) : c);
  }
  function setCookie(res, token) {
    addCookie(res, `rw_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${12 * 3600}${secureCookies ? '; Secure' : ''}`);
  }
  function clearCookie(res) {
    addCookie(res, `rw_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureCookies ? '; Secure' : ''}`);
  }

  const server = createServer((req, res) => { handle(req, res).catch(e => { log('error', e); if (!res.headersSent) send(res, 500, { error: 'Server error.' }); }); });
  // Demo data never goes into a real Postgres database (Supabase): only SQLite or the in-memory test database.
  const seedAllowed = database?.driver !== 'pg';
  return { server, deps, seed: async () => {
    if (!seedAllowed) throw new Error('Refusing to load the fictional demo data into a Postgres database (DATABASE_URL). Use SQLite or RW_DB=pglite.');
    await seed(deps); properties.migrate(); if (verification) await verification.seed(deps); if (demo) await seedStaff(ops);
  }, close: () => new Promise(r => server.close(() => { db.close(); r(); })) };
}

// Demo staff for the admin console (demo mode only). Two people, so the two-person rule can be tried.
export const DEMO_STAFF = [
  { name: 'Morgan Hale', email: 'ops@rentwatch.example', password: 'admin-demo-2026-ops', roles: ['manager', 'rent', 'support'] },
  { name: 'Priya Shah', email: 'finance@rentwatch.example', password: 'admin-demo-2026-fin', roles: ['finance', 'reviewer', 'engineering'] },
];
async function seedStaff(ops) {
  for (const s of DEMO_STAFF) { try { await ops.addStaff(s, 'seed'); } catch { /* already there */ } }
  ops.openCase({ key: 'demo:report', type: 'payment_report', team: 'rent', priority: 'P1', title: 'Tenant reports a payment (FICTIONAL)', reason: 'Reported £350 paid on 17 December. Match independently verified funds before any credit.' });
  ops.openCase({ key: 'demo:dev', type: 'developer_access', team: 'developers', priority: 'P2', title: 'Developer access request (FICTIONAL)', reason: 'Fictional Homes Ltd (Director), planning granted. Verify incorporation and authority.' });
}

function publicUser(u) { return { id: u.id, name: u.name, email: u.email, role: u.role, verified: !!u.verified, tenancyId: u.tenancy_id || null }; }
function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function cookies(req) {
  return Object.fromEntries(String(req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, v.join('=')]));
}
function readBody(req, limit = 200e3) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new HttpError(413, 'Request too large.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
