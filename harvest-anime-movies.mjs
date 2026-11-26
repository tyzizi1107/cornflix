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
    // Le rail de la page contient aussi des liens de navigation (« …/critiques »).
    if (slug.includes("/")) continue;
    // Miaw échappe aussi les apostrophes dans ses chaînes RSC.
    const title = rawTitle.replace(/\\"/g, '"').replace(/\\'/g, "'");
    // Le rail ne donne pas l'id TMDB : on le demande à la recherche Miaw, qui
    // renvoie `{kind,id,slug,…}` pour un slug donné.
    found.set(`slug:${slug}`, { slug, title, year: Number(year), duration });
  }
  return [...found.values()];
}

/**
 * Films de la même saga qu'un film donné.
 *
 * Pourquoi : le rail « Les films de l'anime » d'une SÉRIE ne montre que le
 * PREMIER film (mesuré sur « My Hero Academia » : « Two Heroes » seul, alors
 * que Miaw en a quatre). Le bloc « saga » d'une fiche FILM, lui, liste les
 * autres — donc en partant de ce premier film et en suivant les liens, on
 * atteint les suivants (Two Heroes → Heroes Rising → World Heroes' Mission →
 * You're Next).
 */
async function sagaFilms(slug) {
  const response = await fetch(`https://miaw.tv/film/${slug}`, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) return [];
  const text = (await response.text()).replace(/\\"/g, '"').replace(/\\u0026/g, "&");
  const from = text.indexOf("saga-block-title");
  if (from < 0) return [];
  const segment = text.slice(from, from + 8000);
  return [...new Set([...segment.matchAll(/"href":"\/film\/([^"]+)"/g)].map((match) => match[1]))];
}

/** Complète une entrée trouvée par son slug (id TMDB manquant). */
/** Attente d'un nombre de millisecondes. */
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Recherche Miaw, avec attente quand le service limite le débit.
 *
 * Mesuré : après quelques milliers de pages, `/api/search` répond **429** ;
 * `resolveSlug` renvoyait alors `null` et les films du rail étaient ignorés
 * en silence — c'est pourquoi « My Hero Academia » ne donnait jamais que son
 * premier film, déjà en base. On réessaie donc, en espaçant.
 */
async function miawSearch(query, attempt = 0) {
  const response = await fetch(`https://miaw.tv/api/search?q=${encodeURIComponent(query)}`, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 429 && attempt < 5) {
    const retryAfter = Number(response.headers.get("retry-after") ?? 0);
    const delay = retryAfter > 0 ? retryAfter * 1000 : 1500 * (attempt + 1);
    if (process.env.DEBUG_HARVEST === "1") console.log(`  429 sur « ${query} » — attente ${delay} ms`);
    await wait(delay);
    return miawSearch(query, attempt + 1);
  }
  if (!response.ok) return [];
  const payload = await response.json().catch(() => null);
  return payload?.data?.titles ?? [];
}

async function resolveSlug(film) {
  // La recherche Miaw cherche des mots : un titre approximatif (slug découpé)
  // ne donne rien. On essaie donc le titre exact, puis le slug.
  const query = film.title && !film.title.includes("-") ? film.title : (film.title ?? "").replace(/-/g, " ");
  const titles = await miawSearch(query);
  const hit = titles.find((entry) => entry.kind === "movie" && entry.slug === film.slug);
  if (!hit && process.env.DEBUG_HARVEST === "1") console.log("  recherche vide pour", film.slug, "→", titles.length, "résultats");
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

/**
 * File des rails déjà vus, avec leur résultat, dans une collection à part.
 *
 * Pourquoi : la passe complète s'arrête parfois (réseau, arrêt du terminal) et
 * la saga d'un film ne se développe pas toujours du premier coup — mesuré sur
 * « My Hero Academia », où seul « Two Heroes » sortait malgré une logique
 * correcte en isolation. En mémorisant `rail:<série>` (films vus) et
 * `saga:<film>` (saga développée), une nouvelle passe ne refait que ce qui
 * manque, et une saga dont les films n'ont pas tous été écrits est reprise.
 */
const state = db.collection("miawRailState");

const added = [];
/** Sagas déjà parcourues (id TMDB du film), pour ne pas refaire le travail. */
const sagaDone = new Set();
/** Dernier rang utilisé dans `all`, tenu à jour en mémoire. */
const maxRankRef = {
  value: (await plan.find({ sort: "all" }).sort({ rank: -1 }).limit(1).toArray())[0]?.rank ?? 0,
};
let cursor = 0;
async function worker() {
  while (cursor < series.length && (!LIMIT || cursor < LIMIT)) {
    const entry = series[cursor];
    cursor += 1;
    if (!entry.slug) continue;
    try {
      // Un rail déjà lu ET dont tous les films sont en base n'est pas relu.
      const railKey = `rail:${entry.id}`;
      const seenRail = await state.findOne({ _id: railKey }).catch(() => null);
      if (seenRail?.complete) continue;
      const response = await fetch(`https://miaw.tv/series/${entry.slug}`, {
        headers: { "User-Agent": UA },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) continue;
      const films = filmsOf(await response.text());
      if (films.length > 0 && process.env.DEBUG_HARVEST === "1") {
        console.log(`rail ${entry.title} (${entry.slug}) : ${JSON.stringify(films).slice(0, 300)}`);
      }
      // ⚠️ Ne JAMAIS ajouter à `films` pendant ce `for…of` : un tableau
      // agrandi pendant son parcours saute des éléments, et c'est exactement
      // pourquoi les films de saga (Heroes Rising, World Heroes' Mission,
      // You're Next) n'étaient jamais écrits. On construit donc la liste
      // complète à part, puis on l'écrit.
      const expanded = [];
      const seenIds = new Set();
      const push = (item) => {
        if (!item || seenIds.has(item.id)) return;
        seenIds.add(item.id);
        expanded.push(item);
      };
      for (const raw of films) {
        const film = raw.slug && !raw.id ? await resolveSlug(raw) : raw;
        if (!film) {
          if (process.env.DEBUG_HARVEST === "1") console.log("  non résolu :", raw.slug);
          continue;
        }
        push(film);
        // Le rail d'une série ne montre que le premier film : on complète par
        // la saga du film trouvé. La saga est suivie UNE seule fois par film,
        // mémorisée pour toute la passe.
        if (sagaDone.has(film.id)) continue;
        sagaDone.add(film.id);
        const sagaKey = `saga:${film.id}`;
        const sagaState = await state.findOne({ _id: sagaKey }).catch(() => null);
        // Saga déjà développée et complète : on réutilise ce qui avait été trouvé.
        if (sagaState?.complete && Array.isArray(sagaState.slugs)) {
          for (const slug of sagaState.slugs) {
            push(await resolveSlug({ slug, title: slug.replace(/-/g, " ") }));
          }
          continue;
        }
        const queue = [film.slug];
        const seenSlug = new Set(queue);
        while (queue.length > 0) {
          const current = queue.shift();
          for (const next of await sagaFilms(current)) {
            if (seenSlug.has(next)) continue;
            seenSlug.add(next);
            queue.push(next);
            push(await resolveSlug({ slug: next, title: next.replace(/-/g, " ") }));
          }
        }
        await state
          .updateOne(
            { _id: sagaKey },
            {
              $set: {
                at: Date.now(),
                complete: true,
                slugs: [...seenSlug],
                resolved: expanded.map((item) => item.id),
              },
            },
            { upsert: true },
          )
          .catch(() => undefined);
      }
      for (const film of expanded) {
        const id = `movie-${film.id}`;
        if (known.has(id)) continue;
        // `known` est rempli AVANT l'écriture (il évite les doublons entre
        // workers) : si une écriture échoue, il faut le retirer, sinon le film
        // est tenu pour présent pendant toute la passe et n'est jamais écrit.
        known.add(id);
        let written = false;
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
        // Rang en mémoire : un `find().sort({rank:-1})` par film coûtait une
        // requête et, en cas d'échec réseau, faisait tomber tout le bloc.
        const maxRank = maxRankRef.value + 1;
        maxRankRef.value = maxRank;
        // `upsert` et non `insertOne` : si la fiche existe déjà dans `all`
        // (ajoutée par un autre passage), une insertion échouait sur `_id` et
        // l'erreur était avalée — le film n'était alors jamais enregistré.
        try {
          const result = await plan.updateOne(
            { _id: `all:${doc.id}` },
            { $set: { ...doc, sort: "all", rank: maxRank + 1, seen: Date.now() } },
            { upsert: true },
          );
          written = result.acknowledged;
        } catch (error) {
          console.log(`  écriture refusée ${id} :`, String(error).slice(0, 160));
        }
        if (!written) {
          known.delete(id);
          added.pop();
          continue;
        }
        console.log(`+ ${id} ${film.title} (${film.year ?? "?"}) ← ${entry.title}`);
      }
      // Rail noté complet seulement s'il contenait au moins un film. Un rail
      // vide peut être une page tronquée ou bloquée (mesuré : des rails « 0
      // film » revenaient alors qu'ils avaient des films le run suivant), et
      // le marquer complet l'excluait pour de bon.
      if (expanded.length > 0) {
        await state
          .updateOne(
            { _id: railKey },
            { $set: { at: Date.now(), complete: true, films: expanded.length } },
            { upsert: true },
          )
          .catch(() => undefined);
      }
    } catch (error) {
      // Série injoignable : on continue, mais on le dit en mode debug — une
      // erreur de code (et non un réseau capricieux) ne doit pas passer pour
      // un « aucun film » silencieux.
      if (process.env.DEBUG_HARVEST === "1") console.log(`  erreur ${entry.slug} :`, String(error).slice(0, 400));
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
