// Reminders for the landlord's insurance: the notice deadline after a missed rent, and cover that is
// about to end. Emails go to the landlord only; nothing about insurance is sent to the tenant.
import { insuranceView, notifyDue, fD, gbp } from '../shared/domain.js';

const NOTIFY_AT = [14, 7, 3, 1, 0];
const RENEW_AT = [30, 7, 1];
// The reminder band a day count falls in: the smallest threshold not below it, so a missed sweep (the server
// was down on the exact day) still sends one reminder for that band, and only one. Past due is its own band.
const band = (list, n) => (n < 0 ? -1 : list.filter(x => x >= n).sort((a, b) => a - b)[0] ?? null);

export function makeInsurance(db, repo, { outbox } = {}) {
  const ownerEmail = orgId => db.get('SELECT u.email FROM orgs o JOIN users u ON u.id = o.owner_id WHERE o.id = ?', orgId)?.email;
  const send = (t, subject, body, dedupe) => { const to = ownerEmail(t.orgId); if (to && outbox) outbox.enqueue({ orgId: t.orgId, tid: t.id, kind: 'owner-insurance', channel: 'email', recipient: to, subject, body, dedupe }); };

  // Called when a shortfall is first detected: if cover was in force, the landlord hears the deadline at once.
  function onShortfall(t) {
    const v = insuranceView(t), d = notifyDue(v);
    if (d) send(t, `Notify ${v.policy.provider} by ${fD(d.due)}`, `Rent at ${t.address} fell short on ${fD(v.first)}. Your policy needs notice within ${v.policy.notifyDays} days. Record it in RentWatch once done.`, `insnotify:${t.id}:${v.first}:start`);
  }

  function sendReminders() {
    let n = 0;
    for (const { id } of db.all(`SELECT id FROM tenancies WHERE status = 'active'`)) {
      const t = repo.load(id);
      if (!t.insurance) continue;
      const v = insuranceView(t), d = notifyDue(v);
      const nb = d ? band(NOTIFY_AT, d.daysLeft) : null;
      if (nb !== null) {
        send(t, d.daysLeft < 0 ? `Insurer notice overdue: ${t.address}` : `Notify ${v.policy.provider} by ${fD(d.due)}`,
          `${gbp(v.owed)} is outstanding at ${t.address}, first missed on ${fD(v.first)}. ${d.daysLeft < 0 ? 'The notice window has passed: contact the insurer now and record what they say.' : `${d.daysLeft === 0 ? 'Today is' : `${d.daysLeft} day${d.daysLeft === 1 ? '' : 's'} to`} the end of the notice window.`}`,
          `insnotify:${t.id}:${v.first}:${nb}`); n++;
      }
      for (const { p, days } of v.renewals) {
        const rb = band(RENEW_AT, days);
        if (rb === null) continue;
        send(t, `${p.provider} cover ends ${fD(p.end)}`, `Your ${p.provider} cover for ${t.address} ends on ${fD(p.end)} (${days === 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`}). Renew it or record the new policy, or the tenancy will be uninsured.`, `insrenew:${p.id}:${rb}`); n++;
      }
    }
    return n;
  }
  return { onShortfall, sendReminders };
}
