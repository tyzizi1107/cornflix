/**
 * Le catalogue Miaw, tel quel — Miaw EST le catalogue.
 *
 * Le site ne montre plus ce que TMDB propose (des dizaines de milliers de
 * fiches dont Miaw ne possède rien) : il montre ce que Miaw diffuse, et rien
 * d'autre. Chaque liste de Miaw (`/?sort=…&page=n`, 40 fiches par page) est lue
 * dans son HTML : le payload RSC y écrit pour chaque carte un objet
 * `{"kind":"series","id":300523,"slug":"the-blue-road","title":"…",
 *   "posterPath":"/x.jpg","year":2026,"voteAverage":7.6}`.
 *
 * L'`id` est le tmdbId, le `posterPath` un chemin TMDB : Miaw s'appuie sur TMDB
 * pour les images, mais c'est bien son plan qui décide de ce qui existe ici.
 *
 * Résultat mis en cache : 30 min en mémoire, et une copie Mongo pour survivre à
 * un redémarrage. La veille (voir `src/lib/freshness.ts`) peut forcer le
 * rafraîchissement.
 */

import { COLLECTIONS, getDb } from "@/lib/mongodb";
import { getAdminOverrides } from "@/lib/catalogue-db";
import type { AnimeSummary } from "@/lib/anime-types";
import { hiddenIds } from "@/lib/availability";
import { fetchText, type MediaType } from "@/lib/providers/types";

const SITE = "https://miaw.tv";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/** Une fiche du catalogue, telle que Miaw l'affiche. */
export type CatalogueEntry = {
  id: string; // `tv-37854` / `movie-1726`
  mediaType: MediaType;
  tmdbId: number;
  slug: string;
  title: string;
  posterPath: string | null;
  year: number | null;
  voteAverage: number | null;
  /** Logo transparent TMDB (PNG), quand la fiche en a un. */
  logoTmdb?: string | null;
  /**
   * Série qui a révélé ce film (`harvest-anime-movies.mjs`), quand il ne vient
   * pas des listes Miaw : ces fiches doivent survivre à un rafraîchissement.
   */
  via?: string;
};

export type CatalogueSort = "recent" | "az" | "rating";
export type MiawNewRelease = AnimeSummary & { sourceUpdatedAt: number | null };

type MiawDoc = CatalogueEntry & {
  _id: string;
  // `all` est la fiche fusionnée des trois tris, écrite par
  // `scripts/miaw-films-plan.mjs`.
  sort: CatalogueSort | "all";
  rank: number;
  seen: number;
};

const PAGE_SIZE = 40;
/** Miaw s'arrête autour de 145 pages de séries et 640 de films. */
const MAX_PAGES = 700;

const memory = () => {
  const g = globalThis as unknown as {
    __miawPlan?: {
      lists: Record<string, { at: number; items: CatalogueEntry[] }>;
      building?: Record<string, Promise<CatalogueEntry[] | null>>;
    };
  };
  g.__miawPlan ??= { lists: {} };
  return g.__miawPlan;
};

const LIST_TTL = 30 * 60_000;
// Invalidation manuelle : décommentez la ligne ci-dessous pour forcer le rafraîchissement
// if (process.env.NODE_ENV !== "production") LIST_TTL = 0;

/** Extrait les fiches d'une page de liste Miaw. */
export function parseMiawList(html: string): CatalogueEntry[] {
  const text = html.replace(/\\"/g, '"');
  const pattern =
    /\{"kind":"(series|movie)","id":(\d+),"slug":"([^"]+)","title":"((?:[^"\\]|\\.)*)","posterPath":(null|"(?:[^"\\]|\\.)*"),"year":(\d{4}|null),"voteAverage":([\d.]+|null)\}/g;
  const out: CatalogueEntry[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(pattern)) {
    const mediaType: MediaType = match[1] === "movie" ? "movie" : "tv";
    const tmdbId = Number(match[2]);
    if (!Number.isFinite(tmdbId) || tmdbId <= 0) continue;
    const id = `${mediaType === "movie" ? "movie" : "tv"}-${tmdbId}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      mediaType,
      tmdbId,
      slug: match[3]!,
      title: match[4]!.replace(/\\"/g, '"').trim(),
      posterPath: match[5] === "null" ? null : match[5]!.slice(1, -1),
      year: match[6] === "null" ? null : Number(match[6]),
      voteAverage: match[7] === "null" ? null : Number(match[7]),
    });
  }
  return out;
}

async function fetchListPage(
  kind: "series" | "movies",
  sort: CatalogueSort,
  page: number,
  signal?: AbortSignal,
  site = SITE,
): Promise<CatalogueEntry[]> {
  const url = `${site}/${kind}?sort=${sort}&page=${page}`;
  try {
    const response = await fetchText(url, {
      headers: { "User-Agent": UA, Accept: "text/html" },
      signal: signal ?? AbortSignal.timeout(15_000),
      redirect: "follow",
      timeoutMs: 15_000,
    });
    if (!response?.ok) return [];
    return parseMiawList(response.text);
  } catch {
    return [];
  }
}

/**
 * Toutes les fiches d'un tri, séries et films confondus.
 *
 * `budgetMs` borne le temps passé : une page complète coûte ~1 s, et l'accueil
 * ne peut pas attendre 700 pages. On garde donc la copie Mongo quand elle
 * existe, et on ne reconstruit en entier que sur demande explicite
 * (`refreshPlan`).
 */
async function buildList(
  sort: CatalogueSort,
  options: { budgetMs?: number; signal?: AbortSignal; from?: number; to?: number; into?: Map<string, CatalogueEntry> } = {},
): Promise<CatalogueEntry[]> {
  const started = Date.now();
  const budget = options.budgetMs ?? 60_000;
  const merged = options.into ?? new Map<string, CatalogueEntry>();
  const out: CatalogueEntry[] = [];
  const seen = new Set<string>(merged.keys());
  for (const kind of ["series", "movies"] as const) {
    for (let page = options.from ?? 1; page <= (options.to ?? MAX_PAGES); page += 1) {
      if (Date.now() - started > budget) return out;
      const items = await fetchListPage(kind, sort, page, options.signal);
      // Page vide = fin de la liste (Miaw renvoie 2 fiches sur les pages hors
      // limite : 40 ou rien ne sont les seules réponses valables).
      if (items.length === 0) break;
      for (const item of items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        out.push(item);
      }
      if (items.length < PAGE_SIZE) break;
    }
  }
  return out;
}

/**
 * Le plan COMPLET de Miaw.
 *
 * Aucun tri ne suffit : `?sort=recent` s'arrête à 5 920 séries mais ne montre
 * que 160 films, `?sort=az` donne 2 319 films, `?sort=rating` en ajoute
 * d'autres. Mesuré sur Miaw : l'union des trois tris fait **9 864 fiches**
 * (5 920 séries, 3 944 films). C'est cet ensemble qui décide du catalogue.
 */
async function buildEverything(options: { budgetMs?: number; signal?: AbortSignal } = {}): Promise<CatalogueEntry[]> {
  const started = Date.now();
  const budget = options.budgetMs ?? 20 * 60_000;
  const merged = new Map<string, CatalogueEntry>();
  for (const sort of ["recent", "az", "rating"] as CatalogueSort[]) {
    if (Date.now() - started > budget) break;
    const items = await buildList(sort, { budgetMs: budget - (Date.now() - started), signal: options.signal, into: merged });
    for (const item of items) merged.set(item.id, item);
  }
  return [...merged.values()];
}

/**
 * Le catalogue complet : la collection `miawPlan` tri « all » quand elle
 * existe (8 325 fiches mesurées), sinon le plan `recent`.
 */
export async function miawPlanAll(): Promise<CatalogueEntry[]> {
  const mem = memory();
  const hit = mem.lists.all;
  if (hit && Date.now() - hit.at < LIST_TTL) return hit.items;
  try {
    const db = await getDb();
    const docs = await db.collection<MiawDoc>(COLLECTIONS.miawPlan).find({ sort: "all" }).sort({ rank: 1 }).toArray();
    if (docs.length >= 100) {
      const items = docs.map((doc) => ({
        id: doc.id,
        mediaType: doc.mediaType,
        tmdbId: doc.tmdbId,
        slug: doc.slug,
        title: doc.title,
        posterPath: doc.posterPath,
        year: doc.year,
        voteAverage: doc.voteAverage,
      }));
      mem.lists.all = { at: Date.now(), items };
      return items;
    }
  } catch {
    // Sans base : plan par tri.
  }
  return miawPlan("recent");
}

/** Lit la copie Mongo du plan (écrite par la veille). */
async function readPlanFromDb(sort: CatalogueSort, limit = 0): Promise<CatalogueEntry[] | null> {
  try {
    const db = await getDb();
    const collection = db.collection<MiawDoc>(COLLECTIONS.miawPlan);
    const total = await collection.estimatedDocumentCount();
    if (total === 0) return null;
    let docs = await collection.find({ sort }).sort({ rank: 1 }).limit(limit).toArray();
    // Repli sur le catalogue COMPLET (`all`) : les tris `az` / `recent` ne
    // couvrent qu'une partie des films (Miaw plafonne leur pagination), alors
    // que `all` réunit les trois tris — 8 325 fiches mesurées.
    if (docs.length < 100) {
      docs = await collection.find({ sort: "all" }).sort({ rank: 1 }).limit(limit).toArray();
    }
    if (docs.length < 100) return null;
    return docs.map((doc) => ({
      id: doc.id,
      mediaType: doc.mediaType,
      tmdbId: doc.tmdbId,
      slug: doc.slug,
      title: doc.title,
      posterPath: doc.posterPath,
      year: doc.year,
      voteAverage: doc.voteAverage,
    }));
  } catch {
    return null;
  }
}

/**
 * Le plan Miaw pour un tri donné, du plus rapide au plus complet :
 * mémoire → Mongo → Miaw lui-même (budget court).
 */
export async function miawPlan(sort: CatalogueSort = "az"): Promise<CatalogueEntry[]> {
  const mem = memory();
  const hit = mem.lists[sort];
  if (hit && Date.now() - hit.at < LIST_TTL) return hit.items;

  const fromDb = await readPlanFromDb(sort);
  if (fromDb) {
    mem.lists[sort] = { at: Date.now(), items: fromDb };
    return fromDb;
  }
  const built = await buildList(sort, { budgetMs: 25_000 });
  if (built.length > 0) mem.lists[sort] = { at: Date.now(), items: built };
  return built;
}

/**
 * Reconstruit le plan complet chez Miaw et l'écrit en base.
 *
 * C'est l'opération longue (quelques minutes pour ~28 000 fiches) : elle est
 * appelée par la veille, jamais par une page.
 */
export async function refreshPlan(options: { sort?: CatalogueSort | "all" } = {}): Promise<{ entries: number; wrote: number }> {
  const sort = options.sort ?? "az";
  const entries = await buildEverything({ budgetMs: 20 * 60_000 });
  if (entries.length === 0) return { entries: 0, wrote: 0 };
  const db = await getDb();
  const collection = db.collection<MiawDoc>(COLLECTIONS.miawPlan);
  await collection.createIndex({ sort: 1, rank: 1 });
  await collection.createIndex({ id: 1 });
  // ⚠️ Pas de `deleteMany` avant le remplissage : la collection restait vide
  // pendant plusieurs minutes et un arrêt au milieu perdait tout le plan.
  // Les films du rail « Films » des séries (champ `via`) ne viennent pas des
  // listes Miaw : ils seraient effacés à chaque rafraîchissement.
  const harvested =
    sort === "all"
      ? await collection.find({ sort: "all", via: { $exists: true } }).toArray()
      : [];
  const known = new Set(entries.map((entry) => entry.id));
  for (const doc of harvested) {
    if (known.has(doc.id)) continue;
    known.add(doc.id);
    entries.push({
      id: doc.id,
      mediaType: doc.mediaType,
      tmdbId: doc.tmdbId,
      slug: doc.slug,
      title: doc.title,
      posterPath: doc.posterPath,
      year: doc.year,
      voteAverage: doc.voteAverage,
      via: doc.via,
    });
  }
  const docs: MiawDoc[] = entries.map((entry, rank) => ({
    ...entry,
    _id: `${sort}:${entry.id}`,
    sort,
    rank,
    seen: Date.now(),
  }));
  const kept = new Set(docs.map((doc) => doc._id));
  for (let i = 0; i < docs.length; i += 2000) {
    const batch = docs.slice(i, i + 2000);
    await collection
      .bulkWrite(
        batch.map((doc) => ({ replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true } })),
        { ordered: false },
      )
      .catch(() => undefined);
  }
  // Nettoyage : ce que Miaw ne liste plus et qui n'a pas été récupéré ailleurs.
  const stale = (await collection.find({ sort }, { projection: { _id: 1 } }).toArray())
    .map((doc) => doc._id)
    .filter((id) => !kept.has(id));
  if (stale.length > 0) await collection.deleteMany({ _id: { $in: stale } });
  const mem = memory();
  mem.lists[sort] = { at: Date.now(), items: entries };
  return { entries: entries.length, wrote: docs.length };
}

/**
 * Recherche directe chez Miaw.
 *
 * Le plan (`miawPlan`) ne contient que ce que les listes Miaw montrent : les
 * listes s'arrêtent à 60 pages (~2 400 fiches) par tri et par type, et une
 * fiche comme « Berserk » (2016) n'y figure pas alors que Miaw la propose et la
 * lit. Sa recherche, elle, la connaît : on l'interroge donc pour tout titre
 * demandé, et chaque fiche trouvée est ajoutée au plan.
 */
type MiawSearchHit = {
  kind: "series" | "movie";
  id: number;
  slug: string;
  title: string;
  posterPath: string | null;
  year: number | null;
  available?: boolean;
  anime?: boolean;
};

const searchMemory = () => {
  const g = globalThis as unknown as { __miawSearch?: Map<string, { at: number; items: CatalogueEntry[] }> };
  g.__miawSearch ??= new Map();
  return g.__miawSearch;
};

const SEARCH_TTL = 10 * 60_000;

/** Les fiches Miaw qui répondent à un titre (celles qui sont lisibles). */
export async function miawSearch(query: string): Promise<CatalogueEntry[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const mem = searchMemory();
  const key = q.toLowerCase();
  const hit = mem.get(key);
  if (hit && Date.now() - hit.at < SEARCH_TTL) return withoutHidden(hit.items);
  let items: CatalogueEntry[] = [];
  try {
    const response = await fetchText(`${SITE}/api/search?q=${encodeURIComponent(q)}`, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      redirect: "follow",
      timeoutMs: 12_000,
    });
    if (response?.ok) {
      const body = JSON.parse(response.text) as { data?: { titles?: MiawSearchHit[] } };
      items = (body.data?.titles ?? [])
        .filter((item) => item.available !== false && Number(item.id) > 0)
        .map((item) => ({
          id: `${item.kind === "movie" ? "movie" : "tv"}-${item.id}`,
          mediaType: item.kind === "movie" ? ("movie" as MediaType) : ("tv" as MediaType),
          tmdbId: Number(item.id),
          slug: item.slug,
          title: item.title,
          posterPath: item.posterPath ?? null,
          year: item.year ?? null,
          voteAverage: null,
        }));
    }
  } catch {
    items = [];
  }
  mem.set(key, { at: Date.now(), items });
  const visible = await withoutHidden(items);
  schedulePlanChecks(visible.map((entry) => entry.id), 4);
  return visible;
}

/**
 * Les fiches trouvées chez Miaw qui manquent au plan, écrites en base.
 *
 * Écriture silencieuse : si la base refuse, la recherche fonctionne quand même
 * pour cet appel, simplement la fiche n'est pas encore au catalogue.
 */
async function rememberSearchHits(items: CatalogueEntry[]): Promise<void> {
  if (items.length === 0) return;
  try {
    const db = await getDb();
    const collection = db.collection<MiawDoc>(COLLECTIONS.miawPlan);
    const rank = Number.MAX_SAFE_INTEGER - 1000;
    await collection.bulkWrite(
      items.map((item, index) => {
        const doc: MiawDoc = {
          _id: `all:${item.id}`,
          id: item.id,
          mediaType: item.mediaType,
          tmdbId: item.tmdbId,
          slug: item.slug,
          title: item.title,
          posterPath: item.posterPath,
          year: item.year,
          voteAverage: item.voteAverage,
          sort: "all",
          rank: rank + index,
          seen: Date.now(),
        };
        return { replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true } };
      }),
      { ordered: false },
    );
    // La liste en mémoire doit voir les nouvelles fiches tout de suite.
    const mem = memory();
    const list = mem.lists.all;
    if (list) {
      const known = new Set(list.items.map((entry) => entry.id));
      const added = items.filter((entry) => !known.has(entry.id));
      if (added.length > 0) list.items = [...list.items, ...added];
    }
  } catch {
    /* base indisponible : la fiche reste servie pour cette requête */
  }
}

/** La collection du plan, pour les scripts qui doivent la lire à jour. */
export async function miawPlanCollection() {
  const db = await getDb();
  return db.collection<MiawDoc>(COLLECTIONS.miawPlan);
}

/** Une fiche par identifiant, sans savoir à quel tri elle appartient. */
export async function miawEntry(id: string): Promise<CatalogueEntry | null> {
  const plan = await miawPlan("az");
  return plan.find((entry) => entry.id === id) ?? null;
}

/** Nombre de fiches connues, pour l'affichage « X titres disponibles ». */
export async function miawPlanSize(): Promise<number> {
  const plan = await miawPlan("az");
  return plan.length;
}

/* -------------------------------------------------------------------------- */
/* Ce que le site affiche                                                     */
/* -------------------------------------------------------------------------- */

/** Retire les fiches vérifiées sans aucun flux (cache local uniquement). */
async function withoutHidden<T extends { id: string }>(items: T[]): Promise<T[]> {
  if (items.length === 0) return items;
  const hidden = await hiddenIds(items.map((entry) => entry.id));
  return hidden.size === 0 ? items : items.filter((entry) => !hidden.has(entry.id));
}

/** Vérifie en arrière-plan les fiches inconnues affichables. */
function schedulePlanChecks(ids: string[], limit = 12): void {
  if (ids.length === 0) return;
  void import("./availability-check")
    .then(({ scheduleAvailabilityChecks }) => scheduleAvailabilityChecks(ids, { limit }))
    .catch(() => undefined);
}

/** Affiche TMDB d'un chemin Miaw (`/abc.jpg` → URL `w500`). */
function posterUrl(path: string | null): string | null {
  if (!path) return null;
  return `https://image.tmdb.org/t/p/w500${path}`;
}

/** Une fiche Miaw → une carte du site (le format qu'attendent les composants). */
export function entryToSummary(entry: CatalogueEntry): AnimeSummary {
  return {
    id: entry.id,
    titre: entry.title,
    autresNoms: [],
    // ⚠️ « film » en minuscules : `AnimeCard` et `Hero` testent `type === "film"`.
    // Avec « Film » (majuscule), toutes les affiches portaient l'étiquette
    // « Série » — constaté sur 1001 Pattes, 12 Monkeys, 13 Hours…
    type: entry.mediaType === "movie" ? "film" : "serie",
    synopsis: "",
    affiche: posterUrl(entry.posterPath),
    banniere: null,
    logo: entry.logoTmdb ?? null,
    genres: [],
    score: entry.voteAverage ?? 0,
    date: entry.year ? `${entry.year}-01-01` : "",
  };
}

/** Normalisation pour la recherche : sans accents, en minuscules. */
function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}


/* -------------------------------------------------------------------------- */
/* Logos TMDB                                                                 */
/* -------------------------------------------------------------------------- */

const LOGO_ROOT = "https://image.tmdb.org/t/p/w500";
/** Un logo change rarement : une semaine de cache suffit largement. */
const LOGO_TTL = 7 * 24 * 60 * 60_000;
const logoCache = new Map<string, { at: number; url: string | null }>();
const logoPending = new Map<string, Promise<string | null>>();

/**
 * Logo transparent d'une fiche, pris chez TMDB (`/tv/<id>/images`).
 *
 * Préférence : logo français, puis anglais, puis n'importe lequel. Un logo en
 * `.svg` est écarté (les navigateurs n'affichent pas tous les SVG distants de
 * la même façon dans un `<img>`), et le résultat est mémorisé : une page
 * d'accueil ne fait donc qu'une poignée de requêtes la première fois.
 */
export async function tmdbLogo(mediaType: MediaType, tmdbId: number): Promise<string | null> {
  const key = `${mediaType}-${tmdbId}`;
  const hit = logoCache.get(key);
  if (hit && Date.now() - hit.at < LOGO_TTL) return hit.url;
  const inFlight = logoPending.get(key);
  if (inFlight) return inFlight;

  const request = (async () => {
    try {
      const { tmdbTry } = await import("./tmdb");
      const data = await tmdbTry<{ logos?: Array<{ file_path: string; iso_639_1: string | null }> }>(
        `/${mediaType}/${tmdbId}/images`,
        { include_image_language: "fr,en,null" },
        LOGO_TTL,
      );
      const logos = (data?.logos ?? []).filter((logo) => !logo.file_path.endsWith(".svg"));
      const best =
        logos.find((logo) => logo.iso_639_1 === "fr") ??
        logos.find((logo) => logo.iso_639_1 === "en") ??
        logos[0] ??
        null;
      return best ? `${LOGO_ROOT}${best.file_path}` : null;
    } catch {
      return null;
    }
  })();

  logoPending.set(key, request);
  const url = await request;
  logoPending.delete(key);
  logoCache.set(key, { at: Date.now(), url });
  return url;
}

/** Ajoute le logo TMDB à une série de fiches (en parallèle, borné). */
async function withLogos(entries: CatalogueEntry[], includeLogos = true): Promise<AnimeSummary[]> {
  const summaries = entries.map(entryToSummary);
  if (includeLogos) await Promise.all(
    entries.map(async (entry, index) => {
      const url = await tmdbLogo(entry.mediaType, entry.tmdbId);
      if (url) summaries[index]!.logo = url;
    }),
  );
  // Applique les overrides admin (affiche, bannière, logo, titre…) pour que les
  // modifications saisies dans l'administration apparaissent partout.
  try {
    const overrides = await getAdminOverrides(entries.map((e) => e.id));
    for (let i = 0; i < summaries.length; i++) {
      const o = overrides.get(entries[i]!.id);
      if (!o) continue;
      const s = summaries[i]!;
      summaries[i] = {
        ...s,
        titre: o.titre || s.titre,
        synopsis: o.synopsis ?? s.synopsis,
        affiche: o.affiche || s.affiche,
        banniere: o.banniere || s.banniere,
        logo: o.logo || s.logo,
        genres: o.genres ?? s.genres,
        autresNoms: o.autresNoms ?? s.autresNoms,
        date: o.date || s.date,
      };
    }
  } catch {
    // ignore
  }
  return summaries;
}

/**
 * Une page de catalogue, dans l'ordre de Miaw.
 *
 * Aucun appel TMDB : tout vient du plan. Miaw est trié par ajout, du plus
 * récent au plus ancien, ce qui est justement l'ordre que le site veut.
 */
export async function miawCataloguePage(options: {
  q?: string;
  mediaType?: MediaType | "all";
  sort?: string | null;
  page?: number;
  pageSize?: number;
} = {}): Promise<{
  items: AnimeSummary[];
  total: number;
  page: number;
  pages: number;
  pageSize: number;
  genres: Array<{ name: string; count: number }>;
  totalCatalog: number;
}> {
  // `miawPlan("recent")` ne voit que le tri `recent`, qui laisse de côté la
  // majorité des films : le catalogue COMPLET (« all ») est prioritaire.
  const plan = await miawPlanAll();
  const pageSize = Math.max(1, Math.min(60, options.pageSize ?? 24));
  const wanted = normalize(options.q ?? "");
  let items = plan;
  if (options.mediaType && options.mediaType !== "all") {
    items = items.filter((entry) => entry.mediaType === options.mediaType);
  }
  if (wanted) {
    // Tous les mots doivent apparaître, dans le titre ou le slug.
    const words = wanted.split(" ").filter(Boolean);
    items = items.filter((entry) => {
      const haystack = `${normalize(entry.title)} ${normalize(entry.slug)}`;
      return words.every((word) => haystack.includes(word));
    });
  }
  if (options.sort === "az") {
    items = [...items].sort((a, b) => a.title.localeCompare(b.title, "fr"));
  } else if (options.sort === "note") {
    items = [...items].sort((a, b) => (b.voteAverage ?? 0) - (a.voteAverage ?? 0));
  }
  // Le masquage doit précéder le total et la pagination : une fiche sans flux
  // ne doit ni apparaître ni décaler les pages du catalogue.
  items = await withoutHidden(items);
  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.max(1, Math.min(pages, Math.floor(options.page ?? 1)));
  const slice = items.slice((page - 1) * pageSize, page * pageSize);
  return {
    items: await withLogos(slice),
    total,
    page,
    pages,
    pageSize,
    genres: [],
    totalCatalog: plan.length,
  };
}

/**
 * Les nouveautés de Miaw : les fiches les plus récemment ajoutées à son
 * catalogue, séries et films mêlés.
 */
/** Le hero épinglé ne doit pas attendre la lecture de tout le catalogue. */
export async function homePins(ids: string[]) {
  if (!ids.length) return [];
  const collection = await miawPlanCollection();
  const docs = await collection.find({ sort: "all", id: { $in: ids } }).toArray();
  const byId = new Map(docs.map(doc => [doc.id, doc]));
  const entries = await withoutHidden(ids.flatMap(id => byId.get(id) ?? []));
  return withLogos(entries, false);
}

async function homeEntries(sort: "recent" | "rating", limit: number) {
  const size = Math.max(1, Math.min(200, limit));
  const cached = memory().lists[sort];
  if (cached && Date.now() - cached.at < LIST_TTL) return cached.items.slice(0, size);
  const items = await readPlanFromDb(sort, Math.max(100, size));
  return (items ?? await miawPlan(sort)).slice(0, size);
}

export async function miawNewReleases(limit = 24): Promise<MiawNewRelease[]> {
  const size = Math.max(1, Math.min(200, limit));
  // Priorité au rail « Ajoutés récemment » de la page d'accueil Miaw : les
  // listes `?sort=recent` classiques ne contiennent pas toujours les mêmes
  // fiches que ce rail (films et séries récemment mis en avant).
  const { homeUpdates } = await import("./miaw-updates");
  const updates = await homeUpdates().catch(() => null);
  const rawEntries: CatalogueEntry[] = updates?.recent?.length
    ? updates.recent.slice(0, size)
    : await homeEntries("recent", size);
  const entries = await withoutHidden(rawEntries);
  const summaries = await withLogos(entries, false);
  const sourceDates = new Map<string, number>();

  if (entries.length > 0) {
    const sourceKeys = entries.map((entry) => `${entry.mediaType === "movie" ? "movie" : "series"}:${entry.slug}`);
    try {
      const db = await getDb();
      const collection = db.collection<{ _id: string; updated: string | null }>(COLLECTIONS.miawCatalogue);
      const docs = await collection.find(
        { _id: { $in: sourceKeys } },
        { projection: { _id: 1, updated: 1 } },
      ).toArray();

      // Si la copie du sitemap ne connaît pas ces ajouts, la relire au plus
      // une fois par heure. L'heure affichée vient de Miaw, pas du démarrage.
      const known = new Set(docs.map((doc) => doc._id));
      const hasMissing = sourceKeys.some((key) => !known.has(key));
      const refreshState = globalThis as typeof globalThis & { __miawSourceDateRefreshAt?: number };
      if (hasMissing && Date.now() - (refreshState.__miawSourceDateRefreshAt ?? 0) >= 60 * 60_000) {
        refreshState.__miawSourceDateRefreshAt = Date.now();
        // Les dates manquantes seront disponibles au prochain rafraîchissement.
        void import("./miaw-catalogue").then(m => m.refreshMiawCatalogue()).catch(() => undefined);
      }

      for (const doc of docs) {
        const timestamp = doc.updated ? Date.parse(doc.updated) : Number.NaN;
        if (Number.isFinite(timestamp) && timestamp > 0) sourceDates.set(doc._id, timestamp);
      }
    } catch {
      // Ne pas empêcher l'affichage du catalogue quand la copie de dates échoue.
    }
  }

  return summaries.map((summary, index) => {
    const entry = entries[index]!;
    const key = `${entry.mediaType === "movie" ? "movie" : "series"}:${entry.slug}`;
    return { ...summary, sourceUpdatedAt: sourceDates.get(key) ?? null };
  });
}

/** Les mieux notées du plan (`?sort=rating` chez Miaw). */
export async function miawTopRated(limit = 12): Promise<AnimeSummary[]> {
  const entries = await withoutHidden(await homeEntries("rating", limit));
  return withLogos(entries, false);
}

export const __miawPlanInternals = { parseMiawList, SITE };

/** Complète le plan avec les cartes publiées hors des listes paginées. */
export async function syncHomeTitles() {
  const { homeUpdates } = await import("./miaw-updates");
  const { getProviderConfig } = await import("./providers/config");
  const config = await getProviderConfig("miaw");
  if (config?.enabled === false) return;
  const site = new URL(config?.site || SITE).origin;
  const db = await getDb();
  const state = db.collection<{ _id: string; series: number; movies: number; turn: number; offset?: number; retrySeries?: boolean; retryMovies?: boolean }>(COLLECTIONS.freshness);
  const cursor = await state.findOne({ _id: "catalogue-pages" });
  const turn = cursor?.turn ?? 0;
  // Les premières pages captent les sorties. Le curseur parcourt le reste en continu.
  const scan = async (kind: "series" | "movies") => {
    const page = cursor?.[kind] || 2;
    const [first, batch] = await Promise.all([1, page].map(n => fetchListPage(kind, "recent", n, undefined, site)));
    // En fin de catalogue, recommencer le parcours. Réessayer une page vide une fois.
    const empty = !batch.length && first.length > 0;
    const retry = kind === "series" ? cursor?.retrySeries : cursor?.retryMovies;
    const next = empty ? (retry ? 2 : page) : !batch.length ? page : page >= MAX_PAGES || batch.length < 3 ? 2 : page + 1;
    return { first, batch, next, retry: empty && !retry };
  };
  const [home, tv, films] = await Promise.all([homeUpdates(true), scan("series"), scan("movies")]);
  const { episodes } = home;
  const recentTitles = Array.from({ length: Math.max(tv.first.length, films.first.length) },
    (_, i) => [tv.first[i], films.first[i]]).flat().filter(Boolean);
  const homeRecent = home.recent ?? [];
  const titles = [...new Map([...homeRecent, ...recentTitles, ...home.titles, ...tv.batch, ...films.batch, ...tv.first, ...films.first]
    .map(entry => [entry.id, entry])).values()];
  if (!titles.length) throw new Error("Aucune fiche reçue");
  const collection = await miawPlanCollection();
  if (tv.first.length >= 20 && films.first.length >= 20) {
    await collection.bulkWrite(recentTitles.map((entry, rank) => ({
      updateOne: { filter: { _id: "recent:" + entry.id }, update: { $set: { ...entry,
        sort: "recent" as const, rank: rank - 100, seen: Date.now() } }, upsert: true },
    })), { ordered: false });
    await collection.updateMany({ sort: "recent", rank: { $lt: 0 }, id: { $nin: recentTitles.map(e => e.id) } },
      { $set: { rank: 1000000 } });
    delete memory().lists.recent;
  }
  const result = await collection.bulkWrite(titles.map((title, index) => ({
    updateOne: {
      filter: { _id: "all:" + title.id },
      update: { $setOnInsert: { ...title, sort: "all" as const, rank: Number.MAX_SAFE_INTEGER - 2000 + index,
        seen: Date.now(), via: "home" } },
      upsert: true,
    },
  })), { ordered: false });
  if (result.upsertedCount) delete memory().lists.all;
  const { catalogueCollection } = await import("./catalogue-db");
  const { documentFromPlan } = await import("./miaw-fiches");
  const catalogue = await catalogueCollection();
  const existing = new Set((await catalogue.find({ id: { $in: titles.map(t => t.id) } },
    { projection: { id: 1 } }).toArray()).map(t => t.id));
  const recent = new Set(episodes.map(e => e.id));
  const homeRecentIds = new Set(homeRecent.map(e => e.id));
  const missing = titles.filter(t => !existing.has(t.id))
    .sort((a,b) => Number(homeRecentIds.has(b.id)) - Number(homeRecentIds.has(a.id))
      || Number(recent.has(b.id)) - Number(recent.has(a.id)))
    .slice(0, Math.max(30, homeRecent.length));
  let enriched = 0;
  for (let i = 0; i < missing.length; i += 4) {
    await Promise.all(missing.slice(i, i + 4).map(async title => {
      const doc = await documentFromPlan(title);
      if (!doc) return;
      const write = await catalogue.updateOne({ id: title.id }, { $setOnInsert: doc }, { upsert: true });
      enriched += write.upsertedCount;
    }));
  }
  if (enriched || result.upsertedCount) (await import("./animes")).clearAnimeCaches();
  const { collectSeasons } = await import("./miaw-seasons");
  const preferred = new Map(episodes.map(e => [e.id, e.season]));
  const batch = new Map<string, CatalogueEntry>();
  const rotate = (items: CatalogueEntry[], limit: number) => {
    for (let i = 0; i < Math.min(limit, items.length); i++) {
      const entry = items[(turn * limit + i) % items.length];
      batch.set(entry.id, entry);
    }
  };
  const byId = new Map(titles.map(t => [t.id, t]));
  const latest = [...preferred.keys()].map(id => byId.get(id)).filter((t): t is CatalogueEntry => !!t);
  for (const entry of latest.slice(0, 3)) batch.set(entry.id, entry);
  rotate(latest.slice(3), 6);
  rotate(tv.first, 3);
  // Rattrapage des séries du plan qui ne passent plus sur l’accueil.
  const background = await collection.find({ sort: "all", mediaType: "tv", slug: { $ne: "" } })
    .sort({ id: 1 }).skip((cursor?.offset ?? 0)).limit(4).toArray();
  for (const entry of background) batch.set(entry.id, entry);
  const budget = AbortSignal.timeout(60000);
  let newEpisodes = 0, failures = 0;
  const pending = [...batch.values()];
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (pending.length && !budget.aborted) {
      const entry = pending.shift()!;
      try {
        const count = await collectSeasons(site, entry, preferred.get(entry.id), budget);
        newEpisodes += count;
      }
      catch { failures++; }
    }
  }));
  const stats = { inserted: result.upsertedCount, enriched, newEpisodes, failures: failures + pending.length };
  await state.updateOne({ _id: "catalogue-pages" }, { $set: {
    series: tv.next, movies: films.next, retrySeries: tv.retry, retryMovies: films.retry, turn: turn + 1,
    offset: background.length < 4 ? 0 : (cursor?.offset ?? 0) + 4, lastRun: new Date(), stats,
  } }, { upsert: true });
  return stats;
}
