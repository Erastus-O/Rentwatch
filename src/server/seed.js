// Fictional Leeds demo account. Every name, address and reference here is made up.
import { uid, sha256 } from './repo.js';
import { hashPassword } from './auth.js';
import { newTenancyDoc } from './commands.js';
import { now, T0, addDays, addMonths, EVID, fT, fD, INV_PRICES, REPAIR_PRICES, PREMIUM_PRICE } from '../shared/domain.js';
import { DEMO_PHOTOS } from './seed-photos.js';
import { simplePdf as demoPdf } from './pdf.js';
import { issueReceipt, towards } from './receipts.js';

export const DEMO = {
  owner: { email: 'demo@rentwatch.example', password: 'leeds-demo-2026' },
  tenant: { email: 'jordan.ellis@example.com', password: 'tenant-demo-2026' },
  invite: { code: 'MRGN-4567', postcode: 'LS3 1HS' },
};

// A one-page PDF with plain text, for the demo's check-in report.
export async function seed({ db, repo, billing }) {
  const [ownerHash, tenantHash] = await Promise.all([hashPassword(DEMO.owner.password), hashPassword(DEMO.tenant.password)]);
  db.tx(() => {
    const t0 = T0(), ts = now(), orgId = uid(), ownerId = uid(), tenantId = uid();
    db.run('INSERT INTO orgs (id, name, owner_id, created_at, is_test) VALUES (?,?,?,?,1)', orgId, 'Patel Homes, Leeds', ownerId, ts);
    db.run(`INSERT INTO users (id, org_id, role, name, email, pw_hash, verified, terms_version, privacy_ack_at, created_at) VALUES (?,?, 'owner', 'Sam Patel', ?,?,1,'0.1',?,?)`, ownerId, orgId, DEMO.owner.email, ownerHash, ts, ts);
    billing.ensure(orgId);
    // The demo landlord is on Premium (recommended): five tenancies, listings, inventories and repairs, and no
    // processing fee on pay-by-bank or Direct Debit rent. Two monthly invoices so far, per active tenancy.
    db.run(`UPDATE subscriptions SET state = 'active', plan = 'premium', trial_ends = ?, period_end = ? WHERE org_id = ?`, addDays(t0, -47), addDays(t0, 14), orgId);
    db.run('INSERT INTO invoices (id, org_id, date, amount, status, provider_event) VALUES (?,?,?,?,?,?)', 'INV-1001', orgId, addDays(t0, -47), PREMIUM_PRICE * 4, 'paid', 'seed-1');
    db.run('INSERT INTO invoices (id, org_id, date, amount, status, provider_event) VALUES (?,?,?,?,?,?)', 'INV-1002', orgId, addDays(t0, -16), PREMIUM_PRICE * 4, 'paid', 'seed-2');

    const refs = ['TERMS-2024-HG', 'DPS-81273645', 'GSR-55120', 'EICR-2023-0413', 'EPC 0384-2911', 'ALARM-LOG-01'];
    const full = rv => Object.fromEntries(EVID.map(([k], i) => [k, k === 'licence'
      ? { applies: false, basis: 'No licensing scheme covers this street (owner checked the council map).', owner: 'Sam Patel', history: [] }
      : { applies: true, basis: '', owner: 'Sam Patel', ref: refs[i], delivered: addMonths(t0, -26), review: rv(i), verifier: 'Ravi Shah (lettings consultant)', history: [] }]));
    // Every inventory is carried out by a RentWatch clerk and paid for through RentWatch.
    const order = (type, ref, at) => ({ amount: INV_PRICES[type], method: 'card', status: 'paid', ref, paidAt: at, by: 'Sam Patel', simulated: true });
    // Repairs booked through the RentWatch panel: one fixed, one waiting on a quote, one urgent visit coming up.
    const TRADE = { name: 'Sam Whitaker', company: 'Whitaker Property Repairs (fictional)', note: 'Insured tradesperson' };
    const repair = (o) => {
      const id = uid(), ref = 'REP-' + id.slice(0, 8).toUpperCase(), at = ts - (o.ago || 0) * 864e5;
      return { id, ref, urgency: 'standard', window: 'am', access: 'tenant', accessNote: '', notes: '', trade: TRADE, booked: at, by: 'Sam Patel', attendance: null, quote: null, visits: [],
        order: { amount: REPAIR_PRICES[o.urgency || 'standard'], method: 'card', status: 'paid', ref, paidAt: at, by: 'Sam Patel', simulated: true }, ...o };
    };
    const checkin = (d, ref, resp) => ({ id: uid(), type: 'checkin', status: 'completed', date: d, time: '10:00', conductor: 'clerk', order: order('checkin', ref, Date.parse(addDays(d, -7) + 'T09:00:00Z')),
      clerk: { name: 'Dana Okafor', company: 'Aire Inventories (fictional)', contact: '0113 496 0000' }, tenantInvited: true, notes: '', booked: Date.parse(addDays(d, -7) + 'T09:00:00Z'), by: 'Sam Patel',
      attendance: { answer: 'confirmed', note: '', t: Date.parse(addDays(d, -5) + 'T09:00:00Z') }, history: [], completed: d, reportRef: ref + ' (PDF, 42 photos)',
      summary: 'Clean throughout. Walls freshly painted in magnolia. Carpets in good condition with light wear on the stairs. Kitchen appliances working. Small chip on the bathroom basin noted and photographed.',
      differences: '', meters: { electric: '04512', gas: '01877', water: '' }, keys: 4, tenantPresent: true, completedBy: 'Sam Patel',
      tenantResponse: resp ? { answer: resp, text: '', t: Date.parse(addDays(d, 3) + 'T09:00:00Z') } : null });
    const make = o => {
      const base = newTenancyDoc({ orgId, actorName: 'Sam Patel' });
      const t = { ...base, status: 'active', setupStep: 6, authority: 'Leeds City Council', scope: { eng: true, type: true, single: true, monthly: true, auth: true }, ...o, tenant: { ...base.tenant, ...o.tenant } };
      return repo.create(t);
    };
    const audit = (t, text, vis = 'internal', actor = 'Sam Patel', at = ts) =>
      db.run('INSERT INTO audit (id, org_id, tenancy_id, actor, text, vis, at) VALUES (?,?,?,?,?,?,?)', uid(), orgId, t.id, actor, text, vis, at);
    const pay = (t, c, days = 1) => repo.addEntry(t, { type: 'receipt', p: -c.p, d: addDays(c.d, days), ref: t.ref, src: 'Rent history imported at setup', sourceEvent: 'seed:' + uid() }, 'Sam Patel');
    // A rent payment made in RentWatch: a receipt on the account and a payment record for the wallet.
    const payOnline = (t, amount, d, method, at = Date.parse(d + 'T08:30:00Z')) => {
      const pid = 'pay_' + uid(), toward = towards(t, amount);
      const e = repo.addEntry(t, { type: 'receipt', p: -amount, d, ref: t.ref, src: `Paid in RentWatch (${method === 'card' ? 'debit card' : 'pay by bank'})`, sourceEvent: 'pay:' + pid }, 'RentWatch');
      db.run(`INSERT INTO payments (id, org_id, tenancy_id, user_id, amount, method, status, provider, entry_id, created_at, updated_at) VALUES (?,?,?,NULL,?,?, 'succeeded', 'demo', ?, ?, ?)`,
        pid, t.orgId, t.id, amount, method, e.id, at, at + 5000);
      issueReceipt(db, t, { amount, method: method === 'card' ? 'Debit card' : 'Pay by bank', paidOn: d, paymentId: pid, entryId: e.id, toward, landlord: 'Patel Homes, Leeds', at: at + 6000 });
    };
    const finish = (t, fn) => { const r0 = t.rev; t.rec.state = 'seeding'; repo.sync(t); fn?.(t); t.rev += 1; repo.save(t, r0); return t; };
    const m1 = t0.slice(0, 8) + '01';

    // 1. £950 a month, three months unpaid, landlord's plan proposal waiting, evidence overdue.
    const s1 = addMonths(m1, -27);
    const T1 = make({ address: '12 Hawthorn Grove, Leeds', postcode: 'LS6 2QT', tenant: { name: 'Jordan Ellis', email: DEMO.tenant.email, phone: '07700 900123', channel: 'email' },
      start: s1, firstDue: s1, dueDay: 1, rent: 95000, ref: 'HG12-ELLIS', deposit: 109600, lastRecon: ts - 3 * 36e5, evidence: full(i => addDays(t0, -20 - i * 9)), tenantUser: tenantId,
      inventories: [checkin(s1, 'INV-HG12-0921', null)],
      repairs: [repair({ cat: 'plumbing', problem: 'The kitchen tap drips constantly and the cupboard underneath is damp.', date: addDays(t0, -9), ago: 12, status: 'completed', completed: addDays(t0, -9),
        attendance: { answer: 'confirmed', note: '', t: ts - 11 * 864e5, visit: addDays(t0, -9) },
        visits: [{ date: addDays(t0, -9), outcome: 'fixed', work: 'Replaced the tap cartridge and dried out the cupboard. No damage to the unit.', reportRef: 'WPR-4471', t: ts - 9 * 864e5, by: 'Sam Patel' }] }),
        // Reported by the tenant yesterday, not booked yet.
        { id: uid(), ref: 'REP-HG12-RPT', cat: 'appliance', urgency: 'standard', status: 'reported', problem: 'The oven door will not stay shut and the oven light has gone. The hob still works.',
          trade: null, order: null, quote: null, visits: [], attendance: null, reported: { t: ts - 864e5, by: 'Jordan Ellis', times: 'Weekdays after 4pm, or Saturday morning' } }] });
    finish(T1, t => {
      const ch = t.entries.filter(e => e.type === 'charge');
      ch.slice(0, -3).forEach(c => pay(t, c));
      const c3 = ch[ch.length - 3], sentAt = Date.parse(addDays(c3.d, 2) + 'T10:00:00Z');
      t.rec = { state: 'negotiating', msgs: [{ t: sentAt, status: 'sent' }, { t: sentAt + 36e5, status: 'delivered' }], allowRepeat: false };
      t.plans = [{ id: uid(), v: 1, by: 'owner', extra: 20000, first: addDays(t0, 14), review: addMonths(t0, 3), status: 'proposed', t: ts - 5 * 864e5 }];
      // What Jordan has been told so far: the automatic notice, then "not received" with a plan offer.
      const nAt = d => Date.parse(d + 'T09:00:00Z');
      t.notices = [
        { id: uid(), kind: 'shortfall', title: "We haven't received your full rent yet", body: `Our statement shows £950 outstanding for the rent due on ${fD(c3.d)}. If you've already paid, tell us and we'll check. You can also pay now, tell us if something looks wrong, or ask for help.`, t: nAt(addDays(c3.d, 1)), read: true },
        { id: uid(), kind: 'notReceived', title: "Your landlord couldn't find your payment", body: `Your landlord checked their bank account and hasn't received the rent shown on your statement. If you can, please pay now. If paying in full is hard, your landlord has offered a repayment plan of £200 a month on top of your rent from ${fD(addDays(t0, 14))}. You can accept it or suggest a different amount. Free, independent advice is available from StepChange, National Debtline and Citizens Advice.`, t: ts - 5 * 864e5, read: false },
      ];
      // Rent guarantee with legal expenses: notified in time, accepted, one insurer payment so far.
      const first = c3.d, pid = uid(), at = d => Date.parse(d + 'T10:00:00Z');
      t.insurance = {
        policies: [{ id: pid, provider: 'Example Rent Guard (fictional)', number: 'ERG-11807', type: 'rent_legal', start: addMonths(s1, 1), end: addMonths(t0, 4), notifyDays: 31, lateExcessDays: null, noPayDays: null,
          contactDays: 14, monthlyLimit: 250000, maxMonths: 6, excess: 0, planApproval: true, legalApproval: true, reportTo: 'Claims portal or 0113 496 0999 (fictional)', notes: '', added: ts, by: 'Sam Patel' }],
        claims: [{ id: uid(), policyId: pid, first, status: 'accepted', notified: { date: addDays(first, 12), method: 'portal', ref: 'ERG-C-48213', note: '', docId: null, late: false, at: ts, by: 'Sam Patel' },
          approvals: { plan: { date: addDays(t0, -6), ref: 'ERG-C-48213/P1', note: 'Plan of £200 a month extra approved by email.', by: 'Sam Patel' } },
          decision: { date: addDays(first, 30), note: '', by: 'Sam Patel' }, excess: 0, contacted: true,
          payments: [{ id: uid(), date: addDays(first, 46), amount: 95000, ref: 'ERG-PAY-1', by: 'Sam Patel', at: ts }],
          log: [{ t: at(addDays(first, 12)), by: 'Sam Patel', text: `Notified Example Rent Guard (fictional) by portal on ${fD(addDays(first, 12))} (reference ERG-C-48213).` },
            { t: at(addDays(first, 30)), by: 'Sam Patel', text: `Claim accepted on ${fD(addDays(first, 30))}.` },
            { t: at(addDays(first, 46)), by: 'Sam Patel', text: `Insurer paid £950 on ${fD(addDays(first, 46))} (ERG-PAY-1). The tenant's balance is unchanged.` },
            { t: at(addDays(t0, -6)), by: 'Sam Patel', text: `Insurer approved a repayment plan on ${fD(addDays(t0, -6))} (ERG-C-48213/P1).` }] }],
      };
    });
    db.run(`INSERT INTO users (id, org_id, role, name, email, pw_hash, verified, tenancy_id, terms_version, created_at) VALUES (?,?, 'tenant', 'Jordan Ellis', ?,?,1,?, '0.1', ?)`, tenantId, orgId, DEMO.tenant.email, tenantHash, T1.id, ts);
    audit(T1, 'Owner confirmed a shortfall of £950 after reconciling.');
    const pdf = demoPdf(['Check-in inventory: 12 Hawthorn Grove, Leeds (fictional demo)', 'Report INV-HG12-0921. Carried out by Dana Okafor, Aire Inventories (fictional).', '',
      'Hallway: walls freshly painted, carpet good, two keys on hook.', 'Kitchen: oven, hob and fridge working. Worktops clean.',
      'Living room: light wear to carpet by the door. Curtains clean.', 'Bathroom: small chip on basin (photo 31). Extractor fan working.',
      'Bedrooms: carpets good, walls clean, windows lock.', '', 'Meters: electricity 04512, gas 01877. Keys handed over: 4.']);
    db.run(`INSERT INTO documents (id, org_id, tenancy_id, kind, name, mime, size, data, status, uploaded_by, created_at) VALUES (?,?,?, 'checkin', ?, 'application/pdf', ?, ?, 'current', 'Sam Patel', ?)`,
      uid(), orgId, T1.id, 'Check-in report - 12 Hawthorn Grove.pdf', pdf.length, pdf.toString('base64'), Date.parse(s1 + 'T15:00:00Z'));
    // The tenancy's evidence documents (fictional demo copies). The gas safety record has an earlier version.
    const evDoc = (kind, name, lines, at, status = 'current', notified = at + 60e3) => {
      const b = demoPdf(lines);
      db.run(`INSERT INTO documents (id, org_id, tenancy_id, kind, name, mime, size, data, status, uploaded_by, created_at, notified_at) VALUES (?,?,?,?,?, 'application/pdf', ?, ?, ?, 'Sam Patel', ?, ?)`,
        uid(), orgId, T1.id, kind, name, b.length, b.toString('base64'), status, at, notified);
    };
    evDoc('gas', 'Gas safety record 2025 - 12 Hawthorn Grove.pdf', ['Landlord gas safety record (fictional demo)', '12 Hawthorn Grove, Leeds', 'Boiler and hob checked: safe.', 'Engineer: Gas Safe 000000 (fictional).'], Date.parse(s1 + 'T10:00:00Z'), 'superseded');
    evDoc('gas', 'Gas safety record 2026 - 12 Hawthorn Grove.pdf', ['Landlord gas safety record (fictional demo)', '12 Hawthorn Grove, Leeds', 'Annual check: boiler, hob and flue safe.', 'Engineer: Gas Safe 000000 (fictional).'], ts - 40 * 864e5);
    evDoc('epc', 'EPC - 12 Hawthorn Grove.pdf', ['Energy performance certificate (fictional demo)', '12 Hawthorn Grove, Leeds', 'Rating: C (72).'], Date.parse(s1 + 'T10:30:00Z'));
    evDoc('deposit', 'Deposit protection certificate - HG12-ELLIS.pdf', ['Deposit protection certificate (fictional demo)', 'Deposit £1,096 protected for Jordan Ellis.', 'Prescribed information served at the start of the tenancy.'], Date.parse(s1 + 'T11:00:00Z'));
    audit(T1, 'Supportive message sent by email.', 'shared');
    audit(T1, 'Landlord proposed version 1: £200 a month extra towards arrears.', 'shared');

    // 2. Partial payment, tenant says the rest was sent: the landlord is asked to review it. Gets Universal Credit and gave the landlord access.
    const s2 = addMonths(addDays(t0, -4), -8);
    const T2 = make({ address: 'Flat 4, 88 Kirkstall Road, Leeds', postcode: 'LS3 1HS', tenant: { name: 'Morgan Reid', email: 'morgan.reid@example.com', phone: '07700 900456', channel: 'text', format: 'large print', safe: 'No calls before 10am' },
      start: s2, firstDue: s2, dueDay: Number(s2.slice(8)), shortMonth: 'last', rent: 115000, ref: 'KR88-REID', deposit: 132600, lastRecon: ts - 30 * 36e5,
      evidence: full(i => addDays(t0, 60 + i * 90)), uc: { has: true, shared: true, sharedAt: ts - 25 * 864e5, type: 'managed', decision: 'pending', submitted: addDays(t0, -20), ref: 'UC-LR-48213', further: 'A copy of the tenancy agreement and a rent statement', expected: 0,
        requests: [{ id: uid(), type: 'managed', submitted: addDays(t0, -20), ref: 'UC-LR-48213', decision: 'further', decided: addDays(t0, -12), further: 'A copy of the tenancy agreement and a rent statement', expected: 0, t: ts - 20 * 864e5, by: 'Sam Patel',
          history: [{ decision: 'further', decided: addDays(t0, -12), at: ts - 12 * 864e5, by: 'Sam Patel' }] }] },
      inventories: [checkin(s2, 'INV-KR88-0412', 'agreed')] });
    finish(T2, t => {
      const ch = t.entries.filter(e => e.type === 'charge');
      ch.slice(0, -1).forEach(c => pay(t, c, 2));
      payOnline(t, 60000, addDays(t0, -1), 'card', ts - 864e5); // still clearing in the wallet
      t.rec.state = 'unmatched';
      // Cover with a 45-day notice window and a 7-day tenant contact condition.
      t.insurance = { policies: [{ id: uid(), provider: 'Aire Rent Protect (fictional)', number: 'ARP-2291', type: 'rent', start: addMonths(t0, -5), end: addMonths(t0, 7), notifyDays: 45, lateExcessDays: 45, noPayDays: 90,
        contactDays: 7, monthlyLimit: 150000, maxMonths: 12, excess: 0, planApproval: false, legalApproval: false, reportTo: 'claims@aire-rent-protect.example', notes: '', added: ts, by: 'Sam Patel' }], claims: [] };
      t.queries = [{ id: uid(), kind: 'paid', text: 'Paid the remaining £550 by bank transfer yesterday, reference KR88.', t: ts - 5 * 36e5 }];
      t.notices = [
        { id: uid(), kind: 'shortfall', title: "We haven't received your full rent yet", body: `Our statement shows £550 outstanding for the rent due on ${fD(ch[ch.length - 1].d)}. If you've already paid, tell us and we'll check. You can also pay now, tell us if something looks wrong, or ask for help.`, t: ts - 20 * 36e5, read: true },
        { id: uid(), kind: 'checking', title: "We've told your landlord", body: 'Thanks for letting us know. Your landlord has been asked to review it against the payments made in RentWatch and reply to you.', t: ts - 5 * 36e5, read: true },
      ];
      const expires = ts + 40 * 36e5;
      db.run('INSERT INTO invites (hash, tenancy_id, channel, expires_at, created_at) VALUES (?,?,?,?,?)', sha256('invite:' + DEMO.invite.code), t.id, 'text', expires, ts);
      t.invite = { expires, channel: 'text', sentAt: ts };
      audit(t, `Invitation sent by text. Expires ${fT(expires)}.`);
    });
    audit(T2, 'Morgan Reid says they have paid: “Paid the remaining £550 by bank transfer yesterday, reference KR88.”', 'shared', 'Morgan Reid');

    // 3. Paid up; gas safety review due soon.
    const s3 = addMonths(t0, -14);
    const T3 = make({ address: '5 Chapel Street, Leeds', postcode: 'LS6 3JR', tenant: { name: 'Alex Kowalski', email: 'alex.k@example.com', phone: '07700 900789', channel: 'email' },
      start: s3, firstDue: s3, dueDay: Number(s3.slice(8)), shortMonth: 'last', rent: 82500, ref: 'CS5-KOWAL', deposit: 95100, lastRecon: ts - 2 * 36e5,
      evidence: full(i => addDays(t0, i === 2 ? 18 : 200 + i * 40)),
      inventories: [checkin(s3, 'INV-CS5-1107', 'agreed')],
      repairs: [repair({ cat: 'damp', problem: 'Black mould is coming back on the bathroom ceiling and around the window, even after cleaning.', date: addDays(t0, -2), ago: 6, status: 'quoted',
        visits: [{ date: addDays(t0, -2), outcome: 'quote', work: 'The extractor fan has failed and the window seal is broken. Needs a new humidity-controlled fan and the seal replacing, then a mould wash.', reportRef: 'WPR-4502', t: ts - 2 * 864e5, by: 'Sam Patel' }],
        quote: { amount: 26500, work: 'Fit a new humidity-controlled extractor fan, replace the window seal and treat the mould.', t: ts - 2 * 864e5, status: 'pending', ref: 'REP-CS5-Q' } })] });
    finish(T3, t => {
      const chs = t.entries.filter(e => e.type === 'charge');
      chs.forEach((c, i) => (i >= chs.length - 2 ? payOnline(t, c.p, c.d, 'card') : pay(t, c, 0))); t.rec.state = 'none';
      // Cover that ends soon, to show the renewal reminder.
      t.insurance = { policies: [{ id: uid(), provider: 'Example Rent Guard (fictional)', number: 'ERG-20455', type: 'rent', start: addDays(addMonths(t0, -12), 21), end: addDays(t0, 20), notifyDays: 31, lateExcessDays: null, noPayDays: null,
        contactDays: null, monthlyLimit: 150000, maxMonths: 6, excess: 0, planApproval: false, legalApproval: false, reportTo: '', notes: '', added: ts, by: 'Sam Patel' }], claims: [] };
    });

    // 3b. A second flat in the same building as Flat 4. Pays in RentWatch; paid up.
    const s5 = addMonths(t0, -11);
    const T5 = make({ address: 'Flat 2, 88 Kirkstall Road, Leeds', postcode: 'LS3 1HS', tenant: { name: 'Leah Brooks', email: 'leah.b@example.com', phone: '07700 900321', channel: 'email' },
      start: s5, firstDue: s5, dueDay: Number(s5.slice(8)), shortMonth: 'last', rent: 99000, ref: 'KR88-BROOKS', deposit: 114200, lastRecon: ts - 5 * 36e5,
      evidence: full(i => addDays(t0, 150 + i * 60)), inventories: [checkin(s5, 'INV-KR88-0207', 'agreed')],
      repairs: [repair({ cat: 'heating', urgency: 'urgent', problem: 'No hot water since this morning; the boiler shows an F28 error.', date: addDays(t0, 1), window: 'am', ago: 0, status: 'booked',
        trade: { name: 'Priya Lal', company: 'Northern Heating (fictional)', note: 'Gas Safe registered engineer' } })] });
    finish(T5, t => {
      const ch = t.entries.filter(e => e.type === 'charge');
      ch.forEach((c, i) => {
        const online = i >= ch.length - 3, pid = 'pay_' + uid();
        const e = repo.addEntry(t, { type: 'receipt', p: -c.p, d: c.d, ref: t.ref, src: online ? 'Paid in RentWatch (pay by bank)' : 'Rent history imported at setup', sourceEvent: online ? 'pay:' + pid : 'seed:' + uid() }, online ? 'RentWatch' : 'Sam Patel');
        if (online) db.run(`INSERT INTO payments (id, org_id, tenancy_id, user_id, amount, method, status, provider, entry_id, created_at, updated_at) VALUES (?,?,?,NULL,?, 'bank', 'succeeded', 'demo', ?, ?, ?)`,
          pid, orgId, t.id, c.p, e.id, Date.parse(c.d + 'T08:30:00Z'), Date.parse(c.d + 'T08:30:05Z'));
      });
      t.rec.state = 'none';
    });

    // An earlier withdrawal from the wallet to the landlord's bank account.
    db.run('INSERT INTO withdrawals (id, org_id, amount, status, bank, arrives, idem, by_name, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      'wd_' + uid(), orgId, 197960, 'sent', 'Patel Homes Ltd ••••4321', addDays(t0, -24), null, 'Sam Patel', ts - 25 * 864e5);
    // Landlord settings: a demo payout account is connected, so tenants can pay in RentWatch.
    db.run('INSERT INTO org_settings (org_id, doc, updated_at) VALUES (?,?,?)', orgId, JSON.stringify({
      profile: { phone: '0113 496 0123' },
      business: { noticeAddress: '14 Park Row, Leeds LS1 5HD (fictional)', companyNumber: '', prsRegistration: '', redressScheme: '', icoNumber: 'ZB123456' },
      payments: { payout: { holder: 'Patel Homes Ltd', last4: '4321', sortEnd: '12', provider: 'demo', connectedAt: ts - 40 * 864e5 }, methods: { bank: true, card: true }, reminders: { enabled: true, days: 3 }, receipts: true },
    }), ts);

    // 4. Setup paused at the Rent step.
    const T4 = repo.create({ ...newTenancyDoc({ orgId, actorName: 'Sam Patel' }), status: 'draft', setupStep: 3, address: '21 Otley Road, Leeds', postcode: 'LS6 2AA', authority: 'Leeds City Council', licensing: 'selective',
      scope: { eng: true, type: true, single: true, monthly: true, auth: true },
      tenant: { name: 'Priya Nair', email: 'priya.n@example.com', phone: '', channel: 'email', format: 'standard', safe: '' }, start: addDays(t0, 10),
      inventories: [{ id: uid(), type: 'checkin', status: 'booked', date: addDays(t0, 10), time: '10:00', conductor: 'clerk', order: order('checkin', 'INV-OTLEY21', ts - 2 * 864e5), clerk: { name: 'Dana Okafor', company: 'Aire Inventories (fictional)', contact: '0113 496 0000' }, tenantInvited: true, notes: 'Keys with neighbour at no. 23.', booked: ts - 2 * 864e5, by: 'Sam Patel', attendance: null, history: [] }] });
    audit(T4, 'Setup started. Resume to finish rent and evidence details.');

    // Marketplace: three adverts from Patel Homes and three from a second fictional landlord.
    const otherOrg = uid();
    db.run('INSERT INTO orgs (id, name, owner_id, created_at, is_test) VALUES (?,?,?,?,1)', otherOrg, 'Aire Valley Homes (fictional)', null, ts);
    const L = (org, status, doc, ago) => {
      const id = uid(), at = ts - ago * 864e5;
      const full = { bathrooms: 1, holding: 0, councilTax: 'B', bills: false, furnished: 'unfurnished', features: [], tenancyId: null, ...doc };
      db.run('INSERT INTO listings (id, org_id, status, doc, created_at, updated_at, published_at) VALUES (?,?,?,?,?,?,?)', id, org, status, JSON.stringify(full), at, at, status === 'draft' ? null : at);
      return id;
    };
    const desc = s => s + ' Families, pets on request and people receiving benefits are welcome to apply.';
    // Viewing times: blocks the landlord opened, split into slots that renters book.
    const avail = (...bs) => ({ availability: bs.map(([d, from, to, slot]) => ({ id: uid(), date: addDays(t0, d), from, to, slot })) });
    const hp = L(orgId, 'live', { title: 'Two-bedroom terrace near Woodhouse Moor', type: 'house', area: 'Hyde Park, Leeds', district: 'LS6', bedrooms: 2, rent: 105000, deposit: 121100, holding: 24200,
      ...avail([-3, '17:00', '18:00', 30], [2, '17:00', '19:00', 30], [5, '10:00', '12:00', 30]),
      available: addDays(t0, 21), epc: 'C', councilTax: 'B', features: ['Bus routes to the city centre'], amenities: { parking: 'permit', wifi: 'available', outdoor: 'yard', laundry: 'washer', heating: 'gas', extras: ['bikes'] },
      description: desc('A bright through-terrace with a south-facing yard, a modern kitchen and two double bedrooms. Five minutes\' walk from Woodhouse Moor and the shops on Hyde Park Corner.') }, 6);
    L(orgId, 'draft', { title: 'Studio flat in the city centre', type: 'studio', area: 'City Centre, Leeds', district: 'LS1', bedrooms: 0, rent: 72500, deposit: 83600, available: addDays(t0, 40), epc: '', furnished: 'furnished',
      amenities: { parking: 'none', wifi: 'included', outdoor: 'none', laundry: 'washerdryer', heating: 'electric', extras: ['lift'] }, description: 'A compact furnished studio close to the station.' }, 1);
    const canal = L(orgId, 'let', { title: 'One-bedroom flat by the canal', type: 'flat', area: 'Kirkstall, Leeds', district: 'LS5', bedrooms: 1, rent: 79500, deposit: 91700, available: addDays(t0, -30), epc: 'C', amenities: { parking: 'offstreet', wifi: 'available', outdoor: 'none', laundry: 'washer', heating: 'gas', extras: [] },
      description: desc('A first-floor flat overlooking the Leeds and Liverpool Canal, with allocated parking and a separate kitchen.') }, 45);
    const balcony = L(otherOrg, 'live', { ...avail([3, '10:00', '12:00', 30], [10, '17:00', '19:00', 30]), title: 'One-bedroom flat with a balcony', type: 'flat', area: 'Kirkstall, Leeds', district: 'LS5', bedrooms: 1, rent: 82500, deposit: 95100, available: addDays(t0, 14), epc: 'B', furnished: 'furnished',
      councilTax: 'A', features: [], amenities: { parking: 'onstreet', wifi: 'available', outdoor: 'balcony', laundry: 'washer', heating: 'electric', extras: ['lift', 'bikes', 'stepfree'] }, description: desc('A modern furnished flat in a small block with a lift, a west-facing balcony and secure bike storage.') }, 3);
    // Photos for two adverts, so the gallery can be tried in the demo.
    const addPhotos = (lid, list) => list.forEach((data, pos) => db.run('INSERT INTO listing_photos (id, listing_id, pos, data, created_at) VALUES (?,?,?,?,?)', uid(), lid, pos, data, ts));
    addPhotos(balcony, DEMO_PHOTOS);
    addPhotos(canal, [DEMO_PHOTOS[2], DEMO_PHOTOS[0], DEMO_PHOTOS[1]]);
    L(otherOrg, 'live', { title: 'Room in a friendly shared house', type: 'room', area: 'Burley, Leeds', district: 'LS4', bedrooms: 1, rent: 52000, deposit: 60000, available: addDays(t0, 7), epc: 'D', furnished: 'furnished',
      bills: true, councilTax: 'B', features: ['Shared kitchen'], amenities: { parking: 'onstreet', wifi: 'included', outdoor: 'shared', laundry: 'shared', heating: 'gas', extras: [] }, description: desc('A large double room in a four-person shared house. Bills and Wi-Fi are included in the rent.') }, 9);
    L(otherOrg, 'live', { title: 'Four-bedroom family home with a garden', type: 'house', area: 'Roundhay, Leeds', district: 'LS8', bedrooms: 4, bathrooms: 2, rent: 175000, deposit: 201900, holding: 40300,
      available: addDays(t0, 35), epc: 'C', councilTax: 'E', features: ['Near Roundhay Park'], amenities: { parking: 'driveway', wifi: 'available', outdoor: 'garden', laundry: 'washer', heating: 'gas', extras: ['dishwasher'] }, description: desc('A semi-detached family home with a long rear garden, a driveway for two cars and two bathrooms, ten minutes from Roundhay Park.') }, 12);
    // A third fictional landlord with homes in other towns, so the website's location and radius search has range.
    const fen = uid();
    db.run('INSERT INTO orgs (id, name, owner_id, created_at, is_test) VALUES (?,?,?,?,1)', fen, 'Fenland & Ouse Lettings (fictional)', null, ts);
    const more = [
      [{ ...avail([3, '10:00', '12:00', 30], [10, '17:00', '19:00', 30]), title: 'Two-bedroom flat near the cathedral', type: 'flat', area: 'City Centre, Peterborough', district: 'PE1', bedrooms: 2, rent: 82500, deposit: 95100, available: addDays(t0, 10), epc: 'C', councilTax: 'B',
        amenities: { parking: 'offstreet', wifi: 'available', outdoor: 'none', laundry: 'washer', heating: 'gas', extras: ['lift'] }, description: desc('A second-floor flat with a lift and an allocated parking space, a short walk from the station and Cathedral Square.') }, 2],
      [{ title: 'Three-bedroom semi with a garden', type: 'house', area: 'Werrington, Peterborough', district: 'PE4', bedrooms: 3, rent: 115000, deposit: 132600, available: addDays(t0, 28), epc: 'C', councilTax: 'C',
        amenities: { parking: 'driveway', wifi: 'available', outdoor: 'garden', laundry: 'washer', heating: 'gas', extras: [] }, description: desc('A semi-detached house with a driveway, an enclosed rear garden and a downstairs WC, close to Werrington schools.') }, 5],
      [{ ...avail([3, '10:00', '12:00', 30], [10, '17:00', '19:00', 30]), title: 'Room in a shared house, bills included', type: 'room', area: 'Millfield, Peterborough', district: 'PE1', bedrooms: 1, rent: 50000, deposit: 57600, available: addDays(t0, 4), epc: 'D', furnished: 'furnished', bills: true, councilTax: 'B',
        amenities: { parking: 'onstreet', wifi: 'included', outdoor: 'shared', laundry: 'shared', heating: 'gas', extras: [] }, description: desc('A furnished double room in a three-person house. Bills and Wi-Fi are included.') }, 8],
      [{ title: 'Two-bedroom bungalow, step-free', type: 'bungalow', area: 'Orton, Peterborough', district: 'PE2', bedrooms: 2, rent: 95000, deposit: 109600, available: addDays(t0, 45), epc: 'C', councilTax: 'B',
        amenities: { parking: 'driveway', wifi: 'available', outdoor: 'garden', laundry: 'washer', heating: 'gas', extras: ['stepfree'] }, description: desc('A step-free bungalow with a level garden and a wet room.') }, 11],
      [{ ...avail([3, '10:00', '12:00', 30], [10, '17:00', '19:00', 30]), title: 'Three-bedroom terrace in Headingley', type: 'house', area: 'Headingley, Leeds', district: 'LS6', bedrooms: 3, rent: 135000, deposit: 155700, available: addDays(t0, 60), epc: 'D', councilTax: 'C',
        amenities: { parking: 'permit', wifi: 'available', outdoor: 'yard', laundry: 'washer', heating: 'gas', extras: ['dishwasher'] }, description: desc('A through-terrace with three bedrooms, a cellar for storage and a rear yard, near the shops on Otley Road.') }, 4],
      [{ title: 'Two-bedroom flat in Chapel Allerton', type: 'flat', area: 'Chapel Allerton, Leeds', district: 'LS7', bedrooms: 2, rent: 99500, deposit: 114800, available: addDays(t0, 18), epc: 'B', furnished: 'part', councilTax: 'B',
        amenities: { parking: 'offstreet', wifi: 'available', outdoor: 'balcony', laundry: 'washerdryer', heating: 'electric', extras: ['bikes'] }, description: desc('A part-furnished flat with a balcony and a parking space, a few minutes from the cafés of Chapel Allerton.') }, 7],
      [{ title: 'One-bedroom flat by the river', type: 'flat', area: 'Fishergate, York', district: 'YO10', bedrooms: 1, rent: 92500, deposit: 106700, available: addDays(t0, 25), epc: 'C', councilTax: 'B',
        amenities: { parking: 'none', wifi: 'available', outdoor: 'none', laundry: 'washer', heating: 'gas', extras: ['bikes'] }, description: desc('A ground-floor flat near the River Ouse, a fifteen-minute walk from the city centre.') }, 10],
      [{ title: 'Studio in Fallowfield', type: 'studio', area: 'Fallowfield, Manchester', district: 'M14', bedrooms: 0, rent: 69500, deposit: 80100, available: addDays(t0, 12), epc: 'C', furnished: 'furnished', bills: true, councilTax: 'A',
        amenities: { parking: 'none', wifi: 'included', outdoor: 'none', laundry: 'shared', heating: 'electric', extras: [] }, description: desc('A furnished studio with its own kitchenette and shower room. Bills and Wi-Fi are included.') }, 14],
    ];
    for (const [doc, ago] of more) L(fen, 'live', doc, ago);
    const enq = (listing, kind, name, email, message, preferred, status, reply, ago) => db.run(`INSERT INTO enquiries (id, listing_id, org_id, user_id, kind, name, email, phone, message, preferred, status, reply, replied_at, created_at)
      VALUES (?,?,?,NULL,?,?,?,'',?,?,?,?,?,?)`, uid(), listing, orgId, kind, name, email, message, preferred, status, reply, reply ? ts - (ago - 1) * 864e5 : null, ts - ago * 864e5);
    enq(hp, 'viewing', 'Priya Shah', 'priya.shah@example.com', 'Hello, I work at the hospital and would love to see the house. Is the yard private?', 'Weekday evenings after 6pm', 'new', null, 1);
    // Viewings booked for the Hyde Park terrace: two last week (one came, one didn't) and two coming up.
    const view = (d, time, mins, name, mail, phone, note, source, status) => db.run(`INSERT INTO viewing_bookings (id, listing_id, org_id, start_at, mins, name, email, phone, note, user_id, source, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,NULL,?,?,?,?)`,
      uid(), hp, orgId, `${addDays(t0, d)}T${time}`, mins, name, mail, phone, note, source, status, ts - 5 * 864e5, ts - 2 * 864e5);
    view(-3, '17:00', 30, 'Sophie Turner', 'sophie.t@example.com', '07700 900321', 'Working nearby, can come straight from work.', 'website', 'attended');
    view(-3, '17:30', 30, 'Daniel Ojo', 'd.ojo@example.com', '', '', 'website', 'no_show');
    view(2, '17:30', 30, 'Priya Shah', 'priya.shah@example.com', '07700 900654', 'Is there space for a bike inside?', 'website', 'booked');
    view(5, '10:00', 30, 'Marcus Lee', 'marcus.lee@example.com', '07700 900987', 'Looking for a February move.', 'app', 'booked');
    // On Premium, RentWatch covers the processing fee on the demo landlord's pay-by-bank and Direct Debit payments;
    // card payments carry the card fee (A-0003).
    db.run(`UPDATE payments SET fee_covered = 1 WHERE org_id = ? AND method IN ('bacs','bank')`, orgId);
    enq(hp, 'enquiry', 'Tom Bennett', 'tom.b@example.com', 'Is there space for a bike inside, and is the second bedroom a double?', '', 'replied', 'Hi Tom, yes to both: the hallway takes a bike and both bedrooms are doubles.', 3);
  });
}
