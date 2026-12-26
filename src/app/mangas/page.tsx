import type { Metadata } from "next";

import { MangaBrowser } from "@/components/mangas/manga-browser";
import { listMangas } from "@/lib/mangas";

export const metadata: Metadata = {
  title: "Mangas · CornFlix",
  description: "Lisez les scans et webtoons des animes chapitre par chapitre sur CornFlix.",
};

export const dynamic = "force-dynamic";

export default async function MangasPage({ searchParams }: { searchParams: Promise<{ q?: string; lang?: string; sort?: string }> }) {
  const query = await searchParams;
  const entries = await listMangas().catch(() => []);
  return (
    <main className="relative isolate min-h-screen">
      <MangaBrowser entries={entries} initialQuery={query.q} initialLang={query.lang} initialSort={query.sort} />
    </main>
  );
}
