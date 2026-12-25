import { NextResponse } from "next/server";

import { isMangaSlug } from "@/lib/manga-progress";
import type { MangaInfo } from "@/lib/mangas-types";
import { COLLECTIONS, getDb } from "@/lib/mongodb";

export const dynamic = "force-dynamic";

type StoredManga = {
  _id: string;
  info?: MangaInfo | null;
};

function fallbackTitle(slug: string): string {
  return slug
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/** Métadonnées d'affichage des mangas en cours de lecture (section d'accueil). */
export async function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get("slugs") ?? "";
  const slugs = [...new Set(
    raw.split(",").map((slug) => slug.trim()).filter(isMangaSlug),
  )].slice(0, 30);
  if (!slugs.length) return NextResponse.json({ items: [] });

  try {
    const db = await getDb();
    const docs = await db
      .collection<StoredManga>(COLLECTIONS.mangas)
      .find({ _id: { $in: slugs } }, { projection: { info: 1 } })
      .toArray();
    const bySlug = new Map(docs.map((doc) => [doc._id, doc.info]));
    const items = slugs.map((slug) => {
      const info = bySlug.get(slug);
      return {
        slug,
        titre: info?.titre?.trim() || fallbackTitle(slug),
        affiche: info?.affiche
          || `https://cdn.jsdelivr.net/gh/Anime-Sama/IMG@img/contenu/thumb/${slug}.webp`,
        banniere: info?.banniere ?? null,
      };
    });
    return NextResponse.json({ items }, {
      headers: { "Cache-Control": "public, max-age=300, s-maxage=300, stale-while-revalidate=600" },
    });
  } catch (cause) {
    console.error("[api/mangas/progress-details] erreur :", cause);
    return NextResponse.json({ error: "Catalogue de mangas indisponible." }, { status: 503 });
  }
}
