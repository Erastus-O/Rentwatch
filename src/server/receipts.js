// Receipts: every payment a tenant makes gets a numbered receipt, whether paid in RentWatch or by the DWP
// (Universal Credit). It is kept on the tenancy, shown to the tenant, emailed to them, and can be downloaded
// as a PDF by the tenant or the landlord. The receipt records what the payment was put towards.
import { now, gbp, fD, unpaidCharges, monthLabel } from '../shared/domain.js';
import { uid, notFound } from './repo.js';
import { simplePdf } from './pdf.js';

const year = d => String(d).slice(0, 4);
// What a payment of `amount` covers, oldest unpaid rent first: worked out from the account before it's added.
export function towards(before, amount) {
  const out = []; let left = amount;
  for (const c of unpaidCharges(before)) {
    if (left <= 0) break;
    const part = Math.min(left, c.amt); left -= part;
    out.push(`${monthLabel(c.d)} rent${part < c.amt ? ` (part, ${gbp(part)})` : ''}`);
  }
  if (left > 0) out.push(`${gbp(left)} in credit towards future rent`);
  return out.join('; ') || 'Rent account';
}

// Inserts the receipt row. `t` is the tenancy after the payment was added. Returns the receipt.
export function issueReceipt(db, t, { amount, method, paidOn, paymentId = null, entryId = null, toward, landlord, at = now() }) {
  const n = db.get('SELECT COUNT(*) AS n FROM receipts WHERE org_id = ? AND number LIKE ?', t.orgId, `RW-${year(paidOn)}-%`).n + 1;
  // The balance as at the payment date: rent falling due later doesn't belong on this receipt.
  const asAt = t.entries.filter(e => e.d <= paidOn).reduce((a, e) => a + e.p, 0);
  const r = { id: 'rcp_' + uid(), number: `RW-${year(paidOn)}-${String(n).padStart(5, '0')}`, amount, method, paidOn, balanceAfter: asAt, toward, landlord, address: t.address, tenant: t.tenant?.name || '', ref: t.ref, t: at };
  db.run('INSERT INTO receipts (id, number, org_id, tenancy_id, payment_id, entry_id, amount, method, paid_on, balance_after, toward, landlord, address, tenant, ref, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    r.id, r.number, t.orgId, t.id, paymentId, entryId, amount, method, paidOn, r.balanceAfter, toward, landlord, r.address, r.tenant, r.ref, at);
  return r;
}

export function makeReceipts(db) {
  const row = r => ({ id: r.id, number: r.number, amount: r.amount, method: r.method, paidOn: r.paid_on, balanceAfter: r.balance_after, toward: r.toward, landlord: r.landlord, address: r.address, tenant: r.tenant, ref: r.ref, paymentId: r.payment_id, entryId: r.entry_id, t: r.created_at });
  const forTenancy = tid => db.all('SELECT * FROM receipts WHERE tenancy_id = ? ORDER BY created_at DESC', tid).map(row);
  const landlordOf = orgId => db.get('SELECT name FROM orgs WHERE id = ?', orgId)?.name || 'Your landlord';

  // Issues a receipt and tells the tenant: in their notifications, and by email unless they asked for no contact.
  function issue(t, args, { outbox, notice } = {}) {
    const r = issueReceipt(db, t, { ...args, landlord: landlordOf(t.orgId) });
    const body = `Receipt ${r.number}: ${gbp(r.amount)} received on ${fD(r.paidOn)} (${r.method}). Put towards: ${r.toward}. Balance after this payment: ${r.balanceAfter > 0 ? gbp(r.balanceAfter) + ' outstanding' : r.balanceAfter < 0 ? gbp(-r.balanceAfter) + ' in credit' : 'nothing owed'}.`;
    notice?.({ kind: 'receipt', title: `Receipt for your payment of ${gbp(r.amount)}`, body, key: 'receipt:' + r.id });
    if (t.tenant?.email && !/no contact/i.test(t.tenant?.safe || '')) outbox?.enqueue({ orgId: t.orgId, tid: t.id, kind: 'receipt', channel: 'email', recipient: t.tenant.email, subject: `Receipt ${r.number} from ${r.landlord}`, body: body + ' You can download the receipt in RentWatch.', dedupe: 'receipt:' + r.id });
    return r;
  }

  // The receipt as a PDF: for the tenant who paid, or the landlord.
  function pdf(user, id) {
    const r = db.get('SELECT * FROM receipts WHERE id = ?', id);
    if (!r) throw notFound();
    const mine = user.role === 'owner' ? r.org_id === user.org_id : user.tenancy_id === r.tenancy_id;
    if (!mine) throw notFound();
    const x = row(r);
    const lines = [
      `RENT RECEIPT  ${x.number}`, '',
      `Received from: ${x.tenant}`, `Received by: ${x.landlord}`, `Property: ${x.address}`, `Tenancy reference: ${x.ref}`, '',
      `Amount: ${gbp(x.amount)}`, `Date paid: ${fD(x.paidOn)}`, `Paid by: ${x.method}`, `Put towards: ${x.toward}`,
      `Balance after this payment: ${x.balanceAfter > 0 ? gbp(x.balanceAfter) + ' outstanding' : x.balanceAfter < 0 ? gbp(-x.balanceAfter) + ' in credit' : 'nothing owed'}`, '',
      `Issued by RentWatch on behalf of the landlord, ${fD(new Date(x.t).toISOString().slice(0, 10))}.`,
      'Keep this receipt as proof of payment. No fee was charged to you for paying.',
    ];
    return { name: `Receipt ${x.number}.pdf`, mime: 'application/pdf', data: simplePdf(lines).toString('base64') };
  }

  return { forTenancy, issue, pdf };
}
