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
  outdir: 'dist/site', target: ['es2022'], loader: { '.md': 'text', '.png': 'dataurl', '.jpg': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"', __RW_APP_URL__: JSON.stringify(APP_URL), __RW_DEMO_URL__: JSON.stringify(DEMO_URL), __RW_HOLD_BACK__: JSON.stringify([...heldBack(process.env.RW_HOLD_BACK)]) },
});
const js = r.outputFiles.find(f => f.path.endsWith('.js')).text.replace(/<\/script/gi, '<\\/script');
const css = r.outputFiles.find(f => f.path.endsWith('.css')).text.replace(/<\/style/gi, '<\\/style');
const html = `<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" type="image/png" href="data:image/png;base64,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">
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
