"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { mangaCoverDisplayUrl, mangaTmdbPoster, MANGA_SCAN_ORIGIN } from "@/lib/manga-pages";
import { getClientCached } from "@/lib/client-cache";
import type { MangaInfo } from "@/lib/mangas-types";

import { useHomeCardDisplay } from "@/components/home-card-display";
import { TitlePoster } from "@/components/title-poster";
import { useMangaProgress } from "@/lib/manga-library";
import type { MangaRecommendation } from "@/lib/manga-recommendations";

export function MangaRecommendationCard({ item }: { item: MangaRecommendation }) {
  const display = useHomeCardDisplay();
  const landscape = display?.format === "landscape";
  const { progress } = useMangaProgress();
  const [art, setArt] = useState<{ slug: string; titre: string; firstChapterImage: string | null; affiche: string | null; info?: MangaInfo | null } | null>(null);
  const firstChapter = mangaCoverDisplayUrl(item.affiche?.startsWith(`${MANGA_SCAN_ORIGIN}/s2/scans/`) ? item.affiche : null);
  const fallback = mangaTmdbPoster(null, item.fallbackAffiche ?? item.affiche);
  useEffect(() => {
    if (firstChapter && fallback && item.year && item.score) return;
    let active = true;
    void getClientCached(`manga-artwork-v5:${item.slug}`, 60_000, async () => {
      const response = await fetch(`/api/mangas/progress-details?slugs=${encodeURIComponent(item.slug)}&cover=first-v5`);
      if (!response.ok) throw new Error("Couverture indisponible");
      return (await response.json()).items?.[0] ?? null;
    }).then(value => { if (active && value) setArt(value); }).catch(() => undefined);
    return () => { active = false; };
  }, [item.slug, firstChapter, fallback, item.year, item.score]);
  const current = art?.slug === item.slug ? art : null;
  return (
    <Link
      href={`/mangas/${item.slug}`}
      prefetch={false}
      className="group block cf-card-rail"
      aria-label={current?.titre ?? item.titre}
    >
      <TitlePoster
        title={current?.titre ?? item.titre}
        poster={current?.firstChapterImage ?? firstChapter ?? (landscape ? current?.info?.banniere ?? item.banniere : null) ?? current?.affiche ?? fallback}
        homeDisplay={Boolean(display)}
        displayWidth={display?.width}
        landscape={landscape}
        fallbackPoster={current?.affiche ?? fallback}
        type={item.type}
        year={current?.info?.year ?? item.year}
        score={current?.info?.score ?? item.score}
        started={Boolean(progress[item.slug])}
        fresh={item.fresh}
      />
    </Link>
  );
}
