import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
const source = readFileSync(new URL("../src/lib/manga-calendar-source.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { parseMangaPlanning } = await import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));
const week = "2026-12-28";
const stamp = i => Date.parse(week + "T01:00:00Z") / 1000 + (i - 1) * 86400;
const dateLabel = i => new Date(Date.parse(week + "T12:00:00Z") + i * 86400000).toISOString().slice(5,10).split("-").reverse().join("/");
const card = ({day=0, slug="test-manga", lang="vf", variant="scan", webcomic=false, time="?", state="", chapter="85"}={}) =>
  `<div class="as-carte as-carte-scan planning-card Scans ${state}" data-nom="Manga &amp; amis" data-lien="/catalogue/${slug}/${variant}/${lang}/" data-debut="${stamp(day)}" ${webcomic ? 'data-webtoon="1"' : ""}><a><img src="https://example.test/cover.webp"><span>Chapitre ${chapter}</span><span class="as-carte-temps">${time}</span></a></div>`;
const page = (rows, extra="") => '<div id="planningClass">' + Array.from({length:7},(_,i)=>`<div id="${i}" class="selectedRow"><h2>Jour</h2><p>${dateLabel(i)}</p>${rows[i]??""}</div>`).join("") + '</div><h2>Œuvres en cours sans jours fixes</h2>'+extra;
test("distingue scans et webcomics, langue, variante et heure inconnue",()=>{
  const results=parseMangaPlanning(page({0:card({webcomic:true,state:"pl-sorti"}), 2:card({day:2, lang:"va", variant:"scan-earth-game", time:"0h00"})}),week);
  assert.equal(results.length,2);
  assert.equal(results[0].entry.mediaType,"webcomic");
  assert.equal(results[0].entry.titre,"Manga & amis");
  assert.equal(results[0].entry.time,null);
  assert.equal(results[0].entry.disponible,true);
  assert.equal(results[1].entry.mediaType,"scan");
  assert.equal(results[1].entry.mangaVariant,"scan-earth-game");
  assert.equal(results[1].entry.mangaLang,"va");
  assert.equal(results[1].isVf,false);
  assert.equal(results[1].entry.time,null);
  assert.equal(results[1].entry.startMinutes,Number.MAX_SAFE_INTEGER);
  assert.equal(results[1].entry.affiche,null);
});
test("ignore doublons, mauvaise semaine, sorties non datées et animes",()=>{
  const html=page({0:card()+card()+card().replace("as-carte-scan","as-carte-anime")},card({day:6}));
  assert.equal(parseMangaPlanning(html,week).length,1);
  assert.throws(()=>parseMangaPlanning(html,"2027-01-04"),/Aucune sortie/);
  assert.throws(()=>parseMangaPlanning(card(),week),/incomplet/);
});

test("importe les épisodes du planning avec saison visible, VF et report sans horaire", async()=>{
  const {parseAnimeSamaPlanning} = await import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));
  const anime = (lang, label, state="") => `<div class="as-carte as-carte-anime planning-card" data-card-type="Anime" data-nom="Mon Anime" data-lien="/catalogue/mon-anime/saison12/${lang}/" data-etat-db="${state}" data-carte-langue="${lang.toUpperCase()}"><a><img src="https://example.test/cover.webp"><span>${label}</span><span class="as-carte-temps">14h15</span></a></div>`;
  const result = parseAnimeSamaPlanning(page({1:anime("vf","Saison 2 · Épisode 3")+anime("vostfr","S.2 · 4","Reporté")+card({day:1})}),week);
  assert.equal(result.length,3);
  assert.equal(result[0].entry.season,"Saison 2");
  assert.equal(result[0].entry.episode,"3");
  assert.equal(result[0].entry.releaseLang,"vf");
  assert.equal(result[0].entry.time,null);
  assert.equal(result[1].entry.reporte,true);
  assert.equal(result[1].entry.episode,"4");
  assert.equal(result[2].entry.mediaType,"scan");
});
