import test from 'node:test';
import assert from 'node:assert/strict';
import {readMiawCataloguePage,readMiawDetailId,readAnimeSamaCards,readCatalogueSitemap,pickTmdbMatch} from '../src/lib/catalogue-import-parsers.mjs';
test('Miaw : reconstruit les fragments Next, déduplique et conserve les TMDB ID',()=>{
 const movie={kind:'movie',id:10,slug:'film-test',title:'Film & test',posterPath:null,year:2026,voteAverage:8};
 const series={kind:'series',id:10,slug:'serie-test',title:'Série test',year:2025};
 const raw=JSON.stringify([movie,movie,series]); const html=raw.match(/.{1,55}/g).map(part=>`<script>self.__next_f.push([1,${JSON.stringify(part)}])</script>`).join('');
 const rows=readMiawCataloguePage(html);assert.equal(rows.length,2);assert.deepEqual(rows.map(r=>[r.mediaType,r.tmdbId]),[['movie',10],['tv',10]]);
});
test('Anime-Sama : les scans seuls ne deviennent pas des films ou séries',()=>{
 const card=(slug,badge,title)=>`<div class="as-carte as-carte-oeuvre" data-url="/catalogue/${slug}/" data-nom="${title}"><span class="${badge}"></span></div>`;
 const result=readAnimeSamaCards(card('anime','as-badge-anime','Animé')+card('scan','as-badge-scan','Manga')+card('film','as-badge-film','Film'));
 assert.equal(result.count,3);assert.deepEqual(result.entries.map(r=>[r.slug,r.mediaType]),[['anime','tv'],['film','movie']]);
});
test('sitemap : respecte la source, sépare scans et titres vidéo, ignore les dates futures',()=>{
 const root='https://anime-sama.tv';const xml='<urlset><url><loc>'+root+'/catalogue/a/saison1/vostfr/</loc><lastmod>2026-01-02</lastmod></url><url><loc>'+root+'/catalogue/b/scan/vf/</loc></url><url><loc>https://autre.test/catalogue/c/saison1/vf/</loc></url><url><loc>'+root+'/catalogue/d/film/vf/</loc><lastmod>2099-01-01</lastmod></url></urlset>';
 const result=readCatalogueSitemap(xml,'anime-sama',root,Date.parse('2026-12-29'));assert.equal(result.entries.length,2);assert.equal(result.entries[0].sourceActivityAt.toISOString(),'2026-01-02T00:00:00.000Z');assert.equal(result.entries[1].sourceActivityAt,undefined);
 const index=readCatalogueSitemap('<sitemapindex><sitemap><loc>'+root+'/sitemap-1.xml</loc></sitemap><sitemap><loc>https://autre.test/s.xml</loc></sitemap></sitemapindex>','anime-sama',root);assert.deepEqual(index.urls,[root+'/sitemap-1.xml']);
});
test('TMDB : refuse les titres ambigus et les mauvaises années',()=>{
 const row={title:'Film test',slug:'film-test',mediaType:'movie',year:2025};const items=[{id:1,title:'Film test',release_date:'1999-01-01'},{id:2,title:'Film test',release_date:'2025-01-01'}];
 assert.equal(pickTmdbMatch(row,items),2);assert.equal(pickTmdbMatch({...row,year:null},items),null);assert.equal(pickTmdbMatch(row,[{id:3,title:'Film test 2',release_date:'2025-01-01'}]),null);
});
test('DessinAnime : sitemap, IDs TMDB dans les URLs, titres uniques et sans ID',()=>{
 const root='https://dessinanime.cc';
 const xml='<urlset>'+[
  `<url><loc>${root}/tv/336916-kat-sauvage</loc><lastmod>2026-12-01T10:00:00.000Z</lastmod></url>`,
  `<url><loc>${root}/movie/1187326-tad-lexplorateur-et-la-lampe-magique</loc></url>`,
  `<url><loc>${root}/tv/noddy-in-toyland</loc></url>`,
  `<url><loc>${root}/tv/337456-%E3%82%86%E3%81%86%E3%81%95%E3%82%93%E3%81%A1%EF%BC%81from-%E9%81%8A%E3%83%8F%E3%81%A1</loc></url>`,
  `<url><loc>${root}/dessins-animes/annees-70</loc></url>`,
  `<url><loc>${root}/catalogue</loc></url>`,
 ].join('')+'</urlset>';
 const result=readCatalogueSitemap(xml,'dessinanime',root,Date.parse('2026-12-30'));
 assert.equal(result.valid,true);
 assert.deepEqual(result.entries.map(r=>[r.source,r.mediaType,r.slug,r.tmdbId]),[
  ['dessinanime','tv','336916-kat-sauvage',336916],
  ['dessinanime','movie','1187326-tad-lexplorateur-et-la-lampe-magique',1187326],
  ['dessinanime','tv','noddy-in-toyland',undefined],
  ['dessinanime','tv','337456-ゆうさんち！from-遊ハち',337456],
 ]);
 assert.equal(result.entries[0].sourceActivityAt.toISOString(),'2026-12-01T10:00:00.000Z');
 assert.equal(result.entries[2].title,'Noddy In Toyland');
 assert.equal(result.entries[3].title,'ゆうさんち！From 遊ハち');
});
test('Miaw : sitemap recense les films /film/ ainsi que les séries',()=>{
 const root='https://miaw.tv';
 const xml='<urlset>'+['film/film-a','movies/film-b','series/serie-a','series/serie-a/saison-1','movies','film/film-a/extra'].map(path=>`<url><loc>${root}/${path}</loc></url>`).join('')+'</urlset>';
 assert.deepEqual(readCatalogueSitemap(xml,'miaw',root).entries.map(row=>[row.mediaType,row.slug]),[['movie','film-a'],['movie','film-b'],['tv','serie-a']]);
});
test('Miaw : le TMDB ID exact de la fiche exclut ceux des recommandations',()=>{
 const raw=JSON.stringify({recommendations:[{tmdbId:999,kind:'movie'}],target:{kind:'movie',tmdbId:42}});
 const html=`<script>self.__next_f.push([1,${JSON.stringify(raw)}])</script>`;
 assert.equal(readMiawDetailId(html,'movie'),42);
 assert.equal(readMiawDetailId(html,'tv'),null);
 assert.equal(readMiawDetailId('{"recommendations":[{"kind":"movie","tmdbId":999}]}','movie'),null);
 assert.equal(readMiawDetailId('{"target":{"kind":"movie","tmdbId":1}} {"target":{"kind":"movie","tmdbId":2}}','movie'),null);
});
