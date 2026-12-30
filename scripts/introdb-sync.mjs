/**
 * Précharge le fournisseur secondaire IntroDB.app pour chaque épisode
 * du catalogue. TheIntroDB v4 reste consulté en priorité dans le lecteur.
 * Les titres incomplets sont retentés, les autres rafraîchis après 7 jours.
 *
 *   npm run introdb:sync
 *   npm run introdb:sync -- --limit=5
 *   npm run introdb:sync -- --id=tv-217512
 */
import { MongoClient } from "mongodb";
import { pathToFileURL } from "node:url";

const DB_NAME = process.env.MONGODB_DB?.trim() || "animevision";
const TMDB_KEY = process.env.TMDB_API_KEY?.trim();
const ENDPOINTS = ["https://api.introdb.app/segments"];
const SYNC_VERSION = 2;
const REFRESH_MS = 7 * 24 * 60 * 60_000;
const STATE_ID = "introdb-sync";
const EPISODE_CONCURRENCY = 3;
const TITLE_CONCURRENCY = 4;
const TITLE_BATCH = 48;
const EMPTY = { intro: null, outro: null, recap: null, noIntro: false, noOutro: false };
const hasSegments = (s) => Boolean(s && (s.intro || s.outro || s.recap || s.noIntro || s.noOutro));

function range(segment) {
  const start = segment?.start_sec;
  const end = segment?.end_sec;
  if (typeof start !== "number" || typeof end !== "number" || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return null;
  return { start, end };
}
function normalize(raw) {
  return {
    intro: range(raw?.intro ?? null),
    outro: range(raw?.outro ?? null),
    recap: range(raw?.recap ?? null),
    noIntro: raw?.no_intro === true,
    noOutro: raw?.no_outro === true,
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function tmdbGet(path, params = {}) {
  if (!TMDB_KEY) throw new Error("TMDB_API_KEY manquant.");
  const search = new URLSearchParams({ api_key: TMDB_KEY, ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) });
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      const response = await fetch(`https://api.themoviedb.org/3${path}?${search}`, { signal: AbortSignal.timeout(15000) });
      if (response.status === 404) return null;
      if (response.status === 429 || response.status >= 500) { await sleep(600 * attempt); continue; }
      if (!response.ok) return null;
      return await response.json();
    } catch {
      await sleep(400 * attempt);
    }
  }
  throw new Error("TMDB indisponible");
}

/** `undefined` = erreur réseau (à ne pas mémoriser), sinon segments (vides si rien à sauter). */
async function fetchSegments(imdbId, { isMovie, season, episode }) {
  const query = isMovie
    ? `imdb_id=${imdbId}&is_movie=true`
    : `imdb_id=${imdbId}&season=${season}&episode=${episode}`;
  for (const endpoint of ENDPOINTS) {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const response = await fetch(`${endpoint}?${query}`, {
          headers: { Accept: "application/json", "User-Agent": "CornFlix/1.0" },
          signal: AbortSignal.timeout(8000),
        });
        if (response.status === 404) return EMPTY;
        if (!response.ok) { if (response.status >= 500 || response.status === 429) { await sleep(300 * attempt); continue; } break; }
        return normalize(await response.json());
      } catch {
        await sleep(300 * attempt);
      }
    }
  }
  return undefined;
}

async function mapLimit(items, limit, worker) {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      await worker(items[index]);
    }
  });
  await Promise.all(runners);
}

export async function syncIntrodb({ limitTitles = 0, onlyId = "", log = console.log } = {}) {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI manquant.");
  const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
  await client.connect();
  const db = client.db(DB_NAME);
  const catalogue = db.collection("catalogue");
  const introdb = db.collection("catalogue");
  const stateCol = db.collection("accueil");
  const stats = { titles: 0, episodes: 0, stored: 0, empty: 0, errors: 0, noImdb: 0, movies: 0, series: 0 };
  try {
    await stateCol.updateOne(
      { _id: STATE_ID },
      { $set: { kind: "veille", running: true, startedAt: new Date(), updatedAt: new Date() }, $setOnInsert: { titlesDone: 0, episodesDone: 0 } },
      { upsert: true },
    );

    async function processTitle(doc) {
      const mediaType = doc.mediaType === "movie" || /^movie-/i.test(doc.id ?? "") || /^film$/i.test(String(doc.format ?? "")) ? "movie" : "tv";
      let episodesForTitle = 0;
      let titleErrors = 0;
      try {
        let imdbId = typeof doc.imdbId === "string" && /^tt\d+$/.test(doc.imdbId) ? doc.imdbId : null;
        let seasons = [];
        if (!imdbId || mediaType !== "movie") {
          const detail = await tmdbGet(`/${mediaType}/${doc.tmdbId}`, { language: "fr-FR", append_to_response: "external_ids" });
          if (!detail) throw new Error("TMDB indisponible pour cette fiche");
          imdbId = detail?.external_ids?.imdb_id ?? (typeof detail?.imdb_id === "string" ? detail.imdb_id : imdbId);
          if (mediaType !== "movie") seasons = (Array.isArray(detail?.seasons) ? detail.seasons : [])
            .filter((season) => season && Number(season.season_number) > 0 && Number(season.episode_count) > 0)
            .map((season) => ({ number: Number(season.season_number), count: Number(season.episode_count) }));
        }
        if (!imdbId || !/^tt\d+$/.test(imdbId)) {
          stats.noImdb += 1;
          await catalogue.updateOne({ _id: doc._id }, { $set: { introdbSyncedAt: new Date(), introdbSyncVersion: SYNC_VERSION, introdbStatus: "no-imdb" } });
        } else {
          if (mediaType === "movie") {
            stats.movies += 1;
            const segments = await fetchSegments(imdbId, { isMovie: true });
            if (segments === undefined) { titleErrors += 1; stats.errors += 1; }
            else if (hasSegments(segments)) {
              await introdb.updateOne({ _id: `m:${imdbId}` }, { $set: { kind: "introdb", segments, updated: new Date(), tmdbId: doc.tmdbId, title: doc.title ?? null } }, { upsert: true });
              stats.stored += 1;
            } else stats.empty += 1;
            episodesForTitle = 1;
          } else {
            stats.series += 1;
            for (const season of seasons) {
              const episodes = Array.from({ length: season.count }, (_, index) => index + 1);
              await mapLimit(episodes, EPISODE_CONCURRENCY, async (episode) => {
                const segments = await fetchSegments(imdbId, { isMovie: false, season: season.number, episode });
                episodesForTitle += 1;
                stats.episodes += 1;
                if (segments === undefined) { titleErrors += 1; stats.errors += 1; return; }
                if (!hasSegments(segments)) { stats.empty += 1; return; }
                await introdb.updateOne(
                  { _id: `t:${imdbId}:${season.number}:${episode}` },
                  { $set: { kind: "introdb", segments, updated: new Date(), tmdbId: doc.tmdbId, title: doc.title ?? null, season: season.number, episode } },
                  { upsert: true },
                );
                stats.stored += 1;
              });
            }
          }
          await catalogue.updateOne({ _id: doc._id }, {
            $set: {
              introdbSyncedAt: new Date(),
              introdbSyncVersion: SYNC_VERSION,
              introdbStatus: titleErrors > 0 ? "retry-later" : "done",
              introdbImdbId: imdbId,
              introdbEpisodes: episodesForTitle,
            },
          });
        }
      } catch (error) {
        stats.errors += 1;
        const message = error instanceof Error ? error.message : String(error);
        log(`erreur ${doc.id} (${doc.title}): ${message}`);
        if (/indisponible|fetch|timeout|abort|network/i.test(message)) {
          // Erreur réseau passagère : le titre sera retenté au prochain passage.
          await catalogue.updateOne({ _id: doc._id }, { $set: { introdbStatus: "retry-later" } });
        } else {
          await catalogue.updateOne({ _id: doc._id }, { $set: { introdbSyncedAt: new Date(), introdbSyncVersion: SYNC_VERSION, introdbStatus: "error" } });
        }
      }
      stats.titles += 1;
      await stateCol.updateOne({ _id: STATE_ID }, {
        $set: { kind: "veille", running: true, updatedAt: new Date(), lastTitle: doc.title ?? doc.id, lastTitleId: doc.id },
        $inc: { titlesDone: 1, episodesDone: episodesForTitle },
      });
      if (stats.titles <= 5 || stats.titles % 50 === 0) {
        log(`[introdb] ${stats.titles} titre(s) · ${stats.episodes} épisode(s) · ${stats.stored} repère(s) en base · ${stats.errors} erreur(s) · dernier: ${doc.title ?? doc.id}`);
      }
    }

    // Les titres laissés en attente par une panne réseau redeviennent éligibles.
    await catalogue.updateMany({ kind: "anime", introdbStatus: { $in: ["retry-later", "done-with-errors", "error"] } }, { $unset: { introdbStatus: 1, introdbSyncedAt: 1 } });
    const cutoff = new Date(Date.now() - REFRESH_MS);
    for (;;) {
      if (limitTitles && stats.titles >= limitTitles) break;
      const size = limitTitles ? Math.min(TITLE_BATCH, limitTitles - stats.titles) : TITLE_BATCH;
      const docs = await catalogue.find(
        { kind: "anime", adminRemoved: { $ne: true }, tmdbId: { $gt: 0 }, introdbStatus: { $ne: "retry-later" }, $or: [{ introdbSyncedAt: { $exists: false } }, { introdbSyncedAt: { $lt: cutoff } }, { introdbSyncVersion: { $ne: SYNC_VERSION } }], ...(onlyId ? { id: onlyId } : {}) },
        { sort: { _id: 1 }, limit: size },
      ).toArray();
      if (!docs.length) break;
      await mapLimit(docs, TITLE_CONCURRENCY, processTitle);
    }
    return stats;
  } finally {
    await stateCol.updateOne({ _id: STATE_ID }, { $set: { kind: "veille", running: false, updatedAt: new Date(), finishedAt: new Date(), lastStats: stats } }).catch(() => undefined);
    await client.close();
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const limitArg = process.argv.find((arg) => arg.startsWith("--limit="));
  const limitTitles = limitArg ? Number.parseInt(limitArg.split("=")[1], 10) || 0 : 0;
  const idArg = process.argv.find((arg) => arg.startsWith("--id="));
  const onlyId = idArg ? idArg.slice("--id=".length) : "";
  syncIntrodb({ limitTitles, onlyId }).then((stats) => {
    console.log("[introdb] terminé:", JSON.stringify(stats));
  }).catch((error) => {
    console.error("[introdb] échec:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
