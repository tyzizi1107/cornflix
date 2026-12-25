import { NextResponse } from "next/server";

import { isMangaSlug } from "@/lib/manga-progress";
import { listMangas } from "@/lib/mangas";

export const dynamic = "force-dynamic";

/** Métadonnées d'affichage des mangas en cours de lecture (section d'accueil). */
export async function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get("slugs") ?? "";
  const slugs = [...new Set(
    raw.split(",").map((slug) => slug.trim()).filter(isMangaSlug),
  )].slice(0, 30);
  if (!slugs.length) return NextResponse.json({ items: [] });

  try {
    const entries = await listMangas();
    const bySlug = new Map(entries.map((entry) => [entry.slug, entry]));
    const items = slugs.flatMap((slug) => {
      const entry = bySlug.get(slug);
      if (!entry) return [];
      return [{
        slug,
        titre: entry.info?.titre ?? entry.titre,
        affiche: entry.info?.affiche ?? entry.affiche,
        banniere: entry.info?.banniere ?? null,
      }];
    });
    return NextResponse.json({ items }, {
      headers: { "Cache-Control": "public, max-age=300, s-maxage=300, stale-while-revalidate=600" },
    });
  } catch (cause) {
    console.error("[api/mangas/progress-details] erreur :", cause);
    return NextResponse.json({ error: "Catalogue de mangas indisponible." }, { status: 503 });
  }
}
