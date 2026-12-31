// Left-hand navigation, built from the design system's Sidebar. On narrow screens the same
// sidebar slides in from the left in a Drawer, opened from the top bar.
import { Sidebar } from '@nokgridcore/ui/sidebar';
import { Logo } from './brand/logo.jsx';
import { SidebarHeader } from '@nokgridcore/ui/sidebar-header';
import { SidebarContent } from '@nokgridcore/ui/sidebar-content';
import { SidebarGroup } from '@nokgridcore/ui/sidebar-group';
import { SidebarFooter } from '@nokgridcore/ui/sidebar-footer';
import { MenuItem } from '@nokgridcore/ui/menu-item';
import { Drawer } from '@nokgridcore/ui/drawer';
import { Button } from '@nokgridcore/ui/button';
import { bal } from '../src/shared/domain.js';
import { tenantPage, showMarket } from '../src/shared/tenant-platform.js';
import { useApp } from './App.jsx';

export const PAGES = [
  ['dashboard', 'Dashboard', 'LayoutDashboard'], ['portfolio', 'Portfolio', 'Building2'], ['tenants', 'Tenants', 'Users'], ['payments', 'Payments', 'Wallet'], ['analytics', 'Analytics', 'BarChart3'], ['marketplace', 'Marketplace', 'Store'], ['bookings', 'Bookings', 'CalendarDays'], ['inventories', 'Inventories', 'ClipboardCheck'],
  ['evidence', 'Evidence', 'ShieldCheck'],
  ['settings', 'Settings', 'Settings'],
];
// The tenant platform (Founder, 30 Dec 2026): Dashboard, Rent account, Marketplace (homes advertised by the tenant's own
// landlord, once they have moved in), Settings. The checks journey opens from the Dashboard's To do list.
export const TENANT_PAGES = [['dashboard', 'Dashboard', 'LayoutDashboard'], ['rent-account', 'Rent account', 'Receipt'], ['marketplace', 'Marketplace', 'Store'], ['settings', 'Settings', 'Settings']];
const HOMES = ['homes', 'Homes to rent', 'Search'];
// Shown only when the server has Lettings on (demo mode, test data). The landlord's Lettings applications are a tab of
// Bookings (Founder, 29 Dec 2026), so landlords have no separate Lettings item.
const LETTINGS_TENANT = ['applications', 'Applications', 'ClipboardList'];
// No tenancy: homes (and applications where Lettings runs). Waiting for the landlord's set-up: nothing to open yet.
const tenantItems = S => (!S.tenancy ? (S.lettings ? [LETTINGS_TENANT] : [HOMES]) : S.tenancy.setupWaiting ? [TENANT_PAGES[0]]
  : [...TENANT_PAGES.filter(([k]) => k !== 'marketplace' || showMarket(S.tenancy)), ...(S.lettings && !S.tenancy.locked ? [LETTINGS_TENANT] : [])]);
const initials = name => String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');

// A link-style menu item: a real <a href="#…"> for keyboards and screen readers, handled in the page.
// The sidebar group sizes its direct children when collapsed, so pass its props through (...rest last).
function Item({ href, label, icon, active, onSelect, badge, badgeVariant, collapsed, ...rest }) {
  return (
    <MenuItem href={href} label={label} icon={icon} showLeadingIcon showLabel={!collapsed} state={active ? 'active' : 'default'} title={label}
      aria-label={collapsed ? label : undefined} showBadge={!!badge && !collapsed} badgeLabel={badge} badgeVariant={badgeVariant}
      onClick={e => { e.preventDefault(); onSelect(); }} {...rest} />
  );
}

function NavBody({ collapsed, onCollapsedChange, onNavigate, trailing }) {
  const { S, ui, go, me, org, signout } = useApp();
  const owner = me.role === 'owner';
  const nav = (view, extra = {}) => { go(view, { preview: false, ...extra }); onNavigate?.(); };
  // Tenants who owe rent, shown as a count on the Tenants link.
  const owing = owner ? S.tenancies.filter(t => t.status === 'active' && bal(t) > 0).length : 0;
  const page = ['tenancy', 'setup'].includes(ui.view) ? null : ui.view;
  return (
    <Sidebar className="sidebar" collapsed={collapsed} onCollapsedChange={onCollapsedChange} showBorder={false} aria-label="Main">
      <SidebarHeader logo={<Logo height={30} />} title="RentWatch" showTitle={false} subtext={owner ? org.name : S.tenancy ? 'Tenant' : 'Renter account'} showChevron={false} trailing={trailing} />
      <SidebarContent>
        {owner ? (
          <SidebarGroup label="Landlord" showLabel>
            {PAGES.map(([k, l, icon]) => <Item collapsed={collapsed} key={k} href={'#' + k} label={l} icon={icon}
              active={page === k || (k === 'bookings' && page === 'lettings') || (k === 'dashboard' && !page && !ui.tid) || (k === 'tenants' && !page && !!ui.tid)}
              badge={k === 'tenants' && owing ? `${owing} owe` : undefined} badgeVariant="error" onSelect={() => nav(k, { lid: null, ...(k === 'bookings' ? { btab: 'viewings', lapp: null } : {}) })} />)}
          </SidebarGroup>
        ) : (
          <SidebarGroup label={S.tenancy ? 'Your tenancy' : 'Renting'} showLabel>
            {tenantItems(S).map(([k, l, icon]) => <Item collapsed={collapsed} key={k} href={'#' + k} label={l} icon={icon}
              active={k === 'applications' ? ui.view === 'applications' || !S.tenancy : k === 'dashboard' ? ['dashboard', 'checks'].includes(tenantPage(ui.view)) : k === 'marketplace' ? ['marketplace', 'homes'].includes(ui.view) : tenantPage(ui.view) === k} onSelect={() => nav(k, { home: null, from: null })} />)}
          </SidebarGroup>
        )}
        <SidebarGroup label="Account" showDivider>
          <Item collapsed={collapsed} href="#help" label="Help" icon="HelpCircle" active={ui.view === 'help'} onSelect={() => nav('help')} />
          <Item collapsed={collapsed} href="#signout" label="Sign out" icon="LogOut" onSelect={signout} />
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter profileInitials={initials(me.name)} profileName={me.name} profileEmail={me.email} showContent={false} showAttribution={false} />
    </Sidebar>
  );
}

// Desktop: a sticky column on the left. Collapsing keeps the icons and is remembered for the session.
export function SideNav() {
  const { ui, setUI } = useApp();
  return (
    <aside className={'side' + (ui.navCollapsed ? ' collapsed' : '')}>
      <NavBody collapsed={!!ui.navCollapsed} onCollapsedChange={c => setUI({ navCollapsed: c })} />
    </aside>
  );
}

// Narrow screens: the same navigation in a drawer that slides in from the left.
export function NavDrawer({ open, onOpenChange }) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange} side="start" width="288px" aria-label="Main navigation" className="nav-drawer">
      <NavBody collapsed={false} onNavigate={() => onOpenChange(false)}
        trailing={<Button variant="tertiary" size="sm" icon="X" iconPosition="only" aria-label="Close navigation" onClick={() => onOpenChange(false)} />} />
    </Drawer>
  );
}
