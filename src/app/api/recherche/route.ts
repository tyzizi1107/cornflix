import { NextResponse } from "next/server";
import { catalogueBrowserData } from "@/lib/animes";
import { classifyMediaType, isFilm } from "@/lib/anime-types";
import { titleMatcher } from "@/lib/title-search";
import { hdIds } from "@/lib/availability";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export type SearchHit = {
  id: string;
  title: string;
  poster: string | null;
  type: "film" | "serie" | "anime";
  year: number | null;
  score: number | null;
  genres: string[];
  synopsis: string;
  hd: boolean;
};

// Partage aussi le premier chargement si plusieurs frappes arrivent à froid.
let loading: ReturnType<typeof catalogueBrowserData> | undefined;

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
  const match = titleMatcher(query);
  const { items } = await (loading ??= catalogueBrowserData().finally(() => {
    loading = undefined;
  }));
  const genres = new Set<string>();
  const years = new Set<string>();
  const ids = new Set<string>();
  const results = items.flatMap((item) => {
    if (ids.has(item.id)) return [];
    const rank = match(item);
    if (!rank) return [];
    ids.add(item.id);
    const type = classifyMediaType(isFilm(item.type) ? "movie" : "tv", item.genres);
    const date = item.date?.slice(0, 4);
    if (kind !== "tout" && type !== kind && !(kind === "anime" && item.animeSource)) return [];
    const matchesGenre = !genre || item.genres.includes(genre);
    const matchesYear = !year || year === date;
    if (matchesGenre && date) years.add(date);
    if (matchesYear) item.genres.forEach((g) => genres.add(g));
    if (!matchesGenre || !matchesYear) return [];
    return [{ item, rank, type }];
  });
  results.sort((a, b) => {
    const rating = (b.item.score || 0) - (a.item.score || 0);
    const recent = (b.item.date || "").localeCompare(a.item.date || "");
    if (sort === "recent") return recent || b.rank - a.rank;
    if (sort === "note") return rating || b.rank - a.rank;
    return b.rank - a.rank || rating || recent;
  });
  const page = results.slice(0, limit);
  const hd = await hdIds(page.map(({ item }) => item.id));
  const hits: SearchHit[] = page.map(({ item, type }) => ({
    id: item.id,
    title: item.titre,
    poster: item.affiche,
    type,
    genres: item.genres,
    score: item.score || null,
    year: Number(item.date?.slice(0, 4)) || null,
    synopsis: item.synopsis,
    hd: hd.has(item.id),
  }));
  return NextResponse.json({
    query,
    hits,
    total: results.length,
    genres: [...genres].sort((a, b) => a.localeCompare(b, "fr")),
    years: [...years].sort().reverse(),
  }, { headers });
}
