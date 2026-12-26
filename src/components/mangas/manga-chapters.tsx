"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { SearchIcon, CloseIcon, ChevronDownIcon } from "@/components/icons";
import { FigPlayIcon } from "@/components/figma-icons";
import { SearchSelect } from "@/components/search-select";
import { useMangaProgress } from "@/lib/manga-library";

type Props = {
  slug: string;
  variant: string;
  lang: string;
  chapters: number[];
  counts: Record<number, number>;
};

const VISIBLE_STEP = 60;

export function MangaChapters({ slug, variant, lang, chapters, counts }: Props) {
  const [sort, setSort] = useState("recent");
  const [search, setSearch] = useState("");
  const [visible, setVisible] = useState(VISIBLE_STEP);
  const { progress } = useMangaProgress();
  const entry = progress[slug];
  const saved = entry?.variant === variant && entry?.lang === lang ? entry : null;
  const ordered = useMemo(() => {
    const matches = chapters.filter((chapter) => String(chapter).includes(search.trim()));
    return sort === "recent" ? matches.reverse() : matches;
  }, [chapters, search, sort]);
  const query = new URLSearchParams({ variant, lang });

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-2xl font-semibold tracking-tight text-ink sm:text-[30px]">
          Chapitres <span className="ml-1 text-base font-medium text-muted">({ordered.length})</span>
        </h2>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <div className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-xl border border-line bg-panel px-3 sm:w-48">
            <SearchIcon className="size-4 shrink-0 text-brand-2" />
            <input type="search" inputMode="decimal" placeholder="N° de chapitre" aria-label="Rechercher un chapitre" value={search}
              onChange={(event) => { setSearch(event.target.value.replace(",", ".").replace(/[^\d.]/g, "")); setVisible(VISIBLE_STEP); }}
              className="min-w-0 flex-1 bg-transparent text-sm outline-none [&::-webkit-search-cancel-button]:hidden" />
            {search && <button aria-label="Effacer la recherche" onClick={() => { setSearch(""); setVisible(VISIBLE_STEP); }}><CloseIcon className="size-4" /></button>}
          </div>
          <div className="w-full sm:w-48">
            <SearchSelect label="Tri des chapitres" icon={<ChevronDownIcon className="size-4" />} value={sort}
              options={[{ value: "recent", label: "Les plus récents" }, { value: "old", label: "Les plus anciens" }]}
              onChange={(value) => { setSort(value); setVisible(VISIBLE_STEP); }} />
          </div>
        </div>
      </div>
      {ordered.length ? (
        <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {ordered.slice(0, visible).map((chapter) => {
            const active = saved?.chapter === chapter;
            const params = new URLSearchParams(query);
            if (active && saved?.page && saved.page > 1) params.set("page", String(saved.page));
            return (
              <li key={chapter}>
                <Link href={`/mangas/${slug}/${chapter}?${params}`} prefetch={false}
                  className={`group flex min-h-20 items-center gap-3 rounded-xl border px-3 py-3 transition hover:border-brand/70 hover:bg-brand/10 ${active ? "border-brand/70 bg-brand/10" : "border-line bg-panel"}`}>
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-bg-soft text-brand-2 group-hover:bg-brand group-hover:text-white"><FigPlayIcon className="size-4" /></span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-bold text-ink">Chapitre {chapter}</span>
                    <span className="mt-1 block truncate text-xs text-muted">{active ? `Page ${saved?.page ?? 1} / ${counts[chapter]}` : `${counts[chapter] ?? 0} pages`}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : <p className="py-12 text-center text-sm text-muted">Aucun chapitre trouvé.</p>}
      {visible < ordered.length && (
        <div className="mt-8 flex justify-center">
          <button type="button" onClick={() => setVisible((count) => count + VISIBLE_STEP)} aria-label="Afficher plus de chapitres" title="Afficher plus"
            className="grid size-12 place-items-center rounded-full bg-brand text-white hover:bg-white hover:text-brand"><ChevronDownIcon className="size-6" /></button>
        </div>
      )}
    </div>
  );
}
