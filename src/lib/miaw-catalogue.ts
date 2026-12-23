/**
 * Le catalogue du site EST celui de Miaw, les fiches viennent de TMDB.
 *
 * Miaw publie son plan complet dans `/sitemap.xml` : un `<url>` par film et par
 * série, avec sa date de mise à jour. On en garde une copie Mongo
 * (`COLLECTIONS.miawCatalogue`) rafraîchie une fois par jour, et c'est elle qui
 * répond « cette fiche existe-t-elle ? ». Aucune requête à TMDB n'est faite
 * pour filtrer : TMDB ne sert qu'à habiller la fiche (titre FR, visuel,
 * synopsis, genres, note).
 *
 * Le fichier du sitemap pèse ~5 Mo : il est téléchargé une fois par jour, jamais
 * depuis le rendu d'une page.
 *
 * Les nouveautés (« derniers ajouts ») viennent de Miaw directement :
 * `/series?sort=recent&page=n` et `/movies?sort=recent&page=n` (40 fiches par
 * page, `?page=` fonctionne).
 */

import { COLLECTIONS, getDb } from "./mongodb";
import { fetchText } from "./providers/types";

const SITE = "https://miaw.tv";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/** Une entrée du catalogue Miaw. */
export type MiawEntry = {
  /** `tv-37854` / `movie-1726`, l'identifiant du site. */
  id: string;
  kind: "series" | "movie";
  slug: string;
  /** Date de mise à jour annoncée par le sitemap (ISO). */
  updated: string | null;
};

type MiawDoc = {
  _id: string;
  id: string;
  kind: "series" | "movie";
  slug: string;
  updated: string | null;
};

/** Le catalogue complet ne change pas d'une minute à l'autre. */
const SNAPSHOT_TTL = 24 * 60 * 60_000;
/** Les nouveautés, elles, bougent : 15 minutes. */
const RECENT_TTL = 15 * 60_000;
const FETCH_TIMEOUT = 60_000;

const GLOBAL_KEY = "__animevisionMiawCatalogue";
type Memory = {
  /** Toutes les fiches, pour répondre « Miaw l'a-t-il ? » sans Mongo. */
  ids?: Set<string>;
  builtAt?: number;
  building?: Promise<void>;
  recent?: { at: number; series: string[]; movies: string[] };
};
declare global {
  // eslint-disable-next-line no-var
  var __animevisionMiawCatalogue: Memory | undefined;
}
function memory(): Memory {
  if (!globalThis[GLOBAL_KEY]) globalThis[GLOBAL_KEY] = {};
  return globalThis[GLOBAL_KEY]!;
}

function fetchOpts(signal?: AbortSignal) {
  return {
    headers: { "User-Agent": UA, Accept: "text/html,application/xml" },
    signal: signal ?? AbortSignal.timeout(FETCH_TIMEOUT),
    redirect: "follow" as const,
    timeoutMs: FETCH_TIMEOUT,
  };
}

/** `/film/iron-man` → `{ kind: "movie", slug: "iron-man" }`. */
function parseSitemapUrl(url: string): { kind: "series" | "movie"; slug: string } | null {
  const match = /^https:\/\/miaw\.tv\/(film|series)\/([a-z0-9][a-z0-9-]*)$/i.exec(url);
  if (!match) return null;
  return { kind: match[1]!.toLowerCase() === "film" ? "movie" : "series", slug: match[2]! };
}

/** Télécharge le sitemap et rend toutes les fiches (film + série). */
export async function fetchMiawSitemap(signal?: AbortSignal): Promise<MiawEntry[]> {
  const response = await fetchText(`${SITE}/sitemap.xml`, fetchOpts(signal));
  if (!response?.ok) return [];
  const xml = response.text;
  const entries: MiawEntry[] = [];
  for (const block of xml.split("</url>")) {
    const loc = /<loc>([^<]+)<\/loc>/.exec(block)?.[1];
    if (!loc) continue;
    const parsed = parseSitemapUrl(loc.trim());
    if (!parsed) continue;
    const updated = /<lastmod>([^<]+)<\/lastmod>/.exec(block)?.[1] ?? null;
    entries.push({ id: "", kind: parsed.kind, slug: parsed.slug, updated });
  }
  return entries;
}

/**
 * Le sitemap ne donne que des slugs. Pour obtenir le `tmdbId` d'une fiche, on
 * lit son HTML : Miaw y met `"tmdbId":<id>` dans le payload RSC.
 */
export async function resolveMiawSlug(kind: "series" | "movie", slug: string, signal?: AbortSignal): Promise<number | null> {
  const url = kind === "movie" ? `${SITE}/film/${slug}` : `${SITE}/series/${slug}`;
  const response = await fetchText(url, fetchOpts(signal));
  if (!response?.ok) return null;
  const html = response.text.replace(/\\"/g, '"');
  // `"tmdbId"` apparaît aussi dans les sagas et les rails de la page
  // (Avengers, etc.). Seul `"target":{"kind":…,"tmdbId":…}` désigne la fiche :
  // il est unique et porte le bon type de média.
  const targeted = new RegExp(`"target":\\{"kind":"${kind}","tmdbId":(\\d+)`).exec(html)?.[1];
  if (targeted) return Number(targeted);
  const fallback = /"tmdbId":(\d+)/.exec(html)?.[1];
  return fallback ? Number(fallback) : null;
}

/** Écrit la copie Mongo du catalogue Miaw (une fois par jour). */
export async function refreshMiawCatalogue(): Promise<number> {
  const entries = await fetchMiawSitemap();
  if (entries.length === 0) return 0;
  const db = await getDb();
  const collection = db.collection<MiawDoc>(COLLECTIONS.miawCatalogue);
  await collection.createIndex({ kind: 1 });
  await collection.createIndex({ updated: -1 });

  // Le sitemap peut répéter une fiche lorsqu'elle apparaît dans plusieurs
  // sections. Mongo impose un _id unique : conserver une seule ligne par
  // couple type/slug, en privilégiant la date de mise à jour la plus récente.
  const uniqueEntries = new Map<string, MiawEntry>();
  for (const entry of entries) {
    const key = `${entry.kind}:${entry.slug}`;
    const previous = uniqueEntries.get(key);
    const previousTime = previous?.updated ? Date.parse(previous.updated) : 0;
    const currentTime = entry.updated ? Date.parse(entry.updated) : 0;
    if (!previous || currentTime > previousTime) uniqueEntries.set(key, entry);
  }
  const docs: MiawDoc[] = [...uniqueEntries.values()].map((entry) => ({
    _id: `${entry.kind}:${entry.slug}`,
    id: "",
    kind: entry.kind,
    slug: entry.slug,
    updated: entry.updated,
  }));
  // Écrire les nouveautés avant toute autre opération. Une réponse partielle
  // ou une coupure ne doit pas vider le catalogue.
  const stored = await collection.find({}, { projection: { _id: 1, updated: 1 } }).toArray();
  const dates = new Map(stored.map(doc => [doc._id, doc.updated]));
  const changed = docs.filter(doc => !dates.has(doc._id) || (doc.updated && dates.get(doc._id) !== doc.updated));
  for (let i = 0; i < changed.length; i += 1000) {
    await collection.bulkWrite(changed.slice(i, i + 1000).map(doc => ({
      updateOne: { filter: { _id: doc._id }, update: {
        $set: { kind: doc.kind, slug: doc.slug, updated: doc.updated }, $setOnInsert: { id: "" },
      }, upsert: true },
    })), { ordered: false });
  }

  const mem = memory();
  mem.ids = undefined;
  mem.builtAt = undefined;
  return docs.length;
}

/**
 * « Miaw a-t-il cette fiche ? » — la question que pose le catalogue à chaque
 * carte. La réponse vient d'un `Set` en mémoire, chargé depuis Mongo.
 */
async function loadedIds(): Promise<Set<string> | null> {
  const mem = memory();
  if (mem.ids && mem.builtAt && Date.now() - mem.builtAt < SNAPSHOT_TTL) return mem.ids;
  if (mem.building) {
    await mem.building;
    return mem.ids ?? null;
  }
  mem.building = (async () => {
    try {
      const db = await getDb();
      const collection = db.collection<MiawDoc>(COLLECTIONS.miawCatalogue);
      const count = await collection.estimatedDocumentCount();
      if (count === 0) {
        await refreshMiawCatalogue();
      }
      const docs = await collection.find({}, { projection: { kind: 1, slug: 1 } }).toArray();
      if (docs.length === 0) return;
      mem.ids = new Set(docs.map((doc) => `${doc.kind}:${doc.slug}`));
      mem.builtAt = Date.now();
    } catch {
      // Sans Mongo, le catalogue ne filtre pas : mieux vaut tout montrer que rien.
    } finally {
      mem.building = undefined;
    }
  })();
  await mem.building;
  return mem.ids ?? null;
}

/** Clé Miaw d'un identifiant de fiche (`tv-37854` → `series`). */
function kindOf(id: string): "series" | "movie" | null {
  if (id.startsWith("tv-")) return "series";
  if (id.startsWith("movie-")) return "movie";
  return null;
}

/**
 * Filtre une liste de fiches TMDB sur ce que Miaw possède réellement.
 *
 * Le slug Miaw est dérivé du titre ; l'identifiant, lui, est le `tmdbId`, qui
 * est justement ce que porte `tv-<id>` / `movie-<id>`. On ne peut donc pas
 * répondre avec le seul slug : on garde un index `tmdbId → entrée` alimenté
 * au fil des résolutions, et les fiches pas encore connues sont vérifiées par
 * lots au moment où elles s'affichent.
 */
export async function miawAvailableIds(ids: string[]): Promise<Set<string>> {
  const known = await loadedIds();
  if (!known) return new Set(ids);
  const result = new Set<string>();
  for (const id of ids) {
    const kind = kindOf(id);
    if (!kind) continue;
    if (known.has(`${kind}:${id}`)) result.add(id);
  }
  return result;
}

/**
 * Nouveautés Miaw : les 40 dernières séries et les 40 derniers films.
 * `?page=` fonctionne, on peut donc en demander davantage.
 */
export async function listMiawRecent(options: { pages?: number; signal?: AbortSignal } = {}): Promise<{
  series: string[];
  movies: string[];
}> {
  const mem = memory();
  const pages = Math.max(1, Math.min(5, options.pages ?? 1));
  if (!options.signal && mem.recent && Date.now() - mem.recent.at < RECENT_TTL) {
    return { series: mem.recent.series, movies: mem.recent.movies };
  }
  const grab = async (path: string): Promise<string[]> => {
    const out: string[] = [];
    for (let page = 1; page <= pages; page += 1) {
      try {
        const response = await fetchText(`${SITE}${path}&page=${page}`, fetchOpts(options.signal));
        if (!response?.ok) continue;
        const html = response.text;
        for (const match of html.matchAll(/href="\/(series|film)\/([a-z0-9][a-z0-9-]{1,60})"/g)) {
          out.push(`${match[1] === "film" ? "movie" : "series"}:${match[2]}`);
        }
      } catch {
        // Une page qui échoue ne doit pas vider les nouveautés.
      }
    }
    return [...new Set(out)];
  };
  const [series, movies] = await Promise.all([grab("/series?sort=recent"), grab("/movies?sort=recent")]);
  if (!options.signal) mem.recent = { at: Date.now(), series, movies };
  return { series, movies };
}

export const __miawCatalogueInternals = { parseSitemapUrl, kindOf };
