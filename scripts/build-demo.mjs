// Builds a single self-contained HTML page that runs the real server and client in the browser.
// Output: dist/demo/index.html. Used for the clickable demo link; not part of the production app.
import * as esbuild from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const shim = p => fileURLToPath(new URL('../web/demo/shims/' + p, import.meta.url));
const node = shim('node.js'), crypto = shim('crypto.js');
const r = await esbuild.build({
  entryPoints: ['web/demo/main.jsx'], bundle: true, loader: { '.md': 'text', '.png': 'dataurl', '.jpg': 'dataurl' }, write: false, outdir: 'out', format: 'iife', jsx: 'automatic',
  minify: true, target: ['es2022'], platform: 'browser', logLevel: 'warning',
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.url': '"file:///demo/src/server/app.js"', __RW_BROWSER_DEMO__: 'true' },
  alias: {
    'node:sqlite': shim('sqlite.js'), 'node:crypto': crypto, crypto,
    'node:fs': node, 'node:fs/promises': node, fs: node, 'node:path': node, path: node,
    'node:url': node, 'node:util': node, 'node:http': node,
  },
  inject: [shim('buffer-global.js')],
});
const js = r.outputFiles.find(f => f.path.endsWith('.js')).text.replace(/<\/script/gi, '<\\/script');
const css = r.outputFiles.find(f => f.path.endsWith('.css')).text.replace(/<\/style/gi, '<\\/style');
const html = `<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>RentWatch demo</title>
<meta name="claude:search" content="Clickable demo of RentWatch, a rent account and arrears tool for small private landlords in England. Sign in as a landlord or tenant to record receipts, review holds, agree repayment plans and walk through possession steps. Clean app interface with cards, tabs, tables and dialogs, using fictional Leeds data.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>${css}</style>
</head>
<body>
<div id="root"><p style="padding:24px;font-family:sans-serif">Starting the RentWatch demo…</p></div>
<script>${js}</script>
</body>
</html>
`;
mkdirSync('dist/demo', { recursive: true });
writeFileSync('dist/demo/index.html', html);
console.log('dist/demo/index.html', (html.length / 1024 / 1024).toFixed(2), 'MB');
