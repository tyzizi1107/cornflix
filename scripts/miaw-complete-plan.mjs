/**
 * Catalogue COMPLET Miaw → collection `miawPlan`, tri `all`.
 *
 * Combine deux sources :
 * 1. Pagination simple (/movies, /animes, /series) — détecte le nb de pages dynamiquement
 * 2. Tris classés (az, rating, recent) — trouve des fiches que la pagination simple manque
 *
 *   npx tsx scripts/miaw-complete-plan.mjs
 */
import { MongoClient } from "mongodb";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const ITEM = /\{"kind":"(series|movie)","id":(\d+),"slug":"((?:[^"\\]|\\.)*)","title":"((?:[^"\\]|\\.)*)","posterPath":(null|"(?:[^"\\]|\\.)*"),"year":(\d{4}|null)(?:,"voteAverage":([\d.]+|null))?/g;

const client = new MongoClient(process.env.MONGODB_URI);
await client.connect();
const db = client.db(process.env.MONGODB_DB || "animevision");
const plan = db.collection("miawPlan");

// Drapeaux d'appartenance : id → 1 si connu
const flags = {};
const byId = {};

function loadExisting(sort) {
  return plan.find({ sort }).toArray();
}

async function initializeFlags() {
  // Charge tout ce qu'on a déjà (tous les tris)
  const sorts = ["az", "recent", "rating", "all"];
  let total = 0;
  for (const sort of sorts) {
    const docs = await loadExisting(sort);
    for (const doc of docs) {
      if (flags[doc.id]) continue;
      flags[doc.id] = 1;
      byId[doc.id] = {
        id: doc.id,
        mediaType: doc.mediaType,
        tmdbId: doc.tmdbId,
        slug: doc.slug,
        title: doc.title,
        posterPath: doc.posterPath,
        year: doc.year,
        voteAverage: doc.voteAverage,
      };
      total++;
    }
  }
  console.log("Initialisé depuis la base :", total, "fiches");
  return total;
}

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

// 1) Pagination simple sans sort : /movies, /animes, /series
async function harvestPages(kind, maxPages) {
  let added = 0;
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
    if (page % 20 === 0) console.log(`  ${kind} page ${page} · +${added} · total ${Object.keys(byId).length}`);
    if (ids.length < 40) {
      console.log(`  ${kind} : fin à la page ${page} (${ids.length} fiches) · total ${Object.keys(byId).length}`);
      break;
    }
  }
  return added;
}

// 2) Tris classés : ?sort=az|rating|recent sur /movies et /series
async function harvestSort(kind, sort, maxPages) {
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
    if (page % 20 === 0) console.log(`  ${kind}?sort=${sort} page ${page} · +${added} · total ${Object.keys(byId).length}`);
    if (ids.length < 40) {
      console.log(`  ${kind}?sort=${sort} : fin à la page ${page} (${ids.length} fiches)`);
      break;
    }
    if (fresh === 0) {
      empty += 1;
      if (empty >= 20) {
        console.log(`  ${kind}?sort=${sort} : 20 pages sans nouveauté, fin à la page ${page}`);
        break;
      }
    } else {
      empty = 0;
    }
  }
  return added;
}

await initializeFlags();

console.log("\n=== 1) Pagination simple ===");
await harvestPages("movies", 100);
await harvestPages("animes", 50);
await harvestPages("series", 200);

console.log("\n=== 2) Tris classés (films) ===");
for (const sort of ["az", "rating", "recent"]) {
  await harvestSort("movies", sort, 400);
}

console.log("\n=== 3) Tris classés (séries) ===");
for (const sort of ["az", "rating", "recent"]) {
  await harvestSort("series", sort, 400);
}

const entries = Object.keys(byId).map((id) => byId[id]);
const movies = entries.filter(e => e.mediaType === "movie");
const series = entries.filter(e => e.mediaType === "tv");
console.log(`\nTotal fusionné : ${entries.length} (films: ${movies.length}, séries: ${series.length})`);

// Écrit le tri "all"
await plan.deleteMany({ sort: "all" });
const docs = entries.map((entry, rank) => ({ ...entry, _id: `all:${entry.id}`, sort: "all", rank, seen: Date.now() }));
for (let i = 0; i < docs.length; i += 2000) {
  await plan.insertMany(docs.slice(i, i + 2000), { ordered: false }).catch(() => undefined);
}
console.log(`Écrit : ${docs.length} fiches dans "all"`);

await client.close();