/** Langue publique d'un épisode : « vostfr » (VO sous-titrée) ou « vf ». */
export type AnimeLanguage = "vostfr" | "vf" | "vo";

export type AnimeSource = {
  lecteur: string;
  lien: string;
  /** Langue éventuelle dans les anciennes données. */
  language?: AnimeLanguage;
  /** Numéro absolu Franime (One Piece : 1156), quand il diffère du numéro affiché. */
  absoluteNumber?: number;
  /** Ancienne URL (non utilisée pour la lecture). */
  proxyUrl?: string;
};

export type AnimeEpisode = {
  number: number;
  /** Numéro absolu Franime, quand le catalogue en connaît un (One Piece : 1156). */
  absoluteNumber?: number;
  titre?: string;
  airDate?: string;
  overview?: string;
  still?: string | null;
  runtime?: number | null;
  adminEdited?: boolean;
  availableLanguages?: AnimeLanguage[];
  vo: AnimeSource[];
  vf: AnimeSource[];
};

export type AnimeSeason = {
  name: string;
  slug: string;
  affiche?: string | null;
  year?: string;
  episodes: AnimeEpisode[];
};

export type EpisodeAvailability = {
  number: number;
  titre?: string;
  airDate?: string;
  still?: string | null;
  runtime?: number | null;
  availableLanguages?: AnimeLanguage[];
  hasVo: boolean;
  hasVf: boolean;
};

export type SeasonIndex = {
  name: string;
  slug: string;
  affiche?: string | null;
  year?: string;
  episodes: EpisodeAvailability[];
};

export type AnimeSummary = {
  id: string;
  titre: string;
  autresNoms: string[];
  type: string;
  synopsis: string;
  affiche: string | null;
  banniere: string | null;
  logo: string | null;
  genres: string[];
  score: number;
  date: string;
  /** Dernière modification publiée dans le sitemap, distincte de la date de sortie. */
  sourceUpdatedAt?: number | null;
  animeSource?: boolean;
  /** Langues réellement proposées (VF, VOSTFR) : filtre du catalogue. */
  languages?: string[];
  /** Vrai si les flux résolus contiennent une qualité HD (720p+). */
  hd?: boolean;
  /** Statut de production TMDB (« Returning Series », « Ended »…). */
  status?: string | null;
};

export type AnimeDetail = AnimeSummary & {
  /** Identifiant IMDb (`tt…`) : repères d'ouverture et générique. */
  imdbId?: string | null;
  seasons: AnimeSeason[];
  index: SeasonIndex[];
  episodeCount: number;
  languages: AnimeLanguage[];
  /**
   * Numéro absolu d'un épisode, tel que le catalogue Franime le numérote en
   * continu (One Piece : saison 23, épisode 1 → 1156). `null` si la fiche
   * n'a pas de numérotation absolue connue.
   */
  absoluteEpisode: (seasonNumber: number, episodeNumber: number) => number | null;
  /**
   * Saga Franime correspondant à une saison TMDB (numéro de saga + son premier
   * numéro absolu). `null` quand la fiche n'a pas de catalogue de sagas.
   */
  sagaFor?: (seasonNumber: number) => { saga: number; firstAbsolute: number | null } | null;
  /** Numéro d'épisode DANS sa saga (celui qu'attend le lecteur), depuis un absolu. */
  sagaEpisodeNumber?: (absolute: number) => number | null;
  /** Numéro de saga qui contient un numéro absolu donné. */
  sagaIndexOf?: (absolute: number) => number | null;
};

export const LANGUAGE_LABELS: Record<AnimeLanguage, string> = {
  vostfr: "VOSTFR",
  vf: "VF",
  vo: "VO",
};

const LECTEUR_LABELS: Record<string, string> = {
  sibnet: "Sibnet",
  vidmoly: "Vidmoly",
  ansembed: "Ansembed",
  uqload: "Uqload",
  sendvid: "Sendvid",
  oneupload: "OneUpload",
  vk: "VK",
  vkvideo: "VK Vidéo",
  smoothpre: "Smoothpre",
  lpayer: "Lpayer",
  minochinos: "Minochinos",
  earnvids: "Earnvids",
  movearnpre: "Movearnpre",
  dingtezuni: "Dingtezuni",
};

export function lecteurLabel(lecteur: string): string {
  const key = lecteur.trim().toLowerCase();
  if (LECTEUR_LABELS[key]) return LECTEUR_LABELS[key];
  if (!key) return "Source";
  return key.charAt(0).toUpperCase() + key.slice(1);
}

export function isAnimeLanguage(value: unknown): value is AnimeLanguage {
  return value === "vostfr" || value === "vf" || value === "vo";
}

/** Statut de production lisible (série en cours, terminée, annulée…). */
export function productionStatus(status: string | null | undefined): { label: string; ongoing: boolean } | null {
  const raw = String(status ?? "").trim().toLowerCase();
  if (!raw) return null;
  if (/returning|continuing|ongoing|en cours/.test(raw)) return { label: "En cours", ongoing: true };
  if (/in production|en production/.test(raw)) return { label: "En production", ongoing: true };
  if (/planned|upcoming|en projet/.test(raw)) return { label: "En projet", ongoing: true };
  if (/ended|termin[eé]e?|complete/.test(raw)) return { label: "Terminée", ongoing: false };
  if (/canceled|cancelled|annul[eé]e?/.test(raw)) return { label: "Annulée", ongoing: false };
  if (/pilot/.test(raw)) return { label: "Pilote", ongoing: false };
  return null;
}

export function typeLabel(type: string): string {
  const normalized = type.trim().toLowerCase();
  if (isAnimeType(normalized)) return "Anime";
  if (normalized === "film" || normalized === "movie") return "Film";
  if (normalized === "serie" || normalized === "série" || normalized === "series" || normalized === "tv") return "Série";
  if (normalized === "manga" || normalized === "webtoon" || normalized === "scan") return "Manga";
  if (normalized === "kaï") return "Kaï";
  return type || "Anime";
}

export function isAnimeType(type: string | null | undefined): boolean {
  return /^(anime|animé|animation)$/i.test(String(type ?? "").trim());
}

export function hasAnimationGenre(genres: string[] | null | undefined): boolean {
  return (genres ?? []).some((genre) => /animation|anime|animé/i.test(genre));
}

/** Classe les films en premier, puis distingue les séries animées des autres séries. */
export function classifyMediaType(mediaType: "movie" | "tv", genres: string[] = []): "film" | "anime" | "serie" {
  if (mediaType === "movie") return "film";
  return hasAnimationGenre(genres) ? "anime" : "serie";
}

/**
 * URL de lecture canonique : `/watch/anime/<tmdbId>/<saison>/<episode>`.
 * La langue n'est pas dans l'URL : c'est un réglage du lecteur.
 */
export function watchHref(
  animeId: string,
  seasonSlug: string,
  episode: number,
  _language?: AnimeLanguage,
  type?: string | null,
): string {
  const internal = animeId.trim();
  const match = /^(?:tv|series|movie|film)[-:/](\d+)$/i.exec(internal);
  const number = match?.[1] ?? (/^\d+$/.test(internal) ? internal : null);
  if (!number) return `/regarder/${encodeURIComponent(animeId)}/${encodeURIComponent(seasonSlug)}/${episode}`;
  const kind = isMovieId(internal) || isFilm(type)
    ? "film"
    : type == null || type === ""
      ? "anime"
      : isAnimeType(type)
        ? "anime"
        : "serie";
  const parsedSeason = Number(/(\d+)$/.exec(seasonSlug)?.[1]);
  const seasonNumber = kind === "film" ? 1 : Number.isFinite(parsedSeason) && parsedSeason > 0 ? parsedSeason : 1;
  return `/watch/${kind}/${number}/${seasonNumber}/${episode}`;
}

/** `/anime/<tmdbId>` est une série, `/movie/<tmdbId>` un film : vrai pour un film. */
/**
 * Vrai pour un film, quelle que soit l'orthographe du type.
 *
 * Le type est écrit par plusieurs sources (« film », « Film », « movie ») : les
 * composants testaient `type === "film"`, donc une fiche écrite « Film » (ce que
 * produisait le plan Miaw) affichait l'étiquette « Série ».
 */
export function isFilm(type: string | null | undefined): boolean {
  return /^(film|movie|films|movies)$/i.test(String(type ?? "").trim());
}

export function isMovieId(id: string): boolean {
  return /^movie-/i.test(id.trim());
}

export type PublicMediaKind = "film" | "serie" | "anime";

/** Le préfixe reste interne (bibliothèque, MongoDB, lecteur), l'URL ne contient que l'ID TMDB. */
export function detailHref(animeId: string, type?: string | null): string {
  const internal = animeId.trim();
  const match = /^(tv|series|movie|film)[-:/](\d{1,9})$/i.exec(internal);
  const kind: PublicMediaKind = isMovieId(internal) || /^(movie|film)$/i.test(match?.[1] ?? "") || isFilm(type)
    ? "film" : isAnimeType(type) ? "anime" : "serie";
  return `/${kind}/${encodeURIComponent(match?.[2] ?? internal)}`;
}

/** Les espaces d'identifiants TMDB film et TV se chevauchent ; le segment tranche. */
export function publicDetailLookupId(id: string, kind: PublicMediaKind): string {
  const raw = id.trim();
  return /^[1-9]\d{0,8}$/.test(raw) ? `${kind === "film" ? "movie" : "tv"}-${raw}` : raw;
}

/**
 * Premier épisode à proposer : le catalogue vient de TMDB, donc les flux ne
 * ne sont pas disponibles actuellement. On pointe le premier épisode
 * déjà diffusé (les épisodes à venir ne sont pas lisibles).
 */
export function firstPlayable(
  anime: AnimeDetail,
  preferredLanguage: AnimeLanguage = "vostfr",
): { season: AnimeSeason; episode: AnimeEpisode; language: AnimeLanguage } | null {
  const today = new Date().toISOString().slice(0, 10);
  const aired = (episode: AnimeEpisode) => !episode.airDate || episode.airDate <= today;
  // La langue demandée (préférence du compte) passe devant, sinon VOSTFR.
  const language: AnimeLanguage = preferredLanguage;
  for (const season of anime.seasons) {
    const episode = season.episodes.find((candidate) => candidate.number > 0 && aired(candidate));
    if (episode) return { season, episode, language };
  }
  const first = anime.seasons[0]?.episodes[0];
  return first ? { season: anime.seasons[0]!, episode: first, language } : null;
}
