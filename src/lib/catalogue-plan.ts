import { COLLECTIONS, KINDS, getDb, scopedCollection } from "./mongodb";
import { activityTimestamp, latestActivity, sortCatalogueRecency } from "./catalogue-recency.mjs";
import { summaryFromDocument, getAdminOverrides, catalogueCollection, loadCatalogueExclusions, catalogueVisibilityClauses, withCatalogueVisibility, type CatalogueDocument } from "./catalogue-db";
import type { AnimeSummary } from "./anime-types";
import { hiddenIds } from "./availability";
import type { MediaType } from "./tmdb";
import { runCatalogueImport } from "./catalogue-import";
export type CatalogueEntry = {
  id: string; // `tv-37854` / `movie-1726`
  mediaType: MediaType;
  tmdbId: number;
  slug: string;
  title: string;
  posterPath: string | null;
  year: number | null;
  date?: string | null;
  voteAverage: number | null;
  /** Logo transparent TMDB (PNG), quand la fiche en a un. */
  logoTmdb?: string | null;
  /**
   * Ancien marqueur des fiches importées hors listes Miaw : elles doivent
   * survivre à un rafraîchissement du plan.
   */
  via?: string;
  sourceUpdated?: string | null;
  anime?: boolean;
  source?: "franime" | "moviez" | "authorized";
  poster?: string | null;
  banner?: string | null;
  genres?: string[];
  synopsis?: string;
  aliases?: string[];
};

export type CatalogueSort = "recent" | "az" | "rating";
export type CatalogueNewRelease = AnimeSummary & { sourceUpdatedAt: number | null };

/** Le catalogue complet est relu au plus une fois toutes les 5 minutes :
 *  l'accueil, les favoris et la recherche partagent la même lecture. Le
 *  résultat est aussi gardé sur disque pour que le premier chargement d'un
 *  serveur redémarré n'attende pas la base distante. */
const ENTRIES_TTL = 5 * 60_000;
const ENTRIES_SNAPSHOT = [process.cwd(), ".cache", "catalogue-entries.json"];
type EntriesHost = {
  __cornCatalogueEntries?: { at: number; data: CatalogueEntry[] };
  __cornCatalogueEntriesPending?: Promise<CatalogueEntry[]>;
  __cornCatalogueEntriesRefresh?: Promise<unknown>;
};

async function readEntriesSnapshot(): Promise<{ at: number; data: CatalogueEntry[] } | null> {
  try {
    // Lecture synchrone : en développement, un gros fichier lu par une promesse
    // est recopié dans les traces React et alourdit la réponse.
    const { readFileSync } = await import("node:fs");
    const path = await import("node:path");
    const raw = readFileSync(path.join(...ENTRIES_SNAPSHOT), "utf8");
    const parsed = JSON.parse(raw) as { at?: unknown; data?: unknown };
    if (typeof parsed.at === "number" && Array.isArray(parsed.data)) {
      return { at: parsed.at, data: parsed.data as CatalogueEntry[] };
    }
  } catch {
    /* Premier démarrage : le fichier n'existe pas encore. */
  }
  return null;
}

async function writeEntriesSnapshot(snapshot: { at: number; data: CatalogueEntry[] }): Promise<void> {
  try {
    const { promises: fs } = await import("node:fs");
    const path = await import("node:path");
    const file = path.join(...ENTRIES_SNAPSHOT);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(temp, JSON.stringify(snapshot));
    await fs.rename(temp, file);
  } catch {
    /* Écriture disque facultative : le cache mémoire reste disponible. */
  }
}

function entryFromDocument(doc: CatalogueDocument): CatalogueEntry {
  const item = summaryFromDocument(doc);
  const mediaType: MediaType = item.type.toLowerCase() === "film" || doc.id.startsWith("movie-") ? "movie" : "tv";
  return {id:doc.id,mediaType,tmdbId:Number(doc.tmdbId ?? /^(?:tv|movie)-(\d+)$/.exec(doc.id)?.[1] ?? 0),
    slug:doc.miawSlug??doc.animeSamaSlug??doc.dessinAnimeSlug??doc.id,title:item.titre,posterPath:null,year:doc.year??null,voteAverage:item.score,
    date:item.date,poster:item.affiche,banner:item.banniere,genres:item.genres,synopsis:item.synopsis,aliases:item.autresNoms,
    anime:item.type.toLowerCase()==="anime",sourceUpdated:latestActivity([doc.sourceActivityAt])??latestActivity([doc.createdAt,doc.updatedAt])};
}

async function loadCatalogueEntries(): Promise<CatalogueEntry[]> {
  const db = await getDb();
  const docs = await scopedCollection<CatalogueDocument>(db, COLLECTIONS.catalogue, KINDS.anime)
    .find(
      { $and: [{ mergedInto: { $exists: false } }, ...catalogueVisibilityClauses(await loadCatalogueExclusions())] },
      {projection:{seasons:0,miawSeasons:0,franimeSeasons:0,cast:0}},
    ).toArray();
  return sortCatalogueRecency(docs.map(entryFromDocument));
}

async function refreshCatalogueEntries(host: EntriesHost): Promise<CatalogueEntry[]> {
  const data = await loadCatalogueEntries();
  const at = Date.now();
  host.__cornCatalogueEntries = { at, data };
  void writeEntriesSnapshot({ at, data });
  return data;
}

function refreshEntriesInBackground(host: EntriesHost): void {
  if (host.__cornCatalogueEntriesRefresh) return;
  host.__cornCatalogueEntriesRefresh = refreshCatalogueEntries(host)
    .catch(() => undefined)
    .finally(() => { host.__cornCatalogueEntriesRefresh = undefined; });
}

/** Le catalogue ne lit plus que les fiches locales. Aucun import distant. */
export async function siteCatalogueEntries(): Promise<CatalogueEntry[]> {
  const host = globalThis as typeof globalThis & EntriesHost;
  const cached = host.__cornCatalogueEntries;
  if (cached) {
    if (Date.now() - cached.at >= ENTRIES_TTL) refreshEntriesInBackground(host);
    return cached.data;
  }
  if (host.__cornCatalogueEntriesPending) return host.__cornCatalogueEntriesPending;
  const pending = (async () => {
    const snapshot = await readEntriesSnapshot();
    if (snapshot && snapshot.data.length > 0) {
      host.__cornCatalogueEntries = snapshot;
      if (Date.now() - snapshot.at >= ENTRIES_TTL) refreshEntriesInBackground(host);
      return snapshot.data;
    }
    return refreshCatalogueEntries(host);
  })().finally(() => {
    if (host.__cornCatalogueEntriesPending === pending) host.__cornCatalogueEntriesPending = undefined;
  });
  host.__cornCatalogueEntriesPending = pending;
  return pending;
}
export function invalidateCataloguePlan() {
  const host = globalThis as typeof globalThis & EntriesHost;
  delete host.__cornCatalogueEntries;
  delete host.__cornCatalogueEntriesPending;
  void (async () => {
    try {
      const { promises: fs } = await import("node:fs");
      const path = await import("node:path");
      await fs.rm(path.join(...ENTRIES_SNAPSHOT), { force: true });
    } catch {
      /* Rien à supprimer. */
    }
  })();
}
export async function refreshCatalogue(onAcquired?:()=>Promise<void>) {
  return runCatalogueImport(110_000,onAcquired);
}
async function withoutHidden<T extends { id: string }>(items: T[]): Promise<T[]> {
  if (items.length === 0) return items;
  const hidden = await hiddenIds(items.map((entry) => entry.id));
  return hidden.size === 0 ? items : items.filter((entry) => !hidden.has(entry.id));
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
    autresNoms: entry.aliases ?? [],
    // ⚠️ « film » en minuscules : `AnimeCard` et `Hero` testent `type === "film"`.
    // Avec « Film » (majuscule), toutes les affiches portaient l'étiquette
    // « Série » — constaté sur 1001 Pattes, 12 Monkeys, 13 Hours…
    type: entry.mediaType === "movie" ? "film" : entry.anime ? "anime" : "serie",
    synopsis: entry.synopsis ?? "",
    affiche: entry.poster ?? posterUrl(entry.posterPath),
    banniere: entry.banner ?? null,
    logo: entry.logoTmdb ?? null,
    genres: entry.genres ?? [],
    score: entry.voteAverage ?? 0,
    date: entry.date || (entry.year ? `${entry.year}-01-01` : ""),
    animeSource: false,
    sourceUpdatedAt: Number.isFinite(Date.parse(entry.sourceUpdated ?? "")) ? Date.parse(entry.sourceUpdated ?? "") : null,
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
      if (!entry.tmdbId) return;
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
export async function cataloguePage(options: {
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
  const plan = await siteCatalogueEntries();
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
// Ne transfère que les champs utiles aux cartes de l'accueil (pas les saisons,
// épisodes, casting ni surcharges complètes).
const HOME_PROJECTION = {
  _id: 0, id: 1, numero: 1, tmdbId: 1, title: 1, originalTitle: 1, titles: 1, synopsis: 1,
  genres: 1, format: 1, affiche: 1, afficheSmall: 1, banniere: 1, rating: 1, tmdbRating: 1,
  startDate: 1, year: 1, sourceActivityAt: 1, createdAt: 1, updatedAt: 1,
  miawSlug: 1, animeSamaSlug: 1, dessinAnimeSlug: 1,
  "adminOverride.titre": 1, "adminOverride.synopsis": 1, "adminOverride.affiche": 1,
  "adminOverride.banniere": 1, "adminOverride.logo": 1, "adminOverride.genres": 1,
  "adminOverride.autresNoms": 1, "adminOverride.date": 1,
};

/** Fiche catalogue → carte publique, avec l'identifiant interne stable de l'accueil. */
function homeSummary(doc: CatalogueDocument): AnimeSummary {
  return { ...summaryFromDocument(doc), id: doc.id };
}

/** Le hero épinglé ne lit que les fiches demandées, jamais tout le catalogue. */
export async function homePins(ids: string[]) {
  const unique = [...new Set(ids.filter((id): id is string => typeof id === "string" && Boolean(id.trim())))];
  if (!unique.length) return [];
  const [col, exclusions] = await Promise.all([catalogueCollection(), loadCatalogueExclusions()]);
  const docs = await col.find(
    withCatalogueVisibility({ mergedInto: { $exists: false }, id: { $in: unique } }, exclusions),
    { projection: HOME_PROJECTION },
  ).toArray();
  const byId = new Map(docs.map((doc) => [doc.id, homeSummary(doc)]));
  const items = unique.flatMap((id) => byId.get(id) ?? []);
  return withoutHidden(items);
}

/** Dernières fiches ajoutées, lues directement en base avec une limite bornée. */
export async function catalogueNewReleases(limit = 24): Promise<CatalogueNewRelease[]> {
  const size = Math.max(1, Math.min(200, limit));
  const [col, exclusions] = await Promise.all([catalogueCollection(), loadCatalogueExclusions()]);
  const windowSize = Math.min(400, Math.max(size + 20, size * 2));
  const baseFilter = { mergedInto: { $exists: false } };
  const started = new Date(0);
  const [byActivity, byCreated] = await Promise.all([
    col.find(
      withCatalogueVisibility({ ...baseFilter, sourceActivityAt: { $gte: started } }, exclusions),
      { projection: HOME_PROJECTION },
    ).sort({ sourceActivityAt: -1, id: 1 }).limit(windowSize).toArray(),
    col.find(
      withCatalogueVisibility({ ...baseFilter, createdAt: { $gte: started } }, exclusions),
      { projection: HOME_PROJECTION },
    ).sort({ createdAt: -1, id: 1 }).limit(windowSize).toArray(),
  ]);
  const byId = new Map<string, CatalogueDocument>();
  for (const doc of [...byActivity, ...byCreated]) byId.set(doc.id, doc);
  const entries = [...byId.values()].map(entryFromDocument)
    .filter((entry) => activityTimestamp(entry.sourceUpdated) > 0)
    .sort((a, b) => activityTimestamp(b.sourceUpdated) - activityTimestamp(a.sourceUpdated))
    .slice(0, size);
  const kept = await withoutHidden(entries);
  return kept.map((entry) => ({ ...entryToSummary(entry), sourceUpdatedAt: activityTimestamp(entry.sourceUpdated) || null }));
}

/** Les mieux notées, sans charger tout le catalogue. */
export async function catalogueTopRated(limit = 12): Promise<AnimeSummary[]> {
  const size = Math.max(1, Math.min(200, limit));
  const [col, exclusions] = await Promise.all([catalogueCollection(), loadCatalogueExclusions()]);
  const docs = await col.find(
    withCatalogueVisibility({
      mergedInto: { $exists: false },
      tmdbId: { $gt: 0 },
      tmdbRating: { $gt: 0 },
    }, exclusions),
    { projection: HOME_PROJECTION },
  ).sort({ tmdbRating: -1, popularite: -1, id: 1 }).limit(Math.min(600, Math.max(size + 30, size * 3))).toArray();
  const items = docs.map(homeSummary)
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, size);
  return withoutHidden(items);
}

/**
 * Échantillon borné pour les rubriques de l'accueil : les meilleures fiches
 * suffisent aux groupes et aux découvertes, plus les fiches explicitement
 * choisies dans la mise en page. Le catalogue complet n'est jamais chargé.
 */
export async function homeCatalogueSample(extraIds: string[] = [], limit = 360): Promise<AnimeSummary[]> {
  const size = Math.max(120, Math.min(800, limit));
  const uniqueExtra = [...new Set(extraIds.filter((id): id is string => typeof id === "string" && Boolean(id.trim())))];
  const [col, exclusions] = await Promise.all([catalogueCollection(), loadCatalogueExclusions()]);
  const [sampleDocs, extraDocs] = await Promise.all([
    col.find(
      withCatalogueVisibility({
        mergedInto: { $exists: false },
        tmdbRating: { $gt: 0 },
      }, exclusions),
      { projection: HOME_PROJECTION },
    ).sort({ tmdbRating: -1, popularite: -1, id: 1 }).limit(size).toArray(),
    uniqueExtra.length
      ? col.find(
          withCatalogueVisibility({ mergedInto: { $exists: false }, id: { $in: uniqueExtra } }, exclusions),
          { projection: HOME_PROJECTION },
        ).toArray()
      : Promise.resolve([] as CatalogueDocument[]),
  ]);
  const byId = new Map<string, AnimeSummary>();
  for (const doc of [...sampleDocs, ...extraDocs]) byId.set(doc.id, homeSummary(doc));
  return withoutHidden([...byId.values()]);
}

