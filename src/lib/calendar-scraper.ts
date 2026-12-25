/**
 * Planning hebdomadaire : Anime-Sama et Franime donnent les jours/heures des
 * sorties d'animés, TMDB donne les dates des films et séries. Le résultat est
 * ensuite limité aux fiches que le plan Miaw rend réellement disponibles sur
 * CornFlix.
 */
import type { CalendarDay, CalendarEntry } from "./calendar";
import { maskedAddedClock } from "./added-time";
import { serverEnv } from "@/lib/server-env";
import { fetchText } from "@/lib/providers/types";

export const CALENDAR_DAYS = [
  "Lundi",
  "Mardi",
  "Mercredi",
  "Jeudi",
  "Vendredi",
  "Samedi",
  "Dimanche",
] as const;


const FRANIME_CALENDAR = "https://api.franime.fr/api/calendrier_data";
const CACHE_TTL = 15 * 60 * 1000;
const TMDB_KEY = serverEnv("TMDB_API_KEY")?.trim();

const CALENDAR_VERSION = 2;
type WeekSnapshot = { week: string; at: number; days: CalendarDay[]; version?: number };
let memoryCache: WeekSnapshot | null = null;
const MAX_AGE = 6 * 3600000;

async function weeklyStore() {
  const { getDb, COLLECTIONS } = await import("./mongodb");
  return (await getDb()).collection<WeekSnapshot & { _id: string }>(COLLECTIONS.freshness);
}

/** Chaque série, saison et épisode reste distinct, y compris les sorties en lot. */
export async function saveCalendarSnapshot(snapshot: WeekSnapshot) {
  const store = await weeklyStore();
  await store.updateOne({ _id: "weekly-calendar" }, { $set: snapshot }, { upsert: true });
}
let inFlightPromise: Promise<CalendarDay[]> | null = null;

type TmdbMatch = { id: string; poster: string | null } | null;
const tmdbCache = new Map<string, TmdbMatch>();

type FranimeItem = { entry: CalendarEntry; dayIndex: number; isVf: boolean };
type PlanTitle = { id: string; mediaType: "movie" | "tv"; slug: string; title: string; posterPath: string | null };

function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "anime";
}

function parseTimeToMinutes(timeStr: string | null): number {
  if (!timeStr) return Number.MAX_SAFE_INTEGER;
  const match = /(\d{1,2})[:Hh](\d{2})/.exec(timeStr);
  if (!match) return Number.MAX_SAFE_INTEGER;
  const h = Number(match[1]);
  const m = Number(match[2]);
  return h * 60 + m;
}

function weekdayIndex(dateKey: string): number | null {
  const date = new Date(`${dateKey}T12:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  return (date.getDay() + 6) % 7;
}

function dateOffset(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T12:00:00Z`);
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

async function fetchMiawAdditionEntries(
  startDateStr: string,
  endDateStr: string,
  catalogue: PlanTitle[],
): Promise<Array<{ entry: CalendarEntry; dayIndex: number }>> {
  try {
    const { getDb, COLLECTIONS } = await import("./mongodb");
    const db = await getDb();
    const from = `${dateOffset(startDateStr, -1)}T00:00:00.000Z`;
    const to = `${dateOffset(endDateStr, 2)}T00:00:00.000Z`;
    const docs = await db.collection<{ kind: "movie" | "series"; slug: string; updated: string | null }>(COLLECTIONS.miawCatalogue)
      .find({ kind: { $in: ["movie", "series"] }, updated: { $gte: from, $lt: to } }, { projection: { _id: 1, kind: 1, slug: 1, updated: 1 } })
      .toArray();
    const bySourceKey = new Map(catalogue.map((item) => [
      `${item.mediaType === "movie" ? "movie" : "series"}:${item.slug}`,
      item,
    ]));

    const events: Array<{ entry: CalendarEntry; dayIndex: number }> = [];
    const candidates = docs.flatMap((doc) => {
      if (!doc.updated || !doc.slug) return [];
      const sourceDate = parisDateAndTime(Date.parse(doc.updated));
      if (!sourceDate || sourceDate.date < startDateStr || sourceDate.date > endDateStr) return [];
      const dayIndex = weekdayIndex(sourceDate.date);
      return dayIndex === null ? [] : [{ doc, sourceDate, dayIndex }];
    });
    for (const { doc, sourceDate, dayIndex } of candidates) {
      const title = bySourceKey.get(doc.kind + ":" + doc.slug);
      if (!title) continue;
      const isMovie = title.mediaType === "movie";
      const poster = title.posterPath
        ? title.posterPath.startsWith("http") ? title.posterPath : `https://image.tmdb.org/t/p/w500${title.posterPath}`
        : null;
      // L'heure d'ajout de Miaw ne doit pas être recopiée telle quelle.
      const time = maskedAddedClock(`${doc.kind}:${doc.slug}`, sourceDate.time, sourceDate.date);
      events.push({
        dayIndex,
        entry: {
          id: title.id,
          tmdbId: title.id,
          titre: title.title,
          affiche: poster,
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
    return events;
  } catch (error) {
    console.error("[scraper-calendar] Erreur dates du catalogue Miaw :", error);
    return [];
  }
}

function normalizedTitle(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function dayIndexFromFrench(day: string): number | null {
  const map: Record<string, number> = {
    lundi: 0,
    mardi: 1,
    mercredi: 2,
    jeudi: 3,
    vendredi: 4,
    samedi: 5,
    dimanche: 6,
  };
  return Object.prototype.hasOwnProperty.call(map, day) ? map[day] : null;
}

async function tmdbAnime(title: string): Promise<TmdbMatch> {
  if (!TMDB_KEY) return null;
  const key = title.trim().toLowerCase();
  if (tmdbCache.has(key)) return tmdbCache.get(key) ?? null;
  try {
    const url = `https://api.themoviedb.org/3/search/tv?api_key=${TMDB_KEY}&language=fr-FR&query=${encodeURIComponent(title)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) {
      tmdbCache.set(key, null);
      return null;
    }
    const data = await res.json();
    const results = Array.isArray(data?.results) ? data.results : [];
    const wanted = normalizedTitle(title);
    // Une correspondance stricte évite d'associer une affiche/fiche au mauvais
    // anime lorsque la recherche renvoie des titres proches.
    const pick = results.find((r: any) =>
      [r?.name, r?.original_name].some((candidate) =>
        typeof candidate === "string" && normalizedTitle(candidate) === wanted,
      ),
    );
    if (!pick?.id) {
      tmdbCache.set(key, null);
      return null;
    }
    const match: TmdbMatch = {
      id: `tv-${pick.id}`,
      poster: pick.poster_path
        ? `https://image.tmdb.org/t/p/w500${pick.poster_path}`
        : null,
    };
    tmdbCache.set(key, match);
    return match;
  } catch {
    tmdbCache.set(key, null);
    return null;
  }
}

// Le planning complet dépasse la limite de 2 Mo de Next. Ne conserver que les horaires.
let mazeCache: { at: number; times: Map<string, string> } | undefined;
async function tvMazeTimes(signal: AbortSignal) {
  if (mazeCache && Date.now() - mazeCache.at < 86400000) return mazeCache.times;
  try {
    const response = await fetch("https://api.tvmaze.com/schedule/full", {
      cache: "no-store", headers: { "User-Agent": "CornFlix calendar/1.0" }, signal,
    });
    if (!response.ok) return null;
    const schedule = await response.json();
    if (!Array.isArray(schedule)) return null;
    const times = new Map<string, string>();
    for (const episode of schedule) {
      const name = episode?._embedded?.show?.name;
      if (typeof name !== "string" || !episode.airdate || !episode.airtime || !episode.airstamp) continue;
      times.set(`${normalizedTitle(name)}|${episode.season}|${episode.number}|${episode.airdate}`, episode.airstamp);
    }
    if (times.size) mazeCache = { at: Date.now(), times };
    return times;
  } catch {
    return null;
  }
}

async function fetchMoviesAndSeriesForWeek(
  startDateStr: string,
  endDateStr: string,
  catalogueMediaTypes: ReadonlyMap<string, "movie" | "tv">,
): Promise<{ movies: Array<{ entry: CalendarEntry; dayIndex: number }>; series: Array<{ entry: CalendarEntry; dayIndex: number }> }> {
  const result = {
    movies: [] as Array<{ entry: CalendarEntry; dayIndex: number }>,
    series: [] as Array<{ entry: CalendarEntry; dayIndex: number }>,
  };
  if (!TMDB_KEY) return result;
  const budget = AbortSignal.timeout(16000);
  const requestSignal = () => AbortSignal.any([budget, AbortSignal.timeout(5500)]);
  const movies = async () => {
    const movieSeen = new Set<number>();
    const pushMovie = (m: any) => {
      if (!m?.id || !m?.title || !m.release_date || movieSeen.has(m.id)) return;
      if (catalogueMediaTypes.get(`movie-${m.id}`) !== "movie") return;
      const releaseDate = String(m.release_date).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(releaseDate)) return;
      // Ne garder que les sorties de la semaine courante.
      if (releaseDate < startDateStr || releaseDate > endDateStr) return;
      const dayIndex = weekdayIndex(releaseDate);
      if (dayIndex === null) return;
      movieSeen.add(m.id);
      result.movies.push({
        dayIndex,
        entry: {
          id: `movie-${m.id}`,
          tmdbId: `movie-${m.id}`,
          titre: m.title,
          affiche: m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : null,
          mediaType: "film",
          eventType: "release",
          genres: ["Film"],
          synopsis: m.overview || "",
          season: null,
          episode: null,
          episodeTitle: null,
          episodeStill: null,
          time: null,
          startMinutes: Number.MAX_SAFE_INTEGER,
        },
      });
    };

    // Films déjà présents au catalogue et dont la sortie tombe cette semaine.
    const movieUrl = `https://api.themoviedb.org/3/discover/movie?language=fr-FR&primary_release_date.gte=${startDateStr}&primary_release_date.lte=${endDateStr}&sort_by=popularity.desc&page=1&api_key=${TMDB_KEY}`;
    const mRes = await fetch(movieUrl, { next: { revalidate: 3600 }, signal: requestSignal() });
    if (mRes.ok) {
      const mData = await mRes.json();
      const firstPage = Array.isArray(mData.results) ? mData.results : [];
      for (const m of firstPage) pushMovie(m);
      // TMDB pagine les sorties de la semaine. Lire toutes les pages permet
      // de trouver les films Miaw même s'ils ne sont pas parmi les plus vus.
      const pageCount = Math.min(20, Math.max(1, Number(mData.total_pages) || 1));
      const remainingPages = await Promise.all(
        Array.from({ length: pageCount - 1 }, (_, index) => index + 2).map(async (page) => {
          try {
            const response = await fetch(
              `https://api.themoviedb.org/3/discover/movie?language=fr-FR&primary_release_date.gte=${startDateStr}&primary_release_date.lte=${endDateStr}&sort_by=popularity.desc&page=${page}&api_key=${TMDB_KEY}`,
              { next: { revalidate: 3600 }, signal: requestSignal() },
            );
            if (!response.ok) return [];
            const data = await response.json();
            return Array.isArray(data.results) ? data.results : [];
          } catch {
            return [];
          }
        }),
      );
      for (const page of remainingPages) for (const movie of page) pushMovie(movie);
    }

    // Complète les sorties cinéma avec les films à venir dont la date tombe
    // réellement dans la semaine sélectionnée.
    for (let page = 1; page <= 3; page++) {
      try {
        const upRes = await fetch(
          `https://api.themoviedb.org/3/movie/upcoming?language=fr-FR&page=${page}&api_key=${TMDB_KEY}`,
          { next: { revalidate: 3600 }, signal: requestSignal() },
        );
        if (!upRes.ok) break;
        const upData = await upRes.json();
        const upList = Array.isArray(upData.results) ? upData.results : [];
        if (upList.length === 0) break;
        for (const m of upList) pushMovie(m);
      } catch {
        break;
      }
    }

  };
  const series = async () => {
    const seriesAiringCandidates: Array<{ entry: CalendarEntry; expectedDate: string; originalName: string }> = [];
    // La liste /tv/on_the_air ne contient pas `next_episode_to_air`.
    // On intersecte d'abord ses pages avec le catalogue, puis lit les fiches
    // TMDB des seules séries connues pour récupérer la date réelle de l'épisode.
    const showPages = await Promise.all(Array.from({ length: 10 }, async (_, index) => {
      const page = index + 1;
      try {
        const response = await fetch(
          `https://api.themoviedb.org/3/tv/on_the_air?language=fr-FR&page=${page}&api_key=${TMDB_KEY}`,
          { next: { revalidate: 3600 }, signal: requestSignal() },
        );
        if (!response.ok) return [];
        const data = await response.json();
        return Array.isArray(data.results) ? data.results : [];
      } catch {
        return [];
      }
    }));
    const showsById = new Map<number, any>();
    for (const show of showPages.flat()) {
      if (show?.id && catalogueMediaTypes.get(`tv-${show.id}`) === "tv") showsById.set(Number(show.id), show);
    }
    const candidates = [...showsById.values()];
    const timings = candidates.length ? tvMazeTimes(budget) : null;
    for (let offset = 0; offset < candidates.length && !budget.aborted; offset += 8) {
      const details = await Promise.all(candidates.slice(offset, offset + 8).map(async (show) => {
        try {
          const response = await fetch(
            `https://api.themoviedb.org/3/tv/${show.id}?language=fr-FR&api_key=${TMDB_KEY}`,
            { next: { revalidate: 3600 }, signal: requestSignal() },
          );
          return response.ok ? await response.json() : null;
        } catch {
          return null;
        }
      }));
      for (const tv of details) {
        for (const nextEpisode of [tv?.last_episode_to_air, tv?.next_episode_to_air]) {
          const airDate = typeof nextEpisode?.air_date === "string" ? nextEpisode.air_date.slice(0, 10) : "";
          const dayIndex = weekdayIndex(airDate);
          if (!tv?.name || dayIndex === null || airDate < startDateStr || airDate > endDateStr) continue;
          // Les animés gardent leur calendrier et leurs horaires issus des
          // sources spécialisées Anime-Sama/Franime.
          const isJapaneseAnimation =
            (tv.origin_country ?? []).includes("JP") && (tv.genres ?? []).some((genre: any) => genre.id === 16);
          if (isJapaneseAnimation) continue;
          const seriesEvent: { entry: CalendarEntry; dayIndex: number } = {
            dayIndex,
            entry: {
              id: `tv-${tv.id}`,
              tmdbId: `tv-${tv.id}`,
              titre: tv.name,
              affiche: tv.poster_path ? `https://image.tmdb.org/t/p/w500${tv.poster_path}` : null,
              mediaType: "serie",
              eventType: "episode",
              genres: ["Série"],
              synopsis: tv.overview || "",
              season: nextEpisode.season_number ? `Saison ${nextEpisode.season_number}` : null,
              episode: nextEpisode.episode_number ? String(nextEpisode.episode_number) : null,
              episodeTitle: typeof nextEpisode.name === "string" ? nextEpisode.name : null,
              episodeStill: nextEpisode.still_path ? `https://image.tmdb.org/t/p/w500${nextEpisode.still_path}` : null,
              time: null,
              startMinutes: Number.MAX_SAFE_INTEGER,
            },
          };
          result.series.push(seriesEvent);
          if (typeof tv.original_name === "string" && nextEpisode.season_number && nextEpisode.episode_number) {
            seriesAiringCandidates.push({ entry: seriesEvent.entry, expectedDate: airDate, originalName: tv.original_name });
          }
        }
      }
    }

    // TMDB donne le jour de l'épisode mais pas toujours son heure. Le planning
    // TVmaze complète uniquement les correspondances exactes (titre original,
    // saison, épisode et date), sans inventer d'horaire.
    if (seriesAiringCandidates.length) {
      try {
        const schedule = await timings;
        if (schedule) {
          for (const candidate of seriesAiringCandidates) {
            const season = Number(candidate.entry.season?.split(" ").at(-1));
            const episodeNumber = Number(candidate.entry.episode);
            const key = `${normalizedTitle(candidate.originalName)}|${season}|${episodeNumber}|${candidate.expectedDate}`;
            const stamp = schedule.get(key);
            if (!stamp) continue;
            const parsedAirTime = parisDateAndTime(Date.parse(stamp));
            if (!parsedAirTime) continue;
            candidate.entry.time = parsedAirTime.time;
            candidate.entry.startMinutes = parseTimeToMinutes(parsedAirTime.time);
            const parisDayIndex = weekdayIndex(parsedAirTime.date);
            if (parisDayIndex !== null && parsedAirTime.date >= startDateStr && parsedAirTime.date <= endDateStr) {
              const event = result.series.find((item) => item.entry === candidate.entry);
              if (event) event.dayIndex = parisDayIndex;
            }
          }
        }
      } catch (error) {
        console.error("[scraper-calendar] Horaires complémentaires indisponibles :", error);
      }
    }
  };
  const sources = await Promise.allSettled([movies(), series()]);
  for (const source of sources) {
    if (source.status === "rejected") console.warn("[calendrier] Source partiellement indisponible");
  }
  return result;
}

async function fetchFranimeCalendarEntries(resolve: (title: string) => TmdbMatch | Promise<TmdbMatch>): Promise<FranimeItem[]> {
  const out: FranimeItem[] = [];
  try {
    const res = await fetchText(FRANIME_CALENDAR, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36",
        Accept: "application/json, text/plain, */*",
        Referer: "https://franime.fr/",
        Origin: "https://franime.fr",
      },
      redirect: "follow",
      timeoutMs: 15_000,
    });
    if (!res?.ok) return out;
    const data = JSON.parse(res.text);
    const rows = Array.isArray(data?.data) ? data.data : [];
    const uniqueTitles = [...new Set(rows.map((r: any) => String(r.title_anime ?? "").trim()).filter(Boolean))] as string[];
    const matches = new Map<string, TmdbMatch>();
    await Promise.all(uniqueTitles.map(async (title) => {
      matches.set(title, await resolve(title));
    }));
    for (const row of rows) {
      const title = String(row.title_anime ?? "").trim();
      const day = String(row.jour ?? "").trim().toLowerCase();
      const dayIndex = dayIndexFromFrench(day);
      if (!title || dayIndex === null) continue;
      const isVf = String(row.lang ?? "").toLowerCase() === "vf";
      const hours = Number(row.heures);
      const minutes = Number(row.minutes);
      const hasTime =
        Number.isFinite(hours) &&
        hours >= 0 &&
        hours < 24 &&
        !(hours === 0 && (Number(minutes) || 0) === 0);
      const time = hasTime
        ? `${String(hours).padStart(2, "0")}:${String(Number(minutes) || 0).padStart(2, "0")}`
        : null;
      const startMinutes = hasTime ? hours * 60 + (Number(minutes) || 0) : Number.MAX_SAFE_INTEGER;
      const saison = row.saison == null ? null : String(row.saison);
      const episodeRaw = row.prochain_ep == null ? null : String(row.prochain_ep);
      const episode = episodeRaw && episodeRaw !== "0" ? episodeRaw : null;
      const match = matches.get(title) ?? null;
      out.push({
        dayIndex,
        isVf,
        entry: {
          id: match?.id ?? `franime-${slugify(title)}`,
          tmdbId: match?.id ?? null,
          titre: title,
          affiche: match?.poster ?? null,
          mediaType: "anime",
          eventType: "episode",
          genres: ["Animé"],
          synopsis: "",
          season: saison ? `Saison ${saison}` : null,
          episode,
          episodeTitle: null,
          episodeStill: null,
          time,
          startMinutes,
        },
      });
    }
  } catch (err) {
    console.error("[scraper-calendar] Erreur Franime :", err);
  }
  return out;
}

import fs from "node:fs";
import path from "node:path";
import { getStreams } from "./providers";
import { getAdminOverrides } from "./catalogue-db";

function loadAvailableTitles(): Set<string> {
  try {
    const filePath = path.join(process.cwd(), "data", "calendar-available.json");
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    const titles = Array.isArray(parsed?.titles) ? parsed.titles : [];
    const normalize = (v: string) =>
      v.normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    return new Set(titles.map((t: string) => normalize(t)));
  } catch {
    return new Set();
  }
}

function normalizeTitleForFilter(value: string): string {
  return value.normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Régénère `data/calendar-available.json` en testant pour chaque entrée du
 * calendrier si Lumixx/Lumioo servent un flux. Lourd : à appeler en
 * arrière-plan, throttled (une fois par jour).
 */
export async function refreshCalendarAvailable(): Promise<number> {
  const filePath = path.join(process.cwd(), "data", "calendar-available.json");
  // Throttle : une fois par jour.
  try {
    const stat = fs.statSync(filePath);
    if (Date.now() - stat.mtimeMs < 24 * 60 * 60 * 1000) {
      return -1; // déjà à jour
    }
  } catch {
    // fichier absent : on régénère
  }

  const days = await scrapeAnimeCalendar();
  const entries: Array<{ day: string; section: string; entry: CalendarEntry }> = [];
  for (const day of days) {
    for (const section of ["vo", "vf"] as const) {
      for (const e of day[section]) {
        entries.push({ day: day.day, section, entry: e });
      }
    }
  }
  const seen = new Set<string>();
  const unique = entries.filter((e) => {
    if (seen.has(e.entry.titre)) return false;
    seen.add(e.entry.titre);
    return true;
  });

  const available: string[] = [];
  for (const { entry } of unique) {
    const id = entry.id;
    if (!id.startsWith("tv-") && !id.startsWith("movie-")) continue;
    try {
      const result = await getStreams({
        id,
        mediaType: id.startsWith("movie-") ? "movie" : "tv",
        season: 1,
        episode: 1,
        providers: ["lumioo", "lumixx"],
        force: true,
      });
      if (result && (result.streams?.length ?? 0) > 0) {
        available.push(entry.titre);
      }
    } catch {
      // ignore
    }
  }

  const payload = {
    generatedAt: new Date().toISOString().slice(0, 10),
    source: "Lumixx/Lumioo (zephyr2)",
    count: available.length,
    titles: available,
  };
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2));
  // Invalidate memory cache so the new list is picked up.
  memoryCache = null;
  await weeklyStore().then(store => store.updateOne({ _id: "weekly-calendar" }, { $set: { at: 0 } })).catch(() => undefined);
  return available.length;
}

type ScheduleRefresh = (refresh: () => Promise<void>) => void;

export async function scrapeAnimeCalendar(schedule?: ScheduleRefresh): Promise<CalendarDay[]> {
  const today = parisDateAndTime(Date.now())!.date;
  const startDateStr = dateOffset(today, -weekdayIndex(today)!);
  const endDateStr = dateOffset(startDateStr, 6);
  const local = memoryCache?.week === startDateStr && Date.now() - memoryCache.at < MAX_AGE
    ? memoryCache : null;
  if (local && Date.now() - local.at < CACHE_TTL) return local.days;
  if (inFlightPromise) return schedule && local ? local.days : inFlightPromise;

  const saved = local ?? await weeklyStore().then(store => store.findOne({
    _id: "weekly-calendar", week: startDateStr, at: { $gt: Date.now() - MAX_AGE }, version: CALENDAR_VERSION,
  })).catch(() => null);
  if (inFlightPromise) return schedule && saved ? saved.days : inFlightPromise;
  if (saved) {
    memoryCache = saved;
    if (Date.now() - saved.at < CACHE_TTL) return saved.days;
    if (schedule) {
      // La veille attend les données fraîches. Les visiteurs peuvent déjà lire la semaine enregistrée.
      schedule(async () => { await scrapeAnimeCalendar(); });
      return saved.days;
    }
  }

  inFlightPromise = (async () => {
    const sources = Promise.all([
      import("./miaw-plan").then(m => m.miawPlanAll()),
      import("./providers/config").then(m => m.getProviderConfigs()),
      import("./freshness").then(m => m.fetchAnimeSamaPlanning()).catch(() => null),
    ] as const).then(value => ({ value }), error => ({ error }));
    // Charge les overrides admin pour appliquer les modifications (affiche, etc.)
    // aux entrées du calendrier. Les overrides sont stockés par id de fiche
    // (tv-xxx, movie-xxx) mais aussi par titre (o.titre) pour le matching.
    let adminOverrides = new Map<string, { affiche?: string; banniere?: string; logo?: string; titre?: string; synopsis?: string; genres?: string[] }>();
    let adminOverridesByTitle = new Map<string, { affiche?: string; banniere?: string; logo?: string; titre?: string; synopsis?: string; genres?: string[] }>();
    try {
      const { getDb } = await import("./mongodb");
      const db = await getDb();
      const col = db.collection("catalogue");
      const docs = await col.find({ adminOverride: { $exists: true, $ne: null } }, { projection: { id: 1, adminOverride: 1 } }).toArray();
      for (const doc of docs) {
        const id = typeof doc.id === "string" ? doc.id : "";
        const o = (doc as { adminOverride?: Record<string, unknown> }).adminOverride;
        if (!o) continue;
        const ov = {
          affiche: typeof o.affiche === "string" && o.affiche ? o.affiche : undefined,
          banniere: typeof o.banniere === "string" && o.banniere ? o.banniere : undefined,
          logo: typeof o.logo === "string" && o.logo ? o.logo : undefined,
          titre: typeof o.titre === "string" && o.titre ? o.titre : undefined,
          synopsis: typeof o.synopsis === "string" ? o.synopsis : undefined,
          genres: Array.isArray(o.genres) ? o.genres.filter((g: unknown): g is string => typeof g === "string") : undefined,
        };
        if (id) adminOverrides.set(id, ov);
        const title = typeof o.titre === "string" ? o.titre.trim().toLowerCase() : "";
        if (title) adminOverridesByTitle.set(title, ov);
      }
    } catch {
      // ignore
    }
    try {
      const result = await sources;
      if ("error" in result) throw result.error;
      const [catalogue, configs, planning] = result.value;
      const catalogueMediaTypes = new Map(catalogue.map(entry => [entry.id, entry.mediaType]));
      const local = new Map<string, TmdbMatch>();
      for (const entry of catalogue) {
        if (entry.mediaType !== "tv") continue;
        const key = normalizedTitle(entry.title);
        if (!key) continue;
        const poster = entry.posterPath?.startsWith("/") ? "https://image.tmdb.org/t/p/w500" + entry.posterPath : entry.posterPath;
        local.set(key, local.has(key) ? null : { id: entry.id, poster });
      }
      const resolve = (title: string) => local.get(normalizedTitle(title)) ?? tmdbAnime(title);
      const weekly = fetchMoviesAndSeriesForWeek(startDateStr, endDateStr, catalogueMediaTypes);
      const [miawAdditions, franimeEntries] = await Promise.all([
        fetchMiawAdditionEntries(startDateStr, endDateStr, catalogue),
        configs.get("franime")?.enabled === false ? [] : fetchFranimeCalendarEntries(resolve),
      ]);
      const rawCards = (planning ?? []).flatMap(card => {
        const when = parisDateAndTime(Date.parse(card.airsAt));
        if (!when || when.date < startDateStr || when.date > endDateStr) return [];
        return [{ dayIndex: weekdayIndex(when.date)!, titre: card.title, imgMatch: card.affiche,
          time: card.time ? when.time : null, startMinutes: parseTimeToMinutes(card.time ? when.time : null),
          isVf: card.language === "vf", season: card.saison ? "Saison " + card.saison : null,
          episode: card.episode ? String(card.episode) : null }];
      });
      const samaMatches = new Map<string, TmdbMatch>();
      await Promise.all([...new Set<string>(rawCards.map(c => c.titre))].map(async title => {
        samaMatches.set(title, await resolve(title));
      }));

      const extraMedia = await weekly;
      const days: CalendarDay[] = CALENDAR_DAYS.map((day) => ({ day, vo: [], vf: [] }));

      const seen = new Map<string, CalendarEntry>();
      const numbers = new Set<string>();

      const availableTitles = loadAvailableTitles();
      const pushEntry = (dayIndex: number, entry: CalendarEntry, isVf: boolean) => {
        // Exclure les "Kai" et "saison hs" (hors série).
        const lowerTitle = entry.titre.toLowerCase();
        if (/\bka[iï]\b/i.test(lowerTitle)) return;
        if (/saison\s*hs/i.test(lowerTitle)) return;
        if (/\bhs\b/i.test(lowerTitle) && /saison/i.test(lowerTitle)) return;
        // La disponibilité du lecteur sert uniquement au badge. La présence
        // dans le catalogue Miaw est vérifiée après l'agrégation complète.
        const genre = (entry.genres?.[0] ?? "").toLowerCase();
        const isAnime = genre.includes("anim");
        entry.disponible = isAnime && availableTitles.has(normalizeTitleForFilter(entry.titre));

        // Applique l'override admin (affiche, titre, synopsis, genres).
        const ov = adminOverrides.get(entry.id) ?? adminOverridesByTitle.get(entry.titre.trim().toLowerCase());
        if (ov) {
          if (ov.affiche) entry.affiche = ov.affiche;
          if (ov.titre) entry.titre = ov.titre;
          if (ov.synopsis !== undefined) entry.synopsis = ov.synopsis;
          if (ov.genres && ov.genres.length > 0) entry.genres = ov.genres;
        }

        const key = [dayIndex, isVf, entry.id].join(":");
        const identity = [key, entry.season, entry.episode].join(":");
        if (numbers.has(identity)) return;
        numbers.add(identity);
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
        if (isVf) days[dayIndex].vf.push(entry);
        else days[dayIndex].vo.push(entry);
      };

      for (const card of rawCards) {
        const match = samaMatches.get(card.titre) ?? null;
        const entry: CalendarEntry = {
          id: match?.id ?? `sama-${slugify(card.titre)}`,
          tmdbId: match?.id ?? null,
          titre: card.titre,
          affiche: card.imgMatch ?? match?.poster ?? null,
          mediaType: "anime",
          eventType: "episode",
          genres: ["Animé"],
          synopsis: "",
          season: card.season,
          episode: card.episode,
          episodeTitle: null,
          episodeStill: null,
          time: card.time,
          startMinutes: card.startMinutes,
        };
        pushEntry(card.dayIndex, entry, card.isVf);
      }

      for (const item of franimeEntries) {
        pushEntry(item.dayIndex, item.entry, item.isVf);
      }

      for (const { entry, dayIndex } of extraMedia.movies) {
        pushEntry(dayIndex, entry, false);
      }
      for (const { entry, dayIndex } of extraMedia.series) {
        pushEntry(dayIndex, entry, false);
      }
      for (const { entry, dayIndex } of miawAdditions) {
        pushEntry(dayIndex, entry, false);
      }

      // Une panne de réseau ne doit pas remplacer une semaine complète par
      // une liste vide. Une copie de secours n’est jamais redatée.
      const previous = saved ?? (memoryCache?.week === startDateStr && Date.now() - memoryCache.at < MAX_AGE ? memoryCache : null);
      const count = (rows: CalendarDay[], type: CalendarEntry["mediaType"]) =>
        rows.reduce((n, d) => n + [...d.vo, ...d.vf].filter(e => e.mediaType === type).length, 0);
      let partial = false;
      if (previous) {
        for (const type of ["anime", "serie", "film"] as const) {
          if (type === "anime" && ["franime", "anime-sama"].some(key => configs.get(key)?.enabled === false)) continue;
          if (count(days, type) >= count(previous.days, type) * 0.75) continue;
          partial = true;
          previous.days.forEach((day, index) => {
            for (const version of ["vo", "vf"] as const) {
              for (const entry of day[version]) {
                if (entry.mediaType === type) pushEntry(index, entry, version === "vf");
              }
            }
          });
        }
      }
      const catalogueIds = new Set(catalogueMediaTypes.keys());
      for (const day of days) {
        for (const version of ["vo", "vf"] as const) {
          day[version] = day[version].filter(entry => catalogueIds.has(entry.id))
            .sort((a, b) => a.startMinutes - b.startMinutes || a.titre.localeCompare(b.titre, "fr"));
        }
      }

      const snapshot = { week: startDateStr, at: Date.now(), days, version: CALENDAR_VERSION };
      if (!partial && days.some(day => day.vo.length || day.vf.length)) {
        memoryCache = snapshot;
        await saveCalendarSnapshot(snapshot).catch(() => console.warn("[calendrier] Sauvegarde indisponible"));
      }
      return days;
    } catch (error) {
      if (saved) return saved.days;
      throw error;
    } finally {
      inFlightPromise = null;
    }
  })();

  return inFlightPromise;
}
