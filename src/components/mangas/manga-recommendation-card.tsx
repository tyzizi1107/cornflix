"use client";

import Link from "next/link";

import { TitlePoster } from "@/components/title-poster";
import { useMangaProgress } from "@/lib/manga-library";
import type { MangaRecommendation } from "@/lib/manga-recommendations";

export function MangaRecommendationCard({ item }: { item: MangaRecommendation }) {
  const { progress } = useMangaProgress();
  return (
    <Link
      href={`/mangas/${item.slug}`}
      prefetch={false}
      className="group block w-[148px] shrink-0 snap-start sm:w-[190px] lg:w-[calc((100%-80px)/5)] xl:w-[calc((100%-100px)/6)]"
      aria-label={item.titre}
    >
      <TitlePoster
        title={item.titre}
        poster={item.affiche}
        type={item.type}
        year={item.year}
        score={item.score}
        started={Boolean(progress[item.slug])}
        fresh={item.fresh}
      />
    </Link>
  );
}
