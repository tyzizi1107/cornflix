import { NextResponse } from "next/server";
import { catalogueBrowserData } from "@/lib/animes";
import { classifyMediaType, isFilm } from "@/lib/anime-types";
import { titleMatcher } from "@/lib/title-search";
import { hdIds } from "@/lib/availability";
import { listMangas } from "@/lib/mangas";
import { loadMangaCovers } from "@/lib/manga-covers";
import { mangaCoverDisplayUrl } from "@/lib/manga-pages";
import type { MangaEntry, MangaInfo } from "@/lib/mangas-types";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "@/lib/mongodb";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export type SearchHit = {
  id: string;
  title: string;
  poster: string | null;
  type: "film" | "serie" | "anime" | "manga";
  year: number | null;
  score: number | null;
  genres: string[];
  synopsis: string;
  hd: boolean;
};

type SearchPayload = {
  query: string;
  hits: SearchHit[];
  total: number;
  genres: string[];
  years: string[];
};

type MangaIndexItem = {
  slug: string;
  title: string;
  aliases: string[];
  date: string;
  year: number | null;
  poster: string | null;
  genres: string[];
  synopsis: string;
  score: number | null;
};

type Candidate = SearchHit & { date: string; rank: number };

const MANGA_CACHE_TTL = 5 * 60_000;
let mangaCache: { at: number; items: MangaIndexItem[] } | null = null;

async function loadMangaIndex(): Promise<MangaIndexItem[]> {
  if (mangaCache && Date.now() - mangaCache.at < MANGA_CACHE_TTL) return mangaCache.items;
  const entries = await listMangas().catch((): MangaEntry[] => []);
  if (!entries.length) {
    mangaCache = { at: Date.now(), items: [] };
    return [];
  }
  const infoDocs = await scopedCollection<{ _id: string; info?: MangaInfo }>(
    await getDb(),
    COLLECTIONS.mangas,
    KINDS.manga,
  )
    .find({ _id: { $in: entries.map((entry) => entry.slug) } }, { projection: { info: 1 } })
    .toArray()
    .catch(() => []);
  const infoBySlug = new Map<string, MangaInfo | null>(
    infoDocs.map((doc): [string, MangaInfo | null] => [String(doc._id), doc.info ?? null]),
  );
  const storedCovers = await loadMangaCovers(entries.map((entry) => entry.slug)).catch(() => ({} as Record<string, string>));
  const items = entries.flatMap((entry) => {
    const info = infoBySlug.get(entry.slug) ?? entry.info ?? null;
    const title = info?.titre?.trim() || entry.titre?.trim();
    if (!title) return [];
    const aliases = [entry.titre, entry.titreScan ?? "", entry.slug.replace(/[-_]+/g, " ")]
      .map((name) => name.trim())
      .filter(Boolean);
    const year = info?.year ?? null;
    const firstChapter = storedCovers[entry.slug] ? mangaCoverDisplayUrl(storedCovers[entry.slug]) : null;
    const tmdbPoster = info?.affiche ?? entry.affiche ?? null;
    return [{
      slug: entry.slug,
      title,
      aliases,
      date: year ? `${year}-01-01` : "",
      year,
      poster: firstChapter ?? tmdbPoster,
      genres: info?.genres ?? [],
      synopsis: info?.synopsis ?? "",
      score: info?.score ?? null,
    }];
  });
  mangaCache = { at: Date.now(), items };
  return items;
}

// Partage aussi le premier chargement si plusieurs frappes arrivent à froid.
let loading: ReturnType<typeof catalogueBrowserData> | undefined;

type SearchQueryCache = {
  version: number;
  entries: Map<string, { at: number; value: SearchPayload }>;
  pending: Map<string, Promise<SearchPayload>>;
};
type SearchQueryCacheHost = { __cornflixSearchQueryCache?: SearchQueryCache };
const SEARCH_CACHE_TTL = 30_000;
const SEARCH_CACHE_MAX = 160;

function searchQueryCache(): SearchQueryCache {
  const host = globalThis as SearchQueryCacheHost;
  if (!host.__cornflixSearchQueryCache) {
    host.__cornflixSearchQueryCache = { version: 0, entries: new Map(), pending: new Map() };
  }
  return host.__cornflixSearchQueryCache;
}

async function runSearch(
  query: string,
  kind: string,
  genre: string | null,
  year: string | null,
  sort: string | null,
  limit: number,
): Promise<SearchPayload> {
  const match = titleMatcher(query);
  const { items } = await (loading ??= catalogueBrowserData().finally(() => {
    loading = undefined;
  }));
  const genres = new Set<string>();
  const years = new Set<string>();
  const ids = new Set<string>();
  const candidates: Candidate[] = [];

  const keep = (date: string, itemGenres: string[]) => {
    const matchesGenre = !genre || itemGenres.includes(genre);
    const matchesYear = !year || year === date;
    if (matchesGenre && date) years.add(date);
    if (matchesYear) itemGenres.forEach((g) => genres.add(g));
    return matchesGenre && matchesYear;
  };

  if (kind !== "manga") {
    for (const item of items) {
      if (ids.has(item.id)) continue;
      const rank = match(item);
      if (!rank) continue;
      ids.add(item.id);
      const type = classifyMediaType(isFilm(item.type) ? "movie" : "tv", item.genres);
      if (kind !== "tout" && type !== kind && !(kind === "anime" && item.animeSource)) continue;
      const date = item.date?.slice(0, 4) ?? "";
      if (!keep(date, item.genres)) continue;
      candidates.push({
        id: item.id,
        title: item.titre,
        poster: item.affiche,
        type,
        genres: item.genres,
        score: item.score || null,
        year: Number(date) || null,
        synopsis: item.synopsis ?? "",
        hd: false,
        date: item.date ?? "",
        rank,
      });
    }
  }

  if (kind === "tout" || kind === "manga") {
    const mangas = await loadMangaIndex();
    for (const entry of mangas) {
      const id = `manga:${entry.slug}`;
      if (ids.has(id)) continue;
      const rank = match({ titre: entry.title, autresNoms: entry.aliases, date: entry.date });
      if (!rank) continue;
      ids.add(id);
      const date = entry.year ? String(entry.year) : "";
      if (!keep(date, entry.genres)) continue;
      candidates.push({
        id,
        title: entry.title,
        poster: entry.poster,
        type: "manga",
        genres: entry.genres,
        score: entry.score || null,
        year: entry.year,
        synopsis: entry.synopsis,
        hd: false,
        date: entry.date,
        rank,
      });
    }
  }

  candidates.sort((a, b) => {
    const rating = (b.score || 0) - (a.score || 0);
    const recent = (b.date || "").localeCompare(a.date || "");
    if (sort === "recent") return recent || b.rank - a.rank;
    if (sort === "note") return rating || b.rank - a.rank;
    return b.rank - a.rank || rating || recent;
  });
  const page = candidates.slice(0, limit);
  const hd = await hdIds(page.filter((candidate) => candidate.type !== "manga").map((candidate) => candidate.id));
  const hits: SearchHit[] = page.map((candidate) => ({
    id: candidate.id,
    title: candidate.title,
    poster: candidate.poster,
    type: candidate.type,
    genres: candidate.genres,
    score: candidate.score,
    year: candidate.year,
    synopsis: candidate.synopsis,
    hd: candidate.type !== "manga" && hd.has(candidate.id),
  }));
  return {
    query,
    hits,
    total: candidates.length,
    genres: [...genres].sort((a, b) => a.localeCompare(b, "fr")),
    years: [...years].sort().reverse(),
  };
}

async function searchCatalogue(
  query: string,
  kind: string,
  genre: string | null,
  year: string | null,
  sort: string | null,
  limit: number,
): Promise<SearchPayload> {
  const cache = searchQueryCache();
  const version = cache.version;
  const key = JSON.stringify([query.toLocaleLowerCase("fr-FR"), kind, genre ?? "", year ?? "", sort ?? "", limit]);
  const hit = cache.entries.get(key);
  if (hit && Date.now() - hit.at < SEARCH_CACHE_TTL) return hit.value;
  const pending = cache.pending.get(key);
  if (pending) return pending;
  let request: Promise<SearchPayload>;
  request = runSearch(query, kind, genre, year, sort, limit)
    .then((value) => {
      if (cache.version === version) {
        cache.entries.set(key, { at: Date.now(), value });
        if (cache.entries.size > SEARCH_CACHE_MAX) {
          const oldest = cache.entries.keys().next().value;
          if (oldest !== undefined) cache.entries.delete(oldest);
        }
      }
      return value;
    })
    .finally(() => {
      if (cache.pending.get(key) === request) cache.pending.delete(key);
    });
  cache.pending.set(key, request);
  return request;
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const query = (params.get("q") ?? "").trim().slice(0, 120);
  const limit = Math.max(1, Math.min(40, Number.parseInt(params.get("limit") ?? "8", 10) || 8));
  const headers = { "Cache-Control": "public, max-age=30, stale-while-revalidate=120" };
  if (query.length < 2) return NextResponse.json({ query, total: 0, hits: [], genres: [], years: [] }, { headers });
  const kind = params.get("type") || "tout";
  const genre = params.get("genre");
  const year = params.get("year");
  const sort = params.get("sort");
  const data = await searchCatalogue(query, kind, genre, year, sort, limit);
  return NextResponse.json(data, { headers });
}
