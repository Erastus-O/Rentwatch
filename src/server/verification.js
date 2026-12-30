// Tenant verification before letting (src/shared/verification.js; Founder decisions 28 Dec 2026; CLO DPIA 28 Dec 2026
// conditions C1-C15). For invited tenants of the main landlord and tenant platform; it does not need Lettings.
//
// Runs only when the release area 'verification' is not held back AND a document key is configured (VERIFY_DOC_KEY;
// demo mode has a local stand-in). Otherwise createApp builds nothing: no tables, no routes, no tickbox, and invited
// tenants join exactly as before.
//
// Data protection:
//   - documents are sealed with envelope encryption: each file has its own random key, wrapped with a key derived
//     from VERIFY_DOC_KEY (never APP_SECRET, which the website project shares; C1). Removing a document destroys its
//     wrapped key. Answers, messages, reports and reference records are sealed with the same derived key;
//   - uploads: PDF, JPEG or PNG only, checked by their bytes; image metadata (EXIF, XMP, text chunks, comments) is
//     stripped before storing (C10). There is no malware scanner and PDFs are stored as uploaded (TODO before
//     production: scanning, or server-side rendering);
//   - who can open documents: the tenant (after an emailed code, C2), the owner of the landlord organisation (C11),
//     and operations staff with a recorded reason and a second person's time-limited approval; staff can never open
//     Right to Rent copies. Every view is logged and the tenant sees the log;
//   - Right to Rent is never "verified" by RentWatch: the landlord records the route, the result and the date for every
//     adult; the share code is deleted when the landlord records the tenant's check (C4, C6);
//   - retention: retentionSweep follows TV_RETENTION, inert until the Founder approves it, paused by a legal hold (C12).
//
// Identity by Stripe Identity (Founder decision 28 Dec 2026, TEST MODE ONLY; src/server/identity-stripe.js; CLO DPIA
// addendum 1): when the adapter runs here and the landlord asked for it, the tenant's Identity step offers Stripe's
// hosted document and live-selfie check after the consent screen (7A: separate, unticked, versioned), with "Use another
// way" (upload and landlord review, 7B) of equal standing at every point. tv_identity keeps the session id, status, last
// error code (tenant only), document type (never shown to the landlord), verified-at, name and date-of-birth match
// booleans and the consent record (given, declined, withdrawn). Never the issuing country or anything else Stripe
// returns. redactionSweep asks Stripe to redact sessions (IDENTITY_SETTINGS.redaction). Never a Right to Rent check.
// Without the adapter the Identity step is today's upload flow.
import { createHash, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { uid, sha256, bad, notFound, conflict, HttpError } from './repo.js';
import { hashPassword } from './auth.js';
import { newTenancyDoc, setupStep } from './commands.js';
import { simplePdf } from './pdf.js';
import { now, T0, addDays, gbp, fD, contactRestricted, TERMS_VERSION } from '../shared/domain.js';
import * as V from '../shared/verification.js';
import { pickSession, nameMatches, dobMatches } from './identity-stripe.js';
import { makeJourney, JOURNEY_SCHEMA, JOURNEY_TABLES, firstDueFor } from './verification-journey.js';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS tv_checks (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, kind TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('draft','submitted')),
  answers TEXT NOT NULL, review TEXT CHECK (review IN ('verified','disputed','requested')), review_note TEXT, review_by TEXT, review_at INTEGER,
  verified_gross INTEGER, landlord_record TEXT, notice_version TEXT, privacy_version TEXT,
  updated_at INTEGER NOT NULL, created_at INTEGER NOT NULL, UNIQUE (tenancy_id, kind)
);
CREATE TABLE IF NOT EXISTS tv_documents (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, check_kind TEXT NOT NULL, evidence_type TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL,
  size INTEGER NOT NULL, data TEXT, wrapped_key TEXT, redacted INTEGER NOT NULL DEFAULT 0, health INTEGER NOT NULL DEFAULT 0,
  notice_version TEXT, status TEXT NOT NULL CHECK (status IN ('current','removed','deleted')), uploaded_by TEXT NOT NULL, created_at INTEGER NOT NULL, removed_at INTEGER
);
CREATE INDEX IF NOT EXISTS tv_documents_tenancy ON tv_documents(tenancy_id, check_kind, status);
CREATE TABLE IF NOT EXISTS tv_reports (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, version INTEGER NOT NULL, hash TEXT NOT NULL, content TEXT NOT NULL,
  created_at INTEGER NOT NULL, superseded_at INTEGER, UNIQUE (tenancy_id, version)
);
CREATE TABLE IF NOT EXISTS tv_decisions (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, report_version INTEGER, outcome TEXT NOT NULL CHECK (outcome IN ('APPROVE','REQUEST_EVIDENCE','CONDITIONAL','DECLINE','LAPSE')),
  reasons TEXT NOT NULL, explanation TEXT NOT NULL, detail TEXT, by_name TEXT NOT NULL, by_user TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tv_decisions_tenancy ON tv_decisions(tenancy_id, at);
CREATE TABLE IF NOT EXISTS tv_rtr (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, person TEXT NOT NULL, method TEXT NOT NULL, result TEXT NOT NULL, checked_on TEXT NOT NULL,
  permission_ends TEXT, follow_up TEXT, original_seen INTEGER NOT NULL DEFAULT 0, reminded TEXT, by_name TEXT NOT NULL, by_user TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tv_messages (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, side TEXT NOT NULL CHECK (side IN ('landlord','tenant','system')), text TEXT NOT NULL, kind TEXT, at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tv_access (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, document_id TEXT, action TEXT NOT NULL, actor_type TEXT NOT NULL CHECK (actor_type IN ('tenant','landlord','staff')),
  actor_id TEXT NOT NULL, actor_name TEXT NOT NULL, reason TEXT, at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tv_access_tenancy ON tv_access(tenancy_id, at);
CREATE TABLE IF NOT EXISTS tv_stepups (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tv_staff_grants (
  id TEXT PRIMARY KEY, staff_id TEXT NOT NULL, tenancy_id TEXT NOT NULL, action_id TEXT NOT NULL UNIQUE, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tv_identity (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, seq INTEGER NOT NULL, provider TEXT NOT NULL, session_id TEXT UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('created','requires_input','processing','verified','canceled','declined')),
  last_error TEXT, document_type TEXT, name_match INTEGER, dob_match INTEGER, verified_at INTEGER, final_at INTEGER,
  consent_version TEXT, consent_at INTEGER, declined_at INTEGER, withdrawn_at INTEGER, redaction_requested_at INTEGER, redacted_at INTEGER,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tv_identity_tenancy ON tv_identity(tenancy_id, seq);
CREATE TABLE IF NOT EXISTS tv_deletions (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, item TEXT NOT NULL, count INTEGER NOT NULL, rule TEXT NOT NULL, at INTEGER NOT NULL
);
${JOURNEY_SCHEMA}`;
const TABLES = ['tv_checks', 'tv_documents', 'tv_reports', 'tv_decisions', 'tv_rtr', 'tv_messages', 'tv_access', 'tv_stepups', 'tv_staff_grants', 'tv_identity', 'tv_deletions', ...JOURNEY_TABLES];

// A fictional tenant part-way through verification, for the demo.
export const DEMO_VERIFY = { email: 'riley.morgan@example.com', password: 'tenant-verify-2026', name: 'Riley Morgan' };
// A fictional tenant of the full journey (landlord set-up), at the landlord-report stage, for the demo.
export const DEMO_JOURNEY = { email: 'avery.quinn@example.com', password: 'tenant-journey-2026', firstName: 'Avery', lastName: 'Quinn' };
// Local and test runs only: a stand-in document key. Real deployments need VERIFY_DOC_KEY.
export const DEMO_DOC_KEY = 'local-demo-only-verification-document-key';

/* ---------- sealing (C1) ---------- */
export function makeDocSealer(secret) {
  if (!secret || String(secret).length < 16) throw new Error('VERIFY_DOC_KEY must be at least 16 characters.');
  const kek = createHash('sha256').update('rentwatch-tenant-verification:' + secret).digest();
  const enc = (key, buf) => { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv); const e = Buffer.concat([c.update(buf), c.final()]); return Buffer.concat([iv, c.getAuthTag(), e]).toString('base64'); };
  const dec = (key, b64) => { const b = Buffer.from(b64, 'base64'); const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]); };
  return {
    seal: v => 'tv1:' + enc(kek, Buffer.from(JSON.stringify(v ?? null), 'utf8')),
    open: s => (typeof s === 'string' && s.startsWith('tv1:') ? JSON.parse(dec(kek, s.slice(4)).toString('utf8')) : null),
    // Envelope: a random key per document, wrapped with the key-encryption key.
    sealFile: buf => { const dek = randomBytes(32); return { data: enc(dek, buf), wrapped: enc(kek, dek) }; },
    openFile: (data, wrapped) => dec(dec(kek, wrapped), data),
  };
}

/* ---------- uploads (C10) ---------- */
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export function sniff(buf) {
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(PNG_SIG)) return 'image/png';
  return null;
}
// Removes metadata from images without re-encoding them (no image library is installed; re-encoding would need a new
// dependency and CEO approval). JPEG: drops APP1 (EXIF, XMP), APP3-APP13, APP15 and comments; keeps APP0 (JFIF),
// APP2 (colour profile) and APP14 (Adobe colour transform). PNG: keeps only the chunks needed to draw the picture.
// Returns null if the file is malformed.
export function stripMetadata(buf, mime) {
  try {
    if (mime === 'image/jpeg') {
      const out = [buf.subarray(0, 2)];
      let i = 2;
      while (i < buf.length) {
        if (buf[i] !== 0xff) return null;
        const m = buf[i + 1];
        if (m === 0xda) { out.push(buf.subarray(i)); return Buffer.concat(out); } // start of scan: the rest is picture data
        if (m === 0xd9) { out.push(buf.subarray(i, i + 2)); return Buffer.concat(out); }
        if (m >= 0xd0 && m <= 0xd7) { out.push(buf.subarray(i, i + 2)); i += 2; continue; }
        const len = buf.readUInt16BE(i + 2);
        if (len < 2 || i + 2 + len > buf.length) return null;
        const drop = m === 0xfe || (m >= 0xe1 && m <= 0xef && m !== 0xe2 && m !== 0xee);
        if (!drop) out.push(buf.subarray(i, i + 2 + len));
        i += 2 + len;
      }
      return null;
    }
    if (mime === 'image/png') {
      const KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'bKGD', 'pHYs']);
      const out = [PNG_SIG];
      let i = 8, end = false;
      while (i + 12 <= buf.length) {
        const len = buf.readUInt32BE(i), type = buf.subarray(i + 4, i + 8).toString('latin1');
        if (i + 12 + len > buf.length) return null;
        if (KEEP.has(type)) out.push(buf.subarray(i, i + 12 + len));
        i += 12 + len;
        if (type === 'IEND') { end = true; break; }
      }
      return end ? Buffer.concat(out) : null;
    }
    return buf;
  } catch { return null; }
}
const EXT = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png' };
const cleanName = (name, mime) => {
  const base = String(name || 'document').split(/[\\/]/).pop().replace(/[\x00-\x1f"<>|:*?]/g, '').trim().slice(0, 100) || 'document';
  return base.toLowerCase().endsWith(EXT[mime]) || (mime === 'image/jpeg' && /\.jpe?g$/i.test(base)) ? base : base.replace(/\.[a-z0-9]{1,5}$/i, '') + EXT[mime];
};

/* ---------- provider adapters (C15): live adapters are interfaces only, never registered, never reachable ----------
   The one exception is Stripe Identity in TEST MODE (src/server/identity-stripe.js, Founder decision 28 Dec 2026),
   passed in as `identity`; the live identity adapter below still refuses. */
export const PROVIDERS = Object.freeze({
  identity: Object.freeze({ name: 'identity, live (for example Stripe Identity in live mode)', live: () => V.LIVE.identity_provider_live, start() { throw new Error('No identity provider is enabled. Contracts and approval are needed first.'); } }),
  openBanking: Object.freeze({ name: 'Open Banking (for example TrueLayer or Plaid)', live: () => V.LIVE.open_banking_live, start() { throw new Error('No Open Banking provider is enabled. Contracts and approval are needed first.'); } }),
  credit: Object.freeze({ name: 'credit reference (for example Experian or Equifax)', live: () => V.LIVE.credit_provider_live, start() { throw new Error('No credit reference provider is enabled. Contracts and approval are needed first.'); } }),
});

const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));
const FINAL = ['approved', 'agreed', 'signed', 'released'];
const STEPUP_MS = 15 * 60e3;
const GRANT_MAX_HOURS = 24;

export function makeVerification(db, { repo, ops, outbox, auth, billing, docKey, demo = false, clock = now, appLink = h => `/app#${h}`, ctxFor, identity = null, identitySettings = V.IDENTITY_SETTINGS, stripe = null, stripeKey = '', appUrl = '', journeyAdapters = {}, payments = null, settings = null }) {
  const S = makeDocSealer(docKey);
  db.exec(SCHEMA);
  // A staff member opening verification documents needs a second person's approval, for a limited time (C11).
  ops.extend({ actions: { verification_access: ['manager', 'compliance'] } });
  ops.onApproved('verification_access', p => {
    const hours = Math.min(Math.max(Number(p.hours) || 1, 1), GRANT_MAX_HOURS);
    db.run('INSERT INTO tv_staff_grants (id, staff_id, tenancy_id, action_id, expires_at, created_at) VALUES (?,?,?,?,?,?)', uid(), p.staffId, p.tenancyId, p.actionId || uid(), clock() + hours * 36e5, clock());
    return { granted: true, hours };
  });

  /* ---------- reading ---------- */
  const rowOf = r => r && ({ kind: r.kind, state: r.state, answers: S.open(r.answers) || {}, review: r.review || null, reviewNote: r.review_note || '', reviewBy: r.review_by || null, reviewAt: r.review_at || null,
    verifiedGross: r.verified_gross ?? null, landlordRecord: r.landlord_record ? S.open(r.landlord_record) : null, noticeVersion: r.notice_version, updatedAt: r.updated_at });
  const rowsOf = tid => Object.fromEntries(db.all('SELECT * FROM tv_checks WHERE tenancy_id = ?', tid).map(r => [r.kind, rowOf(r)]));
  const docMeta = d => ({ id: d.id, check: d.check_kind, type: d.evidence_type, evidence: V.evidenceLabel(d.check_kind, d.evidence_type), name: d.name, mime: d.mime, size: d.size, redacted: !!d.redacted, health: !!d.health, by: d.uploaded_by, at: d.created_at });
  const docsOf = tid => db.all(`SELECT id, check_kind, evidence_type, name, mime, size, redacted, health, uploaded_by, created_at FROM tv_documents WHERE tenancy_id = ? AND status = 'current' ORDER BY created_at`, tid).map(docMeta);
  const rtrOf = tid => db.all('SELECT * FROM tv_rtr WHERE tenancy_id = ? ORDER BY at', tid).map(r => ({ id: r.id, person: r.person, method: r.method, result: r.result, checkedOn: r.checked_on, permissionEnds: r.permission_ends, followUp: r.follow_up, originalSeen: !!r.original_seen, by: r.by_name, at: r.at }));
  const messagesOf = tid => db.all('SELECT * FROM tv_messages WHERE tenancy_id = ? ORDER BY at', tid).map(m => ({ id: m.id, side: m.side, kind: m.kind, text: S.open(m.text), at: m.at }));
  const currentReport = tid => { const r = db.get('SELECT * FROM tv_reports WHERE tenancy_id = ? AND superseded_at IS NULL ORDER BY version DESC LIMIT 1', tid); return r ? { id: r.id, version: r.version, createdAt: r.created_at, content: S.open(r.content) } : null; };
  const decisionsOf = tid => db.all('SELECT * FROM tv_decisions WHERE tenancy_id = ? ORDER BY at', tid).map(d => ({ id: d.id, reportVersion: d.report_version, outcome: d.outcome, reasons: JSON.parse(d.reasons), explanation: S.open(d.explanation), detail: d.detail ? S.open(d.detail) : null, by: d.by_name, at: d.at }));
  const accessOf = tid => db.all('SELECT * FROM tv_access WHERE tenancy_id = ? ORDER BY at DESC LIMIT 200', tid).map(a => ({ action: a.action, document: a.document_id, who: a.actor_type === 'staff' ? 'RentWatch operations' : a.actor_type === 'landlord' ? 'Your landlord' : 'You', name: a.actor_name, type: a.actor_type, reason: a.reason, at: a.at }));
  // The landlord's and staff's lines of the access log, in the tenant's Audit log words (src/server/views.js merges them).
  const viewsOf = tid => {
    const t = repo.load(String(tid)), o = optsFor(t);
    return db.all(`SELECT a.*, d.name AS doc_name, d.check_kind, d.evidence_type FROM tv_access a LEFT JOIN tv_documents d ON d.id = a.document_id WHERE a.tenancy_id = ? AND a.actor_type <> 'tenant' ORDER BY a.at DESC LIMIT 200`, String(tid)).map(a => ({
      at: a.at, role: a.actor_type, actorId: a.actor_id, actorName: a.actor_name,
      what: a.action === 'summary.view' ? 'Opened the summary of your checks'
        : a.action.startsWith('answers.view:') ? `Opened your answers: ${V.checkLabel(a.action.slice(13), o)}`
        : a.action === 'document.view' ? `Opened a document from your checks${a.doc_name ? `: ${a.doc_name}` : ''}`
        : 'Opened your checks',
    }));
  };
  const logAccess = (tid, action, actorType, actorId, actorName, { doc = null, reason = null } = {}) =>
    db.run('INSERT INTO tv_access (id, tenancy_id, document_id, action, actor_type, actor_id, actor_name, reason, at) VALUES (?,?,?,?,?,?,?,?,?)', uid(), tid, doc, action, actorType, actorId, actorName, reason, clock());
  // Stripe Identity: on for a tenancy when the adapter runs here and the landlord asked for it.
  const stripeOn = t => !!(identity && t?.verify?.stripeIdentity);
  // The full journey (landlord set-up tenancies) changes which checks are asked and how (src/shared/verification.js).
  const optsFor = t => ({ stripeIdentity: stripeOn(t), ...(t?.verify?.flow === V.FLOW_FULL ? { flow: V.FLOW_FULL, requireGuarantor: !!t.verify.requireGuarantor, condition: t.verify.condition || null } : {}) });
  const idRow = r => r && ({ id: r.id, tenancyId: r.tenancy_id, sessionId: r.session_id, status: r.status, lastError: r.last_error, documentType: r.document_type,
    nameMatch: r.name_match == null ? null : !!r.name_match, dobMatch: r.dob_match == null ? null : !!r.dob_match, verifiedAt: r.verified_at, finalAt: r.final_at,
    consentVersion: r.consent_version, consentAt: r.consent_at, declinedAt: r.declined_at, withdrawnAt: r.withdrawn_at, redactionRequestedAt: r.redaction_requested_at, redactedAt: r.redacted_at, createdAt: r.created_at, updatedAt: r.updated_at });
  // The latest Stripe session for a tenancy (decline-only records have no session).
  const latestSession = tid => idRow(db.get('SELECT * FROM tv_identity WHERE tenancy_id = ? AND session_id IS NOT NULL ORDER BY seq DESC LIMIT 1', tid));
  const nextSeq = tid => (db.get('SELECT MAX(seq) AS n FROM tv_identity WHERE tenancy_id = ?', tid)?.n || 0) + 1;
  const identityAnswers = tid => { const r = db.get(`SELECT answers FROM tv_checks WHERE tenancy_id = ? AND kind = 'identity'`, tid); return r ? S.open(r.answers) || {} : {}; };
  const message = (tid, side, text, kind = null) => db.run('INSERT INTO tv_messages (id, tenancy_id, side, text, kind, at) VALUES (?,?,?,?,?,?)', uid(), tid, side, S.seal(text), kind, clock());

  /* ---------- access ---------- */
  // The landlord side is the organisation's owner (C11).
  function forOwner(user, tid) {
    if (user?.role !== 'owner') throw notFound();
    const r = db.get('SELECT t.org_id, o.owner_id FROM tenancies t JOIN orgs o ON o.id = t.org_id WHERE t.id = ?', String(tid));
    if (!r || r.org_id !== user.org_id || r.owner_id !== user.id) throw notFound();
    const t = repo.load(tid);
    if (!V.held(t)) throw notFound();
    return t;
  }
  function forTenant(user) {
    if (user?.role !== 'tenant' || !user.tenancy_id) throw notFound();
    const t = repo.load(user.tenancy_id);
    if (!t || !V.held(t) || t.tenantUser !== user.id) throw notFound();
    return t;
  }

  /* ---------- report ---------- */
  const tenantNameOf = t => t.tenant.name;
  function reportInputs(t) {
    const rows = rowsOf(t.id);
    // The landlord's neutral Stripe line only (addendum 7D): no error, document type, issuing country or score.
    const idv = stripeOn(t) ? V.identityLandlordView(latestSession(t.id), { declined: rows.identity?.answers?.method === 'upload' && !!rows.identity?.answers?.declinedStripe }) : null;
    return { rent: t.rent, tenantName: tenantNameOf(t), rows, docs: docsOf(t.id).map(d => ({ id: d.id, check: d.check, type: d.type, name: d.name, at: d.at })), rtr: rtrOf(t.id), adultCount: t.verify.adultCount || 0, condition: t.verify.condition || null, reference: rows.reference?.landlordRecord || null,
      identity: idv, stripeIdentity: stripeOn(t), ...(t.verify.flow === V.FLOW_FULL ? { flow: V.FLOW_FULL, requireGuarantor: !!t.verify.requireGuarantor } : {}) };
  }
  // A new version whenever the content changes; earlier decisions then refer to a stale version.
  function refreshReport(t) {
    if (!t.verify.reportStarted) return null;
    const content = V.buildReport(reportInputs(t));
    const hash = sha256(JSON.stringify(content));
    const cur = db.get('SELECT * FROM tv_reports WHERE tenancy_id = ? AND superseded_at IS NULL ORDER BY version DESC LIMIT 1', t.id);
    if (cur && cur.hash === hash) return cur.version;
    const version = (cur?.version || 0) + 1;
    if (cur) db.run('UPDATE tv_reports SET superseded_at = ? WHERE id = ?', clock(), cur.id);
    db.run('INSERT INTO tv_reports (id, tenancy_id, version, hash, content, created_at) VALUES (?,?,?,?,?,?)', uid(), t.id, version, hash, S.seal(content), clock());
    t.verify.reportVersion = version;
    return version;
  }

  /* ---------- telling people (existing outbox; nothing sensitive in an email) ---------- */
  function tellTenant(t, subject, body, key) {
    const u = t.tenantUser && db.get('SELECT email FROM users WHERE id = ?', t.tenantUser);
    message(t.id, 'system', `${subject}. ${body}`, 'notice');
    if (u && !contactRestricted(t)) outbox.enqueue({ orgId: t.orgId, tid: t.id, kind: 'verification', channel: 'email', recipient: u.email, subject, body: `${body}\n\nOpen RentWatch to see it:\n${appLink('signin')}`, dedupe: 'tv:' + key });
  }
  function tellLandlord(t, subject, body, key) {
    const o = db.get('SELECT u.email FROM orgs o JOIN users u ON u.id = o.owner_id WHERE o.id = ?', t.orgId);
    if (o) outbox.enqueue({ orgId: t.orgId, tid: t.id, kind: 'verification', channel: 'email', recipient: o.email, subject, body: `${body}\n\nOpen RentWatch to see it:\n${appLink('signin')}`, dedupe: 'tv:' + key });
  }
  const auditT = (t, actor, text, vis = 'internal') => repo.audit({ orgId: t.orgId, tid: t.id, actor, text, vis, rev: t.rev });
  // The full tenant journey (src/server/verification-journey.js): deposit, agreement, credit check, assessment, activation.
  const J = makeJourney(db, { S, repo, outbox, clock, demo, forTenant, forOwner, rowsOf, currentReport, refreshReport: t => refreshReport(t), reportInputs: t => reportInputs(t), tellTenant, tellLandlord, auditT, message, ctxFor,
    payments, settings, billing, ...journeyAdapters });

  /* ---------- views ---------- */
  function checksView(t, rows, docs, { tenant }) {
    const answers = Object.fromEntries(Object.entries(rows).map(([k, r]) => [k, r.answers]));
    const o = optsFor(t);
    return V.orderedChecks(o).filter(([k]) => V.isShown(k, answers, t.verify.condition, o) || (!V.isFull(o) && rows[k])).map(([kind]) => {
      const label = V.checkLabel(kind, o);
      const row = rows[kind], d = docs.filter(x => x.check === kind), required = V.isRequired(kind, answers, t.verify.condition, o);
      const status = kind === 'right_to_rent' ? (row?.state === 'submitted' ? 'submitted' : 'missing') : V.checkStatus(row, required);
      return { kind, label, required, state: row?.state || 'not_started', status, review: row?.review || null, reviewNote: row?.reviewNote || '', missing: V.missingFor(kind, row?.answers || {}, d.length, o),
        docCount: d.length, evidence: V.evidenceTypes(kind, o).length > 0, ...(tenant ? { answers: row?.answers || {}, documents: d, evidenceTypes: V.evidenceTypes(kind, o) } : {}), notice: V.notices(o)[kind] || null };
    });
  }
  function lastDecision(tid) { const all = decisionsOf(tid); return all[all.length - 1] || null; }
  function tenantState(t, user) {
    const rows = rowsOf(t.id), docs = docsOf(t.id), d = lastDecision(t.id);
    const stepUp = !!db.get('SELECT id FROM tv_stepups WHERE user_id = ? AND expires_at > ?', user.id, clock());
    const ref = rows.reference?.landlordRecord;
    return {
      stage: t.verify.stage, notices: V.notices(optsFor(t)), noticeVersion: V.NOTICE_VERSION, checks: checksView(t, rows, docs, { tenant: true }), journey: J.tenantView(t),
      condition: t.verify.condition || null, deadline: t.verify.deadline || null, reviewOpen: !!t.verify.reviewOpen,
      decision: d ? { outcome: d.outcome, reasons: d.reasons.map(c => ({ code: c, label: V.reasonLabel(c) })), explanation: d.explanation, at: d.at,
        reviewRoute: ['DECLINE', 'CONDITIONAL'].includes(d.outcome) ? V.REVIEW_ROUTE : null, canAskReview: ['DECLINE', 'CONDITIONAL'].includes(d.outcome) && !t.verify.reviewOpen && clock() - d.at < V.REVIEW_DAYS * 864e5 } : null,
      messages: messagesOf(t.id), access: accessOf(t.id).filter(a => a.type !== 'tenant'), stepUp, reference: ref || null,
      canSubmit: V.TENANT_EDIT.includes(t.verify.stage) && t.verify.stage !== 'submitted',
      landlord: t.orgName, address: t.address, rent: t.rent, start: t.start,
      identity: stripeOn(t) ? identityTenantView(t, rows) : null,
    };
  }
  // Once the tenancy has started: what the tenant saw while verification was in progress, kept in their rent account
  // (tenant platform, 30 Dec 2026). Who opened their documents, the summary their landlord sees, the deposit protection.
  function tenantRecord(t) {
    if (!t?.verify?.required) return null;
    const j = J.isFull(t) ? J.tenantView(t) : null;
    // The document checks the tenant did, state only (Settings, Personal details; uploads end with the decision).
    const checks = checksView(t, rowsOf(t.id), docsOf(t.id), { tenant: false }).map(c => ({ kind: c.kind, label: c.label, state: c.state, review: c.review, required: c.required, docCount: c.docCount, evidence: c.evidence }));
    return { access: accessOf(t.id).filter(a => a.type !== 'tenant'), summary: j?.summary || null, checks,
      deposit: j?.deposit?.status === 'protected' ? { amount: j.deposit.amount, schemeName: j.deposit.schemeName, schemeRef: j.deposit.schemeRef, protectedAt: j.deposit.protectedAt, testNote: j.deposit.testNote } : null };
  }
  // What the tenant's Identity step needs for the Stripe route (addendum 7A, 7B).
  function identityTenantView(t, rows) {
    const rec = latestSession(t.id), a = rows.identity?.answers || {};
    return { provider: V.IDENTITY_PROVIDER.name, testMode: true, testNote: V.IDENTITY_TEST_MODE, route: a.method === 'upload' ? 'upload' : 'stripe',
      record: V.identityTenantRecord(rec), canStart: V.TENANT_EDIT.includes(t.verify.stage) && (!rec || !['processing', 'verified'].includes(rec.status) || !!rec.withdrawnAt),
      canRefresh: !!rec?.sessionId && !rec.withdrawnAt && ['created', 'requires_input', 'processing'].includes(rec.status),
      screen: V.IDENTITY_CONSENT_SCREEN, alternative: V.IDENTITY_ALTERNATIVE, noticeVersion: V.IDENTITY_NOTICE_VERSION };
  }
  function ownerState(t) {
    const rows = rowsOf(t.id), docs = docsOf(t.id), report = currentReport(t.id);
    return {
      stage: t.verify.stage, checks: checksView(t, rows, docs, { tenant: false }), documents: docs,
      report, versions: db.all('SELECT version, created_at FROM tv_reports WHERE tenancy_id = ? ORDER BY version', t.id).map(r => ({ version: r.version, at: r.created_at })),
      decisions: decisionsOf(t.id).map(d => ({ ...d, stale: report ? d.reportVersion != null && d.reportVersion !== report.version : false })),
      rightToRent: rtrOf(t.id), adultCount: t.verify.adultCount || 0, rtrNotice: V.RIGHT_TO_RENT_LANDLORD_NOTICE,
      reference: rows.reference?.landlordRecord || null, referencePermission: !!rows.reference?.answers?.permission,
      messages: messagesOf(t.id), access: accessOf(t.id), condition: t.verify.condition || null, deadline: t.verify.deadline || null,
      reviewOpen: t.verify.reviewOpen || null, agreement: t.verify.agreement || null, initialRent: t.verify.initialRent || null,
      tenantJoined: !!t.tenantUser, composerGuidance: V.COMPOSER_GUIDANCE,
      identity: stripeOn(t) ? { ...V.identityLandlordView(latestSession(t.id), { declined: rows.identity?.answers?.method === 'upload' && !!rows.identity?.answers?.declinedStripe }), notRightToRent: V.IDENTITY_NOT_RTR, testNote: V.IDENTITY_TEST_MODE } : null,
      journey: J.ownerView(t),
    };
  }

  /* ---------- tenant actions ---------- */
  function saveCheck(user, kind, body) {
    if (!V.CHECK_KINDS.includes(kind)) throw notFound();
    return repo.mutate(user.tenancy_id, t => {
      forTenant(user);
      if (!V.TENANT_EDIT.includes(t.verify.stage)) throw conflict('Your verification can’t be changed at this stage.');
      const o = optsFor(t);
      // Full journey: only its steps; the credit check goes through its consent screen; personal details came from joining.
      if (V.isFull(o) && (!V.FULL_KINDS.includes(kind) || kind === 'credit')) throw kind === 'credit' ? bad('Use the credit check screen: tick the consent box, or choose that you don’t agree.') : notFound();
      const prev = db.get('SELECT * FROM tv_checks WHERE tenancy_id = ? AND kind = ?', t.id, kind);
      const old = prev ? S.open(prev.answers) || {} : {};
      const answers = V.cleanAnswers(kind, body.answers || {});
      if (kind === 'right_to_rent' && old.shareCodeDeleted && !answers.shareCode) { answers.shareCodeDeleted = true; answers.dob = ''; }
      // Identity: the Stripe result is the server's to set; the tenant's own saves are the upload route.
      if (kind === 'identity' && old.method === 'stripe' && !answers.method) Object.assign(answers, { method: 'stripe', stripeVerified: !!old.stripeVerified });
      if (kind === 'identity' && old.declinedStripe) answers.declinedStripe = true;
      const docCount = db.get(`SELECT COUNT(*) AS n FROM tv_documents WHERE tenancy_id = ? AND check_kind = ? AND status = 'current'`, t.id, kind).n;
      const missing = V.missingFor(kind, answers, docCount, o);
      if (body.submit && missing.length) throw bad('Still needed: ' + missing.join('; ') + '.');
      const state = body.submit ? 'submitted' : 'draft';
      if (prev) db.run('UPDATE tv_checks SET state = ?, answers = ?, review = NULL, review_note = NULL, review_by = NULL, review_at = NULL, verified_gross = NULL, notice_version = ?, privacy_version = ?, updated_at = ? WHERE id = ?', state, S.seal(answers), V.NOTICE_VERSION, TERMS_VERSION, clock(), prev.id);
      else db.run('INSERT INTO tv_checks (id, tenancy_id, kind, state, answers, notice_version, privacy_version, updated_at, created_at) VALUES (?,?,?,?,?,?,?,?,?)', uid(), t.id, kind, state, S.seal(answers), V.NOTICE_VERSION, TERMS_VERSION, clock(), clock());
      refreshReport(t);
      t.rev++;
      return { state, missing };
    });
  }

  function upload(user, kind, body) {
    if (!V.CHECK_KINDS.includes(kind)) throw notFound();
    const type = String(body.type || '');
    if (!(V.EVIDENCE_TYPES[kind] || []).some(([k]) => k === type)) throw bad('Choose what kind of document this is.');
    if (type === 'bank_statement' && kind === 'income' && !body.redacted) throw bad('Cover up account numbers and spending first, and tick that the statement is redacted. Up to 3 months only.');
    if (type === 'address_bank_statement' && !body.redacted) throw bad('Cover up the transactions and account numbers first, and tick that you have covered up information that isn\u2019t needed.');
    const raw = String(body.data || '').replace(/^data:[^,]*,/, '');
    if (!raw || !/^[A-Za-z0-9+/=\s]+$/.test(raw)) throw bad('The file could not be read. Try again.');
    let buf = Buffer.from(raw, 'base64');
    if (!buf.length) throw bad('The file is empty.');
    if (buf.length > V.MAX_TV_BYTES) throw bad('The file is larger than 3 MB. Save it as a smaller PDF, or upload the key page.');
    const mime = sniff(buf);
    if (!mime) throw bad('Upload a PDF, or a JPEG or PNG photo.');
    buf = stripMetadata(buf, mime);
    if (!buf) throw bad('The file could not be read. Try saving it again.');
    const id = uid(), name = cleanName(body.name, mime), sealed = S.sealFile(buf);
    repo.mutate(user.tenancy_id, t => {
      forTenant(user);
      if (!V.TENANT_EDIT.includes(t.verify.stage)) throw conflict('Your verification can’t be changed at this stage.');
      if (!V.evidenceTypes(kind, optsFor(t)).some(([k]) => k === type) || (V.isFull(optsFor(t)) && !V.FULL_KINDS.includes(kind))) throw bad('Choose what kind of document this is.');
      if (db.get(`SELECT COUNT(*) AS n FROM tv_documents WHERE tenancy_id = ? AND check_kind = ? AND status = 'current'`, t.id, kind).n >= V.MAX_DOCS_PER_CHECK) throw conflict(`Each step can have up to ${V.MAX_DOCS_PER_CHECK} documents. Remove one first.`);
      db.run(`INSERT INTO tv_documents (id, tenancy_id, check_kind, evidence_type, name, mime, size, data, wrapped_key, redacted, health, notice_version, status, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'current', ?, ?)`,
        id, t.id, kind, type, name, mime, buf.length, sealed.data, sealed.wrapped, body.redacted ? 1 : 0, body.health ? 1 : 0, V.NOTICE_VERSION, user.id, clock());
      // New evidence on a reviewed step goes back for review.
      db.run(`UPDATE tv_checks SET review = NULL, review_note = NULL, review_by = NULL, review_at = NULL, updated_at = ? WHERE tenancy_id = ? AND kind = ? AND review IS NOT NULL`, clock(), t.id, kind);
      logAccess(t.id, 'document.upload', 'tenant', user.id, user.name, { doc: id });
      refreshReport(t);
      t.rev++;
    });
    return { id, name, mime, size: buf.length };
  }

  function removeDocument(user, docId) {
    return repo.mutate(user.tenancy_id, t => {
      forTenant(user);
      if (!V.TENANT_EDIT.includes(t.verify.stage)) throw conflict('Your verification can’t be changed at this stage.');
      const d = db.get(`SELECT * FROM tv_documents WHERE id = ? AND tenancy_id = ? AND status = 'current'`, String(docId), t.id);
      if (!d) throw notFound();
      // Removing destroys the file and its key.
      db.run(`UPDATE tv_documents SET status = 'removed', data = NULL, wrapped_key = NULL, removed_at = ? WHERE id = ?`, clock(), d.id);
      db.run(`UPDATE tv_checks SET review = NULL, review_note = NULL, review_by = NULL, review_at = NULL, state = 'draft', updated_at = ? WHERE tenancy_id = ? AND kind = ?`, clock(), t.id, d.check_kind);
      logAccess(t.id, 'document.remove', 'tenant', user.id, user.name, { doc: d.id });
      refreshReport(t);
      t.rev++;
      return { ok: true };
    });
  }

  function submit(user, body) {
    return repo.mutate(user.tenancy_id, t => {
      forTenant(user);
      if (!['in_progress', 'evidence_requested', 'conditional'].includes(t.verify.stage)) throw conflict(t.verify.stage === 'submitted' ? 'Already sent to your landlord. Any change you make updates the report.' : 'Your verification can’t be sent at this stage.');
      if (!body.confirm) throw bad('Tick to confirm your evidence is genuine and your own.');
      const rows = rowsOf(t.id), docs = docsOf(t.id), answers = Object.fromEntries(Object.entries(rows).map(([k, r]) => [k, r.answers]));
      const o = optsFor(t);
      const gaps = V.CHECKS.filter(([k]) => V.isRequired(k, answers, t.verify.condition, o)).filter(([k]) => rows[k]?.state !== 'submitted' || rows[k]?.review === 'requested' || V.missingFor(k, rows[k].answers, docs.filter(d => d.check === k).length, o).length).map(([k]) => V.checkLabel(k, o));
      for (const [k, r] of Object.entries(rows)) if (r.review === 'requested' && !gaps.includes(V.checkLabel(k, o))) gaps.push(V.checkLabel(k, o));
      if (gaps.length) throw bad('Finish these steps first: ' + gaps.join(', ') + '.');
      const again = !!t.verify.reportStarted;
      t.verify.stage = 'submitted'; t.verify.reportStarted = true; t.verify.submittedNotice = V.NOTICE_VERSION;
      refreshReport(t);
      auditT(t, t.tenant.name, again ? 'Tenant sent updated verification evidence.' : 'Tenant sent their verification to the landlord.');
      // Full journey: the landlord hears once the deposit is protected and the agreement signed too ("report ready").
      if (V.isFull(o)) J.maybeReady(t);
      else tellLandlord(t, again ? 'Updated tenant verification to review' : 'Tenant verification ready to review', `${t.tenant.name} has ${again ? 'sent updated evidence' : 'completed their verification'} for ${t.address}. Review the report and record your decision with reasons.`, `submit:${t.id}:${t.verify.reportVersion}`);
      t.rev++;
      return { ok: true, version: t.verify.reportVersion };
    });
  }

  function tenantMessage(user, body) {
    const text = str(body.text, 2000);
    if (text.length < 2) throw bad('Write a message.');
    return repo.mutate(user.tenancy_id, t => {
      forTenant(user);
      message(t.id, 'tenant', text);
      tellLandlord(t, 'Message about tenant verification', `${t.tenant.name} sent you a message about their verification for ${t.address}.`, 'msg:' + uid());
      t.rev++;
      return { ok: true };
    });
  }

  // The tenant asks their landlord to review a decline or condition (within 28 days). RentWatch operations check the
  // process; a review holds deletion (legal hold).
  function askReview(user, body) {
    const text = str(body.text, 3000);
    if (text.length < 10) throw bad('Say what you think is wrong, in a sentence or two.');
    return repo.mutate(user.tenancy_id, t => {
      forTenant(user);
      const d = lastDecision(t.id);
      if (!d || !['DECLINE', 'CONDITIONAL'].includes(d.outcome) || !['declined', 'conditional'].includes(t.verify.stage)) throw conflict('There is no decision to review.');
      if (t.verify.reviewOpen) throw conflict('Your review request is already with your landlord.');
      if (clock() - d.at > V.REVIEW_DAYS * 864e5) throw conflict(`Reviews can be asked for within ${V.REVIEW_DAYS} days of the decision. You can still get free advice from Citizens Advice or Shelter.`);
      t.verify.reviewOpen = { at: clock(), decision: d.id };
      message(t.id, 'tenant', text, 'review');
      tellLandlord(t, 'Tenant asks you to review your decision', `${t.tenant.name} has asked you to review your verification decision for ${t.address}. Consider what they say and record the outcome in RentWatch.`, 'review:' + d.id);
      ops.openCase({ key: 'tv-review:' + d.id, type: 'verification_review', team: 'support', priority: 'P2', title: 'Tenant asked for a review of a verification decision', reason: 'Check that the landlord gave reasons and followed the process. The letting decision stays with the landlord.', tenancyId: t.id, orgId: t.orgId });
      auditT(t, t.tenant.name, 'Tenant asked the landlord to review the verification decision.');
      t.rev++;
      return { ok: true };
    });
  }

  // C2: an emailed one-time code before the tenant opens their own documents.
  function stepUpStart(user) {
    forTenant(user);
    const { pending, code } = auth.issueMfa(user.id);
    outbox.enqueue({ kind: 'verification-code', channel: 'email', recipient: user.email, subject: 'Your RentWatch code', body: `Your code to open your verification documents is ${code}.\n\nIt expires in 5 minutes. If you didn't ask for it, change your password.`, dedupe: 'tvcode:' + pending });
    return { pending, ...(demo ? { demo: { code } } : {}) };
  }
  function stepUpConfirm(user, body) {
    forTenant(user);
    const id = auth.consumeMfa(String(body.pending || ''), body.code);
    if (id !== user.id) throw bad('That code is not right.');
    db.run('INSERT INTO tv_stepups (id, user_id, expires_at) VALUES (?,?,?)', uid(), user.id, clock() + STEPUP_MS);
    return { ok: true, minutes: STEPUP_MS / 60e3 };
  }

  const fileOut = d => ({ id: d.id, name: d.name, mime: d.mime, size: d.size, data: S.openFile(d.data, d.wrapped_key).toString('base64') });
  function tenantDocument(user, docId) {
    const t = forTenant(user);
    const d = db.get(`SELECT * FROM tv_documents WHERE id = ? AND tenancy_id = ? AND status = 'current'`, String(docId), t.id);
    if (!d) throw notFound();
    if (!db.get('SELECT id FROM tv_stepups WHERE user_id = ? AND expires_at > ?', user.id, clock())) throw new HttpError(403, 'Enter the code we email you to open your documents.', { stepUp: true });
    logAccess(t.id, 'document.view', 'tenant', user.id, user.name, { doc: d.id });
    return fileOut(d);
  }

  /* ---------- identity by Stripe Identity (test mode only; CLO DPIA addendum 1) ---------- */
  const idOn = t => { if (!stripeOn(t)) throw notFound(); return t; };
  const setIdentityAnswers = (t, answers, state = 'draft') => {
    const prev = db.get(`SELECT id FROM tv_checks WHERE tenancy_id = ? AND kind = 'identity'`, t.id);
    if (prev) db.run('UPDATE tv_checks SET state = ?, answers = ?, review = NULL, review_note = NULL, review_by = NULL, review_at = NULL, notice_version = ?, privacy_version = ?, updated_at = ? WHERE id = ?', state, S.seal(answers), V.IDENTITY_NOTICE_VERSION, TERMS_VERSION, clock(), prev.id);
    else db.run(`INSERT INTO tv_checks (id, tenancy_id, kind, state, answers, notice_version, privacy_version, updated_at, created_at) VALUES (?,?, 'identity', ?,?,?,?,?,?)`, uid(), t.id, state, S.seal(answers), V.IDENTITY_NOTICE_VERSION, TERMS_VERSION, clock(), clock());
  };
  // The date of birth the tenant gave us, if any (D15: compare only where given).
  const givenDob = tid => { const r = rowsOf(tid); return r.personal?.answers?.dob || r.right_to_rent?.answers?.dob || ''; };
  const STRIPE_URL = /^https:\/\/verify\.stripe\.com\//;

  // The tenant ticks the separate consent box (7A), then goes to Stripe's hosted flow.
  async function identityStart(user, body) {
    const t = idOn(forTenant(user));
    if (!V.TENANT_EDIT.includes(t.verify.stage)) throw conflict('Your verification can’t be changed at this stage.');
    if (body.consent !== true) throw bad('Tick the box to agree, or choose "Use another way".');
    const prev = latestSession(t.id);
    if (prev && !prev.withdrawnAt && prev.status === 'verified') throw conflict('Your identity is already confirmed with Stripe.');
    if (prev && !prev.withdrawnAt && prev.status === 'processing') throw conflict('Stripe is still checking. Press "Check again" in a moment.');
    // An earlier unfinished session is cancelled (best effort; the redaction job catches anything left).
    if (prev?.sessionId && ['created', 'requires_input'].includes(prev.status)) {
      try { await identity.cancel(prev.sessionId); } catch { /* already finished or expired */ }
      db.run(`UPDATE tv_identity SET status = 'canceled', final_at = COALESCE(final_at, ?), updated_at = ? WHERE id = ?`, clock(), clock(), prev.id);
    }
    const id = 'idv_' + uid();
    db.run(`INSERT INTO tv_identity (id, tenancy_id, seq, provider, status, consent_version, consent_at, created_at, updated_at) VALUES (?,?,?, 'stripe', 'created', ?,?,?,?)`, id, t.id, nextSeq(t.id), V.IDENTITY_NOTICE_VERSION, clock(), clock(), clock());
    let session;
    try { session = await identity.createSession({ tenancyId: t.id, recordId: id }); }
    catch (e) { db.run(`UPDATE tv_identity SET status = 'canceled', final_at = ?, updated_at = ? WHERE id = ?`, clock(), clock(), id); throw e; }
    if (!session?.id || !STRIPE_URL.test(String(session.url || ''))) { db.run(`UPDATE tv_identity SET status = 'canceled', final_at = ?, updated_at = ? WHERE id = ?`, clock(), clock(), id); throw new HttpError(502, 'Stripe did not return a check to open. Try again, or use another way.'); }
    const p = pickSession(session);
    repo.mutate(t.id, tt => {
      db.run('UPDATE tv_identity SET session_id = ?, status = ?, updated_at = ? WHERE id = ?', p.sessionId, p.status, clock(), id);
      setIdentityAnswers(tt, { method: 'stripe', stripeVerified: false, declinedStripe: false, note: '' });
      refreshReport(tt);
      auditT(tt, tt.tenant.name, 'Tenant gave consent and started an identity check with Stripe (test mode).');
      tt.rev++;
    });
    return { url: session.url };
  }

  // Applies Stripe's canonical session to our record: only the allowed fields; the outputs are compared and dropped.
  function applySession(t, rec, session) {
    const p = pickSession(session);
    if (p.sessionId !== rec.sessionId || p.metadata.verification !== rec.id || p.metadata.tenancy !== t.id) return { quarantine: 'Identity session does not match its record' };
    let nm = rec.nameMatch, dm = rec.dobMatch;
    if (p.status === 'verified' && p.outputs) {
      const rows = rowsOf(t.id);
      if (identitySettings.storeNameMatch) nm = nameMatches(rows.personal?.answers?.legalName || t.tenant.name, p.outputs);
      if (identitySettings.storeDobMatch) dm = dobMatches(givenDob(t.id), p.outputs);
    }
    p.outputs = null; // discarded: never stored, logged or returned
    const final = ['verified', 'canceled'].includes(p.status);
    db.run(`UPDATE tv_identity SET status = ?, last_error = ?, document_type = COALESCE(?, document_type), name_match = ?, dob_match = ?, verified_at = COALESCE(?, verified_at),
      final_at = CASE WHEN ? = 1 THEN COALESCE(final_at, ?) ELSE final_at END, redacted_at = CASE WHEN ? = 1 THEN COALESCE(redacted_at, ?) ELSE redacted_at END, updated_at = ? WHERE id = ?`,
      p.status, p.lastError, p.documentType, nm == null ? null : nm ? 1 : 0, dm == null ? null : dm ? 1 : 0, p.status === 'verified' ? (p.verifiedAt || clock()) : null,
      final ? 1 : 0, clock(), p.redacted ? 1 : 0, clock(), clock(), rec.id);
    // The Identity step follows the latest session, unless the tenant chose (or switched to) another way.
    const latest = latestSession(t.id), a = identityAnswers(t.id);
    if (latest?.id === rec.id && !rec.withdrawnAt && a.method !== 'upload' && V.TENANT_EDIT.includes(t.verify.stage)) {
      setIdentityAnswers(t, { method: 'stripe', stripeVerified: p.status === 'verified', declinedStripe: false, note: '' }, p.status === 'verified' ? 'submitted' : 'draft');
    }
    if (p.status !== rec.status) auditT(t, 'RentWatch', `Identity check with Stripe: ${p.status === 'verified' ? 'confirmed' : 'not yet completed'}.`);
    refreshReport(t);
    t.rev++;
    return { ok: true, status: p.status };
  }

  // Back from Stripe (/app#verify-return), or "Check again": works without any webhook.
  async function identityRefresh(user) {
    const t = idOn(forTenant(user));
    const rec = latestSession(t.id);
    if (rec?.sessionId && !rec.withdrawnAt && !rec.redactionRequestedAt) {
      const session = await identity.retrieve(rec.sessionId, { withDob: !!givenDob(t.id) });
      const r = repo.mutate(t.id, tt => applySession(tt, rec, session));
      if (r?.quarantine) throw new HttpError(409, 'That identity check does not belong to this verification.');
    }
    const tt = repo.load(t.id);
    return { ok: true, identity: identityTenantView(tt, rowsOf(t.id)) };
  }

  // A signed Stripe event from the inbox (src/server/collections.js). Never trusts the event body: re-fetches the session.
  async function identityEvent(ev) {
    const o = ev?.data?.object || {};
    const rec = idRow(db.get('SELECT * FROM tv_identity WHERE session_id = ?', String(o.id || '')));
    if (!rec) return { ignored: 'unknown identity session' };
    if (ev.type === 'identity.verification_session.redacted') { db.run('UPDATE tv_identity SET redacted_at = COALESCE(redacted_at, ?), updated_at = ? WHERE id = ?', clock(), clock(), rec.id); return { ok: true, redacted: true }; }
    if (rec.redactionRequestedAt) return { ignored: 'redaction requested' };
    const session = await identity.retrieve(rec.sessionId, { withDob: !!givenDob(rec.tenancyId) });
    return repo.mutate(rec.tenancyId, t => applySession(t, rec, session));
  }

  // "Use another way" (7B), at any point: records a decline, or withdraws consent (Art 7(3)): the Stripe check is
  // cancelled and Stripe is asked to redact it at once. Never a negative for the landlord.
  async function identityAnotherWay(user) {
    const t = idOn(forTenant(user));
    if (!V.TENANT_EDIT.includes(t.verify.stage)) throw conflict('Your verification can’t be changed at this stage.');
    const rec = latestSession(t.id);
    if (rec?.consentAt && !rec.withdrawnAt) {
      db.run('UPDATE tv_identity SET withdrawn_at = ?, updated_at = ? WHERE id = ?', clock(), clock(), rec.id);
      if (['created', 'requires_input'].includes(rec.status)) { try { await identity.cancel(rec.sessionId); db.run(`UPDATE tv_identity SET status = 'canceled', final_at = COALESCE(final_at, ?) WHERE id = ?`, clock(), rec.id); } catch { /* finished or expired */ } }
      if (identitySettings.redaction.onWithdrawal) await requestRedaction(rec);
    } else if (!rec) db.run(`INSERT INTO tv_identity (id, tenancy_id, seq, provider, status, declined_at, created_at, updated_at) VALUES (?,?,?, 'stripe', 'declined', ?,?,?)`, 'idv_' + uid(), t.id, nextSeq(t.id), clock(), clock(), clock());
    return repo.mutate(t.id, tt => {
      const old = identityAnswers(tt.id);
      setIdentityAnswers(tt, { method: 'upload', declinedStripe: true, note: old.method === 'upload' ? old.note || '' : '' });
      refreshReport(tt);
      auditT(tt, tt.tenant.name, rec?.consentAt ? 'Tenant withdrew consent to the Stripe identity check and chose to upload a document instead.' : 'Tenant chose to upload an identity document instead of the Stripe check.');
      tt.rev++;
      return { ok: true };
    });
  }

  async function requestRedaction(rec) {
    try { await identity.redact(rec.sessionId); db.run('UPDATE tv_identity SET redaction_requested_at = ?, updated_at = ? WHERE id = ?', clock(), clock(), rec.id); return true; }
    catch { return false; } // retried by the next sweep
  }
  // Redaction at Stripe (addendum 5, D18): 30 days after a final state, at once after a withdrawal, and unfinished sessions
  // cancelled and redacted after 7 days. Paused while a review is open (legal hold). Test mode only: needs the adapter.
  async function redactionSweep({ rules = identitySettings.redaction } = {}) {
    if (!identity) return { ran: false, reason: 'Stripe Identity is not running here' };
    const day = 864e5, out = [];
    for (const r of db.all('SELECT * FROM tv_identity WHERE session_id IS NOT NULL AND redaction_requested_at IS NULL')) {
      const rec = idRow(r), t = repo.load(rec.tenancyId);
      if (t?.verify?.reviewOpen) continue; // legal hold
      const final = ['verified', 'canceled'].includes(rec.status);
      const due = (rec.withdrawnAt && rules.onWithdrawal) || (final && clock() - (rec.finalAt || rec.updatedAt) >= rules.finalDays * day) || (!final && clock() - rec.createdAt >= rules.unfinishedDays * day);
      if (!due) continue;
      if (!final && rec.status !== 'processing') { try { await identity.cancel(rec.sessionId); db.run(`UPDATE tv_identity SET status = 'canceled', final_at = COALESCE(final_at, ?) WHERE id = ?`, clock(), rec.id); } catch { /* finished meanwhile */ } }
      if (await requestRedaction(rec)) out.push(rec.id);
    }
    return { ran: true, requested: out.length };
  }

  /* ---------- landlord actions ---------- */
  const ownerMutate = (user, tid, fn) => repo.mutate(String(tid), t => { forOwner(user, tid); return fn(t); });

  function ownerAnswers(user, tid, kind) {
    const t = forOwner(user, tid);
    if (!V.CHECK_KINDS.includes(kind)) throw notFound();
    const row = rowsOf(t.id)[kind];
    logAccess(t.id, 'answers.view:' + kind, 'landlord', user.id, user.name);
    return { kind, label: V.checkLabel(kind), state: row?.state || 'not_started', answers: row?.answers || {}, noticeVersion: row?.noticeVersion || null };
  }
  function ownerDocument(user, tid, docId) {
    const t = forOwner(user, tid);
    const d = db.get(`SELECT * FROM tv_documents WHERE id = ? AND tenancy_id = ? AND status = 'current'`, String(docId), t.id);
    if (!d) throw notFound();
    logAccess(t.id, 'document.view', 'landlord', user.id, user.name, { doc: d.id });
    return fileOut(d);
  }

  function review(user, tid, kind, body) {
    if (!V.CHECK_KINDS.includes(kind)) throw notFound();
    if (kind === 'right_to_rent') throw bad(V.RIGHT_TO_RENT_LANDLORD_NOTICE);
    const verdict = body.review === 'verified' ? 'verified' : body.review === 'disputed' ? 'disputed' : null;
    if (!verdict) throw bad('Choose whether the evidence is satisfactory or needs questioning.');
    const note = str(body.note, 1000);
    if (verdict === 'disputed' && note.length < 5) throw bad('Say what doesn’t look right, so the tenant can correct it.');
    let gross = null;
    if (kind === 'income' && verdict === 'verified' && String(body.verifiedGross ?? '').trim() !== '') {
      gross = V.toPence(body.verifiedGross);
      if (gross == null || gross <= 0) throw bad('Enter the verified gross yearly income in pounds, or leave it blank to use the declared figures.');
    }
    return ownerMutate(user, tid, t => {
      if (FINAL.includes(t.verify.stage) || ['declined', 'lapsed'].includes(t.verify.stage)) throw conflict('The verification is decided. Reopen it first.');
      const row = db.get('SELECT * FROM tv_checks WHERE tenancy_id = ? AND kind = ?', t.id, kind);
      if (!row || row.state !== 'submitted') throw conflict('The tenant hasn’t completed this step yet.');
      db.run('UPDATE tv_checks SET review = ?, review_note = ?, review_by = ?, review_at = ?, verified_gross = ? WHERE id = ?', verdict, note || null, user.name, clock(), gross, row.id);
      const v = refreshReport(t);
      auditT(t, user.name, `${V.checkLabel(kind)}: ${verdict === 'verified' ? 'evidence reviewed' : 'evidence questioned'} (report version ${v ?? 'not started'}).`);
      if (verdict === 'disputed') tellTenant(t, 'Your landlord has a question about your evidence', `Your landlord has questioned your ${V.checkLabel(kind).toLowerCase()} evidence. You can correct it or add another document.`, `disputed:${t.id}:${kind}:${clock()}`);
      t.rev++;
      return { ok: true, version: v };
    });
  }

  // Right to Rent (C4, C6): the landlord records the route, the result and the date for each adult. Never from identity.
  function recordRtr(user, tid, body) {
    const method = String(body.method || '');
    if (!V.RTR_METHODS.some(([k]) => k === method)) throw bad('Choose the prescribed route you used. An identity document on its own is not a Right to Rent check.');
    const result = String(body.result || '');
    if (!V.RTR_RESULTS.some(([k]) => k === result)) throw bad('Choose the result of the check.');
    const checkedOn = String(body.checkedOn || '');
    if (!isDate(checkedOn) || checkedOn > T0()) throw bad('Enter the date you made the check (not in the future).');
    if (method === 'manual_original' && !body.originalSeen) throw bad('Confirm you checked the original document in the holder’s presence and the copy is of that document.');
    let permissionEnds = null, followUp = null;
    if (result === 'time_limited') {
      permissionEnds = String(body.permissionEnds || '');
      if (!isDate(permissionEnds) || permissionEnds < checkedOn) throw bad('Enter the date the permission ends, shown by the check.');
      followUp = V.followUpDate(checkedOn, permissionEnds);
    }
    return ownerMutate(user, tid, t => {
      if (['released'].includes(t.verify.stage)) throw conflict('The tenancy has started. Keep follow-up records outside verification.');
      const person = str(body.person, 120) || t.tenant.name;
      if (body.adultCount !== undefined && body.adultCount !== '') setAdults(t, body.adultCount);
      db.run('INSERT INTO tv_rtr (id, tenancy_id, person, method, result, checked_on, permission_ends, follow_up, original_seen, by_name, by_user, at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
        uid(), t.id, person, method, result, checkedOn, permissionEnds, followUp, body.originalSeen ? 1 : 0, user.name, user.id, clock());
      // The share code is no longer needed once the tenant's check is recorded: delete it.
      const rows = rowsOf(t.id), rtrRow = rows.right_to_rent, legal = rows.personal?.answers?.legalName || t.tenant.name;
      if (rtrRow && [t.tenant.name.toLowerCase(), legal.toLowerCase()].includes(person.toLowerCase()) && (rtrRow.answers.shareCode || rtrRow.answers.dob)) {
        db.run('UPDATE tv_checks SET answers = ? WHERE tenancy_id = ? AND kind = ?', S.seal({ ...rtrRow.answers, shareCode: '', dob: '', shareCodeDeleted: true }), t.id, 'right_to_rent');
      }
      const v = refreshReport(t);
      auditT(t, user.name, `Right to Rent check recorded by the landlord for ${person}: ${V.rtrMethodLabel(method)}, ${V.rtrResultLabel(result)}, checked ${fD(checkedOn)}.`);
      t.rev++;
      return { ok: true, version: v, followUp };
    });
  }
  function setAdults(t, n) {
    const c = Number(n);
    if (!Number.isInteger(c) || c < 1 || c > 10) throw bad('Enter how many adults will live here (1 to 10).');
    t.verify.adultCount = c;
  }
  const adults = (user, tid, body) => ownerMutate(user, tid, t => { setAdults(t, body.count); const v = refreshReport(t); t.rev++; return { ok: true, version: v }; });

  // C9: the previous landlord's answers to factual questions only. The tenant sees them.
  function recordReference(user, tid, body) {
    const yn = (v, ok) => (ok.includes(v) ? v : '');
    const rec = {
      from: isDate(body.from) ? body.from : '', to: isDate(body.to) ? body.to : '', rent: V.toPence(body.rent),
      paidOnTime: yn(body.paidOnTime, ['yes', 'mostly', 'no']), arrearsAtEnd: yn(body.arrearsAtEnd, ['yes', 'no']), arrearsAmount: body.arrearsAtEnd === 'yes' ? V.toPence(body.arrearsAmount) : null,
      depositReturned: yn(body.depositReturned, ['full', 'partly', 'no']), note: str(body.note, 600), at: clock(), by: user.name,
    };
    if (!rec.from || !rec.to || !rec.paidOnTime || !rec.arrearsAtEnd || !rec.depositReturned) throw bad('Fill in the tenancy dates and the three factual questions.');
    return ownerMutate(user, tid, t => {
      const row = db.get(`SELECT * FROM tv_checks WHERE tenancy_id = ? AND kind = 'reference'`, t.id);
      const a = row ? S.open(row.answers) : null;
      if (!a?.permission) throw conflict('The tenant hasn’t given permission to contact a previous landlord.');
      db.run('UPDATE tv_checks SET landlord_record = ? WHERE id = ?', S.seal(rec), row.id);
      const v = refreshReport(t);
      auditT(t, user.name, 'Previous landlord reference answers recorded.');
      tellTenant(t, 'Your previous landlord’s reference', 'Your landlord recorded your previous landlord’s answers. You can see them in your verification.', `ref:${t.id}:${clock()}`);
      t.rev++;
      return { ok: true, version: v };
    });
  }

  function decide(user, tid, body, meta = {}) {
    const outcome = String(body.outcome || '');
    if (!['APPROVE', 'REQUEST_EVIDENCE', 'CONDITIONAL', 'DECLINE'].includes(outcome)) throw bad('Choose a decision.');
    const allowed = V.reasonsFor(outcome).map(r => r[0]);
    const reasons = [...new Set((Array.isArray(body.reasons) ? body.reasons : [body.reasons]).map(String))].filter(Boolean);
    if (!reasons.length || reasons.some(r => !allowed.includes(r))) throw bad(outcome === 'CONDITIONAL' ? 'Choose one of the allowed conditions. Advance rent, a higher deposit or a fee can never be a condition.' : 'Choose at least one reason from the list.');
    if (outcome === 'CONDITIONAL' && reasons.length !== 1) throw bad('Choose one condition.');
    const explanation = str(body.explanation, 2000), alternatives = str(body.alternatives, 1500);
    if (explanation.length < 10) throw bad('Explain the decision to the tenant in your own words.');
    if (outcome !== 'REQUEST_EVIDENCE' && (V.PROHIBITED_TERMS.test(explanation) || V.PROHIBITED_TERMS.test(alternatives))) throw bad('Remove words about protected characteristics, benefits, children or immigration permission. They can never be the basis of a decision. ' + V.COMPOSER_GUIDANCE);
    if (outcome === 'DECLINE' && V.needsAlternatives(reasons) && alternatives.length < 10) throw bad('Say which alternatives you considered (for example a guarantor or other evidence).');
    const checks = [...new Set(Array.isArray(body.checks) ? body.checks.map(String) : [])];
    return ownerMutate(user, tid, t => {
      if (t.verify.stage !== 'submitted') throw conflict('There is no report waiting for a decision.');
      const report = currentReport(t.id);
      if (!report) throw conflict('There is no report yet.');
      if (Number(body.reportVersion) !== report.version) throw conflict(`The report has changed since you opened it (now version ${report.version}). Review the current version, then decide.`, { stale: true, currentVersion: report.version });
      if (outcome === 'DECLINE' && reasons.includes('D5') && !t.verify.condition) throw bad('No condition was set, so "condition not met" can’t be a reason.');
      const full = J.isFull(t);
      if (outcome === 'APPROVE') { const b = full ? J.approveBlockers(t, report) : V.approvalBlockers(report.content); if (b.length) throw new HttpError(422, b.join(' ')); }
      if (outcome === 'APPROVE' && full && body.confirm !== true) throw bad('Tick the box to confirm you have reviewed the evidence, recorded Right to Rent and approve and sign.');
      const deadline = ['REQUEST_EVIDENCE', 'CONDITIONAL'].includes(outcome) ? (isDate(body.deadline) && body.deadline > T0() ? body.deadline : addDays(T0(), 14)) : null;
      if (outcome === 'REQUEST_EVIDENCE' || (outcome === 'CONDITIONAL' && reasons[0] === 'evidence_by_date')) {
        const shown = new Set(report.content.checks.map(c => c.kind));
        if (!checks.length || checks.some(k => !V.CHECK_KINDS.includes(k) || (!shown.has(k) && !['guarantor', 'identity', 'credit'].includes(k)))) throw bad('Choose which steps need more evidence.');
        for (const k of checks) {
          const row = db.get('SELECT id FROM tv_checks WHERE tenancy_id = ? AND kind = ?', t.id, k);
          if (row) db.run(`UPDATE tv_checks SET review = 'requested', review_note = ?, review_by = ?, review_at = ? WHERE id = ?`, explanation, user.name, clock(), row.id);
          else db.run(`INSERT INTO tv_checks (id, tenancy_id, kind, state, answers, review, review_note, review_by, review_at, updated_at, created_at) VALUES (?,?,?, 'draft', ?, 'requested', ?,?,?,?,?)`, uid(), t.id, k, S.seal({}), explanation, user.name, clock(), clock(), clock());
        }
      }
      const decisionId = uid();
      db.run('INSERT INTO tv_decisions (id, tenancy_id, report_version, outcome, reasons, explanation, detail, by_name, by_user, at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        decisionId, t.id, report.version, outcome, JSON.stringify(reasons), S.seal(explanation), alternatives || checks.length ? S.seal({ alternatives, checks, deadline }) : null, user.name, user.id, clock());
      const said = `${reasons.map(V.reasonLabel).join('; ')}. ${explanation}`;
      let activation = null;
      if (outcome === 'APPROVE' && full) {
        // Full journey: "Approve and sign" adds the landlord's signature and stores the executed agreement; the tenant
        // then pays the deposit and the first rent (src/server/verification-journey.js).
        activation = J.approve(t, user, body, { decisionId, reportVersion: report.version, ip: meta.ip, userAgent: meta.userAgent });
      } else if (outcome === 'APPROVE') {
        t.verify.stage = 'approved';
        tellTenant(t, 'Your landlord has approved your verification', 'Next, your landlord arranges the tenancy agreement with you and records it as signed, then records your first rent. Your rent account opens after that.', `approve:${t.id}:${report.version}`);
      } else if (outcome === 'REQUEST_EVIDENCE') {
        t.verify.stage = 'evidence_requested'; t.verify.deadline = deadline;
        message(t.id, 'landlord', said, 'request');
        tellTenant(t, 'Your landlord has asked for more evidence', `Please add it by ${fD(deadline)}, then send your verification again.`, `request:${t.id}:${clock()}`);
      } else if (outcome === 'CONDITIONAL') {
        t.verify.stage = 'conditional'; t.verify.deadline = deadline; t.verify.condition = { type: reasons[0], label: V.reasonLabel(reasons[0]), text: explanation, deadline };
        message(t.id, 'landlord', said, 'condition');
        tellTenant(t, 'Your landlord has set a condition', `Your landlord can go ahead if a condition is met by ${fD(deadline)}. Open RentWatch to see it and what you can do if you disagree.`, `condition:${t.id}:${clock()}`);
      } else {
        t.verify.stage = 'declined';
        message(t.id, 'landlord', said, 'decline');
        tellTenant(t, 'Your landlord’s decision', 'Your landlord has decided not to go ahead and has given reasons. Open RentWatch to read them and to see how to ask for a review.', `decline:${t.id}:${report.version}`);
      }
      auditT(t, user.name, `Verification decision on report version ${report.version}: ${V.OUTCOMES.find(o => o[0] === outcome)[1]} (${reasons.join(', ')}).`);
      t.rev++;
      return { ok: true, stage: t.verify.stage, reportVersion: report.version, ...(activation ? { agreed: true, agreement: { documentId: activation.documentId, hash: activation.hash } } : {}) };
    });
  }

  // Missing evidence is never a decline: after the deadline, the landlord records the verification as lapsed (C8).
  function lapse(user, tid, body) {
    const explanation = str(body.explanation, 1000);
    if (explanation.length < 10) throw bad('Say what was asked for and when.');
    if (V.PROHIBITED_TERMS.test(explanation)) throw bad('Remove words about protected characteristics, benefits, children or immigration permission.');
    return ownerMutate(user, tid, t => {
      if (!['evidence_requested', 'conditional'].includes(t.verify.stage)) throw conflict('Only a request the tenant hasn’t answered can lapse.');
      if (!t.verify.deadline || t.verify.deadline >= T0()) throw conflict(`The tenant has until ${t.verify.deadline ? fD(t.verify.deadline) : 'the deadline'} to reply.`);
      db.run('INSERT INTO tv_decisions (id, tenancy_id, report_version, outcome, reasons, explanation, by_name, by_user, at) VALUES (?,?,?,?,?,?,?,?,?)', uid(), t.id, t.verify.reportVersion || null, 'LAPSE', '[]', S.seal(explanation), user.name, user.id, clock());
      t.verify.stage = 'lapsed';
      message(t.id, 'landlord', explanation, 'lapse');
      tellTenant(t, 'Your verification has lapsed', 'The evidence your landlord asked for didn’t arrive by the date given. This is not a decision against you. Contact your landlord if you still want to go ahead.', `lapse:${t.id}`);
      auditT(t, user.name, 'Verification recorded as lapsed (no reply to a request by its deadline). Not a decline.');
      t.rev++;
      return { ok: true };
    });
  }

  // The landlord reopens the verification for a fresh decision (after a review, a lapse, or to record an adult's check).
  function reopen(user, tid, body) {
    const reason = str(body.reason, 1000);
    if (reason.length < 5) throw bad('Give a reason.');
    return ownerMutate(user, tid, t => {
      if (!['declined', 'lapsed', 'evidence_requested', 'conditional'].includes(t.verify.stage)) throw conflict('Nothing to reopen.');
      t.verify.stage = 'submitted';
      if (t.verify.reviewOpen) { message(t.id, 'landlord', `Review outcome: reopened. ${reason}`, 'review_outcome'); t.verify.reviewOpen = null; }
      const v = refreshReport(t);
      auditT(t, user.name, `Verification reopened for a new decision: ${reason}`);
      tellTenant(t, 'Your landlord has reopened your verification', 'Your landlord is looking at your verification again. You can still add or correct evidence.', `reopen:${t.id}:${clock()}`);
      t.rev++;
      return { ok: true, version: v };
    });
  }
  function reviewOutcome(user, tid, body) {
    const text = str(body.text, 1500);
    if (text.length < 10) throw bad('Tell the tenant what you considered and the outcome.');
    if (body.outcome === 'reopen') return reopen(user, tid, { reason: text });
    return ownerMutate(user, tid, t => {
      if (!t.verify.reviewOpen) throw conflict('There is no review request open.');
      if (V.PROHIBITED_TERMS.test(text)) throw bad('Remove words about protected characteristics, benefits, children or immigration permission.');
      message(t.id, 'landlord', `Review outcome: decision stands. ${text}`, 'review_outcome');
      t.verify.reviewOpen = null;
      tellTenant(t, 'Your landlord has reviewed the decision', 'Your landlord has considered your review request and told you the outcome in RentWatch.', `reviewout:${t.id}:${clock()}`);
      auditT(t, user.name, 'Review request answered: decision stands.');
      t.rev++;
      return { ok: true };
    });
  }

  function landlordMessage(user, tid, body) {
    const text = str(body.text, 2000);
    if (text.length < 2) throw bad('Write a message.');
    return ownerMutate(user, tid, t => {
      message(t.id, 'landlord', text);
      tellTenant(t, 'Message from your landlord', 'Your landlord sent you a message about your verification.', 'lmsg:' + uid());
      t.rev++;
      return { ok: true };
    });
  }

  // Only after an approval: the agreement signed outside RentWatch (no e-signature outside the demo).
  function agreement(user, tid, body) {
    const signedOn = String(body.signedOn || '');
    if (!isDate(signedOn) || signedOn > T0()) throw bad('Enter the date the agreement was signed (not in the future).');
    const where = str(body.where, 200);
    if (!where) throw bad('Say where the signed agreement is kept.');
    if (!body.confirm) throw bad('Confirm the tenant and you signed the same version of the agreement.');
    return ownerMutate(user, tid, t => {
      if (t.verify.stage !== 'approved') throw conflict(t.verify.stage === 'declined' ? 'A declined verification never unlocks the agreement.' : 'Approve the verification first.');
      t.verify.agreement = { signedOn, where, outside: true, by: user.name, at: clock() };
      t.verify.stage = 'signed';
      auditT(t, user.name, `Tenancy agreement recorded as signed outside RentWatch on ${fD(signedOn)} (kept: ${where}).`, 'shared');
      t.rev++;
      return { ok: true };
    });
  }

  // Last gate: the initial rent, recorded once; the tenancy starts and the tenant's rent account opens.
  function initialRent(user, tid, body) {
    const amount = V.toPence(body.amount), receivedOn = String(body.receivedOn || '');
    if (!amount || amount <= 0) throw bad('Enter the initial rent received.');
    if (!isDate(receivedOn) || receivedOn > T0()) throw bad('Enter the date it was received (not in the future).');
    if (!body.confirm) throw bad('Confirm the money has reached you.');
    return ownerMutate(user, tid, t => {
      if (t.verify.stage !== 'signed') throw conflict(t.verify.stage === 'approved' ? 'Record the signed agreement first.' : 'Approve the verification and record the signed agreement first.');
      if (amount > t.rent) throw bad(`The initial rent can’t be more than one month’s rent (${gbp(t.rent)}).`);
      // Once, by its source event; before activation so the first charge isn't flagged as a shortfall.
      repo.addEntry(t, { type: 'receipt', p: -amount, d: receivedOn, ref: 'Initial rent', src: 'Initial rent paid before the tenancy started, recorded by the landlord', sourceEvent: 'verify-initial:' + t.id }, user.name);
      t.sendInvite = false;
      const res = setupStep(t, { step: 6, data: { confirm: true } }, { ...ctxFor(user, t), verificationActivation: true });
      if (!res?.activated) throw conflict('The tenancy could not be started.');
      t.verify.initialRent = { amount, receivedOn, by: user.name, at: clock() };
      t.verify.stage = 'released'; t.verify.releasedAt = clock();
      auditT(t, user.name, `Initial rent of ${gbp(amount)} recorded (received ${fD(receivedOn)}). Verification complete; tenancy started.`, 'shared');
      tellTenant(t, 'Your rent account is open', `Your tenancy at ${t.address} has started and your rent account is open in RentWatch.`, `released:${t.id}`);
      return { ok: true };
    });
  }

  /* ---------- operations staff (C11) ---------- */
  const STAFF_ROLES = ['verification', 'compliance', 'manager'];
  const needReason = r => { const s = str(r, 500); if (s.length < 10) throw bad('Give a reason for opening this record (at least 10 characters).'); return s; };
  function staffOpen(s, tid, body) {
    ops.requireStaff(s, ...STAFF_ROLES);
    const reason = needReason(body.reason);
    const t = repo.load(String(tid));
    if (!t || !V.held(t)) throw notFound();
    ops.audit(s.id, 'verification.open', t.id, reason);
    logAccess(t.id, 'summary.view', 'staff', s.id, s.name, { reason });
    const report = currentReport(t.id);
    // No follow-up dates, no Right to Rent copies, no answers: the report summary and the process record only.
    return { stage: t.verify.stage, report, decisions: decisionsOf(t.id), rightToRent: rtrOf(t.id).map(({ followUp, permissionEnds, ...r }) => r), documents: docsOf(t.id).filter(d => d.check !== 'right_to_rent'), access: accessOf(t.id), reviewOpen: t.verify.reviewOpen || null };
  }
  function staffRequest(s, tid, body) {
    ops.requireStaff(s, ...STAFF_ROLES);
    const reason = needReason(body.reason);
    const t = repo.load(String(tid));
    if (!t || !V.held(t)) throw notFound();
    const hours = Math.min(Math.max(Number(body.hours) || 1, 1), GRANT_MAX_HOURS);
    const actionId = 'tvg_' + uid();
    return ops.request(s, 'verification_access', { tenancyId: t.id, staffId: s.id, hours, actionId }, reason);
  }
  function staffDocument(s, tid, docId, body) {
    ops.requireStaff(s, ...STAFF_ROLES);
    const reason = needReason(body.reason);
    const d = db.get(`SELECT * FROM tv_documents WHERE id = ? AND tenancy_id = ? AND status = 'current'`, String(docId), String(tid));
    if (!d) throw notFound();
    if (d.check_kind === 'right_to_rent') { ops.audit(s.id, 'verification.rtr_copy.denied', d.id, reason); throw new HttpError(403, 'Right to Rent copies are not open to staff, except for a recorded legal or security incident handled by the Founder.'); }
    if (!db.get('SELECT id FROM tv_staff_grants WHERE staff_id = ? AND tenancy_id = ? AND expires_at > ?', s.id, d.tenancy_id, clock())) {
      ops.audit(s.id, 'verification.document.denied', d.id, reason);
      throw new HttpError(403, 'Opening a verification document needs a second person’s approval. Ask for access first.');
    }
    ops.audit(s.id, 'verification.document.view', d.id, reason);
    logAccess(d.tenancy_id, 'document.view', 'staff', s.id, s.name, { doc: d.id, reason });
    return fileOut(d);
  }

  /* ---------- scheduled work ---------- */
  // Follow-up checks for a time-limited right to rent: the landlord is reminded 28 and 7 days before (landlord only).
  function remindFollowUps() {
    let sent = 0;
    for (const r of db.all('SELECT * FROM tv_rtr WHERE follow_up IS NOT NULL')) {
      for (const days of [28, 7]) {
        if (addDays(T0(), days) < r.follow_up || String(r.reminded || '').split(',').includes(String(days))) continue;
        if (r.follow_up < T0()) continue;
        const t = repo.load(r.tenancy_id);
        if (!t) continue;
        tellLandlord(t, 'A Right to Rent follow-up check is due', `A follow-up Right to Rent check for an adult at ${t.address} is due by ${fD(r.follow_up)}. Make it through a prescribed route. If it shows the person no longer has the right to rent, you must report it to the Home Office.`, `rtrfu:${r.id}:${days}`);
        db.run('UPDATE tv_rtr SET reminded = ? WHERE id = ?', [r.reminded, days].filter(Boolean).join(','), r.id);
        sent++;
      }
    }
    return { sent };
  }

  // Deletion (C12): inert until TV_RETENTION is approved; force runs it by hand (tests). A legal hold (an open review)
  // pauses it. The deletion log records what kind of item went and how many, never their content.
  function retentionSweep({ force = false, rules = V.TV_RETENTION } = {}) {
    if (!rules.approved && !force) return { ran: false, reason: rules.status };
    const p = rules.periods, day = 864e5, out = [];
    const shred = (tid, where, args, item, rule) => {
      const n = db.run(`UPDATE tv_documents SET status = 'deleted', data = NULL, wrapped_key = NULL, removed_at = ? WHERE tenancy_id = ? AND status IN ('current','removed') AND data IS NOT NULL ${where}`, clock(), tid, ...args).changes;
      if (n) { db.run('INSERT INTO tv_deletions (id, tenancy_id, item, count, rule, at) VALUES (?,?,?,?,?,?)', uid(), tid, item, n, rule, clock()); out.push({ tid, item, n }); }
    };
    for (const r of db.all('SELECT id, doc FROM tenancies')) {
      const v = JSON.parse(r.doc).verify;
      if (!v?.required || v.reviewOpen) continue; // legal hold
      const last = db.get('SELECT MAX(at) AS at FROM tv_decisions WHERE tenancy_id = ?', r.id)?.at;
      if (last && clock() - last > p.creditReportDaysAfterDecision * day) shred(r.id, `AND check_kind = 'credit'`, [], 'credit report', 'creditReportDaysAfterDecision');
      if (['declined', 'lapsed'].includes(v.stage) && last && clock() - last > p.notLetMonthsAfterDecision * 30 * day) {
        shred(r.id, '', [], 'all documents', 'notLetMonthsAfterDecision');
        const n = db.run(`UPDATE tv_checks SET answers = ?, landlord_record = NULL WHERE tenancy_id = ?`, S.seal({ deleted: true }), r.id).changes;
        if (n) db.run('INSERT INTO tv_deletions (id, tenancy_id, item, count, rule, at) VALUES (?,?,?,?,?,?)', uid(), r.id, 'answers', n, 'notLetMonthsAfterDecision', clock());
        // Stripe Identity records go with the report, once Stripe has been asked to redact the session (or there was none).
        const k = db.run('DELETE FROM tv_identity WHERE tenancy_id = ? AND (session_id IS NULL OR redaction_requested_at IS NOT NULL)', r.id).changes;
        if (k) db.run('INSERT INTO tv_deletions (id, tenancy_id, item, count, rule, at) VALUES (?,?,?,?,?,?)', uid(), r.id, 'identity check records', k, 'notLetMonthsAfterDecision', clock());
      }
      // Right to Rent copies stay for the tenancy and a year after it; other evidence goes after the period.
      if (v.stage === 'released' && v.releasedAt && clock() - v.releasedAt > p.evidenceDaysAfterInitialRent * day) shred(r.id, `AND check_kind <> 'right_to_rent'`, [], 'evidence after move-in', 'evidenceDaysAfterInitialRent');
    }
    return { ran: true, deleted: out };
  }

  /* ---------- a draft tenancy deleted by the landlord (src/server/tenancy-delete.js) ---------- */
  // Money or the landlord's signature keeps the tenancy: 'deposit' (paid or protected) or 'signed' (executed agreement).
  function deletionBlock(t) {
    if (db.get(`SELECT id FROM tv_deposits WHERE tenancy_id = ? AND (status = 'protected' OR paid_at IS NOT NULL) LIMIT 1`, t.id)) return 'deposit';
    if (db.get(`SELECT id FROM tv_agreements WHERE tenancy_id = ? AND (kind = 'final' OR landlord_signed_at IS NOT NULL) LIMIT 1`, t.id)) return 'signed';
    return null;
  }
  // In the caller's transaction: every verification record of the tenancy goes (answers, sealed documents, reports,
  // decisions, Right to Rent records, messages, access log, unsigned or tenant-signed agreements, deposit starts,
  // summaries). A Stripe Identity session not yet asked to be redacted stays, marked withdrawn, until redactDeleted
  // has asked Stripe (the redaction sweep retries one that fails). The deletion log keeps counts only.
  function purgeTenancy(tid) {
    const ts = clock();
    db.run('UPDATE tv_identity SET withdrawn_at = COALESCE(withdrawn_at, ?), updated_at = ? WHERE tenancy_id = ? AND session_id IS NOT NULL AND redaction_requested_at IS NULL', ts, ts, tid);
    const pending = db.all('SELECT id FROM tv_identity WHERE tenancy_id = ? AND session_id IS NOT NULL AND redaction_requested_at IS NULL', tid).map(r => r.id);
    let removed = Number(db.run('DELETE FROM tv_identity WHERE tenancy_id = ? AND (session_id IS NULL OR redaction_requested_at IS NOT NULL)', tid).changes);
    const items = [['tv_documents', 'documents'], ['tv_checks', 'answers'], ['tv_reports', 'reports'], ['tv_decisions', 'decisions'], ['tv_rtr', 'Right to Rent records'], ['tv_messages', 'messages'],
      ['tv_access', 'access log'], ['tv_staff_grants', 'staff access grants'], ['tv_agreements', 'agreement signatures'], ['tv_deposits', 'deposit records'], ['tv_assessments', 'summaries'], ['tv_deliveries', 'document deliveries']];
    for (const [tb, item] of items) {
      const n = Number(db.run(`DELETE FROM ${tb} WHERE tenancy_id = ?`, tid).changes);
      if (n) { removed += n; db.run('INSERT INTO tv_deletions (id, tenancy_id, item, count, rule, at) VALUES (?,?,?,?,?,?)', uid(), tid, item, n, 'tenancyDeletedByLandlord', ts); }
    }
    return { removed, pending };
  }
  // After the commit: ask Stripe to redact each identity session left by purgeTenancy, then drop its record.
  async function redactDeleted(ids = []) {
    if (!identity || !ids.length) return { requested: 0 };
    let requested = 0;
    for (const id of ids) {
      const r = db.get('SELECT * FROM tv_identity WHERE id = ?', id);
      if (!r) continue;
      const rec = idRow(r);
      if (['created', 'requires_input'].includes(rec.status)) { try { await identity.cancel(rec.sessionId); } catch { /* finished or expired */ } }
      if (await requestRedaction(rec)) {
        db.run('DELETE FROM tv_identity WHERE id = ?', id);
        db.run('INSERT INTO tv_deletions (id, tenancy_id, item, count, rule, at) VALUES (?,?,?,?,?,?)', uid(), rec.tenancyId, 'identity check records', 1, 'tenancyDeletedByLandlord', clock());
        requested++;
      }
    }
    return { requested };
  }

  /* ---------- demo ---------- */
  function wipe() { for (const tb of TABLES) db.exec(`DELETE FROM ${tb}`); }
  async function seed({ properties }) {
    const owner = db.get(`SELECT u.id, u.org_id, u.name FROM users u JOIN orgs o ON o.owner_id = u.id WHERE u.email = 'demo@rentwatch.example'`);
    if (!owner) return;
    const hash = await hashPassword(DEMO_VERIFY.password);
    const t0 = T0(), ts = clock(), start = addDays(t0, 21);
    db.tx(() => {
      let pid;
      try { pid = properties.insert(owner.org_id, { address: '9 Cardigan Road, Leeds', postcode: 'LS6 1LF', kind: 'flats', authority: 'Leeds City Council', licensing: 'none', name: '', notes: 'Fictional demo property' }); }
      catch { pid = db.all('SELECT id, doc FROM properties WHERE org_id = ?', owner.org_id).find(p => JSON.parse(p.doc).postcode === 'LS6 1LF')?.id; }
      const userId = uid();
      const t = repo.create({ ...newTenancyDoc({ orgId: owner.org_id, actorName: owner.name, propertyId: pid }), status: 'draft', setupStep: 6, unit: 'Flat 1', address: 'Flat 1, 9 Cardigan Road, Leeds', postcode: 'LS6 1LF',
        authority: 'Leeds City Council', scope: { eng: true, type: true, single: true, monthly: true, auth: true }, start, firstDue: start, dueDay: Number(start.slice(8)), shortMonth: 'last', rent: 100000, ref: 'CR9-MORGAN', deposit: 115300,
        tenant: { name: DEMO_VERIFY.name, email: DEMO_VERIFY.email, phone: '', channel: 'email', format: 'standard', safe: '' }, tenantUser: userId,
        verify: { required: true, stage: 'submitted', since: ts - 3 * 864e5, reportStarted: true, adultCount: 1 } });
      db.run(`INSERT INTO users (id, org_id, role, name, email, pw_hash, verified, tenancy_id, terms_version, created_at) VALUES (?,?, 'tenant', ?,?,?,1,?,?,?)`, userId, owner.org_id, DEMO_VERIFY.name, DEMO_VERIFY.email, hash, t.id, TERMS_VERSION, ts - 3 * 864e5);
      const put = (kind, answers, review = null) => db.run('INSERT INTO tv_checks (id, tenancy_id, kind, state, answers, review, review_note, review_by, review_at, notice_version, privacy_version, updated_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
        uid(), t.id, kind, 'submitted', S.seal(answers), review, review ? 'Checked against the uploaded document (FICTIONAL demo).' : null, review ? owner.name : null, review ? ts - 864e5 : null, V.NOTICE_VERSION, TERMS_VERSION, ts - 2 * 864e5, ts - 3 * 864e5);
      const doc = (kind, type, name, lines) => { const s = S.sealFile(simplePdf(['FICTIONAL SAMPLE - NOT A REAL DOCUMENT', ...lines])); db.run(`INSERT INTO tv_documents (id, tenancy_id, check_kind, evidence_type, name, mime, size, data, wrapped_key, redacted, health, notice_version, status, uploaded_by, created_at) VALUES (?,?,?,?,?, 'application/pdf', ?,?,?,0,0,?, 'current', ?, ?)`, uid(), t.id, kind, type, name, 600, s.data, s.wrapped, V.NOTICE_VERSION, userId, ts - 2 * 864e5); };
      put('personal', { legalName: DEMO_VERIFY.name, otherNames: '', dob: '1994-03-14', phone: '07700 900555', currentAddress: '12 Example Street, Leeds LS2 0AA (fictional)', currentSince: '2023-08-01', previousAddresses: '' }, 'verified');
      put('right_to_rent', { route: 'share_code', shareCode: 'W4X7K2P9Q', dob: '1994-03-14', otherAdults: '', note: '' });
      put('address', { evidence: 'document', explanation: '' }, 'verified');
      doc('address', 'council_tax', 'council-tax-2026.pdf', ['Council tax bill (fictional)', 'Riley Morgan, 12 Example Street, Leeds']);
      put('employment', { status: 'employed', employer: 'Fictional Analytics Ltd', jobTitle: 'Data analyst', since: '2022-02-01', note: '' });
      put('income', { sources: [{ who: 'me', jointName: '', jointConsent: false, kind: 'employment', payer: 'Fictional Analytics Ltd', amount: 300000, period: 'monthly', basis: 'gross' }], noIncome: false, note: '' });
      doc('income', 'payslip', 'payslip-november.pdf', ['Payslip (fictional)', 'Gross pay for the month: GBP 3,000.00']);
      put('credit', { provide: 'no', note: 'I would rather not.' });
      put('rental_history', { firstTime: false, history: '12 Example Street, Leeds: August 2023 to now, £850 a month (fictional)', note: '' });
      put('reference', { available: 'yes', refName: 'A. Landlord (fictional)', refContact: 'previous.landlord@example.com', refRelationship: 'Landlord at 12 Example Street', permission: true, reason: '' });
      const tt = repo.load(t.id);
      refreshReport(tt);
      repo.save(tt, t.rev);
      repo.audit({ orgId: owner.org_id, tid: t.id, actor: owner.name, text: 'Setup confirmed. Waiting for tenant verification before the tenancy starts (FICTIONAL demo).' });
    });
    await seedJourney(owner, properties);
  }
  // A fictional full-journey tenancy (landlord set-up) at the landlord-report stage: checks sent and the agreement signed.
  // The landlord still records Right to Rent, then approves and signs; the deposit and first rent come after that.
  async function seedJourney(owner, properties) {
    const P = DEMO_JOURNEY, name = `${P.firstName} ${P.lastName}`;
    const hash = await hashPassword(P.password);
    const t0 = T0(), ts = clock(), start = addDays(t0, 28), dueDay = Math.min(28, Number(start.slice(8)));
    let tid;
    db.tx(() => {
      let pid;
      try { pid = properties.insert(owner.org_id, { address: '22 Ash Grove, Leeds', postcode: 'LS6 1HD', kind: 'house', authority: 'Leeds City Council', licensing: 'none', name: '', notes: 'Fictional demo property' }); }
      catch { pid = db.all('SELECT id, doc FROM properties WHERE org_id = ?', owner.org_id).find(p => JSON.parse(p.doc).postcode === 'LS6 1HD')?.id; }
      const userId = uid(), rent = 95000;
      const t = repo.create({ ...newTenancyDoc({ orgId: owner.org_id, actorName: owner.name, propertyId: pid }), status: 'draft', setupStep: 6, unit: '', address: '22 Ash Grove, Leeds', postcode: 'LS6 1HD',
        authority: 'Leeds City Council', scope: { eng: true, type: true, single: true, monthly: true, auth: true }, start, firstDue: firstDueFor(start, dueDay), dueDay, shortMonth: 'last', rent, ref: 'QUINN-DEMO', deposit: Math.floor(rent * 12 / 52) * 5,
        fromOnboarding: true, tenant: { name, email: P.email, phone: '', channel: 'email', format: 'standard', safe: '' }, tenantUser: userId,
        verify: { required: true, stage: 'submitted', flow: V.FLOW_FULL, stripeIdentity: true, since: ts - 4 * 864e5, joinedAt: ts - 3 * 864e5, reportStarted: true, adultCount: 1, tenantDetails: { firstName: P.firstName, lastName: P.lastName, phone: '07700 900777', at: ts - 3 * 864e5 } } });
      tid = t.id;
      db.run(`INSERT INTO users (id, org_id, role, name, email, pw_hash, verified, tenancy_id, terms_version, created_at) VALUES (?,?, 'tenant', ?,?,?,1,?,?,?)`, userId, owner.org_id, name, P.email, hash, t.id, TERMS_VERSION, ts - 3 * 864e5);
      const put = (kind, answers) => db.run('INSERT INTO tv_checks (id, tenancy_id, kind, state, answers, notice_version, privacy_version, updated_at, created_at) VALUES (?,?,?,?,?,?,?,?,?)', uid(), t.id, kind, 'submitted', S.seal(answers), V.NOTICE_VERSION, TERMS_VERSION, ts - 2 * 864e5, ts - 3 * 864e5);
      const doc = (kind, type, file, lines) => { const s = S.sealFile(simplePdf(['FICTIONAL SAMPLE - NOT A REAL DOCUMENT', ...lines])); db.run(`INSERT INTO tv_documents (id, tenancy_id, check_kind, evidence_type, name, mime, size, data, wrapped_key, redacted, health, notice_version, status, uploaded_by, created_at) VALUES (?,?,?,?,?, 'application/pdf', ?,?,?,0,0,?, 'current', ?, ?)`, uid(), t.id, kind, type, file, 600, s.data, s.wrapped, V.NOTICE_VERSION, userId, ts - 2 * 864e5); };
      put('personal', V.cleanAnswers('personal', { legalName: name, phone: '07700 900777' }));
      put('identity', { method: 'upload', declinedStripe: false, note: '' });
      doc('identity', 'passport', 'passport.pdf', ['Passport (fictional)', name]);
      put('right_to_rent', { route: 'share_code', shareCode: 'Q7R2T9K4M', dob: '1992-06-02', otherAdults: '', note: '' });
      put('address', { evidence: 'document', explanation: '', currentAddress: '5 Example Court, Leeds LS2 9ZZ (fictional)' });
      doc('address', 'utility_bill', 'utility-bill-november.pdf', ['Utility bill (fictional)', `${name}, 5 Example Court, Leeds`]);
      put('employment', { status: 'employed', employer: 'Fictional Design Studio Ltd', jobTitle: 'Designer', since: '2021-09-01', note: '' });
      put('income', V.cleanAnswers('income', { annualGross: '42000' }));
      put('credit', { consentAt: ts - 2 * 864e5, consentVersion: V.CREDIT_NOTICE_VERSION, declined: false, sharedAt: ts - 2 * 864e5 + 6e5, explanation: '', result: { ref: 'crd_sbx_demo', search: 'soft', simulated: true, checkedAt: ts - 2 * 864e5, nameLinked: true, records: [], limitedHistory: false } });
      put('guarantor', V.cleanAnswers('guarantor', { provide: 'no' }));
      const tt = repo.load(t.id);
      refreshReport(tt);
      repo.save(tt, t.rev);
      repo.audit({ orgId: owner.org_id, tid: t.id, actor: owner.name, text: 'Set-up completed on the website; invitation sent (FICTIONAL demo).' });
    });
    // The demo landlord's address for service (FICTIONAL), needed in the agreement the tenant signs.
    const sr = db.get('SELECT doc FROM org_settings WHERE org_id = ?', owner.org_id), sd = sr ? JSON.parse(sr.doc) : {};
    if (!sd.business?.noticeAddress) db.run(`INSERT INTO org_settings (org_id, doc, updated_at) VALUES (?,?,?) ON CONFLICT(org_id) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at`, owner.org_id, JSON.stringify({ ...sd, business: { ...(sd.business || {}), noticeAddress: '1 Fictional Office Row, Leeds LS1 4AA (FICTIONAL)' } }), clock());
    { const tl = repo.load(tid); J.demoSign(tl, tl.tenantUser); }
    repo.mutate(tid, t => { J.maybeReady(t); t.rev++; });
  }

  return { on: true, journey: J, onJoined: (t, d) => J.onJoined(t, d), identityOn: !!identity, identityStart, identityRefresh, identityEvent, identityAnotherWay, redactionSweep, forOwnerLoad: forOwner, tenantState, tenantRecord, ownerState, saveCheck, upload, removeDocument, submit, tenantMessage, askReview, stepUpStart, stepUpConfirm, tenantDocument,
    ownerAnswers, ownerDocument, review, recordRtr, adults, recordReference, decide, lapse, reopen, reviewOutcome, landlordMessage, agreement, initialRent,
    staffOpen, staffRequest, staffDocument, viewsOf, remindFollowUps, retentionSweep, deletionBlock, purgeTenancy, redactDeleted, wipe, seed, currentReport };
}

// Routes. Registered only when the module exists (the area is released and a document key is set).
export function mountVerification({ route, sroute, Vf, sendNow, viewLog = null }) {
  const body = { bodyLimit: 16 * 1024 };
  const withSend = fn => async args => { const r = await fn(args); await sendNow(); return r; };
  // Tenant
  route('PUT', '/api/verification/checks/:kind', ({ user, params, body: b }) => Vf.saveCheck(user, params.kind, b), body);
  route('POST', '/api/verification/checks/:kind/documents', ({ user, params, body: b }) => ({ ok: true, document: Vf.upload(user, params.kind, b) }), { bodyLimit: Math.ceil(V.MAX_TV_BYTES * 4 / 3) + 8192 });
  route('POST', '/api/verification/documents/:doc/remove', ({ user, params }) => Vf.removeDocument(user, params.doc));
  route('GET', '/api/verification/documents/:doc', ({ user, params }) => Vf.tenantDocument(user, params.doc));
  route('POST', '/api/verification/submit', withSend(({ user, body: b }) => Vf.submit(user, b)), body);
  route('POST', '/api/verification/messages', withSend(({ user, body: b }) => Vf.tenantMessage(user, b)), body);
  route('POST', '/api/verification/review-request', withSend(({ user, body: b }) => Vf.askReview(user, b)), body);
  route('POST', '/api/verification/step-up', withSend(({ user }) => Vf.stepUpStart(user)), body);
  route('POST', '/api/verification/step-up/confirm', ({ user, body: b }) => Vf.stepUpConfirm(user, b), body);
  // Stripe Identity (test mode only): registered only when the adapter runs on this server.
  if (Vf.identityOn) {
    route('POST', '/api/verification/identity/stripe/start', ({ user, body: b }) => Vf.identityStart(user, b), { ...body, async: true });
    route('POST', '/api/verification/identity/stripe/refresh', ({ user }) => Vf.identityRefresh(user), { ...body, async: true });
    route('POST', '/api/verification/identity/another-way', ({ user }) => Vf.identityAnotherWay(user), { ...body, async: true });
  }
  // Full tenant journey (landlord set-up tenancies): credit check, deposit, agreement.
  const J = Vf.journey;
  route('POST', '/api/verification/credit/check', ({ user, body: b }) => J.creditCheck(user, b), body);
  route('POST', '/api/verification/credit/share', ({ user, body: b }) => J.creditShare(user, b), body);
  route('POST', '/api/verification/credit/decline', ({ user }) => J.creditDecline(user), body);
  route('GET', '/api/verification/agreement', ({ user }) => J.tenantAgreement(user));
  route('POST', '/api/verification/agreement/shown', ({ user, body: b }) => J.shown(user, b), body);
  route('POST', '/api/verification/agreement/sign', withSend(({ user, body: b, ip, req }) => J.sign(user, b, { ip, userAgent: req.headers['user-agent'] })), body);
  route('POST', '/api/verification/agreement/withdraw', withSend(({ user }) => J.withdraw(user)), body);
  // After both signatures: the deposit (custodial scheme, sandbox) and the first month's rent (to the landlord).
  route('POST', '/api/verification/deposit/pay', ({ user }) => J.depositPay(user), { ...body, async: true });
  route('POST', '/api/verification/deposit/confirm', withSend(({ user, body: b }) => J.depositConfirm(user, b)), { ...body, async: true });
  route('POST', '/api/verification/rent/pay', ({ user, body: b }) => ({ ok: true, payment: J.rentPay(user, b) }), { ...body, async: true });
  route('GET', '/api/verification/inventory', ({ user }) => J.inventoryDocument(user));
  route('POST', '/api/verification/inventory/comment', withSend(({ user, body: b }) => J.inventoryComment(user, b)), body);
  // The landlord opening the tenant's checks or agreement is in the tenant's Audit log (src/server/views.js).
  route('GET', '/api/verification/tenancies/:id/agreement', ({ user, params }) => { const r = J.ownerAgreement(user, params.id); viewLog?.landlord(user, params.id, 'Opened your tenancy agreement'); return r; });
  route('POST', '/api/verification/tenancies/:id/terms', withSend(({ user, params, body: b }) => J.changeTerms(user, params.id, b)), body);
  // Landlord (organisation owner)
  route('GET', '/api/verification/tenancies/:id', ({ user, params }) => { const r = Vf.ownerState(Vf.forOwnerLoad(user, params.id)); viewLog?.landlord(user, params.id, 'Opened your checks'); return r; });
  route('GET', '/api/verification/tenancies/:id/checks/:kind', ({ user, params }) => Vf.ownerAnswers(user, params.id, params.kind));
  route('GET', '/api/verification/tenancies/:id/documents/:doc', ({ user, params }) => Vf.ownerDocument(user, params.id, params.doc));
  route('POST', '/api/verification/tenancies/:id/checks/:kind/review', withSend(({ user, params, body: b }) => Vf.review(user, params.id, params.kind, b)), body);
  route('POST', '/api/verification/tenancies/:id/right-to-rent', ({ user, params, body: b }) => Vf.recordRtr(user, params.id, b), body);
  route('POST', '/api/verification/tenancies/:id/adults', ({ user, params, body: b }) => Vf.adults(user, params.id, b), body);
  route('POST', '/api/verification/tenancies/:id/reference', withSend(({ user, params, body: b }) => Vf.recordReference(user, params.id, b)), body);
  route('POST', '/api/verification/tenancies/:id/decision', withSend(({ user, params, body: b, ip, req }) => Vf.decide(user, params.id, b, { ip, userAgent: req.headers['user-agent'] })), body);
  route('POST', '/api/verification/tenancies/:id/lapse', withSend(({ user, params, body: b }) => Vf.lapse(user, params.id, b)), body);
  route('POST', '/api/verification/tenancies/:id/reopen', withSend(({ user, params, body: b }) => Vf.reopen(user, params.id, b)), body);
  route('POST', '/api/verification/tenancies/:id/review-outcome', withSend(({ user, params, body: b }) => Vf.reviewOutcome(user, params.id, b)), body);
  route('POST', '/api/verification/tenancies/:id/messages', withSend(({ user, params, body: b }) => Vf.landlordMessage(user, params.id, b)), body);
  route('POST', '/api/verification/tenancies/:id/agreement', ({ user, params, body: b }) => Vf.agreement(user, params.id, b), body);
  route('POST', '/api/verification/tenancies/:id/initial-rent', withSend(({ user, params, body: b }) => Vf.initialRent(user, params.id, b)), body);
  // Operations staff (admin host only, like every /api/v1/ops route)
  sroute('POST', '/api/v1/ops/verification/:id/open', ({ staff, params, body: b }) => Vf.staffOpen(staff, params.id, b), body);
  sroute('POST', '/api/v1/ops/verification/:id/access-request', ({ staff, params, body: b }) => Vf.staffRequest(staff, params.id, b), body);
  sroute('POST', '/api/v1/ops/verification/:id/documents/:doc', ({ staff, params, body: b }) => Vf.staffDocument(staff, params.id, params.doc, b), body);
}
