import { EmbedPlayer } from "@/components/embed-player";
import { detailHref, isFilm, type AnimeDetail, type AnimeEpisode, type AnimeLanguage, type AnimeSeason } from "@/lib/anime-types";
import { resolveCatalogId } from "@/lib/animes";
import { watchTitles } from "@/lib/watch-data";
import { seasonNumberOfSlug, watchDisplayTitle, watchKind, watchNumber } from "@/lib/watch-url";

export type WatchQuery = { lang?: string; from?: string; party?: string; partyCreate?: string };

/**
 * Lecteur plein écran, partagé par l'adresse canonique
 * (`/watch/anime/670/1/1`) et l'ancienne (`/regarder/tv-670/saison-1/1`).
 */
export async function WatchScreen({
  anime,
  season,
  episode,
  language,
  query,
  lookupId,
}: {
  anime: AnimeDetail;
  season: AnimeSeason;
  episode: AnimeEpisode;
  language: AnimeLanguage;
  query: WatchQuery;
  lookupId: string;
}) {
  const parsed = await resolveCatalogId(anime.id);
  if (parsed) void watchTitles(parsed.documentId ?? `${parsed.mediaType}-${parsed.tmdbId}`).catch(() => undefined);
  // Un film n'a ni saison ni liste d'épisodes : le lecteur masque tout ce
  // vocabulaire (bouton « Liste des épisodes », sélecteur de saison).
  const isMovie = parsed?.mediaType === "movie" || isFilm(anime.type);
  const seasonNumberValue = isMovie ? 1 : seasonNumberOfSlug(season.slug);
  // Numérotation absolue de la fiche (One Piece : saison 23, épisode 1156) :
  // sans elle les sources récentes ne se trouvent pas chez Franime.
  const absoluteEpisodeValue = episode.absoluteNumber ?? episode.number;

  const position = season.episodes.findIndex((item) => item.number === episode.number);
  const previous = position > 0 ? season.episodes[position - 1] : undefined;
  const next = position >= 0 && position < season.episodes.length - 1 ? season.episodes[position + 1] : undefined;

  const kind = watchKind(anime);
  const number = watchNumber(anime.id, lookupId);
  const hrefFor = (targetSeason: AnimeSeason, episodeNumberValue: number) => {
    if (!number) {
      return `/regarder/${encodeURIComponent(anime.id)}/${encodeURIComponent(targetSeason.slug)}/${episodeNumberValue}`;
    }
    const seasonNumber = kind === "film" ? 1 : seasonNumberOfSlug(targetSeason.slug);
    return `/watch/${kind}/${number}/${seasonNumber}/${episodeNumberValue}`;
  };

  return (
    <EmbedPlayer
      key={`${anime.id}-${season.slug}-${episode.number}-${language}`}
      animeId={anime.id}
      initialPartyId={typeof query.party === "string" ? query.party : undefined}
      openParty={query.partyCreate === "1"}
      // TMDB en priorité pour TheIntroDB, IMDb pour le fournisseur de secours.
      tmdbId={parsed?.tmdbId ?? null}
      imdbId={anime.imdbId ?? null}
      title={anime.titre}
      displayTitle={watchDisplayTitle(anime)}
      seasonSlug={season.slug}
      seasonName={isMovie ? "" : season.name}
      seasonNumber={seasonNumberValue}
      episodeNumber={absoluteEpisodeValue}
      seasonEpisodeNumber={episode.number}
      episodeRuntimeMinutes={episode.runtime ?? null}
      episodeTitle={episode.titre ?? undefined}
      language={language}
      explicitLanguage={query.lang === "vf" || query.lang === "vostfr" || query.lang === "vo"}
      languageHrefs={{
        vo: episode.availableLanguages?.includes("vo") ? hrefFor(season, episode.number) : undefined,
        vostfr: episode.availableLanguages?.includes("vostfr") ? hrefFor(season, episode.number) : undefined,
        vf: episode.availableLanguages?.includes("vf") ? hrefFor(season, episode.number) : undefined,
      }}
      previousHref={previous ? hrefFor(season, previous.number) : undefined}
      nextHref={next ? hrefFor(season, next.number) : undefined}
      coverImage={episode.still || anime.banniere || anime.affiche}
      coverIsEpisodeStill={Boolean(episode.still)}
      poster={anime.banniere ?? anime.affiche}
      seasons={isMovie ? [] : anime.index.map((item) => {
        const seasonNumber = seasonNumberOfSlug(item.slug);
        return {
          slug: item.slug,
          name: item.name,
          affiche: item.affiche ?? null,
          number: seasonNumber,
          episodes: item.episodes.map((entry) => ({
            number: entry.number,
            title: entry.titre ?? null,
            href: hrefFor(
              anime.seasons.find((value) => value.slug === item.slug) ?? { ...season, slug: item.slug },
              entry.number,
            ),
            still: entry.still ?? null,
            runtime: entry.runtime ?? null,
            airDate: entry.airDate,
            hasVo: entry.hasVo,
            hasVf: entry.hasVf,
            // Numéro absolu (saga) : c'est lui qui s'affiche dans la liste.
            absolute:
              item.episodes.length > 1
                ? (anime.absoluteEpisode(seasonNumber, entry.number) ?? null)
                : null,
          })),
        };
      })}
      activeSeasonSlug={season.slug}
      isMovie={isMovie}
      episodes={isMovie ? [] : season.episodes.map((item) => ({
        number: item.number,
        title: item.titre ?? null,
        href: hrefFor(season, item.number),
        still: item.still ?? null,
        runtime: item.runtime ?? null,
        absolute: item.absoluteNumber ?? null,
      }))}
    />
  );
}

/** Adresse de la fiche, pour les redirections de secours. */
export function detailForWatch(anime: AnimeDetail) {
  return detailHref(anime.id, anime.type);
}
