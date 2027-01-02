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
    work.then(value => { if (!value) return forget(); entry.ready = true; entry.until = Date.now() + 90_000; }, forget);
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
  cornWatchTitlesV2?: typeof getTitlesForProviders & { clear?: () => void };
  cornWatchDetail?: typeof getAnimeDetail & { clear?: () => void; peekReady?: (id: string) => ReturnType<typeof getAnimeDetail> | undefined };
  cornWatchSourceDetail?: typeof getHeroDetail & { clear?: () => void };
  cornClearWatchCaches?: () => void;
};
export const watchTitles = host.cornWatchTitlesV2 ??= shortCache(getTitlesForProviders);
const detail = host.cornWatchDetail ??= shortCache(getAnimeDetail);
const sourceDetail = host.cornWatchSourceDetail ??= shortCache(getHeroDetail);
host.cornClearWatchCaches = () => {
  watchTitles.clear?.();
  detail.clear?.();
  sourceDetail.clear?.();
};

function cacheKey(id: string) {
  const raw = id.trim();
  const parsed = parseCatalogId(raw);
  // Seul un identifiant préfixé (`tv-123`, `movie-…`) est canonique : un
  // nombre nu peut être un numéro public (`5441`) et doit être résolu en base.
  if (parsed && !parsed.documentId && /^(tv|series|movie|film)[-:/]\d{1,9}$/i.test(raw)) {
    return `${parsed.mediaType}-${parsed.tmdbId}`;
  }
  return raw;
}

export function watchDetail(id: string) {
  return detail(cacheKey(id));
}

/** La numérotation des sources ne nécessite ni les images ni les
 * descriptions complémentaires d'IMDb/TVmaze. Ne pas les attendre. */
export function watchSourceDetail(id: string) {
  const key = cacheKey(id);
  return detail.peekReady?.(key) ?? sourceDetail(key);
}
