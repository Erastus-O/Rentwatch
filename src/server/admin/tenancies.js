// Tenancies across every landlord (docs/admin/PLAN.md, section 3.3, `GET tenancies`): one row per tenancy, on the list
// contract. Masked: no tenant email; balances only for roles with the rent-account capability. Filters: status,
// arrears, awaiting payment (charge on activation), test accounts.
import { need, can } from './policy.js';
import { parseList, runList } from './lists.js';
import { tenancyStatus, awaitingBuy } from './data.js';

const norm = s => String(s || '').toLowerCase().replace(/\s+/g, '');
export const TENANCY_LIST = {
  filters: {
    status: { values: ['draft', 'awaiting_payment', 'active', 'referred', 'returned', 'ended'], match: (r, v) => r.status === v },
    arrears: { values: ['yes'], match: r => r.inArrears },
    awaiting: { values: ['yes'], match: r => r.status === 'awaiting_payment' },
    seat_failed: { values: ['yes'], match: r => r.seatPaymentFailed },
    test: { values: ['hidden', 'shown', 'only'], match: (r, v) => (v === 'shown' ? true : v === 'only' ? r.test : !r.test) },
  },
  sorts: { address: r => r.address, landlord: r => r.landlord, started: r => r.createdAt, balance: r => r.__balance, rent: r => r.rent ?? null },
  defaultSort: '-started',
  search: (r, q) => r.address.toLowerCase().includes(q) || r.landlord.toLowerCase().includes(q) || r.__ref === q || norm(r.postcode) === norm(q),
};

export function makeTenancies(db, { ops, data, demo = false }) {
  function rows() {
    const now = data.clock(), bal = data.balances(), bill = data.billingOf();
    const orgs = Object.fromEntries(db.all('SELECT id, name, is_test FROM orgs').map(o => [o.id, o]));
    return data.tenancies().map(x => {
      const buy = bill[x.orgId]?.buys?.[x.id], b = bal[x.id] || 0;
      return {
        id: x.id, orgId: x.orgId, landlord: orgs[x.orgId]?.name || '', test: !!Number(orgs[x.orgId]?.is_test), address: String(x.address).split(',')[0], postcode: x.postcode,
        ref: x.ref, status: tenancyStatus(x.status, buy, now), tenant: x.tenant?.name || null, hasTenant: !!(x.tenant && (x.tenant.name || x.tenant.email)), rent: x.rent, start: x.start,
        balance: b, inArrears: x.status === 'active' && b > 0, seatPaymentFailed: buy?.state === 'failed' && x.status === 'draft', awaitingSince: awaitingBuy(buy, now) ? buy.at || null : null,
        createdAt: x.createdAt, __balance: b, __ref: String(x.ref).toLowerCase(),
      };
    });
  }
  function list(s, query) {
    need(ops, s, 'tenancies.list');
    const ledger = can(s, 'tenants.ledger');
    const p = parseList(TENANCY_LIST, query, { allow: (kind, name) => !(kind === 'sort' && name === 'balance') || ledger, defaults: { test: demo ? 'shown' : 'hidden' } });
    const res = runList(TENANCY_LIST, rows(), p);
    ops.audit(s.id, 'console.list.tenancies', null, `${p.q ? 'search, ' : ''}${Object.entries(p.filters).map(([k, v]) => `${k}=${v}`).join(' ')} sort ${p.sort}: ${res.total} row(s)`);
    return { ...res, items: res.items.map(r => { const o = Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith('__'))); if (!ledger) delete o.balance; return o; }) };
  }
  return { list, rows };
}
