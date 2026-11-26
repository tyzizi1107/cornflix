import type { Metadata } from "next";

import { CatalogueBrowser } from "@/components/catalogue-browser";
import { StarIcon } from "@/components/icons";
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
  const { items, genres } = await catalogueBrowserData();

  return (
    <main className="relative isolate mx-auto min-h-screen max-w-[1440px] px-4 pb-24 pt-24 sm:px-6 lg:px-8">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[420px] bg-[radial-gradient(ellipse_at_20%_-10%,rgba(65,0,154,0.45),transparent_55%)]"
      />

      <header className="flex flex-col gap-8 border-b border-line pb-8 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <p className="eyebrow">Catalogue</p>
          <h1 className="page-title mt-3 text-4xl text-ink sm:text-5xl">
            Trouve ton prochain film ou ta prochaine série
          </h1>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted">
            Films et séries disponibles sur Miaw, en VF ou en VOSTFR.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="rounded-2xl border border-line bg-panel/70 px-4 py-3">
            <p className="eyebrow">Au catalogue</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-ink">
              {items.length.toLocaleString("fr-FR")}
            </p>
          </div>
          <div className="rounded-2xl border border-brand/35 bg-brand/15 px-4 py-3">
            <p className="eyebrow text-brand-2/80">Genres</p>
            <p className="mt-1 flex items-center gap-1.5 text-2xl font-semibold tabular-nums text-brand-2">
              <StarIcon className="h-4 w-4" /> {genres.length.toLocaleString("fr-FR")}
            </p>
          </div>
        </div>
      </header>

      <CatalogueBrowser
        items={items}
        genres={genres}
        initialQuery={params.q ?? ""}
        initialGenre={params.genre ?? ""}
        initialSort={params.sort ?? "note"}
        initialPage={Number.parseInt(params.page ?? "1", 10) || 1}
      />
    </main>
  );
}
