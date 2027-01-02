"use client";

import { PosterHover } from "./poster-hover";
import Link from "next/link";
import { PendingPage } from "./pending-page";
import { useLayoutEffect, useRef, useState } from "react";
import { detailHref, typeLabel, type AnimeSummary } from "@/lib/anime-types";
import { PosterImage } from "./poster-image";
import { ScrollRow } from "./scroll-row";
import { useHomeCardDisplay } from "./home-card-display";
import { WEEKLY_RANKING_TITLE } from "@/lib/weekly-ranking";

export function HomeRanking({
  groups,
  title = WEEKLY_RANKING_TITLE,
}: {
  groups: { label: string; items: AnimeSummary[] }[];
  title?: string;
}) {
  const display = useHomeCardDisplay();
  const landscape = display?.format === "landscape";
  const [index, select] = useState(0);
  const tabsRef = useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const group = groups[index] ?? groups[0];
  useLayoutEffect(() => {
    const container = tabsRef.current;
    if (!container) return;
    const update = () => {
      const current = container.querySelector<HTMLElement>('[data-nav-active="true"]');
      if (!current || !container.offsetWidth) return;
      const next = { left: current.offsetLeft, top: current.offsetTop, width: current.offsetWidth, height: current.offsetHeight };
      setIndicator(previous => previous?.left === next.left && previous.top === next.top && previous.width === next.width && previous.height === next.height ? previous : next);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(container);
    container.querySelectorAll("button").forEach(button => observer.observe(button));
    return () => observer.disconnect();
  }, [index]);
  if (!group) return null;
  return (
    <section className="home-top-ten group/row">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-2xl font-semibold tracking-tight sm:text-[30px]">
          {title}
        </h2>
        <div ref={tabsRef} role="group" aria-label="Type de contenu" className="relative isolate flex flex-wrap rounded-full border border-line bg-panel p-1">
          <span aria-hidden="true" className="site-nav-indicator pointer-events-none absolute left-0 top-0 rounded-full bg-brand"
            style={{ transform: `translate(${indicator?.left ?? 0}px, ${indicator?.top ?? 0}px)`, width: indicator?.width ?? 0, height: indicator?.height ?? 0, opacity: indicator ? 1 : 0 }} />
          {groups.map(({ label }, i) => (
            <button
              key={label}
              type="button"
              aria-pressed={i === index}
              data-nav-active={i === index}
              onClick={() => select(i)}
              className={
                "site-nav-item relative z-10 rounded-full px-3 py-2 text-xs font-bold sm:px-5 sm:text-sm " +
                (i === index ? `text-white${indicator ? "" : " bg-brand"}` : "text-muted hover:bg-white hover:text-brand")
              }
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <ScrollRow key={group.label} label={group.label} mobileGutter>
        {group.items.map((anime, i) => (
          <Link key={anime.id} href={detailHref(anime.id, anime.type)} className="home-ranked-card ranked-card group/rank">
            <PendingPage href={detailHref(anime.id, anime.type)} />
            <div className="ranked-card-visual">
              <span className="home-rank-number" data-rank={i + 1} aria-hidden="true">{i + 1}</span>
              <div className="home-rank-poster ranked-card-poster cf-hover-poster">
                <PosterImage
                  src={landscape ? anime.banniere || anime.affiche : anime.affiche}
                  fallbackSrc={landscape ? anime.affiche : null}
                  landscape={landscape}
                  alt={anime.titre}
                  sizes={`(max-width: 640px) ${landscape ? "80vw" : "46vw"}, ${display?.width ?? 250}px`}
                  className="transition-transform duration-500 group-hover/rank:scale-105"
                />
                <PosterHover />
              </div>
            </div>
            <div className="ranked-card-caption">
              <span className="home-rank-title">{anime.titre}</span>
              <span className="home-rank-meta">
                {typeLabel(anime.type)} {anime.date?.slice(0, 4)}
              </span>
            </div>
          </Link>
        ))}
      </ScrollRow>
    </section>
  );
}
