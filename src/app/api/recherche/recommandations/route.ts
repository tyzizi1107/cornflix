import { NextResponse } from "next/server";
import { catalogueBrowserData } from "@/lib/animes";
import { classifyMediaType, isFilm, type AnimeSummary } from "@/lib/anime-types";
import { mergeProviderRecommendations, searchRecommendations } from "@/lib/search-recommendations";
import { tmdbCached } from "@/lib/tmdb";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const headers = { "Cache-Control": "private, no-store" };

function toHit(item: AnimeSummary) {
  return {
    id: item.id,
    title: item.titre,
    poster: item.affiche,
    type: isFilm(item.type) ? "film" : item.type === "anime" ? "anime" : classifyMediaType("tv", item.genres),
    year: Number(item.date?.slice(0, 4)) || null,
    score: item.score || null,
    genres: item.genres,
    synopsis: "",
  };
}

/** N'utilise que les identifiants transmis ; aucun historique n'est persisté. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { watchedIds?: unknown } | null;
  const watchedIds = Array.isArray(body?.watchedIds)
    ? [...new Set(body.watchedIds.slice(0, 100).filter((id): id is string =>
      typeof id === "string" && /^(?:(?:tv|movie|film|series)-)?\d{1,12}$/i.test(id)))]
    : [];

  if (!watchedIds.length) return NextResponse.json({ because: null }, { headers });

  try {
    // Réutilise les fiches du catalogue public : cache partagé, corrections
    // admin et filtrage des fiches retirées ou connues sans source.
    const { items } = await catalogueBrowserData();
    const result = searchRecommendations(items, watchedIds);
    let because = result.because;
    const byId = new Map(items.map(item => [item.id, item]));
    const seed = watchedIds.map(id => byId.get(id)).find(item => item);
    const parsed = seed && /^(tv|movie)-(\d+)$/.exec(seed.id);
    // TMDB connaît les univers et séries proches au-delà du genre générique
    // "Animation". Ne lui transmettre que l'identifiant du titre de référence.
    // Une API lente ne doit pas retarder la découverte : repli local à 1,5 s.
    if (seed && parsed) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const response = await Promise.race([
          tmdbCached<{ results?: Array<{ id?: number }> }>(`/${parsed[1]}/${parsed[2]}/recommendations`, { language: "fr-FR", page: 1 }, 24 * 60 * 60_000),
          new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 1500); }),
        ]);
        if (response?.results?.length) {
          const ids = response.results.filter(item => Number.isInteger(item.id)).map(item => `${parsed[1]}-${item.id}`);
          because = mergeProviderRecommendations(items, watchedIds, seed, ids, because);
        }
      } catch { /* Le classement local reste disponible. */ }
      finally { if (timer) clearTimeout(timer); }
    }
    return NextResponse.json({
      because: because ? { title: because.title, hits: because.items.map(toHit) } : null,
    }, { headers });
  } catch {
    return NextResponse.json({ because: null }, { status: 503, headers });
  }
}
