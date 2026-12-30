// The full tenant journey after the invitation (Founder request 29 Dec 2026, reworked on the Founder's decisions on
// Legal's memo of the same day), on top of tenant verification (src/server/verification.js). Only for tenancies made by
// the landlord set-up (t.verify.flow === 'full'); every other verification keeps the earlier flow.
//
// Order: tenant details -> checks -> the tenant reads and signs the agreement (tick) -> RentWatch summary -> landlord
// report -> landlord "Approve and sign" -> the tenant pays the deposit (to the custodial scheme) and the first month's
// rent (to the landlord's own account) -> the tenancy opens in RentWatch, and legally starts on its start date.
//
//   1. Personal details when the tenant accepts the invitation (src/server/app.js); onJoined() records them.
//   2. Checks (verification.js), with the credit check here: consent first, a soft search through the credit adapter
//      (src/server/credit-check.js; SANDBOX only). The tenant sees the result first, can add an explanation and shares
//      it; the landlord sees facts only.
//   3. Agreement (src/shared/tenancy-agreement.js, Legal's DRAFT template): the landlord's name and address for service
//      are in the text from the start. The tenant opens it (each document shown is logged), then ticks the box: a
//      signature record per signer (who, template version, SHA-256 of the exact text shown, tick label and version,
//      unticked by default, time, IP, user agent, the documents shown before signing). Any change to a filled-in value
//      afterwards (terms or the landlord's details) makes it lapse: the tenant signs again. The tenant can withdraw
//      before the landlord signs. TODO(Founder decision pending): an emailed one-time code at the moment of signing
//      (Legal memo 3.5 item 2); the hook is signingStepUp() below, which does nothing yet.
//   4. RentWatch summary (src/shared/tenant-assessment.js): rules-based, structured fields only, never a decision; the
//      tenant and the landlord see the same summary. When the checks are sent and the agreement signed, the landlord is
//      told "Your tenant's report is ready".
//   5. "Approve and sign" (verification.js decide): needs the landlord's confirmation, Right to Rent for every adult and
//      the tenant's current signature. It adds the landlord's signature line and date, stores the executed agreement
//      with a completion certificate (PDF in the tenancy's documents: both sides' Evidence) and asks the landlord for the
//      check-in inventory before or at move-in. Stage 'agreed'.
//   6. Money, only after both signatures: the deposit to the custodial scheme adapter (src/server/deposit-scheme.js;
//      SANDBOX: no money moves; RentWatch never holds it; 30-day deadline tracked) and the first month's rent through
//      the existing rent payment (payments.js: Stripe Checkout on the landlord's own connected account, or the
//      simulated provider), recorded as a receipt on the rent account.
//   7. Activation rule: approved and signed by both + deposit protected (or no deposit) + first rent received. The rent
//      account then opens (status active; charges from the first due day on or after the start date). RentWatch never
//      presents this as the legal start: the tenancy starts on its start date.
import { uid, sha256, bad, notFound, conflict, HttpError } from './repo.js';
import { setupStep } from './commands.js';
import { pagedPdf } from './pdf.js';
import { now, T0, gbp, fD, depositCap, TERMS_VERSION, tenancyLimit } from '../shared/domain.js';
import * as V from '../shared/verification.js';
import { termsOf, canonicalTerms, renderAgreement, completionCertificate, TEMPLATE_VERSION, TICK_VERSION, tickLabel, TICK_NOTE, LANDLORD_CONFIRM, DRAFT_BANNER } from '../shared/tenancy-agreement.js';
import { buildAssessment, SUMMARY_NAME } from '../shared/tenant-assessment.js';
import { makeSandboxScheme, makeDepositCollector, protectBy, DEPOSIT_TEST_NOTE, LIVE_SCHEME } from './deposit-scheme.js';
import { makeSandboxCredit } from './credit-check.js';

export const JOURNEY_SCHEMA = `
CREATE TABLE IF NOT EXISTS tv_agreements (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('tenant_signed','withdrawn','final')),
  template_version TEXT NOT NULL, terms_hash TEXT NOT NULL, doc_hash TEXT NOT NULL, content TEXT NOT NULL, tenant_name TEXT NOT NULL, tenant_signed_at INTEGER NOT NULL,
  landlord_name TEXT, landlord_signed_at INTEGER, document_id TEXT, signer_user TEXT, tick_label TEXT, tick_version TEXT, unticked_default INTEGER, ip TEXT, user_agent TEXT,
  deliveries TEXT, auth_method TEXT, decision_id TEXT, report_version INTEGER, final_hash TEXT, created_at INTEGER NOT NULL, UNIQUE (tenancy_id, seq)
);
CREATE TABLE IF NOT EXISTS tv_deposits (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, amount INTEGER NOT NULL, status TEXT NOT NULL CHECK (status IN ('started','protected','cancelled')),
  provider TEXT NOT NULL, payment_ref TEXT NOT NULL UNIQUE, paid_at INTEGER, scheme TEXT, scheme_ref TEXT, transfer_ref TEXT, protected_at INTEGER, protect_by TEXT,
  scheme_record TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tv_deposits_tenancy ON tv_deposits(tenancy_id, created_at);
CREATE TABLE IF NOT EXISTS tv_assessments (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, report_version INTEGER, content TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tv_deliveries (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, item TEXT NOT NULL, label TEXT NOT NULL, hash TEXT, user_id TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tv_deliveries_tenancy ON tv_deliveries(tenancy_id, at);
`;
export const JOURNEY_TABLES = ['tv_agreements', 'tv_deposits', 'tv_assessments', 'tv_deliveries'];
export const READY_SUBJECT = 'Your tenant\u2019s report is ready';
// The documents clause 16 lists, from the tenancy's documents (kind -> label).
const CLAUSE16 = [['epc', 'Energy performance certificate'], ['gas', 'Gas safety record'], ['eicr', 'Electrical installation condition report'], ['licence', 'Property licence']];

const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));
// The first due date on or after the start, on the due day (1 to 28).
export function firstDueFor(start, dueDay) {
  const [y, m, d] = start.split('-').map(Number);
  const pad = n => String(n).padStart(2, '0');
  if (d <= dueDay) return `${y}-${pad(m)}-${pad(dueDay)}`;
  const nm = m === 12 ? 1 : m + 1, ny = m === 12 ? y + 1 : y;
  return `${ny}-${pad(nm)}-${pad(dueDay)}`;
}
const firstRentEvent = tid => 'pay-first:' + tid;

export function makeJourney(db, h) {
  const { S, repo, outbox, clock = now, demo = false, forTenant, forOwner, rowsOf, currentReport, refreshReport, reportInputs, tellTenant, tellLandlord, auditT, message, ctxFor, payments = null, settings = null, billing = null } = h;
  db.exec(JOURNEY_SCHEMA);
  for (const c of ['signer_user TEXT', 'tick_label TEXT', 'tick_version TEXT', 'unticked_default BIGINT', 'ip TEXT', 'user_agent TEXT', 'deliveries TEXT', 'auth_method TEXT', 'decision_id TEXT', 'report_version BIGINT', 'final_hash TEXT'])
    try { db.exec(`ALTER TABLE tv_agreements ADD COLUMN ${c}`); } catch { /* already there */ }
  const scheme = h.scheme || makeSandboxScheme({ clock });
  const credit = h.credit || makeSandboxCredit({ clock });
  const collector = h.collector || makeDepositCollector({ clock });
  const isFull = t => t?.verify?.flow === V.FLOW_FULL;
  const needFull = t => { if (!isFull(t)) throw notFound(); return t; };

  /* ---------- reading ---------- */
  const tenantNameOf = t => (t.verify?.tenantDetails ? `${t.verify.tenantDetails.firstName} ${t.verify.tenantDetails.lastName}` : t.tenant.name);
  const depRow = r => r && ({ id: r.id, amount: r.amount, status: r.status, provider: r.provider, ref: r.payment_ref, paidAt: r.paid_at, scheme: r.scheme, schemeRef: r.scheme_ref, transferRef: r.transfer_ref, protectedAt: r.protected_at, protectBy: r.protect_by, record: r.scheme_record ? JSON.parse(r.scheme_record) : null, createdAt: r.created_at });
  const depositOf = tid => depRow(db.get(`SELECT * FROM tv_deposits WHERE tenancy_id = ? AND status <> 'cancelled' ORDER BY created_at DESC LIMIT 1`, tid));
  const protectedDeposit = tid => depRow(db.get(`SELECT * FROM tv_deposits WHERE tenancy_id = ? AND status = 'protected' ORDER BY protected_at DESC LIMIT 1`, tid));
  const agrRow = r => r && ({ id: r.id, seq: r.seq, kind: r.kind, templateVersion: r.template_version, termsHash: r.terms_hash, docHash: r.doc_hash, content: r.content ? S.open(r.content) : null, tenantName: r.tenant_name, tenantSignedAt: r.tenant_signed_at,
    landlordName: r.landlord_name, landlordSignedAt: r.landlord_signed_at, documentId: r.document_id, tickLabel: r.tick_label, tickVersion: r.tick_version, untickedDefault: r.unticked_default == null ? null : !!r.unticked_default,
    deliveries: r.deliveries ? JSON.parse(r.deliveries) : [], authMethod: r.auth_method, decisionId: r.decision_id, reportVersion: r.report_version, finalHash: r.final_hash, createdAt: r.created_at });
  // The tenant's latest act on the agreement: a signature, or a withdrawal.
  const lastAct = tid => agrRow(db.get(`SELECT * FROM tv_agreements WHERE tenancy_id = ? AND kind IN ('tenant_signed','withdrawn') ORDER BY seq DESC LIMIT 1`, tid));
  const finalOf = tid => agrRow(db.get(`SELECT * FROM tv_agreements WHERE tenancy_id = ? AND kind = 'final' ORDER BY seq DESC LIMIT 1`, tid));
  const nextSeq = tid => (db.get('SELECT MAX(seq) AS n FROM tv_agreements WHERE tenancy_id = ?', tid)?.n || 0) + 1;
  const ownerUser = t => db.get('SELECT u.* FROM orgs o JOIN users u ON u.id = o.owner_id WHERE o.id = ?', t.orgId);

  // The landlord's details for the agreement: name, business name, the address for service (Settings, collected in the
  // set-up before the invitation), PRS registration. Present from the start (Founder decision on Legal's point J2).
  function landlordOf(t) {
    const o = db.get('SELECT o.name AS org, o.business_name AS business, o.prs_registration AS prs, u.name, u.email FROM orgs o JOIN users u ON u.id = o.owner_id WHERE o.id = ?', t.orgId) || {};
    let address = '';
    try { address = JSON.parse(db.get('SELECT doc FROM org_settings WHERE org_id = ?', t.orgId)?.doc || '{}').business?.noticeAddress || ''; } catch { /* none */ }
    return { name: o.name || t.orgName, business: o.business || '', address, prs: o.prs || '', contact: o.email || '' };
  }
  const clause16 = t => CLAUSE16.map(([k, label]) => { const d = db.get(`SELECT created_at FROM documents WHERE tenancy_id = ? AND kind = ? AND status = 'current' ORDER BY created_at DESC LIMIT 1`, t.id, k); return d ? { label, at: new Date(d.created_at).toISOString() } : null; }).filter(Boolean);
  const terms = t => termsOf(t, { tenantName: tenantNameOf(t), landlord: landlordOf(t), schemeName: scheme.name, clause16: clause16(t) });
  const termsHash = t => sha256(canonicalTerms(terms(t)));
  const shownText = t => renderAgreement(terms(t)).text;
  // The tenant's signature counts only for the current text.
  function signature(t) {
    const row = lastAct(t.id), hash = termsHash(t);
    const signed = !!row && row.kind === 'tenant_signed' && row.termsHash === hash;
    return { row, hash, signed, withdrawn: row?.kind === 'withdrawn', needsResign: !!row && row.kind === 'tenant_signed' && row.termsHash !== hash };
  }
  const depositDone = t => !(t.deposit > 0) || !!protectedDeposit(t.id);
  const firstRentPaid = t => (t.entries || []).some(e => e.type === 'receipt' && (e.sourceEvent === firstRentEvent(t.id) || /^pay:/.test(e.sourceEvent || '')) && !(t.entries || []).some(x => x.rev === e.id));
  const blockersExtra = t => ({ flow: V.FLOW_FULL, signed: signature(t).signed, depositPaid: true });

  function depositView(t) {
    const d = depositOf(t.id), cap = depositCap(t.rent);
    const left = d?.protectBy ? Math.ceil((Date.parse(d.protectBy + 'T00:00:00Z') - Date.parse(T0() + 'T00:00:00Z')) / 864e5) : null;
    return { amount: t.deposit || 0, cap, capWeeks: t.rent * 12 >= 5000000 ? 6 : 5, status: d?.status === 'protected' ? 'protected' : d?.status === 'started' ? 'started' : t.deposit > 0 ? 'not_paid' : 'none',
      provider: d?.provider || collector.mode, schemeName: scheme.name, schemeRef: d?.schemeRef || null, protectedAt: d?.protectedAt || null, paidAt: d?.paidAt || null,
      protectBy: d?.protectBy || null, daysLeft: left, certificate: d?.record?.certificate || null, prescribedInformation: d?.record?.prescribedInformation || null,
      heldBy: d?.status === 'protected' ? 'scheme' : null, testNote: DEPOSIT_TEST_NOTE, sandbox: collector.mode === 'sandbox', notRentWatch: `Your deposit is protected by ${scheme.name}, not by RentWatch.` };
  }
  function rentView(t, forTenant = false) {
    const paid = firstRentPaid(t);
    const cfg = settings ? settings.payConfig(t.orgId) : { enabled: false, methods: [] };
    const pending = payments ? payments.forTenancy(t.id).find(p => p.status === 'pending') : null;
    return { amount: t.rent, firstDue: t.firstDue, paid, enabled: !!cfg.enabled, methods: cfg.methods, pendingId: forTenant && pending ? pending.id : null, toLandlord: 'Paid to your landlord\u2019s own account through RentWatch\u2019s payment provider. RentWatch does not hold rent.', demo };
  }
  // The agreement as one side should see it now.
  function agreementView(t, { tenant = false } = {}) {
    const fin = finalOf(t.id), name = tenantNameOf(t);
    const base = { tickLabel: tickLabel(name), tickVersion: TICK_VERSION, tickNote: TICK_NOTE, draft: DRAFT_BANNER, landlordConfirm: LANDLORD_CONFIRM };
    if (fin) return { ...base, final: true, signed: true, needsResign: false, html: fin.content.html, text: fin.content.text, hash: fin.termsHash, signedTextHash: fin.docHash, finalHash: fin.finalHash, version: fin.templateVersion, tenantSignedAt: fin.tenantSignedAt, landlordSignedAt: fin.landlordSignedAt, documentId: fin.documentId };
    const sig = signature(t), r = renderAgreement(terms(t));
    const shown = tenant ? !!db.get(`SELECT id FROM tv_deliveries WHERE tenancy_id = ? AND item = 'agreement' AND hash = ?`, t.id, sig.hash) : null;
    return { ...base, final: false, signed: sig.signed, withdrawn: sig.withdrawn, needsResign: sig.needsResign, html: r.html, text: r.text, hash: sig.hash, signedTextHash: sig.signed ? sig.row.docHash : sha256(r.text), version: TEMPLATE_VERSION,
      tenantSignedAt: sig.signed ? sig.row.tenantSignedAt : null, landlordAddressMissing: !landlordOf(t).address, ...(tenant ? { shown } : {}) };
  }
  function summaryFor(t) {
    const report = currentReport(t.id);
    if (!report) return null;
    const inp = reportInputs(t);
    return buildAssessment(report.content, { reportVersion: report.version, identity: inp.identity, agreement: { signed: signature(t).signed }, tenantName: tenantNameOf(t), invitedName: t.tenant.name, guarantorRequired: !!t.verify.requireGuarantor, firstName: t.verify.tenantDetails?.firstName });
  }
  const checkinDoc = t => db.get(`SELECT id, name, created_at FROM documents WHERE tenancy_id = ? AND kind = 'checkin' AND status = 'current' ORDER BY created_at DESC LIMIT 1`, t.id);
  // After approval, the landlord adds the check-in inventory before or at move-in.
  const inventoryDue = t => !!(isFull(t) && t.inventoryPrompt && !checkinDoc(t) && !(t.inventories || []).some(i => i.type === 'checkin' && i.status === 'completed'));
  const inventoryView = t => { const d = checkinDoc(t); return { due: inventoryDue(t), byDate: t.start, document: d ? { id: d.id, name: d.name, at: d.created_at } : null, comments: (t.verify.inventoryComments || []).slice() }; };

  /* ---------- views ---------- */
  function tenantView(t) {
    if (!isFull(t)) return null;
    const rows = rowsOf(t.id), sent = !!t.verify.reportStarted, agr = agreementView(t, { tenant: true }), agreed = ['agreed', 'released'].includes(t.verify.stage);
    const dep = depositView(t), rent = rentView(t, true), open = V.TENANT_EDIT.includes(t.verify.stage);
    const c = rows.credit?.answers || null;
    return {
      flow: V.FLOW_FULL, tenantName: tenantNameOf(t), agreement: agr, deposit: dep, rent, agreed,
      canSign: sent && open && !agr.signed && !agr.landlordAddressMissing,
      canWithdraw: agr.signed && !agreed && open,
      canPayDeposit: agreed && t.verify.stage === 'agreed' && dep.status !== 'protected' && dep.amount > 0,
      canPayRent: agreed && t.verify.stage === 'agreed' && !rent.paid && rent.enabled,
      // The first rent is due but the landlord hasn't switched on rent payments yet (Founder, 30 Dec 2026: the tenant
      // must still see it, and the landlord is told).
      rentWaiting: agreed && t.verify.stage === 'agreed' && !rent.paid && !rent.enabled,
      credit: { screen: V.CREDIT_CHECK, testMode: !!credit.sandbox, answers: c, facts: c?.result ? V.creditFacts(c.result) : [], canRun: open && !c?.result && !c?.declined, canShare: open && !!c?.result && !c?.sharedAt, line: c ? V.creditLandlordLine(c) : null },
      // Short stage names, on one line each (Founder, 30 Dec 2026).
      phases: [['details', 'Details', true], ['checks', 'Checks', sent], ['agreement', 'Sign', agr.signed], ['landlord', 'Landlord signs', agreed], ['pay', 'Pay', depositDone(t) && rent.paid]].map(([key, label, done]) => ({ key, label, done })),
      requireGuarantor: !!t.verify.requireGuarantor, ready: !!t.verify.reportReadyAt,
      summary: t.verify.reportStarted ? summaryFor(t) : null, summaryName: SUMMARY_NAME,
      preContract: clause16(t).map(d => ({ label: d.label, id: db.get(`SELECT id FROM documents WHERE tenancy_id = ? AND kind = ? AND status = 'current' ORDER BY created_at DESC LIMIT 1`, t.id, CLAUSE16.find(x => x[1] === d.label)[0])?.id })),
      inventory: agreed ? inventoryView(t) : null, start: t.start,
    };
  }
  function ownerView(t) {
    if (!isFull(t)) return null;
    const report = currentReport(t.id), agr = agreementView(t);
    return {
      flow: V.FLOW_FULL, tenantName: tenantNameOf(t), tenantDetails: t.verify.tenantDetails ? { firstName: t.verify.tenantDetails.firstName, lastName: t.verify.tenantDetails.lastName, phone: t.verify.tenantDetails.phone || '' } : null,
      agreement: agr, deposit: depositView(t), rent: rentView(t), summary: report ? summaryFor(t) : null, summaryName: SUMMARY_NAME,
      ready: !!t.verify.reportReadyAt && t.verify.stage === 'submitted', readyAt: t.verify.reportReadyAt || null, agreed: ['agreed', 'released'].includes(t.verify.stage),
      blockers: report ? approveBlockers(t, report) : ['Your tenant has not sent their checks yet.'],
      landlord: landlordOf(t), requireGuarantor: !!t.verify.requireGuarantor, readySubject: READY_SUBJECT, inventory: inventoryView(t),
      terms: { rent: t.rent, deposit: t.deposit, start: t.start, dueDay: t.dueDay },
    };
  }
  function approveBlockers(t, report) {
    const b = V.approvalBlockers(report.content, blockersExtra(t));
    const lim = billing ? tenancyLimit(billing.get(t.orgId)) : 0;
    if (lim && db.get(`SELECT COUNT(*) AS n FROM tenancies WHERE org_id = ? AND status = 'active'`, t.orgId).n >= lim) b.push(`Your free trial covers up to ${lim} active tenancies. Choose Basic or Premium in Settings first.`);
    return b;
  }

  /* ---------- 1. personal details (from accepting the invitation) ---------- */
  function onJoined(t, { firstName, lastName, phone }) {
    if (!isFull(t)) return;
    const name = `${firstName} ${lastName}`;
    t.verify.tenantDetails = { firstName, lastName, phone: phone || '', at: clock() };
    if (phone && !t.tenant.phone) t.tenant.phone = phone; // the landlord sees the number the tenant gave
    const answers = V.cleanAnswers('personal', { legalName: name, phone });
    db.run('INSERT INTO tv_checks (id, tenancy_id, kind, state, answers, notice_version, privacy_version, updated_at, created_at) VALUES (?,?,?,?,?,?,?,?,?)', uid(), t.id, 'personal', 'submitted', S.seal(answers), V.NOTICE_VERSION, TERMS_VERSION, clock(), clock());
  }

  /* ---------- 2. credit check (soft search; the tenant sees it first) ---------- */
  const setCredit = (t, answers, state = 'submitted') => {
    const prev = db.get(`SELECT id FROM tv_checks WHERE tenancy_id = ? AND kind = 'credit'`, t.id);
    if (prev) db.run('UPDATE tv_checks SET state = ?, answers = ?, review = NULL, review_note = NULL, review_by = NULL, review_at = NULL, notice_version = ?, privacy_version = ?, updated_at = ? WHERE id = ?', state, S.seal(answers), V.CREDIT_NOTICE_VERSION, TERMS_VERSION, clock(), prev.id);
    else db.run('INSERT INTO tv_checks (id, tenancy_id, kind, state, answers, notice_version, privacy_version, updated_at, created_at) VALUES (?,?,?,?,?,?,?,?,?)', uid(), t.id, 'credit', state, S.seal(answers), V.CREDIT_NOTICE_VERSION, TERMS_VERSION, clock(), clock());
  };
  const editable = t => { if (!V.TENANT_EDIT.includes(t.verify.stage)) throw conflict('Your verification can\u2019t be changed at this stage.'); };
  function creditCheck(user, body) {
    return repo.mutate(user.tenancy_id, t => {
      needFull(forTenant(user)); editable(t);
      if (body.consent !== true) throw bad('Tick the box to agree to the soft credit search, or choose "No thanks, show me the other options".');
      const old = rowsOf(t.id).credit?.answers;
      if (old?.result) throw conflict('Your credit check is already done.');
      const r = credit.run({ tenancyId: t.id, scenario: credit.sandbox ? str(body.scenario, 20) || undefined : undefined });
      // Facts only (no score, no raw report). A draft until the tenant shares it: the landlord sees nothing before that.
      setCredit(t, { consentAt: clock(), consentVersion: V.CREDIT_NOTICE_VERSION, declined: false, result: { ref: r.ref, search: 'soft', simulated: !!r.simulated, checkedAt: r.checkedAt, nameLinked: !!r.nameLinked, records: r.records || [], limitedHistory: !!r.limitedHistory } }, 'draft');
      auditT(t, tenantNameOf(t), `Tenant agreed to a soft credit search (${V.CREDIT_NOTICE_VERSION}); the search ran${r.simulated ? ' (simulated, test mode)' : ''}. Not shared with the landlord yet.`);
      t.rev++;
      return { ok: true, facts: V.creditFacts(r) };
    });
  }
  function creditShare(user, body) {
    return repo.mutate(user.tenancy_id, t => {
      needFull(forTenant(user)); editable(t);
      const a = rowsOf(t.id).credit?.answers;
      if (!a?.result) throw conflict('Run the credit check first, or choose not to.');
      if (a.sharedAt) throw conflict('Already shared with your landlord.');
      setCredit(t, { ...a, explanation: str(body.explanation, 1000), sharedAt: clock() });
      refreshReport(t);
      auditT(t, tenantNameOf(t), 'Tenant shared the credit check facts with the landlord.');
      t.rev++;
      return { ok: true };
    });
  }
  function creditDecline(user) {
    return repo.mutate(user.tenancy_id, t => {
      needFull(forTenant(user)); editable(t);
      if (rowsOf(t.id).credit?.answers?.sharedAt) throw conflict('You have already shared your credit check.');
      setCredit(t, { declined: true, declinedAt: clock(), consentVersion: V.CREDIT_NOTICE_VERSION });
      refreshReport(t);
      auditT(t, tenantNameOf(t), 'Tenant chose not to have a credit check.');
      t.rev++;
      return { ok: true };
    });
  }

  /* ---------- 3. the agreement: shown, signed, withdrawn ---------- */
  // Logs a document shown to the tenant before signing (clause 16's delivery log). item: 'agreement' or a document id.
  function shown(user, body) {
    const t = needFull(forTenant(user));
    if (body.item === 'agreement') {
      const hash = termsHash(t);
      if (String(body.hash || '') !== hash) throw conflict('The agreement has changed. Open it again.', { stale: true });
      db.run('INSERT INTO tv_deliveries (id, tenancy_id, item, label, hash, user_id, at) VALUES (?,?,?,?,?,?,?)', uid(), t.id, 'agreement', 'This agreement (the written statement of terms)', hash, user.id, clock());
      return { ok: true };
    }
    const k = CLAUSE16.find(([kind]) => db.get(`SELECT id FROM documents WHERE id = ? AND tenancy_id = ? AND kind = ? AND status = 'current'`, String(body.item || ''), t.id, kind));
    if (!k) throw notFound();
    const d = db.get('SELECT id, name, mime, size, data FROM documents WHERE id = ?', String(body.item));
    db.run('INSERT INTO tv_deliveries (id, tenancy_id, item, label, hash, user_id, at) VALUES (?,?,?,?,?,?,?)', uid(), t.id, d.id, k[1], null, user.id, clock());
    return { ok: true, document: { id: d.id, name: d.name, mime: d.mime, size: d.size, data: d.data } };
  }
  const deliveriesOf = tid => { const seen = new Map(); for (const d of db.all('SELECT item, label, at FROM tv_deliveries WHERE tenancy_id = ? ORDER BY at', tid)) if (!seen.has(d.item)) seen.set(d.item, { item: d.item, label: d.label, at: d.at }); return [...seen.values()]; };
  // TODO(Founder decision pending, Legal memo 3.5 item 2): a fresh emailed one-time code at the moment of signing. When
  // approved, require it here (auth.issueMfa / consumeMfa, as the document step-up does) and record the method.
  const signingStepUp = () => null;

  function sign(user, body, meta = {}) {
    return repo.mutate(user.tenancy_id, t => {
      needFull(forTenant(user));
      if (!t.verify.reportStarted) throw conflict('Send your checks to your landlord first.');
      editable(t);
      const sig = signature(t), lord = landlordOf(t);
      if (!lord.address) throw conflict('Your landlord hasn\u2019t given an address for notices yet, so the agreement can\u2019t be signed. We\u2019ve asked them for it.');
      if (body.agree !== true) throw bad('Tick the box to sign. Ticking it is your signature.');
      if (String(body.hash || '') !== sig.hash) throw conflict('The agreement has changed since you opened it. Read it again before you sign.', { stale: true });
      if (!db.get(`SELECT id FROM tv_deliveries WHERE tenancy_id = ? AND item = 'agreement' AND hash = ?`, t.id, sig.hash)) throw conflict('Open the agreement and read it before you sign.');
      if (sig.signed) return { ok: true, already: true, signedAt: sig.row.tenantSignedAt };
      const at = clock(), name = tenantNameOf(t), r = renderAgreement(terms(t));
      const auth = signingStepUp(user, body);
      // Immutable: a new row per signature (never updated): who, version, hash of the exact text shown, the tick label
      // and that it was unticked by default, time, IP, user agent and the documents shown before signing.
      db.run(`INSERT INTO tv_agreements (id, tenancy_id, seq, kind, template_version, terms_hash, doc_hash, content, tenant_name, tenant_signed_at, signer_user, tick_label, tick_version, unticked_default, ip, user_agent, deliveries, auth_method, created_at)
        VALUES (?,?,?, 'tenant_signed', ?,?,?,?,?,?,?,?,?,1,?,?,?,?,?)`,
        'sig_' + uid(), t.id, nextSeq(t.id), TEMPLATE_VERSION, sig.hash, sha256(r.text), S.seal({ text: r.text, html: r.html }), name, at, user.id, tickLabel(name), TICK_VERSION,
        str(meta.ip, 80) || null, str(meta.userAgent, 300) || null, JSON.stringify(deliveriesOf(t.id)), auth, at);
      auditT(t, name, `Tenant signed the tenancy agreement by ticking the box (${TEMPLATE_VERSION}, text ${sha256(r.text).slice(0, 12)}).`, 'shared');
      maybeReady(t);
      t.rev++;
      return { ok: true, signedAt: at };
    });
  }
  function withdraw(user) {
    return repo.mutate(user.tenancy_id, t => {
      needFull(forTenant(user)); editable(t);
      const sig = signature(t);
      if (!sig.signed) throw conflict('There is no signature to withdraw.');
      db.run(`INSERT INTO tv_agreements (id, tenancy_id, seq, kind, template_version, terms_hash, doc_hash, content, tenant_name, tenant_signed_at, signer_user, created_at) VALUES (?,?,?, 'withdrawn', ?,?,?,?,?,?,?,?)`,
        'wd_' + uid(), t.id, nextSeq(t.id), TEMPLATE_VERSION, sig.hash, sig.row.docHash, S.seal(null), sig.row.tenantName, clock(), user.id, clock());
      t.verify.reportReadyAt = null;
      auditT(t, tenantNameOf(t), 'Tenant withdrew their signature before the landlord signed.', 'shared');
      tellLandlord(t, 'Your tenant withdrew their signature', `${tenantNameOf(t)} withdrew their signature on the tenancy agreement for ${t.address}.`, `withdraw:${t.id}:${clock()}`);
      t.rev++;
      return { ok: true };
    });
  }
  // A change to the landlord's details (Settings) after the tenant signed: the signature lapses; the tenant is asked
  // to sign again. Called by the app after Settings changes.
  function landlordDetailsChanged(orgId) {
    for (const r of db.all(`SELECT id FROM tenancies WHERE org_id = ? AND status = 'draft'`, orgId)) {
      const t0 = repo.load(r.id);
      if (!isFull(t0) || !['submitted', 'in_progress', 'evidence_requested', 'conditional'].includes(t0.verify.stage)) continue;
      const s0 = signature(t0);
      if (!s0.needsResign || t0.verify.resignAsked === s0.hash) continue;
      repo.mutate(r.id, t => { t.verify.reportReadyAt = null; t.verify.resignAsked = s0.hash; tellTenant(t, 'Please sign your tenancy agreement again', 'Your landlord\u2019s details in the tenancy agreement changed after you signed it. Read the new version and sign it again in RentWatch.', `resign:${t.id}:${s0.hash}`); t.rev++; });
    }
  }

  // The landlord changes the agreement's terms before approving. A signature on other terms no longer counts.
  function changeTerms(user, tid, body) {
    return repo.mutate(String(tid), t => {
      needFull(forOwner(user, tid));
      if (['approved', 'agreed', 'signed', 'released', 'declined', 'lapsed'].includes(t.verify.stage)) throw conflict('The terms can\u2019t be changed at this stage.');
      const before = termsHash(t);
      const next = { rent: t.rent, deposit: t.deposit, start: t.start, dueDay: t.dueDay };
      if (body.rent !== undefined && body.rent !== '') { const p = V.toPence(body.rent); if (!(p >= 100 && p <= 10_000_00)) throw bad('Enter the monthly rent.'); next.rent = p; }
      if (body.deposit !== undefined && body.deposit !== '') { const p = V.toPence(body.deposit); if (p == null) throw bad('Enter the deposit in pounds.'); next.deposit = p; }
      if (body.start !== undefined && body.start !== '') { if (!isDate(body.start) || !(body.start > T0())) throw bad('The start date must be after today.'); next.start = body.start; }
      if (body.dueDay !== undefined && body.dueDay !== '') { const d = Number(body.dueDay); if (!(Number.isInteger(d) && d >= 1 && d <= 28)) throw bad('The rent due day must be between 1 and 28.'); next.dueDay = d; }
      if (next.deposit > depositCap(next.rent)) throw bad(`The deposit is above the legal cap of ${gbp(depositCap(next.rent))} (${next.rent * 12 >= 5000000 ? 6 : 5} weeks\u2019 rent).`);
      Object.assign(t, next, { firstDue: firstDueFor(next.start, next.dueDay) });
      const changed = termsHash(t) !== before;
      if (changed) {
        auditT(t, user.name, `Tenancy terms changed before approval: ${gbp(t.rent)} a month, deposit ${gbp(t.deposit)}, starting ${fD(t.start)}, rent due on day ${t.dueDay}.`, 'shared');
        if (lastAct(t.id)?.kind === 'tenant_signed') {
          t.verify.reportReadyAt = null;
          tellTenant(t, 'Please sign your tenancy agreement again', 'Your landlord changed the tenancy agreement after you signed it. Read the new version and sign it again in RentWatch.', `resign:${t.id}:${clock()}`);
        }
        t.rev++;
      }
      return { ok: true, changed, resignNeeded: changed && lastAct(t.id)?.kind === 'tenant_signed' };
    });
  }

  /* ---------- 4. RentWatch summary and "report ready" ---------- */
  function maybeReady(t) {
    if (!isFull(t) || t.verify.stage !== 'submitted' || !t.verify.reportStarted || !signature(t).signed) return false;
    const a = summaryFor(t);
    db.run('INSERT INTO tv_assessments (id, tenancy_id, report_version, content, created_at) VALUES (?,?,?,?,?)', 'asm_' + uid(), t.id, a.reportVersion, S.seal(a), clock());
    const key = `ready:${t.id}:${t.verify.reportVersion}:${signature(t).row.seq}`;
    if (t.verify.readyKey !== key) {
      t.verify.readyKey = key; t.verify.reportReadyAt = clock();
      tellLandlord(t, READY_SUBJECT, `${tenantNameOf(t)} has completed their checks and signed the tenancy agreement for ${t.address}. Open their report and the ${SUMMARY_NAME} in RentWatch to review them and decide.`, key);
      auditT(t, 'RentWatch', `Tenant report ready for the landlord (${SUMMARY_NAME} prepared).`);
    }
    return true;
  }

  /* ---------- 5. "Approve and sign" ---------- */
  // Inside decide()'s transaction, after the approval is recorded. Adds the landlord's signature line and date (nothing
  // else changes), stores the executed agreement with its completion certificate, and asks for the inventory.
  function approve(t, user, body = {}, { decisionId, reportVersion, ip = '', userAgent = '' } = {}) {
    if (body.confirm !== true) throw bad(`Tick the box to confirm: "${LANDLORD_CONFIRM}"`);
    const sig = signature(t);
    if (!sig.signed) throw new HttpError(422, 'Your tenant has not signed the current tenancy agreement yet.');
    const at = clock(), tm = terms(t), landlordId = 'sig_' + uid();
    const exec = renderAgreement(tm, { tenantSignature: { at: sig.row.tenantSignedAt, id: sig.row.id }, landlordSignature: { at, id: landlordId } });
    const deliveries = sig.row.deliveries || [];
    const cert = completionCertificate({ documentId: tm.documentId, signedTextHash: sig.row.docHash, tenant: { name: sig.row.tenantName, at: sig.row.tenantSignedAt, id: sig.row.id }, landlord: { name: user.name, at, id: landlordId, decisionId, reportVersion }, deliveries: deliveries.map(d => ({ label: d.label, at: d.at })) });
    const pdfText = `${exec.text}\n\nDocument fingerprint (SHA-256 of the text the tenant signed): ${sig.row.docHash}\n\f${cert}`;
    const finalHash = sha256(pdfText), docId = uid(), pdf = pagedPdf(`${pdfText}\n\nSHA-256 of this executed document: ${finalHash}`);
    // The executed agreement is the tenancy's written terms: both the landlord's Evidence and the tenant's documents.
    db.run(`UPDATE documents SET status = 'superseded' WHERE tenancy_id = ? AND kind = 'terms' AND status = 'current'`, t.id);
    db.run(`INSERT INTO documents (id, org_id, tenancy_id, kind, name, mime, size, data, status, uploaded_by, created_at, notified_at) VALUES (?,?,?, 'terms', ?, 'application/pdf', ?,?, 'current', ?, ?, ?)`,
      docId, t.orgId, t.id, `tenancy-agreement-${t.id}.pdf`, pdf.length, pdf.toString('base64'), user.name, at, at);
    db.run(`INSERT INTO tv_agreements (id, tenancy_id, seq, kind, template_version, terms_hash, doc_hash, content, tenant_name, tenant_signed_at, landlord_name, landlord_signed_at, document_id, signer_user, tick_label, ip, user_agent, decision_id, report_version, final_hash, created_at)
      VALUES (?,?,?, 'final', ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      landlordId, t.id, nextSeq(t.id), TEMPLATE_VERSION, sig.hash, sig.row.docHash, S.seal({ text: exec.text, html: exec.html, certificate: cert }), sig.row.tenantName, sig.row.tenantSignedAt, user.name, at, docId, user.id, LANDLORD_CONFIRM,
      str(ip, 80) || null, str(userAgent, 300) || null, decisionId, reportVersion, finalHash, at);
    const prev = t.evidence?.terms || { owner: user.name, history: [] };
    t.evidence = { ...(t.evidence || {}), terms: { ...prev, applies: true, basis: '', ref: `Signed in RentWatch · ${TEMPLATE_VERSION} · ${finalHash.slice(0, 12)}`, delivered: T0(), owner: prev.owner || user.name, verifier: prev.verifier || '' } };
    t.verify.agreementFinal = { at, signedTextHash: sig.row.docHash, finalHash, documentId: docId, templateVersion: TEMPLATE_VERSION };
    t.verify.stage = 'agreed'; t.verify.agreedAt = at;
    t.inventoryPrompt = { since: at, by: t.start };
    auditT(t, user.name, `Approved and signed by the landlord (decision on report version ${reportVersion}). Executed agreement stored (${TEMPLATE_VERSION}, ${finalHash.slice(0, 12)}). Next: the tenant pays the deposit and the first month's rent.`, 'shared');
    const money = [t.deposit > 0 ? `the deposit of ${gbp(t.deposit)} (it goes to ${scheme.name}, not to RentWatch)` : null, `your first month's rent of ${gbp(t.rent)} (it goes to your landlord)`].filter(Boolean).join(' and ');
    if (settings && !settings.payConfig(t.orgId).enabled) tellLandlord(t, 'Switch on rent payments so your tenant can pay', `${tenantNameOf(t)} is ready to pay the first month's rent (${gbp(t.rent)}) for ${t.address}, but rent payments aren't switched on in your RentWatch account yet. Set them up in Settings, Rent payments. The tenancy starts once the first rent is paid${t.deposit > 0 ? ' and the deposit is protected' : ''}.`, 'rent-setup:' + t.id);
    tellTenant(t, 'Your landlord approved and signed your tenancy agreement', `Your landlord approved your checks and signed the tenancy agreement for ${t.address}. Next, pay ${money} in RentWatch. Your tenancy starts on ${fD(t.start)}.`, `agreed:${t.id}`);
    return { agreed: true, documentId: docId, hash: finalHash };
  }

  /* ---------- 6. money after both signatures ---------- */
  async function depositPay(user) {
    const t = needFull(forTenant(user));
    if (t.verify.stage !== 'agreed') throw conflict('You pay the deposit after you and your landlord have both signed the agreement.');
    if (!(t.deposit > 0)) throw conflict('Your landlord hasn\u2019t asked for a deposit.');
    if (t.deposit > depositCap(t.rent)) throw conflict('The deposit is above the legal cap. Ask your landlord to correct it.');
    if (protectedDeposit(t.id)) throw conflict('Your deposit is already paid and protected.');
    const prev = depositOf(t.id);
    if (prev?.status === 'started' && prev.amount === t.deposit) return { sandbox: prev.provider === 'sandbox', ref: prev.ref, amount: prev.amount };
    if (prev?.status === 'started') db.run(`UPDATE tv_deposits SET status = 'cancelled', updated_at = ? WHERE id = ?`, clock(), prev.id);
    const p = await collector.start({ tenancyId: t.id, amount: t.deposit });
    db.run(`INSERT INTO tv_deposits (id, tenancy_id, amount, status, provider, payment_ref, created_at, updated_at) VALUES (?,?,?, 'started', ?,?,?,?)`, 'dep_' + uid(), t.id, t.deposit, p.provider, p.ref, clock(), clock());
    return { sandbox: p.provider === 'sandbox', url: p.url, ref: p.ref, amount: t.deposit };
  }
  // The scheme (never the browser) confirms the payment; then the scheme protects the deposit. Sandbox: body.ref and
  // body.outcome ('succeeded' by default, or 'failed') stand in for the scheme's payment page.
  async function depositConfirm(user, body = {}) {
    const t0 = needFull(forTenant(user));
    const d = depositOf(t0.id);
    if (!d) throw conflict('Start the deposit payment first.');
    if (d.status === 'protected') return { ok: true, status: 'protected', schemeRef: d.schemeRef };
    if (String(body.ref || '') !== d.ref) throw conflict('That payment doesn\u2019t match. Start again.');
    if (body.outcome === 'failed') return { ok: false, status: 'failed', message: 'The test payment was declined. Nothing was taken. Try again.' };
    const paid = await collector.status({ provider: d.provider, ref: d.ref, sandboxPaid: true, amount: d.amount });
    if (!paid.paid) return { ok: false, status: 'started' };
    return repo.mutate(t0.id, t => {
      forTenant(user);
      const cur = depositOf(t.id);
      if (cur?.status === 'protected') return { ok: true, status: 'protected', schemeRef: cur.schemeRef };
      const paidAt = clock();
      const rec = scheme.protect({ tenancyId: t.id, amount: d.amount, paymentRef: d.ref });
      db.run(`UPDATE tv_deposits SET status = 'protected', paid_at = ?, scheme = ?, scheme_ref = ?, transfer_ref = ?, protected_at = ?, protect_by = ?, scheme_record = ?, updated_at = ? WHERE id = ?`,
        paidAt, scheme.name, rec.schemeRef, rec.transferRef, rec.protectedAt, protectBy(paidAt), JSON.stringify({ certificate: rec.certificate, prescribedInformation: rec.prescribedInformation, simulated: !!rec.simulated }), clock(), d.id);
      auditT(t, tenantNameOf(t), `Deposit of ${gbp(d.amount)} paid on the scheme's route (simulated) and protected with ${scheme.name}, reference ${rec.schemeRef}. RentWatch does not hold it.`, 'shared');
      message(t.id, 'system', `Deposit of ${gbp(d.amount)} protected (${rec.schemeRef}).`, 'notice');
      maybeActivate(t);
      t.rev++;
      return { ok: true, status: 'protected', schemeRef: rec.schemeRef, activated: t.status === 'active' };
    });
  }
  // The first month's rent: the existing rent payment (Stripe Checkout on the landlord's connected account, or the
  // simulated provider). Allowed before the rent account opens only for this one payment, of exactly one month's rent.
  function rentPay(user, body = {}) {
    const t = needFull(forTenant(user));
    if (t.verify.stage !== 'agreed') throw conflict('You pay the first month\u2019s rent after you and your landlord have both signed the agreement.');
    if (firstRentPaid(t)) throw conflict('Your first month\u2019s rent is already paid.');
    if (!payments) throw new HttpError(503, 'Payments are not available here.');
    return payments.create(user, t.id, { amount: (t.rent / 100).toFixed(2), method: body.method || settings?.payConfig(t.orgId).methods[0] }, { firstRent: true });
  }
  const firstRentAllowed = t => isFull(t) && t.verify.stage === 'agreed' && !firstRentPaid(t);
  // Called by payments.js once a first-rent payment succeeded (inside its transaction).
  function onRentPaid(t) { if (isFull(t) && t.verify.stage === 'agreed') maybeActivate(t); }

  /* ---------- 7. activation ---------- */
  function maybeActivate(t) {
    if (!isFull(t) || t.verify.stage !== 'agreed' || !depositDone(t) || !firstRentPaid(t)) return false;
    const owner = ownerUser(t);
    t.sendInvite = false;
    const res = setupStep(t, { step: 6, data: { confirm: true } }, { ...ctxFor(owner, t), verificationActivation: true });
    if (!res?.activated) return false;
    t.verify.stage = 'released'; t.verify.releasedAt = clock();
    auditT(t, 'RentWatch', `Deposit ${t.deposit > 0 ? 'protected' : 'not required'} and first month's rent received: the rent account is open. The tenancy starts on ${fD(t.start)}.`, 'shared');
    (t.notices = t.notices || []).push({ id: uid(), kind: 'document', title: 'Your signed tenancy agreement', body: 'The tenancy agreement signed by you and your landlord is in Your documents, with its completion certificate.', t: clock(), read: false, doc: t.verify.agreementFinal?.documentId || null });
    tellTenant(t, 'Your rent account is open', `Your deposit and first month's rent are paid. Your rent account for ${t.address} is open in RentWatch. Your tenancy starts on ${fD(t.start)}.`, `released:${t.id}`);
    tellLandlord(t, 'Deposit and first rent paid', `${tenantNameOf(t)} has paid the first month's rent${t.deposit > 0 ? ' and the deposit (protected with the scheme)' : ''} for ${t.address}. The tenancy starts on ${fD(t.start)}.`, `released:${t.id}`);
    return true;
  }

  /* ---------- inventory: the tenant sees it and comments ---------- */
  function inventoryDocument(user) {
    const t = needFull(forTenant(user));
    if (!['agreed', 'released'].includes(t.verify.stage)) throw notFound();
    const d = checkinDoc(t);
    if (!d) throw notFound();
    const r = db.get('SELECT id, name, mime, size, data FROM documents WHERE id = ?', d.id);
    return { id: r.id, name: r.name, mime: r.mime, size: r.size, data: r.data };
  }
  function inventoryComment(user, body) {
    const text = str(body.text, 2000);
    if (text.length < 10) throw bad('Say what you disagree with or want noted (at least 10 characters).');
    return repo.mutate(user.tenancy_id, t => {
      needFull(forTenant(user));
      if (t.verify.stage !== 'agreed' || !checkinDoc(t)) throw conflict('There is no check-in report to comment on yet.');
      (t.verify.inventoryComments = t.verify.inventoryComments || []).push({ text, at: clock() });
      message(t.id, 'tenant', `Comment on the check-in inventory: ${text}`, 'inventory');
      tellLandlord(t, 'Your tenant commented on the check-in inventory', `${tenantNameOf(t)} added a comment on the check-in inventory for ${t.address}.`, `invc:${t.id}:${clock()}`);
      t.rev++;
      return { ok: true };
    });
  }
  // A check-in report was uploaded: tell the tenant (they can't see the rent account yet).
  function onInventoryUploaded(t) {
    if (isFull(t) && t.verify.stage === 'agreed') tellTenant(t, 'Your check-in inventory', 'Your landlord added the check-in inventory. Read it in RentWatch and add comments if anything is wrong.', `inv:${t.id}:${checkinDoc(t)?.id}`);
  }

  const ownerAgreement = (user, tid) => agreementView(needFull(forOwner(user, tid)));
  const tenantAgreement = user => agreementView(needFull(forTenant(user)), { tenant: true });

  /* ---------- demo ---------- */
  // Moves a demo tenancy through the agreement shown and signed (FICTIONAL data).
  function demoSign(t, userId) {
    const hash = termsHash(t), name = tenantNameOf(t), at = clock() - 6 * 36e5, r = renderAgreement(terms(t));
    db.run('INSERT INTO tv_deliveries (id, tenancy_id, item, label, hash, user_id, at) VALUES (?,?,?,?,?,?,?)', uid(), t.id, 'agreement', 'This agreement (the written statement of terms)', hash, userId, at - 6e5);
    db.run(`INSERT INTO tv_agreements (id, tenancy_id, seq, kind, template_version, terms_hash, doc_hash, content, tenant_name, tenant_signed_at, signer_user, tick_label, tick_version, unticked_default, ip, user_agent, deliveries, created_at) VALUES (?,?,?, 'tenant_signed', ?,?,?,?,?,?,?,?,?,1,?,?,?,?)`,
      'sig_' + uid(), t.id, nextSeq(t.id), TEMPLATE_VERSION, hash, sha256(r.text), S.seal({ text: r.text, html: r.html }), name, at, userId, tickLabel(name), TICK_VERSION, '127.0.0.1', 'FICTIONAL demo', JSON.stringify(deliveriesOf(t.id)), at);
  }

  return { isFull, tenantView, ownerView, onJoined, creditCheck, creditShare, creditDecline, shown, sign, withdraw, landlordDetailsChanged, changeTerms, maybeReady, approve, approveBlockers, blockersExtra,
    depositPay, depositConfirm, rentPay, firstRentAllowed, onRentPaid, maybeActivate, inventoryDocument, inventoryComment, onInventoryUploaded, inventoryDue,
    ownerAgreement, tenantAgreement, demoSign, tenantNameOf, scheme, credit, collector, liveScheme: LIVE_SCHEME, firstRentEvent, shownText };
}
