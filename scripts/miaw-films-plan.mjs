/**
 * Catalogue complet des films Miaw → collection `miawPlan`, tri `all`.
 *
 * Le tri `az` des pages films est plafonné côté Miaw (`page` au-delà de ~58 ne
 * rend plus de fiches nouvelles). Ce script complète avec les tris `recent` et
 * `rating`, fiche par fiche, sans Set/Map : des tables simples.
 *
 *   npx tsx scripts/miaw-films-plan.mjs
 */
import { MongoClient } from "mongodb";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const ITEM = /\{"kind":"(series|movie)","id":(\d+),"slug":"((?:[^"\\]|\\.)*)","title":"((?:[^"\\]|\\.)*)","posterPath":(null|"(?:[^"\\]|\\.)*"),"year":(\d{4}|null)(?:,"voteAverage":([\d.]+|null))?/g;

const client = new MongoClient(process.env.MONGODB_URI);
await client.connect();
const db = client.db(process.env.MONGODB_DB || "animevision");
const plan = db.collection("miawPlan");

// Départ : les films déjà connus dans le tri `az`.
const flags = {};      // id → 1 si connu
const byId = {};       // id → fiche
for (const doc of await plan.find({ sort: "az" }).toArray()) {
  if (doc.mediaType !== "movie") continue;
  flags[doc.id] = 1;
  byId[doc.id] = { id: doc.id, mediaType: "movie", tmdbId: doc.tmdbId, slug: doc.slug, title: doc.title, posterPath: doc.posterPath, year: doc.year, voteAverage: doc.voteAverage };
}
const startCount = Object.keys(byId).length;
console.log("films connus au départ :", startCount);

function readPage(html) {
  const text = String(html).replace(/\\"/g, '"').replace(/\\u0026/g, "&");
  const items = {};
  for (const m of text.matchAll(ITEM)) {
    if (m[1] !== "movie") continue;
    const id = `movie-${m[2]}`;
    if (items[id]) continue;
    items[id] = {
      id,
      mediaType: "movie",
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

async function harvest(sort, kind, maxPages) {
  let added = 0;
  let empty = 0;
  for (let page = 1; page <= maxPages; page += 1) {
    const html = await (await fetch(`https://miaw.tv/${kind}?sort=${sort}&page=${page}`, { headers: { "User-Agent": UA } })).text();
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
    if (page % 20 === 0) console.log(`${sort}/${kind} page ${page} · +${added} films · total ${Object.keys(byId).length}`);
    // Miaw ne s'arrête jamais de lui-même : ses pages hors limite resservent
    // des fiches déjà vues (mesuré : page 300 encore pleine, 0 nouveauté).
    // On tolère 20 pages sans rien de neuf avant de conclure, pas une seule :
    // sinon un simple doublon de page 2 arrêtait tout le tri.
    if (ids.length < 40) {
      console.log(`${sort}/${kind} : fin à la page ${page} (${ids.length} fiches) · total ${Object.keys(byId).length}`);
      break;
    }
    if (fresh === 0) {
      empty += 1;
      if (empty >= 20) {
        console.log(`${sort}/${kind} : 20 pages sans nouveauté, fin à la page ${page} · total ${Object.keys(byId).length}`);
        break;
      }
    } else {
      empty = 0;
    }
  }
  return added;
}

await harvest("az", "movies", 400);
await harvest("rating", "movies", 400);
await harvest("recent", "movies", 400);

const entries = Object.keys(byId).map((id) => byId[id]);
await plan.deleteMany({ sort: "all" });
const docs = entries.map((entry, rank) => ({ ...entry, _id: `all:${entry.id}`, sort: "all", rank, seen: Date.now() }));
for (let i = 0; i < docs.length; i += 2000) {
  await plan.insertMany(docs.slice(i, i + 2000), { ordered: false }).catch(() => undefined);
}
console.log(`écrit : ${docs.length} fiches dans "all" (${docs.length - startCount} films ajoutés)`);
await client.close();
