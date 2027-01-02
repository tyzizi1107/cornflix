import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/search-recommendations.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { searchRecommendations, distinctDiscovery, mergeProviderRecommendations } = await import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));

const title = (id, genres, type = "anime", score = 7, affiche = "/poster.jpg") => ({ id, titre: id, genres, type, score, affiche });

test("les recommandations utilisent le dernier visionnage et privilégient les genres précis", () => {
  const catalogue = [
    title("tv-1", ["Animation", "Aventure", "Fantaisie"]),
    title("tv-2", ["Animation", "Aventure", "Fantaisie"], "anime", 8),
    title("tv-3", ["Animation", "Comédie"], "anime", 10),
    title("movie-4", ["Aventure", "Fantaisie"], "film", 9),
    title("movie-5", ["Drame"], "film", 10),
    title("tv-6", ["Aventure"], "anime", 10, null),
    title("tv-7", ["Aventure"]),
  ];
  const result = searchRecommendations(catalogue, ["tv-1", "tv-7"], () => 0.5);
  assert.equal(result.because.title, "tv-1");
  assert.deepEqual(result.because.items.map(x => x.id), ["tv-2", "movie-4", "tv-3"]);
  assert.ok(result.because.items.every(x => !["tv-1", "tv-7", "tv-6"].includes(x.id)));
});

test("l'historique inconnu ou sans genre ne produit pas de faux titre personnalisé", () => {
  const catalogue = [title("tv-1", []), title("tv-2", ["Action"]), title("tv-3", ["action"])];
  assert.equal(searchRecommendations(catalogue, ["tv-1"]).because, null);
  const related = searchRecommendations(catalogue, ["tv-404", "tv-1", "tv-2"]);
  assert.equal(related.because.title, "tv-2");
  assert.equal(related.because.items[0].id, "tv-3");
});

test("aucune recommandation aléatoire pour les visiteurs sans historique", () => {
  const catalogue = Array.from({ length: 60 }, (_, i) => title(`tv-${i}`, ["Action"]));
  assert.deepEqual(searchRecommendations(catalogue, []), { because: null });
  assert.equal(catalogue[0].id, "tv-0");
});

test("les sections ne réaffichent jamais les mêmes fiches", () => {
  const pool = Array.from({ length: 12 }, (_, i) => ({ id: String(i) }));
  const visible = distinctDiscovery(pool.slice(0, 3), pool.slice(1, 8), 4);
  assert.deepEqual(visible.personal.map(x => x.id), ["3", "4", "5", "6"]);
  assert.deepEqual(visible.popular.map(x => x.id), ["0", "1", "2"]);
});

test("les suggestions TMDB sont prioritaires, limitées au catalogue et à l'historique non visionné", () => {
  const catalogue = [
    title("tv-1", ["Animation"]), title("tv-2", ["Animation"]), title("tv-3", ["Animation"]),
    title("tv-4", ["Animation"]), title("tv-5", ["Animation"], "anime", 7, null),
  ];
  const local = searchRecommendations(catalogue, ["tv-1", "tv-4"], () => 0).because;
  const merged = mergeProviderRecommendations(catalogue, ["tv-1", "tv-4"], catalogue[0],
    ["tv-404", "tv-3", "tv-4", "tv-5", "tv-3"], local);
  assert.deepEqual(merged.items.map(x => x.id), ["tv-3", "tv-2"]);
  assert.equal(merged.title, "tv-1");
});
