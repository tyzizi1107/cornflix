import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const modules = new Map();
function load(name) {
  if (modules.has(name)) return modules.get(name).exports;
  const module = { exports: {} }; modules.set(name, module);
  const text = readFileSync(new URL(`../src/lib/${name}.ts`, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  new Function('module', 'exports', 'require', outputText)(module, module.exports, path => path.startsWith('./') ? load(path.slice(2)) : require(path));
  return module.exports;
}
const { parseLayout, normalizeHomeLayout } = load('home-editor');
const { resolveCardDisplay, parseCardDisplay } = load('card-display');
const custom = { format: 'landscape', width: 500, height: 282 };
const layout = { hero: [], shelves: [{ id: 'selection', title: 'Sélection', ids: ['tv-1'], enabled: true }], sections: [{ id: 'continueWatching', enabled: true, display: custom }, { id: 'shelf:selection', enabled: true, display: { format: 'portrait', width: 200, height: 310 } }] };
test('les anciennes rubriques reçoivent des dimensions cohérentes sans modification des données', () => {
  const old = normalizeHomeLayout({ hero: [], shelves: [] });
  assert.equal(old.sections[0].display, undefined);
  assert.deepEqual(resolveCardDisplay('continueWatching'), { format: 'landscape', width: 440, height: 248 });
  assert.deepEqual(resolveCardDisplay('recentAnime'), { format: 'portrait', width: 250, height: 375 });
});
test('la publication conserve les dimensions des rubriques et des sélections personnalisées', () => {
  const saved = parseLayout(layout);
  assert.ok(saved);
  assert.deepEqual(saved.sections.find(s => s.id === 'continueWatching').display, custom);
  const reloaded = normalizeHomeLayout(saved);
  assert.deepEqual(reloaded.sections.find(s => s.id === 'shelf:selection').display, { format: 'portrait', width: 200, height: 310 });
});
test('les formats et tailles invalides ne peuvent pas être publiés', () => {
  for (const invalid of [{ ...custom, width: 9999 }, { ...custom, height: 0 }, { ...custom, format: 'square' }, { ...custom, width: 250.5 }]) {
    assert.equal(parseCardDisplay(invalid), null);
    assert.equal(parseLayout({ ...layout, sections: [{ id: 'recentAnime', enabled: true, display: invalid }] }), null);
    assert.deepEqual(resolveCardDisplay('recentAnime', invalid), { format: 'portrait', width: 250, height: 375 });
  }
});
