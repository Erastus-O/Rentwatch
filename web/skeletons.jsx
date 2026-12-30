// Loading skeletons for the landlord and tenant app (Founder, 30 Dec 2026). Each mirrors its screen's layout with the
// screen's own components (web/ui.jsx Sk*), so nothing moves when the data arrives.
// - ViewSkeleton: the page shown at app start while the session and the account load, for the page being opened.
// - The screens that load their own data use their skeleton from here while it arrives (Payments, Bookings, the
//   activity log, the tenant verification pages, Lettings).
import { Logo } from './brand/logo.jsx';
import { PAGES, TENANT_PAGES } from './nav.jsx';
import { Row, Panel, Bone, Text, Lines, SkTop, SkFigs, SkTable, SkPanel, SkList, SkFields, SkTabs, SkSearch, SkChips, SkKeyVals, SkCards } from './ui.jsx';
import { DashboardSkeleton } from './dashboard.jsx';

const SETTINGS_TABS = ['Profile', 'Business', 'Rent payments', 'Notifications', 'Viewing availability', 'Security', 'Subscription', 'Activity log', 'Landlord guide'];
const SETTINGS_KEYS = ['profile', 'business', 'payments', 'notifications', 'viewings', 'security', 'subscription', 'activity', 'guide'];
const TENANCY_TABS = ['Details', 'Account', 'Recovery', 'Evidence', 'Possession', 'Activity'];
const TENANCY_KEYS = ['details', 'account', 'recovery', 'evidence', 'possession', 'activity'];
const TENANT_TABS = ['Personal details', 'Audit log', 'Security'];

export const TENANT_COLS = [{ label: 'Tenant', grow: 1.2, min: 100 }, { label: 'Home', grow: 1.5, min: 130 }, { label: 'Rent', num: true, grow: 0.7 }, { label: 'Balance', num: true, grow: 0.8 },
  { label: 'This month', grow: 0.9, min: 96 }, { label: 'Status', grow: 1.6, min: 190 }, { label: 'Account', grow: 1, min: 96 }, { label: 'Next step', grow: 1.8, min: 130 }, { label: 'Action', grow: 0.5, min: 72, sticky: true }];
export const BOOKING_COLS = [{ label: 'Renter', grow: 1.2, min: 140 }, { label: 'Email', grow: 1.5, min: 190 }, { label: 'Phone', grow: 1, min: 130 }, { label: 'Home', grow: 1.5, min: 170 },
  { label: 'Date and time', grow: 1.4, min: 190 }, { label: 'Status', grow: 0.9, min: 110 }, { label: 'Action', grow: 0.4, min: 72, sticky: true }];
export const PAYMENT_COLS = [{ label: 'Paid', grow: 0.9 }, { label: 'Home', grow: 1.6 }, { label: 'Method', grow: 0.9 }, { label: 'Amount', num: true, grow: 0.8 }, { label: 'Provider fee', num: true, grow: 0.7 }, { label: 'You receive', num: true, grow: 0.9 }, { label: 'Status', grow: 1.4 }];
export const ACTIVITY_COLS = [{ label: 'When', grow: 0.9, min: 150 }, { label: 'Who', grow: 0.8, min: 120 }, { label: 'Tenancy', grow: 1.2, min: 160 }, { label: 'What happened', grow: 3, min: 260 }];
const EVIDENCE_COLS = [{ label: 'Property', grow: 1.4 }, { label: 'Item', grow: 1.6 }, { label: 'Status' }, { label: 'Review' }, { label: 'Responsible', grow: 1.2 }, { label: 'Actions', grow: 0.7 }];
const INVENTORY_COLS = [{ label: 'Date', grow: 1 }, { label: 'Home', grow: 1.5 }, { label: 'Type', grow: 1.1 }, { label: 'Status', grow: 1.4 }, { label: 'Carried out by', grow: 1.3 }, { label: 'Fee', grow: 0.9 }, { label: '', grow: 2 }];
const LEDGER_COLS = [{ label: 'Date' }, { label: 'Entry' }, { label: 'Source and reference', grow: 1.6 }, { label: 'Amount', num: true }, { label: 'Paid', num: true }, { label: 'Status', grow: 1.3 }, { label: 'Actions', grow: 0.6 }];
const STATEMENT_COLS = [{ label: 'Date' }, { label: 'Item', grow: 1.6 }, { label: 'Amount', num: true }, { label: 'Balance', num: true }];

/* ---------- the parts of screens that load their own data ---------- */
export const BookingsBody = ({ calendar }) => (
  <>
    <SkFigs n={4} sub={2} />
    <SkSearch right={150} />
    {calendar ? <CalendarSkeleton /> : <Panel><SkTable cols={BOOKING_COLS} rows={4} widths={[['70%', '60%'], '80%', '70%', ['85%', '60%'], ['70%', '55%'], '60%', '']} /></Panel>}
  </>
);
function CalendarSkeleton() {
  return (
    <Panel>
      <div className="bk-cal-head" aria-hidden="true"><Row><Bone className="sk-btn sm" w={32} /><Bone className="sk-btn sm" w={32} /><Bone className="sk-btn sm" w={64} /></Row><h2><Text w="140px" /></h2><Bone className="sk-btn sm" w={110} /></div>
      <div className="bk-grid" aria-hidden="true">
        <div className="bk-dow">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => <div key={d}>{d}</div>)}</div>
        {[0, 1, 2, 3, 4].map(r => <div key={r} className="bk-row">{[0, 1, 2, 3, 4, 5, 6].map(c => <div key={c} className="bk-day"><span className="bk-date"><Text w="14px" /></span></div>)}</div>)}
      </div>
    </Panel>
  );
}
export const PaymentsBody = () => (
  <>
    <SkFigs n={4} sub={0} />
    <p className="note" aria-hidden="true"><Text w="min(360px, 80%)" /></p>
    <SkTabs labels={['Payments received', 'Withdrawals', 'Universal Credit']} />
    <SkSearch filter={false} chips={[56, 92, 84, 88, 72]} />
    <Panel><SkTable cols={PAYMENT_COLS} rows={5} widths={['60%', ['80%', '55%'], '70%', '50%', '40%', '50%', ['55%', '80%']]} /></Panel>
  </>
);
export const ActivityBody = () => <SkTable cols={ACTIVITY_COLS} rows={8} widths={['80%', '70%', '75%', '90%']} />;

/* ---------- whole pages, for app start ---------- */
const title = (pages, view) => (pages.find(([k]) => k === view) || [])[1];
const LANDLORD = {
  dashboard: () => <><SkTop title="Dashboard" /><DashboardSkeleton /></>,
  portfolio: () => <>
    <SkTop title="Portfolio" note="Properties needing attention come first." actions={[165, 148]} />
    <SkFigs n={4} sub={0} />
    <SkFields n={1} />
    {[0, 1, 2].map(i => <SkPanel key={i}><p className="note" aria-hidden="true"><Text w="min(380px, 70%)" /></p></SkPanel>)}
  </>,
  tenants: () => <><SkTop title="Tenants" note="Every tenant across your properties." /><SkSearch actions={[132]} /><Panel><SkTable cols={TENANT_COLS} rows={5} widths={['70%', ['70%', '85%'], '60%', '60%', '70%', '80%', '70%', ['85%', '60%'], '']} /></Panel></>,
  payments: () => <><SkTop title="Payments" note="Rent paid in RentWatch and your withdrawals." actions={[138]} /><PaymentsBody /></>,
  analytics: () => <>
    <SkTop title="Analytics" />
    <SkFigs n={5} sub={0} />
    <SkPanel><SkChips widths={[150, 150, 190, 150, 140]} /><Bone className="sk-chart" h={260} /></SkPanel>
  </>,
  marketplace: () => <>
    <SkTop title="Marketplace" note="Live adverts appear on the RentWatch website and in the tenant app." />
    <SkFigs n={4} sub={0} />
    <div className="row" style={{ justifyContent: 'space-between' }} aria-hidden="true"><SkChips widths={[60, 64, 80, 100, 100]} /><Bone className="sk-btn" w={128} /></div>
    <SkCards n={3} />
  </>,
  bookings: ui => <><SkTop title="Bookings" note="Viewings renters have booked on your adverts." /><BookingsBody calendar={ui.bkv === 'calendar'} /></>,
  inventories: () => <><SkTop title="Inventories and repairs" note="Check-ins, mid-tenancy checks and check-outs: your main evidence in a deposit dispute." /><SkTabs labels={['Inventories', 'Repairs']} /><SkFigs n={3} sub={0} /><SkSearch actions={[160]} /><Panel><SkTable cols={INVENTORY_COLS} rows={5} widths={[['60%', '50%'], ['80%', '55%'], ['70%', '60%'], '60%', ['70%', '60%'], '50%', '']} /></Panel></>,
  evidence: () => <><SkTop title="Evidence" note="Compliance items across your active tenancies." /><SkChips widths={[40, 70, 72, 80, 70]} /><Panel><SkTable cols={EVIDENCE_COLS} rows={6} widths={['80%', ['85%', '50%'], '60%', '60%', ['70%', '85%'], '50%']} /></Panel></>,
  settings: ui => <><SkTop title="Settings" sub={false} /><SkTabs labels={SETTINGS_TABS} at={Math.max(0, SETTINGS_KEYS.indexOf(ui.stab))} />
    {ui.stab === 'activity' ? <SkPanel title="Activity log" intro><ActivityBody /></SkPanel> : <SkPanel><SkFields n={3} /></SkPanel>}</>,
  tenancy: ui => <>
    <SkTop back="64px" />
    <Row aria-hidden="true">{[170, 160, 140, 150].map((w, i) => <Bone key={i} className="sk-btn" w={w} />)}</Row>
    <SkFigs n={2} sub={0} />
    <SkTabs labels={TENANCY_TABS} at={Math.max(0, TENANCY_KEYS.indexOf(ui.tab))} />
    <SkPanel><SkFigs n={4} sub={0} /><SkTable cols={LEDGER_COLS} rows={4} widths={['70%', '70%', ['85%', '60%'], '50%', '40%', '60%', '']} /></SkPanel>
  </>,
};
const TENANT = {
  dashboard: () => <>
    <SkTop />
    <SkFigs n={2} sub={0} />
    <SkPanel title="To do"><SkList n={3} /></SkPanel>
    <SkPanel title="Your tenancy"><SkKeyVals n={3} /></SkPanel>
  </>,
  'rent-account': () => <><SkTop title="Rent account" /><SkPanel title="Statement"><SkKeyVals n={2} /><SkTable cols={STATEMENT_COLS} rows={8} widths={['60%', '70%', '40%', '40%']} /></SkPanel></>,
  settings: () => <><SkTop title="Settings" sub={false} /><SkTabs labels={TENANT_TABS} /><SkPanel><SkFields n={4} /></SkPanel></>,
  checks: () => <ChecksSkeleton />,
  homes: () => <><SkTop title="Homes to rent" /><SkSearch /><SkCards n={3} /></>,
  marketplace: () => <><SkTop title="Marketplace" /><SkCards n={3} /></>, // web/tenant-market.jsx ListSkeleton
  applications: () => <><SkTop title="Applications" /><SkPanel title="Find a home" intro><SkTable cols={[{ label: 'Home', grow: 3 }, { label: 'Area', grow: 2 }, { label: 'Rent', num: true }, { label: '' }]} rows={5} widths={['70%', '60%', '50%', '']} /></SkPanel></>,
};
// The tenant's checks journey and the landlord's verification review: a back link, the title, then the steps.
export const ChecksSkeleton = ({ title }) => <><SkTop back="128px" title={title} /><ChecksBody /></>;
export function ChecksBody() {
  return (
    <>
      <SkPanel><Lines n={2} w="80%" last="50%" /></SkPanel>
      <div className="tv-layout" aria-hidden="true">
        <div className="tv-steps"><ol>{Array.from({ length: 8 }, (_, i) => <li key={i}><Text w={['60%', '70%', '45%', '50%', '55%', '65%', '70%', '60%'][i]} /><Bone className="sk-chip" w={44} /></li>)}</ol></div>
        <SkPanel><Lines n={3} w="90%" last="40%" /></SkPanel>
      </div>
    </>
  );
}
// The page at app start, for the page being opened (Founder, 30 Dec 2026). role: owner | tenant, from the last sign-in.
export function ViewSkeleton({ role, ui }) {
  const view = ui.view === 'lettings' ? 'bookings' : ui.view === 'billing' ? 'settings' : ui.view;
  const set = role === 'tenant' ? TENANT : LANDLORD;
  const page = set[view];
  if (page) return page(ui);
  const known = title(role === 'tenant' ? TENANT_PAGES : PAGES, view);
  return <><SkTop title={known} /><SkPanel><Lines n={3} w="90%" last="50%" /></SkPanel></>;
}

/* ---------- the shell at app start ---------- */
// The sidebar (or the top bar on phones) at the real navigation's size, so the page doesn't jump sideways when it arrives.
export function SideSkeleton({ role, collapsed }) {
  const n = role === 'tenant' ? TENANT_PAGES.length : PAGES.length;
  return (
    <div className="sk-side" aria-hidden="true">
      <div className="sk-side-head"><Logo height={30} />{!collapsed && <Text w="80px" />}</div>
      {!collapsed && <div className="sk-side-group"><Text w="64px" /></div>}
      {Array.from({ length: n }, (_, i) => <div key={i} className="sk-side-item"><Bone w={18} h={18} r={5} />{!collapsed && <Text w={[86, 70, 64, 76, 72, 90, 70, 88, 66, 64][i % 10] + 'px'} />}</div>)}
      <div className="sk-side-foot"><Bone w={28} h={28} r={999} />{!collapsed && <span style={{ flex: 1 }}><Lines n={2} w="60%" last="85%" /></span>}</div>
    </div>
  );
}
export const TopBarSkeleton = () => <div className="sk-topbar mobile-only" aria-hidden="true"><Bone w={24} h={24} r={6} /><Logo height={30} /></div>;
// Signed out (or first visit on this device): the sign-in card at its size, on the sign-in page.
export function AuthSkeleton() {
  return (
    <div className="auth-page">
      <div className="auth-col">
        <div className="auth-card sk-auth" aria-hidden="true">
          <Logo height={52} className="auth-logo" />
          <h1 style={{ textAlign: 'center' }}><Text w="55%" /></h1>
          <p className="auth-sub" style={{ textAlign: 'center' }}><Text w="65%" /></p>
          <SkFields n={2} />
          <Bone className="sk-btn md" w="100%" style={{ marginTop: 24 }} />
        </div>
      </div>
    </div>
  );
}
