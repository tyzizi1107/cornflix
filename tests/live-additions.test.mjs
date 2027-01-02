import test from 'node:test';
import assert from 'node:assert/strict';
import { readAnimeSamaRecent, readMiawRecent, updateRecentFeed, mergeRecentFeeds, mixVisibleAdditions, orderRecentAdditions } from '../src/lib/live-additions-parser.mjs';

const card = (slug, badge, title=slug, extras='') => `<div class="as-carte as-carte-oeuvre" data-url="/catalogue/${slug}/" data-nom="${title}" data-img="https://image.tmdb.org/t/p/w500/test.jpg"><div><span class="${badge}"></span>${extras}</div></div>`;
const anime = (slug) => ({source:'anime-sama', kind:'video', mediaType:'tv', slug, title:slug, poster:null, year:null});
const miaw = (slug) => ({source:'miaw', kind:'video', mediaType:'movie', slug, title:slug, poster:null, year:null});

test('Anime-Sama : seulement les derniers contenus, en distinguant vidéo et scan', () => {
  const html = `<div id="other">${card('outside','as-badge-anime')}</div><div id="containerSorties">${card('new-anime','as-badge-anime','Un &amp; Deux')}${card('new-webtoon','as-badge-webtoon','Webcomic','<img alt="VF"><img alt="VF">')}${card('new-film','as-badge-film')}</div>${card('not-recent','as-badge-anime')}`;
  const rows = readAnimeSamaRecent(html);
  assert.deepEqual(rows.map(row=>[row.slug,row.kind]),[['new-anime','video'],['new-webtoon','manga'],['new-film','video']]);
  assert.equal(rows[0].title,'Un & Deux');
  assert.deepEqual(rows[1].langs,['vf']);
  assert.equal(rows[2].mediaType,'movie');
  assert.equal(readAnimeSamaRecent('<div id="containerSorties"></div>'),null);
});

test('Miaw : sélectionne le rail récent et associe chaque identifiant TMDB exact', () => {
  const film = {kind:'movie',id:10,slug:'recent-film',title:'Film récent',year:2026};
  const series = {kind:'series',id:20,slug:'recent-series',title:'Série récente',year:2025};
  const outside = {kind:'movie',id:30,slug:'popular-film',title:'Film populaire',year:2026};
  const data = `<script>self.__next_f.push([1,${JSON.stringify(JSON.stringify([film,series,outside]))}])</script>`;
  const html = `<section aria-labelledby="popular-title"><a href="/film/popular-film">Populaire</a></section><section aria-labelledby="added-title"><a href="/film/recent-film"><img src="https://image.tmdb.org/t/p/w500/test.jpg"></a><a href="/series/recent-series">Série</a><a href="/catalogue">Voir tout</a></section>${data}`;
  assert.deepEqual(readMiawRecent(html).map(r=>[r.slug,r.mediaType,r.tmdbId]), [['recent-film','movie',10],['recent-series','tv',20]]);
  assert.equal(readMiawRecent(data),null);
});

test('une nouvelle entrée est datée à sa détection et non au premier relevé ; pas de doublon', () => {
  const previous=updateRecentFeed([], [anime('a'),anime('b')], 1000);
  assert.deepEqual(previous.map(r=>r.detectedAt),[0,0]);
  const next=updateRecentFeed(previous,[anime('c'),anime('a'),anime('c')],2000);
  assert.deepEqual(next.map(r=>[r.slug,r.detectedAt]),[['c',2000],['a',0]]);
  assert.deepEqual(updateRecentFeed(next,null,3000),next);
  assert.deepEqual(updateRecentFeed(next,[],3000),next);
  assert.deepEqual(updateRecentFeed(next,[anime('c'),anime('a')],3000),next);
});

test('fusion : mélange équitable au premier relevé, priorité aux nouvelles entrées détectées', () => {
  const a=updateRecentFeed([], [anime('a'),anime('b')], 1000);
  const b=updateRecentFeed([], [miaw('x'),miaw('y')], 1000);
  assert.deepEqual(mergeRecentFeeds(a,b).map(r=>r.slug),['a','x','b','y']);
  const next=updateRecentFeed(b,[miaw('z'),miaw('x'),miaw('y')],2000);
  assert.equal(mergeRecentFeeds(a,next)[0].slug,'z');
});


test('répartit les cartes restantes même si les premières fiches d’une source ont été filtrées', () => {
  const a=Array.from({length:19},(_,i)=>({...anime(`a${i}`),detectedAt:0}));
  const b=Array.from({length:10},(_,i)=>({...miaw(`b${i}`),detectedAt:i===0?1000:0}));
  const mixed=mixVisibleAdditions([...b,...a]);
  assert.equal(mixed[0].slug,'b0');
  assert.equal(mixed.length,29);
  assert.equal(new Set(mixed.map(r=>r.slug)).size,29);
  assert.deepEqual(mixed.filter(r=>r.source==='anime-sama').map(r=>r.slug),a.map(r=>r.slug));
  assert.deepEqual(mixed.filter(r=>r.source==='miaw').map(r=>r.slug),b.map(r=>r.slug));
  assert.ok(mixed.slice(0,6).some(r=>r.source==='anime-sama'));
  assert.ok(mixed.slice(-6).some(r=>r.source==='miaw'));
  assert.ok(!mixed.map(r=>r.source==='anime-sama'?'a':'b').join('').includes('aaaa'));
  assert.deepEqual(mixVisibleAdditions([...b,...a]),mixed);
  assert.deepEqual(mixVisibleAdditions(a),a);
  assert.deepEqual(mixVisibleAdditions([]),[]);
});

test('rail récent : limite 16 et ordre strict du plus récent au plus ancien', () => {
  const live = Array.from({length:30},(_,i)=>({source:i%2?'miaw':'anime-sama',detectedAt:1000-i*10,addition:{kind:'video',id:`live${i}`}}));
  const curated = [
    {source:'admin',detectedAt:1200,addition:{kind:'video',id:'manuel'}},
    {source:'demande',detectedAt:1150,addition:{kind:'video',id:'demande'}},
  ];
  const rows = orderRecentAdditions([...live,...curated], 16);
  assert.equal(rows.length, 16);
  assert.deepEqual(rows.map(r=>r.addition.id), ['manuel','demande','live0','live1','live2','live3','live4','live5','live6','live7','live8','live9','live10','live11','live12','live13']);
  assert.ok(rows.every((r,i)=>i===0 || r.detectedAt <= rows[i-1].detectedAt));
  const block = Array.from({length:10},(_,i)=>({source:'admin',detectedAt:2000-i,addition:{kind:'video',id:`a${i}`}}));
  const others = Array.from({length:10},(_,i)=>({source:'miaw',detectedAt:1000-i,addition:{kind:'video',id:`m${i}`}}));
  const strict = orderRecentAdditions([...block,...others], 16);
  assert.equal(strict.length, 16);
  assert.deepEqual(strict.slice(0,3).map(r=>r.addition.id), ['a0','a1','a2']);
  assert.equal(orderRecentAdditions(live, 0).length, 0);
  assert.equal(orderRecentAdditions([], 16).length, 0);
});
