import type { CatalogueQueryResult } from "./catalogue-query";

export type CatalogueBrowserQueryCache = {
  version: number;
  entries: Map<string, { at: number; value: CatalogueQueryResult }>;
  pending: Map<string, Promise<CatalogueQueryResult>>;
};

type CatalogueBrowserQueryCacheHost = {
  __cornflixCatalogueBrowserQuery?: CatalogueBrowserQueryCache;
};

type SearchQueryCacheHost = {
  __cornflixSearchQueryCache?: {
    version: number;
    entries: Map<string, unknown>;
    pending: Map<string, unknown>;
  };
};

export function catalogueQueryCache(): CatalogueBrowserQueryCache {
  const host = globalThis as CatalogueBrowserQueryCacheHost;
  if (!host.__cornflixCatalogueBrowserQuery) {
    host.__cornflixCatalogueBrowserQuery = { version: 0, entries: new Map(), pending: new Map() };
  }
  return host.__cornflixCatalogueBrowserQuery;
}

/** Vide les caches catalogue et recherche, et empêche une requête déjà lancée d'y réécrire un résultat obsolète. */
export function clearCatalogueQueryCache(): void {
  const cache = catalogueQueryCache();
  cache.version += 1;
  cache.entries.clear();
  cache.pending.clear();
  const searchCache = (globalThis as SearchQueryCacheHost).__cornflixSearchQueryCache;
  if (searchCache) {
    searchCache.version += 1;
    searchCache.entries.clear();
    searchCache.pending.clear();
  }
}
