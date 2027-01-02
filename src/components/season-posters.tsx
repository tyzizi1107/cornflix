"use client";

import { PosterHover } from "./poster-hover";
import { useLayoutEffect, useRef } from "react";
import { ScrollRow } from "./scroll-row";
import { PosterImage } from "./poster-image";
import type { SeasonIndex } from "@/lib/anime-types";
import { cn } from "@/lib/utils";

export function SeasonPosters({ seasons, focused, onSelect, compact = false }: {
  seasons: Pick<SeasonIndex, "slug" | "name" | "affiche">[];
  focused?: string;
  onSelect: (slug: string) => void;
  compact?: boolean;
}) {
  const active = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const card = active.current;
    const row = card?.parentElement;
    if (!card || !row) return;
    const bounds = row.getBoundingClientRect();
    const rect = card.getBoundingClientRect();
    if (rect.left < bounds.left || rect.right > bounds.right) {
      row.scrollLeft += rect.left - bounds.left - (bounds.width - rect.width) / 2;
    }
  }, [focused]);

  return (
    <section aria-label="Saisons" className={compact ? "" : "mt-9"}>
      <div className={cn("flex items-center justify-between gap-3", compact ? "mb-2" : "mb-4")}>
        <h2 className={cn("font-display font-bold tracking-tight", compact ? "text-sm" : "text-2xl sm:text-3xl")}>Saisons</h2>
        {!compact && <button type="button" onClick={() => onSelect("all")} aria-pressed={!focused}
          className="text-sm font-semibold text-muted hover:text-white aria-pressed:text-brand-2">
          Toutes les saisons
        </button>}
      </div>
      <ScrollRow label="les saisons" mobileGutter className={cn("py-1", compact && "gap-3 sm:gap-3")}>
        {seasons.map((season, index) => {
          const selected = focused === season.slug;
          const match = /^(?:Saison\s*|S)(\d+)\b\s*[-–—:]?\s*/i.exec(season.name);
          const title = match ? season.name.slice(match[0].length) : season.name;
          const label = `Saison ${match ? Number(match[1]) : index + 1}`;
          return (
            <button type="button" key={season.slug} ref={selected ? active : null}
              aria-pressed={selected} title={season.name} onClick={() => onSelect(season.slug)}
              className={cn("group/season shrink-0 snap-start self-start rounded-xl text-left",
                compact ? "w-[clamp(3.5rem,15dvh,6rem)]" : "w-28 sm:w-36 lg:w-40")}>
              <span className="relative block cf-hover-poster cf-poster-media overflow-hidden rounded-xl bg-black transition-shadow group-hover/season:ring-2 group-hover/season:ring-white group-aria-pressed/season:ring-2 group-aria-pressed/season:ring-brand group-aria-pressed/season:ring-offset-2 group-aria-pressed/season:ring-offset-bg">
                <PosterImage src={season.affiche || null} alt="" className="object-contain!" />
                <PosterHover />
              </span>
              <span className={cn("block font-bold group-aria-pressed/season:text-brand-2", compact ? "mt-2 text-xs" : "mt-3 text-sm sm:text-base")}>{label}</span>
              {title && <span className={cn("block truncate text-muted", compact ? "text-[10px]" : "text-xs sm:text-sm")} title={title}>{title}</span>}
            </button>
          );
        })}
      </ScrollRow>
    </section>
  );
}

