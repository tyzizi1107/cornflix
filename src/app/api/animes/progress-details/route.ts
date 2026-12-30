import { NextResponse } from "next/server";
import { getAnimeDetail, parseCatalogId, seasonNumberFromSlug } from "@/lib/animes";
import { getCatalogueDocument } from "@/lib/catalogue-db";
import type { SeasonCopy } from "@/lib/miaw-seasons";
import { episodeMetadataFallback } from "@/lib/episode-metadata";
import { resumeAbsoluteEpisodeNumber, resumeCatalogueEpisodeNumber, resumeEpisodeNumber, resumeFilmBackdrop } from "@/lib/resume-visuals.mjs";
import { imageUrl, localeParams, tmdbTry } from "@/lib/tmdb";

export const dynamic = "force-dynamic";

type RequestedEpisode = { id: string; season: string; episode: number; watchEpisode?: number };
type SeasonDetail = { name?: string; episodes?: Array<{ episode_number: number; name?: string; still_path?: string | null }> };
type SeriesMetadata = { seasons?: Array<{ season_number: number; episode_count: number }>; external_ids?: { imdb_id?: string | null } };

// Réutiliser les métadonnées déjà enregistrées lorsque TMDB ne connaît pas
// cet épisode (hors-série, découpage particulier ou image manquante).
async function storedEpisode(item: RequestedEpisode, canonicalSlug: string) {
  const doc = await getCatalogueDocument(item.id, {
    "seasons.slug": 1, "seasons.name": 1, "seasons.episodes.number": 1,
    "seasons.episodes.absNumber": 1, "seasons.episodes.still": 1, "seasons.episodes.title": 1, "seasons.episodes.titre": 1,
    "franimeSeasons.slug": 1, "franimeSeasons.name": 1, "franimeSeasons.episodes.number": 1,
    "franimeSeasons.episodes.absNumber": 1, "franimeSeasons.episodes.still": 1, "franimeSeasons.episodes.title": 1, "franimeSeasons.episodes.titre": 1,
    miawSeasons: 1,
  }).catch(() => null);
  if (!doc) return null;
  for (const season of [...(doc.seasons ?? []), ...(doc.franimeSeasons ?? [])]) {
    if (season.slug !== canonicalSlug && season.slug !== item.season) continue;
    const number = resumeCatalogueEpisodeNumber((season.episodes ?? []).map(ep => ({ number: Number(ep.number), absoluteNumber: Number(ep.absNumber) })), item.watchEpisode ?? item.episode);
    const ep = season.episodes?.find(candidate => Number(candidate.number) === number);
    if (ep) return { ...item, watchEpisode: Number(ep.number), absoluteEpisode: Number(ep.absNumber ?? ep.number), absoluteCollision: (season.episodes ?? []).some(other => Number(other.number) === Number(ep.absNumber ?? ep.number) && Number(other.number) !== Number(ep.number)), seasonName: season.name, title: ep.titre || ep.title || null, still: ep.still || null };
  }
  for (const { season } of Object.values<SeasonCopy>(doc.miawSeasons ?? {})) {
    if (season?.slug !== canonicalSlug && season?.slug !== item.season) continue;
    const number = resumeCatalogueEpisodeNumber(season.episodes ?? [], item.watchEpisode ?? item.episode);
    const ep = season.episodes?.find(candidate => candidate.number === number);
    if (ep) return { ...item, watchEpisode: ep.number, absoluteEpisode: ep.absoluteNumber ?? ep.number, absoluteCollision: season.episodes.some(other => other.number === (ep.absoluteNumber ?? ep.number) && other.number !== ep.number), seasonName: season.name, title: ep.titre || null, still: ep.still || null };
  }
  return null;
}

async function episodeDisplay(item: RequestedEpisode) {
  const parsed = parseCatalogId(item.id);
  if (!parsed) return null;
  const season = seasonNumberFromSlug(item.season);
  const canonicalSlug = season !== null && season > 0 ? `saison-${season}` : item.season;
  const overrideSlug = `adminOverride.seasons.${canonicalSlug}`;
  const overrideEpisode = `adminOverride.episodes.${canonicalSlug}:${item.watchEpisode ?? item.episode}`;
  const doc = await getCatalogueDocument(item.id, {
    id: 1, tmdbId: 1, imdbId: 1, mediaType: 1, format: 1, banniere: 1, affiche: 1,
    "adminOverride.hiddenSeasons": 1, [overrideSlug]: 1, [overrideEpisode]: 1,
  }).catch(() => null);
  if (!doc || doc.adminOverride?.hiddenSeasons || doc.adminOverride?.seasons?.[canonicalSlug]?.hidden) return null;
  const tmdbId = doc.tmdbId || parseCatalogId(doc.id)?.tmdbId;
  if (doc.mediaType === "movie" || /^movie-/.test(doc.id) || /^(film|movie)$/i.test(doc.format ?? "")) {
    const backdrop = resumeFilmBackdrop(doc.banniere, doc.affiche);
    const film = !backdrop && tmdbId ? await tmdbTry<{ backdrop_path?: string | null }>(`/movie/${tmdbId}`, localeParams(), 60 * 60_000) : null;
    return { ...item, watchEpisode: 1, seasonName: "Film", title: null, still: backdrop || imageUrl(film?.backdrop_path, "w780") };
  }
  const edited = doc.adminOverride?.episodes?.[`${canonicalSlug}:${item.watchEpisode ?? item.episode}`];
  const editedName = doc.adminOverride?.seasons?.[canonicalSlug]?.name;
  if (tmdbId && season !== null && season >= 0 && season < 1000) {
    // Une seule saison ciblée et mutualisée dans le cache TMDB, au lieu de
    // reconstruire toutes les saisons, le casting et les métadonnées externes.
    const data = await tmdbTry<SeasonDetail>(`/tv/${tmdbId}/season/${season}`, localeParams(), 60 * 60_000);
    const episodes = data?.episodes ?? [];
    let number = resumeEpisodeNumber(episodes, item.watchEpisode ?? item.episode, season);
    let metadata: SeriesMetadata | null = null;
    // Les anciennes progressions peuvent contenir un numéro absolu. On ne
    // soustrait l'offset que si le décompte de chaque saison est vérifié.
    if (episodes.length && season > 1 && (number === null || episodes.some(ep => ep.episode_number === 1))) {
      metadata = await tmdbTry<SeriesMetadata>(`/tv/${tmdbId}`, { ...localeParams(), append_to_response: "external_ids" }, 60 * 60_000);
      number = resumeEpisodeNumber(episodes, item.watchEpisode ?? item.episode, season, metadata?.seasons);
    }
    const ep = episodes.find(episode => episode.episode_number === number);
    const absoluteEpisode = resumeAbsoluteEpisodeNumber(episodes, number, season, metadata?.seasons);
    const absoluteCollision = absoluteEpisode !== null && absoluteEpisode !== number && episodes.some(ep => ep.episode_number === absoluteEpisode);
    let still = edited?.still || imageUrl(ep?.still_path, "w780");
    let title = edited?.titre || ep?.name || null;
    // Si TMDB ne fournit pas de visuel, reprendre la vraie image d'épisode
    // de TVmaze (correspondance IMDb), sans utiliser une affiche de série.
    if (!still && number !== null) {
      const fallbackId = doc.imdbId || metadata?.external_ids?.imdb_id || (await tmdbTry<SeriesMetadata>(`/tv/${tmdbId}`, { ...localeParams(), append_to_response: "external_ids" }, 60 * 60_000))?.external_ids?.imdb_id;
      if (fallbackId) {
        const fallback = await episodeMetadataFallback(fallbackId, season, true);
        const other = fallback.tvmaze.get(`${season}:${number}`);
        still = other?.still || null;
        title ||= fallback.imdb.get(number)?.titre || other?.titre || null;
      }
    }
    if (!still) {
      const stored = await storedEpisode({ ...item, watchEpisode: number ?? item.watchEpisode }, canonicalSlug);
      if (stored && number === null) return { ...stored, seasonName: editedName || stored.seasonName, title: title || stored.title };
      if (stored && stored.watchEpisode === number) {
        still = stored.still;
        title ||= stored.title;
      }
    }
    // Le lien doit rester correct même si aucune image ni titre n'est disponible.
    if (number !== null) return { ...item, watchEpisode: number, absoluteEpisode, absoluteCollision, seasonName: editedName || data?.name || `Saison ${season}`, title, still };
    return null;
  }

  const stored = await storedEpisode(item, canonicalSlug);
  if (stored) return stored;

  // Fiches locales sans TMDB : leur propre découpage reste la référence.
  if (!tmdbId) {
    const anime = await getAnimeDetail(item.id).catch(() => null);
    const selected = anime?.seasons.find(candidate => candidate.slug === canonicalSlug || candidate.slug === item.season);
    const number = resumeCatalogueEpisodeNumber(selected?.episodes ?? [], item.watchEpisode ?? item.episode);
    const ep = selected?.episodes.find(candidate => candidate.number === number);
    if (selected && ep) return { ...item, watchEpisode: ep.number, absoluteEpisode: ep.absoluteNumber ?? ep.number, absoluteCollision: selected.episodes.some(other => other.number === (ep.absoluteNumber ?? ep.number) && other.number !== ep.number), seasonName: selected.name, title: ep.titre ?? null, still: ep.still ?? null };
  }
  return null;
}

/** Métadonnées complémentaires, indépendantes du premier affichage des cartes. */
export async function POST(request: Request) {
  let body: { items?: unknown[] };
  try { body = await request.json(); }
  catch { return NextResponse.json({ items: [] }, { status: 400 }); }
  const requests = (Array.isArray(body?.items) ? body.items.slice(0, 20) : []).flatMap(raw => {
    if (!raw || typeof raw !== "object") return [];
    const { id, season, episode, watchEpisode } = raw as Partial<RequestedEpisode>;
    if (typeof id !== "string" || id.length > 180 || !parseCatalogId(id) || typeof season !== "string" || !/^[a-z0-9_-]{1,120}$/i.test(season) || !Number.isSafeInteger(episode) || episode < 1) return [];
    return [{ id, season, episode, watchEpisode: Number.isSafeInteger(watchEpisode) && watchEpisode > 0 ? watchEpisode : undefined } as RequestedEpisode];
  });
  const items = await Promise.all(requests.map(item => episodeDisplay(item).catch(() => null)));
  return NextResponse.json({ items: items.filter(Boolean) }, { headers: { "Cache-Control": "no-store" } });
}
