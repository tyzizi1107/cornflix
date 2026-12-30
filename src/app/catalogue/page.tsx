import type { Metadata } from "next";

import { CatalogueBrowser } from "@/components/catalogue-browser";
import {
  queryCatalogueBrowser,
  type CatalogueKindFilter,
  type CatalogueSortParam,
} from "@/lib/catalogue-query";

export const metadata: Metadata = {
  title: "Catalogue de films, séries et animes · CornFlix",
  description: "Parcourez les films et séries disponibles sur CornFlix : recherche, genres, tri et pagination.",
};

export const dynamic = "force-dynamic";

type SearchParams = {
  source?: string;
  q?: string;
  genre?: string;
  year?: string;
  rating?: string;
  sort?: string;
  page?: string;
  type?: string;
};

const KINDS: CatalogueKindFilter[] = ["tout", "film", "serie", "anime"];
const SORTS: CatalogueSortParam[] = ["populaire", "note", "recent", "az"];
const RATINGS = ["5", "6", "7", "8", "9"];

/**
 * Le catalogue.
 *
 * Chaque page demande seulement ses 30 titres à MongoDB. La recherche, les
 * filtres, le tri et le numéro de page restent dans l'adresse (`?q=`, `?type=`,
 * `?genre=`, `?year=`, `?rating=`, `?sort=`, `?page=`), comme sur Miaw.
 */
export default async function CataloguePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const kind = KINDS.includes((params.type ?? "tout") as CatalogueKindFilter)
    ? ((params.type ?? "tout") as CatalogueKindFilter)
    : "tout";
  const sort = SORTS.includes((params.sort ?? "populaire") as CatalogueSortParam)
    ? ((params.sort ?? "populaire") as CatalogueSortParam)
    : "populaire";
  const year = /^\d{4}$/.test(params.year ?? "") ? params.year! : "";
  const rating = RATINGS.includes(params.rating ?? "") ? params.rating! : "";
  const page = /^\d+$/.test(params.page ?? "") ? Math.max(1, Number(params.page)) : 1;
  const q = (params.q ?? "").trim().slice(0, 120);
  const genre = params.genre ?? "";

  const data = await queryCatalogueBrowser({ q, kind, genre, year, rating, sort, page });

  return (
    <main className="relative isolate min-h-screen">
      <CatalogueBrowser
        items={data.items}
        total={data.total}
        page={data.page}
        pages={data.pages}
        pageSize={data.pageSize}
        filters={{ q, kind, genre, year, rating, sort }}
        genres={data.genres}
        years={data.years}
        ratings={data.ratings}
      />
    </main>
  );
}
