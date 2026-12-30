import { NextResponse } from "next/server";

import { isMangaSlug, MANGA_LANG_PATTERN, MANGA_VARIANT_PATTERN } from "@/lib/manga-progress";
import { parseMangaChapterCounts, parseMangaChapterNumber } from "@/lib/manga-source-data";
import { mangaPageSourceUrl } from "@/lib/manga-pages";
import type { MangaInfo, MangaScanMeta } from "@/lib/mangas-types";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "@/lib/mongodb";

export const dynamic = "force-dynamic";

type StoredManga = {
  _id: string;
  info?: MangaInfo | null;
};

type StoredScan = { _id: string; meta?: MangaScanMeta };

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
    const docs = await scopedCollection<StoredManga>(db, COLLECTIONS.mangas, KINDS.manga)
      .find({ _id: { $in: slugs } }, { projection: { info: 1 } })
      .toArray();
    const bySlug = new Map(docs.map((doc) => [doc._id, doc.info]));
    const scans = chapters.length ? await scopedCollection<StoredScan>(db, COLLECTIONS.mangas, KINDS.mangaScan)
      .find({ _id: { $in: [...new Set(chapters.map((entry) => entry.scanKey))] } }, { projection: { "meta.oeuvre": 1, "meta.counts": 1, "meta.chapterPaths": 1 } })
      .toArray() : [];
    const byScan = new Map(scans.map((doc) => [doc._id, doc.meta]));
    const byChapterSlug = new Map(chapters.map((entry) => [entry.slug, entry]));
    const items = slugs.map((slug) => {
      const info = bySlug.get(slug);
      const selected = byChapterSlug.get(slug);
      const meta = selected ? byScan.get(selected.scanKey) : undefined;
      let chapterImage: string | null = null;
      if (selected && meta?.oeuvre?.trim()) {
        const parsed = parseMangaChapterCounts(meta.counts);
        if (parsed.counts[selected.chapter]) {
          const storedPath = meta.chapterPaths?.[selected.chapter];
          const chapterPath = parseMangaChapterNumber(storedPath) === selected.chapter
            ? storedPath : parsed.chapterPaths[selected.chapter] ?? selected.chapter;
          chapterImage = mangaPageSourceUrl(meta.oeuvre, chapterPath, 1);
        }
      }
      return {
        slug,
        titre: info?.titre?.trim() || fallbackTitle(slug),
        chapterKey: selected?.chapterKey ?? null,
        chapterImage,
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
