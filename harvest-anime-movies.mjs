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

/**
 * Films cités dans le rail « Films » d'une série.
 *
 * ⚠️ Deux formes mesurées sur Miaw, et il faut les deux :
 *   - rail VIDE (« Voir plus ») : des clés `"movie:<id>"` sans contenu —
 *     c'est le cas de « My Hero Academia », et c'est pour ça qu'une première
 *     version ne trouvait que 106 films ;
 *   - rail REMPLI (10 films au plus) : un lien `"href":"/film/<slug>"` et deux
 *     textes, le titre puis « 2018 · 1 h 35 ». C'est là que sont les films
 *     d'animes.
 * Les autres liens `/film/…` de la page (Tendances, similaires) ne sont pas
 * dans ce rail : on ne lit donc qu'après `series-films-title`.
 */
function filmsOf(html) {
  const text = String(html).replace(/\\"/g, '"').replace(/\\u0026/g, "&");
  const marker = "series-films-title";
  if (!text.includes(marker)) return [];
  const from = text.indexOf(marker);
  const found = new Map();

  // Forme 1 : le payload complet, quand le rail est rendu côté serveur.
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

  // Forme 2 : lien + titre + « année · durée ».
  const rail = text.slice(from, from + 12_000);
  const card = /"href":"\/film\/([^"]+)"[\s\S]{0,1400}?"children":"((?:[^"\\]|\\.)*)"\}\],\["\$","span",null,\{"className":"mt-0\.5 block truncate[^"]*","children":"(\d{4}) · ([^"]*)"/g;
  for (const match of rail.matchAll(card)) {
    const [, slug, rawTitle, year, duration] = match;
    // Miaw échappe aussi les apostrophes dans ses chaînes RSC.
    const title = rawTitle.replace(/\\"/g, '"').replace(/\\'/g, "'");
    // Le rail ne donne pas l'id TMDB : on le demande à la recherche Miaw, qui
    // renvoie `{kind,id,slug,…}` pour un slug donné.
    found.set(`slug:${slug}`, { slug, title, year: Number(year), duration });
  }
  return [...found.values()];
}

/** Complète une entrée trouvée par son slug (id TMDB manquant). */
async function resolveSlug(film) {
  const response = await fetch(`https://miaw.tv/api/search?q=${encodeURIComponent(film.title)}`, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) return null;
  const payload = await response.json().catch(() => null);
  const titles = payload?.data?.titles ?? [];
  const hit = titles.find((entry) => entry.kind === "movie" && entry.slug === film.slug);
  if (!hit) return null;
  return {
    kind: "movie",
    id: hit.id,
    slug: hit.slug,
    title: hit.title,
    posterPath: hit.posterPath ?? null,
    year: hit.year ?? film.year,
    voteAverage: typeof hit.voteAverage === "number" ? hit.voteAverage : null,
  };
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
      if (films.length > 0 && process.env.DEBUG_HARVEST === "1") {
        console.log(`rail ${entry.title} (${entry.slug}) : ${JSON.stringify(films).slice(0, 300)}`);
      }
      for (const raw of films) {
        const film = raw.slug && !raw.id ? await resolveSlug(raw) : raw;
        if (!film) {
          if (process.env.DEBUG_HARVEST === "1") console.log("  non résolu :", raw.slug);
          continue;
        }
        const id = `movie-${film.id}`;
        if (known.has(id)) continue;
        known.add(id);
        const doc = {
          id,
          mediaType: "movie",
          tmdbId: film.id,
          slug: film.slug,
          title: film.title,
          posterPath: film.posterPath ?? null,
          year: film.year ?? null,
          voteAverage: typeof film.voteAverage === "number" ? film.voteAverage : null,
          via: entry.id,
        };
        added.push(doc);
        // Écrit tout de suite : un arrêt en cours de route (ou la limite de
        // test) ne doit pas perdre les films déjà trouvés.
        const maxRank =
          (await plan.find({ sort: "all" }).sort({ rank: -1 }).limit(1).toArray())[0]?.rank ?? 0;
        await plan
          .insertOne({ ...doc, _id: `all:${doc.id}`, sort: "all", rank: maxRank + 1, seen: Date.now() })
          .catch(() => undefined);
        console.log(`+ ${id} ${film.title} (${film.year ?? "?"}) ← ${entry.title}`);
      }
    } catch (error) {
      // Série injoignable : on continue, mais on le dit en mode debug — une
      // erreur de code (et non un réseau capricieux) ne doit pas passer pour
      // un « aucun film » silencieux.
      if (process.env.DEBUG_HARVEST === "1") console.log(`  erreur ${entry.slug} :`, String(error).slice(0, 160));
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
