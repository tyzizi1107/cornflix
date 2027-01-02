import type { Document } from "mongodb";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "./mongodb";
import { catalogueVisibilityClauses, loadCatalogueExclusions } from "./catalogue-db";
import { hdIds } from "./availability";
import { listMangas } from "./mangas";
import { loadMangaCovers } from "./manga-covers";
import { mangaCoverDisplayUrl } from "./manga-pages";
import { normalizeTitle } from "./title-search";
import type { MangaEntry, MangaInfo, MangaLanguage } from "./mangas-types";
import { catalogueQueryCache } from "./catalogue-query-cache";

export const CATALOGUE_PAGE_SIZE = 55;
export type CatalogueKindFilter = "tout" | "film" | "serie" | "anime" | "manga";
export type CatalogueSortParam = "populaire" | "note" | "recent" | "az" | "za";

export type CatalogueQueryParams = {
  q: string;
  kind: CatalogueKindFilter;
  genre: string;
  year: string;
  rating: string;
  sort: CatalogueSortParam;
  page: number;
  lang?: string;
};

export type CatalogueQueryItem = {
  id: string;
  titre: string;
  autresNoms: string[];
  type: string;
  affiche: string | null;
  banniere: string | null;
  genres: string[];
  date: string;
  score: number;
  sourceUpdatedAt: number | null;
  animeSource: boolean;
  hd?: boolean;
  manga?: { slug: string; label: string; addedAt: number; fallbackPoster: string | null };
};

const CATALOGUE_KINDS: CatalogueKindFilter[] = ["tout", "film", "serie", "anime", "manga"];
const CATALOGUE_SORTS: CatalogueSortParam[] = ["populaire", "note", "recent", "az", "za"];
const CATALOGUE_RATINGS = ["5", "6", "7", "8", "9"];

export type CatalogueSearchFilters = {
  q: string;
  kind: CatalogueKindFilter;
  genre: string;
  year: string;
  rating: string;
  sort: CatalogueSortParam;
  lang: string;
};

export function catalogueQueryFromSearchParams(params: URLSearchParams): {
  query: CatalogueQueryParams;
  filters: CatalogueSearchFilters;
} {
  const requestedKind = (params.get("type") ?? "tout") as CatalogueKindFilter;
  const requestedSort = (params.get("sort") ?? "populaire") as CatalogueSortParam;
  const kind = CATALOGUE_KINDS.includes(requestedKind) ? requestedKind : "tout";
  const sort = CATALOGUE_SORTS.includes(requestedSort) ? requestedSort : "populaire";
  const year = /^\d{4}$/.test(params.get("year") ?? "") ? params.get("year")! : "";
  const rating = CATALOGUE_RATINGS.includes(params.get("rating") ?? "") ? params.get("rating")! : "";
  const page = /^\d+$/.test(params.get("page") ?? "") ? Math.max(1, Number(params.get("page"))) : 1;
  const q = (params.get("q") ?? "").trim().slice(0, 120);
  const genre = (params.get("genre") ?? "").trim().slice(0, 80);
  const lang = kind === "manga" && /^[a-z]{2,12}$/.test(params.get("lang") ?? "") ? params.get("lang")! : "";
  return { query: { q, kind, genre, year, rating, sort, page, lang }, filters: { q, kind, genre, year, rating, sort, lang } };
}

export type CatalogueQueryResult = {
  items: CatalogueQueryItem[];
  total: number;
  page: number;
  pages: number;
  pageSize: number;
  genres: string[];
  years: string[];
  ratings: string[];
  mangaLanguages: Array<{ code: string; label: string }>;
};

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const ANIME_GENRE = /anim(?:ation|e|é)/i;

const COMPUTED_FIELDS: Document = {
  $addFields: {
    _overrideGenres: {
      $cond: [{ $isArray: "$adminOverride.genres" }, "$adminOverride.genres", []],
    },
    _affiche: {
      $let: {
        vars: {
          oa: { $ifNull: ["$adminOverride.affiche", ""] },
          a: { $ifNull: ["$affiche", ""] },
          s: { $ifNull: ["$afficheSmall", ""] },
        },
        in: {
          $cond: [
            { $gt: [{ $strLenCP: "$$oa" }, 0] },
            "$$oa",
            {
              $cond: [
                { $gt: [{ $strLenCP: "$$a" }, 0] },
                "$$a",
                { $cond: [{ $gt: [{ $strLenCP: "$$s" }, 0] }, "$$s", null] },
              ],
            },
          ],
        },
      },
    },
    _banniere: {
      $let: {
        vars: {
          ob: { $ifNull: ["$adminOverride.banniere", ""] },
          b: { $ifNull: ["$banniere", ""] },
        },
        in: {
          $cond: [
            { $gt: [{ $strLenCP: "$$ob" }, 0] },
            "$$ob",
            { $cond: [{ $gt: [{ $strLenCP: "$$b" }, 0] }, "$$b", null] },
          ],
        },
      },
    },
  },
};

const COMPUTED_FIELDS_2: Document = {
  $addFields: {
    _title: {
      $let: {
        vars: {
          ot: { $ifNull: ["$adminOverride.titre", ""] },
          t: { $ifNull: ["$title", ""] },
          orig: { $ifNull: ["$originalTitle", ""] },
          fr: { $ifNull: ["$titles.fr", ""] },
        },
        in: {
          $cond: [
            { $gt: [{ $strLenCP: "$$ot" }, 0] },
            "$$ot",
            {
              $cond: [
                { $gt: [{ $strLenCP: "$$t" }, 0] },
                "$$t",
                {
                  $cond: [
                    { $gt: [{ $strLenCP: "$$orig" }, 0] },
                    "$$orig",
                    "$$fr",
                  ],
                },
              ],
            },
          ],
        },
      },
    },
    _genres: {
      $cond: [
        { $gt: [{ $size: "$_overrideGenres" }, 0] },
        "$_overrideGenres",
        { $ifNull: ["$genres", []] },
      ],
    },
    _date: {
      $cond: [
        { $gt: [{ $strLenCP: { $ifNull: ["$adminOverride.date", ""] } }, 0] },
        "$adminOverride.date",
        {
          $cond: [
            { $gt: [{ $strLenCP: { $ifNull: ["$startDate", ""] } }, 0] },
            "$startDate",
            {
              $cond: [
                { $gt: [{ $ifNull: ["$year", 0] }, 0] },
                { $concat: [{ $toString: "$year" }, "-01-01"] },
                "",
              ],
            },
          ],
        },
      ],
    },
    _score: {
      $convert: {
        input: { $ifNull: ["$rating", "$tmdbRating"] },
        to: "double",
        onError: 0,
        onNull: 0,
      },
    },
    _popularite: {
      $convert: { input: { $ifNull: ["$popularite", 0] }, to: "double", onError: 0, onNull: 0 },
    },
    _recent: { $ifNull: ["$sourceActivityAt", "$createdAt"] },
  },
};

const COMPUTED_KIND: Document = {
  $addFields: {
    _kind: {
      $cond: [
        {
          $or: [
            { $regexMatch: { input: { $ifNull: ["$format", ""] }, regex: /^(film|movie)$/i } },
            { $regexMatch: { input: { $ifNull: ["$id", ""] }, regex: /^movie-/i } },
          ],
        },
        "film",
        {
          $cond: [
            {
              $gt: [
                {
                  $size: {
                    $filter: {
                      input: "$_genres",
                      as: "g",
                      cond: {
                        $regexMatch: {
                          input: { $cond: [{ $eq: [{ $type: "$$g" }, "string"] }, "$$g", ""] },
                          regex: ANIME_GENRE,
                        },
                      },
                    },
                  },
                },
                0,
              ],
            },
            "anime",
            "serie",
          ],
        },
      ],
    },
  },
};

async function runCatalogueBrowserQuery(params: CatalogueQueryParams): Promise<CatalogueQueryResult> {
  const db = await getDb();
  const catalogue = scopedCollection<Document>(db, COLLECTIONS.catalogue, KINDS.anime);
  const pageSize = CATALOGUE_PAGE_SIZE;
  const page = Math.max(1, Math.floor(params.page || 1));
  const visibility = catalogueVisibilityClauses(await loadCatalogueExclusions());
  const includeMangas = params.kind === "tout" || params.kind === "manga";
  const entries: MangaEntry[] = includeMangas ? await listMangas().catch(() => []) : [];
  const mangaLanguages = [...new Map<string, MangaLanguage>(entries.flatMap(entry => entry.variants.flatMap(variant => variant.langs.map(lang => [lang.code, lang] as const)))).values()];
  const mangaInfo = entries.length ? await scopedCollection<{ _id: string; info?: MangaInfo }>(db, COLLECTIONS.mangas, KINDS.manga)
    .find({ _id: { $in: entries.map(entry => entry.slug) } }, { projection: { info: 1 } }).toArray().catch(() => []) : [];
  const infoBySlug = new Map(mangaInfo.map(doc => [doc._id, doc.info]));
  const terms = normalizeTitle(params.q).split(" ").filter(Boolean);
  const mangaRows = entries.flatMap(entry => {
    const info = infoBySlug.get(entry.slug) ?? entry.info;
    const title = info?.titre?.trim() || entry.titre;
    const aliases = [entry.titre, entry.titreScan ?? "", entry.slug.replace(/[-_]+/g, " ")];
    if (!terms.every(term => normalizeTitle([title, ...aliases].join(" ")).includes(term))) return [];
    const languages = [...new Set<string>(entry.variants.flatMap(variant => variant.langs.map(lang => lang.code)))];
    if (params.kind === "manga" && params.lang && !languages.includes(params.lang)) return [];
    languages.sort((a, b) => (a === "vf" ? -1 : b === "vf" ? 1 : a.localeCompare(b)));
    const format = entry.variants.some(variant => /webtoon/i.test(variant.label)) ? "Webtoon" : "Manga";
    const poster = info?.affiche ?? entry.affiche;
    return [{
      id: `manga:${entry.slug}`, _title: title, _kind: "manga", _affiche: poster, _banniere: info?.banniere ?? null,
      _genres: info?.genres ?? [], _date: info?.year ? `${info.year}-01-01` : "", _score: info?.score ?? 0,
      _recent: new Date(entry.addedAt ?? 0), _popularite: 0,
      autresNoms: aliases.filter(Boolean),
      manga: { slug: entry.slug, label: format, addedAt: entry.addedAt ?? 0, fallbackPoster: poster },
    }];
  });
  // Réutilise l'inventaire local, sans réimporter de fiches ni lancer de scraper.
  // Le document de stockage existe dès que listMangas renvoie des entrées.
  const mangaUnion: Document[] = mangaRows.length ? [{ $unionWith: {
    coll: COLLECTIONS.accueil,
    pipeline: [
      { $match: { kind: KINDS.veille, _id: "mangas-catalogue-v5" } },
      { $limit: 1 },
      { $project: { _id: 0, rows: { $literal: mangaRows } } },
      { $unwind: "$rows" }, { $replaceRoot: { newRoot: "$rows" } },
    ],
  } }] : [];


  const q = params.q.trim().slice(0, 120);
  const queryMatch: Document = {};
  if (q) {
    const regex = new RegExp(escapeRegex(q), "i");
    queryMatch.$or = [
      { _title: regex },
      { originalTitle: regex },
      { "titles.fr": regex },
      { "titles.en": regex },
      { "titles.romaji": regex },
      { "titles.ja_jp": regex },
      { synonyms: regex },
      { "adminOverride.autresNoms": regex },
      { id: regex },
    ];
  }
  if (params.kind !== "tout") queryMatch._kind = params.kind;

  const yearMatch: Document = params.year ? { _date: new RegExp(`^${params.year}`) } : {};
  const ratingMatch: Document = params.rating ? { _score: { $gte: Number(params.rating) } } : {};
  const genreMatch: Document = params.genre ? { _genres: params.genre } : {};
  const fullMatch: Document = { ...genreMatch, ...yearMatch, ...ratingMatch };

  const sortSpec: Document =
    params.sort === "az" || params.sort === "za"
      ? { _title: params.sort === "za" ? -1 : 1, id: 1 }
      : params.sort === "recent"
        ? { _recent: -1, _date: -1, _score: -1, _title: 1 }
        : params.sort === "note"
          ? { _score: -1, _date: -1, _title: 1 }
          : params.kind === "manga" ? { _recent: -1, _title: 1, id: 1 } : { _popularite: -1, _score: -1, _date: -1, _title: 1, id: 1 };

  const mixedPopularity = params.kind === "tout" && params.sort === "populaire" && mangaRows.length > 0;
  // Dans le tri par popularité, une place sur six revient aux mangas.
  // Dès qu'une famille est épuisée, les autres titres remplissent les places.
  const mixedSlice = (targetPage: number, videoTotal: number, mangaTotal: number) => {
    const prefix = (n: number) => {
      const count = Math.min(n, videoTotal + mangaTotal);
      const manga = Math.max(0, count - videoTotal, Math.min(mangaTotal, Math.floor(count / 6)));
      return { manga, video: count - manga };
    };
    const before = prefix((targetPage - 1) * pageSize);
    const after = prefix(targetPage * pageSize);
    return { videoSkip: before.video, videoLimit: after.video - before.video, mangaSkip: before.manga, mangaLimit: after.manga - before.manga };
  };
  const resultStage = (skip: number, limit: number, typeMatch: Document = {}): Document[] => [
    { $match: { ...fullMatch, ...typeMatch } },
    { $sort: sortSpec },
    { $skip: skip },
    { $limit: Math.max(1, limit) },
    ...(limit === 0 ? [{ $match: { id: { $exists: false } } }] : []),
    {
      $project: {
        _id: 0,
        id: 1,
        titre: "$_title",
        type: "$_kind",
        affiche: "$_affiche",
        banniere: "$_banniere",
        genres: "$_genres",
        date: "$_date",
        score: "$_score",
        autresNoms: { $ifNull: ["$autresNoms", { $ifNull: ["$adminOverride.autresNoms", []] }] },
        manga: 1,
      },
    },
  ];

  async function run(targetPage: number, slice = mixedSlice(targetPage, Number.MAX_SAFE_INTEGER - mangaRows.length, mangaRows.length)) {
    const [facets] = await catalogue
      .aggregate([
        ...(params.kind === "manga" ? [{ $match: { _id: { $exists: false } } }] : [
          { $match: { mergedInto: { $exists: false }, $and: visibility } },
          COMPUTED_FIELDS,
          COMPUTED_FIELDS_2,
          COMPUTED_KIND,
          ...(Object.keys(queryMatch).length ? [{ $match: queryMatch }] : []),
        ]),
        ...mangaUnion,
        // Ne pas faire passer les saisons et épisodes complets dans le tri.
        { $project: { _id: 0, id: 1, _title: 1, _kind: 1, _affiche: 1, _banniere: 1, _genres: 1, _date: 1, _score: 1, _popularite: 1, _recent: 1, manga: 1, autresNoms: { $ifNull: ["$autresNoms", { $ifNull: ["$adminOverride.autresNoms", []] }] } } },
        {
          $facet: {
            ...(mixedPopularity ? {
              videoResult: resultStage(slice.videoSkip, slice.videoLimit, { _kind: { $ne: "manga" } }),
              mangaResult: resultStage(slice.mangaSkip, slice.mangaLimit, { _kind: "manga" }),
              mixedCounts: [{ $match: fullMatch }, { $group: { _id: { $eq: ["$_kind", "manga"] }, n: { $sum: 1 } } }],
            } : { result: resultStage((targetPage - 1) * pageSize, pageSize) }),
            total: [{ $match: fullMatch }, { $count: "n" }],
            genres: [
              { $match: { ...yearMatch, ...ratingMatch } },
              { $unwind: "$_genres" },
              { $match: { _genres: { $type: "string", $ne: "" } } },
              { $group: { _id: "$_genres", count: { $sum: 1 } } },
              { $sort: { count: -1, _id: 1 } },
              { $limit: 30 },
            ],
            years: [
              { $match: { ...genreMatch, ...ratingMatch, _date: { $regex: /^\d{4}/ } } },
              { $group: { _id: { $substrCP: ["$_date", 0, 4] } } },
              { $sort: { _id: -1 } },
            ],
            maxScore: [
              { $match: { ...genreMatch, ...yearMatch } },
              { $group: { _id: null, max: { $max: "$_score" } } },
            ],
          },
        },
      ], { collation: { locale: "fr", strength: 1 }, allowDiskUse: true })
      .toArray();
    return facets as {
      result?: Array<Record<string, unknown>>;
      videoResult?: Array<Record<string, unknown>>;
      mangaResult?: Array<Record<string, unknown>>;
      mixedCounts?: Array<{ _id: boolean; n: number }>;
      total: Array<{ n: number }>;
      genres: Array<{ _id: string; count: number }>;
      years: Array<{ _id: string }>;
      maxScore: Array<{ max?: number }>;
    };
  }

  let slice = mixedSlice(page, Number.MAX_SAFE_INTEGER - mangaRows.length, mangaRows.length);
  let data = await run(page, slice);
  const total = data.total[0]?.n ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, pages);
  if (mixedPopularity) {
    const videoTotal = data.mixedCounts?.find(row => !row._id)?.n ?? 0;
    const mangaTotal = data.mixedCounts?.find(row => row._id)?.n ?? 0;
    const actual = mixedSlice(currentPage, videoTotal, mangaTotal);
    if (JSON.stringify(actual) !== JSON.stringify(slice) && total > 0) data = await run(currentPage, actual);
    slice = actual;
    const videos = data.videoResult ?? [];
    const mangas = data.mangaResult ?? [];
    // Les rangs sont globaux : la même séquence est conservée entre les pages.
    data.result = [
      ...videos.map((item, index) => ({ item, rank: (slice.videoSkip + index + 1) * 2 })),
      ...mangas.map((item, index) => ({ item, rank: (slice.mangaSkip + index + 1) * 10 + 1 })),
    ].sort((a, b) => a.rank - b.rank).map(row => row.item);
  } else if (page > pages && total > 0) {
    data = await run(pages);
  }

  const items: CatalogueQueryItem[] = (data.result ?? []).map((item) => ({
    id: String(item.id ?? ""),
    titre: typeof item.titre === "string" && item.titre.trim() ? item.titre : "Anime",
    type: typeof item.type === "string" ? item.type : "serie",
    affiche: typeof item.affiche === "string" && item.affiche ? item.affiche : null,
    banniere: typeof item.banniere === "string" && item.banniere ? item.banniere : null,
    genres: Array.isArray(item.genres)
      ? item.genres.filter((g): g is string => typeof g === "string")
      : [],
    date: typeof item.date === "string" ? item.date : "",
    score: Number(item.score) || 0,
    autresNoms: Array.isArray(item.autresNoms)
      ? item.autresNoms.filter((n): n is string => typeof n === "string")
      : [],
    sourceUpdatedAt: null,
    animeSource: false,
    ...(item.manga ? { manga: item.manga as NonNullable<CatalogueQueryItem["manga"]> } : {}),
  }));
  const [hd, covers] = await Promise.all([
    hdIds(items.filter(item => !item.manga).map(item => item.id)),
    loadMangaCovers(items.flatMap(item => item.manga ? [item.manga.slug] : [])),
  ]);
  for (const item of items) {
    if (item.manga) item.affiche = mangaCoverDisplayUrl(covers[item.manga.slug]) ?? item.affiche;
    else item.hd = hd.has(item.id);
  }

  const maxScore = Number(data.maxScore?.[0]?.max ?? 0);
  const ratingOptions = ["5", "6", "7", "8", "9"].filter((value) => maxScore >= Number(value));

  return {
    items,
    total,
    page: currentPage,
    pages,
    pageSize,
    genres: (data.genres ?? []).map((row) => row._id).filter(Boolean),
    years: (data.years ?? []).map((row) => row._id).filter(Boolean),
    ratings: ratingOptions,
    mangaLanguages,
  };
}

const CATALOGUE_QUERY_CACHE_TTL = 30_000;
const CATALOGUE_QUERY_CACHE_MAX = 160;

/** Même résultat pendant 30 s : les allers-retours entre catégories/filtres sont instantanés. */
export async function queryCatalogueBrowser(params: CatalogueQueryParams): Promise<CatalogueQueryResult> {
  const cache = catalogueQueryCache();
  const version = cache.version;
  const key = JSON.stringify([
    params.q.trim(),
    params.kind,
    params.genre,
    params.year,
    params.rating,
    params.sort,
    Math.max(1, Math.floor(params.page || 1)),
    params.lang,
  ]);
  const hit = cache.entries.get(key);
  if (hit && Date.now() - hit.at < CATALOGUE_QUERY_CACHE_TTL) return hit.value;
  const pending = cache.pending.get(key);
  if (pending) return pending;
  let request: Promise<CatalogueQueryResult>;
  request = runCatalogueBrowserQuery(params)
    .then((value) => {
      if (cache.version === version) {
        cache.entries.set(key, { at: Date.now(), value });
        if (cache.entries.size > CATALOGUE_QUERY_CACHE_MAX) {
          const oldest = cache.entries.keys().next().value;
          if (oldest !== undefined) cache.entries.delete(oldest);
        }
      }
      return value;
    })
    .finally(() => {
      if (cache.pending.get(key) === request) cache.pending.delete(key);
    });
  cache.pending.set(key, request);
  return request;
}

function shuffleItems<T>(items: T[]): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const target = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[target]] = [copy[target]!, copy[index]!];
  }
  return copy;
}

/** Suggestions aléatoires dans les genres de l'historique du membre. */
export async function getCatalogueSuggestions(params: {
  genres?: string[];
  excludeIds?: string[];
  limit?: number;
  includeMangas?: boolean;
}): Promise<CatalogueQueryItem[]> {
  const genres = [...new Set((params.genres ?? []).map((genre) => genre.trim()).filter(Boolean))].slice(0, 8);
  const limit = Math.min(20, Math.max(1, Math.floor(params.limit ?? 10)));
  const exclude = [...new Set(params.excludeIds ?? [])];
  const db = await getDb();
  const catalogue = scopedCollection<Document>(db, COLLECTIONS.catalogue, KINDS.anime);
  const visibility = catalogueVisibilityClauses(await loadCatalogueExclusions());
  const filters: Document[] = [...visibility];
  if (exclude.length) filters.push({ id: { $nin: exclude } });
  if (genres.length) {
    filters.push({ $or: genres.flatMap((genre) => [{ genres: genre }, { "adminOverride.genres": genre }]) });
  }

  const rows = await catalogue.aggregate([
    { $match: { mergedInto: { $exists: false }, $and: filters } },
    { $sample: { size: Math.min(80, Math.max(limit * 6, 24)) } },
    COMPUTED_FIELDS,
    COMPUTED_FIELDS_2,
    COMPUTED_KIND,
    {
      $project: {
        _id: 0,
        id: 1,
        titre: "$_title",
        type: "$_kind",
        affiche: "$_affiche",
        banniere: "$_banniere",
        genres: "$_genres",
        date: "$_date",
        score: "$_score",
      },
    },
  ], { collation: { locale: "fr", strength: 1 }, allowDiskUse: true }).toArray();

  const videos: CatalogueQueryItem[] = rows.flatMap((row) => {
    const id = typeof row.id === "string" ? row.id : "";
    if (!id || exclude.includes(id)) return [];
    const affiche = typeof row.affiche === "string" && row.affiche ? row.affiche : null;
    const banniere = typeof row.banniere === "string" && row.banniere ? row.banniere : null;
    if (!affiche && !banniere) return [];
    return [{
      id,
      titre: typeof row.titre === "string" && row.titre.trim() ? row.titre : "Anime",
      type: typeof row.type === "string" ? row.type : "serie",
      affiche,
      banniere,
      genres: Array.isArray(row.genres) ? row.genres.filter((genre): genre is string => typeof genre === "string") : [],
      date: typeof row.date === "string" ? row.date : "",
      score: Number(row.score) || 0,
      autresNoms: [],
      sourceUpdatedAt: null,
      animeSource: false,
    }];
  });

  let mangas: CatalogueQueryItem[] = [];
  if (params.includeMangas !== false) {
    const entries: MangaEntry[] = await listMangas().catch((): MangaEntry[] => []);
    if (entries.length) {
      const infoDocs = await scopedCollection<{ _id: string; info?: MangaInfo }>(db, COLLECTIONS.mangas, KINDS.manga)
        .find({ _id: { $in: entries.map((entry) => entry.slug) } }, { projection: { info: 1 } })
        .toArray().catch(() => []);
      const infoBySlug = new Map<string, MangaInfo | null>(
        infoDocs.map((doc): [string, MangaInfo | null] => [String(doc._id), doc.info ?? null]),
      );
      const storedCovers = await loadMangaCovers(entries.map((entry) => entry.slug));
      const candidates = entries.flatMap((entry) => {
        const id = `manga:${entry.slug}`;
        if (exclude.includes(id)) return [];
        const info = infoBySlug.get(entry.slug) ?? entry.info ?? null;
        const entryGenres = info?.genres ?? [];
        if (genres.length && !entryGenres.some((genre) => genres.includes(genre))) return [];
        const tmdbPoster = info?.affiche ?? entry.affiche ?? null;
        const firstChapter = storedCovers[entry.slug] ? mangaCoverDisplayUrl(storedCovers[entry.slug]) : null;
        const poster = firstChapter ?? tmdbPoster;
        const banniere = info?.banniere ?? null;
        const format = entry.variants.some((variant) => /webtoon/i.test(variant.label)) ? "Webtoon" : "Manga";
        return [{
          id,
          titre: info?.titre?.trim() || entry.titre,
          type: "manga",
          affiche: poster,
          banniere,
          genres: entryGenres,
          date: info?.year ? `${info.year}-01-01` : "",
          score: info?.score ?? 0,
          autresNoms: [],
          sourceUpdatedAt: null,
          animeSource: false,
          manga: {
            slug: entry.slug,
            label: format,
            addedAt: entry.addedAt ?? 0,
            fallbackPoster: tmdbPoster,
          },
        } satisfies CatalogueQueryItem];
      });
      mangas = shuffleItems(candidates).slice(0, Math.max(1, Math.min(3, Math.floor(limit / 4))));
    }
  }

  return shuffleItems([...videos.slice(0, limit), ...mangas]).slice(0, limit);
}
