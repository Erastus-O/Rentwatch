// Vercel build for all three projects (RW_SURFACE = site | app | admin). Output goes to dist/vercel.
//   site:  the static website preview (as before).
//   app, admin: build the client bundles into public/build (the server function serves them); the static output is
//   empty so every request reaches the function.
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';

const surface = process.env.RW_SURFACE || 'site';
const run = cmd => execSync(cmd, { stdio: 'inherit' });
rmSync('dist/vercel', { recursive: true, force: true });
mkdirSync('dist/vercel', { recursive: true });
if (surface === 'site') {
  // Production: the live website, whose forms reach the public API. Previews (staging) keep the self-contained demo.
  // Production and the staging branch build the live website; other previews keep the self-contained demo.
  const live = process.env.VERCEL_ENV === 'production' || process.env.VERCEL_GIT_COMMIT_REF === 'staging';
  execSync('npm run build:site-preview', { stdio: 'inherit', env: { ...process.env, ...(live ? { RW_SITE_LIVE: '1' } : {}) } });
  cpSync('dist/site', 'dist/vercel', { recursive: true });
  run('npm run build'); // client bundles in public/build, for the developer workspace the website also serves
} else if (surface === 'app' || surface === 'admin') {
  run('npm run build');
  writeFileSync('dist/vercel/.keep', '');
} else {
  throw new Error(`Unknown RW_SURFACE "${surface}".`);
}
console.log(`Built the ${surface} surface.`);
