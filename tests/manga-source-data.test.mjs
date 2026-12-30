import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
const source = readFileSync(new URL("../src/lib/manga-source-data.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { newlyDetectedChapters, recentMangaEntries, collectMangaSitemaps, mangaCataloguePageCount, mangaWatchBatch, mangaWatchTargets, mergeMangaCatalogue, createMangaSweep, advanceMangaSweep, MANGA_SWEEP_DELAY_MS } =
  await import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));

const root = "https://example.test/sitemap.xml";
const locs = (xml) => [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]);
const index = (urls) => "<sitemapindex>" + urls.map(url => "<sitemap><loc>" + url + "</loc></sitemap>").join("") + "</sitemapindex>";

test("parcourt plus de douze sous-sitemaps, index imbriqués et doublons", async () => {
  const urls = Array.from({length: 15}, (_, i) => "/sitemap-" + i + ".xml");
  const calls = [];
  const result = await collectMangaSitemaps(root, async (url) => {
    calls.push(url);
    const path = new URL(url).pathname;
    return {url, text: path === "/sitemap.xml" ? index([...urls, "/nested.xml", urls[0]]) :
      path === "/nested.xml" ? index(["/extra.xml", root]) :
      "<urlset><url><loc>" + url + "</loc></url></urlset>"};
  }, locs);
  assert.equal(result.documents, 16);
  assert.equal(result.failed, 0);
  assert.equal(new Set(calls).size, calls.length);
  assert.match(result.xml, /extra\.xml/);
});

test("signale un sous-sitemap indisponible et conserve les données valides", async () => {
  const result = await collectMangaSitemaps(root, async (url) => (
    url === root ? {url, text: index(["/ok.xml", "/missing.xml", "https://other.test/x"])} :
      url.endsWith("/ok.xml") ? {url, text: "<urlset></urlset>"} : null
  ), locs);
  assert.equal(result.documents, 1);
  assert.equal(result.failed, 2);
});

test("calcule la pagination réelle sans limite arbitraire de 90", () => {
  assert.equal(mangaCataloguePageCount(1219, 48), 26);
  assert.equal(mangaCataloguePageCount("2401", 24), 101);
  assert.equal(mangaCataloguePageCount(0, 0), 1);
  assert.equal(mangaCataloguePageCount(42, 0), null);
  assert.equal(mangaCataloguePageCount(undefined, 48), null);
});

test("le curseur couvre toutes les langues et variantes même au-delà du premier lot", () => {
  const entries = Array.from({length: 34}, (_, i) => ({
    slug: "manga-" + i, titre: "Manga " + i, affiche: null,
    variants: [{ key: "scan", label: "Scans", langs: [{code:"vf", label:"VF"}, {code:"va", label:"VA"}] }]
  }));
  let cursor = 0;
  const seen = new Set();
  for (let i = 0; i < 3; i++) {
    const batch = mangaWatchBatch(entries, cursor, 24);
    for (const target of batch.targets) seen.add(JSON.stringify(target));
    cursor = batch.nextCursor;
  }
  assert.equal(seen.size, mangaWatchTargets(entries).length);
  assert.equal(mergeMangaCatalogue(entries, entries.slice(0, 2), Date.now()).length, entries.length);
});

test("la vérification complète donne la priorité aux versions manquantes", () => {
  const sweep = createMangaSweep(["a", "b", "c", "a"], new Set(["a"]), 1000);
  assert.deepEqual(sweep.pending, ["b", "c", "a"]);
  assert.equal(sweep.total, 3);
});

test("une pause conserve les versions non vérifiées et reprend exactement la file", () => {
  const sweep = createMangaSweep(["a", "b", "c", "d"], new Set(), 1000);
  const paused = advanceMangaSweep(sweep, new Map([["a", "checked"], ["b", "cached"]]), 2, 2000, {reason:"HTTP 429", until:122000});
  assert.deepEqual(paused.pending, ["c", "d"]);
  assert.equal(paused.checked, 1);
  assert.equal(paused.cached, 1);
  assert.equal(paused.newChapters, 2);
  assert.equal(paused.nextBatchAt, 122000);
  assert.equal(paused.pausedReason, "HTTP 429");
  const resumed = advanceMangaSweep(paused, new Map([["c", "failed"], ["d", "checked"]]), 1, 123000);
  assert.equal(resumed.pending.length, 0);
  assert.equal(resumed.checked, 2);
  assert.equal(resumed.failed, 1);
  assert.equal(resumed.cached, 1);
  assert.equal(resumed.newChapters, 3);
  assert.equal(resumed.pausedReason, undefined);
});

test("une file complète avance par lots sans repasser sur les versions traitées", () => {
  const keys = Array.from({length: 1291}, (_, i) => "manga-" + i + "/scan/vf");
  let sweep = createMangaSweep(keys, new Set(keys.slice(0, 105)), 0);
  const checked = new Set();
  while (sweep.pending.length) {
    const lot = sweep.pending.slice(0, 24);
    for (const key of lot) {
      assert.ok(!checked.has(key));
      checked.add(key);
    }
    const now = sweep.nextBatchAt;
    sweep = advanceMangaSweep(sweep, new Map(lot.map(key => [key, "checked"])), 0, now);
    if (sweep.pending.length) assert.equal(sweep.nextBatchAt, now + MANGA_SWEEP_DELAY_MS);
  }
  assert.equal(checked.size, 1291);
  assert.equal(sweep.checked, 1291);
});


test("les nouveautés mangas combinent les ajouts et les nouveaux chapitres sans dates inventées", () => {
  const variants = [{ key: "scan", label: "Scans", langs: [{ code: "vf", label: "VF" }] }];
  const entries = [
    { slug: "nouveau", titre: "Nouveau", variants, addedAt: 700 },
    { slug: "chapitre", titre: "Chapitre", variants, addedAt: 100 },
    { slug: "ancien", titre: "Ancien", variants },
    { slug: "futur", titre: "Futur", variants, addedAt: 2000 },
    { slug: "sans-version", titre: "Sans version", variants: [], addedAt: 950 },
  ];
  assert.deepEqual(recentMangaEntries(entries, new Map([["chapitre", 900]]), 12, 1000).map(({ entry }) => entry.slug), ["chapitre", "nouveau"]);
  assert.deepEqual(newlyDetectedChapters(undefined, { chapters: [1, 2] }), []);
  assert.deepEqual(newlyDetectedChapters({ counts: { 1: 20, 2: 15 } }, { chapters: [1, 2, 3] }), [3]);
  assert.deepEqual(newlyDetectedChapters({ counts: { 1: 20 } }, { chapters: [1] }), []);
});
