import { unstable_cache } from "next/cache";
import type {
  AnimeDetail,
  AnimeEpisode,
  AnimeLanguage,
  AnimeSeason,
  AnimeSource,
  AnimeSummary,
  SeasonIndex,
} from "./anime-types";
import { hasAnimationGenre, isFilm } from "./anime-types";
import { hiddenIds } from "./availability";
import type { AdminOverride, CatalogueDocument } from "./catalogue-db";
import { applyFicheOverride, catalogueCollection, getCatalogueDocument, summaryFromDocument } from "./catalogue-db";
import {
  getCatalogueSummaryTmdb,
  listCatalogueTmdb,
  queryCatalogueTmdb,
  tmdbGenreStats,
} from "./catalogue-tmdb";
import { mergeSeasons } from "./miaw-seasons";
import { orderedSeasons } from "./media-layout";
import { episodeMetadataFallback } from "./episode-metadata";
import { miawCataloguePage, miawNewReleases, miawTopRated, tmdbLogo } from "./miaw-plan";
import { imageUrl, localeParams, tmdbCached, tmdbGet, tmdbTry, ANIMATION_GENRE_ID, JAPAN_COUNTRY, type MediaType } from "./tmdb";
import { isFrenchSynopsis, TMDB_OVERVIEW_FALLBACK } from "./tmdb-overview";

export type { MediaType };

/** TMDB a renvoyé 404 (identifiant inconnu) lors de la dernière résolution. */
const notFoundIds = new Set<string>();

export function isTmdbNotFound(id: string): boolean {
  const parsed = parseCatalogId(id);
  return parsed ? notFoundIds.has(catalogId(parsed.mediaType, parsed.tmdbId)) : false;
}

/**
 * Catalogue 100 % TMDB.
 *
 * Aucune collection MongoDB `franime` n'est lue ni écrite ici : tout vient de
 * l'API TMDB (animes = genre Animation `16` + origine `JP`), avec un cache
 * mémoire léger. Les identifiants publics sont `tv-<tmdbId>` et
 * `movie-<tmdbId>` ; un ancien identifiant (ObjectId Mongo, `series-…`,
 * `<id>` nu) est résolu de façon tolérante pour ne jamais casser une page.
 */

const PAGE_SIZE = 24;
const CATALOG_TTL = 10 * 60_000;
const DISCOVER_MAX_PAGE = 500;
/** Au-delà, la pagination TMDB n'existe plus : on plafonne l'exploration locale. */
const LOCAL_SCAN_PAGE_CAP = 25;

export type CatalogSort = "note" | "recent" | "az";

export type CatalogResult = {
  items: AnimeSummary[];
  total: number;
  page: number;
  pages: number;
  pageSize: number;
  genres: Array<{ name: string; count: number }>;
  totalCatalog: number;
};

export type HomeData = {
  featured: AnimeSummary[];
  recent: AnimeSummary[];
  trending: AnimeSummary[];
  /** Pool (mieux notés) utilisé pour choisir un hero aléatoire à chaque visite. */
  heroPool: AnimeSummary[];
};

export type RecentEpisode = {
  kind?: "anime" | "serie";
  id: string;
  titre: string;
  affiche: string | null;
  banniere: string | null;
  imageEpisode: string | null;
  season: string;
  number: number;
  titreEpisode: string;
  language?: "vostfr" | "vf";
  availableLanguages: Array<"vostfr" | "vf">;
  updatedAt: number | null;
};

/* -------------------------------------------------------------------------- */
/* Identifiants                                                               */
/* -------------------------------------------------------------------------- */

export type ParsedId = { mediaType: MediaType; tmdbId: number; documentId?: string };

/**
 * Identifiant public d'une fiche : un simple NUMÉRO, attribué une fois pour
 * toutes par ordre alphabétique des titres (`/anime/1`, `/anime/2`…). Le
 * numéro vit dans `catalogue.numero` ; TMDB reste la clé interne.
 */
export function catalogId(mediaType: MediaType, tmdbId: number | string): string {
  // Catalogue TMDB direct : plus de numéro à maintenir, l'identifiant est
  // `<type>-<tmdbId>` (`tv-37854`, `movie-1726`).
  return `${normalizeMediaType(mediaType)}-${Number(tmdbId)}`;
}

/** Table `mediaType-tmdbId` → numéro public, remplie au démarrage. */
const numeroByTmdb = new Map<string, number>();
/** Table inverse : numéro public → `mediaType-tmdbId`. */
const TMDB_BY_NUMERO = new Map<number, string>();

/** Ancien mécanisme de numéros publics : conservé vide (catalogue TMDB). */
export async function primeCatalogNumeros(): Promise<void> {
  return;
}

export function normalizeMediaType(value: unknown): MediaType {
  const text = String(value ?? "").trim().toLowerCase();
  return text === "movie" || text === "film" || text === "movies" ? "movie" : "tv";
}

/** `tv-123`, `series-123`, `movie-123`, `123` → { mediaType, tmdbId }. */
export function parseCatalogId(value: unknown): ParsedId | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const prefixed = /^(tv|series|movie|film)[-:/](\d{1,9})$/i.exec(raw);
  if (prefixed) {
    const mediaType = normalizeMediaType(prefixed[1]);
    const tmdbId = Number(prefixed[2]);
    return tmdbId > 0 ? { mediaType, tmdbId } : null;
  }
  if (/^\d{1,9}$/.test(raw)) {
    // Numéro public (`/anime/12`) : il désigne une fiche précise, on le
    // traduit en `tv-<tmdbId>` via la table chargée au démarrage.
    // Ancienne forme `tv-<tmdbId>` ou nombre nu : TMDB est la seule source,
    // un identifiant numérique est donc un tmdbId de série.
    const numero = Number(raw);
    return numero > 0 ? { mediaType: "tv", tmdbId: numero } : null;
  }
  return null;
}

/** Les anciens identifiants Mongo (24 hex) restent « plausibles » mais non résolvables. */
export function isLegacyObjectId(value: unknown): boolean {
  return typeof value === "string" && /^[a-f\d]{24}$/i.test(value);
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

export function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function text(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

export function slugify(value: string): string {
  return normalize(value)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "saison";
}

function yearOf(date: unknown): string {
  const value = text(date);
  return /^\d{4}/.test(value) ? value.slice(0, 4) : "";
}

type RawGenre = { id?: number; name?: string };

type RawTmdbItem = {
  id?: number;
  media_type?: string;
  name?: string;
  title?: string;
  original_name?: string;
  original_title?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: RawGenre[];
  genre_ids?: number[];
  vote_average?: number;
  first_air_date?: string;
  release_date?: string;
  origin_country?: string[];
  original_language?: string;
};

type TmdbList = {
  page?: number;
  total_pages?: number;
  total_results?: number;
  results?: RawTmdbItem[];
};

export function isAnimeItem(item: RawTmdbItem): boolean {
  const genreIds = new Set([...(item.genre_ids ?? []), ...(item.genres ?? []).map((genre) => Number(genre.id))]);
  if (!genreIds.has(ANIMATION_GENRE_ID)) return false;
  const countries = item.origin_country ?? [];
  if (countries.length > 0) return countries.includes(JAPAN_COUNTRY);
  return item.original_language === "ja";
}

function toSummary(item: RawTmdbItem, mediaType: MediaType, publicId?: string): AnimeSummary {
  const tmdbId = Number(item.id);
  const title = text(item.name ?? item.title) || text(item.original_name ?? item.original_title) || "Sans titre";
  const original = text(item.original_name ?? item.original_title);
  const date = text(item.first_air_date ?? item.release_date);
  // Toujours `<type>-<tmdbId>` : l'identifiant sert d'URL (`/serie/tv-…`), un
  // identifiant nu pointait sur une fiche inexistante.
  return {
    id: catalogId(mediaType, tmdbId),
    titre: title,
    autresNoms: [...new Set([original, ...(item.genre_ids ? [] : [])])]
      .filter((alias) => alias && normalize(alias) !== normalize(title))
      .slice(0, 10),
    type: mediaType === "movie" ? "film" : isAnimeItem(item) ? "anime" : "serie",
    synopsis: text(item.overview),
    affiche: imageUrl(item.poster_path, "w500"),
    banniere: imageUrl(item.backdrop_path, "w1280"),
    logo: null,
    genres: [...new Set((item.genres ?? []).map((genre) => text(genre.name)).filter(Boolean))],
    score: Number(item.vote_average) > 0 ? Number(item.vote_average) : 0,
    date,
  };
}

/* -------------------------------------------------------------------------- */
/* Découverte                                                                 */
/* -------------------------------------------------------------------------- */

type DiscoverOptions = {
  mediaType: MediaType;
  page: number;
  sort?: CatalogSort;
  genreId?: number;
  /** Restreint aux animes (Animation + Japon) ; désactivé pour les genres non animés. */
  animeOnly?: boolean;
};

function discoverParams(options: DiscoverOptions): Record<string, string | number> {
  const sortBy = options.sort === "az"
    ? "original_title.asc"
    : options.sort === "recent"
      ? "primary_release_date.desc"
      : "popularity.desc";
  const dateField = options.mediaType === "movie" ? "primary_release_date" : "first_air_date";
  return {
    ...localeParams(),
    page: Math.min(Math.max(1, options.page), DISCOVER_MAX_PAGE),
    sort_by: options.sort === "az"
      ? "original_title.asc"
      : options.sort === "recent"
        ? `${dateField}.desc`
        : sortBy,
    with_genres: options.genreId ? `${ANIMATION_GENRE_ID},${options.genreId}` : String(ANIMATION_GENRE_ID),
    ...(options.animeOnly ? { with_origin_country: JAPAN_COUNTRY } : {}),
    "vote_count.gte": options.sort === "note" ? 10 : 0,
  };
}

async function discoverPage(options: DiscoverOptions): Promise<{ items: AnimeSummary[]; totalPages: number; totalResults: number }> {
  const path = `/discover/${options.mediaType}`;
  const data = await tmdbTry<TmdbList>(path, discoverParams(options), CATALOG_TTL);
  const results = (data?.results ?? []).filter((item) => item && Number(item.id) > 0);
  const items = results
    .filter((item) => !options.animeOnly || isAnimeItem(item))
    .map((item) => toSummary(item, options.mediaType));
  return {
    items,
    totalPages: Math.min(Number(data?.total_pages) || 1, DISCOVER_MAX_PAGE),
    totalResults: Number(data?.total_results) || 0,
  };
}

let tvGenreCache: { at: number; genres: Array<{ id: number; name: string }> } | null = null;

async function tvGenres(): Promise<Array<{ id: number; name: string }>> {
  if (tvGenreCache && Date.now() - tvGenreCache.at < 24 * 60 * 60_000) return tvGenreCache.genres;
  const data = await tmdbTry<{ genres?: Array<{ id: number; name: string }> }>("/genre/tv/list", localeParams(), 24 * 60 * 60_000);
  const genres = (data?.genres ?? []).filter((genre) => Number(genre.id) > 0 && text(genre.name));
  tvGenreCache = { at: Date.now(), genres };
  return genres;
}

export async function getGenreStats(): Promise<Array<{ name: string; count: number }>> {
  // Genres servis par TMDB, avec leur nombre de fiches animées.
  return tmdbGenreStats();
}

/** Genre TMDB correspondant à un nom affiché (FR ou EN), sinon null. */
async function genreIdFromName(name: string): Promise<number | null> {
  const wanted = normalize(name);
  if (!wanted) return null;
  const genres = await tvGenres();
  const hit = genres.find((genre) => normalize(genre.name) === wanted)
    ?? genres.find((genre) => normalize(genre.name).includes(wanted) || wanted.includes(normalize(genre.name)));
  if (hit) return hit.id;
  const animation = genres.find((genre) => genre.id === ANIMATION_GENRE_ID);
  return animation && wanted === normalize(animation.name) ? ANIMATION_GENRE_ID : null;
}

async function searchTmdb(query: string, mediaType: MediaType, page = 1): Promise<{ items: AnimeSummary[]; totalPages: number; totalResults: number }> {
  const data = await tmdbTry<TmdbList>(`/search/${mediaType}`, { ...localeParams(), query, page }, 5 * 60_000);
  const items = (data?.results ?? [])
    .filter((item) => item && Number(item.id) > 0 && isAnimeItem(item))
    .map((item) => toSummary(item, mediaType));
  return {
    items,
    totalPages: Math.min(Number(data?.total_pages) || 1, DISCOVER_MAX_PAGE),
    totalResults: Number(data?.total_results) || items.length,
  };
}

function sortSummaries(items: AnimeSummary[], sort: CatalogSort): AnimeSummary[] {
  const sorted = [...items];
  if (sort === "az") sorted.sort((a, b) => a.titre.localeCompare(b.titre, "fr"));
  else if (sort === "recent") sorted.sort((a, b) => b.date.localeCompare(a.date) || b.score - a.score);
  else sorted.sort((a, b) => b.score - a.score || a.titre.localeCompare(b.titre, "fr"));
  return sorted;
}

export async function searchCatalog(params: {
  q?: string;
  genre?: string;
  type?: string;
  sort?: string;
  page?: number;
}): Promise<CatalogResult> {
  // Catalogue = ce que MIAW diffuse. TMDB ne sert plus qu'à habiller une fiche
  // qu'on ouvre (titre, synopsis, saisons) : la liste, elle, sort du plan Miaw,
  // donc plus aucune fiche « disponible nulle part ».
  const kind = params.type === "film" || params.type === "movie"
    ? "movie"
    : params.type === "serie" || params.type === "series" || params.type === "tv"
      ? "tv"
      : "all";
  const page = await miawCataloguePage({
    q: params.q,
    mediaType: kind,
    sort: params.sort,
    page: params.page,
    pageSize: PAGE_SIZE,
  });
  return {
    items: page.items,
    total: page.total,
    page: page.page,
    pages: page.pages,
    pageSize: page.pageSize,
    genres: page.genres,
    totalCatalog: page.totalCatalog,
  };
}

/**
 * Retire les fiches dont le cache de disponibilité dit qu'elles n'ont aucune
 * source. Lecture mémoire uniquement : aucune requête provider déclenchée ici.
 */
async function filterAvailable(items: AnimeSummary[]): Promise<AnimeSummary[]> {
  if (items.length === 0) return items;
  const hidden = await hiddenIds(items.map((item) => item.id));
  return hidden.size === 0 ? items : items.filter((item) => !hidden.has(item.id));
}

/* -------------------------------------------------------------------------- */
/* Détail (saisons + épisodes TMDB)                                           */
/* -------------------------------------------------------------------------- */

type TmdbDetail = {
  id?: number;
  name?: string;
  title?: string;
  original_name?: string;
  original_title?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: RawGenre[];
  genre_ids?: number[];
  vote_average?: number;
  first_air_date?: string;
  release_date?: string;
  origin_country?: string[];
  original_language?: string;
  runtime?: number;
  episode_run_time?: number[];
  seasons?: Array<{
    id?: number;
    name?: string;
    season_number?: number;
    episode_count?: number;
    air_date?: string | null;
    poster_path?: string | null;
    overview?: string;
  }>;
  alternative_titles?: { titles?: Array<{ iso_3166_1?: string; title?: string }> };
  external_ids?: { imdb_id?: string | null };
};

type TmdbSeasonDetail = {
  name?: string;
  season_number?: number;
  poster_path?: string | null;
  air_date?: string | null;
  episodes?: Array<{
    episode_number?: number;
    name?: string;
    air_date?: string | null;
    overview?: string;
    still_path?: string | null;
    runtime?: number | null;
  }>;
};

export type TmdbTitles = {
  id: string;
  tmdbId: number;
  mediaType: MediaType;
  titles: string[];
  /** Titre original TMDB (japonais) : dernier recours, jamais en tête. */
  originalTitle?: string;
  year: string;
  /** Date de première diffusion (AAAA-MM-JJ) : distingue deux adaptations. */
  firstAirDate?: string | null;
  imdbId: string | null;
};

/** Titres exploitables pour les providers FR (FR, original, alternatifs, IMDb). */
/**
 * Titres d'une fiche lue directement dans le catalogue (film importé de
 * Franime, sans `tmdbId`) : l'API TMDB ne peut rien dire de ces documents, et
 * les sources FR se contentent de leur titre.
 */
async function localTitlesForProviders(documentId: string, mediaType: MediaType = "tv"): Promise<TmdbTitles | null> {
  const localDoc = await getCatalogueDocument(documentId).catch(() => null);
  if (!localDoc) return null;
  const localSummary = summaryFromDocument(localDoc);
  const localTitles = [
    text(localDoc.title),
    text(localDoc.originalTitle),
    text((localDoc.titles ?? {}).fr),
    text((localDoc.titles ?? {}).en),
    text((localDoc.titles ?? {}).romaji),
  ].filter(Boolean);
  return {
    id: documentId,
    tmdbId: 0,
    mediaType,
    titles: [...new Set([...localTitles, localSummary.titre, ...localSummary.autresNoms].filter(Boolean))],
    originalTitle: text(localDoc.originalTitle) || undefined,
    year: String(localDoc.year ?? ""),
    firstAirDate: text(localDoc.startDate) || null,
    imdbId: null,
  };
}

export async function getTitlesForProviders(id: string): Promise<TmdbTitles | null> {
  await primeCatalogNumeros();
  // Un identifiant de document (`franime-45513`) n'est pas un numéro public :
  // on le reconnaît avant `parseCatalogId`, qui n'accepte que des chiffres.
  if (/^(?:franime|kitsu|local)-[\w-]+$/i.test(id.trim())) {
    return localTitlesForProviders(id.trim());
  }
  const parsed = parseCatalogId(id);
  if (!parsed) return null;

  // Fiche sans TMDB (film importé de Franime) : TMDB n'a rien à donner, mais
  // les titres du document catalogue suffisent aux sources. Sans ce chemin,
  // tous les films répondaient « Contenu introuvable ».
  if (parsed.documentId) {
    return localTitlesForProviders(parsed.documentId, parsed.mediaType);
  }

  const detail = await tmdbCached<TmdbDetail>(
    `/${parsed.mediaType}/${parsed.tmdbId}`,
    { ...localeParams(), append_to_response: "alternative_titles,external_ids" },
    CATALOG_TTL,
  );
  if (!detail) return null;
  // Le titre de la FICHE CATALOGUE passe en premier : il peut différer de
  // celui que rend TMDB en français (arcs remakés, titres FR propres à
  // l'import). Les sources cherchent avec cette liste, dans cet ordre.
  const summary = toSummary({ ...detail, id: parsed.tmdbId }, parsed.mediaType);
  // Comme pour la fiche : l'identifiant peut être un numéro public, la
  // collection est indexée sur `id` — on essaie les deux formes.
  const stored = (await getCatalogueDocument(id).catch(() => null))
    ?? (await getCatalogueDocument(`${parsed.mediaType}-${parsed.tmdbId}`).catch(() => null));
  const storedTitles = stored
    ? [
        text((stored as { title?: unknown }).title),
        text(stored.originalTitle),
        text(((stored as { titles?: Record<string, unknown> }).titles ?? {}).fr),
        text(((stored as { titles?: Record<string, unknown> }).titles ?? {}).en),
        text(((stored as { titles?: Record<string, unknown> }).titles ?? {}).romaji),
      ].filter(Boolean)
    : [];
  const alternatives = (detail.alternative_titles?.titles ?? [])
    .map((entry) => text(entry.title))
    .filter(Boolean)
    .slice(0, 12);
  return {
    id: summary.id,
    tmdbId: parsed.tmdbId,
    mediaType: parsed.mediaType,
    titles: [...new Set([...storedTitles, summary.titre, ...summary.autresNoms, ...alternatives].filter(Boolean))],
    originalTitle: text(detail.original_name) || text(detail.original_title) || undefined,
    year: yearOf(summary.date),
    firstAirDate: text(detail.first_air_date) || text(detail.release_date) || null,
    imdbId: text(detail.external_ids?.imdb_id) || null,
  };
}

function seasonSlug(seasonNumber: number, name: string): string {
  return seasonNumber > 0 ? `saison-${seasonNumber}` : slugify(name || "speciaux");
}

/** Lit un slug de saison (`saison-2`, `2`, `s-2`, nom TMDB) → numéro. */
export function seasonNumberFromSlug(slug: string, seasons: AnimeSeason[] = []): number | null {
  const value = normalize(slug);
  if (!value) return null;
  const numeric = /^(?:saison|saison-|s|-)?(\d{1,4})$/.exec(value);
  if (numeric) return Number(numeric[1]);
  const match = seasons.find((season) => season.slug === value);
  return match ? Number(/(\d+)$/.exec(match.slug)?.[1] ?? 0) : null;
}

/**
 * Découpage d'une fiche, à partir de TMDB seul.
 *
 * Aucune fiche n'est lue en base : TMDB donne les saisons, les épisodes, leurs
 * titres, leurs dates et leurs images. La numérotation absolue de la série
 * (le seul repère commun avec les sources, voir `sources.ts`) est ensuite
 * construite par `sagaNumbering` pour les fiches qui ont des saisons
 * numérotées comme des arcs.
 */
async function buildSeasons(detail: TmdbDetail, mediaType: MediaType, tmdbId: number, forHero: boolean): Promise<AnimeSeason[]> {
  const runtimeFallback = Array.isArray(detail.episode_run_time) ? Number(detail.episode_run_time[0]) || null : null;

  /** Langues : inconnues avant d'interroger les sources, donc supposées présentes. */
  const languagesFor = (_absolute: number, _seasonNumber: number, _episodeNumber: number) => undefined;

  // Saison 0 = épisodes spéciaux / hors-série : masquée du catalogue.
  const listed = (detail.seasons ?? [])
    .filter((season) => Number(season.season_number) > 0 && (Number(season.episode_count) || 0) > 0)
    .sort((a, b) => Number(a.season_number) - Number(b.season_number));

  // Décalage de chaque saison pour les fiches que TMDB numérote en relatif :
  // la saison n commence après la somme des épisodes des précédentes.
  const seasonOffset = new Map<number, number>();
  {
    let total = 0;
    for (const entry of listed) {
      seasonOffset.set(Number(entry.season_number), total);
      total += Number(entry.episode_count) || 0;
    }
  }

  const seasons = await Promise.all(listed.map(async (season): Promise<AnimeSeason | null> => {
    const seasonNumber = Number(season.season_number);
    const data = await tmdbTry<TmdbSeasonDetail>(`/tv/${tmdbId}/season/${seasonNumber}`, localeParams(), CATALOG_TTL);
    const rawEpisodes = (data?.episodes ?? [])
      .filter((episode) => Number(episode.episode_number) > 0)
      .sort((a, b) => Number(a.episode_number) - Number(b.episode_number));
    if (rawEpisodes.length === 0) return null;
    const imdbId = text(detail.external_ids?.imdb_id) || null;
    const needsImdb = rawEpisodes.some((episode) => !text(episode.name) || !text(episode.air_date));
    const needsTvmaze = rawEpisodes.some((episode) =>
      !text(episode.name) || !text(episode.air_date) || !text(episode.overview) || !episode.still_path || !episode.runtime,
    );
    const alternate = !forHero && imdbId && (needsImdb || needsTvmaze)
      ? await episodeMetadataFallback(imdbId, seasonNumber, needsTvmaze)
      : { imdb: new Map(), tvmaze: new Map() };
    const name = fixSeasonName(
      text(data?.name ?? season.name) || (seasonNumber === 0 ? "Épisodes spéciaux" : `Saison ${seasonNumber}`),
    );
    // TMDB numérote parfois les épisodes en ABSOLU (One Piece : S23 commence à
    // 1156) et parfois en relatif (Denis la Malice : S1E1). Le premier numéro
    // de la saison est la référence de la série entière — c'est aussi ce
    // qu'utilisent Anime-Sama et Franime pour leurs arcs.
    const firstNumber = Number(rawEpisodes[0]?.episode_number) || 1;
    const absoluteNumbering = firstNumber > 1;
    const episodes: AnimeEpisode[] = rawEpisodes.map((episode) => {
      const number = Number(episode.episode_number);
      const imdb = alternate.imdb.get(number);
      const other = alternate.tvmaze.get(`${seasonNumber}:${number}`);
      const tmdbOverview = text(episode.overview);
      return {
        number,
        // Numéro de la série entière, quelle que soit la numérotation de TMDB.
        absoluteNumber: absoluteNumbering
          ? number
          : (seasonOffset.get(seasonNumber) ?? 0) + number,
        titre: text(episode.name) || imdb?.titre || other?.titre,
        airDate: text(episode.air_date) || imdb?.airDate || other?.airDate,
        // Ne pas réintroduire en anglais les synopsis que la fiche affiche en français.
        overview: tmdbOverview || (isFrenchSynopsis(other?.overview) ? other?.overview : undefined),
        still: imageUrl(episode.still_path, "w300") || other?.still || null,
        runtime: Number(episode.runtime) > 0 ? Number(episode.runtime) : other?.runtime ?? runtimeFallback,
        availableLanguages: languagesFor(number, seasonNumber, number),
        vo: [],
        vf: [],
      };
    });
    return {
      name,
      slug: seasonSlug(seasonNumber, name),
      affiche: imageUrl(data?.poster_path ?? season.poster_path, "w500"),
      year: yearOf(data?.air_date ?? season.air_date) || undefined,
      episodes,
    };
  }));

  // Les saisons de TMDB font foi : plus aucune saison n'est ajoutée depuis un
  // catalogue local, sinon les arcs apparaissaient deux fois (S7 TMDB et saga 7
  // Franime), avec le mauvais contenu dans l'un des deux.
  return seasons.filter((season): season is AnimeSeason => season !== null);
}

/**
 * Correspondance TMDB ↔ sagas des sources, sans aucune donnée locale.
 *
 * Les sites FR découpent les longs animés en arcs numérotés, TMDB en saisons
 * d'épisodes : leurs numéros ne veulent pas dire la même chose (la S7 de One
 * Piece chez TMDB = G-8 / Long Ring Long Land, la saga 7 de Franime = Iles des
 * Hommes-Poissons). Le seul repère commun est le **numéro absolu** de
 * l'épisode dans la série : chaque saga commence là où la précédente s'arrête.
 *
 * On ne peut pas le lire sur TMDB, mais on sait que les deux découpages
 * couvrent la même série : le début d'une saga est donc la somme des longueurs
 * des arcs précédents, rapportée au nombre d'épisodes de TMDB. `sagaFor`
 * donne ce début pour une saison TMDB, `sagaOfAbsolute` le chemin inverse.
 */
function numberingHints(seasons: AnimeSeason[]): Pick<AnimeDetail, "sagaFor" | "sagaIndexOf" | "sagaEpisodeNumber"> {
  const ordered = orderedSeasons(seasons);
  /**
   * Absolu d'un épisode = son numéro de série ENTIÈRE. TMDB le donne
   * directement quand la fiche est numérotée en absolu (One Piece : S23E1 =
   * 1156, le même numéro que chez Anime-Sama et Franime) ; sinon on l'additionne.
   */
  const absoluteOf = new Map<string, number>();
  const firstAbsolute = new Map<number, number>();
  let cursor = 0;
  let real = false;
  for (const [position, season] of ordered.entries()) {
    const number = Number(/(\d+)$/.exec(season.slug)?.[1] ?? position + 1);
    for (const episode of season.episodes) {
      const value = Number(episode.absoluteNumber);
      if (Number.isFinite(value) && value > 0) {
        absoluteOf.set(`${number}:${episode.number}`, value);
        if (!firstAbsolute.has(number)) firstAbsolute.set(number, Math.min(...[...firstAbsolute.values(), value]));
        real = true;
      } else {
        absoluteOf.set(`${number}:${episode.number}`, cursor + episode.number);
      }
    }
    if (real) cursor = Math.max(cursor, ...season.episodes.map((episode) => absoluteOf.get(`${number}:${episode.number}`) ?? 0));
    else cursor += season.episodes.length;
  }

  return {
    sagaFor: (seasonNumber) => {
      const first = firstAbsolute.get(seasonNumber);
      return first === undefined ? null : { saga: seasonNumber, firstAbsolute: first };
    },
    // Saison qui contient un numéro absolu (One Piece : 1156 → saison 23).
    sagaIndexOf: (absolute) => {
      let found: number | null = null;
      for (const [position, season] of ordered.entries()) {
        const number = Number(/(\d+)$/.exec(season.slug)?.[1] ?? position + 1);
        const start = firstAbsolute.get(number);
        if (start !== undefined && start <= absolute) found = number;
      }
      return found;
    },
    sagaEpisodeNumber: (absolute) => {
      // Position dans la saison TMDB et dans la saga de la source : les deux
      // sites comptent de 1 depuis le premier épisode de leur zone.
      let result: number | null = null;
      for (const [position, season] of ordered.entries()) {
        const number = Number(/(\d+)$/.exec(season.slug)?.[1] ?? position + 1);
        const start = firstAbsolute.get(number);
        if (start === undefined) continue;
        const candidates = season.episodes
          .map((episode) => absoluteOf.get(`${number}:${episode.number}`))
          .filter((value): value is number => value !== undefined);
        if (candidates.length === 0) continue;
        const end = Math.max(...candidates);
        if (absolute >= start && absolute <= end) return absolute - start + 1;
      }
      return result;
    },
  };
}

/**
 * Numéros absolus de la fiche, lus dans le catalogue local. Un épisode de
 * fiche numéroté 1156 en saison 23 est l'épisode 1156 absolu chez Franime.
 */
function absoluteEpisodeResolver(seasons: AnimeSeason[]): (seasonNumber: number, episodeNumber: number) => number | null {
  const bySeason = new Map<number, Map<number, number>>();
  for (const season of seasons) {
    const seasonNumber = Number(/(\d+)$/.exec(season.slug)?.[1] ?? 0);
    const map = new Map<number, number>();
    for (const episode of season.episodes) {
      const absolute = Number(episode.absoluteNumber ?? episode.number);
      if (Number.isFinite(absolute)) map.set(episode.number, absolute);
    }
    if (seasonNumber) bySeason.set(seasonNumber, map);
  }
  return (seasonNumber, episodeNumber) => {
    const direct = bySeason.get(seasonNumber)?.get(episodeNumber);
    if (direct !== undefined) return direct;
    // La saison d'affichage est celle de TMDB : un numéro de fiche ≥ 1000 ne
    // peut être qu'un numéro absolu, on le prend tel quel.
    if (episodeNumber >= 1000) return episodeNumber;
    return null;
  };
}

/**
 * Corrections de noms côtés TMDB (`language=fr-FR`), qui ne sont pas à jour :
 * la saison 23 de One Piece s'appelle « S23 - Arc Erbaf » chez TMDB alors que
 * l'arc est Elbaf. On garde le préfixe de TMDB et on remplace l'arc.
 */
const SEASON_NAME_FIXES: Array<{ match: RegExp; fix: (name: string) => string }> = [
  { match: /\berbaf\b/i, fix: (name) => name.replace(/\berbaf\b/gi, "Elbaf") },
  { match: /\belbaph\b/i, fix: (name) => name.replace(/\belbaph\b/gi, "Elbaf") },
];

function fixSeasonName(name: string): string {
  for (const { match, fix } of SEASON_NAME_FIXES) if (match.test(name)) return fix(name);
  return name;
}

/** Langues réellement proposées par la fiche : jamais une langue sans épisode. */
function availableLanguages(seasons: AnimeSeason[]): AnimeLanguage[] {
  const languages = new Set<AnimeLanguage>();
  for (const season of seasons) {
    for (const episode of season.episodes) {
      for (const language of episode.availableLanguages ?? []) languages.add(language);
    }
  }
  // Aucune information de lecteurs : on ne masque rien.
  if (languages.size === 0) return ["vostfr", "vf"];
  return (["vostfr", "vf"] as AnimeLanguage[]).filter((language) => languages.has(language));
}

/**
 * Saisons lues dans le catalogue local (import Franime) : aucun appel réseau.
 * Chaque épisode sait déjà quelles langues il propose, d'après les lecteurs
 * réellement listés par Franime.
 */
function seasonsFromDocument(document: CatalogueDocument): AnimeSeason[] {
  const stored = Array.isArray(document.seasons) ? document.seasons : [];
  const ordered: Array<AnimeSeason & { number: number }> = [];
  for (const season of stored) {
    // Franime range parfois une édition hors-série en saison 0.5 (le live
    // action de One Piece, par exemple) : on ne garde que les saisons entières
    // positives et raisonnables, sinon « Saison 2023 » atterrit dans la liste.
    // `number` : fiches importées de TMDB/Franime. `index` : fiches créées par
    // la synchro Anime-Sama (`index: 0` = saison 1). Sans ce repli, une fiche
    // Anime-Sama n'avait aucune saison et sa page répondait « introuvable ».
    const rawNumber = Number(season.number);
    const number = Number.isInteger(rawNumber) && rawNumber > 0 ? rawNumber : Number(season.index) + 1;
    if (!Number.isInteger(number) || number <= 0 || number > 100) continue;
    const episodes: AnimeEpisode[] = (season.episodes ?? [])
      .map((episode) => ({ ...episode, number: Number(episode.number) }))
      .filter((episode) => Number.isInteger(episode.number) && episode.number > 0)
      .sort((a, b) => a.number - b.number)
      .map((episode) => {
        const hasVf = (episode.playersVf ?? []).length > 0;
        const hasVo = (episode.playersVo ?? []).length > 0;
        return {
          number: episode.number,
          absoluteNumber: Number(episode.absNumber ?? episode.number),
          titre: episode.title ? String(episode.title) : undefined,
          airDate: episode.airDate ? String(episode.airDate) : undefined,
          overview: episode.overview ? String(episode.overview) : undefined,
          still: episode.still ? String(episode.still) : null,
          runtime: null,
          availableLanguages: [...(hasVf ? (["vf"] as AnimeLanguage[]) : []), ...(hasVo ? (["vostfr"] as AnimeLanguage[]) : [])],
          vo: [],
          vf: [],
        };
      });
    if (episodes.length === 0) continue;
    // Les sagas de Franime arrivent dans le désordre (« Live Action 0.5 » en
    // tête) : on les range par leur numéro de saga, pas par l'ordre reçu.
    const label = String(season.name ?? season.titre ?? "");
    const sagaNumber = Number(/(\d+)\s*$/.exec(label)?.[1] ?? number);
    ordered.push({
      number: sagaNumber,
      name: label || `Saison ${sagaNumber}`,
      slug: `saison-${sagaNumber}`,
      affiche: document.affiche ?? null,
      year: document.year ? String(document.year) : undefined,
      episodes,
    });
  }
  return ordered.sort((a, b) => a.number - b.number).map(({ number, ...rest }) => ({
    name: rest.name,
    slug: rest.slug,
    affiche: rest.affiche,
    year: rest.year,
    episodes: rest.episodes,
  }));
}

export function toSeasonIndex(seasons: AnimeSeason[]): SeasonIndex[] {
  return seasons.map((season) => ({
    name: season.name,
    slug: season.slug,
    affiche: season.affiche,
    year: season.year,
    episodes: season.episodes.map((episode) => ({
      number: episode.number,
      titre: episode.titre,
      airDate: episode.airDate,
      still: episode.still,
      runtime: episode.runtime,
      // Langues réellement proposées : connues quand la saison vient du
      // catalogue local, inconnues (donc supposées présentes) sinon.
      hasVf: episode.availableLanguages ? episode.availableLanguages.includes("vf") : true,
      hasVo: episode.availableLanguages ? episode.availableLanguages.includes("vostfr") : true,
    })),
  }));
}

/** Applique les corrections admin aux saisons/épisodes (clé : `slug` et `slug:numéro`). */
function applySeasonOverrides(seasons: AnimeSeason[], override: AdminOverride | null): AnimeSeason[] {
  if (!override?.seasons && !override?.episodes && !override?.hiddenSeasons) return seasons;
  // Une saison supprimée dans l'administration ne doit pas revenir : sans ce
  // filtre, TMDB la renvoyait telle quelle au rechargement suivant.
  const kept = override.hiddenSeasons
    ? []
    : seasons.filter((season) => !override.seasons?.[season.slug]?.hidden);
  return kept.map((season) => {
    const so = override.seasons?.[season.slug];
    return {
      ...season,
      name: so?.name || season.name,
      affiche: so?.affiche || season.affiche,
      episodes: season.episodes.map((episode) => {
        const eo = override.episodes?.[`${season.slug}:${episode.number}`];
        if (!eo) return episode;
        return {
          ...episode,
          titre: eo.titre || episode.titre,
          airDate: eo.airDate || episode.airDate,
          overview: eo.overview ?? episode.overview,
          still: eo.still || episode.still,
          runtime: eo.runtime ?? episode.runtime,
          vo: eo.vo?.length ? eo.vo : episode.vo,
          vf: eo.vf?.length ? eo.vf : episode.vf,
          adminEdited: true,
        };
      }),
    };
  });
}

/** Document `catalogue` d'une fiche, retrouvé par son identifiant public. */
async function storedDocumentFor(id: string): Promise<CatalogueDocument | null> {
  await primeCatalogNumeros();
  const parsed = parseCatalogId(id);
  if (!parsed) return null;
  const candidates = [
    parsed.documentId,
    catalogId(parsed.mediaType, parsed.tmdbId),
    `${parsed.mediaType}-${parsed.tmdbId}`,
    String(parsed.tmdbId),
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    const found = await getCatalogueDocument(candidate).catch(() => null);
    if (found) return found;
  }
  return null;
}

/** Corrections admin déjà enregistrées sur une fiche (null si aucune). */
export async function getCatalogueOverride(id: string): Promise<AdminOverride | null> {
  const document = await storedDocumentFor(id);
  return document?.adminOverride ?? null;
}

/** Slugs des saisons que TMDB renvoie aujourd'hui pour cette fiche. */
export async function currentSeasonSlugs(id: string): Promise<string[] | null> {
  const anime = await getAnimeDetail(id).catch(() => null);
  return anime ? anime.seasons.map((season) => season.slug) : null;
}

/** Enregistre (ou efface, avec `null`) les corrections admin d'une fiche. */
export async function saveAdminOverride(id: string, override: AdminOverride | null): Promise<boolean> {
  const document = await storedDocumentFor(id);
  if (!document) return false;
  const col = await catalogueCollection();
  if (override) await col.updateOne({ id: document.id }, { $set: { adminOverride: override } });
  else await col.updateOne({ id: document.id }, { $unset: { adminOverride: "" } });
  clearAnimeCaches();
  return true;
}

export function getAnimeDetail(id: string) {
  return loadAnimeDetail(id, false);
}

// Le hero utilise la numérotation TMDB mais pas les titres et images complémentaires des épisodes.
export function getHeroDetail(id: string) {
  return loadAnimeDetail(id, true);
}

async function loadAnimeDetail(id: string, forHero: boolean): Promise<AnimeDetail | null> {
  // Un numéro public (`/anime/12`) ne se lit qu'avec la table chargée.
  await primeCatalogNumeros();
  const parsed = parseCatalogId(id);
  if (!parsed) return null;

  // Fiche sans équivalent TMDB (import Anime-Sama) : le catalogue suffit, on
  // ne demande rien à TMDB qui ne la connaît pas.
  if (parsed.documentId) {
    const localDocument = await getCatalogueDocument(parsed.documentId).catch(() => null);
    if (localDocument) {
      const localDetail = await detailFromLocalDocument(localDocument);
      if (localDetail) return localDetail;
      // Saisons toutes supprimées : la fiche reste lisible (film vidé de ses
      // saisons), elle n'a simplement plus de liste d'épisodes.
      return detailFromLocalDocument(localDocument, { allowEmptySeasons: true });
    }
  }

  // Le découpage saisons/épisodes vient de TMDB : c'est lui qui donne les
  // titres, les images et les numéros attendus par le sélecteur. Le catalogue
  // Franime ne sert que pour les fiches que TMDB ne connaît pas.
  const detail = await tmdbCached<TmdbDetail>(
    `/${parsed.mediaType}/${parsed.tmdbId}`,
    { ...localeParams(), append_to_response: "alternative_titles,external_ids" },
    CATALOG_TTL,
  );
  if (!detail) {
    // Catalogue TMDB : plus de fiche locale de secours, l'identifiant est un
    // tmdbId. Une correction admin éventuelle reste appliquée plus bas.
    notFoundIds.add(catalogId(parsed.mediaType, parsed.tmdbId));
    return null;
  }

  // Le titre affiché (page détail, lecteur, métadonnées) est TOUJOURS celui de
  // la fiche catalogue, seule source de vérité : il distingue les arcs remakés
  // que TMDB nomme autrement. TMDB ne sert de repli que si la fiche n'a pas de
  // titre — jamais l'inverse, sinon un renommage du catalogue serait perdu.
  const tmdbSummary = toSummary({ ...detail, id: parsed.tmdbId }, parsed.mediaType);
  if (!isFrenchSynopsis(tmdbSummary.synopsis) || !tmdbSummary.affiche || !tmdbSummary.banniere) {
    const fallback = await import("./tmdb-overview")
      .then(({ tmdbOverview }) => tmdbOverview(parsed.mediaType, parsed.tmdbId))
      .catch(() => null);
    if (!isFrenchSynopsis(tmdbSummary.synopsis)) {
      tmdbSummary.synopsis = isFrenchSynopsis(fallback?.synopsis)
        ? fallback!.synopsis
        : TMDB_OVERVIEW_FALLBACK;
    }
    if (!tmdbSummary.affiche && fallback?.affiche) tmdbSummary.affiche = fallback.affiche;
    if (!tmdbSummary.banniere && fallback?.banniere) tmdbSummary.banniere = fallback.banniere;
    if (tmdbSummary.genres.length === 0 && fallback?.genres.length) tmdbSummary.genres = fallback.genres;
  }
  // La fiche est lue par son identifiant public (`tv-<tmdbId>` ou numéro) :
  // `catalogId()` la renvoie déjà sous la forme du numéro, `getCatalogueDocument`
  // ne connaît que `id` — on demande donc les deux formes.
  const storedDocument = (await getCatalogueDocument(catalogId(parsed.mediaType, parsed.tmdbId)).catch(() => null))
    ?? (await getCatalogueDocument(`${parsed.mediaType}-${parsed.tmdbId}`).catch(() => null));
  // La fiche n'est pas toujours rangée sous `<type>-<tmdbId>` : l'import Miaw
  // numérote les fiches et l'identifiant public devient le numéro. On la relit
  // alors par son identifiant interne, sinon le titre retombait sur TMDB.
  const planDocument = storedDocument
    ? null
    : await (await catalogueCollection())
        .findOne(
          { id: `${parsed.mediaType}-${parsed.tmdbId}`, numero: { $exists: true } },
          { projection: { id: 1 } },
        )
        .then((row) => (row ? getCatalogueDocument(String(row.id)).catch(() => null) : null))
        .catch(() => null);
  const fiche = storedDocument ?? planDocument;
  const catalogTitle = fiche?.title?.trim();
  // Le titre du catalogue peut être le titre original (japonais) quand la
  // fiche Miaw n'a pas de nom français : on lui préfère alors le nom français
  // de la fiche, à défaut le titre TMDB. « 86 » reste « 86 ».
  const frenchTitle = fiche?.titles?.fr?.trim();
  const displayTitle = catalogTitle
    ? (isOriginalScript(catalogTitle) && frenchTitle ? frenchTitle : catalogTitle)
    : "";
  const override = fiche?.adminOverride ?? null;
  const summary = applyFicheOverride(displayTitle
    ? { ...tmdbSummary, titre: displayTitle }
    : tmdbSummary, override);
  // Identifiant public : toujours `<type>-<tmdbId>` (catalogue TMDB direct).
  summary.id = catalogId(parsed.mediaType, parsed.tmdbId);
  const alternatives = (detail.alternative_titles?.titles ?? [])
    .map((entry) => text(entry.title))
    .filter((title) => title && normalize(title) !== normalize(summary.titre));
  if (!override?.autresNoms) summary.autresNoms = [...new Set([...summary.autresNoms, ...alternatives])].slice(0, 12);

  // Un film n'a pas de saisons : sa durée de lecture est le film lui-même. Sans
  // cette saison unique, la fiche répondait « Aucun lecteur disponible » et le
  // lecteur n'avait aucune URL à ouvrir.
  const seasons = parsed.mediaType === "movie"
    ? movieAsSeason(detail, parsed.tmdbId)
    : applySeasonOverrides(mergeSeasons(await buildSeasons(detail, parsed.mediaType, parsed.tmdbId, forHero), fiche?.miawSeasons), override);
  const episodeCount = seasons.reduce((sum, season) => sum + season.episodes.length, 0);
  // Correspondance TMDB ↔ sources, calculée sur les numéros ABSOLUS que rend
  // TMDB (One Piece : S23 commence à 1156, comme chez Anime-Sama et Franime).
  const numbering = numberingHints(seasons);

  // Logo TMDB de la fiche : le hero de la page détail l'affiche à la place du
  // titre, comme l'accueil. Sans logo, le titre reste en texte.
  if (!summary.logo) {
    summary.logo = await tmdbLogo(parsed.mediaType, parsed.tmdbId).catch(() => null);
  }
  // Le logo TMDB écrit le titre TMDB : on l'affiche toujours à la place du titre
  // sur la page de détails, même si le titre TMDB diffère légèrement du titre du
  // catalogue (le titre reste accessible en sr-only pour l'accessibilité).
  // (Condition logoMatchesTitle retirée à la demande de l'utilisateur.)
  // Genres : ceux de la fiche catalogue (renseignés depuis Miaw) passent en
  // premier ; TMDB complète seulement si la fiche n'en a aucun.
  const catalogGenres = (fiche?.genres ?? [])
    .filter((genre): genre is string => typeof genre === "string" && genre.trim().length > 0);
  if (catalogGenres.length > 0) summary.genres = [...new Set<string>(catalogGenres)];

  return {
    ...summary,
    seasons,
    index: toSeasonIndex(seasons),
    episodeCount,
    // Langues réellement présentes dans le catalogue, toutes saisons confondues.
    languages: availableLanguages(seasons),
    absoluteEpisode: absoluteEpisodeResolver(seasons),
    // Identifiant IMDb : les repères d'ouverture/générique (IntroDB) se
    // demandent par lui, TMDB le donne dans `external_ids`.
    imdbId: text(detail.external_ids?.imdb_id) || null,
    // La correspondance TMDB ↔ sagas des sources vit dans `sources.ts`.
    ...numbering,
  };
}

/** Un titre écrit en japonais (kana, kanji) : illisible pour le public français. */
function isOriginalScript(value: string): boolean {
  return /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/.test(value);
}

/**
 * Le logo TMDB écrit-il le titre qu'on affiche ?
 *
 * TMDB nomme souvent les animés en anglais là où le catalogue garde le titre
 * original : afficher le logo ferait réapparaître l'autre titre. On ne garde
 * donc le logo que si son nom de fichier porte le titre du catalogue (ou un
 * titre proche), sinon on retombe sur le texte.
 */
function logoMatchesTitle(logoUrl: string, catalogTitle: string, fallbackTitle: string): boolean {
  const file = decodeURIComponent(logoUrl.split("/").pop() ?? "");
  const slug = normalize(file.replace(/\.[a-z0-9]+$/i, ""));
  if (!slug) return true;
  const candidates = [catalogTitle, fallbackTitle].filter(Boolean).map((value) => normalize(value));
  if (candidates.length === 0) return true;
  const compact = slug.replace(/ /g, "");
  return candidates.some((value) => {
    const target = value.replace(/ /g, "");
    if (!target) return true;
    // Le nom de fichier peut ajouter la langue ou le millésime : on teste la
    // présence du titre dans le nom, dans un sens ou dans l'autre.
    return compact.includes(target) || target.includes(compact);
  });
}

/** Un film vu comme une saison unique d'un seul épisode (lecteur commun). */
function movieAsSeason(detail: TmdbDetail, tmdbId: number): AnimeSeason[] {
  const runtime = Number(detail.runtime) > 0 ? Number(detail.runtime) : null;
  return [{
    name: "Film",
    slug: "film",
    affiche: imageUrl(detail.poster_path, "w500"),
    year: yearOf(text(detail.release_date)) || undefined,
    episodes: [{
      number: 1,
      absoluteNumber: 1,
      titre: text(detail.title ?? detail.name) || undefined,
      airDate: text(detail.release_date) || undefined,
      overview: text(detail.overview) || undefined,
      still: imageUrl(detail.backdrop_path, "w780"),
      runtime,
      availableLanguages: ["vostfr", "vf"],
      vo: [],
      vf: [],
    }],
  }];
}

/**
 * Fiche lue directement dans le catalogue, sans TMDB : les animés importés
 * d'Anime-Sama n'ont pas (encore) d'identifiant TMDB, et sans cette lecture
 * `/anime/<numéro>` répondait « animé introuvable ».
 */
async function detailFromLocalDocument(
  document: CatalogueDocument,
  options: { allowEmptySeasons?: boolean } = {},
): Promise<AnimeDetail | null> {
  const seasons = applySeasonOverrides(seasonsFromDocument(document), document.adminOverride ?? null);
  if (seasons.length === 0 && !options.allowEmptySeasons) return null;
  const summary = summaryFromDocument(document);
  return {
    ...summary,
    seasons,
    index: toSeasonIndex(seasons),
    episodeCount: seasons.reduce((sum, season) => sum + season.episodes.length, 0),
    languages: availableLanguages(seasons),
    absoluteEpisode: absoluteEpisodeResolver(seasons),
  };
}

export async function getSummariesByIds(ids: string[]): Promise<AnimeSummary[]> {
  const unique = [...new Set(ids.map(id => id.trim()).filter(Boolean))];
  if (!unique.length) return [];
  const local = new Map<string, AnimeSummary>();
  try {
    const collection = await catalogueCollection();
    const docs = await collection.find({ id: { $in: unique } }, {
      projection: { seasons: 0, miawSeasons: 0, cast: 0 },
    }).toArray();
    for (const doc of docs) {
      if (doc.title && (doc.affiche || doc.afficheSmall || doc.adminOverride?.affiche)) {
        local.set(doc.id, { ...summaryFromDocument(doc), id: doc.id });
      }
    }
  } catch { /* TMDB reste disponible en secours */ }
  const summaries = await Promise.all(unique.map(id => local.get(id) ?? getCatalogueSummaryTmdb(id).catch(() => null)));
  return summaries.filter((item): item is AnimeSummary => item !== null);
}

export async function getSimilar(anime: AnimeSummary, limit = 10): Promise<AnimeSummary[]> {
  // Mêmes genres, servis par TMDB (le premier genre de la fiche en tête).
  const genre = (anime.genres ?? []).find((name) => name && !/animation/i.test(name)) ?? anime.genres?.[0];
  const items = await listCatalogueTmdb({ genre, limit: limit + 1, excludeIds: [anime.id] });
  return items.filter((item) => item.id !== anime.id).slice(0, limit);
}

/* -------------------------------------------------------------------------- */
/* Accueil / nouveautés                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Le hero de l'accueil : ces trois séries d'abord, dans cet ordre.
 * Elles ne passent pas par `top` (classement par note, limité aux fiches
 * enrichies TMDB) pour ne jamais dépendre d'une note ou d'une pagination.
 */
const FEATURED_TITLES = ["one piece", "vinland saga", "attack on titan"];

export async function getRecentFrAnime(limit = 12): Promise<AnimeSummary[]> {
  // Les animés sont basés sur Franime : on prend les fiches dont la date de
  // mise en ligne Franime (VO ou VF) est la plus récente.
  const requested = Math.max(1, Math.min(60, Math.floor(limit)));
  const collection = await catalogueCollection();
  const documents = await collection.aggregate<CatalogueDocument>([
    { $match: { $or: [{ franimeUpdatedAt: { $type: "date" } }, { franimeUpdatedAtVf: { $type: "date" } }] } },
    { $addFields: { lastUpdate: { $max: ["$franimeUpdatedAt", "$franimeUpdatedAtVf"] } } },
    { $match: { lastUpdate: { $lte: new Date() } } },
    { $sort: { lastUpdate: -1 } },
    { $limit: requested },
  ]).toArray();
  return documents.map(summaryFromDocument);
}

/**
 * Données de l'accueil, gardées 60 s côté serveur : l'ouverture du site ne
 * repaie pas les requêtes Mongo + TMDB à chaque visite. Les sorties changent
 * lentement, 60 s de retard sont invisibles.
 */
export const getHomeData = unstable_cache(rawGetHomeData, ["home-data"], { revalidate: 300, tags: ["home-data"] });

async function rawGetHomeData(): Promise<HomeData> {
  const [recent, top] = await Promise.all([
    miawNewReleases(12),
    miawTopRated(60),
  ]);
  // Hero aléatoire : on ne force plus trois titres fixes. Le pool (mieux notés)
  // est renvoyé tel quel ; la sélection aléatoire se fait côté page à chaque
  // visite, pour varier l'accueil sans recharger Mongo/TMDB.
  return { featured: top.slice(0, 3), recent, trending: top.slice(0, 12), heroPool: top };
}

/** Derniers épisodes publiés, croisés avec les fiches du plan. */
export async function getRecentEpisodes(limit = 12, animeIds?: string[]): Promise<RecentEpisode[]> {
  const requested = Math.max(0, Math.min(30, Math.floor(limit)));
  if (requested === 0) return [];

  const collection = await catalogueCollection();

  const query: Record<string, unknown> = { $or: [{ franimeUpdatedAt: { $type: "date" } }, { franimeUpdatedAtVf: { $type: "date" } }] };
  if (animeIds && animeIds.length > 0) query.id = { $in: animeIds.slice(0, 100) };

  // Les fiches les plus récemment servies par Franime, VO ou VF confondues.
  const documents = await collection.aggregate<CatalogueDocument>([
    { $match: query },
    { $project: {
      id: 1, title: 1, originalTitle: 1, affiche: 1, banniere: 1, format: 1,
      franimeUpdatedAt: 1, franimeUpdatedAtVf: 1, latestSeason: 1, latestEpisode: 1, latestEpisodeTitle: 1,
      lastUpdate: { $max: ["$franimeUpdatedAt", "$franimeUpdatedAtVf"] },
      seasons: { $slice: [{ $ifNull: ["$seasons", []] }, -1] },
    } },
    { $match: { $or: [
      { franimeUpdatedAt: { $type: "date", $lte: new Date() } },
      { franimeUpdatedAtVf: { $type: "date", $lte: new Date() } },
    ] } },
    { $sort: { lastUpdate: -1 } },
    { $limit: Math.max(50, requested * 5) },
    { $project: { "seasons.episodes.playersVo": 0, "seasons.episodes.playersVf": 0 } },
  ]).toArray();

  const episodes: RecentEpisode[] = [];
  const now = Date.now();
  for (const document of documents) {
    const updatedVo = document.franimeUpdatedAt ? new Date(document.franimeUpdatedAt).getTime() : 0;
    const updatedVf = document.franimeUpdatedAtVf ? new Date(document.franimeUpdatedAtVf).getTime() : 0;
    // Une mise en ligne dans le futur n'est pas encore sortie. Chaque langue
    // est traitée séparément pour récupérer aussi bien la VF que la VOSTFR.
    const releases: Array<{ language: "vostfr" | "vf"; updatedAt: number }> = [];
    if (Number.isFinite(updatedVo) && updatedVo > 0 && updatedVo <= now) {
      releases.push({ language: "vostfr", updatedAt: updatedVo });
    }
    if (Number.isFinite(updatedVf) && updatedVf > 0 && updatedVf <= now) {
      releases.push({ language: "vf", updatedAt: updatedVf });
    }
    if (releases.length === 0) continue;

    // Le dernier épisode servi : le numéro annoncé par Franime (`latestEpisode`
    // du dernier contenu mis en ligne), pas la fin des saisons importées —
    // sinon une série dont le découpage s'arrête plus loin affichait un épisode
    // « à venir ».
    const seasons = Array.isArray(document.seasons) ? document.seasons : [];
    const lastSeason = seasons[seasons.length - 1];
    const lastEpisode = lastSeason?.episodes?.[lastSeason.episodes.length - 1];
    const number = Number(document.latestEpisode) || lastEpisode?.number || 0;
    if (!number) continue;
    // Les films ne sont pas des épisodes : pas de « dernier épisode » pour eux.
    if (document.format === "Film") continue;

    for (const { language, updatedAt } of releases) {
      episodes.push({
        id: document.id,
        titre: document.title?.trim() || document.originalTitle?.trim() || "Anime",
        affiche: document.affiche ?? null,
        banniere: document.banniere ?? null,
        imageEpisode: lastEpisode?.still ?? null,
        season: document.latestSeason ? `Saison ${document.latestSeason}` : lastSeason?.name ?? "Saison 1",
        number,
        titreEpisode: document.latestEpisodeTitle || (lastEpisode?.number === number ? lastEpisode.title : "") || "",
        language,
        availableLanguages: [language],
        updatedAt,
      });
    }
  }

  // Animés Franime (`franimeUpdatedAt` / `franimeUpdatedAtVf`), triés par date
  // de mise en ligne. Chaque langue (VOSTFR, VF) est une entrée distincte.
  const animeFranime = episodes
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(ep => ({ ...ep, kind: "anime" as const }));

  // MiawTV fournit les séries, et aussi ses animés en complément de Franime.
  const { homeUpdates } = await import("./miaw-updates");
  const { miawPlanAll, entryToSummary } = await import("./miaw-plan");
  const [updates, plan] = await Promise.all([homeUpdates(), miawPlanAll()]);
  const known = new Map(plan.map(item => [item.id, item]));
  const series: RecentEpisode[] = [];
  const animeMiaw: RecentEpisode[] = [];
  for (const ep of updates.episodes) {
    const title = known.get(ep.id);
    if (!title || !ep.number || (animeIds?.length && !animeIds.includes(ep.id))) continue;
    const summary = entryToSummary(title);
    const entry: RecentEpisode = {
      id: ep.id, titre: title.title, kind: ep.type, affiche: summary.affiche,
      banniere: null, imageEpisode: ep.image, season: "Saison " + ep.season,
      number: ep.number, titreEpisode: ep.name, availableLanguages: [], updatedAt: null,
    };
    if (ep.type === "anime") animeMiaw.push(entry);
    else series.push(entry);
  }

  // Alterner les animés Franime et Miaw, puis les séries Miaw et les animés.
  // La clé inclut la langue pour conserver VF et VOSTFR côte à côte.
  const selected = new Map<string, RecentEpisode>();
  const add = (ep: RecentEpisode | undefined) => {
    if (!ep) return false;
    const key = `${ep.id}:${ep.language ?? ""}`;
    if (selected.has(key)) return false;
    selected.set(key, ep);
    return selected.size === requested;
  };
  for (let i = 0; i < Math.max(series.length, animeFranime.length, animeMiaw.length); i++) {
    for (const ep of [series[i], animeFranime[i], animeMiaw[i]]) {
      if (add(ep)) return [...selected.values()];
    }
  }
  return [...selected.values()];
}

/**
 * Retrouve une fiche à partir d'un titre (calendrier, liens externes).
 * Recherche TMDB restreinte aux animes, meilleure correspondance de titre.
 */
export async function findAnimeByTitle(title: string): Promise<AnimeSummary | null> {
  const wanted = text(title);
  if (!wanted) return null;
  const page = await queryCatalogueTmdb({ q: wanted, pageSize: 6 });
  const target = normalize(wanted);
  const exact = page.items.find((item) => normalize(item.titre) === target);
  return exact ?? page.items[0] ?? null;
}

/** Recherche rapide multi-types (utilisée par /api/animes?ids=… et l'admin). */
export async function searchSummaries(query: string, limit = 100): Promise<AnimeSummary[]> {
  const q = text(query);
  if (!q) return [];
  const page = await queryCatalogueTmdb({ q, pageSize: Math.min(60, limit) });
  return page.items.slice(0, limit);
}

/**
 * Le catalogue entier, pour la page `/catalogue` : une seule lecture du plan
 * Miaw (mémorisée), avec les genres de chaque fiche.
 *
 * Le tri, la recherche et la pagination se font ensuite dans le navigateur :
 * changer de genre n'a plus besoin d'un aller-retour serveur. Les genres
 * viennent des fiches `catalogue` (renseignées depuis Miaw), lus en une seule
 * requête pour toute la page.
 */
type BrowserData = { items: AnimeSummary[]; genres: Array<{ name: string; count: number }> };
const pendingCatalogues = new Map<string, Promise<BrowserData>>();

export function catalogueBrowserData(query = ""): Promise<BrowserData> {
  const key = query.trim().toLocaleLowerCase("fr-FR");
  const pending = pendingCatalogues.get(key);
  if (pending) return pending;
  const request = readBrowserData(query).finally(() => pendingCatalogues.delete(key));
  pendingCatalogues.set(key, request);
  return request;
}

async function readBrowserData(query: string): Promise<BrowserData> {
  const cacheHost = globalThis as typeof globalThis & {
    __catalogueBrowserData?: Map<string, { at: number; data: BrowserData }>;
  };
  const browserCache = cacheHost.__catalogueBrowserData instanceof Map
    ? cacheHost.__catalogueBrowserData
    : new Map<string, { at: number; data: BrowserData }>();
  cacheHost.__catalogueBrowserData = browserCache;
  const cacheKey = "v3:" + query.trim().toLocaleLowerCase("fr-FR");
  const cached = browserCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 10 * 60_000) return cached.data;

  const { miawPlanAll, miawSearch, entryToSummary } = await import("./miaw-plan");
  // Une recherche interroge AUSSI Miaw : ses listes s'arrêtent à ~2 400 fiches
  // par tri, et des titres lisibles (« Berserk » 2016) n'y figurent pas. Les
  // fiches trouvées sont ajoutées au plan, donc au catalogue.
  const searched = query.trim().length >= 2 ? await miawSearch(query) : [];
  const planPromise = miawPlanAll();
  const overridePromise = catalogueCollection().then(collection => collection
    .find({ adminOverride: { $exists: true, $ne: null } }, { projection: { id: 1, adminOverride: 1 } })
    .toArray()).catch(() => []);

  // Genres : une seule requête Mongo, indexés par identifiant public.
  // Genres, affiche et note : les documents `catalogue` en ont, y compris ceux
  // créés depuis le plan (`fromPlan`). On les lit en une seule passe (un champ
  // projeté chacun), sinon les fiches venues du plan s'affichaient sans genre.
  const aliases = new Map<string, string[]>();
  const byId = new Map<string, string[]>();
  const meta = new Map<string, { affiche: string | null; synopsis: string; score: number }>();
  try {
    const docs = await (await catalogueCollection())
      .find(
        {
          $or: [
            { originalTitle: { $type: "string" } }, { titles: { $exists: true } },
            { "adminOverride.autresNoms": { $exists: true } },
            { genres: { $exists: true, $ne: [] } },
            { affiche: { $exists: true, $nin: [null, ""] } },
            { afficheSmall: { $exists: true, $nin: [null, ""] } },
            { rating: { $exists: true, $ne: null } },
            { synopsis: { $exists: true, $nin: [null, ""] } },
          ],
        },
        { projection: { id: 1, title: 1, originalTitle: 1, titles: 1, "adminOverride.autresNoms": 1, genres: 1, affiche: 1, afficheSmall: 1, synopsis: 1, rating: 1 } },
      )
      .toArray();
    for (const doc of docs) {
      const id = typeof doc.id === "string" ? doc.id : "";
      if (!id) continue;
      const names = [doc.title, doc.originalTitle, ...Object.values(doc.titles ?? {}), ...(doc.adminOverride?.autresNoms ?? [])]
        .filter((name): name is string => typeof name === "string" && !!name.trim());
      if (names.length) aliases.set(id, names);
      const list = Array.isArray(doc.genres) ? doc.genres.filter((g: unknown): g is string => typeof g === "string") : [];
      if (list.length > 0) byId.set(id, list);
      const affiche = typeof doc.affiche === "string" && doc.affiche
        ? doc.affiche
        : typeof doc.afficheSmall === "string" && doc.afficheSmall ? doc.afficheSmall : null;
      const synopsis = typeof doc.synopsis === "string" ? doc.synopsis.trim() : "";
      const score = Number(doc.rating) > 0 ? Number(doc.rating) : 0;
      if (affiche || synopsis || score > 0) meta.set(id, { affiche, synopsis, score });
    }
  } catch {
    /* sans base : les fiches n'ont simplement ni genre ni note */
  }
  // Les fiches trouvées par la recherche n'ont ni genres ni note : TMDB les
  // complète, sinon elles s'affichent sans note au milieu de fiches notées.
  const plan = await planPromise;
  const known = new Set(plan.map((entry) => entry.id));
  const added = searched.filter((entry) => !known.has(entry.id));

  const items = plan.map(entry => ({
    ...entryToSummary(entry),
    autresNoms: entry.slug ? [entry.slug] : [],
  }));

  if (added.length > 0) {
    try {
      const { tmdbOverviews } = await import("./tmdb-overview");
      const overviews = await tmdbOverviews(
        added.map((entry) => ({ mediaType: entry.mediaType, tmdbId: entry.tmdbId })),
      );
      const summaries = added.map(entryToSummary);
      summaries.forEach((summary, index) => {
        const overview = overviews[index];
        if (!overview) return;
        if (overview.genres.length > 0) summary.genres = overview.genres;
        if (overview.score > 0) summary.score = overview.score;
        if (overview.synopsis) summary.synopsis = overview.synopsis;
      });
      items.push(...summaries);
    } catch {
      items.push(...added.map(entryToSummary));
    }
  }

  // Overrides admin : appliqués pour que les modifications (affiche, bannière,
  // logo, titre…) saisies dans l'administration apparaissent dans le catalogue.
  const overridesById = new Map<string, { affiche?: string; banniere?: string; logo?: string; titre?: string; synopsis?: string; genres?: string[] }>();
  try {
    const docs = await overridePromise;
    for (const doc of docs) {
      const id = typeof doc.id === "string" ? doc.id : "";
      const o = (doc as { adminOverride?: Record<string, unknown> }).adminOverride;
      if (!id || !o) continue;
      overridesById.set(id, {
        affiche: typeof o.affiche === "string" && o.affiche ? o.affiche : undefined,
        banniere: typeof o.banniere === "string" && o.banniere ? o.banniere : undefined,
        logo: typeof o.logo === "string" && o.logo ? o.logo : undefined,
        titre: typeof o.titre === "string" && o.titre ? o.titre : undefined,
        synopsis: typeof o.synopsis === "string" ? o.synopsis : undefined,
        genres: Array.isArray(o.genres) ? o.genres.filter((g: unknown): g is string => typeof g === "string") : undefined,
      });
    }
  } catch {
    /* sans base : pas d'override */
  }

  const counts = new Map<string, number>();
  for (const item of items) {
    item.autresNoms = [...new Set([...item.autresNoms, ...(aliases.get(item.id) ?? [])])].filter(name => name !== item.titre);
    const list = byId.get(item.id);
    if (list) {
      item.genres = list;
      if (!isFilm(item.type)) item.type = hasAnimationGenre(list) ? "anime" : "serie";
      for (const name of list) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const extra = meta.get(item.id);
    if (extra) {
      if (!item.affiche && extra.affiche) item.affiche = extra.affiche;
      if (!item.synopsis && extra.synopsis) item.synopsis = extra.synopsis;
      if (!(Number(item.score) > 0) && extra.score > 0) item.score = extra.score;
    }
    if (!item.synopsis.trim()) item.synopsis = TMDB_OVERVIEW_FALLBACK;
    // Applique l'override admin (affiche, bannière, logo, titre, synopsis, genres).
    const ov = overridesById.get(item.id);
    if (ov) {
      if (ov.affiche) item.affiche = ov.affiche;
      if (ov.banniere) item.banniere = ov.banniere;
      if (ov.logo) item.logo = ov.logo;
      if (ov.titre) item.titre = ov.titre;
      if (ov.synopsis !== undefined) item.synopsis = ov.synopsis;
      if (ov.genres && ov.genres.length > 0) item.genres = ov.genres;
    }
  }
  const genres = [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 24);

  const result = { items, genres };
  const now = Date.now();
  for (const [key, value] of browserCache) {
    if (now - value.at >= 10 * 60_000) browserCache.delete(key);
  }
  browserCache.set(cacheKey, { at: now, data: result });
  while (browserCache.size > 100) browserCache.delete(browserCache.keys().next().value!);
  return result;
}

/** Première page du catalogue animé (sélecteur de l'administration, collage). */
export async function getAllAnimesSnapshot(): Promise<AnimeSummary[]> {
  return listCatalogueTmdb({ sort: "note", limit: 200 });
}

/** Compatibilité : l'ancien code appelait clearAnimeCaches() après une écriture admin. */
export function clearAnimeCaches(): void {
  tvGenreCache = null;
  const cacheHost = globalThis as typeof globalThis & {
    __catalogueBrowserData?: Map<string, unknown>;
    cornClearWatchCaches?: () => void;
  };
  if (cacheHost.__catalogueBrowserData instanceof Map) cacheHost.__catalogueBrowserData.clear();
  cacheHost.cornClearWatchCaches?.();
}

export type { AnimeSource };
