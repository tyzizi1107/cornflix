import { getSessionUser } from "@/lib/auth";
import { jsonError } from "@/lib/api";
import { catalogId, getSummariesByIds } from "@/lib/animes";
import { detailHref, typeLabel, type AnimeSummary } from "@/lib/anime-types";
import { CONTENT_REQUEST_TYPES, type ContentRequestType } from "@/lib/content-requests";
import { imageUrl, tmdbGet, type MediaType } from "@/lib/tmdb";

export const dynamic = "force-dynamic";

type TmdbSearchItem = {
  id: number;
  media_type?: string;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
  genre_ids?: number[];
  poster_path?: string | null;
};

type TmdbSearchResponse = { results?: TmdbSearchItem[] };

type Suggestion = {
  tmdbId: number;
  mediaType: MediaType;
  kind: "film" | "serie" | "anime";
  title: string;
  year: number | null;
  poster: string | null;
  link: string;
  existing: { id: string; title: string; href: string; typeLabel: string } | null;
};

const ANIMATION = 16;
const SEARCH_TTL = 10 * 60_000;

function titleOf(item: TmdbSearchItem): string {
  return item.title?.trim() || item.name?.trim() || item.original_title?.trim() || item.original_name?.trim() || "";
}

function suggestionFrom(item: TmdbSearchItem, mediaType: MediaType): Suggestion | null {
  if (!Number.isSafeInteger(item.id) || item.id < 1) return null;
  const title = titleOf(item);
  if (!title) return null;
  const date = mediaType === "movie" ? item.release_date : item.first_air_date;
  const yearMatch = /^(\d{4})/.exec(date ?? "");
  const anime = mediaType === "tv" && (item.genre_ids ?? []).includes(ANIMATION);
  return {
    tmdbId: item.id,
    mediaType,
    kind: mediaType === "movie" ? "film" : anime ? "anime" : "serie",
    title,
    year: yearMatch ? Number(yearMatch[1]) : null,
    poster: imageUrl(item.poster_path, "w185"),
    link: `https://www.themoviedb.org/${mediaType}/${item.id}`,
    existing: null,
  };
}

export async function GET(request: Request) {
  const session = await getSessionUser();
  if (!session) return jsonError(401, "Vous devez être connecté.");

  const params = new URL(request.url).searchParams;
  const query = (params.get("q") ?? "").trim().slice(0, 120);
  const rawType = params.get("type") ?? "autre";
  if (query.length < 2) return Response.json({ items: [] }, { headers: { "Cache-Control": "no-store" } });
  if (!CONTENT_REQUEST_TYPES.includes(rawType as ContentRequestType)) return jsonError(400, "Type invalide.");
  const type = rawType as ContentRequestType;

  try {
    const path = type === "film" ? "/search/movie" : type === "serie" || type === "anime" ? "/search/tv" : "/search/multi";
    const fallbackMediaType: MediaType | null = path === "/search/movie" ? "movie" : path === "/search/tv" ? "tv" : null;

    const collect = async (searchQuery: string): Promise<Suggestion[]> => {
      const data = await tmdbGet<TmdbSearchResponse>(
        path,
        { query: searchQuery, language: "fr-FR", include_adult: false, page: 1 },
        SEARCH_TTL,
      );
      const found: Suggestion[] = [];
      const seen = new Set<string>();
      for (const raw of data.results ?? []) {
        const mediaType = fallbackMediaType ?? (raw.media_type === "movie" ? "movie" : raw.media_type === "tv" ? "tv" : null);
        if (!mediaType) continue;
        const suggestion = suggestionFrom(raw, mediaType);
        if (!suggestion) continue;
        if (type === "film" && suggestion.kind !== "film") continue;
        if (type === "serie" && suggestion.kind !== "serie") continue;
        if (type === "anime" && suggestion.kind !== "anime") continue;
        const key = `${suggestion.mediaType}:${suggestion.tmdbId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        found.push(suggestion);
        if (found.length >= 8) break;
      }
      return found;
    };

    const items = await collect(query);

    const found: AnimeSummary[] = await getSummariesByIds(items.map((item) => catalogId(item.mediaType, item.tmdbId))).catch(() => []);
    const byId = new Map<string, AnimeSummary>(found.map((item): [string, AnimeSummary] => [item.id, item]));
    const enriched = items.map((item) => {
      const match = byId.get(catalogId(item.mediaType, item.tmdbId));
      return match
        ? {
            ...item,
            existing: {
              id: match.id,
              title: match.titre,
              href: detailHref(match.id, match.type),
              typeLabel: typeLabel(match.type),
            },
          }
        : item;
    });

    return Response.json({ items: enriched }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return jsonError(503, "La recherche TMDB est momentanément indisponible.");
  }
}
