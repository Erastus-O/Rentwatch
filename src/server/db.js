import { DatabaseSync } from 'node:sqlite';
import { openPg } from './pg.js';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const SCHEMA = `
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS orgs (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, owner_id TEXT, created_at INTEGER NOT NULL, is_test INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  role TEXT NOT NULL CHECK (role IN ('owner','tenant')),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pw_hash TEXT NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0,
  tenancy_id TEXT,
  terms_version TEXT, privacy_ack_at INTEGER,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL,
  totp_secret TEXT, totp_pending TEXT, totp_step INTEGER, last_seen_at INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tokens (
  hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('verify','reset','mfa')),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL, used_at INTEGER, attempts INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tenancies (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  status TEXT NOT NULL CHECK (status IN ('draft','active','referred','returned','archived')),
  rev INTEGER NOT NULL DEFAULT 1,
  doc TEXT NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS invites (
  hash TEXT PRIMARY KEY,
  tenancy_id TEXT NOT NULL REFERENCES tenancies(id),
  channel TEXT, expires_at INTEGER NOT NULL, used_at INTEGER, cancelled_at INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ledger (
  id TEXT PRIMARY KEY,
  tenancy_id TEXT NOT NULL REFERENCES tenancies(id),
  type TEXT NOT NULL CHECK (type IN ('charge','receipt','reversal','opening')),
  pence INTEGER NOT NULL,
  effective_date TEXT NOT NULL,
  period TEXT,
  ref TEXT, source TEXT, source_event TEXT,
  reverses TEXT REFERENCES ledger(id),
  note TEXT, actor TEXT,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ledger_one_charge_per_period ON ledger(tenancy_id, period) WHERE type = 'charge';
CREATE UNIQUE INDEX IF NOT EXISTS ledger_unique_source_event ON ledger(tenancy_id, source_event) WHERE source_event IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ledger_one_reversal ON ledger(reverses) WHERE reverses IS NOT NULL;
CREATE TABLE IF NOT EXISTS holds (
  id TEXT PRIMARY KEY,
  tenancy_id TEXT NOT NULL REFERENCES tenancies(id),
  type TEXT NOT NULL, reason TEXT NOT NULL,
  opened_at INTEGER NOT NULL, opened_by TEXT NOT NULL,
  cleared TEXT
);
CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  tenancy_id TEXT NOT NULL REFERENCES tenancies(id),
  version INTEGER NOT NULL,
  originator TEXT NOT NULL CHECK (originator IN ('owner','tenant')),
  extra INTEGER NOT NULL CHECK (extra > 0),
  first_date TEXT NOT NULL, review_date TEXT NOT NULL,
  status TEXT NOT NULL,
  baseline INTEGER, accepted_at TEXT, accepted_by TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (tenancy_id, version)
);
CREATE UNIQUE INDEX IF NOT EXISTS plans_one_current_agreement ON plans(tenancy_id) WHERE status = 'accepted';
CREATE TABLE IF NOT EXISTS audit (
  id TEXT PRIMARY KEY,
  org_id TEXT, tenancy_id TEXT,
  actor TEXT NOT NULL, text TEXT NOT NULL,
  vis TEXT NOT NULL CHECK (vis IN ('internal','shared')),
  entity_rev INTEGER, correlation_id TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_by_tenancy ON audit(tenancy_id, at);
CREATE TABLE IF NOT EXISTS outbox (
  id TEXT PRIMARY KEY,
  org_id TEXT, tenancy_id TEXT,
  kind TEXT NOT NULL, channel TEXT, recipient TEXT, subject TEXT, body TEXT,
  status TEXT NOT NULL CHECK (status IN ('queued','sent','delivered','failed','cancelled')),
  dedupe_key TEXT NOT NULL UNIQUE,
  attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, available_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  provider_id TEXT
);
CREATE TABLE IF NOT EXISTS subscriptions (
  org_id TEXT PRIMARY KEY REFERENCES orgs(id),
  state TEXT NOT NULL,
  trial_ends TEXT, period_end TEXT, grace_ends TEXT,
  price_version TEXT, provider_customer TEXT, provider_subscription TEXT, checkout_session TEXT,
  last_event_at INTEGER, last_event_id TEXT, plan TEXT, pending_plan TEXT
);
CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, date TEXT NOT NULL, amount INTEGER NOT NULL, status TEXT NOT NULL, provider_event TEXT
);
CREATE TABLE IF NOT EXISTS billing_events (
  id TEXT PRIMARY KEY, org_id TEXT, type TEXT NOT NULL, created INTEGER NOT NULL, received_at INTEGER NOT NULL, outcome TEXT
);
CREATE TABLE IF NOT EXISTS properties (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  doc TEXT NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS properties_org ON properties(org_id);
CREATE TABLE IF NOT EXISTS org_settings (
  org_id TEXT PRIMARY KEY REFERENCES orgs(id),
  doc TEXT NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  tenancy_id TEXT NOT NULL REFERENCES tenancies(id),
  user_id TEXT REFERENCES users(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL CHECK (method IN ('bank','card','bacs')),
  status TEXT NOT NULL CHECK (status IN ('pending','succeeded','failed','cancelled')),
  provider TEXT NOT NULL, provider_ref TEXT, failure TEXT, entry_id TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  provider_intent TEXT, fee INTEGER, checkout_url TEXT, fee_covered INTEGER, fee_transfer TEXT
);
CREATE INDEX IF NOT EXISTS payments_tenancy ON payments(tenancy_id, created_at);
-- A numbered receipt for every payment the tenant makes (in RentWatch or by the DWP).
CREATE TABLE IF NOT EXISTS receipts (
  id TEXT PRIMARY KEY, number TEXT NOT NULL, org_id TEXT NOT NULL, tenancy_id TEXT NOT NULL,
  payment_id TEXT, entry_id TEXT, amount INTEGER NOT NULL, method TEXT NOT NULL, paid_on TEXT NOT NULL,
  balance_after INTEGER NOT NULL, toward TEXT NOT NULL, landlord TEXT NOT NULL, address TEXT NOT NULL, tenant TEXT NOT NULL, ref TEXT,
  created_at INTEGER NOT NULL, UNIQUE (org_id, number)
);
CREATE INDEX IF NOT EXISTS receipts_tenancy ON receipts(tenancy_id, created_at);
-- Money the landlord moves from their wallet to their bank account.
CREATE TABLE IF NOT EXISTS withdrawals (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL CHECK (status IN ('sent','failed')),
  bank TEXT NOT NULL, arrives TEXT NOT NULL, idem TEXT UNIQUE, by_name TEXT,
  created_at INTEGER NOT NULL, provider_ref TEXT
);
CREATE INDEX IF NOT EXISTS withdrawals_org ON withdrawals(org_id, created_at);
-- A card payment the tenant's bank has disputed (a chargeback). The money is taken back while it is decided.
CREATE TABLE IF NOT EXISTS payment_disputes (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL UNIQUE REFERENCES payments(id),
  org_id TEXT NOT NULL, tenancy_id TEXT NOT NULL,
  amount INTEGER NOT NULL, reason TEXT, status TEXT NOT NULL CHECK (status IN ('open','won','lost')),
  fee INTEGER NOT NULL DEFAULT 0, hold_id TEXT, reversal_id TEXT,
  opened_at INTEGER NOT NULL, closed_at INTEGER
);
CREATE TABLE IF NOT EXISTS payment_events (
  id TEXT PRIMARY KEY, payment_id TEXT, received_at INTEGER NOT NULL, outcome TEXT
);
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  tenancy_id TEXT NOT NULL REFERENCES tenancies(id),
  kind TEXT NOT NULL,
  name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  data TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('current','superseded')),
  uploaded_by TEXT NOT NULL, created_at INTEGER NOT NULL, notified_at INTEGER
);
CREATE INDEX IF NOT EXISTS documents_tenancy ON documents(tenancy_id, kind, created_at);
-- Who opened a tenant's details (src/server/views.js): the landlord's organisation or RentWatch staff, never the tenant.
CREATE TABLE IF NOT EXISTS tenant_views (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, at INTEGER NOT NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('landlord','staff')), actor_id TEXT NOT NULL, actor_name TEXT NOT NULL, what TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS tenant_views_tenancy ON tenant_views(tenancy_id, at);
CREATE TABLE IF NOT EXISTS listings (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  status TEXT NOT NULL CHECK (status IN ('draft','live','let','withdrawn')),
  doc TEXT NOT NULL, photo TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, published_at INTEGER
);
CREATE INDEX IF NOT EXISTS listings_status ON listings(status, published_at);
-- Photos of an advertised home, in display order; the first is the cover.
CREATE TABLE IF NOT EXISTS listing_photos (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES listings(id),
  pos INTEGER NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS listing_photos_order ON listing_photos(listing_id, pos);
CREATE TABLE IF NOT EXISTS enquiries (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES listings(id),
  org_id TEXT NOT NULL,
  user_id TEXT REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('enquiry','viewing')),
  name TEXT NOT NULL, email TEXT, phone TEXT, message TEXT NOT NULL, preferred TEXT,
  status TEXT NOT NULL CHECK (status IN ('new','replied','closed')),
  reply TEXT, replied_at INTEGER, created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS enquiries_once ON enquiries(listing_id, user_id) WHERE user_id IS NOT NULL AND status != 'closed';
-- Viewings booked by renters in the slots a landlord opened for a listing.
CREATE TABLE IF NOT EXISTS viewing_bookings (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES listings(id),
  org_id TEXT NOT NULL,
  start_at TEXT NOT NULL, mins INTEGER NOT NULL,
  name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT, note TEXT, user_id TEXT, source TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('booked','attended','no_show','cancelled')),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, cancel_reason TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS viewing_slot_once ON viewing_bookings(listing_id, start_at) WHERE status = 'booked';
CREATE INDEX IF NOT EXISTS viewing_listing ON viewing_bookings(listing_id, start_at);
-- Email alerts for new homes, from the website's search. Confirmed by email before anything is sent.
CREATE TABLE IF NOT EXISTS search_alerts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL, query TEXT NOT NULL, label TEXT NOT NULL,
  frequency TEXT NOT NULL CHECK (frequency IN ('instant','daily','weekly')),
  token_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','active','stopped')),
  sent_ids TEXT NOT NULL, last_sent_at INTEGER,
  created_at INTEGER NOT NULL, confirmed_at INTEGER, stopped_at INTEGER
);
CREATE INDEX IF NOT EXISTS search_alerts_email ON search_alerts(email, status);
CREATE INDEX IF NOT EXISTS search_alerts_token ON search_alerts(token_hash);
-- Inventory companies asking to join RentWatch's clerk panel, from the public website.
CREATE TABLE IF NOT EXISTS partner_applications (
  id TEXT PRIMARY KEY,
  company TEXT NOT NULL, contact TEXT NOT NULL, email TEXT NOT NULL, phone TEXT,
  doc TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('new','reviewing','approved','declined')),
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS partner_once ON partner_applications(email) WHERE status IN ('new','reviewing');
CREATE TABLE IF NOT EXISTS idempotency (
  user_id TEXT NOT NULL, key TEXT NOT NULL, route TEXT NOT NULL,
  status INTEGER NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, key)
);
`;

// SQLite by default (local runs, the demo build). Postgres when a driver is given: 'pg' with a DATABASE_URL (Supabase in
// production) or 'pglite' (in-memory Postgres, for running the test suite against the production dialect).
export function openDb(file = ':memory:', { driver = null, url = null } = {}) {
  if (driver === 'pg' || driver === 'pglite') {
    const db = openPg({ driver, url });
    db.exec(SCHEMA);
    // Columns added after the first Supabase schema.
    db.exec('ALTER TABLE outbox ADD COLUMN IF NOT EXISTS provider_id TEXT');
    for (const c of ['totp_secret TEXT', 'totp_pending TEXT', 'totp_step BIGINT', 'last_seen_at BIGINT']) db.exec(`ALTER TABLE users ADD COLUMN IF NOT EXISTS ${c}`);
    // Admin platform (Session A, 31 Dec 2026): test accounts are left out of analytics.
    db.exec('ALTER TABLE orgs ADD COLUMN IF NOT EXISTS is_test BIGINT NOT NULL DEFAULT 0');
    return db;
  }
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  migrate(db);
  return wrap(db);
}

// Small in-place migrations for databases created by earlier builds.
function migrate(db) {
  // Payments gained Bacs Direct Debit and Stripe's references and actual fee; withdrawals a Stripe payout reference.
  const pay = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payments'`).get();
  if (pay && !String(pay.sql).includes("'bacs'")) {
    db.exec(`BEGIN;
      DROP INDEX IF EXISTS payments_tenancy;
      ALTER TABLE payments RENAME TO payments_old;
      CREATE TABLE payments (
        id TEXT PRIMARY KEY, org_id TEXT NOT NULL, tenancy_id TEXT NOT NULL REFERENCES tenancies(id), user_id TEXT REFERENCES users(id),
        amount INTEGER NOT NULL CHECK (amount > 0), method TEXT NOT NULL CHECK (method IN ('bank','card','bacs')),
        status TEXT NOT NULL CHECK (status IN ('pending','succeeded','failed','cancelled')),
        provider TEXT NOT NULL, provider_ref TEXT, failure TEXT, entry_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        provider_intent TEXT, fee INTEGER, checkout_url TEXT);
      INSERT INTO payments (id, org_id, tenancy_id, user_id, amount, method, status, provider, provider_ref, failure, entry_id, created_at, updated_at)
        SELECT id, org_id, tenancy_id, user_id, amount, method, status, provider, provider_ref, failure, entry_id, created_at, updated_at FROM payments_old;
      DROP TABLE payments_old;
      CREATE INDEX payments_tenancy ON payments(tenancy_id, created_at);
      COMMIT;`);
  }
  const wd = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'withdrawals'`).get();
  if (wd && !String(wd.sql).includes('provider_ref')) db.exec('ALTER TABLE withdrawals ADD COLUMN provider_ref TEXT');
  // Plans: Basic or Premium once paid (the trial has none), the plan chosen at checkout, and the fee RentWatch covers.
  const subCols = db.prepare(`PRAGMA table_info(subscriptions)`).all().map(c => c.name);
  const userCols = db.prepare(`PRAGMA table_info(users)`).all().map(c => c.name);
  for (const c of ['totp_secret', 'totp_pending', 'totp_step']) if (!userCols.includes(c)) db.exec(`ALTER TABLE users ADD COLUMN ${c} ${c === 'totp_step' ? 'INTEGER' : 'TEXT'}`);
  // Admin platform (Session A, 31 Dec 2026): when a person was last seen (at most hourly), and test accounts.
  if (!userCols.includes('last_seen_at')) db.exec('ALTER TABLE users ADD COLUMN last_seen_at INTEGER');
  const orgCols = db.prepare(`PRAGMA table_info(orgs)`).all().map(c => c.name);
  if (!orgCols.includes('is_test')) db.exec('ALTER TABLE orgs ADD COLUMN is_test INTEGER NOT NULL DEFAULT 0');
  const obCols = db.prepare(`PRAGMA table_info(outbox)`).all().map(c => c.name);
  if (!obCols.includes('provider_id')) db.exec('ALTER TABLE outbox ADD COLUMN provider_id TEXT');
  if (!subCols.includes('plan')) db.exec('ALTER TABLE subscriptions ADD COLUMN plan TEXT');
  if (!subCols.includes('pending_plan')) db.exec('ALTER TABLE subscriptions ADD COLUMN pending_plan TEXT');
  const payCols = db.prepare(`PRAGMA table_info(payments)`).all().map(c => c.name);
  if (!payCols.includes('fee_covered')) db.exec('ALTER TABLE payments ADD COLUMN fee_covered INTEGER');
  if (!payCols.includes('fee_transfer')) db.exec('ALTER TABLE payments ADD COLUMN fee_transfer TEXT');
  // Documents gained more kinds (now checked in code, not by a CHECK) and a record of when the tenant was told.
  // SQLite can't alter a CHECK, so rebuild the table.
  const d = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'documents'`).get();
  if (d && !String(d.sql).includes('notified_at')) {
    db.exec(`BEGIN;
      DROP INDEX IF EXISTS documents_tenancy;
      ALTER TABLE documents RENAME TO documents_old;
      CREATE TABLE documents (
        id TEXT PRIMARY KEY, org_id TEXT NOT NULL, tenancy_id TEXT NOT NULL REFERENCES tenancies(id), kind TEXT NOT NULL,
        name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, data TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('current','superseded')), uploaded_by TEXT NOT NULL, created_at INTEGER NOT NULL, notified_at INTEGER);
      INSERT INTO documents (id, org_id, tenancy_id, kind, name, mime, size, data, status, uploaded_by, created_at)
        SELECT id, org_id, tenancy_id, kind, name, mime, size, data, status, uploaded_by, created_at FROM documents_old;
      DROP TABLE documents_old;
      CREATE INDEX documents_tenancy ON documents(tenancy_id, kind, created_at);
      COMMIT;`);
  }
  // Listings used to hold one photo in their own row; move it into listing_photos as the cover.
  const old = db.prepare('SELECT id, photo, updated_at FROM listings WHERE photo IS NOT NULL').all();
  for (const r of old) {
    db.prepare('INSERT INTO listing_photos (id, listing_id, pos, data, created_at) VALUES (?,?,?,?,?)').run('lp_' + r.id, r.id, 0, r.photo, r.updated_at);
    db.prepare('UPDATE listings SET photo = NULL WHERE id = ?').run(r.id);
  }
}

function wrap(db) {
  const cache = new Map();
  const stmt = sql => { let s = cache.get(sql); if (!s) { s = db.prepare(sql); cache.set(sql, s); } return s; };
  let depth = 0;
  return {
    raw: db,
    get: (sql, ...a) => stmt(sql).get(...a),
    all: (sql, ...a) => stmt(sql).all(...a),
    run: (sql, ...a) => stmt(sql).run(...a),
    exec: sql => db.exec(sql),
    // Serialises a unit of work. Handlers are synchronous inside, so no other request can interleave.
    tx(fn) {
      if (depth > 0) return fn();
      depth++;
      db.exec('BEGIN IMMEDIATE');
      try { const r = fn(); db.exec('COMMIT'); return r; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
      finally { depth--; }
    },
    close: () => db.close(),
  };
}

export function wipe(db) {
  db.exec(`DELETE FROM idempotency; DELETE FROM billing_events; DELETE FROM invoices; DELETE FROM subscriptions;
    DELETE FROM viewing_bookings; DELETE FROM search_alerts; DELETE FROM partner_applications; DELETE FROM documents; DELETE FROM tenant_views; DELETE FROM payment_events; DELETE FROM receipts; DELETE FROM payment_disputes; DELETE FROM withdrawals; DELETE FROM payments; DELETE FROM org_settings; DELETE FROM properties; DELETE FROM enquiries; DELETE FROM listing_photos; DELETE FROM listings; DELETE FROM outbox; DELETE FROM audit; DELETE FROM plans; DELETE FROM holds; DELETE FROM ledger; DELETE FROM invites;
    DELETE FROM tokens; DELETE FROM sessions; DELETE FROM users; DELETE FROM tenancies; DELETE FROM orgs;`);
}
