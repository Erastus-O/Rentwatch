// Bundles the React app and the public website into public/build. Run with --watch to rebuild on change.
import * as esbuild from 'esbuild';

const options = {
  entryPoints: { app: 'web/main.jsx', site: 'web/site/main.jsx' },
  bundle: true,
  outdir: 'public/build',
  format: 'esm',
  jsx: 'automatic',
  minify: !process.argv.includes('--dev'),
  sourcemap: process.argv.includes('--dev') ? 'linked' : false,
  target: ['es2022'],
  define: { 'process.env.NODE_ENV': JSON.stringify(process.argv.includes('--dev') ? 'development' : 'production') },
  logLevel: 'info',
  loader: { '.jpg': 'dataurl' },
};

if (process.argv.includes('--watch')) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
