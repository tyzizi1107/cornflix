"use client";

import Link from "next/link";
import { FigPlayIcon } from "@/components/figma-icons";
import { useMangaProgress } from "@/lib/manga-library";

export function MangaDetailActions({ slug, variant, lang, chapters }: {
  slug: string; variant: string; lang: string; chapters: number[];
}) {
  const { progress } = useMangaProgress();
  const entry = progress[slug];
  const saved = entry && entry.variant === variant && entry.lang === lang && chapters.includes(entry.chapter) ? entry : null;
  const first = chapters[0];
  const latest = chapters[chapters.length - 1];
  if (first === undefined) return null;
  const hrefFor = (chapter: number, page?: number) => `/mangas/${slug}/${chapter}?${new URLSearchParams({ variant, lang, ...(page && page > 1 ? { page: String(page) } : {}) })}`;
  return (
    <div className="flex flex-wrap gap-2">
      <Link href={hrefFor(saved?.chapter ?? first, saved?.page)} prefetch={false}
        className="inline-flex h-13 items-center justify-center gap-2 rounded-2xl bg-brand px-5 text-sm font-bold text-white transition hover:brightness-110">
        <FigPlayIcon className="size-5" />
        {saved ? "Reprendre" : "Lire"}
        <span className="rounded-lg bg-black/10 px-2 py-1 text-xs">Chap. {saved?.chapter ?? first}</span>
      </Link>
      {latest !== (saved?.chapter ?? first) && (
        <Link href={hrefFor(latest!)} prefetch={false} className="inline-flex h-13 items-center gap-2 rounded-2xl border border-white/25 bg-black/25 px-5 text-sm font-bold text-white backdrop-blur transition hover:bg-white/15">
          Dernier chapitre · {latest}
        </Link>
      )}
    </div>
  );
}
