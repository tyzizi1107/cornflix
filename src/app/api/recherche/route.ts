/**
 * GET /api/recherche?q=…&limit=…
 *
 * Recherche dans le plan Miaw (ce que le site peut réellement lire), pour la
 * fenêtre de recherche. Renvoie de quoi dessiner une ligne du design Figma
 * « Recherche pop up » (257:183) : affiche, titre, type, année, note, synopsis.
 *
 * Aucun appel TMDB par ligne : le plan donne déjà titre, affiche, année, note.
 * Le synopsis reste vide quand la fiche n'en a pas — jamais inventé.
 */

import { NextResponse } from "next/server";

import { miawCataloguePage } from "@/lib/miaw-plan";
import { isFilm } from "@/lib/anime-types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export type SearchHit = {
  id: string;
  title: string;
  poster: string | null;
  type: "film" | "serie";
  year: number | null;
  score: number | null;
  synopsis: string;
};

export async function GET(request: Request) {
  const url = new URL(request.url);
  const query = (url.searchParams.get("q") ?? "").trim();
  const limit = Math.max(1, Math.min(40, Number.parseInt(url.searchParams.get("limit") ?? "8", 10) || 8));
  if (query.length < 2) {
    return NextResponse.json({ query, total: 0, hits: [] });
  }
  const page = await miawCataloguePage({ q: query, pageSize: limit, page: 1 });
  const hits: SearchHit[] = page.items.map((item) => ({
    id: item.id,
    title: item.titre,
    poster: item.affiche ?? null,
    type: isFilm(item.type) ? "film" : "serie",
    year: /^\d{4}/.test(item.date ?? "") ? Number(item.date.slice(0, 4)) : null,
    score: Number(item.score) > 0 ? Number(item.score) : null,
    synopsis: item.synopsis ?? "",
  }));
  return NextResponse.json({ query, total: page.total, hits });
}
