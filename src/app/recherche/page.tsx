import type { Metadata } from "next";

import { SearchPopup } from "@/components/search-popup";

export const metadata: Metadata = {
  title: "Recherche",
  description: "Recherchez un film, une série ou un anime disponible sur AnimeVision.",
};

export const dynamic = "force-dynamic";

/** La recherche est une fenêtre, comme dans la maquette « Recherche pop up ». */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const params = await searchParams;
  return <SearchPopup initialQuery={(params.q ?? "").trim()} />;
}
