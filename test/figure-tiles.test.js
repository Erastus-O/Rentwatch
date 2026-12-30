// Founder decision (30 Dec 2026), on the CTO's advice: the big value in a figure tile is always a figure; words go in
// the label or the subtitle underneath. This guard reads every figure tile on the platform (landlord app Figs, staff and
// developer Tiles, and raw .ad-kpis tiles) and fails if a word or sentence is used as the big value.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const WORDS = ['Not set up', 'Not set', 'Not verified', 'Not cleared', 'No change', 'No growth rate yet', 'Nothing yet', 'None', 'N/A',
  'Unknown', 'No data', 'Balanced', 'Check', 'On (stub)', 'Off', 'Paused', 'Normal', 'Read-only', 'Active', 'Free trial'];

const files = readdirSync('web', { recursive: true }).filter(f => /\.jsx$/.test(f)).map(f => `web/${f}`);

// The source of each tile group: from the opening tag to the end of its items (`]} />`), or the whole .ad-kpis row.
function tileBlocks(src) {
  const out = [];
  for (const open of ['<Figs items={', '<Tiles items={']) {
    let i = src.indexOf(open);
    while (i >= 0) { const end = src.indexOf('} />', i); out.push(src.slice(i, end + 4)); i = src.indexOf(open, end); }
  }
  for (const m of src.matchAll(/<div className="ad-kpis">[\s\S]*?<\/div>\s*<\/div>\s*(?:\)|<\/>|\n\s*<(?!div))/g)) out.push(m[0]);
  return out;
}
// A value is the first entry of a tile item (`['Word', 'Label'`) or the content of a <b> in raw markup.
const valueWords = block => [
  ...[...block.matchAll(/\[\s*'([^']+)'\s*,\s*'/g)].map(m => m[1]),
  ...[...block.matchAll(/[?:]\s*'([^']+)'\s*(?=[:,\]])/g)].map(m => m[1]),
  ...[...block.matchAll(/<b[^>]*>([^<{]+)<\/b>/g)].map(m => m[1].trim()),
];

test('figure tiles show a figure, never a word, as the big value', () => {
  const bad = [];
  for (const f of files) for (const block of tileBlocks(readFileSync(f, 'utf8')))
    for (const w of valueWords(block)) if (WORDS.includes(w)) bad.push(`${f}: '${w}'`);
  assert.deepEqual(bad, []);
});

test('the guard finds the tiles it is meant to read', () => {
  const all = files.flatMap(f => tileBlocks(readFileSync(f, 'utf8')));
  assert.ok(all.length >= 25, `only ${all.length} tile groups found`);
  // And it would catch the old dashboard and admin tiles.
  assert.deepEqual(valueWords(`<Figs items={[K.on ? [gbp(1), 'Money'] : ['Not set up', 'Rent collection', false, 'x']]} />`), ['Not set up']);
  assert.deepEqual(valueWords(`<Tiles items={[[t.paused ? 'Paused' : 'Normal', 'Contact']]} />`).sort(), ['Normal', 'Paused']);
});

test('admin tiles take a subtitle, and states go in a facts list', () => {
  const shared = readFileSync('web/admin/shared.jsx', 'utf8');
  assert.match(shared, /export const Tiles = \(\{ items \}\) => .*\(\[v, l, bad, sub\]\).*\{sub && <small>\{sub\}<\/small>\}/);
  assert.match(shared, /export const Facts = /);
  for (const f of ['web/admin/workspaces.jsx', 'web/admin/lettings.jsx']) assert.doesNotMatch(readFileSync(f, 'utf8'), /^const Tiles = /m, `${f} uses the shared Tiles`);
});
