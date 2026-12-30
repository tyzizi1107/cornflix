import { unstable_cache } from "next/cache";
import { maskedAddedClock } from "./added-time";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "./mongodb";
import { siteCatalogueEntries, type CatalogueEntry } from "./catalogue-plan";
import { imageUrl, tmdbTry } from "./tmdb";
import { logSyncTitles, syncEvent, syncStep } from "./sync-progress";
import { fetchText } from "./http";
import { MANGA_SCAN_ORIGIN, mangaCoverDisplayUrl, mangaFirstChapterImage } from "./manga-pages";
import { loadMangaCovers } from "./manga-covers";
import { getMangaScanMeta } from "./mangas";
import { parseAnimeSamaPlanning, type PlanningCalendarItem } from "./manga-calendar-source";

export const CALENDAR_DAYS = [
  "Lundi",
  "Mardi",
  "Mercredi",
  "Jeudi",
  "Vendredi",
  "Samedi",
  "Dimanche",
] as const;

export type CalendarEntry = {
  id: string;
  /** Identifiant TMDB de la fiche, quand il est connu (pour le lien vers la fiche). */
  tmdbId?: string | null;
  titre: string;
  affiche: string | null;
  /** Type de contenu (animé, film, série) — optionnel, pour le rendu. */
  mediaType?: "anime" | "film" | "serie" | "scan" | "webcomic";
  /** Événement représenté : sortie, nouvel épisode ou ajout au catalogue. */
  eventType?: "release" | "episode" | "added" | "chapter";
  mangaSlug?: string;
  mangaVariant?: string;
  mangaLang?: string;
  reporte?: boolean;
  planningSource?: "anime-sama" | "tmdb";
  planningSlug?: string;
  releaseLang?: string;
  catalogueId?: string;
  genres: string[];
  synopsis: string;
  season: string | null;
  episode: string | null;
  episodeTitle: string | null;
  episodeStill: string | null;
  time: string | null;
  startMinutes: number;
  /** Résultat récent de la vérification : true = disponible, false = indisponible, undefined = inconnu. */
  disponible?: boolean;
};

export type CalendarDay = {
  day: string;
  vo: CalendarEntry[];
  vf: CalendarEntry[];
};

export type WeekDay = {
  index: number;
  day: string;
  short: string;
  date: number;
  month: string;
  isToday: boolean;
};

export type CalendarSyncResult = {
  week: string;
  total: number;
  films: number;
  series: number;
  animes: number;
  scans: number;
  webcomics: number;
  added: number;
  errors: string[];
};

const MONTH_NAMES = [
  "janv.",
  "févr.",
  "mars",
  "avr.",
  "mai",
  "juin",
  "juil.",
  "août",
  "sept.",
  "oct.",
  "nov.",
  "déc.",
];

const DAY_SHORTS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];

const CALENDAR_VERSION = 3;
/** Version minimale lisible : une copie plus ancienne garde ses champs valides. */
const MIN_CALENDAR_VERSION = 2;
const SNAPSHOT_ID = "weekly-calendar";
const CACHE_TTL = 60_000;

type CalendarSnapshot = {
  _id?: string;
  week: string;
  at: number;
  days: CalendarDay[];
  version?: number;
};

type CalendarMemory = { at: number; week: string; days: CalendarDay[] };

function calendarMemory(): { __cornCalendar?: CalendarMemory } {
  return globalThis as typeof globalThis & { __cornCalendar?: CalendarMemory };
}

function cachedWeek(): CalendarMemory | undefined {
  return calendarMemory().__cornCalendar;
}

function rememberWeek(week: string, days: CalendarDay[]) {
  calendarMemory().__cornCalendar = {
    at: Date.now(),
    week,
    days,
  };
}

function emptyDays(): CalendarDay[] {
  return CALENDAR_DAYS.map((day) => ({ day, vo: [], vf: [] }));
}

function weekdayIndex(dateKey: string): number | null {
  const date = new Date(`${dateKey}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  return (date.getUTCDay() + 6) % 7;
}

function dateOffset(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return dateKey;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function parisDateAndTime(timestamp: number): { date: string; time: string } | null {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  if (!values.year || !values.month || !values.day || !values.hour || !values.minute) return null;
  return { date: `${values.year}-${values.month}-${values.day}`, time: `${values.hour}:${values.minute}` };
}

function parisToday(): string {
  return parisDateAndTime(Date.now())?.date ?? new Date().toISOString().slice(0, 10);
}

function weekStart(dateKey: string): string {
  const index = weekdayIndex(dateKey) ?? 0;
  return dateOffset(dateKey, -index);
}

function parseTimeToMinutes(timeStr: string | null): number {
  if (!timeStr) return Number.MAX_SAFE_INTEGER;
  const match = /(\d{1,2})[:Hh](\d{2})/.exec(timeStr);
  if (!match) return Number.MAX_SAFE_INTEGER;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Informations de la semaine courante (du lundi au dimanche).
 */
export function getWeekInfo(): { todayIndex: number; week: WeekDay[] } {
  const now = new Date(new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }) + "T12:00:00");
  const jsDay = now.getDay();
  const todayIndex = jsDay === 0 ? 6 : jsDay - 1;

  const monday = new Date(now);
  monday.setDate(now.getDate() - todayIndex);
  monday.setHours(0, 0, 0, 0);

  const week: WeekDay[] = CALENDAR_DAYS.map((day, index) => {
    const current = new Date(monday);
    current.setDate(monday.getDate() + index);

    return {
      index,
      day,
      short: DAY_SHORTS[index],
      date: current.getDate(),
      month: MONTH_NAMES[current.getMonth()],
      isToday: index === todayIndex,
    };
  });

  return { todayIndex, week };
}

/** Les couvertures des chapitres sont lues en un seul lot depuis le cache Mongo.
 * En synchronisation admin uniquement, complète les métadonnées manquantes.
 */
async function applyCalendarMangaCovers(days: CalendarDay[], resolveMissing = false): Promise<CalendarDay[]> {
  const chapters = days.flatMap(day => [...day.vo, ...day.vf]).filter(entry => entry.mangaSlug);
  if (!chapters.length) return days;
  const covers = await loadMangaCovers(chapters.map(entry => entry.mangaSlug!), true);
  const coverFor = (entry: CalendarEntry) => covers[`${entry.mangaSlug}/${entry.mangaVariant}/${entry.mangaLang}`] ?? covers[entry.mangaSlug!];
  if (resolveMissing) {
    const targets = [...new Map(chapters.filter(entry => !coverFor(entry) && entry.mangaVariant && entry.mangaLang)
      .map(entry => [`${entry.mangaSlug}/${entry.mangaVariant}/${entry.mangaLang}`, entry])).entries()];
    let cursor = 0;
    const deadline = Date.now() + 85_000;
    await Promise.all(Array.from({ length: Math.min(3, targets.length) }, async () => {
      while (cursor < targets.length && Date.now() < deadline) {
        const [key, entry] = targets[cursor++];
        const meta = await getMangaScanMeta(entry.mangaSlug!, entry.mangaVariant!, entry.mangaLang!).catch(() => null);
        const cover = mangaFirstChapterImage(meta);
        if (cover) covers[key] = cover;
      }
    }));
  }
  const decorate = (entry: CalendarEntry): CalendarEntry => {
    if (!entry.mangaSlug) return entry;
    // Ne jamais réutiliser une affiche publicitaire ou TMDB pour un chapitre.
    const previousCover = entry.affiche?.startsWith(`${MANGA_SCAN_ORIGIN}/s2/scans/`) ? entry.affiche : null;
    return { ...entry, affiche: mangaCoverDisplayUrl(coverFor(entry) ?? previousCover), time: null, startMinutes: Number.MAX_SAFE_INTEGER };
  };
  return days.map(day => ({ ...day, vo: day.vo.map(decorate), vf: day.vf.map(decorate) }));
}

/**
 * Récupère le planning consolidé de la semaine.
 *
 * Le planning est construit uniquement lors d'une synchronisation
 * administrative explicite (`refreshCalendar`), puis lu depuis MongoDB.
 * Aucune requête externe n'est déclenchée au chargement d'une page.
 */
async function getCalendarRaw(): Promise<CalendarDay[]> {
  const currentWeek = weekStart(parisToday());
  const cached = cachedWeek();
  if (cached && cached.week === currentWeek && Date.now() - cached.at < CACHE_TTL) {
    return cached.days;
  }
  try {
    const db = await getDb();
    const snapshot = await scopedCollection<CalendarSnapshot>(db, COLLECTIONS.accueil, KINDS.veille)
      .findOne({ _id: SNAPSHOT_ID });
    if (
      !snapshot ||
      snapshot.week !== currentWeek ||
      typeof snapshot.version !== "number" ||
      snapshot.version < MIN_CALENDAR_VERSION ||
      !Array.isArray(snapshot.days) ||
      snapshot.days.length !== CALENDAR_DAYS.length
    ) {
      return emptyDays();
    }
    const days = await applyCalendarMangaCovers(snapshot.days);
    rememberWeek(currentWeek, days);
    return days;
  } catch {
    return emptyDays();
  }
}

/** Planning gardé en cache serveur (60 s) : les requêtes répétées ne relisent
 *  ni MongoDB ni les couvertures de chapitres. */
const cachedCalendar = unstable_cache(getCalendarRaw, ["weekly-calendar-v1"], {
  revalidate: 60,
  tags: ["calendar"],
});

export function getCalendar(): Promise<CalendarDay[]> {
  return cachedCalendar();
}

type PlanEntry = CatalogueEntry;

type SitemapDoc = {
  _id: string;
  kind: "movie" | "series";
  slug: string;
  updated: string | null;
};

type KnownTitle = {
  id: string;
  mediaType: "tv" | "movie";
  tmdbId: number;
  slug: string;
  title: string;
  posterUrl: string | null;
};

type CatalogueIndex = {
  /** Aucune source catalogue exploitable : on laisse passer les sorties TMDB. */
  allowAll: boolean;
  knownById: Map<string, KnownTitle>;
  knownBySlug: Map<string, KnownTitle>;
  sitemapSlugs: Set<string>;
  allowedIds: Set<string>;
};

async function loadPlanEntries(): Promise<PlanEntry[]> {
  return siteCatalogueEntries();
}

function normalizeLatin(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/œ/g, "oe")
    .replace(/Œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/Æ/g, "ae");
}

/** Le slug du catalogue est dérivé d'un titre latin : les autres écritures risquent des faux positifs. */
function isLatinTitle(value: string): boolean {
  return ![...normalizeLatin(value)].some((char) => /\p{L}/u.test(char) && !/[A-Za-z]/.test(char));
}

function slugifyTitle(value: string): string {
  return normalizeLatin(value)
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/&/g, " et ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function buildCatalogueIndex(
  planEntries: PlanEntry[],
  sitemapDocs: SitemapDoc[],
  homeTitles: KnownTitle[],
): CatalogueIndex {
  const knownById = new Map<string, KnownTitle>();
  const knownBySlug = new Map<string, KnownTitle>();
  const sitemapSlugs = new Set<string>();
  const allowedIds = new Set<string>();

  for (const doc of sitemapDocs) sitemapSlugs.add(`${doc.kind}:${doc.slug}`);
  const remember = (entry: KnownTitle) => {
    if (!entry.id || !entry.title) return;
    knownById.set(entry.id, entry);
    allowedIds.add(entry.id);
    if (entry.slug) {
      knownBySlug.set(`${entry.mediaType === "movie" ? "movie" : "series"}:${entry.slug}`, entry);
    }
  };

  for (const entry of planEntries) {
    if (!entry?.id || !entry.title || !entry.slug) continue;
    remember({
      id: entry.id,
      mediaType: entry.mediaType === "movie" ? "movie" : "tv",
      tmdbId: entry.tmdbId,
      slug: entry.slug,
      title: entry.title,
      posterUrl: entry.poster ?? (entry.posterPath ? imageUrl(entry.posterPath) : null),
    });
  }
  for (const entry of homeTitles) remember(entry);
  return {
    allowAll: true,
    knownById,
    knownBySlug,
    sitemapSlugs,
    allowedIds,
  };
}

function matchesCatalogue(
  catalogue: CatalogueIndex,
  kind: "movie" | "series",
  id: string,
  titles: Array<string | null | undefined>,
  year: string | null | undefined,
): boolean {
  if (catalogue.allowAll) return true;
  if (catalogue.knownById.has(id)) return true;
  const suffix = year && /^\d{4}$/.test(year) ? `-${year}` : "";
  for (const value of titles) {
    if (typeof value !== "string" || !value.trim() || !isLatinTitle(value)) continue;
    const slug = slugifyTitle(value);
    if (slug.length < 2) continue;
    const candidates = suffix ? [slug, `${slug}${suffix}`] : [slug];
    for (const candidate of candidates) {
      if (catalogue.sitemapSlugs.has(`${kind}:${candidate}`)) return true;
      if (catalogue.knownBySlug.has(`${kind}:${candidate}`)) return true;
    }
  }
  return false;
}

type TmdbMovie = {
  id?: number;
  title?: string;
  original_title?: string;
  poster_path?: string | null;
  release_date?: string;
  overview?: string;
};

type TmdbShow = {
  id?: number;
  name?: string;
  original_name?: string;
  poster_path?: string | null;
  genre_ids?: number[];
  first_air_date?: string;
};

type TmdbEpisode = {
  air_date?: string | null;
  season_number?: number;
  episode_number?: number;
  name?: string;
  still_path?: string | null;
};

type TmdbShowDetail = {
  id?: number;
  name?: string;
  overview?: string;
  poster_path?: string | null;
  genres?: Array<{ id?: number; name?: string }>;
  origin_country?: string[];
  last_episode_to_air?: TmdbEpisode | null;
  next_episode_to_air?: TmdbEpisode | null;
};

type TmdbList<T> = { results?: T[]; total_pages?: number };

async function fetchMoviesForWeek(
  startDate: string,
  endDate: string,
  catalogue: CatalogueIndex,
): Promise<Array<{ entry: CalendarEntry; dayIndex: number }>> {
  const out: Array<{ entry: CalendarEntry; dayIndex: number }> = [];
  try {
    const first = await tmdbTry<TmdbList<TmdbMovie>>("/discover/movie", {
      language: "fr-FR",
      include_adult: false,
      "primary_release_date.gte": startDate,
      "primary_release_date.lte": endDate,
      sort_by: "popularity.desc",
      page: 1,
    });
    if (!first) throw new Error("TMDB films indisponible");
    if (!first.results?.length) return out;
    const pageCount = Math.min(10, Math.max(1, Number(first.total_pages) || 1));
    const pages: TmdbMovie[][] = [first.results];
    if (pageCount > 1) {
      const rest = await Promise.all(
        Array.from({ length: pageCount - 1 }, (_, index) =>
          tmdbTry<TmdbList<TmdbMovie>>("/discover/movie", {
            language: "fr-FR",
            include_adult: false,
            "primary_release_date.gte": startDate,
            "primary_release_date.lte": endDate,
            sort_by: "popularity.desc",
            page: index + 2,
          }).then((data) => data?.results ?? []),
        ),
      );
      pages.push(...rest);
    }
    const seen = new Set<number>();
    for (const movie of pages.flat()) {
      if (!movie?.id || !movie.title || !movie.release_date || seen.has(movie.id)) continue;
      const releaseDate = movie.release_date.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(releaseDate)) continue;
      if (releaseDate < startDate || releaseDate > endDate) continue;
      const dayIndex = weekdayIndex(releaseDate);
      const id = `movie-${movie.id}`;
      if (
        dayIndex === null ||
        !matchesCatalogue(catalogue, "movie", id, [movie.title, movie.original_title], releaseDate.slice(0, 4))
      ) {
        continue;
      }
      seen.add(movie.id);
      catalogue.allowedIds.add(id);
      out.push({
        dayIndex,
        entry: {
          id: `movie-${movie.id}`,
          tmdbId: `movie-${movie.id}`,
          titre: movie.title,
          affiche: imageUrl(movie.poster_path),
          mediaType: "film",
          planningSource: "tmdb",
          catalogueId: catalogue.knownById.has(id) ? id : undefined,
          eventType: "release",
          genres: ["Film"],
          synopsis: movie.overview ?? "",
          season: null,
          episode: null,
          episodeTitle: null,
          episodeStill: null,
          time: null,
          startMinutes: Number.MAX_SAFE_INTEGER,
        },
      });
    }
  } catch (error) {
    throw error;
  }
  return out;
}

async function fetchSeriesForWeek(
  startDate: string,
  endDate: string,
  catalogue: CatalogueIndex,
): Promise<Array<{ entry: CalendarEntry; dayIndex: number }>> {
  const out: Array<{ entry: CalendarEntry; dayIndex: number }> = [];
  try {
    const results = await Promise.all(
      Array.from({ length: 4 }, (_, index) =>
        tmdbTry<TmdbList<TmdbShow>>("/discover/tv", {
          language: "fr-FR",
          include_adult: false,
          "air_date.gte": startDate,
          "air_date.lte": endDate,
          sort_by: "popularity.desc",
          page: index + 1,
        }),
      ),
    );
    if (!results.some(Boolean)) throw new Error("TMDB séries indisponible");
    const pages = results.map(data => data?.results ?? []);
    const candidates = new Map<number, TmdbShow>();
    for (const show of pages.flat()) {
      if (!show?.id || !show.name) continue;
      const id = `tv-${show.id}`;
      if (
        !matchesCatalogue(
          catalogue,
          "series",
          id,
          [show.name, show.original_name],
          show.first_air_date?.slice(0, 4),
        )
      ) {
        continue;
      }
      candidates.set(show.id, show);
    }
    const list = [...candidates.values()].slice(0, 60);
    const seenEpisodes = new Set<string>();
    for (let offset = 0; offset < list.length; offset += 8) {
      const batch = list.slice(offset, offset + 8);
      const details = await Promise.all(
        batch.map((show) =>
          tmdbTry<TmdbShowDetail>(`/tv/${show.id}`, { language: "fr-FR" }),
        ),
      );
      for (const detail of details) {
        if (!detail?.id || !detail.name) continue;
        const id = `tv-${detail.id}`;
        catalogue.allowedIds.add(id);
        const show = batch.find((item) => item.id === detail.id);
        const isAnime =
          (detail.genres ?? []).some((genre) => /animation|animé/i.test(genre.name ?? "")) ||
          (show?.genre_ids ?? []).includes(16);
        for (const episode of [detail.last_episode_to_air, detail.next_episode_to_air]) {
          const airDate = typeof episode?.air_date === "string" ? episode.air_date.slice(0, 10) : "";
          const dayIndex = weekdayIndex(airDate);
          if (dayIndex === null || airDate < startDate || airDate > endDate) continue;
          const season = episode?.season_number ? `Saison ${episode.season_number}` : null;
          const episodeNumber = episode?.episode_number ? String(episode.episode_number) : null;
          const identity = `tv-${detail.id}:${season ?? ""}:${episodeNumber ?? ""}:${airDate}`;
          if (seenEpisodes.has(identity)) continue;
          seenEpisodes.add(identity);
          out.push({
            dayIndex,
            entry: {
              id: `tv-${detail.id}`,
              tmdbId: `tv-${detail.id}`,
              titre: detail.name,
              affiche: imageUrl(detail.poster_path ?? show?.poster_path),
              mediaType: isAnime ? "anime" : "serie",
              planningSource: "tmdb",
              catalogueId: catalogue.knownById.has(id) ? id : undefined,
              eventType: "episode",
              genres: [isAnime ? "Anime" : "Série"],
              synopsis: detail.overview ?? "",
              season,
              episode: episodeNumber,
              episodeTitle: episode?.name || null,
              episodeStill: imageUrl(episode?.still_path),
              time: null,
              startMinutes: Number.MAX_SAFE_INTEGER,
            },
          });
        }
      }
    }
  } catch (error) {
    throw error;
  }
  return out;
}

async function fetchCatalogueAdditionEntries(
  startDate: string,
  endDate: string,
  sitemapDocs: SitemapDoc[],
  catalogue: CatalogueIndex,
): Promise<Array<{ entry: CalendarEntry; dayIndex: number }>> {
  const out: Array<{ entry: CalendarEntry; dayIndex: number }> = [];
  for (const doc of sitemapDocs) {
    if (!doc.updated || !doc.slug) continue;
    const stamp = Date.parse(doc.updated);
    if (!Number.isFinite(stamp)) continue;
    const sourceDate = parisDateAndTime(stamp);
    if (!sourceDate || sourceDate.date < startDate || sourceDate.date > endDate) continue;
    const dayIndex = weekdayIndex(sourceDate.date);
    if (dayIndex === null) continue;
    const key = `${doc.kind}:${doc.slug}`;
    const title = catalogue.knownBySlug.get(key);
    if (!title) continue;
    catalogue.allowedIds.add(title.id);
    const isMovie = title.mediaType === "movie";
    const time = maskedAddedClock(key, sourceDate.time, sourceDate.date);
    out.push({
      dayIndex,
      entry: {
        id: title.id,
        tmdbId: title.id,
        titre: title.title,
        affiche: title.posterUrl,
        mediaType: isMovie ? "film" : "serie",
        eventType: "added",
        genres: [isMovie ? "Film" : "Série"],
        synopsis: "",
        season: null,
        episode: null,
        episodeTitle: null,
        episodeStill: null,
        time,
        startMinutes: parseTimeToMinutes(time),
      },
    });
  }
  return out;
}

type AdminOverrideLite = {
  affiche?: string;
  titre?: string;
  synopsis?: string;
  genres?: string[];
};

async function loadAdminOverrides(): Promise<{
  byId: Map<string, AdminOverrideLite>;
  byTitle: Map<string, AdminOverrideLite>;
}> {
  const byId = new Map<string, AdminOverrideLite>();
  const byTitle = new Map<string, AdminOverrideLite>();
  try {
    const db = await getDb();
    const docs = await scopedCollection(db, COLLECTIONS.catalogue, KINDS.anime)
      .find(
        { adminOverride: { $exists: true, $ne: null } },
        { projection: { id: 1, adminOverride: 1 } },
      )
      .toArray();
    for (const doc of docs) {
      const override = (doc as { adminOverride?: Record<string, unknown> }).adminOverride;
      if (!override) continue;
      const value: AdminOverrideLite = {
        affiche: typeof override.affiche === "string" && override.affiche ? override.affiche : undefined,
        titre: typeof override.titre === "string" && override.titre ? override.titre : undefined,
        synopsis: typeof override.synopsis === "string" ? override.synopsis : undefined,
        genres: Array.isArray(override.genres)
          ? override.genres.filter((genre): genre is string => typeof genre === "string")
          : undefined,
      };
      const id = typeof doc.id === "string" ? doc.id : "";
      if (id) byId.set(id, value);
      if (value.titre) byTitle.set(value.titre.trim().toLowerCase(), value);
    }
  } catch {
    // Les overrides admin sont un complément, jamais une condition de succès.
  }
  return { byId, byTitle };
}

function calendarEntryKey(dayIndex: number, version: "vo" | "vf", entry: CalendarEntry): string {
  return [
    dayIndex,
    version,
    entry.id,
    entry.season ?? "",
    entry.episode ?? "",
    entry.eventType ?? "",
  ].join(":");
}

function flattenCalendarDays(days: CalendarDay[]): Array<{ key: string; entry: CalendarEntry }> {
  return days.flatMap((day, dayIndex) => {
    const versioned = [
      ...day.vo.map((entry) => ({ key: calendarEntryKey(dayIndex, "vo", entry), entry })),
      ...day.vf.map((entry) => ({ key: calendarEntryKey(dayIndex, "vf", entry), entry })),
    ];
    return versioned;
  });
}

function calendarEntryDetail(entry: CalendarEntry): string {
  const kind = entry.mediaType === "scan" ? "Scan" : entry.mediaType === "webcomic" ? "Webcomic" : entry.mediaType === "film" ? "Film" : entry.mediaType === "anime" ? "Anime" : "Série";
  const event = entry.eventType === "chapter" ? "nouveau chapitre" : entry.eventType === "added"
    ? "ajout récent au catalogue"
    : entry.eventType === "episode"
      ? "nouvel épisode"
      : "sortie de la semaine";
  const episode = [entry.season ? `S${entry.season}` : null, entry.episode ? `${entry.eventType === "chapter" ? "Ch. " : "E"}${entry.episode}` : null]
    .filter(Boolean)
    .join(" ");
  return `${kind} · ${event}${episode ? ` · ${episode}` : ""}${entry.time ? ` · ${entry.time}` : ""}`;
}

/**
 * Construit et enregistre le calendrier de la semaine courante à partir de
 * catalogue local, métadonnées TMDB et planning public Anime-Sama.
 * Aucun fournisseur vidéo ni flux n'est consulté.
 */
export async function refreshCalendar(): Promise<CalendarSyncResult> {
  const errors: string[] = [];
  const today = parisToday();
  const startDate = weekStart(today);
  const endDate = dateOffset(startDate, 6);
  syncStep("calendar", "Calendrier : chargement du catalogue local");
  const [planEntries, origins] = await Promise.all([loadPlanEntries(), loadAdminOverrides()]);
  const sitemapDocs: SitemapDoc[] = planEntries.map(entry=>({ _id:entry.id,kind:entry.mediaType==="movie"?"movie":"series",slug:entry.slug,updated:entry.sourceUpdated??null }));
  const catalogue = buildCatalogueIndex(planEntries, sitemapDocs, []);
  syncStep("calendar", "Calendrier : recherche des sorties et ajouts du catalogue");
  const previous = await getDb().then(db => scopedCollection<CalendarSnapshot>(db, COLLECTIONS.accueil, KINDS.veille).findOne({ _id: SNAPSHOT_ID, week: startDate })).catch(() => null);
  const backup = (kind: "film" | "serie") => (previous?.days ?? []).flatMap((day, dayIndex) =>
    day.vo.filter(entry => entry.planningSource === "tmdb" && (kind === "film" ? entry.mediaType === "film" : entry.mediaType === "serie" || entry.mediaType === "anime")).map(entry => ({dayIndex, entry})));
  const onTmdbFailure = (kind: "film" | "serie") => {
    const message = `TMDB ${kind === "film" ? "films" : "séries"} : indisponible, dernière copie conservée si disponible.`;
    errors.push(message);
    syncEvent({source:"calendar", action:"warning", detail:message});
    return backup(kind);
  };
  const [movies, series, additions] = await Promise.all([
    fetchMoviesForWeek(startDate, endDate, catalogue).catch(() => onTmdbFailure("film")),
    fetchSeriesForWeek(startDate, endDate, catalogue).catch(() => onTmdbFailure("serie")),
    fetchCatalogueAdditionEntries(startDate, endDate, sitemapDocs, catalogue),
  ]);
  syncStep("calendar", "Calendrier : animes, scans et webcomics du planning Anime-Sama");
  let mangaReleases: PlanningCalendarItem[] = [];
  try {
    const response = await fetchText(`${MANGA_SCAN_ORIGIN}/planning/`, { timeoutMs: 15_000, redirect: "follow" });
    if (!response?.ok) throw new Error(response ? `HTTP ${response.status}` : "Source inaccessible");
    mangaReleases = parseAnimeSamaPlanning(response.text, startDate);
    if (!mangaReleases.length) throw new Error("Aucune sortie datée détectée");
  } catch (error) {
    errors.push(`Planning Anime-Sama indisponible (${error instanceof Error ? error.message : "erreur inconnue"}) : dernière copie de la semaine conservée si disponible.`);
    try {
      const db = await getDb();
      const previous = await scopedCollection<CalendarSnapshot>(db, COLLECTIONS.accueil, KINDS.veille).findOne({ _id: SNAPSHOT_ID, week: startDate });
      mangaReleases = (previous?.days ?? []).flatMap((day, dayIndex) => (["vo", "vf"] as const).flatMap(version => day[version].filter(entry => entry.eventType === "chapter" || entry.planningSource === "anime-sama").map(entry => ({ dayIndex, entry, isVf: version === "vf" }))));
    } catch { /* Pas de copie locale disponible. */ }
    syncEvent({ source: "calendar", action: "warning", detail: errors[errors.length - 1] });
  }
  syncStep("calendar", "Calendrier : calcul et tris des sorties de la semaine");

  let days = emptyDays();
  const seen = new Map<string, CalendarEntry>();
  const identities = new Set<string>();

  const pushEntry = (dayIndex: number, entry: CalendarEntry, isVf: boolean) => {
    if (!catalogue.allowAll && !catalogue.allowedIds.has(entry.id)) return;
    const lowerTitle = entry.titre.toLowerCase();
    if (/\bka[iï]\b/i.test(lowerTitle)) return;
    if (/saison\s*hs/i.test(lowerTitle)) return;
    if (/\bhs\b/i.test(lowerTitle) && /saison/i.test(lowerTitle)) return;

    const override =
      origins.byId.get(entry.id) ?? origins.byTitle.get(entry.titre.trim().toLowerCase());
    if (override) {
      if (override.affiche) entry.affiche = override.affiche;
      if (override.titre) entry.titre = override.titre;
      if (override.synopsis !== undefined) entry.synopsis = override.synopsis;
      if (override.genres && override.genres.length > 0) entry.genres = override.genres;
    }

    const key = [dayIndex, isVf, entry.id].join(":");
    const identity = [key, entry.season, entry.episode].join(":");
    if (identities.has(identity)) return;
    identities.add(identity);
    const prior = seen.get(key);
    if (prior) {
      if (entry.eventType === "added") return;
      if (!prior.episode || !entry.episode || (entry.episode === prior.episode && entry.season === prior.season)) {
        prior.episode ??= entry.episode;
        prior.season ??= entry.season;
        if (!prior.time && entry.time) {
          prior.time = entry.time;
          prior.startMinutes = entry.startMinutes;
        }
        return;
      }
    }
    seen.set(key, entry);
    const target = isVf ? days[dayIndex].vf : days[dayIndex].vo;
    target.push(entry);
  };

  for (const item of movies) pushEntry(item.dayIndex, item.entry, false);
  // Le planning Anime-Sama est prioritaire pour les animés qui y figurent (versions VF/VO).
  const plannedAnimeTitles = new Set(mangaReleases.filter(({entry}) => entry.mediaType === "anime").flatMap(({entry}) => [slugifyTitle(entry.titre), entry.planningSlug ?? ""]));
  for (const item of series) {
    if (item.entry.mediaType === "anime" && plannedAnimeTitles.has(slugifyTitle(item.entry.titre))) continue;
    pushEntry(item.dayIndex, item.entry, false);
  }
  for (const item of additions) pushEntry(item.dayIndex, item.entry, false);
  for (const { dayIndex, entry, isVf } of mangaReleases) {
    if (entry.mediaType === "anime") {
      const match = planEntries.find(item => item.anime && [item.title, ...(item.aliases ?? [])].some(title => slugifyTitle(title) === slugifyTitle(entry.titre) || slugifyTitle(title) === entry.planningSlug));
      if (match) entry.catalogueId = match.id;
    }
    // Les sorties du planning sont indépendantes du catalogue local.
    (isVf ? days[dayIndex].vf : days[dayIndex].vo).push(entry);
  }

  syncStep("calendar", "Calendrier : couverture du premier chapitre des mangas");
  days = await applyCalendarMangaCovers(days, true);

  for (const day of days) {
    for (const version of ["vo", "vf"] as const) {
      day[version].sort(
        (a, b) =>
          a.startMinutes - b.startMinutes || a.titre.localeCompare(b.titre, "fr"),
      );
    }
  }

  const entries = days.flatMap((day) => [...day.vo, ...day.vf]);
  const counts = {
    total: entries.length,
    films: entries.filter((entry) => entry.mediaType === "film").length,
    series: entries.filter((entry) => entry.mediaType === "serie").length,
    animes: entries.filter((entry) => entry.mediaType === "anime").length,
    scans: entries.filter((entry) => entry.mediaType === "scan").length,
    webcomics: entries.filter((entry) => entry.mediaType === "webcomic").length,
    added: entries.filter((entry) => entry.eventType === "added").length,
  };

  try {
    const db = await getDb();
    const collection = scopedCollection<CalendarSnapshot>(db, COLLECTIONS.accueil, KINDS.veille);
    const previous = await collection
      .findOne({ _id: SNAPSHOT_ID }, { projection: { week: 1, days: 1 } })
      .catch(() => null);
    const currentEntries = flattenCalendarDays(days);
    if (previous?.days?.length) {
      const previousEntries = flattenCalendarDays(previous.days);
      const currentKeys = new Set(currentEntries.map((item) => item.key));
      const previousKeys = new Set(previousEntries.map((item) => item.key));
      if (previous.week === startDate) {
        const added = currentEntries
          .filter((item) => !previousKeys.has(item.key))
          .map((item) => ({ title: item.entry.titre, detail: calendarEntryDetail(item.entry) }));
        const removed = previousEntries
          .filter((item) => !currentKeys.has(item.key))
          .map((item) => ({ title: item.entry.titre, detail: `Retiré du calendrier · ${calendarEntryDetail(item.entry)}` }));
        if (added.length) logSyncTitles("calendar", "add", added, { limit: 120, moreLabel: "sorties ajoutées" });
        if (removed.length) logSyncTitles("calendar", "remove", removed, { limit: 120, moreLabel: "sorties retirées" });
        if (!added.length && !removed.length) {
          syncEvent({ source: "calendar", action: "info", detail: "Calendrier de la semaine inchangé." });
        }
      } else {
        syncEvent({
          source: "calendar",
          action: "info",
          detail: `Nouvelle semaine : ${previous.week} → ${startDate}`,
        });
        logSyncTitles(
          "calendar",
          "add",
          currentEntries.map((item) => ({ title: item.entry.titre, detail: calendarEntryDetail(item.entry) })),
          { limit: 120, moreLabel: "sorties de la semaine" },
        );
      }
    } else {
      logSyncTitles(
        "calendar",
        "add",
        currentEntries.map((item) => ({ title: item.entry.titre, detail: calendarEntryDetail(item.entry) })),
        { limit: 120, moreLabel: "sorties de la semaine" },
      );
    }
    await collection.updateOne(
      { _id: SNAPSHOT_ID },
      {
        $set: {
          week: startDate,
          at: Date.now(),
          days,
          version: CALENDAR_VERSION,
        },
      },
      { upsert: true },
    );
    rememberWeek(startDate, days);
    syncEvent({
      source: "calendar",
      action: "info",
      detail: `Calendrier ${startDate} : ${counts.total} sortie${counts.total > 1 ? "s" : ""} · ${counts.films} film${counts.films > 1 ? "s" : ""} · ${counts.series} série${counts.series > 1 ? "s" : ""} · ${counts.animes} anime${counts.animes > 1 ? "s" : ""} · ${counts.scans} scans · ${counts.webcomics} webcomics`,
    });
  } catch {
    errors.push("Calendrier : enregistrement impossible.");
    syncEvent({ source: "calendar", action: "error", title: "Enregistrement impossible", detail: "Le calendrier n’a pas pu être enregistré." });
  }

  return { week: startDate, ...counts, errors };
}
