import { catalogId, getSummariesByIds, siteCatalogueItems } from "@/lib/animes";
import { detailHref, typeLabel, type AnimeSummary } from "@/lib/anime-types";
import type { ContentRequestType } from "@/lib/content-requests";
import { listMangas } from "@/lib/mangas";
import { normalizeTitle, normalizedTitleSimilarity } from "@/lib/title-search";

export type ExistingCatalogueMatch = {
  id: string;
  title: string;
  href: string;
  typeLabel: string;
};

export type SimilarCatalogueMatch = ExistingCatalogueMatch & { score: number };

export type ExistingCatalogueQuery = {
  title: string;
  type: ContentRequestType;
  tmdbId?: number | null;
  tmdbMediaType?: "movie" | "tv" | null;
  /** N'utilise que l'identifiant TMDB, sans construire l'index complet des titres. */
  exactOnly?: boolean;
};

const SIMILAR_THRESHOLD = 0.66;
const TITLE_INDEX_TTL = 10 * 60_000;
const MAX_FUZZY_CANDIDATES = 300;

type IndexedName = { normalized: string; grams: string[] };
type TitleIndexEntry = { match: ExistingCatalogueMatch; names: IndexedName[] };
type TitleIndexData = {
  entries: TitleIndexEntry[];
  byName: Map<string, ExistingCatalogueMatch>;
  grams: Map<string, number[]>;
};
type TitleIndex = TitleIndexData & { at: number; pending?: Promise<TitleIndexData> };

type TitleIndexHost = typeof globalThis & {
  __cornflixTitleIndexVideo?: TitleIndex;
  __cornflixTitleIndexManga?: TitleIndex;
  __cornflixTitleIndexVersion?: number;
};

declare global {
  // eslint-disable-next-line no-var
  var __cornflixTitleIndexVideo: TitleIndex | undefined;
  // eslint-disable-next-line no-var
  var __cornflixTitleIndexManga: TitleIndex | undefined;
  // eslint-disable-next-line no-var
  var __cornflixTitleIndexVersion: number | undefined;
}

function videoMatch(item: AnimeSummary): ExistingCatalogueMatch {
  return {
    id: item.id,
    title: item.titre,
    href: detailHref(item.id, item.type),
    typeLabel: typeLabel(item.type),
  };
}

function bigrams(compact: string): string[] {
  if (compact.length < 2) return compact ? [compact] : [];
  const found = new Set<string>();
  for (let index = 0; index < compact.length - 1; index++) {
    found.add(compact.slice(index, index + 2));
  }
  return [...found];
}

function indexName(value: string): IndexedName {
  const normalized = normalizeTitle(value);
  const compact = normalized.replaceAll(" ", "");
  return { normalized, grams: bigrams(compact) };
}

/**
 * Index des titres du catalogue gardé en mémoire 10 minutes, avec une table
 * exacte (recherche immédiate) et un index par paires de lettres (suggestions
 * proches). Quand il est périmé, l'ancien index est encore servi et le nouveau
 * se construit en arrière-plan : une requête n'attend jamais cette construction.
 * Il est vidé à chaque modification du catalogue (clearAnimeCaches).
 */
async function getTitleIndex(kind: "video" | "manga"): Promise<TitleIndexData> {
  const host = globalThis as TitleIndexHost;
  const key = kind === "manga" ? ("__cornflixTitleIndexManga" as const) : ("__cornflixTitleIndexVideo" as const);
  const current = host[key];
  if (current && Date.now() - current.at < TITLE_INDEX_TTL) return current;
  if (current?.pending) {
    return current.byName.size > 0 || current.entries.length > 0 ? current : current.pending;
  }
  const version = host.__cornflixTitleIndexVersion ?? 0;

  const build = (async (): Promise<TitleIndexData> => {
    const entries: TitleIndexEntry[] = [];
    const byName = new Map<string, ExistingCatalogueMatch>();
    if (kind === "manga") {
      const list = await listMangas();
      for (const entry of list) {
        const rawNames = [entry.titre, entry.titreScan].filter(
          (value): value is string => typeof value === "string" && Boolean(value),
        );
        if (!rawNames.length) continue;
        const match: ExistingCatalogueMatch = {
          id: `manga:${entry.slug}`,
          title: entry.titre,
          href: `/mangas/${entry.slug}`,
          typeLabel: "Manga",
        };
        entries.push({ match, names: rawNames.map(indexName) });
        for (const raw of rawNames) {
          const normalized = normalizeTitle(raw);
          byName.set(normalized, match);
          byName.set(normalized.replaceAll(" ", ""), match);
        }
      }
    } else {
      const items = await siteCatalogueItems("");
      for (const item of items) {
        const rawNames = [item.titre, ...(item.autresNoms ?? [])].filter(
          (value): value is string => typeof value === "string" && Boolean(value),
        );
        if (!rawNames.length) continue;
        const match = videoMatch(item);
        entries.push({ match, names: rawNames.map(indexName) });
        byName.set(normalizeTitle(item.titre), match);
        for (const raw of rawNames) {
          const normalized = normalizeTitle(raw);
          byName.set(normalized, match);
          byName.set(normalized.replaceAll(" ", ""), match);
        }
      }
    }
    const grams = new Map<string, number[]>();
    entries.forEach((entry, entryIndex) => {
      const seen = new Set<string>();
      for (const name of entry.names) for (const gram of name.grams) seen.add(gram);
      for (const gram of seen) {
        const list = grams.get(gram);
        if (list) list.push(entryIndex);
        else grams.set(gram, [entryIndex]);
      }
    });
    const data: TitleIndexData = { entries, byName, grams };
    // Si le catalogue a changé pendant la construction, ne pas garder ce résultat périmé.
    if ((host.__cornflixTitleIndexVersion ?? 0) === version) {
      host[key] = { ...data, at: Date.now() };
    }
    return data;
  })().catch(() => {
    if ((host.__cornflixTitleIndexVersion ?? 0) === version) host[key] = undefined;
    return { entries: [], byName: new Map(), grams: new Map() } as TitleIndexData;
  });

  if (current) {
    // Index périmé : on répond tout de suite avec l'ancien et on rafraîchit derrière.
    host[key] = { ...current, pending: build };
    return current;
  }
  host[key] = { at: 0, entries: [], byName: new Map(), grams: new Map(), pending: build };
  return build;
}

function exactTargets(title: string, type: ContentRequestType | "video"): Set<string> {
  const wanted = normalizeTitle(title);
  if (!wanted) return new Set();
  if (type === "manga") {
    const cleaned = normalizeTitle(
      title.replace(/\b(scan|scans|webtoon|webtoons|manga|mangas)\b/gi, " ").replace(/\s+/g, " ").trim(),
    );
    return new Set([wanted, wanted.replaceAll(" ", ""), cleaned, cleaned.replaceAll(" ", "")].filter(Boolean));
  }
  return new Set([wanted, wanted.replaceAll(" ", "")]);
}

function findExact(byName: Map<string, ExistingCatalogueMatch>, targets: Set<string>): ExistingCatalogueMatch | null {
  for (const target of targets) {
    const match = byName.get(target);
    if (match) return match;
  }
  return null;
}

/**
 * Vérifie plusieurs titres demandés en une passe : un seul appel TMDB/Mongo
 * groupé et une seule lecture des index en cache. Utilisé par la page admin.
 */
export async function findExistingCatalogueItems(
  inputs: ExistingCatalogueQuery[],
): Promise<Array<ExistingCatalogueMatch | null>> {
  const results: Array<ExistingCatalogueMatch | null> = inputs.map(() => null);
  try {
    const tmdbIds = new Map<string, number[]>();
    const mangaChecks: Array<{ index: number; targets: Set<string> }> = [];
    const videoChecks: Array<{ index: number; targets: Set<string> }> = [];

    inputs.forEach((input, index) => {
      const title = input.title.trim();
      if (input.type === "manga") {
        if (!title) return;
        if (input.exactOnly) return;
        const targets = exactTargets(title, "manga");
        if (targets.size) mangaChecks.push({ index, targets });
        return;
      }
      if (input.tmdbId && input.tmdbMediaType) {
        const id = catalogId(input.tmdbMediaType, input.tmdbId);
        const list = tmdbIds.get(id);
        if (list) list.push(index);
        else tmdbIds.set(id, [index]);
      }
      if (!title || input.exactOnly) return;
      const targets = exactTargets(title, "video");
      if (targets.size) videoChecks.push({ index, targets });
    });

    // 1) Identifiant TMDB exact : lecture Mongo directe, sans construire
    // l'index complet des titres (coûteux au premier appel ou après purge).
    if (tmdbIds.size) {
      const found = await getSummariesByIds([...tmdbIds.keys()]).catch(() => [] as AnimeSummary[]);
      const byId = new Map(found.map((item) => [item.id, item]));
      for (const [id, indexes] of tmdbIds) {
        const match = byId.get(id);
        if (match) for (const index of indexes) results[index] = videoMatch(match);
      }
    }

    // 2) Recherche par titre uniquement pour les demandes encore non résolues.
    const remainingManga = mangaChecks.filter(({ index }) => !results[index]);
    const remainingVideo = videoChecks.filter(({ index }) => !results[index]);
    const [mangaIndex, videoIndex] = await Promise.all([
      remainingManga.length ? getTitleIndex("manga").catch(() => null) : Promise.resolve(null),
      remainingVideo.length ? getTitleIndex("video").catch(() => null) : Promise.resolve(null),
    ]);
    if (mangaIndex) {
      for (const { index, targets } of remainingManga) results[index] = findExact(mangaIndex.byName, targets);
    }
    if (videoIndex) {
      for (const { index, targets } of remainingVideo) results[index] = findExact(videoIndex.byName, targets);
    }
  } catch {
    /* Résultats partiels : les titres non vérifiés restent à null. */
  }
  return results;
}

/**
 * Vérifie si un titre demandé existe déjà dans ce que CornFlix affiche.
 * Lecture locale uniquement : aucune fiche n'est créée ni importée.
 */
export async function findExistingCatalogueItem(input: ExistingCatalogueQuery): Promise<ExistingCatalogueMatch | null> {
  const [match] = await findExistingCatalogueItems([input]);
  return match ?? null;
}

/**
 * Titres du catalogue les plus proches d'un titre saisi, même avec une faute
 * de frappe (ex. « baby looney tunes » → « Bébé Looney Tunes »).
 * Sert uniquement de suggestion : aucun titre n'est créé ni bloqué.
 */
export async function findSimilarCatalogueItems(input: {
  title: string;
  type: ContentRequestType;
  limit?: number;
}): Promise<SimilarCatalogueMatch[]> {
  try {
    const title = input.title.trim();
    if (!title) return [];
    const query = indexName(title);
    if (!query.normalized) return [];
    const limit = Math.max(1, Math.min(5, input.limit ?? 3));
    const { entries, grams } = await getTitleIndex(input.type === "manga" ? "manga" : "video");

    const counts = new Map<number, number>();
    for (const gram of query.grams) {
      const list = grams.get(gram);
      if (!list) continue;
      for (const entryIndex of list) counts.set(entryIndex, (counts.get(entryIndex) ?? 0) + 1);
    }
    const needed = query.grams.length <= 1 ? 1 : Math.max(2, Math.ceil(query.grams.length * 0.35));
    const candidates = [...counts.entries()]
      .filter(([, count]) => count >= needed)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_FUZZY_CANDIDATES);

    const results: SimilarCatalogueMatch[] = [];
    for (const [entryIndex] of candidates) {
      const entry = entries[entryIndex];
      let best = 0;
      for (const name of entry.names) {
        const score = normalizedTitleSimilarity(query.normalized, name.normalized);
        if (score > best) best = score;
      }
      if (best >= SIMILAR_THRESHOLD) results.push({ ...entry.match, score: best });
    }
    return results.sort((a, b) => b.score - a.score).slice(0, limit);
  } catch {
    return [];
  }
}
