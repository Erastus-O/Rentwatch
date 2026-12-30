// Landlord dashboard (Founder, 29 Dec 2026): everything on the first page after sign-in, in one owner-only call
// (GET /api/dashboard). Built from records the landlord already has: rent accounts, evidence, bookings, repairs,
// enquiries, the wallet and the activity log. Tenant details stay as elsewhere in the app: names, never contact details.
import { T0, londonStamp, portfolioAnalytics } from '../shared/domain.js';
import { incomeVsArrears, documentsDue, attentionItems, occupancy } from '../shared/dashboard.js';
import { availabilityText, hasAvailability } from '../shared/availability.js';
import { notFound } from './repo.js';

export function makeDashboard({ db, repo, wallet, settings, tenancyDelete, inventoryDue = () => false }) {
  // Right to Rent follow-up dates, where tenant verification runs (its table exists only then). The latest check for
  // each person counts.
  function rtrFollowUps(orgId) {
    try {
      const rows = db.all(`SELECT r.id, r.tenancy_id, r.person, r.follow_up, r.at FROM tv_rtr r JOIN tenancies t ON t.id = r.tenancy_id WHERE t.org_id = ? ORDER BY r.at`, orgId);
      const latest = new Map();
      for (const r of rows) latest.set(r.tenancy_id + '|' + r.person, r);
      return [...latest.values()].filter(r => r.follow_up).map(r => ({ id: r.id, tid: r.tenancy_id, due: r.follow_up }));
    } catch { return []; }
  }

  function get(user) {
    if (user.role !== 'owner') throw notFound();
    const orgId = user.org_id, today = T0();
    repo.syncAll(orgId);
    const tenancies = db.all('SELECT id FROM tenancies WHERE org_id = ? ORDER BY created_at', orgId).map(r => repo.load(r.id)).filter(Boolean)
      .map(t => (t.status === 'active' ? Object.assign(t, { inventoryDue: inventoryDue(t) }) : t));

    const A = portfolioAnalytics(tenancies, today), T = A.totals;
    const w = wallet.get(user);
    const money = w.payout ? { on: true, available: w.available, pending: w.pending, interval: w.schedule?.interval || 'daily', nextArrival: w.nextArrival } : { on: false };

    const viewings = db.all(`SELECT b.id, b.listing_id, b.start_at, b.mins, b.name, b.source, b.status, l.doc FROM viewing_bookings b JOIN listings l ON l.id = b.listing_id
      WHERE b.org_id = ? AND b.status = 'booked' AND b.start_at > ? ORDER BY b.start_at LIMIT 8`, orgId, londonStamp())
      .map(r => { const d = JSON.parse(r.doc); return { id: r.id, listingId: r.listing_id, title: d.title || 'Advert', area: d.area || '', start: r.start_at, mins: r.mins, name: r.name, source: r.source, status: r.status }; });
    const viewingsBooked = db.get(`SELECT COUNT(*) AS n FROM viewing_bookings WHERE org_id = ? AND status = 'booked' AND start_at > ?`, orgId, londonStamp())?.n || 0;
    const enquiries = db.all(`SELECT e.id, e.listing_id, e.kind, e.name, e.created_at, l.doc FROM enquiries e JOIN listings l ON l.id = e.listing_id WHERE e.org_id = ? AND e.status = 'new' ORDER BY e.created_at DESC LIMIT 20`, orgId)
      .map(r => ({ id: r.id, listingId: r.listing_id, kind: r.kind, name: r.name, t: r.created_at, title: JSON.parse(r.doc).title || 'your advert' }));
    const av = settings.availabilityOf(orgId);

    return {
      today,
      kpis: {
        month: A.monthLabel, receivedThisMonth: T.receivedThisMonth, dueThisMonth: T.dueThisMonth,
        owed: T.owed, owing: T.owing, active: T.active, credit: T.credit,
        occupancy: occupancy(tenancies), money,
      },
      chart: incomeVsArrears(tenancies, today, 12),
      viewings, viewingsBooked,
      availability: { set: hasAvailability(av), text: availabilityText(av) },
      documents: documentsDue(tenancies, today, { rtr: rtrFollowUps(orgId) }),
      attention: attentionItems(tenancies, { enquiries, today, paymentsOn: settings.payConfig(orgId).enabled, availabilitySet: hasAvailability(av) }),
      activity: tenancyDelete.activity(user, { offset: 0, limit: 5 }).entries,
    };
  }
  return { get };
}
