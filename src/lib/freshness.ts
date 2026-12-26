/**
 * Veille des nouveautés Miaw, Franime et Anime-Sama et mise à jour automatique
 * des fiches du catalogue.
 *
 *  - `GET https://api.franime.fr/api/animes` donne, pour chaque animé, l'heure
 *    de mise en ligne de la VO (`updatedDate`) et de la VF (`updatedDateVF`)
 *    en millisecondes, ainsi que le découpage saisons/épisodes et les lecteurs.
 *    Une valeur qui change = du nouveau contenu.
 *  - `https://animes-sama.fr/planning` publie le planning de la semaine, avec
 *    l'heure de diffusion de chaque épisode. Sert à faire apparaître un épisode
 *    dès sa sortie quand Franime n'a pas encore été mis à jour.
 *
 * La passe est idempotente : elle relit les sources, réécrit la fraîcheur de
 * chaque fiche touchée et met à jour la liste des derniers épisodes. Elle peut
 * donc tourner toutes les quelques minutes sans rien abîmer.
 */

// `mongodb` est importé uniquement pour ses types : le chargement à
// l'exécution est fait dynamiquement (voir `openWatchClient`). Sinon le
// bundler suit `mongodb` depuis l'instrumentation et échoue sur `net`,
// `crypto`, `os`…
import { serverEnv } from "@/lib/server-env";
import type { Db } from "mongodb";
import type { MangaWatchResult } from "./mangas-types";
import { catalogueCollectionFor, type CatalogueDocument, type StoredEpisode, type StoredSeason as DbSeason } from "./catalogue-db";
import {
  enrichAndMergeAnimeSama,
  type AnimeSamaBuild,
  type AnimeSamaSeasonLike,
  type AnimeSamaSourceDocument,
} from "./anime-sama-tmdb";
import { COLLECTIONS } from "./mongodb";
import { clearAnimeCaches } from "./animes";
import type { SeasonCopy } from "./miaw-seasons";
import { refreshMiawCatalogue } from "./miaw-catalogue";
import { refreshCalendarAvailable } from "./calendar-scraper";
import { fetchText } from "./providers/types";

import { syncTvmazeNewEpisodes } from "./tvmaze-sync";

const FRANIME_API = "https://api.franime.fr/api/";
const ANIME_SAMA_PLANNING = "https://animes-sama.fr/planning";
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36";
const FRANIME_HEADERS: Record<string, string> = {
  "User-Agent": BROWSER_UA,
  Accept: "application/json, text/plain, */*",
  Referer: "https://franime.fr/",
  Origin: "https://franime.fr",
};
const ANIME_SAMA_HEADERS: Record<string, string> = {
  "User-Agent": BROWSER_UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
};

/** Fiches Franime réécrites à chaque passe quand leur date a bougé. */
const MAX_REFRESH_PER_RUN = 60;
/** Nouveautés Anime-Sama affichées : au-delà, on ne garde que le plus récent. */
const ANIME_SAMA_LIMIT = 60;

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

export type FranimeAnime = {
  id: number;
  title?: string;
  titleO?: string;
  titles?: Record<string, string>;
  description?: string;
  affiche?: string | null;
  affiche_small?: string | null;
  banner?: string | null;
  startDate?: string | null;
  updatedDate?: number;
  updatedDateVF?: number;
  saisons?: Array<{ title?: string; episodes?: Array<{ title?: string; lang?: Record<string, { lecteurs?: unknown }> }> }>;
};

export type FranimeSnapshot = {
  fetchedAt: Date;
  animes: Map<number, FranimeAnime>;
  /** Empreinte stable du catalogue Franime (titre + dates), pour détecter un ajout. */
  fingerprint: string;
};

export type AnimeSamaNewEpisode = {
  /** Identifiant stable de la nouveauté (slug + saison + langue + numéro). */
  key: string;
  slug: string;
  title: string;
  saison: string;
  episode: number;
  language: "vostfr" | "vf";
  /** Horodatage de diffusion annoncé par le site (ISO). */
  airsAt: string;
  /** Jour de diffusion, en minuscules. */
  day: string;
  time: string | null;
  affiche: string | null;
  /** Fiche du catalogue correspondante, si elle existe. */
  animeId: string | null;
  /** Titre du catalogue, quand la correspondance est faite. */
  catalogueTitle: string | null;
  url: string;
};

/** Une case du calendrier des sorties, avant regroupement par jour. */
export type CalendarSourceEntry = {
  source: "franime" | "anime-sama";
  /** Titre tel que publié par la source (sert à retrouver la fiche). */
  title: string;
  /** Jour de diffusion, en minuscules : `lundi`…`dimanche`. */
  day: string;
  language: "vo" | "vf";
  saison: string | null;
  episode: string | null;
  time: string | null;
  /** ISO 8601 : prochaine diffusion annoncée. */
  airsAt: string;
  url: string | null;
};

export type FreshnessState = {
  _id: "veille";
  /** Empreinte Franime de la dernière passe. */
  franimeFingerprint: string | null;
  franimeFetchedAt: Date | null;
  /** Date de mise en ligne Franime de la dernière passe, par identifiant Franime. */
  franimeDates: Record<string, number>;
  animeSamaFetchedAt: Date | null;
  /** Dernière mise à jour d'un épisode Anime-Sama reportée sur une fiche. */
  animeSamaUpdatedAt?: Date | null;
  /** Dernière lecture réussie du sitemap complet Miaw (films et séries). */
  miawCatalogueFetchedAt?: Date | null;
  miawCatalogueCount?: number;
  /** Épisodes Anime-Sama vus au moins une fois (pour ne montrer que les vrais nouveaux). */
  animeSamaSeen: Record<string, string>;
  /** Curseur de parcours du catalogue public Anime-Sama (pages). */
  animeSamaCataloguePage?: number;
  animeSamaCatalogueAt?: Date | null;
  mangaCatalogueFetchedAt?: Date | null;
  mangaScanCursor?: number;
  mangaWatchAt?: Date | null;
  mangaWatch?: MangaWatchResult;
  lastRunAt: Date | null;
  lastRunMs: number | null;
  lastError: string | null;
  /** Nombre de fiches réécrites à la dernière passe. */
  lastRefreshed: number;
  /** Titres dont la fiche a été réécrite à la dernière passe. */
  lastRefreshedTitles: string[];
};

/* -------------------------------------------------------------------------- */
/* Lecture des sources                                                        */
/* -------------------------------------------------------------------------- */

async function fetchJson<T>(url: string, headers: Record<string, string>, timeoutMs: number): Promise<T | null> {
  try {
    const response = await fetchText(url, { headers, redirect: "follow", timeoutMs });
    if (!response?.ok) return null;
    return JSON.parse(response.text) as T;
  } catch {
    return null;
  }
}

/** Catalogue Franime complet (≈ 11 Mo, 2 500 animés). */
export async function fetchFranimeSnapshot(): Promise<FranimeSnapshot | null> {
  const list = await fetchJson<FranimeAnime[]>(`${FRANIME_API}animes`, FRANIME_HEADERS, 120_000);
  if (!Array.isArray(list)) return null;
  const animes = new Map<number, FranimeAnime>();
  const parts: string[] = [];
  for (const entry of list) {
    const id = Number(entry?.id);
    if (!Number.isFinite(id)) continue;
    animes.set(id, entry);
    parts.push(`${id}:${Number(entry.updatedDate) || 0}:${Number(entry.updatedDateVF) || 0}`);
  }
  parts.sort();
  // Empreinte légère : une somme de hachage simple, stable pour une même liste.
  let hash = 0;
  const joined = parts.join("|");
  for (let index = 0; index < joined.length; index += 1) {
    hash = (hash * 31 + joined.charCodeAt(index)) % 2_147_483_647;
  }
  return { fetchedAt: new Date(), animes, fingerprint: `${parts.length}-${hash}` };
}

function decodeEntities(value: string): string {
  return value
    .replace(/&#0?39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}

const FRENCH_DAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

/** Calendrier Franime (`api/calendrier_data`) : jour, heure et prochain épisode. */
export async function fetchFranimeCalendar(): Promise<CalendarSourceEntry[] | null> {
  const payload = await fetchJson<{ success?: boolean; data?: Array<Record<string, unknown>> }>(
    `${FRANIME_API}calendrier_data`,
    FRANIME_HEADERS,
    45_000,
  );
  const rows = Array.isArray(payload?.data) ? payload.data : null;
  if (!rows || rows.length === 0) return null;
  const entries: CalendarSourceEntry[] = [];
  for (const row of rows) {
    const title = String(row.title_anime ?? "").trim();
    const day = String(row.jour ?? "").trim().toLowerCase();
    const language = String(row.lang ?? "").toLowerCase() === "vf" ? "vf" : "vo";
    if (!title || !FRENCH_DAYS.includes(day)) continue;
    const hours = Number(row.heures);
    const minutes = Number(row.minutes);
    const hasTime = Number.isFinite(hours) && hours >= 0 && hours < 24 && !(hours === 0 && (Number(minutes) || 0) === 0);
    const saison = row.saison == null ? null : String(row.saison);
    const episode = row.prochain_ep == null ? null : String(row.prochain_ep);
    entries.push({
      source: "franime",
      title,
      day,
      language,
      saison,
      episode: episode && episode !== "0" ? episode : null,
      time: hasTime ? `${String(hours).padStart(2, "0")}:${String(Number(minutes) || 0).padStart(2, "0")}` : null,
      // `updatedDate` = dernière mise en ligne : sert d'horodatage de référence.
      airsAt: new Date(Number(row.updatedDate ?? row.updatedDateVF) || Date.now()).toISOString(),
      url: typeof row.url_access_anime_page === "string" ? row.url_access_anime_page : null,
    });
  }
  return entries;
}

/** Le planning Anime-Sama : jour → cartes avec heure, saison et langue. */
export async function fetchAnimeSamaPlanning(): Promise<AnimeSamaNewEpisode[] | null> {
  const { getProviderConfig } = await import("./providers/config");
  const config = await getProviderConfig("anime-sama");
  if (config?.enabled === false) return [];
  let html = "";
  let origin = "";
  for (const site of new Set([config?.site || "https://anime-sama.tv", ANIME_SAMA_PLANNING])) {
    try {
      const response = await fetchText(new URL("/planning", site).href, {
        headers: ANIME_SAMA_HEADERS, redirect: "follow", timeoutMs: 8_000,
      });
      if (!response?.ok) continue;
      html = response.text;
      if (html.includes("planning-card")) {
        origin = new URL(response.url || site).origin;
        break;
      }
    } catch { /* essayer la seconde adresse */ }
  }
  if (!origin) return null;
  const modern: AnimeSamaNewEpisode[] = [];
  for (const card of html.split("planning-card").slice(1)) {
    const href = /data-lien="(\/catalogue\/[^"]+)"/.exec(card)?.[1];
    const edition = href?.match(/^\/catalogue\/([^/]+)\/saison(\d+)\/(vostfr|vf)\//i);
    const stamp = Number(/data-release-ts="(\d+)"/.exec(card)?.[1]);
    const title = decodeEntities(/data-nom="([^"]+)"/.exec(card)?.[1] ?? "");
    if (!edition || !title || !stamp) continue;
    const date = new Date(stamp * 1000);
    const day = date.toLocaleDateString("fr-FR", { weekday: "long", timeZone: "Europe/Paris" });
    const time = date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
    const [,slug,saison,lang] = edition;
    const language = lang.toLowerCase() === "vf" ? "vf" : "vostfr";
    const episode = Number(/Épisode\s+(\d+)\s*<\/span>/i.exec(card)?.[1]) || 0;
    modern.push({ key: slug + ":saison" + saison + ":" + language, slug, saison, language, title,
      episode, airsAt: date.toISOString(), day, time, url: origin + href,
      affiche: /data-img="(https:\/\/[^"]+)"/.exec(card)?.[1] ?? null, animeId: null, catalogueTitle: null });
  }
  if (modern.length) return modern;

  const found = new Map<string, AnimeSamaNewEpisode>();
  const dayPattern = /(Lundi|Mardi|Mercredi|Jeudi|Vendredi|Samedi|Dimanche)<\/h2>[\s\S]{0,300}?(\d{1,2})\/(\d{1,2})/gi;
  const dayMatches = [...html.matchAll(dayPattern)];
  const year = new Date().getFullYear();

  dayMatches.forEach((match, index) => {
    const start = (match.index ?? 0) + match[0].length;
    const end = index + 1 < dayMatches.length ? dayMatches[index + 1].index ?? html.length : html.length;
    const block = html.slice(start, end);
    const day = Number(match[2]);
    const month = Number(match[3]);
    if (!(day >= 1 && day <= 31) || !(month >= 1 && month <= 12)) return;
    // Année : le planning couvre la semaine courante ; décembre → janvier.
    const monthDate = new Date(Date.UTC(year, month - 1, day, 12));
    if (monthDate.getMonth() !== month - 1) return;
    if (month === 1 && new Date().getMonth() === 11) monthDate.setUTCFullYear(year + 1);

    for (const card of block.split("planning-card").slice(1)) {
      const title = decodeEntities(/data-title="([^"]*)"/i.exec(card)?.[1]?.trim() ?? "");
      const href = /href="(\/catalogue\/[^"]+)"/i.exec(card)?.[1] ?? "";
      if (!title || !href) continue;
      const slug = href.split("/")[2] ?? "";
      const seasonRaw = /saison(\d+)/i.exec(href)?.[1] ?? "";
      const language: "vostfr" | "vf" = /\/vf\b/i.test(href) ? "vf" : "vostfr";
      const time = /<span class="info-text[^"]*">\s*(\d{1,2})[H:]\s*(\d{2})\s*<\/span>/i.exec(card);
      const hours = time ? Number(time[1]) : null;
      const minutes = time ? Number(time[2]) : null;
      const airs = new Date(monthDate);
      if (hours !== null && minutes !== null) {
        const parisHour = Number(monthDate.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit" }).slice(0, 2));
        airs.setUTCHours(hours - (parisHour - 12), minutes, 0, 0);
      }
      const image = /<img class="card-image" src="([^"]+)"/i.exec(card)?.[1] ?? null;
      // La carte ne dit pas toujours la saison (fréquent pour les VF) : on
      // garde la partie du lien avant `/vostfr` ou `/vf`.
      const edition = /\/catalogue\/([^/]+)\/([^/]+)\/(?:vostfr|vf)/i.exec(href);
      const editionSlug = edition?.[2] ?? "saison1";
      // Scans et films ne sont pas des épisodes : hors veille.
      if (!/^saison\d+$/i.test(editionSlug)) continue;
      const key = `${slug}:${editionSlug}:${language}`;
      found.set(key, {
        key,
        slug,
        title,
        saison: seasonRaw,
        episode: 0,
        language,
        airsAt: airs.toISOString(),
        day: match[1].toLowerCase(),
        time: hours !== null && minutes !== null ? `${String(hours).padStart(2, "0")}h${String(minutes).padStart(2, "0")}` : null,
        affiche: image,
        animeId: null,
        catalogueTitle: null,
        url: `${origin}${href}`,
      });
    }
  });

  return [...found.values()]
    .sort((a, b) => Date.parse(a.airsAt) - Date.parse(b.airsAt))
    .slice(-ANIME_SAMA_LIMIT);
}

/** Nombre d'épisodes publiés sur une page de saison Anime-Sama. */
async function animeSamaEpisodeCount(url: string): Promise<number> {
  try {
    const response = await fetchText(url, {
      headers: ANIME_SAMA_HEADERS,
      timeoutMs: 12_000,
      redirect: "follow",
    });
    if (!response?.ok) return 0;
    const html = response.text;
    const raw = /window\.__EPISODE_NUMBERS\s*=\s*\[([^\]]*)\]/i.exec(html)?.[1];
    if (raw) {
      return raw.split(",").map((value) => Number(value.trim().replace(/^["']|["']$/g, ""))).filter((value) => Number.isFinite(value)).length;
    }
    const list = /(?:var\s+)?eps\d*\s*=\s*\[([\s\S]*?)\]/.exec(html)?.[1] ?? "";
    return list.split(",").filter((value) => value.trim().length > 2).length;
  } catch {
    return 0;
  }
}

/* -------------------------------------------------------------------------- */
/* État de la veille                                                          */
/* -------------------------------------------------------------------------- */

async function stateCollection(db: Db) {
  return db.collection<FreshnessState>(COLLECTIONS.freshness);
}

export async function getFreshnessState(db?: Db): Promise<FreshnessState | null> {
  const target = db ?? (await (await import("./mongodb")).getDb());
  return (await stateCollection(target)).findOne({ _id: "veille" });
}

async function saveState(db: Db, patch: Partial<FreshnessState>): Promise<void> {
  const col = await stateCollection(db);
  await col.updateOne({ _id: "veille" }, { $set: patch as Record<string, unknown> }, { upsert: true });
}

/* -------------------------------------------------------------------------- */
/* Application au catalogue                                                   */
/* -------------------------------------------------------------------------- */

function normalizeTitle(value: unknown): string {
  // On garde les lettres non latines : les retirer réduisait par exemple
  // « ドラゴンボールZ … » à « z » et rapprochait les films Dragon Ball Z du
  // film « Z » (1969). Les accents latins tombent, le reste du titre reste.
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

type MatchDocument = {
  id: string;
  title?: string;
  originalTitle?: string | null;
  titles?: Record<string, string> | null;
  synonyms?: string[] | null;
  franimeId?: number | null;
  animeSamaSlug?: string | null;
  year?: number | null;
  startDate?: string | null;
  affiche?: string | null;
  synopsis?: string | null;
  fromPlan?: boolean;
  seasons?: unknown[] | null;
};

function documentAliases(doc: MatchDocument): string[] {
  const list: string[] = [];
  if (doc.title) list.push(doc.title);
  if (doc.originalTitle) list.push(doc.originalTitle);
  for (const value of Object.values(doc.titles ?? {})) {
    if (typeof value === "string") list.push(value);
  }
  for (const value of doc.synonyms ?? []) {
    if (typeof value === "string") list.push(value);
  }
  // Fiches créées par la synchro Anime-Sama : l'identifiant est le slug du site.
  if (doc.id && !/^(?:tv|movie)-\d+$/i.test(doc.id) && !/^\d+$/.test(doc.id)) {
    list.push(doc.id.replace(/-/g, " "));
  }
  return list;
}

function franimeAliases(entry: FranimeAnime): string[] {
  const list: string[] = [];
  if (entry.title) list.push(entry.title);
  if (entry.titleO) list.push(entry.titleO);
  for (const value of Object.values(entry.titles ?? {})) {
    if (typeof value === "string") list.push(value);
  }
  return list;
}

/**
 * Correspondance source → fiche du catalogue.
 *
 * Les fiches créées depuis le plan Miaw n'ont pas de `franimeId` : la veille
 * les retrouvait uniquement par ce champ et ne mettait donc jamais à jour les
 * animés du plan. On indexe les titres (titre, titre original, traductions,
 * synonymes) et on rapproche par titre normalisé, en départageant par l'année
 * quand plusieurs fiches partagent le même titre.
 */
class CatalogueMatcher {
  private byTitle = new Map<string, MatchDocument[]>();
  private byFranimeId = new Map<number, MatchDocument>();
  private byAnimeSamaSlug = new Map<string, MatchDocument>();

  constructor(documents: MatchDocument[]) {
    for (const doc of documents) this.register(doc);
  }

  /** Indexe un document (au démarrage, ou une fiche créée pendant la passe). */
  register(doc: MatchDocument): void {
    if (!doc.id) return;
    const franimeId = Number(doc.franimeId);
    if (Number.isFinite(franimeId) && franimeId > 0 && !this.byFranimeId.has(franimeId)) {
      this.byFranimeId.set(franimeId, doc);
    }
    if (doc.animeSamaSlug) {
      const slug = normalizeTitle(String(doc.animeSamaSlug).replace(/-/g, " "));
      if (slug && !this.byAnimeSamaSlug.has(slug)) this.byAnimeSamaSlug.set(slug, doc);
    }
    const seen = new Set<string>();
    for (const alias of documentAliases(doc)) {
      const key = normalizeTitle(alias);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const list = this.byTitle.get(key);
      if (list) {
        if (!list.includes(doc)) list.push(doc);
      } else {
        this.byTitle.set(key, [doc]);
      }
    }
  }

  private yearOf(doc: MatchDocument): number {
    return Number(doc.year) || Number(String(doc.startDate ?? "").slice(0, 4)) || 0;
  }

  private entryYear(entry: FranimeAnime): number {
    return Number(String(entry.startDate ?? "").slice(0, 4)) || 0;
  }

  /** Refuse un rapprochement dont les années connues ne concordent pas. */
  private plausible(doc: MatchDocument, entry: FranimeAnime): boolean {
    const year = this.entryYear(entry);
    const docYear = this.yearOf(doc);
    return !(year && docYear && Math.abs(year - docYear) > 2);
  }

  /** Lien explicite `franimeId` d'une fiche, s'il reste plausible. */
  findDirectFranime(entry: FranimeAnime): MatchDocument | null {
    const direct = this.byFranimeId.get(Number(entry.id));
    return direct && this.plausible(direct, entry) ? direct : null;
  }

  /** Rapprochement par titre uniquement (ignore l'ancien lien `franimeId`). */
  findFranimeByTitle(entry: FranimeAnime): MatchDocument | null {
    const year = this.entryYear(entry);
    for (const alias of franimeAliases(entry)) {
      const key = normalizeTitle(alias);
      if (!key) continue;
      const candidates = this.byTitle.get(key)?.filter((candidate) => this.plausible(candidate, entry));
      if (!candidates?.length) continue;
      if (candidates.length === 1) return candidates[0]!;
      let best = candidates[0]!;
      let bestGap = Number.POSITIVE_INFINITY;
      for (const candidate of candidates) {
        const candidateYear = this.yearOf(candidate);
        const gap = year && candidateYear ? Math.abs(year - candidateYear) : 99;
        if (gap < bestGap) {
          best = candidate;
          bestGap = gap;
        }
      }
      if (year && bestGap > 3) return null;
      return best;
    }
    return null;
  }

  findFranime(entry: FranimeAnime): MatchDocument | null {
    return this.findDirectFranime(entry) ?? this.findFranimeByTitle(entry);
  }

  /** Toutes les fiches qui portent encore un lien `franimeId`. */
  franimeDocuments(): MatchDocument[] {
    return [...this.byFranimeId.values()];
  }

  /**
   * Un lien `franimeId` encore crédible : année proche et au moins un mot
   * significatif commun entre les titres. Sert uniquement au nettoyage des
   * liens hérités d'anciens rapprochements (on ne casse pas un lien direct
   * simplement parce que deux traductions diffèrent trop).
   */
  isCredibleFranimeLink(doc: MatchDocument, entry: FranimeAnime): boolean {
    const entryYear = this.entryYear(entry);
    const docYear = this.yearOf(doc);
    if (entryYear && docYear && Math.abs(entryYear - docYear) > 10) return false;
    const stopwords = new Set([
      "the", "and", "of", "a", "an", "to", "in", "le", "la", "les", "de",
      "des", "du", "un", "une", "et", "pour", "par", "sur", "avec", "dans",
      "movie", "film", "ova", "oad", "special", "specials", "animation",
      "anime", "saison", "season", "version", "vf", "vostfr", "tv",
    ]);
    const words = (aliases: string[]) => {
      const set = new Set<string>();
      for (const alias of aliases) {
        for (const word of normalizeTitle(alias).split(" ")) {
          if (word.length >= 2 && !stopwords.has(word)) set.add(word);
        }
      }
      return set;
    };
    const docWords = words(documentAliases(doc));
    const entryWords = words(franimeAliases(entry));
    for (const word of docWords) {
      if (entryWords.has(word)) return true;
    }
    return false;
  }

  findAnimeSama(title: string, slug: string): MatchDocument | null {
    const slugKey = normalizeTitle(slug.replace(/-/g, " "));
    const direct = slugKey ? this.byAnimeSamaSlug.get(slugKey) : undefined;
    if (direct) return direct;
    for (const key of [normalizeTitle(title), slugKey]) {
      if (!key) continue;
      const candidates = this.byTitle.get(key);
      if (!candidates?.length) continue;
      return candidates.find((doc) => !doc.franimeId) ?? candidates[0]!;
    }
    return null;
  }
}

async function buildCatalogueMatcher(
  col: Awaited<ReturnType<typeof catalogueCollectionFor>>,
): Promise<CatalogueMatcher> {
  const docs = await col.find({}, {
    projection: {
      id: 1, title: 1, originalTitle: 1, titles: 1, synonyms: 1,
      franimeId: 1, animeSamaSlug: 1, year: 1, startDate: 1,
      affiche: 1, synopsis: 1, fromPlan: 1, seasons: 1,
    },
  }).toArray();
  return new CatalogueMatcher(docs as unknown as MatchDocument[]);
}

function playersOf(value: unknown): string[] {
  const lecteurs = (value as { lecteurs?: unknown } | null)?.lecteurs;
  if (!Array.isArray(lecteurs)) return [];
  return [...new Set(
    lecteurs.map((item) => String(item).trim()).filter((item) => item && item !== "INDISPONIBLE"),
  )];
}

function franimeSeasonNumber(label: string, index: number): number {
  const match = /saison[^0-9]*(\d+(?:\.\d+)?)/i.exec(label) ?? /(\d+(?:\.\d+)?)/.exec(label);
  const value = Number(match?.[1]);
  return Number.isFinite(value) && value > 0 ? value : index + 1;
}

type FranimeSeasonBuild = {
  copies: Record<string, SeasonCopy>;
  stored: DbSeason[];
  latestSeason: number | null;
  latestEpisode: number | null;
  latestEpisodeTitle: string | null;
};

/** Découpage Franime → saisons stockées + copies fusionnables dans la fiche. */
function buildFranimeSeasons(entry: FranimeAnime): FranimeSeasonBuild {
  const copies: Record<string, SeasonCopy> = {};
  const stored: DbSeason[] = [];
  let latestSeason: number | null = null;
  let latestEpisode: number | null = null;
  let latestEpisodeTitle: string | null = null;
  const saisons = Array.isArray(entry.saisons) ? entry.saisons : [];

  for (const [index, rawSeason] of saisons.entries()) {
    const label = String(rawSeason?.title ?? "").trim() || `Saison ${index + 1}`;
    const seasonNumber = franimeSeasonNumber(label, index);
    if (!Number.isInteger(seasonNumber) || seasonNumber <= 0 || seasonNumber > 100) continue;
    const rawEpisodes = Array.isArray(rawSeason?.episodes) ? rawSeason.episodes : [];
    const storedEpisodes: StoredEpisode[] = [];
    const copyEpisodes: SeasonCopy["season"]["episodes"] = [];
    for (const [position, rawEpisode] of rawEpisodes.entries()) {
      const title = typeof rawEpisode?.title === "string" ? rawEpisode.title.trim() : "";
      const parsedNumber = Number(/(\d+)/.exec(title)?.[1]);
      const number = Number.isInteger(parsedNumber) && parsedNumber > 0 ? parsedNumber : position + 1;
      const vo = playersOf(rawEpisode?.lang?.vo);
      const vf = playersOf(rawEpisode?.lang?.vf);
      if (vo.length === 0 && vf.length === 0) continue;
      storedEpisodes.push({
        number,
        absNumber: number,
        title: title || null,
        playersVo: vo,
        playersVf: vf,
      });
      copyEpisodes.push({
        number,
        titre: title || undefined,
        availableLanguages: [
          ...(vf.length > 0 ? (["vf"] as const) : []),
          ...(vo.length > 0 ? (["vostfr"] as const) : []),
        ],
        vo: [],
        vf: [],
      });
    }
    if (storedEpisodes.length === 0) continue;
    const slug = `saison-${seasonNumber}`;
    stored.push({ number: seasonNumber, name: label, slug, episodes: storedEpisodes });
    copies[String(seasonNumber)] = {
      checked: Date.now(),
      season: {
        slug,
        name: label,
        affiche: typeof entry.affiche === "string" ? entry.affiche : undefined,
        episodes: copyEpisodes,
      },
    };
    const maxEpisode = storedEpisodes.reduce((max, episode) => Math.max(max, episode.number), 0);
    if (
      latestSeason === null
      || seasonNumber > latestSeason
      || (seasonNumber === latestSeason && maxEpisode >= (latestEpisode ?? 0))
    ) {
      latestSeason = seasonNumber;
      latestEpisode = maxEpisode;
      latestEpisodeTitle = storedEpisodes[storedEpisodes.length - 1]?.title ?? null;
    }
  }

  stored.sort((a, b) => Number(a.number) - Number(b.number));
  return { copies, stored, latestSeason, latestEpisode, latestEpisodeTitle };
}

/* -------------------------------------------------------------------------- */
/* Fiches Anime-Sama                                                          */
/* -------------------------------------------------------------------------- */

const ANIME_SAMA_ORIGINS = ["https://animes-sama.fr", "https://anime-sama.fr", "https://anime-sama.to"];
const MAX_ANIME_SAMA_CREATE = 6;

type AnimeSamaSeasonBuild = {
  seasons: Array<Record<string, unknown>>;
  languages: string[];
  latestSeason: number;
  latestEpisode: number;
};

/** Détail d'une fiche Anime-Sama : saisons, langues et nombre d'épisodes. */
async function fetchAnimeSamaSeasons(
  slug: string,
  preferredOrigin: string | null,
  fallbackSeason?: number,
  fallbackEpisode?: number,
): Promise<AnimeSamaSeasonBuild | null> {
  const origins = [...new Set([preferredOrigin, ...ANIME_SAMA_ORIGINS].filter((value): value is string => Boolean(value)))];
  for (const origin of origins) {
    const page = await fetchText(`${origin}/catalogue/${encodeURIComponent(slug)}`, {
      headers: ANIME_SAMA_HEADERS, redirect: "follow", timeoutMs: 12_000,
    });
    if (!page?.ok) continue;
    const links = [...page.text.matchAll(/href="\/catalogue\/[^"']+\/(saison\d+)\/([a-z]+)\/?"/g)];
    const found = new Map<number, Set<string>>();
    for (const [, segment, language] of links) {
      const number = Number(segment.replace(/\D+/g, ""));
      if (!number) continue;
      if (!found.has(number)) found.set(number, new Set());
      found.get(number)!.add(language.toLowerCase() === "vf" ? "VF" : "VOSTFR");
    }
    // Un domaine peut servir une page sans liens exploitables : on tente le
    // suivant plutôt que d'abandonner la fiche.
    if (found.size === 0) continue;
    const languages = new Set<string>();
    for (const set of found.values()) for (const language of set) languages.add(language);
    const ordered = [...found.keys()].sort((a, b) => a - b);
    const seasons: Array<Record<string, unknown>> = [];
    let latestSeason = 0;
    let latestEpisode = 0;
    for (const number of ordered) {
      const seasonLanguages = [...(found.get(number) ?? languages)];
      // Les numéros d'épisodes sont les mêmes d'une langue à l'autre : on lit
      // la version VOSTFR quand elle existe, sinon la VF.
      const spoken = seasonLanguages.includes("VOSTFR") ? "vostfr" : "vf";
      const seasonPage = await fetchText(`${origin}/catalogue/${encodeURIComponent(slug)}/saison${number}/${spoken}`, {
        headers: ANIME_SAMA_HEADERS, redirect: "follow", timeoutMs: 12_000,
      });
      let numbers: number[] = [];
      const seasonText = seasonPage?.text ?? "";
      const match = seasonText ? /window\.__EPISODE_NUMBERS\s*=\s*(\[[^\]]*\])/.exec(seasonText) : null;
      if (match) {
        try {
          const parsed = JSON.parse(match[1]);
          if (Array.isArray(parsed)) {
            numbers = parsed.map(Number).filter((value) => Number.isSafeInteger(value) && value > 0);
          }
        } catch { /* liste illisible */ }
      }
      // Ancien format Anime-Sama (`eps1 = ["lien:…", …]`) : un élément par
      // épisode, les numéros sont la position dans le tableau.
      if (numbers.length === 0 && seasonText) {
        const legacy = /(?:var\s+)?eps\d*\s*=\s*\[([\s\S]*?)\]/.exec(seasonText);
        if (legacy) {
          try {
            const parsed = JSON.parse(`[${legacy[1]}]`);
            if (Array.isArray(parsed) && parsed.length > 0) {
              numbers = parsed.map((_, index) => index + 1);
            }
          } catch { /* liste illisible */ }
        }
      }
      if (numbers.length === 0 && fallbackSeason === number && fallbackEpisode && fallbackEpisode > 0) {
        numbers = Array.from({ length: fallbackEpisode }, (_, index) => index + 1);
      }
      if (numbers.length === 0) continue;
      numbers = [...new Set(numbers)].sort((a, b) => a - b);
      const hasVf = seasonLanguages.includes("VF");
      const hasVo = seasonLanguages.includes("VOSTFR");
      seasons.push({
        number,
        index: number - 1,
        name: `Saison ${number}`,
        titre: `Saison ${number}`,
        slug: `saison-${number}`,
        episodes: numbers.map((episode) => ({
          number: episode,
          absNumber: episode,
          titre: null,
          availableLanguages: [
            ...(hasVf ? ["vf"] : []),
            ...(hasVo ? ["vostfr"] : []),
          ],
          playersVf: hasVf ? ["anime-sama"] : [],
          playersVo: hasVo ? ["anime-sama"] : [],
        })),
      });
      latestSeason = number;
      latestEpisode = numbers[numbers.length - 1] ?? 0;
    }
    if (seasons.length === 0) return null;
    return {
      seasons,
      languages: [
        ...(languages.has("VOSTFR") ? ["vostfr"] : []),
        ...(languages.has("VF") ? ["vf"] : []),
      ],
      latestSeason,
      latestEpisode,
    };
  }
  return null;
}

let nextAnimeSamaNumero: number | null = null;

/** Découpage Anime-Sama déjà stocké sur une fiche (`seasons` → `AnimeSamaBuild`). */
function storedAnimeSamaBuild(document: CatalogueDocument): AnimeSamaBuild | null {
  const stored = Array.isArray(document.seasons) ? document.seasons : [];
  const seasons: AnimeSamaSeasonLike[] = [];
  const languages = new Set<string>();
  let latestSeason = 0;
  let latestEpisode = 0;
  for (const [position, raw] of stored.entries()) {
    const episodes = Array.isArray(raw.episodes) ? raw.episodes : [];
    if (episodes.length === 0) continue;
    const season = raw as unknown as AnimeSamaSeasonLike;
    seasons.push(season);
    const rawNumber = Number(season.number);
    const number = Number.isInteger(rawNumber) && rawNumber > 0
      ? rawNumber
      : Number(season.index) >= 0 ? Number(season.index) + 1 : position + 1;
    let seasonMax = 0;
    for (const episode of episodes as Array<Record<string, unknown>>) {
      const epNumber = Number(episode.number);
      if (Number.isInteger(epNumber) && epNumber > seasonMax) seasonMax = epNumber;
      for (const value of Array.isArray(episode.availableLanguages) ? episode.availableLanguages : []) {
        if (typeof value === "string" && value.trim()) languages.add(value.trim().toLowerCase());
      }
      for (const value of Array.isArray(episode.playersVf) ? episode.playersVf : []) {
        if (typeof value === "string" && value.trim()) languages.add("vf");
      }
      for (const value of Array.isArray(episode.playersVo) ? episode.playersVo : []) {
        if (typeof value === "string" && value.trim()) languages.add("vostfr");
      }
    }
    if (number > latestSeason) {
      latestSeason = number;
      latestEpisode = seasonMax;
    } else if (number === latestSeason) {
      latestEpisode = Math.max(latestEpisode, seasonMax);
    }
  }
  if (seasons.length === 0) return null;
  for (const value of [...(document.languages ?? []), ...(document.availableLanguages ?? [])]) {
    if (typeof value === "string" && value.trim()) languages.add(value.trim().toLowerCase());
  }
  return { seasons, languages: [...languages], latestSeason, latestEpisode };
}

/** Crée la fiche d'un animé vu sur Anime-Sama mais absent du catalogue. */
async function createAnimeSamaDocument(
  col: Awaited<ReturnType<typeof catalogueCollectionFor>>,
  matcher: CatalogueMatcher | null,
  entry: AnimeSamaNewEpisode,
): Promise<MatchDocument | null> {
  if (!matcher) return null;
  const existing = await col.findOne(
    { $or: [{ id: entry.slug }, { animeSamaSlug: entry.slug }] },
    { projection: { id: 1, title: 1, originalTitle: 1, titles: 1, synonyms: 1, franimeId: 1, animeSamaSlug: 1, year: 1, startDate: 1, affiche: 1, synopsis: 1, fromPlan: 1, seasons: 1 } },
  ).catch(() => null);
  if (existing) {
    matcher.register(existing as unknown as MatchDocument);
    return existing as unknown as MatchDocument;
  }
  let origin: string | null = null;
  try { origin = new URL(entry.url).origin; } catch { /* URL non absolue */ }
  const build = await fetchAnimeSamaSeasons(entry.slug, origin, Number(entry.saison) || undefined, entry.episode || undefined);
  if (!build) return null;
  if (nextAnimeSamaNumero === null) {
    const max = await col.findOne({ numero: { $gt: 0 } }, { projection: { numero: 1 }, sort: { numero: -1 } }).catch(() => null);
    nextAnimeSamaNumero = (Number(max?.numero) || 0) + 1;
  }
  const now = new Date();
  const sourceDoc = {
    id: entry.slug,
    numero: nextAnimeSamaNumero++,
    tmdbId: null,
    tmdbMatch: false,
    title: entry.title,
    originalTitle: null,
    titles: {},
    synonyms: [],
    synopsis: "",
    genres: ["Animation"],
    affiche: entry.affiche ?? null,
    afficheSmall: entry.affiche ?? null,
    banniere: null,
    format: "TV",
    year: null,
    startDate: null,
    rating: null,
    availableLanguages: build.languages,
    languages: build.languages,
    sources: ["anime-sama"],
    animeSamaSlug: entry.slug,
    seasons: build.seasons,
    seasonsCount: build.seasons.length,
    latestSeason: build.latestSeason,
    latestEpisode: build.latestEpisode || null,
    needsTmdbEnrichment: true,
    createdAt: now,
    updatedAt: now,
  } as unknown as AnimeSamaSourceDocument;

  // Rapprochement TMDB immédiat : la fiche rejoint sa fiche canonique
  // `tv-<tmdbId>` / `movie-<tmdbId>` si elle existe, sinon elle est créée
  // directement sous cet identifiant (le slug d'origine reste un alias via
  // `mergedFrom`). Sans correspondance fiable, la fiche locale est conservée.
  const enriched = await enrichAndMergeAnimeSama(col, {
    sourceDoc,
    slug: entry.slug,
    build,
    aliases: [entry.title],
    expectedYear: null,
    fallbackAffiche: entry.affiche ?? null,
  }).catch(() => null);
  if (!enriched) {
    await col.updateOne({ id: entry.slug }, { $setOnInsert: sourceDoc as never }, { upsert: true }).catch(() => undefined);
  }
  const finalId = enriched?.id || entry.slug;
  const saved = await col.findOne({ id: finalId }, {
    projection: { id: 1, title: 1, originalTitle: 1, titles: 1, synonyms: 1, franimeId: 1, animeSamaSlug: 1, year: 1, startDate: 1, affiche: 1, synopsis: 1, fromPlan: 1, seasons: 1 },
  }).catch(() => null);
  if (saved) matcher.register(saved as unknown as MatchDocument);
  return (saved ?? null) as MatchDocument | null;
}

const MAX_TMDB_REPAIR_PER_RUN = 30;
const TMDB_REPAIR_RETRY_MS = 6 * 60 * 60_000;

/**
 * Répare les fiches créées sans correspondance TMDB (`needsTmdbEnrichment`
 * ou `tmdbMatch: false`) : recherche par titre, enrichissement complet et
 * fusion dans la fiche canonique. Les échecs sont réessayés plus tard
 * (`tmdbEnrichmentTriedAt`), sans bloquer la veille.
 */
async function repairAnimeSamaTmdbDocuments(
  col: Awaited<ReturnType<typeof catalogueCollectionFor>>,
  errors: string[],
): Promise<number> {
  const retryBefore = new Date(Date.now() - TMDB_REPAIR_RETRY_MS);
  const documents = await col.find({
    $or: [{ needsTmdbEnrichment: true }, { tmdbMatch: false }],
    $and: [{
      $or: [
        { tmdbEnrichmentTriedAt: { $exists: false } },
        { tmdbEnrichmentTriedAt: null },
        { tmdbEnrichmentTriedAt: { $lt: retryBefore } },
      ],
    }],
  }, {
    projection: { miawSeasons: 0, adminOverride: 0 },
  }).sort({ tmdbEnrichmentAttempts: 1, numero: 1 }).limit(MAX_TMDB_REPAIR_PER_RUN).toArray().catch((error) => {
    errors.push(`Rapprochement TMDB : ${error instanceof Error ? error.message : String(error)}`);
    return [];
  });
  let repaired = 0;
  for (const document of documents) {
    let build = storedAnimeSamaBuild(document);
    const slug = String(document.animeSamaSlug || document.id || "").trim();
    if (!build && slug && !/^(?:tv|movie)-\d+$/i.test(slug)) {
      const fetched = await fetchAnimeSamaSeasons(slug, null).catch(() => null);
      if (fetched) build = fetched;
    }
    if (!build || !slug) continue;
    const result = await enrichAndMergeAnimeSama(col, {
      sourceDoc: document as unknown as AnimeSamaSourceDocument,
      slug,
      build,
      aliases: [
        document.title,
        document.originalTitle ?? "",
        ...Object.values(document.titles ?? {}),
      ].filter((value): value is string => typeof value === "string" && Boolean(value.trim())),
      expectedYear: Number(document.year) || null,
      fallbackAffiche: document.affiche ?? null,
    }).catch((error) => {
      errors.push(`TMDB ${document.id} : ${error instanceof Error ? error.message : String(error)}`);
      return null;
    });
    if (result?.matched) {
      repaired += 1;
      console.log(`[veille] TMDB ${result.merged ? "fusionné" : "rattaché"} : ${document.id} → ${result.id}`);
    } else if (!result) {
      errors.push(`TMDB ${document.id} : fusion impossible.`);
    }
  }
  return repaired;
}

/**
 * Parcourt une page du catalogue public Anime-Sama et crée les fiches
 * d'animés encore inconnues (borné par passe pour rester léger).
 */
async function scanAnimeSamaCataloguePage(
  col: Awaited<ReturnType<typeof catalogueCollectionFor>>,
  matcher: CatalogueMatcher | null,
  page: number,
): Promise<{ nextPage: number; created: number; examined: number } | null> {
  if (!matcher) return null;
  let html: string | null = null;
  let origin = ANIME_SAMA_ORIGINS[0]!;
  for (const candidate of ANIME_SAMA_ORIGINS) {
    const response = await fetchText(`${candidate}/catalogue?page=${page}`, {
      headers: ANIME_SAMA_HEADERS, redirect: "follow", timeoutMs: 12_000,
    });
    if (response?.ok && /catalogue\//.test(response.text)) {
      html = response.text;
      origin = candidate;
      break;
    }
  }
  if (!html) return { nextPage: 1, created: 0, examined: 0 };
  const cards: Array<{ slug: string; title: string; image: string | null }> = [];
  for (const [, card] of html.matchAll(/<div class="shrink-0 catalog-card card-base">([\s\S]*?)<\/a>\s*<\/div>/g)) {
    const slug = /<a href="\/catalogue\/([^"/]+)\/"/.exec(card)?.[1];
    const rawTitle = /<div class="card-title">([\s\S]*?)<\/div>/.exec(card)?.[1];
    const rawImage = /<img class="card-image"\s*src="([^"]*)"/.exec(card)?.[1];
    if (!slug || !rawTitle) continue;
    cards.push({
      slug,
      title: decodeEntities(rawTitle),
      image: rawImage ? decodeEntities(rawImage) : null,
    });
  }
  if (cards.length === 0) return { nextPage: 1, created: 0, examined: 0 };
  let created = 0;
  let deferred = 0;
  for (const card of cards) {
    if (matcher.findAnimeSama(card.title, card.slug)) continue;
    if (created >= MAX_ANIME_SAMA_CREATE) {
      deferred += 1;
      continue;
    }
    const entry: AnimeSamaNewEpisode = {
      key: "",
      slug: card.slug,
      title: card.title,
      saison: "",
      episode: 0,
      language: "vostfr",
      airsAt: new Date().toISOString(),
      day: "",
      time: null,
      affiche: card.image,
      animeId: null,
      catalogueTitle: null,
      url: `${origin}/catalogue/${card.slug}`,
    };
    const document = await createAnimeSamaDocument(col, matcher, entry).catch(() => null);
    if (document?.id) created += 1;
  }
  return { nextPage: deferred > 0 ? page : page >= 400 ? 1 : page + 1, created, examined: cards.length };
}

/** Champs de fraîcheur Franime à poser sur une fiche appariée. */
function franimeFreshnessFields(entry: FranimeAnime, build: FranimeSeasonBuild): Record<string, unknown> {
  const vo = Number(entry.updatedDate) || 0;
  const vf = Number(entry.updatedDateVF) || 0;
  const fields: Record<string, unknown> = {};
  if (vo > 0) fields.franimeUpdatedAt = new Date(vo);
  if (vf > 0) fields.franimeUpdatedAtVf = new Date(vf);
  if (build.latestSeason !== null) fields.latestSeason = build.latestSeason;
  if (build.latestEpisode !== null) fields.latestEpisode = build.latestEpisode;
  if (build.latestEpisodeTitle !== null) fields.latestEpisodeTitle = build.latestEpisodeTitle;
  const newest = Math.max(vo, vf);
  if (newest > 0) fields.contentUpdatedAt = new Date(newest);
  return fields;
}

/* -------------------------------------------------------------------------- */
/* Passe de veille                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Écrit le calendrier des sorties dans la collection `calendriers` : un
 * document par jour, `vo` et `vf`, avec l'affiche de la série (jamais l'image
 * de l'épisode) et le lien de la fiche.
 */
type StoredSeason = {
  number?: number;
  index?: number;
  titre?: string;
  name?: string;
  slug?: string;
  absStart?: number | null;
  episodes?: Array<{ number?: number; absNumber?: number | null }>;
};

/**
 * Nom de série, de saison et numéro d'épisode **tels que le site les affiche**,
 * à partir de la fiche du catalogue et non du planning brut de la source :
 * - le titre est celui de la fiche (`title`) ;
 * - la saison se lit dans `seasons[].number` / `index` / `titre`, et son nom
 *   est celui du catalogue (« Saison 2 », « Arc 3 »…) ;
 * - le numéro d'épisode devient le numéro **absolu** de la série, celui que
 *   montre la fiche (One Piece : 1084, pas le 7 de la saison en cours).
 * Faute de fiche, on rend les valeurs de la source, nettoyées.
 */
async function catalogueNaming(
  document: { id?: string; seasons?: StoredSeason[] } | undefined,
  entry: CalendarSourceEntry,
  cache: Map<string, StoredSeason[]>,
): Promise<{ saison: string; episode: string }> {
  const fallback = {
    saison: (entry.saison ?? "").trim(),
    // Franime envoie parfois « 0 » pour « prochain épisode annoncé ».
    episode: entry.episode && entry.episode !== "0" ? entry.episode.trim() : "",
  };
  const id = document?.id;
  if (!id) return fallback;

  let seasons = cache.get(id);
  if (!seasons) {
    const stored = (document as { seasons?: StoredSeason[] }).seasons;
    seasons = Array.isArray(stored) ? stored : [];
    cache.set(id, seasons);
  }
  if (seasons.length === 0) return fallback;

  // Numéro de saison de la source (1 par défaut) et de l'épisode dans celle-ci.
  const wantedSeason = Number(fallback.saison) || 1;
  const wantedEpisode = Number(fallback.episode);
  const season =
    seasons.find((item) => Number(item.number) === wantedSeason) ??
    seasons.find((item) => Number(item.index) + 1 === wantedSeason) ??
    seasons[0];
  if (!season) return fallback;

  const seasonNumber = Number(season.number) || Number(season.index) + 1 || wantedSeason;
  const seasonLabel = String(season.name ?? season.titre ?? "").trim() || `Saison ${seasonNumber}`;
  const episodes = Array.isArray(season.episodes) ? season.episodes : [];

  if (Number.isFinite(wantedEpisode) && wantedEpisode > 0) {
    const found = episodes.find((item) => Number(item.number) === wantedEpisode)
      ?? episodes.find((item) => Number(item.absNumber) === wantedEpisode);
    const absolute = Number(found?.absNumber);
    if (Number.isFinite(absolute) && absolute > 0 && Number(found?.number) !== absolute) {
      // Épisode trouvé : son numéro absolu est celui de la fiche.
      return { saison: seasonLabel, episode: String(absolute) };
    }
    if (found) return { saison: seasonLabel, episode: String(Number(found.number) || wantedEpisode) };
  }

  // Épisode encore inconnu du catalogue (diffusion à venir) : on extrapose à
  // partir du début absolu de la saison, pour rester dans la numérotation de
  // la série (la saison 1 démarre au début absolu de la série).
  const absStart = Number(season.absStart);
  const first = Number(episodes[0]?.absNumber);
  const start = Number.isFinite(absStart) && absStart > 0 ? absStart : first;
  if (Number.isFinite(start) && start > 0 && Number.isFinite(wantedEpisode) && wantedEpisode > 0) {
    return { saison: seasonLabel, episode: String(start + wantedEpisode - 1) };
  }
  return { saison: seasonLabel, episode: fallback.episode };
}

async function writeCalendar(
  db: Db,
  col: Awaited<ReturnType<typeof catalogueCollectionFor>>,
  entries: CalendarSourceEntry[],
): Promise<number> {
  const calendar = db.collection<Record<string, unknown>>(COLLECTIONS.calendar);

  // Affichage : la fiche du catalogue (affiche, genres, synopsis) est la
  // référence ; les sources ne fournissent que le planning.
  const titles = [...new Set(entries.map((entry) => entry.title))];
  const projection = { id: 1, title: 1, originalTitle: 1, titles: 1, affiche: 1, afficheSmall: 1, banniere: 1, genres: 1, synopsis: 1, seasons: 1 };
  const documents = await col.find({ title: { $in: titles } }, { projection }).toArray();
  type PosterDocument = (typeof documents)[number];
  const byTitle = new Map<string, PosterDocument>();
  for (const document of documents) byTitle.set(document.title.trim().toLowerCase(), document);
  // Repli : les sources écrivent parfois le titre autrement (« Black Clover »
  // chez Franime, « Black Clover (2017) » au catalogue) — titre approché.
  for (const entry of entries) {
    const key = entry.title.trim().toLowerCase();
    if (byTitle.has(key)) continue;
    const found = await col
      .findOne(
        { $or: [{ title: new RegExp(`^${escapeRegex(entry.title.trim())}`, "i") }, { originalTitle: new RegExp(`^${escapeRegex(entry.title.trim())}$`, "i") }] },
        { projection },
      )
      .catch(() => null);
    if (found) byTitle.set(key, found);
  }
  // Fiche sans titre : on retrouve la source par le titre original.
  for (const entry of entries) {
    const key = entry.title.trim().toLowerCase();
    if (byTitle.has(key)) continue;
    const found = await col
      .findOne({ originalTitle: new RegExp(`^${escapeRegex(entry.title.trim())}$`, "i") }, { projection })
      .catch(() => null);
    if (found) byTitle.set(key, found);
  }

  const FRENCH = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
  const grouped = new Map<string, { vo: Array<Record<string, unknown>>; vf: Array<Record<string, unknown>> }>();
  for (const day of FRENCH) grouped.set(day, { vo: [], vf: [] });

  // Saisons de chaque fiche, lues une seule fois pour toute la passe : c'est
  // elles qui donnent le nom de la saison et le numéro d'épisode du site.
  const seasonsCache = new Map<string, StoredSeason[]>();

  const seen = new Set<string>();
  for (const entry of entries) {
    const bucket = grouped.get(entry.day);
    if (!bucket) continue;
    const document = byTitle.get(entry.title.trim().toLowerCase());
    const key = `${entry.day}:${entry.language}:${document?.id ?? entry.title}:${entry.saison ?? ""}:${entry.episode ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const [hours, minutes] = (entry.time ?? "").split(":").map((value) => Number(value));

    // La source ne dit pas toujours la saison (le planning Anime-Sama la perd
    // souvent en VF) et donne des numéros relatifs à leur découpage : on les
    // relit dans la fiche du catalogue, seule référence du site.
    const naming = await catalogueNaming(document, entry, seasonsCache);
    bucket[entry.language].push({
      _id: key,
      animeId: document?.id ?? null,
      // Titre : celui du catalogue, sinon celui de la source (des fiches
      // importées ont un titre vide).
      titre: document?.title?.trim() || entry.title,
      // Affiche de la série : c'est elle que montrent le calendrier et les
      // cartes, jamais une image d'épisode.
      affiche: document?.affiche ?? document?.afficheSmall ?? "",
      banniere: document?.banniere ?? "",
      genre: document?.genres ?? [],
      synopsis: document?.synopsis ?? "",
      saison: naming.saison,
      episode: naming.episode,
      heures: Number.isFinite(hours) ? hours : null,
      minutes: Number.isFinite(minutes) ? minutes : null,
      sources: [entry.source],
      lien: entry.url ?? "",
      airsAt: entry.airsAt,
    });
  }

  // Fusion : on n'écrase jamais une entrée d'une autre source, on la complète.
  const labels = new Map(FRENCH.map((day) => [day, `${day[0].toUpperCase()}${day.slice(1)}`]));
  const syncedAt = new Date();
  let written = 0;
  for (const [day, bucket] of grouped) {
    const values = {
      jour: labels.get(day) ?? day,
      vo: bucket.vo,
      vf: bucket.vf,
      source: "veille",
      syncedAt,
    };
    // Pas de `$set` dans un upsert : MongoDB refuse alors les opérateurs de
    // mise à jour mêlés à la création du document. On remplace la ligne du
    // jour, entièrement recalculée à chaque passe.
    await calendar.replaceOne(
      { jour: { $regex: `^${day}$`, $options: "i" } },
      values,
      { upsert: true },
    );
    written += bucket.vo.length + bucket.vf.length;
  }
  return written;
}

export type WatchRunResult = {
  catalogueSync?: { inserted: number; enriched: number; newEpisodes: number; failures: number };
  ranAt: string;
  franimeChanged: boolean;
  franimeFetched: boolean;
  animeSamaFetched: boolean;
  miawCatalogueFetched: boolean;
  miawCatalogueCount: number;
  refreshed: Array<{ id: string; titre: string }>;
  newAnimeSama: AnimeSamaNewEpisode[];
  /** Fiches créées depuis le catalogue public Anime-Sama. */
  animeSamaCatalogueCreated?: number;
  mangaWatch?: MangaWatchResult;
  /** Fiches Anime-Sama rattachées ou fusionnées à une fiche TMDB. */
  tmdbRepaired?: number;
  /** Nombre d'entrées écrites dans le calendrier des sorties. */
  calendarEntries: number;
  /** Fiches récentes vérifiées auprès des providers. */
  availabilityChecked?: { checked: number; available: number; empty: number; unknown: number };
  /** Résultat de la synchronisation TVmaze (séries). */
  tvmazeSync?: { processed: number; errors: string[] };
  errors: string[];
  durationMs: number;
};

/**
 * Une passe complète : lire les sources catalogue/planning, mettre à jour la fraîcheur des
 * fiches touchées, réécrire leurs saisons/épisodes, relever les nouveautés
 * Anime-Sama. Ne jette jamais : les erreurs sont rendues dans le résultat.
 */
export async function runWatch(db: Db, options: { refreshLimit?: number } = {}): Promise<WatchRunResult> {
  const startedAt = Date.now();
  const errors: string[] = [];
  const result: WatchRunResult = {
    ranAt: new Date().toISOString(),
    franimeChanged: false,
    franimeFetched: false,
    animeSamaFetched: false,
    miawCatalogueFetched: false,
    miawCatalogueCount: 0,
    refreshed: [],
    newAnimeSama: [],
    calendarEntries: 0,
    errors,
    durationMs: 0,
  };
  const state = (await getFreshnessState(db)) ?? null;
  // La veille manga a son propre lot tournant; elle tourne en parallèle pour
  // ne pas ralentir la synchronisation des animés et des films.
  const mangaWatchTask = import("./mangas")
    .then(({ refreshMangaWatch }) => refreshMangaWatch(state?.mangaScanCursor ?? 0))
    .catch((error) => {
      errors.push(`Veille mangas : ${error instanceof Error ? error.message : String(error)}`);
      return null;
    });
  const col = await catalogueCollectionFor(db);
  const calendarEntries: CalendarSourceEntry[] = [];
  try {
    const { syncHomeTitles } = await import("./miaw-plan");
    result.catalogueSync = await syncHomeTitles();
    if (result.catalogueSync?.failures) errors.push(result.catalogueSync.failures + " séries à revérifier.");
  } catch { errors.push("Synchronisation des nouveautés indisponible."); }
  // Vérifie les sources des fiches fraîchement ajoutées : une fiche sans flux
  // est marquée « vide » et retirée des listes avant d'être proposée.
  try {
    const { verifyFreshAvailability } = await import("./availability-check");
    // Sur Render, la veille partage les ressources du service avec le lecteur.
    // Conserver les mêmes vérifications, mais éviter trois recherches lourdes concurrentes.
    result.availabilityChecked = await verifyFreshAvailability({ limit: 6, concurrency: process.env.RENDER === "true" ? 1 : 3 });
  } catch (error) {
    errors.push(`Disponibilité des nouveautés : ${error instanceof Error ? error.message : String(error)}`);
  }
  // Répare les fiches Anime-Sama sans correspondance TMDB avant de construire
  // l'index : les doublons fusionnés disparaissent ainsi tout de suite des
  // correspondances (et leurs anciennes URL restent résolues par `mergedFrom`).
  try {
    result.tmdbRepaired = await repairAnimeSamaTmdbDocuments(col, errors);
  } catch (error) {
    errors.push(`Rapprochement TMDB : ${error instanceof Error ? error.message : String(error)}`);
  }
  // L'index est construit après la synchro Miaw et les réparations TMDB pour
  // voir aussi les fiches qu'elles viennent de créer ou fusionner.
  const matcher = await buildCatalogueMatcher(col).catch((error) => {
    errors.push(`Index du catalogue indisponible : ${error instanceof Error ? error.message : String(error)}`);
    return null;
  });

  // --- TVmaze (séries live‑action) -------------------------------------------
  result.tvmazeSync = await syncTvmazeNewEpisodes(db, 7).catch((e) => {
    errors.push(`TVmaze sync : ${e instanceof Error ? e.message : String(e)}`);
    return { processed: 0, errors: [] } as { processed: number; errors: string[] };
  });

  // --- Franime ------------------------------------------------------------
  const snapshot = await fetchFranimeSnapshot();
  if (!snapshot) {
    errors.push("Franime : catalogue injoignable.");
  } else {
    result.franimeFetched = true;
    const previous = state?.franimeDates ?? {};
    const changed: number[] = [];
    const nextDates: Record<string, number> = {};
    for (const [id, entry] of snapshot.animes) {
      const vo = Number(entry.updatedDate) || 0;
      const vf = Number(entry.updatedDateVF) || 0;
      nextDates[String(id)] = Math.max(vo, vf);
      const before = previous[String(id)] ?? 0;
      if (Math.max(vo, vf) > before) changed.push(id);
    }
    const isFirstRun = !state?.franimeFingerprint;
    const changedSet = new Set(changed);
    result.franimeChanged = !isFirstRun && changed.length > 0;
    const refreshLimit = Math.max(1, options.refreshLimit ?? MAX_REFRESH_PER_RUN);

    // 1. Fraîcheur + rattachement au catalogue.
    //    Les fiches créées depuis le plan Miaw n'ont pas de `franimeId` : on
    //    les retrouve par leurs titres (index `matcher`) et on y attache le
    //    découpage Franime. Seules les fiches nouvelles ou dont la date a
    //    bougé sont réécrites, pour ne pas marteler Mongo à chaque passe.
    const baseOps: Array<{ updateOne: { filter: Record<string, unknown>; update: Record<string, unknown> } }> = [];
    const pendingSeasons: Array<{ franimeId: number; entry: FranimeAnime; matched: MatchDocument; changed: boolean }> = [];
    // Rapprochement en deux passes : d'abord les titres (fiable), puis les
    // liens `franimeId` existants encore plausibles. Un ancien lien erroné ne
    // peut donc plus bloquer la bonne entrée, et une fiche n'est réécrite que
    // par une seule entrée Franime par passe (les homonymes ne s'écrasent
    // plus).
    const claimed = new Map<string, number>();
    const matchedByEntry = new Map<number, MatchDocument>();
    for (const [id, entry] of snapshot.animes) {
      const matched = matcher?.findFranimeByTitle(entry) ?? null;
      if (!matched) continue;
      const owner = claimed.get(matched.id);
      if (owner !== undefined && owner !== id) continue;
      claimed.set(matched.id, id);
      matchedByEntry.set(id, matched);
    }
    for (const [id, entry] of snapshot.animes) {
      if (matchedByEntry.has(id)) continue;
      const direct = matcher?.findDirectFranime(entry) ?? null;
      if (!direct) continue;
      const owner = claimed.get(direct.id);
      if (owner !== undefined && owner !== id) continue;
      claimed.set(direct.id, id);
      matchedByEntry.set(id, direct);
    }
    // Nettoie les liens hérités manifestement faux (année très éloignée ou
    // aucun mot de titre en commun) qui n'ont trouvé aucune entrée valide.
    const staleLinks = (matcher?.franimeDocuments() ?? []).filter((doc) => {
      if (claimed.has(doc.id)) return false;
      const franimeId = Number(doc.franimeId);
      const entry = Number.isFinite(franimeId) ? snapshot.animes.get(franimeId) : undefined;
      return !entry || !matcher!.isCredibleFranimeLink(doc, entry);
    });
    if (staleLinks.length > 0) {
      await col.updateMany(
        { id: { $in: staleLinks.map((doc) => doc.id) } },
        {
          $unset: {
            franimeId: "",
            franimeUpdatedAt: "",
            franimeUpdatedAtVf: "",
            episodesUpdatedAt: "",
            seasons: "",
            seasonsCount: "",
            latestSeason: "",
            latestEpisode: "",
            latestEpisodeTitle: "",
          },
          $pull: { sources: "franime" },
        } as never,
      ).catch(() => undefined);
    }
    for (const [id, entry] of snapshot.animes) {
      const changedEntry = isFirstRun || changedSet.has(id);
      const matched = matchedByEntry.get(id) ?? null;
      if (!matched) continue;
      const alreadyLinked = Number(matched.franimeId) === id;
      const reassigned = Number(matched.franimeId) > 0 && !alreadyLinked;
      if (!changedEntry && alreadyLinked) continue;
      const build = buildFranimeSeasons(entry);
      const fields = {
        franimeId: id,
        ...franimeFreshnessFields(entry, build),
      } as Record<string, unknown>;
      if (!matched.synopsis && entry.description?.trim()) fields.synopsis = entry.description.trim();
      if (!matched.affiche) {
        const poster = entry.affiche_small ?? entry.affiche ?? null;
        if (poster) {
          fields.affiche = poster;
          fields.afficheSmall = poster;
        }
      }
      baseOps.push({
        updateOne: {
          filter: { id: matched.id },
          update: { $set: fields, $addToSet: { sources: "franime" } },
        },
      });
      pendingSeasons.push({ franimeId: id, entry, matched, changed: changedEntry || reassigned });
    }
    for (let index = 0; index < baseOps.length; index += 200) {
      await col.bulkWrite(baseOps.slice(index, index + 200) as Parameters<typeof col.bulkWrite>[0], { ordered: false }).catch(() => undefined);
    }

    // 2. Saisons/épisodes Franime : les animés qui viennent de bouger d'abord,
    //    puis les fiches du plan encore vides de découpage (rattrapage
    //    progressif, borné par passe).
    pendingSeasons.sort((a, b) => Number(b.changed) - Number(a.changed));
    let refreshedCount = 0;
    for (const item of pendingSeasons) {
      if (refreshedCount >= refreshLimit) break;
      const needsSeasons = item.changed || item.matched.fromPlan || !item.matched.seasons?.length;
      if (!needsSeasons) continue;
      const build = buildFranimeSeasons(item.entry);
      if (build.stored.length === 0 && Object.keys(build.copies).length === 0) continue;
      const fields: Record<string, unknown> = {
        franimeId: item.franimeId,
        ...franimeFreshnessFields(item.entry, build),
        episodesUpdatedAt: new Date(),
      };
      if (build.stored.length > 0) {
        fields.seasons = build.stored;
        fields.seasonsCount = build.stored.length;
      }
      // Les copies de saisons alimentent aussi `miawSeasons`, que la fiche
      // fusionne avec les saisons TMDB : c'est ce qui rend visibles les
      // épisodes Franime absents de TMDB (et leurs langues disponibles).
      for (const [key, copy] of Object.entries(build.copies)) {
        fields[`miawSeasons.${key}`] = copy;
      }
      await col.updateOne(
        { id: item.matched.id },
        { $set: fields, $addToSet: { sources: "franime" } },
      ).catch(() => undefined);
      result.refreshed.push({ id: item.matched.id, titre: item.matched.title?.trim() || item.entry.title || "" });
      refreshedCount += 1;
    }
    clearAnimeCaches();

    await saveState(db, {
      franimeFingerprint: snapshot.fingerprint,
      franimeFetchedAt: snapshot.fetchedAt,
      franimeDates: nextDates,
    });
  }

  // --- Anime-Sama ---------------------------------------------------------
  const planning = await fetchAnimeSamaPlanning();
  if (!planning) {
    errors.push("Anime-Sama : planning injoignable.");
  } else {
    result.animeSamaFetched = true;
    const seen = { ...(state?.animeSamaSeen ?? {}) };
    const fresh = planning.filter(entry => Date.parse(entry.airsAt) <= Date.now() && seen[entry.key] !== entry.airsAt);
    for (const entry of fresh.filter(item => !item.episode).slice(-20)) {
      entry.episode = await animeSamaEpisodeCount(entry.url);
    }
    // Correspondance avec le catalogue : titre normalisé, slug Anime-Sama ou
    // titre original (les fiches du plan Miaw n'ont pas toujours le même
    // libellé que la source).
    for (const entry of planning) {
      const document = matcher?.findAnimeSama(entry.title, entry.slug) ?? null;
      if (document) {
        entry.animeId = document.id;
        entry.catalogueTitle = document.title ?? entry.title;
      }
    }
    // Les nouveautés orphelines créent leur fiche : sans cela un animé diffusé
    // sur Anime-Sama mais absent du plan Miaw n'existait jamais sur le site.
    let createdAnimeSama = 0;
    const seenSlugs = new Set<string>();
    for (const entry of fresh) {
      if (entry.animeId || seenSlugs.has(entry.slug) || createdAnimeSama >= MAX_ANIME_SAMA_CREATE) continue;
      seenSlugs.add(entry.slug);
      const document = await createAnimeSamaDocument(col, matcher, entry).catch(() => null);
      if (!document?.id) continue;
      createdAnimeSama += 1;
      for (const sibling of planning) {
        if (sibling.slug === entry.slug && !sibling.animeId) {
          sibling.animeId = document.id;
          sibling.catalogueTitle = document.title ?? sibling.title;
        }
      }
    }

    // Écriture : l'épisode vu prend sa place sur la fiche, avec l'heure de
    // diffusion. C'est ce champ que lit `getRecentEpisodes`.
    const now = new Date();
    const freshIds = [...new Set(fresh.map((entry) => entry.animeId).filter((id): id is string => Boolean(id)))];
    const freshDocs = freshIds.length > 0
      ? await col.find(
          { id: { $in: freshIds } },
          { projection: { id: 1, franimeId: 1 } },
        ).toArray().catch(() => [])
      : [];
    // Fiches créées uniquement depuis Anime-Sama (id = slug, pas de TMDB ni
    // Franime) : leurs saisons stockées doivent suivre les nouveaux épisodes,
    // sinon la fiche (et donc le lecteur) ne connaît pas l'épisode annoncé.
    const animeSamaOnlyIds = new Set(
      freshDocs
        .filter((doc) => !/^(?:tv|movie)-\d+$/i.test(String(doc.id)) && !Number(doc.franimeId))
        .map((doc) => String(doc.id)),
    );
    const seasonRefresh = new Map<string, AnimeSamaNewEpisode>();
    for (const entry of fresh) {
      if (!entry.animeId || entry.episode <= 0) continue;
      const airedAt = Date.parse(entry.airsAt);
      const stamp = Number.isFinite(airedAt) ? new Date(airedAt) : now;
      await col.updateOne(
        { id: entry.animeId },
        {
          $set: {
            [`animeSamaEpisodes.${entry.key}`]: {
              episode: entry.episode,
              airsAt: entry.airsAt,
              checkedAt: now.toISOString(),
            },
            animeSamaSlug: entry.slug,
          },
          $max: {
            animeSamaUpdatedAt: stamp,
            contentUpdatedAt: stamp,
          },
          $addToSet: { sources: "anime-sama" },
        },
      ).catch(() => undefined);
      if (animeSamaOnlyIds.has(entry.animeId) && !seasonRefresh.has(entry.animeId)) {
        seasonRefresh.set(entry.animeId, entry);
      }
    }
    for (const [documentId, entry] of seasonRefresh) {
      let origin: string | null = null;
      try { origin = new URL(entry.url).origin; } catch { /* URL relative */ }
      const build = await fetchAnimeSamaSeasons(
        entry.slug,
        origin,
        Number(entry.saison) || undefined,
        entry.episode || undefined,
      ).catch(() => null);
      if (!build) continue;
      await col.updateOne(
        { id: documentId },
        {
          $set: {
            seasons: build.seasons,
            seasonsCount: build.seasons.length,
            latestSeason: build.latestSeason,
            latestEpisode: build.latestEpisode || null,
            availableLanguages: build.languages,
            languages: build.languages,
            genres: ["Animation"],
            updatedAt: now,
          },
          $addToSet: { sources: "anime-sama" },
        },
      ).catch(() => undefined);
    }

    result.newAnimeSama = fresh;
    // Le planning sert aussi au calendrier des sorties.
    for (const entry of planning) {
      calendarEntries.push({
        source: "anime-sama",
        title: entry.title,
        day: entry.day,
        language: entry.language === "vf" ? "vf" : "vo",
        saison: entry.saison || null,
        episode: entry.episode > 0 ? String(entry.episode) : null,
        time: entry.time,
        airsAt: entry.airsAt,
        url: entry.url,
      });
    }
    for (const entry of fresh) if (entry.episode && entry.animeId) seen[entry.key] = entry.airsAt;
    // Purge : on ne garde que les clés encore au planning.
    const alive = new Set(planning.map((entry) => entry.key));
    for (const key of Object.keys(seen)) if (!alive.has(key)) delete seen[key];
    await saveState(db, { animeSamaFetchedAt: new Date(), animeSamaSeen: seen });
  }

  // --- Catalogue Anime-Sama : fiches d'animés encore absentes -------------
  try {
    const page = Number(state?.animeSamaCataloguePage) >= 1 ? Number(state?.animeSamaCataloguePage) : 1;
    const scan = await scanAnimeSamaCataloguePage(col, matcher, page);
    if (scan) {
      result.animeSamaCatalogueCreated = scan.created;
      await saveState(db, { animeSamaCataloguePage: scan.nextPage, animeSamaCatalogueAt: new Date() });
    }
  } catch (error) {
    errors.push(`Catalogue Anime-Sama : ${error instanceof Error ? error.message : String(error)}`);
  }

  // --- Calendrier des sorties (Franime + Anime-Sama) ----------------------
  const franimeCalendar = await fetchFranimeCalendar();
  if (!franimeCalendar) {
    errors.push("Calendrier Franime : source injoignable.");
  } else {
    calendarEntries.push(...franimeCalendar);
  }
  if (calendarEntries.length > 0) {
    try {
      result.calendarEntries = await writeCalendar(db, col, calendarEntries);
    } catch (error) {
      // Un échec du calendrier ne doit pas masquer le reste : on journalise
      // et on continue, la passe suivante réessaiera.
      console.error("[veille] calendrier :", error);
      errors.push("Calendrier : écriture impossible.");
    }
  }

  // --- Miaw : rafraîchir le catalogue (sitemap) -----------------------------
  try {
    const miawCount = state?.miawCatalogueFetchedAt && Date.now() - new Date(state.miawCatalogueFetchedAt).getTime() < 24 * 3600000
      ? null : await refreshMiawCatalogue();
    if (miawCount === null) {
      result.miawCatalogueCount = state?.miawCatalogueCount ?? 0;
    } else if (miawCount > 0) {
      result.miawCatalogueFetched = true;
      result.miawCatalogueCount = miawCount;
      await saveState(db, { miawCatalogueFetchedAt: new Date(), miawCatalogueCount: miawCount });
      console.log(`[veille] catalogue Miaw : ${miawCount} fiche(s) vérifiée(s).`);
    } else {
      errors.push("Catalogue Miaw : aucune fiche reçue, dernière copie conservée.");
    }
  } catch (error) {
    errors.push(`Miaw catalogue : ${error instanceof Error ? error.message : String(error)}`);
  }

  // --- Calendrier disponible : régénération en arrière-plan (throttled) -----
  // Lourd (~45 min) : on lance sans attendre pour ne pas bloquer la passe.
  void refreshCalendarAvailable().catch((error) => {
    console.error("[veille] calendrier disponible :", error instanceof Error ? error.message : error);
  });

  const mangaWatch = await mangaWatchTask;
  if (mangaWatch) {
    result.mangaWatch = mangaWatch;
    if (mangaWatch.error) errors.push(mangaWatch.error);
    await saveState(db, {
      mangaScanCursor: mangaWatch.nextCursor,
      mangaWatchAt: new Date(),
      mangaWatch: { ...mangaWatch, ...(mangaWatch.error ? { error: mangaWatch.error } : { error: null }) },
      ...(mangaWatch.catalogueRefreshed ? { mangaCatalogueFetchedAt: new Date() } : {}),
    }).catch((error) => {
      errors.push(`Veille mangas : état non enregistré (${error instanceof Error ? error.message : String(error)}).`);
    });
  }

  clearAnimeCaches();
  result.durationMs = Date.now() - startedAt;
  result.tvmazeSync = await syncTvmazeNewEpisodes(db, 7).catch((e) => ({
    processed: 0,
    errors: [e instanceof Error ? e.message : String(e)],
  }));
  await saveState(db, {
    lastRunAt: new Date(),
    lastRunMs: result.durationMs,
    lastError: errors.length > 0 ? errors.join(" · ") : null,
    lastRefreshed: result.refreshed.length,
    lastRefreshedTitles: result.refreshed.map((entry) => entry.titre).slice(0, 20),
  });
  return result;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/* -------------------------------------------------------------------------- */
/* Boucle de fond (serveur Node de `next start`)                              */
/* -------------------------------------------------------------------------- */

type LoopCache = { timer: NodeJS.Timeout | null; running: boolean; last: WatchRunResult | null };
declare global {
  // eslint-disable-next-line no-var
  var __animevisionWatch: LoopCache | undefined;
}

/** Intervalle en minutes (`VEILLE_MINUTES`, 10 par défaut, 0 = désactivé). */
export function watchIntervalMinutes(): number {
  const raw = Number(process.env.VEILLE_MINUTES ?? "10");
  return Number.isFinite(raw) && raw >= 0 ? raw : 10;
}

/**
 * Démarre la veille en tâche de fond, une fois par processus. Désactivée par
 * `VEILLE_AUTO=0` (le cron `scripts/veille.mjs` prend alors le relais).
 */
/**
 * Démarre la veille depuis le serveur : appelé au premier accès à MongoDB
 * (`mongodb.ts`), ce qui évite de charger `mongodb` depuis l'instrumentation
 * (bundle séparé, qui ne connaît pas les modules Node comme `net`).
 */
export function ensureWatchLoop(): void {
  try {
    startWatchLoop();
  } catch (error) {
    console.error("[veille] démarrage impossible :", error);
  }
}

export function startWatchLoop(): void {
  if (process.env.VEILLE_AUTO === "0") return;
  const minutes = watchIntervalMinutes();
  if (minutes <= 0) return;
  if (globalThis.__animevisionWatch?.timer) return;
  const cache: LoopCache = globalThis.__animevisionWatch ?? { timer: null, running: false, last: null };
  globalThis.__animevisionWatch = cache;

  const tick = async () => {
    if (cache.running) return;
    cache.running = true;
    try {
      const { getDb } = await import("./mongodb");
      cache.last = await runWatch(await getDb());
      console.log(
        `[veille] ${cache.last.refreshed.length} fiche(s) mise(s) à jour, `
        + `${cache.last.newAnimeSama.length} nouveauté(s) Anime-Sama, `
        + `${cache.last.miawCatalogueCount} fiche(s) Miaw vérifiée(s), `
        + `${cache.last.mangaWatch?.catalogueAdded ?? 0} manga(s) ajouté(s), ${cache.last.mangaWatch?.checked ?? 0} version(s) manga vérifiée(s), `
        + `${Math.round(cache.last.durationMs / 1000)} s`,
      );
    } catch (error) {
      console.error("[veille] passe impossible :", error);
    } finally {
      cache.running = false;
    }
  };

  cache.timer = setInterval(() => void tick(), minutes * 60_000);
  cache.timer.unref?.();
  // Première passe peu après le démarrage, sans bloquer le serveur.
  setTimeout(() => void tick(), 20_000).unref?.();
}

/* -------------------------------------------------------------------------- */
/* Hors serveur (script `npm run veille`)                                     */
/* -------------------------------------------------------------------------- */

/** Ouvre une connexion Mongo hors du serveur (script `npm run veille`). */
export async function openWatchClient(): Promise<{ client: import("mongodb").MongoClient; db: Db }> {
  const uri = serverEnv("MONGODB_URI");
  if (!uri) throw new Error("MONGODB_URI absent de .env.local.");
  const { MongoClient } = await import("mongodb");
  const client = new MongoClient(uri);
  await client.connect();
  return { client, db: client.db(process.env.MONGODB_DB || "animevision") };
}
