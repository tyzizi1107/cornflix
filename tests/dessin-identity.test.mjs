import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compatibleDessinSlug, sameDessinPage } from '../src/lib/providers/dessin-identity.mjs';

test('Johnny Test : les deux adaptations ont des identifiants distincts', () => {
  assert.equal(compatibleDessinSlug('1769-johnny-test', 1769), true);
  assert.equal(compatibleDessinSlug('127753-johnny-test', 1769), false);
  assert.equal(compatibleDessinSlug('127753-johnny-test', 127753), true);
});
test('refuse redirections vers une autre adaptation ou un autre épisode', () => {
  const requested = 'https://dessinanime.cc/tv/1769-johnny-test/2/18';
  assert.equal(sameDessinPage(requested, 'https://dessinanime.cc/tv/127753-johnny-test/2/18'), false);
  assert.equal(sameDessinPage(requested, 'https://dessinanime.cc/tv/1769-johnny-test/2/1'), false);
  assert.equal(sameDessinPage(requested, 'https://dessinanime.cc/tv/1769-johnny-test/2/18/'), true);
  assert.equal(sameDessinPage(requested, 'https://dessinanime.cc/tv/1769-johnny-test-original/2/18'), true);
});
