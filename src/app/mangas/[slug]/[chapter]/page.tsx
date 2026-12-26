import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { MangaReader } from "@/components/mangas/manga-reader";
import { parseMangaReadingMode } from "@/lib/manga-reader-layout";
import { parseMangaChapterNumber } from "@/lib/manga-source-data";
import { getMangaEntry, mangaChapterCount, resolveMangaDisplayInfo, resolveMangaSelection, selectMangaVariant } from "@/lib/mangas";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ slug: string; chapter: string }>;
  searchParams: Promise<{ variant?: string; lang?: string; page?: string; mode?: string; retry?: string }>;
};

function normalizeSlug(value: string): string {
  try {
    return decodeURIComponent(value).trim().toLowerCase();
  } catch {
    return value.trim().toLowerCase();
  }
}

export async function generateMetadata({ params }: Pick<PageProps, "params">): Promise<Metadata> {
  const { slug: rawSlug, chapter: rawChapter } = await params;
  const slug = normalizeSlug(rawSlug);
  const chapter = parseMangaChapterNumber(rawChapter);
  const entry = /^[a-z0-9._-]+$/.test(slug) ? await getMangaEntry(slug).catch(() => null) : null;
  if (!entry || chapter === null) return { title: "Mangas · CornFlix" };
  return {
    title: `${entry.titre} · Chapitre ${chapter} · CornFlix`,
    description: `Lire le chapitre ${chapter} de ${entry.titre} en scan sur CornFlix.`,
  };
}

export default async function MangaChapterPage({ params, searchParams }: PageProps) {
  const { slug: rawSlug, chapter: rawChapter } = await params;
  const slug = normalizeSlug(rawSlug);
  const chapter = parseMangaChapterNumber(rawChapter);
  if (!/^[a-z0-9._-]+$/.test(slug) || chapter === null) notFound();

  const query = await searchParams;
  const entry = await getMangaEntry(slug);
  if (!entry) notFound();
  const resolved = await resolveMangaSelection(entry, { variant: query.variant, lang: query.lang, chapter, retry: query.retry === "1" });
  if (!resolved) notFound();
  const { selection, meta } = resolved;
  const retryUrl = `/mangas/${slug}/${chapter}?${new URLSearchParams({ retry: "1", ...(query.variant ? { variant: query.variant } : {}), ...(query.lang ? { lang: query.lang } : {}), ...(query.mode ? { mode: query.mode } : {}), ...(query.page ? { page: query.page } : {}) })}`;
  const info = await resolveMangaDisplayInfo(entry, meta).catch(() => null);
  const workTitle = info?.titre ?? entry.titre;
  if (!meta) {
    return (
      <div className="mx-auto flex h-full max-w-lg flex-col items-center justify-center px-4 text-center text-white">
        <p className="text-[11px] font-semibold uppercase tracking-[0.3em] text-brand-2">Lecture</p>
        <h1 className="mt-3 font-display text-3xl font-bold tracking-tight">{workTitle}</h1>
        <p className="mt-3 text-sm text-white/65">
          Impossible de charger ce chapitre pour le moment. La source de lecture n’a pas répondu.
        </p>
        <a
          href={retryUrl}
          className="mt-6 inline-flex h-11 items-center rounded-full bg-brand px-5 text-sm font-semibold text-white"
        >
          Réessayer
        </a>
        <Link href={`/mangas/${slug}`} className="mt-4 text-sm font-semibold text-white/65 hover:text-white">
          Retour à la fiche
        </Link>
      </div>
    );
  }

  const pageCount = mangaChapterCount(meta, chapter);
  if (pageCount <= 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center text-white">
        <h1 className="text-xl font-bold">{workTitle}</h1>
        <p className="text-sm text-white/65">Le chapitre {chapter} n’est pas disponible dans cette version.</p>
        <a href={retryUrl} className="rounded-full border border-white/20 px-5 py-3 text-sm font-semibold">Réessayer</a>
        <Link href={`/mangas/${slug}?variant=${encodeURIComponent(selection.variant.key)}&lang=${encodeURIComponent(selection.lang.code)}`} className="rounded-full bg-brand px-5 py-3 text-sm font-semibold">Voir les chapitres disponibles</Link>
        {selection.variant.key !== selectMangaVariant(entry)?.variant.key && (
          <Link href={`/mangas/${slug}/${chapter}`} className="text-sm text-white/70">Essayer la version par défaut</Link>
        )}
      </div>
    );
  }

  const requestedPage = query.page && /^\d{1,5}$/.test(query.page) ? Number(query.page) : null;
  const initialPage = requestedPage && requestedPage >= 2 && requestedPage <= pageCount
    ? requestedPage
    : null;

  const chapters = meta.chapters.map((number) => ({
    number,
    pages: mangaChapterCount(meta, number),
  }));

  return (
    <MangaReader
      key={`${slug}/${chapter}/${selection.variant.key}/${selection.lang.code}/${initialPage ?? 1}`}
      variants={entry.variants}
      initialMode={parseMangaReadingMode(query.mode)}
      slug={slug}
      workTitle={workTitle}
      variant={selection.variant.key}
      variantLabel={meta.variantLabel ?? selection.variant.label}
      lang={selection.lang.code}
      langLabel={selection.lang.label}
      chapter={chapter}
      chapterPath={meta.chapterPaths?.[chapter]}
      pageCount={pageCount}
      oeuvre={meta.oeuvre}
      chapters={chapters}
      initialPage={initialPage}
    />
  );
}
