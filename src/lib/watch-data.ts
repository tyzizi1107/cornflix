import { getAnimeDetail, getTitlesForProviders, parseCatalogId } from "./animes";

// Métadonnées publiques communes au lecteur, au titre de page et à l'API.
// Partager aussi les requêtes en cours entre les modules serveur de Next.
function shortCache<T>(load: (id: string) => Promise<T>) {
  const values = new Map<string, { until: number; work: Promise<T> }>();
  return (id: string) => {
    const hit = values.get(id);
    if (hit && hit.until > Date.now()) return hit.work;
    const work = load(id);
    values.set(id, { until: Date.now() + 90_000, work });
    const forget = () => { if (values.get(id)?.work === work) values.delete(id); };
    work.then(value => { if (!value) return forget(); }, forget);
    if (values.size > 24) values.delete(values.keys().next().value!);
    return work;
  };
}

const host = globalThis as typeof globalThis & {
  cornWatchTitles?: typeof getTitlesForProviders;
  cornWatchDetail?: typeof getAnimeDetail;
};
export const watchTitles = host.cornWatchTitles ??= shortCache(getTitlesForProviders);
const detail = host.cornWatchDetail ??= shortCache(getAnimeDetail);

export function watchDetail(id: string) {
  const parsed = parseCatalogId(id);
  const key = parsed && !parsed.documentId ? `${parsed.mediaType}-${parsed.tmdbId}` : id;
  return detail(key);
}
