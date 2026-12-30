// Landlord dashboard (Founder, 29 Dec 2026): the first page after sign-in. Headline figures, rental income against
// arrears over 12 months, what needs attention, upcoming viewings, documents to update and recent activity, all from
// one owner-only call (GET /api/dashboard). Portfolio stays its own page.
import { useEffect, useState } from 'react';
import { ChartLine } from '@nokgridcore/ui/chart-line';
import { ChartFrame } from '@nokgridcore/ui/chart-frame';
import { gbp, fD, fT, slotText } from '../src/shared/domain.js';
import { growthText, arrearsText } from '../src/shared/dashboard.js';
import { api } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Panel, Figs, Tag, Gate, DataTable, Loading, Failed, SkFigs, SkPanel, SkList, SkTable, Text, Lines, Bone } from './ui.jsx';
import { CompleteDetails } from './owner.jsx';

const pounds = v => '£' + Math.round(v).toLocaleString('en-GB');
const PAYOUT = { daily: 'paid out daily', weekly: 'paid out weekly', monthly: 'paid out monthly', manual: 'withdraw it yourself' };
const DOC_STATE = { expired: ['Expired', 't-red'], missing: ['Missing', 't-red'], expiring: ['Due soon', 't-warn'] };
const SOURCE = { website: 'RentWatch website', app: 'Tenant app' };

// Reloads when anything the dashboard counts changes (the app refreshes its state every 15 seconds).
const signature = S => [...S.tenancies.map(t => t.id + ':' + t.rev), ...(S.listings || []).map(l => l.id + ':' + l.bookings.length + ':' + l.enquiries.length), JSON.stringify(S.settings?.viewings || null)].join('|');

export function Dashboard() {
  const { S, go, setUI } = useApp();
  const [d, setD] = useState(null), [err, setErr] = useState(''), [tries, setTries] = useState(0);
  const sig = signature(S);
  useEffect(() => {
    let live = true;
    api('GET', '/api/dashboard').then(r => { if (live) { setD(r); setErr(''); } }).catch(e => live && setErr(e.message));
    return () => { live = false; };
  }, [sig, tries]);
  const open = target => { const { view, ...rest } = target; go(view, { preview: false, step: null, ...rest }); };

  const head = (
    <div className="top">
      <div><h1>Dashboard</h1><Note>{d ? `Your rent, viewings and paperwork on ${fD(d.today)}.` : 'Your rent, viewings and paperwork.'}</Note></div>
    </div>
  );
  if (!d) return <>{head}<CompleteDetails />{err
    ? <Failed onRetry={() => { setErr(''); setTries(n => n + 1); }}><Gate tone="block" title="The dashboard could not load">{err}</Gate></Failed>
    : <Loading label="your dashboard"><DashboardSkeleton /></Loading>}</>;

  const K = d.kpis, pct = K.dueThisMonth ? Math.round(K.receivedThisMonth / K.dueThisMonth * 100) : null;
  const occ = K.occupancy;
  // Figures in the big number, words underneath (Founder, 30 Dec 2026); a brand-new account sees one line instead.
  const fresh = !K.active && !occ.homes;
  return (
    <>
      {head}
      <CompleteDetails />
      {fresh ? <Note>Rent, arrears and occupancy figures appear once you add a home and a tenancy.</Note> : <Figs items={[
        [pct === null ? gbp(K.receivedThisMonth) : `${pct}%`, 'Rent collected', false, K.dueThisMonth ? `${gbp(K.receivedThisMonth)} of ${gbp(K.dueThisMonth)} due in ${K.month.split(' ')[0]}` : `No rent due in ${K.month.split(' ')[0]}`],
        [gbp(K.owed), 'Arrears', K.owed > 0, `${K.owing} of ${K.active} tenanc${K.active === 1 ? 'y owes' : 'ies owe'} rent`],
        [occ.pct === null ? '—' : `${occ.pct}%`, 'Occupancy', false, occ.homes ? `${occ.let} of ${occ.homes} home${occ.homes === 1 ? '' : 's'} let` : 'No homes added yet'],
        K.money.on ? [gbp(K.money.available), 'Money available', false, `${gbp(K.money.pending)} clearing · ${PAYOUT[K.money.interval] || ''}`] : ['—', 'Money available', false, 'Not set up: connect Stripe to take rent'],
      ]} />}

      <IncomeChart chart={d.chart} />

      <div className="dash-grid">
        <Panel title="Needs your attention">
          {d.attention.length ? (
            <ul className="dash-list">
              {d.attention.slice(0, 8).map(a => (
                <li key={a.key}>
                  <div><b>{a.title}</b><span>{a.detail}</span></div>
                  <Btn kind="tertiary" size="xs" onClick={() => open(a.go)} aria-label={`Open: ${a.title}, ${a.detail}`}>Open</Btn>
                </li>
              ))}
            </ul>
          ) : <p className="dash-empty">Nothing needs you right now.</p>}
          {d.attention.length > 8 && <Note>{d.attention.length - 8} more on the Portfolio page.</Note>}
        </Panel>
        <Panel title="Upcoming viewings">
          {d.viewings.length ? (
            <ul className="dash-list">
              {d.viewings.slice(0, 5).map(v => (
                <li key={v.id}>
                  <div><b className="dash-when">{slotText(v.start, v.mins)}</b><span>{v.title} · {v.name} · {SOURCE[v.source] || v.source}</span></div>
                  <Row className="tight"><Tag c="t-info">Booked</Tag><Btn kind="tertiary" size="xs" onClick={() => open({ view: 'bookings', btab: 'viewings', bkv: 'table', bkq: v.name })} aria-label={`Open the booking for ${v.title} on ${slotText(v.start, v.mins)} in Bookings`}>Open</Btn></Row>
                </li>
              ))}
            </ul>
          ) : <>{/* Go to Marketplace is the main action here (Founder, 30 Dec 2026). */}
            <p className="dash-empty">No viewings booked.</p>
            <Row><Btn kind="primary" size="sm" onClick={() => go('marketplace', { lid: null })}>Go to Marketplace</Btn></Row>
          </>}
          {d.viewingsBooked > 0 && <Note>{d.viewingsBooked > 5 ? `${d.viewingsBooked - 5} more booked. ` : ''}<Btn kind="link" onClick={() => go('bookings', { btab: 'viewings', bkq: '' })}>See all bookings</Btn></Note>}
        </Panel>
      </div>

      <Panel title="Documents that need updating">
        <DataTable label="Documents that need updating" empty="Everything is in date for the next 60 days."
          cols={DOC_COLS}
          rows={d.documents.map(x => ({ key: x.key, cells: [x.label, x.address, x.due ? fD(x.due) : '—',
            <Tag c={DOC_STATE[x.state][1]}>{x.state === 'expired' ? `Expired ${-x.days} day${x.days === -1 ? '' : 's'} ago` : x.state === 'expiring' ? (x.days === 0 ? 'Due today' : `Due in ${x.days} day${x.days === 1 ? '' : 's'}`) : 'Missing'}</Tag>,
            <Btn kind="tertiary" size="xs" onClick={() => open({ view: 'tenancy', tid: x.tid, tab: x.tab })} aria-label={`Update ${x.label} for ${x.address}`}>Update</Btn>] }))} />
      </Panel>

      <Panel title="Recent activity" collapsible closed>
        {d.activity.length ? (
          <ul className="dash-list dash-activity">
            {d.activity.map(e => <li key={e.id}><div><b>{e.text}</b><span>{fT(e.at)} · {e.actor}{e.address ? ` · ${e.address}` : ''}</span></div></li>)}
          </ul>
        ) : <p className="dash-empty">Nothing recorded yet.</p>}
        <Row><Btn kind="secondary" size="sm" onClick={() => setUI({ view: 'settings', stab: 'activity' })}>Open the activity log</Btn></Row>
      </Panel>
    </>
  );
}

const DOC_COLS = [{ label: 'Document', grow: 2 }, { label: 'Home', grow: 1.8 }, { label: 'Due', grow: 1, min: 110 }, { label: 'Status', grow: 1.1, min: 130 }, { label: '', grow: 0.6 }];
// The dashboard while its figures load (and at app start): the same tiles, chart panel, lists and table.
export function DashboardSkeleton() {
  return (
    <>
      <SkFigs n={4} sub={2} />
      <SkPanel title="Rental income and arrears">
        <div className="dash-trend" aria-hidden="true">
          {[0, 1].map(i => <div key={i} className="sk-well"><span className="dash-trend-k"><Text w="40%" /></span><b><Text w="34%" /></b><span className="dash-trend-s"><Lines n={2} w="90%" last="40%" /></span></div>)}
        </div>
        <Row className="dash-toggle" aria-hidden="true"><Bone className="sk-btn xs" w={58} /><Bone className="sk-btn xs" w={58} /></Row>
        <Bone className="sk-chart dash-chart-sk" w="100%" />
      </SkPanel>
      <div className="dash-grid">
        <SkPanel title="Needs your attention"><SkList n={4} /></SkPanel>
        <SkPanel title="Upcoming viewings"><SkList n={3} /></SkPanel>
      </div>
      <SkPanel title="Documents that need updating"><SkTable cols={DOC_COLS} rows={4} widths={['60%', '70%', '60%', '70%', '']} /></SkPanel>
    </>
  );
}

// Rental income (plum) against arrears (pink), month by month, with the growth rate and the arrears trend in words,
// and the same figures as a table for anyone who prefers it (or uses a screen reader).
function IncomeChart({ chart }) {
  const [table, setTable] = useState(false);
  const M = chart.months, g = chart.growth, a = chart.arrearsTrend;
  const empty = !M.some(m => m.income || m.arrears);
  // Figures in the big number, words underneath; no tiles until rent is recorded (CTO, Founder 30 Dec 2026).
  if (empty) return <Panel title="Rental income and arrears"><p className="dash-empty">Trends appear after a month of rent is recorded.</p></Panel>;
  const gLabel = g.basis === null ? '—' : `${g.pct > 0 ? '+' : ''}${g.pct}%`;
  return (
    <Panel title="Rental income and arrears">
      <div className="dash-trend">
        <div><span className="dash-trend-k">Income growth</span><b className={g.pct > 0 ? 'up' : g.pct < 0 ? 'down' : ''}>{gLabel}</b>
          <span className="dash-trend-s">{g.basis === 'year' ? `${g.toLabel} so far vs ${g.fromLabel} (same days last year)` : g.basis === 'month' ? `${g.toLabel} so far vs ${g.fromLabel} (same days last month; no income a year ago)` : 'No earlier month with rent to compare with'}</span></div>
        <div><span className="dash-trend-k">Arrears trend</span><b className={a.direction === 'up' ? 'down' : a.direction === 'down' ? 'up' : ''}>{a.direction === 'up' ? `Up ${gbp(a.change)}` : a.direction === 'down' ? `Down ${gbp(-a.change)}` : gbp(0)}</b>
          <span className="dash-trend-s">{a.direction === 'up' || a.direction === 'down' ? `${gbp(a.now)} owed today, against ${gbp(a.prev)} at the end of ${a.prevLabel}` : `Unchanged: ${gbp(a.now)} owed today, same as at the end of ${a.prevLabel}`}</span></div>
      </div>
      <Row className="dash-toggle" role="group" aria-label="Show the figures as">
        <Btn kind={table ? 'tertiary' : 'secondary'} size="xs" aria-pressed={!table} onClick={() => setTable(false)}>Chart</Btn>
        <Btn kind={table ? 'secondary' : 'tertiary'} size="xs" aria-pressed={table} onClick={() => setTable(true)}>Table</Btn>
      </Row>
      {table ? (
        <DataTable label="Rental income and arrears by month"
          cols={[{ label: 'Month', grow: 1.2 }, { label: 'Rent received', num: true, min: 110 }, { label: 'Arrears at month end', num: true, min: 150 }]}
          rows={M.slice().reverse().map(m => ({ key: m.m, cells: [m.partial ? `${m.long} (so far)` : m.long, gbp(m.income), gbp(m.arrears)] }))} />
      ) : (
        <ChartFrame title="Last 12 months" density="compact"
          state={empty ? 'empty' : 'default'} emptyText="No rent has been recorded yet." className="dash-chart">
          <div className="dash-plot" aria-hidden="true">
            <ChartLine categories={M.map(m => m.label)} showDots showLegend showYAxis formatValue={pounds}
              series={[{ label: 'Rental income', color: 1, values: M.map(m => m.income / 100) }, { label: 'Arrears', color: 2, values: M.map(m => m.arrears / 100) }]} />
          </div>
        </ChartFrame>
      )}
      {/* The same figures in words for screen readers; the trend boxes above show them on screen (Founder, 30 Dec 2026). */}
      <p className="vh">{growthText(g)} {arrearsText(a)}</p>
    </Panel>
  );
}
