// The published legal documents (web/site/legal/*.md), the renderer that shows them, and the terms version that
// sign-up records.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { start } from './helpers.js';
import { TERMS_VERSION } from '../src/shared/domain.js';
import { parse, render, headings, slug } from '../web/site/markdown.js';

const DOCS = ['terms', 'privacy', 'cookies'];
// Terms and privacy are 0.8 (release v0.8, admin Inventory & repairs: staff handle inventory and repair bookings, the
// fulfilment purpose, full refund when RentWatch cancels; v0.7 was admin Phase 1); the cookies notice stays 0.5 (no new cookies or storage for customers). Dated 31 December 2026, the planned release day:
// if the release moves, change every date together (web/site/legal/*.md, web/access.jsx and DATE below).
const VERSION = { terms: '0.8', privacy: '0.8', cookies: '0.5' };
const DATE = '31 December 2026';
const text = name => readFileSync(new URL(`../web/site/legal/${name}.md`, import.meta.url), 'utf8');
const html = (src, prefix) => renderToStaticMarkup(render(parse(src, prefix)));

let env;
before(async () => { env = await start(); });
after(() => env.close());

test('sign-up records acceptance of terms version 0.8', async () => {
  assert.equal(TERMS_VERSION, '0.8');
  const c = env.client();
  assert.equal((await c.post('/api/auth/signup', { name: 'Lee Terms', email: 'lee.terms@example.com', password: 'long-password-1', terms: true, privacy: true })).status, 200);
  assert.equal(env.app.deps.db.get('SELECT terms_version FROM users WHERE email = ?', 'lee.terms@example.com').terms_version, '0.8');
});

test('the published documents carry their version, say they are a pilot, and carry only public text', () => {
  for (const d of DOCS) {
    const t = text(d);
    assert.match(t, /^# /, `${d} starts with its title`);
    assert.ok(t.includes(`Version ${VERSION[d]} · Last updated ${DATE}`), d);
    assert.match(t, /\*\*Pilot notice:\*\*[^\n]*still being finalised/, d);
    assert.doesNotMatch(t, /Internal notes|Public text|Prepared by an AI|Do not copy|not legal advice/i, `${d} has no internal notes`);
    for (const email of t.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || []) assert.match(email, /@rentwatch\.org\.uk$/, `${d}: ${email}`);
    assert.doesNotMatch(t, /sk_(test|live)_|whsec_|pk_(test|live)_|xkeysib-|postgres(ql)?:\/\//, `${d} has no keys`);
  }
});

test('the renderer builds headings with ids, lists, tables, emphasis and mail links', () => {
  const out = html(text('terms'), 'terms-');
  assert.match(out, /^<h1 id="terms-terms-of-use">Terms of use<\/h1>/);
  assert.match(out, /<h3 id="terms-1-who-we-are">1\. Who we are<\/h3>/);
  assert.match(out, /<p class="md-note"><strong>Pilot notice:<\/strong>/);
  assert.match(out, /<ul><li>/);
  assert.match(out, /<a href="mailto:support@rentwatch.org.uk">support@rentwatch.org.uk<\/a>/);
  assert.match(out, /<mark class="md-open" title="Being finalised">\[LEGAL ENTITY NAME\]<\/mark>/, 'open items show exactly as written');
  assert.match(out, /<mark class="md-open" title="Being finalised">\[VAT NUMBER, if registered\.\]<\/mark>/);
  const cookies = html(text('cookies'), 'cookies-');
  assert.match(cookies, /<table><thead><tr><th scope="col">Name<\/th>/);
  assert.match(cookies, /<td>rw_saved_homes<\/td>/, 'underscores inside words are not emphasis');
  const toc = headings(parse(text('terms'), 'terms-'), [2, 3]);
  assert.ok(toc.length > 40 && toc[0].level === 2 && toc.some(h => h.id === 'terms-b1-plans-and-prices'));
  assert.equal(new Set(toc.map(h => h.id)).size, toc.length, 'ids are unique');
  assert.equal(slug("Who's who: A & B"), 'whos-who-a-b');
});

test('the renderer never passes HTML or unsafe links through', () => {
  const out = html('# T <img src=x onerror=alert(1)>\n\nHi <script>alert(1)</script> [bad](javascript:alert(1)) [ok](https://example.org) *it* **b**\n\n| a | <b>x</b> |\n|---|---|\n| 1 | 2 |', 'x-');
  assert.doesNotMatch(out, /<script|<img|<b>x/);
  assert.match(out, /&lt;script&gt;/);
  assert.doesNotMatch(out, /href="javascript/);
  assert.match(out, /\[bad\]\(javascript:alert\(1\)\)/, 'an unsafe link stays as text');
  assert.match(out, /<a href="https:\/\/example.org" target="_blank" rel="noopener noreferrer">ok<\/a>/);
  assert.match(out, /<em>it<\/em> <strong>b<\/strong>/);
});

test('the tenant\'s "Is this you?" acceptance line confirms 18 or over (terms A4; CLO go-live check C3, 30 Dec 2026)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../web/access.jsx', import.meta.url), 'utf8');
  const isThisYou = src.slice(src.indexOf('title="Is this you?"'), src.indexOf('title="Is this you?"') + 1500);
  assert.match(isThisYou, /you confirm you are 18 or over, accept the/);
});

test('the privacy notice names every staff purpose the tenant can see in their audit log (admin Phase 1; CLO, 31 Dec 2026)', async () => {
  const { PURPOSES, WINDOW_MS } = await import('../src/server/admin/privacy.js');
  const { STAFF_LABEL } = await import('../src/server/views.js');
  const t = text('privacy');
  for (const label of Object.values(PURPOSES)) assert.ok(t.includes(label), `privacy notice names the purpose "${label}"`);
  assert.equal(WINDOW_MS, 30 * 60e3);
  assert.ok(t.includes('That access ends after 30 minutes'));
  assert.ok(t.includes(`"${STAFF_LABEL}", with the reason, for example "Opened your details (${PURPOSES.customer_request})"`));
  assert.match(t, /Support conversations with us[^\n]*not yet automatic/, 'support retention is stated as not yet automatic while the sweep is off');
});

test('the privacy notice and terms cover admin Inventory & repairs (fulfilment purpose, tenant view-log lines, refunds; CLO, 31 Dec 2026)', async () => {
  const { FULFIL_LABEL } = await import('../src/server/admin/privacy.js');
  const t = text('privacy'), terms = text('terms');
  assert.ok(t.includes(`or an ${FULFIL_LABEL} (with its reference)`), 'the fulfilment purpose is named among the staff purposes');
  assert.ok(t.includes(`"Opened your details (${FULFIL_LABEL})"`), 'the tenant view-log line for contact details');
  assert.ok(t.includes(`"Opened your repair photo (${FULFIL_LABEL})"`), 'the tenant view-log line for a repair photo');
  assert.match(t, /the tenant's only when the tenant is the one who lets the visitor in/);
  assert.match(terms, /No one will visit, and no real payment is taken\./, 'B7 still says nobody visits during the pilot');
  assert.match(terms, /If we cancel a booking, we refund what you paid for it in full, whatever the day\./);
  assert.match(terms, /If you cancel on the day of the visit, the fee for that visit is kept\./);
});
