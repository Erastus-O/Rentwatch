// Fictional Leeds demo account. Every name, address and reference here is made up.
import { uid, sha256 } from './repo.js';
import { hashPassword } from './auth.js';
import { newTenancyDoc } from './commands.js';
import { now, T0, addDays, addMonths, EVID, fT } from '../shared/domain.js';

export const DEMO = {
  owner: { email: 'demo@rentwatch.example', password: 'leeds-demo-2026' },
  tenant: { email: 'jordan.ellis@example.com', password: 'tenant-demo-2026' },
  invite: { code: 'MRGN-4567', postcode: 'LS3 1HS' },
};

export async function seed({ db, repo, billing }) {
  const [ownerHash, tenantHash] = await Promise.all([hashPassword(DEMO.owner.password), hashPassword(DEMO.tenant.password)]);
  db.tx(() => {
    const t0 = T0(), ts = now(), orgId = uid(), ownerId = uid(), tenantId = uid();
    db.run('INSERT INTO orgs (id, name, owner_id, created_at) VALUES (?,?,?,?)', orgId, 'Patel Homes, Leeds', ownerId, ts);
    db.run(`INSERT INTO users (id, org_id, role, name, email, pw_hash, verified, terms_version, privacy_ack_at, created_at) VALUES (?,?, 'owner', 'Sam Patel', ?,?,1,'0.1',?,?)`, ownerId, orgId, DEMO.owner.email, ownerHash, ts, ts);
    billing.ensure(orgId);
    db.run('UPDATE subscriptions SET trial_ends = ? WHERE org_id = ?', addDays(t0, 9), orgId);

    const refs = ['TERMS-2024-HG', 'DPS-81273645', 'GSR-55120', 'EICR-2023-0413', 'EPC 0384-2911', 'ALARM-LOG-01'];
    const full = rv => Object.fromEntries(EVID.map(([k], i) => [k, k === 'licence'
      ? { applies: false, basis: 'No licensing scheme covers this street (owner checked the council map).', owner: 'Sam Patel', history: [] }
      : { applies: true, basis: '', owner: 'Sam Patel', ref: refs[i], delivered: addMonths(t0, -26), review: rv(i), verifier: 'Ravi Shah (lettings consultant)', history: [] }]));
    const make = o => {
      const base = newTenancyDoc({ orgId, actorName: 'Sam Patel' });
      const t = { ...base, status: 'active', setupStep: 6, authority: 'Leeds City Council', scope: { eng: true, type: true, single: true, monthly: true, auth: true }, ...o, tenant: { ...base.tenant, ...o.tenant } };
      return repo.create(t);
    };
    const audit = (t, text, vis = 'internal', actor = 'Sam Patel', at = ts) =>
      db.run('INSERT INTO audit (id, org_id, tenancy_id, actor, text, vis, at) VALUES (?,?,?,?,?,?,?)', uid(), orgId, t.id, actor, text, vis, at);
    const pay = (t, c, days = 1) => repo.addEntry(t, { type: 'receipt', p: -c.p, d: addDays(c.d, days), ref: t.ref, src: 'Owner-confirmed bank statement', sourceEvent: 'seed:' + uid() }, 'Sam Patel');
    const finish = (t, fn) => { const r0 = t.rev; t.rec.state = 'seeding'; repo.sync(t); fn?.(t); t.rev += 1; repo.save(t, r0); return t; };
    const m1 = t0.slice(0, 8) + '01';

    // 1. £950 a month, three months unpaid, landlord's plan proposal waiting, evidence overdue.
    const s1 = addMonths(m1, -27);
    const T1 = make({ address: '12 Hawthorn Grove, Leeds', postcode: 'LS6 2QT', tenant: { name: 'Jordan Ellis', email: DEMO.tenant.email, phone: '07700 900123', channel: 'email' },
      start: s1, firstDue: s1, dueDay: 1, rent: 95000, ref: 'HG12-ELLIS', deposit: 109600, lastRecon: ts - 3 * 36e5, evidence: full(i => addDays(t0, -20 - i * 9)), tenantUser: tenantId });
    finish(T1, t => {
      const ch = t.entries.filter(e => e.type === 'charge');
      ch.slice(0, -3).forEach(c => pay(t, c));
      const c3 = ch[ch.length - 3], sentAt = Date.parse(addDays(c3.d, 2) + 'T10:00:00Z');
      t.rec = { state: 'negotiating', msgs: [{ t: sentAt, status: 'sent' }, { t: sentAt + 36e5, status: 'delivered' }], allowRepeat: false };
      t.plans = [{ id: uid(), v: 1, by: 'owner', extra: 20000, first: addDays(t0, 14), review: addMonths(t0, 3), status: 'proposed', t: ts - 5 * 864e5 }];
    });
    db.run(`INSERT INTO users (id, org_id, role, name, email, pw_hash, verified, tenancy_id, terms_version, created_at) VALUES (?,?, 'tenant', 'Jordan Ellis', ?,?,1,?, '0.1', ?)`, tenantId, orgId, DEMO.tenant.email, tenantHash, T1.id, ts);
    audit(T1, 'Owner confirmed a shortfall of £950 after reconciling.');
    audit(T1, 'Supportive message sent by email.', 'shared');
    audit(T1, 'Landlord proposed version 1: £200 a month extra towards arrears.', 'shared');

    // 2. Partial payment, tenant reports the rest was sent: a hold pauses contact. Universal Credit relevant.
    const s2 = addMonths(addDays(t0, -4), -8);
    const T2 = make({ address: 'Flat 4, 88 Kirkstall Road, Leeds', postcode: 'LS3 1HS', tenant: { name: 'Morgan Reid', email: 'morgan.reid@example.com', phone: '07700 900456', channel: 'text', format: 'large print', safe: 'No calls before 10am' },
      start: s2, firstDue: s2, dueDay: Number(s2.slice(8)), shortMonth: 'last', rent: 115000, ref: 'KR88-REID', deposit: 132600, lastRecon: ts - 30 * 36e5,
      evidence: full(i => addDays(t0, 60 + i * 90)), uc: { relevant: true, type: 'managed', decision: 'none' } });
    finish(T2, t => {
      const ch = t.entries.filter(e => e.type === 'charge');
      ch.slice(0, -1).forEach(c => pay(t, c, 2));
      repo.addEntry(t, { type: 'receipt', p: -60000, d: addDays(ch[ch.length - 1].d, 1), ref: 'KR88-REID', src: 'Owner-confirmed bank statement', sourceEvent: 'seed:' + uid() }, 'Sam Patel');
      t.rec.state = 'unmatched';
      t.holds = [{ id: uid(), type: 'reported', reason: 'Tenant says the remaining £550 was sent by bank transfer yesterday, reference KR88.', opened: ts - 5 * 36e5, by: 'Morgan Reid', cleared: null }];
      const expires = ts + 40 * 36e5;
      db.run('INSERT INTO invites (hash, tenancy_id, channel, expires_at, created_at) VALUES (?,?,?,?,?)', sha256('invite:' + DEMO.invite.code), t.id, 'text', expires, ts);
      t.invite = { expires, channel: 'text', sentAt: ts };
      audit(t, `Invitation sent by text. Expires ${fT(expires)}.`);
    });
    audit(T2, 'Tenant reported a payment of £550. Reminders paused while the landlord checks.', 'shared', 'Morgan Reid');

    // 3. Paid up; gas safety review due soon.
    const s3 = addMonths(t0, -14);
    const T3 = make({ address: '5 Chapel Street, Leeds', postcode: 'LS6 3JR', tenant: { name: 'Alex Kowalski', email: 'alex.k@example.com', phone: '07700 900789', channel: 'email' },
      start: s3, firstDue: s3, dueDay: Number(s3.slice(8)), shortMonth: 'last', rent: 82500, ref: 'CS5-KOWAL', deposit: 95100, lastRecon: ts - 2 * 36e5,
      evidence: full(i => addDays(t0, i === 2 ? 18 : 200 + i * 40)) });
    finish(T3, t => { t.entries.filter(e => e.type === 'charge').forEach(c => pay(t, c, 0)); t.rec.state = 'none'; });

    // 4. Setup paused at the Rent step.
    const T4 = repo.create({ ...newTenancyDoc({ orgId, actorName: 'Sam Patel' }), status: 'draft', setupStep: 3, address: '21 Otley Road, Leeds', postcode: 'LS6 2AA', authority: 'Leeds City Council', licensing: 'selective',
      scope: { eng: true, type: true, single: true, monthly: true, auth: true },
      tenant: { name: 'Priya Nair', email: 'priya.n@example.com', phone: '', channel: 'email', format: 'standard', safe: '' }, start: addDays(t0, 10) });
    audit(T4, 'Setup started. Resume to finish rent and evidence details.');
  });
}
