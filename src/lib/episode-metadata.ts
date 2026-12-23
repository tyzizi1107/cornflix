import { serverEnv } from "@/lib/server-env";
/** Repli IMDb/TVmaze pour compléter les épisodes que TMDB n'a pas renseignés. */

export type EpisodeMetadataFallback = {
  titre?: string;
  airDate?: string;
  overview?: string;
  still?: string;
  runtime?: number;
};

const imdbSeasonCache = new Map<string, Promise<Map<number, EpisodeMetadataFallback>>>();
const tvmazeCache = new Map<string, Promise<Map<string, EpisodeMetadataFallback>>>();

function cleanHtml(value: unknown): string {
  return String(value ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, " ").trim();
}

function validDate(value: unknown): string | undefined {
  const raw = String(value ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : undefined;
}

/** OMDb/IMDb saison: une requête pour les titres et dates de toute la saison. */
function imdbSeason(imdbId: string, season: number): Promise<Map<number, EpisodeMetadataFallback>> {
  const key = `${imdbId}:s${season}`;
  const cached = imdbSeasonCache.get(key);
  if (cached) return cached;
  const request = (async () => {
    const result = new Map<number, EpisodeMetadataFallback>();
    const apiKey = serverEnv("OMDB_API_KEY")?.trim();
    if (!apiKey) return result;
    try {
      const url = new URL("https://www.omdbapi.com/");
      url.searchParams.set("apikey", apiKey);
      url.searchParams.set("i", imdbId);
      url.searchParams.set("Season", String(season));
      const response = await fetch(url, { signal: AbortSignal.timeout(6_000), cache: "no-store" });
      if (!response.ok) return result;
      const payload = await response.json() as {
        Response?: string;
        Episodes?: Array<{ Episode?: string; Title?: string; Released?: string }>;
      };
      if (payload.Response !== "True") return result;
      for (const episode of payload.Episodes ?? []) {
        const number = Number(episode.Episode);
        if (!Number.isInteger(number) || number < 1) continue;
        result.set(number, {
          titre: episode.Title?.trim() || undefined,
          airDate: validDate(episode.Released),
        });
      }
    } catch {
      // IMDb/OMDb est un complément : TMDB conserve la priorité.
    }
    return result;
  })();
  imdbSeasonCache.set(key, request);
  return request;
}

/** TVmaze est le repli public sans clé ; l'identifiant IMDb assure le lien exact de la série. */
function tvmazeEpisodes(imdbId: string): Promise<Map<string, EpisodeMetadataFallback>> {
  const cached = tvmazeCache.get(imdbId);
  if (cached) return cached;
  const request = (async () => {
    const result = new Map<string, EpisodeMetadataFallback>();
    try {
      const lookup = await fetch(`https://api.tvmaze.com/lookup/shows?imdb=${encodeURIComponent(imdbId)}`, {
        signal: AbortSignal.timeout(6_000), cache: "no-store",
      });
      if (!lookup.ok) return result;
      const show = await lookup.json() as { id?: number };
      if (!Number.isInteger(show.id) || Number(show.id) <= 0) return result;
      const response = await fetch(`https://api.tvmaze.com/shows/${show.id}/episodes?specials=1`, {
        signal: AbortSignal.timeout(10_000), cache: "no-store",
      });
      if (!response.ok) return result;
      const episodes = await response.json() as Array<{
        season?: number; number?: number; name?: string; airdate?: string;
        summary?: string; runtime?: number | null; image?: { original?: string; medium?: string } | null;
      }>;
      for (const episode of episodes) {
        const season = Number(episode.season);
        const number = Number(episode.number);
        if (!Number.isInteger(season) || !Number.isInteger(number) || season < 1 || number < 1) continue;
        result.set(`${season}:${number}`, {
          titre: episode.name?.trim() || undefined,
          airDate: validDate(episode.airdate),
          overview: cleanHtml(episode.summary) || undefined,
          still: episode.image?.original ?? episode.image?.medium ?? undefined,
          runtime: Number(episode.runtime) > 0 ? Number(episode.runtime) : undefined,
        });
      }
    } catch {
      // TVmaze reste un repli ; une panne ne doit pas bloquer la fiche TMDB.
    }
    return result;
  })();
  tvmazeCache.set(imdbId, request);
  return request;
}

export async function episodeMetadataFallback(
  imdbId: string | null | undefined,
  season: number,
  needTvmaze: boolean,
): Promise<{ imdb: Map<number, EpisodeMetadataFallback>; tvmaze: Map<string, EpisodeMetadataFallback> }> {
  if (!imdbId) return { imdb: new Map(), tvmaze: new Map() };
  const [imdb, tvmaze] = await Promise.all([
    imdbSeason(imdbId, season),
    needTvmaze ? tvmazeEpisodes(imdbId) : Promise.resolve(new Map<string, EpisodeMetadataFallback>()),
  ]);
  return { imdb, tvmaze };
}

