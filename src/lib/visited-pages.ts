import pageCache from "./page-cache.json";

export const PAGE_CACHE_MS = pageCache.seconds * 1000;

const visits = new Map<string, number>();

export function rememberPage(url: string) {
  visits.delete(url);
  visits.set(url, Date.now());
  if (visits.size > 150) visits.delete(visits.keys().next().value!);
}

export function recentlyVisited(url: string) {
  return Date.now() - (visits.get(url) ?? 0) < PAGE_CACHE_MS;
}
