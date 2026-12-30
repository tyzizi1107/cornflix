import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeResumeProgress } from '../src/lib/resume-progress-merge.mjs';
import { readFileSync } from 'node:fs';

const entry = (updatedAt, position) => ({ updatedAt, position });
test('la reprise de la session conserve les dernières positions locales et serveur', () => {
  const local = { a: entry(3, 5), b: entry(4, 20), c: entry(1, 3) };
  const remote = { a: entry(5, 30), b: entry(2, 10), d: entry(3, 50) };
  const { merged, pending } = mergeResumeProgress(local, remote, { c: 2 });
  assert.deepEqual(merged, { a: remote.a, b: local.b, d: remote.d });
  assert.deepEqual(pending, [['b', local.b]]);
});
test('une ancienne suppression ne fait pas disparaître une lecture reprise ailleurs', () => {
  const local = { a: entry(1, 5) };
  const remote = { a: entry(5, 30) };
  assert.deepEqual(mergeResumeProgress(local, remote, { a: 2 }).merged, remote);
  assert.deepEqual(mergeResumeProgress(local, remote, { a: 6 }).merged, {});
});
test('écran initial monté, et reprise vidéo indépendante des données d’épisode', () => {
  const layout = readFileSync(new URL('../src/app/layout.tsx', import.meta.url), 'utf8');
  assert.match(layout, /<InitialLoadingScreen\s*\/>/);
  assert.match(layout, /__html: SPLASH_BOOT_SCRIPT/);
  const video = readFileSync(new URL('../src/components/continue-watching.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(video, /Promise\.all\(/);
  assert.match(video, /resume-video:/);
  assert.match(video, /resume-episode(?:-v\d+)?:/);
});

test('l’accueil ne précharge pas les lecteurs du carrousel sans intention de lecture', () => {
  const hero = readFileSync(new URL('../src/components/anime-detail-hero.tsx', import.meta.url), 'utf8');
  const preloader = readFileSync(new URL('../src/components/route-preloader.tsx', import.meta.url), 'utf8');
  assert.match(hero, /if \(!target \|\| loading \|\| featuredHref\) return/);
  assert.match(preloader, /if \(watch && !explicitWatchIntent\) return/);
  assert.match(preloader, /warmRef\.current\(href, event\.type === "pointerdown"\)/);
});
