/** Constantes d'URL des pages de scan, partagées entre le serveur et le lecteur. */

export const MANGA_SCAN_ORIGIN = "https://anime-sama.tv";

/** URL directe de la page scannée chez Anime-Sama (chargée d'abord par le navigateur). */
export function mangaPageSourceUrl(oeuvre: string, chapter: number | string, page: number): string {
  return `${MANGA_SCAN_ORIGIN}/s2/scans/${encodeURIComponent(oeuvre)}/${encodeURIComponent(String(chapter))}/${page}.jpg`;
}

/** Relais serveur utilisé uniquement si l'URL directe est bloquée ou échoue. */
export function mangaPageProxyUrl(oeuvre: string, chapter: number | string, page: number): string {
  return `/api/mangas/image?o=${encodeURIComponent(oeuvre)}&c=${encodeURIComponent(String(chapter))}&p=${page}`;
}
