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
import { classifyMediaType, hasAnimationGenre, isFilm } from "./anime-types";
import { hdIds, hiddenIds } from "./availability";
import type { AdminOverride, CatalogueDocument } from "./catalogue-db";
import { applyFicheOverride, catalogueCollection, getCatalogueDocument, loadCatalogueExclusions, markCatalogueRemoved, summaryFromDocument, withCatalogueVisibility } from "./catalogue-db";
import { clearCatalogueQueryCache } from "./catalogue-query-cache";
import {
  queryCatalogueTmdb,
  tmdbGenreStats,
} from "./catalogue-tmdb";
import { mergeSeasons } from "./miaw-seasons";
import { orderedSeasons } from "./media-layout";
import { episodeMetadataFallback } from "./episode-metadata";
import { titleMatcher } from "./title-search";
import { cataloguePage, catalogueNewReleases, catalogueTopRated, tmdbLogo } from "./catalogue-plan";
import { imageUrl, localeParams, tmdbCached, tmdbTry, ANIMATION_GENRE_ID, JAPAN_COUNTRY, type MediaType } from "./tmdb";
import { isFrenchSynopsis, TMDB_OVERVIEW_FALLBACK } from "./tmdb-overview";
import { firstImdbId } from "./introdb-client.mjs";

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
  language?: "vostfr" | "vf" | "vo";
  availableLanguages: Array<"vostfr" | "vf" | "vo">;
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
  // Fiche locale sans TMDB (import Anime-Sama / Franime) : l'identifiant est
  // le slug du document (`07-ghost`, `franime-45513`…). Elle se lit dans la
  // collection `catalogue` sans interroger TMDB.
  if (/^[a-z0-9][a-z0-9._-]*$/i.test(raw)) {
    return { mediaType: /^movie-/i.test(raw) ? "movie" : "tv", tmdbId: 0, documentId: raw };
  }
  return null;
}

/**
 * Résout un identifiant public en identifiant catalogue, y compris les
 * numéros (`5441`) dont le document vit sous son id interne (`tv-…` ou slug).
 * Un nombre qui ne correspond à aucun `numero` reste un tmdbId (anciens liens).
 */
export async function resolveCatalogId(value: unknown): Promise<ParsedId | null> {
  const raw = String(value ?? "").trim();
  const parsed = parseCatalogId(raw);
  if (!parsed) return null;
  if(parsed.documentId) return parsed;
  if (!/^\d{1,9}$/.test(raw)) return parsed;
  const document = await getCatalogueDocument(raw, { id: 1, format: 1 }).catch(() => null);
  if (!document) return parsed;
  const prefixed = /^(tv|movie)-(\d+)$/i.exec(document.id);
  if (prefixed) return { mediaType: normalizeMediaType(prefixed[1]), tmdbId: Number(prefixed[2]) };
  return {
    mediaType: /^film$|^movie$/i.test(String(document.format ?? "").trim()) || /^movie-/i.test(document.id) ? "movie" : "tv",
    tmdbId: 0,
    documentId: document.id,
  };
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

export function isAnimeItem(item: RawTmdbItem): boolean {
  const genreIds = new Set([...(item.genre_ids ?? []), ...(item.genres ?? []).map((genre) => Number(genre.id))]);
  if (!genreIds.has(ANIMATION_GENRE_ID)) return false;
  const countries = item.origin_country ?? [];
  if (countries.length > 0) return countries.includes(JAPAN_COUNTRY);
  return item.original_language === "ja";
}

function toSummary(item: RawTmdbItem, mediaType: MediaType): AnimeSummary {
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
    type: classifyMediaType(mediaType, [...(item.genres ?? []).map(genre => genre.name), ...((item.genre_ids ?? []).includes(ANIMATION_GENRE_ID) ? ["Animation"] : [])]),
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

export async function getGenreStats(): Promise<Array<{ name: string; count: number }>> {
  // Genres servis par TMDB, avec leur nombre de fiches animées.
  return tmdbGenreStats();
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
  const page = await cataloguePage({
    q: params.q,
    mediaType: kind,
    sort: params.sort,
    page: params.page,
    pageSize: PAGE_SIZE,
  });
  return {
    items: await filterAvailable(page.items),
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
export async function filterAvailable(items: AnimeSummary[]): Promise<AnimeSummary[]> {
  if (items.length === 0) return items;
  const ids = items.map((item) => item.id);
  const [hidden, hd] = await Promise.all([hiddenIds(ids), hdIds(ids)]);
  return items
    .filter((item) => !hidden.has(item.id))
    .map((item) => ({ ...item, hd: hd.has(item.id) }));
}


/* -------------------------------------------------------------------------- */
/* Détail (saisons + épisodes TMDB)                                           */
/* -------------------------------------------------------------------------- */

type TmdbDetail = {
  id?: number;
  status?: string;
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
  imdb_id?: string | null;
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
  originalLanguage?: string;
  year: string;
  /** Date de première diffusion (AAAA-MM-JJ) : distingue deux adaptations. */
  firstAirDate?: string | null;
  imdbId: string | null;
  /** Slug DessinAnime de la fiche catalogue, pour le provider du même nom. */
  dessinAnimeSlug?: string | null;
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
    mediaType: isFilm(localDoc.format) || /^movie-/i.test(localDoc.id) ? "movie" : mediaType,
    titles: [...new Set([...localTitles, localSummary.titre, ...localSummary.autresNoms].filter(Boolean))],
    originalTitle: text(localDoc.originalTitle) || undefined,
    year: String(localDoc.year ?? ""),
    firstAirDate: text(localDoc.startDate) || null,
    imdbId: firstImdbId(localDoc.imdbId),
    dessinAnimeSlug: text(localDoc.dessinAnimeSlug) || null,
  };
}

export async function getTitlesForProviders(id: string): Promise<TmdbTitles | null> {
  await primeCatalogNumeros();
  const parsed = await resolveCatalogId(id);
  if (!parsed) return null;

  // Fiche sans TMDB (film importé de Franime) : TMDB n'a rien à donner, mais
  // les titres du document catalogue suffisent aux sources. Sans ce chemin,
  // tous les films répondaient « Contenu introuvable ».
  if (parsed.documentId) {
    return localTitlesForProviders(parsed.documentId, parsed.mediaType);
  }

  const canonicalId = `${parsed.mediaType}-${parsed.tmdbId}`;
  const [detail, stored] = await Promise.all([
    tmdbCached<TmdbDetail>(
      `/${parsed.mediaType}/${parsed.tmdbId}`,
      { ...localeParams(), append_to_response: "alternative_titles,external_ids" },
      CATALOG_TTL,
    ),
    getCatalogueDocument(id, { title: 1, originalTitle: 1, titles: 1, dessinAnimeSlug: 1, imdbId: 1 }).catch(() => null)
      .then(row => row || (id !== canonicalId
        ? getCatalogueDocument(canonicalId, { title: 1, originalTitle: 1, titles: 1, dessinAnimeSlug: 1, imdbId: 1 }).catch(() => null)
        : null)),
  ]);
  if (!detail) return null;
  // Le titre de la FICHE CATALOGUE passe en premier : il peut différer de
  // celui que rend TMDB en français (arcs remakés, titres FR propres à
  // l'import). Les sources cherchent avec cette liste, dans cet ordre.
  const summary = toSummary({ ...detail, id: parsed.tmdbId }, parsed.mediaType);
  // Comme pour la fiche : l'identifiant peut être un numéro public, la
  // collection est indexée sur `id` — on essaie les deux formes.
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
    originalLanguage: text(detail.original_language) || undefined,
    year: yearOf(summary.date),
    firstAirDate: text(detail.first_air_date) || text(detail.release_date) || null,
    imdbId: firstImdbId(detail.external_ids?.imdb_id, detail.imdb_id, stored?.imdbId),
    dessinAnimeSlug: stored ? text((stored as { dessinAnimeSlug?: unknown }).dessinAnimeSlug) || null : null,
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
async function buildSeasons(detail: TmdbDetail, tmdbId: number, forHero: boolean): Promise<AnimeSeason[]> {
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
    const imdbId = firstImdbId(detail.external_ids?.imdb_id, detail.imdb_id);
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
  const stored = document.seasons?.some(season => season.episodes?.length) ? document.seasons : document.franimeSeasons ?? [];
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
        const declared = Array.isArray((episode as { availableLanguages?: unknown }).availableLanguages)
          ? (episode as { availableLanguages?: unknown[] }).availableLanguages ?? []
          : [];
        const hasVf = (episode.playersVf ?? []).length > 0
          || declared.some((value) => /^vf$/i.test(String(value)));
        const hasVo = (episode.playersVo ?? []).length > 0
          || declared.some((value) => /vostr/i.test(String(value)));
        return {
          number: episode.number,
          absoluteNumber: Number(episode.absNumber ?? episode.number),
          titre: episode.title || episode.titre || undefined,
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
    const sagaNumber = Number(/^(?:saison|saga)\s+(\d+)$/i.exec(label.trim())?.[1] ?? number);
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
async function storedDocumentFor(
  id: string,
  projection: Record<string, 0 | 1> = { id: 1, adminOverride: 1 },
): Promise<CatalogueDocument | null> {
  await primeCatalogNumeros();
  const parsed = await resolveCatalogId(id);
  if (!parsed) return null;
  const candidates = [
    parsed.documentId,
    catalogId(parsed.mediaType, parsed.tmdbId),
    `${parsed.mediaType}-${parsed.tmdbId}`,
    String(parsed.tmdbId),
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    const found = await getCatalogueDocument(candidate, projection).catch(() => null);
    if (found) return found;
  }
  return null;
}

/** Retire une fiche du catalogue : elle reste marquée pour que veille et scrap l'ignorent. */
export async function removeCatalogueEntry(id: string): Promise<{ id: string; title: string } | null> {
  const document = await storedDocumentFor(id, {
    id: 1,
    tmdbId: 1,
    mediaType: 1,
    format: 1,
    miawSlug: 1,
    animeSamaSlug: 1,
    dessinAnimeSlug: 1,
    mergedFrom: 1,
    mergedInto: 1,
    title: 1,
  });
  if (!document) return null;
  await markCatalogueRemoved(document);
  return { id: document.id, title: document.title };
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

/** Fiches Miaw visibles sur l'accueil (même source que le rail « Ajoutés récemment »). */
async function homeCatalogueItems(): Promise<AnimeSummary[]> {
  return catalogueNewReleases(200).catch(()=>[]);
}

/** Tout ce qui est réellement visible sur CornFlix : catalogue public + accueil. */
export async function siteCatalogueItems(query = ""): Promise<AnimeSummary[]> {
  const [{ items }, home] = await Promise.all([
    catalogueBrowserData(query),
    homeCatalogueItems(),
  ]);
  const merged = new Map<string, AnimeSummary>();
  for (const item of items) merged.set(item.id, item);
  for (const item of home) if (!merged.has(item.id)) merged.set(item.id, item);
  return [...merged.values()];
}

/** Retrouve une fiche parmi celles réellement visibles sur CornFlix. */
async function publicCatalogueSummary(id: string): Promise<AnimeSummary | null> {
  const items = await siteCatalogueItems();
  return items.find((item) => item.id === id) ?? null;
}

/** Enregistre (ou efface, avec `null`) les corrections admin d'une fiche. */
export async function saveAdminOverride(id: string, override: AdminOverride | null): Promise<boolean> {
  const document = await storedDocumentFor(id);
  const col = await catalogueCollection();
  if (document) {
    if (override) await col.updateOne({ id: document.id }, { $set: { adminOverride: override } });
    else await col.updateOne({ id: document.id }, { $unset: { adminOverride: "" } });
    // Les corrections sont superposées à la lecture : inutile de reconstruire
    // tout le cache du catalogue pour afficher la nouvelle affiche ou le synopsis.
    clearAnimeCaches({ files: false });
    return true;
  }
  // Une fiche du catalogue CornFlix n'a pas forcément encore de document local
  // (plan Miaw seul) : la première correction crée ce document minimal pour
  // que l'override s'applique partout, sans inventer de contenu hors catalogue.
  if (!override) return false;
  const summary = await publicCatalogueSummary(id);
  if (!summary) return false;
  const parsed = parseCatalogId(summary.id);
  const year = /^\d{4}/.test(summary.date) ? Number(summary.date.slice(0, 4)) : null;
  const created: Omit<CatalogueDocument, "_id" | "adminOverride"> = {
    id: summary.id,
    tmdbId: parsed && parsed.tmdbId > 0 ? parsed.tmdbId : null,
    tmdbMatch: Boolean(parsed && parsed.tmdbId > 0),
    mediaType: parsed?.mediaType,
    format: summary.type === "film" ? "movie" : "tv",
    title: summary.titre,
    titles: {},
    synopsis: summary.synopsis,
    genres: summary.genres,
    year,
    startDate: summary.date || null,
    rating: summary.score > 0 ? summary.score : null,
    tmdbRating: summary.score > 0 ? summary.score : null,
    affiche: summary.affiche,
    afficheSmall: summary.affiche,
    banniere: summary.banniere,
    fromPlan: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  await col.updateOne(
    { id: summary.id },
    { $setOnInsert: created, $set: { adminOverride: override } },
    { upsert: true },
  );
  clearAnimeCaches({ files: false });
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
  const parsed = await resolveCatalogId(id);
  if (!parsed) return null;

  const localExists = await getCatalogueDocument(parsed.documentId ?? `${parsed.mediaType}-${parsed.tmdbId}`, {id:1}).catch(()=>null);
  if (!localExists) return null;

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
    // Repli historique : une panne TMDB ne doit pas rendre une fiche Mongo inaccessible.
    const canonicalId = `${parsed.mediaType}-${parsed.tmdbId}`;
    const local = await getCatalogueDocument(canonicalId).catch(() => null);
    if (local) return detailFromLocalDocument(local, { allowEmptySeasons: true });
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
  // Champs de la fiche nécessaires au lecteur : on évite de rapatrier le
  // document complet (saisons et gros overrides d'épisodes font plus d'1 Mo,
  // soit plusieurs secondes de latence sur une fiche longue comme One Piece).
  const ficheProjection = { title: 1, titles: 1, adminOverride: 1, miawSeasons: 1, genres: 1, status: 1, franimeTmdbMetadataVersion: 1, imdbId: 1 } as const;
  const storedDocument = (await getCatalogueDocument(catalogId(parsed.mediaType, parsed.tmdbId), ficheProjection).catch(() => null))
    ?? (await getCatalogueDocument(`${parsed.mediaType}-${parsed.tmdbId}`, ficheProjection).catch(() => null));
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
        .then((row) => (row ? getCatalogueDocument(String(row.id), ficheProjection).catch(() => null) : null))
        .catch(() => null);
  const fiche = storedDocument ?? planDocument;
  const catalogTitle = fiche?.title?.trim();
  // Le titre du catalogue peut être le titre original (japonais) quand la
  // fiche Miaw n'a pas de nom français : on lui préfère alors le nom français
  // de la fiche, à défaut le titre TMDB. « 86 » reste « 86 ».
  const frenchTitle = fiche?.titles?.fr?.trim();
  const displayTitle = fiche?.franimeTmdbMetadataVersion ? tmdbSummary.titre : catalogTitle
    ? (isOriginalScript(catalogTitle) && frenchTitle ? frenchTitle : catalogTitle)
    : "";
  const override = fiche?.adminOverride ?? null;
  const summary = applyFicheOverride(displayTitle
    ? { ...tmdbSummary, titre: displayTitle }
    : tmdbSummary, override);
  // Identifiant public : toujours `<type>-<tmdbId>` (catalogue TMDB direct).
  summary.id = catalogId(parsed.mediaType, parsed.tmdbId);
  summary.status = text(fiche?.status) || text(detail.status) || null;
  const alternatives = (detail.alternative_titles?.titles ?? [])
    .map((entry) => text(entry.title))
    .filter((title) => title && normalize(title) !== normalize(summary.titre));
  if (!override?.autresNoms) summary.autresNoms = [...new Set([...summary.autresNoms, ...alternatives])].slice(0, 12);

  // Un film n'a pas de saisons : sa durée de lecture est le film lui-même. Sans
  // cette saison unique, la fiche répondait « Aucun lecteur disponible » et le
  // lecteur n'avait aucune URL à ouvrir.
  let seasons = parsed.mediaType === "movie"
    ? movieAsSeason(detail)
    : applySeasonOverrides(mergeSeasons(await buildSeasons(detail, parsed.tmdbId, forHero), fiche?.miawSeasons), override);
  if (!seasons.length && !override?.hiddenSeasons && parsed.mediaType === "tv") {
    const local = await getCatalogueDocument(`${parsed.mediaType}-${parsed.tmdbId}`).catch(() => null);
    if (local) seasons = (await detailFromLocalDocument(local))?.seasons ?? [];
  }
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
  if (catalogGenres.length > 0 && !override?.genres) summary.genres = [...new Set<string>(catalogGenres)];
  summary.type = classifyMediaType(parsed.mediaType, summary.genres);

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
    imdbId: firstImdbId(detail.external_ids?.imdb_id, detail.imdb_id, fiche?.imdbId),
    // La correspondance TMDB ↔ sagas des sources vit dans `sources.ts`.
    ...numbering,
  };
}

/** Un titre écrit en japonais (kana, kanji) : illisible pour le public français. */
function isOriginalScript(value: string): boolean {
  return /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/.test(value);
}

/** Un film vu comme une saison unique d'un seul épisode (lecteur commun). */
function movieAsSeason(detail: TmdbDetail): AnimeSeason[] {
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
  const source = document;
  const seasons = applySeasonOverrides(seasonsFromDocument(source), document.adminOverride ?? null);
  if (seasons.length === 0 && !options.allowEmptySeasons) return null;
  const summary = { ...summaryFromDocument(document), id: document.id, status: document.status ?? null };
  return {
    ...summary,
    seasons,
    index: toSeasonIndex(seasons),
    episodeCount: seasons.reduce((sum, season) => sum + season.episodes.length, 0),
    languages: availableLanguages(seasons),
    absoluteEpisode: absoluteEpisodeResolver(seasons),
    // Identifiant IMDb de la fiche locale : sans lui, IntroDB n'était jamais
    // interrogé pour les fiches ajoutées à la main sans identifiant TMDB.
    imdbId: firstImdbId(document.imdbId),
  };
}

export async function getSummariesByIds(ids: string[]): Promise<AnimeSummary[]> {
  const unique = [...new Set(ids.map(id => id.trim()).filter(Boolean))];
  if (!unique.length) return [];
  const local = new Map<string, AnimeSummary>();
  {
    const collection = await catalogueCollection();
    const docs = await collection.find(
      withCatalogueVisibility({ id: { $in: unique } }, await loadCatalogueExclusions()),
      { projection: { seasons: 0, miawSeasons: 0, franimeSeasons: 0, cast: 0, "adminOverride.episodes": 0 } },
    ).toArray();
    for (const doc of docs) {
      if (doc.title) {
        local.set(doc.id, { ...summaryFromDocument(doc), id: doc.id });
      }
    }
  }
  const summaries = unique.map(id => local.get(id) ?? null);
  const present = summaries.filter((item): item is AnimeSummary => item !== null);
  return filterAvailable(present);
}

export async function getSimilar(anime: AnimeSummary, limit = 10): Promise<AnimeSummary[]> {
  // Les suggestions ne doivent pas ouvrir ni matérialiser le catalogue entier.
  // Une petite sélection Mongo, corrigée par les overrides et la disponibilité,
  // suffit pour remplir le rail et libère le serveur au moment du clic.
  const genre = (anime.genres ?? []).find((name) => name && !/animation/i.test(name)) ?? anime.genres?.[0];
  const size = Math.max(1, Math.min(30, limit));
  const [col, exclusions] = await Promise.all([catalogueCollection(), loadCatalogueExclusions()]);
  const rows = await col.find(withCatalogueVisibility({
    id: { $ne: anime.id },
    ...(genre ? { $or: [{ genres: genre }, { "adminOverride.genres": genre }] } : {}),
  }, exclusions), {
    projection: {
      id: 1, title: 1, originalTitle: 1, titles: 1, format: 1, genres: 1,
      affiche: 1, afficheSmall: 1, banniere: 1, rating: 1, tmdbRating: 1, year: 1, startDate: 1,
      "adminOverride.titre": 1, "adminOverride.affiche": 1, "adminOverride.genres": 1,
      "adminOverride.date": 1,
    },
  }).sort({ popularite: -1, tmdbRating: -1, id: 1 }).limit(size * 4).toArray();
  const items = rows.map(row => ({ ...summaryFromDocument(row), id: row.id }))
    .filter(item => item.id !== anime.id && (!genre || item.genres.includes(genre)));
  return (await filterAvailable(items)).slice(0, size);
}

/* -------------------------------------------------------------------------- */
/* Accueil / nouveautés                                                       */
/* -------------------------------------------------------------------------- */

export async function getRecentFrAnime(limit = 12): Promise<AnimeSummary[]> {
  const items = await catalogueNewReleases(Math.min(200, Math.max(12, limit * 5)));
  return items.filter(item => !isFilm(item.type) && hasAnimationGenre(item.genres)).slice(0, limit);
}

/**
 * Données de l'accueil, gardées côté serveur : l'ouverture du site ne repaie
 * pas les requêtes Mongo + TMDB à chaque visite. Le filtrage de disponibilité
 * est appliqué après le cache pour qu'une fiche devenue vide disparaisse tout
 * de suite.
 */
const cachedHomeData = unstable_cache(rawGetHomeData, ["home-data"], { revalidate: 300, tags: ["home-data"] });

export async function getHomeData(): Promise<HomeData> {
  const data = await cachedHomeData();
  const [recent, heroPool] = await Promise.all([
    filterAvailable(data.recent),
    filterAvailable(data.heroPool ?? data.trending),
  ]);
  return {
    ...data,
    recent,
    heroPool,
    featured: heroPool.slice(0, 3),
    trending: heroPool.slice(0, 12),
  };
}

/** Mélange les nouveautés Miaw et les mises à jour réelles du catalogue. */
async function recentAdditions(limit = 12): Promise<AnimeSummary[]> {
  return catalogueNewReleases(limit);
}

async function rawGetHomeData(): Promise<HomeData> {
    const [recent, topRaw] = await Promise.all([
    recentAdditions(12),
    catalogueTopRated(60),
  ]);
  const top = await filterAvailable(topRaw);
  // Hero aléatoire : on ne force plus trois titres fixes. Le pool (mieux notés)
  // est renvoyé tel quel ; la sélection aléatoire se fait côté page à chaque
  // visite, pour varier l'accueil sans recharger Mongo/TMDB.
  return { featured: top.slice(0, 3), recent: await filterAvailable(recent), trending: top.slice(0, 12), heroPool: top };
}

type EpisodeDetailDoc = {
  id?: string;
  seasons?: Array<{
    number?: number;
    index?: number;
    name?: string;
    titre?: string;
    episodes?: Array<{
      number?: number;
      titre?: string;
      title?: string;
      still?: string | null;
      airDate?: string | null;
    }>;
  }> | null;
  miawSeasons?: Record<string, {
    checked?: number;
    season?: {
      slug?: string;
      name?: string;
      episodes?: Array<{
        number?: number;
        titre?: string;
        title?: string;
        still?: string | null;
        airDate?: string | null;
      }>;
    };
  }> | null;
};

type FlatEpisode = {
  season: number;
  number: number;
  titre: string;
  still: string | null;
  airDate: string | null;
};

/** Tous les épisodes connus d'une fiche (saisons Franime/TMDB + copies Miaw). */
function flattenDetailEpisodes(detail: EpisodeDetailDoc): FlatEpisode[] {
  const byKey = new Map<string, FlatEpisode>();
  const add = (season: number, number: number, titre: string, still: string | null, airDate: string | null) => {
    if (!Number.isFinite(season) || season <= 0 || !Number.isFinite(number) || number <= 0) return;
    const key = `${season}:${number}`;
    const current = byKey.get(key);
    if (!current) {
      byKey.set(key, { season, number, titre, still, airDate });
      return;
    }
    byKey.set(key, {
      season,
      number,
      titre: current.titre || titre,
      still: current.still ?? still,
      airDate: current.airDate ?? airDate,
    });
  };
  for (const season of detail.seasons ?? []) {
    const rawNumber = Number(season.number);
    const seasonNumber = Number.isFinite(rawNumber) && rawNumber > 0
      ? rawNumber
      : Number(season.index) + 1;
    if (!Number.isFinite(seasonNumber) || seasonNumber <= 0) continue;
    for (const episode of season.episodes ?? []) {
      const number = Number(episode.number);
      add(
        seasonNumber,
        number,
        String(episode.titre ?? episode.title ?? "").trim(),
        episode.still ?? null,
        episode.airDate ?? null,
      );
    }
  }
  for (const [key, copy] of Object.entries(detail.miawSeasons ?? {})) {
    const season = copy?.season;
    if (!season) continue;
    const fromSlug = /saison-(\d+(?:\.\d+)?)/i.exec(season.slug ?? "")?.[1];
    const seasonNumber = Number(fromSlug ?? key);
    if (!Number.isFinite(seasonNumber) || seasonNumber <= 0) continue;
    for (const episode of season.episodes ?? []) {
      const number = Number(episode.number);
      add(
        seasonNumber,
        number,
        String(episode.titre ?? episode.title ?? "").trim(),
        episode.still ?? null,
        episode.airDate ?? null,
      );
    }
  }
  return [...byKey.values()];
}

/** Derniers épisodes publiés, croisés avec les fiches du plan et les sources. */
export async function getRecentEpisodes(limit = 12, animeIds?: string[]): Promise<RecentEpisode[]> {
  const count=Math.max(0,Math.min(30,Math.floor(limit)));
  if(!count) return [];
  const docs=await (await catalogueCollection()).find({...(animeIds?.length?{id:{$in:animeIds}}:{}),"seasons.0":{$exists:true}}).sort({updatedAt:-1}).limit(150).toArray();
  const now=Date.now(),result:RecentEpisode[]=[];
  for(const doc of docs){
    const summary=summaryFromDocument(doc);
    if(summary.type.toLowerCase()==="film") continue;
    const episodes=flattenDetailEpisodes({seasons:doc.seasons??[]});
    const ep=episodes.filter(e=>e.airDate&&Date.parse(e.airDate)<=now).sort((a,b)=>Date.parse(b.airDate)-Date.parse(a.airDate))[0];
    if(!ep) continue;
    result.push({id:doc.id,titre:summary.titre,kind:summary.type.toLowerCase()==="anime"?"anime":"serie",affiche:summary.affiche,banniere:summary.banniere,imageEpisode:ep.still??null,season:"Saison "+ep.season,number:ep.number,titreEpisode:ep.titre,availableLanguages:[],updatedAt:Date.parse(ep.airDate)});
  }
  return result.sort((a,b)=>(b.updatedAt??0)-(a.updatedAt??0)).slice(0,count);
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
  const found = exact ?? page.items[0] ?? null;
  if (!found) return null;
  const [visible] = await filterAvailable([found]);
  return visible ?? null;
}

/**
 * Recherche dans le catalogue réellement affiché sur CornFlix (mêmes fiches
 * que `/catalogue` et la recherche publique), avec le classement de la
 * recherche rapide. Utilisée par l'administration.
 */
export async function searchSummaries(query: string, limit = 100): Promise<AnimeSummary[]> {
  const q = text(query);
  if (!q) return [];
  const items = await siteCatalogueItems(q);
  const matcher = titleMatcher(q);
  const wantedId = q.toLowerCase();
  return items
    .map((item, index) => {
      const rank = item.id.toLowerCase() === wantedId ? 1000 : matcher(item) || (item.id.toLowerCase().includes(wantedId) ? 30 : 0);
      return { item, index, rank };
    })
    .filter((entry) => entry.rank > 0)
    .sort((a, b) => b.rank - a.rank || a.index - b.index)
    .slice(0, limit)
    .map((entry) => entry.item);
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
  // Le filtrage de disponibilité est appliqué APRÈS le cache mémoire : une
  // fiche qui devient « vide » disparaît dès la requête suivante, sans attendre
  // l'expiration des 10 minutes du catalogue.
  const request = readBrowserData(query)
    .then(applyBrowserOverrides)
    .then(filterBrowserData)
    .finally(() => pendingCatalogues.delete(key));
  pendingCatalogues.set(key, request);
  return request;
}

/** Superpose les corrections admin (affiche, bannière, synopsis, genres…) au cache du catalogue. */
async function applyBrowserOverrides(data: BrowserData): Promise<BrowserData> {
  try {
    const docs = await (await catalogueCollection())
      .find({ adminOverride: { $exists: true, $ne: null } }, { projection: { id: 1, adminOverride: 1 } })
      .toArray();
    if (!docs.length) return data;
    const overrides = new Map<string, Record<string, unknown>>();
    for (const doc of docs) {
      const o = (doc as { id?: unknown; adminOverride?: Record<string, unknown> | null }).adminOverride;
      if (typeof doc.id === "string" && o) overrides.set(doc.id, o);
    }
    const items = data.items.map((item) => {
      const o = overrides.get(item.id);
      if (!o) return item;
      return {
        ...item,
        titre: typeof o.titre === "string" && o.titre ? o.titre : item.titre,
        affiche: typeof o.affiche === "string" && o.affiche ? o.affiche : item.affiche,
        banniere: typeof o.banniere === "string" && o.banniere ? o.banniere : item.banniere,
        logo: typeof o.logo === "string" && o.logo ? o.logo : item.logo,
        synopsis: typeof o.synopsis === "string" ? o.synopsis : item.synopsis,
        genres: Array.isArray(o.genres) ? o.genres.filter((g): g is string => typeof g === "string") : item.genres,
        autresNoms: Array.isArray(o.autresNoms) ? o.autresNoms.filter((n): n is string => typeof n === "string") : item.autresNoms,
        date: typeof o.date === "string" && o.date ? o.date : item.date,
      };
    });
    return { ...data, items };
  } catch {
    return data;
  }
}

async function filterBrowserData(data: BrowserData): Promise<BrowserData> {
  if (data.items.length === 0) return data;
  const ids = data.items.map((item) => item.id);
  const [hidden, exclusions, hd] = await Promise.all([
    hiddenIds(ids),
    loadCatalogueExclusions(),
    hdIds(ids),
  ]);
  const removed = new Set(exclusions.ids);
  const items = data.items
    .filter((item) => !hidden.has(item.id) && !removed.has(item.id))
    .map((item) => ({ ...item, hd: hd.has(item.id) }));
  if (hidden.size === 0 && removed.size === 0) return { ...data, items };
  const counts = new Map<string, number>();
  for (const item of items) {
    for (const genre of item.genres) counts.set(genre, (counts.get(genre) ?? 0) + 1);
  }
  const genres = [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 24);
  return { items, genres };
}

const BROWSER_TTL = 10 * 60_000;
const BROWSER_SNAPSHOT_FILE = [process.cwd(), ".cache", "catalogue-browser.json"];

type BrowserCacheHost = {
  __catalogueBrowserData?: Map<string, { at: number; data: BrowserData }>;
  __catalogueBrowserRefresh?: Promise<unknown>;
};

function browserCacheOf(cacheHost: BrowserCacheHost): Map<string, { at: number; data: BrowserData }> {
  const browserCache = cacheHost.__catalogueBrowserData instanceof Map
    ? cacheHost.__catalogueBrowserData
    : new Map<string, { at: number; data: BrowserData }>();
  cacheHost.__catalogueBrowserData = browserCache;
  return browserCache;
}

async function readBrowserSnapshot(cacheKey: string): Promise<{ at: number; data: BrowserData } | null> {
  try {
    // Lecture synchrone : en développement, un gros fichier lu par une promesse
    // est recopié dans les traces React et alourdit la réponse.
    const { readFileSync } = await import("node:fs");
    const path = await import("node:path");
    const raw = readFileSync(path.join(...BROWSER_SNAPSHOT_FILE), "utf8");
    const parsed = JSON.parse(raw) as { key?: unknown; at?: unknown; data?: BrowserData };
    if (parsed.key === cacheKey && typeof parsed.at === "number" && parsed.data && Array.isArray(parsed.data.items)) {
      return { at: parsed.at, data: parsed.data };
    }
  } catch {
    /* Premier démarrage : le fichier n'existe pas encore. */
  }
  return null;
}

async function writeBrowserSnapshot(cacheKey: string, data: BrowserData): Promise<void> {
  try {
    const { promises: fs } = await import("node:fs");
    const path = await import("node:path");
    const file = path.join(...BROWSER_SNAPSHOT_FILE);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(temp, JSON.stringify({ key: cacheKey, at: Date.now(), data }));
    await fs.rename(temp, file);
  } catch {
    /* Écriture disque facultative : le cache mémoire reste disponible. */
  }
}

/** Sert le catalogue du navigateur depuis la mémoire ou le disque, et le
 *  reconstruit en arrière-plan quand il est périmé. */
async function readBrowserData(query: string): Promise<BrowserData> {
  const cacheHost = globalThis as typeof globalThis & BrowserCacheHost;
  const browserCache = browserCacheOf(cacheHost);
  const cacheKey = "v3:" + query.trim().toLocaleLowerCase("fr-FR");
  const refresh = () => {
    if (cacheHost.__catalogueBrowserRefresh) return;
    cacheHost.__catalogueBrowserRefresh = buildBrowserData(query)
      .then((data) => { if (cacheKey === "v3:") return writeBrowserSnapshot(cacheKey, data); })
      .catch(() => undefined)
      .finally(() => { cacheHost.__catalogueBrowserRefresh = undefined; });
  };
  const cached = browserCache.get(cacheKey);
  if (cached) {
    if (Date.now() - cached.at >= BROWSER_TTL) refresh();
    return cached.data;
  }
  const snapshot = await readBrowserSnapshot(cacheKey);
  if (snapshot) {
    browserCache.set(cacheKey, snapshot);
    if (Date.now() - snapshot.at >= BROWSER_TTL) refresh();
    return snapshot.data;
  }
  const data = await buildBrowserData(query);
  if (cacheKey === "v3:") void writeBrowserSnapshot(cacheKey, data);
  return data;
}

async function buildBrowserData(query: string): Promise<BrowserData> {
  const cacheHost = globalThis as typeof globalThis & BrowserCacheHost;
  const browserCache = browserCacheOf(cacheHost);
  const cacheKey = "v3:" + query.trim().toLocaleLowerCase("fr-FR");

  const { siteCatalogueEntries, entryToSummary } = await import("./catalogue-plan");
  const planPromise = siteCatalogueEntries();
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
  const plan = await planPromise;
  const items = plan.map(entry => ({
    ...entryToSummary(entry),
    autresNoms: [...new Set([...(entry.aliases ?? []), ...(entry.slug ? [entry.slug] : [])])],
  }));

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
      item.genres = [...new Set([...item.genres, ...list])];
      if (!isFilm(item.type) && item.type !== "anime") item.type = hasAnimationGenre(list) ? "anime" : "serie";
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

/** Première page du catalogue réellement affiché sur CornFlix (administration, collage). */
export async function getAllAnimesSnapshot(): Promise<AnimeSummary[]> {
  const items = await siteCatalogueItems();
  return items.slice(0, 200);
}

/** Compatibilité : l'ancien code appelait clearAnimeCaches() après une écriture admin. */
export function clearAnimeCaches(options: { files?: boolean } = {}): void {
  const cacheHost = globalThis as typeof globalThis & {
    __catalogueBrowserData?: Map<string, unknown>;
    __cornCatalogueEntries?: unknown;
    __cornCatalogueEntriesPending?: unknown;
    __catalogueBrowserRefresh?: unknown;
    __cornflixTitleIndexVideo?: unknown;
    __cornflixTitleIndexManga?: unknown;
    __cornflixTitleIndexVersion?: number;
    cornClearWatchCaches?: () => void;
  };
  if (cacheHost.__catalogueBrowserData instanceof Map) cacheHost.__catalogueBrowserData.clear();
  // Les suggestions de demandes d’ajout ne doivent pas garder une fiche retirée.
  delete cacheHost.__cornflixTitleIndexVideo;
  delete cacheHost.__cornflixTitleIndexManga;
  cacheHost.__cornflixTitleIndexVersion = (cacheHost.__cornflixTitleIndexVersion ?? 0) + 1;
  delete cacheHost.__cornCatalogueEntries;
  delete cacheHost.__cornCatalogueEntriesPending;
  delete cacheHost.__catalogueBrowserRefresh;
  clearCatalogueQueryCache();
  if (options.files === false) return;
  void (async () => {
    try {
      const { promises: fs } = await import("node:fs");
      const path = await import("node:path");
      await Promise.all([
        fs.rm(path.join(...BROWSER_SNAPSHOT_FILE), { force: true }),
        fs.rm(path.join(process.cwd(), ".cache", "catalogue-entries.json"), { force: true }),
      ]);
    } catch {
      /* Rien à supprimer. */
    }
  })();
  cacheHost.cornClearWatchCaches?.();
}

export type { AnimeSource };
