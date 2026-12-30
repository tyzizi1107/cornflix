/**
 * Les scans (mangas) publiés par Anime-Sama.
 *
 * Le catalogue et les pages de lecture viennent d'Anime-Sama : la liste des
 * œuvres est lue dans son sitemap (qui contient les URLs `/catalogue/<slug>/scan…`),
 * les chapitres et les pages sont demandés à ses endpoints `/s2/scans/…`.
 *
 * Les métadonnées des scans (titre, synopsis, affiche, bannière, genres, année,
 * note) sont synchronisées avec la collection `catalogue` (fiche existante,
 * overrides admin compris), sinon avec TMDB, et conservées dans `mangas`.
 * Anime-Sama ne sert que de repli quand aucune fiche catalogue/TMDB n'existe.
 *
 * Les réponses sont mises en cache en mémoire et dans Mongo (`veille`) pour ne
 * pas refaire les 26 requêtes du catalogue à chaque visite.
 */

import { gunzipSync, gzipSync } from "node:zlib";

import type { AnimeSummary } from "./anime-types";
import { fetchTmdbDetails } from "./anime-sama-tmdb";
import { summaryFromDocument, type CatalogueDocument } from "./catalogue-db";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "./mongodb";
import { fetchText } from "./http";
import { selectMangaVariant, isColorMangaVariant, isMonochromeMangaVariant, type MangaLanguage, type MangaEntry, type MangaInfo, type MangaScanMeta, type MangaVariant, type MangaWatchResult, type MangaSweepState } from "./mangas-types";
import { newlyDetectedChapters, mergeMangaCatalogue, mangaWatchBatch, mangaWatchTargets, collectMangaSitemaps, mangaCataloguePageCount, createMangaSweep, advanceMangaSweep, parseMangaChapterCounts, parseMangaChapterNumber } from "./manga-source-data";
import { MANGA_SCAN_ORIGIN, mangaTmdbPoster } from "./manga-pages";
export { selectMangaVariant } from "./mangas-types";
import { imageUrl, localeParams, tmdbCached, type MediaType } from "./tmdb";
import { TMDB_OVERVIEW_FALLBACK, tmdbOverview } from "./tmdb-overview";
import { normalizeTitle } from "./title-search";
import { logSyncTitles, syncEvent, syncStep } from "./sync-progress";

export type { MangaLanguage, MangaEntry, MangaInfo, MangaScanMeta, MangaVariant } from "./mangas-types";

const SITE = MANGA_SCAN_ORIGIN;
/** Au-delà de ce délai, la liste en cache est servie immédiatement et rafraîchie en arrière-plan. */
const LIST_REFRESH_TTL = 30 * 60 * 1000;
const LIST_RETRY_AFTER = 3 * 60 * 1000;
const SCAN_RETRY_AFTER = 90_000;
/** Les chapitres changent rarement : le cache est servi tout de suite puis rafraîchi en fond. */
const SCAN_META_REFRESH_AFTER = 10 * 60 * 1000;
const MANGA_INFO_MEMORY_TTL = 10 * 60 * 1000;
const MANGA_INFO_STORE_TTL = 7 * 24 * 60 * 60 * 1000;
const LIST_DOC_ID = "mangas-catalogue-v5";
const LIST_ENCODING = "gzip-json-v1";

type CardMeta = { titre: string; affiche: string | null; scanLike: boolean };

type CacheEntry<T> = { at: number; value: T };

let listCache: CacheEntry<MangaEntry[]> | null = null;
type MangaCatalogueRefresh = {
  refreshed: boolean;
  count: number;
  added: number;
  addedSlugs?: string[];
  addedEntries?: Array<{ slug: string; titre: string }>;
  error?: string;
};
let listRefreshInflight: Promise<MangaCatalogueRefresh> | null = null;
let listLastAttempt = 0;
let listLastStoreCheck = 0;
const scanLastFailure = new Map<string, number>();
let mangaWatchInflight: Promise<MangaWatchResult> | null = null;
const scanMetaCache = new Map<string, CacheEntry<MangaScanMeta>>();
const scanMetaInflight = new Map<string, Promise<MangaScanMeta | null>>();
/** Entrées dont les métadonnées catalogue/TMDB/Anime-Sama ont déjà été appliquées. */
const hydratedEntries = new WeakSet<MangaEntry>();
const mangaInfoCache = new Map<string, CacheEntry<MangaInfo>>();
const mangaInfoInflight = new Map<string, Promise<MangaInfo>>();

type CatalogueIndexRecord = {
  summary: AnimeSummary;
  tmdbId: number | null;
  mediaType: MediaType | null;
  popularite: number;
};

type StoredMangaInfo = {
  _id: string;
  slug?: string;
  info?: MangaInfo;
  updatedAt?: Date;
  checkedAt?: Date;
};

type StoredMangaInfoRecord = {
  info: MangaInfo;
  checkedAt: number;
};

type StoredScanMeta = {
  _id: string;
  slug: string;
  variant: string;
  lang: string;
  meta: MangaScanMeta;
  lastChapterAddedAt?: Date;
  updatedAt: Date;
  checkedAt: Date;
};

let enrichmentRun: Promise<void> | null = null;

function decodeHtml(value: string): string {
  const named: Record<string, string> = {
    amp: "&",
    quot: '"',
    apos: "'",
    lt: "<",
    gt: ">",
    nbsp: " ",
  };
  return value.replace(/&(#x?[\da-f]+|[a-z]+);/gi, (full, code: string) => {
    if (code.startsWith("#")) {
      const number = code[1]?.toLowerCase() === "x" ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
      return Number.isFinite(number) ? String.fromCodePoint(number) : full;
    }
    return named[code.toLowerCase()] ?? full;
  });
}

function prettifySlug(slug: string): string {
  return slug
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((word, index) => {
      if (index > 0 && /^(de|du|des|la|le|les|et|a|au|aux|en|the|of|to|in|no|vs)$/i.test(word)) return word.toLowerCase();
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

function variantLabel(key: string): string {
  if (key === "scan") return "Scans";
  const suffix = key.replace(/^scan[_-]?/i, "").replace(/[-_]+/g, " ").trim();
  if (!suffix) return "Scans";
  return suffix
    .split(" ")
    .map((word, index) => {
      if (index > 0 && /^(et|de|du|des|la|le|les|of|the|a|to|in)$/i.test(word)) return word.toLowerCase();
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

function langLabel(code: string): string {
  if (code === "vf") return "VF";
  if (code === "va") return "VA";
  if (code === "vo") return "VO";
  if (code === "vostfr") return "VOSTFR";
  return code.toUpperCase();
}

function thumbUrl(raw: string | undefined, slug: string): string {
  if (raw) {
    try {
      const url = new URL(raw);
      const base = url.pathname.split("/").pop()?.replace(/\.[a-z0-9]+$/i, "");
      if (base && /(?:^|\.)(?:raw\.githubusercontent\.com|cdn\.jsdelivr\.net)$/i.test(url.hostname)) {
        return `https://cdn.jsdelivr.net/gh/Anime-Sama/IMG@img/contenu/thumb/${base}.webp`;
      }
      return raw;
    } catch {
      // URL invalide : on retombe sur le nom du slug.
    }
  }
  return `https://cdn.jsdelivr.net/gh/Anime-Sama/IMG@img/contenu/thumb/${slug}.webp`;
}

function parseSitemap(xml: string): Map<string, Map<string, Set<string>>> {
  const works = new Map<string, Map<string, Set<string>>>();
  for (const match of xml.matchAll(/<loc>\s*(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]+?))\s*<\/loc>/gi)) {
    const raw = decodeHtml((match[1] ?? match[2] ?? "").trim());
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    const segments = url.pathname.split("/").filter(Boolean).map((segment) => {
      try {
        return decodeURIComponent(segment).toLowerCase();
      } catch {
        return segment.toLowerCase();
      }
    });
    if (segments[0] !== "catalogue" || segments.length < 4) continue;
    const slug = segments[1];
    if (!slug || !/^[a-z0-9._-]{1,180}$/.test(slug)) continue;
    const variantIndex = segments.findIndex((segment, index) => index >= 2 && /^scan(?:[_-]|$)/i.test(segment));
    if (variantIndex < 0) continue;
    const variant = segments[variantIndex]!;
    if (!/^[a-z0-9._-]+$/i.test(variant)) continue;
    const lang = segments.slice(variantIndex + 1).find((segment) => /^(vf|va|vo|vostfr)$/i.test(segment));
    if (!lang) continue;
    let variants = works.get(slug);
    if (!variants) {
      variants = new Map();
      works.set(slug, variants);
    }
    let langs = variants.get(variant);
    if (!langs) {
      langs = new Set();
      variants.set(variant, langs);
    }
    langs.add(lang);
  }
  return works;
}

// Une limitation explicite de la source suspend les nouvelles requêtes manga
// pendant un court délai; les copies déjà disponibles restent lisibles.
let mangaRateLimitedUntil = 0;
let mangaAccessStatus: number | null = null;
async function fetchMangaSource(url: string, options: Parameters<typeof fetchText>[1]) {
  if (Date.now() < mangaRateLimitedUntil) return null;
  const response = await fetchText(url, options);
  if (response?.status === 429 || response?.status === 403) {
    mangaRateLimitedUntil = Date.now() + 120_000;
    mangaAccessStatus = response.status;
  }
  return response;
}

async function fetchSitemap() {
  const options = { timeoutMs: 20_000, headers: { Accept: "application/xml,text/xml,*/*" }, redirect: "follow" as const };
  return collectMangaSitemaps(`${SITE}/sitemap.xml`, async (url) => {
    const response = await fetchMangaSource(url, options);
    return response?.ok ? response : null;
  }, (xml) => [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]+?))\s*<\/loc>/gi)]
    .map((match) => decodeHtml((match[1] ?? match[2] ?? "").trim())));
}

function readHtmlAttribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  const value = match?.[1] ?? match?.[2] ?? match?.[3];
  return value == null ? undefined : decodeHtml(value);
}

function parseCards(html: string, cards: Map<string, CardMeta>, filteredScans = false) {
  const matches = [...html.matchAll(/<div\b[^>]*>/gi)].filter((match) => {
    const classes = readHtmlAttribute(match[0], "class")?.split(/\s+/) ?? [];
    return classes.includes("as-carte") && classes.includes("as-carte-oeuvre");
  });
  let parsed = 0;
  for (let i = 0; i < matches.length; i++) {
    const current = matches[i]!;
    const chunk = html.slice(current.index, matches[i + 1]?.index ?? html.length);
    const rawUrl = readHtmlAttribute(current[0], "data-url") ?? readHtmlAttribute(chunk, "data-url");
    if (!rawUrl) continue;
    const slug = /(?:^|\/)catalogue\/([a-z0-9._-]{1,180})(?:\/|$)/i.exec(rawUrl)?.[1]?.toLowerCase();
    if (!slug) continue;
    const titre = (readHtmlAttribute(current[0], "data-nom") ?? readHtmlAttribute(chunk, "data-nom") ?? "").replace(/\s+/g, " ").trim() || prettifySlug(slug);
    const rawImage = readHtmlAttribute(current[0], "data-img") ?? readHtmlAttribute(chunk, "data-img");
    const scanLike = filteredScans || /as-badge-(?:scan|webtoon)\b/i.test(chunk);
    parsed++;
    cards.set(slug, { titre, affiche: thumbUrl(rawImage, slug), scanLike });
  }
  return parsed;
}

async function mapLimit<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await task(items[index]!);
    }
  });
  await Promise.all(workers);
  return results;
}

async function fetchFragmentPage(page: number): Promise<{ liste?: string; total?: number } | null> {
  // `type[]=Scans` renvoie les œuvres qui ont au moins un scan ou un webtoon
  // La taille et le nombre de pages sont déterminés par la réponse de la source.
  const response = await fetchMangaSource(`${SITE}/catalogue/fragment.php?type%5B%5D=Scans&page=${page}`, {
    timeoutMs: 12_000,
    headers: { Accept: "application/json" },
    redirect: "follow",
  });
  if (!response?.ok) return null;
  try {
    return JSON.parse(response.text) as { liste?: string; total?: number };
  } catch {
    return null;
  }
}

async function fetchCatalogueCards() {
  const cards = new Map<string, CardMeta>();
  const first = await fetchFragmentPage(1).catch(() => null);
  if (typeof first?.liste !== "string") return { cards, pages: 0, expectedPages: null, failed: 1 };
  const pageSize = parseCards(first.liste, cards, true);
  const expectedPages = mangaCataloguePageCount(first.total, pageSize);
  if (expectedPages === null) return { cards, pages: 1, expectedPages, failed: 1 };
  let pages = 1;
  let failed = 0;
  const pageNumbers = Array.from({ length: expectedPages - 1 }, (_, index) => index + 2);
  const results = await mapLimit(pageNumbers, 3, (page) => fetchFragmentPage(page).catch(() => null));
  for (const result of results) {
    if (typeof result?.liste === "string" && parseCards(result.liste, cards, true) > 0) pages++;
    else failed++;
  }
  if (cards.size < Number(first.total) && !failed) failed++;
  return { cards, pages, expectedPages, failed };
}

/* -------------------------------------------------------------------------- */
/* Métadonnées : catalogue CornFlix puis TMDB                                 */
/* -------------------------------------------------------------------------- */

function normalizeKey(value: unknown): string {
  return typeof value === "string" ? normalizeTitle(value) : "";
}

function usableSynopsis(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || text === TMDB_OVERVIEW_FALLBACK) return null;
  return text;
}

function catalogueRecordFromDocument(doc: CatalogueDocument): CatalogueIndexRecord | null {
  const summary = summaryFromDocument(doc);
  if (!summary.id) return null;
  const tmdbId = Number(doc.tmdbId) > 0 ? Number(doc.tmdbId) : null;
  const mediaType: MediaType | null = tmdbId
    ? (/^movie-/i.test(doc.id) || summary.type === "film" ? "movie" : "tv")
    : null;
  return { summary, tmdbId, mediaType, popularite: Number(doc.popularite) || 0 };
}

function catalogueRecordRank(record: CatalogueIndexRecord): number {
  let rank = 0;
  if (record.summary.type === "anime") rank += 100;
  if (record.tmdbId) rank += 10;
  if (record.summary.affiche) rank += 5;
  if (usableSynopsis(record.summary.synopsis)) rank += 5;
  rank += Math.min(30, Math.log10(record.popularite + 1) * 10);
  return rank;
}

const CATALOGUE_PROJECTION = {
  _id: 0,
  id: 1,
  numero: 1,
  title: 1,
  originalTitle: 1,
  titles: 1,
  synonyms: 1,
  genres: 1,
  synopsis: 1,
  affiche: 1,
  afficheSmall: 1,
  banniere: 1,
  format: 1,
  rating: 1,
  tmdbRating: 1,
  tmdbId: 1,
  popularite: 1,
  startDate: 1,
  year: 1,
  mediaType: 1,
  animeSamaSlug: 1,
  adminOverride: 1,
} as const;

function isAnimationCatalogueDoc(doc: CatalogueDocument): boolean {
  if (typeof doc.animeSamaSlug === "string" && doc.animeSamaSlug.trim()) return true;
  return (doc.genres ?? []).some((genre) => /^(animation|animé|anime)$/i.test(String(genre)));
}

function bestCatalogueRecord(docs: CatalogueDocument[]): CatalogueIndexRecord | null {
  const records = docs
    .filter(isAnimationCatalogueDoc)
    .map(catalogueRecordFromDocument)
    .filter((record): record is CatalogueIndexRecord => Boolean(record));
  if (!records.length) return null;
  return records.sort((a, b) => catalogueRecordRank(b) - catalogueRecordRank(a))[0]!;
}

/**
 * Recherche ciblée dans le catalogue (index `animeSamaSlug`, `title`,
 * `originalTitle`, `titles.fr`) au lieu de charger les 4 000 fiches animées :
 * le chargement complet de l'index prenait plusieurs dizaines de secondes.
 */
async function findCatalogueRecordBySlugOrTitle(
  slug: string,
  titles: string[],
): Promise<CatalogueIndexRecord | null> {
  try {
    const db = await getDb();
    const collection = scopedCollection<CatalogueDocument>(db, COLLECTIONS.catalogue, KINDS.anime);
    const direct = await collection.findOne(
      { animeSamaSlug: slug.trim().toLowerCase(), adminRemoved: { $ne: true } },
      { projection: CATALOGUE_PROJECTION },
    );
    const directRecord = direct ? catalogueRecordFromDocument(direct) : null;
    if (directRecord && isAnimationCatalogueDoc(direct)) return directRecord;

    const uniqueTitles = [...new Set(titles.map((title) => title.trim()).filter(Boolean))].slice(0, 8);
    if (!uniqueTitles.length) return null;
    for (const field of ["title", "originalTitle", "titles.fr"] as const) {
      const docs = await collection
        .find({ [field]: { $in: uniqueTitles }, adminRemoved: { $ne: true } }, { projection: CATALOGUE_PROJECTION })
        .limit(8)
        .toArray();
      const record = bestCatalogueRecord(docs);
      if (record) return record;
    }
  } catch {
    // Sans base, TMDB et Anime-Sama restent disponibles.
  }
  return null;
}

async function findCatalogueRecordByTmdb(
  tmdbId: number,
  mediaType: MediaType,
): Promise<CatalogueIndexRecord | null> {
  try {
    const db = await getDb();
    const docs = await scopedCollection<CatalogueDocument>(db, COLLECTIONS.catalogue, KINDS.anime)
      .find({ tmdbId, adminRemoved: { $ne: true } }, { projection: CATALOGUE_PROJECTION })
      .limit(5)
      .toArray();
    const records = docs
      .filter(isAnimationCatalogueDoc)
      .map(catalogueRecordFromDocument)
      .filter((record): record is CatalogueIndexRecord => Boolean(record));
    return records.find((record) => record.mediaType === mediaType) ?? records[0] ?? null;
  } catch {
    return null;
  }
}

function infoFromCatalogueRecord(record: CatalogueIndexRecord): MangaInfo {
  const summary = record.summary;
  const year = /^(\d{4})/.exec(summary.date ?? "")?.[1];
  return {
    titre: summary.titre?.trim() || null,
    synopsis: usableSynopsis(summary.synopsis),
    affiche: summary.affiche || null,
    banniere: summary.banniere || null,
    genres: Array.isArray(summary.genres) ? summary.genres : [],
    year: year ? Number(year) : null,
    score: Number(summary.score) > 0 ? Number(summary.score) : null,
    tmdbId: record.tmdbId,
    mediaType: record.mediaType,
    catalogueId: summary.id || null,
    catalogueType: summary.type === "film" ? "film" : summary.type === "anime" ? "anime" : "serie",
    source: "db",
  };
}

function infoFromAnimeSama(entry: MangaEntry, meta?: MangaScanMeta | null): MangaInfo {
  return {
    titre: meta?.titre?.trim() || entry.titre?.trim() || null,
    synopsis: meta?.synopsis?.trim() || null,
    affiche: entry.affiche || meta?.affiche || null,
    banniere: null,
    genres: [],
    year: null,
    score: null,
    tmdbId: null,
    mediaType: null,
    catalogueId: null,
    catalogueType: null,
    source: "anime-sama",
  };
}

function infoTitles(entry: MangaEntry, meta?: MangaScanMeta | null): string[] {
  const titles: string[] = [];
  const seen = new Set<string>();
  const add = (value: unknown) => {
    const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
    const key = normalizeKey(text);
    if (!text || !key || seen.has(key)) return;
    seen.add(key);
    titles.push(text);
  };
  add(entry.titre);
  add(entry.titreScan);
  add(meta?.titre);
  if (meta?.oeuvre) add(meta.oeuvre.trim());
  for (const value of [...titles]) {
    const withoutParentheses = value.replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim();
    add(withoutParentheses);
  }
  return titles;
}

function applyInfoToEntry(entry: MangaEntry, info: MangaInfo): void {
  entry.info = info;
  hydratedEntries.add(entry);
  if (info.source === "anime-sama") return;
  if (!entry.titreScan) entry.titreScan = entry.titre;
  if (info.titre) entry.titre = info.titre;
  if (info.affiche) entry.affiche = info.affiche;
}

function applyInfoToCachedEntry(slug: string, info: MangaInfo): void {
  if (!listCache) return;
  const entry = listCache.value.find((item) => item.slug === slug);
  if (!entry) return;
  applyInfoToEntry(entry, info);
  scheduleStoredListWrite();
}

async function readStoredMangaInfo(slug: string): Promise<CacheEntry<MangaInfo> | null> {
  try {
    const db = await getDb();
    const doc = await scopedCollection<StoredMangaInfo>(db, COLLECTIONS.mangas, KINDS.manga).findOne({ _id: slug });
    if (!doc?.info) return null;
    const at = new Date(doc.checkedAt ?? doc.updatedAt ?? 0).getTime();
    if (!Number.isFinite(at) || at <= 0) return null;
    return { at, value: doc.info };
  } catch {
    return null;
  }
}

async function readStoredMangaInfoMap(): Promise<Map<string, StoredMangaInfoRecord>> {
  const map = new Map<string, StoredMangaInfoRecord>();
  try {
    const db = await getDb();
    const docs = await scopedCollection<StoredMangaInfo>(db, COLLECTIONS.mangas, KINDS.manga)
      .find({}, { projection: { _id: 1, info: 1, checkedAt: 1, updatedAt: 1 } })
      .toArray();
    for (const doc of docs) {
      if (!doc.info) continue;
      const at = new Date(doc.checkedAt ?? doc.updatedAt ?? 0).getTime();
      if (!Number.isFinite(at) || at <= 0) continue;
      map.set(doc._id, { info: doc.info, checkedAt: at });
    }
  } catch {
    // Sans base : les fiches catalogue et TMDB restent utilisables à la demande.
  }
  return map;
}

async function persistMangaInfo(slug: string, info: MangaInfo): Promise<void> {
  try {
    const db = await getDb();
    const now = new Date();
    await scopedCollection<StoredMangaInfo>(db, COLLECTIONS.mangas, KINDS.manga).updateOne(
      { _id: slug },
      { $set: { slug, info, updatedAt: now, checkedAt: now } },
      { upsert: true },
    );
  } catch {
    // La persistance est facultative : le résultat reste en mémoire.
  }
}

const MANGA_TMDB_SEARCH_TTL = 12 * 60 * 60 * 1000;

type TmdbSearchItem = {
  id?: number;
  media_type?: string;
  name?: string;
  title?: string;
  original_name?: string;
  original_title?: string;
  genre_ids?: number[];
  original_language?: string;
  origin_country?: string[];
  popularity?: number;
};

type TmdbSearchResponse = { results?: TmdbSearchItem[] };

const TMDB_STOP_WORDS = new Set([
  "the", "and", "of", "a", "an", "to", "in", "on", "at", "for", "with",
  "le", "la", "les", "de", "des", "du", "un", "une", "et", "au", "aux",
  "no", "wa", "ga", "wo", "ni", "saison", "season",
]);

function titleTokens(value: string): Set<string> {
  return new Set(
    normalizeKey(value)
      .split(" ")
      .filter((token) => token.length >= 2 && !TMDB_STOP_WORDS.has(token)),
  );
}

/**
 * Rapprochement strict titre ↔ résultat TMDB : les titres de scans sont longs
 * et TMDB renvoie facilement un animé dont le titre n'est qu'un mot contenu
 * dans le titre du scan (« 30 Years Since the Prologue » ≠ « Prologue »).
 */
function strictTmdbTitleScore(expected: string, item: TmdbSearchItem): number {
  const wanted = normalizeKey(expected);
  if (!wanted) return 0;
  const wantedCompact = wanted.replaceAll(" ", "");
  const wantedTokens = titleTokens(expected);
  const wantedWords = wanted.split(" ").length;
  const names = [item.name, item.title, item.original_name, item.original_title]
    .map((value) => (typeof value === "string" ? value : ""))
    .filter(Boolean);
  let best = 0;
  for (const rawName of names) {
    const name = normalizeKey(rawName);
    if (!name) continue;
    const nameCompact = name.replaceAll(" ", "");
    if (name === wanted || nameCompact === wantedCompact) return 100;
    const nameTokens = titleTokens(rawName);
    const nameWords = name.split(" ").length;
    // Tous les mots significatifs du plus court titre se retrouvent dans
    // l'autre, avec au moins deux mots (« Demon Slayer » ⊂ « Demon Slayer:
    // Kimetsu no Yaiba », mais « Prologue » seul est refusé).
    const smaller = wantedTokens.size <= nameTokens.size ? wantedTokens : nameTokens;
    const larger = wantedTokens.size <= nameTokens.size ? nameTokens : wantedTokens;
    if (
      smaller.size >= 2
      && [...smaller].every((token) => larger.has(token))
      && (wantedTokens.size >= 2 || nameTokens.size >= 2)
    ) {
      best = Math.max(best, 82);
      continue;
    }
    for (const [a, b, wordsA, wordsB] of [
      [wanted, name, wantedWords, nameWords] as const,
      [wantedCompact, nameCompact, wantedWords, nameWords] as const,
    ]) {
      const shorter = a.length <= b.length ? a : b;
      const longer = a.length <= b.length ? b : a;
      const shorterWords = a.length <= b.length ? wordsA : wordsB;
      if (shorter.length < 4 || !longer.includes(shorter)) continue;
      const ratio = shorter.length / Math.max(1, longer.length);
      if ((shorterWords >= 2 && ratio >= 0.45) || (shorter.length >= 6 && ratio >= 0.7)) {
        best = Math.max(best, 80);
      }
    }
  }
  return best;
}

type TmdbCandidate = { mediaType: MediaType; tmdbId: number; titleScore: number; score: number };

function tmdbCandidateFromItem(item: TmdbSearchItem, expected: string): TmdbCandidate | null {
  const mediaType = item.media_type === "movie" ? "movie" : item.media_type === "tv" ? "tv" : null;
  const tmdbId = Number(item.id);
  if (!mediaType || !Number.isSafeInteger(tmdbId) || tmdbId <= 0) return null;
  const animation = (item.genre_ids ?? []).includes(16);
  const japanese = item.original_language === "ja" || (item.origin_country ?? []).includes("JP");
  // Écarte les homonymes live action : un scan n'a de métadonnées TMDB que
  // sur une fiche animée.
  if (!animation && !japanese) return null;
  const titleScore = strictTmdbTitleScore(expected, item);
  if (titleScore < 80) return null;
  let score = titleScore;
  if (animation) score += 8;
  if (japanese) score += 5;
  if (mediaType === "tv") score += 3;
  score += Math.min(5, Math.log10((Number(item.popularity) || 0) + 1) * 2);
  return { mediaType, tmdbId, titleScore, score };
}

async function findStrictTmdbMatch(
  titles: string[],
): Promise<{ mediaType: MediaType; tmdbId: number } | null> {
  let best: TmdbCandidate | null = null;
  for (const alias of titles) {
    for (const language of ["en-US", "fr-FR"]) {
      const data = await tmdbCached<TmdbSearchResponse>(
        "/search/multi",
        { ...localeParams(language), query: alias, page: 1 },
        MANGA_TMDB_SEARCH_TTL,
      ).catch(() => null);
      const results = Array.isArray(data?.results) ? data.results : [];
      for (const item of results) {
        const candidate = tmdbCandidateFromItem(item, alias);
        if (!candidate) continue;
        if (
          !best
          || candidate.titleScore > best.titleScore
          || (candidate.titleScore === best.titleScore && candidate.score > best.score)
        ) {
          best = candidate;
        }
      }
      if (best?.titleScore === 100) return { mediaType: best.mediaType, tmdbId: best.tmdbId };
    }
    // Premier alias suffisant : inutile d'explorer les variantes suivantes.
    if (best) return { mediaType: best.mediaType, tmdbId: best.tmdbId };
  }
  return best ? { mediaType: best.mediaType, tmdbId: best.tmdbId } : null;
}

async function resolveTmdbInfo(titles: string[]): Promise<MangaInfo | null> {
  const match = await findStrictTmdbMatch(titles);
  if (!match) return null;
  const details = await fetchTmdbDetails(match.mediaType, match.tmdbId).catch(() => null);
  if (!details) return null;
  const genres = details.genres.length ? details.genres : [];
  if (!genres.some((genre) => /animation/i.test(genre))) return null;
  const dbRecord = await findCatalogueRecordByTmdb(match.tmdbId, match.mediaType);
  const catalogue = dbRecord ? infoFromCatalogueRecord(dbRecord) : null;
  const overview = await tmdbOverview(match.mediaType, match.tmdbId).catch(() => null);
  const year = /^(\d{4})/.exec(details.date ?? "")?.[1];
  return {
    titre: details.title?.trim() || null,
    synopsis: usableSynopsis(overview?.synopsis),
    affiche: overview?.affiche ?? imageUrl(details.posterPath, "w500"),
    banniere: overview?.banniere ?? imageUrl(details.backdropPath, "w1280"),
    genres: overview?.genres?.length ? overview.genres : genres,
    year: year ? Number(year) : null,
    score: details.voteAverage > 0
      ? details.voteAverage
      : overview && overview.score > 0 ? overview.score : null,
    tmdbId: match.tmdbId,
    mediaType: match.mediaType,
    catalogueId: catalogue?.catalogueId ?? null,
    catalogueType: catalogue?.catalogueType ?? null,
    source: "tmdb",
  };
}

/**
 * Métadonnées d'un scan : fiche du catalogue (`catalogue`) d'abord, puis TMDB,
 * puis la fiche Anime-Sama. Le résultat est conservé en base (`mangas`) pour
 * que les visites suivantes n'aient plus à interroger TMDB.
 */
export async function resolveMangaInfo(entry: MangaEntry, meta?: MangaScanMeta | null): Promise<MangaInfo> {
  const slug = entry.slug;
  const now = Date.now();
  const cached = mangaInfoCache.get(slug);
  if (cached && now - cached.at < MANGA_INFO_MEMORY_TTL) {
    if (cached.value.source === "anime-sama" && meta) {
      const fresh = infoFromAnimeSama(entry, meta);
      mangaInfoCache.set(slug, { at: now, value: fresh });
      return fresh;
    }
    return cached.value;
  }
  const inflight = mangaInfoInflight.get(slug);
  if (inflight) return inflight;
  const promise = (async (): Promise<MangaInfo> => {
    // Les fiches déjà enrichies (catalogue ou TMDB) sont servies sans nouvelle
    // recherche. Un repli Anime-Sama seul est réessayé pour obtenir TMDB.
    if (entry.info && entry.info.source !== "anime-sama") {
      mangaInfoCache.set(slug, { at: Date.now(), value: entry.info });
      return entry.info;
    }
    const stored = await readStoredMangaInfo(slug);
    const storedMaxAge = stored?.value.source === "anime-sama" ? 24 * 60 * 60 * 1000 : MANGA_INFO_STORE_TTL;
    if (stored && Date.now() - stored.at < storedMaxAge) {
      const info = stored.value.source === "anime-sama" && meta
        ? infoFromAnimeSama(entry, meta)
        : stored.value;
      mangaInfoCache.set(slug, { at: Date.now(), value: info });
      applyInfoToCachedEntry(slug, info);
      return info;
    }
    const titles = infoTitles(entry, meta);
    const dbRecord = await findCatalogueRecordBySlugOrTitle(slug, titles);
    if (dbRecord) {
      const info = infoFromCatalogueRecord(dbRecord);
      mangaInfoCache.set(slug, { at: Date.now(), value: info });
      applyInfoToCachedEntry(slug, info);
      await persistMangaInfo(slug, info);
      return info;
    }
    const tmdbInfo = await resolveTmdbInfo(titles);
    if (tmdbInfo) {
      mangaInfoCache.set(slug, { at: Date.now(), value: tmdbInfo });
      applyInfoToCachedEntry(slug, tmdbInfo);
      await persistMangaInfo(slug, tmdbInfo);
      return tmdbInfo;
    }
    const fallback = infoFromAnimeSama(entry, meta);
    mangaInfoCache.set(slug, { at: Date.now(), value: fallback });
    applyInfoToCachedEntry(slug, fallback);
    await persistMangaInfo(slug, fallback);
    return fallback;
  })().finally(() => {
    mangaInfoInflight.delete(slug);
  });
  mangaInfoInflight.set(slug, promise);
  return promise;
}

/** Complète les anciennes fiches catalogue qui ne contiennent pas encore les vrais visuels TMDB. */
async function enrichKnownMangaInfo(entry: MangaEntry, info: MangaInfo): Promise<MangaInfo> {
  if (!info.tmdbId || !info.mediaType || (mangaTmdbPoster(info) && info.synopsis && info.genres?.length && info.year && info.score)) return info;
  const overview = await tmdbOverview(info.mediaType, info.tmdbId).catch(() => null);
  if (!overview) return info;
  const details = !info.year || !info.titre ? await fetchTmdbDetails(info.mediaType, info.tmdbId).catch(() => null) : null;
  const year = /^([0-9]{4})/.exec(details?.date ?? "")?.[1];
  const enriched: MangaInfo = {
    ...info,
    titre: info.titre || details?.title || null,
    affiche: overview.affiche || mangaTmdbPoster(info),
    banniere: overview.banniere || info.banniere,
    synopsis: usableSynopsis(overview.synopsis) || info.synopsis,
    genres: overview.genres.length ? overview.genres : info.genres,
    year: info.year || (year ? Number(year) : null),
    score: overview.score || info.score,
  };
  mangaInfoCache.set(entry.slug, { at: Date.now(), value: enriched });
  applyInfoToCachedEntry(entry.slug, enriched);
  await persistMangaInfo(entry.slug, enriched);
  return enriched;
}

/** Le rapprochement TMDB continue en arrière-plan si la fiche est encore à enrichir. */
export async function resolveMangaDisplayInfo(entry: MangaEntry, meta?: MangaScanMeta | null): Promise<MangaInfo> {
  const fallback = entry.info ?? infoFromAnimeSama(entry, meta);
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<MangaInfo>((resolve) => {
    timer = setTimeout(() => resolve(fallback), 3000);
  });
  return Promise.race([resolveMangaInfo(entry, meta).then(info => enrichKnownMangaInfo(entry, info)).catch(() => fallback), deadline]).finally(() => clearTimeout(timer));
}

async function buildMangas() {
  const [sitemap, catalogue] = await Promise.all([
    fetchSitemap().catch(() => ({ xml: "", documents: 0, failed: 1 })),
    fetchCatalogueCards().catch(() => ({ cards: new Map<string, CardMeta>(), pages: 0, expectedPages: null, failed: 1 })),
  ]);
  const { cards } = catalogue;
  const works = parseSitemap(sitemap.xml);
  const error = sitemap.failed || catalogue.failed
    ? "Inventaire Anime-Sama partiel : certaines pages ou sous-sitemaps sont indisponibles. Titres connus conservés."
    : undefined;
  syncEvent({ source: "mangas", action: error ? "warning" : "info", title: "Inventaire Anime-Sama", detail:
    `${catalogue.pages}/${catalogue.expectedPages ?? "?"} pages du catalogue · ${cards.size} titres filtrés · ${sitemap.documents} sitemap(s) · ${works.size} titres depuis le sitemap` });

  const slugs = new Set<string>(works.keys());
  for (const [slug, card] of cards) {
    if (card.scanLike) slugs.add(slug);
  }
  const entries: MangaEntry[] = [];
  for (const slug of slugs) {
    const card = cards.get(slug);
    const variantsMap = new Map(works.get(slug) ?? []);
    // Le sitemap d'Anime-Sama omet parfois le scan de base (ex. Solo Leveling,
    // qui n'y a que ses spin-offs) : le catalogue, lui, indique l'œuvre comme
    // scan/webtoon. On ajoute alors la version `/scan/vf/` par défaut.
    if (card?.scanLike && !variantsMap.has("scan") && ![...variantsMap.keys()].some((key) => {
      const candidate = { key, label: variantLabel(key) };
      return isColorMangaVariant(candidate) || isMonochromeMangaVariant(candidate);
    })) {
      variantsMap.set("scan", new Set(["vf"]));
    }
    if (!variantsMap.size) continue;
    const variants: MangaVariant[] = [...variantsMap.entries()]
      .map(([key, langs]) => ({
        key,
        label: variantLabel(key),
        langs: [...langs]
          .sort((a, b) => {
            const order = (code: string) => (code === "vf" ? 0 : code === "va" ? 1 : 2);
            return order(a) - order(b) || a.localeCompare(b);
          })
          .map((code): MangaLanguage => ({ code, label: langLabel(code) })),
      }))
      .sort((a, b) => {
        if (a.key === "scan") return -1;
        if (b.key === "scan") return 1;
        return a.label.localeCompare(b.label, "fr");
      });
    entries.push({
      slug,
      titre: card?.titre || prettifySlug(slug),
      affiche: card?.affiche ?? thumbUrl(undefined, slug),
      variants,
    });
  }
  entries.sort((a, b) => a.titre.localeCompare(b.titre, "fr", { sensitivity: "base", numeric: true }));
  return { entries, error };
}

/** Applique les métadonnées déjà persistées et retourne les fiches encore à résoudre. */
async function applyStoredMangaInfo(entries: MangaEntry[]): Promise<MangaEntry[]> {
  const storedInfo = await readStoredMangaInfoMap().catch(
    () => new Map<string, StoredMangaInfoRecord>(),
  );
  const now = Date.now();
  const pending: MangaEntry[] = [];
  for (const entry of entries) {
    if (hydratedEntries.has(entry)) continue;
    const stored = storedInfo.get(entry.slug);
    if (stored && now - stored.checkedAt < MANGA_INFO_STORE_TTL) {
      applyInfoToEntry(entry, stored.info);
    } else {
      pending.push(entry);
    }
  }
  return pending;
}

/**
 * Complète en arrière-plan les fiches qui n'ont pas encore de métadonnées
 * catalogue/TMDB (lecture groupée de `mangas`, puis recherche TMDB / repli
 * Anime-Sama), sans bloquer la page.
 */
function scheduleMangaInfoEnrichment(
  entries: MangaEntry[],
  preparedPending?: MangaEntry[],
): void {
  if (enrichmentRun) return;
  if (!preparedPending && entries.every((entry) => hydratedEntries.has(entry))) return;
  enrichmentRun = (async () => {
    let pending = preparedPending;
    if (!pending) {
      // Les fiches déjà persistées dans `mangas` sont appliquées d'un coup ;
      // seules les nouvelles œuvres passent par la recherche en ligne.
      pending = await applyStoredMangaInfo(listCache?.value ?? entries);
      if (listCache) await writeStoredList(listCache.value, listCache.at);
    }
    if (!pending.length) return;

    let cursor = 0;
    let sinceWrite = 0;
    const workers = Array.from({ length: Math.min(3, pending.length) }, async () => {
      while (cursor < pending.length) {
        const entry = pending[cursor++]!;
        if (hydratedEntries.has(entry)) continue;
        try {
          await resolveMangaInfo(entry);
        } catch {
          // Une fiche sans correspondance reste en repli Anime-Sama.
        }
        sinceWrite += 1;
        if (sinceWrite >= 25 && listCache) {
          sinceWrite = 0;
          await writeStoredList(listCache.value, listCache.at);
        }
      }
    });
    await Promise.all(workers);
    if (listCache) await writeStoredList(listCache.value, listCache.at);
  })().finally(() => {
    enrichmentRun = null;
  });
}

type StoredListDoc = {
  _id: string;
  at: number;
  encoding: string;
  data: string;
};

const THUMB_BASE = "https://cdn.jsdelivr.net/gh/Anime-Sama/IMG@img/contenu/thumb/";
const TMDB_POSTER_BASE = "https://image.tmdb.org/t/p/w500/";
type CompactMangaRow = [string, string, string, string, string, number, number?];

function encodeListAffiche(slug: string, affiche: string | null): string {
  if (!affiche) return "";
  if (affiche === `${THUMB_BASE}${slug}.webp`) return "";
  if (affiche.startsWith(TMDB_POSTER_BASE)) return `t:${affiche.slice(TMDB_POSTER_BASE.length)}`;
  return `u:${affiche}`;
}

function decodeListAffiche(slug: string, value: string): string {
  if (!value) return thumbUrl(undefined, slug);
  if (value.startsWith("t:")) return `${TMDB_POSTER_BASE}${value.slice(2)}`;
  if (value.startsWith("u:")) return value.slice(2);
  return value;
}

function encodeStoredList(items: MangaEntry[], at: number): Omit<StoredListDoc, "_id"> {
  const rows: CompactMangaRow[] = items.map((entry) => [
    entry.slug,
    entry.titre,
    encodeListAffiche(entry.slug, entry.affiche),
    entry.variants
      .map((variant) => `${variant.key}=${variant.langs.map((lang) => lang.code).join(",")}`)
      .join("|"),
    entry.titreScan ?? "",
    hydratedEntries.has(entry) ? 1 : 0,
    entry.addedAt,
  ]);
  return {
    at,
    encoding: LIST_ENCODING,
    data: gzipSync(Buffer.from(JSON.stringify(rows))).toString("base64"),
  };
}

function decodeStoredList(data: unknown): MangaEntry[] | null {
  if (typeof data !== "string" || !data) return null;
  try {
    const rows = JSON.parse(gunzipSync(Buffer.from(data, "base64")).toString("utf8")) as unknown;
    if (!Array.isArray(rows)) return null;
    const entries: MangaEntry[] = [];
    for (const raw of rows) {
      if (!Array.isArray(raw) || raw.length < 4) continue;
      const [slug, titre, affiche, variantsCode, titreScan, hydrated, addedAt] = raw as Partial<CompactMangaRow>;
      if (typeof slug !== "string" || typeof titre !== "string") continue;
      const variants: MangaVariant[] = String(variantsCode ?? "")
        .split("|")
        .filter(Boolean)
        .map((part) => {
          const separator = part.indexOf("=");
          const key = separator >= 0 ? part.slice(0, separator) : part;
          const codes = separator >= 0 ? part.slice(separator + 1) : "";
          return {
            key,
            label: variantLabel(key),
            langs: codes
              .split(",")
              .filter(Boolean)
              .map((code) => ({ code, label: langLabel(code) })),
          };
        })
        .filter((variant) => Boolean(variant.key) && variant.langs.length > 0);
      if (!variants.length) continue;
      const entry: MangaEntry = {
        slug,
        titre,
        ...(typeof titreScan === "string" && titreScan ? { titreScan } : {}),
        affiche: decodeListAffiche(slug, typeof affiche === "string" ? affiche : ""),
        variants,
        ...(typeof addedAt === "number" && addedAt > 0 ? { addedAt } : {}),
      };
      if (hydrated === 1) hydratedEntries.add(entry);
      entries.push(entry);
    }
    return entries.length ? entries : null;
  } catch {
    return null;
  }
}

async function readStoredList(): Promise<CacheEntry<MangaEntry[]> | null> {
  try {
    const db = await getDb();
    const doc = await scopedCollection<StoredListDoc>(db, COLLECTIONS.accueil, KINDS.veille).findOne({ _id: LIST_DOC_ID });
    if (!doc || doc.encoding !== LIST_ENCODING || !doc.data) return null;
    const value = decodeStoredList(doc.data);
    if (!value) return null;
    const at = Number(doc.at) || 0;
    // Anciens caches sans date d'ajout : considérer la date du cache comme date d'entrée.
    const fallback = at > 0 && at <= Date.now() ? at : Date.now();
    for (const entry of value) if (!entry.addedAt) entry.addedAt = fallback;
    return { at, value };
  } catch {
    return null;
  }
}

let listWriteQueue: Promise<void> = Promise.resolve();
let listWriteTimer: ReturnType<typeof setTimeout> | null = null;

function writeStoredList(items: MangaEntry[], at: number): Promise<void> {
  const payload = encodeStoredList(items, at);
  listWriteQueue = listWriteQueue
    .then(async () => {
      try {
        const db = await getDb();
        await scopedCollection<StoredListDoc>(db, COLLECTIONS.accueil, KINDS.veille)
          .updateOne({ _id: LIST_DOC_ID, $or: [{ at: { $lte: at } }, { at: { $exists: false } }] }, { $set: payload }, { upsert: true });
      } catch {
        // Le cache Mongo est facultatif : la liste reste en mémoire.
      }
    })
    .catch(() => undefined);
  return listWriteQueue;
}

/** Regroupe les écritures quand les fiches sont enrichies une par une. */
function scheduleStoredListWrite(): void {
  if (listWriteTimer) return;
  listWriteTimer = setTimeout(() => {
    listWriteTimer = null;
    if (listCache) void writeStoredList(listCache.value, listCache.at);
  }, 1200);
  listWriteTimer.unref?.();
}

/** Synchronisation sans destruction des données : un catalogue incomplet reste exploitable. */
async function refreshMangaCatalogue(force = false): Promise<MangaCatalogueRefresh> {
  if (listRefreshInflight) return listRefreshInflight;
  listRefreshInflight = (async () => {
    const stored = await readStoredList();
    listLastStoreCheck = Date.now();
    if (stored && (!listCache || stored.at > listCache.at)) listCache = stored;
    const previous = listCache?.value ?? [];
    const count = previous.length;
    const now = Date.now();
    if (!force && listCache && now - listCache.at < LIST_REFRESH_TTL) return { refreshed: false, count, added: 0 };
    if (!force && listLastAttempt && now - listLastAttempt < LIST_RETRY_AFTER) return { refreshed: false, count, added: 0 };
    listLastAttempt = now;
    syncStep("mangas", "Mangas : lecture du catalogue Anime-Sama");
    const inventory = await buildMangas().catch(() => ({ entries: [] as MangaEntry[], error: "Inventaire Anime-Sama indisponible." }));
    const built = inventory.entries;
    if (!built.length) {
      return { refreshed: false, count, added: 0, error: "Catalogue manga indisponible : dernière copie conservée." };
    }
    const known = new Set(previous.map((entry) => entry.slug));
    const newEntries = previous.length ? built.filter((entry) => !known.has(entry.slug)) : [];
    const addedSlugs = newEntries.map((entry) => entry.slug);
    const addedEntries = newEntries.map((entry) => ({ slug: entry.slug, titre: entry.titre }));
    const merged = mergeMangaCatalogue(previous, built, Date.now());
    for (const entry of merged) {
      if (entry.info) hydratedEntries.add(entry);
    }
    const pending = await applyStoredMangaInfo(merged);
    const at = Date.now();
    listCache = { at, value: merged };
    await writeStoredList(merged, at);
    if (pending.length) scheduleMangaInfoEnrichment(merged, pending);
    return { refreshed: true, count: merged.length, added: Math.max(0, merged.length - count), addedSlugs, addedEntries, error: inventory.error };
  })().finally(() => { listRefreshInflight = null; });
  return listRefreshInflight;
}

/** Ajoute seulement les nouvelles fiches de la rubrique publique, sans
 * relancer le parcours intégral des sitemaps. Même variante de secours que
 * buildMangas(), mais uniquement avec une langue indiquée par la carte. */
export async function registerRecentMangas(cards: Array<{slug:string; title:string; poster:string|null; langs:string[]}>): Promise<MangaEntry[]> {
  if (listRefreshInflight) await listRefreshInflight.catch(() => undefined);
  const stored = await readStoredList();
  if (!stored) return listCache?.value ?? []; // Ne pas réécrire une liste dont la lecture a échoué.
  const previous = stored.value;
  const known = new Set(previous.map(entry => entry.slug));
  const incoming = cards.filter(card => !known.has(card.slug) && card.langs.length)
    .map(card => ({
      slug: card.slug, titre: card.title, affiche: thumbUrl(card.poster ?? undefined, card.slug),
      variants: [{ key: "scan", label: variantLabel("scan"), langs: card.langs.map(code => ({ code, label: langLabel(code) })) }],
    }));
  if (!incoming.length) return previous;
  const at = Date.now();
  const merged = mergeMangaCatalogue(previous, incoming, at);
  listCache = { at, value: merged };
  await writeStoredList(merged, at);
  return merged;
}

/** Lecture publique locale uniquement : la synchronisation admin importe les mangas. */
export async function listMangas(): Promise<MangaEntry[]> {
  const stored = await readStoredList();
  listLastStoreCheck = Date.now();
  if (stored) {
    if (!listCache || stored.at >= listCache.at) listCache = stored;
    return listCache.value;
  }
  // Catalogue vierge : ne pas lancer de scraper à l'ouverture de la page.
  listCache = null;
  return [];
}

export async function getMangaEntry(slug: string): Promise<MangaEntry | null> {
  const entries = await listMangas();
  const found = entries.find((entry) => entry.slug === slug);
  if (found) return found;
  // Le catalogue peut avoir été rafraîchi par un autre bundle Next.
  if (Date.now() - listLastStoreCheck >= 10_000) {
    listLastStoreCheck = Date.now();
    const stored = await readStoredList();
    if (stored && (!listCache || stored.at > listCache.at)) listCache = stored;
    return listCache?.value.find((entry) => entry.slug === slug) ?? null;
  }
  return null;
}

function logMangaSourceFailure(operation: string, status?: number | null): void {
  if (process.env.PROVIDER_DEBUG === "1") {
    console.warn(`[mangas] ${operation} : ${status ? `HTTP ${status}` : "réponse absente ou invalide"}`);
  }
}

async function fetchMangaDetailText(url: string, accept: string) {
  const options = { timeoutMs: 8_000, headers: { Accept: accept, Referer: `${SITE}/` }, redirect: "follow" as const };
  const response = await fetchMangaSource(url, options);
  if (Date.now() < mangaRateLimitedUntil) return response;
  if (response && response.status !== 502 && response.status !== 504) return response;
  await new Promise((resolve) => setTimeout(resolve, 350));
  return fetchMangaSource(url, options);
}

async function parseChapters(oeuvre: string): Promise<ReturnType<typeof parseMangaChapterCounts>> {
  const response = await fetchMangaDetailText(
    `${SITE}/s2/scans/get_nb_chap_et_img.php?oeuvre=${encodeURIComponent(oeuvre)}`, "application/json",
  );
  if (!response?.ok) {
    logMangaSourceFailure("chapitres", response?.status);
    return { chapters: [], counts: {}, chapterPaths: {} };
  }
  try {
    const parsed = parseMangaChapterCounts(JSON.parse(response.text.replace(/^\uFEFF/, "").trim()));
    if (!parsed.chapters.length) logMangaSourceFailure("chapitres : données vides");
    return parsed;
  } catch {
    logMangaSourceFailure("chapitres : JSON invalide");
    return { chapters: [], counts: {}, chapterPaths: {} };
  }
}

function parseMangaWorkName(html: string): string | null {
  const match = /<(h[1-6]|div|span|p)\b[^>]*\sid\s*=\s*(?:"titreOeuvre"|'titreOeuvre'|titreOeuvre(?=\s|>))[^>]*>([\s\S]*?)<\/\1\s*>/i.exec(html);
  // Les espaces finaux font parfois partie du nom du dossier de la source.
  const value = decodeHtml((match?.[2] ?? "").replace(/<[^>]+>/g, ""));
  return value.trim() && value.length <= 200 && !/[\u0000-\u001f]/.test(value.trim()) && ![".", ".."].includes(value.trim()) ? value : null;
}

function parseVariantDisplay(html: string, variant: string, lang: string): string | null {
  const wanted = `/${variant}/${lang}`.toLowerCase();
  for (const option of html.matchAll(/<option[^>]*value=["']([^"']+)["'][^>]*>([\s\S]*?)<\/option>/gi)) {
    const value = (option[1] ?? "").split(/[?#]/)[0]!.replace(/\/+$/, "").toLowerCase();
    if (!value.endsWith(wanted)) continue;
    const label = decodeHtml((option[2] ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    if (label) return label;
  }
  return null;
}

async function readStoredScanMeta(key: string): Promise<CacheEntry<MangaScanMeta> | null> {
  try {
    const db = await getDb();
    const doc = await scopedCollection<StoredScanMeta>(db, COLLECTIONS.mangas, KINDS.mangaScan)
      .findOne({ _id: key });
    if (!doc?.meta || !doc.meta.oeuvre?.trim()) return null;
    const parsed = parseMangaChapterCounts(doc.meta.counts);
    if (!parsed.chapters.length) return null;
    const at = new Date(doc.checkedAt ?? doc.updatedAt ?? 0).getTime();
    if (!Number.isFinite(at) || at <= 0) return null;
    const chapterPaths = { ...parsed.chapterPaths };
    for (const [number, path] of Object.entries(doc.meta.chapterPaths ?? {})) {
      if (parsed.counts[Number(number)] && parseMangaChapterNumber(path) === Number(number)) chapterPaths[Number(number)] = path;
    }
    return { at, value: { ...doc.meta, ...parsed, chapterPaths } };
  } catch {
    return null;
  }
}

async function persistScanMeta(key: string, meta: MangaScanMeta, previous?: MangaScanMeta): Promise<void> {
  try {
    const db = await getDb();
    const now = new Date();
    await scopedCollection<StoredScanMeta>(db, COLLECTIONS.mangas, KINDS.mangaScan).updateOne(
      { _id: key },
      {
        $set: {
          slug: meta.slug,
          variant: meta.variant,
          lang: meta.lang,
          meta,
          updatedAt: now,
          checkedAt: now,
        },
        ...(newlyDetectedChapters(previous, meta).length ? { $max: { lastChapterAddedAt: now } } : {}),
      },
      { upsert: true },
    );
  } catch {
    // Le cache mémoire suffit si Mongo est indisponible.
  }
}

async function fetchMangaScanMetaFromSource(
  slug: string,
  variant: string,
  lang: string,
): Promise<MangaScanMeta | null> {
  const page = await fetchMangaDetailText(
    `${SITE}/catalogue/${encodeURIComponent(slug)}/${encodeURIComponent(variant)}/${encodeURIComponent(lang)}/`, "text/html",
  );
  if (!page?.ok) {
    logMangaSourceFailure(`fiche ${slug}/${variant}/${lang}`, page?.status);
    return null;
  }
  const html = page.text;
  const oeuvre = parseMangaWorkName(html);
  if (!oeuvre) {
    logMangaSourceFailure(`fiche ${slug}/${variant}/${lang} : nom du scan absent`);
    return null;
  }
  const titleMatch = /<title>([^<]*)<\/title>/i.exec(html);
  const pageTitle = decodeHtml(titleMatch?.[1] ?? "").replace(/\s+/g, " ").trim();
  const displayedTitle = pageTitle
    .replace(/\s*-\s*Scans\b.*$/i, "")
    .replace(/\s*\|\s*Anime-Sama.*$/i, "")
    .trim();
  const descMatch = /<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i.exec(html);
  const rawDescription = decodeHtml(descMatch?.[1] ?? "").replace(/\s+/g, " ").trim();
  const descriptionMarker = "sur Anime-Sama.";
  const markerIndex = rawDescription.indexOf(descriptionMarker);
  const synopsis = markerIndex >= 0
    ? rawDescription.slice(markerIndex + descriptionMarker.length).trim() || null
    : null;
  const imageMatch = /<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']*)["']/i.exec(html);
  const image = imageMatch?.[1] ? decodeHtml(imageMatch[1]) : null;
  const { chapters, counts, chapterPaths } = await parseChapters(oeuvre);
  if (!chapters.length) return null;
  return {
    slug,
    variant,
    lang,
    titre: displayedTitle || oeuvre.trim(),
    oeuvre,
    synopsis,
    affiche: image,
    chapters,
    counts,
    chapterPaths,
    variantLabel: parseVariantDisplay(html, variant, lang),
  };
}

async function readCachedScanMeta(key: string): Promise<CacheEntry<MangaScanMeta> | null> {
  const memory = scanMetaCache.get(key);
  if (memory) return memory;
  const stored = await readStoredScanMeta(key);
  if (stored) scanMetaCache.set(key, stored);
  return stored;
}

function refreshMangaScanMeta(
  slug: string, variant: string, lang: string, key: string, previous?: MangaScanMeta, force = false,
): Promise<MangaScanMeta | null> {
  const inflight = scanMetaInflight.get(key);
  if (inflight) return inflight;
  if (Date.now() - (scanLastFailure.get(key) ?? 0) < (force ? 10_000 : SCAN_RETRY_AFTER)) return Promise.resolve(null);
  const promise = (async () => {
    // Pour une fiche connue, l'endpoint de chapitres suffit. Si son dossier a
    // changé, relire la fiche; ne jamais écraser le dernier résultat valide.
    let value: MangaScanMeta | null = null;
    if (previous) {
      const chapters = await parseChapters(previous.oeuvre);
      if (chapters.chapters.length) value = { ...previous, ...chapters };
    }
    if (!value) value = await fetchMangaScanMetaFromSource(slug, variant, lang);
    if (!value?.chapters.length) {
      scanLastFailure.set(key, Date.now());
      return null;
    }
    scanLastFailure.delete(key);
    scanMetaCache.set(key, { at: Date.now(), value });
    await persistScanMeta(key, value, previous);
    return value;
  })().catch(() => {
    scanLastFailure.set(key, Date.now());
    return null;
  }).finally(() => scanMetaInflight.delete(key));
  scanMetaInflight.set(key, promise);
  return promise;
}

export async function getMangaScanMeta(
  slug: string, variant: string, lang: string,
  options: { force?: boolean; chapter?: number } = {},
): Promise<MangaScanMeta | null> {
  const key = `${slug}/${variant}/${lang}`;
  const cached = await readCachedScanMeta(key);
  const missingChapter = options.chapter != null && !cached?.value.counts[options.chapter];
  if (cached && Date.now() - cached.at < (options.force ? 10_000 : 60_000)) return cached.value;
  if (cached && !options.force && !missingChapter) {
    if (Date.now() - cached.at >= SCAN_META_REFRESH_AFTER) {
      void refreshMangaScanMeta(slug, variant, lang, key, cached.value);
    }
    return cached.value;
  }
  // Une URL vers un chapitre tout juste ajouté doit attendre la vérification,
  // au lieu de renvoyer une erreur depuis une ancienne copie.
  const refreshed = await refreshMangaScanMeta(slug, variant, lang, key, cached?.value, options.force);
  return refreshed ?? cached?.value ?? null;
}

export async function resolveMangaSelection(
  entry: MangaEntry,
  options: { variant?: string; lang?: string; chapter?: number; retry?: boolean } = {},
) {
  const selection = selectMangaVariant(entry, options.variant, options.lang);
  if (!selection) return null;
  const read = (item: NonNullable<ReturnType<typeof selectMangaVariant>>) =>
    getMangaScanMeta(entry.slug, item.variant.key, item.lang.code, { force: options.retry, chapter: options.chapter });
  const primary = await read(selection);
  if ((primary && (options.chapter == null || primary.counts[options.chapter])) || options.variant) return { selection, meta: primary, fallback: false };
  // Le catalogue peut annoncer une version standard qui n'existe pas.
  // Seul le choix automatique peut alors être remplacé par une autre édition.
  const alternatives = [
    ...selection.variant.langs.filter((lang) => lang.code !== selection.lang.code).map((lang) => ({ variant: selection.variant, lang })),
    ...entry.variants.filter((variant) => variant.key !== selection.variant.key && (variant.key === "scan" || isColorMangaVariant(variant) || isMonochromeMangaVariant(variant))).map((variant) => selectMangaVariant(entry, variant.key, selection.lang.code)),
  ]
    .filter((item): item is NonNullable<typeof item> => Boolean(item) && (!options.lang || item.lang.code === options.lang))
    .slice(0, 2);
  for (const candidate of alternatives) {
    const meta = await read(candidate);
    if (meta && (options.chapter == null || meta.counts[options.chapter])) return { selection: candidate, meta, fallback: true };
  }
  return { selection, meta: primary, fallback: false };
}

/** Une passe de veille récupère les nouveaux titres puis contrôle un lot tournant de versions. */
export function refreshMangaWatch(cursor = 0, limit = 24, sweep?: MangaSweepState | null): Promise<MangaWatchResult> {
  if (mangaWatchInflight) return mangaWatchInflight;
  mangaWatchInflight = (async () => {
    const continuing = sweep !== undefined && sweep !== null;
    // Un seul inventaire par vérification complète. Les autres lots utilisent la copie locale.
    let catalogue: MangaCatalogueRefresh;
    if (continuing) {
      const stored = await readStoredList();
      if (stored && (!listCache || stored.at > listCache.at)) listCache = stored;
      catalogue = { refreshed: false, count: listCache?.value.length ?? 0, added: 0 };
      if (!catalogue.count) catalogue.error = "Catalogue local indisponible : vérification suspendue.";
    } else {
      catalogue = await refreshMangaCatalogue(true);
    }
    const entries = listCache?.value ?? [];
    if (catalogue.error) {
      syncEvent({ source: "mangas", action: "warning", title: "Catalogue manga incomplet", detail: catalogue.error });
    } else if (catalogue.refreshed) {
      syncEvent({
        source: "mangas",
        action: "info",
        detail: `Catalogue mangas actualisé : ${catalogue.count} titres${catalogue.added ? ` · ${catalogue.added} ajout${catalogue.added > 1 ? "s" : ""}` : ""}`,
      });
    } else if (!continuing) {
      syncEvent({ source: "mangas", action: "info", detail: `Catalogue mangas déjà à jour (${catalogue.count} titres).` });
    }
    if (catalogue.addedEntries?.length) {
      logSyncTitles("mangas", "add", catalogue.addedEntries.map((entry) => ({
        title: entry.titre,
        detail: `Nouveau manga au catalogue (${entry.slug})`,
      })), { limit: 80, moreLabel: "mangas ajoutés" });
    }
    const titleBySlug = new Map(entries.map((entry) => [entry.slug, entry.titre]));
    const recent = new Set(catalogue.addedSlugs ?? []);
    const priority = entries.filter((entry) => recent.has(entry.slug)).slice(0, Math.min(4, limit)).flatMap((entry) => {
      const selection = selectMangaVariant(entry);
      return selection ? [{ slug: entry.slug, variant: selection.variant.key, lang: selection.lang.code }] : [];
    });
    const batch = mangaWatchBatch(entries, cursor, Math.max(0, limit - priority.length));
    const allTargets = mangaWatchTargets(entries);
    const targetKey = (target: typeof allTargets[number]) => `${target.slug}/${target.variant}/${target.lang}`;
    const targetsByKey = new Map(allTargets.map(target => [targetKey(target), target]));
    const outcomes = new Map<string, "checked" | "cached" | "failed">();
    let queue = sweep;
    if (sweep === null) {
      const db = await getDb();
      const known = new Set(await scopedCollection<StoredScanMeta>(db, COLLECTIONS.mangas, KINDS.mangaScan).distinct("_id", { "meta.chapters.0": { $exists: true } }));
      queue = createMangaSweep([...targetsByKey.keys()], known, Date.now());
      queue.catalogueWarning = catalogue.error;
    }
    const batchKeys = queue?.pending.slice(0, limit) ?? [];
    const targets = queue
      ? batchKeys.flatMap(key => targetsByKey.has(key) ? [targetsByKey.get(key)!] : [])
      : [...new Map([...priority, ...batch.targets].map(target => [targetKey(target), target])).values()];
    const canRun = !queue || (Date.now() >= queue.nextBatchAt && entries.length > 0);
    if (queue && canRun) {
      for (const key of batchKeys) if (!targetsByKey.has(key)) outcomes.set(key, "failed");
    }
    const result: MangaWatchResult = {
      catalogueRefreshed: catalogue.refreshed, catalogueCount: catalogue.count, catalogueAdded: catalogue.added,
      checked: 0, available: 0, failed: 0, newChapters: 0, nextCursor: batch.nextCursor, error: catalogue.error,
      totalVersions: allTargets.length,
    };
    if (targets.length && canRun) {
      syncStep("mangas", `Mangas : vérification de ${targets.length} version${targets.length > 1 ? "s" : ""} de scans`);
    } else {
      syncEvent({ source: "mangas", action: "info", detail: "Aucune version de scan à vérifier pour ce lot." });
    }
    // Limite la durée d'un appel HTTP; le reliquat est traité dans le prochain lot.
    const batchDeadline = queue ? Date.now() + 75_000 : Number.POSITIVE_INFINITY;
    await mapLimit(canRun ? targets : [], queue ? 2 : 3, async (target) => {
      if (Date.now() < mangaRateLimitedUntil || Date.now() >= batchDeadline) return;
      const key = `${target.slug}/${target.variant}/${target.lang}`;
      const label = titleBySlug.get(target.slug) ?? target.slug;
      const previous = await readCachedScanMeta(key);
      if (previous && Date.now() - previous.at < SCAN_META_REFRESH_AFTER) {
        outcomes.set(key, "cached");
        return;
      }
      if (Date.now() < mangaRateLimitedUntil || Date.now() >= batchDeadline) return;
      syncStep("mangas", `Vérification des chapitres : ${label} (${target.variant}/${target.lang})`);
      result.checked++;
      const fresh = await refreshMangaScanMeta(target.slug, target.variant, target.lang, key, previous?.value);
      if (!fresh) {
        result.failed++;
        if (Date.now() >= mangaRateLimitedUntil) outcomes.set(key, "failed");
        syncEvent({ source: "mangas", action: "warning", title: label, detail: `Chapitres indisponibles (${target.variant}/${target.lang}).` });
        return;
      }
      result.available++;
      outcomes.set(key, "checked");
      if (previous) {
        const newChapters = newlyDetectedChapters(previous.value, fresh);
        result.newChapters += newChapters.length;
        for (const chapter of newChapters) {
          syncEvent({
            source: "mangas",
            action: "add",
            title: `${label} — chapitre ${chapter}`,
            detail: `Nouveau chapitre détecté (${target.variant}/${target.lang})`,
          });
        }
      }
    });
    if (Date.now() < mangaRateLimitedUntil) {
      result.nextCursor = cursor;
      result.error = `Anime-Sama refuse ou limite les requêtes (HTTP ${mangaAccessStatus ?? 429}) : vérification suspendue.`;
      syncEvent({ source: "mangas", action: "warning", detail: result.error });
    }
    if (queue) {
      const blocked = Date.now() < mangaRateLimitedUntil;
      const allFailed = result.checked > 0 && result.available === 0 && result.failed === result.checked;
      const pause = blocked
        ? { reason: result.error!, until: mangaRateLimitedUntil }
        : !entries.length
          ? { reason: catalogue.error ?? "Catalogue local indisponible.", until: Date.now() + 120_000 }
          : allFailed
            ? { reason: "Aucune version n’a répondu correctement dans ce lot. Vérification suspendue.", until: Date.now() + 120_000 }
            : undefined;
      // Un lot totalement indisponible est gardé pour la reprise, au lieu de déclarer ces versions traitées.
      if (allFailed) for (const [key, outcome] of outcomes) if (outcome === "failed") outcomes.delete(key);
      result.sweep = canRun || pause
        ? advanceMangaSweep(queue, outcomes, result.newChapters, Date.now(), pause)
        : queue;
      if (pause) result.error = pause.reason;
      if (result.sweep.pausedReason) syncEvent({ source: "mangas", action: "warning", detail: result.sweep.pausedReason });
      syncEvent({ source: "mangas", action: "info", detail: `Vérification complète : ${result.sweep.total - result.sweep.pending.length}/${result.sweep.total} versions traitées · ${result.sweep.failed} échecs.` });
      // La vérification complète a sa propre file persistante; elle ne modifie pas le curseur de la veille classique.
      result.nextCursor = cursor;
    }
    try {
      const db = await getDb();
      const stored = new Set(await scopedCollection<StoredScanMeta>(db, COLLECTIONS.mangas, KINDS.mangaScan).distinct("_id", { "meta.chapters.0": { $exists: true } }));
      const knownTargets = allTargets.filter((target) => stored.has(`${target.slug}/${target.variant}/${target.lang}`));
      result.knownVersions = knownTargets.length;
      result.knownMangas = new Set(knownTargets.map((target) => target.slug)).size;
      syncEvent({ source: "mangas", action: "info", detail: `${result.knownMangas}/${entries.length} mangas avec chapitres enregistrés · ${result.knownVersions}/${result.totalVersions} versions · ${result.checked} vérifications durant cette passe.` });
    } catch { /* Ne pas afficher un faux compteur si Mongo est indisponible. */ }
    return result;
  })().finally(() => { mangaWatchInflight = null; });
  return mangaWatchInflight;
}

export function mangaChapterCount(meta: MangaScanMeta, chapter: number): number {
  return meta.counts[chapter] ?? 0;
}

export function clearMangaCache(): void {
  listCache = null;
  scanMetaCache.clear();
  scanLastFailure.clear();
  listLastAttempt = 0;
  listLastStoreCheck = 0;
  // Ne pas effacer un délai imposé par la source lors d’une invalidation du cache.
  mangaInfoCache.clear();
}

export const __mangasInternals = { parseSitemap, parseCards, prettifySlug, variantLabel, thumbUrl, parseMangaWorkName };
