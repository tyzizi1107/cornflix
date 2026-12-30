import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";
const source = await readFile(new URL("../src/lib/player-stream-cache.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { readSharedStreams, streamCacheKey, rememberStreams, recentStreams } = await import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));

test("une recherche anticipée partage son premier flux puis la réponse finale", async () => {
  const originalFetch = globalThis.fetch;
  let controller;
  let calls = 0;
  let ready;
  const opened = new Promise(resolve => { ready = resolve; });
  globalThis.fetch = async () => {
    calls++;
    return new Response(new ReadableStream({
      start(output) { controller = output; ready(); },
    }), { headers: { "content-type": "application/x-ndjson" } });
  };
  const key = streamCacheKey("movie-123", 1, 1);
  const a = new AbortController();
  const b = new AbortController();
  const first = [];
  const second = [];
  const encode = new TextEncoder();
  try {
    const prefetch = readSharedStreams(key, "/api/streams?prefer=vf", a.signal, payload => first.push(payload));
    await opened;
    controller.enqueue(encode.encode(JSON.stringify({ streams: [{ url: "test://one" }], partial: true }) + "\n"));
    // Laisser le flux arriver au premier abonné avant le clic.
    while (!first.length) await new Promise(resolve => setTimeout(resolve, 1));
    const click = readSharedStreams(key, "/api/streams?prefer=vostfr", b.signal, payload => second.push(payload));
    assert.equal(calls, 1);
    assert.deepEqual(second, first);
    a.abort();
    await assert.rejects(prefetch, { name: "AbortError" });
    controller.enqueue(encode.encode(JSON.stringify({ streams: [{ url: "test://one" }, { url: "test://two" }] }) + "\n"));
    controller.close();
    await click;
    assert.equal(second.length, 2);
    assert.equal(second[1].streams.length, 2);
    assert.equal(first.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("le premier flux disponible reste prioritaire lorsque les secours arrivent", () => {
  const key = streamCacheKey("movie-456", 1, 1);
  const first = { proxyUrl: "/test/first", language: "vf" };
  const later = { proxyUrl: "/test/later", language: "vf" };
  const vo = { proxyUrl: "/test/vo", language: "vostfr" };
  rememberStreams(key, { streams: [first], partial: true });
  rememberStreams(key, { streams: [later, first, vo] });
  assert.deepEqual(recentStreams.get(key).startup, [first, vo]);
  assert.equal(recentStreams.get(key).partial, false);
});
