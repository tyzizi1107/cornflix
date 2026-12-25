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

import type { AnimeSummary } from "./anime-types";
import { fetchTmdbDetails } from "./anime-sama-tmdb";
import { summaryFromDocument, type CatalogueDocument } from "./catalogue-db";
import { COLLECTIONS, getDb } from "./mongodb";
import { fetchText } from "./providers/types";
import type { MangaLanguage, MangaEntry, MangaInfo, MangaScanMeta, MangaVariant } from "./mangas-types";
import { imageUrl, localeParams, tmdbCached, type MediaType } from "./tmdb";
import { TMDB_OVERVIEW_FALLBACK, tmdbOverview } from "./tmdb-overview";
import { normalizeTitle } from "./title-search";

export type { MangaLanguage, MangaEntry, MangaInfo, MangaScanMeta, MangaVariant } from "./mangas-types";

const SITE = "https://anime-sama.tv";
const LIST_MEMORY_TTL = 6 * 60 * 60 * 1000;
const LIST_STORE_TTL = 12 * 60 * 60 * 1000;
const SCAN_META_TTL = 30 * 60 * 1000;
const CATALOGUE_INDEX_TTL = 10 * 60 * 1000;
const MANGA_INFO_MEMORY_TTL = 10 * 60 * 1000;
const MANGA_INFO_STORE_TTL = 7 * 24 * 60 * 60 * 1000;
const LIST_DOC_ID = "mangas-catalogue-v4";

type CardMeta = { titre: string; affiche: string | null; scanLike: boolean };

type CacheEntry<T> = { at: number; value: T };

let listCache: CacheEntry<MangaEntry[]> | null = null;
let listInflight: Promise<MangaEntry[]> | null = null;
const scanMetaCache = new Map<string, CacheEntry<MangaScanMeta>>();
const scanMetaInflight = new Map<string, Promise<MangaScanMeta | null>>();
const mangaInfoCache = new Map<string, CacheEntry<MangaInfo>>();
const mangaInfoInflight = new Map<string, Promise<MangaInfo>>();

type CatalogueIndexRecord = {
  summary: AnimeSummary;
  tmdbId: number | null;
  mediaType: MediaType | null;
  popularite: number;
};

type CatalogueIndex = {
  at: number;
  bySlug: Map<string, CatalogueIndexRecord>;
  byTmdbId: Map<string, CatalogueIndexRecord>;
  byTitle: Map<string, CatalogueIndexRecord[]>;
};

let catalogueIndexCache: CatalogueIndex | null = null;
let catalogueIndexInflight: Promise<CatalogueIndex | null> | null = null;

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
  for (const match of xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)) {
    const raw = match[1]!.trim();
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
    if (!slug) continue;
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

async function fetchSitemap(): Promise<string | null> {
  const response = await fetchText(`${SITE}/sitemap.xml`, {
    timeoutMs: 20_000,
    headers: { Accept: "application/xml,text/xml,*/*" },
  });
  return response?.ok ? response.text : null;
}

function parseCards(html: string, cards: Map<string, CardMeta>) {
  for (const chunk of html.split('<div class="as-carte as-carte-oeuvre"').slice(1)) {
    const slugMatch = /data-url="\/catalogue\/([^/"?#]+)\//.exec(chunk);
    if (!slugMatch) continue;
    const slug = slugMatch[1]!.toLowerCase();
    const nameMatch = /data-nom="([^"]*)"/.exec(chunk);
    const imageMatch = /data-img="([^"]*)"/.exec(chunk);
    const titre = decodeHtml(nameMatch?.[1] ?? "").replace(/\s+/g, " ").trim() || prettifySlug(slug);
    const rawImage = imageMatch?.[1] ? decodeHtml(imageMatch[1]) : undefined;
    const scanLike = /as-badge-(?:scan|webtoon)\b/.test(chunk);
    cards.set(slug, { titre, affiche: thumbUrl(rawImage, slug), scanLike });
  }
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
  // (1219 œuvres, 26 pages) : inutile de parcourir les 55 pages du catalogue complet.
  const response = await fetchText(`${SITE}/catalogue/fragment.php?type%5B%5D=Scans&page=${page}`, {
    timeoutMs: 12_000,
    headers: { Accept: "application/json" },
  });
  if (!response?.ok) return null;
  try {
    return JSON.parse(response.text) as { liste?: string; total?: number };
  } catch {
    return null;
  }
}

async function fetchCatalogueCards(): Promise<Map<string, CardMeta>> {
  const cards = new Map<string, CardMeta>();
  const first = await fetchFragmentPage(1).catch(() => null);
  if (!first?.liste) return cards;
  parseCards(first.liste, cards);
  const total = Number(first.total) || 0;
  const pages = Math.min(90, Math.max(1, Math.ceil(total / 48)));
  if (pages <= 1) return cards;
  const pageNumbers = Array.from({ length: pages - 1 }, (_, index) => index + 2);
  const results = await mapLimit(pageNumbers, 8, (page) => fetchFragmentPage(page).catch(() => null));
  for (const result of results) {
    if (result?.liste) parseCards(result.liste, cards);
  }
  return cards;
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

function addTitleIndex(
  map: Map<string, CatalogueIndexRecord[]>,
  title: unknown,
  record: CatalogueIndexRecord,
): void {
  const key = normalizeKey(title);
  if (!key) return;
  const current = map.get(key);
  if (current) {
    if (!current.includes(record)) current.push(record);
  } else {
    map.set(key, [record]);
  }
}

async function loadCatalogueIndex(): Promise<CatalogueIndex | null> {
  if (catalogueIndexCache && Date.now() - catalogueIndexCache.at < CATALOGUE_INDEX_TTL) {
    return catalogueIndexCache;
  }
  if (catalogueIndexInflight) return catalogueIndexInflight;
  catalogueIndexInflight = (async () => {
    try {
      const db = await getDb();
      const docs = await db
        .collection<CatalogueDocument>(COLLECTIONS.catalogue)
        .find(
          {
            $or: [
              { genres: /^(animation|animé|anime)$/i },
              { animeSamaSlug: { $type: "string", $ne: "" } },
            ],
          },
          { projection: { seasons: 0, cast: 0 } },
        )
        .toArray();
      const bySlug = new Map<string, CatalogueIndexRecord>();
      const byTmdbId = new Map<string, CatalogueIndexRecord>();
      const byTitle = new Map<string, CatalogueIndexRecord[]>();
      for (const doc of docs) {
        const record = catalogueRecordFromDocument(doc);
        if (!record) continue;
        const slug = String(doc.animeSamaSlug ?? "").trim().toLowerCase();
        if (slug) {
          const existing = bySlug.get(slug);
          if (!existing || catalogueRecordRank(record) > catalogueRecordRank(existing)) {
            bySlug.set(slug, record);
          }
        }
        if (record.tmdbId && record.mediaType) {
          const key = `${record.mediaType}-${record.tmdbId}`;
          const existing = byTmdbId.get(key);
          if (!existing || catalogueRecordRank(record) > catalogueRecordRank(existing)) {
            byTmdbId.set(key, record);
          }
        }
        addTitleIndex(byTitle, record.summary.titre, record);
        addTitleIndex(byTitle, doc.title, record);
        addTitleIndex(byTitle, doc.originalTitle, record);
        if (doc.titles && typeof doc.titles === "object") {
          for (const value of Object.values(doc.titles)) addTitleIndex(byTitle, value, record);
        }
        if (Array.isArray(doc.synonyms)) {
          for (const value of doc.synonyms) addTitleIndex(byTitle, value, record);
        }
        if (doc.animeSamaSlug) {
          addTitleIndex(byTitle, String(doc.animeSamaSlug).replace(/[-_]+/g, " "), record);
        }
      }
      const index: CatalogueIndex = { at: Date.now(), bySlug, byTmdbId, byTitle };
      catalogueIndexCache = index;
      return index;
    } catch {
      return null;
    } finally {
      catalogueIndexInflight = null;
    }
  })();
  return catalogueIndexInflight;
}

function lookupCatalogueRecord(
  index: CatalogueIndex | null,
  slug: string,
  titles: string[],
): CatalogueIndexRecord | null {
  if (!index) return null;
  const direct = index.bySlug.get(slug.trim().toLowerCase());
  if (direct) return direct;
  for (const title of titles) {
    const key = normalizeKey(title);
    if (!key) continue;
    const matches = index.byTitle.get(key);
    if (matches?.length) {
      return [...matches].sort((a, b) => catalogueRecordRank(b) - catalogueRecordRank(a))[0]!;
    }
  }
  return null;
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
  if (info.source === "anime-sama") return;
  if (!entry.titreScan) entry.titreScan = entry.titre;
  if (info.titre) entry.titre = info.titre;
  if (info.affiche) entry.affiche = info.affiche;
}

async function updateStoredListEntry(entry: MangaEntry): Promise<void> {
  try {
    const db = await getDb();
    const set: Record<string, unknown> = {
      "items.$.titre": entry.titre,
      "items.$.affiche": entry.affiche,
    };
    if (entry.titreScan) set["items.$.titreScan"] = entry.titreScan;
    if (entry.info) set["items.$.info"] = entry.info;
    await db
      .collection<StoredList>(COLLECTIONS.freshness)
      .updateOne({ _id: LIST_DOC_ID, "items.slug": entry.slug }, { $set: set });
  } catch {
    // Le cache Mongo de la liste reste facultatif.
  }
}

function applyInfoToCachedEntry(slug: string, info: MangaInfo): void {
  if (!listCache) return;
  const entry = listCache.value.find((item) => item.slug === slug);
  if (!entry) return;
  applyInfoToEntry(entry, info);
  void updateStoredListEntry(entry);
}

async function readStoredMangaInfo(slug: string): Promise<CacheEntry<MangaInfo> | null> {
  try {
    const db = await getDb();
    const doc = await db.collection<StoredMangaInfo>(COLLECTIONS.mangas).findOne({ _id: slug });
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
    const docs = await db
      .collection<StoredMangaInfo>(COLLECTIONS.mangas)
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
    await db.collection<StoredMangaInfo>(COLLECTIONS.mangas).updateOne(
      { _id: slug },
      { $set: { slug, info, updatedAt: now, checkedAt: now } },
      { upsert: true },
    );
  } catch {
    // La persistance est facultative : le résultat reste en mémoire.
  }
}

async function persistMangaInfoMany(items: Array<{ slug: string; info: MangaInfo }>): Promise<void> {
  if (items.length === 0) return;
  try {
    const db = await getDb();
    const now = new Date();
    await db.collection<StoredMangaInfo>(COLLECTIONS.mangas).bulkWrite(
      items.map(({ slug, info }) => ({
        updateOne: {
          filter: { _id: slug },
          update: { $set: { slug, info, updatedAt: now, checkedAt: now } },
          upsert: true,
        },
      })),
      { ordered: false },
    );
  } catch {
    // Le catalogue garde quand même les métadonnées en mémoire.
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

function catalogueRecordForInfo(
  index: CatalogueIndex | null,
  info: MangaInfo | null | undefined,
): CatalogueIndexRecord | null {
  if (!index || !info || info.source !== "tmdb" || !info.tmdbId || !info.mediaType) return null;
  return index.byTmdbId.get(`${info.mediaType}-${info.tmdbId}`) ?? null;
}

async function resolveTmdbInfo(
  titles: string[],
  index: CatalogueIndex | null,
): Promise<MangaInfo | null> {
  const match = await findStrictTmdbMatch(titles);
  if (!match) return null;
  const details = await fetchTmdbDetails(match.mediaType, match.tmdbId).catch(() => null);
  if (!details) return null;
  const genres = details.genres.length ? details.genres : [];
  if (!genres.some((genre) => /animation/i.test(genre))) return null;
  const dbRecord = index?.byTmdbId.get(`${match.mediaType}-${match.tmdbId}`);
  if (dbRecord) return infoFromCatalogueRecord(dbRecord);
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
    catalogueId: null,
    catalogueType: null,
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
  const cached = mangaInfoCache.get(slug);
  if (cached && Date.now() - cached.at < MANGA_INFO_MEMORY_TTL) {
    if (cached.value.source === "anime-sama") {
      const fresh = infoFromAnimeSama(entry, meta);
      mangaInfoCache.set(slug, { at: Date.now(), value: fresh });
      applyInfoToCachedEntry(slug, fresh);
      return fresh;
    }
    return cached.value;
  }
  const inflight = mangaInfoInflight.get(slug);
  if (inflight) return inflight;
  const promise = (async (): Promise<MangaInfo> => {
    const titles = infoTitles(entry, meta);
    const index = await loadCatalogueIndex().catch(() => null);
    const dbRecord = lookupCatalogueRecord(index, slug, titles);
    if (dbRecord) {
      const info = infoFromCatalogueRecord(dbRecord);
      mangaInfoCache.set(slug, { at: Date.now(), value: info });
      applyInfoToCachedEntry(slug, info);
      await persistMangaInfo(slug, info);
      return info;
    }
    const stored = await readStoredMangaInfo(slug);
    if (stored && Date.now() - stored.at < MANGA_INFO_STORE_TTL) {
      if (stored.value.source === "anime-sama") {
        const fresh = infoFromAnimeSama(entry, meta);
        mangaInfoCache.set(slug, { at: Date.now(), value: fresh });
        applyInfoToCachedEntry(slug, fresh);
        return fresh;
      }
      const dbRecord = catalogueRecordForInfo(index, stored.value);
      const info = dbRecord ? infoFromCatalogueRecord(dbRecord) : stored.value;
      mangaInfoCache.set(slug, { at: Date.now(), value: info });
      applyInfoToCachedEntry(slug, info);
      if (dbRecord) await persistMangaInfo(slug, info);
      return info;
    }
    const tmdbInfo = await resolveTmdbInfo(titles, index);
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

async function buildMangas(): Promise<MangaEntry[]> {
  const [sitemapXml, cards] = await Promise.all([
    fetchSitemap().catch(() => null),
    fetchCatalogueCards().catch(() => new Map<string, CardMeta>()),
  ]);
  if (!sitemapXml) return [];
  const works = parseSitemap(sitemapXml);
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
    if (card?.scanLike && !variantsMap.has("scan")) {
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
  const [index, storedInfo] = await Promise.all([
    loadCatalogueIndex().catch(() => null),
    readStoredMangaInfoMap().catch(() => new Map<string, StoredMangaInfoRecord>()),
  ]);
  const now = Date.now();
  const synced: Array<{ slug: string; info: MangaInfo }> = [];
  for (const entry of entries) {
    const record = index
      ? lookupCatalogueRecord(index, entry.slug, [entry.titre, entry.slug.replace(/[-_]+/g, " ")])
      : null;
    let info = record ? infoFromCatalogueRecord(record) : null;
    if (!info) {
      const stored = storedInfo.get(entry.slug);
      if (stored && now - stored.checkedAt < MANGA_INFO_STORE_TTL) {
        const dbRecord = catalogueRecordForInfo(index, stored.info);
        info = dbRecord ? infoFromCatalogueRecord(dbRecord) : stored.info;
      }
    }
    if (!info) continue;
    applyInfoToEntry(entry, info);
    if (info.source === "db") synced.push({ slug: entry.slug, info });
  }
  if (synced.length) await persistMangaInfoMany(synced);
  entries.sort((a, b) => a.titre.localeCompare(b.titre, "fr", { sensitivity: "base", numeric: true }));
  return entries;
}

/**
 * Complète en arrière-plan les fiches qui n'ont pas encore de métadonnées
 * catalogue/TMDB (recherche TMDB puis repli Anime-Sama), sans bloquer la page.
 */
function scheduleMangaInfoEnrichment(entries: MangaEntry[]): void {
  if (enrichmentRun) return;
  const pending = entries.filter((entry) => !entry.info);
  if (!pending.length) return;
  enrichmentRun = (async () => {
    let cursor = 0;
    let sinceWrite = 0;
    const workers = Array.from({ length: Math.min(3, pending.length) }, async () => {
      while (cursor < pending.length) {
        const entry = pending[cursor++]!;
        if (entry.info) continue;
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

type StoredList = { _id: string; at: number; items: MangaEntry[] };

async function readStoredList(): Promise<CacheEntry<MangaEntry[]> | null> {
  try {
    const db = await getDb();
    const doc = await db.collection<StoredList>(COLLECTIONS.freshness).findOne({ _id: LIST_DOC_ID });
    if (!doc || !Array.isArray(doc.items) || !doc.items.length) return null;
    return { at: Number(doc.at) || 0, value: doc.items };
  } catch {
    return null;
  }
}

async function writeStoredList(items: MangaEntry[], at: number): Promise<void> {
  try {
    const db = await getDb();
    await db
      .collection<StoredList>(COLLECTIONS.freshness)
      .updateOne({ _id: LIST_DOC_ID }, { $set: { at, items } }, { upsert: true });
  } catch {
    // Le cache Mongo est facultatif : la liste reste en mémoire.
  }
}

export async function listMangas(): Promise<MangaEntry[]> {
  const now = Date.now();
  if (listCache && now - listCache.at < LIST_MEMORY_TTL) return listCache.value;
  if (listInflight) return listInflight;
  listInflight = (async () => {
    const stored = await readStoredList();
    if (stored && stored.value.length && now - stored.at < LIST_STORE_TTL) {
      listCache = stored;
      scheduleMangaInfoEnrichment(stored.value);
      return stored.value;
    }
    const built = await buildMangas().catch(() => [] as MangaEntry[]);
    if (built.length) {
      listCache = { at: Date.now(), value: built };
      void writeStoredList(built, listCache.at);
      scheduleMangaInfoEnrichment(built);
      return built;
    }
    if (stored?.value.length) {
      listCache = stored;
      scheduleMangaInfoEnrichment(stored.value);
      return stored.value;
    }
    return [];
  })().finally(() => {
    listInflight = null;
  });
  return listInflight;
}

export async function getMangaEntry(slug: string): Promise<MangaEntry | null> {
  const entries = await listMangas();
  return entries.find((entry) => entry.slug === slug) ?? null;
}

export function selectMangaVariant(
  entry: MangaEntry,
  requestedVariant?: string | null,
  requestedLang?: string | null,
): { variant: MangaVariant; lang: MangaLanguage } | null {
  if (!entry.variants.length) return null;
  const variant =
    entry.variants.find((item) => item.key === requestedVariant) ??
    entry.variants.find((item) => item.key === "scan") ??
    entry.variants[0]!;
  if (!variant.langs.length) return null;
  const lang =
    variant.langs.find((item) => item.code === requestedLang) ??
    variant.langs.find((item) => item.code === "vf") ??
    variant.langs[0]!;
  return { variant, lang };
}

async function parseChapters(oeuvre: string): Promise<{ chapters: number[]; counts: Record<number, number> }> {
  const response = await fetchText(
    `${SITE}/s2/scans/get_nb_chap_et_img.php?oeuvre=${encodeURIComponent(oeuvre)}`,
    { timeoutMs: 12_000, headers: { Accept: "application/json" }, redirect: "follow" },
  );
  if (!response?.ok) return { chapters: [], counts: {} };
  let payload: unknown;
  try {
    payload = JSON.parse(response.text);
  } catch {
    return { chapters: [], counts: {} };
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return { chapters: [], counts: {} };
  const counts: Record<number, number> = {};
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    const chapter = Number.parseInt(key, 10);
    const count = Number(value);
    if (!Number.isInteger(chapter) || chapter <= 0 || !Number.isFinite(count) || count <= 0) continue;
    counts[chapter] = Math.floor(count);
  }
  const chapters = Object.keys(counts)
    .map((value) => Number(value))
    .sort((a, b) => a - b);
  return { chapters, counts };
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

export async function getMangaScanMeta(slug: string, variant: string, lang: string): Promise<MangaScanMeta | null> {
  const key = `${slug}/${variant}/${lang}`;
  const cached = scanMetaCache.get(key);
  if (cached && Date.now() - cached.at < SCAN_META_TTL) return cached.value;
  const inflight = scanMetaInflight.get(key);
  if (inflight) return inflight;
  const promise = (async () => {
    const page = await fetchText(
      `${SITE}/catalogue/${encodeURIComponent(slug)}/${encodeURIComponent(variant)}/${encodeURIComponent(lang)}/`,
      { timeoutMs: 15_000, headers: { Accept: "text/html" } },
    );
    if (!page?.ok) return null;
    const html = page.text;
    const oeuvreMatch = /<h1[^>]*id=["']titreOeuvre["'][^>]*>([\s\S]*?)<\/h1>/i.exec(html);
    // Anime-Sama lit `titreOeuvre.innerHTML` tel quel pour appeler
    // `get_nb_chap_et_img.php` : certains dossiers ont des espaces finaux
    // (« Innocent  », « Kingdom »…), il faut donc ne pas les rogner ici.
    const oeuvre = decodeHtml((oeuvreMatch?.[1] ?? "").replace(/<[^>]+>/g, ""));
    if (!oeuvre.trim()) return null;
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
    const synopsis = markerIndex >= 0 ? rawDescription.slice(markerIndex + descriptionMarker.length).trim() || null : null;
    const imageMatch = /<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']*)["']/i.exec(html);
    const image = imageMatch?.[1] ? decodeHtml(imageMatch[1]) : null;
    const { chapters, counts } = await parseChapters(oeuvre);
    const value: MangaScanMeta = {
      slug,
      variant,
      lang,
      titre: displayedTitle || oeuvre.trim(),
      oeuvre,
      synopsis,
      affiche: image,
      chapters,
      counts,
      variantLabel: parseVariantDisplay(html, variant, lang),
    };
    if (chapters.length) scanMetaCache.set(key, { at: Date.now(), value });
    return value;
  })()
    .catch(() => null)
    .finally(() => {
      scanMetaInflight.delete(key);
    });
  scanMetaInflight.set(key, promise);
  return promise;
}

/** Adresse de la page de scan sur Anime-Sama (servie au navigateur via `/api/mangas/image`). */
export function mangaPageSourceUrl(oeuvre: string, chapter: number, page: number): string {
  return `${SITE}/s2/scans/${encodeURIComponent(oeuvre)}/${chapter}/${page}.jpg`;
}

export function mangaChapterCount(meta: MangaScanMeta, chapter: number): number {
  return meta.counts[chapter] ?? 0;
}

export function clearMangaCache(): void {
  listCache = null;
  scanMetaCache.clear();
  mangaInfoCache.clear();
}

export const __mangasInternals = { parseSitemap, parseCards, prettifySlug, variantLabel, thumbUrl };
