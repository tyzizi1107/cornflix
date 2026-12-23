/**
 * Synopsis (et genres) d'une fiche, pris chez TMDB.
 *
 * Pourquoi ici : le plan Miaw ne stocke que titre, affiche, année et note. Le
 * synopsis affiché par la recherche et le catalogue vient donc de TMDB, en
 * français quand il existe, avec la copie en base de `tmdbCached` pour ne pas
 * redemander la même fiche à chaque frappe.
 *
 * Rien n'est inventé : sans réponse de TMDB, le synopsis reste vide.
 */

import { serverEnv } from "@/lib/server-env";
import { imageUrl, localeParams, tmdbCached, tmdbTry } from "./tmdb";
import type { MediaType } from "./tmdb";

export type TmdbOverview = {
  synopsis: string;
  genres: string[];
  /** Note TMDB (0 = inconnue) : les fiches venues de la recherche en ont besoin. */
  score: number;
  affiche: string | null;
  banniere: string | null;
};

export const TMDB_OVERVIEW_FALLBACK = "Synopsis indisponible pour le moment.";
const FRENCH_WORDS = new Set("le la les de des du un une et est dans pour par sur avec qui que son sa ses ce cette ces il elle ils elles mais comme plus ne pas sans leur leurs dont ou alors après avant lorsque quand parce très tout tous toute entre vers depuis lui sous être été avoir aussi chaque même afin notamment aux au aux d dans sur leur leurs nous vous votre vos ces cet cette".split(" "));
const ENGLISH_WORDS = new Set("the and a an is are of to in for with who that his her they he she it as but from on by be was were this these those which their its have has into when then them their your while during after before about".split(" "));

type TmdbDetailLite = {
  overview?: string;
  genres?: Array<{ name?: string }>;
  genre_ids?: number[];
  vote_average?: number;
  tagline?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  name?: string;
  title?: string;
  original_name?: string;
  original_title?: string;
  original_language?: string;
  origin_country?: string[];
  first_air_date?: string;
  release_date?: string;
  external_ids?: { imdb_id?: string | null };
};

type TmdbImages = {
  posters?: Array<{ file_path?: string; iso_639_1?: string | null }>;
  backdrops?: Array<{ file_path?: string; iso_639_1?: string | null }>;
};

/** Une semaine : un synopsis ne change pas. */
const TTL = 7 * 24 * 60 * 60_000;
const cache = new Map<string, TmdbOverview>();
const pending = new Map<string, Promise<TmdbOverview>>();

const EMPTY: TmdbOverview = { synopsis: "", genres: [], score: 0, affiche: null, banniere: null };

type AlternateMetadata = { synopsis: string; affiche: string | null; banniere: string | null };

function synopsisLanguage(value: string): "fr" | "en" | "unknown" {
  if (/[àâçéèêëîïôùûüÿœæ]/i.test(value)) return "fr";
  const words = value.toLocaleLowerCase("en-US").match(/[a-z]+/g) ?? [];
  const french = words.filter((word) => FRENCH_WORDS.has(word)).length;
  const english = words.filter((word) => ENGLISH_WORDS.has(word)).length;
  if (french >= 2 && french >= english) return "fr";
  if (english >= 2 && english > french) return "en";
  return "unknown";
}

export function isFrenchSynopsis(value: unknown): boolean {
  const synopsis = String(value ?? "").trim();
  return synopsis.length > 0 && synopsisLanguage(synopsis) === "fr";
}

function splitTranslationChunks(value: string, maxBytes = 440): string[] {
  const sentences = value.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [value];
  const chunks: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    const words = sentence.trim().split(/\s+/);
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (new TextEncoder().encode(next).length > maxBytes && current) {
        chunks.push(current);
        current = word;
      } else current = next;
    }
    if (/[.!?]$/.test(sentence.trim()) && current) {
      chunks.push(current);
      current = "";
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

async function translatedSynopsis(value: string, cacheKey: string): Promise<string> {
  const source = value.trim();
  if (!source || synopsisLanguage(source) !== "en") return "";
  const persistentKey = `translation-en-fr:${cacheKey}`;
  try {
    const { getDb } = await import("./mongodb");
    const db = await getDb();
    const stored = await db.collection("tmdbCache").findOne({ _id: persistentKey as never });
    if (typeof stored?.value === "string" && stored.value.trim()) return stored.value;
  } catch {
    // La traduction reste utilisable sans cache Mongo.
  }

  const translated: string[] = [];
  for (const chunk of splitTranslationChunks(source)) {
    try {
      const url = new URL("https://api.mymemory.translated.net/get");
      url.searchParams.set("q", chunk);
      url.searchParams.set("langpair", "en|fr");
      url.searchParams.set("mt", "1");
      const email = serverEnv("MYMEMORY_EMAIL");
      if (email) url.searchParams.set("de", email);
      const response = await fetch(url, { signal: AbortSignal.timeout(6_000), cache: "no-store" });
      if (!response.ok) return "";
      const result = await response.json() as { responseStatus?: number; responseData?: { translatedText?: string } };
      const text = cleanHtml(result.responseData?.translatedText);
      if (result.responseStatus !== 200 || !text) return "";
      translated.push(text);
    } catch {
      return "";
    }
  }
  const result = translated.join(" ").trim();
  if (!result || synopsisLanguage(result) === "en") return "";
  try {
    const { getDb } = await import("./mongodb");
    const db = await getDb();
    await db.collection("tmdbCache").updateOne(
      { _id: persistentKey as never },
      { $set: { value: result, at: new Date() } },
      { upsert: true },
    );
  } catch {
    // Le cache mémoire du synopsis prend le relais si Mongo est absent.
  }
  return result;
}

function normalizedTitle(value: unknown): string {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("fr-FR").replace(/[^a-z0-9]+/g, " ").trim();
}

function cleanHtml(value: unknown): string {
  return String(value ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replace(/\s+/g, " ").trim();
}

function compatibleYear(candidate: unknown, expected: string): boolean {
  const actual = Number(String(candidate ?? "").slice(0, 4));
  const wanted = Number(expected.slice(0, 4));
  return !actual || !wanted || Math.abs(actual - wanted) <= 1;
}

async function imdbMetadata(imdbId: string | undefined, title: string, year: string): Promise<AlternateMetadata | null> {
  const key = serverEnv("OMDB_API_KEY")?.trim();
  if (!key || !imdbId) return null;
  try {
    const url = new URL("https://www.omdbapi.com/");
    url.searchParams.set("apikey", key);
    url.searchParams.set("i", imdbId);
    const response = await fetch(url, { signal: AbortSignal.timeout(5_000), cache: "no-store" });
    if (!response.ok) return null;
    const data = await response.json() as { Response?: string; Title?: string; Year?: string; Plot?: string; Poster?: string };
    if (data.Response !== "True" || !compatibleYear(data.Year, year)) return null;
    const expected = normalizedTitle(title);
    if (expected && normalizedTitle(data.Title) !== expected) return null;
    const poster = data.Poster && data.Poster !== "N/A" ? data.Poster : null;
    return { synopsis: cleanHtml(data.Plot), affiche: poster, banniere: null };
  } catch {
    return null;
  }
}

async function tvmazeMetadata(
  imdbId: string | undefined,
  title: string,
  year: string,
): Promise<AlternateMetadata | null> {
  type Show = { name?: string; premiered?: string | null; summary?: string; image?: { original?: string; medium?: string } | null };
  const exact = (show: Show) => normalizedTitle(show.name) === normalizedTitle(title) && compatibleYear(show.premiered, year);
  try {
    let show: Show | null = null;
    if (imdbId) {
      const response = await fetch(`https://api.tvmaze.com/lookup/shows?imdb=${encodeURIComponent(imdbId)}`, {
        signal: AbortSignal.timeout(5_000), cache: "no-store",
      });
      if (response.ok) show = await response.json() as Show;
      // L'IMDb ID est un identifiant exact ; le titre peut être localisé
      // différemment entre les deux bases.
      if (show && !compatibleYear(show.premiered, year)) show = null;
    }
    if (!show && title) {
      const response = await fetch(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(title)}`, {
        signal: AbortSignal.timeout(5_000), cache: "no-store",
      });
      if (response.ok) {
        const rows = await response.json() as Array<{ show?: Show }>;
        const matches = rows.map((row) => row.show).filter((item): item is Show => Boolean(item && exact(item)));
        if (matches.length === 1) show = matches[0]!;
      }
    }
    if (!show) return null;
    return {
      synopsis: cleanHtml(show.summary),
      affiche: show.image?.original ?? show.image?.medium ?? null,
      banniere: null,
    };
  } catch {
    return null;
  }
}

async function aniListMetadata(titles: string[], year: string): Promise<AlternateMetadata | null> {
  const queries = [...new Set(titles.map((title) => title.trim()).filter(Boolean))];
  if (queries.length === 0) return null;
  const query = `query ($search: String) { Media(search: $search, type: ANIME) { title { romaji english native } synonyms startDate { year } description(asHtml: false) coverImage { extraLarge large } bannerImage } }`;
  for (const title of queries) {
    try {
      const response = await fetch("https://graphql.anilist.co", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ query, variables: { search: title } }),
        signal: AbortSignal.timeout(5_000), cache: "no-store",
      });
      if (!response.ok) continue;
      const payload = await response.json() as { data?: { Media?: {
        title?: { romaji?: string | null; english?: string | null; native?: string | null };
        synonyms?: string[]; startDate?: { year?: number | null };
        description?: string | null; coverImage?: { extraLarge?: string | null; large?: string | null };
        bannerImage?: string | null;
      } | null } };
      const media = payload.data?.Media;
      if (!media || !compatibleYear(media.startDate?.year, year)) continue;
      const resultTitles = [media.title?.romaji, media.title?.english, media.title?.native, ...(media.synonyms ?? [])]
        .filter((value): value is string => Boolean(value));
      if (!resultTitles.some((candidate) => queries.some((expected) => normalizedTitle(candidate) === normalizedTitle(expected)))) continue;
      return {
        synopsis: cleanHtml(media.description),
        affiche: media.coverImage?.extraLarge ?? media.coverImage?.large ?? null,
        banniere: media.bannerImage ?? null,
      };
    } catch {
      continue;
    }
  }
  return null;
}

function keyOf(mediaType: MediaType, tmdbId: number): string {
  return `${mediaType}-${tmdbId}`;
}

/**
 * Synopsis et genres d'une fiche. Les genres ne servent que si la fiche
 * catalogue n'en a pas (le catalogue Miaw est prioritaire).
 */
export async function tmdbOverview(mediaType: MediaType, tmdbId: number): Promise<TmdbOverview> {
  if (!Number.isFinite(tmdbId) || tmdbId <= 0) return EMPTY;
  const key = keyOf(mediaType, tmdbId);
  const hit = cache.get(key);
  if (hit) return hit;
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;

  const request = (async () => {
    try {
      const detail = await tmdbCached<TmdbDetailLite>(`/${mediaType}/${tmdbId}`, {
        ...localeParams(), append_to_response: "external_ids",
      }, TTL);
      const needsEnglish = !detail?.overview?.trim() || !detail?.poster_path;
      const english = needsEnglish
        ? await tmdbCached<TmdbDetailLite>(`/${mediaType}/${tmdbId}`, localeParams("en-US"), TTL)
        : null;
      let posterPath = detail?.poster_path || english?.poster_path || null;
      let backdropPath = detail?.backdrop_path || english?.backdrop_path || null;
      if (!posterPath || !backdropPath) {
        const images = await tmdbTry<TmdbImages>(`/${mediaType}/${tmdbId}/images`, {
          include_image_language: "fr,en,ja,null",
        }, TTL);
        const bestImage = (rows: TmdbImages["posters"]) => {
          const candidates = (rows ?? []).filter((row) => row.file_path);
          const preferredLanguage = candidates.find((row) => row.iso_639_1 === "fr")
            ?? candidates.find((row) => row.iso_639_1 === "en")
            ?? candidates.find((row) => row.iso_639_1 === "ja")
            ?? candidates.find((row) => row.iso_639_1 === null);
          return preferredLanguage ?? candidates[0] ?? null;
        };
        posterPath ||= bestImage(images?.posters)?.file_path ?? null;
        backdropPath ||= bestImage(images?.backdrops)?.file_path ?? null;
      }
      let value: TmdbOverview = {
        synopsis: "",
        genres: (detail?.genres ?? [])
          .map((genre) => (genre.name ?? "").trim())
          .filter((name) => name.length > 0),
        score: Number(detail?.vote_average) > 0 ? Number(detail?.vote_average) : 0,
        // Quand TMDB a un fond mais aucune affiche portrait, on l'utilise en
        // repli pour éviter une carte totalement vide.
        affiche: imageUrl(posterPath || backdropPath, posterPath ? "w500" : "w780"),
        banniere: imageUrl(backdropPath, "w1280"),
      };
      let translationCandidate = "";
      const tmdbSynopsis = (detail?.overview || english?.overview || detail?.tagline || english?.tagline || "").trim();
      if (synopsisLanguage(tmdbSynopsis) === "fr") value.synopsis = tmdbSynopsis;
      else if (tmdbSynopsis) translationCandidate = tmdbSynopsis;
      if (value.genres.length === 0 && english?.genres?.length) {
        value.genres = english.genres.map((genre) => (genre.name ?? "").trim()).filter(Boolean);
      }
      if (!value.score && Number(english?.vote_average) > 0) value.score = Number(english.vote_average);

      // TMDB reste prioritaire. L'IMDb ID obtenu par TMDB permet un repli
      // exact vers OMDb (si une clé est configurée), puis TVmaze pour les TV.
      // Pour l'animation, AniList apporte aussi une bannière dédiée.
      if (!value.synopsis || !value.affiche || !value.banniere) {
        const title = detail?.name ?? detail?.title ?? detail?.original_name ?? detail?.original_title ?? "";
        const date = detail?.first_air_date ?? detail?.release_date ?? "";
        const year = date.slice(0, 4);
        const imdb = detail?.external_ids?.imdb_id ?? undefined;
        const imdbFallback = await imdbMetadata(imdb, title, year);
        if (!value.synopsis && imdbFallback?.synopsis) value.synopsis = imdbFallback.synopsis;
        if (!value.synopsis && imdbFallback?.synopsis && !translationCandidate) translationCandidate = imdbFallback.synopsis;
        if (!value.affiche && imdbFallback?.affiche) value.affiche = imdbFallback.affiche;

        if (mediaType === "tv" && (!value.synopsis || !value.affiche || !value.banniere)) {
          const tvmaze = await tvmazeMetadata(imdb, title, year);
          if (!value.synopsis && tvmaze?.synopsis) value.synopsis = tvmaze.synopsis;
          if (!value.synopsis && tvmaze?.synopsis && !translationCandidate) translationCandidate = tvmaze.synopsis;
          if (!value.affiche && tvmaze?.affiche) value.affiche = tvmaze.affiche;
          if (!value.banniere && tvmaze?.banniere) value.banniere = tvmaze.banniere;
        }

        const isAnime = (detail?.genres ?? []).some((genre) => /animation/i.test(genre.name ?? ""))
          || (detail?.genre_ids ?? []).includes(16)
          || detail?.original_language === "ja"
          || (detail?.origin_country ?? []).includes("JP");
        if (isAnime && (!value.synopsis || !value.affiche || !value.banniere)) {
          const animeTitles = [title, detail?.original_name, detail?.original_title]
            .filter((value): value is string => Boolean(value));
          const aniList = await aniListMetadata(animeTitles, year);
          if (!value.synopsis && aniList?.synopsis) value.synopsis = aniList.synopsis;
          if (!value.synopsis && aniList?.synopsis && !translationCandidate) translationCandidate = aniList.synopsis;
          if (!value.affiche && aniList?.affiche) value.affiche = aniList.affiche;
          if (!value.banniere && aniList?.banniere) value.banniere = aniList.banniere;
        }
      }
      if (value.synopsis && synopsisLanguage(value.synopsis) !== "fr") {
        translationCandidate ||= value.synopsis;
        value.synopsis = "";
      }
      if (!value.synopsis && translationCandidate) {
        value.synopsis = await translatedSynopsis(translationCandidate, key);
      }
      cache.set(key, value);
      return value;
    } catch {
      return EMPTY;
    } finally {
      pending.delete(key);
    }
  })();

  pending.set(key, request);
  return request;
}

/** Ce qui est déjà en cache mémoire, sans aucune requête (null s'il manque). */
export function cachedOverview(mediaType: MediaType, tmdbId: number): TmdbOverview | null {
  return cache.get(keyOf(mediaType, tmdbId)) ?? null;
}

/** Prépare plusieurs fiches d'un coup (les tendances en demandent 60). */
export async function primeOverviews(
  items: Array<{ mediaType: MediaType; tmdbId: number }>,
): Promise<TmdbOverview[]> {
  return Promise.all(items.map((item) => tmdbOverview(item.mediaType, item.tmdbId)));
}

/** Synopsis de plusieurs fiches en une fois (la recherche affiche 8 lignes). */
export async function tmdbOverviews(
  items: Array<{ mediaType: MediaType; tmdbId: number }>,
): Promise<TmdbOverview[]> {
  return Promise.all(items.map((item) => tmdbOverview(item.mediaType, item.tmdbId)));
}
