// The admin console's shell (docs/admin/PLAN.md 2.1 and 2.2; acceptance P1-14): navigation in the planned order, each
// item shown only for the server's `sections`, a drawer below 900px with 44px tap targets, older links redirected, and
// the shared list, purpose and notes pieces used by Landlords and Tenants. Source checks (the browser check is manual).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = f => readFileSync(f, 'utf8');
const admin = read('web/admin/Admin.jsx'), shared = read('web/admin/shared.jsx'), css = read('web/admin/admin.css');
const landlords = read('web/admin/sections/landlords.jsx'), tenants = read('web/admin/sections/tenants.jsx');

test('navigation follows the plan: Dashboard, Support, Landlords, Tenants, Inventory & repairs, Developers, Investors, (Lettings), Finance, System; no Analytics yet', () => {
  const nav = admin.slice(admin.indexOf('const NAV = ['), admin.indexOf('];', admin.indexOf('const NAV = [')));
  const keys = [...nav.matchAll(/\['(\w+)', '([^']+)'/g)].map(m => m[1]);
  assert.deepEqual(keys, ['dashboard', 'support', 'landlords', 'tenants', 'inventory', 'developers', 'investors', 'lettings', 'finance', 'system']);
  assert.doesNotMatch(nav, /analytics/i, 'Analytics stays hidden until Phase 2');
  assert.match(admin, /const menuOf = m => NAV\.filter\(\(\[k\]\) => OPEN_TO_ALL\.includes\(k\) \|\| \(m\.sections \|\| \[\]\)\.includes\(k\)\)/, 'items come from the server’s sections');
  for (const old of ['today', 'queue', 'approvals', 'people', 'developments', 'controls', 'rent']) assert.match(admin, new RegExp(`\\b${old}: `), `#${old} redirects`);
});

test('phones: a top bar with a 44px menu button opens the menu in a drawer below 900px', () => {
  assert.match(admin, /import \{ Drawer \} from '@nokgridcore\/ui\/drawer'/);
  assert.match(admin, /<Drawer open=\{drawer\} onOpenChange=\{setDrawer\} side="start"/);
  assert.match(admin, /aria-label="Open the menu" aria-expanded=\{drawer\}/);
  assert.match(css, /@media \(max-width: 899px\) \{[\s\S]*?\.ad-shell > \.ad-side \{ display: none; \}[\s\S]*?\.ad-top button \{ width: 44px !important; height: 44px !important; \}/);
  assert.match(css, /\.ad-side-drawer > a \{ min-height: 44px;/);
  assert.match(css, /\.tbl > div > :first-child:has\(\.tbl-hrow\) \{ display: none; \}/, 'stacked tables keep no empty header row');
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b(?![\w-])/i, 'no hex colours in the stylesheet');
});

test('Landlords and Tenants use the shared list contract, purpose prompt, notes and skeletons', () => {
  assert.match(shared, /export function ListView\(/);
  assert.match(shared, /export function PurposePrompt\(/);
  assert.match(shared, /export function Notes\(/);
  assert.match(shared, /export const LABELS = \{/, 'one label map');
  assert.match(landlords, /<ListView path="\/api\/v1\/ops\/landlords"/);
  assert.match(landlords, /<ListView path="\/api\/v1\/ops\/onboarding-drafts"/);
  assert.match(tenants, /<ListView path="\/api\/v1\/ops\/tenants"/);
  assert.match(tenants, /usePurposeLoad\(`\/api\/v1\/ops\/tenants\/\$\{id\}\/tenancy`\)/);
  assert.match(tenants, /if \(P\.purpose\) return <PurposePrompt subjectKind="tenant"/);
  assert.match(landlords, /<Notes subject=\{`landlord:\$\{id\}`\} \/>/);
  assert.match(tenants, /<Notes subject=\{`tenant:\$\{id\}`\} \/>/);
  for (const [src, l] of [[landlords, 'the landlord'], [landlords, 'billing and seats'], [tenants, 'the tenant'], [tenants, 'the rent account'], [shared, 'notes']])
    assert.match(src, new RegExp(`label="${l}"`), `skeleton for ${l}`);
});

test('a tile with no data shows a dash and "No data", never 0; one date format with the year', () => {
  assert.match(shared, /const noData = \(\[v, l, bad, sub\]\) => \(v == null \? \['—', l, 'none', sub \|\| 'No data'\]/);
  assert.match(shared, /export const when = ms => .*year: 'numeric'.*timeZone: 'Europe\/London'/);
  assert.doesNotMatch(read('web/admin/workspaces.jsx'), /JSON\.stringify|\{s\.key\}<\/div>/, 'no raw keys under switch names');
});
