import test from "node:test";
import assert from "node:assert/strict";
import { fetchPreferredIntroSegments, normalizeTheIntroDB, mergeIntroSegments, emptySegments, firstImdbId } from "../src/lib/introdb-client.mjs";

const json = (body, status = 200) => Response.json(body, { status });
const movie = { tmdbId: 550, imdbId: "tt0137523", isMovie: true };
const episode = { tmdbId: 37854, imdbId: "tt0388629", season: 23, episode: 3 };
const timings = { intro: [{ start_ms: 28600, end_ms: 118600 }], credits: [{ start_ms: 1382000, end_ms: null }] };

test("TheIntroDB v4 takes priority, with exact TMDB season coordinates", async () => {
  const calls = [];
  const result = await fetchPreferredIntroSegments({
    ...episode, durationSeconds: 1422,
    fetcher: async (url) => {
      calls.push(url);
      return calls.length === 1 ? json(timings) : json({
        ...emptySegments(), intro: { start: 5, end: 90 }, outro: { start: 1200, end: 1300 }, recap: { start: 0, end: 20 },
      });
    },
  });
  const primary = new URL(calls[0]);
  assert.equal(primary.origin + primary.pathname, "https://api.theintrodb.org/v4/media");
  assert.equal(primary.searchParams.get("tmdb_id"), "37854");
  assert.equal(primary.searchParams.get("type"), "tv");
  assert.equal(primary.searchParams.get("season"), "23");
  assert.equal(primary.searchParams.get("episode"), "3");
  assert.equal(primary.searchParams.get("duration_ms"), "1422000");
  assert.equal(calls[1], "/api/introdb?imdb=tt0388629&season=23&episode=3");
  assert.deepEqual(result.intro, { start: 28.6, end: 118.6 });
  assert.deepEqual(result.outro, { start: 1382, end: null });
  assert.deepEqual(result.recap, { start: 0, end: 20 });
});

test("secondary fallback after an empty, missing or unavailable primary", async () => {
  for (const response of [() => json({}), () => json({ code: "no_submissions" }, 404), () => json({}, 429), () => { throw Error("offline"); }]) {
    const calls = [];
    const result = await fetchPreferredIntroSegments({
      ...movie,
      fetcher: async (url) => { calls.push(url); return calls.length === 1 ? response() : json({ ...emptySegments(), outro: { start: 100, end: 120 } }); },
    });
    assert.equal(new URL(calls[0]).searchParams.has("season"), false);
    assert.equal(new URL(calls[0]).searchParams.get("type"), "movie");
    assert.equal(calls[1], "/api/introdb?imdb=tt0137523&movie=1");
    assert.deepEqual(result.outro, { start: 100, end: 120 });
  }
});

test("TMDB-only titles work; explicit absence takes precedence", async () => {
  const calls = [];
  const result = await fetchPreferredIntroSegments({
    ...episode, imdbId: null, fetcher: async (url) => {
      calls.push(url);
      return calls.length === 1 ? json({ intro: [{ start_ms: null, end_ms: 70000 }] })
        : json({ ...emptySegments(), outro: { start: 1200, end: 1300 } });
    },
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[1], "/api/introdb?tmdb=37854&season=23&episode=3");
  assert.deepEqual(result.intro, { start: 0, end: 70 });
  assert.deepEqual(result.outro, { start: 1200, end: 1300 });
  const noIntro = normalizeTheIntroDB({ intro: [{ start_ms: null, end_ms: 0 }] });
  assert.equal(mergeIntroSegments(noIntro, { ...emptySegments(), intro: { start: 0, end: 90 } }).intro, null);
  assert.equal(noIntro.noIntro, true);
});

test("invalid TMDB match can be retried by IMDb, incomplete data survives failure", async () => {
  const calls = [];
  const result = await fetchPreferredIntroSegments({
    ...episode, fetcher: async (url) => {
      calls.push(url);
      if (calls.length === 1) return json({ error: "Failed to resolve episode mapping" }, 500);
      if (calls.length === 2) return json(timings);
      throw new Error("offline");
    },
  });
  assert.equal(new URL(calls[1]).searchParams.get("imdb_id"), episode.imdbId);
  assert.deepEqual(result.intro, { start: 28.6, end: 118.6 });
});

test("invalid segment positions are ignored", () => {
  const result = normalizeTheIntroDB({ intro: [{ start_ms: -1, end_ms: 90000 }, { start_ms: 20, end_ms: 5 }], credits: [{ start_ms: null, end_ms: null }] });
  assert.equal(result.intro, null);
  assert.equal(result.outro, null);
});


test("a newly imported film keeps its TMDB identity if IMDb is missing", async () => {
  const calls = [];
  const result = await fetchPreferredIntroSegments({ ...movie, imdbId: null, fetcher: async (url) => {
    calls.push(url);
    // Un film homonyme de même numéro TMDB ne doit pas recevoir les repères TV.
    return calls.length === 1 ? json({ ...timings, type: "tv" }) : json(emptySegments());
  } });
  assert.equal(new URL(calls[0]).searchParams.get("type"), "movie");
  assert.equal(calls[1], "/api/introdb?tmdb=550&movie=1");
  assert.equal(result.intro, null);
});

test("a new series with no submitted segments does not get invented markers", async () => {
  const result = await fetchPreferredIntroSegments({ ...episode, imdbId: null, fallbackEpisode: 1,
    fetcher: async (url) => url.startsWith("https:") ? json({ code: "no_submissions" }, 404) : json(emptySegments()) });
  assert.deepEqual(result, emptySegments());
});

test("a stored IMDb identity survives missing or invalid import metadata", () => {
  assert.equal(firstImdbId(null, "", "bad", "tt1746428"), "tt1746428");
  assert.equal(firstImdbId("tt0137523", "tt1746428"), "tt0137523");
  assert.equal(firstImdbId(null, undefined, "123"), null);
});
