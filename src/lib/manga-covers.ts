import { mangaFirstChapterImage } from "./manga-pages";
import { resolveMangaSelection } from "./mangas";
import type { MangaEntry, MangaScanMeta } from "./mangas-types";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "./mongodb";

export type StoredMangaCover = {
  _id: string;
  slug?: string;
  variant?: string;
  lang?: string;
  meta?: Pick<MangaScanMeta, "oeuvre" | "chapters" | "counts" | "chapterPaths">;
};

/** Affiches « premier chapitre » déjà connues pour les scans en base. */
export async function loadMangaCovers(slugs?: string[], includeVersions = false): Promise<Record<string, string>> {
  const covers: Record<string, string> = {};
  if (slugs && slugs.length === 0) return covers;
  try {
    const db = await getDb();
    const filter = slugs?.length ? { slug: { $in: [...new Set(slugs)] } } : {};
    const docs = await scopedCollection<StoredMangaCover>(db, COLLECTIONS.mangas, KINDS.mangaScan)
      .find(filter, {
        projection: {
          slug: 1,
          variant: 1,
          lang: 1,
          "meta.oeuvre": 1,
          "meta.chapters": 1,
          "meta.counts": 1,
          "meta.chapterPaths": 1,
        },
      })
      .toArray();
    // Ordre stable : VF et noir et blanc en priorité pour les cartes sans version imposée.
    const rank = (doc: StoredMangaCover) => {
      const [, variant, lang] = doc._id.split("/");
      const key = doc.variant ?? variant ?? "";
      return (/(noir|black|mono)/i.test(key) ? 0 : key === "scan" ? 1 : 2) * 10 + ((doc.lang ?? lang) === "vf" ? 0 : 1);
    };
    docs.sort((a, b) => rank(a) - rank(b) || a._id.localeCompare(b._id));
    for (const doc of docs) {
      const slug = doc.slug ?? doc._id.split("/")[0];
      if (!slug) continue;
      const cover = mangaFirstChapterImage(doc.meta);
      if (!cover) continue;
      if (!covers[slug]) covers[slug] = cover;
      if (includeVersions) covers[doc._id] = cover;
    }
  } catch {
    // Sans cache local, les affiches habituelles restent utilisées.
  }
  return covers;
}

/** Complète une couverture inconnue sans bloquer l'intégralité du catalogue. */
export async function resolveMangaCover(entry: MangaEntry, variant?: string, lang?: string): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout>;
  try {
    const result = await Promise.race([
      resolveMangaSelection(entry, { variant, lang }).catch(() => null),
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 3000); }),
    ]);
    return mangaFirstChapterImage(result?.meta);
  } finally { clearTimeout(timer); }
}
