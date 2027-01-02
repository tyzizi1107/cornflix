import type { Metadata } from "next";

import { CatalogueBrowser } from "@/components/catalogue-browser";
import { catalogueQueryFromSearchParams, queryCatalogueBrowser } from "@/lib/catalogue-query";

export const metadata: Metadata = {
  title: "CornFlix · Catalogue",
  description: "Parcourez les films, séries, animes et mangas disponibles sur CornFlix : recherche, genres, tri et pagination.",
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * Le catalogue.
 *
 * Chaque page demande seulement ses 55 titres à MongoDB. La recherche, les
 * filtres, le tri et le numéro de page restent dans l'adresse (`?q=`, `?type=`,
 * `?genre=`, `?year=`, `?rating=`, `?sort=`, `?page=`), comme sur Miaw.
 */
export default async function CataloguePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const urlParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string") urlParams.set(key, value);
  }
  const { query, filters } = catalogueQueryFromSearchParams(urlParams);
  const data = await queryCatalogueBrowser(query);

  return (
    <main className="relative isolate min-h-screen">
      <CatalogueBrowser
        items={data.items}
        total={data.total}
        page={data.page}
        pages={data.pages}
        pageSize={data.pageSize}
        filters={filters}
        mangaLanguages={data.mangaLanguages}
        genres={data.genres}
        years={data.years}
        ratings={data.ratings}
      />
    </main>
  );
}
