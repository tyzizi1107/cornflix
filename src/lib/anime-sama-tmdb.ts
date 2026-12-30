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

import type { CatalogueDocument } from "./catalogue-db";
import { localeParams, tmdbCached, type MediaType } from "./tmdb";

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
