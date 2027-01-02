import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";
const source = await readFile(new URL("../src/lib/stream-duration.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { playlistVodDuration, isIncompleteDuration } = await import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));

test("un extrait VOD de 12 secondes n'est pas un épisode de 11 minutes", () => {
  const vod = "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\na.ts\n#EXTINF:6.0,\nb.ts\n#EXT-X-ENDLIST\n";
  assert.equal(playlistVodDuration(vod), 12);
  assert.equal(isIncompleteDuration(12, 660), true);
  assert.equal(isIncompleteDuration(600, 660), false);
  assert.equal(isIncompleteDuration(12), true);
});

test("une playlist live ou un master ne prouvent pas la durée réelle", () => {
  assert.equal(playlistVodDuration("#EXTM3U\n#EXTINF:6,\na.ts\n"), undefined);
  assert.equal(playlistVodDuration("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=200000\n720.m3u8\n"), undefined);
  assert.equal(isIncompleteDuration(Infinity, 660), false);
  assert.equal(isIncompleteDuration(undefined, 660), false);
  assert.equal(isIncompleteDuration(0, 660), false);
});

test("les vrais épisodes courts et les différences de découpage restent possibles", () => {
  assert.equal(isIncompleteDuration(12, 20), false);
  assert.equal(isIncompleteDuration(660, 1320), false);
  assert.equal(isIncompleteDuration(480, 660), false);
  assert.equal(isIncompleteDuration(90, 660), true);
  assert.equal(isIncompleteDuration(120, 5400), true);
});

test("un fichier de plusieurs épisodes est contrôlé sur la portion réellement lisible", () => {
  assert.equal(isIncompleteDuration(1320, 660, 660, 660), false);
  assert.equal(isIncompleteDuration(672, 660, 660, 660), true);
  assert.equal(isIncompleteDuration(650, 660, 660, 660), true);
  assert.equal(isIncompleteDuration(undefined, 660, 0, 12), true);
  assert.equal(isIncompleteDuration(undefined, 660, 660, 660), false);
});
