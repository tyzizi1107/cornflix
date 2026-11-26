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

import { localeParams, tmdbCached } from "./tmdb";
import type { MediaType } from "./tmdb";

export type TmdbOverview = {
  synopsis: string;
  genres: string[];
  /** Note TMDB (0 = inconnue) : les fiches venues de la recherche en ont besoin. */
  score: number;
};

type TmdbDetailLite = {
  overview?: string;
  genres?: Array<{ name?: string }>;
  vote_average?: number;
  tagline?: string;
};

/** Une semaine : un synopsis ne change pas. */
const TTL = 7 * 24 * 60 * 60_000;
const cache = new Map<string, TmdbOverview>();
const pending = new Map<string, Promise<TmdbOverview>>();

const EMPTY: TmdbOverview = { synopsis: "", genres: [], score: 0 };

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
      const detail = await tmdbCached<TmdbDetailLite>(`/${mediaType}/${tmdbId}`, localeParams(), TTL);
      const value: TmdbOverview = {
        synopsis: (detail?.overview ?? "").trim(),
        genres: (detail?.genres ?? [])
          .map((genre) => (genre.name ?? "").trim())
          .filter((name) => name.length > 0),
        score: Number(detail?.vote_average) > 0 ? Number(detail?.vote_average) : 0,
      };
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
