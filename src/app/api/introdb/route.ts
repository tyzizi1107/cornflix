import { NextResponse } from "next/server";

import { fetchIntroSegments, resolveIntroImdbId } from "@/lib/player-markers";
import { firstImdbId } from "@/lib/introdb-client.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/introdb?imdb=tt0388629&season=1&episode=1   (série)
 * GET /api/introdb?imdb=tt0371746&movie=1              (film)
 * GET /api/introdb?tmdb=37854&season=1&episode=1       (fiche sans IMDb)
 *
 * Les repères de tout le catalogue sont préchargés par
 * `scripts/introdb-sync.mjs` (une ligne par épisode dans `introdb`).
 * Le lecteur interroge TheIntroDB directement avant d’appeler ce secours.
 *   → { intro:{start,end}, outro:{start,end}, recap, noIntro, noOutro }
 *
 * IntroDB donne les vrais repères du générique d'ouverture et de fin : c'est
 * ce que le lecteur attend pour proposer « Passer l'intro » et « Épisode
 * suivant » au bon moment, au lieu de 90 s devinées.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  let imdbId = firstImdbId(params.get("imdb"));
  const tmdb = Number(params.get("tmdb"));
  if (!imdbId && (!Number.isSafeInteger(tmdb) || tmdb < 1)) {
    return NextResponse.json({ error: "Identifiant IMDb ou TMDB requis." }, { status: 400 });
  }
  const isMovie = /^(?:1|true|oui)$/i.test(params.get("movie") ?? "");
  const season = Number(params.get("season") ?? params.get("saison") ?? "1");
  const episode = Number(params.get("episode") ?? "1");
  if (!isMovie && (!Number.isInteger(season) || season < 0 || !Number.isInteger(episode) || episode < 1)) {
    return NextResponse.json({ error: "Saison ou épisode invalide." }, { status: 400 });
  }
  if (!imdbId) imdbId = await resolveIntroImdbId(tmdb, isMovie);
  const segments = imdbId ? await fetchIntroSegments({ imdbId, isMovie, season, episode }) : null;
  const known = segments && (segments.intro || segments.outro || segments.recap || segments.noIntro || segments.noOutro);
  return NextResponse.json(segments ?? { intro: null, outro: null, recap: null, noIntro: false, noOutro: false }, {
    headers: { "Cache-Control": known ? "public, max-age=3600, stale-while-revalidate=86400" : "no-store" },
  });
}
