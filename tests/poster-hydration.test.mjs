import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import React from "react";
import { renderToString } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const source = await readFile(new URL("../src/components/poster-image.tsx", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
});

// Use the real server renderer and a small hook harness to exercise ref/load
// events without requiring a browser or downloading any poster.
let hooks = React;
const module = { exports: {} };
new Function("require", "exports", "module", outputText)(
  name => name === "react"
    ? { useState: initial => hooks.useState(initial), useCallback: (callback, deps) => hooks.useCallback(callback, deps) }
    : name === "@/lib/utils" ? { cn: (...classes) => classes.filter(Boolean).join(" ") } : require(name),
  module.exports,
  module
);
const { PosterImage } = module.exports;

function mountHarness(props) {
  const values = [];
  let cursor = 0;
  const mock = {
    useState(initial) {
      const index = cursor++;
      if (!(index in values)) values[index] = typeof initial === "function" ? initial() : initial;
      return [values[index], value => {
        values[index] = typeof value === "function" ? value(values[index]) : value;
      }];
    },
    useCallback: callback => callback,
  };
  return () => {
    cursor = 0;
    hooks = mock;
    try {
      const thumbnail = PosterImage(props);
      return thumbnail.type(thumbnail.props);
    } finally { hooks = React; }
  };
}

test("un cache déjà rempli ne modifie pas le premier rendu d'une affiche", () => {
  const props = { src: "https://example.com/poster.jpg", alt: "Affiche" };
  const initial = mountHarness(props);
  const loaded = initial();
  assert.equal(loaded.props["data-thumbnail"], "pending");
  loaded.props.ref({ complete: true, naturalWidth: 300, currentSrc: props.src });
  assert.equal(initial().props["data-thumbnail"], "ready");

  // A different Suspense boundary can hydrate after this earlier image loaded.
  const second = mountHarness(props);
  assert.match(renderToString(React.createElement(PosterImage, props)), /data-thumbnail="pending"/);
  const firstClientRender = second();
  assert.equal(firstClientRender.props["data-thumbnail"], "pending");
  firstClientRender.props.ref({ complete: true, naturalWidth: 300, currentSrc: props.src });
  assert.equal(second().props["data-thumbnail"], "cached");
});

test("une image nouvelle, différée ou en erreur garde le comportement attendu", () => {
  const props = { src: "https://example.com/new.jpg", alt: "Nouvelle affiche" };
  const render = mountHarness(props);
  const image = render();
  image.props.ref({ complete: false, naturalWidth: 0, currentSrc: "" });
  assert.equal(render().props["data-thumbnail"], "pending");
  image.props.onLoad();
  assert.equal(render().props["data-thumbnail"], "ready");
  image.props.onError();
  assert.equal(render().type, "span");
});

test('une première page de scan indisponible retombe sur son affiche', () => {
  const props = { src: 'https://example.com/first-page.jpg', fallbackSrc: 'https://example.com/cover.jpg', alt: 'Manga' };
  const render = mountHarness(props);
  render().props.onError();
  const fallback = render();
  assert.equal(fallback.props.src, props.fallbackSrc);
  assert.equal(fallback.props.fallbackSrc, undefined);
});
