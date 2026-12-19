// Left-hand navigation, built from the design system's Sidebar. On narrow screens the same
// sidebar slides in from the left in a Drawer, opened from the top bar.
import { Sidebar } from '@nokgridcore/ui/sidebar';
import { SidebarHeader } from '@nokgridcore/ui/sidebar-header';
import { SidebarContent } from '@nokgridcore/ui/sidebar-content';
import { SidebarGroup } from '@nokgridcore/ui/sidebar-group';
import { SidebarFooter } from '@nokgridcore/ui/sidebar-footer';
import { MenuItem } from '@nokgridcore/ui/menu-item';
import { Drawer } from '@nokgridcore/ui/drawer';
import { Button } from '@nokgridcore/ui/button';
import { gbp, bal, urgency } from '../src/shared/domain.js';
import { useApp } from './App.jsx';

export const PAGES = [
  ['portfolio', 'Portfolio', 'LayoutDashboard'], ['analytics', 'Analytics', 'BarChart3'], ['marketplace', 'Marketplace', 'Store'], ['inventories', 'Inventories', 'ClipboardCheck'],
  ['evidence', 'Evidence', 'ShieldCheck'],
  ['settings', 'Settings', 'Settings'],
  ['guide', 'Landlord guide', 'FileText'],
];
export const TENANT_PAGES = [['account', 'Rent account', 'Receipt'], ['homes', 'Homes to rent', 'Search']];
const initials = name => String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
// "Flat 4, 88 Kirkstall Road, Leeds" -> "Flat 4 · 88 Kirkstall Road"; a whole house -> its first line.
const shortAddress = t => { const parts = String(t.address || 'New tenancy').split(',').map(x => x.trim()); return t.unit ? `${t.unit} · ${parts[1] || ''}` : parts[0]; };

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
  const tenancies = owner ? S.tenancies.filter(t => t.status !== 'archived').slice().sort((a, b) => urgency(a) - urgency(b)) : [];
  const page = ['tenancy', 'setup'].includes(ui.view) ? null : ui.view;
  return (
    <Sidebar className="sidebar" collapsed={collapsed} onCollapsedChange={onCollapsedChange} showBorder={false} aria-label="Main">
      <SidebarHeader logo="Home" title="RentWatch" subtext={owner ? org.name : 'Tenant account'} showChevron={false} trailing={trailing} />
      <SidebarContent>
        {owner ? (
          <SidebarGroup label="Landlord" showLabel>
            {PAGES.map(([k, l, icon]) => <Item collapsed={collapsed} key={k} href={'#' + k} label={l} icon={icon} active={page === k || (k === 'portfolio' && !page && !ui.tid)} onSelect={() => nav(k, { lid: null })} />)}
          </SidebarGroup>
        ) : (
          <SidebarGroup label="Your tenancy" showLabel>
            {TENANT_PAGES.map(([k, l, icon]) => <Item collapsed={collapsed} key={k} href={'#' + k} label={l} icon={icon}
              active={k === 'homes' ? ui.view === 'homes' : ui.view !== 'homes'} onSelect={() => nav(k, { home: null })} />)}
          </SidebarGroup>
        )}
        {owner && tenancies.length > 0 && (
          <SidebarGroup label="Tenancies" showLabel showDivider>
            {tenancies.map(t => {
              const b = t.status === 'active' ? bal(t) : 0;
              return (
                <Item collapsed={collapsed} key={t.id} href="#portfolio" label={shortAddress(t)} icon={t.status === 'draft' ? 'FilePlus' : 'Building2'}
                  active={!page && ui.tid === t.id}
                  badge={t.status === 'draft' ? 'Setup' : b > 0 ? gbp(b) : undefined} badgeVariant={t.status === 'draft' ? 'warning' : 'error'}
                  onSelect={() => nav('tenancy', { tid: t.id, tab: 'account', step: null })} />
              );
            })}
          </SidebarGroup>
        )}
        <SidebarGroup label="Account" showDivider>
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
