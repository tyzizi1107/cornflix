"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

type Props = {
  slug: string;
  variant: string;
  lang: string;
  chapters: number[];
  counts: Record<number, number>;
};

const VISIBLE_STEP = 120;

export function MangaChapters({ slug, variant, lang, chapters, counts }: Props) {
  const [newestFirst, setNewestFirst] = useState(true);
  const [visible, setVisible] = useState(VISIBLE_STEP);

  const ordered = useMemo(
    () => (newestFirst ? [...chapters].reverse() : chapters),
    [chapters, newestFirst],
  );
  const query = `variant=${encodeURIComponent(variant)}&lang=${encodeURIComponent(lang)}`;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-2xl font-bold tracking-tight">
          Chapitres
          <span className="ml-2 text-base font-medium text-muted">({chapters.length})</span>
        </h2>
        <button
          type="button"
          onClick={() => {
            setNewestFirst((value) => !value);
            setVisible(VISIBLE_STEP);
          }}
          className="rounded-full border border-line bg-panel px-4 py-2 text-xs font-semibold text-ink transition hover:border-brand/60"
        >
          {newestFirst ? "Du plus récent au plus ancien" : "Du plus ancien au plus récent"}
        </button>
      </div>

      <ul className="mt-5 grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8">
        {ordered.slice(0, visible).map((chapter) => (
          <li key={chapter}>
            <Link
              href={`/mangas/${slug}/${chapter}?${query}`}
              prefetch={false}
              className="flex h-full flex-col justify-center rounded-xl border border-line bg-panel px-3 py-3 text-center transition hover:border-brand/70 hover:bg-brand/10"
            >
              <span className="text-sm font-bold text-ink">Chap. {chapter}</span>
              <span className="mt-0.5 text-[11px] text-muted">{counts[chapter] ?? 0} pages</span>
            </Link>
          </li>
        ))}
      </ul>

      {visible < ordered.length && (
        <div className="mt-6 flex justify-center">
          <button
            type="button"
            onClick={() => setVisible((count) => count + VISIBLE_STEP)}
            className="rounded-full border border-line bg-panel px-5 py-2.5 text-sm font-semibold text-ink transition hover:border-brand/60"
          >
            Afficher plus de chapitres ({ordered.length - visible} restants)
          </button>
        </div>
      )}
    </div>
  );
}
