import { NextResponse } from "next/server";

import { fetchFrenchSubtitles } from "@/lib/subtitles/thesubtitledb";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * GET /api/sous-titres/fr?tmdb=<id>&type=tv&s=<saison>&e=<épisode>
 *                     (film : type=movie)
 *   → le VTT français de l'épisode, ou 204 quand il n'y en a pas.
 *
 * Miaw ne publie pas de sous-titres exploitables (voir
 * `lib/subtitles/thesubtitledb.ts`) : ce fichier vient d'ailleurs, et c'est le
 * seul moyen de lire un épisode en VOSTFR.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const tmdbId = Number(params.get("tmdb"));
  const mediaType = params.get("type") === "movie" ? "movie" : "tv";
  if (!Number.isFinite(tmdbId) || tmdbId <= 0) {
    return NextResponse.json({ error: "Paramètre « tmdb » requis." }, { status: 400 });
  }
  const season = Number(params.get("s") ?? 1);
  const episode = Number(params.get("e") ?? 1);
  const duration = Number(params.get("d") ?? 0);
  // Titre de la série : écarte les fichiers d'une AUTRE œuvre (TheSubtitleDB
  // rend parfois les sous-titres d'une série voisine pour un tmdbId récent).
  const title = (params.get("title") ?? "").trim() || null;

  const vtt = await fetchFrenchSubtitles({
    tmdbId,
    mediaType,
    season: Number.isFinite(season) ? season : 1,
    episode: Number.isFinite(episode) ? episode : 1,
    durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : null,
    title,
  });
  if (!vtt) return new NextResponse(null, { status: 204 });
  return new NextResponse(vtt, {
    headers: {
      "Content-Type": "text/vtt; charset=utf-8",
      "Cache-Control": "private, max-age=86400",
    },
  });
}
