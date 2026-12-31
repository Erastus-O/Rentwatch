// Loading states (Founder, 30 Dec 2026: "a loading state for all the screens"). The shared component (web/loading.jsx)
// is rendered here on the server: the region is aria-busy and says what is loading, bones are hidden from screen
// readers and carry their size, the pulse stops under reduced motion, a slow load says so after ten seconds, and a
// button keeps its width while it waits. A guard then fails if any screen goes back to a bare "Loading…" line.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

let L, html, h;
before(async () => {
  // Bundle the component with React and react-dom/server, so the test needs no JSX loader.
  const out = await esbuild.build({
    stdin: { contents: "export * as L from './web/loading.jsx'; export { renderToStaticMarkup } from 'react-dom/server'; export { createElement } from 'react';", resolveDir: process.cwd(), loader: 'js' },
    bundle: true, write: false, format: 'esm', platform: 'node', jsx: 'automatic', loader: { '.css': 'empty' },
    define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent',
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  });
  const file = join(mkdtempSync(join(tmpdir(), 'rw-loading-')), 'loading.mjs');
  writeFileSync(file, out.outputFiles[0].text);
  const m = await import(pathToFileURL(file).href);
  L = m.L; h = m.createElement; html = el => m.renderToStaticMarkup(el);
});

test('the loading region is aria-busy and tells screen readers what is loading, once', () => {
  const out = html(h(L.Loading, { label: 'your dashboard' }, h(L.Bone, { w: 100, h: 20 })));
  assert.match(out, /^<div class="sk-region " aria-busy="true" data-loading="">/);
  assert.match(out, /<span class="sk-vh" role="status">Loading your dashboard…<\/span>/);
  assert.equal((out.match(/role="status"/g) || []).length, 1, 'one status line');
  assert.doesNotMatch(out, /Still loading/, 'the slow note waits ten seconds');
  assert.equal(L.SLOW_MS, 10000);
  assert.equal(L.SLOW_TEXT, 'Still loading… check your connection.');
});

test('bones are hidden from screen readers and reserve the size of what they stand for', () => {
  const bone = html(h(L.Bone, { w: 120, h: 36, className: 'sk-btn' }));
  assert.match(bone, /class="sk sk-btn"/);
  assert.match(bone, /aria-hidden="true"/);
  assert.match(bone, /width:120px;height:36px/);
  const text = html(h('h1', null, h(L.Text, { w: '40%' })));
  assert.match(text, /<h1><span class="sk sk-t" aria-hidden="true" style="width:40%"><\/span><\/h1>/, 'a text bone sits inside the real line, which keeps its height');
  // Table cells shrink to their content, so percentages become fixed widths there.
  const cells = html(h('div', null, ...L.boneCells(['70%', ['80%', '50%'], ''])));
  assert.match(cells, /width:7em/); assert.match(cells, /width:8em/); assert.match(cells, /width:5em/);
});

test('the pulse is opacity only and stops for anyone who asks for reduced motion', () => {
  const css = readFileSync('web/loading.css', 'utf8');
  assert.match(css, /\.sk \{[^}]*animation: sk-pulse/);
  const frames = css.match(/@keyframes sk-pulse \{([^@]*?)\}\s*\n/)[1];
  assert.match(frames, /opacity/);
  assert.doesNotMatch(frames, /transform|translate|background-position|scale/, 'no shimmer sweep, no movement');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.sk \{ animation: none; \}/);
  // Colours come from tokens (web/theme.css), never hex in the stylesheet.
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /#[0-9a-f]{3,8}\b/i);
  assert.match(readFileSync('web/theme.css', 'utf8'), /--rw-skeleton: #/);
  // The slow-load note floats over the page, so showing it moves nothing.
  assert.match(css, /\.sk-slow \{ position: fixed;/);
});

test('a waiting button keeps its width: both labels share one cell and only one is read', () => {
  const idle = html(h(L.Pending, { busy: false, pending: 'Saving…' }, 'Save changes'));
  assert.equal(idle, '<span class="sk-pending"><span>Save changes</span><span aria-hidden="true">Saving…</span></span>');
  const busy = html(h(L.Pending, { busy: true, pending: 'Saving…' }, 'Save changes'));
  assert.equal(busy, '<span class="sk-pending" data-busy=""><span aria-hidden="true">Save changes</span><span>Saving…</span></span>');
  const css = readFileSync('web/loading.css', 'utf8');
  assert.match(css, /\.sk-pending > \* \{ grid-area: 1 \/ 1; \}/);
});

test('a failed load keeps the screen\'s own error and offers Try again', () => {
  const out = html(h(L.Failed, { onRetry: () => {} }, h('p', { className: 'ad-err', role: 'alert' }, 'Payments could not load.')));
  assert.match(out, /Payments could not load\./);
  assert.match(out, /<button[^>]*>.*Try again.*<\/button>/s);
});

// The guard: every screen that waits for data shows a skeleton (web/loading.jsx), never a bare text line.
const SOURCES = [...readdirSync('web', { recursive: true }).filter(f => /\.jsx$/.test(f)).map(f => `web/${f}`), ...readdirSync('public').filter(f => f.endsWith('.html')).map(f => `public/${f}`)];
const BARE = [
  [/className="loading"/, 'the old .loading paragraph'],
  [/<p[^>]*>\s*(Loading|Checking|Finding|Recording|One moment)[^<{]*…\s*<\/p>/, 'a "Loading…" paragraph'],
  [/<p[^>]*>\{?[^<]*'(Loading|One moment)[^']*…'/, 'a "Loading…" text as a paragraph'],
  [/empty=\{[^}]*'Loading/, 'a table whose empty text says Loading'],
  [/\|\| 'Loading…'/, 'a fallback Loading… text'],
];
test('no screen still shows a bare "Loading…" line', () => {
  const bad = [];
  for (const f of SOURCES) {
    // The page shell before the script runs keeps one visually hidden status for screen readers.
    const src = readFileSync(f, 'utf8').replace(/<p style="position:absolute;width:1px;height:1px;[^"]*">Loading RentWatch…<\/p>/, '');
    for (const [re, what] of BARE) if (re.test(src)) bad.push(`${f}: ${what}`);
  }
  assert.deepEqual(bad, []);
});

test('the guard would catch the old loading lines', () => {
  const old = ['<p className="loading">Loading bookings…</p>', '<p className="ad-muted" style={{ padding: 24 }}>Loading…</p>', '<p>{err || \'Loading…\'}</p>',
    '<DataTable empty={st.loading ? \'Loading\\u2026\' : \'Nothing\'} />', '<p>One moment…</p>'];
  for (const s of old) assert.ok(BARE.some(([re]) => re.test(s)), s);
});

test('every screen that loads its own data has a loading region', () => {
  const uses = f => readFileSync(f, 'utf8');
  for (const [f, label] of [
    ['web/App.jsx', 'RentWatch'], ['web/dashboard.jsx', 'your dashboard'], ['web/bookings.jsx', 'bookings'], ['web/wallet.jsx', 'payments'],
    ['web/settings.jsx', 'the activity log'], ['web/verification.jsx', 'the verification report'], ['web/lettings.jsx', 'your applications'],
    ['web/site/RentSpace.jsx', 'homes to rent'], ['web/admin/sections/dashboard.jsx', 'the dashboard'], ['web/admin/sections/system.jsx', 'service health'], ['web/admin/sections/support.jsx', 'the conversation'], ['web/admin/shared.jsx', 'the case'],
    ['web/admin/sections/support.jsx', 'approvals'], ['web/develop/Develop.jsx', 'your projects'], ['web/develop/project.jsx', 'the project'], ['web/invest/Invest.jsx', 'your sample portfolio'],
  ]) assert.match(uses(f), new RegExp(`label="${label.replace(/'/g, "'")}"`), `${f} shows a skeleton for ${label}`);
  // The start-up shell: the navigation's skeleton and the page being opened, for the role that last signed in.
  const app = uses('web/App.jsx');
  assert.match(app, /<SideSkeleton role=\{shell\}/);
  assert.match(app, /<ViewSkeleton role=\{shell\} ui=\{ui\} \/>/);
  assert.match(app, /<AuthSkeleton \/>/);
});
