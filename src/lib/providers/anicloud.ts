/**
 * AniCloud (`anicloud.top`) — animés en VF et VOSTFR.
 *
 * Le site est une SPA React : le HTML ne contient aucune donnée. Tout passe par
 * une API JSON publique, celle que son front appelle lui-même :
 *
 *   GET /api/anime-loader?slug=<slug>            → fiche + sections (sagas, films, OAV, Kai)
 *   GET /api/anime-episodes?sectionId=<id>       → épisodes d'une section (VF + VOSTFR)
 *   GET /api/anime-players?episodeId=<id>&…      → lecteurs de l'épisode
 *   GET /api/animes?search=<titre>&limit=60      → recherche (sans `search` : tout le catalogue)
 *
 * Deux particularités mesurées sur One Piece (`slug=one-piece`, tmdb 37854) :
 *
 * 1. **Numérotation.** Les sections « Saga N (…) » suivent la numérotation
 *    ABSOLUE de la série (saga 11 = Egghead, 82 ép. ; saga 12 = Elbaf, 3 ép.),
 *    et chaque section liste ses épisodes par numéro RELATIF à la saga
 *    (`episode_number` 1…n). Le premier numéro absolu d'une section est la
 *    somme des épisodes des sections précédentes — les sections négatives
 *    (`-5014` « Saison 14 ») sont des coquilles, on les écarte.
 * 2. **Épisodes virtuels.** Certaines entrées VF ont un `id` négatif
 *    (`-12000101`) et `virtual: true` : `/api/anime-players` y répond une liste
 *    vide. Le même épisode est servi en VOSTFR avec un vrai lecteur ; on ne
 *    garde donc que les épisodes qui annoncent des lecteurs.
 *
 * Les lecteurs sont des embeds connus du site (vidzy, uqload, voe, vidmoly,
 * luluvid, moviez) : ils passent par `resolvers.ts` sans rien ajouter.
 */

import {
  BASE_HEADERS,
  BROWSER_UA,
  fetchText,
  normalizeTitle,
  titleWords,
  hasCompatibleReleaseYear,
  type ProviderContext,
  type ProviderLanguage,
  type ProviderStream,
} from "./types";

const SITE = "https://anicloud.top";
/** Même identifiant que le front : il ne bloque pas une requête toutes les 150 ms. */
const REQUEST_GAP_MS = 150;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Sérialise les appels à l'API : AniCloud répond 429 au-delà de ~25 requêtes rapprochées. */
let queue: Promise<unknown> = Promise.resolve();
function polite<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const result = await task();
    await sleep(REQUEST_GAP_MS);
    return result;
  });
  // La file ne doit jamais rester bloquée sur une erreur.
  queue = run.catch(() => undefined);
  return run;
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T | null> {
  return polite(async () => {
    const response = await fetchText(`${SITE}${path}`, {
      headers: { ...BASE_HEADERS, Accept: "application/json", "User-Agent": BROWSER_UA },
      signal,
      timeoutMs: 9_000,
    });
    if (!response?.ok) return null;
    try {
      return JSON.parse(response.text) as T;
    } catch {
      return null;
    }
  });
}

type AcSection = {
  id: number;
  name?: string;
  slug?: string;
  section_type?: string;
  episode_count?: number;
  languages?: { vf?: number; vostfr?: number };
};

type AcDetail = {
  id?: number;
  slug?: string;
  name?: string;
  alt_title?: string;
  tmdb_id?: number | null;
  year?: string | number | null;
  first_air_date?: string | null;
  start_date?: string | null;
  sections?: AcSection[];
};

type AcEpisode = {
  id: number;
  section_id?: number;
  episode_number: number;
  title?: string | null;
  language?: string;
  players_count?: number;
  virtual?: boolean;
};

type AcPlayer = { player_name?: string; player_url?: string };

/**
 * Sections retenues : les sagas/saisons publiées par le site, dans l'ordre.
 * `id < 0` = coquille « Saison N » sans contenu ; les films et OAV n'ont pas
 * de numérotation de série et ne sont pas visés par une demande S/E.
 */
function seriesSections(detail: AcDetail | null): AcSection[] {
  if (!detail?.sections) return [];
  const kept = detail.sections.filter((section) => (
    section.id > 0
    && (section.section_type ?? "saison") === "saison"
    && (section.episode_count ?? 0) > 0
  ));
  // Le remake condensé (One Piece Log) est une section à part : il ne compte
  // pas dans la somme des épisodes de la série d'origine.
  return kept.filter((section) => !/log\b|remake|condens/i.test(section.name ?? ""));
}

/** Score de correspondance entre le titre demandé et une fiche AniCloud. */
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

/** Cherche la fiche AniCloud du titre TMDB. `null` quand rien ne correspond vraiment. */
async function findSlug(context: ProviderContext, signal: AbortSignal): Promise<AcDetail | null> {
  // Le tmdbId est la preuve d'identité : on cherche par titre, puis on garde
  // la fiche dont `tmdb_id` est le même. Sans tmdbId (fiche locale), on se
  // contente d'un score de titre élevé.
  const queries = [...new Set(context.titles.filter((title) => title && title.length >= 2))].slice(0, 3);
  const wantedTmdb = Number(context.tmdbId) > 0 ? Number(context.tmdbId) : null;
  let best: { detail: AcDetail; score: number } | null = null;

  for (const query of queries) {
    const search = await getJson<{ data?: AcDetail[] }>(`/api/animes?search=${encodeURIComponent(query)}&limit=60`, signal);
    const items = search?.data ?? [];
    for (const item of items) {
      if (!item.slug) continue;
      const sourceYear = item.first_air_date ?? item.start_date ?? item.year;
      if (!hasCompatibleReleaseYear(context, sourceYear)) continue;
      const score = titleScore(context.exactTitle ?? context.titles[0] ?? query, item.name ?? "");
      if (wantedTmdb && Number(item.tmdb_id) === wantedTmdb) {
        // Identité certaine : on charge la fiche complète et on s'arrête.
        const detail = await getJson<AcDetail>(`/api/anime-loader?slug=${encodeURIComponent(item.slug)}`, signal);
        return detail ?? item;
      }
      if (!wantedTmdb && score >= 80 && (!best || score > best.score)) {
        best = { detail: item, score };
      }
    }
    if (best && best.score >= 95) break;
  }

  if (!best) return null;
  const detail = await getJson<AcDetail>(`/api/anime-loader?slug=${encodeURIComponent(best.detail.slug!)}`, signal);
  return detail ?? best.detail;
}

function toLanguage(value: string | undefined): ProviderLanguage | null {
  const raw = (value ?? "").toLowerCase();
  if (raw === "vf") return "vf";
  if (raw === "vostfr") return "vostfr";
  return null;
}

/**
 * L'épisode demandé, chez AniCloud.
 *
 * `context.absoluteEpisode` est la seule numérotation comparable entre TMDB et
 * les sagas d'AniCloud ; à défaut (série courte, une seule section) on retombe
 * sur le numéro d'épisode de la saison TMDB.
 */
export async function extractAnicloudStreams(context: ProviderContext): Promise<ProviderStream[]> {
  const { signal, mediaType } = context;
  // AniCloud ne publie que des animés : une fiche « film » n'a de sens que
  // pour les films d'une série (sections « Films »), pas traitée ici.
  if (mediaType !== "tv") return [];

  const detail = await findSlug(context, signal);
  if (!detail) return [];
  // Garde-fou strict contre les adaptations homonymes : id absent ou différent
  // = fiche non vérifiable, donc aucun flux.
  if (Number(context.tmdbId) > 0 && Number(detail.tmdb_id) !== Number(context.tmdbId)) {
    return [];
  }

  const sections = seriesSections(detail);
  if (sections.length === 0) return [];

  const wantedAbsolute = Number(context.absoluteEpisode) > 0 ? Number(context.absoluteEpisode) : null;
  const seasonEpisode = Math.max(1, Number(context.episode ?? 1));

  // Les longueurs réelles des sections ne sont lues que jusqu'à celle qui
  // contient l'épisode : une requête par saga, pas plus.
  const laid: Array<{ section: AcSection; offset: number; length: number }> = [];
  let offset = 0;
  let target: { section: AcSection; relative: number; listing: { episodes?: AcEpisode[] } | null } | null = null;
  for (const section of sections) {
    const listing = await getJson<{ episodes?: AcEpisode[] }>(`/api/anime-episodes?sectionId=${section.id}`, signal);
    const numbers = new Set((listing?.episodes ?? []).map((episode) => episode.episode_number));
    // Longueur réelle de la saga = plus grand numéro qu'elle publie.
    const length = numbers.size > 0
      ? Math.max(...numbers)
      : Math.max(1, Math.ceil((section.episode_count ?? 0) / 2));
    const contains = wantedAbsolute !== null
      ? wantedAbsolute > offset && wantedAbsolute <= offset + length
      // Sans numéro absolu, seule une fiche à section unique est exploitable.
      : sections.length === 1;
    if (contains) {
      target = {
        section,
        relative: wantedAbsolute !== null ? wantedAbsolute - offset : seasonEpisode,
        listing,
      };
      break;
    }
    offset += length;
    if (wantedAbsolute === null) break;
  }
  if (!target || target.relative < 1) return [];

  const listing = target.listing;
  const episodes = (listing?.episodes ?? []).filter((episode) => (
    episode.episode_number === target!.relative
    // Un épisode « virtuel » (id négatif) n'a pas de lecteur : il ne sert à rien.
    && episode.id > 0
  ));
  if (episodes.length === 0) return [];

  const streams: ProviderStream[] = [];
  const seen = new Set<string>();
  for (const episode of episodes) {
    const language = toLanguage(episode.language);
    if (!language) continue;
    const payload = await getJson<{ episode?: { virtual?: boolean }; players?: AcPlayer[] }>(
      `/api/anime-players?episodeId=${episode.id}`
      + `&animeId=${detail.id ?? ""}`
      + `&animeTmdbId=${context.tmdbId}`
      + `&tmdbSeason=${context.season ?? 1}`
      + `&episodeNumber=${seasonEpisode}`,
      signal,
    );
    // `players_count` vaut 0 ou 1 pour les épisodes virtuels : seule la
    // réponse de `/api/anime-players` dit si un lecteur existe vraiment.
    if (payload?.episode?.virtual || !payload?.players?.length) continue;
    for (const player of payload.players) {
      const url = player.player_url;
      if (!url) continue;
      // Les lecteurs « maison » (`/api/v/z/…`, `/api/v/n/…`) redirigent vers
      // vidzy / moviez : leurs domaines réels sont ceux que le résolveur sait
      // déjà ouvrir, on les déplie ici pour ne pas dépendre de la redirection.
      const absolute = url.startsWith("/") ? `${SITE}${url}` : url;
      if (seen.has(absolute)) continue;
      seen.add(absolute);
      streams.push({
        url: absolute,
        provider: "anicloud",
        source: player.player_name ? `AniCloud · ${player.player_name}` : "AniCloud",
        language,
        format: undefined,
        title: `${detail.name ?? context.exactTitle ?? ""} ${language === "vf" ? "VF" : "VOSTFR"}`,
        resolveHeaders: { Referer: `${SITE}/`, Origin: SITE },
        headers: { Referer: `${SITE}/`, Origin: SITE },
        providerSeason: context.season ?? 1,
        providerEpisode: target.relative,
        tmdbSeason: context.season ?? 1,
        tmdbEpisode: seasonEpisode,
      });
    }
  }

  return streams;
}

export const __anicloudInternals = { titleScore, seriesSections };
