import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";
const transpile = async (path) => ts.transpileModule(await readFile(new URL(path, import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
}).outputText;
const asModule = text => "data:text/javascript;base64," + Buffer.from(text).toString("base64");
const audioModule = asModule(await transpile("../src/lib/audio-language.ts"));
const { audioCode } = await import(audioModule);
const { selectHlsAudio } = await import(asModule((await transpile("../src/lib/hls-audio-selection.ts")).replace('"./audio-language"', JSON.stringify(audioModule))));

const es = { lang: "spa", name: "Español", groupId: "spanish", default: true };
const fr = { lang: "fra", name: "Français", groupId: "french", default: false };
const en = { lang: "eng", name: "English", groupId: "french", default: false };
function mock(all, active = [], levels = [{ audioGroups: ["spanish"] }, { audioGroups: ["french"] }]) {
  const calls = [];
  return { allAudioTracks: all, audioTracks: active, levels, config: {}, audioTrack: 0, startLevel: -1, firstAutoLevel: 0,
    setAudioOption(option) { calls.push(option); }, calls };
}

test("un master multi-langue sélectionne le français malgré le défaut espagnol", () => {
  const hls = mock([es, fr, en], [es, fr, en]);
  assert.equal(selectHlsAudio(hls, "vf", "en").incompatible, false);
  assert.equal(hls.audioTrack, 1);
  assert.deepEqual(hls.config.audioPreference, { lang: "fra" });
  selectHlsAudio(hls, "vo", "en");
  assert.equal(hls.audioTrack, 2);
});

test("avant le chargement du niveau initial, trouve le groupe français dans le master complet", () => {
  const hls = mock([es, fr, en]);
  assert.equal(selectHlsAudio(hls, "vf", "en", true).incompatible, false);
  assert.equal(hls.startLevel, 1);
  assert.deepEqual(hls.config.audioPreference, { lang: "fra" });
});

test("ne rejette pas un groupe espagnol si une piste française existe dans un autre groupe", () => {
  const hls = mock([es, fr, en], [es]);
  assert.equal(selectHlsAudio(hls, "vf", "en").incompatible, false);
  assert.deepEqual(hls.calls, [{ lang: "fra" }]);
  assert.equal(selectHlsAudio(mock([es], [es]), "vf", "en").incompatible, true);
});

test("reconnaît un nom de piste préfixé par un numéro ou un codec", () => {
  assert.equal(audioCode("", "Audio 3 - Français (AAC)"), "fr");
  assert.equal(audioCode("und", "Track 2 - Spanish"), "es");
  assert.equal(audioCode("", "Audio 1 English / French"), "");
});
