import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";
const source = await readFile(new URL("../src/lib/audio-language.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { audioCode, audioIndex, audioContradictsVersion, classifyVersion, classifyVersions, declaredVersion, singleVersion } = await import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));

test("VO et VOSTFR sont des versions distinctes", () => {
  assert.equal(declaredVersion("1080p · VO"), "vo");
  assert.equal(declaredVersion("RAW"), "vo");
  assert.equal(declaredVersion("VOSTFR"), "vostfr");
  assert.equal(declaredVersion("MULTI"), null);
  assert.equal(declaredVersion("SUB"), null);
  assert.equal(singleVersion(["eng"]), "vo");
});

test("une fausse VF est reclassée selon les pistes réellement détectées", () => {
  assert.equal(classifyVersion("vf", ["eng"]), "vo");
  assert.equal(classifyVersion("vf", ["jpn", "und"]), "vo");
  assert.equal(classifyVersion("vf", ["ja"], { frenchSubtitles: true }), "vostfr");
  assert.equal(classifyVersion("vf", ["fra", "ja"]), "vf");
  assert.equal(classifyVersion("vostfr", ["fr"]), "vf");
  assert.equal(classifyVersion("vo", ["en"], { frenchSubtitles: true }), "vo");
});

test("les sous-titres ne sont pas déduits d'une piste étrangère seule", () => {
  assert.equal(classifyVersion("vostfr", ["ja"], { needsTrackProof: true }), "vo");
  assert.equal(classifyVersion("vostfr", ["ja"], { burnedInFrench: true }), "vostfr");
  assert.equal(classifyVersion("vostfr", ["ja"]), "vostfr");
  assert.equal(classifyVersion("vf", [], { needsTrackProof: true }), null);
  assert.equal(classifyVersion("vf", []), "vf");
});

test("le lecteur ne sélectionne pas une piste étrangère en VF", () => {
  assert.equal(audioIndex(["ja", "fra"], "vf"), 1);
  assert.equal(audioIndex(["ja", "fra"], "vo"), 0);
  assert.equal(audioIndex(["ja", "fra"], "vostfr"), 0);
  assert.equal(audioContradictsVersion(["en"], "vf"), true);
  assert.equal(audioContradictsVersion(["fr"], "vo"), true);
  assert.equal(audioContradictsVersion(["fr", "ja"], "vo"), false);
  assert.equal(audioContradictsVersion([], "vf"), false);
});

test("les pistes d’un HLS multi-audio restent dans des catégories séparées", () => {
  assert.deepEqual(classifyVersions("vf", ["fr", "ja"], { selectableAudio: true }), ["vf", "vo"]);
  assert.deepEqual(classifyVersions("vf", ["fr", "ja"], { selectableAudio: true, frenchSubtitles: true }), ["vf", "vo", "vostfr"]);
  assert.deepEqual(classifyVersions("vostfr", ["fr", "ja"], { selectableAudio: true, burnedInFrench: true }), ["vostfr", "vf"]);
  assert.deepEqual(classifyVersions("vf", ["fr", "ja"]), ["vf"]);
});

test("un doublage espagnol n’est ni la VF ni la VO d’un dessin animé anglais", () => {
  assert.equal(audioCode("spa"), "es");
  assert.equal(audioCode("es-419"), "es");
  assert.equal(audioCode("", "Español latino"), "es");
  assert.equal(audioCode("Spanish"), "es");
  assert.equal(classifyVersion("vf", ["spa"], { originalLanguage: "en" }), null);
  assert.equal(classifyVersion("vo", ["es"], { originalLanguage: "en" }), null);
  assert.equal(classifyVersion("vostfr", ["es"], { originalLanguage: "en", frenchSubtitles: true }), null);
  assert.equal(classifyVersion("vo", ["spa"], { originalLanguage: "es" }), "vo");
  assert.equal(classifyVersion("vf", ["spa", "eng"], { originalLanguage: "en" }), "vo");
  assert.deepEqual(classifyVersions("vf", ["spa", "fr"], { originalLanguage: "en", selectableAudio: true }), ["vf"]);
  assert.equal(audioIndex(["spa", "eng", "fr"], "vo", "en"), 1);
  assert.equal(audioContradictsVersion(["spa"], "vo", "en"), true);
  assert.equal(audioContradictsVersion(["spa"], "vf", "en"), true);
  assert.equal(audioContradictsVersion([], "vf", "en"), false);
});
