/**
 * GET /api/recherche/tendances
 *
 * Les titres proposés sous « Tendances » dans la fenêtre de recherche : les
 * séries et films animés les mieux notés du plan Miaw, donc de vrais titres
 * lisibles sur le site (le catalogue mélange sinon tout Miaw — films, séries,
 * documentaires, émissions : « BRIT Awards » arrivait en tête des tendances).
 *
 * Le genre vient de TMDB, la note du plan : rien n'est inventé.
 */

import { NextResponse } from "next/server";

import { miawCataloguePage } from "@/lib/miaw-plan";
import { isFilm } from "@/lib/anime-types";
import type { SearchHit } from "@/app/api/recherche/route";
import { tmdbOverview } from "@/lib/tmdb-overview";
import type { MediaType } from "@/lib/tmdb";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Assez de fiches pour trouver 5 animés bien notés après filtrage. */
const CANDIDATES = 60;
const TRENDING = 5;
/**
 * Plancher de note : le tri par note fait remonter des fiches à 10/10 avec
 * deux votes (« Oui-Oui », « Où est Charlie ? »). En dessous, ce n'est pas une
 * tendance mais un artefact de note.
 */
const MIN_SCORE = 7;

export async function GET() {
  const page = await miawCataloguePage({ sort: "note", pageSize: CANDIDATES, page: 1 });
  const enriched = await Promise.all(
    page.items.map(async (item) => {
      const match = /^(tv|movie)-(\d+)$/.exec(item.id);
      const overview = match
        ? await tmdbOverview(match[1] as MediaType, Number(match[2]))
        : { synopsis: "", genres: [] };
      const hit: SearchHit = {
        id: item.id,
        title: item.titre,
        poster: item.affiche ?? null,
        type: isFilm(item.type) ? "film" : "serie",
        year: /^\d{4}/.test(item.date ?? "") ? Number(item.date.slice(0, 4)) : null,
        score: Number(item.score) > 0 ? Number(item.score) : null,
        genres: overview.genres,
        synopsis: overview.synopsis,
      };
      return hit;
    }),
  );

  // Animation d'abord (les tendances d'un site d'animés), puis les autres si
  // le catalogue n'en a pas assez. Le tri par note seul ne suffit pas : il
  // remonte des fiches à 10/10 sur deux votes, et le plan ne garde que la note
  // de Miaw, sans son nombre de votes.
  const isAnimated = (hit: SearchHit) =>
    hit.genres.some((genre) => /animation|anime|animé/i.test(genre));
  const solid = enriched.filter((hit) => (hit.score ?? 0) >= MIN_SCORE);
  const ordered = [...solid.filter(isAnimated), ...solid.filter((hit) => !isAnimated(hit))];

  return NextResponse.json({ hits: ordered.slice(0, TRENDING) });
}
