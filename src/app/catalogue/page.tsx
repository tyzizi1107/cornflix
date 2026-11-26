import type { Metadata } from "next";

import { CatalogueBrowser } from "@/components/catalogue-browser";
import { catalogueBrowserData } from "@/lib/animes";

export const metadata: Metadata = {
  title: "Catalogue",
  description: "Parcourez les films et séries disponibles sur Miaw : recherche, genres, tri et pagination.",
};

export const dynamic = "force-dynamic";

type SearchParams = {
  q?: string;
  genre?: string;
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
export default async function CataloguePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const { items, genres, languages } = await catalogueBrowserData(params.q ?? "");
  // `?type=` garde le filtre de type dans l'adresse (liens partagés).
  const initialKind = (["tout", "film", "serie", "anime"] as const).includes(
    (params.type ?? "tout") as "tout",
  )
    ? ((params.type ?? "tout") as "tout" | "film" | "serie" | "anime")
    : "tout";

  return (
    <main className="relative isolate min-h-screen bg-[#0d0b12]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[420px] bg-[radial-gradient(ellipse_at_20%_-10%,rgba(65,0,154,0.35),transparent_55%)]"
      />
      <CatalogueBrowser
        items={items}
        genres={genres}
        languages={languages}
        initialQuery={params.q ?? ""}
        initialGenre={params.genre ?? ""}
        initialKind={initialKind}
        initialSort={params.sort ?? "populaire"}
      />
    </main>
  );
}
