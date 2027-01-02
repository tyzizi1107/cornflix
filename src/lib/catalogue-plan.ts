import { COLLECTIONS, KINDS, getDb, scopedCollection } from "./mongodb";
import { activityTimestamp, latestActivity, sortCatalogueRecency, recentCatalogueEntries } from "./catalogue-recency.mjs";
import { summaryFromDocument, getAdminOverrides, loadCatalogueExclusions, catalogueVisibilityClauses, type CatalogueDocument } from "./catalogue-db";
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

async function loadCatalogueEntries(): Promise<CatalogueEntry[]> {
  const db = await getDb();
  const docs = await scopedCollection<CatalogueDocument>(db, COLLECTIONS.catalogue, KINDS.anime)
    .find(
      { $and: [{ mergedInto: { $exists: false } }, ...catalogueVisibilityClauses(await loadCatalogueExclusions())] },
      {projection:{seasons:0,miawSeasons:0,franimeSeasons:0,cast:0}},
    ).toArray();
  return sortCatalogueRecency(docs.map(doc => {
    const item = summaryFromDocument(doc);
    const mediaType: MediaType = item.type.toLowerCase() === "film" || doc.id.startsWith("movie-") ? "movie" : "tv";
    return {id:doc.id,mediaType,tmdbId:Number(doc.tmdbId ?? /^(?:tv|movie)-(\d+)$/.exec(doc.id)?.[1] ?? 0),
      slug:doc.miawSlug??doc.animeSamaSlug??doc.dessinAnimeSlug??doc.id,title:item.titre,posterPath:null,year:doc.year??null,voteAverage:item.score,
      date:item.date,poster:item.affiche,banner:item.banniere,genres:item.genres,synopsis:item.synopsis,aliases:item.autresNoms,
      anime:item.type.toLowerCase()==="anime",sourceUpdated:latestActivity([doc.sourceActivityAt])??latestActivity([doc.createdAt,doc.updatedAt])};
  }));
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
/** Le hero épinglé ne doit pas attendre la lecture de tout le catalogue. */
export async function homePins(ids: string[]) {
  if (!ids.length) return [];
  const byId = new Map((await siteCatalogueEntries()).map(entry => [entry.id, entry]));
  const entries = await withoutHidden(ids.flatMap(id => byId.get(id) ?? []));
  return withLogos(entries, false);
}

async function homeEntries(sort: "recent" | "rating", limit: number) {
  const size = Math.max(1, Math.min(200, limit));
  return [...await siteCatalogueEntries()].filter(entry => entry.tmdbId > 0).sort((a,b) => sort === "rating" ? (b.voteAverage ?? 0)-(a.voteAverage ?? 0) : (b.sourceUpdated??"").localeCompare(a.sourceUpdated??"")).slice(0,size);
}

export async function catalogueNewReleases(limit = 24): Promise<CatalogueNewRelease[]> {
  const size = Math.max(1, Math.min(200, limit));
  const entries = recentCatalogueEntries(await withoutHidden(await siteCatalogueEntries()),size);
  const summaries = await withLogos(entries, false);
  return summaries.map((summary, index) => ({...summary,sourceUpdatedAt:activityTimestamp(entries[index]?.sourceUpdated)||null}));
}

/** Les mieux notées du plan (`?sort=rating` chez Miaw). */
export async function catalogueTopRated(limit = 12): Promise<AnimeSummary[]> {
  const entries = await withoutHidden(await homeEntries("rating", limit));
  return withLogos(entries, false);
}

