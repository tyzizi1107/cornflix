import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { MangaReader } from "@/components/mangas/manga-reader";
import { getMangaEntry, getMangaScanMeta, mangaChapterCount, resolveMangaInfo, selectMangaVariant } from "@/lib/mangas";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ slug: string; chapter: string }>;
  searchParams: Promise<{ variant?: string; lang?: string; page?: string }>;
};

function normalizeSlug(value: string): string {
  try {
    return decodeURIComponent(value).trim().toLowerCase();
  } catch {
    return value.trim().toLowerCase();
  }
}

function chapterNumber(value: string): number | null {
  if (!/^\d{1,6}$/.test(value)) return null;
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

export async function generateMetadata({ params }: Pick<PageProps, "params">): Promise<Metadata> {
  const { slug: rawSlug, chapter: rawChapter } = await params;
  const slug = normalizeSlug(rawSlug);
  const chapter = chapterNumber(rawChapter);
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
  const chapter = chapterNumber(rawChapter);
  if (!/^[a-z0-9._-]+$/.test(slug) || chapter === null) notFound();

  const query = await searchParams;
  const entry = await getMangaEntry(slug);
  if (!entry) notFound();
  const selection = selectMangaVariant(entry, query.variant, query.lang);
  if (!selection) notFound();

  const meta = await getMangaScanMeta(slug, selection.variant.key, selection.lang.code);
  const info = await resolveMangaInfo(entry, meta).catch(() => null);
  const workTitle = info?.titre ?? entry.titre;
  if (!meta) {
    return (
      <div className="mx-auto flex min-h-[70svh] max-w-lg flex-col items-center justify-center px-4 py-28 text-center">
        <p className="text-[11px] font-semibold uppercase tracking-[0.3em] text-brand-2">Lecture</p>
        <h1 className="mt-3 font-display text-3xl font-bold tracking-tight">{workTitle}</h1>
        <p className="mt-3 text-sm text-muted">
          Impossible de charger ce chapitre pour le moment. La source de lecture n’a pas répondu.
        </p>
        <Link
          href={`/mangas/${slug}/${chapter}?variant=${encodeURIComponent(selection.variant.key)}&lang=${encodeURIComponent(selection.lang.code)}`}
          className="mt-6 inline-flex h-11 items-center rounded-full bg-brand px-5 text-sm font-semibold text-white"
        >
          Réessayer
        </Link>
        <Link href={`/mangas/${slug}`} className="mt-4 text-sm font-semibold text-muted hover:text-ink">
          Retour à la fiche
        </Link>
      </div>
    );
  }

  const pageCount = mangaChapterCount(meta, chapter);
  if (pageCount <= 0) notFound();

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
      slug={slug}
      workTitle={workTitle}
      variant={selection.variant.key}
      variantLabel={meta.variantLabel ?? selection.variant.label}
      lang={selection.lang.code}
      langLabel={selection.lang.label}
      chapter={chapter}
      pageCount={pageCount}
      oeuvre={meta.oeuvre}
      chapters={chapters}
      initialPage={initialPage}
    />
  );
}
