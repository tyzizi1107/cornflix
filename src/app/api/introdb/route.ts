import { NextResponse } from "next/server";

import { fetchIntroSegments } from "@/lib/player-markers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/introdb?imdb=tt0388629&season=1&episode=1   (série)
 * GET /api/introdb?imdb=tt0371746&movie=1              (film)
 * GET /api/introdb?imdb=tt0388629&series=1             (repères de la série)
 *
 * Les repères de tout le catalogue sont préchargés par
 * `scripts/introdb-sync.mjs` (une ligne par série dans `introdb`) : la requête
 * est donc le plus souvent servie depuis Mongo, sans appeler IntroDB.
 *   → { intro:{start,end}, outro:{start,end}, recap, noIntro, noOutro }
 *
 * IntroDB donne les vrais repères du générique d'ouverture et de fin : c'est
 * ce que le lecteur attend pour proposer « Passer l'intro » et « Épisode
 * suivant » au bon moment, au lieu de 90 s devinées.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const imdbId = (params.get("imdb") ?? "").trim();
  if (!/^tt\d+$/.test(imdbId)) {
    return NextResponse.json({ error: "Paramètre « imdb » requis (ex. tt0388629)." }, { status: 400 });
  }
  const isMovie = /^(?:1|true|oui)$/i.test(params.get("movie") ?? "");
  const segments = await fetchIntroSegments({
    imdbId,
    isMovie,
    season: Number.parseInt(params.get("season") ?? params.get("saison") ?? "1", 10),
    episode: Number.parseInt(params.get("episode") ?? "1", 10),
  });
  return NextResponse.json(segments ?? { intro: null, outro: null, recap: null, noIntro: false, noOutro: false }, {
    headers: { "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400" },
  });
}
