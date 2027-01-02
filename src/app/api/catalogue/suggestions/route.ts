import { NextResponse } from "next/server";
import { getSessionUserDocument } from "@/lib/auth";
import { getSummariesByIds } from "@/lib/animes";
import { getCatalogueSuggestions } from "@/lib/catalogue-query";
import { listMangas } from "@/lib/mangas";
import type { MangaEntry, MangaInfo } from "@/lib/mangas-types";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "@/lib/mongodb";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie" };

export async function GET() {
  let watchedVideoIds: string[] = [];
  let watchedMangaSlugs: string[] = [];
  const genreCounts = new Map<string, number>();
  const watchedTitles: string[] = [];

  try {
    const user = await getSessionUserDocument();
    if (user) {
      watchedVideoIds = Object.entries(user.watchProgress ?? {})
        .sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0))
        .slice(0, 30)
        .map(([id]) => id)
        .filter((id) => Boolean(id));
      watchedMangaSlugs = Object.entries(user.mangaProgress ?? {})
        .sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0))
        .slice(0, 15)
        .map(([slug]) => slug)
        .filter(Boolean);

      const [summaries, entries] = await Promise.all([
        watchedVideoIds.length ? getSummariesByIds(watchedVideoIds).catch(() => []) : Promise.resolve([]),
        watchedMangaSlugs.length
          ? listMangas().catch((): MangaEntry[] => [])
          : Promise.resolve<MangaEntry[]>([]),
      ]);
      for (const summary of summaries) {
        const title = summary.titre?.trim();
        if (title) watchedTitles.push(title);
        for (const genre of summary.genres ?? []) {
          if (genre) genreCounts.set(genre, (genreCounts.get(genre) ?? 0) + 1);
        }
      }

      if (watchedMangaSlugs.length) {
        const entryBySlug = new Map(entries.map((entry) => [entry.slug, entry]));
        const infoDocs = await scopedCollection<{ _id: string; info?: MangaInfo }>(
          await getDb(),
          COLLECTIONS.mangas,
          KINDS.manga,
        )
          .find({ _id: { $in: watchedMangaSlugs } }, { projection: { info: 1 } })
          .toArray()
          .catch(() => []);
        const infoBySlug = new Map<string, MangaInfo | null>(
          infoDocs.map((doc): [string, MangaInfo | null] => [String(doc._id), doc.info ?? null]),
        );
        for (const slug of watchedMangaSlugs) {
          const info = infoBySlug.get(slug) ?? entryBySlug.get(slug)?.info ?? null;
          const title = info?.titre?.trim() || entryBySlug.get(slug)?.titre?.trim();
          if (title) watchedTitles.push(title);
          for (const genre of info?.genres ?? []) {
            if (genre) genreCounts.set(genre, (genreCounts.get(genre) ?? 0) + 1);
          }
        }
      }
    }

    const genres = [...genreCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([genre]) => genre);

    const excludeIds = [
      ...watchedVideoIds,
      ...watchedMangaSlugs.map((slug) => `manga:${slug}`),
    ];

    const items = await getCatalogueSuggestions({
      genres,
      excludeIds,
      limit: 10,
      includeMangas: true,
    });

    const basedOn = watchedTitles.length
      ? watchedTitles[Math.floor(Math.random() * watchedTitles.length)] ?? null
      : null;

    return NextResponse.json(
      { items, personalized: genres.length > 0, basedOn },
      { headers },
    );
  } catch {
    return NextResponse.json({ items: [], personalized: false, basedOn: null }, { headers });
  }
}
