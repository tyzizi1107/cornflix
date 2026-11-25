/**
 * Remplit la base locale des repères IntroDB pour TOUT le catalogue Miaw.
 *
 * Pour chaque fiche : tmdbId → IMDb (API TMDB), puis
 * `api.introdb.app/segments?imdb_id=…&season=1&episode=1` (une seule requête
 * par série : IntroDB mémorise des repères par épisode, le lecteur redemandera
 * l'épisode exact et le cache local gardera la réponse).
 *
 * Mesuré sur 40 fiches au hasard : 29 ont des repères (21 une ouverture,
 * 22 un générique de fin). Les autres n'ont simplement pas encore été annotés.
 *
 *   node scripts/introdb-sync.mjs [--limit 500] [--concurrency 6]
 */

import { MongoClient } from "mongodb";

const UA = "AnimeVision/1.0 (+introdb-sync)";
const TMDB_KEY = process.env.TMDB_API_KEY;
const MONGO = process.env.MONGODB_URI;
const DB = process.env.MONGODB_DB || "animevision";
const args = process.argv.slice(2);
const limitAt = args.indexOf("--limit");
const LIMIT = limitAt >= 0 ? Number(args[limitAt + 1]) : 0;
const concAt = args.indexOf("--concurrency");
const CONCURRENCY = concAt >= 0 ? Number(args[concAt + 1]) : 6;

if (!TMDB_KEY || !MONGO) {
  console.error("TMDB_API_KEY et MONGODB_URI sont requis (voir .env.local).");
  process.exit(1);
}

const client = new MongoClient(MONGO);
await client.connect();
const db = client.db(DB);
// Source du catalogue : le sitemap Miaw (`miawCatalogue`, une ligne par fiche,
// avec `kind` et `slug`). Le plan par tris n'a jamais été persisté ; le sitemap,
// lui, couvre toutes les pages jouables (28 638 fiches mesurées).
const plan = await db.collection("miawCatalogue").find({ slug: { $type: "string" } }).toArray();
// Les fiches qui ont déjà des repères ne sont pas redemandées.
const known = new Set((await db.collection("introdb").find({}).project({ _id: 1 }).toArray()).map((doc) => doc._id));
// Une fiche déjà annotée n'est jamais redemandée : le script reprend où il
// s'est arrêté, ce qui permet de le relancer (ou de le faire tourner par lots).
const doneKeys = new Set(
  (await db.collection("introdb").find({}).project({ tmdbId: 1 }).toArray())
    .map((doc) => String(doc.tmdbId ?? "")),
);
const pending = plan.filter((entry) => {
  const slug = String(entry.slug ?? "");
  return !doneKeys.has(`slug:${slug}`);
});
const todo = LIMIT ? pending.slice(0, LIMIT) : pending;
console.log(`sitemap: ${plan.length} fiches | reperes en base: ${known.size} | a traiter: ${todo.length}`);

let done = 0, filled = 0, index = 0;
async function worker() {
  while (index < todo.length) {
    const entry = todo[index++];
    const mediaType = entry.kind === "movie" ? "movie" : "tv";
    // Le slug Miaw n'est pas un id TMDB : on le résout par la recherche du site
    // (`/api/search?q=<titre>`, dont l'`id` EST le tmdbId).
    const query = decodeURIComponent(String(entry.slug).replace(/-/g, " "));
    const search = await (await fetch(`https://miaw.tv/api/search?q=${encodeURIComponent(query)}`, { headers: { "User-Agent": UA } })).json();
    const titles = search?.data?.titles ?? search?.results ?? (Array.isArray(search) ? search : []);
    const hit = titles.find((item) => item.slug === entry.slug) ?? titles[0];
    const tmdbId = Number(hit?.id);
    if (!Number.isFinite(tmdbId) || tmdbId <= 0) { done += 1; continue; }
    try {
      const ext = await (await fetch(`https://api.themoviedb.org/3/${mediaType}/${tmdbId}/external_ids?api_key=${TMDB_KEY}`)).json();
      if (ext?.imdb_id) {
        const q = mediaType === "movie" ? `imdb_id=${ext.imdb_id}&is_movie=true` : `imdb_id=${ext.imdb_id}&season=1&episode=1`;
        const r = await (await fetch(`https://api.introdb.app/segments?${q}`, { headers: { "User-Agent": UA } })).json();
        const segments = {
          intro: r.intro ? { start: r.intro.start_sec, end: r.intro.end_sec } : null,
          outro: r.outro ? { start: r.outro.start_sec, end: r.outro.end_sec } : null,
          recap: r.recap ? { start: r.recap.start_sec, end: r.recap.end_sec } : null,
          noIntro: Boolean(r.no_intro),
          noOutro: Boolean(r.no_outro),
        };
        if (segments.intro || segments.outro || segments.recap) filled += 1;
        const key = mediaType === "movie" ? `m:${ext.imdb_id}` : `t:${ext.imdb_id}:1:1`;
        await db.collection("introdb").updateOne(
          { _id: key },
          { $set: { segments, imdbId: ext.imdb_id, tmdbId, slug: entry.slug, updated: new Date() } },
          { upsert: true },
        );
        // Une ligne par SÉRIE (`t:tt…`), celle que le lecteur consulte pour
        // n'importe quel épisode : sans elle, chaque lecture d'épisode relançait
        // une requête IntroDB.
        if (mediaType !== "movie") {
          await db.collection("introdb").updateOne(
            { _id: `t:${ext.imdb_id}` },
            { $set: { segments, imdbId: ext.imdb_id, tmdbId, slug: entry.slug, series: true, updated: new Date() } },
            { upsert: true },
          );
        }
      }
    } catch {
      // On continue : une fiche en échec ne doit pas arrêter le lot.
    }
    done += 1;
    if (done % 100 === 0) console.log(`${done}/${todo.length} · repères trouvés: ${filled}`);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
console.log(`terminé : ${done} fiches vues, ${filled} avec des repères.`);
await client.close();
