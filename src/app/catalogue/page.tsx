import type { Metadata } from "next";

import { CatalogueBrowser, type CatalogueBrowserItem } from "@/components/catalogue-browser";
import { catalogueBrowserData } from "@/lib/animes";

export const metadata: Metadata = {
  title: "CornFlix",
  description: "Parcourez les films et séries disponibles sur CornFlix : recherche, genres, tri et pagination.",
};

export const dynamic = "force-dynamic";

type SearchParams = {
  q?: string;
  genre?: string;
  year?: string;
  rating?: string;
  sort?: string;
  page?: string;
  type?: string;
};

/**
 * Le catalogue.
 *
 * La page ne lit que la liste du plan Miaw (mémorisée côté serveur) et passe
 * tout au navigateur : tri, recherche par titre et filtre par genre s'y font
 * instantanément, et l'adresse garde les filtres (`?q=`, `?genre=`, `?sort=`,
 * `?page=`) sans rechargement.
 */
export default async function CataloguePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const { items } = await catalogueBrowserData(params.q ?? "");
  // `?type=` garde le filtre de type dans l'adresse (liens partagés).
  const initialKind = (["tout", "film", "serie", "anime"] as const).includes((params.type ?? "tout") as "tout")
    ? ((params.type ?? "tout") as "tout" | "film" | "serie" | "anime")
    : "tout";

  return (
    <main className="relative isolate min-h-screen">
      <CatalogueBrowser
        key={JSON.stringify([params.q, params.genre, params.year, params.type, params.sort, params.rating])}
        initialYear={/^\d{4}$/.test(params.year ?? "") ? params.year : ""}
        items={items.map((item): CatalogueBrowserItem => ({
          id: item.id,
          titre: item.titre,
          autresNoms: item.autresNoms,
          type: item.type,
          affiche: item.affiche,
          genres: item.genres,
          date: item.date,
          score: item.score,
        }))}
        initialRating={["5", "6", "7", "8", "9"].includes(params.rating ?? "") ? params.rating : ""}
        initialQuery={params.q ?? ""}
        initialGenre={params.genre ?? ""}
        initialKind={initialKind}
        initialSort={params.sort ?? "populaire"}
      />
    </main>
  );
}
