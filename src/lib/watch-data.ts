import { getAnimeDetail, getHeroDetail, getTitlesForProviders, parseCatalogId } from "./animes";

// Métadonnées publiques communes au lecteur, au titre de page et à l'API.
// Partager aussi les requêtes en cours entre les modules serveur de Next.
function shortCache<T>(load: (id: string) => Promise<T>) {
  const values = new Map<string, { until: number; work: Promise<T>; ready: boolean }>();
  const read = (id: string) => {
    const hit = values.get(id);
    if (hit && hit.until > Date.now()) return hit.work;
    const work = load(id);
    const entry = { until: Date.now() + 90_000, work, ready: false };
    values.set(id, entry);
    const forget = () => { if (values.get(id)?.work === work) values.delete(id); };
    work.then(value => { if (!value) return forget(); entry.ready = true; }, forget);
    if (values.size > 24) values.delete(values.keys().next().value!);
    return work;
  };
  return Object.assign(read, {
    clear: () => values.clear(),
    peekReady: (id: string) => {
      const entry = values.get(id);
      return entry?.ready && entry.until > Date.now() ? entry.work : undefined;
    },
  });
}

const host = globalThis as typeof globalThis & {
  cornWatchTitles?: typeof getTitlesForProviders & { clear?: () => void };
  cornWatchDetail?: typeof getAnimeDetail & { clear?: () => void; peekReady?: (id: string) => ReturnType<typeof getAnimeDetail> | undefined };
  cornWatchSourceDetail?: typeof getHeroDetail & { clear?: () => void };
  cornClearWatchCaches?: () => void;
};
export const watchTitles = host.cornWatchTitles ??= shortCache(getTitlesForProviders);
const detail = host.cornWatchDetail ??= shortCache(getAnimeDetail);
const sourceDetail = host.cornWatchSourceDetail ??= shortCache(getHeroDetail);
host.cornClearWatchCaches = () => {
  watchTitles.clear?.();
  detail.clear?.();
  sourceDetail.clear?.();
};

export function watchDetail(id: string) {
  const parsed = parseCatalogId(id);
  const key = parsed && !parsed.documentId ? `${parsed.mediaType}-${parsed.tmdbId}` : id;
  return detail(key);
}

/** La numérotation des sources ne nécessite ni les images ni les
 * descriptions complémentaires d'IMDb/TVmaze. Ne pas les attendre. */
export function watchSourceDetail(id: string) {
  const parsed = parseCatalogId(id);
  const key = parsed && !parsed.documentId ? `${parsed.mediaType}-${parsed.tmdbId}` : id;
  return detail.peekReady?.(key) ?? sourceDetail(key);
}
