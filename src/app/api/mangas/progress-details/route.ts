import { NextResponse } from "next/server";

import { isMangaSlug, MANGA_LANG_PATTERN, MANGA_VARIANT_PATTERN } from "@/lib/manga-progress";
import { parseMangaChapterNumber } from "@/lib/manga-source-data";
import { loadMangaCovers, resolveMangaCover } from "@/lib/manga-covers";
import { listMangas, resolveMangaDisplayInfo } from "@/lib/mangas";
import { mangaCoverDisplayUrl, mangaTmdbPoster } from "@/lib/manga-pages";
import type { MangaInfo } from "@/lib/mangas-types";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "@/lib/mongodb";

export const dynamic = "force-dynamic";

type StoredManga = {
  _id: string;
  info?: MangaInfo | null;
};


function parseChapterKey(value: string) {
  const [slug, variant, lang, rawChapter, ...extra] = value.split("/");
  const chapter = parseMangaChapterNumber(rawChapter);
  if (extra.length || !isMangaSlug(slug) || !variant || !lang ||
      !MANGA_VARIANT_PATTERN.test(variant) || !MANGA_LANG_PATTERN.test(lang) || chapter === null) return null;
  return { slug, chapter, scanKey: `${slug}/${variant}/${lang}`, chapterKey: `${slug}/${variant}/${lang}/${chapter}` };
}

function fallbackTitle(slug: string): string {
  return slug
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/** Métadonnées d'affichage des mangas en cours de lecture (section d'accueil). */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const raw = params.get("slugs") ?? "";
  const chapters = (params.get("chapters") ?? "").split(",").slice(0, 30)
    .map(parseChapterKey).filter((entry): entry is NonNullable<ReturnType<typeof parseChapterKey>> => entry !== null);
  const slugs = [...new Set(
    [...chapters.map((entry) => entry.slug), ...raw.split(",").map((slug) => slug.trim()).filter(isMangaSlug)],
  )].slice(0, 30);
  if (!slugs.length) return NextResponse.json({ items: [] });

  try {
    const db = await getDb();
    const [docs, covers] = await Promise.all([
      scopedCollection<StoredManga>(db, COLLECTIONS.mangas, KINDS.manga)
        .find({ _id: { $in: slugs } }, { projection: { info: 1 } }).toArray(),
      loadMangaCovers(slugs, true),
    ]);
    const bySlug = new Map(docs.map(doc => [doc._id, doc.info]));
    const byChapterSlug = new Map(chapters.map((entry) => [entry.slug, entry]));
    const entries = await listMangas().catch(() => []);
    const byEntry = new Map(entries.map(entry => [entry.slug, entry] as const));
    const items: Array<Record<string, unknown>> = [];
    // Les lots restent bornés : aucune récupération massive de scans au rendu.
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(4, slugs.length) }, async () => {
      while (cursor < slugs.length) {
        const slug = slugs[cursor++];
        const entry = byEntry.get(slug);
        const selected = byChapterSlug.get(slug);
        let info = bySlug.get(slug) ?? entry?.info ?? null;
        let firstChapterImage = (selected && covers[selected.scanKey]) || covers[slug] || null;
        if (entry) {
          const knownEntry = info ? { ...entry, info } : entry;
          const [cover, metadata] = await Promise.all([
            firstChapterImage ? Promise.resolve(firstChapterImage) : resolveMangaCover(entry, selected?.scanKey.split("/")[1], selected?.scanKey.split("/")[2]),
            info && mangaTmdbPoster(info) && info.synopsis && info.genres?.length && info.year && info.score
              ? Promise.resolve(info) : resolveMangaDisplayInfo(knownEntry).catch(() => info),
          ]);
          firstChapterImage = cover;
          info = metadata;
        }
        const cover = mangaCoverDisplayUrl(firstChapterImage);
        items.push({
          slug,
          titre: info?.titre?.trim() || entry?.titre || fallbackTitle(slug),
          chapterKey: selected?.chapterKey ?? null,
          chapterImage: cover,
          firstChapterImage: cover,
          affiche: mangaTmdbPoster(info, entry?.affiche),
          info,
        });
      }
    }));
    return NextResponse.json({ items }, {
      headers: { "Cache-Control": "public, max-age=300, s-maxage=300, stale-while-revalidate=600" },
    });
  } catch (cause) {
    console.error("[api/mangas/progress-details] erreur :", cause);
    return NextResponse.json({ error: "Catalogue de mangas indisponible." }, { status: 503 });
  }
}
