// Development finance calculations for the For Developers workspace and the fictional investor example.
// Calculation contract from "Rent Watch 04 Product Specification" (24 December 2026). All money in integer pence,
// rates in basis points. Project cash flow, forecast operating income and investor distributions stay separate:
// net operating income is never an investor payout.

// Costs: each line { category, pence, eligibleForContingency }. Contingency applies to eligible lines only.
// Sources: each { pence, status: 'committed'|'indicative'|'expired'|'withdrawn', verified }. Only verified committed
// sources reduce the gap; a surplus shows separately.
export function fundingPosition({ costs, contingencyBp = 0, sources }) {
  for (const c of costs) if (!Number.isInteger(c.pence) || c.pence < 0) throw new Error('Costs must be whole pence and not negative.');
  const direct = costs.reduce((s, c) => s + c.pence, 0);
  const eligible = costs.filter(c => c.eligibleForContingency).reduce((s, c) => s + c.pence, 0);
  const contingency = roundHalfUp(eligible * contingencyBp / 10000);
  const total = direct + contingency;
  const committed = sources.filter(s => s.status === 'committed' && s.verified).reduce((s, x) => s + x.pence, 0);
  const excluded = sources.filter(s => !(s.status === 'committed' && s.verified)).reduce((s, x) => s + x.pence, 0);
  return { direct, contingency, total, committed, excluded, gap: Math.max(0, total - committed), surplus: Math.max(0, committed - total) };
}

// Monthly (or period) cash: closing = prior closing + scheduled inflows − scheduled costs. The peak need is the most
// negative closing balance; it is shown alongside the overall gap and never added to it.
export function cashTiming({ opening = 0, costs, inflows, facilityLimit = null }) {
  if (costs.length !== inflows.length) throw new Error('Costs and inflows need the same number of periods.');
  let bal = opening, peak = 0, peakPeriod = null, drawn = 0;
  const periods = costs.map((c, i) => {
    bal = bal + inflows[i] - c;
    drawn += inflows[i];
    if (bal < peak) { peak = bal; peakPeriod = i + 1; }
    return { period: i + 1, cost: c, inflow: inflows[i], closing: bal, overFacility: facilityLimit !== null && drawn > facilityLimit };
  });
  return { periods, peakNeed: -peak, peakPeriod };
}

// Stabilised operating projection: gross potential rent, occupancy, operating costs, net operating income (before
// debt, tax and distributions).
export function stabilised({ homes, monthlyRent, occupancyBp, operatingCosts }) {
  const gross = homes * monthlyRent * 12;
  const expected = roundHalfUp(gross * occupancyBp / 10000);
  return { gross, expected, operatingCosts, noi: expected - operatingCosts };
}

// Fractional allocation (illustration only): a request is all or nothing against what remains.
export function allocate({ trancheUnits, unitPrice, remaining, requested }) {
  if (!Number.isInteger(requested) || requested <= 0) return { ok: false, reason: 'Request a whole number of units.' };
  if (requested > remaining) return { ok: false, reason: `Only ${remaining} units remain. The whole request is declined; refresh and try again.` };
  return { ok: true, units: requested, cost: requested * unitPrice, remainingAfter: remaining - requested, trancheUnits };
}

export const roundHalfUp = x => Math.floor(x + 0.5);

// The fictional scheme used on the public For Investors page and in the developer reference test.
export const EXAMPLE = {
  label: 'Illustration only. No investment is available.',
  scheme: 'Fictional 12-home Build-to-Rent scheme in England',
  costs: [
    { category: 'Land', pence: 300000_00 }, { category: 'Construction works', pence: 900000_00, eligibleForContingency: true },
    { category: 'Professional fees', pence: 100000_00 }, { category: 'Finance costs', pence: 60000_00 }, { category: 'Other costs', pence: 40000_00 },
  ],
  contingencyBp: 1000,
  sources: [
    { name: 'Verified equity', pence: 390000_00, status: 'committed', verified: true },
    { name: 'Development facility', pence: 800000_00, status: 'committed', verified: true },
    { name: 'Indicative interest', pence: 100000_00, status: 'indicative', verified: false },
  ],
  timing: { costs: [500000_00, 600000_00, 390000_00], inflows: [390000_00, 300000_00, 500000_00] },
  operation: { homes: 12, monthlyRent: 1000_00, occupancyBp: 9500, operatingCosts: 36800_00 },
  tranche: { amount: 300000_00, unitPrice: 100_00 },
  risks: [
    'You could lose some or all of the money invested.',
    'Your money could be tied up for years: interests in a single property are hard to sell, and there may be no buyer.',
    'Income is not guaranteed. Rent can fall, homes can stand empty and costs can rise.',
    'Delays in planning, construction or letting can postpone or reduce any return.',
    'Fees reduce what you receive; they are disclosed separately.',
    'Owning units does not mean owning a particular home or a legal share of the building.',
  ],
};

// The example's figures, computed (not typed), so the page and the tests agree.
export function exampleFigures() {
  const base = fundingPosition(EXAMPLE);
  const downside = fundingPosition({ ...EXAMPLE, costs: EXAMPLE.costs.map(c => (c.eligibleForContingency ? { ...c, pence: roundHalfUp(c.pence * 1.1) } : c)) });
  const cash = cashTiming(EXAMPLE.timing);
  const op = stabilised(EXAMPLE.operation);
  const units = EXAMPLE.tranche.amount / EXAMPLE.tranche.unitPrice;
  return { base, downside, cash, op, units };
}
