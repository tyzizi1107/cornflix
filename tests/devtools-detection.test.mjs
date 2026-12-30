import test from 'node:test';
import assert from 'node:assert/strict';
import { isDevToolsShortcut, hasDockedToolsSignal } from '../src/lib/devtools-detection.mjs';

const normal = { outerWidth: 1440, outerHeight: 900, innerWidth: 1440, innerHeight: 780, desktop: true, fullscreen: false, scale: 1 };

test('raccourcis de développement usuels Windows/Linux et Mac', () => {
  assert.equal(isDevToolsShortcut({ key: 'F12' }), true);
  for (const key of ['I', 'J', 'C', 'K']) {
    assert.equal(isDevToolsShortcut({ key, ctrlKey: true, shiftKey: true }), true);
    assert.equal(isDevToolsShortcut({ key, metaKey: true, altKey: true }), true);
  }
  for (const key of ['c', 'v', 'f', 'r', 's', 'F5']) assert.equal(isDevToolsShortcut({ key, ctrlKey: true }), false);
  assert.equal(isDevToolsShortcut({ key: 'I', ctrlKey: true, shiftKey: true, altKey: true }), false);
});

test('signal possible de panneau latéral ou inférieur sur ordinateur', () => {
  assert.equal(hasDockedToolsSignal(normal), false);
  assert.equal(hasDockedToolsSignal({ ...normal, innerWidth: 1110 }), true);
  assert.equal(hasDockedToolsSignal({ ...normal, innerHeight: 470 }), true);
  assert.equal(hasDockedToolsSignal({ ...normal, innerWidth: 1300 }), false);
});

test('ignore les cas ambigus : mobile, zoom, plein écran et dimensions manquantes', () => {
  const docked = { ...normal, innerWidth: 1050 };
  assert.equal(hasDockedToolsSignal({ ...docked, desktop: false }), false);
  assert.equal(hasDockedToolsSignal({ ...docked, fullscreen: true }), false);
  assert.equal(hasDockedToolsSignal({ ...docked, scale: 1.25 }), false);
  assert.equal(hasDockedToolsSignal({ ...docked, innerHeight: 500 }), false);
  assert.equal(hasDockedToolsSignal({ ...docked, outerWidth: 0 }), false);
});

test('la destination de retour reste interne et évite la page de blocage', async () => {
  const { safeReturnPath, WARNING_PATH } = await import('../src/lib/devtools-detection.mjs');
  const origin = 'https://cornflix.example';
  assert.equal(safeReturnPath('/regarder/tv-1/saison-1/2?lang=vf#player', origin), '/regarder/tv-1/saison-1/2?lang=vf#player');
  for (const unsafe of [null, '//example.org', '/\\example.org', 'https://example.org/', WARNING_PATH, WARNING_PATH + '?x=1', '/development/warning.mjs']) {
    assert.equal(safeReturnPath(unsafe, origin), '/');
  }
});
