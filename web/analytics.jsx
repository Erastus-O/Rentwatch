// Landlord analytics: six questions about rent, answered from the rent accounts. A switcher shows one at a time.
import { ChartBar } from '@nokgridcore/ui/chart-bar';
import { ChartFrame } from '@nokgridcore/ui/chart-frame';
import { Chip } from '@nokgridcore/ui/chip';
import { portfolioAnalytics, gbp, fD, T0, insuranceView, notifyDue, dueText, CLAIM_STATUS } from '../src/shared/domain.js';
import { useApp } from './App.jsx';
import { useState } from 'react';
import { Btn, Tag, Gate, Figs, Panel, Note, DataTable, Details } from './ui.jsx';

const pounds = v => '£' + Math.round(v).toLocaleString('en-GB');
// The six questions, in the order the switcher shows them: [key, chip label, full question].
const QUESTIONS = [
  ['owed', 'How much am I owed?', 'How much am I owed?'],
  ['unpaid', "Who hasn't paid me?", "Who hasn't paid me?"],
  ['recovery', 'What is being done to recover it?', 'What is being done to recover it?'],
  ['legal', 'Am I legally prepared?', 'Am I legally prepared if recovery fails?'],
  ['risk', 'Who is at high risk?', 'Who is at high risk, and who is closest to possession?'],
  ['paid', 'Who has paid me?', 'Who has paid me?'],
];
const RISK = { high: ['High', 't-red'], medium: ['Medium', 't-warn'], low: ['Low', 't-info'] };
const STATUS = { paid: ['Paid in full', 't-ok'], part: ['Part paid', 't-warn'], unpaid: ['Not paid', 't-red'] };

function planText(p) {
  if (!p) return 'No plan';
  if (p.status === 'proposed') return p.by === 'tenant' ? 'Tenant proposed: your reply needed' : 'You proposed: waiting for tenant';
  if (p.status === 'accepted') return `Agreed: ${gbp(p.repaid)} of ${gbp(p.baseline)} repaid${p.behind ? ', behind' : ', on track'}`;
  return p.status;
}

export function Analytics() {
  const { S, go, ui, setUI } = useApp();
  const q = QUESTIONS.some(x => x[0] === ui.anq) ? ui.anq : 'owed';
  const A = portfolioAnalytics(S.tenancies);
  const T = A.totals;
  const home = (r, tab) => (
    <button type="button" className="an-link" onClick={() => go('tenancy', { tid: r.id, tab: tab || 'account', preview: false, step: null })} aria-label={`Open ${r.address}`}>{short(r.address)}</button>
  );
  // Insurance: split what is owed into arrears with cover in force and arrears without.
  const ins = S.tenancies.filter(t => t.status === 'active').map(t => ({ t, v: insuranceView(t) })).filter(x => x.v.first);
  const covered = ins.filter(x => x.v.policy && x.v.state !== 'declined');
  const insOwed = covered.reduce((a, x) => a + x.v.owed, 0), insPaid = covered.reduce((a, x) => a + x.v.received, 0);
  const pct = T.dueThisMonth ? Math.round(T.receivedThisMonth / T.dueThisMonth * 100) : null;

  if (!T.active) {
    return (
      <>
        <div className="top"><div><h1>Analytics</h1><Note>Answers about your rent once you have an active tenancy.</Note></div></div>
        <Panel title="No active tenancies yet"><p>Finish setting up a tenancy and its rent account will feed these figures.</p></Panel>
      </>
    );
  }

  return (
    <>
      <div className="top">
        <div>
          <h1>Analytics</h1>
          <Note>From your rent accounts on {fD(T0())}. Rent paid in RentWatch counts straight away; other payments count once you record them from your bank statement.</Note>
        </div>
      </div>
      {T.stale > 0 && <Gate tone="wait" title={`${T.stale} tenanc${T.stale > 1 ? 'ies have' : 'y has'} not been reconciled in the last 24 hours`}>Recent payments may be missing, so some tenants could show as owing when they have paid.</Gate>}

      <Figs items={[
        [pct === null ? gbp(T.receivedThisMonth) : `${pct}%`, `Collected in ${A.monthLabel}: ${gbp(T.receivedThisMonth)} of ${gbp(T.dueThisMonth)} due`],
        [gbp(T.owed), 'Owed to you across all homes', T.owed > 0],
        [`${T.owing} of ${T.active}`, 'Tenancies in arrears', T.owing > 0],
        [T.high, 'High-risk tenancies', T.high > 0],
        [`${T.paperReady} of ${T.active}`, 'Paperwork ready if it goes to court'],
      ]} />

      <Panel>
        <div className="chips an-switch" role="group" aria-label="Choose a question">
          {QUESTIONS.map(([k, l]) => <Chip key={k} label={l} appearance={q === k ? 'selected' : 'outline'} aria-pressed={q === k} onClick={() => setUI({ anq: k })} />)}
        </div>
        <h2 className="an-q">{QUESTIONS.find(x => x[0] === q)[2]}</h2>
        {q === 'owed' && <>
        <p className="an-big"><b>{gbp(T.owed)}</b> owed across {T.owing} tenanc{T.owing === 1 ? 'y' : 'ies'}{T.credit > 0 ? `, with ${gbp(T.credit)} of tenant credit not yet allocated` : ''}.</p>
        <div className="grid2 an-charts">
          <ChartFrame title="Rent received against rent due" subtitle="Last 6 months; the full bar is the rent due" showSubtitle density="compact">
            <ChartBar layout="stacked" categories={A.trend.map(x => x.label)} showLegend showGridLines showYAxis formatValue={pounds} plotSize={180}
              series={[{ label: 'Received', color: 1, values: A.trend.map(x => x.received / 100) }, { label: 'Not received', color: 'neutral', values: A.trend.map(x => Math.max(0, x.due - x.received) / 100) }]} />
          </ChartFrame>
          <ChartFrame title="How long it has been owed" subtitle="Unpaid rent by age, oldest charge paid first" showSubtitle density="compact"
            state={T.owed > 0 ? 'default' : 'empty'} emptyText="Nothing is owed.">
            <ChartBar categories={A.aging.map(x => x.label)} showGridLines showYAxis formatValue={pounds} plotSize={180}
              series={[{ label: 'Owed', color: 1, values: A.aging.map(x => x.amount / 100) }]} />
          </ChartFrame>
        </div>
        <DataTable label="Amount owed by tenancy" empty="Nothing is owed."
          cols={[{ label: 'Home', grow: 2 }, { label: 'Tenant', grow: 1.5 }, { label: 'Owed', num: true }, { label: 'Months of rent', num: true }, { label: 'Monthly rent', num: true }]}
          rows={A.unpaid.map(r => ({ key: r.id, cells: [home(r), r.tenant, gbp(r.balance), r.monthsOwed.toFixed(1), gbp(r.rent)] }))} />
        <Note>Amounts and ages are in the table above, so the charts are never the only place a figure appears.</Note>
        {ins.length > 0 && <>
          <h3>Insurance</h3>
          <p><b>{gbp(insOwed)}</b> of the arrears began while rent cover was in force{insPaid ? <>, and insurers have paid you <b>{gbp(insPaid)}</b></> : ''}. <b>{gbp(Math.max(0, T.owed - insOwed))}</b> has no cover. Insurer payments do not reduce what tenants owe.</p>
          <DataTable label="Insurance by tenancy"
            cols={[{ label: 'Home', grow: 2 }, { label: 'Cover', grow: 1.8 }, { label: 'Insurer deadline', grow: 1.8 }, { label: 'Received', num: true }]}
            rows={ins.map(({ t, v }) => {
              const d = notifyDue(v);
              return { key: t.id, cells: [home({ id: t.id, address: t.address }, 'insurance'),
                v.policy ? `${v.policy.provider}${v.claim ? ` · ${CLAIM_STATUS[v.claim.status][0].toLowerCase()}` : ''}` : v.state === 'before_cover' ? 'Began before cover' : 'None',
                d ? <Tag c={d.daysLeft <= 7 ? 't-red' : 't-warn'}>{`Notify by ${fD(d.due)}, ${dueText(d)}`}</Tag> : v.claim ? 'Notified' : '—',
                gbp(v.received)] };
            })} />
        </>}
      </>}
        {q === 'unpaid' && <>
          <Note>Tenancies with money owed, largest first.</Note>
          <DataTable label="Tenants who have not paid" empty="Everyone is paid up."
            cols={[{ label: 'Home', grow: 2 }, { label: 'Status', grow: 1.4 }, { label: 'Owed', num: true }, { label: 'Unpaid since' }]}
            rows={A.unpaid.map(r => ({ key: r.id, cells: [home(r), <Tag c={STATUS[r.status][1]}>{STATUS[r.status][0]}</Tag>, gbp(r.balance), fD(r.oldest)] }))} />
        </>}
        {q === 'recovery' && <>
        <Note>Each tenancy that owes money, most urgent first, with where recovery has got to and the next step.</Note>
        <DataTable label="Recovery by tenancy" empty="Nothing to recover."
          cols={[{ label: 'Home', grow: 1.6 }, { label: 'Stage', grow: 1.4 }, { label: 'Messages', num: true }, { label: 'Plan', grow: 1.8 }, { label: 'Next step', grow: 2.2 }]}
          rows={A.recovery.map(r => ({
            key: r.id, cells: [
              home(r, 'recovery'),
              <span className="an-stack"><Tag c={r.holds.length ? 't-red' : 't-warn'}>{r.holds.length ? 'Hold: contact paused' : r.stage}</Tag>{r.holds.length ? <span className="note-i">{r.holds[0]}</span> : null}</span>,
              r.sent ? `${r.sent} sent` : 'None',
              <span className="an-stack"><span>{planText(r.plan)}</span>{r.uc && <span className="note-i">{r.uc}</span>}</span>,
              r.next,
            ],
          }))} />
      </>}
        {q === 'legal' && <>
        <Note>Whether each tenancy's paperwork would support a rent-arrears possession claim (Ground 8). The paperwork can be ready long before the arrears reach the threshold.</Note>
        <DataTable label="Legal readiness by tenancy"
          cols={[{ label: 'Home', grow: 1.6 }, { label: 'Paperwork', grow: 1.3 }, { label: 'Evidence', num: true }, { label: 'Reviewer' }, { label: 'Ground 8 arrears', grow: 1.8 }]}
          rows={A.rows.map(r => ({
            key: r.id, cells: [
              home(r, 'possession'),
              <Tag c={r.paper.length ? 't-red' : 't-ok'}>{r.paper.length ? `${r.paper.length} gap${r.paper.length > 1 ? 's' : ''}` : 'Ready'}</Tag>,
              `${r.evidenceOK} of ${r.evidenceDue}`,
              r.reviewer ? 'Assigned' : 'None',
              r.g8.ok ? `Met: ${gbp(r.g8.q)} of ${gbp(r.g8.thr)}` : `${gbp(Math.max(0, r.g8.q))} of ${gbp(r.g8.thr)} (${Math.max(0, Math.round(r.g8.q / r.g8.thr * 100))}%)`,
            ],
          }))} />
        {A.rows.some(r => r.paper.length) && (
          <div className="an-gaps">
            <h3>Gaps to close</h3>
            {A.rows.filter(r => r.paper.length).map(r => (
              <div key={r.id}><b>{short(r.address)}</b><ul>{r.paper.map(([why, who]) => <li key={why}>{why} <span className="note-i">Responsible: {who}</span></li>)}</ul></div>
            ))}
          </div>
        )}
      </>}
        {q === 'risk' && <>
        <RiskMap rows={A.risk} active={T.active} go={go} />
        <Gate tone="info" title="A ranking of facts, not a recommendation">Risk comes from how much is owed, how long, how often rent has been short and how a plan is going. Possession is a last resort: a tenancy with an active hold, such as Breathing Space, cannot move forward, and a solicitor decides whether to proceed.</Gate>
        <Details summary="Show the risk scores as a table">
          <DataTable label="Risk by tenancy" empty="No one owes money."
            cols={[{ label: 'Home', grow: 1.6 }, { label: 'Risk' }, { label: 'Score', num: true }, { label: 'Owed', num: true }, { label: 'Why', grow: 3 }]}
            rows={A.risk.map(r => ({ key: r.id, cells: [home(r), <Tag c={RISK[r.risk.level][1]}>{RISK[r.risk.level][0]}</Tag>, `${r.risk.score}/100`, gbp(r.balance), cap(r.risk.factors.join('; '))] }))} />
        </Details>
        <h3 className="an-h3">Closest to possession</h3>
        <DataTable label="Possession order" empty="No tenancy owes money."
          cols={[{ label: 'Order', grow: 0.35 }, { label: 'Home', grow: 1.6 }, { label: 'Owed', num: true }, { label: 'Position', grow: 2.4 }, { label: '' }]}
          rows={A.possession.map((r, i) => ({
            key: r.id, cells: [String(i + 1), home(r), gbp(r.balance), <span className="an-stack"><Tag c={r.position.tone}>{r.position.label}</Tag>{r.position.detail && <span className="note-i">{r.position.detail}</span>}</span>,
              <Btn kind="tertiary" size="sm" onClick={() => go('tenancy', { tid: r.id, tab: 'possession', preview: false, step: null })} aria-label={`Open possession for ${r.address}`}>Review</Btn>],
          }))} />
        <Note>Order puts cases already under way first, then those ready for a solicitor, then those with Ground 8 met but blockers to fix, then those closest to the 3-month threshold. Paused cases and plans on track come last.</Note>
      </>}
        {q === 'paid' && <>
          <Note>Tenancies with nothing owed. Received is what you recorded in {A.monthLabel}.</Note>
          <DataTable label="Tenants who have paid" empty="No tenancy is fully paid up."
            cols={[{ label: 'Home', grow: 2 }, { label: 'Tenant', grow: 1.5 }, { label: 'Received', num: true }, { label: 'Last payment' }]}
            rows={A.paid.map(r => ({ key: r.id, cells: [home(r), r.tenant, gbp(r.received), fD(r.lastPaid)] }))} />
        </>}
      </Panel>
    </>
  );
}

const short = a => (a || 'New tenancy').split(',').slice(0, 2).join(',').replace(/, Leeds$/, '');
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

/* ---------- risk map: each tenancy that owes money as a bubble ----------
   Across: risk score (0 to 100), with the high-risk line at 60. Up: amount owed. Bubble size: months of rent
   owed, up to the 3-month Ground 8 level. Colour and the label both carry the risk level. */
const LEVEL = {
  high: { label: 'High risk', ink: '#d92d4a', fill: '#fbd5dc' },
  medium: { label: 'Medium risk', ink: '#c98a00', fill: '#f8e9b8' },
  low: { label: 'Low risk', ink: '#3b6fd8', fill: '#d4e0fa' },
};
const W = 640, H = 340, M = { l: 64, r: 24, t: 24, b: 44 };
const niceMax = v => { const steps = [500, 1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000, 100000]; const raw = Math.max(v * 1.2, 100000) / 4; const st = steps.find(x => x * 100 >= raw) || 100000; return st * 400; };
function RiskMap({ rows, active, go }) {
  const [hover, setHover] = useState(null);
  const yMax = niceMax(Math.max(0, ...rows.map(r => r.balance))); // pence
  const x = sc => M.l + (sc / 100) * (W - M.l - M.r), y = p => H - M.b - (p / yMax) * (H - M.t - M.b);
  const rad = r => 12 + 20 * Math.min(r.monthsOwed, 3) / 3;
  const high = rows.filter(r => r.risk.level === 'high').length;
  const open = (r, tab) => go('tenancy', { tid: r.id, tab, preview: false, step: null });
  const shown = hover && rows.find(r => r.id === hover);
  if (!rows.length) return <p className="an-big">No one owes money, so no tenancy is at risk.</p>;
  return (
    <div className="riskmap">
      <div className="riskmap-chart">
        <h3 className="an-h3">Risk map</h3>
        <p className="note">Tenancies that owe money. Bubble size is months of rent owed.</p>
        <div className="riskmap-plot">
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Risk map: ${rows.map(r => `${short(r.address)}, risk ${r.risk.score} of 100, ${gbp(r.balance)} owed`).join('; ')}`}>
            {[0, 1, 2, 3, 4].map(i => { const v = yMax * i / 4; return <g key={'y' + i}>
              <line x1={M.l} x2={W - M.r} y1={y(v)} y2={y(v)} className={i ? 'rm-grid' : 'rm-axis'} />
              <text x={M.l - 10} y={y(v) + 4} textAnchor="end" className="rm-tick">{'£' + (v >= 100000 ? Math.round(v / 100000) + 'k' : Math.round(v / 100))}</text></g>; })}
            {[0, 25, 50, 75, 100].map(v => <g key={'x' + v}>
              {v > 0 && <line x1={x(v)} x2={x(v)} y1={M.t} y2={H - M.b} className="rm-grid" />}
              <text x={x(v)} y={H - M.b + 20} textAnchor="middle" className="rm-tick">{v}</text></g>)}
            <line x1={x(60)} x2={x(60)} y1={M.t - 6} y2={H - M.b} className="rm-line" />
            <text x={x(60) + 6} y={M.t + 4} className="rm-tick">High risk (60+)</text>
            <text x={(M.l + W - M.r) / 2} y={H - 6} textAnchor="middle" className="rm-title">Risk score</text>
            <text transform={`translate(14 ${(M.t + H - M.b) / 2}) rotate(-90)`} textAnchor="middle" className="rm-title">Amount owed</text>
            {rows.map(r => {
              const L = LEVEL[r.risk.level] || LEVEL.low, cx = x(r.risk.score), cy = y(r.balance), R = rad(r), left = cx > W - 150;
              return <g key={r.id} className="rm-dot" tabIndex={0} role="button" aria-label={`${short(r.address)}: ${L.label.toLowerCase()}, score ${r.risk.score}, ${gbp(r.balance)} owed. Open recovery.`}
                onMouseEnter={() => setHover(r.id)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(r.id)} onBlur={() => setHover(null)}
                onClick={() => open(r, 'recovery')} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), open(r, 'recovery'))}>
                <circle cx={cx} cy={cy} r={R + 8} fill="transparent" />
                <circle cx={cx} cy={cy} r={R} fill={L.fill} stroke={L.ink} strokeWidth={hover === r.id ? 2.5 : 1.5} />
                <text x={cx} y={cy + 5} textAnchor="middle" className="rm-num">{r.monthsOwed.toFixed(1)}</text>
                <text x={left ? cx - R - 8 : cx + R + 8} y={cy - 3} textAnchor={left ? 'end' : 'start'} className="rm-label">{short(r.address)}</text>
                <text x={left ? cx - R - 8 : cx + R + 8} y={cy + 13} textAnchor={left ? 'end' : 'start'} className="rm-sub">{`Score ${r.risk.score} · ${gbp(r.balance)}`}</text>
              </g>;
            })}
          </svg>
          {shown && <div className="rm-tip" role="status" style={{ left: `${x(shown.risk.score) / W * 100}%`, top: `${(y(shown.balance) - rad(shown) - 10) / H * 100}%` }}>
            <b>{short(shown.address)}</b><span>{shown.tenant}</span><span>{LEVEL[shown.risk.level]?.label}, score {shown.risk.score}/100</span><span>{gbp(shown.balance)} owed · {shown.monthsOwed.toFixed(1)} months</span>
          </div>}
        </div>
        <p className="note rm-foot">{rows.length} of {active} tenanc{active === 1 ? 'y owes' : 'ies owe'} money{high ? `; ${high} ${high === 1 ? 'is' : 'are'} high risk` : ''}. The number in each bubble is months of rent owed.</p>
      </div>
      <div className="riskmap-cards">
        {rows.map(r => {
          const L = LEVEL[r.risk.level] || LEVEL.low;
          const reasons = r.risk.factors.slice(1).join('; ');
          return <div key={r.id} className="rm-card">
            <p className="rm-kicker"><span className="rm-dotkey" style={{ background: L.ink }} aria-hidden="true" />{L.label} · {r.risk.score}/100</p>
            <p className="rm-head">{short(r.address)} owes {gbp(r.balance)}</p>
            <p className="rm-body">{r.monthsOwed.toFixed(1)} months of rent{reasons ? `; ${reasons}` : ''}.{r.position ? ` ${r.position.label}.` : ''}</p>
            <button type="button" className="an-link rm-go" onClick={() => open(r, r.risk.level === 'high' ? 'possession' : 'recovery')}>{r.risk.level === 'high' ? 'Review possession readiness' : 'Review recovery'}</button>
          </div>;
        })}
      </div>
    </div>
  );
}
