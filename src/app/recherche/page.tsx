import type { Metadata } from "next";

import { SearchOpen } from "@/components/search-open";

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}): Promise<Metadata> {
  const query = ((await searchParams).q ?? "").trim();
  return {
    title: query ? `CornFlix · Recherche · « ${query} »` : "CornFlix · Recherche",
    description: "Recherchez un film, une série ou un anime disponible sur CornFlix.",
  };
}

export const dynamic = "force-dynamic";

/**
 * Adresse de repli : la recherche est une fenêtre (maquette « Recherche pop
 * up »). Ouverte directement par son adresse, on affiche la page d'accueil et
 * la fenêtre par-dessus.
 */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const params = await searchParams;
  return <SearchOpen query={(params.q ?? "").trim()} />;
}
