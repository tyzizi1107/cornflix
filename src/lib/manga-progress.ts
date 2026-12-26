import { parseMangaChapterNumber } from "./manga-source-data";

/** Progression de lecture des mangas, partagée entre le client et l'API. */

export type MangaProgressEntry = {
  /** Slug public du manga (`/mangas/<slug>`). */
  slug: string;
  chapter: number;
  /** Dernière page lue dans le chapitre (1 = début). */
  page?: number;
  /** Nombre total de pages du chapitre, pour la barre de progression. */
  pageCount?: number;
  variant: string;
  lang: string;
  updatedAt: number;
};

export const MANGA_SLUG_PATTERN = /^[a-z0-9._-]{1,180}$/;
export const MANGA_VARIANT_PATTERN = /^[a-z0-9_-]{1,40}$/i;
export const MANGA_LANG_PATTERN = /^[a-z0-9_-]{1,20}$/i;

export function isMangaSlug(value: unknown): value is string {
  return typeof value === "string" && MANGA_SLUG_PATTERN.test(value);
}

export function mangaProgressVersApi(entry: MangaProgressEntry) {
  return {
    chapitre: entry.chapter,
    page: typeof entry.page === "number" ? entry.page : null,
    nombrePages: typeof entry.pageCount === "number" ? entry.pageCount : null,
    version: entry.variant,
    langue: entry.lang,
    misAJourLe: entry.updatedAt,
  };
}

/** Convertit la réponse API (`progression`) en entrées indexées par slug. */
export function mangaProgressDepuisApi(value: unknown): Record<string, MangaProgressEntry> {
  if (!value || typeof value !== "object") return {};
  const result: Record<string, MangaProgressEntry> = {};
  for (const [slug, raw] of Object.entries(value as Record<string, unknown>)) {
    const entry = parseMangaProgressEntry(slug, raw);
    if (entry) result[slug] = entry;
  }
  return result;
}

export function parseMangaProgressEntry(
  slugValue: unknown,
  value: unknown,
): MangaProgressEntry | null {
  if (!isMangaSlug(slugValue) || !value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const chapter = parseMangaChapterNumber(raw.chapitre ?? raw.chapter);
  if (chapter === null) return null;
  const variant = String(raw.version ?? raw.variant ?? "");
  const lang = String(raw.langue ?? raw.lang ?? "");
  if (!MANGA_VARIANT_PATTERN.test(variant) || !MANGA_LANG_PATTERN.test(lang)) return null;
  const updatedAt = Number(raw.misAJourLe ?? raw.updatedAt);
  if (!Number.isSafeInteger(updatedAt) || updatedAt < 1) return null;

  const pageValue = raw.page;
  const page = Number(pageValue);
  const pageCountValue = raw.nombrePages ?? raw.pageCount;
  const pageCount = Number(pageCountValue);
  return {
    slug: slugValue,
    chapter,
    page: Number.isSafeInteger(page) && page >= 1 && page <= 5_000 ? page : undefined,
    pageCount: Number.isSafeInteger(pageCount) && pageCount >= 1 && pageCount <= 5_000
      ? pageCount
      : undefined,
    variant,
    lang,
    updatedAt,
  };
}
