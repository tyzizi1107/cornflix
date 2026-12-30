import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDmcaReport } from '../src/lib/dmca-validation.mjs';

const input = { name: 'Ayant droit', email: 'contact@example.org', organization: 'Exemple', category: 'copyright', role: 'owner', contentUrl: 'https://example.org/film/42\nhttps://example.org/anime/11', work: 'Œuvre de test', message: 'Demande de vérification du contenu référencé.', signature: 'Ayant droit', confirmed: true, goodFaith: true };
test('enregistre les données attendues, plusieurs liens et les déclarations, sans écrasement du statut', () => {
  const result = parseDmcaReport({ ...input, status: 'reviewed', name: ' Ayant droit ' });
  assert.equal(result.name, input.name);
  assert.equal(result.contentUrl, 'https://example.org/film/42');
  assert.deepEqual(result.contentUrls, input.contentUrl.split('\n'));
  assert.equal(result.signature, input.signature);
  assert.equal(result.confirmed, true);
  assert.equal(result.goodFaith, true);
  assert.equal(result.status, undefined);
});
test('rejette les demandes incomplètes, les URL non HTTP et les confirmations absentes', () => {
  for (const change of [{confirmed:false}, {goodFaith:false}, {email:'invalide'}, {contentUrl:'javascript:alert(1)'}, {contentUrl:'https://user:pass@example.org/page'}, {message:'x'}, {work:'x'.repeat(501)}, {signature:''}, {role:'other'}, {category:'unknown'}, {contentUrl:Array(11).fill('https://example.org').join('\n')}]) {
    assert.equal(parseDmcaReport({...input,...change}), null);
  }
});
test('le suivi peut préciser la référence antérieure et ne demande pas une qualité d’ayant droit', () => {
  const result = parseDmcaReport({...input, category:'followup', role:undefined, previousReference:'abc-123'});
  assert.equal(result.category, 'followup');
  assert.equal(result.role, null);
  assert.equal(result.previousReference, 'abc-123');
});
test('le footer pointe vers la page CornFlix et ne contient plus les cartes', () => {
  const source = readFileSync(new URL('../src/components/site-footer.tsx',import.meta.url), 'utf8');
  assert.match(source, /href="\/dmca"/);
  assert.doesNotMatch(source, /miaw\.tv\/dmca|FeatureLink/);
});
