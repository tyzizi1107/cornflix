import type { Document } from "mongodb";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "./mongodb";
import { catalogueVisibilityClauses, loadCatalogueExclusions } from "./catalogue-db";
import { hdIds } from "./availability";

export const CATALOGUE_PAGE_SIZE = 54;
export type CatalogueKindFilter = "tout" | "film" | "serie" | "anime";
export type CatalogueSortParam = "populaire" | "note" | "recent" | "az";

export type CatalogueQueryParams = {
  q: string;
  kind: CatalogueKindFilter;
  genre: string;
  year: string;
  rating: string;
  sort: CatalogueSortParam;
  page: number;
};

export type CatalogueQueryItem = {
  id: string;
  titre: string;
  autresNoms: string[];
  type: string;
  affiche: string | null;
  genres: string[];
  date: string;
  score: number;
  sourceUpdatedAt: number | null;
  animeSource: boolean;
  hd?: boolean;
};

export type CatalogueQueryResult = {
  items: CatalogueQueryItem[];
  total: number;
  page: number;
  pages: number;
  pageSize: number;
  genres: string[];
  years: string[];
  ratings: string[];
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

export async function queryCatalogueBrowser(params: CatalogueQueryParams): Promise<CatalogueQueryResult> {
  const db = await getDb();
  const catalogue = scopedCollection<Document>(db, COLLECTIONS.catalogue, KINDS.anime);
  const pageSize = CATALOGUE_PAGE_SIZE;
  const page = Math.max(1, Math.floor(params.page || 1));
  const visibility = catalogueVisibilityClauses(await loadCatalogueExclusions());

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
    params.sort === "az"
      ? { _title: 1 }
      : params.sort === "recent"
        ? { _recent: -1, _date: -1, _score: -1, _title: 1 }
        : params.sort === "note"
          ? { _score: -1, _date: -1, _title: 1 }
          : { _popularite: -1, _score: -1, _date: -1, _title: 1 };

  const resultStage = (targetPage: number): Document[] => [
    { $match: fullMatch },
    { $sort: sortSpec },
    { $skip: (targetPage - 1) * pageSize },
    { $limit: pageSize },
    {
      $project: {
        _id: 0,
        id: 1,
        titre: "$_title",
        type: "$_kind",
        affiche: "$_affiche",
        genres: "$_genres",
        date: "$_date",
        score: "$_score",
        autresNoms: { $ifNull: ["$adminOverride.autresNoms", []] },
      },
    },
  ];

  async function run(targetPage: number) {
    const [facets] = await catalogue
      .aggregate([
        { $match: { mergedInto: { $exists: false }, $and: visibility } },
        COMPUTED_FIELDS,
        COMPUTED_FIELDS_2,
        COMPUTED_KIND,
        // La recherche et le type sont communs à toutes les listes : on les
        // applique une seule fois avant les facets, au lieu de les répéter
        // dans chaque branche.
        ...(Object.keys(queryMatch).length ? [{ $match: queryMatch }] : []),
        {
          $facet: {
            result: resultStage(targetPage),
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
      ], { collation: { locale: "fr", strength: 1 } })
      .toArray();
    return facets as {
      result: Array<Record<string, unknown>>;
      total: Array<{ n: number }>;
      genres: Array<{ _id: string; count: number }>;
      years: Array<{ _id: string }>;
      maxScore: Array<{ max?: number }>;
    };
  }

  let data = await run(page);
  const total = data.total[0]?.n ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (page > pages && total > 0) {
    data = await run(pages);
  }
  const currentPage = Math.min(page, pages);

  const items: CatalogueQueryItem[] = (data.result ?? []).map((item) => ({
    id: String(item.id ?? ""),
    titre: typeof item.titre === "string" && item.titre.trim() ? item.titre : "Anime",
    type: typeof item.type === "string" ? item.type : "serie",
    affiche: typeof item.affiche === "string" && item.affiche ? item.affiche : null,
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
  }));
  const hd = await hdIds(items.map((item) => item.id));
  for (const item of items) item.hd = hd.has(item.id);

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
  };
}
