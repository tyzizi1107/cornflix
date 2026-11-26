/**
 * Films d'animes → collection `miawPlan`, tri `all`.
 *
 * Pourquoi ce script : `/movies` (catalogue général) et `/animes` ne listent
 * pas les films d'animes. Mesuré : les 4 films « My Hero Academia » sont sur
 * Miaw et absents des deux listes, mais présents dans le rail « Films » de
 * leur série (`https://miaw.tv/series/<slug>`).
 *
 * Méthode : on part de chaque série du plan, on lit son rail « Films », et on
 * ajoute les films inconnus (id TMDB). Les fiches sont complètes : le payload
 * `{"item":{…}}` donne kind/id/slug/title/posterPath/year/runtime/voteAverage.
 *
 *   node harvest-anime-movies.mjs [limite]
 */
import { MongoClient } from "mongodb";
import fs from "node:fs";

const env = fs.readFileSync(new URL("./.env.local", import.meta.url), "utf8");
const read = (key) => {
  const match = new RegExp(`^${key}=(.*)$`, "m").exec(env);
  return match ? match[1].trim() : process.env[key];
};

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const LIMIT = Number(process.argv[2] || 0);
const CONCURRENCY = 6;

const client = new MongoClient(read("MONGODB_URI"));
await client.connect();
const db = client.db(read("MONGODB_DB") || "animevision");
const plan = db.collection("miawPlan");

const known = new Set(
  (await plan.find({ sort: "all" }, { projection: { _id: 0, id: 1 } }).toArray()).map((doc) => doc.id),
);
const series = await plan
  .find({ sort: "all", mediaType: "tv" }, { projection: { _id: 0, id: 1, tmdbId: 1, slug: 1, title: 1 } })
  .toArray();
console.log(`séries à parcourir : ${series.length} · fiches connues : ${known.size}`);

/** Films cités dans le rail « Films » d'une série. */
function filmsOf(html) {
  const text = String(html).replace(/\\"/g, '"').replace(/\\u0026/g, "&");
  const marker = "series-films-title";
  if (!text.includes(marker)) return [];
  const from = text.indexOf(marker);
  const found = new Map();
  for (const match of text.matchAll(/"movie:(\d+)"/g)) {
    if (match.index < from) continue;
    const chunk = text.slice(match.index, match.index + 900);
    const item = /\{"item":(\{.*?\}),"priority"/.exec(chunk);
    if (!item) continue;
    try {
      const value = JSON.parse(item[1]);
      if (value?.kind === "movie" && typeof value.id === "number") found.set(value.id, value);
    } catch {
      // entrée illisible : ignorée
    }
  }
  return [...found.values()];
}

const added = [];
let cursor = 0;
async function worker() {
  while (cursor < series.length && (!LIMIT || cursor < LIMIT)) {
    const entry = series[cursor];
    cursor += 1;
    if (!entry.slug) continue;
    try {
      const response = await fetch(`https://miaw.tv/series/${entry.slug}`, {
        headers: { "User-Agent": UA },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) continue;
      const films = filmsOf(await response.text());
      for (const film of films) {
        const id = `movie-${film.id}`;
        if (known.has(id)) continue;
        known.add(id);
        added.push({
          id,
          mediaType: "movie",
          tmdbId: film.id,
          slug: film.slug,
          title: film.title,
          posterPath: film.posterPath ?? null,
          year: film.year ?? null,
          voteAverage: typeof film.voteAverage === "number" ? film.voteAverage : null,
          via: entry.id,
        });
        console.log(`+ ${id} ${film.title} (${film.year ?? "?"}) ← ${entry.title}`);
      }
    } catch {
      // série injoignable : on continue
    }
    if (cursor % 250 === 0) console.log(`… ${cursor}/${series.length} séries · ${added.length} films`);
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, worker));
console.log(`films ajoutés : ${added.length}`);
if (added.length > 0) {
  const maxRank = (await plan.find({ sort: "all" }).sort({ rank: -1 }).limit(1).toArray())[0]?.rank ?? 0;
  const docs = added.map((entry, index) => ({
    ...entry,
    _id: `all:${entry.id}`,
    sort: "all",
    rank: maxRank + 1 + index,
    seen: Date.now(),
  }));
  for (let i = 0; i < docs.length; i += 1000) {
    await plan.insertMany(docs.slice(i, i + 1000), { ordered: false }).catch((error) => console.log(String(error).slice(0, 120)));
  }
  console.log(`écrit dans "all" : ${docs.length}`);
}
await client.close();
