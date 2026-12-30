/** Constantes d'URL des pages de scan, partagées entre le serveur et le lecteur. */

import { parseMangaChapterCounts, parseMangaChapterNumber } from "./manga-source-data";
import type { MangaScanMeta } from "./mangas-types";

export const MANGA_SCAN_ORIGIN = "https://anime-sama.tv";

/** URL directe de la page scannée chez Anime-Sama (chargée d'abord par le navigateur). */
export function mangaPageSourceUrl(oeuvre: string, chapter: number | string, page: number): string {
  return `${MANGA_SCAN_ORIGIN}/s2/scans/${encodeURIComponent(oeuvre)}/${encodeURIComponent(String(chapter))}/${page}.jpg`;
}

/** Relais serveur utilisé uniquement si l'URL directe est bloquée ou échoue. */
export function mangaPageProxyUrl(oeuvre: string, chapter: number | string, page: number): string {
  return `/api/mangas/image?o=${encodeURIComponent(oeuvre)}&c=${encodeURIComponent(String(chapter))}&p=${page}`;
}

/**
 * Affiche d'un manga : première page du premier chapitre disponible.
 * Le nom de dossier (`oeuvre`) est conservé tel quel, espaces compris.
 */
export function mangaFirstChapterImage(
  meta: Pick<MangaScanMeta, "oeuvre" | "chapters" | "counts" | "chapterPaths"> | null | undefined,
): string | null {
  const oeuvre = meta?.oeuvre;
  if (!oeuvre || !oeuvre.trim()) return null;
  const parsed = parseMangaChapterCounts(meta.counts);
  const firstChapter = parsed.chapters[0];
  if (firstChapter === undefined || !parsed.counts[firstChapter]) return null;
  const storedPath = meta.chapterPaths?.[firstChapter];
  const chapterPath = parseMangaChapterNumber(storedPath) === firstChapter
    ? storedPath
    : parsed.chapterPaths[firstChapter] ?? firstChapter;
  return mangaPageSourceUrl(oeuvre, chapterPath, 1);
}
