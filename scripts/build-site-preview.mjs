// Builds the public website as one self-contained HTML file with inline JS and CSS.
// Output: dist/site/index.html and dist/site/images/ (publish both). Its sign-up and demo links open the clickable demo
// (set RW_APP_URL to point them elsewhere). Not part of the production app.
import * as esbuild from 'esbuild';
import { heldBack } from '../src/shared/release.js';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createApp } from '../src/server/app.js';

// The preview has no server, so it carries a snapshot of the demo's live adverts for its Homes to rent section.
// Always a throwaway in-memory database, whatever DATABASE_URL the build environment has.
const demoApp = createApp({ dispatchDelayMs: 60e3, database: {}, dbFile: ':memory:' });
await demoApp.seed();
const homes = demoApp.deps.market.publicHomes();
const slots = Object.fromEntries(homes.filter(h => h.openViewings).map(h => [h.id, demoApp.deps.market.freeSlots(h.id)]));
demoApp.close();

// RW_SITE_LIVE=1 (the production website on Vercel): no demo snapshot, so the homes list and every form use the live
// public API, which the website project serves from the same database as the app.
const LIVE = process.env.RW_SITE_LIVE === '1';
// The clickable demo ("Try the live demo"). The app buttons open the real app on the live website and the demo in
// previews (staging and the artifact), unless RW_APP_URL says otherwise.
const DEMO_URL = process.env.RW_DEMO_URL || 'https://claude.ai/artifact/3cQJbRBAjzL7qypxSzKiYh';
const APP_URL = process.env.RW_APP_URL || (LIVE ? 'https://app.rentwatch.org.uk/app' : DEMO_URL);
const r = await esbuild.build({
  entryPoints: ['web/site/main.jsx'], bundle: true, format: 'iife', jsx: 'automatic', minify: true, write: false,
  outdir: 'dist/site', target: ['es2022'], loader: { '.md': 'text' },
  define: { 'process.env.NODE_ENV': '"production"', __RW_APP_URL__: JSON.stringify(APP_URL), __RW_DEMO_URL__: JSON.stringify(DEMO_URL), __RW_HOLD_BACK__: JSON.stringify([...heldBack(process.env.RW_HOLD_BACK)]) },
});
const js = r.outputFiles.find(f => f.path.endsWith('.js')).text.replace(/<\/script/gi, '<\\/script');
const css = r.outputFiles.find(f => f.path.endsWith('.css')).text.replace(/<\/style/gi, '<\\/style');
const html = `<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>RentWatch</title>
<meta name="claude:search" content="Marketing website for RentWatch, a shared rent account for small private landlords in England and their tenants. Pink hero band, one-account diagram, landlord and tenant tabs, feature grid, flat pricing and a closing call to action. Light, airy layout with hairline cards and pastel product mock-ups.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>${css}</style>
</head>
<body id="top">
<div id="root"></div>
${LIVE ? '' : `<script>window.__RW_HOMES__ = ${JSON.stringify(homes).replace(/</g, '\\u003c')};</script>
<script>window.__RW_SLOTS__ = ${JSON.stringify(slots).replace(/</g, '\\u003c')};</script>`}
<script>${js}</script>
</body>
</html>
`;
mkdirSync('dist/site', { recursive: true });
writeFileSync('dist/site/index.html', html);
writeFileSync('dist/site/start.html', html); // the onboarding's own page (rentwatch.org.uk/start)
mkdirSync('dist/site/images', { recursive: true });
copyFileSync('public/images/hero.jpg', 'dist/site/images/hero.jpg');
// Email images (logo and header art) are loaded by email clients from https://rentwatch.org.uk/images/email/.
mkdirSync('dist/site/images/email', { recursive: true });
for (const f of ['rentwatch-logo.png', 'header-art.png']) copyFileSync('public/images/email/' + f, 'dist/site/images/email/' + f);
console.log('dist/site/index.html', (html.length / 1024).toFixed(0), 'KB');
