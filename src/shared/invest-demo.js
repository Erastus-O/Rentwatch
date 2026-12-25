// Fictional fractional-investment catalogue and sample portfolio for illustration mode.
// Every name, place and figure here is invented. Nothing is offered, reserved or paid: the live investment switches
// stay off until the Founder approves, with an FCA-authorised firm in place (see src/server/investments.js).
// Amounts are in pence. Used by the website (For investors), the investor area (/invest) and the server.

export const ILLUSTRATION = 'Illustration only. No investment is available.';

// access: 'public' (anyone can read the summary) or 'private' (summary only; details for eligible investors once live).
export const OPPORTUNITIES = [
  { id: 'op-harbour', name: 'Harbour Lane Apartments', place: 'Bristol (fictional)', type: 'Build-to-Rent', access: 'public', homes: 24, raise: 120000000, raisedBp: 6400, minimum: 50000, unitPrice: 10000, termYears: 7, targetYieldBp: [450, 550], status: 'open', closes: '2027-03-31', stage: 'Under construction', summary: 'Twenty-four one and two-bedroom flats near a fictional harbour, let at market rents once complete.', risks: ['Construction delay or cost overrun', 'Lower rents or occupancy than assumed', 'Money is tied up for about seven years'] },
  { id: 'op-mill', name: 'Old Mill Terrace', place: 'Leeds (fictional)', type: 'Refurbished terrace', access: 'public', homes: 9, raise: 42000000, raisedBp: 9100, minimum: 25000, unitPrice: 5000, termYears: 5, targetYieldBp: [500, 600], status: 'closing', closes: '2027-01-31', stage: 'Let and stabilised', summary: 'Nine refurbished family homes in a converted mill terrace, already let.', risks: ['Repairs to an older building', 'Tenant turnover and voids', 'Early exit may not be possible'] },
  { id: 'op-orchard', name: 'Orchard Rise', place: 'Norwich (fictional)', type: 'Build-to-Rent', access: 'private', homes: 40, raise: 250000000, raisedBp: 3200, minimum: 500000, unitPrice: 100000, termYears: 10, targetYieldBp: [400, 500], status: 'open', closes: '2027-06-30', stage: 'Planning granted', summary: 'A forty-home rental scheme at planning stage, for eligible investors only.', risks: ['Planning conditions not yet discharged', 'Higher build-cost uncertainty at an early stage', 'Ten-year term with limited liquidity'] },
  { id: 'op-quay', name: 'Quayside Studios', place: 'Liverpool (fictional)', type: 'Studios', access: 'private', homes: 18, raise: 68000000, raisedBp: 10000, minimum: 250000, unitPrice: 50000, termYears: 6, targetYieldBp: [550, 650], status: 'funded', closes: '2026-11-30', stage: 'Let and stabilised', summary: 'Eighteen studios for single professionals. Fully funded.', risks: ['Concentrated in one building', 'Demand for studios can change', 'Early exit may not be possible'] },
  { id: 'op-green', name: 'Greenway Cottages', place: 'Exeter (fictional)', type: 'Houses', access: 'public', homes: 6, raise: 30000000, raisedBp: 1800, minimum: 10000, unitPrice: 1000, termYears: 5, targetYieldBp: [450, 520], status: 'open', closes: '2027-05-15', stage: 'Purchase agreed', summary: 'Six two-bedroom cottages to be bought and let to families.', risks: ['Purchase may not complete', 'A small number of homes means each void matters', 'Returns are not guaranteed'] },
];

export const opportunity = id => OPPORTUNITIES.find(o => o.id === id) || null;

// A sample portfolio, the same for every investor account in illustration mode. Monthly valuations from purchase
// to December 2026, with distributions shown as declared and paid records.
const MONTHS = n => Array.from({ length: n }, (_, i) => { const d = new Date(Date.UTC(2026, 11 - (n - 1 - i), 1)); return d.toISOString().slice(0, 7); });
function series(invested, months, monthlyBp, wobbleBp) {
  return MONTHS(months).map((month, i) => ({ month, value: Math.round(invested * (1 + (monthlyBp * i) / 10000 + (Math.sin(i * 1.3) * wobbleBp) / 10000)) }));
}
const HOLDINGS = [
  { opportunityId: 'op-mill', units: 50, invested: 250000, since: '2025-07', months: 18, growthBp: 30, wobbleBp: 80, yieldBp: 560 },
  { opportunityId: 'op-quay', units: 6, invested: 300000, since: '2025-12', months: 13, growthBp: 22, wobbleBp: 60, yieldBp: 610 },
  { opportunityId: 'op-harbour', units: 15, invested: 150000, since: '2026-06', months: 7, growthBp: -8, wobbleBp: 120, yieldBp: 0 },
];

export function samplePortfolio() {
  const holdings = HOLDINGS.map(h => {
    const op = opportunity(h.opportunityId);
    const history = series(h.invested, h.months, h.growthBp, h.wobbleBp);
    const value = history[history.length - 1].value;
    // Quarterly distributions for let schemes; none while a scheme is being built.
    const distributions = h.yieldBp ? history.filter((_, i) => i > 0 && i % 3 === 0).map(x => ({ month: x.month, amount: Math.round((h.invested * h.yieldBp) / 10000 / 4), status: 'paid' })) : [];
    const paid = distributions.reduce((a, d) => a + d.amount, 0);
    const gain = value - h.invested;
    return { ...h, name: op.name, place: op.place, stage: op.stage, value, history, distributions, paid, gain, totalReturnBp: Math.round(((gain + paid) / h.invested) * 10000) };
  });
  const invested = holdings.reduce((a, h) => a + h.invested, 0), value = holdings.reduce((a, h) => a + h.value, 0), paid = holdings.reduce((a, h) => a + h.paid, 0);
  const months = MONTHS(18).map(month => ({ month, value: holdings.reduce((a, h) => a + (h.history.find(x => x.month === month)?.value || 0), 0) }));
  return { label: ILLUSTRATION, asOf: '2026-12-01', invested, value, paid, gain: value - invested, totalReturnBp: Math.round(((value - invested + paid) / invested) * 10000), holdings, history: months };
}

export const pct = bp => (bp / 100).toLocaleString('en-GB', { maximumFractionDigits: 1 }) + '%';
