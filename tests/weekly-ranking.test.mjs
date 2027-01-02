import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/weekly-ranking.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { weeklyTrendIds, weeklyRankingGroups } = await import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));
const item = (id, type, score = 0, affiche = "/poster.jpg") => ({ id, type, score, affiche });

test("ignore les personnes, les identifiants invalides et les doublons TMDB", () => {
  assert.deepEqual(weeklyTrendIds([
    { id: 2, media_type: "person" }, { id: 4, media_type: "tv" },
    { id: 4, media_type: "movie" }, { id: 4, media_type: "tv" },
    { id: 0, media_type: "tv" }, { id: 3.5, media_type: "movie" },
    { id: 5, media_type: "tv" },
  ]), ["tv-4", "movie-4", "tv-5"]);
});

test("conserve l'ordre des tendances, ignore les fiches absentes et ne trie pas par note", () => {
  const groups = weeklyRankingGroups(["tv-1", "tv-404", "movie-2", "tv-3", "tv-1", "tv-5"], [
    item("tv-5", "anime", 10, null), item("tv-3", "serie", 10),
    item("movie-2", "film", 9), item("tv-1", "anime", 0), item("movie-4", "film", 10),
  ]);
  assert.deepEqual(groups.map(group => [group.label, group.items.map(x => x.id)]), [
    ["Tout", ["tv-1", "movie-2", "tv-3"]], ["Films", ["movie-2"]], ["Séries", ["tv-3"]], ["Animes", ["tv-1"]],
  ]);
});

test("limite chaque groupe à dix, indépendamment du classement général", () => {
  const catalogue = Array.from({ length: 15 }, (_, i) => item(`movie-${i + 1}`, "film"))
    .concat(Array.from({ length: 15 }, (_, i) => item(`tv-${i + 1}`, "anime")));
  const groups = weeklyRankingGroups(catalogue.map(x => x.id), catalogue);
  assert.deepEqual(groups.map(group => [group.label, group.items.length]), [["Tout", 10], ["Films", 10], ["Animes", 10]]);
  assert.equal(groups[2].items[0].id, "tv-1");
  assert.deepEqual(weeklyRankingGroups([], catalogue), []);
});
