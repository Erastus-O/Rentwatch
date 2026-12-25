// Renders an approved proposal pack as a self-contained, printable HTML file, watermarked with the recipient,
// organisation, snapshot revision and digest (F16). Previously saved copies cannot be recalled, so the watermark
// is on every page.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const gbp = p => '£' + (Number(p || 0) / 100).toLocaleString('en-GB', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
const rows = (cols, list) => `<table><thead><tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${list.map(r => `<tr>${r.map(v => `<td>${esc(v)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length}">None recorded.</td></tr>`}</tbody></table>`;

export function renderPack(pack, { exportedAt = new Date() } = {}) {
  const p = pack.payload, mark = `${pack.recipient} · ${pack.org} · revision ${pack.rev} · ${pack.digest.slice(0, 12)} · ${exportedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  const sc = Object.values(p.results || {});
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>${esc(p.project.name)} · proposal pack r${pack.rev}</title>
<style>
body{font-family:Arial,Helvetica,sans-serif;color:#1d1d1f;margin:32px;line-height:1.45;font-size:14px}
h1{font-size:24px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 8px;border-bottom:1px solid #ddd;padding-bottom:4px}
table{border-collapse:collapse;width:100%;margin:6px 0}th,td{text-align:left;border-bottom:1px solid #eee;padding:6px 8px;vertical-align:top}th{font-size:12px;color:#555;text-transform:uppercase}
.mark{position:fixed;top:40%;left:-10%;width:120%;text-align:center;transform:rotate(-24deg);font-size:28px;color:rgba(176,18,91,.12);pointer-events:none;white-space:nowrap}
.band{border:1px solid #f0c2d8;background:#fff6fa;padding:10px 12px;border-radius:8px;font-size:13px;margin:12px 0}
.foot{position:fixed;bottom:8px;left:32px;right:32px;font-size:10px;color:#777}
.draft{color:#b42318;font-weight:bold}
@media print{.mark{position:fixed}}
</style></head><body>
<div class="mark" aria-hidden="true">${esc(mark)}</div>
<h1>${esc(p.project.name)}</h1>
<p>Proposal pack · project revision ${pack.rev} · prepared ${esc(p.generatedAt.slice(0, 10))}${pack.draft ? ' · <span class="draft">DRAFT: open items remain</span>' : ''}</p>
<p class="band">Prepared for <b>${esc(pack.recipient)}</b> (${esc(pack.org)}). ${esc(p.disclaimer)} Confidential: do not share beyond the named recipient.</p>
${pack.draft ? `<h2>Open items</h2><ul>${p.openItems.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
<h2>Scheme</h2>${rows(['Field', 'Value'], [['Site', p.scope.site], ['Postcode', p.scope.postcode], ['Legal entity', p.scope.legalEntity], ['Tenure', p.scope.tenure], ['Phase', p.scope.phase], ['Start', p.dates.start], ['Completion', p.dates.completion]])}
<h2>Planning</h2>${rows(['Field', 'Value'], [['Authority', p.planning.authority], ['Decision reference', p.planning.reference], ['Decision date', p.planning.decisionDate], ['Status', p.planning.status], ['Unresolved conditions', p.planning.conditions]])}
<h2>Team</h2>${rows(['Role', 'Name'], [['Delivery lead', p.team.deliveryLead], ['Architect', p.team.architect], ['Contractor', p.team.contractor], ['Others', p.team.otherMembers]])}
<h2>Units</h2>${rows(['Unit', 'Type', 'Bedrooms', 'Rent assumption (monthly)'], (p.units || []).map(u => [u.key, u.type, u.beds, gbp(u.rent)]))}
<h2>Costs</h2>${rows(['Category', 'Item', 'Net', 'Non-recoverable tax', 'Contingency applies', 'Basis'], p.costs.map(c => [c.category, c.label, gbp(c.net), gbp(c.tax), c.eligible ? 'Yes' : 'No', c.status]))}
<p>Contingency: ${(p.contingencyBp / 100).toFixed(1)}% of eligible lines.</p>
<h2>Funding sources</h2>${rows(['Type', 'Source', 'Amount', 'Status', 'Evidence', 'Expires'], p.sources.map(s => [s.type, s.label, gbp(s.amount), s.status, s.evidenceFile ? 'Attached' : 'None', s.expiresOn || '—']))}
<h2>Results by scenario</h2>${sc.map(r => `<h3>${esc(r.label)}</h3>${rows(['Measure', 'Value'], [['Total cost', gbp(r.total)], ['Committed capital', gbp(r.committed)], ['Unfunded requirement', gbp(r.gap)], ['Surplus', gbp(r.surplus)], ['Peak cash need', r.cash?.peakNeed ? `${gbp(r.cash.peakNeed)} (month ${r.cash.peakPeriod})` : 'None'], ['Stabilised net operating income (a year)', r.operations ? gbp(r.operations.noi) : '—']])}<ul>${r.explain.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`).join('')}
${p.warnings.length ? `<h2>Warnings</h2><ul>${p.warnings.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
<h2>Programme</h2>${rows(['Milestone', 'Owner', 'Start', 'End', 'Status'], p.milestones.map(m => [m.name, m.owner, m.start, m.end, m.status]))}
<h2>Risks</h2>${rows(['Risk', 'Owner', 'Status'], (p.risks || []).map(r => [r.text, r.owner, r.status]))}
<h2>Evidence index</h2>${rows(['Document', 'Name', 'Version', 'Expires', 'Digest'], p.evidenceIndex.map(f => [f.kind, f.name, f.version, f.expiresOn || '—', f.digest]))}
<div class="foot">${esc(mark)}</div>
</body></html>`;
}
