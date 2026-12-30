import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { WatchScreen, type WatchQuery } from "@/components/watch-screen";
import { detailHref, isAnimeLanguage, isFilm, type AnimeDetail, type AnimeLanguage } from "@/lib/anime-types";
import { seasonNumberFromSlug } from "@/lib/animes";
import { hiddenIds } from "@/lib/availability";
import { watchSourceDetail } from "@/lib/watch-data";
import { seasonNumberOfSlug, watchKind, watchNumber, watchUrl, type WatchKind } from "@/lib/watch-url";
import { resumeCatalogueEpisodeNumber } from "@/lib/resume-visuals.mjs";

type PageProps = {
  params: Promise<{ segments: string[] }>;
  searchParams: Promise<WatchQuery>;
};

const KINDS: WatchKind[] = ["anime", "serie", "film"];

function lookupFor(kind: WatchKind, id: string) {
  return `${kind === "film" ? "movie" : "tv"}-${id}`;
}

function querySuffix(query: WatchQuery) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === "string" && value) params.set(key, value);
  }
  return params.size ? `?${params.toString()}` : "";
}

function seasonByNumber(anime: AnimeDetail, number: number) {
  if (anime.seasons.some((item) => item.slug === "film")) {
    return anime.seasons.find((item) => item.slug === "film") ?? anime.seasons[0];
  }
  return anime.seasons.find((item) => seasonNumberOfSlug(item.slug, -1) === number);
}

/** Identifiant de fiche visé par une adresse de lecture (canonique ou ancienne). */
function lookupFromSegments(segments: string[]): { lookup: string; legacy: boolean } | null {
  if (segments.length === 4 && KINDS.includes(segments[0] as WatchKind) && /^\d+$/.test(segments[1] ?? "")) {
    return { lookup: lookupFor(segments[0] as WatchKind, segments[1]!), legacy: false };
  }
  if (segments.length === 3) {
    return { lookup: segments[0]!, legacy: true };
  }
  return null;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { segments } = await params;
  const target = lookupFromSegments(segments);
  if (!target) return { title: "CornFlix" };
  const anime = await watchSourceDetail(target.lookup);
  if (!anime) return { title: "CornFlix" };
  const hidden = await hiddenIds([target.lookup, anime.id]);
  if (hidden.has(target.lookup) || hidden.has(anime.id)) return { title: "CornFlix" };

  const kind = watchKind(anime);
  let title = `${anime.titre} · CornFlix`;
  if (!isFilm(anime.type) && kind !== "film") {
    let seasonNumber: number | null = null;
    let episodeNumber: number | null = null;
    if (!target.legacy) {
      seasonNumber = Number.parseInt(segments[2] ?? "", 10);
      episodeNumber = Number.parseInt(segments[3] ?? "", 10);
    } else {
      const [, seasonSlug, episodeParam] = segments as [string, string, string];
      const resolvedSeasonNumber = seasonNumberFromSlug(seasonSlug, anime.seasons);
      const legacySeason = (resolvedSeasonNumber !== null
        ? anime.seasons.find((item) => item.slug === `saison-${resolvedSeasonNumber}`) ?? anime.seasons.find((item) => item.name === seasonSlug)
        : undefined) ?? anime.seasons.find((item) => item.slug === seasonSlug);
      if (legacySeason) {
        seasonNumber = seasonNumberOfSlug(legacySeason.slug, resolvedSeasonNumber ?? 1);
        episodeNumber = Number.parseInt(episodeParam, 10);
      }
    }
    const season = seasonNumber !== null && Number.isFinite(seasonNumber) ? seasonByNumber(anime, seasonNumber) : undefined;
    const episode = season && episodeNumber !== null && Number.isFinite(episodeNumber)
      ? season.episodes.find((item) => item.number === episodeNumber)
        ?? (kind === "anime" ? season.episodes.find((item) => item.absoluteNumber === episodeNumber) : undefined)
      : undefined;
    if (season && episode && seasonNumber !== null) {
      const episodeTitle = episode.titre?.trim();
      title = `${anime.titre} · S${seasonNumber} E${episode.number}${episodeTitle ? ` · ${episodeTitle}` : ""} · CornFlix`;
    }
  }

  return {
    title,
    description: anime.synopsis.slice(0, 160) || undefined,
  };
}

export const dynamic = "force-dynamic";

/**
 * Adresse canonique de lecture : `/watch/anime/670/1/1`
 * (type = anime | serie | film, puis numéro TMDB, saison, épisode).
 *
 * Les anciennes adresses (`/regarder/tv-670/saison-1/1`) sont redirigées
 * vers cette forme.
 */
export default async function WatchPage({ params, searchParams }: PageProps) {
  const [{ segments }, query] = await Promise.all([params, searchParams]);
  const target = lookupFromSegments(segments);
  if (!target) notFound();
  const anime = await watchSourceDetail(target.lookup);
  if (!anime) notFound();
  const hidden = await hiddenIds([target.lookup, anime.id]);
  if (hidden.has(target.lookup) || hidden.has(anime.id)) notFound();

  if (!target.legacy) {
    const [, id, seasonParam, episodeParam] = segments;
    if (!id || !/^\d+$/.test(seasonParam ?? "") || !/^\d+$/.test(episodeParam ?? "")) notFound();
    const kind = segments[0] as WatchKind;
    const seasonNumber = Number.parseInt(seasonParam!, 10);
    const episodeNumber = Number.parseInt(episodeParam!, 10);

    // Le type ou le numéro ne correspond pas à la fiche : on remet l'adresse juste.
    const actualKind = watchKind(anime);
    const actualNumber = watchNumber(anime.id, id) ?? id;
    if (actualKind !== kind || actualNumber !== id) {
      redirect(`/watch/${actualKind}/${actualNumber}/${seasonParam}/${episodeParam}${querySuffix(query)}`);
    }

    const season = seasonByNumber(anime, seasonNumber);
    if (!season && query.from === "recent") redirect(detailHref(anime.id, anime.type));
    if (!season) notFound();
    const direct = season.episodes.find(item => item.number === episodeNumber);
    const absolute = season.episodes.find(item => item.absoluteNumber === episodeNumber);
    // Les liens de catalogue existants restent relatifs. Si seul un numéro
    // absolu correspond, il ouvre le même épisode (ex. S2 / 77).
    let episode = direct ?? (actualKind === "anime" ? absolute : undefined);
    if (query.from === "resume") {
      const relative = resumeCatalogueEpisodeNumber(season.episodes, episodeNumber);
      episode = (actualKind === "anime" ? absolute : undefined) ?? season.episodes.find(item => item.number === relative);
      if (episode) {
        const target = actualKind === "anime" ? episode.absoluteNumber ?? episode.number : episode.number;
        const collision = actualKind === "anime" && season.episodes.some(item => item.number === target && item.number !== episode.number);
        // Conserver le marqueur seulement si deux épisodes auraient le même
        // numéro dans l'adresse : sinon l'URL absolue suffit à elle seule.
        if (!collision || target !== episodeNumber) redirect(watchUrl(anime, season.slug, seasonNumber, target, id) + querySuffix({ ...query, from: collision ? "resume" : undefined }));
      }
    }
    if (!episode && query.from === "recent") redirect(detailHref(anime.id, anime.type));
    if (!episode) notFound();

    const language: AnimeLanguage = isAnimeLanguage(query.lang) ? query.lang : "vostfr";
    return (
      <WatchScreen
        anime={anime}
        season={season}
        episode={episode}
        language={language}
        query={query}
        lookupId={id}
      />
    );
  }

  const [id, seasonSlug, episodeParam] = segments as [string, string, string];
  const seasonNumber = seasonNumberFromSlug(seasonSlug, anime.seasons);
  const season = (seasonNumber !== null
    ? anime.seasons.find((item) => item.slug === `saison-${seasonNumber}`) ?? anime.seasons.find((item) => item.name === seasonSlug)
    : undefined) ?? anime.seasons.find((item) => item.slug === seasonSlug);
  if (!season && query.from === "recent") redirect(detailHref(anime.id, anime.type));
  if (!season) notFound();

  const episodeNumber = Number.parseInt(episodeParam, 10);
  const episode = season.episodes.find((item) => item.number === episodeNumber);
  if (!episode && query.from === "recent") redirect(detailHref(anime.id, anime.type));
  if (!episode) notFound();

  const isMovie = isFilm(anime.type);
  const seasonNumberValue = isMovie ? 1 : seasonNumberOfSlug(season.slug, seasonNumber ?? 1);
  const canonical = watchUrl(anime, season.slug, seasonNumberValue, episode.number, id);
  if (canonical.startsWith("/watch/")) {
    redirect(canonical + querySuffix(query));
  }

  const language: AnimeLanguage = isAnimeLanguage(query.lang) ? query.lang : "vostfr";
  return (
    <WatchScreen
      anime={anime}
      season={season}
      episode={episode}
      language={language}
      query={query}
      lookupId={id}
    />
  );
}
