// The full tenant journey after the invitation (Founder request, 29 Dec 2026), on top of tenant verification
// (src/server/verification.js). Only for tenancies made by the landlord set-up (t.verify.flow === 'full'); every other
// verification keeps the earlier flow (agreement recorded as signed outside RentWatch, then the initial rent).
//
//   1. Personal details when the tenant accepts the invitation (src/server/app.js): first and last name, the
//      invitation's email (read-only), phone, password, terms. onJoined() records them as the Personal step.
//   2. Verification (verification.js), with the Credit risk check here: consent first (separate, unticked), then the
//      credit provider adapter (src/server/credit-check.js; SANDBOX only, LIVE frozen false). Only the outcome summary
//      is kept, never a score.
//   3. Deposit: the tenant pays (Stripe Checkout in TEST MODE when a test key is set, else a sandbox payment), and the
//      collected deposit goes to an APPROVED CUSTODIAL scheme through the scheme adapter (src/server/deposit-scheme.js;
//      SANDBOX only: a simulated transfer, a scheme reference and placeholders for the certificate and the prescribed
//      information). RentWatch never holds it: nothing is posted to the rent ledger or any balance. The 30-day
//      protection deadline is tracked.
//   4. Tenancy agreement (src/shared/tenancy-agreement.js, DRAFT template): the tenant reads it in an overlay and ticks
//      the box to sign; their full name and the time appear as the signature. The signed version is stored immutably
//      with its hash and template version; a change to the terms afterwards needs a new signature. The landlord's
//      details appear only once the landlord approves.
//   5. Assessment (src/shared/tenant-assessment.js): deterministic and advisory, never a decision. When the checks are
//      sent, the deposit is protected and the agreement signed, the landlord is told "Your tenant's report is ready".
//   6. Approve (verification.js decide): needs Right to Rent for every adult, the tenant's signature and the deposit.
//      activate() fills in the landlord's details and signature, stores the final agreement (PDF in the tenancy's
//      documents, as the written terms: both the tenant's and the landlord's Evidence), starts the tenancy (rent account,
//      first charge on the due day) and asks the landlord for the inventory report.
import { uid, sha256, bad, notFound, conflict, HttpError } from './repo.js';
import { setupStep } from './commands.js';
import { pagedPdf } from './pdf.js';
import { now, T0, gbp, fD, depositCap, TERMS_VERSION } from '../shared/domain.js';
import * as V from '../shared/verification.js';
import { termsOf, canonicalTerms, renderAgreement, TEMPLATE_VERSION, SIGN_LABEL, DRAFT_BANNER } from '../shared/tenancy-agreement.js';
import { buildAssessment } from '../shared/tenant-assessment.js';
import { makeSandboxScheme, makeDepositCollector, protectBy, DEPOSIT_TEST_NOTE, LIVE_SCHEME } from './deposit-scheme.js';
import { makeSandboxCredit } from './credit-check.js';

export const JOURNEY_SCHEMA = `
CREATE TABLE IF NOT EXISTS tv_agreements (
  id TEXT PRIMARY KEY, tenancy_id TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('tenant_signed','final')),
  template_version TEXT NOT NULL, terms_hash TEXT NOT NULL, doc_hash TEXT NOT NULL, content TEXT NOT NULL, tenant_name TEXT NOT NULL, tenant_signed_at INTEGER NOT NULL,
  landlord_name TEXT, landlord_signed_at INTEGER, document_id TEXT, created_at INTEGER NOT NULL, UNIQUE (tenancy_id, seq)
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
`;
export const JOURNEY_TABLES = ['tv_agreements', 'tv_deposits', 'tv_assessments'];
export const READY_SUBJECT = 'Your tenant\u2019s report is ready';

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

export function makeJourney(db, h) {
  const { S, repo, outbox, clock = now, demo = false, forTenant, forOwner, rowsOf, currentReport, refreshReport, reportInputs, tellTenant, tellLandlord, auditT, message, ctxFor, stripe = null, stripeKey = '', appUrl = '' } = h;
  db.exec(JOURNEY_SCHEMA);
  const scheme = h.scheme || makeSandboxScheme({ clock });
  const credit = h.credit || makeSandboxCredit({ clock });
  const collector = h.collector || makeDepositCollector({ stripe, secretKey: stripeKey, appUrl, clock });
  const isFull = t => t?.verify?.flow === V.FLOW_FULL;
  const needFull = t => { if (!isFull(t)) throw notFound(); return t; };

  /* ---------- reading ---------- */
  const tenantNameOf = t => (t.verify?.tenantDetails ? `${t.verify.tenantDetails.firstName} ${t.verify.tenantDetails.lastName}` : t.tenant.name);
  const depRow = r => r && ({ id: r.id, amount: r.amount, status: r.status, provider: r.provider, ref: r.payment_ref, paidAt: r.paid_at, scheme: r.scheme, schemeRef: r.scheme_ref, transferRef: r.transfer_ref, protectedAt: r.protected_at, protectBy: r.protect_by, record: r.scheme_record ? JSON.parse(r.scheme_record) : null, createdAt: r.created_at });
  const depositOf = tid => depRow(db.get(`SELECT * FROM tv_deposits WHERE tenancy_id = ? AND status <> 'cancelled' ORDER BY created_at DESC LIMIT 1`, tid));
  const protectedDeposit = tid => depRow(db.get(`SELECT * FROM tv_deposits WHERE tenancy_id = ? AND status = 'protected' ORDER BY protected_at DESC LIMIT 1`, tid));
  const agrRow = r => r && ({ id: r.id, seq: r.seq, kind: r.kind, templateVersion: r.template_version, termsHash: r.terms_hash, docHash: r.doc_hash, content: S.open(r.content), tenantName: r.tenant_name, tenantSignedAt: r.tenant_signed_at, landlordName: r.landlord_name, landlordSignedAt: r.landlord_signed_at, documentId: r.document_id, createdAt: r.created_at });
  const lastSigned = tid => agrRow(db.get(`SELECT * FROM tv_agreements WHERE tenancy_id = ? AND kind = 'tenant_signed' ORDER BY seq DESC LIMIT 1`, tid));
  const finalOf = tid => agrRow(db.get(`SELECT * FROM tv_agreements WHERE tenancy_id = ? AND kind = 'final' ORDER BY seq DESC LIMIT 1`, tid));
  const nextSeq = tid => (db.get('SELECT MAX(seq) AS n FROM tv_agreements WHERE tenancy_id = ?', tid)?.n || 0) + 1;
  const terms = t => termsOf(t, { tenantName: tenantNameOf(t), schemeName: scheme.name });
  const termsHash = t => sha256(canonicalTerms(terms(t)));
  // The tenant's signature counts only for the current terms.
  function signature(t) {
    const row = lastSigned(t.id), hash = termsHash(t);
    return { row, hash, signed: !!row && row.termsHash === hash, needsResign: !!row && row.termsHash !== hash };
  }
  const depositPaid = t => !!protectedDeposit(t.id);
  const blockersExtra = t => ({ flow: V.FLOW_FULL, signed: signature(t).signed, depositPaid: depositPaid(t) });

  function landlordDetailsFor(t, address = '') {
    const o = db.get('SELECT o.name AS org, o.business_name AS business, u.name, u.email, u.phone FROM orgs o JOIN users u ON u.id = o.owner_id WHERE o.id = ?', t.orgId) || {};
    let notice = '';
    try { notice = JSON.parse(db.get('SELECT doc FROM org_settings WHERE org_id = ?', t.orgId)?.doc || '{}').business?.noticeAddress || ''; } catch { /* none */ }
    return { name: o.name || t.orgName, business: o.business || '', address: str(address, 300) || notice, contact: [o.email, o.phone].filter(Boolean).join(', ') };
  }

  function depositView(t) {
    const d = depositOf(t.id), cap = depositCap(t.rent);
    const left = d?.protectBy ? Math.ceil((Date.parse(d.protectBy + 'T00:00:00Z') - Date.parse(T0() + 'T00:00:00Z')) / 864e5) : null;
    return { amount: t.deposit || 0, cap, capWeeks: t.rent * 12 >= 5000000 ? 6 : 5, status: d?.status === 'protected' ? 'protected' : d?.status === 'started' ? 'started' : 'not_paid',
      provider: d?.provider || collector.mode, schemeName: scheme.name, schemeRef: d?.schemeRef || null, protectedAt: d?.protectedAt || null, paidAt: d?.paidAt || null,
      protectBy: d?.protectBy || null, daysLeft: left, certificate: d?.record?.certificate || null, prescribedInformation: d?.record?.prescribedInformation || null,
      heldBy: d?.status === 'protected' ? 'scheme' : null, testNote: DEPOSIT_TEST_NOTE, sandbox: collector.mode === 'sandbox' };
  }
  // The agreement as one side should see it now.
  function agreementView(t) {
    const fin = finalOf(t.id);
    if (fin) return { final: true, signed: true, needsResign: false, html: fin.content.html, text: fin.content.text, hash: fin.docHash, termsHash: fin.termsHash, version: fin.templateVersion, tenantSignedAt: fin.tenantSignedAt, landlordSignedAt: fin.landlordSignedAt, landlordShown: true, documentId: fin.documentId, signLabel: SIGN_LABEL, draft: DRAFT_BANNER };
    const sig = signature(t);
    const r = renderAgreement(terms(t), { tenantSignature: sig.signed ? { name: sig.row.tenantName, at: sig.row.tenantSignedAt } : null });
    return { final: false, signed: sig.signed, needsResign: sig.needsResign, html: r.html, text: r.text, hash: sig.hash, termsHash: sig.hash, version: TEMPLATE_VERSION, tenantSignedAt: sig.signed ? sig.row.tenantSignedAt : null,
      docHash: sig.signed ? sig.row.docHash : null, landlordShown: false, signLabel: SIGN_LABEL, draft: DRAFT_BANNER };
  }
  function assessmentFor(t) {
    const report = currentReport(t.id);
    if (!report) return null;
    const inp = reportInputs(t);
    return buildAssessment(report.content, { reportVersion: report.version, identity: inp.identity, deposit: { status: depositView(t).status, amount: t.deposit, cap: depositCap(t.rent) },
      agreement: { signed: signature(t).signed }, tenantName: tenantNameOf(t), invitedName: t.tenant.name, guarantorRequired: !!t.verify.requireGuarantor });
  }

  /* ---------- views ---------- */
  function tenantView(t) {
    if (!isFull(t)) return null;
    const rows = rowsOf(t.id), sent = !!t.verify.reportStarted, dep = depositView(t), agr = agreementView(t);
    const open = V.TENANT_EDIT.includes(t.verify.stage);
    return {
      flow: V.FLOW_FULL, tenantName: tenantNameOf(t), deposit: dep, agreement: agr,
      canPay: sent && open && dep.status !== 'protected' && dep.amount > 0,
      canSign: sent && open && dep.status === 'protected' && !agr.signed,
      credit: { screen: V.CREDIT_CHECK, testMode: !!credit.sandbox, answers: rows.credit?.answers || null, canRun: open && !rows.credit?.answers?.result && !rows.credit?.answers?.declined, line: rows.credit ? V.creditLandlordLine(rows.credit.answers) : null },
      phases: [['details', 'Your details', true], ['checks', 'Your checks', sent], ['deposit', 'Deposit', dep.status === 'protected'], ['agreement', 'Tenancy agreement', agr.signed]].map(([key, label, done]) => ({ key, label, done })),
      requireGuarantor: !!t.verify.requireGuarantor, ready: !!t.verify.reportReadyAt,
    };
  }
  function ownerView(t) {
    if (!isFull(t)) return null;
    const report = currentReport(t.id), dep = depositView(t), agr = agreementView(t);
    return {
      flow: V.FLOW_FULL, tenantName: tenantNameOf(t), tenantDetails: t.verify.tenantDetails ? { firstName: t.verify.tenantDetails.firstName, lastName: t.verify.tenantDetails.lastName, phone: t.verify.tenantDetails.phone || '' } : null,
      deposit: dep, agreement: agr, assessment: report ? assessmentFor(t) : null, ready: !!t.verify.reportReadyAt && t.verify.stage === 'submitted', readyAt: t.verify.reportReadyAt || null,
      blockers: report ? V.approvalBlockers(report.content, blockersExtra(t)) : ['Your tenant has not sent their checks yet.'],
      landlord: landlordDetailsFor(t), requireGuarantor: !!t.verify.requireGuarantor, readySubject: READY_SUBJECT,
      terms: { rent: t.rent, deposit: t.deposit, start: t.start, dueDay: t.dueDay },
    };
  }

  /* ---------- 1. personal details (from accepting the invitation) ---------- */
  // Inside the accept transaction (src/server/app.js): the details become the Personal step, already complete.
  function onJoined(t, { firstName, lastName, phone }) {
    if (!isFull(t)) return;
    const name = `${firstName} ${lastName}`;
    t.verify.tenantDetails = { firstName, lastName, phone: phone || '', at: clock() };
    if (phone && !t.tenant.phone) t.tenant.phone = phone; // the landlord sees the number the tenant gave
    const answers = V.cleanAnswers('personal', { legalName: name, phone });
    db.run('INSERT INTO tv_checks (id, tenancy_id, kind, state, answers, notice_version, privacy_version, updated_at, created_at) VALUES (?,?,?,?,?,?,?,?,?)', uid(), t.id, 'personal', 'submitted', S.seal(answers), V.NOTICE_VERSION, TERMS_VERSION, clock(), clock());
  }

  /* ---------- 2. credit risk check ---------- */
  const setCredit = (t, answers) => {
    const prev = db.get(`SELECT id FROM tv_checks WHERE tenancy_id = ? AND kind = 'credit'`, t.id);
    if (prev) db.run('UPDATE tv_checks SET state = ?, answers = ?, review = NULL, review_note = NULL, review_by = NULL, review_at = NULL, notice_version = ?, privacy_version = ?, updated_at = ? WHERE id = ?', 'submitted', S.seal(answers), V.CREDIT_NOTICE_VERSION, TERMS_VERSION, clock(), prev.id);
    else db.run('INSERT INTO tv_checks (id, tenancy_id, kind, state, answers, notice_version, privacy_version, updated_at, created_at) VALUES (?,?,?,?,?,?,?,?,?)', uid(), t.id, 'credit', 'submitted', S.seal(answers), V.CREDIT_NOTICE_VERSION, TERMS_VERSION, clock(), clock());
  };
  function creditCheck(user, body) {
    return repo.mutate(user.tenancy_id, t => {
      needFull(forTenant(user));
      if (!V.TENANT_EDIT.includes(t.verify.stage)) throw conflict('Your verification can\u2019t be changed at this stage.');
      // Explicit consent: the separate, unticked box. Nothing is asked of any provider without it.
      if (body.consent !== true) throw bad('Tick the box to agree to the credit check, or choose "I don\u2019t agree to a credit check".');
      const old = rowsOf(t.id).credit?.answers;
      if (old?.result) throw conflict('Your credit check is already done.');
      const r = credit.run({ tenancyId: t.id, scenario: credit.sandbox ? str(body.scenario, 20) || undefined : undefined });
      // Only the outcome summary is kept: never a score or the credit file.
      setCredit(t, { consentAt: clock(), consentVersion: V.CREDIT_NOTICE_VERSION, declined: false, result: { ref: r.ref, outcome: r.outcome, simulated: !!r.simulated, checkedAt: r.checkedAt } });
      refreshReport(t);
      auditT(t, tenantNameOf(t), `Tenant agreed to a credit check (${V.CREDIT_NOTICE_VERSION}); the check was run${r.simulated ? ' (simulated, test mode)' : ''}.`);
      t.rev++;
      return { ok: true, outcome: r.outcome, line: V.creditLandlordLine({ result: r }) };
    });
  }
  function creditDecline(user) {
    return repo.mutate(user.tenancy_id, t => {
      needFull(forTenant(user));
      if (!V.TENANT_EDIT.includes(t.verify.stage)) throw conflict('Your verification can\u2019t be changed at this stage.');
      if (rowsOf(t.id).credit?.answers?.result) throw conflict('Your credit check is already done.');
      setCredit(t, { declined: true, declinedAt: clock(), consentVersion: V.CREDIT_NOTICE_VERSION });
      refreshReport(t);
      auditT(t, tenantNameOf(t), 'Tenant did not agree to a credit check.');
      t.rev++;
      return { ok: true };
    });
  }

  /* ---------- 3. deposit (custodial scheme; sandbox only) ---------- */
  async function depositPay(user) {
    const t = needFull(forTenant(user));
    if (!t.verify.reportStarted) throw conflict('Send your checks to your landlord first. Then pay the deposit.');
    if (!V.TENANT_EDIT.includes(t.verify.stage)) throw conflict('The deposit can\u2019t be paid at this stage.');
    if (!(t.deposit > 0)) throw conflict('Your landlord hasn\u2019t asked for a deposit.');
    if (t.deposit > depositCap(t.rent)) throw conflict('The deposit is above the legal cap. Ask your landlord to correct it.');
    if (protectedDeposit(t.id)) throw conflict('Your deposit is already paid and protected.');
    const prev = depositOf(t.id);
    if (prev?.status === 'started' && prev.provider === 'sandbox' && prev.amount === t.deposit) return { sandbox: true, ref: prev.ref, amount: prev.amount };
    if (prev?.status === 'started') db.run(`UPDATE tv_deposits SET status = 'cancelled', updated_at = ? WHERE id = ?`, clock(), prev.id);
    const attempt = (db.get('SELECT COUNT(*) AS n FROM tv_deposits WHERE tenancy_id = ?', t.id).n || 0) + 1;
    const u = db.get('SELECT email FROM users WHERE id = ?', user.id);
    const p = await collector.start({ tenancyId: t.id, amount: t.deposit, email: u?.email, attempt });
    db.run(`INSERT INTO tv_deposits (id, tenancy_id, amount, status, provider, payment_ref, created_at, updated_at) VALUES (?,?,?, 'started', ?,?,?,?)`, 'dep_' + uid(), t.id, t.deposit, p.provider, p.ref, clock(), clock());
    return { sandbox: p.provider === 'sandbox', url: p.url, ref: p.ref, amount: t.deposit };
  }
  // Confirms the payment with the provider (never the browser's word), then the scheme adapter protects the deposit.
  // Sandbox: body.ref and body.outcome ('succeeded' by default, or 'failed') stand in for the card payment.
  async function depositConfirm(user, body = {}) {
    const t0 = needFull(forTenant(user));
    const d = depositOf(t0.id);
    if (!d) throw conflict('Start the deposit payment first.');
    if (d.status === 'protected') return { ok: true, status: 'protected', schemeRef: d.schemeRef };
    let paid;
    if (d.provider === 'sandbox') {
      if (String(body.ref || '') !== d.ref) throw conflict('That payment doesn\u2019t match. Start again.');
      if (body.outcome === 'failed') return { ok: false, status: 'failed', message: 'The test payment was declined. Nothing was taken. Try again.' };
      paid = { paid: true, amount: d.amount };
    } else paid = await collector.status({ provider: d.provider, ref: d.ref });
    if (!paid.paid) return { ok: false, status: 'started' };
    if (paid.amount != null && paid.amount !== d.amount) throw new HttpError(409, 'The amount paid does not match the deposit. Contact support@rentwatch.org.uk.');
    return repo.mutate(t0.id, t => {
      forTenant(user);
      const cur = depositOf(t.id);
      if (cur?.status === 'protected') return { ok: true, status: 'protected', schemeRef: cur.schemeRef };
      const paidAt = clock();
      // The collected deposit goes straight to the custodial scheme (simulated transfer in the sandbox). Nothing is
      // posted to the rent ledger, and RentWatch keeps no balance of it.
      const rec = scheme.protect({ tenancyId: t.id, amount: d.amount, paymentRef: d.ref });
      db.run(`UPDATE tv_deposits SET status = 'protected', paid_at = ?, scheme = ?, scheme_ref = ?, transfer_ref = ?, protected_at = ?, protect_by = ?, scheme_record = ?, updated_at = ? WHERE id = ?`,
        paidAt, scheme.name, rec.schemeRef, rec.transferRef, rec.protectedAt, protectBy(paidAt), JSON.stringify({ certificate: rec.certificate, prescribedInformation: rec.prescribedInformation, simulated: !!rec.simulated }), clock(), d.id);
      auditT(t, tenantNameOf(t), `Deposit of ${gbp(d.amount)} paid${d.provider === 'sandbox' ? ' (sandbox)' : ' (Stripe test mode)'} and protected with ${scheme.name}, reference ${rec.schemeRef}. RentWatch does not hold it.`, 'shared');
      message(t.id, 'system', `Deposit of ${gbp(d.amount)} received and protected (${rec.schemeRef}).`, 'notice');
      maybeReady(t);
      t.rev++;
      return { ok: true, status: 'protected', schemeRef: rec.schemeRef };
    });
  }

  /* ---------- 4. tenancy agreement ---------- */
  function sign(user, body) {
    return repo.mutate(user.tenancy_id, t => {
      needFull(forTenant(user));
      if (!t.verify.reportStarted) throw conflict('Send your checks to your landlord first.');
      if (!V.TENANT_EDIT.includes(t.verify.stage)) throw conflict('The agreement can\u2019t be signed at this stage.');
      if (!depositPaid(t)) throw conflict('Pay the deposit first. Then sign the agreement.');
      if (body.agree !== true) throw bad(`Tick "${SIGN_LABEL}" to sign.`);
      const sig = signature(t);
      if (String(body.hash || '') !== sig.hash) throw conflict('The agreement has changed since you opened it. Read it again before you sign.', { stale: true });
      if (sig.signed) return { ok: true, already: true, signedAt: sig.row.tenantSignedAt };
      const at = clock(), name = tenantNameOf(t);
      const r = renderAgreement(terms(t), { tenantSignature: { name, at } });
      // Immutable: a new row per signature (never updated), with the terms' hash, the document's hash and the version.
      db.run(`INSERT INTO tv_agreements (id, tenancy_id, seq, kind, template_version, terms_hash, doc_hash, content, tenant_name, tenant_signed_at, created_at) VALUES (?,?,?, 'tenant_signed', ?,?,?,?,?,?,?)`,
        'agr_' + uid(), t.id, nextSeq(t.id), TEMPLATE_VERSION, sig.hash, sha256(r.text), S.seal({ text: r.text, html: r.html }), name, at, at);
      auditT(t, name, `Tenant signed the tenancy agreement (${TEMPLATE_VERSION}, terms ${sig.hash.slice(0, 12)}).`, 'shared');
      maybeReady(t);
      t.rev++;
      return { ok: true, signedAt: at };
    });
  }

  // The landlord changes the agreement's terms before approving. A signature on other terms no longer counts.
  function changeTerms(user, tid, body) {
    return repo.mutate(String(tid), t => {
      needFull(forOwner(user, tid));
      if (['approved', 'signed', 'released', 'declined', 'lapsed'].includes(t.verify.stage)) throw conflict('The terms can\u2019t be changed at this stage.');
      const before = termsHash(t);
      const next = { rent: t.rent, deposit: t.deposit, start: t.start, dueDay: t.dueDay };
      if (body.rent !== undefined && body.rent !== '') { const p = V.toPence(body.rent); if (!(p >= 100 && p <= 10_000_00)) throw bad('Enter the monthly rent.'); next.rent = p; }
      if (body.deposit !== undefined && body.deposit !== '') { const p = V.toPence(body.deposit); if (p == null) throw bad('Enter the deposit in pounds.'); next.deposit = p; }
      if (body.start !== undefined && body.start !== '') { if (!isDate(body.start) || !(body.start > T0())) throw bad('The start date must be after today.'); next.start = body.start; }
      if (body.dueDay !== undefined && body.dueDay !== '') { const d = Number(body.dueDay); if (!(Number.isInteger(d) && d >= 1 && d <= 28)) throw bad('The rent due day must be between 1 and 28.'); next.dueDay = d; }
      if (next.deposit > depositCap(next.rent)) throw bad(`The deposit is above the legal cap of ${gbp(depositCap(next.rent))} (${next.rent * 12 >= 5000000 ? 6 : 5} weeks\u2019 rent).`);
      const dep = protectedDeposit(t.id);
      if (dep && next.deposit !== dep.amount) throw conflict('The deposit is already paid and protected. It can\u2019t be changed here.');
      Object.assign(t, next, { firstDue: firstDueFor(next.start, next.dueDay) });
      const changed = termsHash(t) !== before;
      if (changed) {
        auditT(t, user.name, `Tenancy terms changed before approval: ${gbp(t.rent)} a month, deposit ${gbp(t.deposit)}, starting ${fD(t.start)}, rent due on day ${t.dueDay}.`, 'shared');
        if (lastSigned(t.id)) {
          t.verify.reportReadyAt = null;
          tellTenant(t, 'Please sign your tenancy agreement again', 'Your landlord changed the tenancy agreement after you signed it. Read the new version and sign it again in RentWatch.', `resign:${t.id}:${clock()}`);
        }
        t.rev++;
      }
      return { ok: true, changed, resignNeeded: changed && !!lastSigned(t.id) };
    });
  }

  /* ---------- 5. assessment and "report ready" ---------- */
  // Everything is in when the checks are sent, the deposit protected and the current agreement signed.
  function maybeReady(t) {
    if (!isFull(t) || t.verify.stage !== 'submitted' || !t.verify.reportStarted) return false;
    if (!depositPaid(t) || !signature(t).signed) return false;
    const a = assessmentFor(t);
    db.run('INSERT INTO tv_assessments (id, tenancy_id, report_version, content, created_at) VALUES (?,?,?,?,?)', 'asm_' + uid(), t.id, a.reportVersion, S.seal(a), clock());
    const key = `ready:${t.id}:${t.verify.reportVersion}:${signature(t).row.seq}`;
    if (t.verify.readyKey !== key) {
      t.verify.readyKey = key; t.verify.reportReadyAt = clock();
      tellLandlord(t, READY_SUBJECT, `${tenantNameOf(t)} has completed their checks, paid the deposit into the deposit protection scheme and signed the tenancy agreement for ${t.address}. Open their report in RentWatch to review it and decide.`, key);
      auditT(t, 'RentWatch', 'Tenant report ready for the landlord (assessment summary prepared).');
    }
    return true;
  }

  /* ---------- 6. approval: activation ---------- */
  // Inside decide()'s transaction, after the approval is recorded. Fills in the landlord's details and signature,
  // stores the final agreement, starts the tenancy and asks for the inventory report.
  function activate(t, user, body = {}) {
    const sig = signature(t);
    if (!sig.signed) throw new HttpError(422, 'Your tenant has not signed the current tenancy agreement yet.');
    if (!depositPaid(t)) throw new HttpError(422, 'Your tenant has not paid the deposit into the deposit protection scheme yet.');
    const landlord = landlordDetailsFor(t, body.landlordAddress);
    if (landlord.address.length < 10) throw bad('Enter your address for service in England or Wales (where your tenant can send notices). It appears on the agreement.');
    const at = clock();
    const r = renderAgreement(terms(t), { landlord, tenantSignature: { name: sig.row.tenantName, at: sig.row.tenantSignedAt }, landlordSignature: { name: user.name, at } });
    const docHash = sha256(r.text), docId = uid(), name = `tenancy-agreement-${t.id}.pdf`;
    const pdf = pagedPdf(`${r.text}\n\nDocument hash (SHA-256): ${docHash}`);
    // The final agreement is the tenancy's written terms: in both the landlord's Evidence and the tenant's documents.
    db.run(`UPDATE documents SET status = 'superseded' WHERE tenancy_id = ? AND kind = 'terms' AND status = 'current'`, t.id);
    db.run(`INSERT INTO documents (id, org_id, tenancy_id, kind, name, mime, size, data, status, uploaded_by, created_at, notified_at) VALUES (?,?,?, 'terms', ?, 'application/pdf', ?,?, 'current', ?, ?, ?)`,
      docId, t.orgId, t.id, name, pdf.length, pdf.toString('base64'), user.name, at, at);
    db.run(`INSERT INTO tv_agreements (id, tenancy_id, seq, kind, template_version, terms_hash, doc_hash, content, tenant_name, tenant_signed_at, landlord_name, landlord_signed_at, document_id, created_at) VALUES (?,?,?, 'final', ?,?,?,?,?,?,?,?,?,?)`,
      'agr_' + uid(), t.id, nextSeq(t.id), TEMPLATE_VERSION, sig.hash, docHash, S.seal({ text: r.text, html: r.html }), sig.row.tenantName, sig.row.tenantSignedAt, user.name, at, docId, at);
    const prev = t.evidence?.terms || { owner: user.name, history: [] };
    t.evidence = { ...(t.evidence || {}), terms: { ...prev, applies: true, basis: '', ref: `Signed in RentWatch · ${TEMPLATE_VERSION} · ${docHash.slice(0, 12)}`, delivered: T0(), owner: prev.owner || user.name, verifier: prev.verifier || '' } };
    t.verify.landlordDetails = landlord;
    t.verify.agreementFinal = { at, docHash, documentId: docId, templateVersion: TEMPLATE_VERSION };
    // Start the tenancy (rent account; the first charge on the due day). The tenant joined already: no invitation.
    t.sendInvite = false;
    const res = setupStep(t, { step: 6, data: { confirm: true } }, { ...ctxFor(user, t), verificationActivation: true });
    if (!res?.activated) throw conflict('The tenancy could not be started.');
    t.verify.stage = 'released'; t.verify.releasedAt = at;
    t.inventoryPrompt = { since: at };
    auditT(t, user.name, `Checks approved. Agreement signed by the landlord and stored (${TEMPLATE_VERSION}, hash ${docHash.slice(0, 12)}). Tenancy started.`, 'shared');
    (t.notices = t.notices || []).push({ id: uid(), kind: 'document', title: 'Your signed tenancy agreement', body: 'Your landlord approved your checks and signed the tenancy agreement. Open it in RentWatch under Your documents.', t: at, read: false, doc: docId });
    tellTenant(t, 'Your tenancy has started', `Your landlord approved your checks and signed the tenancy agreement for ${t.address}. Your rent account is open, and the signed agreement is in Your documents.`, `released:${t.id}`);
    return { activated: true, documentId: docId, hash: docHash };
  }

  // The landlord's preview of the agreement (the tenant's signature shown; the landlord's details after approval).
  const ownerAgreement = (user, tid) => { const t = needFull(forOwner(user, tid)); return agreementView(t); };
  const tenantAgreement = user => { const t = needFull(forTenant(user)); return agreementView(t); };

  /* ---------- demo ---------- */
  // Moves a demo tenancy through the deposit and the signature (FICTIONAL data, sandbox adapters).
  function demoComplete(t) {
    const rec = scheme.protect({ tenancyId: t.id, amount: t.deposit, paymentRef: 'dep_sbx_demo' });
    const paidAt = clock() - 864e5;
    db.run(`INSERT INTO tv_deposits (id, tenancy_id, amount, status, provider, payment_ref, paid_at, scheme, scheme_ref, transfer_ref, protected_at, protect_by, scheme_record, created_at, updated_at) VALUES (?,?,?, 'protected', 'sandbox', ?,?,?,?,?,?,?,?,?,?)`,
      'dep_' + uid(), t.id, t.deposit, 'dep_sbx_demo_' + uid(), paidAt, scheme.name, rec.schemeRef, rec.transferRef, paidAt, protectBy(paidAt), JSON.stringify({ certificate: rec.certificate, prescribedInformation: rec.prescribedInformation, simulated: true }), paidAt, paidAt);
    const sig = signature(t), name = tenantNameOf(t), at = clock() - 6 * 36e5;
    const r = renderAgreement(terms(t), { tenantSignature: { name, at } });
    db.run(`INSERT INTO tv_agreements (id, tenancy_id, seq, kind, template_version, terms_hash, doc_hash, content, tenant_name, tenant_signed_at, created_at) VALUES (?,?,?, 'tenant_signed', ?,?,?,?,?,?,?)`,
      'agr_' + uid(), t.id, nextSeq(t.id), TEMPLATE_VERSION, sig.hash, sha256(r.text), S.seal({ text: r.text, html: r.html }), name, at, at);
  }

  return { isFull, tenantView, ownerView, onJoined, creditCheck, creditDecline, depositPay, depositConfirm, sign, changeTerms, maybeReady, activate, blockersExtra, ownerAgreement, tenantAgreement, demoComplete,
    tenantNameOf, scheme, credit, collector, liveScheme: LIVE_SCHEME };
}
