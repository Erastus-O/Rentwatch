// Release batches: held-back areas are refused by path; everything else is untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heldBack, heldArea } from '../src/shared/release.js';

test('production holds back the developer and investor areas only', () => {
  const held = heldBack('developers, investors, nonsense');
  assert.deepEqual([...held].sort(), ['developers', 'investors']);
  for (const p of ['/develop', '/develop?x=1', '/build/develop.js', '/api/v1/dev/me', '/api/v1/access-requests', '/api/v1/access-requests/correction/info'])
    assert.equal(heldArea(p, held), 'developers', p);
  for (const p of ['/invest', '/invest?x=1', '/build/invest.css', '/api/v1/invest/session', '/api/public/investors'])
    assert.equal(heldArea(p, held), 'investors', p);
  for (const p of ['/', '/start', '/app', '/api/session', '/api/v1/onboarding', '/api/public/homes', '/api/public/partners', '/api/v1/ops/me', '/developers-guide', '/investigate'])
    assert.equal(heldArea(p, held), null, p);
});

test('nothing is held back when RW_HOLD_BACK is unset (staging and localhost)', () => {
  assert.equal(heldBack(undefined).size, 0);
  assert.equal(heldArea('/develop', heldBack('')), null);
});
