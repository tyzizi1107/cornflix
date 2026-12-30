import { declaredVersion } from "../audio-language";
/**
 * Webflix (`webflix.life`) — films et séries, VF et VOSTFR.
 *
 * Le site est une SPA : tout vient d'une API JSON publique, sans Cloudflare :
 *
 *   GET /api/series?slug=<slug>            → fiche + seasons[].episodes[].players
 *   GET /api/movies?slug=<slug>            → fiche film + player1…playerN
 *   GET /api/series?search=<titre>&limit=  → recherche séries (celle des films aussi)
 *
 * Trois choses mesurées en direct :
 *
 * 1. **Recherche.** `/api/series?search=…` matche aussi les films (et renvoie
 *    n'importe quoi dès le 2ᵉ résultat) : on ne garde que les entrées dont le
 *    titre correspond VRAIMENT, et on vérifie ensuite le `tmdb_id` de la fiche.
 * 2. **Numérotation.** `season_number` suit TMDB pour les séries modernes, mais
 *    pas pour les longs animés : Webflix publie « One Piece » (tmdb 111110) en
 *    2 saisons de 8 épisodes, là où TMDB en a 23. Quand les saisons ne tombent
 *    pas juste, on retombe sur le numéro ABSOLU de la série.
 * 3. **Lecteurs.** `player1…player6` sont des embeds (vidzy, uqload, voe,
 *    kakaflix, fastflux, frembed). Ceux que `resolvers.ts` connaît sont
 *    résolus ; les autres sont ignorés (un embed non résolu ne se lit pas).
 */

import {
  BASE_HEADERS,
  BROWSER_UA,
  fetchText,
  normalizeTitle,
  titleWords,
  hasCompatibleReleaseYear,
  selectedReleaseYear,
  type ProviderContext,
  type ProviderLanguage,
  type ProviderStream,
} from "./types";

const SITE = "https://webflix.life";

async function getJson<T>(site: string, path: string, signal?: AbortSignal): Promise<T | null> {
  const response = await fetchText(`${site}${path}`, {
    headers: { ...BASE_HEADERS, Accept: "application/json", "User-Agent": BROWSER_UA },
    signal,
    timeoutMs: 8_000,
  });
  if (!response?.ok) return null;
  try {
    return JSON.parse(response.text) as T;
  } catch {
    return null;
  }
}

type WfListItem = { n?: string; s?: string; i?: string; ti?: number | null; y?: number | null; t?: string };

type WfSerie = {
  id?: string;
  name?: string;
  slug?: string;
  tmdb_id?: number | null;
  seasons?: Array<{
    season_number?: number;
    episodes?: Array<{ episode_number?: number; players?: Record<string, string> }>;
  }>;
};

type WfMovie = {
  id?: string;
  name?: string;
  slug?: string;
  tmdb_id?: number | null;
  [key: string]: unknown;
};

/** Score de correspondance de titre, comme pour les autres providers. */
function titleScore(wanted: string, candidate: string): number {
  const a = normalizeTitle(wanted);
  const b = normalizeTitle(candidate);
  if (!a || !b) return 0;
  if (a === b) return 100;
  const words = titleWords(wanted);
  const haystack = ` ${b} `;
  const hits = words.filter((word) => haystack.includes(` ${word}`)).length;
  const coverage = words.length > 0 ? hits / words.length : 0;
  return Math.round(coverage * 60) + (b.startsWith(a) || a.startsWith(b) ? 20 : 0);
}

/** `"vf"` / `"vostfr"` d'après le nom du lecteur ou de l'URL. */
function languageOf(playerName: string, url: string): ProviderLanguage | null {
  return declaredVersion(playerName) ?? declaredVersion(url);
}

/** Toutes les URL de lecteurs d'un film (`player1`…`playerN`). */
function moviePlayers(movie: WfMovie): Array<{ name: string; url: string }> {
  const out: Array<{ name: string; url: string }> = [];
  for (const [key, value] of Object.entries(movie)) {
    if (/^player\d+$/.test(key) && typeof value === "string" && /^https?:\/\//i.test(value)) {
      out.push({ name: key, url: value });
    }
  }
  return out;
}

function episodePlayers(players: Record<string, string> | undefined): Array<{ name: string; url: string }> {
  if (!players) return [];
  return Object.entries(players)
    .filter(([, value]) => typeof value === "string" && /^https?:\/\//i.test(value))
    .map(([name, url]) => ({ name, url }));
}

/** Cherche la fiche Webflix qui correspond au titre demandé. */
async function findSerie(site: string, context: ProviderContext, signal: AbortSignal): Promise<WfSerie | null> {
  const queries = [...new Set(context.titles.filter((title) => title && title.length >= 2))].slice(0, 2);
  const wanted = context.exactTitle ?? context.titles[0] ?? "";
  const wantedTmdb = Number(context.tmdbId) || null;
  const expectedYear = selectedReleaseYear(context);
  let bestSlug: { slug: string; score: number } | null = null;

  for (const query of queries) {
    const listing = await getJson<{ data?: WfListItem[] }>(site, `/api/series?search=${encodeURIComponent(query)}&limit=20`, signal);
    for (const item of listing?.data ?? []) {
      if (!item.s || !item.n) continue;
      if (wantedTmdb && Number(item.ti) > 0 && Number(item.ti) !== wantedTmdb) continue;
      if (!hasCompatibleReleaseYear(context, item.y)) continue;
      const titleMatch = titleScore(wanted, item.n);
      const yearBonus = expectedYear && Number(item.y) === expectedYear ? 12 : 0;
      const score = titleMatch + yearBonus;
      if (titleMatch >= 80 && (!bestSlug || score > bestSlug.score)) bestSlug = { slug: item.s, score };
    }
    if (bestSlug && bestSlug.score >= 100) break;
  }
  if (!bestSlug) return null;

  const detail = await getJson<WfSerie>(site, `/api/series?slug=${encodeURIComponent(bestSlug.slug)}`, signal);
  if (!detail) return null;
  // Un titre identique ne suffit pas : Webflix a aussi une fiche One Piece
  // live action. Si la requête a un TMDB id, toute fiche sans id vérifiable
  // est refusée, comme toute fiche dont l'id désigne une autre adaptation.
  if (Number(context.tmdbId) > 0 && Number(detail.tmdb_id) !== Number(context.tmdbId)) {
    return null;
  }
  return detail;
}

export async function extractWebflixStreams(context: ProviderContext): Promise<ProviderStream[]> {
  const { signal, mediaType } = context;
  const site = (context.providerSite ?? SITE).replace(/\/+$/, "");

  if (mediaType === "movie") {
    const queries = [...new Set(context.titles.filter((title) => title && title.length >= 2))].slice(0, 2);
    const wanted = context.exactTitle ?? context.titles[0] ?? "";
  const wantedTmdb = Number(context.tmdbId) || null;
  const expectedYear = selectedReleaseYear(context);
    let bestSlug: { slug: string; score: number } | null = null;
    for (const query of queries) {
      const listing = await getJson<{ data?: WfListItem[] }>(site, `/api/movies?search=${encodeURIComponent(query)}&limit=20`, signal);
      for (const item of listing?.data ?? []) {
        if (!item.s || !item.n) continue;
        if (wantedTmdb && Number(item.ti) > 0 && Number(item.ti) !== wantedTmdb) continue;
        if (!hasCompatibleReleaseYear(context, item.y)) continue;
        const titleMatch = titleScore(wanted, item.n);
        const yearBonus = expectedYear && Number(item.y) === expectedYear ? 12 : 0;
        const score = titleMatch + yearBonus;
        if (titleMatch >= 80 && (!bestSlug || score > bestSlug.score)) bestSlug = { slug: item.s, score };
      }
      if (bestSlug && bestSlug.score >= 100) break;
    }
    if (!bestSlug) return [];
    const movie = await getJson<WfMovie>(site, `/api/movies?slug=${encodeURIComponent(bestSlug.slug)}`, signal);
    if (!movie) return [];
    if (Number(context.tmdbId) > 0 && Number(movie.tmdb_id) !== Number(context.tmdbId)) return [];
    return moviePlayers(movie).map((player) => ({
      url: player.url,
      provider: "webflix",
      source: `Webflix · ${player.name}`,
      // Un film n'a qu'un fichier : Webflix le nomme rarement. On étiquette
      // « VF » seulement si le lecteur le dit, sinon on laisse le résolveur
      // décider à partir des pistes (`playback`).
      language: languageOf(player.name, player.url) ?? "vf",
      needsTrackProof: !languageOf(player.name, player.url),
      title: `${movie.name ?? wanted} VF`,
      resolveHeaders: { Referer: `${site}/`, Origin: new URL(site).origin },
      headers: { Referer: `${site}/`, Origin: new URL(site).origin },
    }));
  }

  const serie = await findSerie(site, context, signal);
  if (!serie?.seasons?.length) return [];

  // Numérotation : la saison TMDB si elle existe telle quelle chez Webflix,
  // sinon le numéro absolu (One Piece : 2 saisons de 8 ép. contre 23 chez TMDB).
  const season = Math.max(1, Number(context.season ?? 1));
  const episode = Math.max(1, Number(context.episode ?? 1));
  const absolute = Number(context.absoluteEpisode) > 0 ? Number(context.absoluteEpisode) : null;

  const candidates: Array<{ seasonNumber: number; episodeNumber: number }> = [];
  const directSeason = serie.seasons.find((entry) => Number(entry.season_number) === season);
  if (directSeason) candidates.push({ seasonNumber: season, episodeNumber: episode });
  // Numérotation absolue uniquement quand la saison TMDB n'existe pas chez
  // Webflix : sinon on risquait de servir un autre épisode via la saison 1.
  if (!directSeason && absolute !== null) candidates.push({ seasonNumber: 1, episodeNumber: absolute });

  const streams: ProviderStream[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const entry = serie.seasons.find((item) => Number(item.season_number) === candidate.seasonNumber);
    const found = entry?.episodes?.find((item) => Number(item.episode_number) === candidate.episodeNumber);
    if (!found) continue;
    for (const player of episodePlayers(found.players)) {
      if (seen.has(player.url)) continue;
      seen.add(player.url);
      const declared = languageOf(player.name, player.url);
      const language = declared ?? "vf";

      streams.push({
        url: player.url,
        provider: "webflix",
        source: `Webflix · ${player.name}`,
        language,
        needsTrackProof: !declared,
        title: `${serie.name ?? context.exactTitle ?? ""} ${language === "vf" ? "VF" : "VOSTFR"}`,
        resolveHeaders: { Referer: `${site}/`, Origin: new URL(site).origin },
        headers: { Referer: `${site}/`, Origin: new URL(site).origin },
        providerSeason: candidate.seasonNumber,
        providerEpisode: candidate.episodeNumber,
        tmdbSeason: season,
        tmdbEpisode: episode,
      });
    }
    if (streams.length > 0) break;
  }
  return streams;
}

export const __webflixInternals = { titleScore, moviePlayers, episodePlayers, languageOf };
