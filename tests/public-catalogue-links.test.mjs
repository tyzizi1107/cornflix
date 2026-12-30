import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const source=readFileSync(new URL('../src/lib/anime-types.ts',import.meta.url),'utf8');
const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}});
const {detailHref,publicDetailLookupId,classifyMediaType}=await import('data:text/javascript;base64,'+Buffer.from(outputText).toString('base64'));
test('les URL contiennent le vrai identifiant TMDB et distinguent les trois catégories',()=>{
 assert.equal(detailHref('movie-123','film'),'/film/123');
 assert.equal(detailHref('tv-123','serie'),'/serie/123');
 assert.equal(detailHref('tv-123','anime'),'/anime/123');
 assert.equal(publicDetailLookupId('123','film'),'movie-123');
 assert.equal(publicDetailLookupId('123','serie'),'tv-123');
 assert.equal(publicDetailLookupId('123','anime'),'tv-123');
 assert.equal(publicDetailLookupId('movie-123','film'),'movie-123');
 assert.equal(detailHref('anime-sama-mon-titre','anime'),'/anime/anime-sama-mon-titre');
 assert.equal(classifyMediaType('movie',['Animation']),'film');
 assert.equal(classifyMediaType('tv',['Animation']),'anime');
});
