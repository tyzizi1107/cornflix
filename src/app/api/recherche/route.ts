/**
 * GET /api/recherche?q=…&limit=…
 *
 * Recherche dans le plan Miaw (ce que le site peut réellement lire), pour la
 * fenêtre de recherche. Renvoie de quoi dessiner une ligne du design Figma
 * « Recherche pop up » (257:183) : affiche, titre, type, année, genres et
 * synopsis.
 *
 * Le plan Miaw ne donne que titre, affiche, année et note : le synopsis et les
 * genres sont demandés à TMDB (`tmdbOverview`, en français), mis en cache une
 * semaine. Sans réponse de TMDB, le synopsis reste vide — jamais inventé.
 */

import { NextResponse } from "next/server";

import { miawCataloguePage } from "@/lib/miaw-plan";
import type { MediaType } from "@/lib/tmdb";
import { isFilm } from "@/lib/anime-types";
import { tmdbOverview } from "@/lib/tmdb-overview";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export type SearchHit = {
  id: string;
  title: string;
  poster: string | null;
  type: "film" | "serie";
  year: number | null;
  score: number | null;
  genres: string[];
  synopsis: string;
};

/** `tv-37854` → `tv` + `37854`. */
function parseId(id: string): { mediaType: MediaType; tmdbId: number } | null {
  const match = /^(tv|movie)-(\d+)$/.exec(id);
  if (!match) return null;
  return { mediaType: match[1] as MediaType, tmdbId: Number(match[2]) };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const query = (url.searchParams.get("q") ?? "").trim();
  const limit = Math.max(1, Math.min(40, Number.parseInt(url.searchParams.get("limit") ?? "8", 10) || 8));
  if (query.length < 2) {
    return NextResponse.json({ query, total: 0, hits: [] });
  }

  const page = await miawCataloguePage({ q: query, pageSize: limit, page: 1 });

  const hits: SearchHit[] = await Promise.all(
    page.items.map(async (item) => {
      const parsed = parseId(item.id);
      const overview = parsed ? await tmdbOverview(parsed.mediaType, parsed.tmdbId) : { synopsis: "", genres: [] };
      return {
        id: item.id,
        title: item.titre,
        poster: item.affiche ?? null,
        type: isFilm(item.type) ? "film" : "serie",
        year: /^\d{4}/.test(item.date ?? "") ? Number(item.date.slice(0, 4)) : null,
        score: Number(item.score) > 0 ? Number(item.score) : null,
        genres: overview.genres,
        synopsis: overview.synopsis,
      };
    }),
  );

  return NextResponse.json({ query, total: page.total, hits });
}
