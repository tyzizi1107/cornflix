/**
 * Anime-Sama → TMDB.
 *
 * Les fiches créées depuis Anime-Sama doivent porter une vraie
 * correspondance TMDB (identifiant, synopsis, affiche, bannière, genres,
 * année) et non rester des fiches slug isolées. Ce module :
 *
 *  1. cherche la série/film TMDB correspondant au titre Anime-Sama ;
 *  2. récupère ses métadonnées complètes ;
 *  3. fusionne la fiche avec une fiche `tv-<tmdbId>` / `movie-<tmdbId>` déjà
 *     présente (ou en crée une) en conservant les saisons, les sources et les
 *     anciens identifiants publics (`mergedFrom` / `mergedNumeros`).
 *
 * Le découpage saisons/épisodes d'Anime-Sama est conservé : il décrit ce que
 * le site sait lire. TMDB n'apporte que les métadonnées et l'identité.
 */

import type { Collection } from "mongodb";
import type { CatalogueDocument } from "./catalogue-db";
import type { SeasonCopy } from "./miaw-seasons";
import { imageUrl, localeParams, tmdbCached, type MediaType } from "./tmdb";

const SEARCH_TTL = 12 * 60 * 60_000;
const DETAIL_TTL = 24 * 60 * 60_000;

type TmdbSearchItem = {
  id?: number;
  media_type?: string;
  name?: string;
  title?: string;
  original_name?: string;
  original_title?: string;
  first_air_date?: string;
  release_date?: string;
  genre_ids?: number[];
  original_language?: string;
  origin_country?: string[];
  popularity?: number;
  vote_average?: number;
  poster_path?: string | null;
  backdrop_path?: string | null;
};

type TmdbSearchResponse = { results?: TmdbSearchItem[] };

type TmdbRawDetails = {
  id?: number;
  name?: string;
  title?: string;
  original_name?: string;
  original_title?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: Array<{ id?: number; name?: string }>;
  first_air_date?: string;
  release_date?: string;
  status?: string;
  vote_average?: number;
  popularity?: number;
  number_of_seasons?: number | null;
  number_of_episodes?: number | null;
};

export type TmdbAnimeDetails = {
  id: number;
  mediaType: MediaType;
  title: string;
  originalTitle: string | null;
  overview: string;
  posterPath: string | null;
  backdropPath: string | null;
  genres: string[];
  date: string | null;
  status: string | null;
  voteAverage: number;
  popularity: number;
  numberOfSeasons: number | null;
  numberOfEpisodes: number | null;
};

export type TmdbMatch = {
  mediaType: MediaType;
  tmdbId: number;
  matchedTitle: string;
  score: number;
};

export type AnimeSamaEpisodeLike = {
  number?: number;
  absNumber?: number;
  title?: string | null;
  titre?: string | null;
  airDate?: string | null;
  still?: string | null;
  runtime?: number | null;
  availableLanguages?: string[] | null;
  playersVf?: string[] | null;
  playersVo?: string[] | null;
};

export type AnimeSamaSeasonLike = {
  number?: number;
  index?: number;
  name?: string;
  titre?: string;
  slug?: string;
  affiche?: string | null;
  episodes?: AnimeSamaEpisodeLike[] | null;
};

export type AnimeSamaBuild = {
  seasons: AnimeSamaSeasonLike[];
  languages: string[];
  latestSeason: number;
  latestEpisode: number;
};

export type AnimeSamaSourceDocument = Partial<CatalogueDocument> & {
  id: string;
  title?: string;
};

export type AnimeSamaEnrichResult = {
  id: string;
  title: string;
  created: boolean;
  merged: boolean;
  matched: boolean;
};

function normalizeTitle(value: unknown): string {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function compactTitle(value: unknown): string {
  return normalizeTitle(value).replace(/\s+/g, "");
}

function yearOfDate(value: unknown): number | null {
  const match = /^(\d{4})/.exec(String(value ?? "").trim());
  return match ? Number(match[1]) || null : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function searchVariants(title: string): string[] {
  const clean = text(title);
  if (!clean) return [];
  const variants = new Set<string>([clean]);
  const add = (value: string) => {
    const trimmed = value.replace(/\s+/g, " ").trim();
    if (trimmed.length >= 2) variants.add(trimmed);
  };
  add(clean.replace(/^#\s*/, ""));
  add(clean.replace(/\s*[-–:]\s*(saison|season)\s*\d+.*$/i, ""));
  add(clean.replace(/\s*\([^)]*\)\s*$/g, ""));
  add(clean.replace(/\s*[²³]$/, ""));
  add(clean.replace(/\s+(?:the\s+)?(?:movie|film|oav|ova)$/i, ""));
  return [...variants];
}

function likelyAnime(item: TmdbSearchItem): boolean {
  return (item.genre_ids ?? []).includes(16)
    || item.original_language === "ja"
    || (item.origin_country ?? []).includes("JP");
}

const STOP_WORDS = new Set([
  "the", "and", "of", "a", "an", "to", "in", "on", "at", "for", "with",
  "le", "la", "les", "de", "des", "du", "un", "une", "et", "au", "aux",
  "no", "wa", "ga", "wo", "ni", "to", "no", "saison", "season",
]);

function titleTokens(value: string): string[] {
  return normalizeTitle(value).split(" ").filter((token) => token.length >= 2 && !STOP_WORDS.has(token));
}

type ScoredSearchItem = {
  item: TmdbSearchItem;
  mediaType: MediaType;
  tmdbId: number;
  titleScore: number;
  score: number;
  rawIndex: number;
};

function scoreTitle(expected: string, expectedCompact: string, item: TmdbSearchItem): number {
  const names = [item.name, item.title, item.original_name, item.original_title]
    .map(text)
    .filter(Boolean);
  if (names.length === 0 || !expected) return 0;
  let best = 0;
  for (const name of names) {
    const normalized = normalizeTitle(name);
    const compact = compactTitle(name);
    if (!normalized) continue;
    if (normalized === expected || (expectedCompact && compact === expectedCompact)) {
      return 100;
    }
    if (
      expected.length >= 3
      && (normalized.startsWith(`${expected} `) || expected.startsWith(`${normalized} `))
    ) {
      best = Math.max(best, 75);
      continue;
    }
    if (
      expectedCompact.length >= 4
      && compact.length >= 4
      && (compact.startsWith(expectedCompact) || expectedCompact.startsWith(compact))
    ) {
      best = Math.max(best, 72);
      continue;
    }
    if (
      Math.min(normalized.length, expected.length) >= 4
      && (normalized.includes(expected) || expected.includes(normalized))
    ) {
      best = Math.max(best, 65);
      continue;
    }
    const a = new Set(titleTokens(expected));
    const b = new Set(titleTokens(name));
    if (a.size >= 2 && b.size >= 2) {
      let common = 0;
      for (const token of a) if (b.has(token)) common += 1;
      const ratio = common / Math.max(a.size, b.size);
      if (common >= 1 && ratio >= 0.6) best = Math.max(best, 55);
    }
  }
  return best;
}

function toScored(item: TmdbSearchItem, rawIndex: number, expected: string, expectedCompact: string, expectedYear: number | null, preferMediaType: MediaType | undefined): ScoredSearchItem | null {
  const mediaType: MediaType | null = item.media_type === "movie" ? "movie" : item.media_type === "tv" ? "tv" : null;
  if (!mediaType || !Number.isSafeInteger(item.id) || Number(item.id) <= 0) return null;
  if (!likelyAnime(item)) return null;
  const titleScore = scoreTitle(expected, expectedCompact, item);
  const animation = (item.genre_ids ?? []).includes(16);
  const japanese = item.original_language === "ja" || (item.origin_country ?? []).includes("JP");
  const dateYear = yearOfDate(item.first_air_date ?? item.release_date);
  let score = titleScore;
  if (animation) score += 15;
  if (japanese) score += 10;
  if (preferMediaType && mediaType === preferMediaType) score += 5;
  score += Math.min(8, Math.log10((Number(item.popularity) || 0) + 1) * 3);
  if (expectedYear && dateYear) {
    const gap = Math.abs(expectedYear - dateYear);
    if (gap === 0) score += 14;
    else if (gap <= 1) score += 8;
    else if (gap > 6) score -= 18;
  }
  return { item, mediaType, tmdbId: Number(item.id), titleScore, score, rawIndex };
}

/**
 * Cherche la fiche TMDB correspondant à un titre Anime-Sama.
 * Retourne null plutôt qu'un rapprochement douteux.
 */
export async function findTmdbMatch(
  title: string,
  options: { aliases?: string[]; expectedYear?: number | null; preferMediaType?: MediaType } = {},
): Promise<TmdbMatch | null> {
  const aliases = [...new Set([title, ...(options.aliases ?? [])].map(text).filter(Boolean))];
  if (aliases.length === 0) return null;
  let fallback: { match: TmdbMatch; priority: number } | null = null;

  for (const alias of aliases) {
    for (const query of searchVariants(alias)) {
      const expected = normalizeTitle(query);
      const expectedCompact = compactTitle(query);
      if (!expected && !expectedCompact) continue;
      const data = await tmdbCached<TmdbSearchResponse>(
        "/search/multi",
        { ...localeParams("fr-FR"), query, page: 1 },
        SEARCH_TTL,
      ).catch(() => null);
      const results = Array.isArray(data?.results) ? data.results : [];
      if (results.length === 0) continue;
      const scored = results
        .map((item, index) => toScored(item, index, expected, expectedCompact, options.expectedYear ?? null, options.preferMediaType))
        .filter((entry): entry is ScoredSearchItem => entry !== null);
      if (scored.length === 0) continue;

      // 1. Rapprochement par titre (exact, préfixe, inclusion, mots communs).
      const titleMatches = scored
        .filter((entry) => entry.titleScore >= 60)
        .sort((a, b) => b.score - a.score || a.rawIndex - b.rawIndex);
      if (titleMatches.length > 0) {
        const best = titleMatches[0]!;
        return {
          mediaType: best.mediaType,
          tmdbId: best.tmdbId,
          matchedTitle: query,
          score: best.score,
        };
      }

      // 2. Repli : un seul animé plausible, ou le premier résultat TMDB
      //    quand c'est clairement un animé japonais (les titres romaji
      //    comme « Acchi Kocchi » ne ressemblent pas au nom TMDB traduit).
      const firstRaw = scored.find((entry) => entry.rawIndex === 0);
      if (scored.length === 1) {
        const only = scored[0]!;
        if (!fallback || 1 > fallback.priority) {
          fallback = {
            priority: 1,
            match: { mediaType: only.mediaType, tmdbId: only.tmdbId, matchedTitle: query, score: only.score },
          };
        }
      } else if (firstRaw) {
        const animation = (firstRaw.item.genre_ids ?? []).includes(16);
        const japanese = firstRaw.item.original_language === "ja" || (firstRaw.item.origin_country ?? []).includes("JP");
        if (animation && japanese && (!fallback || 2 > fallback.priority)) {
          // Un premier résultat anime est plus fiable qu'un unique résultat
          // très lointain ; on le garde en repli sans interrompre les autres
          // variantes qui pourraient donner une correspondance exacte.
          fallback = {
            priority: 1,
            match: { mediaType: firstRaw.mediaType, tmdbId: firstRaw.tmdbId, matchedTitle: query, score: firstRaw.score },
          };
        }
      }
      // Une requête avec un seul animé plausible est déjà un bon repli ; on
      // continue les variantes pour laisser une chance à un titre exact.
    }
  }
  if (!fallback) {
    // Dernier repli : un titre long dont TMDB ne connaît qu'un mot
    // (« Jyuou Mujin Dandivine » → « Dandivine »). On n'accepte qu'un mot
    // long et une correspondance stricte (titre exact), pas une simple
    // inclusion, pour éviter les rapprochements hasardeux.
    const words = new Set<string>();
    for (const alias of aliases) {
      for (const token of normalizeTitle(alias).split(" ")) {
        if (token.length >= 7 && !STOP_WORDS.has(token)) words.add(token);
      }
    }
    for (const token of [...words].sort((a, b) => b.length - a.length)) {
      const data = await tmdbCached<TmdbSearchResponse>(
        "/search/multi",
        { ...localeParams("fr-FR"), query: token, page: 1 },
        SEARCH_TTL,
      ).catch(() => null);
      const results = Array.isArray(data?.results) ? data.results : [];
      const scored = results
        .map((item, index) => toScored(item, index, token, token, options.expectedYear ?? null, options.preferMediaType))
        .filter((entry): entry is ScoredSearchItem => entry !== null && entry.titleScore >= 90)
        .sort((a, b) => b.score - a.score || a.rawIndex - b.rawIndex);
      const best = scored[0];
      if (best) {
        return {
          mediaType: best.mediaType,
          tmdbId: best.tmdbId,
          matchedTitle: token,
          score: best.score,
        };
      }
    }
  }
  return fallback?.match ?? null;
}

export async function fetchTmdbDetails(mediaType: MediaType, tmdbId: number): Promise<TmdbAnimeDetails | null> {
  if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) return null;
  const raw = await tmdbCached<TmdbRawDetails>(
    `/${mediaType}/${tmdbId}`,
    { ...localeParams("fr-FR"), append_to_response: "alternative_titles" },
    DETAIL_TTL,
  ).catch(() => null);
  if (!raw || Number(raw.id) !== tmdbId) return null;
  const isMovie = mediaType === "movie";
  const title = text(raw.name ?? raw.title);
  const originalTitle = text(isMovie ? raw.original_title : raw.original_name) || null;
  const date = text(isMovie ? raw.release_date : raw.first_air_date) || null;
  const genres = (raw.genres ?? []).map((genre) => text(genre.name)).filter(Boolean);
  return {
    id: tmdbId,
    mediaType,
    title,
    originalTitle,
    overview: text(raw.overview),
    posterPath: text(raw.poster_path) || null,
    backdropPath: text(raw.backdrop_path) || null,
    genres,
    date,
    status: text(raw.status) || null,
    voteAverage: Number(raw.vote_average) > 0 ? Number(raw.vote_average) : 0,
    popularity: Number(raw.popularity) || 0,
    numberOfSeasons: Number.isFinite(Number(raw.number_of_seasons)) ? Number(raw.number_of_seasons) : null,
    numberOfEpisodes: Number.isFinite(Number(raw.number_of_episodes)) ? Number(raw.number_of_episodes) : null,
  };
}

function normalizedLanguage(value: unknown): "vf" | "vostfr" | null {
  const lower = String(value ?? "").trim().toLowerCase();
  if (!lower) return null;
  if (lower === "vf" || /^vf$/.test(lower)) return "vf";
  if (/vostr/i.test(lower) || lower === "vo") return "vostfr";
  return null;
}

function episodeLanguages(episode: AnimeSamaEpisodeLike, fallback: string[]): Array<"vf" | "vostfr"> {
  const languages = new Set<"vf" | "vostfr">();
  for (const value of episode.availableLanguages ?? []) {
    const normalized = normalizedLanguage(value);
    if (normalized) languages.add(normalized);
  }
  if ((episode.playersVf ?? []).length > 0) languages.add("vf");
  if ((episode.playersVo ?? []).length > 0) languages.add("vostfr");
  if (languages.size === 0) {
    for (const value of fallback) {
      const normalized = normalizedLanguage(value);
      if (normalized) languages.add(normalized);
    }
  }
  return [...languages];
}

function normalizeIncomingSeasons(
  incoming: AnimeSamaSeasonLike[],
  languages: string[],
  affiche: string | null,
): Array<Record<string, unknown>> {
  const seasons: Array<Record<string, unknown>> = [];
  for (const [position, rawSeason] of incoming.entries()) {
    const rawNumber = Number(rawSeason.number);
    const number = Number.isInteger(rawNumber) && rawNumber > 0
      ? rawNumber
      : Number(rawSeason.index) >= 0 ? Number(rawSeason.index) + 1 : position + 1;
    const name = text(rawSeason.name ?? rawSeason.titre) || `Saison ${number}`;
    const slug = text(rawSeason.slug) || `saison-${number}`;
    const episodes = (rawSeason.episodes ?? [])
      .map((episode, index): Record<string, unknown> | null => {
        const rawEpisodeNumber = Number(episode.number);
        const epNumber = Number.isInteger(rawEpisodeNumber) && rawEpisodeNumber > 0 ? rawEpisodeNumber : index + 1;
        const langs = episodeLanguages(episode, languages);
        const title = text(episode.title ?? episode.titre) || null;
        return {
          number: epNumber,
          absNumber: Number(episode.absNumber) > 0 ? Number(episode.absNumber) : epNumber,
          title,
          airDate: episode.airDate ? String(episode.airDate) : null,
          playersVf: (episode.playersVf ?? []).length > 0
            ? episode.playersVf
            : langs.includes("vf") ? ["anime-sama"] : [],
          playersVo: (episode.playersVo ?? []).length > 0
            ? episode.playersVo
            : langs.includes("vostfr") ? ["anime-sama"] : [],
          availableLanguages: langs,
        };
      })
      .filter((episode): episode is Record<string, unknown> => episode !== null);
    if (episodes.length === 0) continue;
    seasons.push({
      number,
      index: number - 1,
      name,
      titre: name,
      slug,
      affiche: rawSeason.affiche ?? affiche ?? null,
      episodes,
    });
  }
  return seasons;
}

function seasonNumberOf(season: Record<string, unknown>): number {
  const raw = Number(season.number);
  if (Number.isInteger(raw) && raw > 0) return raw;
  const index = Number(season.index);
  return Number.isInteger(index) && index >= 0 ? index + 1 : 0;
}

function mergeStoredSeasons(
  existing: unknown,
  incoming: Array<Record<string, unknown>>,
): { seasons: Array<Record<string, unknown>> | undefined; changed: boolean } {
  const base = Array.isArray(existing)
    ? existing.map((season) => {
        const row = season as Record<string, unknown>;
        const episodes = Array.isArray(row.episodes)
          ? row.episodes.map((episode) => ({ ...(episode as Record<string, unknown>) }))
          : [];
        return { ...row, episodes };
      })
    : [];
  let changed = false;
  if (base.length === 0 && incoming.length > 0) {
    return {
      seasons: incoming.map((season) => ({ ...season, episodes: (season.episodes as Array<Record<string, unknown>>).map((episode) => ({ ...episode })) })),
      changed: true,
    };
  }
  for (const rawIncoming of incoming) {
    const number = seasonNumberOf(rawIncoming);
    if (!number) continue;
    const incomingEpisodes = Array.isArray(rawIncoming.episodes)
      ? rawIncoming.episodes as Array<Record<string, unknown>>
      : [];
    let target = base.find((season) => seasonNumberOf(season) === number);
    if (!target) {
      const created = {
        ...rawIncoming,
        episodes: incomingEpisodes.map((episode) => ({ ...episode })),
      };
      base.push(created);
      changed = true;
      continue;
    }
    const knownNumbers = new Set(
      (Array.isArray(target.episodes) ? target.episodes as Array<Record<string, unknown>> : [])
        .map((episode) => Number(episode.number))
        .filter((value) => Number.isFinite(value) && value > 0),
    );
    let added = 0;
    for (const episode of incomingEpisodes) {
      const epNumber = Number(episode.number);
      if (!Number.isInteger(epNumber) || epNumber <= 0 || knownNumbers.has(epNumber)) continue;
      (target.episodes as Array<Record<string, unknown>>).push({ ...episode });
      knownNumbers.add(epNumber);
      added += 1;
    }
    if (added > 0) changed = true;
  }
  if (changed) {
    base.sort((a, b) => seasonNumberOf(a) - seasonNumberOf(b));
    for (const season of base) {
      (season.episodes as Array<Record<string, unknown>>).sort(
        (a, b) => Number(a.number) - Number(b.number),
      );
    }
  }
  return { seasons: base.length ? base : undefined, changed };
}

function animeSamaCopies(
  incoming: Array<Record<string, unknown>>,
  existingCopies: Record<string, SeasonCopy> | null | undefined,
  affiche: string | null,
  now: number,
): { copies: Record<string, SeasonCopy>; changed: boolean } {
  const copies: Record<string, SeasonCopy> = { ...(existingCopies ?? {}) };
  let changed = false;
  for (const rawSeason of incoming) {
    const number = seasonNumberOf(rawSeason);
    if (!number) continue;
    const key = String(number);
    const episodes = (Array.isArray(rawSeason.episodes)
      ? rawSeason.episodes as Array<Record<string, unknown>>
      : [])
      .map((episode) => {
        const epNumber = Number(episode.number);
        if (!Number.isInteger(epNumber) || epNumber <= 0) return null;
        const languages = (Array.isArray(episode.availableLanguages)
          ? episode.availableLanguages as string[]
          : [])
          .map(normalizedLanguage)
          .filter((value): value is "vf" | "vostfr" => value !== null);
        const title = text(episode.title ?? episode.titre) || undefined;
        return {
          number: epNumber,
          titre: title,
          airDate: episode.airDate ? String(episode.airDate) : undefined,
          still: typeof episode.still === "string" ? episode.still : null,
          runtime: Number(episode.runtime) > 0 ? Number(episode.runtime) : null,
          availableLanguages: languages,
          vo: [],
          vf: [],
        };
      })
      .filter((episode): episode is NonNullable<typeof episode> => episode !== null);
    if (episodes.length === 0) continue;
    const previous = copies[key];
    const byNumber = new Map<number, (typeof episodes)[number]>();
    for (const episode of previous?.season?.episodes ?? []) {
      byNumber.set(Number(episode.number), episode as (typeof episodes)[number]);
    }
    let added = false;
    for (const episode of episodes) {
      if (byNumber.has(episode.number)) {
        // Complète le titre/la langue seulement s'ils manquaient.
        const existingEpisode = byNumber.get(episode.number)!;
        if (!existingEpisode.titre && episode.titre) {
          existingEpisode.titre = episode.titre;
          added = true;
        }
        if ((existingEpisode.availableLanguages ?? []).length === 0 && episode.availableLanguages.length > 0) {
          existingEpisode.availableLanguages = episode.availableLanguages;
          added = true;
        }
        continue;
      }
      byNumber.set(episode.number, episode);
      added = true;
    }
    const mergedEpisodes = [...byNumber.values()].sort((a, b) => a.number - b.number);
    if (!previous || added) {
      copies[key] = {
        checked: previous?.checked ?? now,
        season: {
          slug: text(rawSeason.slug) || previous?.season?.slug || `saison-${number}`,
          name: text(rawSeason.name ?? rawSeason.titre) || previous?.season?.name || `Saison ${number}`,
          affiche: previous?.season?.affiche ?? (text(rawSeason.affiche) || affiche || null),
          episodes: mergedEpisodes,
        },
      };
      changed = true;
    }
  }
  return { copies, changed };
}

function tmdbFields(details: TmdbAnimeDetails) {
  const poster = imageUrl(details.posterPath, "w500");
  const posterSmall = imageUrl(details.posterPath, "w342") ?? poster;
  const backdrop = imageUrl(details.backdropPath, "w1280");
  const year = yearOfDate(details.date);
  return {
    tmdbId: details.id,
    tmdbMatch: true,
    title: details.title,
    originalTitle: details.originalTitle,
    synopsis: details.overview,
    genres: details.genres.length ? details.genres : ["Animation"],
    affiche: poster,
    afficheSmall: posterSmall,
    banniere: backdrop,
    format: details.mediaType === "movie" ? "Film" : "TV",
    year,
    startDate: details.date,
    status: details.status,
    rating: details.voteAverage > 0 ? details.voteAverage : null,
    tmdbRating: details.voteAverage,
    popularite: details.popularity,
  };
}

function missingMetadataFields(target: Partial<CatalogueDocument>, details: TmdbAnimeDetails): Record<string, unknown> {
  const tmdb = tmdbFields(details);
  const fields: Record<string, unknown> = {};
  if (!Number(target.tmdbId)) {
    fields.tmdbId = tmdb.tmdbId;
    fields.tmdbMatch = true;
  } else if (target.tmdbMatch !== true) {
    fields.tmdbMatch = true;
  }
  if (!target.originalTitle && tmdb.originalTitle) fields.originalTitle = tmdb.originalTitle;
  const currentSynopsis = text(target.synopsis);
  if ((!currentSynopsis || currentSynopsis === "Synopsis indisponible pour le moment.") && tmdb.synopsis) {
    fields.synopsis = tmdb.synopsis;
  }
  const existingGenres = Array.isArray(target.genres) ? target.genres.filter(Boolean) : [];
  if (
    tmdb.genres.length > 0
    && (existingGenres.length === 0 || existingGenres.every((genre) => /^animation$/i.test(String(genre))))
  ) {
    fields.genres = tmdb.genres;
  }
  if (!target.affiche && tmdb.affiche) {
    fields.affiche = tmdb.affiche;
    fields.afficheSmall = tmdb.afficheSmall ?? tmdb.affiche;
  } else if (!target.afficheSmall && tmdb.afficheSmall) {
    fields.afficheSmall = tmdb.afficheSmall;
  }
  if (!target.banniere && tmdb.banniere) fields.banniere = tmdb.banniere;
  if (!target.startDate && tmdb.startDate) fields.startDate = tmdb.startDate;
  if (!Number(target.year) && tmdb.year) fields.year = tmdb.year;
  if (!target.format && tmdb.format) fields.format = tmdb.format;
  if (!target.status && tmdb.status) fields.status = tmdb.status;
  if (!(Number(target.rating) > 0) && !(Number(target.tmdbRating) > 0)) {
    if (tmdb.tmdbRating > 0) fields.tmdbRating = tmdb.tmdbRating;
    if (Number(tmdb.rating) > 0) fields.rating = tmdb.rating;
  }
  if (!(Number(target.popularite) > 0) && tmdb.popularite > 0) fields.popularite = tmdb.popularite;
  const titles = { ...(target.titles ?? {}) };
  let titlesChanged = false;
  if (details.title && !titles.fr) {
    titles.fr = details.title;
    titlesChanged = true;
  }
  if (details.originalTitle && !titles.ja_jp) {
    titles.ja_jp = details.originalTitle;
    titlesChanged = true;
  }
  if (titlesChanged) fields.titles = titles;
  return fields;
}

function mergeUniqueStrings(...lists: Array<unknown>): string[] {
  const set = new Set<string>();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const value of list) {
      const item = text(value);
      if (item) set.add(item);
    }
  }
  return [...set];
}

function languageKeys(doc: Partial<CatalogueDocument>): string[] {
  return mergeUniqueStrings(doc.languages, doc.availableLanguages);
}

function latestValue(a: unknown, b: unknown): number | null {
  const left = Number(a) || 0;
  const right = Number(b) || 0;
  const best = Math.max(left, right);
  return best > 0 ? best : null;
}

function targetIdFor(mediaType: MediaType, tmdbId: number): string {
  return `${mediaType === "movie" ? "movie" : "tv"}-${tmdbId}`;
}

function documentMediaType(doc: Partial<CatalogueDocument>): MediaType {
  const id = String(doc.id ?? "");
  if (/^movie-/i.test(id)) return "movie";
  if (/^(tv|series)-/i.test(id)) return "tv";
  return /^(film|movie)$/i.test(String(doc.format ?? "").trim()) ? "movie" : "tv";
}

async function findExistingTarget(
  col: Collection<CatalogueDocument>,
  targetId: string,
  mediaType: MediaType,
  tmdbId: number,
  sourceDoc: AnimeSamaSourceDocument | null,
): Promise<CatalogueDocument | null> {
  const byId = await col.findOne({ id: targetId }).catch(() => null);
  if (byId) return byId;
  const byTmdb = await col.find({ tmdbId }).toArray().catch(() => []);
  return byTmdb.find((doc) => doc.id !== sourceDoc?.id && documentMediaType(doc) === mediaType) ?? null;
}

async function saveNewTarget(
  col: Collection<CatalogueDocument>,
  targetId: string,
  sourceDoc: AnimeSamaSourceDocument | null,
  build: AnimeSamaBuild,
  slug: string,
  details: TmdbAnimeDetails,
  now: Date,
): Promise<AnimeSamaEnrichResult | null> {
  const tmdb = tmdbFields(details);
  const source = sourceDoc ? { ...sourceDoc } : {} as Partial<CatalogueDocument>;
  delete (source as { _id?: unknown })._id;
  const sourceSeasons = Array.isArray(source.seasons) ? source.seasons : [];
  const incoming = normalizeIncomingSeasons(
    sourceSeasons.length > 0 ? sourceSeasons as unknown as AnimeSamaSeasonLike[] : build.seasons,
    languageKeys(source).length ? languageKeys(source) : build.languages,
    text(source.affiche) || null,
  );
  const merged = mergeStoredSeasons(sourceSeasons, incoming).seasons ?? [];
  const languages = mergeUniqueStrings(languageKeys(source), build.languages);
  const nowMs = now.getTime();
  const copies = animeSamaCopies(incoming, null, text(source.affiche) || tmdb.affiche, nowMs).copies;
  const sources = mergeUniqueStrings(source.sources, ["anime-sama"]);
  const mergedFrom = mergeUniqueStrings(source.mergedFrom, source.id && source.id !== targetId ? [source.id] : []);
  const mergedNumeros = Array.isArray(source.mergedNumeros) ? source.mergedNumeros : [];
  const document: Record<string, unknown> = {
    ...source,
    id: targetId,
    tmdbId: details.id,
    tmdbMatch: true,
    mediaType: details.mediaType,
    title: text(source.title) || details.title || slug,
    originalTitle: source.originalTitle ?? tmdb.originalTitle ?? null,
    titles: { ...(tmdb.title ? { fr: tmdb.title } : {}), ...(source.titles ?? {}) },
    synonyms: Array.isArray(source.synonyms) ? source.synonyms : [],
    synopsis: text(source.synopsis) || tmdb.synopsis || "",
    genres: Array.isArray(source.genres) && source.genres.length > 0
      && !source.genres.every((genre) => /^animation$/i.test(String(genre)))
      ? source.genres
      : tmdb.genres,
    affiche: tmdb.affiche || source.affiche || null,
    afficheSmall: tmdb.afficheSmall || tmdb.affiche || source.afficheSmall || source.affiche || null,
    banniere: source.banniere || tmdb.banniere || null,
    format: source.format || tmdb.format,
    year: source.year ?? tmdb.year,
    startDate: source.startDate ?? tmdb.startDate,
    status: source.status ?? tmdb.status,
    rating: source.rating ?? tmdb.rating,
    tmdbRating: source.tmdbRating ?? tmdb.tmdbRating,
    popularite: source.popularite ?? tmdb.popularite,
    languages,
    availableLanguages: languages,
    seasons: merged,
    seasonsCount: merged.length,
    latestSeason: latestValue(source.latestSeason, build.latestSeason),
    latestEpisode: latestValue(source.latestEpisode, build.latestEpisode),
    sources,
    animeSamaSlug: source.animeSamaSlug || slug,
    miawSeasons: copies,
    needsTmdbEnrichment: false,
    tmdbEnrichedAt: now,
    createdAt: source.createdAt ?? now,
    updatedAt: now,
  };
  if (mergedFrom.length > 0) document.mergedFrom = mergedFrom;
  if (mergedNumeros.length > 0) document.mergedNumeros = mergedNumeros;

  // L'index unique sur `numero` interdit qu'un autre document porte déjà le
  // numéro au moment où la fiche canonique est créée. On libère donc
  // temporairement le numéro de l'ancienne fiche, puis on la supprime une
  // fois la nouvelle écrite (restauration si l'écriture échoue).
  const sourceObjectId = sourceDoc?._id;
  const movesNumero = Boolean(
    sourceObjectId && sourceDoc?.id && sourceDoc.id !== targetId && Number(sourceDoc.numero) > 0,
  );
  if (movesNumero && sourceObjectId) {
    await col.updateOne({ _id: sourceObjectId }, { $unset: { numero: "" } }).catch(() => undefined);
  }
  const result = await col.updateOne(
    { id: targetId },
    { $setOnInsert: document as never },
    { upsert: true },
  ).catch(() => null);
  if (!result) {
    if (movesNumero && sourceObjectId) {
      await col.updateOne(
        { _id: sourceObjectId, numero: { $exists: false } },
        { $set: { numero: Number(sourceDoc?.numero) } },
      ).catch(() => undefined);
    }
    return null;
  }
  if (sourceObjectId && sourceDoc?.id !== targetId) {
    await col.deleteOne({ _id: sourceObjectId }).catch(() => undefined);
  }
  // Course possible avec un autre écrivain : on relit toujours la fiche
  // canonique finale, et on fusionne si elle existait déjà.
  const saved = await col.findOne({ id: targetId }).catch(() => null);
  if (!saved) return null;
  if (result.upsertedCount === 0 && sourceDoc) {
    // La fiche existait : on applique une fusion standard pour ne rien perdre.
    const mergedResult = await mergeIntoExistingTarget(col, saved, sourceDoc, build, slug, details, now);
    return mergedResult;
  }
  return { id: saved.id, title: saved.title || slug, created: true, merged: false, matched: true };
}

async function mergeIntoExistingTarget(
  col: Collection<CatalogueDocument>,
  target: CatalogueDocument,
  sourceDoc: AnimeSamaSourceDocument | null,
  build: AnimeSamaBuild,
  slug: string,
  details: TmdbAnimeDetails,
  now: Date,
): Promise<AnimeSamaEnrichResult> {
  const set: Record<string, unknown> = { ...missingMetadataFields(target, details) };
  const addToSet: Record<string, unknown> = { sources: "anime-sama" };
  if (sourceDoc) {
    const oldSources = mergeUniqueStrings(sourceDoc.sources);
    if (oldSources.length > 0) addToSet.sources = { $each: mergeUniqueStrings(oldSources, ["anime-sama"]) };
    if (sourceDoc.id && sourceDoc.id !== target.id) {
      addToSet.mergedFrom = { $each: mergeUniqueStrings(sourceDoc.mergedFrom, [sourceDoc.id]) };
    } else if (Array.isArray(sourceDoc.mergedFrom) && sourceDoc.mergedFrom.length > 0) {
      addToSet.mergedFrom = { $each: mergeUniqueStrings(sourceDoc.mergedFrom) };
    }
    if (Number(sourceDoc.numero) > 0 && !Number(target.numero)) {
      set.numero = Number(sourceDoc.numero);
    } else if (Number(sourceDoc.numero) > 0 && Number(sourceDoc.numero) !== Number(target.numero)) {
      addToSet.mergedNumeros = Number(sourceDoc.numero);
    }
    if (Array.isArray(sourceDoc.mergedNumeros) && sourceDoc.mergedNumeros.length > 0) {
      const existing = addToSet.mergedNumeros;
      if (existing && typeof existing === "object" && "$each" in (existing as object)) {
        (addToSet.mergedNumeros as { $each: number[] }).$each.push(...sourceDoc.mergedNumeros);
      } else {
        addToSet.mergedNumeros = { $each: [...sourceDoc.mergedNumeros, ...(typeof existing === "number" ? [existing] : [])] };
      }
    }
  }

  const sourceLanguages = sourceDoc ? languageKeys(sourceDoc) : [];
  const languages = mergeUniqueStrings(languageKeys(target), sourceLanguages, build.languages);
  if (languages.length > 0) {
    const current = languageKeys(target);
    if (languages.some((language) => !current.includes(language))) {
      set.languages = languages;
      set.availableLanguages = languages;
    }
  }
  if (!target.animeSamaSlug) set.animeSamaSlug = sourceDoc?.animeSamaSlug || slug;
  if (!target.franimeId && Number(sourceDoc?.franimeId) > 0) set.franimeId = sourceDoc!.franimeId;
  if (!target.franimeUpdatedAt && sourceDoc?.franimeUpdatedAt) set.franimeUpdatedAt = sourceDoc.franimeUpdatedAt;
  if (!target.franimeUpdatedAtVf && sourceDoc?.franimeUpdatedAtVf) set.franimeUpdatedAtVf = sourceDoc.franimeUpdatedAtVf;

  const incomingSeasons = normalizeIncomingSeasons(
    (Array.isArray(sourceDoc?.seasons) && sourceDoc!.seasons!.length > 0
      ? sourceDoc!.seasons as unknown as AnimeSamaSeasonLike[]
      : build.seasons),
    languages,
    text(target.affiche) || text(sourceDoc?.affiche) || null,
  );
  const mergedSeasons = mergeStoredSeasons(target.seasons, incomingSeasons);
  if (mergedSeasons.changed && mergedSeasons.seasons) {
    set.seasons = mergedSeasons.seasons;
    set.seasonsCount = mergedSeasons.seasons.length;
  } else if (!Number(target.seasonsCount) && mergedSeasons.seasons) {
    set.seasonsCount = mergedSeasons.seasons.length;
  }
  const latestSeason = latestValue(target.latestSeason, latestValue(sourceDoc?.latestSeason, build.latestSeason));
  if (latestSeason !== null && latestSeason !== Number(target.latestSeason)) set.latestSeason = latestSeason;
  const latestEpisode = latestValue(target.latestEpisode, latestValue(sourceDoc?.latestEpisode, build.latestEpisode));
  if (latestEpisode !== null && latestEpisode !== Number(target.latestEpisode)) set.latestEpisode = latestEpisode;
  if (!target.latestEpisodeTitle && sourceDoc?.latestEpisodeTitle) set.latestEpisodeTitle = sourceDoc.latestEpisodeTitle;

  const copies = animeSamaCopies(
    incomingSeasons,
    target.miawSeasons,
    text(target.affiche) || text(sourceDoc?.affiche) || null,
    now.getTime(),
  );
  if (copies.changed) set.miawSeasons = copies.copies;

  const mergedAnimeSamaEpisodes: Record<string, unknown> = {
    ...(target.animeSamaEpisodes ?? {}),
  };
  if (sourceDoc?.animeSamaEpisodes) {
    for (const [key, value] of Object.entries(sourceDoc.animeSamaEpisodes)) {
      if (!(key in mergedAnimeSamaEpisodes) || Number(value?.episode) >= Number((mergedAnimeSamaEpisodes[key] as { episode?: number })?.episode ?? 0)) {
        mergedAnimeSamaEpisodes[key] = value;
      }
    }
    if (Object.keys(mergedAnimeSamaEpisodes).length > 0) set.animeSamaEpisodes = mergedAnimeSamaEpisodes;
  }

  set.updatedAt = now;
  if (target.needsTmdbEnrichment === true) set.needsTmdbEnrichment = false;
  if (Number(details.id) > 0) set.tmdbEnrichedAt = now;

  const update: Record<string, unknown> = { $set: set };
  if (Object.keys(addToSet).length > 0) update.$addToSet = addToSet;
  // Même précaution que dans `saveNewTarget` : si le numéro de la source est
  // promu sur la cible, on le libère d'abord de la source encore présente.
  const sourceObjectId = sourceDoc?._id;
  const movesNumero = Boolean(
    sourceObjectId
    && sourceDoc?.id !== target.id
    && Number(set.numero) > 0
    && Number(sourceDoc?.numero) === Number(set.numero),
  );
  if (movesNumero && sourceObjectId) {
    await col.updateOne({ _id: sourceObjectId }, { $unset: { numero: "" } }).catch(() => undefined);
  }
  await col.updateOne({ _id: target._id }, update as never).catch(() => undefined);
  if (sourceObjectId && String(sourceObjectId) !== String(target._id) && sourceDoc?.id !== target.id) {
    await col.deleteOne({ _id: sourceObjectId }).catch(() => undefined);
  }
  const saved = await col.findOne({ id: target.id }).catch(() => null);
  return {
    id: saved?.id ?? target.id,
    title: saved?.title || target.title || slug,
    created: false,
    merged: true,
    matched: true,
  };
}

/**
 * Enrichit une fiche Anime-Sama depuis TMDB et la fusionne dans sa fiche
 * canonique `tv-<id>` / `movie-<id>`.
 *
 * `sourceDoc` peut être :
 *  - le document slug déjà en base (réparation d'une fiche `needsTmdbEnrichment`) ;
 *  - un document en mémoire (création d'une nouvelle fiche).
 */
export async function enrichAndMergeAnimeSama(
  col: Collection<CatalogueDocument>,
  input: {
    sourceDoc: AnimeSamaSourceDocument;
    slug: string;
    build: AnimeSamaBuild;
    aliases?: string[];
    expectedYear?: number | null;
    fallbackAffiche?: string | null;
  },
): Promise<AnimeSamaEnrichResult | null> {
  const sourceDoc = input.sourceDoc;
  const slug = input.slug || String(sourceDoc.animeSamaSlug || sourceDoc.id || "").trim();
  const title = text(sourceDoc.title) || slug.replace(/-/g, " ");
  if (!slug || !title) return null;
  const now = new Date();

  const match = await findTmdbMatch(title, {
    aliases: [
      sourceDoc.originalTitle ?? "",
      ...Object.values(sourceDoc.titles ?? {}),
      ...(sourceDoc.synonyms ?? []),
      ...(input.aliases ?? []),
    ].filter(Boolean),
    expectedYear: input.expectedYear ?? (Number(sourceDoc.year) || yearOfDate(sourceDoc.startDate)),
    preferMediaType: "tv",
  }).catch(() => null);

  if (!match) {
    // Aucune correspondance fiable : on garde la fiche locale et on note la
    // tentative pour que les passes suivantes réessaient sans boucler sur
    // les mêmes fiches.
    const tried = now;
    if ((sourceDoc as { _id?: unknown })._id) {
      await col.updateOne(
        { _id: (sourceDoc as { _id?: unknown })._id },
        {
          $set: {
            needsTmdbEnrichment: true,
            tmdbMatch: false,
            tmdbEnrichmentTriedAt: tried,
            updatedAt: tried,
          },
          $inc: { tmdbEnrichmentAttempts: 1 },
        } as never,
      ).catch(() => undefined);
      return { id: sourceDoc.id, title, created: false, merged: false, matched: false };
    }
    const fallbackDocument = {
      ...sourceDoc,
      id: slug,
      tmdbId: null,
      tmdbMatch: false,
      title,
      originalTitle: sourceDoc.originalTitle ?? null,
      titles: sourceDoc.titles ?? {},
      synonyms: sourceDoc.synonyms ?? [],
      synopsis: text(sourceDoc.synopsis) || "",
      genres: sourceDoc.genres?.length ? sourceDoc.genres : ["Animation"],
      affiche: sourceDoc.affiche ?? input.fallbackAffiche ?? null,
      afficheSmall: sourceDoc.afficheSmall ?? sourceDoc.affiche ?? input.fallbackAffiche ?? null,
      banniere: sourceDoc.banniere ?? null,
      format: sourceDoc.format ?? "TV",
      year: sourceDoc.year ?? null,
      startDate: sourceDoc.startDate ?? null,
      rating: sourceDoc.rating ?? null,
      availableLanguages: input.build.languages,
      languages: input.build.languages,
      sources: mergeUniqueStrings(sourceDoc.sources, ["anime-sama"]),
      animeSamaSlug: sourceDoc.animeSamaSlug || slug,
      seasons: normalizeIncomingSeasons(input.build.seasons, input.build.languages, sourceDoc.affiche ?? input.fallbackAffiche ?? null),
      seasonsCount: input.build.seasons.length,
      latestSeason: input.build.latestSeason,
      latestEpisode: input.build.latestEpisode || null,
      needsTmdbEnrichment: true,
      tmdbEnrichmentTriedAt: tried,
      tmdbEnrichmentAttempts: 1,
      createdAt: sourceDoc.createdAt ?? now,
      updatedAt: now,
    };
    await col.updateOne({ id: slug }, { $setOnInsert: fallbackDocument as never }, { upsert: true }).catch(() => undefined);
    const saved = await col.findOne({ id: slug }).catch(() => null);
    return saved
      ? { id: saved.id, title: saved.title || title, created: true, merged: false, matched: false }
      : { id: slug, title, created: false, merged: false, matched: false };
  }

  const details = await fetchTmdbDetails(match.mediaType, match.tmdbId).catch(() => null);
  if (!details) {
    // TMDB injoignable : on réessaiera à la prochaine passe.
    if ((sourceDoc as { _id?: unknown })._id) {
      await col.updateOne(
        { _id: (sourceDoc as { _id?: unknown })._id },
        { $set: { tmdbEnrichmentTriedAt: now }, $inc: { tmdbEnrichmentAttempts: 1 } } as never,
      ).catch(() => undefined);
      return { id: sourceDoc.id, title, created: false, merged: false, matched: false };
    }
    const fallbackMatch = await enrichWithoutTmdbDetails(col, sourceDoc, slug, input.build, title, input.fallbackAffiche ?? null, now);
    return fallbackMatch;
  }

  const targetId = targetIdFor(details.mediaType, details.id);
  const existingTarget = await findExistingTarget(col, targetId, details.mediaType, details.id, sourceDoc);
  if (existingTarget) {
    return mergeIntoExistingTarget(col, existingTarget, sourceDoc, input.build, slug, details, now);
  }
  return saveNewTarget(col, targetId, sourceDoc, input.build, slug, details, now);
}

/** Repli quand la correspondance est trouvée mais que les détails TMDB échouent. */
async function enrichWithoutTmdbDetails(
  col: Collection<CatalogueDocument>,
  sourceDoc: AnimeSamaSourceDocument,
  slug: string,
  build: AnimeSamaBuild,
  title: string,
  fallbackAffiche: string | null,
  now: Date,
): Promise<AnimeSamaEnrichResult | null> {
  if (!(sourceDoc as { _id?: unknown })._id) {
    const document = {
      ...sourceDoc,
      id: slug,
      tmdbId: null,
      tmdbMatch: false,
      title,
      synopsis: text(sourceDoc.synopsis) || "",
      genres: sourceDoc.genres?.length ? sourceDoc.genres : ["Animation"],
      affiche: sourceDoc.affiche ?? fallbackAffiche ?? null,
      afficheSmall: sourceDoc.afficheSmall ?? sourceDoc.affiche ?? fallbackAffiche ?? null,
      banniere: sourceDoc.banniere ?? null,
      format: sourceDoc.format ?? "TV",
      availableLanguages: build.languages,
      languages: build.languages,
      sources: mergeUniqueStrings(sourceDoc.sources, ["anime-sama"]),
      animeSamaSlug: sourceDoc.animeSamaSlug || slug,
      seasons: normalizeIncomingSeasons(build.seasons, build.languages, fallbackAffiche),
      seasonsCount: build.seasons.length,
      latestSeason: build.latestSeason,
      latestEpisode: build.latestEpisode || null,
      needsTmdbEnrichment: true,
      createdAt: sourceDoc.createdAt ?? now,
      updatedAt: now,
    };
    await col.updateOne({ id: slug }, { $setOnInsert: document as never }, { upsert: true }).catch(() => undefined);
    const saved = await col.findOne({ id: slug }).catch(() => null);
    return { id: saved?.id ?? slug, title, created: Boolean(saved), merged: false, matched: false };
  }
  return {
    id: sourceDoc.id,
    title,
    created: false,
    merged: false,
    matched: false,
  };
}
