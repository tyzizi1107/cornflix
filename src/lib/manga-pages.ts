/** Constantes d'URL des pages de scan, partagées entre le serveur et le lecteur. */

import { parseMangaChapterCounts, parseMangaChapterNumber } from "./manga-source-data";
import type { MangaInfo, MangaScanMeta } from "./mangas-types";

export const MANGA_SCAN_ORIGIN = "https://anime-sama.tv";

/** URL directe de la page scannée chez Anime-Sama (chargée d'abord par le navigateur). */
export function mangaPageSourceUrl(oeuvre: string, chapter: number | string, page: number): string {
  return `${MANGA_SCAN_ORIGIN}/s2/scans/${encodeURIComponent(oeuvre)}/${encodeURIComponent(String(chapter))}/${page}.jpg`;
}

/** Relais serveur : contourne les blocages et peut réduire l'image pour les vignettes. */
export function mangaPageProxyUrl(oeuvre: string, chapter: number | string, page: number, width?: number): string {
  const url = `/api/mangas/image?o=${encodeURIComponent(oeuvre)}&c=${encodeURIComponent(String(chapter))}&p=${page}`;
  return width ? `${url}&w=${width}` : url;
}

/**
 * Adresse d'affichage d'une page de scan : une URL Anime-Sama directe passe
 * par le relais (et sa réduction d'image). Toute autre URL reste inchangée.
 */
export function mangaCoverDisplayUrl(source: string | null | undefined, width = 400): string | null {
  if (!source) return null;
  const prefix = `${MANGA_SCAN_ORIGIN}/s2/scans/`;
  if (!source.startsWith(prefix)) return source;
  const parts = source.slice(prefix.length).split(/[?#]/)[0]!.split("/");
  if (parts.length < 3) return source;
  try {
    const oeuvre = decodeURIComponent(parts[0]!);
    const chapter = decodeURIComponent(parts[1]!);
    const page = Number.parseInt(parts[2]!.replace(/\.\w+$/, ""), 10);
    if (!Number.isFinite(page) || page < 1) return source;
    return mangaPageProxyUrl(oeuvre, chapter, page, width);
  } catch {
    return source;
  }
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

/** Une affiche TMDB, jamais une bannière copiée dans le champ affiche. */
export function mangaTmdbPoster(info: Pick<MangaInfo, "affiche" | "banniere"> | null | undefined, candidate?: string | null): string | null {
  const file = (url: string | null | undefined) => /^https:\/\/image\.tmdb\.org\/t\/p\/[^/]+\/([^?#]+)(?:[?#].*)?$/.exec(url ?? "")?.[1];
  for (const url of [info?.affiche, candidate]) {
    const poster = file(url);
    if (poster && poster !== file(info?.banniere)) return url!;
  }
  return null;
}
