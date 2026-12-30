/**
 * Complète les genres manquants des fiches du catalogue depuis TMDB.
 *
 *   node --env-file=.env.local scripts/tmdb-genres-backfill.mjs
 *   node --env-file=.env.local scripts/tmdb-genres-backfill.mjs --limit=50
 *
 * Ne touche pas aux genres déjà présents. Relançable.
 */
import { MongoClient } from "mongodb";

const DB_NAME = process.env.MONGODB_DB?.trim() || "animevision";
const TMDB_KEY = process.env.TMDB_API_KEY?.trim();
const CONCURRENCY = 4;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function tmdbGet(path) {
  if (!TMDB_KEY) throw new Error("TMDB_API_KEY manquant.");
  const url = `https://api.themoviedb.org/3${path}?api_key=${encodeURIComponent(TMDB_KEY)}&language=fr-FR`;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (response.status === 404) return null;
      if (response.status === 429 || response.status >= 500) { await sleep(700 * attempt); continue; }
      if (!response.ok) return null;
      return await response.json();
    } catch {
      await sleep(500 * attempt);
    }
  }
  return null;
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

async function main() {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI manquant.");
  const limitArg = process.argv.find((arg) => arg.startsWith("--limit="));
  const limit = limitArg ? Number.parseInt(limitArg.split("=")[1], 10) || 0 : 0;
  const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
  await client.connect();
  const collection = client.db(DB_NAME).collection("catalogue");
  const filter = {
    kind: "anime",
    tmdbId: { $gt: 0 },
    $or: [{ genres: { $exists: false } }, { genres: { $size: 0 } }, { genres: null }],
  };
  const cursor = collection.find(filter, { projection: { id: 1, tmdbId: 1, mediaType: 1, format: 1 } });
  const docs = await (limit > 0 ? cursor.limit(limit) : cursor).toArray();
  console.log(`[genres] ${docs.length} fiche(s) sans genre à compléter`);
  const stats = { updated: 0, empty: 0, errors: 0 };
  await mapLimit(docs, CONCURRENCY, async (doc) => {
    const isMovie = doc.mediaType === "movie" || /^movie-/i.test(doc.id ?? "") || /^(film|movie)$/i.test(String(doc.format ?? ""));
    try {
      const detail = await tmdbGet(`/${isMovie ? "movie" : "tv"}/${doc.tmdbId}`);
      if (!detail) { stats.errors += 1; return; }
      const genres = [...new Set((detail.genres ?? []).map((genre) => genre?.name).filter((name) => typeof name === "string" && name.trim()))];
      if (!genres.length) { stats.empty += 1; return; }
      await collection.updateOne({ _id: doc._id }, { $set: { genres, genresTmdbAt: new Date() } });
      stats.updated += 1;
    } catch (error) {
      stats.errors += 1;
      console.log(`[genres] erreur ${doc.id}: ${error instanceof Error ? error.message : error}`);
    }
    if ((stats.updated + stats.empty + stats.errors) % 25 === 0) {
      console.log(`[genres] ${stats.updated} mis à jour · ${stats.empty} sans genre TMDB · ${stats.errors} erreur(s)`);
    }
  });
  console.log("[genres] terminé:", JSON.stringify(stats));
  await client.close();
}

main().catch((error) => {
  console.error("[genres] échec:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
