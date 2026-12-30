/**
 * Utilitaires HTTP partagés par le catalogue Miaw et les mangas Anime-Sama.
 * Module sans dépendance Node : le lecteur importe aussi `BROWSER_UA`.
 */

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

export const BASE_HEADERS: Record<string, string> = {
  "User-Agent": BROWSER_UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
};

export type FetchTextResult = {
  ok: boolean;
  status: number;
  text: string;
  url: string;
  location: string | null;
};

/** Requête texte simple avec timeout, en-têtes par défaut et résultat nul en cas d'échec. */
export async function fetchText(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<FetchTextResult | null> {
  const { timeoutMs = 5_000, headers, ...rest } = init;
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = rest.signal ? AbortSignal.any([rest.signal as AbortSignal, timeout]) : timeout;
  try {
    const response = await fetch(url, {
      ...rest,
      signal,
      redirect: rest.redirect ?? "manual",
      headers: { ...BASE_HEADERS, ...(headers as Record<string, string> | undefined) },
      cache: "no-store",
    });
    const text = await response.text();
    return {
      ok: response.ok,
      status: response.status,
      text,
      url: response.url || url,
      location: response.headers.get("location"),
    };
  } catch {
    return null;
  }
}
