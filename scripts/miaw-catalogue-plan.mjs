/**
 * Catalogue complet Miaw → collection `miawPlan`, tri `all`.
 *
 * Trois endpoints Miaw :
 *   /animes?page=    → animes (séries)
 *   /movies?page=    → films
 *   /series?page=    → séries généralistes
 *
 * Chaque endpoint a un nombre de pages qui varie. Ce script le détecte
 * dynamiquement (tolérance 20 pages sans nouveauté).
 *
 *   npx tsx scripts/miaw-catalogue-plan.mjs
 */
import { MongoClient } from "mongodb";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const ITEM = /\{"kind":"(series|movie)","id":(\d+),"slug":"((?:[^"\\]|\\.)*)","title":"((?:[^"\\]|\\.)*)","posterPath":(null|"(?:[^"\\]|\\.)*"),"year":(\d{4}|null)(?:,"voteAverage":([\d.]+|null))?/g;

const client = new MongoClient(process.env.MONGODB_URI);
await client.connect();
const db = client.db(process.env.MONGODB_DB || "animevision");
const plan = db.collection("miawPlan");

// Départ : les fiches déjà connues dans le tri `az` (ancien script).
const flags = {};      // id → 1 si connu
const byId = {};       // id → fiche
for (const doc of await plan.find({ sort: "az" }).toArray()) {
  flags[doc.id] = 1;
  byId[doc.id] = { id: doc.id, mediaType: doc.mediaType, tmdbId: doc.tmdbId, slug: doc.slug, title: doc.title, posterPath: doc.posterPath, year: doc.year, voteAverage: doc.voteAverage };
}
const startCount = Object.keys(byId).length;
console.log("fiches connues au départ (ancien tri az) :", startCount);

function readPage(html) {
  const text = String(html).replace(/\\"/g, '"').replace(/\\u0026/g, "&");
  const items = {};
  for (const m of text.matchAll(ITEM)) {
    const kind = m[1];
    const mediaType = kind === "movie" ? "movie" : "tv";
    const id = `${mediaType === "movie" ? "movie" : "tv"}-${m[2]}`;
    if (items[id]) continue;
    items[id] = {
      id,
      mediaType,
      tmdbId: Number(m[2]),
      slug: m[3],
      title: m[4],
      posterPath: m[5] === "null" ? null : m[5].replace(/^"|"$/g, ""),
      year: m[6] === "null" ? null : Number(m[6]),
      voteAverage: m[7] && m[7] !== "null" ? Number(m[7]) : null,
    };
  }
  return items;
}

async function harvestOne(kind, maxPages, useEmptyTolerance = false) {
  let added = 0;
  let empty = 0;
  for (let page = 1; page <= maxPages; page += 1) {
    const html = await (await fetch(`https://miaw.tv/${kind}?page=${page}`, { headers: { "User-Agent": UA } })).text();
    const items = readPage(html);
    const ids = Object.keys(items);
    let fresh = 0;
    for (const id of ids) {
      if (flags[id] === 1) continue;
      flags[id] = 1;
      byId[id] = items[id];
      fresh += 1;
    }
    added += fresh;
    if (page % 20 === 0) console.log(`${kind} page ${page} · +${added} · total ${Object.keys(byId).length}`);
    // Fin réelle : page avec moins de 40 fiches
    if (ids.length < 40) {
      console.log(`${kind} : fin à la page ${page} (${ids.length} fiches) · total ${Object.keys(byId).length}`);
      break;
    }
    // Tolérance "pages vides" seulement pour /movies (le tri az ne couvre pas tout)
    if (useEmptyTolerance) {
      if (fresh === 0) {
        empty += 1;
        if (empty >= 20) {
          console.log(`${kind} : 20 pages sans nouveauté, fin à la page ${page} · total ${Object.keys(byId).length}`);
          break;
        }
      } else {
        empty = 0;
      }
    }
  }
  return added;
}

// Les trois endpoints films/animes/séries
console.log("=== Récupération films (/movies) ===");
await harvestOne("movies", 400, true);    // tolérance pour /movies
console.log("=== Récupération animes (/animes) ===");
await harvestOne("animes", 400, false);  // pas de tolérance : on va au bout
console.log("=== Récupération séries (/series) ===");
await harvestOne("series", 400, false);  // pas de tolérance : on va au bout

// Les films trouvés par `harvest-anime-movies.mjs` (rail « Films » des séries)
// ne sont pas dans /movies : on les conserve au lieu de les effacer à chaque
// relance. Repère : ils portent un champ `via` (la série qui les a révélés).
const harvested = await plan.find({ sort: "all", via: { $exists: true } }).toArray();
for (const doc of harvested) {
  if (!byId[doc.id]) {
    byId[doc.id] = {
      id: doc.id,
      mediaType: doc.mediaType,
      tmdbId: doc.tmdbId,
      slug: doc.slug,
      title: doc.title,
      posterPath: doc.posterPath,
      year: doc.year,
      voteAverage: doc.voteAverage,
      via: doc.via,
    };
  }
}
console.log("films gardés du rail « Films » :", harvested.length);

// Écriture SANS effacement préalable : un `deleteMany` d'abord laissait la
// collection vide pendant tout le remplissage (des minutes), et un arrêt au
// milieu du script — ou une erreur d'insertion — perdait tout le plan, y
// compris les films du rail « Films ». Ici chaque fiche est remplacée une à
// une, puis les fiches que Miaw ne liste plus sont retirées à la fin.
const entries = Object.keys(byId).map((id) => byId[id]);
const docs = entries.map((entry, rank) => ({ ...entry, _id: `all:${entry.id}`, sort: "all", rank, seen: Date.now() }));
const keptIds = new Set(docs.map((doc) => doc._id));
const before = await plan.countDocuments({ sort: "all" });
for (let i = 0; i < docs.length; i += 2000) {
  const batch = docs.slice(i, i + 2000);
  await plan.bulkWrite(
    batch.map((doc) => ({ replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true } })),
    { ordered: false },
  ).catch((error) => console.log(String(error).slice(0, 140)));
}
// Nettoyage : ce que Miaw ne propose plus et qui n'a pas été récupéré ailleurs.
const stale = (await plan.find({ sort: "all" }, { projection: { _id: 1 } }).toArray())
  .map((doc) => doc._id)
  .filter((id) => !keptIds.has(id));
if (stale.length > 0) await plan.deleteMany({ _id: { $in: stale } });
console.log(
  `écrit : ${docs.length} fiches dans "all" (${docs.length - startCount} nouvelles) · retirées : ${stale.length} · avant : ${before}`,
);
await client.close();