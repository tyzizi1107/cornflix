/**
 * GET /api/miaw/nouveautes
 *
 * Ce que Miaw vient d'ajouter : ses pages « Nouveautés » (`?sort=recent`), qui
 * donnent 40 fiches par page et acceptent `?page=`. Sert à la veille et aux
 * rubriques de l'accueil.
 */

import { NextResponse } from "next/server";

import { listMiawRecent } from "@/lib/miaw-catalogue";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const pages = Math.max(1, Math.min(5, Number(url.searchParams.get("pages")) || 1));
  try {
    const recent = await listMiawRecent({ pages });
    return NextResponse.json({ ok: true, ...recent, total: recent.series.length + recent.movies.length });
  } catch (error) {
    console.error("[api/miaw/nouveautes] consultation impossible", error);
    return NextResponse.json(
      { ok: false, error: "Échec du chargement." },
      { status: 500 },
    );
  }
}
